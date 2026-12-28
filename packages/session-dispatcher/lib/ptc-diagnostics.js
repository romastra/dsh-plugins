// Live diagnostics for run_code syntax failures.
//
// DSH rc.5's Node PTC runtime erases TypeScript with
// `stripTypeScriptTypes()` before starting the worker. When that parser throws,
// the runtime returns only `error.message` to the model, dropping the line
// number, source frame and caret that Node already puts in `error.stack`.
// The orchestrator therefore saw only `Expected a semicolon` and could not tell
// which line contained an unescaped backtick in a template literal.
//
// The host keeps the original run_code program in the tool arguments. This
// wrapper reproduces the same parser call and formats a bounded, actionable
// diagnostic (line, code frame, caret, trimmed stack, escaping hint) into the
// thrown error's message. It never retries or changes the program.

import * as nodeModule from 'node:module'

const STRIP_PREFIX = 'async function __dsh_program__() {\n'
const STRIP_SUFFIX = '\n}'
const MAX_DIAGNOSTIC_CHARS = 2400
const STACK_FRAME_LIMIT = 4
const CODE_FRAME_RADIUS_BEFORE = 70
const CODE_FRAME_RADIUS_AFTER = 90

const SYNTAX_HINT =
  'Hint: this is a syntax error in your own run_code program, not a subagent/ACP failure. ' +
  'A common cause is an unescaped backtick (`) or ${...} inside a template literal that wraps a prompt or script. ' +
  'Prefer building long prompts/scripts from an array of single-quoted lines joined with \'\\n\', or read them from a file. ' +
  'If you keep a normal template literal, escape ` as \\` and ${ as \\${. ' +
  'Do not use String.raw for arbitrary prompt/script text containing backticks: String.raw still terminates at an unescaped backtick. ' +
  'Fix the escaping and retry the same call.'

function errorMessage(error) {
  return typeof error?.message === 'string' ? error.message : String(error)
}

function stripTypesWithQuietWarning(source) {
  const strip = nodeModule.stripTypeScriptTypes
  if (typeof strip !== 'function') return { skipped: true }
  const originalEmitWarning = process.emitWarning
  let replacement
  try {
    replacement = function (warning, ...rest) {
      const text = typeof warning === 'string' ? warning : warning instanceof Error ? warning.message : undefined
      if (text === 'stripTypeScriptTypes is an experimental feature and might change at any time') return
      return Reflect.apply(originalEmitWarning, this, [warning, ...rest])
    }
    process.emitWarning = replacement
  } catch {
    replacement = undefined
  }
  try {
    strip(source)
    return { skipped: false, error: null }
  } catch (error) {
    return { skipped: false, error }
  } finally {
    if (replacement !== undefined && process.emitWarning === replacement) {
      try { process.emitWarning = originalEmitWarning } catch { /* best effort */ }
    }
  }
}

/**
 * Find the parser failure matching the runtime error. The live PTC default is
 * function-body mode: the program is wrapped in an async function before
 * stripTypeScriptTypes(). Direct parsing is tried as a fallback for other modes.
 */
function findSyntaxFailure(program, expectedMessage) {
  const attempts = [
    { source: STRIP_PREFIX + program + STRIP_SUFFIX, lineOffset: 1 },
    { source: program, lineOffset: 0 },
  ]
  const failures = []
  for (const attempt of attempts) {
    const result = stripTypesWithQuietWarning(attempt.source)
    if (result.skipped) return null
    if (result.error !== null) failures.push({ ...attempt, error: result.error })
  }
  if (failures.length === 0) return null
  if (expectedMessage !== '') {
    const exact = failures.find((failure) => errorMessage(failure.error).trim() === expectedMessage)
    if (exact !== undefined) return exact
  }
  return failures[0]
}

function excerptAroundCaret(sourceLine, caretLine) {
  const caretIndex = Math.max(0, caretLine.indexOf('^'))
  const caretRun = caretLine.match(/\^+/)?.[0] ?? '^'
  const start = Math.max(0, caretIndex - CODE_FRAME_RADIUS_BEFORE)
  const end = Math.min(sourceLine.length, caretIndex + CODE_FRAME_RADIUS_AFTER)
  const left = start > 0 ? '…' : ''
  const right = end < sourceLine.length ? '…' : ''
  const source = left + sourceLine.slice(start, end) + right
  const padding = ' '.repeat(left.length + Math.max(0, caretIndex - start))
  const caret = padding + '^'.repeat(Math.max(1, Math.min(caretRun.length, 24)))
  return { source, caret }
}

/**
 * Format a bounded syntax diagnostic from Node's stripTypeScriptTypes stack.
 * Returns '' when the program parses (the run_code failure was a runtime error,
 * so it is left untouched).
 */
export function formatPtcSyntaxDiagnostics(program, expectedMessage = '') {
  if (typeof program !== 'string' || program === '') return ''
  const failure = findSyntaxFailure(program, expectedMessage)
  if (failure === null) return ''
  const error = failure.error
  const rawStack = typeof error?.stack === 'string' && error.stack !== '' ? error.stack : errorMessage(error)
  const lines = rawStack.split(/\r?\n/)
  let parserLine
  let sourceLine = ''
  let caretLine = ''
  const frames = []
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    const location = /^:(\d+)(?::\d+)?$/.exec(line.trim())
    if (location !== null && parserLine === undefined) parserLine = Number(location[1])
    if (caretLine === '' && i > 0 && /^\s*\^+\s*$/.test(line)) {
      caretLine = line
      sourceLine = lines[i - 1] ?? ''
    }
    if (/^\s+at\s/.test(line) && !line.includes('ptc-diagnostics.js')) frames.push(line.trim())
  }
  const programLine = parserLine === undefined
    ? undefined
    : Math.max(1, parserLine - failure.lineOffset)
  const name = typeof error?.name === 'string' && error.name !== '' ? error.name : 'SyntaxError'
  const errorCode = typeof error?.code === 'string' && error.code !== '' ? ` [${error.code}]` : ''
  const parts = [
    'PTC syntax diagnostic (Node stripTypeScriptTypes): ' +
      'your run_code program is syntactically invalid; no subagent/tool was called.',
    `${name}${errorCode}: ${errorMessage(error)}`,
  ]
  if (programLine !== undefined) {
    const parserDetail = parserLine !== undefined && parserLine !== programLine
      ? ` (parser line ${parserLine}, function-body wrapper offset ${failure.lineOffset})`
      : ''
    parts.push(`  at run_code program line ${programLine}${parserDetail}`)
  }
  if (sourceLine !== '' || caretLine !== '') {
    const frame = excerptAroundCaret(sourceLine, caretLine)
    parts.push(`    ${frame.source}`)
    parts.push(`    ${frame.caret}`)
  }
  if (frames.length > 0) {
    parts.push('  Stack (trimmed):')
    for (const frame of frames.slice(0, STACK_FRAME_LIMIT)) parts.push(`    ${frame}`)
  }
  parts.push(SYNTAX_HINT)
  let text = parts.join('\n')
  if (text.length > MAX_DIAGNOSTIC_CHARS) {
    text = `${text.slice(0, MAX_DIAGNOSTIC_CHARS - 32)}\n… [syntax diagnostics truncated]`
  }
  return text
}

function syntaxAugmentationFor(message, program) {
  if (typeof message !== 'string' || typeof program !== 'string') return null
  if (!message.startsWith('code run failed (exception):')) return null
  if (message.includes('PTC syntax diagnostic')) return null
  const firstLine = message.slice('code run failed (exception): '.length).split(/\r?\n/, 1)[0].trim()
  const diagnostics = formatPtcSyntaxDiagnostics(program, firstLine)
  if (diagnostics === '') return null
  const base = message.replace(/\s+$/, '')
  return { base, augmented: `${base}\n\n${diagnostics}` }
}

/**
 * Augment a run_code exception with syntax diagnostics when the failure came
 * from TypeScript stripping. Non-syntax exceptions (ToolCallError, TypeError at
 * runtime, timeouts) are returned unchanged. The original error object is
 * preserved where possible (same class/code/stack) and never retried.
 */
export function augmentRunCodeError(error, args) {
  if (error === null || typeof error !== 'object') return error
  const message = errorMessage(error)
  const program = typeof args?.code === 'string' ? args.code : undefined
  const augmentation = syntaxAugmentationFor(message, program)
  if (augmentation === null) return error
  const { base, augmented } = augmentation
  try {
    error.message = augmented
    if (typeof error.stack === 'string') {
      error.stack = error.stack.includes(base)
        ? error.stack.replace(base, augmented)
        : `${augmented}\n${error.stack}`
    }
    return error
  } catch {
    const wrapped = new Error(augmented, { cause: error })
    if (error.code !== undefined) wrapped.code = error.code
    return wrapped
  }
}

function callArguments(block) {
  if (block === null || typeof block !== 'object') return undefined
  if (typeof block.arguments === 'string') {
    try { return JSON.parse(block.arguments) } catch { return undefined }
  }
  return block.arguments !== null && typeof block.arguments === 'object' ? block.arguments : undefined
}

/**
 * Post-process a settled `ToolsService.execute(input)` batch (DSH rc.5 shape):
 * `{ results: [{ callId, result: { isError, error: { message, info }, content } }],
 *    additionalContexts, concluded }`.
 *
 * The top-level PTC tool is `run_code`; its root entry is not a registrations
 * clone, so the definition-level wrapper never sees it. Here the failed batch
 * result itself is augmented in place-by-copy: error.message and the model-facing
 * `content` text block both receive the bounded syntax diagnostic. Successful
 * calls, non-syntax failures, other tools, order, callIds, additionalContexts,
 * concluded and result metadata stay untouched. Input order is preserved and
 * nothing is retried. A frozen batch result is never mutated.
 */
export function augmentRunCodeBatchResult(batchResult, input) {
  if (batchResult === null || typeof batchResult !== 'object') return batchResult
  if (!Array.isArray(batchResult.results) || !Array.isArray(input?.calls)) return batchResult
  const runCodeCalls = new Map()
  for (const call of input.calls) {
    if (call !== null && typeof call === 'object' && call.name === 'run_code') runCodeCalls.set(call.id, call)
  }
  if (runCodeCalls.size === 0) return batchResult
  let changed = false
  const results = batchResult.results.map((entry) => {
    if (entry === null || typeof entry !== 'object') return entry
    const call = runCodeCalls.get(entry.callId)
    const result = entry.result
    if (call === undefined || result === null || typeof result !== 'object' || result.isError !== true) return entry
    const failureMessage = typeof result.error?.message === 'string' ? result.error.message : undefined
    const args = callArguments(call)
    const augmentation = syntaxAugmentationFor(failureMessage, typeof args?.code === 'string' ? args.code : undefined)
    if (augmentation === null) return entry
    const { base, augmented } = augmentation
    const content = Array.isArray(result.content)
      ? result.content.map((block) => {
          if (block === null || typeof block !== 'object' || block.type !== 'text' || typeof block.text !== 'string') return block
          const oldEnvelope = `Error: ${base}`
          if (block.text === oldEnvelope) return { ...block, text: `Error: ${augmented}` }
          if (block.text === base) return { ...block, text: augmented }
          if (block.text.includes(base)) return { ...block, text: block.text.replace(base, augmented) }
          return block
        })
      : result.content
    changed = true
    return {
      ...entry,
      result: {
        ...result,
        error: { ...result.error, message: augmented },
        content,
      },
    }
  })
  if (!changed) return batchResult
  return { ...batchResult, results }
}

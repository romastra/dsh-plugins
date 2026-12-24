// Explicit, harmless remote smoke test; not included in the automatic *.test.js suite.
// Set SSH_SMOKE_HOST to a host name from your hosts.toml; the default is a placeholder.
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { Config } from '../index.js';
import { runTask } from '../engine.js';
const requireDSH = createRequire(join(process.env.DSH_INSTALL_DIR, 'package.json'));
const yaml = requireDSH('js-yaml');
const patch = yaml.load(readFileSync(new URL('../cordis.patch.yml', import.meta.url), 'utf8'));
const config = Config(patch[0].insert[0].config);
const server = config.servers.find(item => item.name === 'ssh');
const outcome = await runTask({ server, toolName: 'ssh_exec_run_streaming',
  args: { host: process.env.SSH_SMOKE_HOST || 'node.example', command: "printf 'mcp-task-bridge-smoke\\n'", timeout: 20 },
  signal: new AbortController().signal, maxDurationMs: 60000,
  report: line => console.log(line),
});
console.log(JSON.stringify(outcome, null, 2));
if (outcome.status !== 'completed') process.exitCode = 1;
else {
  const delivered = JSON.parse(outcome.result);
  const value = delivered.structuredContent;
  if (delivered.execution !== 'task' || !delivered.task_id || value?.exit_code !== 0 || !value.stdout.includes('mcp-task-bridge-smoke')) process.exitCode = 2;
}

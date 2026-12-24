# voice-ext-inference

Qwen ASR 1.7B · Rig GPU

## Выбор микрофона / Choose a microphone

Нажмите **▾** рядом с микрофоном в поле ввода и выберите устройство по названию. Текущий выбор отмечен галочкой. Если названий пока нет, нажмите **Показать названия микрофонов** и разрешите доступ: диктовка при этом не начнётся.

Выбор запоминается отдельно в каждом браузере, включая DSH Desktop. Он применяется при обычном клике, записи с удержанием и диктовке ответов на вопросы. Если выбранный микрофон недоступен, запись не начнётся и плагин не переключится на другой. Для возврата к системному устройству выберите **Системный по умолчанию**.

Open **▾** next to the microphone and select an input by name. If names are hidden, **Show microphone names** requests access without starting dictation. The choice is kept in this browser and applies to click, hold-to-talk and question inputs. Selecting a specific device never falls back to another device. Choose **System default** to switch back to the browser’s usual input.

This bundle replaces `@local/local-parakeet`. Only one of the bundles should be enabled at a time. The recognition backend, routes, and GPU settings are unchanged. Device labels and the preference do not go to the recognition server.

## Удержание кнопки «Отправить» / Hold Send

На сенсорном экране движение в пределах 15% короткой стороны видимой области от точки первого касания не прерывает запись. Если отвести палец дальше, текущая запись отменяется, а её промежуточный текст удаляется из черновика, пока он не был отредактирован вручную. Удержание оставляет клавиатуру в исходном состоянии. Распознавание во время записи и полоса уровня звука сохраняются.

С настроенным узлом Rig можно записывать до 4 минут за раз. По достижении лимита появляется короткая подсветка и уведомление, а весь записанный фрагмент распознаётся без автоматической отправки сообщения. Если итоговый запрос не удался, можно повторить распознавание без повторной диктовки.

Остановка записи дожидается текущего промежуточного запроса. Если сервер Rig не отдаёт итог из-за пустого окна, плагин повторно распознаёт те же аудиоокна по порядку и сохраняет полученный текст. Окна, в которых модель не смогла подтвердить наличие или отсутствие речи, требуют проверки черновика перед отправкой. При другой ошибке можно повторить финальное распознавание прямо из строки состояния: запись не нужно делать заново.

## UI Zoom

The picker uses UI Zoom’s published CSS variables: the fixed panel uses viewport coordinates, while the controls inside follow the selected interface scale. The list scrolls within the available space. UI Zoom is optional; without it, both factors default to 1.

## Прямой pipeline Rig / Direct Rig pipeline (1.2.11 · ASR-first + priority)

Начиная с 1.2.8 браузер может отправлять финальную запись **напрямую** на узел Rig по HTTPS: DSH Host выдаёт короткоживущий Bearer-токен (HMAC-SHA256, TTL 120 с, claims `origin`, `sid`, `aud=dsh-voice-pipeline`, `scope=pipeline:transcribe`), а аудио кодируется в браузере (Opus 64 kbps через MediaRecorder `audio/webm;codecs=opus` либо FLAC через WebCodecs `AudioEncoder`, если `isConfigSupported({codec:'flac'})` подтверждает поддержку). AAC не используется. Host при этом не получает и не перекодирует аудио.

Ключи `pipeline` (все проверяются при создании контроллера; неизвестный ключ или выход за диапазон → `pipeline_config_invalid`):

| ключ | по умолчанию | смысл |
|---|---|---|
| `enabled` | `false` | включает прямой upload; при `false` всё работает по-старому (`/transcribe`) |
| `baseUrl` | — | необязателен при заданном верхнеуровневом `node`: выводится `https://<node>`. Явный override — только `https://host[:port]`, без пути/query/логина; HTTP допустим лишь с `allowInsecureHttp:true` (локальные тесты) |
| `tokenPath` | `/local-parakeet/pipeline/token` | same-origin маршрут выдачи токена |
| `tokenSecretFile` | — | 32-байтный секрет HMAC, читается общим `readSecret` (inode/link/size + грамматика), на сервере — переменная `PIPELINE_TOKEN_SECRET_FILE` |
| `tokenTtlSeconds` | `120` | 60–120 |
| `timeoutMs` | `180000` | таймаут браузерного POST |
| `dedupMode` | `async` | `async`\|`strict`\|`off`, всегда уходит заголовком `x-dedup-mode` |
| `earlySend` | `true` | ранняя отправка preview-текста до коррекции |
| `asyncFinal` | `true` | финальный ASR-черновик из job-роутов приходит раньше Gemma; Send разблокируется сразу после ASR. `false` — прежний синхронный `POST /v1/pipeline/transcribe` |
| `codec` | `auto` | `auto`\|`opus64`\|`flac` |
| `fallbackDirectAsr` | `true` | при сбое pipeline — оконный direct ASR, запись не теряется |
| `maxRecordingSeconds` | `240` | никогда не поднимает общий лимит записи |

Параллельный Opus-захват стартует только при `pipeline.enabled=true`; при выключенном pipeline плагин не создаёт второй AudioContext и не кодирует Opus.

Маршруты Host: `GET /local-parakeet/pipeline/token[?streamId=…]` (штатная авторизация, `cache-control: no-store`) и `GET /local-parakeet/pipeline/status` (только конфигурация и читаемость секрета, без обращения к серверу Rig и без внутренней топологии). `GET /status` дополнен блоком `pipeline` (включая `asyncFinal`); `maxRecordingSeconds` остаётся 240 независимо от pipeline.

Асинхронный финал (`asyncFinal:true`): браузер делает один `POST /v1/pipeline/jobs` (то же аудио, `Idempotency-Key`, `X-Stream-ID`, `X-ASR-Priority: interactive`), затем опрашивает `GET /v1/pipeline/jobs/<id>` каждые 350 мс; тот же `X-ASR-Priority` уходит и в каждый poll, и в финальный `ack`. Стадия `asr` отдаёт финальный текст Qwen3-ASR — он сразу вставляется в черновик, Send разблокируется, а Gemma-коррекция продолжается в фоне. После терминальной стадии браузер отправляет `POST /v1/pipeline/jobs/<id>/ack`. Просроченный 120-секундный токен обновляется на 401; потерянный ответ на upload повторяется с тем же `Idempotency-Key` и тем же телом, а сбой опроса повторяет только GET (аудио заново не отправляется). Если job-роут недоступен (404) или job не был принят, сохраняется прежний синхронный `POST /v1/pipeline/transcribe`; при сбое до ASR дальше работает оконный direct ASR.

Поведение:

- **Early-send.** Пока идёт запись и в композере есть preview-текст сверх исходного черновика, Send отправляет сообщение сразу: захват останавливается синхронно, `handoff='sent'`, ASR и коррекция только предлагают «Вставить исправление». Отправленное и отредактированное не перезаписывается.
- **Late correction.** Пока сообщение не отправлено, коррекция заменяет черновик только если он всё ещё равен вставленному ASR-тексту и принадлежит этой записи; после правки или отправки показывается чип вставки. Сбой/деградация коррекции не стирают ASR и не блокируют Send.
- **Dedup** — только бейдж «возможный дубль», отправку и вставку не блокирует.
- **Fallback.** `401/403/502/503/504`, сетевой сбой или `pipeline_*` → direct ASR по сохранённым PCM; окна уже отправленного не переотправляются. `fallback!='none'` (Gemma guard) — текст ASR без красной ошибки и с пометкой.
- **Priority (1.2.11).** Каждый preview-запрос и каждый финальный запрос (job upload, poll, ack, синхронный fallback, оконный direct ASR) несёт `X-ASR-Priority: interactive`, поэтому распознавание диктовки не уходит в bulk-очередь. Host проверяет значение (`interactive|bulk`, по умолчанию `interactive`) и передаёт его в farm; плагин всегда просит `interactive`, а неизвестное значение браузерного клиента схлопывается в `interactive` и не уходит наверх.

Требования к узлу Rig (вне этого пакета): reverse proxy на узле терминирует HTTPS с сертификатом для выбранного имени (пример — `node.example`) и маршрутизирует `/v1/pipeline/*` в pipeline gateway на loopback, а `/asr/*` и `/v1/audio/transcriptions` — в ASR farm на loopback. Host-процесс доверяет тому же корню через `rig.caFile` (публичный PEM bundle, например `<path-to-ca-bundle.pem>`); имя узла задаётся верхнеуровневым `node: node.example` и меняется в настройках («Rig node», перезапуск DSH). Проверка HMAC-токена (ожидаемый `aud`: `dsh-voice-pipeline`, `iss`: `dsh-voice-ext-inference`, `scope`: `pipeline:transcribe`) и CORS с точным origin DSH, заголовки `authorization, content-type, x-asr-priority, x-asr-phase, x-asr-utterance-id, x-asr-generation, idempotency-key, x-stream-id, x-dedup-mode, x-dictation-language`, при необходимости `Access-Control-Allow-Private-Network: true`. Готовый шлюз и порядок его включения поставляются отдельно от этого пакета.

### Настройки развёртывания

- `node` — DNS-имя узла Rig; в шаблоне `cordis.patch.yml` указан пример `node.example`.
- `rig.caFile` — путь к PEM bundle центра сертификации, которому доверяет узел (шаблон: `<path-to-ca-bundle.pem>`).
- `rig.secretFile` и `rig.secretFormat` — путь к файлу сервисного ключа и формат: `raw` (только ключ) или `env` (одна строка `KEY=<значение>`). Шаблон использует `env`; сам ключ в репозиторий не входит.
- `pipeline.tokenSecretFile` — путь к файлу секрета HMAC для короткоживущих токенов; на сервере ему соответствует `PIPELINE_TOKEN_SECRET_FILE`.


## Дубликаты: ровно одна вставка на take / Exactly-once insertion (1.2.10)

Один take получает ровно одну вставку финального ASR-текста и ровно одну замену коррекцией. Это обеспечивают четыре независимых механизма:

1. **Ledger take.** `createTakeInsertion(takeId)` хранит `asrApplied/asrDraft/asrRevision/correctionApplied` и флаги обработки стадий. Повторный callback, повторный poll или второй finish получают уже зафиксированное состояние (`claimAsrStage`/`claimCorrectionStage`), а не вставляют ещё раз. `asrApplied` ставится только после успешной вставки.
2. **Идемпотентный finish и job.** У take один `finishPromise` (Stop, Send, лимит, повторный Stop видят его) и один `jobPromise` (аудио не загружается вторым job'ом). Явный ручной retry после неудачи переоткрывает стадии через `resetTakeStages`.
3. **Транзакционная вставка.** Перед вставкой проверяются `insertion`/`insertionDraft`/текущий draft и revision. Если `insertText` бросил или вернул отказ, решение принимается по фактическому черновику: изменился — повтора нет (даже при частичной вставке), не изменился — допустим один fresh-caret ввод. Успех фиксирует точный `asrDraft` и revision, поэтому коррекция заменяет именно его и никогда не дописывает рядом.
4. **Streaming без конкатенации.** ASR и коррекция всегда делают полную замену `composeStreamDraft(baseDraft, '', text)`; preview-текст не приклеивается к новому результату.

ASR-first сохранён: ASR-черновик появляется до Gemma, Send не ждёт коррекцию, после Send/правки коррекция — только предложение «Вставить исправление». Легитимный повтор фразы в речи не вырезается.

### Диагностика `lastTake`

Inspect-статус плагина отдаёт `lastTake` без текстов: `takeId, jobId, stopCalls, finishCalls, submitCalls, asrStageCallbacks, correctionStageCallbacks, asrApplied, correctionApplied, asrTextLength, composerBeforeLength, composerAfterLength, insertionMethod, draftRevisionBefore, draftRevisionAfter, jobDraftDuplicateHint`.

`jobDraftDuplicateHint` — только диагностика: если структурный повтор уже есть в `draftText` от job, это `{hint:true, reason:'repeat_sentence'|'repeat_prefix'}`, и текст при этом **не** переписывается. Такой случай относится к server/farm, а не к плагину.

`insertionMethod` принимает `streaming-replace | insertion | fresh-insert | fresh-insert-after-noop | none`. Два `asrStageCallbacks` при `asrApplied:true` означают повторный callback, который был проигнорирован, а не двойную вставку.


## Дубль после ASR-first: commit gate и structural guard (1.2.12)

Разбор живого случая (take `39dd3008…`, job `job-0d064066db014d49`, 2026-12-11): raw ASR — 127 символов, композер после ASR — 127, отправленное сообщение — те же 127 символов дважды (255). Один stop, один finish, один ASR-stage, одна замена коррекцией, `jobDraftDuplicateHint: false`. То есть клиент вставил текст **один раз**, а удвоение пришло вместе с payload'ом коррекции; серверный `guard()` его пропускает, если в тексте нет цифр (длина 2× ≤ 2.5×, 8-граммы повторяются 2 раза, а не 3).

Что добавлено в 1.2.12:

1. **Один commit gate на take** (`commitGate`): если ASR уже применён (`asrApplied`), любой поздний sync/direct результат не вставляется — только «оставить как есть»; после Send — только предложение.
2. **Fallback suppression** (`fallbackDecision`): сбой pipeline после применённой ASR-стадии не запускает второй финальный ASR и не пере upload'ит аудио; повторный sync внутри job-маршрута тоже запрещён, пока `asrApplied`.
3. **Structural guard для коррекции** (`correctionGuard`): если исправление — это чистый ASR-текст, повторённый целиком, автозамена не выполняется; текст остаётся предложением «Вставить исправление». Легитимный повтор в raw ASR (текст уже с повтором) не блокируется, ничего не вырезается.
4. **Диагностика raw vs composer** в `lastTake`: `asrDraft` (до 280 символов), `asrDraftLength`, `asrDraftFingerprint`, `jobDraftTextLength`, `jobDraftTextFingerprint`, `jobDraftDuplicateHint`, `correctionTextLength`, `correctionDuplicateHint`, `correctionDecision`, `composerFinalLength`, `fallbackPath` (`job | sync | direct-after-job | none`). В настройках плагина — кнопка **Copy last-take diagnostics** (JSON без полного текста, только bounded ASR-префикс).

Как читать: `composerFinalLength ≈ 2 × asrTextLength` при `jobDraftDuplicateHint.hint: false` = удвоение пришло от коррекции (server/farm follow-up). `asrDraftFingerprint` = `jobDraftTextFingerprint` и `composerAfterLength = asrTextLength` = клиент вставил ровно один экземпляр.

## 1.4.2 — one-shot ручные вставки, blocked-notice, тройные дубли

База: 1.4.1 (DSH 0.3.0). ТЗ называло сборку 1.3.1, но фактически установленная версия уже была 1.4.1, поэтому исправление выпущено как 1.4.2 с сохранением всех изменений 1.4.x.

1. **Blocked correction не предлагается для вставки.** Если структурный guard заблокировал коррекцию (`outcome=correction-blocked-structural_duplicate`), UI показывает только read-only уведомление `status.correctionBlocked` (`phase: 'blocked'`), без кнопки «Вставить исправление». Полный заблокированный текст в `state.message` не попадает.
2. **Ручные кнопки — one-shot ledger на take** (`createManualInsertState`, `beginManualInsert`, `finishManualInsert`): состояния `idle → applying → applied | blocked | rejected`, счётчик `clicks` учитывает все клики, включая проигнорированные. Повторный/быстрый клик при `applying`/`applied` не вызывает вставку; кнопки получают `disabled` после первой попытки. Успех или блокировка одного источника не открывают другой.
3. **Замена ASR-span вместо append.** Ручная «Вставить исправление» при применённом ASR заменяет ровно сохранённый ASR-черновик (`insertionState.asrDraft`) через `setDraft` (streaming — `composeStreamDraft(baseDraft,'',text)`; non-streaming — исходный span), а не дописывает в каретку. Если черновик уже не равен ASR-черновику (правка) — fail-closed (`rejected`), без записи. Слепая вставка в каретку остаётся только для уже отправленного take (`handoff='sent'`) и для pending (ASR не был применён).
4. **Диагностика `lastTake`**: `manualInsertSource`, `manualInsertClicks`, `manualInsertApplied`, `manualInsertStatus`, `manualInsertReason`, `manualInsertComposerBeforeLength/AfterLength`, `manualInsertDraftRevisionBefore/After`; `composerFinalLength` заполняется и после blocked/suggestion, и после ручной операции.
5. **Детектор трёх копий**: `draftDuplicateHint` теперь распознаёт `near_triple` (три почти одинаковых блока) и точный тройной `repeat_prefix`; near-triple проверяется раньше near-duplicate. Это только блокировка автозамены, текст не вырезается.
6. **Server/farm guard** в `pipeline/server.py`: `structural_duplicate(draft, corr)` отклоняет удвоенную/near-duplicate коррекцию с `reason='structural_duplicate'` (`fallback='gemma_guard'`), сырой ASR сохраняется; счётчик `stats.structural_duplicate`. Легитимные повторы в речи проходят.

## Build

Run `node build.mjs` in the package directory to create or verify the immutable Client artifact. There are no install scripts or new runtime dependencies. The package ships only the current browser artifact, `client-1.4.2.js`; the browser source is `client.js` with the self-contained feature modules inlined at build time. `build.mjs` refuses to overwrite an existing artifact whose bytes differ, so bump `clientArtifactVersion` (and keep `exports["./client"]`, `files`, `VERSION` in `index.js` and the `version` constant in `client.js` in sync) when browser source changes.

## DSH 0.3.0-rc.4 — 1.4.1

Версия **1.4.1**: `engines.dsh` расширен до `>=0.3.0-rc.1 <0.4.0`. Изменений API не требуется; логика плагина не менялась. Синхронизированы `VERSION` в `index.js`, Inspect `version` в `client.js` и `clientArtifactVersion`; браузерный артефакт пересобран как `client-1.4.1.js` (`node build.mjs`), обновлены `exports`/`files`. Проверка: `node --check client-1.4.1.js`; тесты — **151/151** (запущены во временной копии с тестами из `default-workspace/voice-ext-inference`, ожидания версии в копии обновлены на 1.4.1; в staging-копии пакета тестовые файлы по путям `../*.test.mjs` отсутствуют). Живая диктовка и Desktop в 0.3.0-rc.4 не проверялись.

## DSH 0.3.0

Версия **1.4.0**: `engines.dsh` — `0.3.0-rc.1`, браузерный артефакт пересобран как `client-1.4.0.js` (`clientArtifactVersion: 1.4.0`).

- В `inject` браузерной половины добавлен `'uiSession.sessionStatus'`: 0.3.0 отдаёт статус сессии как вложенный сервис `ctx.uiSession.sessionStatus` и требует его явно объявить. В 0.2.2 вызов проходил без объявления, в 0.3.0 это ошибка `cannot get property "uiSession.sessionStatus" without inject`.
- Хост-маршрут `/local-parakeet` регистрируется в `ctx.webServer` с `auth: 'required'`: в 0.3.0 аутентификацию префиксного маршрута выполняет сам `webServer`/`connection` (`webserver/authorize`).
- `connection.requestRejection` в 0.3.0 отсутствует — удалён ещё до 0.3.0 (не регрессия этого обновления). Адаптер больше не требует его наличия; если хост-обвязка всё же передаёт такой хук, дополнительная проверка сохраняется.
- Speech-to-text seam не изменился: в 0.3.0 это `ctx.speechToText.register(provider)` (`@deepseek-ai/dsh-experimental-speech-to-text` 0.3.0-rc.1); плагин, как и раньше, публикует собственный маршрут `/local-parakeet` и не регистрируется в seam.
- Проверено на изолированном DSH 0.3.0-rc.1: плагин активируется, маршрут регистрируется. Живая диктовка (GPU/Rig) в проверочном профиле не выполнялась.

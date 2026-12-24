window.__ModuleLoader__.load({
  id: 'voice-ext-inference',
  factory(require) {
    const React = require('react');
    const ReactDOM = require('react-dom');
    const h = React.createElement;
    const { useCallback, useEffect, useRef, useState, useSyncExternalStore } = React;

    const NS = 'local-parakeet';
    const ROUTE = '/local-parakeet';
    // A hesitation is not an utterance boundary. Keep several seconds of
    // thinking time in the same recognition window instead of freezing a fragment.
    const STREAM_PAUSE_MS = 5000;
    const SPEECH_RMS = 0.008;

    const DICTS = {
      en: {
        'mic.start': 'Dictate a prompt',
        'mic.stop': 'Stop recording',
        'mic.processing': 'Transcribing…',
        'mic.pending': 'Insert or dismiss the transcript first',
        'status.recording': 'Recording… {seconds}s · click the microphone to stop',
        'status.processing': 'Transcribing with NVIDIA PARAKEET…',
        'status.done': 'Added: {text}',
        'status.pending': 'Transcript ready: {text}',
        'status.insert': 'Insert',
        'status.dismiss': 'Dismiss',
        'error.tooShort': 'The recording is too short. Try again.',
        'error.empty': 'NVIDIA PARAKEET did not recognize any speech. Try speaking more clearly.',
        'error.insert': 'The transcript could not be inserted into the composer. The draft changed while recording; try again.',
        'error.micDenied': 'Allow microphone access in your browser settings.',
        'error.micMissing': 'No microphone was found.',
        'error.micUnsupported': 'This browser does not expose a microphone to the page. Use the Web GUI over localhost or HTTPS.',
        'error.notPrepared': 'The existing Windows Parakeet installation is not ready.',
        'error.preparing': 'The existing Windows installation is being validated. Wait for it to finish.',
        'error.worker': 'The local recognizer could not start.',
        'error.network': 'Could not reach the local voice service. Check the DSH Web connection.',
        'error.generic': 'Voice input failed.',
        'error.submitUnsupported': 'Voice input cannot safely stop on Send in this DSH version. Reload the page or update the plugin.',
        'status.notSent': 'Message not sent: the final transcript could not be committed. Check the voice status and insert the text before sending again.',
        'prepare.title': 'Local NVIDIA PARAKEET (multilingual)',
        'prepare.description': 'The multilingual NVIDIA PARAKEET model uses the existing shared Windows worker on the DSH host (CPU, 6 threads). Phone audio goes only to that computer, without cloud recognition.',
        'prepare.model': 'Model: {model}',
        'prepare.size': 'Installed model size: ~{size} MB',
        'prepare.sizeUnknown': 'Installed model size: reported by Windows runtime',
        'prepare.hint': 'Validate the existing Windows installation; nothing is downloaded or installed here. The shared worker loads the model lazily on the first transcription.',
        'prepare.start': 'Validate installation',
        'prepare.retry': 'Retry',
        'prepare.readyAction': 'Start recording',
        'prepare.preparing': 'Validating…',
        'prepare.ready': 'Installation validated; the model loads on first transcription.',
        'prepare.error': 'Could not validate the existing Windows installation.',
        'prepare.close': 'Close',
        'prepare.phase.checking': 'Checking the existing Windows runtime…',
        'prepare.phase.installing': 'Validating the installed Windows runtime…',
        'prepare.phase.downloading': 'Validating installed model {model}…',
        'prepare.phase.ready': 'Installation validated; the model loads on first transcription.',
        'prepare.phase.error': 'Installation validation failed.',
      },
      ru: {
        'mic.start': 'Надиктовать промпт',
        'mic.stop': 'Остановить запись',
        'mic.processing': 'Распознаю…',
        'mic.pending': 'Сначала вставьте или скройте распознанный текст',
        'status.recording': 'Запись… {seconds} с · нажмите микрофон, чтобы остановить',
        'status.processing': 'Распознаю через NVIDIA PARAKEET…',
        'status.done': 'Добавлено: {text}',
        'status.pending': 'Текст готов: {text}',
        'status.insert': 'Вставить',
        'status.dismiss': 'Скрыть',
        'error.tooShort': 'Запись слишком короткая. Попробуйте ещё раз.',
        'error.empty': 'NVIDIA PARAKEET не распознал речь. Попробуйте сказать чётче.',
        'error.insert': 'Не удалось вставить текст в поле ввода: черновик изменился во время записи. Попробуйте ещё раз.',
        'error.micDenied': 'Разрешите доступ к микрофону в настройках браузера.',
        'error.micMissing': 'Микрофон не найден.',
        'error.micUnsupported': 'Браузер не даёт странице доступ к микрофону. Откройте Web GUI через localhost или HTTPS.',
        'error.notPrepared': 'Установленная Windows-модель Parakeet пока не готова.',
        'error.preparing': 'Проверяется существующая Windows-установка. Дождитесь окончания проверки.',
        'error.worker': 'Локальный распознаватель не запустился.',
        'error.network': 'Не удалось связаться с локальным сервисом распознавания. Проверьте DSH Web.',
        'error.generic': 'Не удалось выполнить голосовой ввод.',
        'error.submitUnsupported': 'В этой версии DSH не удалось подключить безопасную остановку записи при отправке. Обновите страницу или плагин.',
        'status.notSent': 'Сообщение не отправлено: не удалось вставить итоговую расшифровку. Проверьте статус записи и текст перед повторной отправкой.',
        'prepare.title': 'Локальный NVIDIA PARAKEET · многоязычный',
        'prepare.description': 'Многоязычная модель NVIDIA PARAKEET использует уже установленный общий Windows-воркер на компьютере с DSH (CPU, 6 потоков). Аудио с телефона передаётся только ему, без облачного распознавания.',
        'prepare.model': 'Модель: {model}',
        'prepare.size': 'Размер установленной модели: ~{size} МБ',
        'prepare.sizeUnknown': 'Размер установленной модели: указан в Windows-среде',
        'prepare.hint': 'Проверяется уже установленная Windows-модель: здесь ничего не скачивается и не устанавливается. Общий воркер загружает модель только при первом запросе распознавания.',
        'prepare.start': 'Проверить установку',
        'prepare.retry': 'Повторить',
        'prepare.readyAction': 'Начать запись',
        'prepare.preparing': 'Проверка…',
        'prepare.ready': 'Установка проверена; модель загрузится при первом распознавании.',
        'prepare.error': 'Не удалось проверить существующую Windows-установку.',
        'prepare.close': 'Закрыть',
        'prepare.phase.checking': 'Проверяю существующую Windows-среду…',
        'prepare.phase.installing': 'Проверяю установленную Windows-среду…',
        'prepare.phase.downloading': 'Проверяю установленную модель {model}…',
        'prepare.phase.ready': 'Установка проверена; модель загрузится при первом распознавании.',
        'prepare.phase.error': 'Не удалось проверить установку.',
      },
      zh: {
        'mic.start': '语音听写',
        'mic.stop': '停止录音',
        'mic.processing': '正在识别…',
        'mic.pending': '请先插入或关闭识别结果',
        'status.recording': '录音中… {seconds} 秒 · 点击麦克风停止',
        'status.processing': '正在使用 NVIDIA PARAKEET 识别…',
        'status.done': '已添加：{text}',
        'status.pending': '识别结果：{text}',
        'status.insert': '插入',
        'status.dismiss': '关闭',
        'error.tooShort': '录音太短，请重试。',
        'error.empty': 'NVIDIA PARAKEET 未识别到语音，请说得更清楚一些。',
        'error.insert': '无法将识别结果插入输入框：录音期间草稿已更改，请重试。',
        'error.micDenied': '请在浏览器设置中允许使用麦克风。',
        'error.micMissing': '未找到麦克风。',
        'error.micUnsupported': '当前浏览器不允许页面使用麦克风。请通过 localhost 或 HTTPS 打开 Web GUI。',
        'error.notPrepared': '现有 Windows Parakeet 安装尚未就绪。',
        'error.preparing': '正在验证现有 Windows 安装，请等待完成。',
        'error.worker': '本地识别器未能启动。',
        'error.network': '无法连接本地语音服务，请检查 DSH Web。',
        'error.generic': '语音输入失败。',
        'error.submitUnsupported': '此 DSH 版本无法在发送前安全地停止录音。请刷新页面或更新插件。',
        'status.notSent': '消息未发送：无法插入最终识别文本。请检查录音状态和文本后再发送。',
        'prepare.title': '本地 NVIDIA PARAKEET（多语言）',
        'prepare.description': '多语言 NVIDIA PARAKEET 模型使用 DSH 主机上已安装的共享 Windows 工作进程（CPU，6 线程）。手机音频仅发送至该计算机，不使用云端识别。',
        'prepare.model': '模型：{model}',
        'prepare.size': '已安装模型大小：约 {size} MB',
        'prepare.sizeUnknown': '已安装模型大小：由 Windows 环境报告',
        'prepare.hint': '仅验证现有 Windows 安装；此处不会下载或安装任何内容。共享工作进程仅在首次识别请求时延迟加载模型。',
        'prepare.start': '验证安装',
        'prepare.retry': '重试',
        'prepare.readyAction': '开始录音',
        'prepare.preparing': '验证中…',
        'prepare.ready': '安装已验证；模型将在首次识别时加载。',
        'prepare.error': '无法验证现有 Windows 安装。',
        'prepare.close': '关闭',
        'prepare.phase.checking': '正在检查现有 Windows 环境…',
        'prepare.phase.installing': '正在验证已安装的 Windows 环境…',
        'prepare.phase.downloading': '正在验证已安装的模型 {model}…',
        'prepare.phase.ready': '安装已验证；模型将在首次识别时加载。',
        'prepare.phase.error': '安装验证失败。',
      },
    };

    Object.assign(DICTS.en, {
      'status.autoSend': 'Sending in {seconds}s · focus the text field to review',
      'status.cancelAutoSend': 'Cancel auto-send',
      'status.limitProcessing': 'Recording limit reached ({time}). Finishing transcription…',
      'status.limitDone': 'Recording stopped at {time}. The transcript is in your draft.',
      'status.limitPending': 'Recording stopped at {time}. Ready to insert: {text}',
      'status.limitFailed': 'Recording stopped at {time}. {error}',
      'status.retryFinal': 'Retry transcription',
      'status.discardTake': 'Discard recording',
      'status.finalUncertain': 'No text was recognized in some audio segments. Review the transcript before sending.',
      'error.rigFinal': 'The Rig server could not finish transcribing. Your recording is kept for retry.',
      'error.rigBusyFinal': 'The Rig server is temporarily busy. Your recording is kept for retry.',
      'hold.unavailable': 'Voice input is unavailable while this field is busy. Finish the current recording/submission or answer the pending question.',
    });
    Object.assign(DICTS.ru, {
      'status.autoSend': 'Отправка через {seconds} с · фокус в поле отменит её',
      'status.cancelAutoSend': 'Не отправлять',
      'status.limitProcessing': 'Достигнут лимит {time}. Завершаю распознавание…',
      'status.limitDone': 'Запись остановлена на {time}. Текст в черновике.',
      'status.limitPending': 'Запись остановлена на {time}. Готово к вставке: {text}',
      'status.limitFailed': 'Запись остановлена на {time}. {error}',
      'status.retryFinal': 'Повторить распознавание',
      'status.discardTake': 'Удалить запись',
      'status.finalUncertain': 'В некоторых фрагментах речь не распознана. Проверьте текст перед отправкой.',
      'error.rigFinal': 'Сервер Rig не смог завершить распознавание. Запись сохранена для повтора.',
      'error.rigBusyFinal': 'Сервер Rig временно занят. Запись сохранена для повтора.',
      'hold.unavailable': 'Поле ввода сейчас занято. Завершите текущую запись/отправку или ответьте на ожидающий вопрос, затем повторите удержание.',
    });
    Object.assign(DICTS.zh, {
      'status.autoSend': '{seconds} 秒后发送 · 点击文本框可取消',
      'status.cancelAutoSend': '取消自动发送',
      'status.limitProcessing': '已达录音上限（{time}），正在完成识别…',
      'status.limitDone': '录音在 {time} 停止，识别文本已放入草稿。',
      'status.limitPending': '录音在 {time} 停止，可插入识别结果：{text}',
      'status.limitFailed': '录音在 {time} 停止。{error}',
      'status.retryFinal': '重试识别',
      'status.discardTake': '丢弃录音',
      'status.finalUncertain': '部分录音未识别出文字，请在发送前检查识别结果。',
      'error.rigFinal': 'Rig 服务器未能完成识别。录音已保留，可重试。',
      'error.rigBusyFinal': 'Rig 服务器暂时繁忙。录音已保留，可重试。',
      'hold.unavailable': '输入框当前正忙。请先结束录音或发送，或回答待处理的问题，然后重试。',
    });

    Object.assign(DICTS.en, {
      'status.correcting': 'Refining the transcript… the message can already be sent',
      'status.suggestion': 'Correction ready: {text}',
      'status.suggestionEmpty': 'No correction text arrived; the sent message stays as it was.',
      'status.insertCorrection': 'Insert correction',
      'status.correctionBlocked': 'Correction blocked: it repeats the transcript. The draft is unchanged.',
      'status.duplicate': 'possible duplicate',
      'status.degraded': 'correction unavailable, ASR text',
      'status.directFallback': 'Pipeline unavailable; transcribed directly.',
      'status.echoHint': 'Audio went straight to the pipeline server.',
    });
    Object.assign(DICTS.ru, {
      'status.correcting': 'Уточняю текст… сообщение уже можно отправлять',
      'status.suggestion': 'Готово уточнение: {text}',
      'status.suggestionEmpty': 'Уточнение не пришло; отправленное сообщение не меняется.',
      'status.insertCorrection': 'Вставить исправление',
      'status.correctionBlocked': 'Коррекция заблокирована: она повторяет распознанный текст. Черновик не изменён.',
      'status.duplicate': 'возможный дубль',
      'status.degraded': 'коррекция недоступна, текст ASR',
      'status.directFallback': 'Pipeline недоступен; текст распознан напрямую.',
      'status.echoHint': 'Аудио ушло напрямую на сервер pipeline.',
    });
    Object.assign(DICTS.zh, {
      'status.correcting': '正在润色文本…消息已可发送',
      'status.suggestion': '修正已就绪：{text}',
      'status.suggestionEmpty': '未收到修正文本；已发送的消息保持不变。',
      'status.insertCorrection': '插入修正',
      'status.correctionBlocked': '修正已阻止：它重复了识别文本。草稿未改动。',
      'status.duplicate': '可能重复',
      'status.degraded': '修正不可用，使用识别文本',
      'status.directFallback': 'Pipeline 不可用；已直接识别。',
      'status.echoHint': '音频已直接发送至 pipeline 服务器。',
    });

    applyRigCopy(DICTS);
    applyMicrophoneCopy(DICTS);

    const STYLE = `
      /* Browser pan/zoom ownership is decided before PointerDown. Limit this
         to the native primary action in a composer that provides hold-to-talk. */
      [data-composer-card]:has([data-dsh-lp-hold]) button[aria-busy][aria-label]:not(.dsh-lp-mic) {
        touch-action: none;
        -webkit-touch-callout: none;
      }
      .dsh-lp-limit-flash {
        position: fixed; inset: 0; z-index: 10000; pointer-events: none;
        background: color-mix(in srgb, var(--dsw-alias-brand-primary) 16%, transparent);
        box-shadow: inset 0 0 0 4px var(--dsw-alias-brand-primary);
        animation: dsh-lp-limit-flash 640ms ease-out both;
      }
      @keyframes dsh-lp-limit-flash { 0% { opacity: 0; } 20% { opacity: .82; } 100% { opacity: 0; } }
      @media (prefers-reduced-motion: reduce) { .dsh-lp-limit-flash { display: none; } }
      .dsh-lp-mic.dsh-lp-device-trigger { width: 24px; margin-left: 1px; }
      .dsh-lp-device-trigger[aria-expanded="true"] {
        background: var(--dsw-alias-bg-layer-2);
        color: var(--dsw-alias-label-primary);
      }
      .dsh-lp-device-menu {
        /* Match UI Zoom's viewport coordinate layer, not the scaled document. */
        zoom: var(--dsh-ui-zoom-inverse, 1);
        position: fixed; z-index: 10000; box-sizing: border-box; margin: 0;
        overflow-x: hidden; overflow-y: auto; overscroll-behavior: contain;
        padding: calc(6px * var(--dsh-ui-zoom-factor, 1));
        border-radius: calc(12px * var(--dsh-ui-zoom-factor, 1));
        border: 1px solid var(--dsw-alias-border-l1);
        background: var(--dsw-alias-bg-overlay); color: var(--dsw-alias-label-primary);
        box-shadow: 0 8px 24px color-mix(in srgb, var(--dsw-alias-label-primary) 16%, transparent);
        font-size: 13px; line-height: 18px; overflow-wrap: anywhere;
      }
      .dsh-lp-device-content { zoom: var(--dsh-ui-zoom-factor, 1); }
      .dsh-lp-device-menu:focus { outline: none; }
      .dsh-lp-device-title { margin: 5px 8px 4px; font-weight: 600; }
      .dsh-lp-device-options { display: grid; grid-template-columns: minmax(0, 1fr); gap: 2px; }
      .dsh-lp-device-option {
        appearance: none; display: flex; align-items: center; gap: 8px; box-sizing: border-box;
        width: 100%; min-width: 0; min-height: 32px; padding: 5px 8px; border: 0; border-radius: 6px;
        background: transparent; color: inherit; font: inherit; text-align: left;
        overflow-wrap: anywhere; cursor: pointer;
      }
      .dsh-lp-device-option[aria-pressed="true"], .dsh-lp-device-option:hover:not(:disabled) {
        background: var(--dsw-alias-bg-layer-2);
      }
      .dsh-lp-device-menu button:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: -2px; }
      .dsh-lp-device-option:disabled, .dsh-lp-device-action[aria-disabled="true"] { opacity: .65; cursor: wait; }
      .dsh-lp-device-check { width: 1em; flex: 0 0 auto; color: var(--dsw-alias-brand-primary); }
      .dsh-lp-device-info { margin: 6px 8px; overflow-wrap: anywhere; color: var(--dsw-alias-label-secondary); }
      .dsh-lp-device-info[role="alert"] { color: var(--dsw-alias-state-error-primary); }
      .dsh-lp-device-action { margin: 4px 8px; max-width: calc(100% - 16px); white-space: normal; overflow-wrap: anywhere; }
      @media (pointer: coarse) {
        .dsh-lp-mic.dsh-lp-device-trigger { width: 36px; min-height: 32px; }
        .dsh-lp-device-option { min-height: 40px; }
      }
      .dsh-lp-mic {
        appearance: none;
        border: 1px solid transparent;
        background: transparent;
        color: var(--dsw-alias-label-secondary);
        width: 28px;
        height: 28px;
        padding: 0;
        border-radius: 8px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        transition: background .15s ease, color .15s ease, border-color .15s ease;
      }
      .dsh-lp-mic:hover:not(:disabled) {
        background: var(--dsw-alias-bg-layer-2);
        color: var(--dsw-alias-label-primary);
      }
      .dsh-lp-mic:focus-visible {
        outline: 2px solid var(--dsw-alias-brand-primary);
        outline-offset: 1px;
      }
      .dsh-lp-mic:disabled { cursor: progress; opacity: .65; }
      .dsh-lp-mic-rec {
        color: var(--dsw-alias-state-error-primary);
        background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 13%, transparent);
        border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 35%, transparent);
      }
      .dsh-lp-spin { animation: dsh-lp-spin 1s linear infinite; }
      @keyframes dsh-lp-spin { to { transform: rotate(360deg); } }
      .dsh-lp-status {
        display: inline-flex;
        align-items: center;
        gap: 8px;
        max-width: 100%;
        min-height: 26px;
        padding: 3px 10px;
        border: 1px solid var(--dsw-alias-border-l1);
        border-radius: 999px;
        background: var(--dsw-alias-bg-layer-1);
        color: var(--dsw-alias-label-secondary);
        font-size: 12px;
        line-height: 18px;
      }
      .dsh-lp-status-rec { color: var(--dsw-alias-state-error-primary); }
      .dsh-lp-status-err { color: var(--dsw-alias-state-error-primary); border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 35%, transparent); }
      .dsh-lp-status-ok { color: var(--dsw-alias-state-success-primary); }
      .dsh-lp-status-pending { color: var(--dsw-alias-state-warn-primary); border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 35%, transparent); }
      .dsh-lp-status { box-sizing: border-box; align-self: flex-start; }
      .dsh-lp-status-text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
      .dsh-lp-status-err .dsh-lp-status-text,
      .dsh-lp-status-pending .dsh-lp-status-text,
      .dsh-lp-status-limit .dsh-lp-status-text,
      .dsh-lp-status-uncertain .dsh-lp-status-text { white-space: normal; overflow-wrap: anywhere; }
      .dsh-lp-dot {
        width: 7px; height: 7px; border-radius: 999px;
        background: currentColor; flex: 0 0 auto;
      }
      .dsh-lp-dot-rec { animation: dsh-lp-pulse 1.15s ease-in-out infinite; }
      @keyframes dsh-lp-pulse { 0%, 100% { opacity: 1; } 50% { opacity: .3; } }
      .dsh-lp-dismiss {
        appearance: none; border: 0; background: transparent; color: inherit;
        width: 18px; height: 18px; padding: 0; border-radius: 999px;
        font-size: 14px; line-height: 1; cursor: pointer; opacity: .7;
      }
      .dsh-lp-dismiss:hover { opacity: 1; background: var(--dsw-alias-bg-layer-2); }
      .dsh-lp-insert {
        appearance: none;
        border: 1px solid currentColor;
        background: transparent;
        color: inherit;
        height: 20px;
        padding: 0 7px;
        border-radius: 999px;
        font: inherit;
        font-size: 11px;
        line-height: 18px;
        cursor: pointer;
        flex: 0 0 auto;
      }
      .dsh-lp-insert:hover { background: var(--dsw-alias-bg-layer-2); }
      .dsh-lp-backdrop {
        position: fixed;
        inset: 0;
        z-index: 10000;
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 24px;
        background: var(--dsw-alias-bg-overlay);
        background: color-mix(in srgb, var(--dsw-alias-state-idle-primary) 35%, transparent);
        backdrop-filter: blur(2px);
      }
      .dsh-lp-dialog {
        width: min(480px, 100%);
        max-height: min(640px, 90vh);
        overflow: auto;
        display: flex;
        flex-direction: column;
        gap: 12px;
        padding: 20px;
        border: 1px solid var(--dsw-alias-border-l1);
        border-radius: 14px;
        background: var(--dsw-alias-bg-overlay);
        color: var(--dsw-alias-label-primary);
        box-shadow: 0 18px 60px color-mix(in srgb, var(--dsw-alias-label-primary) 22%, transparent);
        font-size: 14px;
        line-height: 20px;
      }
      .dsh-lp-dialog h2 { margin: 0; font-size: 17px; line-height: 24px; font-weight: 600; }
      .dsh-lp-dialog p { margin: 0; color: var(--dsw-alias-label-secondary); }
      .dsh-lp-field { display: flex; flex-direction: column; gap: 6px; margin-top: 2px; }
      .dsh-lp-field label { font-size: 12px; font-weight: 600; color: var(--dsw-alias-label-secondary); }
      .dsh-lp-input {
        width: 100%;
        box-sizing: border-box;
        padding: 8px 10px;
        border: 1px solid var(--dsw-alias-border-l1);
        border-radius: 8px;
        background: var(--dsw-alias-bg-layer-1);
        color: var(--dsw-alias-label-primary);
        font: inherit;
        font-size: 13px;
      }
      .dsh-lp-input:focus { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 0; border-color: transparent; }
      .dsh-lp-hint { font-size: 12px; line-height: 17px; color: var(--dsw-alias-label-secondary); }
      .dsh-lp-model {
        display: flex;
        flex-direction: column;
        gap: 2px;
        padding: 8px 10px;
        border: 1px solid var(--dsw-alias-border-l1);
        border-radius: 8px;
        background: var(--dsw-alias-bg-layer-1);
        font-size: 13px;
      }
      .dsh-lp-prepare-status {
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 8px 10px;
        border: 1px solid var(--dsw-alias-border-l1);
        border-radius: 8px;
        background: var(--dsw-alias-bg-layer-1);
        color: var(--dsw-alias-label-secondary);
        font-size: 13px;
        line-height: 18px;
        word-break: break-word;
      }
      .dsh-lp-prepare-status .dsh-lp-dot { background: currentColor; }
      .dsh-lp-error { font-size: 12px; line-height: 17px; color: var(--dsw-alias-state-error-primary); }
      .dsh-lp-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 4px; }
      .dsh-lp-button {
        appearance: none;
        border: 1px solid var(--dsw-alias-border-l1);
        background: var(--dsw-alias-bg-layer-1);
        color: var(--dsw-alias-label-primary);
        border-radius: 8px;
        padding: 6px 12px;
        font: inherit;
        font-size: 13px;
        cursor: pointer;
      }
      .dsh-lp-button:hover:not(:disabled) { background: var(--dsw-alias-bg-layer-2); }
      .dsh-lp-button:disabled { cursor: progress; opacity: .65; }
      .dsh-lp-button-primary {
        border-color: var(--dsw-alias-brand-primary);
        background: var(--dsw-alias-brand-primary);
        color: var(--dsw-alias-bg-base);
      }
      .dsh-lp-button-primary:hover:not(:disabled) {
        background: var(--dsw-alias-brand-primary);
        opacity: .9;
      }
      .dsh-lp-mic { flex: 0 0 auto; order: 1; }
      .dsh-lp-activity {
        position: relative;
        display: flex;
        align-items: center;
        flex: 1 1 auto;
        min-width: 0;
      }
      .dsh-lp-activity-rec .dsh-lp-wave { padding-right: 40px; }
      .dsh-lp-activity-rec .dsh-lp-mic {
        position: absolute;
        right: 0;
        top: 50%;
        transform: translateY(-50%);
      }
      .dsh-lp-wave {
        order: 0;
        display: flex;
        align-items: center;
        gap: 2px;
        flex: 1 1 0;
        min-width: 0;
        height: 24px;
        padding: 0 4px;
        overflow: hidden;
        pointer-events: none;
      }
      .dsh-lp-wave-bar {
        flex: 1 1 0;
        min-width: 0;
        border-radius: 999px;
        background: var(--dsw-alias-brand-primary);
        opacity: .78;
        transition: height 80ms linear;
      }
      .dsh-lp-wave-bar-clip {
        background: var(--dsw-alias-state-error-primary);
        opacity: 1;
      }
    `;

    const store = {
      state: { phase: 'idle', message: '', elapsed: 0, sessionId: null },
      listeners: new Set(),
    };

    const EMPTY_LEVELS = [];
    const EMPTY_CLIPS = [];
    const EMPTY_AUDIO = { levels: EMPTY_LEVELS, clips: EMPTY_CLIPS };
    const levelStore = {
      state: { sessionId: null, levels: EMPTY_LEVELS, clips: EMPTY_CLIPS },
      listeners: new Set(),
    };

    function publishLevels(sessionId, levels, clips) {
      levelStore.state = { sessionId, levels, clips };
      for (const listener of levelStore.listeners) {
        try {
          listener();
        } catch {
          // A broken listener must not stop the others.
        }
      }
    }

    function useLevels(sessionId) {
      const [snapshot, setSnapshot] = useState(levelStore.state);
      useEffect(() => {
        const off = subscribeLevels(() => setSnapshot(levelStore.state));
        setSnapshot(levelStore.state);
        return off;
      }, []);
      return snapshot.sessionId === sessionId
        ? { levels: snapshot.levels, clips: snapshot.clips }
        : EMPTY_AUDIO;
    }

    function subscribeLevels(listener) {
      levelStore.listeners.add(listener);
      return () => levelStore.listeners.delete(listener);
    }

    function publish(patch) {
      store.state = { ...store.state, limitSeconds: null, canRetryFinal: false, uncertainFinal: false, degraded: false, duplicate: false, blockedReason: '', ...patch };
      for (const listener of store.listeners) {
        try {
          listener();
        } catch {
          // A broken listener must not stop the others.
        }
      }
    }

    function subscribe(listener) {
      store.listeners.add(listener);
      return () => store.listeners.delete(listener);
    }

    function useStore() {
      const [snapshot, setSnapshot] = useState(store.state);
      useEffect(() => {
        const off = subscribe(() => setSnapshot(store.state));
        setSnapshot(store.state);
        return off;
      }, []);
      return snapshot;
    }

    function useT(locale) {
      return useCallback(
        (key, vars) => {
          let template;
          try {
            template = locale?.bind?.(NS)?.(key);
          } catch {
            template = undefined;
          }
          if (typeof template !== 'string' || template.length === 0 || template === key) {
            let localeId = 'ru';
            try {
              const snapshot = locale?.getLocale?.();
              localeId = snapshot?.active ?? snapshot?.id ?? 'ru';
            } catch {
              localeId = 'ru';
            }
            const table = localeId.startsWith('ru') ? DICTS.ru : localeId.startsWith('zh') ? DICTS.zh : DICTS.en;
            template = table[key] ?? DICTS.en[key] ?? key;
          }
          if (vars && typeof template === 'string') {
            for (const [name, value] of Object.entries(vars)) {
              template = template.replaceAll(`{${name}}`, () => String(value));
            }
          }
          return template;
        },
        [locale],
      );
    }

    async function api(path, options = {}) {
      let response;
      try {
        response = await fetch(`${ROUTE}${path}`, {
          method: options.method ?? 'GET',
          headers: options.headers,
          body: options.body,
          signal: options.signal,
          credentials: 'same-origin',
          cache: 'no-store',
          keepalive: options.keepalive === true,
          redirect: 'error',
        });
      } catch {
        const error = new Error('network');
        error.status = 0;
        throw error;
      }

      const text = await response.text();
      let payload = null;
      try {
        payload = text.length > 0 ? JSON.parse(text) : null;
      } catch {
        payload = null;
      }

      if (!response.ok) {
        const error = new Error(payload?.error || text || `HTTP ${response.status}`);
        error.status = response.status;
        error.detail = payload?.detail;
        error.code = payload?.code;
        throw error;
      }
      if (path === '/transcribe' && typeof payload?.text === 'string' && (payload.text.trim() || payload.noSpeech === true) && typeof payload.id === 'string' && /^[-A-Za-z0-9_]{1,80}$/.test(payload.id)) {
        // Delivery ownership belongs to this browser, not to Host response.write/end.
        void api('/ack', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: payload.id }), keepalive: true }).catch(() => {});
      }
      return payload;
    }

    // --- Direct pipeline upload ------------------------------------------
    // The Host only signs a short-lived token. Audio goes from this browser to
    // the pipeline node over HTTPS; the Host never receives or re-encodes it.
    const streamIdOf = pipelineStreamId(window.crypto);
    let tokenTicket = null;
    let flacSupport = null;
    let pipelineFlags = null;

    function pipelineToken(streamId, force = false) {
      if (!force && tokenTicketFresh(tokenTicket) && (!streamId || tokenTicket.streamId === streamId)) {
        return Promise.resolve(tokenTicket);
      }
      const query = streamId ? `?streamId=${encodeURIComponent(streamId)}` : '';
      return api(`${PIPELINE_TOKEN_ROUTE}${query}`).then((payload) => {
        const ticket = decodeTokenTicket(payload);
        if (!ticket) throw pipelineError(502, 'pipeline_token_invalid');
        tokenTicket = ticket;
        diagnostics.tokenIssues += 1;
        return ticket;
      });
    }

    function flacEncoderSupported() {
      if (flacSupport) return flacSupport;
      flacSupport = (async () => {
        try {
          const Encoder = window.AudioEncoder;
          const AudioDataClass = window.AudioData;
          if (typeof Encoder !== 'function' || typeof AudioDataClass !== 'function') return false;
          const support = await Encoder.isConfigSupported({ codec: 'flac', sampleRate: PIPELINE_PCM_RATE, numberOfChannels: 1 });
          return support?.supported === true;
        } catch {
          return false;
        }
      })();
      return flacSupport;
    }

    async function encodeFlac(samples, inputRate) {
      const Encoder = window.AudioEncoder;
      const AudioDataClass = window.AudioData;
      if (typeof Encoder !== 'function' || typeof AudioDataClass !== 'function') return null;
      const data = downsample(samples, inputRate, PIPELINE_PCM_RATE);
      if (data.length < 160) return null;
      const chunks = [];
      let failure = null;
      const encoder = new Encoder({
        output(chunk) {
          const bytes = new Uint8Array(chunk.byteLength);
          chunk.copyTo(bytes);
          chunks.push(bytes);
        },
        error(error) { failure = error; },
      });
      try {
        encoder.configure({ codec: 'flac', sampleRate: PIPELINE_PCM_RATE, numberOfChannels: 1 });
        for (let offset = 0; offset < data.length; offset += 4096) {
          const count = Math.min(4096, data.length - offset);
          encoder.encode(new AudioDataClass({
            format: 'f32-planar',
            sampleRate: PIPELINE_PCM_RATE,
            numberOfFrames: count,
            numberOfChannels: 1,
            timestamp: Math.round((offset / PIPELINE_PCM_RATE) * 1e6),
            data: data.subarray(offset, offset + count),
          }));
        }
        await encoder.flush();
      } catch (error) {
        failure = failure || error;
      } finally {
        try { encoder.close(); } catch { /* Already closed. */ }
      }
      if (failure || chunks.length === 0) return null;
      return new Blob([flacStreamHeader({ totalSamples: data.length }), ...chunks], { type: 'audio/flac' });
    }

    function startOpusCapture(stream) {
      try {
        const Recorder = window.MediaRecorder;
        const AudioContextClass = window.AudioContext || window.webkitAudioContext;
        if (typeof Recorder !== 'function' || typeof AudioContextClass !== 'function' || !Recorder.isTypeSupported?.('audio/webm;codecs=opus')) return null;
        const context = new AudioContextClass({ sampleRate: PIPELINE_PCM_RATE });
        const destination = context.createMediaStreamDestination();
        destination.channelCount = 1;
        const source = context.createMediaStreamSource(stream);
        source.connect(destination);
        const recorder = new Recorder(destination.stream, { mimeType: 'audio/webm;codecs=opus', audioBitsPerSecond: PIPELINE_OPUS_BITRATE });
        const capture = { context, source, destination, recorder, chunks: [], mime: 'audio/webm;codecs=opus', failure: null };
        recorder.ondataavailable = (event) => { if (event.data?.size) capture.chunks.push(event.data); };
        recorder.onerror = (event) => { capture.failure = event?.error || new Error('recorder'); };
        recorder.start(1000);
        try { context.resume?.(); } catch { /* Contexts start on their own after a gesture. */ }
        return capture;
      } catch {
        return null;
      }
    }

    function releaseOpusCapture(capture) {
      if (!capture) return;
      try { capture.source.disconnect(); } catch { /* Already detached. */ }
      try { capture.destination.disconnect?.(); } catch { /* Already detached. */ }
      try { capture.context.close()?.catch?.(() => {}); } catch { /* Already closed. */ }
    }

    function stopOpusCapture(capture, timeoutMs = 2500) {
      if (!capture) return Promise.resolve(null);
      const collect = () => {
        const blob = capture.chunks.length > 0 && !capture.failure
          ? new Blob(capture.chunks, { type: capture.mime })
          : null;
        releaseOpusCapture(capture);
        return blob;
      };
      if (capture.recorder.state === 'inactive') return Promise.resolve(collect());
      return new Promise((resolve) => {
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          window.clearTimeout(timer);
          resolve(collect());
        };
        const timer = window.setTimeout(finish, timeoutMs);
        try { capture.recorder.addEventListener('stop', finish, { once: true }); } catch { /* Fall back to the timer. */ }
        try { capture.recorder.stop(); } catch { finish(); }
      });
    }

    function discardOpusCapture(capture) {
      if (!capture) return;
      try { capture.recorder.stop(); } catch { /* Already stopped. */ }
      releaseOpusCapture(capture);
    }

    // Encode the whole take once. FLAC is used only when WebCodecs confirms
    // support; the parallel Opus capture is the safe default.
    async function pipelineAudio(rec) {
      const settings = rec.pipeline;
      if (!settings?.enabled) throw pipelineError(503, 'pipeline_disabled');
      const flac = await flacEncoderSupported();
      const codec = selectPipelineCodec({ configured: settings.codec, flac, opus: Boolean(rec.opusBlob) });
      if (codec === 'flac') {
        const encoded = await encodeFlac(mergeChunks(rec.chunks), rec.context.sampleRate);
        if (encoded) return { codec, body: encoded };
      }
      if (rec.opusBlob) return { codec: 'opus64', body: rec.opusBlob };
      return null;
    }

    // One direct browser request to the pipeline node. A transport failure is status 0;
    // the caller retries only operations whose replay is idempotent.
    async function pipelineHttp({ method = 'GET', url, headers, body, signal, keepalive = false }) {
      try {
        const response = await fetch(url, {
          method, headers, body, signal,
          mode: 'cors', credentials: 'omit', cache: 'no-store', redirect: 'error', keepalive,
        });
        const text = await response.text().catch(() => '');
        let payload = null;
        try { payload = text.length > 0 ? JSON.parse(text) : null; } catch { payload = null; }
        return { status: response.status, payload };
      } catch {
        return { status: 0, payload: null };
      }
    }

    // ASR-first final: create one job, surface the final ASR draft as soon as
    // the job reports it, then keep the Gemma correction in the background.
    // The reviewed sync upload is the fallback only when no job was accepted.
    // One take owns at most one accepted job promise: a second finish, a Send
    // and a retry all read the same result instead of uploading the audio again.
    function pipelineJobFinal(rec, hooks = {}) {
      if (rec.jobPromise) return rec.jobPromise;
      const promise = runPipelineJobFinal(rec, hooks);
      rec.jobPromise = promise;
      promise.then((result) => {
        if (result?.kind === 'job' || result?.kind === 'sync') {
          rec.jobSettled = true;
          return;
        }
        if (rec.jobPromise === promise) rec.jobPromise = null;
      }, () => { if (rec.jobPromise === promise) rec.jobPromise = null; });
      return promise;
    }

    async function runPipelineJobFinal(rec, hooks = {}) {
      const settings = rec.pipeline;
      if (!settings?.enabled) throw pipelineError(503, 'pipeline_disabled');
      if (settings.asyncFinal === false) {
        const uploaded = await pipelineFinal(rec);
        return { kind: 'sync', result: uploaded.result };
      }
      const audio = await pipelineAudio(rec);
      if (!audio || !pipelineAudioBytes(audio.body)) throw pipelineError(502, 'pipeline_media_unavailable');
      const streamId = streamIdOf(rec.sessionId);
      try {
        const job = await runPipelineJob({
          body: audio.body,
          contentType: pipelineMime(audio.codec),
          streamId,
          dedupMode: settings.dedupMode,
          capture: captureHeaders(rec, 'final'),
          language: navigator.language || 'ru-RU',
          ticket: (force) => pipelineToken(streamId, force),
          request: pipelineHttp,
          signal: rec.requests.signal,
          pollMs: PIPELINE_JOB_POLL_MS,
          maxPollMs: Number(settings.timeoutMs) || 180000,
          onJobCreated: (id) => {
            rec.jobId = id;
            rec.fallbackPath = 'job';
            diagnostics.lastPipeline = { mode: 'pipeline-job', codec: audio.codec, jobId: id };
          },
          onAsrStage: (payload) => {
            // Diagnostics only: a repeat already present in the raw job text is
            // reported, never removed by the client.
            try {
              const raw = payload?.draftText ?? payload?.text ?? '';
              rec.jobDraftDuplicateHint = draftDuplicateHint(raw);
              rec.jobDraftText = String(raw);
              rec.jobDraftTextLength = String(raw).length;
              rec.jobDraftTextFingerprint = textFingerprint(String(raw));
            } catch { /* Hint only. */ }
            try { hooks.onAsrStage?.(payload); } catch { /* Keep polling. */ }
          },
          onCorrectionStage: (payload) => {
            rec.jobSettled = true;
            try { hooks.onCorrectionStage?.(payload); } catch { /* Keep the ASR draft. */ }
          },
        });
        return { kind: 'job', id: job.id, asr: job.asr };
      } catch (error) {
        // Never replay the audio when the ASR draft already reached the
        // composer: a sync upload would be a second final for the same take.
        if (rec.insertionState?.asrApplied === true) throw error;
        if (!shouldFallbackToSyncJob(error)) throw error;
        diagnostics.lastPipeline = { mode: 'pipeline-sync', reason: error.code ?? 'pipeline_error' };
        rec.fallbackPath = 'sync';
        const uploaded = await pipelineFinal(rec);
        return { kind: 'sync', result: uploaded.result };
      }
    }

    // Best-effort job cancellation for unmount/discard/a new take. The audio is
    // never uploaded again; only the abandoned job record is removed.
    function pipelineCancelJob(rec) {
      const id = rec?.jobId;
      if (!id || rec.jobSettled) return;
      const ticket = tokenTicket;
      if (!ticket) return;
      let url = null;
      try { url = pipelineJobUrl(ticket.baseUrl, id, 'cancel'); } catch { url = null; }
      if (!url) return;
      try {
        void fetch(url, {
          method: 'DELETE',
          headers: { authorization: 'Bearer ' + ticket.token, accept: 'application/json' },
          mode: 'cors', credentials: 'omit', cache: 'no-store', redirect: 'error', keepalive: true,
        }).catch(() => {});
      } catch {
        // Best effort only; the server TTL removes abandoned jobs.
      }
    }

    // One final upload. A rejected token is the only retry: it is refused
    // before any ASR work, so no transcript can be produced twice.
    async function pipelineFinal(rec) {
      const settings = rec.pipeline;
      if (!settings?.enabled) throw pipelineError(503, 'pipeline_disabled');
      const streamId = streamIdOf(rec.sessionId);
      let ticket = await pipelineToken(streamId);
      const audio = await pipelineAudio(rec);
      if (!audio || !pipelineAudioBytes(audio.body)) throw pipelineError(502, 'pipeline_media_unavailable');
      const send = async (authTicket) => {
        const headers = pipelineHeaders({
          token: authTicket.token,
          streamId,
          dedupMode: settings.dedupMode,
          capture: captureHeaders(rec, 'final'),
          language: navigator.language || 'ru-RU',
        });
        headers['content-type'] = pipelineMime(audio.codec);
        const controller = new AbortController();
        const abort = () => controller.abort();
        let timedOut = false;
        const timer = window.setTimeout(() => { timedOut = true; controller.abort(); }, Number(settings.timeoutMs) || 180000);
        rec.requests.signal.addEventListener('abort', abort, { once: true });
        try {
          let response;
          try {
            response = await fetch(pipelineEndpoint(authTicket.baseUrl), {
              method: 'POST',
              headers,
              body: audio.body,
              signal: controller.signal,
              mode: 'cors',
              credentials: 'omit',
              cache: 'no-store',
              redirect: 'error',
            });
          } catch {
            if (rec.requests.signal.aborted) throw pipelineError(499, 'cancelled');
            throw pipelineError(timedOut ? 504 : 0, timedOut ? 'pipeline_timeout' : 'pipeline_unavailable');
          }
          const text = await response.text().catch(() => '');
          let payload = null;
          try { payload = text.length > 0 ? JSON.parse(text) : null; } catch { payload = null; }
          if (!response.ok) throw pipelineError(response.status, pipelineErrorCode(response.status, payload));
          if (!payload || typeof payload.text !== 'string') throw pipelineError(502, 'pipeline_response_invalid');
          return payload;
        } finally {
          window.clearTimeout(timer);
          rec.requests.signal.removeEventListener('abort', abort);
        }
      };
      try {
        const result = await send(ticket);
        diagnostics.lastPipeline = { mode: 'pipeline', codec: audio.codec, requestId: typeof result.requestId === 'string' ? result.requestId.slice(0, 64) : null };
        return { result, codec: audio.codec };
      } catch (error) {
        if (error.status !== 401 && error.code !== 'pipeline_unauthorized') throw error;
        tokenTicket = null;
        ticket = await pipelineToken(streamId, true);
        const result = await send(ticket);
        diagnostics.lastPipeline = { mode: 'pipeline', codec: audio.codec, renewedToken: true };
        return { result, codec: audio.codec };
      }
    }

    function mergeChunks(chunks) {
      let total = 0;
      for (const chunk of chunks) total += chunk.length;
      const merged = new Float32Array(total);
      let offset = 0;
      for (const chunk of chunks) {
        merged.set(chunk, offset);
        offset += chunk.length;
      }
      return merged;
    }

    function downsample(samples, inputRate, outputRate) {
      if (!Number.isFinite(inputRate) || inputRate <= outputRate) return samples;
      const ratio = inputRate / outputRate;
      const length = Math.max(0, Math.floor(samples.length / ratio));
      const result = new Float32Array(length);
      for (let index = 0; index < length; index += 1) {
        const start = Math.floor(index * ratio);
        const end = Math.min(Math.floor((index + 1) * ratio), samples.length);
        let sum = 0;
        for (let cursor = start; cursor < end; cursor += 1) sum += samples[cursor];
        result[index] = sum / Math.max(1, end - start);
      }
      return result;
    }

    function encodeWav(samples, inputRate) {
      if (!Number.isFinite(inputRate) || inputRate < 1) throw new Error('Invalid audio sample rate');
      const rate = Math.min(16000, Math.round(inputRate));
      const data = downsample(samples, inputRate, rate);
      const buffer = new ArrayBuffer(44 + data.length * 2);
      const view = new DataView(buffer);
      writeAscii(view, 0, 'RIFF');
      view.setUint32(4, 36 + data.length * 2, true);
      writeAscii(view, 8, 'WAVE');
      writeAscii(view, 12, 'fmt ');
      view.setUint32(16, 16, true);
      view.setUint16(20, 1, true);
      view.setUint16(22, 1, true);
      view.setUint32(24, rate, true);
      view.setUint32(28, rate * 2, true);
      view.setUint16(32, 2, true);
      view.setUint16(34, 16, true);
      writeAscii(view, 36, 'data');
      view.setUint32(40, data.length * 2, true);
      let offset = 44;
      for (let index = 0; index < data.length; index += 1) {
        const sample = Math.max(-1, Math.min(1, data[index]));
        view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
        offset += 2;
      }
      return new Blob([buffer], { type: 'audio/wav' });
    }

    function writeAscii(view, offset, value) {
      for (let index = 0; index < value.length; index += 1) {
        view.setUint8(offset + index, value.charCodeAt(index));
      }
    }

    function captureInsertion(inputActions) {
      try {
        return inputActions?.captureInsertion?.();
      } catch {
        return undefined;
      }
    }

    const NO_SPACE_BEFORE = /^[.,!?;:…)\]}»”’]/u;
    const NO_SPACE_AFTER = /^[.,!?;:…)\]}»”’]/u;
    const OPEN_END = /[\s([{«„“‘]$/u;
    const OPEN_BEFORE = /[([{«„“‘]$/u;

    /**
     * Put the transcript between existing words without gluing it to them.
     * The span is in the same detect coordinates captureInsertion returned, so
     * the characters immediately outside a collapsed caret (or a selection)
     * decide whether a separating space is needed.
     */
    function withSpacing(text, draft, span) {
      const clean = String(text).trim();
      if (clean.length === 0) return clean;
      const source = typeof draft === 'string' ? draft : '';
      const start = span && Number.isFinite(span.start) ? span.start : null;
      const end = span && Number.isFinite(span.end) ? span.end : null;
      const before = start === null ? '' : source.slice(0, start);
      const after = end === null ? '' : source.slice(end);
      let result = clean;

      if (before.length > 0 && !/\s$/u.test(before) && !OPEN_BEFORE.test(before) && !NO_SPACE_BEFORE.test(result)) {
        result = ` ${result}`;
      }
      if (
        after.length > 0 &&
        !/^\s/u.test(after) &&
        !NO_SPACE_AFTER.test(after) &&
        !/\s$/u.test(result) &&
        !OPEN_END.test(result)
      ) {
        result = `${result} `;
      }
      return result;
    }

    function joinText(left, right) {
      const a = String(left ?? '').trim();
      const b = String(right ?? '').trim();
      if (a.length === 0) return b;
      if (b.length === 0) return a;
      return `${a} ${b}`;
    }

    function composeStreamDraft(base, finalized, partial) {
      const tail = joinText(finalized, partial);
      if (tail.length === 0) return base;
      const needsSpace =
        base.length > 0 &&
        !/\s$/u.test(base) &&
        !OPEN_BEFORE.test(base) &&
        !NO_SPACE_BEFORE.test(tail);
      return `${base}${needsSpace ? ' ' : ''}${tail}`;
    }

    function insertTranscript(text, insertion, inputActions, draft) {
      if (!inputActions || typeof inputActions.insertText !== 'function') return false;
      const clean = String(text).trim();
      if (clean.length === 0) return false;
      if (insertion !== undefined) {
        try {
          if (inputActions.insertText(withSpacing(clean, draft, insertion), insertion) !== false) return true;
        } catch {
          // The revision moved; fall through to a fresh insertion point.
        }
      }
      try {
        const fresh = captureInsertion(inputActions);
        return inputActions.insertText(withSpacing(clean, draft, fresh), fresh) !== false;
      } catch {
        return false;
      }
    }

    // The insertion itself lives in rig-pipeline.mjs so its transaction rules
    // are unit-tested with a fake composer.
    function insertTakeDraft({ input, inputActions, text, insertion, insertionDraft }) {
      return insertDraftOnce({
        text, insertion, insertionDraft,
        read: () => input.state.getSnapshot(),
        insertText: (value, span) => inputActions.insertText(value, span),
        captureInsertion: () => captureInsertion(inputActions),
        decorate: (clean, source, span) => withSpacing(clean, source, span),
      });
    }

    function friendlyError(error) {
      if (!error) return 'error.generic';
      if (error.name === 'NotAllowedError' || error.name === 'SecurityError') return 'error.micDenied';
      if (error.name === 'NotFoundError' || error.name === 'DevicesNotFoundError') return 'error.micMissing';
      if (error.status === 409) return error.code === 'preparing' ? 'error.preparing' : 'error.notPrepared';
      if (error.status === 503) return error.message || 'error.worker';
      if (error.status === 0 || error instanceof TypeError) return 'error.network';
      return error.message || 'error.generic';
    }

    function preview(text) {
      const oneLine = String(text).replace(/\s+/g, ' ').trim();
      return oneLine.length > 72 ? `${oneLine.slice(0, 72)}…` : oneLine;
    }

    function MicIcon() {
      return h(
        'svg',
        {
          width: 16,
          height: 16,
          viewBox: '0 0 24 24',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 2,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': true,
        },
        h('rect', { x: 9, y: 2, width: 6, height: 12, rx: 3 }),
        h('path', { d: 'M5 10v1a7 7 0 0 0 14 0v-1' }),
        h('line', { x1: 12, y1: 19, x2: 12, y2: 22 }),
      );
    }

    function StopIcon() {
      return h(
        'svg',
        {
          width: 16,
          height: 16,
          viewBox: '0 0 24 24',
          fill: 'currentColor',
          'aria-hidden': true,
        },
        h('rect', { x: 6, y: 6, width: 12, height: 12, rx: 2 }),
      );
    }

    function Spinner() {
      return h(
        'svg',
        {
          className: 'dsh-lp-spin',
          width: 16,
          height: 16,
          viewBox: '0 0 24 24',
          fill: 'none',
          'aria-hidden': true,
        },
        h('circle', { cx: 12, cy: 12, r: 8, stroke: 'currentColor', strokeWidth: 3, opacity: 0.25 }),
        h('path', { d: 'M20 12a8 8 0 0 0-8-8', stroke: 'currentColor', strokeWidth: 3, strokeLinecap: 'round' }),
      );
    }

    function Waveform(props) {
      const { levels, clips } = props;
      const bars = Array.from({ length: 96 }, () => ({ level: 0, clip: false }));
      const offset = Math.max(0, bars.length - levels.length);
      for (let index = 0; index < levels.length && offset + index < bars.length; index += 1) {
        bars[offset + index] = {
          level: levels[index],
          clip: Boolean(clips?.[index]),
        };
      }
      return h(
        'div',
        { className: 'dsh-lp-wave', 'aria-hidden': true },
        bars.map((bar, index) =>
          h('span', {
            key: index,
            className: `dsh-lp-wave-bar${bar.clip ? ' dsh-lp-wave-bar-clip' : ''}`,
            style: { height: `${Math.max(2, Math.round(bar.level * 22))}px` },
          }),
        ),
      );
    }

    // DSH 0.2.2-rc.3 has no before-submit hook. Its public SessionInput.submit
    // facade is the common dynamic call site for Send, Enter and InputActions.
    // Wrap only this exact mounted Session generation, never host DOM/React internals.
    function interceptSubmit(input, { needsFinish, finish, isCurrent, onError, onBlocked, earlySend, beginEarlySend, onSubmit, afterSubmit }) {
      const own = Object.getOwnPropertyDescriptor(input, 'submit');
      let descriptor;
      for (let owner = input; owner && !descriptor; owner = Object.getPrototypeOf(owner)) {
        descriptor = Object.getOwnPropertyDescriptor(owner, 'submit');
      }
      const original = descriptor?.value;
      if (typeof original !== 'function') throw new Error('local-parakeet: missing SessionInput.submit');
      let enabled = true;
      let pending = null;
      function submit(...args) {
        try { onSubmit?.(); } catch { /* Counting must never block Send. */ }
        if (!enabled) return Reflect.apply(original, this, args);
        if (pending) return;
        if (!needsFinish()) return Reflect.apply(original, this, args);
        // Early send: the live preview draft is already in the composer, so the
        // message may leave before the final correction finishes. The recording
        // is closed synchronously first; the pipeline answer becomes a suggestion.
        if (earlySend?.() === true) {
          let started = false;
          try {
            started = beginEarlySend?.() === true;
          } catch (error) {
            onError(error);
          }
          if (started) return Reflect.apply(original, this, args);
        }
        const receiver = this;
        const attempt = {};
        pending = attempt; // Close the gate even against synchronous reentrant clicks.
        try {
          // finish() stops the tracks synchronously, before its first await.
          const result = finish();
          void Promise.resolve(result).then((ok) => {
            if (!enabled || !isCurrent()) return;
            if (ok === true) {
              // The take leaves the composer here: mark it sent before the
              // native submit clears the draft, so a late correction can only
              // offer text.
              try { afterSubmit?.(); } catch { /* Never block Send. */ }
              Reflect.apply(original, receiver, args);
            } else onBlocked?.();
          }).catch(onError).finally(() => { if (pending === attempt) pending = null; });
        } catch (error) {
          pending = null;
          onError(error);
        }
      }
      Object.defineProperty(input, 'submit', { configurable: true, writable: true, enumerable: descriptor.enumerable, value: submit });
      diagnostics.guards += 1;
      return () => {
        if (!enabled) return;
        enabled = false;
        diagnostics.guards -= 1;
        // Preserve later wrappers. If they retained ours, it becomes a transparent
        // pass-through rather than calling a stale microphone after unload.
        if (Object.getOwnPropertyDescriptor(input, 'submit')?.value !== submit) return;
        if (own) Object.defineProperty(input, 'submit', own);
        else Reflect.deleteProperty(input, 'submit');
      };
    }

    const diagnostics = { guards: 0, microphonePickers: 0, lastTouchHold: null, lastRecordingLimit: null, tokenIssues: 0, lastPipeline: null, lastDedup: null, lastTake: null };
    const voiceControls = new Map();

    // Bounded, text-free account of the last take. It answers the only question
    // that matters when a duplicate appears: was the ASR stage applied once or
    // twice, and did the raw job text already contain the repeat?
    function recordTake(rec, patch = {}) {
      const state = rec?.insertionState ?? {};
      if (rec && typeof patch.outcome === 'string') rec.takeOutcome = patch.outcome;
      const manual = rec?.manualInsertState ?? null;
      diagnostics.lastTake = {
        takeId: typeof rec?.takeId === 'string' ? rec.takeId : null,
        jobId: typeof rec?.jobId === 'string' ? rec.jobId : null,
        stopCalls: rec?.counters?.stopCalls ?? 0,
        finishCalls: rec?.counters?.finishCalls ?? 0,
        submitCalls: rec?.counters?.submitCalls ?? 0,
        asrStageCallbacks: rec?.counters?.asrStageCallbacks ?? 0,
        correctionStageCallbacks: rec?.counters?.correctionStageCallbacks ?? 0,
        asrApplied: state.asrApplied === true,
        correctionApplied: state.correctionApplied === true,
        asrTextLength: typeof state.asrText === 'string' ? state.asrText.length : 0,
        composerBeforeLength: Number.isFinite(rec?.composerBeforeLength) ? rec.composerBeforeLength : null,
        composerAfterLength: Number.isFinite(rec?.composerAfterLength) ? rec.composerAfterLength : null,
        insertionMethod: typeof rec?.insertionMethod === 'string' ? rec.insertionMethod : 'none',
        draftRevisionBefore: Number.isFinite(rec?.draftRevisionBefore) ? rec.draftRevisionBefore : null,
        draftRevisionAfter: Number.isFinite(rec?.draftRevisionAfter) ? rec.draftRevisionAfter : null,
        jobDraftDuplicateHint: rec?.jobDraftDuplicateHint ?? null,
        // Bounded text plus a fingerprint: enough to compare the raw payload
        // with the composer without shipping the whole transcript.
        asrDraft: typeof state.asrDraft === 'string' ? state.asrDraft.slice(0, 280) : null,
        correctionDraft: typeof rec?.correctionDraft === 'string' ? rec.correctionDraft.slice(0, 280) : null,
        asrTextFingerprint: typeof state.asrText === 'string' && state.asrText.length > 0 ? textFingerprint(state.asrText) : null,
        asrTextMatchesJobDraft: typeof rec?.jobDraftText === 'string' && typeof state.asrText === 'string' && state.asrText.length > 0
          ? state.asrText.trim() === rec.jobDraftText.trim()
          : null,
        asrDraftLength: typeof state.asrDraft === 'string' ? state.asrDraft.length : null,
        asrDraftFingerprint: state.asrDraft === null || state.asrDraft === undefined ? null : textFingerprint(state.asrDraft),
        jobDraftTextLength: Number.isFinite(rec?.jobDraftTextLength) ? rec.jobDraftTextLength : null,
        jobDraftTextFingerprint: rec?.jobDraftTextFingerprint ?? null,
        correctionTextLength: Number.isFinite(rec?.correctionTextLength) ? rec.correctionTextLength : null,
        correctionDuplicateHint: rec?.correctionDuplicateHint ?? null,
        correctionDecision: rec?.correctionDecision ?? null,
        composerFinalLength: Number.isFinite(rec?.composerFinalLength) ? rec.composerFinalLength : null,
        // Manual pending/correction chip: a separate one-shot ledger.
        manualInsertSource: manual?.source ?? null,
        manualInsertClicks: manual?.clicks ?? 0,
        manualInsertApplied: manual?.status === 'applied',
        manualInsertStatus: manual?.status ?? 'idle',
        manualInsertReason: manual?.reason ?? '',
        manualInsertComposerBeforeLength: Number.isFinite(manual?.composerBeforeLength) ? manual.composerBeforeLength : null,
        manualInsertComposerAfterLength: Number.isFinite(manual?.composerAfterLength) ? manual.composerAfterLength : null,
        manualInsertDraftRevisionBefore: Number.isFinite(manual?.beforeRevision) ? manual.beforeRevision : null,
        manualInsertDraftRevisionAfter: Number.isFinite(manual?.afterRevision) ? manual.afterRevision : null,
        fallbackPath: typeof rec?.fallbackPath === 'string' ? rec.fallbackPath : 'none',
        outcome: rec?.takeOutcome ?? null,
        ...patch,
      };
      return diagnostics.lastTake;
    }

    // @local-parakeet:feature-modules

    const MicrophonePicker = createMicrophonePicker(React, ReactDOM, () => {
      diagnostics.microphonePickers += 1;
      return () => { diagnostics.microphonePickers -= 1; };
    });

    function releaseStartup(token) {
      if (!token) return;
      const stream = token.stream;
      token.stream = null;
      for (const track of stream?.getTracks() ?? []) {
        try { track.stop(); } catch { /* Already stopped. */ }
      }
      const context = token.context;
      token.context = null;
      try { context?.close().catch(() => {}); } catch { /* Already closed. */ }
      const opus = token.opus;
      token.opus = null;
      discardOpusCapture(opus);
    }

    function ownsDraft(rec, resolveInput) {
      if (rec.conflict || resolveInput(rec.sessionId) !== rec.input) return false;
      const current = rec.input.state.getSnapshot();
      if (current.draftRev !== rec.ownedRevision || current.draft !== rec.ownedDraft ||
          !['plain', 'claimed'].includes(current.phase)) {
        rec.conflict = true;
        return false;
      }
      return true;
    }

    function writeOwnedDraft(rec, resolveInput, inputActions, text) {
      if (!ownsDraft(rec, resolveInput)) return false;
      inputActions.setDraft(text);
      const next = rec.input.state.getSnapshot();
      rec.ownedRevision = next.draftRev;
      rec.ownedDraft = next.draft;
      return next.draft === text;
    }

    function MicButton(props) {
      const { inputActions, sessionId, locale, onActiveChange, resolveInput, sendLabels, canRecord, microphone } = props;
      const { levels, clips } = useLevels(sessionId);
      const state = useStore();
      const t = useT(locale);
      const microphoneSnapshot = useSyncExternalStore(microphone.subscribe, microphone.getSnapshot);
      const micLabels = microphoneLabels(microphoneSnapshot, t);
      const [prepareOpen, setPrepareOpen] = useState(false);
      const [limitFlash, setLimitFlash] = useState(false);
      const limitFlashTimer = useRef(0);
      const recRef = useRef(null);
      const recordingGenerationRef = useRef(0);
      const stopRef = useRef(null);
      const startRef = useRef(null);
      const cancelRef = useRef(null);
      const prepareOpenRef = useRef(false);
      const finishingRef = useRef(null);
      const failedFinalRef = useRef(null);
      const correctionRef = useRef(null);
      const reviewRef = useRef(null);
      const reviewBlockedRef = useRef(false);
      const activityRef = useRef(null);
      const startingRef = useRef(null);
      const submitGateRef = useRef(false);
      const earlySendRef = useRef(null);
      const beginEarlySendRef = useRef(null);
      const manualTakeRef = useRef(null);
      const manualInsertRef = useRef(null);
      const clearTimerRef = useRef(0);
      const mountedRef = useRef(true);
      const tRef = useRef(t);
      tRef.current = t;
      const activeChangeRef = useRef(onActiveChange);
      activeChangeRef.current = onActiveChange;
      prepareOpenRef.current = prepareOpen;

      const clearStatusSoon = useCallback((id, delay) => {
        window.clearTimeout(clearTimerRef.current);
        const status = store.state;
        clearTimerRef.current = window.setTimeout(() => {
          if (store.state === status && store.state.sessionId === id) {
            publish({ phase: 'idle', message: '', elapsed: 0, sessionId: null });
          }
        }, delay);
      }, []);

      useEffect(() => {
        mountedRef.current = true;
        return () => {
          mountedRef.current = false;
          recordingGenerationRef.current += 1;
          failedFinalRef.current?.requests.abort();
          failedFinalRef.current = null;
          const correction = correctionRef.current;
          correctionRef.current = null;
          if (correction) { correction.requests.abort(); pipelineCancelJob(correction); }
          releaseStartup(startingRef.current);
          startingRef.current = null;
          window.clearTimeout(clearTimerRef.current);
          window.clearTimeout(limitFlashTimer.current);
          const rec = recRef.current;
          recRef.current = null;
          if (!rec) return;
          rec.active = false;
          rec.requests.abort();
          discardOpusCapture(rec.opus);
          rec.opus = null;
          window.clearInterval(rec.streamTimer);
          publishLevels(rec.sessionId, EMPTY_LEVELS, EMPTY_CLIPS);
          window.clearInterval(rec.timer);
          try {
            rec.processor.onaudioprocess = null;
            rec.source.disconnect();
            rec.processor.disconnect();
            rec.gain.disconnect();
          } catch {
            // Already disconnected.
          }
          for (const track of rec.stream.getTracks()) {
            try {
              track.stop();
            } catch {
              // Already stopped.
            }
          }
          rec.context.close().catch(() => {});
        };
      }, []);

      const fail = useCallback(
        (id, message, limitSeconds = null, allowRetry = true) => {
          if (!mountedRef.current) return;
          const take = failedFinalRef.current;
          const canRetryFinal = allowRetry && take?.sessionId === id && take.duration >= 0.35 && take.chunks.length > 0;
          if (limitSeconds != null) diagnostics.lastRecordingLimit = { seconds: limitSeconds, outcome: canRetryFinal ? 'retry-available' : 'failed' };
          publish({ phase: 'error', message, elapsed: 0, sessionId: id, limitSeconds, canRetryFinal });
          if (failedFinalRef.current) window.clearTimeout(clearTimerRef.current);
          else clearStatusSoon(id, 10000);
        },
        [clearStatusSoon],
      );

      useEffect(() => {
        let off;
        try {
          const input = resolveInput(sessionId);
          if (!input) throw new Error('Session input unavailable');
          off = interceptSubmit(input, {
            // A take that was already sent no longer blocks the composer; only
            // its correction is pending, and that must never gate Send.
            needsFinish: () => Boolean(recRef.current || finishingRef.current || startingRef.current ||
              (failedFinalRef.current && failedFinalRef.current.handoff !== 'sent')),
            finish: () => stopRef.current?.(),
            earlySend: () => earlySendRef.current?.() === true,
            beginEarlySend: () => beginEarlySendRef.current?.() === true,
            onSubmit: () => {
              const take = recRef.current || failedFinalRef.current;
              if (take?.counters) take.counters.submitCalls += 1;
            },
            afterSubmit: () => {
              const take = recRef.current || failedFinalRef.current;
              if (!take || take.handoff === 'sent') return;
              try { take.sentText = String(take.input.state.getSnapshot().draft ?? ''); } catch { /* Keep the old value. */ }
              take.handoff = 'sent';
              reviewBlockedRef.current = true;
              reviewRef.current?.cancel('sent');
            },
            isCurrent: () => mountedRef.current && resolveInput(sessionId) === input && !props.locked && (!canRecord || canRecord(sessionId)) && (props.targetKind === 'question' || ![...voiceControls.values()].some(control => control.questionSession === sessionId)),
            onError: () => {
              if (!mountedRef.current || resolveInput(sessionId) !== input) return;
              fail(sessionId, tRef.current('error.insert'));
              input.notify('error', tRef.current('status.notSent'));
            },
            onBlocked: () => {
              if (store.state.sessionId !== sessionId || !store.state.uncertainFinal) input.notify('error', tRef.current('status.notSent'));
            },
          });
          submitGateRef.current = true;
        } catch {
          submitGateRef.current = false;
        }
        return () => { submitGateRef.current = false; off?.(); };
      }, [resolveInput, sessionId, inputActions, fail, canRecord, props.locked]);

      const streamPartial = useCallback(async () => {
        const rec = recRef.current;
        if (!rec || !rec.active || !rec.streaming) return;
        const stream = rec.streamState;
        if (rec.previewRequest.pending() || stream.pendingChunks.length === 0 || !stream.hasSpeech) return;
        const chunkCount = stream.pendingChunks.length;
        const speechVersion = stream.speechVersion;
        const samples = mergeChunks(stream.pendingChunks);
        if (samples.length < stream.sampleRate * 0.8) return;
        const finalize = stream.silenceMs >= STREAM_PAUSE_MS || samples.length >= stream.sampleRate * stream.maxSeconds;
        // No new speech: keep the provisional text without repeatedly decoding
        // the same phrase, until the longer pause actually closes the window.
        if (!finalize && stream.decodedSpeechVersion === speechVersion) return;
        try {
          const wav = encodeWav(samples, stream.sampleRate);
          const result = await rec.previewRequest.start(() => api('/transcribe', {
            method: 'POST',
            headers: {
              'content-type': 'audio/wav',
              'x-dictation-language': navigator.language || 'ru-RU',
              ...captureHeaders(rec, 'preview'),
            },
            body: wav,
            signal: rec.requests.signal,
          }));
          if (!rec.active) return;
          const text = String(result?.text ?? '').trim();
          if (finalize) {
            if (text.length > 0) stream.finalizedText = joinText(stream.finalizedText, text);
            // Only consume the snapshot sent to the worker. Audio callbacks keep
            // running during inference, and their suffix belongs to the next window.
            stream.pendingChunks.splice(0, chunkCount);
            stream.partialText = '';
            if (stream.speechVersion === speechVersion) {
              // No speech arrived during inference: the suffix is just silence.
              stream.pendingChunks = [];
              stream.silenceMs = 0;
              stream.hasSpeech = false;
            }
          } else {
            // A provisional end-of-utterance dot should not look committed while
            // the speaker is still thinking. Stop re-decodes the audio with normal
            // punctuation; internal sentence boundaries, ? and ! stay untouched.
            stream.partialText = text;
          }
          stream.decodedSpeechVersion = speechVersion;
          try {
            const previewText = stream.partialText.replace(/(?<!\.)\.$/u, '');
            writeOwnedDraft(rec, resolveInput, inputActions, composeStreamDraft(rec.baseDraft, stream.finalizedText, previewText));
          } catch {
            // The final stop path inserts the complete transcript.
          }
        } catch {
          // Keep the pending audio; the stop path decodes it again.
        }
      }, [inputActions, resolveInput]);

      const runFinish = useCallback(async (rec, early = false) => {
        const firstStop = recRef.current === rec;
        const limitSeconds = rec.limitSeconds ?? null;
        if (firstStop) {
          rec.active = false;
          activeChangeRef.current?.(false);
          window.clearInterval(rec.streamTimer);
          window.clearInterval(rec.timer);
          recRef.current = null;
          publishLevels(rec.sessionId, EMPTY_LEVELS, EMPTY_CLIPS);
          try {
            rec.processor.onaudioprocess = null;
            rec.source.disconnect(); rec.processor.disconnect(); rec.gain.disconnect();
          } catch { /* Already disconnected. */ }
          for (const track of rec.stream.getTracks()) {
            try { track.stop(); } catch { /* Already stopped. */ }
          }
          rec.duration = limitSeconds ?? (performance.now() - rec.startedAt) / 1000;
        }
        // Retain the frozen raw recording until a successful final decode or an
        // explicit discard. A second Send after an error must not send a preview.
        failedFinalRef.current = rec;
        const sent = rec.handoff === 'sent';
        publish({ phase: sent || early ? 'correcting' : 'processing', message: '', elapsed: rec.duration, sessionId: rec.sessionId, limitSeconds });
        const opusSettled = firstStop ? stopOpusCapture(rec.opus) : Promise.resolve(rec.opusBlob ?? null);
        rec.opus = null;
        const previewSettled = rec.previewRequest.close();
        if (firstStop) { try { await rec.context.close(); } catch { /* Already closed. */ } }
        const opusBlob = await opusSettled;
        if (opusBlob) rec.opusBlob = opusBlob;
        await previewSettled;
        const isCurrent = () => mountedRef.current && !rec.requests.signal.aborted && rec.generation === recordingGenerationRef.current && resolveInput(rec.sessionId) === rec.input;
        if (!isCurrent()) return false;
        if (rec.duration < 0.35 || rec.chunks.length === 0) {
          fail(rec.sessionId, tRef.current('error.tooShort'), limitSeconds);
          return false;
        }
        // One composer commit for the reviewed sync/direct results. It measures
        // the insertion, records the exact draft it wrote and can never append a
        // second copy of the same text.
        const commitDraftText = (value) => {
          const clean = String(value ?? '').trim();
          const result = { inserted: false, method: 'none', beforeDraft: '', afterDraft: '', beforeRevision: null, afterRevision: null };
          if (!clean) return result;
          // One commit gate: text that already reached the composer is never
          // inserted a second time by a late sync/direct fallback.
          const gate = commitGate({
            asrApplied: rec.insertionState?.asrApplied === true,
            asrSendable: rec.asrSendable === true,
            sentText: rec.handoff === 'sent' ? String(rec.sentText ?? '') : null,
          });
          if (gate.insert !== true) {
            let current = null;
            try { current = rec.input.state.getSnapshot(); } catch { current = null; }
            result.inserted = gate.action === 'keep-asr' && rec.insertionState?.asrApplied === true;
            result.method = gate.action === 'keep-asr' ? 'kept-asr' : 'suggest-only';
            result.beforeDraft = String(current?.draft ?? '');
            result.afterDraft = result.beforeDraft;
            result.beforeRevision = Number.isFinite(current?.draftRev) ? current.draftRev : null;
            result.afterRevision = result.beforeRevision;
            rec.insertionMethod = result.method;
            rec.composerBeforeLength = result.beforeDraft.length;
            rec.composerAfterLength = result.afterDraft.length;
            rec.draftRevisionBefore = result.beforeRevision;
            rec.draftRevisionAfter = result.afterRevision;
            recordTake(rec, { outcome: gate.action === 'keep-asr' ? 'commit-gate-kept-asr' : 'commit-gate-suggest' });
            return result;
          }
          try {
            if (rec.streaming) {
              const before = rec.input.state.getSnapshot();
              const inserted = writeOwnedDraft(rec, resolveInput, inputActions, composeStreamDraft(rec.baseDraft, '', clean));
              const after = inserted ? rec.input.state.getSnapshot() : before;
              result.inserted = inserted === true;
              result.method = 'streaming-replace';
              result.beforeDraft = String(before?.draft ?? '');
              result.afterDraft = String(after?.draft ?? '');
              result.beforeRevision = Number.isFinite(before?.draftRev) ? before.draftRev : null;
              result.afterRevision = Number.isFinite(after?.draftRev) ? after.draftRev : null;
            } else if (ownsDraft(rec, resolveInput)) {
              const measured = insertTakeDraft({
                input: rec.input, inputActions, text: clean,
                insertion: rec.insertion, insertionDraft: rec.insertionDraft,
              });
              result.inserted = measured.applied === true;
              result.method = measured.method;
              result.beforeDraft = measured.beforeDraft;
              result.afterDraft = measured.afterDraft;
              result.beforeRevision = measured.beforeRevision;
              result.afterRevision = measured.afterRevision;
            }
          } catch { result.inserted = false; }
          rec.insertionMethod = result.method;
          rec.composerBeforeLength = result.beforeDraft.length;
          rec.composerAfterLength = result.afterDraft.length;
          rec.draftRevisionBefore = result.beforeRevision;
          rec.draftRevisionAfter = result.afterRevision;
          if (result.inserted) {
            let snapshot = null;
            try { snapshot = rec.input.state.getSnapshot(); } catch { snapshot = null; }
            if (snapshot) { rec.ownedRevision = snapshot.draftRev; rec.ownedDraft = snapshot.draft; rec.conflict = false; }
            commitAsr(rec.insertionState, clean, snapshot?.draft ?? result.afterDraft, snapshot?.draftRev ?? result.afterRevision);
            recordTake(rec, { outcome: 'draft-committed' });
          }
          return result;
        };
        // Direct pipeline upload: one whole-recording upload. With the job
        // route the final ASR draft lands first and releases Send; the Gemma
        // correction continues in the background as a replace-or-suggest offer.
        // A failure before ASR falls back to the existing windowed direct ASR.
        if (rec.pipelineEnabled) {
          const publishCommitted = (text, flags = {}) => {
            const degraded = flags.degraded === true;
            const duplicate = flags.duplicate === true;
            if (limitSeconds != null) diagnostics.lastRecordingLimit = { seconds: limitSeconds, outcome: 'draft' };
            publish(rec.streaming && limitSeconds == null
              ? { phase: 'idle', message: '', elapsed: 0, sessionId: null, degraded, duplicate }
              : { phase: 'done', message: String(text ?? ''), elapsed: rec.duration, sessionId: rec.sessionId, limitSeconds, degraded, duplicate });
            if (limitSeconds == null) clearStatusSoon(rec.sessionId, 4000);
          };
          const applyAsrStage = (asrPayload) => {
            if (rec.requests.signal.aborted || rec.generation !== recordingGenerationRef.current) return false;
            if (rec.counters) rec.counters.asrStageCallbacks += 1;
            // Exactly once per take: a repeated callback, a repeated poll or a
            // second finish route returns the committed state instead of inserting.
            if (!claimAsrStage(rec.insertionState)) return rec.asrSendable === true;
            const asr = classifyJobAsr(asrPayload, { sentText: rec.handoff === 'sent' ? rec.sentText : null });
            const degraded = asr.degraded === true;
            const duplicate = asr.duplicate === true;
            if (asrPayload?.dedup) diagnostics.lastDedup = asrPayload.dedup;
            if (asr.kind === 'empty') {
              if (rec.handoff !== 'sent') {
                fail(rec.sessionId, tRef.current('error.empty'), limitSeconds, false);
                recordTake(rec, { outcome: 'asr-empty' });
                return false;
              }
              failedFinalRef.current = null;
              publish({ phase: 'suggestionEmpty', message: '', elapsed: rec.duration, sessionId: rec.sessionId, limitSeconds, degraded });
              clearStatusSoon(rec.sessionId, 8000);
              rec.asrSendable = true;
              recordTake(rec, { outcome: 'asr-empty-sent' });
              return true;
            }
            rec.asrText = asr.text;
            if (rec.handoff === 'sent') {
              // The message already left the composer; ASR is a hint, never a rewrite.
              failedFinalRef.current = null;
              correctionRef.current = rec;
              publish(asr.kind === 'confirmed'
                ? { phase: 'correcting', message: '', elapsed: rec.duration, sessionId: rec.sessionId, limitSeconds, degraded, duplicate }
                : { phase: 'suggestion', message: asr.text, elapsed: rec.duration, sessionId: rec.sessionId, limitSeconds, degraded, duplicate });
              rec.asrSendable = true;
              recordTake(rec, { outcome: 'asr-sent' });
              return true;
            }
            let inserted = false;
            let measurement = null;
            try {
              if (rec.streaming) {
                // Streaming always replaces the whole owned draft: the preview
                // text and the base draft are never concatenated with the ASR text.
                const before = rec.input.state.getSnapshot();
                inserted = writeOwnedDraft(rec, resolveInput, inputActions, composeStreamDraft(rec.baseDraft, '', asr.text));
                const after = inserted ? rec.input.state.getSnapshot() : before;
                measurement = {
                  method: 'streaming-replace',
                  beforeDraft: String(before?.draft ?? ''),
                  afterDraft: String(after?.draft ?? ''),
                  beforeRevision: Number.isFinite(before?.draftRev) ? before.draftRev : null,
                  afterRevision: Number.isFinite(after?.draftRev) ? after.draftRev : null,
                  applied: inserted === true,
                  confirmed: inserted === true,
                };
              } else if (ownsDraft(rec, resolveInput)) {
                measurement = insertTakeDraft({
                  input: rec.input, inputActions, text: asr.text,
                  insertion: rec.insertion, insertionDraft: rec.insertionDraft,
                });
                inserted = measurement.applied === true;
              }
            } catch { inserted = false; }
            rec.insertionMethod = measurement?.method ?? 'none';
            rec.composerBeforeLength = typeof measurement?.beforeDraft === 'string' ? measurement.beforeDraft.length : null;
            rec.composerAfterLength = typeof measurement?.afterDraft === 'string' ? measurement.afterDraft.length : null;
            rec.draftRevisionBefore = Number.isFinite(measurement?.beforeRevision) ? measurement.beforeRevision : null;
            rec.draftRevisionAfter = Number.isFinite(measurement?.afterRevision) ? measurement.afterRevision : null;
            // Send waits for ASR only, never for the background correction.
            failedFinalRef.current = null;
            correctionRef.current = rec;
            if (!inserted) {
              if (limitSeconds != null) diagnostics.lastRecordingLimit = { seconds: limitSeconds, outcome: 'ready-to-insert' };
              publish({ phase: 'pending', message: asr.text, elapsed: rec.duration, sessionId: rec.sessionId, limitSeconds, degraded, duplicate });
              recordTake(rec, { outcome: 'asr-pending' });
              return false;
            }
            let snapshot = null;
            try { snapshot = rec.input.state.getSnapshot(); } catch { snapshot = null; }
            if (snapshot) {
              rec.ownedRevision = snapshot.draftRev;
              rec.ownedDraft = snapshot.draft;
              rec.conflict = false;
            }
            // The ledger learns the exact draft it wrote; the correction may
            // replace only that value and never appends next to it.
            commitAsr(rec.insertionState, asr.text,
              snapshot?.draft ?? measurement?.afterDraft ?? null,
              snapshot?.draftRev ?? measurement?.afterRevision ?? null);
            rec.asrSendable = true;
            publish({ phase: 'correcting', message: '', elapsed: rec.duration, sessionId: rec.sessionId, limitSeconds, degraded, duplicate });
            recordTake(rec, { outcome: 'asr-applied' });
            return true;
          };
          const replaceInsertedDraft = (corrected) => {
            // Only an applied ASR insertion may be replaced, and only through
            // the same channel that wrote it.
            if (rec.insertionState?.asrApplied !== true) return false;
            if (rec.insertionMethod === 'streaming-replace') {
              return writeOwnedDraft(rec, resolveInput, inputActions, composeStreamDraft(rec.baseDraft, '', corrected));
            }
            if (rec.insertionMethod !== 'insertion') return false;
            const insertion = rec.insertion;
            if (!insertion || !Number.isFinite(insertion.start) || !Number.isFinite(insertion.end)) return false;
            const source = String(rec.insertionDraft ?? '');
            const fragment = withSpacing(corrected, source, insertion);
            const target = source.slice(0, insertion.start) + fragment + source.slice(insertion.end);
            return writeOwnedDraft(rec, resolveInput, inputActions, target);
          };
          const applyCorrectionStage = (finalPayload) => {
            if (!mountedRef.current || rec.requests.signal.aborted) return;
            if (rec.generation !== recordingGenerationRef.current) return;
            if (rec.counters) rec.counters.correctionStageCallbacks += 1;
            if (correctionRef.current === rec) correctionRef.current = null;
            // One correction per take, even if the completion promise, a poll
            // and an ack racing each other all deliver a final payload.
            if (!claimCorrectionStage(rec.insertionState)) return;
            const sentNow = rec.handoff === 'sent';
            if (!sentNow && !rec.asrText) return;
            const degraded = finalPayload?.status === 'error' ||
              (typeof finalPayload?.fallback === 'string' && finalPayload.fallback !== 'none');
            const duplicate = finalPayload?.dedup?.status === 'duplicate';
            if (finalPayload?.dedup) diagnostics.lastDedup = finalPayload.dedup;
            let owned = false;
            let currentDraft = '';
            if (!sentNow) {
              try { owned = ownsDraft(rec, resolveInput); currentDraft = rec.input.state.getSnapshot().draft; } catch { owned = false; }
            }
            const correctedRaw = String(finalPayload?.correctedText ?? '').trim() || String(finalPayload?.text ?? '').trim();
            // Structural guard: a correction that is just the clean ASR text
            // repeated is offered, never written over the good draft.
            const guard = correctionGuard({
              asrText: rec.asrText ?? '',
              correctedText: correctedRaw,
              sentText: sentNow ? String(rec.sentText ?? '') : null,
            });
            rec.correctionTextLength = correctedRaw.length;
            rec.correctionDuplicateHint = guard.hint;
            const decision = correctionStageDecision({
              asrText: rec.asrText ?? '',
              asrDraft: rec.insertionState?.asrApplied === true ? (rec.insertionState.asrDraft ?? null) : null,
              correctedText: correctedRaw,
              sentText: sentNow ? rec.sentText : null,
              ownsDraft: owned,
              currentDraft,
            });
            rec.correctionDecision = decision.kind;
            if (sentNow) {
              failedFinalRef.current = null;
              const asrVisible = String(rec.asrText ?? '').trim();
              const sentAudible = String(rec.sentText ?? '').trim();
              if (decision.kind === 'confirmed' || decision.kind === 'empty') {
                // A degraded correction may still offer text that differs from
                // the message that left; identical text is not an offer.
                if (degraded && asrVisible && asrVisible !== sentAudible) {
                  publish({ phase: 'suggestion', message: asrVisible, elapsed: rec.duration, sessionId: rec.sessionId, limitSeconds, degraded, duplicate });
                } else {
                  publish({ phase: 'idle', message: '', elapsed: 0, sessionId: null, degraded, duplicate });
                  clearStatusSoon(rec.sessionId, 4000);
                }
                recordTake(rec, { outcome: 'correction-confirmed-sent' });
                return;
              }
              publish({ phase: 'suggestion', message: decision.text, elapsed: rec.duration, sessionId: rec.sessionId, limitSeconds, degraded, duplicate });
              recordTake(rec, { outcome: 'correction-suggestion-sent' });
              return;
            }
            if (decision.kind === 'replace' && guard.allow !== true) {
              // Keep the clean ASR draft. A structurally blocked candidate is
              // NOT offered as an insertable correction: only a read-only notice.
              rec.blockedCorrection = true;
              try { rec.composerFinalLength = String(rec.input.state.getSnapshot()?.draft ?? '').length; } catch { rec.composerFinalLength = null; }
              publish({ phase: 'blocked', message: '', blockedReason: guard.reason || 'structural_duplicate', elapsed: rec.duration, sessionId: rec.sessionId, limitSeconds, degraded, duplicate });
              recordTake(rec, { outcome: 'correction-blocked-' + guard.reason });
              return;
            }
            if (decision.kind === 'replace') {
              let replaced = false;
              try { replaced = replaceInsertedDraft(decision.text); } catch { replaced = false; }
              if (replaced) {
                rec.asrText = decision.text;
                let snapshot = null;
                try { snapshot = rec.input.state.getSnapshot(); } catch { snapshot = null; }
                rec.ownedRevision = snapshot?.draftRev ?? rec.ownedRevision;
                rec.ownedDraft = snapshot?.draft ?? rec.ownedDraft;
                commitCorrection(rec.insertionState, decision.text);
                rec.correctionDraft = snapshot ? String(snapshot.draft ?? '') : null;
                rec.composerFinalLength = snapshot ? String(snapshot.draft ?? '').length : null;
                publishCommitted(decision.text, { degraded, duplicate });
                recordTake(rec, { outcome: 'correction-replaced' });
                return;
              }
            }
            if (decision.kind === 'confirmed' || decision.kind === 'empty' || decision.kind === 'keepAsr') {
              try { rec.composerFinalLength = String(rec.input.state.getSnapshot()?.draft ?? '').length; } catch { rec.composerFinalLength = null; }
              if (rec.insertionState?.asrApplied === true) publishCommitted(rec.asrText, { degraded, duplicate });
              else publish({ phase: 'pending', message: rec.asrText, elapsed: rec.duration, sessionId: rec.sessionId, limitSeconds, degraded, duplicate });
              recordTake(rec, { outcome: 'correction-kept-asr' });
              return;
            }
            // User-edited or conflicting drafts only ever receive an offer.
            try { rec.composerFinalLength = String(rec.input.state.getSnapshot()?.draft ?? '').length; } catch { rec.composerFinalLength = null; }
            publish({ phase: 'suggestion', message: decision.text, elapsed: rec.duration, sessionId: rec.sessionId, limitSeconds, degraded, duplicate });
            recordTake(rec, { outcome: 'correction-suggestion' });
          };
          let asrSendable = false;
          try {
            const uploaded = await pipelineJobFinal(rec, {
              onAsrStage: (asrPayload) => { asrSendable = applyAsrStage(asrPayload); return asrSendable; },
              onCorrectionStage: (finalPayload) => applyCorrectionStage(finalPayload),
            });
            if (!isCurrent()) return false;
            if (uploaded.kind === 'job') {
              // The ASR draft is committed; the correction finishes in the
              // background. A second finish route reads the same committed state.
              if (rec.fallbackPath === 'none' || !rec.fallbackPath) rec.fallbackPath = 'job';
              return rec.asrSendable === true || asrSendable === true;
            }
            // A sync/direct result is only admissible while nothing was inserted.
            if (rec.fallbackPath === 'none' || !rec.fallbackPath) rec.fallbackPath = 'sync';
            const classified = classifyPipelineResult(uploaded.result, { sentText: sent ? rec.sentText : null });
            const degraded = classified.degraded === true;
            const duplicate = classified.dedup?.status === 'duplicate';
            diagnostics.lastDedup = classified.dedup;
            if (classified.kind === 'empty') {
              if (!sent) { fail(rec.sessionId, tRef.current('error.empty'), limitSeconds, false); return false; }
              failedFinalRef.current = null;
              publish({ phase: 'suggestionEmpty', message: '', elapsed: rec.duration, sessionId: rec.sessionId, limitSeconds, degraded });
              clearStatusSoon(rec.sessionId, 8000);
              return true;
            }
            const transcript = classified.text;
            if (sent) {
              // The message already left the composer; a correction is only a
              // suggestion and must never rewrite what was sent.
              failedFinalRef.current = null;
              if (classified.kind === 'confirmed') {
                publish({ phase: 'idle', message: '', elapsed: 0, sessionId: null, degraded, duplicate });
                clearStatusSoon(rec.sessionId, 4000);
                return true;
              }
              publish({ phase: 'suggestion', message: transcript, elapsed: rec.duration, sessionId: rec.sessionId, limitSeconds, degraded, duplicate });
              return true;
            }
            const inserted = commitDraftText(transcript).inserted;
            failedFinalRef.current = null;
            if (!inserted) {
              if (limitSeconds != null) diagnostics.lastRecordingLimit = { seconds: limitSeconds, outcome: 'ready-to-insert' };
              publish({ phase: 'pending', message: transcript, elapsed: rec.duration, sessionId: rec.sessionId, limitSeconds, degraded, duplicate });
              return false;
            }
            if (limitSeconds != null) diagnostics.lastRecordingLimit = { seconds: limitSeconds, outcome: 'draft' };
            publish(rec.streaming && limitSeconds == null
              ? { phase: 'idle', message: '', elapsed: 0, sessionId: null, degraded, duplicate }
              : { phase: 'done', message: transcript, elapsed: rec.duration, sessionId: rec.sessionId, limitSeconds, degraded, duplicate });
            if (limitSeconds == null) clearStatusSoon(rec.sessionId, 4000);
            return true;
          } catch (error) {
            pipelineCancelJob(rec);
            if (!isCurrent()) return false;
            if (rec.requests.signal.aborted) return false;
            // A job failure after the ASR draft was committed must not start a
            // second final ASR: the draft is already in the composer and the
            // commit gate would refuse to insert it again.
            const plan = fallbackDecision({
              asrApplied: rec.insertionState?.asrApplied === true,
              fallbackDirect: rec.pipeline?.fallbackDirectAsr !== false,
            });
            if (plan === 'suppress-asr-applied') {
              rec.fallbackPath = 'none';
              rec.degraded = 'correction';
              diagnostics.lastPipeline = { mode: 'correction-only', reason: error.code ?? 'pipeline_error' };
              recordTake(rec, { outcome: 'fallback-suppressed-asr-applied' });
              if (rec.insertionState?.asrApplied === true) publishCommitted(rec.asrText, { degraded: true });
              return true;
            }
            if (plan === 'fail' || !shouldFallbackToDirect(error, { fallbackDirect: true })) {
              const empty = error.code === 'empty';
              fail(rec.sessionId, empty ? tRef.current('error.empty') : tRef.current('error.rigFinal'), limitSeconds);
              return false;
            }
            rec.degraded = 'direct';
            rec.fallbackPath = 'direct-after-job';
            diagnostics.lastPipeline = { mode: 'direct', reason: error.code ?? 'pipeline_error' };
            publish({ phase: sent ? 'correcting' : 'processing', message: '', elapsed: rec.duration, sessionId: rec.sessionId, limitSeconds, degraded: true });
          }
        }
        try {
          if (!rec.finalDecode) {
            // The final pass always tries ALL captured PCM, including quiet and
            // sub-200ms suffixes. Do not promote preview text to a final result.
            const wav = encodeWav(mergeChunks(rec.chunks), rec.context.sampleRate);
            rec.finalDecode = createFinalTranscription(wav, {
              signal: rec.requests.signal, windowSeconds: RIG_WINDOW_SECONDS,
              send: (body, key) => api('/transcribe', {
                method: 'POST',
                headers: { 'content-type': 'audio/wav', 'x-dictation-language': navigator.language || 'ru-RU', ...captureHeaders(rec, 'final', key) },
                body, signal: rec.requests.signal,
              }),
            });
          }
          const result = await rec.finalDecode.finish();
          if (!isCurrent()) return false;
          const { text: transcript, uncertain: uncertainFinal } = result;
          if (!transcript) { fail(rec.sessionId, tRef.current('error.empty'), limitSeconds, false); return false; }
          const degraded = rec.degraded === 'direct';
          if (sent) {
            // Direct fallback also honours the handoff: suggest, never rewrite.
            failedFinalRef.current = null;
            publish({ phase: transcript.trim() === String(rec.sentText ?? '').trim() ? 'idle' : 'suggestion', message: transcript, elapsed: rec.duration, sessionId: rec.sessionId, limitSeconds, degraded, uncertainFinal });
            return true;
          }
          const inserted = commitDraftText(transcript).inserted;
          failedFinalRef.current = null;
          if (!inserted) {
            if (limitSeconds != null) diagnostics.lastRecordingLimit = { seconds: limitSeconds, outcome: 'ready-to-insert' };
            publish({ phase: 'pending', message: transcript, elapsed: rec.duration, sessionId: rec.sessionId, limitSeconds, uncertainFinal, degraded });
            return false;
          }
          if (limitSeconds != null) diagnostics.lastRecordingLimit = { seconds: limitSeconds, outcome: 'draft' };
          publish(rec.streaming && limitSeconds == null && !uncertainFinal
            ? { phase: 'idle', message: '', elapsed: 0, sessionId: null, degraded }
            : { phase: 'done', message: transcript, elapsed: rec.duration, sessionId: rec.sessionId, limitSeconds, uncertainFinal, degraded });
          if (limitSeconds == null && !uncertainFinal) clearStatusSoon(rec.sessionId, 4000);
          return !uncertainFinal; // Keep recovered text, but do not send without review.
        } catch (error) {
          if (!isCurrent()) return false;
          const empty = error.code === 'empty' || (error.status === 502 && error.code === 'native_empty');
          const busy = ['upload_busy', 'queue_full', 'work_full', 'delivery_full', 'worker_unavailable', 'resource_wait', 'draining'].includes(error.code);
          const code = empty ? 'error.empty' : rec.backend === 'rig'
            ? busy ? 'error.rigBusyFinal' : 'error.rigFinal'
            : friendlyError(error);
          fail(rec.sessionId, code.includes('.') ? tRef.current(code) : code, limitSeconds);
          return false;
        }
      }, [clearStatusSoon, fail, inputActions, resolveInput]);

      // One finish execution per take. Stop, Send, the recording limit and a
      // repeated stop share one promise; only an explicit retry after a failed
      // attempt may start a new execution and re-action the stages.
      const finishRecording = useCallback((early = false) => {
        const rec = recRef.current || failedFinalRef.current;
        if (!rec) {
          if (startingRef.current) {
            releaseStartup(startingRef.current);
            startingRef.current = null;
            if (store.state.sessionId === sessionId) publish({ phase: 'idle', message: '', elapsed: 0, sessionId: null });
            return Promise.resolve(true);
          }
          return Promise.resolve(false);
        }
        if (rec.finishPromise) {
          if (rec.counters) rec.counters.finishCalls += 1;
          return rec.finishPromise;
        }
        if (rec.counters) rec.counters.finishCalls += 1;
        if (rec.finishResult !== undefined && rec.finishResult !== true) resetTakeStages(rec.insertionState);
        const promise = runFinish(rec, early);
        rec.finishPromise = promise;
        promise.then((result) => { rec.finishResult = result; }, () => { rec.finishResult = false; })
          .then(() => { if (rec.finishPromise === promise) rec.finishPromise = null; });
        return promise;
      }, [runFinish, sessionId]);

      const stop = useCallback(() => {
        const rec = recRef.current || failedFinalRef.current;
        if (rec?.counters) rec.counters.stopCalls += 1;
        if (finishingRef.current) return finishingRef.current;
        const result = finishRecording();
        finishingRef.current = result;
        const clear = () => { if (finishingRef.current === result) finishingRef.current = null; };
        void result.then(clear, clear);
        return result;
      }, [finishRecording]);

      // Early send: the live preview draft is already in the composer, so the
      // message may leave before the pipeline correction. Capture stops
      // synchronously; the final decode continues in the background and may
      // only offer a suggestion afterwards.
      const earlySendWanted = useCallback(() => {
        const rec = recRef.current;
        if (!rec || rec.active !== true) return false;
        return earlySendPlan({
          enabled: rec.earlySend === true,
          recording: rec.active === true,
          streaming: rec.streaming === true,
          draft: rec.input.state.getSnapshot().draft,
          baseDraft: rec.baseDraft,
        }) === 'early';
      }, []);

      const beginEarlySend = useCallback(() => {
        const rec = recRef.current;
        if (!rec || rec.active !== true || rec.handoff !== 'owned' || !earlySendWanted()) return false;
        const snapshot = rec.input.state.getSnapshot();
        rec.sentText = String(snapshot.draft ?? '');
        rec.handoff = 'sent';
        // The 30-second review countdown must not arm on a message that left.
        reviewBlockedRef.current = true;
        reviewRef.current?.cancel('sent');
        activeChangeRef.current?.(false);
        // finishRecording closes the tracks/processor before its first await.
        void finishRecording(true).catch(() => {});
        return true;
      }, [earlySendWanted, finishRecording]);
      earlySendRef.current = earlySendWanted;
      beginEarlySendRef.current = beginEarlySend;

      // Manual pending/correction chips: one take gets at most one manual
      // commit. The ledger is separate from the UI phase, keyed by takeId and
      // source, and a repeat click that sees applying/applied cannot touch the
      // composer. A correction never appends to an applied ASR: it replaces the
      // ASR span or fails closed.
      const applyManualCorrection = (rec, text, input, inputActions, settle) => {
        const value = String(text ?? '').trim();
        if (!value) return false;
        let before = null;
        try { before = input.state.getSnapshot(); } catch { return false; }
        const draft = String(before?.draft ?? '');
        const revision = Number.isFinite(before?.draftRev) ? before.draftRev : null;
        if (rec.insertionState?.asrApplied === true) {
          const asrDraft = typeof rec.insertionState.asrDraft === 'string' ? rec.insertionState.asrDraft : null;
          if (asrDraft === null || draft !== asrDraft) {
            // The composer no longer holds exactly what ASR wrote. Only a
            // message that already left the composer may take a caret insert;
            // an edited draft fails closed instead of appending a duplicate.
            if (rec.handoff !== 'sent') return false;
            const measured = insertTakeDraft({ input, inputActions, text: value, insertion: rec.insertion, insertionDraft: rec.insertionDraft });
            settle(measured.afterDraft, measured.afterRevision);
            return measured.applied === true;
          }
          let target = null;
          if (rec.insertionMethod === 'streaming-replace') {
            target = composeStreamDraft(rec.baseDraft, '', value);
          } else if (rec.insertionMethod === 'insertion') {
            const insertion = rec.insertion;
            if (!insertion || !Number.isFinite(insertion.start) || !Number.isFinite(insertion.end)) return false;
            const source = String(rec.insertionDraft ?? '');
            target = source.slice(0, insertion.start) + withSpacing(value, source, insertion) + source.slice(insertion.end);
          }
          if (typeof target !== 'string') return false;
          if (target !== draft) {
            try { inputActions.setDraft(target); } catch { return false; }
            let after = null;
            try { after = input.state.getSnapshot(); } catch { after = null; }
            settle(after?.draft, after?.draftRev);
            if (String(after?.draft ?? '') === draft) return false;
            rec.ownedDraft = String(after?.draft ?? '');
            rec.ownedRevision = after?.draftRev ?? rec.ownedRevision;
            rec.conflict = false;
            commitCorrection(rec.insertionState, value);
            rec.correctionDraft = String(after?.draft ?? '');
            return true;
          }
          settle(draft, revision);
          return true;
        }
        const measured = insertTakeDraft({ input, inputActions, text: value, insertion: rec.insertion, insertionDraft: rec.insertionDraft });
        settle(measured.afterDraft, measured.afterRevision);
        return measured.applied === true;
      };

      const runManualInsert = useCallback((source) => {
        const rec = manualTakeRef.current;
        const ledger = rec?.manualInsertState;
        if (!ledger || (source !== 'pending' && source !== 'correction')) return false;
        ledger.clicks += 1; // every click, including ignored repeats
        if (!beginManualInsert(ledger, source)) { recordTake(rec); return false; }
        const snapshot = store.state;
        const input = rec.input;
        const readDraft = () => { try { return input.state.getSnapshot(); } catch { return null; } };
        const before = readDraft();
        const beforeDraft = String(before?.draft ?? '');
        const beforeRevision = Number.isFinite(before?.draftRev) ? before.draftRev : null;
        let afterDraft = beforeDraft;
        let afterRevision = beforeRevision;
        const settle = (draft, revision) => {
          afterDraft = String(draft ?? '');
          if (Number.isFinite(revision)) afterRevision = revision;
        };
        let ok = false;
        let reason = '';
        try {
          if (snapshot.sessionId !== rec.sessionId) reason = 'session_mismatch';
          else if (source === 'pending') {
            if (snapshot.phase !== 'pending') reason = 'phase_mismatch';
            else {
              const measured = insertTakeDraft({
                input, inputActions, text: snapshot.message,
                insertion: rec.insertion, insertionDraft: rec.insertionDraft,
              });
              ok = measured.applied === true;
              settle(measured.afterDraft, measured.afterRevision);
              if (!ok) reason = 'insert_failed';
            }
          } else if (snapshot.phase !== 'suggestion') reason = 'phase_mismatch';
          else if (rec.blockedCorrection === true) reason = 'structural_duplicate';
          else ok = applyManualCorrection(rec, snapshot.message, input, inputActions, settle) === true;
        } catch { ok = false; reason = reason || 'exception'; }
        if (!ok && !reason) reason = 'insert_failed';
        try { const after = readDraft(); settle(after?.draft, after?.draftRev); } catch { /* Keep the measurement. */ }
        finishManualInsert(ledger, {
          ok, text: ok ? String(snapshot.message ?? '') : '',
          revision: afterRevision, beforeRevision,
          beforeLength: beforeDraft.length, afterLength: afterDraft.length,
          reason,
        });
        rec.composerFinalLength = afterDraft.length;
        recordTake(rec);
        if (ok) {
          publish({
            phase: 'done', message: snapshot.message, elapsed: 0, sessionId: rec.sessionId,
            limitSeconds: snapshot.limitSeconds ?? null, uncertainFinal: snapshot.uncertainFinal === true,
            degraded: snapshot.degraded, duplicate: snapshot.duplicate === true,
          });
        } else {
          publish({
            phase: snapshot.phase, message: snapshot.message, elapsed: snapshot.elapsed,
            sessionId: snapshot.sessionId, limitSeconds: snapshot.limitSeconds ?? null,
            uncertainFinal: snapshot.uncertainFinal === true, degraded: snapshot.degraded,
            duplicate: snapshot.duplicate === true,
          });
        }
        return ok;
      }, [inputActions]);
      manualInsertRef.current = runManualInsert;

      const cancel = useCallback(async () => {
        const cancelledGeneration = ++recordingGenerationRef.current;
        reviewRef.current?.cancel('cancelled');
        releaseStartup(startingRef.current);
        startingRef.current = null;
        failedFinalRef.current?.requests.abort();
        failedFinalRef.current = null;
        const staleCorrection = correctionRef.current;
        correctionRef.current = null;
        if (staleCorrection) { staleCorrection.requests.abort(); pipelineCancelJob(staleCorrection); }
        const rec = recRef.current;
        if (!rec) {
          if (store.state.sessionId === sessionId) publish({ phase: 'idle', message: '', elapsed: 0, sessionId: null });
          return;
        }
        rec.active = false;
        rec.requests.abort();
        discardOpusCapture(rec.opus);
        rec.opus = null;
        activeChangeRef.current?.(false);
        window.clearInterval(rec.streamTimer);
        recRef.current = null;
        publishLevels(rec.sessionId, EMPTY_LEVELS, EMPTY_CLIPS);
        window.clearInterval(rec.timer);

        try {
          rec.processor.onaudioprocess = null;
          rec.source.disconnect();
          rec.processor.disconnect();
          rec.gain.disconnect();
        } catch {
          // Already disconnected.
        }
        for (const track of rec.stream.getTracks()) {
          try {
            track.stop();
          } catch {
            // Already stopped.
          }
        }
        try {
          await rec.context.close();
        } catch {
          // Closing an already closed context is harmless.
        }

        if (!mountedRef.current || cancelledGeneration !== recordingGenerationRef.current || resolveInput(rec.sessionId) !== rec.input) return;
        if (rec.streaming) {
          try {
            writeOwnedDraft(rec, resolveInput, inputActions, rec.baseDraft);
          } catch {
            // Never replace user edits with an old pre-recording draft.
          }
        }
        if (store.state.sessionId === sessionId) publish({ phase: 'idle', message: '', elapsed: 0, sessionId: null });
      }, [inputActions, resolveInput, sessionId]);

      stopRef.current = stop;
      cancelRef.current = cancel;

      const start = useCallback(async () => {
        if (recRef.current || finishingRef.current || startingRef.current) return;
        if (!mountedRef.current || props.locked || (canRecord && !canRecord(sessionId))) return;
        const choice = microphone.getSnapshot();
        if (choice.revealing) return;
        // Freeze the device at admission, including for hold-to-talk and question answers.
        const preferredInput = choice.preference;
        const activeElsewhere = ({ sessionId: id, phase }) => id && id !== sessionId && ['starting', 'recording', 'processing'].includes(phase);
        const other = store.state;
        const previous = activeElsewhere(other) && voiceControls.get(other.sessionId);
        if (activeElsewhere(other) && !previous?.cancel) return;
        if (!submitGateRef.current) {
          fail(sessionId, tRef.current('error.submitUnsupported'));
          return;
        }
        const input = resolveInput(sessionId);
        if (!input || !['plain', 'claimed'].includes(input.state.getSnapshot().phase)) return;
        failedFinalRef.current = null; // A new recording explicitly replaces any failed raw take.
        const staleCorrection = correctionRef.current;
        correctionRef.current = null;
        if (staleCorrection) { staleCorrection.requests.abort(); pipelineCancelJob(staleCorrection); }
        reviewRef.current?.cancel('new-recording');
        // A hold must own startup immediately, even while a previous composer is closing.
        const token = { generation: ++recordingGenerationRef.current };
        startingRef.current = token;
        window.clearTimeout(clearTimerRef.current);
        const isCurrent = () => mountedRef.current && startingRef.current === token && resolveInput(sessionId) === input;
        try {
          if (previous) {
            await previous.cancel();
            if (!isCurrent() || props.locked || (canRecord && !canRecord(sessionId)) || activeElsewhere(store.state)) return;
          }
          publish({ phase: 'starting', message: '', elapsed: 0, sessionId });

          let status;
          try {
            status = await api('/status');
          } catch {
            if (isCurrent()) fail(sessionId, tRef.current('error.network'));
            return;
          }
          if (!isCurrent()) return;
          pipelineFlags = status.pipeline ?? null;

          if (!status?.ready) {
            publish({ phase: 'idle', message: '', elapsed: 0, sessionId: null });
            setPrepareOpen(true);
            return;
          }

          let capture;
          try {
            capture = await openMicrophone(navigator.mediaDevices, preferredInput);
            token.stream = capture.stream;
          } catch (error) {
            if (isCurrent()) {
              const key = error?.message;
              fail(sessionId, key?.startsWith('error.mic') ? tRef.current(key) : tRef.current('error.micOpen'));
              void microphone.refresh();
            }
            return;
          }
          if (!isCurrent()) return;
          const { stream, label: microphoneLabel } = capture;
          void microphone.refresh();

          const AudioContextClass = window.AudioContext || window.webkitAudioContext;
          if (!AudioContextClass) {
            fail(sessionId, tRef.current('error.micUnsupported'));
            return;
          }

          const context = new AudioContextClass();
          token.context = context;
          await context.resume();
          if (!isCurrent()) return;

          const snapshot = input.state.getSnapshot();
          const source = context.createMediaStreamSource(stream);
          const processor = context.createScriptProcessor(4096, 1, 1);
          const gain = context.createGain();
          gain.gain.value = 0;
          source.connect(processor);
          processor.connect(gain);
          gain.connect(context.destination);
          const insertion = captureInsertion(inputActions);
          const insertionDraft = snapshot.draft;
          const streaming =
            typeof inputActions?.setDraft === 'function' &&
            (snapshot.occurrences?.length ?? 0) === 0 &&
            insertion !== undefined &&
            insertion.start === insertion.end &&
            insertion.start === snapshot.draft.length;
          const baseDraft = snapshot.draft;
          const budget = createRecordingBudget(context.sampleRate, status.maxRecordingSeconds);
          const finishAtLimit = () => {
            const rec = recRef.current;
            if (!rec?.active || rec.generation !== token.generation || rec.limitSeconds != null) return;
            rec.limitSeconds = budget.seconds;
            diagnostics.lastRecordingLimit = { seconds: budget.seconds, outcome: 'processing' };
            window.clearTimeout(limitFlashTimer.current);
            setLimitFlash(true);
            limitFlashTimer.current = window.setTimeout(() => setLimitFlash(false), 700);
            // This is finalization, not the drag-cancel path. Do not arm auto-send.
            void stopRef.current?.();
          };
          const chunks = [];
          const levels = [];
          const clips = [];
          const streamState = {
            pendingChunks: [],
            silenceMs: 0,
            sampleRate: context.sampleRate,
            maxSeconds: Number(status.maxSegmentSeconds) > 0 ? Number(status.maxSegmentSeconds) : 20,
            hasSpeech: false,
            speechVersion: 0,
            decodedSpeechVersion: -1,
            finalizedText: '',
            partialText: '',
          };
          processor.onaudioprocess = (event) => {
            if (!recRef.current?.active || recRef.current.generation !== token.generation) return;
            const input = budget.take(event.inputBuffer.getChannelData(0));
            if (!input.length) return;
            chunks.push(new Float32Array(input));
            let sum = 0;
            let peak = 0;
            for (let index = 0; index < input.length; index += 1) {
              const value = input[index];
              sum += value * value;
              const magnitude = Math.abs(value);
              if (magnitude > peak) peak = magnitude;
            }
            const rms = Math.sqrt(sum / input.length);
            levels.push(Math.max(0, Math.min(1, rms / 0.16)));
            clips.push(peak >= 0.92 || rms >= 0.3);
            if (levels.length > 96) {
              levels.shift();
              clips.shift();
            }
            publishLevels(sessionId, levels.slice(), clips.slice());
            if (streaming) {
              if (rms >= SPEECH_RMS) {
                streamState.hasSpeech = true;
                streamState.speechVersion += 1;
                streamState.pendingChunks.push(new Float32Array(input));
                streamState.silenceMs = 0;
              } else if (streamState.hasSpeech) {
                streamState.pendingChunks.push(new Float32Array(input));
                streamState.silenceMs += (input.length / streamState.sampleRate) * 1000;
              }
            }
            if (budget.full()) finishAtLimit();
          };

          const startedAt = performance.now();
          const timer = window.setInterval(() => {
            if (recRef.current?.generation !== token.generation) return;
            const elapsed = (performance.now() - startedAt) / 1000;
            if (elapsed >= budget.seconds) {
              finishAtLimit();
              return;
            }
            publish({ phase: 'recording', message: '', elapsed, sessionId });
          }, 250);

          // A parallel Opus capture only exists for the direct pipeline upload.
          // The classic path keeps using PCM windows and pays no extra encoder.
          const opus = status.pipeline?.enabled === true ? startOpusCapture(stream) : null;
          token.opus = opus;
          // One identity for the whole take: it owns the exactly-once flags,
          // the job memo and the finish memo.
          const takeId = window.crypto.randomUUID();
          recRef.current = {
            stream,
            microphoneLabel,
            context,
            source,
            processor,
            gain,
            chunks,
            opus: token.opus ?? null,
            opusBlob: null,
            pipeline: status.pipeline ?? null,
            pipelineEnabled: status.pipeline?.enabled === true,
            earlySend: status.pipeline?.earlySend === true,
            handoff: 'owned',
            sentText: null,
            degraded: null,
            duplicate: false,
            startedAt,
            timer,
            insertion,
            insertionDraft,
            sessionId,
            streaming,
            baseDraft,
            input,
            generation: token.generation,
            takeId,
            insertionState: createTakeInsertion(takeId),
            manualInsertState: createManualInsertState(takeId),
            blockedCorrection: false,
            counters: { stopCalls: 0, finishCalls: 0, submitCalls: 0, asrStageCallbacks: 0, correctionStageCallbacks: 0 },
            finishPromise: null,
            finishResult: undefined,
            jobPromise: null,
            asrSendable: false,
            insertionMethod: 'none',
            composerBeforeLength: null,
            composerAfterLength: null,
            draftRevisionBefore: null,
            draftRevisionAfter: null,
            jobDraftDuplicateHint: null,
            backend: status.backend,
            requestSequence: 0,
            previewRequest: createPreviewBarrier(),
            requests: new AbortController(),
            ownedDraft: snapshot.draft,
            ownedRevision: snapshot.draftRev,
            conflict: false,
            streamState,
            streamTimer: 0,
            active: true,
          };
          manualTakeRef.current = recRef.current;
          // The active recording now owns these resources; startup cancellation
          // owns only resources still awaiting permission/audio-context readiness.
          token.stream = null;
          token.context = null;
          token.opus = null;
          if (streaming) {
            recRef.current.streamTimer = window.setInterval(() => {
              void streamPartial();
            }, 900);
          }

          publishLevels(sessionId, EMPTY_LEVELS, EMPTY_CLIPS);
          publish({ phase: 'recording', message: '', elapsed: 0, sessionId });
          activeChangeRef.current?.(true);
        } catch {
          if (isCurrent()) fail(sessionId, tRef.current('error.generic'));
        } finally {
          releaseStartup(token);
          if (startingRef.current === token) startingRef.current = null;
        }
      }, [fail, inputActions, sessionId, resolveInput, streamPartial, canRecord, props.locked, microphone]);

      startRef.current = start;

      useEffect(() => {
        const control = {
          start: () => startRef.current?.(), stop: () => stopRef.current?.(), cancel: () => cancelRef.current?.(),
          manualState: () => manualTakeRef.current?.manualInsertState ?? null,
          manualInsert: source => manualInsertRef.current?.(source) === true,
          discard: () => {
            recordingGenerationRef.current += 1;
            reviewBlockedRef.current = true;
            failedFinalRef.current?.requests.abort();
            failedFinalRef.current = null;
            const staleCorrection = correctionRef.current;
            correctionRef.current = null;
            if (staleCorrection) { staleCorrection.requests.abort(); pipelineCancelJob(staleCorrection); }
            reviewRef.current?.cancel('cancelled');
          },
        };
        voiceControls.set(sessionId, control);
        return () => { if (voiceControls.get(sessionId) === control) voiceControls.delete(sessionId); };
      }, [sessionId]);

      useEffect(() => {
        if (!sendLabels) return; // Question answers NEVER inherit automatic message sending.
        const input = resolveInput(sessionId);
        if (!input || input.targetKind === 'question') return;
        const current = () => mountedRef.current && resolveInput(sessionId) === input && !props.locked && (!canRecord || canRecord(sessionId)) &&
          ![...voiceControls.values()].some(control => control.questionSession === sessionId) &&
          Boolean(activityRef.current?.isConnected) && document.visibilityState !== 'hidden';
        // The explicit pointer gesture authorizes capture even if mobile focus is
        // stale. Automatic sending still requires a focused foreground page.
        const autoCurrent = () => current() && (typeof document.hasFocus !== 'function' || document.hasFocus());
        const focused = () => {
          const card = activityRef.current?.closest('[data-composer-card]');
          const element = document.activeElement;
          return card?.contains(element) && element?.matches?.('textarea,input,[contenteditable="true"],[role="textbox"]');
        };
        const review = createReviewCountdown({
          read: () => input.state.getSnapshot(), current: autoCurrent,
          submit: (...args) => input.submit(...args),
          publish: (next) => {
            if (!mountedRef.current) return;
            if (next.active) publish({ phase: 'review', sessionId, message: '', remaining: next.remaining });
            else if (store.state.phase === 'review' && store.state.sessionId === sessionId) publish({ phase: 'idle', sessionId: null, message: '' });
          },
          setInterval: window.setInterval.bind(window), clearInterval: window.clearInterval.bind(window),
        });
        reviewRef.current = review;
        const off = bindNativeHold({
          root: () => activityRef.current, input, labels: sendLabels,
          allowed: () => canBeginHold({ current: current(), guardReady: submitGateRef.current, locked: Boolean(props.locked),
            recording: Boolean(recRef.current), starting: Boolean(startingRef.current), finishing: Boolean(finishingRef.current),
            phase: input.state.getSnapshot().phase }),
          unavailable: () => input.notify('info', tRef.current('hold.unavailable')),
          start: () => { reviewBlockedRef.current = false; review.cancel('new-recording'); return startRef.current?.(); },
          stop: () => stopRef.current?.(), cancel: () => cancelRef.current?.(),
          hasCapture: () => Boolean(recRef.current?.chunks.length),
          captureOwner: () => recRef.current?.generation ?? startingRef.current?.generation,
          reviewed: (args) => {
            if (reviewBlockedRef.current || !current()) return;
            window.clearTimeout(clearTimerRef.current);
            review.arm(args);
          },
          focus: () => { reviewBlockedRef.current = true; review.cancel('focused'); },
          changed: () => review.check(), trace: result => { diagnostics.lastTouchHold = result; }, document, window,
        });
        return () => { off(); review.dispose(); if (reviewRef.current === review) reviewRef.current = null; };
      }, [sendLabels, resolveInput, sessionId, inputActions, canRecord, props.locked]);

      const recording = state.phase === 'recording' && state.sessionId === sessionId;
      const busy = (state.phase === 'processing' || state.phase === 'starting' || state.phase === 'correcting') && state.sessionId === sessionId;
      const pending = state.phase === 'pending' && state.sessionId === sessionId;
      const actionLabel = recording ? t('mic.stop') : pending ? t('mic.pending') : busy ? t('mic.processing') : (props.micLabel || t('mic.start'));
      const title = `${actionLabel} · ${t('mic.current', { name: (recording && recRef.current?.microphoneLabel) || micLabels.current })}`;

      useEffect(() => {
        const onKeyDown = (event) => {
          if (event.defaultPrevented || event.isComposing || event.target?.closest?.('.dsh-lp-device-menu') || (canRecord && !canRecord(sessionId))) return;
          if (props.targetKind !== 'question' && [...voiceControls.values()].some(control => control.questionSession === sessionId)) return;
          const current = store.state;
          const isRecording = current.phase === 'recording' && current.sessionId === sessionId;
          const isBusy = current.phase === 'processing' || current.phase === 'starting';
          const ctrlSpace =
            event.ctrlKey &&
            !event.altKey &&
            !event.metaKey &&
            (event.code === 'Space' || event.key === ' ');

          if (ctrlSpace) {
            if (event.repeat || prepareOpenRef.current) return;
            event.preventDefault();
            event.stopPropagation();
            if (isRecording) {
              void stopRef.current?.();
            } else if (!isBusy && current.phase !== 'pending') {
              void startRef.current?.();
            }
            return;
          }

          if (event.key === 'Escape' && isRecording) {
            if (event.repeat) return;
            event.preventDefault();
            event.stopPropagation();
            void cancelRef.current?.();
            return;
          }

          // Let the native keymap resolve Enter, queue/steer, slash menus and
          // modifiers. The SessionInput.submit gate finalizes before admission.
        };
        window.addEventListener('keydown', onKeyDown, true);
        return () => window.removeEventListener('keydown', onKeyDown, true);
      }, [inputActions, sessionId, props.targetKind, canRecord]);

      useEffect(() => {
        activeChangeRef.current?.(recording);
        return () => activeChangeRef.current?.(false);
      }, [recording]);

      return h(
        React.Fragment,
        null,
        h('style', { key: 'style' }, STYLE),
        h(
          'div',
          {
            key: 'activity',
            ref: activityRef,
            'data-dsh-lp-hold': sendLabels ? '' : undefined,
            className: `dsh-lp-activity${recording ? ' dsh-lp-activity-rec' : ''}`,
          },
          recording ? h(Waveform, { key: 'wave', levels, clips }) : null,
          h(
            'button',
            {
              key: 'button',
              type: 'button',
              className: `dsh-lp-mic${recording ? ' dsh-lp-mic-rec' : ''}`,
              title,
              'aria-label': title,
              'aria-pressed': recording ? 'true' : 'false',
              'aria-busy': busy ? 'true' : 'false',
              disabled: busy || pending || (!recording && (props.locked || microphoneSnapshot.revealing)),
              onPointerDown: event => { if (event.button === 0) event.preventDefault(); },
              onMouseDown: event => { if (event.button === 0) event.preventDefault(); },
              onClick: () => {
                if (recording) void stop();
                else void start();
              },
            },
            recording ? h(StopIcon) : busy ? h(Spinner) : h(MicIcon),
          ),
          recording ? null : h(MicrophonePicker, {
            key: sessionId, model: microphone, snapshot: microphoneSnapshot, labels: micLabels, t,
            disabled: busy || Boolean(props.locked),
          }),
        ),
        limitFlash ? ReactDOM.createPortal(h('div', { className: 'dsh-lp-limit-flash', 'aria-hidden': true }), document.body) : null,
        prepareOpen
          ? h(PrepareDialog, {
              key: 'prepare',
              t,
              onClose: () => setPrepareOpen(false),
              onReady: () => {
                setPrepareOpen(false);
                void start();
              },
            })
          : null,
      );
    }

    function StatusRow(props) {
      const { sessionId, locale, inputActions, useInput } = props;
      const draft = useInput((state) => state.draft);
      const state = useStore();
      const t = useT(locale);

      if (!state.sessionId || state.sessionId !== sessionId) return null;
      if (state.phase === 'idle' || state.phase === 'starting' || state.phase === 'recording') return null;

      const isError = state.phase === 'error';
      const isDone = state.phase === 'done';
      const isPending = state.phase === 'pending';
      const isReview = state.phase === 'review';
      const isRecording = state.phase === 'recording';
      const isCorrecting = state.phase === 'correcting';
      const isSuggestion = state.phase === 'suggestion';
      const isSuggestionEmpty = state.phase === 'suggestionEmpty';
      const isBlocked = state.phase === 'blocked';
      const control = voiceControls.get(sessionId);
      const manual = control?.manualState?.() ?? null;
      const manualSpent = Boolean(manual) && manual.status !== 'idle';
      const limitReached = state.limitSeconds != null;
      const time = limitReached ? recordingLimitLabel(state.limitSeconds) : '';
      const warning = state.uncertainFinal ? t('status.finalUncertain') : '';
      const notes = [];
      if (state.degraded === 'direct') notes.push(t('status.directFallback'));
      else if (state.degraded) notes.push(t('status.degraded'));
      if (state.duplicate) notes.push(t('status.duplicate'));
      const text = limitReached ? t(isDone ? 'status.limitDone' : isPending ? 'status.limitPending' : isError ? 'status.limitFailed' : 'status.limitProcessing',
        { time, text: preview(state.message), error: state.message })
        : isReview ? t('status.autoSend', { seconds: state.remaining }) : isError
        ? state.message
        : isSuggestion
          ? t('status.suggestion', { text: preview(state.message) })
          : isBlocked
            ? t('status.correctionBlocked')
          : isSuggestionEmpty
            ? t('status.suggestionEmpty')
            : isCorrecting
              ? t('status.correcting')
              : isRecording
                ? t('status.recording', { seconds: Math.floor(state.elapsed) })
                : isDone
                  ? t('status.done', { text: preview(state.message) })
                  : isPending
                    ? t('status.pending', { text: preview(state.message) })
                    : t('status.processing');
      const line = [text, warning, ...notes].filter(Boolean).join(' · ');

      // Both chips go through the take's one-shot manual ledger. A repeated
      // or rapid click is counted but never mutates the composer twice.
      const insertPending = () => {
        if (!isPending || manualSpent) return;
        if (control?.manualInsert?.('pending') === true && limitReached) {
          diagnostics.lastRecordingLimit = { seconds: state.limitSeconds, outcome: 'draft' };
        }
      };

      const insertCorrection = () => {
        if (!isSuggestion || manualSpent) return;
        control?.manualInsert?.('correction');
      };

      return h(
        React.Fragment,
        null,
        h('style', { key: 'style' }, STYLE),
        h(
          'div',
          {
            key: 'status',
            className: `dsh-lp-status${isRecording ? ' dsh-lp-status-rec' : ''}${isError ? ' dsh-lp-status-err' : ''}${isDone ? ' dsh-lp-status-ok' : ''}${isPending || isSuggestion ? ' dsh-lp-status-pending' : ''}${limitReached ? ' dsh-lp-status-limit' : ''}${warning ? ' dsh-lp-status-uncertain' : ''}`,
            role: isError ? 'alert' : 'status',
            'aria-live': isError ? 'assertive' : 'polite',
          },
          h('span', { className: `dsh-lp-dot${isRecording ? ' dsh-lp-dot-rec' : ''}`, 'aria-hidden': true }),
          h('span', { className: 'dsh-lp-status-text' }, line),
          isPending
            ? h(
                'button',
                {
                  type: 'button',
                  className: 'dsh-lp-insert',
                  disabled: manualSpent,
                  onClick: insertPending,
                },
                t('status.insert'),
              )
            : null,
          isSuggestion
            ? h(
                'button',
                {
                  type: 'button',
                  className: 'dsh-lp-insert',
                  disabled: manualSpent,
                  onClick: insertCorrection,
                },
                t('status.insertCorrection'),
              )
            : null,
          isReview ? h('button', {
            type: 'button', className: 'dsh-lp-insert',
            onClick: () => voiceControls.get(sessionId)?.discard(),
          }, t('status.cancelAutoSend')) : null,
          isError && state.canRetryFinal ? h('button', {
            type: 'button', className: 'dsh-lp-insert',
            onMouseDown: event => { if (event.button === 0) event.preventDefault(); },
            onPointerDown: event => { if (event.button === 0) event.preventDefault(); },
            onClick: () => { void voiceControls.get(sessionId)?.stop(); },
          }, t('status.retryFinal')) : null,
          isError || isPending || isSuggestion || isSuggestionEmpty || isBlocked || isCorrecting || ((limitReached || warning) && isDone)
            ? h(
                'button',
                {
                  type: 'button',
                  className: 'dsh-lp-dismiss',
                  title: t(state.canRetryFinal ? 'status.discardTake' : 'status.dismiss'),
                  'aria-label': t(state.canRetryFinal ? 'status.discardTake' : 'status.dismiss'),
                  onClick: () => { voiceControls.get(sessionId)?.discard(); publish({ phase: 'idle', message: '', elapsed: 0, sessionId: null }); },
                },
                '×',
              )
            : null,
        ),
      );
    }

    function PrepareDialog(props) {
      const { t, onClose, onReady } = props;
      const [status, setStatus] = useState(null);
      const [busy, setBusy] = useState(false);
      const [error, setError] = useState('');
      const primaryRef = useRef(null);
      const pollTimer = useRef(0);
      const tRef = useRef(t);
      tRef.current = t;

      const refresh = useCallback(async () => {
        try {
          const next = await api('/status');
          setStatus(next);
          if (next?.error) setError(next.error);
          else if (next?.ready) setError('');
          return next;
        } catch (failure) {
          setError(failure?.message || tRef.current('error.network'));
          return null;
        }
      }, []);

      useEffect(() => {
        let cancelled = false;
        const tick = async () => {
          if (cancelled) return;
          const next = await refresh();
          if (cancelled) return;
          if (!next?.ready) {
            pollTimer.current = window.setTimeout(tick, 1500);
          }
        };
        void tick();
        const focusTimer = window.setTimeout(() => primaryRef.current?.focus(), 50);
        return () => {
          cancelled = true;
          window.clearTimeout(pollTimer.current);
          window.clearTimeout(focusTimer);
        };
      }, [refresh]);

      useEffect(() => {
        const onKeyDown = (event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            onClose();
          }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
      }, [onClose]);

      const prepare = async () => {
        setBusy(true);
        setError('');
        try {
          await api('/prepare', { method: 'POST' });
          await refresh();
        } catch (failure) {
          setError(failure?.message || tRef.current('prepare.error'));
        } finally {
          setBusy(false);
        }
      };

      const ready = status?.ready === true;
      const failed = status?.phase === 'error';
      const preparing = busy || status?.preparing === true;
      const size = Number(status?.estimatedModelMb);
      const phase = status?.phase;

      let message;
      if (ready) message = t('prepare.ready');
      else if (failed) message = status?.error || t('prepare.error');
      else if (preparing) {
        message = phase === 'installing'
          ? t('prepare.phase.installing')
          : phase === 'downloading'
            ? t('prepare.phase.downloading', { model: status?.model || '' })
            : t('prepare.preparing');
      } else {
        message = status ? t('error.notPrepared') : t('prepare.phase.checking');
      }

      const dialog = h(
        'div',
        {
          className: 'dsh-lp-backdrop',
          onMouseDown: (event) => {
            if (event.target === event.currentTarget) onClose();
          },
        },
        h(
          'div',
          {
            className: 'dsh-lp-dialog',
            role: 'dialog',
            'aria-modal': 'true',
            'aria-labelledby': 'dsh-lp-prepare-title',
          },
          h('style', null, STYLE),
          h('h2', { id: 'dsh-lp-prepare-title' }, status?.backend === 'local' ? 'Local Parakeet · CPU6 · explicit rollback' : t('prepare.title')),
          h('p', null, status?.backend === 'local' ? 'Explicit local rollback selected. Existing shared Windows CPU worker; no Rig inference.' : t('prepare.description')),
          h(
            'div',
            { className: 'dsh-lp-model' },
            h('span', null, t('prepare.model', { model: status?.model || 'qwen3-asr-1.7b' })),
            Number.isFinite(size) && size > 0
              ? h('span', { className: 'dsh-lp-hint' }, t('prepare.size', { size }))
              : h('span', { className: 'dsh-lp-hint' }, t('prepare.sizeUnknown')),
          ),
          h(
            'div',
            {
              className: `dsh-lp-prepare-status${ready ? ' dsh-lp-status-ok' : failed ? ' dsh-lp-status-err' : ''}`,
              role: 'status',
              'aria-live': 'polite',
            },
            ready || failed ? h('span', { className: 'dsh-lp-dot' }) : h(Spinner),
            h('span', null, message),
          ),
          error ? h('div', { className: 'dsh-lp-error', role: 'alert' }, error) : null,
          h('div', { className: 'dsh-lp-hint' }, status?.backend === 'local' ? 'Explicit local rollback uses the existing installed Windows worker.' : t('prepare.hint')),
          h(
            'div',
            { className: 'dsh-lp-actions' },
            h(
              'button',
              { type: 'button', className: 'dsh-lp-button', onClick: onClose },
              t('prepare.close'),
            ),
            ready
              ? h(
                  'button',
                  {
                    ref: primaryRef,
                    type: 'button',
                    className: 'dsh-lp-button dsh-lp-button-primary',
                    onClick: onReady,
                  },
                  t('prepare.readyAction'),
                )
              : h(
                  'button',
                  {
                    ref: primaryRef,
                    type: 'button',
                    className: 'dsh-lp-button dsh-lp-button-primary',
                    onClick: () => void prepare(),
                    disabled: preparing,
                  },
                  preparing ? t('prepare.preparing') : failed ? t('prepare.retry') : t('prepare.start'),
                ),
          ),
        ),
      );

      return ReactDOM.createPortal(dialog, document.body);
    }
    return {
      inject: ['slots', 'locale', 'sessions', 'conversation', 'uiSession.sessionStatus'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, DICTS));
        ctx.effect(() => ctx.locale.register('local-parakeet.question', qvCopy));
        const media = navigator.mediaDevices;
        const microphone = createMicrophoneSelection(media, () => window.localStorage);
        ctx.effect(() => {
          const onStorage = (event) => {
            if (event.key === MICROPHONE_PREFERENCE_KEY || event.key === null) microphone.loadPreference();
          };
          media?.addEventListener?.('devicechange', microphone.refresh);
          window.addEventListener('storage', onStorage);
          void microphone.refresh();
          return () => {
            media?.removeEventListener?.('devicechange', microphone.refresh);
            window.removeEventListener('storage', onStorage);
            microphone.dispose();
          };
        }, 'local-parakeet: microphone selection');
        const VoiceMic = (props) => h(MicButton, { ...props, microphone });
        const resolveInput = (sessionId) => {
          const binding = ctx.sessions.binding(sessionId);
          return binding ? ctx.conversation.input.for(binding.ctx) : undefined;
        };
        const uiSession = ctx.get('uiSession');
        const canRecord = (sessionId) => Boolean(uiSession) && uiSession.sessionStatus.getSnapshot().get(sessionId)?.pendingInteraction === undefined;
        ctx.effect(() => {
          let pending = new Set();
          const update = () => {
            const next = new Set([...uiSession.sessionStatus.getSnapshot()].filter(([, status]) => status.pendingInteraction !== undefined).map(([id]) => id));
            for (const id of next) if (!pending.has(id)) void voiceControls.get(id)?.cancel?.();
            pending = next;
          };
          if (!uiSession) return;
          update();
          return uiSession.sessionStatus.subscribe(update);
        }, 'local-parakeet: composer ownership');
        const sendLabels = () => {
          const t = ctx.locale.bind('conversation');
          return ['input.send', 'input.send.queue', 'input.send.steer', 'input.continue', 'input.stop'].map(key => t(key));
        };
        const RigSettings = createRigSettings(React, { api, diagnostics });
        ctx.slots.inject('settings.section', () => ctx.slots.register({ name: 'settings.section', id: 'rig-asr', order: 65, label: 'Rig ASR' }, RigSettings));
        const questionVoice = createQuestionVoice(React, { MicButton: VoiceMic, StatusRow, locale: ctx.locale, controls: voiceControls });
        ctx.slots.inject('conversation.composer', () => ctx.slots.register({
          name: 'conversation.composer', priority: -1, select: questionVoice.select,
        }, questionVoice.Component));
        ctx.inject(['cordisInspect'], (scope) => {
          scope.effect(() => scope.get('cordisInspect').register({
            manifest: {
              id: 'LocalParakeet',
              description: 'Read-only voice capture and submit-guard readiness; no audio or draft text.',
              methods: [{
                name: 'status', description: 'Read this page’s voice plugin version and readiness without opening a microphone.',
                inputSchema: { type: 'object', properties: { touchOnly: { type: 'boolean' } }, additionalProperties: false },
                outputSchema: { type: 'object', description: 'Version, control readiness, menu fit, and last touch hold or recording-limit outcome. No device identifiers, draft text, or coordinates.' },
              }],
            },
            async query(method, input) {
              if (method !== 'status') throw new Error('Unknown method');
              const touch = navigator.maxTouchPoints > 0;
              if (input?.touchOnly && !touch) throw new Error('not-touch-page');
              const microphoneMenuLayout = microphoneMenuLayoutStatus();
              return {
                version: '1.4.2', origin: window.location.origin, touch,
                secureContext: window.isSecureContext === true,
                microphoneApi: typeof media?.getUserMedia === 'function',
                microphoneListApi: typeof media?.enumerateDevices === 'function',
                microphonePickers: diagnostics.microphonePickers,
                microphoneMenuFitsViewport: microphoneMenuLayout.open?.fitsViewport ?? null,
                microphoneMenuLayout,
                audioContextApi: Boolean(window.AudioContext || window.webkitAudioContext),
                phase: store.state.phase, submitGuards: diagnostics.guards,
                questionVoice: true, holdToTalk: true, autoSendSeconds: 30, pendingInteractionGuard: Boolean(uiSession),
                touchHoldSlopPercent: TOUCH_HOLD_SLOP_FRACTION * 100,
                lastTouchHold: diagnostics.lastTouchHold,
                rigMaxRecordingSeconds: RIG_MAX_RECORDING_SECONDS,
                lastRecordingLimit: diagnostics.lastRecordingLimit,
                pipeline: pipelineFlags ? {
                  enabled: pipelineFlags.enabled === true,
                  codec: pipelineFlags.codec,
                  dedupMode: pipelineFlags.dedupMode,
                  earlySend: pipelineFlags.earlySend === true,
                  asyncFinal: pipelineFlags.asyncFinal !== false,
                  maxRecordingSeconds: pipelineFlags.maxRecordingSeconds,
                } : null,
                pipelineTokens: diagnostics.tokenIssues,
                lastPipeline: diagnostics.lastPipeline,
                lastDedup: diagnostics.lastDedup,
                lastTake: diagnostics.lastTake,
              };
            },
          }), 'local-parakeet: read-only readiness');
        });

        ctx.slots.inject('conversation.input.activity', () =>
          ctx.slots.register(
            { name: 'conversation.input.activity' },
            (props) => h(VoiceMic, { ...props, locale: ctx.locale, resolveInput, sendLabels, canRecord }),
          ),
        );

        ctx.slots.inject('conversation.input.dock', () =>
          ctx.slots.register(
            {
              name: 'conversation.input.dock',
              id: 'local-parakeet-status',
              order: 30,
            },
            (props) => h(StatusRow, { ...props, locale: ctx.locale }),
          ),
        );
      },
    };
  },
});

/* DSH 0.2.2-rc.3 Client half. This artifact needs no compiler or separate server.
 * Only the selected Settings section reads its browser-authenticated native endpoints.
 * Never log, persist, navigate to, or publish the owner launch URL or QR contents.
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-phone-settings',
  factory(require) {
    'use strict';

    const NS = 'phoneAccessSettings';
    const SECTION_ID = 'phone-access';
    const STATE_PATH = '/api/phone-access-settings/state';
    const NODE_PATH = '/api/phone-access-settings/node';
    const STATES = new Set(['ready', 'inactive', 'error', 'unavailable', 'starting']);
    const NODE_PHASES = new Set(['ready', 'standby', 'error', 'starting', 'disabled']);
    const ERROR_KEYS = Object.freeze({
      STATUS_UNAVAILABLE: 'error.status', STATUS_INVALID: 'error.status', STATUS_STALE: 'error.status',
      GATEWAY_STARTING: 'detail.starting', GATEWAY_INACTIVE: 'detail.inactive', GATEWAY_ERROR: 'error.gateway',
      CERTIFICATE_EXPIRED: 'error.certificate',
      LAUNCH_UNAVAILABLE: 'error.launch', QR_UNAVAILABLE: 'error.qr', SETTINGS_CLOSED: 'error.closed',
      HOSTNAME_INVALID: 'node.errorInvalid', NODE_SELECTION_SAVE_FAILED: 'node.errorSave',
      NODE_SELECTION_BUSY: 'node.errorBusy', GATEWAY_UNAVAILABLE: 'node.errorGateway',
      HOSTNAME_UNRESOLVED: 'node.errorUnresolved', HOSTNAME_NOT_LOCAL: 'node.errorNotLocal',
      FRONT_UNREACHABLE: 'node.errorFront', FRONT_TIMEOUT: 'node.errorFront', FRONT_CERTIFICATE_MISMATCH: 'node.errorFront',
      CONFIG_LEGACY_KEY: 'node.errorLegacy',
      REQUEST_ABORTED: 'node.outcomeUnknown', REQUEST_INVALID: 'node.errorInvalid',
      METHOD_NOT_ALLOWED: 'node.errorInvalid', INTERNAL_ERROR: 'node.errorSetup',
      AUTH_REQUIRED: 'request.denied', FORBIDDEN: 'request.denied',
    });

    const en = Object.freeze({
      title: 'Phone access',
      intro: 'Use this same DSH on your Android phone through the private-network DNS name of this computer. The desktop window stays unchanged.',
      'status.loading': 'Reading current connection settings…',
      'status.ready': 'Ready to connect',
      'status.inactive': 'Phone access is not ready',
      'status.starting': 'Preparing secure access…',
      'status.error': 'Secure access needs attention',
      'status.unavailable': 'Current connection is unavailable',
      'status.readFailed': 'Could not read connection settings',
      'action.refresh': 'Refresh',
      'action.refreshing': 'Refreshing…',
      'action.retry': 'Retry',
      'node.title': 'Node name',
      'node.label': 'Node name',
      'node.description': 'The node name is the DNS name of this computer on your private network, for example node.example. The phone opens https://<node name> on port 443. TLS is provided by the existing HTTPS front (Caddy, ACME or a certificate you installed) — no certificate download or CA installation is needed beyond the root CA that issued the front certificate and is already trusted on the phone.',
      'node.restartWarning': 'Saving restarts the secure gateway. Apply this from the desktop DSH window when possible: a phone that is already connected may disconnect until the gateway is ready again.',
      'node.save': 'Save',
      'node.saving': 'Saving…',
      'node.draft': 'This name is not saved yet.',
      'node.savedChoice': 'Currently saved node name',
      'node.applied': 'Node name saved. Secure phone access is ready.',
      'node.savedStandby': 'Node name saved. Secure access is waiting for the name to resolve to this computer.',
      'node.savedStarting': 'Node name saved. Secure access is being prepared.',
      'node.savedNotReady': 'Node name saved. Secure access is not ready yet; check the connection status.',
      'node.savedError': 'Node name saved, but secure access could not start.',
      'node.outcomeUnknown': 'The connection was interrupted; the node name may already be saved. Reconnect from the desktop DSH window and refresh to check before retrying.',
      'node.timeout': 'The request timed out; the outcome is unknown. Refresh to check the saved node name before retrying.',
      'node.errorInvalid': 'Enter a DNS name such as node.example: lowercase letters, digits and hyphens, at least one dot, no scheme, port or IP address.',
      'node.errorSave': 'The node name could not be saved. Refresh and retry.',
      'node.errorBusy': 'Another save is still running. Wait, then refresh to check the saved name before retrying.',
      'node.errorGateway': 'The secure gateway is unavailable. Check @local/dsh-phone-secure in Plugins, then retry.',
      'node.errorUnresolved': 'The node name does not resolve yet. Check DNS for your private network, then refresh.',
      'node.errorNotLocal': 'The node name resolves to a different computer, not this one. Use the DNS name of this computer on your private network.',
      'node.errorFront': 'The HTTPS front (Caddy) for this name is unreachable or its certificate does not match. Check Caddy and the name, then refresh.',
      'node.errorLegacy': 'The secure gateway still uses an outdated configuration. Update @local/dsh-phone-secure and migrate its settings, then retry.',
      'node.errorSetup': 'Secure access could not be prepared. Check the secure-access plugin, then refresh before retrying.',
      'detail.inactive': 'If @local/dsh-phone-secure is off, enable it in Plugins. If it is already on, check that the node name resolves to this computer, then refresh.',
      'detail.starting': 'Wait while the gateway prepares secure access for the node name. This page refreshes automatically.',
      'detail.unavailable': 'No fresh connection data is available. Check @local/dsh-phone-secure in Plugins, then refresh.',
      'error.status': 'The gateway has not provided fresh, valid connection data (status version 3). Update @local/dsh-phone-secure to the current release, then refresh.',
      'error.gateway': 'The secure gateway could not start. Check its status in Plugins, then retry.',
      'error.certificate': 'The front certificate has expired. Secure phone access needs a renewed certificate on the HTTPS front (for example a renewed ACME certificate).',
      'error.launch': 'The current owner sign-in link is unavailable. Refresh to request fresh connection data.',
      'error.qr': 'The current QR code is unavailable. Refresh to request fresh connection data.',
      'error.closed': 'The settings provider has stopped. Check the plugin and retry.',
      'request.failed': 'DSH could not be reached. Check the connection and retry.',
      'request.timeout': 'DSH did not respond in time. Retry when the connection is available.',
      'request.denied': 'This section requires a trusted DSH browser session. Open the original DSH window and retry.',
      'request.unavailable': 'The phone-settings provider is unavailable. Check the plugin and retry.',
      'request.invalid': 'DSH returned invalid connection data. No sign-in link is shown. Retry after checking the plugin.',
      'fact.node': 'Node name',
      'fact.origin': 'Phone address',
      'fact.resolvedAddress': 'Resolved address (DNS)',
      'fact.interface': 'Computer network',
      'fact.frontExpires': 'Front (Caddy) certificate expires',
      'fact.updated': 'Data updated',
      'fact.unknown': 'Not available',
      'connect.title': 'Connect your phone',
      'connect.prerequisite': 'Make sure the phone already trusts the root CA that issued the front certificate (the same root used for other internal names). Then scan the QR code below.',
      'connect.qrAlt': 'QR code containing the full owner sign-in link for DSH',
      'connect.qrHidden': 'QR code hidden',
      'connect.qrReveal': 'Double-click to show QR',
      'connect.qrHide': 'Double-click to hide QR',
      'connect.qrKeyboard': 'Or press Enter twice',
      'connect.scan': 'Scan the QR code on your phone and open the result in Chrome.',
      'connect.copy': 'Copy full sign-in link',
      'connect.copying': 'Copying…',
      'connect.copied': 'Full link copied. Paste it into a new Chrome tab on your phone.',
      'connect.copyFailed': 'Automatic copying is unavailable. Select and copy the whole link below.',
      'connect.manualLabel': 'Full sign-in link for manual copying',
      'connect.ownerWarning': 'The QR code and full link grant owner access to DSH. Do not share them, post them, or include them in screenshots.',
      'connect.sameLan': 'The phone must reach this computer over your private network or VPN (check DNS and routing). Guest Wi-Fi, client isolation or a blocked tunnel can prevent access.',
      'connect.fallback': 'If the QR scanner does not open DSH, copy the whole link, including ?token=…, and paste it into the address bar of a new Chrome tab. Do not search for it.',
      'connect.cookie': 'DSH uses its native browser cookie for up to 30 days from sign-in, with a fixed expiry, not a sliding one. This plugin adds no cookie. After expiry, scan the current QR code again.',
      'help.title': 'If the phone cannot connect',
      'help.network': 'When the node name or its resolved address changes, this page updates the address and QR code automatically. Use the current QR code.',
      'help.silent': 'A wrong or missing sign-in token is intentionally silent: the connection may appear to time out. Check the full current link, including its token.',
      'help.tls': 'TLS is terminated by the HTTPS front (Caddy) on port 443; there is nothing to download here. Check that the phone trusts the root CA, that the node name matches, and that the phone date and time are correct. Do not bypass certificate warnings.',
      'help.plugins': 'Turn phone access on or off using the existing @local/dsh-phone-secure bundle in Plugins. There is no separate switch here; local desktop access is preserved.',
    });
    const ru = Object.freeze({
      title: 'Доступ с телефона',
      intro: 'Откройте этот же DSH на Android через DNS-имя этого компьютера в вашей внутренней сети. Окно на компьютере остаётся без изменений.',
      'status.loading': 'Получаем текущие параметры подключения…',
      'status.ready': 'Готово к подключению',
      'status.inactive': 'Доступ с телефона пока не готов',
      'status.starting': 'Готовим защищённый доступ…',
      'status.error': 'Защищённый доступ требует внимания',
      'status.unavailable': 'Текущее подключение недоступно',
      'status.readFailed': 'Не удалось получить параметры подключения',
      'action.refresh': 'Обновить',
      'action.refreshing': 'Обновляем…',
      'action.retry': 'Повторить',
      'node.title': 'Имя узла',
      'node.label': 'Имя узла',
      'node.description': 'Имя узла — это DNS-имя этого компьютера в вашей внутренней сети, например node.example. Телефон открывает https://<имя узла> на порту 443. TLS обеспечивает существующий HTTPS-фронт (Caddy, ACME или установленный вами сертификат) — скачивать сертификат или устанавливать CA не нужно; достаточно корня, выпустившего сертификат фронта и уже доверенного на телефоне.',
      'node.restartWarning': 'Сохранение перезапустит защищённый шлюз. По возможности применяйте изменения из окна DSH на компьютере: уже подключённый телефон может отключиться, пока шлюз не будет снова готов.',
      'node.save': 'Сохранить',
      'node.saving': 'Сохраняем…',
      'node.draft': 'Это имя ещё не сохранено.',
      'node.savedChoice': 'Сейчас сохранённое имя узла',
      'node.applied': 'Имя узла сохранено. Защищённый доступ с телефона готов.',
      'node.savedStandby': 'Имя узла сохранено. Защищённый доступ ожидает, пока имя начнёт разрешаться в адрес этого компьютера.',
      'node.savedStarting': 'Имя узла сохранено. Защищённый доступ подготавливается.',
      'node.savedNotReady': 'Имя узла сохранено. Защищённый доступ пока не готов — проверьте состояние подключения.',
      'node.savedError': 'Имя узла сохранено, но защищённый доступ не удалось запустить.',
      'node.outcomeUnknown': 'Соединение прервалось; имя узла уже могло сохраниться. Откройте DSH на компьютере и обновите данные, чтобы проверить результат перед повторной попыткой.',
      'node.timeout': 'Время ожидания истекло; результат неизвестен. Перед повторной попыткой обновите данные и проверьте сохранённое имя узла.',
      'node.errorInvalid': 'Введите DNS-имя вида node.example: строчные буквы, цифры и дефисы, минимум одна точка, без схемы, порта и IP-адреса.',
      'node.errorSave': 'Не удалось сохранить имя узла. Обновите данные и повторите попытку.',
      'node.errorBusy': 'Другое сохранение ещё выполняется. Подождите и обновите данные, чтобы проверить сохранённое имя перед повторной попыткой.',
      'node.errorGateway': 'Защищённый шлюз недоступен. Проверьте @local/dsh-phone-secure в «Плагинах» и повторите попытку.',
      'node.errorUnresolved': 'Имя узла пока не разрешается. Проверьте DNS вашей внутренней сети и обновите данные.',
      'node.errorNotLocal': 'Имя узла разрешется в адрес другого компьютера, а не этого. Укажите DNS-имя этого компьютера в вашей внутренней сети.',
      'node.errorFront': 'HTTPS-фронт (Caddy) для этого имени недоступен или его сертификат не совпадает. Проверьте Caddy и имя, затем обновите данные.',
      'node.errorLegacy': 'Защищённый шлюз всё ещё использует устаревшую конфигурацию. Обновите @local/dsh-phone-secure и перенесите настройки, затем повторите попытку.',
      'node.errorSetup': 'Не удалось подготовить защищённый доступ. Проверьте плагин защищённого доступа и обновите данные перед повторной попыткой.',
      'detail.inactive': 'Если @local/dsh-phone-secure выключен, включите его в «Плагинах». Если он уже включён, проверьте, что имя узла разрешается в адрес этого компьютера, и обновите данные.',
      'detail.starting': 'Подождите, пока шлюз подготовит защищённый доступ для имени узла. Этот раздел обновляется автоматически.',
      'detail.unavailable': 'Актуальных данных подключения пока нет. Проверьте @local/dsh-phone-secure в «Плагинах» и обновите данные.',
      'error.status': 'Шлюз не передал актуальные корректные данные подключения (версия статуса 3). Обновите @local/dsh-phone-secure до актуальной версии и обновите данные.',
      'error.gateway': 'Защищённый шлюз не смог запуститься. Проверьте его состояние в «Плагинах» и повторите попытку.',
      'error.certificate': 'Срок фронт-сертификата истёк. Нужно обновить сертификат на HTTPS-фронте (например, продлить ACME-сертификат).',
      'error.launch': 'Текущая ссылка входа владельца недоступна. Обновите параметры подключения.',
      'error.qr': 'Текущий QR-код недоступен. Обновите параметры подключения.',
      'error.closed': 'Провайдер настроек остановлен. Проверьте плагин и повторите попытку.',
      'request.failed': 'Не удалось связаться с DSH. Проверьте подключение и повторите попытку.',
      'request.timeout': 'DSH не ответил вовремя. Повторите попытку, когда подключение восстановится.',
      'request.denied': 'Для этого раздела нужен доверенный браузерный сеанс DSH. Откройте исходное окно DSH и повторите попытку.',
      'request.unavailable': 'Провайдер настроек телефона недоступен. Проверьте плагин и повторите попытку.',
      'request.invalid': 'DSH вернул некорректные данные подключения. Ссылка входа скрыта. Проверьте плагин и повторите попытку.',
      'fact.node': 'Имя узла',
      'fact.origin': 'Адрес для телефона',
      'fact.resolvedAddress': 'Адрес по DNS',
      'fact.interface': 'Сеть компьютера',
      'fact.frontExpires': 'Фронт-сертификат (Caddy) действует до',
      'fact.updated': 'Данные обновлены',
      'fact.unknown': 'Пока нет данных',
      'connect.title': 'Подключить телефон',
      'connect.prerequisite': 'Убедитесь, что телефон уже доверяет корню, выпустившему сертификат фронта (тому же, что и для других внутренних имён). Затем отсканируйте QR-код ниже.',
      'connect.qrAlt': 'QR-код с полной ссылкой входа владельца в DSH',
      'connect.qrHidden': 'QR-код скрыт',
      'connect.qrReveal': 'Двойной клик — показать QR',
      'connect.qrHide': 'Двойной клик — скрыть QR',
      'connect.qrKeyboard': 'Или дважды нажмите Enter',
      'connect.scan': 'Отсканируйте QR-код на телефоне и откройте результат в Chrome.',
      'connect.copy': 'Скопировать полную ссылку входа',
      'connect.copying': 'Копируем…',
      'connect.copied': 'Полная ссылка скопирована. Вставьте её в новую вкладку Chrome на телефоне.',
      'connect.copyFailed': 'Автоматическое копирование недоступно. Выделите и скопируйте всю ссылку из поля ниже.',
      'connect.manualLabel': 'Полная ссылка входа для ручного копирования',
      'connect.ownerWarning': 'QR-код и полная ссылка дают права владельца DSH. Не передавайте их другим, не публикуйте и не включайте в снимки экрана.',
      'connect.sameLan': 'Телефон должен достигать компьютера по вашей внутренней сети или VPN (проверьте DNS и маршрутизацию). Гостевой Wi‑Fi, изоляция клиентов или недоступный туннель могут блокировать подключение.',
      'connect.fallback': 'Если сканер QR не открывает DSH, скопируйте ссылку целиком, включая ?token=…, и вставьте её в адресную строку новой вкладки Chrome. Не отправляйте её в поиск.',
      'connect.cookie': 'DSH использует свой штатный браузерный cookie до 30 дней с момента входа: срок абсолютный, не продлевается при использовании. Этот плагин не добавляет cookie. После истечения срока снова отсканируйте актуальный QR-код.',
      'help.title': 'Если телефон не подключается',
      'help.network': 'При смене имени узла или его разрешённого адреса адрес и QR-код здесь обновляются автоматически. Используйте актуальный QR-код.',
      'help.silent': 'Неверный или отсутствующий токен входа намеренно не вызывает ответа: подключение может выглядеть как тайм-аут. Проверьте полную текущую ссылку вместе с токеном.',
      'help.tls': 'TLS завершает HTTPS-фронт (Caddy) на порту 443; скачивать здесь нечего. Проверьте, что телефон доверяет корню, имя узла совпадает, а дата и время на телефоне верны. Не обходите предупреждения сертификата.',
      'help.plugins': 'Включайте и выключайте доступ с телефона через существующий пакет @local/dsh-phone-secure в «Плагинах». Отдельного переключателя здесь нет; локальный доступ на компьютере сохраняется.',
    });

    function fixedError(code) {
      const error = new Error(code);
      error.code = code;
      return error;
    }
    function safeText(value, max) {
      return typeof value === 'string' && value.length <= max && !/[\u0000-\u001f\u007f]/.test(value) ? value : null;
    }
    function safeDate(value) {
      return typeof value === 'string' && value.length <= 80 && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null;
    }
    function normalizeHostname(value) {
      if (typeof value !== 'string') return null;
      const hostname = value.trim().toLowerCase();
      if (!hostname || hostname.length > 253 || /[\s:@/\\?#[\]_]/.test(hostname)) return null;
      if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname)) return null;
      if (!hostname.includes('.') || hostname.startsWith('.') || hostname.endsWith('.') || hostname.includes('..')) return null;
      const labels = hostname.split('.');
      if (labels.some(label => !label || label.length > 63 || !/^[a-z0-9-]+$/.test(label) || label.startsWith('-') || label.endsWith('-'))) return null;
      if (/^\d+$/.test(labels[labels.length - 1])) return null;
      return hostname;
    }
    function isValidHostname(value) {
      return typeof value === 'string' && normalizeHostname(value) === value;
    }
    function cleanOrigin(value, hostname) {
      if (!hostname || !safeText(value, 512) || value !== `https://${hostname}`) return null;
      try {
        const url = new URL(value);
        if (url.protocol !== 'https:' || url.port !== '' || url.username || url.password ||
          url.pathname !== '/' || url.search || url.hash || url.hostname !== hostname) return null;
        return url.origin;
      } catch (_) { return null; }
    }
    function normalizeSnapshot(input) {
      if (!input || typeof input !== 'object' || Array.isArray(input) || !STATES.has(input.state)) throw fixedError('INVALID_RESPONSE');
      if (input.port !== null && input.port !== undefined &&
          !(Number.isInteger(input.port) && input.port >= 1 && input.port <= 65535)) throw fixedError('INVALID_RESPONSE');
      const hostname = normalizeHostname(input.hostname);
      const origin = cleanOrigin(input.origin, hostname);
      const snapshot = {
        state: input.state, hostname, origin,
        resolvedAddress: isIpv4Address(input.resolvedAddress) ? input.resolvedAddress : null,
        port: Number.isInteger(input.port) ? input.port : null,
        interfaceAlias: safeText(input.interfaceAlias, 1024),
        frontCertificateNotAfter: safeDate(input.frontCertificateNotAfter),
        errorCode: Object.prototype.hasOwnProperty.call(ERROR_KEYS, input.errorCode) ? input.errorCode : null,
        launchUrl: null, qrDataUrl: null, updatedAt: safeDate(input.updatedAt),
      };
      if (input.state === 'ready') {
        if (!hostname || !isValidHostname(input.hostname) || !origin || !safeText(input.launchUrl, 4096)) throw fixedError('INVALID_RESPONSE');
        let launch;
        try { launch = new URL(input.launchUrl); } catch (_) { throw fixedError('INVALID_RESPONSE'); }
        const params = Array.from(launch.searchParams.entries());
        if (launch.origin !== origin || launch.pathname !== '/' || launch.username || launch.password || launch.hash ||
          params.length !== 1 || params[0][0] !== 'token' || !params[0][1] || /\s/.test(params[0][1]) ||
          typeof input.qrDataUrl !== 'string' || input.qrDataUrl.length > 524288 ||
          !/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(input.qrDataUrl)) throw fixedError('INVALID_RESPONSE');
        snapshot.launchUrl = input.launchUrl;
        snapshot.qrDataUrl = input.qrDataUrl;
      }
      // Non-ready responses never retain a launch secret, even if a stale server sends one.
      return Object.freeze(snapshot);
    }
    function isQrRevealed(revealedSource, source) {
      return typeof source === 'string' && source.length > 0 && revealedSource === source;
    }
    function nextQrKeyActivation(previous, time, repeat) {
      if (repeat) return { previous, activate: false };
      if (previous !== null && time >= previous && time - previous <= 600) return { previous: null, activate: true };
      return { previous: time, activate: false };
    }
    function requestErrorKey(error) {
      switch (error && error.code) {
        case 'DENIED': return 'request.denied';
        case 'UNAVAILABLE': return 'request.unavailable';
        case 'INVALID_RESPONSE': return 'request.invalid';
        case 'TIMEOUT': return 'request.timeout';
        default: return 'request.failed';
      }
    }
    function statusDetailKey(snapshot) {
      if (snapshot.errorCode && ERROR_KEYS[snapshot.errorCode]) return ERROR_KEYS[snapshot.errorCode];
      return snapshot.state === 'ready' ? null : ({ inactive: 'detail.inactive', starting: 'detail.starting',
        error: 'error.gateway', unavailable: 'detail.unavailable' })[snapshot.state];
    }

    function isIpv4Address(value) {
      if (typeof value !== 'string' || !/^\d{1,3}(?:\.\d{1,3}){3}$/.test(value)) return false;
      const parts = value.split('.').map(Number);
      return parts.every(part => part <= 255) && parts.join('.') === value && parts[0] > 0 && parts[0] < 224;
    }
    function knownErrorCode(value) {
      return Object.prototype.hasOwnProperty.call(ERROR_KEYS, value) ? value : null;
    }
    function nodeErrorKey(error, fallback = 'node.errorSetup') {
      const code = error && error.code;
      if (knownErrorCode(code)) return ERROR_KEYS[code];
      switch (code) {
        case 'DENIED': return 'request.denied';
        case 'UNAVAILABLE': return 'node.errorGateway';
        case 'INVALID_RESPONSE': return 'node.errorInvalid';
        case 'TIMEOUT': return 'node.timeout';
        default: return fallback;
      }
    }
    function canSaveNode(view) {
      return Boolean(view && !view.saving && normalizeHostname(view.draftHostname));
    }
    function nodeSelectionFeedback(result, requestedHostname) {
      const committed = result.hostname === requestedHostname && (result.ok || NODE_PHASES.has(result.phase));
      if (committed && result.phase === 'standby') return { feedbackKey: 'node.savedStandby', saveErrorKey: null };
      if (committed && result.phase === 'starting') return { feedbackKey: 'node.savedStarting', saveErrorKey: null };
      if (committed && result.ok && !result.errorCode) return {
        feedbackKey: result.phase === 'ready' ? 'node.applied' : 'node.savedNotReady', saveErrorKey: null };
      const errorKey = nodeErrorKey({ code: result.errorCode }, 'node.errorSetup');
      return { feedbackKey: committed ? 'node.savedError' : null,
        saveErrorKey: committed && errorKey === 'node.errorSave' ? 'node.errorSetup' : errorKey };
    }
    function nodeFeedbackKeys(view) {
      if (view.saving) return ['node.saving'];
      if (view.saveErrorKey) return [view.feedbackKey, view.saveErrorKey].filter(Boolean);
      return view.feedbackKey ? [view.feedbackKey] : view.dirty ? ['node.draft'] : [];
    }
    async function readNodeJson(response) {
      if (response.status === 401 || response.status === 403) throw fixedError('DENIED');
      if (!/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type') || '')) throw fixedError('INVALID_RESPONSE');
      try { return await response.json(); } catch (_) { throw fixedError('INVALID_RESPONSE'); }
    }
    async function applyNodeSelection(fetchImpl, hostname, signal) {
      const normalized = normalizeHostname(hostname);
      if (!normalized) throw fixedError('HOSTNAME_INVALID');
      const response = await fetchImpl(NODE_PATH, { method: 'POST', credentials: 'same-origin', cache: 'no-store', redirect: 'error',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' }, body: JSON.stringify({ hostname: normalized }), signal });
      const data = await readNodeJson(response);
      if (signal.aborted) throw fixedError('TIMEOUT');
      if (!data || typeof data !== 'object' || Array.isArray(data) ||
          (typeof data.ok !== 'boolean' && (response.ok || data.ok !== undefined || !knownErrorCode(data.errorCode)))) {
        throw fixedError('INVALID_RESPONSE');
      }
      const ok = data.ok === true;
      const resultHostname = data.hostname === undefined || data.hostname === null ? null : normalizeHostname(data.hostname);
      const phase = safeText(data.phase, 40);
      if (data.hostname !== undefined && data.hostname !== null && resultHostname === null) throw fixedError('INVALID_RESPONSE');
      if (ok && (!response.ok || response.status !== 200 || resultHostname !== normalized || !phase ||
        (data.errorCode !== null && data.errorCode !== undefined))) throw fixedError('INVALID_RESPONSE');
      return Object.freeze({ ok, hostname: resultHostname, phase,
        errorCode: data.errorCode === null || data.errorCode === undefined ? (ok ? null : 'NODE_SELECTION_SAVE_FAILED')
          : knownErrorCode(data.errorCode) || 'NODE_SELECTION_SAVE_FAILED' });
    }
    function createNodeSettings(options) {
      const schedule = options.setTimeout || setTimeout;
      const cancel = options.clearTimeout || clearTimeout;
      let mounted = false, generation = 0, saving = null;
      const initial = () => Object.freeze({ hostname: null, draftHostname: '', dirty: false,
        saving: false, saveErrorKey: null, feedbackKey: null });
      let current = initial();
      function publish(patch) {
        current = Object.freeze({ ...current, ...patch });
        if (mounted) options.onChange(current);
      }
      function syncHostname(value) {
        const hostname = normalizeHostname(value);
        if (!mounted || hostname === current.hostname && !current.saving) return;
        if (current.saving || current.dirty) { publish({ hostname }); return; }
        publish({ hostname, draftHostname: hostname ?? '', dirty: false, saveErrorKey: null, feedbackKey: null });
      }
      function save() {
        if (saving) return saving.promise;
        if (!mounted) return Promise.resolve();
        const requested = normalizeHostname(current.draftHostname);
        if (!requested) {
          publish({ saveErrorKey: 'node.errorInvalid', feedbackKey: null });
          return Promise.resolve();
        }
        const owner = generation;
        const operation = { controller: new AbortController(), timeout: null, promise: null };
        let timedOut = false;
        saving = operation;
        publish({ saving: true, saveErrorKey: null, feedbackKey: null });
        if (options.onApplyStart) options.onApplyStart();
        operation.timeout = schedule(() => { timedOut = true; operation.controller.abort(); }, 120000);
        operation.promise = (async () => {
          try {
            const result = await applyNodeSelection(options.fetch, requested, operation.controller.signal);
            if (!mounted || generation !== owner || operation.controller.signal.aborted) return;
            publish({ hostname: result.hostname ?? current.hostname, draftHostname: requested,
              dirty: requested !== (result.hostname ?? current.hostname),
              ...nodeSelectionFeedback(result, requested) });
          } catch (error) {
            if (!mounted || generation !== owner) return;
            if (error && ['DENIED', 'HOSTNAME_INVALID'].includes(error.code)) {
              publish({ saveErrorKey: nodeErrorKey(error, 'node.errorSave') });
              return;
            }
            publish({ saveErrorKey: nodeErrorKey(timedOut ? fixedError('TIMEOUT') : error, 'node.outcomeUnknown') });
          } finally {
            cancel(operation.timeout);
            if (saving === operation) saving = null;
            if (mounted && generation === owner) {
              publish({ saving: false });
              if (options.onApplySettled) await options.onApplySettled();
            }
          }
        })();
        return operation.promise;
      }
      return Object.freeze({
        start() { if (!mounted) { mounted = true; generation++; } return Promise.resolve(); },
        save, applySelection: save,
        edit(value) {
          if (!mounted || current.saving || typeof value !== 'string') return;
          publish({ draftHostname: value, dirty: normalizeHostname(value) !== current.hostname, saveErrorKey: null, feedbackKey: null });
        },
        syncHostname,
        stop() {
          mounted = false; generation++;
          if (saving) { cancel(saving.timeout); saving.controller.abort(); saving = null; }
          current = initial();
        },
      });
    }

    /* Pure lifecycle controller, also exported for focused tests. It has no browser/React side effects until start(). */
    function createSnapshotReader(options) {
      const fetchImpl = options.fetch;
      const schedule = options.setTimeout || setTimeout;
      const cancel = options.clearTimeout || clearTimeout;
      const intervalMs = options.intervalMs || 15000;
      const timeoutMs = options.timeoutMs || 10000;
      let mounted = false;
      let paused = false;
      let generation = 0;
      let pollTimer = null;
      let active = null;
      let current = Object.freeze({ pending: true, snapshot: null, errorKey: null });
      const publish = (value) => {
        current = Object.freeze(value);
        if (mounted) options.onChange(current);
      };
      function refresh() {
        if (!mounted || paused) return Promise.resolve();
        if (active) return active.promise;
        if (pollTimer !== null) { cancel(pollTimer); pollTimer = null; }
        if (options.onRefresh) options.onRefresh();
        const owner = generation;
        const controller = new AbortController();
        const operation = { controller, promise: null, timeout: null };
        let timedOut = false;
        active = operation;
        publish({ pending: true, snapshot: current.snapshot, errorKey: current.errorKey });
        operation.timeout = schedule(() => { timedOut = true; controller.abort(); }, timeoutMs);
        operation.promise = (async () => {
          try {
            const response = await fetchImpl(STATE_PATH, {
              method: 'GET', credentials: 'same-origin', cache: 'no-store', redirect: 'error',
              headers: { Accept: 'application/json' }, signal: controller.signal,
            });
            if (!response.ok) throw fixedError(response.status === 401 || response.status === 403 ? 'DENIED' :
              response.status === 404 || response.status === 503 ? 'UNAVAILABLE' : 'REQUEST_FAILED');
            if (!/^(?:application\/json)(?:\s*;|$)/i.test(response.headers.get('content-type') || '')) throw fixedError('INVALID_RESPONSE');
            let data;
            try { data = await response.json(); } catch (_) { throw fixedError('INVALID_RESPONSE'); }
            const snapshot = normalizeSnapshot(data);
            if (mounted && generation === owner && !controller.signal.aborted) publish({ pending: false, snapshot, errorKey: null });
          } catch (error) {
            if (mounted && generation === owner) publish({ pending: false, snapshot: null,
              errorKey: requestErrorKey(timedOut ? fixedError('TIMEOUT') : error) });
          } finally {
            cancel(operation.timeout);
            if (active === operation) active = null;
            if (mounted && generation === owner) pollTimer = schedule(() => { pollTimer = null; void refresh(); }, intervalMs);
          }
        })();
        return operation.promise;
      }
      return Object.freeze({
        start() { if (!mounted) { mounted = true; generation++; return refresh(); } return active ? active.promise : Promise.resolve(); },
        refresh,
        pause() {
          if (!mounted) return;
          paused = true; generation++;
          if (pollTimer !== null) { cancel(pollTimer); pollTimer = null; }
          if (active) { cancel(active.timeout); active.controller.abort(); active = null; }
          publish({ pending: true, snapshot: null, errorKey: null });
        },
        resume() { if (!mounted) return Promise.resolve(); paused = false; return refresh(); },
        stop() {
          mounted = false; paused = false; generation++;
          if (pollTimer !== null) { cancel(pollTimer); pollTimer = null; }
          if (active) { cancel(active.timeout); active.controller.abort(); active = null; }
          current = Object.freeze({ pending: true, snapshot: null, errorKey: null });
        },
      });
    }

    const CSS = `
.dsh-phone-settings{width:100%;min-width:0;box-sizing:border-box;padding:0 0 24px;color:var(--dsw-alias-label-primary);font:inherit;line-height:1.5}
.dsh-phone-settings *{box-sizing:border-box}
.dsh-phone-settings h2{font-size:18px;font-weight:500;line-height:26px;margin:0 0 8px}
.dsh-phone-settings h3{font-size:14px;font-weight:500;line-height:20px;margin:0 0 12px}
.dsh-phone-settings p{margin:0 0 12px}
.dsh-phone-settings .dps-intro,.dsh-phone-settings .dps-muted{color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px;overflow-wrap:anywhere}
.dsh-phone-settings .dps-section{padding:20px 0;border-bottom:0.5px solid var(--dsw-alias-border-l2)}
.dsh-phone-settings .dps-section:last-child{border-bottom:0;padding-bottom:0}
.dsh-phone-settings .dps-toolbar{display:flex;align-items:center;justify-content:space-between;gap:12px;margin:16px 0 12px}
.dsh-phone-settings .dps-status{font-size:13px;line-height:20px;min-width:0}
.dsh-phone-settings .dps-status[data-state=ready]{color:var(--dsw-alias-state-success-primary)}
.dsh-phone-settings .dps-status[data-state=error],.dsh-phone-settings .dps-error{color:var(--dsw-alias-state-error-primary)}
.dsh-phone-settings .dps-button{display:inline-flex;justify-content:center;align-items:center;gap:8px;min-height:36px;max-width:100%;padding:7px 12px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;line-height:20px;text-align:center;white-space:normal;cursor:pointer}
.dsh-phone-settings .dps-button-primary{color:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-brand-primary);font-weight:500}
.dsh-phone-settings .dps-button:disabled{opacity:.5;cursor:default}
.dsh-phone-settings .dps-button:focus-visible,.dsh-phone-settings textarea:focus-visible,.dsh-phone-settings input:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
.dsh-phone-settings .dps-node-field{display:flex;flex-direction:column;gap:6px;font-size:13px;line-height:20px}
.dsh-phone-settings .dps-node-input{display:block;width:100%;min-width:0;min-height:36px;padding:7px 10px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit}
.dsh-phone-settings .dps-node-input:disabled{opacity:.5}
.dsh-phone-settings .dps-node-actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:12px}
.dsh-phone-settings .dps-success{color:var(--dsw-alias-state-success-primary)}
.dsh-phone-settings .dps-facts{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.4fr);gap:8px 16px;margin:16px 0 0;font-size:12px;line-height:18px}
.dsh-phone-settings .dps-facts dt{color:var(--dsw-alias-label-secondary)}
.dsh-phone-settings .dps-facts dd{margin:0;min-width:0;overflow-wrap:anywhere}
.dsh-phone-settings .dps-connect{display:flex;flex-wrap:wrap;align-items:flex-start;gap:20px}
.dsh-phone-settings .dps-qr-private{flex:0 1 224px;width:224px;max-width:100%;margin:0 auto}
.dsh-phone-settings .dps-qr-guard{position:relative;display:block;width:100%;aspect-ratio:1;padding:0;overflow:hidden;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font:inherit;cursor:pointer;touch-action:manipulation;user-select:none}
.dsh-phone-settings .dps-qr-guard:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:3px}
.dsh-phone-settings .dps-qr{display:block;width:100%;max-width:100%;height:auto;aspect-ratio:1;object-fit:contain;image-rendering:pixelated;pointer-events:none}
.dsh-phone-settings .dps-qr-decoy{position:absolute;inset:10px;background:repeating-conic-gradient(var(--dsw-alias-label-primary) 0 25%,var(--dsw-alias-bg-layer-2) 0 50%);background-size:18px 18px;filter:blur(9px);opacity:.35;pointer-events:none}
.dsh-phone-settings .dps-qr-cover{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;padding:12px;font-size:14px;font-weight:500;pointer-events:none}
.dsh-phone-settings .dps-qr-hint{margin:8px 0 0!important;font-size:12px;line-height:18px;text-align:center;color:var(--dsw-alias-label-secondary)}
.dsh-phone-settings .dps-connect-copy{flex:1 1 180px;min-width:0;font-size:13px;line-height:20px}
.dsh-phone-settings .dps-feedback{min-height:18px;font-size:12px;line-height:18px;margin-top:8px;overflow-wrap:anywhere}
.dsh-phone-settings .dps-warning{padding:12px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-overlay);font-size:12px;line-height:18px}
.dsh-phone-settings .dps-owner-warning{margin-top:16px}
.dsh-phone-settings ul,.dsh-phone-settings ol{margin:12px 0;padding-inline-start:20px;font-size:12px;line-height:18px}
.dsh-phone-settings li+li{margin-top:10px}
.dsh-phone-settings .dps-manual{display:flex;flex-direction:column;gap:6px;margin-top:12px;font-size:12px;line-height:18px}
.dsh-phone-settings textarea{display:block;width:100%;resize:vertical;min-height:80px;padding:8px 10px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;line-height:20px;overflow-wrap:anywhere}
@media(hover:hover){.dsh-phone-settings .dps-button:not(:disabled):hover{background:var(--dsw-alias-bg-layer-1)}}
@media(max-width:479px){.dsh-phone-settings .dps-facts{grid-template-columns:1fr;gap:3px}.dsh-phone-settings .dps-facts dd+dt{margin-top:9px}.dsh-phone-settings .dps-connect-copy{flex-basis:100%}}
@media(pointer:coarse){.dsh-phone-settings textarea,.dsh-phone-settings input{font-size:16px}.dsh-phone-settings .dps-button,.dsh-phone-settings .dps-node-input{min-height:40px}}
`;

    function apply(ctx) {
      const React = require('react');
      const h = React.createElement;
      const { useEffect, useRef, useState } = React;
      ctx.effect(() => ctx.locale.register(NS, 'en', en), 'phone-access: English dictionary');
      ctx.effect(() => ctx.locale.register(NS, 'ru', ru), 'phone-access: Russian dictionary');
      const translate = ctx.locale.bind(NS);
      // Only the QR component is memoized: timestamps/status can update without repainting identical artwork.
      const QrImage = React.memo(function QrImage({ src, alt, hiddenLabel, revealLabel, hideLabel, keyboardLabel }) {
        const [revealedSource, setRevealedSource] = useState(null);
        const keyRef = useRef(null);
        // Identity-based visibility masks a new QR on its very first render,
        // before passive effects run. Never render the real image while hidden.
        const revealed = isQrRevealed(revealedSource, src);
        function conceal() { setRevealedSource(null); keyRef.current = null; }
        function toggle() { setRevealedSource(value => isQrRevealed(value, src) ? null : src); keyRef.current = null; }
        useEffect(() => { conceal(); }, [src]);
        useEffect(() => {
          function onVisibility() { if (document.visibilityState !== 'visible') conceal(); }
          window.addEventListener('blur', conceal);
          document.addEventListener('visibilitychange', onVisibility);
          return () => {
            window.removeEventListener('blur', conceal);
            document.removeEventListener('visibilitychange', onVisibility);
          };
        }, []);
        function onKeyDown(event) {
          if (event.key !== 'Enter' && event.key !== ' ') return;
          event.preventDefault();
          const next = nextQrKeyActivation(keyRef.current, Date.now(), event.repeat);
          keyRef.current = next.previous;
          if (next.activate) toggle();
        }
        return h('div', { className: 'dps-qr-private' },
          h('button', { type: 'button', className: 'dps-qr-guard', 'aria-pressed': revealed,
            'aria-label': revealed ? hideLabel : revealLabel, 'aria-describedby': 'dps-qr-privacy-hint',
            title: `${revealed ? hideLabel : revealLabel}. ${keyboardLabel}`,
            onDoubleClick: event => { event.preventDefault(); toggle(); }, onKeyDown, onBlur: conceal },
            revealed ? h('img', { className: 'dps-qr', src, alt, width: 224, height: 224, draggable: false, referrerPolicy: 'no-referrer' }) :
              h(React.Fragment, null, h('span', { className: 'dps-qr-decoy', 'aria-hidden': true }),
                h('span', { className: 'dps-qr-cover', 'aria-hidden': true }, hiddenLabel))),
          h('p', { className: 'dps-qr-hint', id: 'dps-qr-privacy-hint' }, revealed ? hideLabel : revealLabel,
            h('br'), keyboardLabel));
      });
      function PhoneAccessSettings({ t }) {
        const [view, setView] = useState({ pending: true, snapshot: null, errorKey: null });
        const [nodeView, setNodeView] = useState({ hostname: null, draftHostname: '', dirty: false,
          saving: false, saveErrorKey: null, feedbackKey: null });
        const [copyState, setCopyState] = useState('idle');
        const readerRef = useRef(null);
        const nodeRef = useRef(null);
        const manualRef = useRef(null);
        const mountedRef = useRef(false);
        const snapshot = nodeView.saving ? null : view.snapshot;
        const launchUrl = snapshot && snapshot.state === 'ready' ? snapshot.launchUrl : null;
        const launchRef = useRef(launchUrl);
        launchRef.current = launchUrl;
        const locale = ctx.locale.getSnapshot().active;
        const text = t || translate;
        function dateLabel(value) {
          if (!value) return text('fact.unknown');
          try { return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value)); }
          catch (_) { return value; }
        }
        useEffect(() => {
          mountedRef.current = true;
          const fetchImpl = globalThis.fetch.bind(globalThis);
          const nodes = createNodeSettings({ fetch: fetchImpl, onChange: setNodeView,
            onApplyStart: () => {
              reader.pause();
              launchRef.current = null;
              setCopyState('idle');
            },
            onApplySettled: () => reader.resume(),
          });
          const reader = createSnapshotReader({ fetch: fetchImpl, onChange: value => {
            setView(value);
            if (value.snapshot) nodes.syncHostname(value.snapshot.hostname);
          } });
          readerRef.current = reader;
          nodeRef.current = nodes;
          void nodes.start();
          void reader.start();
          return () => {
            mountedRef.current = false;
            readerRef.current = null;
            nodeRef.current = null;
            nodes.stop();
            reader.stop();
          };
        }, []);
        useEffect(() => { setCopyState('idle'); }, [launchUrl]);
        useEffect(() => {
          if (copyState === 'manual' && launchUrl && manualRef.current) { manualRef.current.focus(); manualRef.current.select(); }
        }, [copyState, launchUrl]);
        function refreshSettings() {
          if (readerRef.current) void readerRef.current.refresh();
        }
        async function copyLink() {
          if (!launchUrl || copyState === 'copying') return;
          const value = launchUrl;
          setCopyState('copying');
          try {
            if (!globalThis.navigator || !globalThis.navigator.clipboard || !globalThis.navigator.clipboard.writeText) throw fixedError('COPY_UNAVAILABLE');
            await globalThis.navigator.clipboard.writeText(value);
            if (mountedRef.current && launchRef.current === value) setCopyState('copied');
          } catch (_) {
            if (mountedRef.current && launchRef.current === value) setCopyState('manual');
          }
        }
        const nodeFeedback = nodeFeedbackKeys(nodeView);
        const refreshing = view.pending;
        const state = view.errorKey ? 'error' : snapshot ? snapshot.state : 'loading';
        const detailKey = view.errorKey || (snapshot ? statusDetailKey(snapshot) : null);
        const feedbackKey = copyState === 'copied' ? 'connect.copied' : copyState === 'manual' ? 'connect.copyFailed' : null;
        const facts = [];
        function fact(key, value) { facts.push(h(React.Fragment, { key }, h('dt', null, text(key)), h('dd', null, value))); }
        if (snapshot) {
          if (snapshot.hostname) fact('fact.node', h('span', null, snapshot.hostname));
          if (snapshot.origin) fact('fact.origin', h('span', null, snapshot.origin));
          if (snapshot.resolvedAddress) fact('fact.resolvedAddress', h('span', null, snapshot.resolvedAddress));
          if (snapshot.interfaceAlias || snapshot.resolvedAddress) fact('fact.interface', [snapshot.interfaceAlias, snapshot.resolvedAddress].filter(Boolean).join(' · '));
          if (snapshot.frontCertificateNotAfter) fact('fact.frontExpires', h('time', { dateTime: snapshot.frontCertificateNotAfter }, dateLabel(snapshot.frontCertificateNotAfter)));
          if (snapshot.updatedAt) fact('fact.updated', h('time', { dateTime: snapshot.updatedAt }, dateLabel(snapshot.updatedAt)));
        }
        return h('section', { className: 'dsh-phone-settings' },
          h('style', null, CSS),
          h('h2', null, text('title')),
          h('p', { className: 'dps-intro' }, text('intro')),
          h('div', { className: 'dps-section', 'aria-labelledby': 'dps-node-title' },
            h('h3', { id: 'dps-node-title' }, text('node.title')),
            h('p', { className: 'dps-muted', id: 'dps-node-description' }, text('node.description')),
            h('p', { className: 'dps-muted', id: 'dps-node-warning' }, text('node.restartWarning')),
            h('label', { className: 'dps-node-field', htmlFor: 'dps-node-hostname' }, text('node.label'),
              h('input', { id: 'dps-node-hostname', className: 'dps-node-input', type: 'text', value: nodeView.draftHostname,
                disabled: nodeView.saving, spellCheck: false, autoComplete: 'off', placeholder: 'node.example',
                'aria-describedby': 'dps-node-description dps-node-warning',
                onChange: event => { if (nodeRef.current) nodeRef.current.edit(event.currentTarget.value); } })),
            nodeView.hostname ? h('p', { className: 'dps-muted' }, text('node.savedChoice'), ': ', nodeView.hostname) : null,
            h('div', { className: 'dps-node-actions' },
              h('button', { type: 'button', className: 'dps-button dps-button-primary', disabled: !canSaveNode(nodeView),
                onClick: () => { if (nodeRef.current) void nodeRef.current.save(); } },
                text(nodeView.saving ? 'node.saving' : 'node.save')),
              h('button', { type: 'button', className: 'dps-button', disabled: refreshing || nodeView.saving, onClick: refreshSettings },
                text(refreshing ? 'action.refreshing' : 'action.refresh'))),
            h('div', { className: `dps-feedback${nodeView.saveErrorKey ? ' dps-error' : nodeView.feedbackKey === 'node.applied' && !nodeView.saving ? ' dps-success' : ''}`,
              role: nodeView.saveErrorKey ? 'alert' : 'status', 'aria-live': 'polite' }, nodeFeedback.map(key => text(key)).join(' '))),
          h('div', { className: 'dps-toolbar' },
            h('div', { className: 'dps-status', 'data-state': state, role: 'status', 'aria-live': 'polite', 'aria-busy': view.pending },
              text(view.errorKey ? 'status.readFailed' : `status.${state}`)),
            h('button', { type: 'button', className: 'dps-button', disabled: refreshing || nodeView.saving, onClick: refreshSettings },
              text(refreshing ? 'action.refreshing' : view.errorKey || state === 'error' ? 'action.retry' : 'action.refresh'))),
          detailKey ? h('p', { className: view.errorKey || state === 'error' ? 'dps-error dps-muted' : 'dps-muted',
            role: view.errorKey || state === 'error' ? 'alert' : undefined }, text(detailKey)) : null,
          facts.length ? h('dl', { className: 'dps-facts' }, facts) : null,
          launchUrl ? h('div', { className: 'dps-section' },
            h('h3', null, text('connect.title')),
            h('p', { className: 'dps-muted' }, text('connect.prerequisite')),
            h('div', { className: 'dps-connect' },
              h(QrImage, { src: snapshot.qrDataUrl, alt: text('connect.qrAlt'), hiddenLabel: text('connect.qrHidden'),
                revealLabel: text('connect.qrReveal'), hideLabel: text('connect.qrHide'), keyboardLabel: text('connect.qrKeyboard') }),
              h('div', { className: 'dps-connect-copy' },
                h('p', null, text('connect.scan')),
                h('button', { type: 'button', className: 'dps-button dps-button-primary', onClick: copyLink, disabled: copyState === 'copying' },
                  text(copyState === 'copying' ? 'connect.copying' : 'connect.copy')),
                h('div', { className: 'dps-feedback', role: 'status', 'aria-live': 'polite' }, feedbackKey ? text(feedbackKey) : ''),
                copyState === 'manual' ? h('label', { className: 'dps-manual' }, text('connect.manualLabel'),
                  h('textarea', { ref: manualRef, readOnly: true, rows: 4, spellCheck: false, autoComplete: 'off', value: launchUrl,
                    onFocus: event => event.currentTarget.select() })) : null)),
            h('p', { className: 'dps-warning dps-owner-warning' }, text('connect.ownerWarning'))) : null,
          h('div', { className: 'dps-section' },
            h('h3', null, text('help.title')),
            h('ul', null, ['connect.sameLan', 'connect.fallback', 'connect.cookie', 'help.network', 'help.silent', 'help.tls'].map(key => h('li', { key }, text(key)))),
            h('p', { className: 'dps-muted' }, text('help.plugins'))));
      }
      function PhoneIcon({ size }) {
        return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6,
          strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
          h('rect', { x: 6.5, y: 2.5, width: 11, height: 19, rx: 2.5 }),
          h('path', { d: 'M10 5h4M11 18.5h2' }));
      }
      // The shell resolves this label thunk on locale revision; no polling or label re-registration is needed.
      ctx.slots.inject('settings.section', () => ctx.slots.register({
        name: 'settings.section', id: SECTION_ID, order: 25, label: () => translate('title'), locale: NS,
      }, PhoneAccessSettings));
      ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
        name: 'settings.section.icon', id: SECTION_ID,
      }, PhoneIcon));
    }

    return {
      inject: ['slots', 'locale'], apply,
      // Pure helpers are exported for tests; none captures a live connection, URL or QR.
      normalizeSnapshot, createSnapshotReader, statusDetailKey, requestErrorKey, isQrRevealed, nextQrKeyActivation,
      normalizeHostname, isValidHostname, isIpv4Address,
      canSaveNode, nodeErrorKey, nodeSelectionFeedback, nodeFeedbackKeys,
      applyNodeSelection, createNodeSettings,
      localeDictionaries: Object.freeze({ en, ru }),
    };
  },
});

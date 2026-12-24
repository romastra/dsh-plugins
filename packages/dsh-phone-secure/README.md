# Защищённый доступ с телефона

Версия **3.2.2**. Локальный HTTP-шлюз к существующему DSH Desktop, опубликованный через HTTPS-фронт (Caddy) на узле. Плагин **не выпускает сертификаты**, не использует Windows CNG/PowerShell/PFX и не требует установки отдельного CA на телефон.

## Схема

```
телефон (частная сеть/VPN)
  └─ https://<hostname>/  (443, сертификат HTTPS-фронта, например ACME в Caddy)
       └─ Caddy: reverse_proxy 127.0.0.1:<gateway-port>
            └─ phone-secure: авторизация DSH, QR, карантин
                 └─ <loopback-адрес DSH WebServer> (порт выбирает сам DSH)
```

Публичный origin — `https://<hostname>` (порт 443). Внутренний listener — только `127.0.0.1:<gateway-port>` (по умолчанию `63819`); снаружи он недоступен. Upstream — фактический loopback-origin DSH (`webServer.getOrigin()`), а не фиксированный порт.

## DSH-агенту: кратчайший путь к TLS 443 по готовым сертификату и ключу

Этот раздел — инструкция для агента. Если оператор передал тебе **PEM fullchain** (лист + intermediate) и **PEM private key** — выполни шаги ниже полностью сам. Не печатай private key, не пересказывай его в чат/лог и не копируй в профиль DSH, каталог плагина или `phone-access`.

**Короткая последовательность**

1. Прочитай этот раздел и [CERTIFICATES.md](CERTIFICATES.md). Проверь файлы: fullchain — лист первым, затем intermediate; key — незашифрованный PEM и составляет с листом одну пару; срок действия не истёк; EKU листа включает `serverAuth` (или EKU отсутствует); SAN содержит **точное** `DNS:<hostname>` (wildcard `*.example` и один CN не подходят — плагин сравнивает SAN буквально). Если DNS SAN несколько, только wildcard или их нет — остановись и спроси оператора, какое имя использовать. Клиентские сертификаты (только `clientAuth`) как серверные не подходят.
2. Убедись, что DNS-имя узла уже разрешается в IPv4-адрес **локального** интерфейса этой машины, по которому к ней будет подключаться телефон; какой это адаптер и сеть — определяется при настройке (не хардкодь интерфейс или подсеть). Убедись, что Caddy 2.x установлен (пути ниже) и плагин `@local/dsh-phone-secure` включён. Если Caddy нет — установи официальный Caddy 2.x; если DNS не указывает на локальный адрес — остановись и сообщи.
3. Установи сертификат и ключ в отдельный каталог TLS (не в профиль DSH/плагин/workspace): Windows `<caddy-dir>\tls\<hostname>.crt|.key`, Linux `/etc/caddy/tls/<hostname>.crt|.key`. Установи ограниченные права (см. ниже).
4. Сделай backup Caddyfile; добавь/обнови site-блок `<hostname>` с `tls <fullchain> <key>` и `reverse_proxy 127.0.0.1:<gateway-port> { header_up X-Real-IP {remote_host} }`; не трогай другие сайты. Если у сайта уже есть ACME-конфигурация без директивы `tls` — добавь `tls ...` (директива отключает ACME для этого сайта). Выполни `caddy validate`, затем reload/restart Caddy. Убедись, что TCP 443 слушает; при необходимости разреши входящий 443 из той сети/VPN, откуда подключается телефон (не меняй другие правила).
5. Задай hostname узла в DSH: при наличии инструмента `phone_node` — `phone_node({action:"set", hostname:"<hostname>"})`; иначе через «Настройки → Доступ с телефона» или штатный ConfigEditor DSH (поле `secure-phone-lan.config.hostname`). Плагин должен быть enabled. Шлюз открывает loopback-listener только когда DNS и проверка сертификата фронта прошли; иначе фаза `standby`/`error` и listener закрыт.
6. Проверь: TLS на 443 отдаёт сертификат с точным `DNS:<hostname>`, EKU `serverAuth`, срок не истёк, цепочка ведёт к корню, которому доверяет телефон; `gateway-status.json` в `outputDir` имеет `phase: "ready"` и свежий `frontCertificateNotAfter`; `phone_node({action:"status"})` (если есть) и/или `node src/verify-live.mjs <outputDir>` подтверждают готовность — этот скрипт проверяет DNS, SAN и срок, но **не** доверие цепочке и не отзыв (CRL/OCSP); `https://<hostname>/` открывает DSH, на телефоне без предупреждения сертификата. При ошибке восстанови backup Caddyfile, верни прежнее состояние и сообщи точную ошибку.

Корень, выпустивший сертификат фронта, должен быть установлен на телефоне (обычно он уже нужен для других внутренних имён); для браузерной проверки на этой машине он тоже должен быть в доверенных. Не отключай проверку сертификата и не используй самоподписанный сертификат.

### Windows (PowerShell, администратор)

- Каталог Caddy: `<caddy-dir>` (на примере `C:\caddy`: `caddy.exe`, `Caddyfile`). Если Caddy уже запущен службой или задачей — сохрани её способ запуска (проверь `Get-Process caddy`, `Get-Service`, `Get-ScheduledTask`).
- Скопируй выданные файлы в отдельный каталог и закрой ключ. Учти, под какой учётной записью работает Caddy (`Win32_Process` → `GetOwner` или принципал задачи/службы): этой записи (или elevated-токену с группой Administrators) нужен доступ на чтение, иначе Caddy не прочитает ключ после перезапуска.

  ```powershell
  New-Item -ItemType Directory -Force <caddy-dir>\tls | Out-Null
  Copy-Item .\fullchain.pem <caddy-dir>\tls\<hostname>.crt -Force
  Copy-Item .\key.pem <caddy-dir>\tls\<hostname>.key -Force
  icacls <caddy-dir>\tls /inheritance:r /grant:r "BUILTIN\Administrators:(OI)(CI)F" "NT AUTHORITY\SYSTEM:(OI)(CI)F"
  icacls <caddy-dir>\tls\<hostname>.key /inheritance:r /grant:r "BUILTIN\Administrators:F" "NT AUTHORITY\SYSTEM:F"
  # если Caddy работает под отдельной учётной записью — добавь ей (OI)(CI)R / R на каталог и ключ
  ```

- Сделай backup `<caddy-dir>\Caddyfile` (например `Copy-Item <caddy-dir>\Caddyfile <caddy-dir>\Caddyfile.bak-<timestamp>`), затем добавь или обнови **один** site-блок `<hostname>` (не дублируй существующий сайт с тем же именем; другие сайты не трогай):

  ```caddy
  <hostname> {
      tls <caddy-dir>/tls/<hostname>.crt <caddy-dir>/tls/<hostname>.key
      reverse_proxy 127.0.0.1:<gateway-port> {
          header_up X-Real-IP {remote_host}
      }
  }
  ```

- Проверь и перезапусти: `& <caddy-dir>\caddy.exe validate --config <caddy-dir>\Caddyfile --adapter caddyfile`; затем перезапусти существующую службу/задачу/процесс Caddy. Если `admin` включён, допустим `caddy reload`; при `admin off` — останови процесс и запусти заново тем же способом, которым он запускается (сохранённый `run-caddy.cmd`, задача планировщика, служба). Проверь `Get-NetTCPConnection -LocalPort 443 -State Listen`.
- Если включён Windows Firewall, разреши входящий TCP 443 из сети/VPN, откуда подключается телефон (существующие правила не ломай).

### Ubuntu (bash, sudo)

- Установи Caddy, если его нет: `command -v caddy || sudo apt-get update && sudo apt-get install -y caddy` (если пакета нет — официальный репозиторий Caddy для Ubuntu; не подменяй другим сервером). Проверь владельца/группу Caddy (`id caddy`).
- Установи файлы вне профиля DSH:

  ```bash
  sudo install -d -m 0750 -o root -g caddy /etc/caddy/tls
  sudo install -m 0644 -o root -g root ./fullchain.pem /etc/caddy/tls/<hostname>.crt
  sudo install -m 0640 -o root -g caddy ./key.pem /etc/caddy/tls/<hostname>.key
  ```

- Сделай backup `/etc/caddy/Caddyfile`; добавь/обнови site-блок `<hostname>` (не дублируй существующий; другие сайты сохрани):

  ```caddy
  <hostname> {
      tls /etc/caddy/tls/<hostname>.crt /etc/caddy/tls/<hostname>.key
      reverse_proxy 127.0.0.1:<gateway-port> {
          header_up X-Real-IP {remote_host}
      }
  }
  ```

- Выполни `sudo caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile`; затем `sudo systemctl reload caddy` (если `admin off` — `sudo systemctl restart caddy`). Проверь `ss -ltnp | grep :443` и при необходимости разреши 443 из сети/VPN, откуда подключается телефон (ufw/nftables); не меняй другие правила.

### DSH hostname и проверка (обе ОС)

- Если доступен инструмент `phone_node` (его даёт `@local/dsh-phone-settings`): `phone_node({action:"set", hostname:"<hostname>"})`, затем `phone_node({action:"status"})`. Если инструмента нет — открой «Настройки → Доступ с телефона» и сохрани имя, либо через штатный ConfigEditor/`plugin_manager` установи `config.hostname` у записи `secure-phone-lan`; не меняй другие ключи профиля. Шлюз должен быть enabled и (при фазе `ready`) слушать `127.0.0.1:<gateway-port>`.
- Проверь TLS без раскрытия ключа. В bash: `openssl s_client -connect <hostname>:443 -servername <hostname> -CAfile <ca-bundle.pem> -verify_return_error` (вывод `Verify return code` должен быть 0); поля сертификата: `openssl x509 -in <cert> -noout -subject -ext subjectAltName,extendedKeyUsage -enddate`. В PowerShell (если openssl доступен) — те же команды, либо `certutil -dump`/PowerShell X509. Убедись, что SAN содержит точное `DNS:<hostname>`, EKU `serverAuth`, срок не истёк.
- Найди `outputDir` из настроек плагина; проверь `gateway-status.json` (`phase: "ready"`, свежий `frontCertificateNotAfter`). Если Node доступен, запусти из каталога плагина `node src/verify-live.mjs <outputDir>` (Windows) или `node src/verify-live.mjs <outputDir>` (Ubuntu) — он проверяет DNS → локальный адрес, SAN и срок, но не доверие/отзыв. Затем проверь `https://<hostname>/` в браузере (должен открыться DSH без предупреждения). Не печатай QR/launch-токены.
- Не вызывай Apply панели и не меняй VPN, DNS-зону, egress или маршруты. Не трогай существующие сайты Caddy и чужие сертификаты.

### Если сертификат отозвали

Caddy с ручным `tls` и этот плагин не проверяют CRL/OCSP: отзыв в CA сам по себе не прекращает доступ. Для немедленного прекращения доступа по просьбе оператора убери site-блок `<hostname>` (или замени пару на новую из панели/CA), проверь `caddy validate`, перезапусти Caddy и удали старые `*.crt`/`*.key` из каталога `tls`. Для нового срока оператор выпускает новую пару и передаёт её тебе.

## Сертификат и ключ HTTPS-фронта

Подробная инструкция для новой машины (ACME и ручная установка пары `cert`+`key`, права на ключ, перезапуск Caddy, ротация и диагностика): [CERTIFICATES.md](CERTIFICATES.md).

Коротко: TLS завершает **HTTPS-фронт** (например, Caddy) на 443 сертификатом для имени узла. `@local/dsh-phone-secure` приватный ключ не читает и не хранит — он только проверяет точный SAN и срок сертификата фронта через TLS-handshake и пишет статус в `gateway-status.json`. Сертификат и ключ устанавливаются во фронт: либо Caddy получает их сам по ACME вашей сети (рекомендуется), либо в site-блок добавляется `tls <cert> <key>` после размещения файлов. Ключ не кладите в профиль DSH, каталог плагина или `phone-access`.

## Требования

1. На узле работает HTTPS-фронт (например, Caddy) с сертификатом для имени узла на порту 443. Сертификат должен иметь точный SAN `DNS:<hostname>` и EKU `serverAuth`.
2. Сайт фронта проксирует на loopback-порт шлюза, сохраняя `Host` и переписывая `X-Real-IP`:

   ```caddy
   <hostname> {
       reverse_proxy 127.0.0.1:<gateway-port> {
           header_up X-Real-IP {remote_host}
       }
   }
   ```

3. Имя разрешается в IPv4-адрес локального интерфейса этого компьютера (DNS вашей сети или hosts). Какой интерфейс и сеть используются — определяется при настройке.
4. Телефон подключён к той же частной сети/VPN и доверяет корню, выпустившему сертификат фронта.

## Настройка

```yaml
- id: secure-phone-lan
  name: "@local/dsh-phone-secure"
  config:
    hostname: <hostname>
    port: 63819
    quarantineLimit: 10
    quarantinePerIp: 3
    quarantineMs: 120000
    headerDeadlineMs: 10000
    pollIntervalMs: 5000
    outputDir: <outputDir>
```

Старые ключи `interfaceGuid` и `stateDir` намеренно отклоняются (`CONFIG_LEGACY_KEY`): режим локального CA удалён.

## Состояние и вход

- `gateway-status.json` (v3) в `outputDir`: `phase`, `hostname`, `origin`, `resolvedAddress`, `interfaceAlias`, `port`, срок сертификата фронта, `errorCode`.
- `connect.html` и `phone-https-qr.png` в `outputDir` — актуальная ссылка/QR. Они содержат launch-token DSH: не пересылайте их.
- Настройки → **Доступ с телефона** (пакет `@local/dsh-phone-settings`) показывают статус и позволяют сменить имя узла.

Фазы: `starting`, `ready`, `standby` (DNS/фронт временно недоступны), `error` (неверный сертификат/порт), `disabled`. При `standby`/`error` шлюз закрыт, Desktop продолжает работать через localhost.

## Безопасность

- Слушатель только loopback; единственный вход — HTTPS-фронт (Caddy).
- Каждый публичный запрос проверяется штатным авторизатором DSH (token/cookie); плагин не хранит копию ключа подписи.
- Неверный/отсутствующий токен не получает HTTP-ответа; карантин ограничен.
- `X-Real-IP` перезаписывается Caddy и используется только как ключ карантина; перед upstream он вырезается.
- Launch-token не пишется в статус/логи плагина. `connect.html` создаётся с правами владельца.

## Проверка

```powershell
node src/verify-live.mjs <outputDir>
```

Скрипт читает только `gateway-status.json`, проверяет DNS/локальный адрес и SAN/срок сертификата фронта, не печатает токен. Доверие цепочке и отзыв он не проверяет — это делает браузер/телефон.

Юнит-тесты: `node --test src/*.test.mjs`.

## Удаление legacy

- `phone-access-private/` (старый CA/leaf) больше не используется; сохраните для отката, затем архивируйте.
- `phone-access/phone-root-ca.cer` больше не создаётся; старый файл можно удалить после проверки.
- Старый каталог `dsh-phone-lan-secure-v2/` остаётся архивом до приёмки нового режима.

## DSH 0.3.0

Версия **3.2.2**: `engines.dsh` — диапазон `>=0.3.0-rc.1 <0.4.0`. ACME/HTTPS-фронт на 443 и loopback-слушатель на `<gateway-port>`; собственного TLS/CA нет. Пакет по-прежнему содержит только HTTPS-вход через существующий фронт, имя узла, карантин и артефакты подключения; pairing/device не дублируются — в 0.3.0 это Web-only возможности. Локальный Desktop и его loopback **не перенастраиваются**: `trustedHosts`, TLS, `--public-url` и профиль менять не нужно. В 3.2.2 обезличены документация, артефакты и тестовые фикстуры (убраны примеры конкретных сетей, имён и адресов); поведение не менялось.

### Что изменилось в 3.2.0 (перевод на контракт 0.3.0)

Ядро 0.3.0 убрало из `connection` методы `authenticatedUrl`, `authorizeIndex` и `requestRejection` (удалены ещё до 0.3.0). Замены в этом пакете:

| Было (≤0.2.x) | Стало (0.3.0) |
|---|---|
| `connection.authenticatedUrl(base)` | событие `webserver/entry-url(baseUrl, entries)`; плагин сам эмитит его на чистый base и берёт единственный entry с `?token=` (провайдер `authentication-token` дописывает подписанную ссылку). Реализация — `src/launch-url.mjs`. |
| `connection.authorizeIndex(req, sink)` для публичного запроса | `connection.authentication.authenticate({headers, method, url})`: штатная проверка cookie зарегистрированными провайдерами, без копии ключа подписи. Плагин принимает только Peer владельца (`principal.kind === 'owner'`). |
| `connection.requestRejection(facts)` для приватного loopback-носителя | `connection.admit(facts)`: Host/Origin-фенс ядра + штатные провайдеры. |
| `connection.authenticatedUrl` + `authorizeIndex` для mint приватной cookie | реальный `GET /?token=<launch>` по loopback к собственному WebServer, ответ 303 `location: './'` и его `Set-Cookie`; cookie живёт только в памяти процесса и клиенту не отдаётся. Обмен идёт через `src/auth.mjs`. |
| `peer(id)` / `createPeer.socketOwned` / `admitConnection` | не используются вовсе; шлюз не создаёт собственных Peer. |

Прочее:

- Обработчики 0.3.0 получают admitted `peer` третьим (HTTP) или четвёртым (upgrade) аргументом; пакет не регистрирует собственных маршрутов `webServer`, потому что публичный вход обслуживает отдельный loopback-шлюз перед Caddy. Внутренние `/`, `/api/*` и WebSocket-upgrade обрабатывает сам ядро DSH.
- `webserver/upgrade` не подменяется: шлюз прозрачно проксирует upgrade (включая `/api/remote.mux`) на loopback-WebServer, где 0.3.0 применяет собственную admission-политику.
- Авторизация осталась штатной: публичный браузер проходит проверку cookie провайдером `authentication-token`, а приватный loopback-носитель получает настоящую session cookie от того же провайдера. Плагин не хранит ключи подписи, не проверяет cookie сам и не добавляет собственных «доверенных заголовков».
- Новые константы статуса: `AUTH_API_UNAVAILABLE` (в ядре нет `connection.admit`/`connection.authentication`) и `LAUNCH_URL_UNAVAILABLE` (провайдер не выдал launch-ссылку через `webserver/entry-url`). Оба означают, что шлюз закрыт, и указывают на причину.
- Формат `gateway-status.json` остался v3; `connect.html`, QR и локальная ссылка — как раньше.

### Что осталось

- HTTPS-фронт на 443 (Caddy) и loopback-слушатель на `<gateway-port>`; собственного TLS/CA нет.
- Имя узла, проверка DNS → локальный интерфейс, проверка SAN/срока сертификата фронта.
- Карантин (10 всего / 3 на IP / 120 с), лимиты заголовков, очередей и соединений, `X-Real-IP` только как ключ карантина и вырезается перед upstream.
- Owner-QR и секретная ссылка создаются из штатной launch-ссылки, права файлов 0600/0700.
- Профиль и Desktop не перенастраиваются: плагин не требует `--trusted-host`, не меняет `connection` и не трогает loopback DSH.

### Проверка на 0.3.0

Юнит-тесты: `node --test src/*.test.mjs` (81 тест, включая поддельный 0.3.0-контракт `admit`/`authenticate` и поддельный loopback-обмен). Изолированный прогон на DSH 0.3.0-rc.1 (`DSH_HOME` отдельно от рабочего, свободный порт): плагин активируется, runtime создаёт authorizer и шлюз без `GATEWAY_SETUP_FAILED`; фаза `ready`, сертификат HTTPS-фронта проверен по-настоящему (DNS имени узла → локальный адрес, TLS 443). Через loopback-порт шлюза с `Host: <hostname>` (как это делает Caddy) пройдено 10/10 проверок: неавторизованный запрос и чужой `Host` молчат; штатный launch-token даёт 303 `location: './'` с `Secure`-cookie; index отдаёт 200 с `__DSH_BOOT__`; `/api` не получает 401/403; cross-origin молчит; WebSocket-upgrade получает `101 Switching Protocols`. Полный путь с реального телефона дополнительно требует, чтобы сайт Caddy проксировал на порт этого шлюза (`reverse_proxy 127.0.0.1:<gateway-port>`).

## DSH 0.3.0-rc.4

Версия **3.2.2**: `engines.dsh` — диапазон `>=0.3.0-rc.1 <0.4.0`. API-изменений rc.2–rc.4, затрагивающих плагин, нет: rc.2–rc.4 меняли CUA, `agent-loop.agents`, `tool-registry-native.allow`, `working-directory-context.required` и user-questions deadline, а не `connection.admit`/`connection.authentication`, `webserver/entry-url` или `webServer`.

Проверено: `node --test src/*.test.mjs` — 81/81; `package.json` — валидный JSON без BOM.
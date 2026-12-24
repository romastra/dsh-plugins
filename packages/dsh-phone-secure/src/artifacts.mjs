import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import QRCode from 'qrcode';

const escape = value => String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
const page = body => `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; form-action 'none'"><title>Подключение к DSH с телефона</title><style>
body{font:18px/1.5 system-ui,sans-serif;max-width:760px;margin:28px auto;padding:0 20px;color:#243345;background:#f6f8fb}h1{font-size:28px}h2{font-size:22px}a.button{display:block;padding:14px 18px;margin:16px 0;background:#315d97;color:white;text-decoration:none;border-radius:10px}aside{padding:12px 16px;background:#fff0d6;border-left:4px solid #b67722}img{max-width:100%;height:auto}code{overflow-wrap:anywhere;font-size:15px}small{color:#526275}li{margin:8px 0}.ok{color:#286744}
</style></head><body>${body}</body></html>`;

function frontLine(front) {
  if (!front?.notAfterISO) return '';
  return `<p><small>Сертификат HTTPS-фронта действует до ${escape(new Date(front.notAfterISO).toLocaleString('ru-RU'))}${front.issuer ? ` (${escape(front.issuer)})` : ''}. Продлевает ACME на узле; плагин сертификаты не выпускает.</small></p>`;
}

export async function writeConnectionArtifacts({ outputDir, publicOrigin, phoneUrl, localUrl, network, front }) {
  const dir = resolve(outputDir);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const qr = await QRCode.toBuffer(phoneUrl, { type: 'png', errorCorrectionLevel: 'M', margin: 4, width: 560 });
  await writeFile(join(dir, 'phone-https-qr.png'), qr, { mode: 0o600 });
  const html = page(`<h1>DSH: вход с телефона</h1>
<p class="ok"><strong>HTTPS готов.</strong> Узел: <code>${escape(publicOrigin)}/</code>; адрес: <code>${escape(network?.address ?? '')}</code>${network?.interfaceAlias ? ` (${escape(network.interfaceAlias)})` : ''}.</p>
<aside><strong>QR-код и ссылки содержат секрет полного доступа к DSH.</strong> Не пересылайте их другим. До входа шлюз намеренно не показывает страницу авторизации и ошибки.</aside>
<h2>Один раз: доверие к корневому сертификату</h2>
<p>TLS-сертификат сайта выдаёт ваш HTTPS-фронт (например, ACME в Caddy на этом узле) или установленный вами сертификат. Отдельный сертификат плагина устанавливать <strong>не нужно</strong>. Телефон должен быть подключён к вашей внутренней сети или VPN и доверять корню, выпустившему сертификат фронта; сравните отпечаток корня.</p>
${frontLine(front)}
<h2>Вход с телефона</h2><ol><li>Подключите телефон к вашей внутренней сети или VPN и убедитесь, что <code>${escape(publicOrigin)}/</code> открывается без предупреждения сертификата. DNS имени узла должен указывать на адрес этого компьютера в вашей сети.</li><li>Считайте QR-код камерой. Если встроенное окно сканера не открывает DSH, выберите «Копировать ссылку» и вставьте <strong>всю ссылку с <code>?token=…</code></strong> в новую вкладку Chrome.</li><li>После входа сохраните открывшуюся страницу в закладки: браузер запомнит штатную cookie DSH.</li></ol>
<img src="phone-https-qr.png" width="560" height="560" alt="Секретный QR-код входа в DSH по HTTPS">
<p><a id="phone-link" href="${escape(phoneUrl)}" rel="noreferrer">Секретная HTTPS-ссылка для телефона</a></p>
<h2>На ноутбуке</h2><a class="button" id="local-link" href="${escape(localUrl)}" rel="noreferrer">Открыть DSH в браузере ноутбука</a>
<h2>Если не открывается</h2><ul><li><strong>Ошибка сертификата:</strong> проверьте, что на телефоне установлен корень, выпустивший сертификат фронта, время телефона корректно, а ссылка соответствует текущему имени узла. Не обходите предупреждение вслепую.</li><li><strong>Долгое ожидание:</strong> неверный или отсутствующий токен/cookie специально не получает HTTP-ответа. Откройте актуальный документ на ноутбуке и повторите вход по полной QR-ссылке.</li><li><strong>Имя узла:</strong> имя из адреса выше должно разрешаться в адрес этого компьютера, а HTTPS-фронт — проксировать на loopback-порт шлюза. Настройки → «Доступ с телефона» показывают DNS-адрес и срок сертификата.</li><li><strong>Нет соединения:</strong> компьютер не должен спать; DSH должен быть запущен; телефон — в вашей внутренней сети или VPN.</li></ul>
<p><small>Обновлено: ${escape(new Date().toLocaleString('ru-RU'))}. Шлюз не делает порт невидимым для TCP/TLS. Собственная ошибка тайм-аута Chrome и старые данные его кеша не являются ответами DSH.</small></p>
<p>Отключение: выключите весь набор <strong>«Защищённый доступ с телефона»</strong> (<code>@local/dsh-phone-secure</code>) в управлении плагинами.</p>`);
  await writeFile(join(dir, 'connect.html'), html, { encoding: 'utf8', mode: 0o600 });
}

export async function writeStandbyArtifacts({ outputDir, reason = 'HTTPS-вход не открыт. Проверьте имя узла, DNS/hosts и HTTPS-фронт Caddy.' }) {
  const dir = resolve(outputDir);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await writeFile(join(dir, 'connect.html'), page(`<h1>DSH: вход с телефона не открыт</h1><p>${escape(reason)}</p><p>Desktop на ноутбуке продолжает работать через localhost. Настройки → «Доступ с телефона» показывают актуальное состояние.</p>`), { encoding: 'utf8', mode: 0o600 });
  const qr = await QRCode.toBuffer('Secure phone access is not active', { type: 'png', margin: 4, width: 560 });
  await writeFile(join(dir, 'phone-https-qr.png'), qr, { mode: 0o600 });
}

export async function writeGatewayStatus(outputDir, value) {
  await writeFile(join(resolve(outputDir), 'gateway-status.json'), JSON.stringify({ ...value, updatedAt: new Date().toISOString() }, null, 2), { encoding: 'utf8', mode: 0o600 });
}

/**
 * Launch-URL collection for DSH 0.3.0.
 *
 * The core no longer exposes `connection.authenticatedUrl`. The signed launch
 * URL is contributed by the mounted authentication provider through the
 * `webserver/entry-url` event (the same event the WebApp startup printer
 * consumes). Emitting that event with a clean base URL synchronously gathers
 * the provider's entry; only the entry that names the requested authority with
 * exactly one launch token is accepted. The event carries the process token, so
 * the collected URL must never be logged or persisted outside the owner-only
 * connection artifacts.
 */

const TOKEN_QUERY = 'token';

/**
 * Pick the provider's launch entry for one clean base URL.
 * @param entries - mutable entries collected from `webserver/entry-url`.
 * @param base - clean HTTP(S) base URL the phone or laptop will open.
 * @returns the tokenized URL, or undefined when no provider entry matches.
 */
export function pickLaunchUrl(entries, base) {
  let expected;
  try { expected = new URL(base); } catch { return undefined; }
  if ((expected.protocol !== 'http:' && expected.protocol !== 'https:') ||
      expected.username || expected.password || expected.search || expected.hash) return undefined;
  for (const entry of Array.isArray(entries) ? entries : []) {
    if (!entry || typeof entry.url !== 'string') continue;
    let url;
    try { url = new URL(entry.url); } catch { continue; }
    if (url.origin !== expected.origin || url.username || url.password || url.hash) continue;
    if (url.pathname !== expected.pathname) continue;
    if (url.searchParams.getAll(TOKEN_QUERY).length !== 1) continue;
    const token = url.searchParams.get(TOKEN_QUERY);
    if (typeof token !== 'string' || !token) continue;
    return entry.url;
  }
  return undefined;
}

/**
 * Collect the native launch URL for one base URL.
 * @param ctx - plugin context carrying the WebServer service.
 * @param base - clean HTTP(S) base URL, for example `https://node.example/`.
 * @returns the tokenized URL contributed by the authentication provider.
 * @throws Error with code LAUNCH_URL_UNAVAILABLE when no provider contributes one.
 */
export function collectLaunchUrl(ctx, base) {
  const entries = [];
  ctx.emit(ctx.webServer, 'webserver/entry-url', base, entries);
  const url = pickLaunchUrl(entries, base);
  if (url === undefined) throw Object.assign(new Error('Native launch URL is unavailable'), { code: 'LAUNCH_URL_UNAVAILABLE' });
  return url;
}

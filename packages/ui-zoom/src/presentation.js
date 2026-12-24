import { STORAGE_KEY, decodeStoredZoom } from './local-preference.js';

/**
 * Chrome Mobile keeps one localStorage origin for both its normal mobile
 * layout and "Desktop site"; these modes get separate zoom records so that
 * switching layout does not overwrite the other presentation's preference.
 */
export const MOBILE_STORAGE_KEY = 'dsh.ui-zoom.browser.mobile.v1';

/**
 * Decide the presentation from the browser's own mode signal. User-Agent
 * Client Hints expose the exact Chrome "Desktop site" switch; the UA token is
 * the fallback for browsers without UA-CH (the desktop-site UA drops "Mobile").
 * @param {Navigator | { userAgent?: string, userAgentData?: { mobile?: boolean } }} navigatorLike
 * @returns {'mobile' | 'desktop'}
 */
export function detectPresentationMode(navigatorLike) {
  const ua = typeof navigatorLike?.userAgent === 'string' ? navigatorLike.userAgent : '';
  const hints = navigatorLike?.userAgentData;
  const hintMobile = hints !== null && typeof hints === 'object' && typeof hints.mobile === 'boolean'
    ? hints.mobile : undefined;
  // Chrome's "Desktop site" always swaps the UA to a desktop one, while the
  // client hint can still describe the physical device. The UA therefore wins;
  // the hint only vetoes a UA that still looks mobile.
  if (/Mobi/i.test(ua)) return hintMobile === false ? 'desktop' : 'mobile';
  return 'desktop';
}

/** @param {'mobile' | 'desktop'} mode */
export function zoomStorageKey(mode) {
  if (mode !== 'mobile' && mode !== 'desktop') throw new RangeError('Unknown presentation mode.');
  return mode === 'mobile' ? MOBILE_STORAGE_KEY : STORAGE_KEY;
}

/**
 * Copy the pre-split value once into the new mobile record so upgrading does
 * not reset the phone. Later changes stay independent because each mode writes
 * only its own key. Never throws: blocked storage simply skips the copy.
 * @returns {'not-needed' | 'already' | 'none' | 'migrated' | 'unavailable'}
 */
export function migrateLegacyZoom({ getStorage, key, legacyKey = STORAGE_KEY }) {
  if (key === legacyKey) return 'not-needed';
  let storage;
  try { storage = getStorage(); }
  catch { return 'unavailable'; }
  try {
    if (storage.getItem(key) !== null) return 'already';
    const legacy = storage.getItem(legacyKey);
    if (decodeStoredZoom(legacy) === undefined) return 'none';
    storage.setItem(key, legacy);
    return 'migrated';
  } catch {
    return 'unavailable';
  }
}

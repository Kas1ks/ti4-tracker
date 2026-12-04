/**
 * Solo Milty (/milty/:id) is not a party room — it has no ti4_room_session.
 * PWA start_url is always "/", so after process kill we must remember the draft
 * path and send the player back.
 */

export const LAST_STANDALONE_ROUTE_KEY = 'ti4_last_standalone_route';

const MILTY_DRAFT_PATH = /^\/milty\/([^/]+)\/?$/i;

/** @returns {string | null} */
export function loadLastStandaloneRoute() {
  try {
    const raw = localStorage.getItem(LAST_STANDALONE_ROUTE_KEY);
    if (!raw) return null;
    const path = String(raw).split('?')[0];
    if (!MILTY_DRAFT_PATH.test(path)) return null;
    return path.replace(/\/$/, '') || null;
  } catch {
    return null;
  }
}

/** @param {string | null | undefined} path */
export function saveLastStandaloneRoute(path) {
  try {
    const clean = String(path || '').split('?')[0].replace(/\/$/, '');
    if (!MILTY_DRAFT_PATH.test(clean)) {
      localStorage.removeItem(LAST_STANDALONE_ROUTE_KEY);
      return;
    }
    localStorage.setItem(LAST_STANDALONE_ROUTE_KEY, clean);
  } catch {
    /* ignore */
  }
}

export function clearLastStandaloneRoute() {
  try {
    localStorage.removeItem(LAST_STANDALONE_ROUTE_KEY);
  } catch {
    /* ignore */
  }
}

/** @param {string | null | undefined} path */
export function isSoloMiltyDraftPath(path) {
  return MILTY_DRAFT_PATH.test(String(path || '').split('?')[0]);
}

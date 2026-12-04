/**
 * Solo Milty (/milty/:id) is not a party room — it has no ti4_room_session.
 * PWA start_url is always "/", so after process kill we must remember the draft
 * path and send the player back.
 *
 * Stale party flags (wasLive / share / playerAnchor → roomStatus "connecting")
 * must NOT erase this path; only a real ti4_room_session owns reopen.
 */

import { isStandaloneDisplay } from '../pwaDisplayMode.js';
import { ROOM_SESSION_KEY } from './roomSession.js';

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

function hasPartyRoomSession() {
  try {
    const raw = localStorage.getItem(ROOM_SESSION_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw);
    return !!(parsed && parsed.roomId);
  } catch {
    return false;
  }
}

/**
 * Run before React mounts. Only installed PWA (start_url "/") — never the
 * normal browser tab. Bounce to the last solo milty when there is no party session.
 * @returns {boolean} true if history was rewritten
 */
export function restoreLastStandaloneRouteOnBoot() {
  try {
    if (typeof window === 'undefined') return false;
    // Web tab must keep the typed URL; reopen-to-draft is PWA-only.
    if (!isStandaloneDisplay()) return false;
    const here = String(window.location.pathname || '').replace(/\/$/, '') || '/';
    if (here !== '/') return false;
    if (hasPartyRoomSession()) return false;
    const last = loadLastStandaloneRoute();
    if (!last || last === '/') return false;
    window.history.replaceState(window.history.state, '', last);
    return true;
  } catch {
    return false;
  }
}

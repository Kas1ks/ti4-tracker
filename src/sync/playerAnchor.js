/**
 * Player PWA session backup for process kill.
 *
 * Milty party seats often never show a "код места" to the user — restore must
 * work from sessionToken + milty fields, not seatSecret. This key is separate
 * from ti4_room_session so a mistaken clearRoomSession still leaves a reclaim
 * path. Cleared on host kick / party end.
 */

export const PLAYER_ANCHOR_KEY = 'ti4_player_anchor';

/**
 * @typedef {{
 *   roomId: string,
 *   sessionToken: string,
 *   role: string,
 *   seatPlayerId: number | string | null,
 *   seatSecret?: string | null,
 *   miltySecret?: string | null,
 *   phase?: string | null,
 *   milty?: { draftId?: string, status?: string } | null,
 *   seq?: number,
 * }} PlayerAnchor
 */

function compactMilty(milty) {
  if (!milty || typeof milty !== 'object') return null;
  const draftId = milty.draftId ? String(milty.draftId).toUpperCase() : null;
  if (!draftId) return null;
  return {
    draftId,
    status: milty.status ? String(milty.status) : 'drafting',
  };
}

/** @returns {PlayerAnchor | null} */
export function loadPlayerAnchor() {
  try {
    const raw = localStorage.getItem(PLAYER_ANCHOR_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (!data?.roomId || !data.sessionToken) return null;
    return {
      roomId: String(data.roomId).toUpperCase(),
      sessionToken: String(data.sessionToken),
      role: data.role || 'player',
      seatPlayerId: data.seatPlayerId ?? null,
      seatSecret: data.seatSecret || null,
      miltySecret: data.miltySecret || null,
      phase: data.phase || null,
      milty: compactMilty(data.milty),
      seq: typeof data.seq === 'number' ? data.seq : 0,
    };
  } catch {
    return null;
  }
}

/** @param {PlayerAnchor | null | undefined} anchor */
export function savePlayerAnchor(anchor) {
  try {
    if (!anchor?.roomId || !anchor.sessionToken) {
      localStorage.removeItem(PLAYER_ANCHOR_KEY);
      return;
    }
    localStorage.setItem(PLAYER_ANCHOR_KEY, JSON.stringify({
      roomId: String(anchor.roomId).toUpperCase(),
      sessionToken: String(anchor.sessionToken),
      role: anchor.role || 'player',
      seatPlayerId: anchor.seatPlayerId ?? null,
      seatSecret: anchor.seatSecret || null,
      miltySecret: anchor.miltySecret || null,
      phase: anchor.phase || null,
      milty: compactMilty(anchor.milty),
      seq: typeof anchor.seq === 'number' ? anchor.seq : 0,
    }));
  } catch {
    /* quota / private mode */
  }
}

export function clearPlayerAnchor() {
  try {
    localStorage.removeItem(PLAYER_ANCHOR_KEY);
  } catch {
    /* ignore */
  }
}

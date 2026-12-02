import { ROLES } from '../sync/permissions.js';

/**
 * Hide unrevealed faction cards from everyone except the seat that holds them.
 * After assignment the three values are public. Admin sees the full draft.
 */
export function redactFallDraft(draft, session = null) {
  if (!draft || typeof draft !== 'object') return draft || null;
  if (session?.role === ROLES.ADMIN) return draft;

  const myId = session?.seatPlayerId != null ? String(session.seatPlayerId) : null;
  const hiddenPhase = draft.phase === 'pass' || draft.phase === 'assign';
  const players = {};
  for (const [id, seat] of Object.entries(draft.players || {})) {
    const mine = myId != null && id === myId;
    if (!hiddenPhase || mine) {
      players[id] = seat;
      continue;
    }
    players[id] = {
      ...seat,
      hand: [],
      handCount: Array.isArray(seat.hand) ? seat.hand.length : 0,
      kept: [],
      keptCount: Array.isArray(seat.kept) ? seat.kept.length : 0,
      assign: null,
      pending: null,
      ready: !!seat.assign || !!(draft.picks && draft.picks[id]),
    };
  }

  const picks = {};
  if (myId && draft.picks?.[myId]) picks[myId] = draft.picks[myId];

  return {
    ...draft,
    players,
    picks,
    undealt: [],
    undealtCount: Array.isArray(draft.undealt) ? draft.undealt.length : 0,
  };
}

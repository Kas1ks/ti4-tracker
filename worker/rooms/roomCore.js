import { createEmptyGameState, normalizeGameState } from '../../src/game/gameState.js';
import { reduceGame } from '../../src/game/gameEvents.js';
import { LOCAL_ONLY_ACTIONS } from '../../src/sync/constants.js';
import { authorizeAction, makeSessionToken, ROLES } from '../../src/sync/permissions.js';
import {
  popUndoSnapshot,
  pushUndoSnapshot,
  undoStackDepth,
} from '../../src/sync/undoStack';
import {
  randomHostKey,
  randomRoomId,
  randomSeatSecret,
} from '../cryptoCodes.js';
import {
  redactStateForSession,
  sessionAuthFromRoom,
} from './secretRedaction.js';

export { LOCAL_ONLY_ACTIONS, ROLES };
export { redactStateForSession, sessionAuthFromRoom };

/** Idle rooms expire after 48h without join/action. */
export const ROOM_IDLE_TTL_MS = 48 * 60 * 60 * 1000;
/** After host ends the party, keep the DO briefly then wipe. */
export const ROOM_ENDED_TTL_MS = 2 * 60 * 60 * 1000;

export function makeRoomId() {
  return randomRoomId();
}

export function makeHostKey() {
  return randomHostKey();
}

export function makeSeatSecret() {
  return randomSeatSecret(8);
}

/**
 * Refresh activity timestamps and push expiresAt forward.
 * @param {{ ended?: boolean, now?: number }} [opts]
 */
export function touchRoomActivity(room, opts = {}) {
  if (!room) return room;
  const now = Number.isFinite(opts.now) ? opts.now : Date.now();
  const ttl = opts.ended ? ROOM_ENDED_TTL_MS : ROOM_IDLE_TTL_MS;
  const iso = new Date(now).toISOString();
  return {
    ...room,
    createdAt: room.createdAt || iso,
    lastActivityAt: iso,
    expiresAt: new Date(now + ttl).toISOString(),
    updatedAt: iso,
  };
}

/** Fill lifecycle fields for rooms created before TTL existed. */
export function hydrateRoomLifecycle(room, now = Date.now()) {
  if (!room) return null;
  if (room.createdAt && room.lastActivityAt && room.expiresAt) return room;
  const parsed = room.updatedAt ? Date.parse(room.updatedAt) : NaN;
  const base = Number.isFinite(parsed) ? parsed : now;
  const iso = new Date(base).toISOString();
  return {
    ...room,
    createdAt: room.createdAt || iso,
    lastActivityAt: room.lastActivityAt || iso,
    expiresAt: room.expiresAt || new Date(base + ROOM_IDLE_TTL_MS).toISOString(),
  };
}

export function isRoomExpired(room, now = Date.now()) {
  if (!room?.expiresAt) return false;
  const at = Date.parse(room.expiresAt);
  return Number.isFinite(at) && at <= now;
}

export function createRoomRecord(initialState = null) {
  const state = initialState
    ? normalizeGameState(initialState)
    : createEmptyGameState();

  const hostKey = makeHostKey();
  const sessionToken = makeSessionToken();

  return touchRoomActivity({
    roomId: makeRoomId(),
    hostKey,
    seq: 0,
    state,
    undoStack: [],
    sessions: {
      [sessionToken]: { role: ROLES.ADMIN, seatPlayerId: null },
    },
    /** seatPlayerId → sessionToken */
    seatClaims: {},
    /** seatPlayerId → short secret required to reclaim */
    seatSecrets: {},
    /** Hub listing: false after host SSE disconnect / leave (see GameRoom). */
    hostOnline: true,
    /** Explicit hub visibility (false while milty drafting). Default listed. */
    hubListed: true,
    /** @type {null | { draftId: string, status: string, adminSecret?: string, seatSecrets?: object }} */
    milty: null,
  });
}

export function adminSessionFromRoom(room) {
  const entry = Object.entries(room.sessions || {}).find(([, s]) => s.role === ROLES.ADMIN);
  return entry ? entry[0] : null;
}

/**
 * Move host admin session to another device with the room hostKey.
 * Revokes previous admin session(s); keeps seat if the host was sitting.
 */
export function claimHostByKey(room, hostKey) {
  const provided = String(hostKey || '').trim();
  if (!provided || provided !== room.hostKey) {
    return { ok: false, error: 'bad-host-key' };
  }
  if (room.partyEnded) {
    return { ok: false, error: 'party-ended' };
  }

  const sessions = { ...(room.sessions || {}) };
  const revokedSessionTokens = [];
  let seatPlayerId = null;
  for (const [token, session] of Object.entries(sessions)) {
    if (session?.role !== ROLES.ADMIN) continue;
    revokedSessionTokens.push(token);
    if (session.seatPlayerId != null && seatPlayerId == null) {
      seatPlayerId = session.seatPlayerId;
    }
    delete sessions[token];
  }

  const sessionToken = makeSessionToken();
  sessions[sessionToken] = { role: ROLES.ADMIN, seatPlayerId };

  const seatClaims = { ...(room.seatClaims || {}) };
  if (seatPlayerId != null) {
    seatClaims[seatPlayerId] = sessionToken;
  }

  const next = touchRoomActivity({
    ...room,
    sessions,
    seatClaims,
    hostOnline: true,
  });

  return {
    ok: true,
    room: next,
    sessionToken,
    hostKey: room.hostKey,
    role: ROLES.ADMIN,
    seatPlayerId,
    seatSecret: seatPlayerId != null
      ? (room.seatSecrets?.[seatPlayerId] ?? room.seatSecrets?.[String(seatPlayerId)] ?? null)
      : null,
    revokedSessionTokens,
    reclaimed: revokedSessionTokens.length > 0,
  };
}

/**
 * Join as player or viewer.
 * Empty seat: free claim with room code only (+ new seatSecret issued).
 * Taken seat (still online): matching seatSecret required (device switch).
 * After a kick/leave the seat is empty — no seat code needed.
 */
export function joinRoom(room, { role, seatPlayerId, seatSecret } = {}) {
  if (role === ROLES.ADMIN) {
    return { ok: false, error: 'use-host-key' };
  }
  if (role !== ROLES.PLAYER && role !== ROLES.VIEWER) {
    return { ok: false, error: 'invalid-role' };
  }

  if (role === ROLES.PLAYER) {
    if (seatPlayerId == null || seatPlayerId === '') {
      return { ok: false, error: 'seat-required' };
    }
    const seat = room.state.players.find(p => String(p.id) === String(seatPlayerId));
    if (!seat) return { ok: false, error: 'unknown-seat' };

    const seatSecrets = { ...(room.seatSecrets || {}) };
    const previousToken = room.seatClaims?.[seat.id] ?? null;
    const existingSecret = seatSecrets[seat.id] ?? null;
    const reclaimed = previousToken != null;

    // Seat code only when someone is already sitting here (move to another device).
    if (reclaimed) {
      const provided = String(seatSecret || '').trim().toUpperCase();
      if (!existingSecret || !provided) {
        return { ok: false, error: 'seat-secret-required' };
      }
      if (provided !== String(existingSecret).toUpperCase()) {
        return { ok: false, error: 'bad-seat-secret' };
      }
    }

    const sessionToken = makeSessionToken();
    // Fresh claim after kick/leave gets a new secret; device-switch keeps the old one.
    const secret = reclaimed && existingSecret ? existingSecret : makeSeatSecret();
    seatSecrets[seat.id] = secret;

    const sessions = { ...(room.sessions || {}) };
    if (previousToken && sessions[previousToken]) {
      delete sessions[previousToken];
    }
    sessions[sessionToken] = { role: ROLES.PLAYER, seatPlayerId: seat.id };

    const next = touchRoomActivity({
      ...room,
      sessions,
      seatClaims: { ...(room.seatClaims || {}), [seat.id]: sessionToken },
      seatSecrets,
    });
    return {
      ok: true,
      room: next,
      sessionToken,
      role: ROLES.PLAYER,
      seatPlayerId: seat.id,
      seatSecret: secret,
      reclaimed,
      revokedSessionToken: previousToken,
    };
  }

  const sessionToken = makeSessionToken();
  const next = touchRoomActivity({
    ...room,
    sessions: {
      ...room.sessions,
      [sessionToken]: { role: ROLES.VIEWER, seatPlayerId: null },
    },
  });
  return {
    ok: true,
    room: next,
    sessionToken,
    role: ROLES.VIEWER,
    seatPlayerId: null,
    reclaimed: false,
    seatSecret: null,
  };
}

/**
 * Free a claimed seat (host can free any; player can free only their own).
 * Clears claim + seat secret so the next join needs only the room code.
 * Seat code is only for reclaiming an *active* seat from another device.
 */
export function releaseSeat(room, seatPlayerId, auth = {}) {
  let role = null;
  let sessionSeatId = null;
  if (auth.sessionToken && room.sessions?.[auth.sessionToken]) {
    role = room.sessions[auth.sessionToken].role;
    sessionSeatId = room.sessions[auth.sessionToken].seatPlayerId;
  } else if (auth.hostKey && auth.hostKey === room.hostKey) {
    role = ROLES.ADMIN;
  } else {
    return { ok: false, error: 'unauthorized' };
  }

  const seat = room.state.players.find(p => String(p.id) === String(seatPlayerId));
  if (!seat) return { ok: false, error: 'unknown-seat' };

  const isAdmin = role === ROLES.ADMIN;
  const isSelf = role === ROLES.PLAYER
    && sessionSeatId != null
    && String(sessionSeatId) === String(seat.id)
    && room.seatClaims?.[seat.id] === auth.sessionToken;

  if (!isAdmin && !isSelf) {
    return { ok: false, error: 'forbidden' };
  }

  const previousToken = room.seatClaims?.[seat.id] ?? null;
  const sessions = { ...(room.sessions || {}) };
  const dropOrClear = (token) => {
    if (!token || !sessions[token]) return;
    if (sessions[token].role === ROLES.ADMIN) {
      // Host stays host — only leave the player seat.
      sessions[token] = { ...sessions[token], seatPlayerId: null };
    } else {
      delete sessions[token];
    }
  };
  dropOrClear(previousToken);
  if (auth.sessionToken && auth.sessionToken !== previousToken) {
    dropOrClear(auth.sessionToken);
  }

  const seatClaims = { ...(room.seatClaims || {}) };
  delete seatClaims[seat.id];
  const seatSecrets = { ...(room.seatSecrets || {}) };
  delete seatSecrets[seat.id];

  const next = touchRoomActivity({
    ...room,
    sessions,
    seatClaims,
    seatSecrets,
  });
  return {
    ok: true,
    room: next,
    seatPlayerId: seat.id,
    revokedSessionToken: previousToken,
    released: true,
  };
}

/**
 * Host sits as a player without losing ADMIN role (host + player).
 */
export function hostClaimSeat(room, seatPlayerId, auth = {}) {
  if (!auth.hostKey || auth.hostKey !== room.hostKey) {
    return { ok: false, error: 'unauthorized' };
  }
  const adminToken = (
    auth.sessionToken
    && room.sessions?.[auth.sessionToken]?.role === ROLES.ADMIN
  )
    ? auth.sessionToken
    : adminSessionFromRoom(room);
  if (!adminToken || !room.sessions?.[adminToken]) {
    return { ok: false, error: 'no-admin-session' };
  }

  const seat = room.state.players.find((p) => String(p.id) === String(seatPlayerId));
  if (!seat) return { ok: false, error: 'unknown-seat' };

  const existingClaim = room.seatClaims?.[seat.id] ?? null;
  if (existingClaim && existingClaim !== adminToken) {
    return { ok: false, error: 'seat-taken' };
  }

  const sessions = { ...room.sessions };
  const seatClaims = { ...(room.seatClaims || {}) };
  const seatSecrets = { ...(room.seatSecrets || {}) };
  const prevSeat = sessions[adminToken].seatPlayerId;

  if (prevSeat != null && String(prevSeat) !== String(seat.id)) {
    if (seatClaims[prevSeat] === adminToken) delete seatClaims[prevSeat];
    delete seatSecrets[prevSeat];
  }

  seatClaims[seat.id] = adminToken;
  if (!seatSecrets[seat.id]) seatSecrets[seat.id] = makeSeatSecret();
  sessions[adminToken] = {
    ...sessions[adminToken],
    role: ROLES.ADMIN,
    seatPlayerId: seat.id,
  };

  const next = touchRoomActivity({
    ...room,
    sessions,
    seatClaims,
    seatSecrets,
  });
  return {
    ok: true,
    room: next,
    seatPlayerId: seat.id,
    seatSecret: seatSecrets[seat.id],
    sessionToken: adminToken,
    role: ROLES.ADMIN,
  };
}

/**
 * Apply one client action to a room after role checks.
 */
export function applyRoomAction(room, action, auth = {}) {
  if (!action || typeof action !== 'object' || typeof action.type !== 'string') {
    return { ok: false, error: 'invalid-action' };
  }
  if (LOCAL_ONLY_ACTIONS.has(action.type)) {
    return { ok: false, error: 'local-only-action' };
  }

  let role = null;
  let seatPlayerId = null;

  if (auth.sessionToken && room.sessions?.[auth.sessionToken]) {
    role = room.sessions[auth.sessionToken].role;
    seatPlayerId = room.sessions[auth.sessionToken].seatPlayerId;
  } else if (auth.hostKey && auth.hostKey === room.hostKey) {
    role = ROLES.ADMIN;
  } else {
    return { ok: false, error: 'unauthorized' };
  }

  const gate = authorizeAction({ role, seatPlayerId, action, state: room.state });
  if (!gate.ok) return gate;

  // Host global undo: restore previous snapshot (works for pass, strategy play, etc.).
  if (action.type === 'UNDO_LAST') {
    const { stack, state: prevState } = popUndoSnapshot(room.undoStack);
    if (!prevState) {
      return {
        ok: true,
        room: touchRoomActivity(room),
        action,
        noop: true,
        canUndo: false,
      };
    }
    const nextRoom = touchRoomActivity({
      ...room,
      seq: room.seq + 1,
      state: prevState,
      undoStack: stack,
    });
    return {
      ok: true,
      room: nextRoom,
      action,
      noop: false,
      canUndo: undoStackDepth(stack) > 0,
    };
  }

  const CLOCK_ACTIONS = new Set([
    'START_ROUND',
    'NEXT_TURN',
    'PASS_TURN',
    'ELIMINATE_PLAYER',
    'END_ROUND',
    'CONFIRM_STATUS_PHASE',
    'FINISH_AGENDA_PHASE',
  ]);
  const stamped = CLOCK_ACTIONS.has(action.type)
    ? { ...action, at: Date.now() }
    : action;

  const nextState = reduceGame(room.state, stamped);
  if (nextState === room.state) {
    return {
      ok: true,
      room: touchRoomActivity(room),
      action: stamped,
      noop: true,
      canUndo: undoStackDepth(room.undoStack) > 0,
    };
  }

  const undoStack = stamped.type === 'RESET_GAME'
    ? []
    : pushUndoSnapshot(room.undoStack, room.state);

  let nextRoom = touchRoomActivity({
    ...room,
    seq: room.seq + 1,
    state: nextState,
    undoStack,
  });

  // Ending the party: wipe seats so every guest must return to the hub.
  if (stamped.type === 'RESET_GAME') {
    const sessions = {};
    for (const [token, session] of Object.entries(room.sessions || {})) {
      if (session?.role === ROLES.ADMIN) sessions[token] = session;
    }
    nextRoom = touchRoomActivity({
      ...nextRoom,
      sessions,
      seatClaims: {},
      seatSecrets: {},
      undoStack: [],
      partyEnded: true,
      hostOnline: false,
    }, { ended: true });
    return {
      ok: true,
      room: nextRoom,
      action: stamped,
      noop: false,
      roomEnded: true,
      canUndo: false,
    };
  }

  // Host deleted a seat: drop that player's session/claim so they leave the lobby.
  if (stamped.type === 'REMOVE_PLAYER') {
    let claimKey = null;
    let claimToken = null;
    for (const [key, token] of Object.entries(room.seatClaims || {})) {
      if (String(key) === String(stamped.playerId)) {
        claimKey = key;
        claimToken = token;
        break;
      }
    }

    const sessions = { ...(nextRoom.sessions || {}) };
    if (claimToken && sessions[claimToken]) {
      delete sessions[claimToken];
    }
    const seatClaims = { ...(nextRoom.seatClaims || {}) };
    const seatSecrets = { ...(nextRoom.seatSecrets || {}) };
    if (claimKey != null) {
      delete seatClaims[claimKey];
      delete seatSecrets[claimKey];
    }

    nextRoom = touchRoomActivity({
      ...nextRoom,
      sessions,
      seatClaims,
      seatSecrets,
    });

    return {
      ok: true,
      room: nextRoom,
      action: stamped,
      noop: false,
      seatRemoved: true,
      seatPlayerId: stamped.playerId,
      revokedSessionToken: claimToken,
      canUndo: undoStackDepth(undoStack) > 0,
    };
  }

  return {
    ok: true,
    room: nextRoom,
    action: stamped,
    noop: false,
    roomEnded: false,
    canUndo: undoStackDepth(undoStack) > 0,
  };
}

/**
 * Public room snapshot. Pass session (or sessionToken string) to redact foreign secrets.
 * @param {object} room
 * @param {{ role?: string, seatPlayerId?: * }|string|null} [sessionOrToken]
 */
export function publicRoomView(room, sessionOrToken = null) {
  const claimedSeats = Object.keys(room.seatClaims || {}).map((id) => {
    const asNum = Number(id);
    return Number.isNaN(asNum) ? id : asNum;
  });
  const securedSeats = Object.keys(room.seatSecrets || {}).map((id) => {
    const asNum = Number(id);
    return Number.isNaN(asNum) ? id : asNum;
  });

  const milty = room.milty?.draftId
    ? {
      draftId: room.milty.draftId,
      status: room.milty.status || 'drafting',
    }
    : null;

  let phase = 'setup';
  if (room.state?.isGameActive) phase = 'game';
  else if (milty?.status === 'drafting') phase = 'milty';
  else if (room.state?.fallDraft?.phase && room.state.fallDraft.phase !== 'table') {
    phase = 'twilight-fall';
  }

  let session = null;
  if (typeof sessionOrToken === 'string') {
    session = sessionAuthFromRoom(room, sessionOrToken);
  } else if (sessionOrToken && typeof sessionOrToken === 'object') {
    session = sessionOrToken;
  }

  return {
    roomId: room.roomId,
    seq: room.seq,
    state: redactStateForSession(room.state, session),
    updatedAt: room.updatedAt,
    createdAt: room.createdAt || null,
    lastActivityAt: room.lastActivityAt || null,
    expiresAt: room.expiresAt || null,
    hostOnline: room.hostOnline !== false,
    partyEnded: !!room.partyEnded,
    claimedSeats,
    securedSeats,
    canUndo: undoStackDepth(room.undoStack) > 0,
    hubListed: room.hubListed !== false && milty?.status !== 'drafting',
    milty,
    phase,
  };
}

/**
 * True when the party should not appear in hub «Активные партии»:
 * - host ended (RESET_GAME / partyEnded)
 * - inactive lobby without online host (legacy ghosts / soft-offline lobby)
 * - short ended-TTL leftover card
 * Active games with hostOnline === false stay recoverable (not ended);
 * hubRoomCard hides them separately.
 * @param {object|null} cardOrRoom
 */
export function isHubPartyEnded(cardOrRoom) {
  if (!cardOrRoom) return false;
  if (cardOrRoom.partyEnded) return true;
  const active = !!(cardOrRoom.isGameActive || cardOrRoom.state?.isGameActive);
  // Soft host offline: mid-game party is still recoverable.
  if (cardOrRoom.hostOnline === false) return !active;
  if (active) return false;
  // Inactive rooms require an explicitly online host. Drops old hub cards
  // that never had hostOnline (e.g. abandoned 6CXL2Y-style leftovers).
  if (cardOrRoom.hostOnline !== true) return true;
  const exp = cardOrRoom.expiresAt ? Date.parse(cardOrRoom.expiresAt) : NaN;
  const act = Date.parse(cardOrRoom.lastActivityAt || cardOrRoom.updatedAt || 0);
  if (!Number.isFinite(exp) || !Number.isFinite(act)) return false;
  const ttl = exp - act;
  return ttl > 0 && ttl <= ROOM_ENDED_TTL_MS + 60_000;
}

/**
 * Compact public card for hub "Активные партии" (no secrets / full undo stack).
 * @param {object} room
 */
export function hubRoomCard(room) {
  if (!room?.roomId) return null;
  // Soft host offline: keep DO state, but hide from hub until host returns.
  if (room.hostOnline === false) return null;
  if (isHubPartyEnded(room)) return null;
  // Hide from hub while Milty draft is in progress (join by code only).
  if (room.hubListed === false || room.milty?.status === 'drafting') return null;
  const view = publicRoomView(room);
  const state = view.state;
  const players = (state?.players || []).filter((p) => !p?.eliminated);
  const claimed = view.claimedSeats || [];
  const active = !!state?.isGameActive;
  const roundStartedAt = Number(state?.round?.roundStartedAt);
  const createdMs = view.createdAt ? Date.parse(view.createdAt) : NaN;
  const startedAt = Number.isFinite(roundStartedAt)
    ? roundStartedAt
    : (Number.isFinite(createdMs) ? createdMs : null);
  const round = Number(state?.meta?.roundNumber ?? state?.roundNumber);

  return {
    roomId: view.roomId,
    createdAt: view.createdAt,
    lastActivityAt: view.lastActivityAt,
    updatedAt: view.updatedAt,
    expiresAt: view.expiresAt,
    isGameActive: active,
    partyEnded: false,
    hostOnline: room.hostOnline === true,
    roundNumber: Number.isFinite(round) && round > 0 ? round : null,
    roundStartedAt: startedAt,
    playersTotal: Math.max(players.length, 1),
    claimedCount: claimed.length,
    thumbUrl: '/hub/cosmos.jpg',
  };
}

import {
  applyPick,
  claimPlayer,
  createDraftDocument,
  publicDraftView,
  regenerateDraftParts,
  unclaimPlayer,
  undoLastPick,
} from '../../src/milty/draftEngine.js';
import { buildAdminMiltySnapshot } from './adminMiltySnapshot.js';
import { publishMiltyArchive } from './miltyArchive.js';
import { randomRoomId } from '../cryptoCodes.js';

const drafts = new Map();
const listeners = new Map();
const TTL_MS = 48 * 60 * 60 * 1000;

function notify(id, payload) {
  const set = listeners.get(id);
  if (!set) return;
  for (const cb of set) {
    try {
      cb(payload);
    } catch (err) {
      console.error('[memoryMilty] listener', err);
    }
  }
}

function get(id) {
  return drafts.get(String(id || '').toUpperCase()) || null;
}

function put(draft) {
  draft.lastActivityAt = Date.now();
  drafts.set(String(draft.id).toUpperCase(), draft);
  publishMiltyArchive(null, publicDraftView(draft)).catch((err) => {
    console.error('[milty-archive]', err);
  });
}

export function memoryMiltyCreate(settings) {
  const draft = createDraftDocument(settings || {});
  draft.id = randomRoomId();
  put(draft);
  return {
    ok: true,
    id: draft.id,
    adminSecret: draft.adminSecret,
    draft: publicDraftView(draft, { adminSecret: draft.adminSecret }),
  };
}

export function memoryMiltyGet(id, auth = {}) {
  const draft = get(id);
  if (!draft) return { ok: false, error: 'not-found' };
  return { ok: true, draft: publicDraftView(draft, auth) };
}

export function memoryMiltyClaim(id, body) {
  const draft = get(id);
  if (!draft) return { ok: false, error: 'not-found' };
  const result = claimPlayer(draft, body);
  if (!result.ok) return result;
  put(draft);
  const view = publicDraftView(draft, {
    playerId: result.playerId,
    playerSecret: result.secret,
  });
  notify(draft.id, { type: 'state', draft: publicDraftView(draft) });
  return { ok: true, playerId: result.playerId, secret: result.secret, draft: view };
}

export function memoryMiltyUnclaim(id, body) {
  const draft = get(id);
  if (!draft) return { ok: false, error: 'not-found' };
  const result = unclaimPlayer(draft, body || {});
  if (!result.ok) return result;
  put(draft);
  notify(draft.id, { type: 'state', draft: publicDraftView(draft) });
  return {
    ok: true,
    playerId: result.playerId,
    draft: publicDraftView(draft, {
      playerId: body?.playerId,
      playerSecret: body?.secret,
      adminSecret: body?.adminSecret,
    }),
  };
}

export function memoryMiltyPick(id, body) {
  const draft = get(id);
  if (!draft) return { ok: false, error: 'not-found' };
  const result = applyPick(draft, body);
  if (!result.ok) return result;
  put(draft);
  notify(draft.id, { type: 'state', draft: publicDraftView(draft) });
  return {
    ok: true,
    draft: publicDraftView(draft, {
      playerId: body.playerId,
      playerSecret: body.secret,
      adminSecret: body.adminSecret,
    }),
  };
}

export function memoryMiltyUndo(id, body) {
  const draft = get(id);
  if (!draft) return { ok: false, error: 'not-found' };
  const result = undoLastPick(draft, body);
  if (!result.ok) return result;
  put(draft);
  notify(draft.id, { type: 'state', draft: publicDraftView(draft) });
  return {
    ok: true,
    draft: publicDraftView(draft, { adminSecret: body.adminSecret }),
  };
}

export function memoryMiltyRegen(id, body) {
  const draft = get(id);
  if (!draft) return { ok: false, error: 'not-found' };
  const parts = body?.parts ?? body?.part;
  const result = regenerateDraftParts(draft, parts, { adminSecret: body?.adminSecret });
  if (!result.ok) return result;
  put(draft);
  notify(draft.id, { type: 'state', draft: publicDraftView(draft) });
  return {
    ok: true,
    draft: publicDraftView(draft, { adminSecret: body.adminSecret }),
    parts: result.parts,
  };
}

export function memoryMiltyDrop(id) {
  drafts.delete(String(id || '').toUpperCase());
}

/** Full live draft host secret (memory backend). */
export function memoryMiltyHostSecret(id) {
  const draft = get(id);
  if (!draft?.adminSecret) return null;
  return {
    id: draft.id,
    adminSecret: draft.adminSecret,
    done: !!draft.done,
  };
}

/** Live admin snapshot (memory backend). */
export function memoryMiltyAdminSnapshot(id) {
  const draft = get(id);
  if (!draft?.id) return null;
  const last = Number(draft.lastActivityAt) || Number(draft.createdAt) || Date.now();
  return buildAdminMiltySnapshot(draft, {
    sseCount: listeners.get(String(draft.id).toUpperCase())?.size || 0,
    expiresAtMs: last + TTL_MS,
    lastActivityAtMs: last,
  });
}

/** All live milty ids currently in memory. */
export function memoryMiltyListIds() {
  return [...drafts.keys()];
}

export function memoryMiltySubscribe(id, cb) {
  const key = String(id || '').toUpperCase();
  if (!listeners.has(key)) listeners.set(key, new Set());
  listeners.get(key).add(cb);
  return () => {
    listeners.get(key)?.delete(cb);
  };
}

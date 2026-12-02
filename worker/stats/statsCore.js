/** Shared stats/saves helpers (DO SQL + Vite memory). */

export const DEFAULT_SAVE_TTL_MS = 14 * 24 * 60 * 60 * 1000; // 14d
export const DEFAULT_STATS_LIMIT = 100;
export const MAX_STATS_LIMIT = 500;
export const STATS_SCHEMA_V = 2;

export function resolveSaveTtlMs(env) {
  const raw = Number(env?.SAVE_TTL_MS ?? env?.STATS_SAVE_TTL_MS);
  if (Number.isFinite(raw) && raw >= 60_000 && raw <= 365 * 24 * 60 * 60 * 1000) {
    return Math.floor(raw);
  }
  return DEFAULT_SAVE_TTL_MS;
}

export function clampStatsLimit(raw, fallback = DEFAULT_STATS_LIMIT) {
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 1) return fallback;
  return Math.min(MAX_STATS_LIMIT, Math.floor(n));
}

export function sortAtFromRecord(record) {
  const saved = Date.parse(record?.savedAt || 0);
  if (Number.isFinite(saved) && saved > 0) return saved;
  const idNum = Number(record?.id);
  if (Number.isFinite(idNum) && idNum > 0) return idNum;
  return Date.now();
}

export function recordId(record) {
  if (record?.id == null || record.id === '') return '';
  return String(record.id);
}

/** Cursor: base64url(`${sortAt}\n${id}`) */
export function encodeStatsCursor(sortAt, id) {
  const raw = `${Number(sortAt) || 0}\n${String(id || '')}`;
  const b64 = btoa(unescape(encodeURIComponent(raw)));
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function decodeStatsCursor(cursor) {
  if (!cursor) return null;
  try {
    const pad = cursor.length % 4 === 0 ? '' : '='.repeat(4 - (cursor.length % 4));
    const b64 = String(cursor).replace(/-/g, '+').replace(/_/g, '/') + pad;
    const raw = decodeURIComponent(escape(atob(b64)));
    const nl = raw.indexOf('\n');
    if (nl < 0) return null;
    const sortAt = Number(raw.slice(0, nl));
    const id = raw.slice(nl + 1);
    if (!Number.isFinite(sortAt) || !id) return null;
    return { sortAt, id };
  } catch {
    return null;
  }
}

export function normalizeMeta(raw) {
  return {
    importedFromJsonbin: !!raw?.importedFromJsonbin,
    importAttemptedAt: Number(raw?.importAttemptedAt) || 0,
  };
}

/**
 * In-memory company store shaped like SQL tables.
 * @returns {{
 *   games: Map<string, { id: string, sortAt: number, record: object }>,
 *   saves: Map<string, { code: string, createdAt: number, expiresAt: number, state: object }>,
 *   meta: ReturnType<typeof normalizeMeta>,
 * }}
 */
export function createMemoryStatsState() {
  return {
    games: new Map(),
    saves: new Map(),
    meta: normalizeMeta(null),
  };
}

export function memoryUpsertGame(state, record) {
  const id = recordId(record);
  if (!id) return false;
  const sortAt = sortAtFromRecord(record);
  state.games.set(id, { id, sortAt, record });
  return true;
}

export function memoryDeleteGame(state, gameId) {
  const raw = String(gameId ?? '');
  if (state.games.delete(raw)) return true;
  const n = Number(raw);
  if (Number.isFinite(n)) {
    for (const [id, row] of state.games) {
      if (row.record?.id === n) {
        state.games.delete(id);
        return true;
      }
    }
  }
  return false;
}

export function memoryClearGames(state) {
  state.games.clear();
}

export function memoryPutSave(state, code, snap, { now = Date.now(), ttlMs = DEFAULT_SAVE_TTL_MS } = {}) {
  const key = String(code || '').trim();
  if (!key || snap == null) return null;
  const createdAt = now;
  const expiresAt = now + ttlMs;
  state.saves.set(key, { code: key, createdAt, expiresAt, state: snap });
  return { code: key, expiresAt };
}

export function memoryGetSave(state, code, { now = Date.now() } = {}) {
  const key = String(code || '').trim();
  const row = state.saves.get(key);
  if (!row) return null;
  if (row.expiresAt < now) {
    state.saves.delete(key);
    return null;
  }
  return row.state;
}

export function memoryPruneExpiredSaves(state, now = Date.now()) {
  let removed = 0;
  for (const [code, row] of state.saves) {
    if (row.expiresAt < now) {
      state.saves.delete(code);
      removed += 1;
    }
  }
  return removed;
}

/**
 * List games newest-first with keyset pagination.
 * @returns {{ history: object[], nextCursor: string|null, total: number }}
 */
export function memoryListGames(state, { limit = DEFAULT_STATS_LIMIT, cursor = null } = {}) {
  const lim = clampStatsLimit(limit);
  const decoded = decodeStatsCursor(cursor);
  const rows = [...state.games.values()].sort((a, b) => {
    if (b.sortAt !== a.sortAt) return b.sortAt - a.sortAt;
    return b.id < a.id ? -1 : b.id > a.id ? 1 : 0;
  });
  const total = rows.length;
  let start = 0;
  if (decoded) {
    start = rows.findIndex(
      (r) => r.sortAt < decoded.sortAt
        || (r.sortAt === decoded.sortAt && r.id < decoded.id),
    );
    if (start < 0) start = rows.length;
  }
  const slice = rows.slice(start, start + lim);
  const history = slice.map((r) => r.record);
  const last = slice[slice.length - 1];
  const hasMore = start + slice.length < rows.length;
  const nextCursor = hasMore && last
    ? encodeStatsCursor(last.sortAt, last.id)
    : null;
  return { history, nextCursor, total };
}

export function memoryMergeImport(state, importedHistory, importedSaves, { now = Date.now(), ttlMs = DEFAULT_SAVE_TTL_MS } = {}) {
  for (const g of importedHistory || []) {
    const id = recordId(g);
    if (!id) continue;
    if (!state.games.has(id)) memoryUpsertGame(state, g);
  }
  for (const [code, snap] of Object.entries(importedSaves || {})) {
    if (!state.saves.has(code)) {
      memoryPutSave(state, code, snap, { now, ttlMs });
    }
  }
  state.meta = {
    ...state.meta,
    importedFromJsonbin: true,
    importAttemptedAt: now,
  };
}

/** Legacy blob shape (migration / old callers). */
export function normalizeStoredBin(raw) {
  const history = Array.isArray(raw?.history) ? raw.history.slice() : [];
  const saves = raw?.saves && typeof raw.saves === 'object' && !Array.isArray(raw.saves)
    ? { ...raw.saves }
    : {};
  return { history, saves, meta: normalizeMeta(raw?.meta) };
}

export function memoryFromLegacyBin(bin) {
  const state = createMemoryStatsState();
  state.meta = normalizeMeta(bin?.meta);
  for (const g of bin?.history || []) memoryUpsertGame(state, g);
  const now = Date.now();
  for (const [code, snap] of Object.entries(bin?.saves || {})) {
    memoryPutSave(state, code, snap, { now });
  }
  return state;
}

export function memoryToLegacyBin(state) {
  const { history } = memoryListGames(state, { limit: MAX_STATS_LIMIT });
  // If more than max, still dump all for rare bootstrap paths
  const all = [...state.games.values()]
    .sort((a, b) => (b.sortAt - a.sortAt) || (b.id < a.id ? -1 : 1))
    .map((r) => r.record);
  const saves = {};
  const now = Date.now();
  for (const [code, row] of state.saves) {
    if (row.expiresAt >= now) saves[code] = row.state;
  }
  return { history: all, saves, meta: { ...state.meta } };
}

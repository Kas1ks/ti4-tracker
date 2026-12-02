import { normalizeStoredBin } from './StatsStore.js';
import {
  createMemoryStatsState,
  memoryClearGames,
  memoryDeleteGame,
  memoryFromLegacyBin,
  memoryGetSave,
  memoryListGames,
  memoryMergeImport,
  memoryPruneExpiredSaves,
  memoryPutSave,
  memoryToLegacyBin,
  memoryUpsertGame,
  normalizeMeta,
  resolveSaveTtlMs,
  DEFAULT_STATS_LIMIT,
} from './statsCore.js';
import {
  fetchJsonBinBin,
  isJsonBinConfigured,
} from '../jsonbin.js';

const IMPORT_RETRY_MS = 5 * 60 * 1000;

/** In-memory fallback for Vite middleware (no DO binding). */
let memoryState = createMemoryStatsState();
let memoryChain = Promise.resolve();

export function hasStatsStore(env) {
  return Boolean(env?.STATS_STORE);
}

function statsStub(env) {
  const id = env.STATS_STORE.idFromName('company');
  return env.STATS_STORE.get(id);
}

async function doFetch(env, path, init) {
  const stub = statsStub(env);
  return stub.fetch(new Request(`https://stats-store${path}`, init));
}

async function mutateDo(env, body) {
  const res = await doFetch(env, '/mutate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    let msg = `stats-do-mutate-${res.status}`;
    try {
      const data = await res.json();
      if (data?.error) msg = String(data.error);
    } catch {
      /* ignore */
    }
    const err = new Error(msg);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

/**
 * Cloud stats: Durable Object in production; in-memory fallback for Vite/local.
 * JSONBin is optional (bootstrap only).
 */
export function isCloudStatsConfigured(env) {
  if (hasStatsStore(env)) return true;
  return env?.DEV === 'true' || env?.ALLOW_VITE_SECRET_FALLBACK === '1';
}

async function memoryRun(fn) {
  const run = memoryChain.then(async () => fn(memoryState));
  memoryChain = run.then(() => undefined, () => undefined);
  return run;
}

async function readDoMeta(env) {
  const res = await doFetch(env, '/meta', { method: 'GET' });
  if (!res.ok) throw new Error(`stats-do-meta-${res.status}`);
  const data = await res.json();
  return normalizeMeta(data?.meta);
}

async function maybeBootstrapFromJsonbin(env) {
  if (hasStatsStore(env)) {
    const meta = await readDoMeta(env);
    if (meta.importedFromJsonbin) return;
    if (!isJsonBinConfigured(env)) return;
    const attemptedAt = Number(meta.importAttemptedAt) || 0;
    if (attemptedAt && Date.now() - attemptedAt < IMPORT_RETRY_MS) return;
    try {
      const remote = await fetchJsonBinBin(env);
      await mutateDo(env, {
        op: 'mergeImport',
        history: remote.history,
        saves: remote.saves,
      });
    } catch (err) {
      console.error('[statsBin] jsonbin bootstrap failed', err);
      try {
        await mutateDo(env, { op: 'markImportAttempt' });
      } catch {
        /* ignore */
      }
    }
    return;
  }

  const meta = memoryState.meta;
  if (meta?.importedFromJsonbin) return;
  if (!isJsonBinConfigured(env)) return;
  const attemptedAt = Number(meta?.importAttemptedAt) || 0;
  if (attemptedAt && Date.now() - attemptedAt < IMPORT_RETRY_MS) return;

  try {
    const remote = await fetchJsonBinBin(env);
    await memoryRun((state) => {
      memoryMergeImport(state, remote.history, remote.saves, {
        ttlMs: resolveSaveTtlMs(env),
      });
    });
  } catch (err) {
    console.error('[statsBin] jsonbin bootstrap failed', err);
    await memoryRun((state) => {
      state.meta = normalizeMeta({
        ...state.meta,
        importAttemptedAt: Date.now(),
      });
    });
  }
}

/** @deprecated Prefer listCloudHistory / getCloudSave — full dump. */
export async function getCloudBin(env) {
  await maybeBootstrapFromJsonbin(env);
  if (hasStatsStore(env)) {
    const res = await doFetch(env, '/bin', { method: 'GET' });
    if (!res.ok) throw new Error(`stats-do-get-${res.status}`);
    return normalizeStoredBin(await res.json());
  }
  return memoryRun((state) => {
    memoryPruneExpiredSaves(state);
    return memoryToLegacyBin(state);
  });
}

/**
 * Paginated company game history (newest first).
 * @returns {Promise<{ history: object[], nextCursor: string|null, total: number }>}
 */
export async function listCloudHistory(env, { limit = DEFAULT_STATS_LIMIT, cursor = null } = {}) {
  await maybeBootstrapFromJsonbin(env);
  if (hasStatsStore(env)) {
    const qs = new URLSearchParams();
    if (limit != null) qs.set('limit', String(limit));
    if (cursor) qs.set('cursor', String(cursor));
    const res = await doFetch(env, `/games?${qs}`, { method: 'GET' });
    if (!res.ok) throw new Error(`stats-do-games-${res.status}`);
    const data = await res.json();
    return {
      history: Array.isArray(data?.history) ? data.history : [],
      nextCursor: data?.nextCursor || null,
      total: Number(data?.total) || 0,
    };
  }
  return memoryRun((state) => {
    memoryPruneExpiredSaves(state);
    return memoryListGames(state, { limit, cursor });
  });
}

export async function getCloudSave(env, code) {
  await maybeBootstrapFromJsonbin(env);
  if (hasStatsStore(env)) {
    const res = await doFetch(env, `/saves/${encodeURIComponent(code)}`, { method: 'GET' });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`stats-do-save-${res.status}`);
    const data = await res.json();
    return data?.state ?? null;
  }
  return memoryRun((state) => memoryGetSave(state, code));
}

export async function appendGameRecord(env, record) {
  if (hasStatsStore(env)) {
    await mutateDo(env, { op: 'unshiftHistory', record });
    return;
  }
  await memoryRun((state) => {
    memoryUpsertGame(state, record);
  });
}

export async function putCloudSave(env, code, state) {
  if (hasStatsStore(env)) {
    const data = await mutateDo(env, { op: 'putSave', code, state });
    return {
      code: data?.code || code,
      expiresAt: data?.expiresAt || null,
    };
  }
  return memoryRun((mem) => memoryPutSave(mem, code, state, {
    ttlMs: resolveSaveTtlMs(env),
  }));
}

export async function clearCloudHistory(env) {
  if (hasStatsStore(env)) {
    await mutateDo(env, { op: 'clearHistory' });
    return;
  }
  await memoryRun((state) => {
    memoryClearGames(state);
  });
}

export async function deleteCloudHistoryId(env, gameId) {
  if (hasStatsStore(env)) {
    await mutateDo(env, { op: 'deleteHistoryId', gameId: String(gameId) });
    return true;
  }
  return memoryRun((state) => memoryDeleteGame(state, gameId));
}

/**
 * @deprecated Prefer named helpers.
 */
export function withCloudBinLock(env, mutator) {
  if (hasStatsStore(env)) {
    return (async () => {
      const bin = await getCloudBin(env);
      const history = bin.history.slice();
      const saves = { ...bin.saves };
      const result = await mutator({ history, saves });
      await mutateDo(env, {
        op: 'replace',
        history,
        saves,
        meta: bin.meta,
      });
      return result;
    })();
  }
  return memoryRun(async (state) => {
    const legacy = memoryToLegacyBin(state);
    const history = legacy.history.slice();
    const saves = { ...legacy.saves };
    const result = await mutator({ history, saves });
    const next = memoryFromLegacyBin({
      history,
      saves,
      meta: state.meta,
    });
    memoryState = next;
    return result;
  });
}

/** Test helper: reset memory store. */
export function resetMemoryStatsBin() {
  memoryState = createMemoryStatsState();
}

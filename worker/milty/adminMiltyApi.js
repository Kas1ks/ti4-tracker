import { adminPinMatches } from '../jsonbin.js';
import { clientKey } from '../secureCompare.js';
import { consumeRateLimitEnv } from '../rateLimit/RateLimitGate.js';
import { buildAdminMiltySnapshot } from './adminMiltySnapshot.js';
import { deleteMiltyArchive, listMiltyArchive } from './miltyArchive.js';
import {
  memoryMiltyAdminSnapshot,
  memoryMiltyDrop,
  memoryMiltyHostSecret,
  memoryMiltyListIds,
} from './memoryMilty.js';

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

function rateLimitResponse(hit) {
  return json(
    { error: 'rate-limited', retryAfterMs: hit.retryAfterMs },
    429,
  );
}

async function readJsonBody(request) {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

function hasDo(env) {
  return Boolean(env?.MILTY_DRAFTS);
}

async function purgeLiveDraft(env, id) {
  const key = String(id || '').toUpperCase();
  if (!key) return;
  if (hasDo(env)) {
    const stub = env.MILTY_DRAFTS.get(env.MILTY_DRAFTS.idFromName(key));
    await stub.fetch(new Request(`https://milty.internal/${key}/purge`, { method: 'POST' }));
    return;
  }
  memoryMiltyDrop(key);
}

async function liveHostSecret(env, id) {
  const key = String(id || '').toUpperCase();
  if (!key) return null;
  if (hasDo(env)) {
    const stub = env.MILTY_DRAFTS.get(env.MILTY_DRAFTS.idFromName(key));
    const res = await stub.fetch(new Request(`https://milty.internal/${key}/host-secret`, {
      method: 'GET',
    }));
    if (res.status === 404) return null;
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.adminSecret) return null;
    return {
      id: data.id || key,
      adminSecret: data.adminSecret,
      done: !!data.done,
    };
  }
  return memoryMiltyHostSecret(key);
}

async function fetchDoJson(stub, id, path) {
  const res = await stub.fetch(new Request(`https://milty.internal/${id}${path}`, {
    method: 'GET',
  }));
  const data = await res.json().catch(() => ({}));
  return { res, data };
}

/**
 * Live admin card for a milty draft.
 * Prefer /admin-snapshot (SSE/TTL). Fall back to /snapshot so older DO code
 * or a missed deploy does not mark a live draft as expired.
 */
async function fetchLiveAdminSnapshot(env, id) {
  const key = String(id || '').toUpperCase();
  if (!key) return null;
  if (hasDo(env)) {
    const stub = env.MILTY_DRAFTS.get(env.MILTY_DRAFTS.idFromName(key));

    const rich = await fetchDoJson(stub, key, '/admin-snapshot');
    if (rich.res.ok && rich.data?.draft) return rich.data.draft;

    const plain = await fetchDoJson(stub, key, '/snapshot');
    if (plain.res.status === 404) return null;
    if (!plain.res.ok || !plain.data?.draft) return null;
    return buildAdminMiltySnapshot(plain.data.draft, {
      sseCount: 0,
      expiresAtMs: null,
      lastActivityAtMs: plain.data.draft.createdAt || Date.now(),
    });
  }
  return memoryMiltyAdminSnapshot(key);
}

/** Archive row shown in Active when the DO is briefly unreachable. */
function activeFromArchiveRow(row) {
  const id = String(row.id || '').toUpperCase();
  const names = Array.isArray(row.playerNames) ? row.playerNames : [];
  return {
    id,
    live: false,
    liveUnreachable: true,
    done: false,
    gameName: row.gameName || '',
    playerNames: names,
    createdAt: null,
    lastActivityAt: typeof row.updatedAt === 'number'
      ? new Date(row.updatedAt).toISOString()
      : null,
    expiresAt: null,
    startedAt: row.startedAt ?? row.updatedAt ?? null,
    updatedAt: row.updatedAt ?? Date.now(),
    playersTotal: row.playersTotal ?? names.length,
    claimedCount: row.claimedCount ?? 0,
    sseCount: 0,
    seats: names.map((name, i) => ({
      id: `name-${i}`,
      name,
      claimed: false,
      faction: null,
      slice: null,
      position: null,
    })),
    progress: { done: false, pickDone: 0, pickTotal: 0, currentPlayerId: null, currentPlayerName: null },
    health: {
      seq: 0,
      idleSec: null,
      uptimeSec: null,
      expiresInSec: null,
      warnings: ['unreachable'],
      loadHint: { sseCount: 0, uptimeSec: null, idleSec: null },
    },
    events: [],
    attention: 'problem',
  };
}

function activityMs(row) {
  if (typeof row?.updatedAt === 'number') return row.updatedAt;
  if (row?.lastActivityAt) return Date.parse(row.lastActivityAt) || 0;
  return 0;
}

/**
 * Admin milty — active live snapshots + archive (ADMIN_PIN).
 * POST /api/admin/milty
 * POST /api/admin/milty/:id/host
 * POST /api/admin/milty/:id/delete
 */
export async function handleAdminMiltyApi(request, env) {
  const url = new URL(request.url);
  let { pathname } = url;
  if (pathname.length > 1 && pathname.endsWith('/')) {
    pathname = pathname.slice(0, -1);
  }
  const method = request.method.toUpperCase();
  if (method !== 'POST') {
    return json({ error: 'method-not-allowed' }, 405);
  }

  const body = await readJsonBody(request);
  const pin = body?.pin != null ? String(body.pin) : '';
  const ip = clientKey(request);
  if (!adminPinMatches(env, pin)) {
    const authHit = await consumeRateLimitEnv(env, `admin-auth:${ip}`, {
      limit: 15,
      windowMs: 60_000,
      failClosed: true,
    });
    if (!authHit.ok) return rateLimitResponse(authHit);
    return json({ error: 'unauthorized' }, 401);
  }

  const deleteMatch = pathname.match(/^\/api\/admin\/milty\/([^/]+)\/delete$/);
  const hostMatch = pathname.match(/^\/api\/admin\/milty\/([^/]+)\/host$/);
  const isMutate = !!(deleteMatch || hostMatch);
  const softHit = await consumeRateLimitEnv(
    env,
    `${isMutate ? 'admin-action' : 'admin-poll'}:${ip}`,
    {
      limit: isMutate ? 60 : 180,
      windowMs: 60_000,
      failClosed: false,
    },
  );
  if (!softHit.ok) return rateLimitResponse(softHit);

  if (hostMatch) {
    const id = decodeURIComponent(hostMatch[1]).trim().toUpperCase();
    if (!id) return json({ error: 'missing-id' }, 400);
    try {
      const host = await liveHostSecret(env, id);
      if (!host?.adminSecret) {
        return json({ error: 'live-not-found' }, 404);
      }
      return json({
        ok: true,
        id: host.id,
        adminSecret: host.adminSecret,
        done: !!host.done,
        path: `/milty/${encodeURIComponent(host.id)}?admin=${encodeURIComponent(host.adminSecret)}`,
      });
    } catch (err) {
      console.error('[admin-milty-host]', err);
      return json({ error: 'host-failed' }, 500);
    }
  }

  if (deleteMatch) {
    const id = decodeURIComponent(deleteMatch[1]).trim().toUpperCase();
    if (!id) return json({ error: 'missing-id' }, 400);
    try {
      await purgeLiveDraft(env, id);
      const removed = await deleteMiltyArchive(env, id);
      if (!removed) return json({ error: 'not-found' }, 404);
      return json({ ok: true, id });
    } catch (err) {
      console.error('[admin-milty-delete]', err);
      return json({ error: 'delete-failed' }, 500);
    }
  }

  if (pathname === '/api/admin/milty') {
    try {
      const listed = await listMiltyArchive(env);
      const archive = [];
      const active = [];
      const seen = new Set();

      await Promise.all(listed.map(async (row) => {
        const id = String(row.id || '').toUpperCase();
        if (!id) return;
        seen.add(id);
        if (row.done) {
          archive.push(row);
          return;
        }
        try {
          const live = await fetchLiveAdminSnapshot(env, id);
          if (live && !live.done) {
            active.push(live);
            return;
          }
          if (live?.done) {
            archive.push({
              ...row,
              done: true,
              gameName: live.gameName || row.gameName,
              playerNames: live.playerNames || row.playerNames,
            });
            return;
          }
        } catch (err) {
          console.error('[admin-milty-live]', id, err);
          // Transient DO error — keep in Active, do not label as expired.
          active.push(activeFromArchiveRow(row));
          return;
        }
        // Truly gone (404): archive as expired leftover.
        archive.push({ ...row, liveExpired: true });
      }));

      // Memory backend may have live drafts not yet mirrored (race) — include them.
      if (!hasDo(env)) {
        for (const id of memoryMiltyListIds()) {
          if (seen.has(id)) continue;
          const live = memoryMiltyAdminSnapshot(id);
          if (live && !live.done) active.push(live);
        }
      }

      active.sort((a, b) => activityMs(b) - activityMs(a));
      archive.sort((a, b) => activityMs(b) - activityMs(a));

      return json({
        ok: true,
        active,
        archive,
        // Back-compat: flat list (active first).
        drafts: [...active, ...archive],
        backend: env?.MILTY_ARCHIVE ? 'durable-object' : 'memory',
      });
    } catch (err) {
      console.error('[admin-milty-list]', err);
      return json({ error: 'list-failed' }, 500);
    }
  }

  return json({ error: 'not-found' }, 404);
}

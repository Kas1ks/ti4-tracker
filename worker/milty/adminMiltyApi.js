import { adminPinMatches } from '../jsonbin.js';
import { clientKey } from '../secureCompare.js';
import { consumeRateLimitEnv } from '../rateLimit/RateLimitGate.js';
import { deleteMiltyArchive, listMiltyArchive } from './miltyArchive.js';
import { memoryMiltyDrop, memoryMiltyHostSecret } from './memoryMilty.js';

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

/**
 * Admin milty history — list, host link, delete (ADMIN_PIN).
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
      const drafts = await listMiltyArchive(env);
      return json({
        ok: true,
        drafts,
        backend: env?.MILTY_ARCHIVE ? 'durable-object' : 'memory',
      });
    } catch (err) {
      console.error('[admin-milty-list]', err);
      return json({ error: 'list-failed' }, 500);
    }
  }

  return json({ error: 'not-found' }, 404);
}

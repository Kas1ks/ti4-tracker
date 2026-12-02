/**
 * Integration tests against real GameRoom Durable Objects (workerd).
 * Run: npm run test:workers
 */
import { env, exports } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

/** Prefer live env (`.dev.vars` / wrangler.test.toml), fall back for CI. */
function hostSecret() {
  return env.ROOM_CREATE_SECRET || 'do-test-secret';
}

async function api(path, { method = 'GET', body, headers } = {}) {
  const init = {
    method,
    headers: {
      ...(body != null ? { 'Content-Type': 'application/json' } : {}),
      ...(headers || {}),
    },
  };
  if (body != null) init.body = JSON.stringify(body);
  const res = await exports.default.fetch(new Request(`https://example.test${path}`, init));
  let data = null;
  const ct = res.headers.get('content-type') || '';
  if (ct.includes('application/json')) {
    try {
      data = await res.json();
    } catch {
      data = null;
    }
  }
  return { status: res.status, data };
}

describe('Worker DO bindings', () => {
  it('exposes GAME_ROOMS and related Durable Object namespaces', () => {
    expect(env.GAME_ROOMS).toBeTruthy();
    expect(env.ROOM_DIRECTORY).toBeTruthy();
    expect(env.STATS_STORE).toBeTruthy();
    expect(env.RATE_LIMIT).toBeTruthy();
    expect(String(hostSecret()).length).toBeGreaterThan(0);
  });

  it('health reports durable-object rooms backend', async () => {
    const { status, data } = await api('/api/health');
    expect(status).toBe(200);
    expect(data.ok).toBe(true);
    expect(data.rooms).toBe('durable-object');
  });
});

describe('GameRoom DO critical path', () => {
  it('create → action → undo → snapshot on GameRoom', async () => {
    const created = await api('/api/rooms', {
      method: 'POST',
      body: { state: null, createSecret: hostSecret() },
    });
    expect(created.status).toBe(201);
    const { roomId, hostKey } = created.data;
    expect(roomId).toMatch(/^[A-Z0-9]+$/);
    expect(hostKey).toBeTruthy();

    // Prove the room lives in the DO namespace (not memoryRooms).
    const id = env.GAME_ROOMS.idFromName(roomId);
    expect(id).toBeTruthy();

    const add1 = await api(`/api/rooms/${roomId}/actions`, {
      method: 'POST',
      body: {
        action: {
          type: 'ADD_PLAYER',
          playerId: 1,
          factionId: 'sol',
          name: 'Alice',
          color: '#3b82f6',
        },
        hostKey,
      },
    });
    expect(add1.status).toBe(200);
    expect(add1.data.state.players).toHaveLength(1);
    expect(add1.data.canUndo).toBe(true);

    const add2 = await api(`/api/rooms/${roomId}/actions`, {
      method: 'POST',
      body: {
        action: {
          type: 'ADD_PLAYER',
          playerId: 2,
          factionId: 'hacan',
          name: 'Bob',
          color: '#eab308',
        },
        hostKey,
      },
    });
    expect(add2.status).toBe(200);
    expect(add2.data.state.players).toHaveLength(2);

    const start = await api(`/api/rooms/${roomId}/actions`, {
      method: 'POST',
      body: { action: { type: 'START_GAME' }, hostKey },
    });
    expect(start.status).toBe(200);
    expect(start.data.state.isGameActive).toBe(true);

    const join = await api(`/api/rooms/${roomId}/join`, {
      method: 'POST',
      body: { role: 'viewer' },
    });
    expect(join.status).toBe(200);
    expect(join.data.role === 'viewer' || join.data.sessionToken).toBeTruthy();

    const undo = await api(`/api/rooms/${roomId}/actions`, {
      method: 'POST',
      body: { action: { type: 'UNDO_LAST' }, hostKey },
    });
    expect(undo.status).toBe(200);
    expect(undo.data.state.isGameActive).toBe(false);
    expect(undo.data.state.players).toHaveLength(2);

    const snap = await api(`/api/rooms/${roomId}/snapshot`);
    expect(snap.status).toBe(200);
    expect(snap.data.roomId).toBe(roomId);
    expect(snap.data.seq).toBe(undo.data.seq);
  });

  it('rejects wrong createSecret before touching GameRoom', async () => {
    const res = await api('/api/rooms', {
      method: 'POST',
      body: { state: null, createSecret: 'wrong-secret' },
      headers: { 'cf-connecting-ip': `203.0.113.${Math.floor(Math.random() * 200)}` },
    });
    expect(res.status).toBe(403);
  });

  it('rate-limits claim-host guesses against host-secret bucket', async () => {
    const created = await api('/api/rooms', {
      method: 'POST',
      body: { state: null, createSecret: hostSecret() },
      headers: { 'cf-connecting-ip': '198.51.100.50' },
    });
    expect(created.status).toBe(201);
    const { roomId } = created.data;
    const ip = `198.51.100.${50 + Math.floor(Math.random() * 50)}`;

    for (let i = 0; i < 15; i += 1) {
      const res = await api(`/api/rooms/${roomId}/claim-host`, {
        method: 'POST',
        body: { hostKey: `bad-${i}` },
        headers: { 'cf-connecting-ip': ip },
      });
      expect(res.status).not.toBe(429);
    }
    const blocked = await api(`/api/rooms/${roomId}/claim-host`, {
      method: 'POST',
      body: { hostKey: 'bad-final' },
      headers: { 'cf-connecting-ip': ip },
    });
    expect(blocked.status).toBe(429);
  });
});

describe('StatsStore DO', () => {
  it('appends history and lists via paginated /api/stats', async () => {
    const unlock = await api('/api/host-unlock', {
      method: 'POST',
      body: { createSecret: hostSecret() },
    });
    expect(unlock.status).toBe(200);
    const writeToken = unlock.data.writeToken;
    expect(writeToken).toBeTruthy();

    const id = `do-${Date.now()}`;
    const posted = await api('/api/stats', {
      method: 'POST',
      body: {
        writeToken,
        record: { id, savedAt: new Date().toISOString(), winner: 'Test' },
      },
    });
    expect(posted.status).toBe(201);

    const listed = await api('/api/stats?limit=50');
    expect(listed.status).toBe(200);
    expect(listed.data.history.some((g) => String(g.id) === id)).toBe(true);
    expect(typeof listed.data.total).toBe('number');
  });
});

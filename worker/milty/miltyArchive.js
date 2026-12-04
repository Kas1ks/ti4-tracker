/**
 * Public milty history. Live draft objects expire; this archive keeps a
 * secret-free snapshot so anyone can open a past draft.
 * Production: one Durable Object. Local Vite: in-memory fallback.
 */

const ARCHIVE_NAME = 'public';
const MAX_DRAFTS = 500;

const memoryDrafts = new Map();

export function resetMiltyArchiveForTests() {
  memoryDrafts.clear();
}

export function sanitizeMiltySnapshot(draft) {
  if (!draft?.id) return null;
  const { you, adminSecret, ...rest } = draft;
  const players = {};
  for (const [id, player] of Object.entries(rest.players || {})) {
    if (!player || typeof player !== 'object') continue;
    const { secret, ...safe } = player;
    players[id] = safe;
  }
  return {
    ...rest,
    id: String(rest.id).toUpperCase(),
    players,
  };
}

function summaryOf(snapshot, updatedAt) {
  const order = snapshot.playerOrder || [];
  const names = order
    .map((id) => snapshot.players?.[id]?.name)
    .filter(Boolean);
  const players = order.map((id) => snapshot.players?.[id]).filter(Boolean);
  return {
    id: snapshot.id,
    gameName: snapshot.settings?.gameName || '',
    startedAt: snapshot.createdAt || updatedAt,
    updatedAt,
    done: !!snapshot.done,
    playerNames: names,
    playersTotal: players.length || names.length,
    claimedCount: players.filter((p) => p.claimed).length,
  };
}

function memoryUpsert(snapshot) {
  const updatedAt = Date.now();
  memoryDrafts.set(snapshot.id, {
    ...summaryOf(snapshot, updatedAt),
    snapshot,
  });
  if (memoryDrafts.size <= MAX_DRAFTS) return;
  const oldest = [...memoryDrafts.values()].sort((a, b) => a.updatedAt - b.updatedAt);
  while (memoryDrafts.size > MAX_DRAFTS && oldest.length) {
    memoryDrafts.delete(oldest.shift().id);
  }
}

function memoryList({ doneOnly = false, activeOnly = false } = {}) {
  return [...memoryDrafts.values()]
    .filter((row) => {
      if (doneOnly) return !!row.done;
      if (activeOnly) return !row.done;
      return true;
    })
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .map(({ snapshot, ...summary }) => summary);
}

function memoryGet(id) {
  return memoryDrafts.get(String(id || '').toUpperCase())?.snapshot || null;
}

function archiveStub(env) {
  return env.MILTY_ARCHIVE.get(env.MILTY_ARCHIVE.idFromName(ARCHIVE_NAME));
}

async function archiveFetch(env, path, init) {
  return archiveStub(env).fetch(new Request(`https://milty-archive${path}`, init));
}

export async function publishMiltyArchive(env, draftView) {
  const snapshot = sanitizeMiltySnapshot(draftView);
  if (!snapshot) return;
  if (env?.MILTY_ARCHIVE) {
    const res = await archiveFetch(env, '/upsert', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ draft: snapshot }),
    });
    if (!res.ok) throw new Error(`milty-archive-upsert-${res.status}`);
    return;
  }
  memoryUpsert(snapshot);
}

export async function listMiltyArchive(env, { doneOnly = false, activeOnly = false } = {}) {
  if (env?.MILTY_ARCHIVE) {
    const params = new URLSearchParams();
    if (doneOnly) params.set('doneOnly', '1');
    if (activeOnly) params.set('activeOnly', '1');
    const qs = params.toString() ? `?${params}` : '';
    const res = await archiveFetch(env, `/list${qs}`, { method: 'GET' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || `milty-archive-list-${res.status}`);
    return data.drafts || [];
  }
  return memoryList({ doneOnly, activeOnly });
}

export async function getArchivedMilty(env, id) {
  if (env?.MILTY_ARCHIVE) {
    const qs = new URLSearchParams({ id: String(id || '') });
    const res = await archiveFetch(env, `/draft?${qs}`, { method: 'GET' });
    if (res.status === 404) return null;
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || `milty-archive-get-${res.status}`);
    return data.draft || null;
  }
  return memoryGet(id);
}

function memoryDelete(id) {
  const key = String(id || '').toUpperCase();
  if (!key || !memoryDrafts.has(key)) return false;
  memoryDrafts.delete(key);
  return true;
}

export async function deleteMiltyArchive(env, id) {
  const key = String(id || '').toUpperCase();
  if (!key) return false;
  if (env?.MILTY_ARCHIVE) {
    const res = await archiveFetch(env, '/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: key }),
    });
    if (res.status === 404) return false;
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || `milty-archive-delete-${res.status}`);
    return true;
  }
  return memoryDelete(key);
}

export class MiltyArchive {
  constructor(ctx) {
    this.ctx = ctx;
    this.ready = this.ctx.blockConcurrencyWhile(() => this.init());
  }

  get sql() {
    return this.ctx.storage.sql;
  }

  async init() {
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS drafts (
        id TEXT PRIMARY KEY,
        updated_at INTEGER NOT NULL,
        started_at INTEGER NOT NULL,
        done INTEGER NOT NULL,
        game_name TEXT NOT NULL,
        players TEXT NOT NULL,
        snapshot TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_milty_archive_updated ON drafts(updated_at DESC);
    `);
  }

  async fetch(request) {
    await this.ready;
    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method.toUpperCase();

    if (method === 'GET' && path.endsWith('/list')) {
      const doneOnly = url.searchParams.get('doneOnly') === '1';
      const activeOnly = url.searchParams.get('activeOnly') === '1';
      const where = doneOnly
        ? 'WHERE done = 1'
        : activeOnly
          ? 'WHERE done = 0'
          : '';
      const rows = this.sql.exec(
        `SELECT id, updated_at, started_at, done, game_name, players
         FROM drafts ${where} ORDER BY updated_at DESC LIMIT ?`,
        MAX_DRAFTS,
      ).toArray();
      return Response.json({
        ok: true,
        drafts: rows.map((row) => {
          const raw = JSON.parse(row.players || '[]');
          const playerNames = raw.map((p) => (typeof p === 'string' ? p : p?.name)).filter(Boolean);
          const claimedCount = raw.reduce(
            (n, p) => n + (typeof p === 'object' && p?.claimed ? 1 : 0),
            0,
          );
          return {
            id: row.id,
            gameName: row.game_name || '',
            startedAt: row.started_at,
            updatedAt: row.updated_at,
            done: !!row.done,
            playerNames,
            playersTotal: playerNames.length,
            claimedCount,
          };
        }),
      });
    }

    if (method === 'GET' && path.endsWith('/draft')) {
      const id = String(url.searchParams.get('id') || '').toUpperCase();
      const rows = this.sql.exec('SELECT snapshot FROM drafts WHERE id = ?', id).toArray();
      if (!rows.length) return Response.json({ error: 'not-found' }, { status: 404 });
      return Response.json({ ok: true, draft: JSON.parse(rows[0].snapshot) });
    }

    if (method === 'POST' && path.endsWith('/upsert')) {
      const body = await request.json().catch(() => null);
      const snapshot = sanitizeMiltySnapshot(body?.draft);
      if (!snapshot) return Response.json({ error: 'bad-draft' }, { status: 400 });
      const updatedAt = Date.now();
      const playerRows = (snapshot.playerOrder || []).map((pid) => {
        const p = snapshot.players?.[pid] || {};
        return {
          name: p.name || '',
          claimed: !!p.claimed,
        };
      }).filter((p) => p.name);
      this.sql.exec(
        `INSERT INTO drafts (id, updated_at, started_at, done, game_name, players, snapshot)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           updated_at = excluded.updated_at,
           done = excluded.done,
           game_name = excluded.game_name,
           players = excluded.players,
           snapshot = excluded.snapshot`,
        snapshot.id,
        updatedAt,
        snapshot.createdAt || updatedAt,
        snapshot.done ? 1 : 0,
        snapshot.settings?.gameName || '',
        JSON.stringify(playerRows),
        JSON.stringify(snapshot),
      );
      this.sql.exec(
        `DELETE FROM drafts WHERE id IN (
           SELECT id FROM drafts ORDER BY updated_at DESC LIMIT -1 OFFSET ?
         )`,
        MAX_DRAFTS,
      );
      return Response.json({ ok: true });
    }

    if (method === 'POST' && path.endsWith('/delete')) {
      const body = await request.json().catch(() => null);
      const id = String(body?.id || '').toUpperCase();
      if (!id) return Response.json({ error: 'missing-id' }, { status: 400 });
      const rows = this.sql.exec('SELECT id FROM drafts WHERE id = ?', id).toArray();
      if (!rows.length) return Response.json({ error: 'not-found' }, { status: 404 });
      this.sql.exec('DELETE FROM drafts WHERE id = ?', id);
      return Response.json({ ok: true, id });
    }

    return Response.json({ error: 'not-found' }, { status: 404 });
  }
}

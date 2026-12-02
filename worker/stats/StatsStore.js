/**
 * Company-wide stats + cloud saves.
 * SQLite tables (games / saves / meta); migrates legacy KV `bin` once.
 */

import {
  STATS_SCHEMA_V,
  clampStatsLimit,
  decodeStatsCursor,
  encodeStatsCursor,
  normalizeMeta,
  normalizeStoredBin,
  recordId,
  resolveSaveTtlMs,
  sortAtFromRecord,
  DEFAULT_STATS_LIMIT,
} from './statsCore.js';

export { normalizeStoredBin } from './statsCore.js';

export class StatsStore {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.ready = this.ctx.blockConcurrencyWhile(() => this.initSchema());
  }

  get sql() {
    return this.ctx.storage.sql;
  }

  async initSchema() {
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS games (
        id TEXT PRIMARY KEY,
        sort_at INTEGER NOT NULL,
        payload TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_games_sort ON games(sort_at DESC, id DESC);
      CREATE TABLE IF NOT EXISTS saves (
        code TEXT PRIMARY KEY,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        payload TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_saves_expires ON saves(expires_at);
      CREATE TABLE IF NOT EXISTS meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `);
    await this.migrateFromBinIfNeeded();
    await this.scheduleCleanup();
  }

  getMeta(key) {
    const rows = this.sql.exec('SELECT value FROM meta WHERE key = ?', key).toArray();
    return rows[0]?.value ?? null;
  }

  setMeta(key, value) {
    this.sql.exec(
      'INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)',
      key,
      String(value),
    );
  }

  readMetaObject() {
    return normalizeMeta({
      importedFromJsonbin: this.getMeta('importedFromJsonbin') === '1',
      importAttemptedAt: Number(this.getMeta('importAttemptedAt') || 0),
    });
  }

  writeMetaObject(meta) {
    const next = normalizeMeta(meta);
    this.setMeta('importedFromJsonbin', next.importedFromJsonbin ? '1' : '0');
    this.setMeta('importAttemptedAt', String(next.importAttemptedAt || 0));
  }

  async migrateFromBinIfNeeded() {
    const schema = Number(this.getMeta('schema_v') || 0);
    if (schema >= STATS_SCHEMA_V) return;

    const raw = (await this.ctx.storage.get('bin')) || null;
    if (raw) {
      const bin = normalizeStoredBin(raw);
      for (const g of bin.history) {
        this.upsertGame(g);
      }
      const now = Date.now();
      const ttl = resolveSaveTtlMs(this.env);
      for (const [code, state] of Object.entries(bin.saves)) {
        this.putSaveRow(code, state, now, now + ttl);
      }
      this.writeMetaObject(bin.meta);
      await this.ctx.storage.delete('bin');
    }

    this.setMeta('schema_v', String(STATS_SCHEMA_V));
  }

  upsertGame(record) {
    const id = recordId(record);
    if (!id) return false;
    const sortAt = sortAtFromRecord(record);
    this.sql.exec(
      'INSERT OR REPLACE INTO games (id, sort_at, payload) VALUES (?, ?, ?)',
      id,
      sortAt,
      JSON.stringify(record),
    );
    return true;
  }

  deleteGame(gameId) {
    const raw = String(gameId ?? '');
    const byId = this.sql.exec('DELETE FROM games WHERE id = ?', raw);
    if (byId.rowsWritten > 0) return true;
    // Legacy numeric id stored as number in JSON — scan is rare (admin delete).
    const n = Number(raw);
    if (!Number.isFinite(n)) return false;
    const rows = this.sql.exec('SELECT id, payload FROM games').toArray();
    for (const row of rows) {
      try {
        const payload = JSON.parse(row.payload);
        if (payload?.id === n) {
          this.sql.exec('DELETE FROM games WHERE id = ?', row.id);
          return true;
        }
      } catch {
        /* skip */
      }
    }
    return false;
  }

  clearGames() {
    this.sql.exec('DELETE FROM games');
  }

  putSaveRow(code, state, createdAt, expiresAt) {
    const key = String(code || '').trim();
    if (!key || state == null) return null;
    this.sql.exec(
      'INSERT OR REPLACE INTO saves (code, created_at, expires_at, payload) VALUES (?, ?, ?, ?)',
      key,
      createdAt,
      expiresAt,
      JSON.stringify(state),
    );
    return { code: key, expiresAt };
  }

  getSave(code, now = Date.now()) {
    const key = String(code || '').trim();
    const rows = this.sql.exec(
      'SELECT payload, expires_at FROM saves WHERE code = ?',
      key,
    ).toArray();
    const row = rows[0];
    if (!row) return null;
    if (Number(row.expires_at) < now) {
      this.sql.exec('DELETE FROM saves WHERE code = ?', key);
      return null;
    }
    try {
      return JSON.parse(row.payload);
    } catch {
      return null;
    }
  }

  pruneExpiredSaves(now = Date.now()) {
    this.sql.exec('DELETE FROM saves WHERE expires_at < ?', now);
  }

  listGames({ limit = DEFAULT_STATS_LIMIT, cursor = null } = {}) {
    const lim = clampStatsLimit(limit);
    const decoded = decodeStatsCursor(cursor);
    const totalRow = this.sql.exec('SELECT COUNT(*) AS n FROM games').one();
    const total = Number(totalRow?.n) || 0;

    let rows;
    if (decoded) {
      rows = this.sql.exec(
        `SELECT id, sort_at, payload FROM games
         WHERE sort_at < ? OR (sort_at = ? AND id < ?)
         ORDER BY sort_at DESC, id DESC
         LIMIT ?`,
        decoded.sortAt,
        decoded.sortAt,
        decoded.id,
        lim,
      ).toArray();
    } else {
      rows = this.sql.exec(
        `SELECT id, sort_at, payload FROM games
         ORDER BY sort_at DESC, id DESC
         LIMIT ?`,
        lim,
      ).toArray();
    }

    const history = [];
    for (const row of rows) {
      try {
        history.push(JSON.parse(row.payload));
      } catch {
        /* skip corrupt */
      }
    }
    const last = rows[rows.length - 1];
    const nextCursor = rows.length === lim && last
      ? encodeStatsCursor(last.sort_at, last.id)
      : null;
    return { history, nextCursor, total };
  }

  /** Full dump for rare JSONBin merge / tests — avoid on hot path. */
  listAllGames() {
    const rows = this.sql.exec(
      'SELECT payload FROM games ORDER BY sort_at DESC, id DESC',
    ).toArray();
    const history = [];
    for (const row of rows) {
      try {
        history.push(JSON.parse(row.payload));
      } catch {
        /* skip */
      }
    }
    return history;
  }

  listActiveSavesMap(now = Date.now()) {
    this.pruneExpiredSaves(now);
    const rows = this.sql.exec('SELECT code, payload FROM saves').toArray();
    const saves = {};
    for (const row of rows) {
      try {
        saves[row.code] = JSON.parse(row.payload);
      } catch {
        /* skip */
      }
    }
    return saves;
  }

  async scheduleCleanup() {
    const now = Date.now();
    this.pruneExpiredSaves(now);
    // Next cleanup in 6h (or sooner if earliest expiry is closer).
    const soon = this.sql.exec(
      'SELECT MIN(expires_at) AS exp FROM saves WHERE expires_at >= ?',
      now,
    ).toArray();
    const nextExp = Number(soon[0]?.exp);
    const inSixHours = now + 6 * 60 * 60 * 1000;
    const when = Number.isFinite(nextExp) && nextExp > now
      ? Math.min(nextExp, inSixHours)
      : inSixHours;
    try {
      await this.ctx.storage.setAlarm(when);
    } catch (err) {
      console.error('[StatsStore] setAlarm failed', err);
    }
  }

  async alarm() {
    await this.ready;
    this.pruneExpiredSaves(Date.now());
    await this.scheduleCleanup();
  }

  async fetch(request) {
    await this.ready;
    const url = new URL(request.url);
    const method = request.method.toUpperCase();
    const path = url.pathname;

    if (method === 'GET' && path.endsWith('/meta')) {
      return Response.json({ meta: this.readMetaObject() });
    }

    if (method === 'GET' && path.endsWith('/games')) {
      const limit = url.searchParams.get('limit');
      const cursor = url.searchParams.get('cursor');
      return Response.json(this.listGames({ limit, cursor }));
    }

    if (method === 'GET' && /\/saves\/[^/]+$/.test(path)) {
      const code = decodeURIComponent(path.split('/').pop() || '');
      const state = this.getSave(code);
      if (!state) return Response.json({ error: 'not-found' }, { status: 404 });
      return Response.json({ state });
    }

    // Legacy full dump (bootstrap / migration callers). Prefer /games + /saves/:code.
    if (method === 'GET' && path.endsWith('/bin')) {
      return Response.json({
        history: this.listAllGames(),
        saves: this.listActiveSavesMap(),
        meta: this.readMetaObject(),
      });
    }

    if (method === 'POST' && path.endsWith('/mutate')) {
      let body = null;
      try {
        body = await request.json();
      } catch {
        return Response.json({ error: 'invalid-body' }, { status: 400 });
      }
      const op = body?.op;
      const now = Date.now();
      const ttl = resolveSaveTtlMs(this.env);

      if (op === 'unshiftHistory') {
        if (!body.record || typeof body.record !== 'object') {
          return Response.json({ error: 'invalid-body' }, { status: 400 });
        }
        this.upsertGame(body.record);
        return Response.json({ ok: true });
      }

      if (op === 'putSave') {
        const code = String(body.code || '').trim();
        if (!code || body.state == null) {
          return Response.json({ error: 'invalid-body' }, { status: 400 });
        }
        const saved = this.putSaveRow(code, body.state, now, now + ttl);
        await this.scheduleCleanup();
        return Response.json({ ok: true, ...saved });
      }

      if (op === 'clearHistory') {
        this.clearGames();
        return Response.json({ ok: true });
      }

      if (op === 'deleteHistoryId') {
        this.deleteGame(body.gameId);
        return Response.json({ ok: true });
      }

      if (op === 'getSave') {
        const state = this.getSave(String(body.code || ''), now);
        if (!state) return Response.json({ error: 'not-found' }, { status: 404 });
        return Response.json({ ok: true, state });
      }

      if (op === 'listGames') {
        return Response.json({
          ok: true,
          ...this.listGames({ limit: body.limit, cursor: body.cursor }),
        });
      }

      if (op === 'mergeImport') {
        const imported = normalizeStoredBin({
          history: body.history,
          saves: body.saves,
        });
        for (const g of imported.history) {
          const id = recordId(g);
          if (!id) continue;
          const existing = this.sql.exec('SELECT id FROM games WHERE id = ?', id).toArray();
          if (!existing.length) this.upsertGame(g);
        }
        for (const [code, state] of Object.entries(imported.saves)) {
          const existing = this.sql.exec('SELECT code FROM saves WHERE code = ?', code).toArray();
          if (!existing.length) this.putSaveRow(code, state, now, now + ttl);
        }
        const meta = this.readMetaObject();
        meta.importedFromJsonbin = true;
        meta.importAttemptedAt = now;
        this.writeMetaObject(meta);
        await this.scheduleCleanup();
        return Response.json({
          ok: true,
          history: this.listAllGames(),
          saves: this.listActiveSavesMap(now),
          meta,
        });
      }

      if (op === 'markImportAttempt') {
        const meta = this.readMetaObject();
        meta.importAttemptedAt = now;
        if (body.importedFromJsonbin) meta.importedFromJsonbin = true;
        this.writeMetaObject(meta);
        return Response.json({ ok: true, meta });
      }

      if (op === 'replace') {
        this.clearGames();
        this.sql.exec('DELETE FROM saves');
        const next = normalizeStoredBin({
          history: body.history,
          saves: body.saves,
          meta: body.meta || this.readMetaObject(),
        });
        for (const g of next.history) this.upsertGame(g);
        for (const [code, state] of Object.entries(next.saves)) {
          this.putSaveRow(code, state, now, now + ttl);
        }
        this.writeMetaObject(next.meta);
        await this.scheduleCleanup();
        return Response.json({
          ok: true,
          history: this.listAllGames(),
          saves: this.listActiveSavesMap(now),
          meta: this.readMetaObject(),
        });
      }

      return Response.json({ error: 'unknown-op' }, { status: 400 });
    }

    return Response.json({ error: 'not-found' }, { status: 404 });
  }
}

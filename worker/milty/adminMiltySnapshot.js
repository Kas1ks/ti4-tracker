/**
 * Secret-free admin snapshot for one live milty draft (parity with room admin cards).
 */

function isoFromMs(ms) {
  if (ms == null || !Number.isFinite(ms)) return null;
  try {
    return new Date(ms).toISOString();
  } catch {
    return null;
  }
}

function seatsFromDraft(draft) {
  const order = Array.isArray(draft?.playerOrder) ? draft.playerOrder : [];
  const players = draft?.players || {};
  return order.map((id) => {
    const p = players[id] || {};
    return {
      id,
      name: String(p.name || '').trim() || String(id),
      claimed: !!p.claimed,
      faction: p.faction ?? null,
      slice: p.slice ?? null,
      position: p.position ?? null,
    };
  });
}

function draftLine(draft) {
  const order = Array.isArray(draft?.playerOrder) ? draft.playerOrder : [];
  const pickTotal = order.length * 3;
  const pickDone = Array.isArray(draft?.log) ? draft.log.length : 0;
  const current = draft?.currentPlayerId != null
    ? draft?.players?.[draft.currentPlayerId]
    : null;
  return {
    pickDone,
    pickTotal,
    currentPlayerId: draft?.currentPlayerId ?? null,
    currentPlayerName: current?.name || null,
    done: !!draft?.done,
  };
}

function eventsFromLog(draft) {
  const log = Array.isArray(draft?.log) ? draft.log : [];
  const players = draft?.players || {};
  return log.slice(-40).map((entry, i) => {
    const name = players[entry?.playerId]?.name || entry?.playerId || '—';
    const cat = entry?.category || '?';
    return {
      at: null,
      kind: 'pick',
      summary: `${name}: ${cat} → ${entry?.value ?? '—'}`,
      i,
    };
  });
}

function healthFromDraft(draft, { sseCount, expiresAtMs, lastActivityAtMs }) {
  const now = Date.now();
  const createdMs = Number(draft?.createdAt) || null;
  const lastMs = Number.isFinite(lastActivityAtMs)
    ? lastActivityAtMs
    : (Number(draft?.lastActivityAt) || createdMs);
  const idleSec = Number.isFinite(lastMs) ? Math.max(0, Math.floor((now - lastMs) / 1000)) : null;
  const uptimeSec = Number.isFinite(createdMs) ? Math.max(0, Math.floor((now - createdMs) / 1000)) : null;
  const expiresInSec = Number.isFinite(expiresAtMs)
    ? Math.floor((expiresAtMs - now) / 1000)
    : null;
  const warnings = [];
  if (expiresInSec != null && expiresInSec <= 3600) warnings.push('expires-soon');
  if (idleSec != null && idleSec >= 900) warnings.push('idle');
  if (sseCount === 0 && !draft?.done) warnings.push('no-sse');
  return {
    seq: typeof draft?.seq === 'number' ? draft.seq : 0,
    idleSec,
    uptimeSec,
    expiresInSec,
    warnings,
    loadHint: { sseCount, uptimeSec, idleSec },
  };
}

/**
 * @param {object} draft internal milty draft document
 * @param {{ sseCount?: number, expiresAtMs?: number|null, lastActivityAtMs?: number|null }} [opts]
 */
export function buildAdminMiltySnapshot(draft, opts = {}) {
  if (!draft?.id) return null;
  const sseCount = Number(opts.sseCount) || 0;
  const expiresAtMs = opts.expiresAtMs ?? null;
  const lastActivityAtMs = opts.lastActivityAtMs
    ?? (Number(draft.lastActivityAt) || Number(draft.createdAt) || null);
  const seats = seatsFromDraft(draft);
  const claimedCount = seats.filter((s) => s.claimed).length;
  const progress = draftLine(draft);
  const health = healthFromDraft(draft, { sseCount, expiresAtMs, lastActivityAtMs });
  let attention = 'ok';
  if (health.warnings.includes('no-sse') || health.warnings.includes('idle')) {
    attention = 'problem';
  }

  return {
    id: String(draft.id).toUpperCase(),
    live: true,
    done: !!draft.done,
    gameName: draft.settings?.gameName || '',
    playerNames: seats.map((s) => s.name),
    createdAt: isoFromMs(Number(draft.createdAt) || null),
    lastActivityAt: isoFromMs(lastActivityAtMs),
    expiresAt: isoFromMs(expiresAtMs),
    startedAt: Number(draft.createdAt) || lastActivityAtMs || null,
    updatedAt: lastActivityAtMs || Number(draft.createdAt) || Date.now(),
    playersTotal: seats.length,
    claimedCount,
    sseCount,
    seats,
    progress,
    health,
    events: eventsFromLog(draft),
    attention,
  };
}

/** True if a snapshot looks like it leaked secrets. */
export function adminMiltySnapshotHasSecrets(snapshot) {
  if (!snapshot || typeof snapshot !== 'object') return false;
  return /adminSecret|playerSecret|"secret"/i.test(JSON.stringify(snapshot));
}

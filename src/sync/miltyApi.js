import { hostAuthBody } from './hostWriteToken.js';

async function readJson(res) {
  const text = await res.text();
  try {
    return text ? JSON.parse(text) : null;
  } catch {
    return { error: 'bad-json', raw: text };
  }
}

export async function createMiltyDraft(settings, { createSecret, writeToken } = {}) {
  const res = await fetch('/api/milty', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ settings, ...hostAuthBody(writeToken || createSecret) }),
  });
  const data = await readJson(res);
  if (!res.ok) throw new Error(data?.error || data?.message || `HTTP ${res.status}`);
  return data;
}

export async function fetchMiltyDraft(id, auth = {}) {
  const qs = new URLSearchParams();
  if (auth.playerId) qs.set('playerId', auth.playerId);
  if (auth.secret) qs.set('secret', auth.secret);
  if (auth.adminSecret) qs.set('admin', auth.adminSecret);
  const q = qs.toString();
  const res = await fetch(`/api/milty/${encodeURIComponent(id)}${q ? `?${q}` : ''}`);
  const data = await readJson(res);
  if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
  return data;
}

export async function fetchMiltyHistory() {
  const res = await fetch('/api/milty/history');
  const data = await readJson(res);
  if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
  return {
    active: Array.isArray(data?.active) ? data.active : [],
    archive: Array.isArray(data?.archive)
      ? data.archive
      : (Array.isArray(data?.drafts) ? data.drafts : []),
  };
}

export async function claimMiltySeat(id, body) {
  const res = await fetch(`/api/milty/${encodeURIComponent(id)}/claim`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await readJson(res);
  if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
  return data;
}

export async function unclaimMiltySeat(id, body) {
  const res = await fetch(`/api/milty/${encodeURIComponent(id)}/unclaim`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await readJson(res);
  if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
  return data;
}

export async function pickMilty(id, body) {
  const res = await fetch(`/api/milty/${encodeURIComponent(id)}/pick`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await readJson(res);
  if (!res.ok) {
    const err = new Error(data?.error || `HTTP ${res.status}`);
    err.data = data;
    throw err;
  }
  return data;
}

export async function undoMilty(id, body) {
  const res = await fetch(`/api/milty/${encodeURIComponent(id)}/undo`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await readJson(res);
  if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
  return data;
}

export async function regenMilty(id, body) {
  const payload = {
    adminSecret: body?.adminSecret,
    parts: body?.parts ?? (body?.part != null ? [body.part] : undefined),
  };
  const res = await fetch(`/api/milty/${encodeURIComponent(id)}/regen`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await readJson(res);
  if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
  return data;
}

/**
 * Subscribe to milty draft SSE.
 * @param {string} id
 * @param {(ev: object) => void} onEvent
 * @param {{ onStatus?: (s: 'open'|'reconnecting'|'closed') => void }} [opts]
 * @returns {() => void} unsubscribe
 */
export function subscribeMilty(id, onEvent, { onStatus } = {}) {
  const es = new EventSource(`/api/milty/${encodeURIComponent(id)}/events`);
  let intentionalClose = false;
  let sawOpen = false;

  es.onopen = () => {
    sawOpen = true;
    onStatus?.('open');
  };

  es.onmessage = (ev) => {
    if (sawOpen) onStatus?.('open');
    try {
      onEvent(JSON.parse(ev.data));
    } catch {
      /* ignore */
    }
  };

  es.onerror = () => {
    if (intentionalClose) return;
    if (es.readyState === EventSource.CLOSED) {
      onStatus?.('closed');
      return;
    }
    onStatus?.('reconnecting');
  };

  return () => {
    intentionalClose = true;
    es.onerror = null;
    es.onmessage = null;
    es.onopen = null;
    es.close();
  };
}

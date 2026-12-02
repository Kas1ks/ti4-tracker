import { isCloudConfigured } from '../config';
import { getHostWriteToken, hostAuthBody } from '../sync/hostWriteToken';

async function api(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });

  const contentType = response.headers.get('content-type') || '';
  let data = null;
  if (contentType.includes('application/json')) {
    try {
      data = await response.json();
    } catch {
      data = null;
    }
  }

  if (!response.ok) {
    const err = new Error(data?.error || `api-${response.status}`);
    err.status = response.status;
    err.data = data;
    err.url = response.url || path;
    throw err;
  }

  if (!contentType.includes('application/json')) {
    const err = new Error('api-html-fallback');
    err.status = 502;
    err.data = { error: 'html-fallback' };
    err.url = response.url || path;
    throw err;
  }

  return data;
}

function ensureCloud() {
  if (!isCloudConfigured) {
    throw new Error('not-configured');
  }
}

function requireWriteToken(createSecret) {
  const token = createSecret || getHostWriteToken();
  if (!token) {
    const err = new Error('write-token-required');
    err.status = 403;
    err.data = { error: 'write-token-required' };
    throw err;
  }
  return token;
}

/**
 * Fetch company stats history (paginated). Returns concatenated pages by default.
 * @param {{ limit?: number, maxPages?: number }} [opts]
 */
export async function fetchCloudStats({ limit = 100, maxPages = 10 } = {}) {
  ensureCloud();
  const history = [];
  let cursor = null;
  for (let page = 0; page < maxPages; page += 1) {
    const qs = new URLSearchParams();
    qs.set('limit', String(limit));
    if (cursor) qs.set('cursor', cursor);
    const data = await api(`/api/stats?${qs}`);
    const chunk = Array.isArray(data?.history) ? data.history : [];
    history.push(...chunk);
    if (!data?.nextCursor) break;
    cursor = data.nextCursor;
  }
  return history;
}

export async function postGameRecord(record, { createSecret, writeToken } = {}) {
  ensureCloud();
  const token = requireWriteToken(writeToken || createSecret);
  await api('/api/stats', {
    method: 'POST',
    body: JSON.stringify({ record, ...hostAuthBody(token) }),
  });
}

export async function createCloudSave(state, { createSecret, writeToken } = {}) {
  ensureCloud();
  const token = requireWriteToken(writeToken || createSecret);
  const data = await api('/api/saves', {
    method: 'POST',
    body: JSON.stringify({ state, ...hostAuthBody(token) }),
  });
  return data.code;
}

export async function fetchCloudSave(code) {
  ensureCloud();
  const data = await api(`/api/saves/${encodeURIComponent(code)}`);
  return data.state;
}

export async function deleteCloudGame(gameId, pin) {
  ensureCloud();
  await api(`/api/stats/${encodeURIComponent(gameId)}`, {
    method: 'DELETE',
    body: JSON.stringify({ pin }),
  });
  return true;
}

export async function clearCloudStats(pin) {
  ensureCloud();
  await api('/api/stats', {
    method: 'DELETE',
    body: JSON.stringify({ pin }),
  });
}

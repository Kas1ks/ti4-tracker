import { LOCAL_ONLY_ACTIONS } from './constants.js';
import { hostAuthBody } from './hostWriteToken.js';

async function readError(res) {
  try {
    const data = await res.json();
    return data?.error || `http-${res.status}`;
  } catch {
    return `http-${res.status}`;
  }
}

export async function claimHostSession(roomId, { hostKey }) {
  const res = await fetch(`/api/rooms/${encodeURIComponent(roomId)}/claim-host`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ hostKey }),
  });
  if (!res.ok) throw new Error(await readError(res));
  return res.json();
}

export async function createRoom(state, { createSecret, writeToken, milty } = {}) {
  const res = await fetch('/api/rooms', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      state: milty ? null : (state ?? null),
      ...hostAuthBody(writeToken || createSecret),
      milty: milty || undefined,
    }),
  });
  if (!res.ok) throw new Error(await readError(res));
  return res.json();
}

export async function promoteMiltyRoom(roomId, { hostKey }) {
  const res = await fetch(`/api/rooms/${encodeURIComponent(roomId)}/milty/promote`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ hostKey }),
  });
  if (!res.ok) throw new Error(await readError(res));
  return res.json();
}

export async function pickMiltyInRoom(roomId, body) {
  const res = await fetch(`/api/rooms/${encodeURIComponent(roomId)}/milty/pick`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body || {}),
  });
  if (!res.ok) throw new Error(await readError(res));
  return res.json();
}

export async function undoMiltyInRoom(roomId, { hostKey }) {
  const res = await fetch(`/api/rooms/${encodeURIComponent(roomId)}/milty/undo`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ hostKey }),
  });
  if (!res.ok) throw new Error(await readError(res));
  return res.json();
}

export async function regenMiltyInRoom(roomId, { hostKey, part, parts }) {
  const res = await fetch(`/api/rooms/${encodeURIComponent(roomId)}/milty/regen`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      hostKey,
      parts: parts ?? (part != null ? [part] : undefined),
    }),
  });
  if (!res.ok) throw new Error(await readError(res));
  return res.json();
}

/** All live rooms on the server (hub «Активные партии»). */
export async function fetchActiveRooms() {
  const res = await fetch('/api/rooms', {
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) throw new Error(await readError(res));
  const data = await res.json();
  return {
    rooms: Array.isArray(data?.rooms) ? data.rooms : [],
    backend: data?.backend || null,
    indexed: data?.indexed !== false,
  };
}

/**
 * Unlock host write access. Pass master ROOM_CREATE_SECRET or an existing writeToken.
 * @returns {{ ok: true, writeToken: string, expiresAt: string, expiresInSec: number }}
 */
export async function verifyHostSecret(credential) {
  const res = await fetch('/api/host-unlock', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(hostAuthBody(credential)),
  });
  if (!res.ok) throw new Error(await readError(res));
  return res.json();
}

export async function fetchRoomSnapshot(roomId, { sessionToken } = {}) {
  const qs = sessionToken
    ? `?sessionToken=${encodeURIComponent(sessionToken)}`
    : '';
  const res = await fetch(`/api/rooms/${encodeURIComponent(roomId)}/snapshot${qs}`);
  if (!res.ok) throw new Error(await readError(res));
  return res.json();
}

export async function joinRoom(roomId, { role, seatPlayerId, seatSecret }) {
  const res = await fetch(`/api/rooms/${encodeURIComponent(roomId)}/join`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ role, seatPlayerId, seatSecret }),
  });
  if (!res.ok) throw new Error(await readError(res));
  return res.json();
}

export async function releaseSeat(roomId, { seatPlayerId, sessionToken, hostKey }) {
  const res = await fetch(`/api/rooms/${encodeURIComponent(roomId)}/release-seat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ seatPlayerId, sessionToken, hostKey }),
  });
  if (!res.ok) throw new Error(await readError(res));
  return res.json();
}

/** Host sits as a player without losing ADMIN (host + player). */
export async function claimHostSeat(roomId, { seatPlayerId, sessionToken, hostKey }) {
  const res = await fetch(`/api/rooms/${encodeURIComponent(roomId)}/claim-seat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ seatPlayerId, sessionToken, hostKey }),
  });
  if (!res.ok) throw new Error(await readError(res));
  return res.json();
}

export async function postRoomAction(roomId, action, auth = {}) {
  const res = await fetch(`/api/rooms/${encodeURIComponent(roomId)}/actions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action,
      sessionToken: auth.sessionToken,
      hostKey: auth.hostKey,
    }),
  });
  if (!res.ok) throw new Error(await readError(res));
  return res.json();
}

/**
 * Subscribe to room SSE. Optional onStatus receives:
 * 'open' | 'reconnecting' | 'closed'
 * Returns an unsubscribe function.
 */
export function subscribeRoom(roomId, onMessage, onStatus, { sessionToken } = {}) {
  const qs = sessionToken
    ? `?sessionToken=${encodeURIComponent(sessionToken)}`
    : '';
  const source = new EventSource(
    `/api/rooms/${encodeURIComponent(roomId)}/events${qs}`,
  );
  let sawOpen = false;
  let intentionalClose = false;

  source.onopen = () => {
    sawOpen = true;
    onStatus?.('open');
  };

  source.onmessage = (event) => {
    if (sawOpen) onStatus?.('open');
    try {
      onMessage(JSON.parse(event.data));
    } catch (err) {
      console.error('[room] bad sse payload', err);
    }
  };

  source.onerror = () => {
    if (intentionalClose) return;
    // Browser auto-reconnects; surface "reconnecting" while CONNECTING/CLOSED.
    if (source.readyState === EventSource.CLOSED) {
      onStatus?.('closed');
      return;
    }
    onStatus?.('reconnecting');
  };

  return () => {
    intentionalClose = true;
    source.onerror = null;
    source.onmessage = null;
    source.onopen = null;
    source.close();
    // Do not emit 'closed' on intentional unsubscribe — leaveRoom sets idle itself.
  };
}

/**
 * Admin monitor: live rooms + SSE clients. Requires ADMIN_PIN.
 * @param {string} pin
 * @param {{ roomId?: string }} [opts]
 */
export async function fetchAdminRooms(pin, { roomId } = {}) {
  const path = roomId
    ? `/api/admin/rooms/${encodeURIComponent(roomId)}`
    : '/api/admin/rooms';
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin: pin ?? '' }),
  });
  if (!res.ok) {
    const err = new Error(await readError(res));
    err.status = res.status;
    throw err;
  }
  return res.json();
}

/** Admin: force-close a live room. */
export async function adminCloseRoom(pin, roomId) {
  const res = await fetch(`/api/admin/rooms/${encodeURIComponent(roomId)}/close`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin: pin ?? '' }),
  });
  if (!res.ok) {
    const err = new Error(await readError(res));
    err.status = res.status;
    throw err;
  }
  return res.json();
}

/** Admin: free a claimed seat in a live room. */
export async function adminKickSeat(pin, roomId, seatPlayerId) {
  const res = await fetch(`/api/admin/rooms/${encodeURIComponent(roomId)}/kick`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin: pin ?? '', seatPlayerId }),
  });
  if (!res.ok) {
    const err = new Error(await readError(res));
    err.status = res.status;
    throw err;
  }
  return res.json();
}

/** Admin: public milty history list (ADMIN_PIN). */
export async function fetchAdminMiltyHistory(pin) {
  const res = await fetch('/api/admin/milty', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin: pin ?? '' }),
  });
  if (!res.ok) {
    const err = new Error(await readError(res));
    err.status = res.status;
    throw err;
  }
  return res.json();
}

/** Admin: remove a milty draft from archive and purge the live object. */
export async function adminDeleteMiltyDraft(pin, draftId) {
  const res = await fetch(`/api/admin/milty/${encodeURIComponent(draftId)}/delete`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin: pin ?? '' }),
  });
  if (!res.ok) {
    const err = new Error(await readError(res));
    err.status = res.status;
    throw err;
  }
  return res.json();
}

/** Admin: host secret / admin link for a live milty draft. */
export async function adminMiltyHostAccess(pin, draftId) {
  const res = await fetch(`/api/admin/milty/${encodeURIComponent(draftId)}/host`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin: pin ?? '' }),
  });
  if (!res.ok) {
    const err = new Error(await readError(res));
    err.status = res.status;
    throw err;
  }
  return res.json();
}

export { LOCAL_ONLY_ACTIONS };

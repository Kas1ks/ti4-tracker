/**
 * Online milty party rooms can reopen from local session.
 */
import { describe, expect, it, beforeEach } from 'vitest';
import { parseRoomPublicView } from './roomContract.ts';
import { loadRoomSession, saveRoomSession, clearRoomSession } from './roomSession.js';

function memoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
    clear: () => map.clear(),
  };
}

function isUsableSnapshot(snap) {
  if (!snap || typeof snap !== 'object') return false;
  if (snap.partyEnded) return false;
  return !!(snap.roomId || snap.state || snap.milty);
}

beforeEach(() => {
  globalThis.localStorage = memoryStorage();
  clearRoomSession();
});

describe('online milty room restore', () => {
  it('accepts party milty snapshot with null state', () => {
    const snap = {
      roomId: '4QMYTR',
      seq: 0,
      state: null,
      partyEnded: false,
      milty: { draftId: 'VAQGDE', status: 'drafting' },
      phase: 'milty',
      claimedSeats: [],
    };
    expect(isUsableSnapshot(snap)).toBe(true);
    expect(parseRoomPublicView(snap)).toMatchObject({ roomId: '4QMYTR', state: null });
  });

  it('rejects ended party even if milty fields remain', () => {
    expect(isUsableSnapshot({
      roomId: '4QMYTR',
      state: null,
      partyEnded: true,
      milty: { draftId: 'VAQGDE', status: 'drafting' },
    })).toBe(false);
  });

  it('persists milty phase in room session for reopen', () => {
    saveRoomSession({
      roomId: '4QMYTR',
      hostKey: 'hk',
      sessionToken: 'tok',
      role: 'admin',
      seatPlayerId: null,
      seq: 0,
      phase: 'milty',
      milty: { draftId: 'VAQGDE', status: 'drafting' },
      miltyAdminSecret: 'adm',
    });
    const saved = loadRoomSession();
    expect(saved.roomId).toBe('4QMYTR');
    expect(saved.phase).toBe('milty');
    expect(saved.milty).toEqual({ draftId: 'VAQGDE', status: 'drafting' });
  });
});

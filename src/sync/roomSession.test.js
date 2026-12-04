import { describe, expect, it, beforeEach } from 'vitest';
import {
  ROOM_SESSION_KEY,
  ROOM_SHARE_KEY,
  WAS_LIVE_ROOM_KEY,
  clearRoomSession,
  clearRoomShare,
  clearWasLiveRoom,
  loadRoomSession,
  loadRoomShare,
  loadWasLiveRoom,
  saveRoomSession,
  saveRoomShare,
} from './roomSession.js';

function memoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
    clear: () => map.clear(),
    get size() { return map.size; },
  };
}

beforeEach(() => {
  globalThis.localStorage = memoryStorage();
});

describe('roomSession', () => {
  it('round-trips a session', () => {
    saveRoomSession({
      roomId: 'abc123',
      hostKey: 'hk',
      sessionToken: 'st',
      role: 'admin',
      seatPlayerId: null,
      seq: 4,
      phase: 'milty',
      milty: { draftId: 'abc123', status: 'drafting', adminSecret: 'secret' },
    });
    expect(loadRoomSession()).toEqual({
      roomId: 'ABC123',
      hostKey: 'hk',
      sessionToken: 'st',
      role: 'admin',
      seatPlayerId: null,
      seq: 4,
      miltySecret: null,
      miltyAdminSecret: null,
      seatSecret: null,
      phase: 'milty',
      milty: { draftId: 'ABC123', status: 'drafting' },
    });
    expect(localStorage.getItem(ROOM_SESSION_KEY)).toBeTruthy();
  });

  it('persists player seatSecret inside the session blob', () => {
    saveRoomSession({
      roomId: 'ply001',
      hostKey: null,
      sessionToken: 'tok',
      role: 'player',
      seatPlayerId: 2,
      seatSecret: 'abcd1234',
      phase: 'milty',
      milty: { draftId: 'draft1', status: 'drafting' },
    });
    expect(loadRoomSession()).toMatchObject({
      roomId: 'PLY001',
      role: 'player',
      seatPlayerId: 2,
      seatSecret: 'abcd1234',
    });
  });

  it('clears on leave', () => {
    saveRoomSession({
      roomId: 'XYZ999',
      hostKey: null,
      sessionToken: 'tok',
      role: 'player',
      seatPlayerId: 2,
    });
    clearRoomSession();
    expect(loadRoomSession()).toBeNull();
  });

  it('ignores garbage', () => {
    localStorage.setItem(ROOM_SESSION_KEY, '{nope');
    expect(loadRoomSession()).toBeNull();
  });

  it('stores share codes and marks was-live on session save', () => {
    saveRoomSession({
      roomId: 'rjan6y',
      hostKey: 'host-secret',
      sessionToken: 'tok',
      role: 'admin',
      seatPlayerId: null,
    });
    expect(loadWasLiveRoom()).toBe('RJAN6Y');
    expect(localStorage.getItem(WAS_LIVE_ROOM_KEY)).toBe('RJAN6Y');

    saveRoomShare({
      roomId: 'rjan6y',
      hostKey: 'host-secret',
      role: 'admin',
    });
    expect(loadRoomShare()?.roomId).toBe('RJAN6Y');
    clearRoomShare();
    clearWasLiveRoom();
    expect(loadRoomShare()).toBeNull();
    expect(loadWasLiveRoom()).toBeNull();
  });
});

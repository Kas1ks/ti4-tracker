import { describe, expect, it, beforeEach } from 'vitest';
import {
  clearPlayerAnchor,
  loadPlayerAnchor,
  savePlayerAnchor,
} from './playerAnchor.js';

function memoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
    clear: () => map.clear(),
  };
}

beforeEach(() => {
  globalThis.localStorage = memoryStorage();
  clearPlayerAnchor();
});

describe('playerAnchor', () => {
  it('round-trips sessionToken for milty without requiring seatSecret', () => {
    savePlayerAnchor({
      roomId: 'ab12cd',
      sessionToken: 'tok-live',
      role: 'player',
      seatPlayerId: 2,
      miltySecret: 'ms',
      phase: 'milty',
      milty: { draftId: 'draft1', status: 'drafting' },
    });
    expect(loadPlayerAnchor()).toEqual({
      roomId: 'AB12CD',
      sessionToken: 'tok-live',
      role: 'player',
      seatPlayerId: 2,
      seatSecret: null,
      miltySecret: 'ms',
      phase: 'milty',
      milty: { draftId: 'DRAFT1', status: 'drafting' },
      seq: 0,
    });
  });

  it('rejects anchors without sessionToken', () => {
    savePlayerAnchor({
      roomId: 'AB12CD',
      sessionToken: '',
      role: 'player',
      seatPlayerId: 1,
      seatSecret: 'ABCD1234',
    });
    expect(loadPlayerAnchor()).toBeNull();
  });
});

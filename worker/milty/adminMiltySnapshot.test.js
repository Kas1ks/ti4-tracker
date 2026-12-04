import { describe, expect, it } from 'vitest';
import {
  adminMiltySnapshotHasSecrets,
  buildAdminMiltySnapshot,
} from './adminMiltySnapshot.js';

describe('buildAdminMiltySnapshot', () => {
  it('builds a room-like card without secrets', () => {
    const draft = {
      id: 'ABC123',
      done: false,
      seq: 4,
      createdAt: Date.now() - 60_000,
      lastActivityAt: Date.now() - 5_000,
      settings: { gameName: 'Стол' },
      playerOrder: ['p1', 'p2'],
      players: {
        p1: { id: 'p1', name: 'Анна', claimed: true, faction: 'sol', slice: null, position: null, secret: 'leak' },
        p2: { id: 'p2', name: 'Борис', claimed: false, faction: null, slice: null, position: null },
      },
      currentPlayerId: 'p1',
      log: [{ playerId: 'p1', category: 'faction', value: 'sol' }],
      adminSecret: 'should-not-appear',
    };

    const snap = buildAdminMiltySnapshot(draft, {
      sseCount: 2,
      expiresAtMs: Date.now() + 3_600_000,
    });

    expect(snap).toMatchObject({
      id: 'ABC123',
      live: true,
      done: false,
      gameName: 'Стол',
      claimedCount: 1,
      playersTotal: 2,
      sseCount: 2,
    });
    expect(snap.progress.currentPlayerName).toBe('Анна');
    expect(snap.seats[0].claimed).toBe(true);
    expect(adminMiltySnapshotHasSecrets(snap)).toBe(false);
    expect(JSON.stringify(snap)).not.toContain('should-not-appear');
    expect(JSON.stringify(snap)).not.toContain('leak');
  });
});

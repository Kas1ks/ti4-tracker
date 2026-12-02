import { describe, expect, it, beforeEach } from 'vitest';
import { generateKingPool } from './generateKingPool.js';
import { allKings } from './kings.js';
import { RECENT_KINGS_KEY, readRecentKingIds, rememberKingIds } from './kingHistory.js';
import { createFallDraft } from './draft.js';

const seats = (n = 3) => Array.from({ length: n }, (_, i) => ({
  id: i + 1,
  name: `Игрок ${i + 1}`,
}));

const memoryStorage = () => {
  const map = new Map();
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: (key) => map.delete(key),
    clear: () => map.clear(),
  };
};

describe('generateKingPool', () => {
  it('returns the requested number of unique kings', () => {
    const pool = generateKingPool({ count: 5, seed: 42 });
    expect(pool).toHaveLength(5);
    expect(new Set(pool).size).toBe(5);
  });

  it('prefers kings that were not in the previous pool', () => {
    const first = generateKingPool({ count: 5, seed: 11 });
    const second = generateKingPool({
      count: 5,
      seed: 99,
      excludeIds: first,
    });
    const firstSet = new Set(first);
    const overlap = second.filter((id) => firstSet.has(id));
    // 8 kings total → at most 2 must overlap when dealing 5 after excluding 5.
    expect(overlap.length).toBeLessThanOrEqual(2);
    expect(second).toHaveLength(5);
  });

  it('forces the unused king into the next 7-king pool', () => {
    const allIds = allKings().map((king) => king.id);
    const first = generateKingPool({ count: 7, seed: 3 });
    const missing = allIds.find((id) => !first.includes(id));
    expect(missing).toBeTruthy();
    const second = generateKingPool({
      count: 7,
      seed: 4,
      excludeIds: first,
    });
    expect(second).toContain(missing);
  });
});

describe('kingHistory across Fall draft creates', () => {
  beforeEach(() => {
    globalThis.localStorage = memoryStorage();
  });

  it('remembers dealt kings and feeds them into the next live create', () => {
    const first = createFallDraft({ players: seats(3), kingCount: 5 });
    expect(first.kingPool).toHaveLength(5);
    expect(readRecentKingIds().slice(0, 5).sort()).toEqual([...first.kingPool].sort());

    const second = createFallDraft({ players: seats(3), kingCount: 5 });
    const firstSet = new Set(first.kingPool);
    const overlap = second.kingPool.filter((id) => firstSet.has(id));
    expect(overlap.length).toBeLessThanOrEqual(2);
  });

  it('keeps seeded drafts deterministic and outside history', () => {
    rememberKingIds(['ruby', 'aur', 'avarice', 'lakoe', 'saint']);
    const a = createFallDraft({ players: seats(3), seed: 11, kingCount: 5 });
    const b = createFallDraft({ players: seats(3), seed: 11, kingCount: 5 });
    expect(a.kingPool).toEqual(b.kingPool);
    expect(readRecentKingIds().slice(0, 5)).toEqual(['ruby', 'aur', 'avarice', 'lakoe', 'saint']);
  });
});

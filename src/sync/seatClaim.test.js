import { describe, expect, it } from 'vitest';
import { isSeatClaimed, isSeatHeld } from './seatClaim.js';

describe('seatClaim', () => {
  it('detects claimed seats by string or number id', () => {
    expect(isSeatClaimed(1, [1, 2])).toBe(true);
    expect(isSeatClaimed('1', [1, 2])).toBe(true);
    expect(isSeatClaimed(3, [1, 2])).toBe(false);
    expect(isSeatClaimed(1, [])).toBe(false);
    expect(isSeatClaimed(null, [1])).toBe(false);
  });

  it('treats kicked free seats as not held', () => {
    expect(isSeatHeld(1, [], [])).toBe(false);
    expect(isSeatHeld(1, [], [1])).toBe(true);
    expect(isSeatHeld(1, [1], [])).toBe(true);
  });
});

import { describe, expect, it, beforeEach } from 'vitest';
import {
  clearLastStandaloneRoute,
  isSoloMiltyDraftPath,
  loadLastStandaloneRoute,
  saveLastStandaloneRoute,
} from './lastStandaloneRoute.js';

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
  clearLastStandaloneRoute();
});

describe('lastStandaloneRoute', () => {
  it('remembers solo milty draft paths', () => {
    saveLastStandaloneRoute('/milty/ab12cd?admin=x');
    expect(loadLastStandaloneRoute()).toBe('/milty/ab12cd');
    expect(isSoloMiltyDraftPath('/milty/AB12CD')).toBe(true);
  });

  it('ignores hub and create routes', () => {
    saveLastStandaloneRoute('/milty');
    expect(loadLastStandaloneRoute()).toBeNull();
    saveLastStandaloneRoute('/');
    expect(loadLastStandaloneRoute()).toBeNull();
  });
});

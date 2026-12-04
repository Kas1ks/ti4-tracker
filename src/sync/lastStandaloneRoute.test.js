import { describe, expect, it, beforeEach, vi } from 'vitest';
import { ROOM_SESSION_KEY } from './roomSession.js';
import {
  clearLastStandaloneRoute,
  isSoloMiltyDraftPath,
  loadLastStandaloneRoute,
  restoreLastStandaloneRouteOnBoot,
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

describe('restoreLastStandaloneRouteOnBoot', () => {
  function installWindow({
    pathname = '/',
    replaceState = vi.fn(),
    standalone = true,
  } = {}) {
    const replace = replaceState;
    globalThis.window = {
      location: { pathname },
      history: { state: null, replaceState: replace },
      navigator: { standalone },
      matchMedia: () => ({ matches: standalone, addEventListener: () => {} }),
    };
    return replace;
  }

  it('rewrites / to last milty in PWA when no party session', () => {
    saveLastStandaloneRoute('/milty/zz99aa');
    const replaceState = installWindow({ pathname: '/', standalone: true });
    expect(restoreLastStandaloneRouteOnBoot()).toBe(true);
    expect(replaceState).toHaveBeenCalledWith(null, '', '/milty/zz99aa');
  });

  it('does not rewrite in a normal browser tab', () => {
    saveLastStandaloneRoute('/milty/zz99aa');
    const replaceState = installWindow({ pathname: '/', standalone: false });
    expect(restoreLastStandaloneRouteOnBoot()).toBe(false);
    expect(replaceState).not.toHaveBeenCalled();
  });

  it('does not steal reopen from a party room session', () => {
    saveLastStandaloneRoute('/milty/zz99aa');
    localStorage.setItem(ROOM_SESSION_KEY, JSON.stringify({ roomId: 'ROOM01' }));
    const replaceState = installWindow({ pathname: '/', standalone: true });
    expect(restoreLastStandaloneRouteOnBoot()).toBe(false);
    expect(replaceState).not.toHaveBeenCalled();
  });
});

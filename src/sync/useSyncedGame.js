import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { clearGameState, loadGameState, saveGameState, stampGameState } from '../game/gameState';
import { reduceGame } from '../game/gameEvents';
import { can, ROLES, authorizeAction } from './permissions';
import {
  clearRoomSession,
  clearRoomShare,
  clearWasLiveRoom,
  loadRoomSession,
  loadRoomShare,
  loadWasLiveRoom,
  markWasLiveRoom,
  requestRoomStoragePersist,
  saveRoomSession,
  saveRoomShare,
} from './roomSession';
import {
  LOCAL_ONLY_ACTIONS,
  createRoom,
  claimHostSession,
  fetchRoomSnapshot,
  joinRoom,
  postRoomAction,
  promoteMiltyRoom,
  releaseSeat as releaseSeatApi,
  claimHostSeat as claimHostSeatApi,
  subscribeRoom,
} from './roomApi';
import { loadSeatSecret, saveSeatSecret, clearSeatSecret } from './seatSecrets';
import { isSeatClaimed, isSeatHeld } from './seatClaim';
import {
  clearPlayerAnchor,
  loadPlayerAnchor,
  savePlayerAnchor,
} from './playerAnchor';
import { listRecentRooms, rememberRecentRoom } from './recentRooms';
import {
  popUndoSnapshot,
  pushUndoSnapshot,
  undoStackDepth,
} from './undoStack';
import { parseRoomActionResult, parseRoomPublicView } from './roomContract';
import { shouldApplySeq, softAuthorizeOptimistic } from './seqGate';

function syncedReducer(state, action) {
  // Online milty lobbies have null server state — never wipe the local board to null.
  if (action?.type === '__REPLACE__') return action.state ?? state;
  return reduceGame(state, action);
}

function playerGateMessage(error) {
  switch (error) {
    case 'victory-locked':
      return 'Партия остановлена: достигнута цель ПО. Дождитесь хоста.';
    case 'not-your-turn':
      return 'Сейчас не ваш ход.';
    case 'strategy-required':
      return 'Сначала нужно сыграть все карты стратегий.';
    case 'strategy-resolving':
      return 'Сначала завершите розыгрыш стратегии.';
    case 'imperial-claim':
      return 'Сначала завершите заявку Imperial.';
    case 'color-taken':
      return 'Этот цвет уже занят.';
    case 'game-active':
      return 'Цвет можно выбрать только до начала партии.';
    case 'not-your-seat':
      return 'Можно менять только своё место.';
    case 'wrong-secret-phase':
      return 'Эту секретку нельзя засчитать сейчас (нужна фаза действия / статуса / политики).';
    case 'secret-not-in-hand':
      return 'Этой секретки нет в вашей руке.';
    case 'secret-cap':
      return 'Лимит сыгранных секретных целей.';
    case 'forbidden':
      return 'Это действие сейчас недоступно.';
    default:
      return error ? String(error) : 'Действие отклонено.';
  }
}

/**
 * Solo or live-room session with roles (admin / player / viewer).
 */
function loadInitialSyncedGame() {
  const session = loadRoomSession();
  const state = loadGameState();
  // Orphan mid-game copy with no session — drop the board, but keep share /
  // wasLive / seat secrets so PWA reopen can reclaim the room.
  if (state?.isGameActive && !session?.roomId && (loadWasLiveRoom() || loadRoomShare())) {
    clearGameState();
    return loadGameState();
  }
  return state;
}

function loadHydratedRoom() {
  const saved = loadRoomSession();
  if (!saved?.roomId) return null;
  const seatSecret = saved.seatSecret
    || loadSeatSecret(saved.roomId, saved.seatPlayerId)
    || null;
  if (seatSecret && saved.seatPlayerId != null) {
    saveSeatSecret(saved.roomId, saved.seatPlayerId, seatSecret);
  }
  return {
    roomId: saved.roomId,
    hostKey: saved.hostKey,
    sessionToken: saved.sessionToken,
    role: saved.role || ROLES.VIEWER,
    seatPlayerId: saved.seatPlayerId ?? null,
    seatSecret,
    seq: saved.seq || 0,
    claimedSeats: [],
    milty: saved.milty || null,
    phase: saved.phase || (saved.milty?.status === 'drafting' ? 'milty' : 'setup'),
    miltySecret: saved.miltySecret || null,
    miltyAdminSecret: saved.miltyAdminSecret || null,
    hostOnline: true,
  };
}

function persistPlayerAnchorFromRoom(live) {
  if (!live?.roomId || !live.sessionToken) return;
  if (live.role === ROLES.ADMIN || live.hostKey) return;
  const seatSecret = live.seatSecret
    || (live.seatPlayerId != null ? loadSeatSecret(live.roomId, live.seatPlayerId) : null)
    || null;
  if (seatSecret && live.seatPlayerId != null) {
    saveSeatSecret(live.roomId, live.seatPlayerId, seatSecret);
  }
  // Milty may never show a seat code — sessionToken is what reopen needs.
  savePlayerAnchor({
    roomId: live.roomId,
    sessionToken: live.sessionToken,
    role: live.role || ROLES.PLAYER,
    seatPlayerId: live.seatPlayerId ?? null,
    seatSecret,
    miltySecret: live.miltySecret || null,
    phase: live.phase || null,
    milty: live.milty || null,
    seq: typeof live.seq === 'number' ? live.seq : 0,
  });
}

export function useSyncedGame() {
  const [game, setGame] = useReducer(syncedReducer, null, loadInitialSyncedGame);
  const [room, setRoom] = useState(loadHydratedRoom);
  // Session in localStorage → already "live" for UI (new tab / PWA reopen).
  // Background snapshot only refreshes state; it must not bounce through hub.
  const [roomStatus, setRoomStatus] = useState(() => {
    if (loadRoomSession()?.roomId) return 'live';
    if (loadWasLiveRoom() || loadRoomShare()?.roomId || loadPlayerAnchor()?.roomId) {
      return 'connecting';
    }
    return 'solo';
  });
  /** Wi‑Fi codes while a live session exists (cleared when the room dies). */
  const [roomShare, setRoomShare] = useState(() => {
    const saved = loadRoomSession();
    const existing = loadRoomShare();
    if (!saved?.roomId) {
      // Keep share codes for reopen reclaim when session was wiped.
      return existing;
    }
    if (existing?.roomId === saved.roomId) return existing;
    const share = {
      roomId: saved.roomId,
      hostKey: saved.hostKey || null,
      role: saved.role || null,
    };
    saveRoomShare(share);
    return share;
  });
  const [roomError, setRoomError] = useState(null);
  /** SSE link: 'idle' | 'open' | 'reconnecting' | 'closed' */
  const [syncLink, setSyncLink] = useState('idle');
  /** Bump to tear down + recreate EventSource (phone unlock / zombie SSE). */
  const [sseGeneration, setSseGeneration] = useState(0);
  const hiddenAtRef = useRef(0);
  const resumeInFlightRef = useRef(false);
  const [canUndo, setCanUndo] = useState(false);
  /** Live milty draft payload from room SSE (in-room draft sync fallback). */
  const [miltyLiveDraft, setMiltyLiveDraft] = useState(null);
  const seqRef = useRef(loadRoomSession()?.seq || 0);
  const roomRef = useRef(room);
  const gameRef = useRef(game);
  const soloUndoStackRef = useRef([]);
  /** Bumped on leave / reset so in-flight join/restore cannot reattach. */
  const sessionGenRef = useRef(0);
  gameRef.current = game;

  const clearSoloUndo = useCallback(() => {
    soloUndoStackRef.current = [];
    setCanUndo(false);
  }, []);

  /** Apply server/SSE state only if seq is not older than what we already have. */
  const applyAuthoritativeState = useCallback((seq, state, extras = {}) => {
    if (!state) return false;
    if (!roomRef.current?.roomId) return false;
    if (!shouldApplySeq(seq, seqRef.current)) return false;
    if (typeof seq === 'number') {
      seqRef.current = seq;
    }
    setGame({ type: '__REPLACE__', state });
    if (typeof extras.canUndo === 'boolean') {
      setCanUndo(extras.canUndo);
    }
    setRoom(prev => (prev ? {
      ...prev,
      seq: typeof seq === 'number' ? seq : prev.seq,
      claimedSeats: extras.claimedSeats ?? prev.claimedSeats,
      securedSeats: extras.securedSeats ?? prev.securedSeats,
      milty: extras.milty !== undefined ? extras.milty : prev.milty,
      phase: extras.phase !== undefined ? extras.phase : prev.phase,
      hostOnline: typeof extras.hostOnline === 'boolean' ? extras.hostOnline : prev.hostOnline,
    } : prev));
    return true;
  }, []);

  // Debounce + idle persist so rapid dispatches don't thrash localStorage.
  useEffect(() => {
    let idleId = 0;
    const timeoutId = window.setTimeout(() => {
      const persist = () => saveGameState(stampGameState(game));
      if (typeof requestIdleCallback === 'function') {
        idleId = requestIdleCallback(persist, { timeout: 400 });
      } else {
        persist();
      }
    }, 250);
    return () => {
      window.clearTimeout(timeoutId);
      if (idleId && typeof cancelIdleCallback === 'function') {
        cancelIdleCallback(idleId);
      }
    };
  }, [game]);

  // Flush latest state on leave / unmount so debounced writes are not lost.
  // PWA process kill often skips React unmount and sometimes pagehide —
  // visibility hidden is the reliable signal after "свернуть", before swipe-kill.
  useEffect(() => {
    const flush = () => {
      try {
        saveGameState(stampGameState(gameRef.current));
      } catch {
        /* ignore quota / private-mode failures */
      }
      try {
        const live = roomRef.current;
        if (live?.roomId) {
          const seatSecret = live.seatSecret
            || loadSeatSecret(live.roomId, live.seatPlayerId)
            || null;
          saveRoomSession({ ...live, seatSecret });
          persistPlayerAnchorFromRoom({ ...live, seatSecret });
          if (live.hostKey || live.role === ROLES.ADMIN || live.role === 'admin') {
            saveRoomShare({
              roomId: live.roomId,
              hostKey: live.hostKey || null,
              role: live.role || ROLES.ADMIN,
            });
          }
        }
      } catch {
        /* ignore quota / private-mode failures */
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    window.addEventListener('pagehide', flush);
    window.addEventListener('freeze', flush);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', flush);
      window.removeEventListener('freeze', flush);
      document.removeEventListener('visibilitychange', onVisibility);
      flush();
    };
  }, []);

  // Ask Chrome/Android not to evict localStorage when the PWA process dies.
  // Active games can still look "restored" from ti4_game; milty cannot.
  useEffect(() => {
    if (!room?.roomId) return undefined;
    requestRoomStoragePersist();
    return undefined;
  }, [room?.roomId]);

  useEffect(() => {
    roomRef.current = room;
    if (room?.roomId) {
      const seatSecret = room.seatSecret
        || loadSeatSecret(room.roomId, room.seatPlayerId)
        || null;
      if (seatSecret && room.seatPlayerId != null) {
        saveSeatSecret(room.roomId, room.seatPlayerId, seatSecret);
      }
      saveRoomSession({ ...room, seatSecret });
      persistPlayerAnchorFromRoom({ ...room, seatSecret });
      // Persist share codes whenever we know them (host key especially).
      if (room.hostKey || room.role === ROLES.ADMIN || room.role === 'admin') {
        const share = {
          roomId: room.roomId,
          hostKey: room.hostKey || null,
          role: room.role || ROLES.ADMIN,
        };
        saveRoomShare(share);
        setRoomShare(share);
      } else if (room.roomId) {
        const share = {
          roomId: room.roomId,
          hostKey: null,
          role: room.role || null,
        };
        saveRoomShare(share);
        setRoomShare(share);
      }
    }
  }, [room]);

  // After refresh / PWA reopen: restore session without hanging on "Подключение…".
  // Critical: never open SSE or reclaim while status is still "connecting" —
  // reclaim revokes the previous sessionToken and would eject the live SSE.
  useEffect(() => {
    const gen = sessionGenRef.current;
    let cancelled = false;

    const sleep = (ms) => new Promise((resolve) => {
      setTimeout(resolve, ms);
    });

    const isGoneError = (err) => {
      const code = String(err?.message || err || '');
      return code === 'not-found'
        || code === 'party-ended'
        || code === 'http-404'
        || code.includes('not-found')
        || code.includes('party-ended');
    };

    /** Room is gone for real — drop local party copy. */
    const wipeGoneRoom = (message) => {
      if (cancelled || sessionGenRef.current !== gen) return;
      clearRoomSession();
      clearRoomShare();
      clearWasLiveRoom();
      clearGameState();
      clearSoloUndo();
      roomRef.current = null;
      setRoom(null);
      setRoomShare(null);
      setRoomStatus('solo');
      setGame({ type: 'RESET_GAME' });
      setSyncLink('idle');
      setRoomError(message);
    };

    /** Snapshot may omit `state` during milty lobby (createRoom(null)). */
    const isUsableSnapshot = (snap) => {
      if (!snap || typeof snap !== 'object') return false;
      if (snap.partyEnded) return false;
      return !!(snap.roomId || snap.state || snap.milty);
    };

    const enterLive = (next, { state, canUndo: undoFlag, seq } = {}) => {
      if (cancelled || sessionGenRef.current !== gen) return false;
      if (state) setGame({ type: '__REPLACE__', state });
      if (typeof undoFlag === 'boolean') setCanUndo(undoFlag);
      if (typeof seq === 'number') seqRef.current = seq;
      roomRef.current = next;
      setRoom(next);
      saveRoomSession(next);
      rememberRecentRoom({
        roomId: next.roomId,
        role: next.role,
        seatPlayerId: next.seatPlayerId,
      });
      setRoomStatus('live');
      setRoomError(null);
      return true;
    };

    const roomFromSaved = (saved, snap = null) => {
      const prev = roomRef.current;
      const phaseFromSnap = snap?.phase
        || (snap?.milty?.status === 'drafting' ? 'milty' : null);
      const phaseFromSaved = saved.phase
        || (saved.milty?.status === 'drafting' ? 'milty' : null);
      return {
        roomId: saved.roomId,
        hostKey: saved.hostKey,
        sessionToken: saved.sessionToken,
        role: saved.role || ROLES.VIEWER,
        seatPlayerId: saved.seatPlayerId ?? null,
        seatSecret: loadSeatSecret(saved.roomId, saved.seatPlayerId),
        seq: typeof snap?.seq === 'number' ? snap.seq : (saved.seq || 0),
        claimedSeats: snap?.claimedSeats || prev?.claimedSeats || [],
        milty: snap?.milty ?? prev?.milty ?? saved.milty ?? null,
        phase: phaseFromSnap || prev?.phase || phaseFromSaved || 'setup',
        miltySecret: saved.miltySecret || null,
        miltyAdminSecret: saved.miltyAdminSecret || null,
        hostOnline: snap ? snap.hostOnline !== false : (prev?.hostOnline !== false),
      };
    };

    const reclaimPlayerSeat = async (roomId, seatPlayerId) => {
      const secret = loadSeatSecret(roomId, seatPlayerId);
      if (!secret || seatPlayerId == null) return null;
      // Host kick clears claim+secret on the server. Never silent-grab that free
      // seat with a stale local code — that left a ghost "player" on an empty seat.
      try {
        const snap = await fetchRoomSnapshot(roomId);
        if (!isSeatHeld(seatPlayerId, snap?.claimedSeats, snap?.securedSeats)) {
          clearSeatSecret(roomId, seatPlayerId);
          return null;
        }
      } catch {
        /* join below still enforces seat-secret when the seat is held */
      }
      const joined = await joinRoom(roomId, {
        role: ROLES.PLAYER,
        seatPlayerId,
        seatSecret: secret,
      });
      if (joined.seatSecret && joined.seatPlayerId != null) {
        saveSeatSecret(joined.roomId || roomId, joined.seatPlayerId, joined.seatSecret);
      }
      return joined;
    };

    const applyJoined = (joined, roomId, extras = {}) => {
      const id = joined.roomId || roomId;
      return enterLive({
        roomId: id,
        hostKey: extras.hostKey || null,
        sessionToken: joined.sessionToken,
        role: joined.role || ROLES.PLAYER,
        seatPlayerId: joined.seatPlayerId ?? extras.seatPlayerId ?? null,
        seatSecret: joined.seatSecret || loadSeatSecret(id, joined.seatPlayerId) || null,
        seq: joined.seq || 0,
        claimedSeats: joined.claimedSeats || [],
        milty: joined.milty || null,
        phase: joined.phase || (joined.milty?.status === 'drafting' ? 'milty' : 'setup'),
        miltySecret: joined.miltySecret || extras.miltySecret || null,
        miltyAdminSecret: extras.miltyAdminSecret || null,
        hostOnline: joined.hostOnline !== false,
      }, {
        state: joined.state,
        canUndo: typeof joined.canUndo === 'boolean' ? joined.canUndo : undefined,
        seq: joined.seq || 0,
      });
    };

    /**
     * Soft restore only: keep the existing sessionToken.
     * Never reclaim/claim-host during boot — those revoke the old token, and a
     * timed-out request can still finish on the server and eject this client.
     */
    const enterLiveFromSaved = (saved, snap) => {
      const view = snap ? parseRoomPublicView(snap) : null;
      return enterLive(roomFromSaved(saved, snap), {
        state: snap?.state || gameRef.current || loadGameState(),
        canUndo: typeof snap?.canUndo === 'boolean'
          ? snap.canUndo
          : (typeof view?.canUndo === 'boolean' ? view.canUndo : undefined),
        seq: typeof snap?.seq === 'number' ? snap.seq : (saved.seq || 0),
      });
    };

    const withTimeout = (promise, ms) => new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('timeout')), ms);
      promise.then(
        (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        (err) => {
          clearTimeout(timer);
          reject(err);
        },
      );
    });

    const restoreFromSaved = async (saved) => {
      setRoomError(null);
      // Instant: new tab / PWA reopen must not flash the hub while snapshot loads.
      enterLiveFromSaved(saved, null);

      const delays = [0, 450, 1100];
      for (let i = 0; i < delays.length; i += 1) {
        if (cancelled || sessionGenRef.current !== gen) return;
        if (delays[i]) await sleep(delays[i]);
        if (cancelled || sessionGenRef.current !== gen) return;
        try {
          const next = await withTimeout(
            fetchRoomSnapshot(saved.roomId, {
              sessionToken: saved.sessionToken,
            }),
            4000,
          );
          if (cancelled || sessionGenRef.current !== gen) return;
          // Only a confirmed ended party drops the local session.
          if (next?.partyEnded) {
            wipeGoneRoom('Комната недоступна: party-ended');
            return;
          }
          // Host kick / seat release: player session must die — do not keep a
          // ghost client on an empty seat after process kill or missed SSE.
          const savedRole = saved.role || ROLES.VIEWER;
          if (
            savedRole === ROLES.PLAYER
            && saved.seatPlayerId != null
            && Array.isArray(next?.claimedSeats)
            && !isSeatHeld(saved.seatPlayerId, next.claimedSeats, next?.securedSeats)
          ) {
            clearSeatSecret(saved.roomId, saved.seatPlayerId);
            clearPlayerAnchor();
            rememberRecentRoom({
              roomId: saved.roomId,
              role: null,
              seatPlayerId: null,
            });
            wipeGoneRoom('Хост освободил ваше место. Войдите снова по коду комнаты.');
            return;
          }
          if (!isUsableSnapshot(next)) continue;
          enterLiveFromSaved(saved, next);
          return;
        } catch (err) {
          // Transient not-found / offline / timeout: keep the live local session.
          if (String(err?.message || err).includes('party-ended')) {
            wipeGoneRoom(`Комната недоступна: ${err.message || err}`);
            return;
          }
        }
      }
    };

    const bootstrapMissingSession = async () => {
      const candidates = [];
      const wasLiveId = loadWasLiveRoom();
      const share = loadRoomShare();
      if (wasLiveId) {
        const recent = listRecentRooms().find((r) => r.roomId === wasLiveId);
        candidates.push({
          roomId: wasLiveId,
          seatPlayerId: recent?.seatPlayerId ?? null,
          hostKey: share?.roomId === wasLiveId ? share.hostKey : null,
        });
      }
      for (const recent of listRecentRooms()) {
        if (candidates.some((c) => c.roomId === recent.roomId)) continue;
        candidates.push({
          roomId: recent.roomId,
          seatPlayerId: recent.seatPlayerId ?? null,
          hostKey: null,
        });
      }
      if (share?.roomId && share.hostKey && !candidates.some((c) => c.roomId === share.roomId)) {
        candidates.push({
          roomId: share.roomId,
          seatPlayerId: null,
          hostKey: share.hostKey,
        });
      }

      const actionable = candidates.filter((c) => (
        c.hostKey || (c.seatPlayerId != null && loadSeatSecret(c.roomId, c.seatPlayerId))
      )).slice(0, 3);
      if (actionable.length === 0) return false;

      setRoomStatus('connecting');
      setRoomError('Восстановление места…');

      for (const candidate of actionable) {
        if (cancelled || sessionGenRef.current !== gen) return false;
        if (candidate.hostKey) {
          try {
            const claimed = await withTimeout(
              claimHostSession(candidate.roomId, { hostKey: candidate.hostKey }),
              4000,
            );
            if (claimed) {
              return applyJoined(claimed, candidate.roomId, {
                hostKey: claimed.hostKey || candidate.hostKey,
                miltyAdminSecret: claimed.miltyAdminSecret,
              });
            }
          } catch (err) {
            if (isGoneError(err)) continue;
          }
        }
        if (candidate.seatPlayerId != null && loadSeatSecret(candidate.roomId, candidate.seatPlayerId)) {
          try {
            const joined = await withTimeout(
              reclaimPlayerSeat(candidate.roomId, candidate.seatPlayerId),
              4000,
            );
            if (joined) return applyJoined(joined, candidate.roomId);
          } catch (err) {
            if (isGoneError(err)) continue;
          }
        }
      }

      clearWasLiveRoom();
      return false;
    };

    (async () => {
      let saved = loadRoomSession();
      // PWA kill can drop ti4_room_session while the player anchor (sessionToken
      // + milty fields) remains — milty has no user-facing seat code to reclaim.
      if (!saved?.roomId) {
        const anchor = loadPlayerAnchor();
        if (anchor?.roomId && anchor.sessionToken) {
          saved = {
            roomId: anchor.roomId,
            hostKey: null,
            sessionToken: anchor.sessionToken,
            role: anchor.role || ROLES.PLAYER,
            seatPlayerId: anchor.seatPlayerId ?? null,
            seq: anchor.seq || 0,
            miltySecret: anchor.miltySecret || null,
            miltyAdminSecret: null,
            seatSecret: anchor.seatSecret || null,
            phase: anchor.phase || null,
            milty: anchor.milty || null,
          };
          saveRoomSession(saved);
          if (anchor.seatSecret && anchor.seatPlayerId != null) {
            saveSeatSecret(anchor.roomId, anchor.seatPlayerId, anchor.seatSecret);
          }
          rememberRecentRoom({
            roomId: anchor.roomId,
            role: saved.role,
            seatPlayerId: saved.seatPlayerId,
          });
          markWasLiveRoom(anchor.roomId);
        }
      }
      if (saved?.roomId) {
        await restoreFromSaved(saved);
        return;
      }
      const recovered = await bootstrapMissingSession();
      if (!recovered && !cancelled && sessionGenRef.current === gen) {
        setRoomStatus('solo');
        setRoomError(null);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [clearSoloUndo]);

  useEffect(() => {
    // Do not open SSE while restoring — boot must finish before the live link.
    if (!room?.roomId || roomStatus !== 'live') return undefined;

    const ejectStaleSession = (message, { clearSeat = false } = {}) => {
      const current = roomRef.current;
      if (clearSeat && current?.roomId && current.seatPlayerId != null) {
        // Drop saved seat code so a host kick cannot silent-rejoin without typing it.
        clearSeatSecret(current.roomId, current.seatPlayerId);
        clearPlayerAnchor();
        rememberRecentRoom({
          roomId: current.roomId,
          role: null,
          seatPlayerId: null,
        });
      }
      sessionGenRef.current += 1;
      roomRef.current = null;
      clearRoomSession();
      clearRoomShare();
      clearWasLiveRoom();
      setRoom(null);
      setRoomShare(null);
      setRoomStatus('solo');
      clearSoloUndo();
      setGame({ type: 'RESET_GAME' });
      setRoomError(message);
      setSyncLink('idle');
    };

    const unsubscribe = subscribeRoom(
      room.roomId,
      (msg) => {
      if (msg.type === 'seats') {
        const current = roomRef.current;
        const revoked = msg.revokedSessionToken
          && current?.sessionToken === msg.revokedSessionToken;
        if (revoked && current?.role === ROLES.ADMIN) {
          clearGameState();
          ejectStaleSession(
            msg.hostMoved
              ? 'Хост перенесён на другое устройство.'
              : 'Сессия хоста устарела. Войдите снова с кодом хоста.',
          );
          return;
        }
        const kicked = current?.role === ROLES.PLAYER && revoked;
        const seatDropped = current?.role === ROLES.PLAYER
          && current.seatPlayerId != null
          && Array.isArray(msg.claimedSeats)
          && !isSeatHeld(current.seatPlayerId, msg.claimedSeats, msg.securedSeats);
        if (kicked || seatDropped) {
          clearGameState();
          ejectStaleSession(
            msg.seatRemoved
              ? 'Хост удалил ваше место.'
              : (msg.released || seatDropped)
                ? 'Хост освободил ваше место. Войдите снова по коду комнаты.'
                : 'Место занято с другого устройства. Войдите снова со своим кодом места.',
            { clearSeat: true },
          );
          return;
        }
        setRoom(prev => (prev ? {
          ...prev,
          claimedSeats: msg.claimedSeats ?? prev.claimedSeats,
          securedSeats: msg.securedSeats ?? prev.securedSeats,
        } : prev));
        return;
      }

      if (msg.type === 'host') {
        if (typeof msg.hostOnline === 'boolean') {
          setRoom((prev) => (prev ? { ...prev, hostOnline: msg.hostOnline } : prev));
        }
        return;
      }

      if (msg.type === 'hello' || msg.type === 'state') {
        const current = roomRef.current;
        const seatUnclaimed = current?.role === ROLES.PLAYER
          && current.seatPlayerId != null
          && Array.isArray(msg.claimedSeats)
          && !isSeatHeld(current.seatPlayerId, msg.claimedSeats, msg.securedSeats);
        if (seatUnclaimed
          || (msg.revokedSessionToken && current?.sessionToken === msg.revokedSessionToken
            && current?.role === ROLES.PLAYER)) {
          clearGameState();
          ejectStaleSession(
            msg.seatRemoved
              ? 'Хост удалил ваше место.'
              : 'Хост освободил ваше место. Войдите снова по коду комнаты.',
            { clearSeat: true },
          );
          return;
        }

        if (!msg.state) {
          if (msg.milty || msg.phase || msg.claimedSeats) {
            setRoom((prev) => (prev ? {
              ...prev,
              milty: msg.milty ?? prev.milty,
              phase: msg.phase || prev.phase,
              claimedSeats: msg.claimedSeats ?? prev.claimedSeats,
              securedSeats: msg.securedSeats ?? prev.securedSeats,
              hostOnline: typeof msg.hostOnline === 'boolean' ? msg.hostOnline : prev.hostOnline,
            } : prev));
          }
          return;
        }

        const endedByHost = msg.type === 'state'
          && (msg.roomEnded || msg.action?.type === 'RESET_GAME');
        if (endedByHost && current && current.role !== ROLES.ADMIN) {
          clearGameState();
          ejectStaleSession('Партия завершена хостом.');
          return;
        }
        // Soft host-offline must never look like a party end.
        if (endedByHost && current?.role === ROLES.ADMIN && current.hostKey) {
          if (msg.roomEnded || !msg.state?.isGameActive) {
            clearGameState();
            ejectStaleSession('Партия завершена — комната закрыта.');
          }
          return;
        }

        const seatGone = msg.type === 'state'
          && current?.role === ROLES.PLAYER
          && current.seatPlayerId != null
          && !msg.state.players.some(p => String(p.id) === String(current.seatPlayerId));
        if (seatGone) {
          clearGameState();
          ejectStaleSession('Хост удалил ваше место.', { clearSeat: true });
          return;
        }

        applyAuthoritativeState(msg.seq, msg.state, {
          claimedSeats: msg.claimedSeats,
          securedSeats: msg.securedSeats,
          canUndo: typeof msg.canUndo === 'boolean' ? msg.canUndo : undefined,
          milty: msg.milty,
          phase: msg.phase,
          hostOnline: typeof msg.hostOnline === 'boolean' ? msg.hostOnline : undefined,
        });
        return;
      }

      if (msg.type === 'milty') {
        if (msg.draft && typeof msg.draft === 'object') {
          setMiltyLiveDraft(msg.draft);
        }
        setRoom((prev) => (prev ? {
          ...prev,
          milty: msg.milty ?? prev.milty,
          phase: msg.milty?.status === 'drafting' ? 'milty' : (msg.phase || prev.phase),
        } : prev));
      }
      },
      (status) => {
        // Ignore link events after leave (cleanup close) or mid-reattach.
        if (!roomRef.current?.roomId) return;
        if (status === 'open') setSyncLink('open');
        else if (status === 'reconnecting') setSyncLink('reconnecting');
        else if (status === 'closed') setSyncLink('closed');
      },
      { sessionToken: room.sessionToken },
    );

    return unsubscribe;
  }, [room?.roomId, room?.sessionToken, roomStatus, sseGeneration, applyAuthoritativeState, clearSoloUndo]);

  /**
   * After phone unlock / tab resume: catch up via snapshot and force a fresh SSE.
   * Mobile browsers often leave EventSource half-dead while readyState still looks fine.
   */
  const resumeLiveSync = useCallback(async ({ forceSse = true } = {}) => {
    const current = roomRef.current;
    if (!current?.roomId || resumeInFlightRef.current) return;
    resumeInFlightRef.current = true;
    setSyncLink((prev) => (prev === 'closed' ? 'reconnecting' : prev));
    try {
      const snap = await fetchRoomSnapshot(current.roomId, {
        sessionToken: current.sessionToken,
      });
      if (roomRef.current?.roomId !== current.roomId) return;
      if (snap?.partyEnded) {
        setRoomError('Комната недоступна: party-ended');
        return;
      }
      if (
        current.role === ROLES.PLAYER
        && current.seatPlayerId != null
        && Array.isArray(snap?.claimedSeats)
        && !isSeatHeld(current.seatPlayerId, snap.claimedSeats, snap?.securedSeats)
      ) {
        clearSeatSecret(current.roomId, current.seatPlayerId);
        clearPlayerAnchor();
        rememberRecentRoom({
          roomId: current.roomId,
          role: null,
          seatPlayerId: null,
        });
        sessionGenRef.current += 1;
        roomRef.current = null;
        clearRoomSession();
        clearRoomShare();
        clearWasLiveRoom();
        clearGameState();
        clearSoloUndo();
        setRoom(null);
        setRoomShare(null);
        setRoomStatus('solo');
        setGame({ type: 'RESET_GAME' });
        setRoomError('Хост освободил ваше место. Войдите снова по коду комнаты.');
        setSyncLink('idle');
        return;
      }
      // Online milty: state may be null — still refresh milty/phase/seats.
      if (snap?.milty || snap?.phase || snap?.claimedSeats) {
        setRoom((prev) => (prev ? {
          ...prev,
          milty: snap.milty ?? prev.milty,
          phase: snap.phase || prev.phase,
          claimedSeats: snap.claimedSeats ?? prev.claimedSeats,
          hostOnline: typeof snap.hostOnline === 'boolean' ? snap.hostOnline : prev.hostOnline,
          seq: typeof snap.seq === 'number' ? snap.seq : prev.seq,
        } : prev));
      }
      if (snap?.state) {
        applyAuthoritativeState(snap.seq, snap.state, {
          claimedSeats: snap.claimedSeats,
          canUndo: typeof snap.canUndo === 'boolean' ? snap.canUndo : undefined,
          hostOnline: typeof snap.hostOnline === 'boolean' ? snap.hostOnline : undefined,
          milty: snap.milty,
          phase: snap.phase,
        });
      }
      if (snap) {
        setRoomError(null);
        setRoomStatus('live');
      }
    } catch (err) {
      if (roomRef.current?.roomId === current.roomId) {
        setRoomError(`Не удалось обновить комнату: ${err.message || err}`);
      }
    } finally {
      resumeInFlightRef.current = false;
      if (forceSse && roomRef.current?.roomId === current.roomId) {
        setSseGeneration((g) => g + 1);
      }
    }
  }, [applyAuthoritativeState]);

  useEffect(() => {
    if (!room?.roomId || roomStatus !== 'live') return undefined;

    const onHidden = () => {
      hiddenAtRef.current = Date.now();
    };

    const onResume = () => {
      if (document.visibilityState === 'hidden') {
        onHidden();
        return;
      }
      const awayMs = hiddenAtRef.current
        ? Date.now() - hiddenAtRef.current
        : Number.POSITIVE_INFINITY;
      hiddenAtRef.current = 0;
      // Ignore quick tab flickers; phone lock / long background usually >2s.
      if (awayMs < 2000) return;
      resumeLiveSync({ forceSse: true });
    };

    document.addEventListener('visibilitychange', onResume);
    // iOS Safari bfcache restore
    window.addEventListener('pageshow', onResume);
    window.addEventListener('online', onResume);
    return () => {
      document.removeEventListener('visibilitychange', onResume);
      window.removeEventListener('pageshow', onResume);
      window.removeEventListener('online', onResume);
    };
  }, [room?.roomId, roomStatus, resumeLiveSync]);

  const dispatch = useCallback((action) => {
    if (!action || typeof action !== 'object') return;

    const CLOCK_ACTIONS = new Set([
      'START_ROUND',
      'NEXT_TURN',
      'PASS_TURN',
      'ELIMINATE_PLAYER',
      'END_ROUND',
      'CONFIRM_STATUS_PHASE',
      'FINISH_AGENDA_PHASE',
      'OPEN_DRAFT',
      'PICK_CARD',
      'UNDO_PICK',
      'PLAY_STRATEGY',
      'RESOLVE_STRATEGY',
      'CONFIRM_IMPERIAL_CLAIM',
      'PASS_IMPERIAL_CLAIM',
      'RESEARCH_TECH',
      'PASS_TECH_RESEARCH',
    ]);
    const stamped = CLOCK_ACTIONS.has(action.type) && !Number.isFinite(action.at)
      ? { ...action, at: Date.now() }
      : action;

    const current = roomRef.current;

    // Solo, or local-only ticks
    if (!current?.roomId || LOCAL_ONLY_ACTIONS.has(stamped.type)) {
      if (stamped.type === 'UNDO_LAST') {
        const { stack, state: prev } = popUndoSnapshot(soloUndoStackRef.current);
        if (!prev) return;
        soloUndoStackRef.current = stack;
        setCanUndo(undoStackDepth(stack) > 0);
        setGame({ type: '__REPLACE__', state: prev });
        return;
      }
      if (stamped.type !== 'TICK') {
        const before = gameRef.current;
        const after = reduceGame(before, stamped);
        if (after !== before) {
          soloUndoStackRef.current = stamped.type === 'RESET_GAME'
            ? []
            : pushUndoSnapshot(soloUndoStackRef.current, before);
          setCanUndo(undoStackDepth(soloUndoStackRef.current) > 0);
        }
      }
      setGame(stamped);
      return;
    }

    // Viewer: ignore mutations client-side
    if (current.role === ROLES.VIEWER) {
      setRoomError('Зритель не может менять игру');
      return;
    }

    // Soft client gate (server still enforces) + mirror authorizeAction to avoid
    // optimistic UI flashes for forbidden PASS_TURN / SET_SPEAKER / etc.
    if (current.role === ROLES.PLAYER) {
      const soft = [
        'PICK_CARD', 'UNDO_PICK', 'PLAY_STRATEGY', 'RESOLVE_STRATEGY', 'COMMIT_POLITICS_PEEK',
        'PASS_TURN', 'NEXT_TURN',
        'SELECT_SCORING_PUBLIC', 'TOGGLE_SCORING_SECRET',
        'SCORE_SECRET', 'UNSCORE_SECRET',
        'CONFIRM_OBJECTIVE_SCORING', 'PASS_OBJECTIVE_SCORING',
        'SELECT_IMPERIAL_PUBLIC', 'TOGGLE_IMPERIAL_MECATOL', 'TOGGLE_IMPERIAL_SECRET',
        'CONFIRM_IMPERIAL_CLAIM', 'PASS_IMPERIAL_CLAIM',
        'RESEARCH_TECH', 'PASS_TECH_RESEARCH', 'SET_TECH_IGNORE_PREREQ', 'TOGGLE_TECH',
        'CLAIM_EXPEDITION_SLICE', 'RESOLVE_THUNDERS_EDGE_CONTROL',
        'SET_SPEAKER',
        'SET_TYRANT',
        'PICK_BLESSING',
        'FINISH_FORETELL',
        'SET_CENSURE_TARGET',
        'SET_INFLUENCE', 'LOCK_INFLUENCE', 'SET_VOTE', 'LOCK_VOTE',
        'REVEAL_AGENDA',
        'REVEAL_COVERT_AGENDA',
        'SELECT_MISCOUNT_LAW',
        'SET_SPEAKER_AGENDA_DECISION',
        'FINISH_AGENDA_PHASE',
        'SET_STARTING_TECH_PICK', 'CONFIRM_STARTING_TECH',
        'KEEP_SECRET_DRAFT', 'DRAW_SECRET', 'DISCARD_SECRET', 'DISMISS_SECRET_REVEAL', 'EXCHANGE_SECRET',
        'UPDATE_PLAYER',
        'START_COMBAT', 'COMBAT_SET_OPPONENT', 'COMBAT_SET_NEUTRAL_COUNTS', 'COMBAT_BEGIN_NEUTRAL',
        'COMBAT_SET_HITS', 'COMBAT_ASSIGN',
        'COMBAT_DECLARE_RETREAT', 'COMBAT_RESOLVE_RETREAT', 'COMBAT_DEFEAT',
        'END_COMBAT',
        'FALL_KEEP', 'FALL_SET_SLOT', 'FALL_ASSIGN', 'FALL_PICK_SLICE', 'FALL_PICK_KING',
      ];
      if (!soft.includes(stamped.type)) {
        setRoomError('Только админ может это сделать');
        return;
      }
      const gate = softAuthorizeOptimistic(authorizeAction({
        role: current.role,
        seatPlayerId: current.seatPlayerId,
        action: stamped,
        state: gameRef.current,
      }));
      if (!gate.ok) {
        setRoomError(playerGateMessage(gate.error));
        return;
      }
    }

    if (current.role === ROLES.ADMIN) {
      const gate = softAuthorizeOptimistic(authorizeAction({
        role: current.role,
        seatPlayerId: current.seatPlayerId ?? null,
        action: stamped,
        state: gameRef.current,
      }));
      if (!gate.ok) {
        setRoomError(
          gate.error === 'victory-locked'
            ? 'Партия на паузе победы: процессы заблокированы. Откатите ПО или правьте табло.'
            : playerGateMessage(gate.error),
        );
        return;
      }
    }

    // Live undo: wait for server snapshot (no local optimistic reduce).
    if (stamped.type !== 'UNDO_LAST') {
      setGame(stamped);
    }
    const roomId = current.roomId;
    postRoomAction(roomId, stamped, {
      sessionToken: current.sessionToken,
      hostKey: current.hostKey,
    })
      .then((result) => {
        const parsed = parseRoomActionResult(result) || result;
        applyAuthoritativeState(parsed.seq, parsed.state, {
          canUndo: typeof parsed.canUndo === 'boolean' ? parsed.canUndo : undefined,
        });
        setRoomError(null);
      })
      .catch((err) => {
        console.error('[room] action failed', err);
        const message = String(err.message || err);
        if (message === 'unauthorized' || message.includes('unauthorized')) {
          sessionGenRef.current += 1;
          roomRef.current = null;
          clearRoomSession();
          clearRoomShare();
          clearWasLiveRoom();
          clearGameState();
          setRoom(null);
          setRoomShare(null);
          setRoomStatus('solo');
          clearSoloUndo();
          setGame({ type: 'RESET_GAME' });
          setRoomError('Сессия места устарела. Войдите в комнату снова со своим кодом места.');
          setSyncLink('idle');
          return;
        }
        setRoomError(message);
        fetchRoomSnapshot(roomId, { sessionToken: current.sessionToken })
          .then((snap) => {
            // Online milty lobbies have state=null — that is NOT a dead room.
            if (snap?.partyEnded) {
              clearGameState();
              clearRoomSession();
              clearRoomShare();
              clearWasLiveRoom();
              roomRef.current = null;
              setRoom(null);
              setRoomShare(null);
              setRoomStatus('solo');
              clearSoloUndo();
              setGame({ type: 'RESET_GAME' });
              setSyncLink('idle');
              setRoomError('Комната недоступна — партия сброшена.');
              return;
            }
            if (snap?.milty || snap?.phase) {
              setRoom((prev) => (prev ? {
                ...prev,
                milty: snap.milty ?? prev.milty,
                phase: snap.phase || prev.phase,
                claimedSeats: snap.claimedSeats ?? prev.claimedSeats,
                hostOnline: typeof snap.hostOnline === 'boolean' ? snap.hostOnline : prev.hostOnline,
              } : prev));
            }
            if (snap?.state) {
              applyAuthoritativeState(snap.seq, snap.state, {
                claimedSeats: snap.claimedSeats,
                canUndo: typeof snap.canUndo === 'boolean' ? snap.canUndo : undefined,
              });
            }
          })
          .catch(() => {
            // Keep the live milty/party session — transient network must not eject to hub.
            setRoomError(message);
          });
      });
  }, [applyAuthoritativeState, clearSoloUndo]);

  const startHostRoom = useCallback(async (createSecret, { milty, state } = {}) => {
    const gen = sessionGenRef.current;
    setRoomStatus('connecting');
    setRoomError(null);
    try {
      const created = await createRoom(milty ? null : (state || game), { createSecret, milty });
      if (sessionGenRef.current !== gen) return created;
      seqRef.current = created.seq || 0;
      clearSoloUndo();
      setCanUndo(typeof created.canUndo === 'boolean' ? created.canUndo : false);
      if (created.state) {
        setGame({ type: '__REPLACE__', state: created.state });
      }
      const next = {
        roomId: created.roomId,
        hostKey: created.hostKey,
        sessionToken: created.sessionToken,
        seq: created.seq || 0,
        role: ROLES.ADMIN,
        seatPlayerId: null,
        claimedSeats: created.claimedSeats || [],
        milty: created.milty || null,
        phase: created.phase || (created.milty?.status === 'drafting' ? 'milty' : 'setup'),
        miltyAdminSecret: created.miltyAdminSecret || null,
        miltySecret: null,
        hostOnline: true,
      };
      roomRef.current = next;
      setRoom(next);
      saveRoomSession(next);
      rememberRecentRoom({ roomId: next.roomId, role: ROLES.ADMIN, seatPlayerId: null });
      setRoomStatus('live');
      return created;
    } catch (err) {
      if (sessionGenRef.current !== gen) throw err;
      setRoomStatus('error');
      setRoomError(String(err.message || err));
      throw err;
    }
  }, [game, clearSoloUndo]);

  const promoteMiltyToSetup = useCallback(async () => {
    const current = roomRef.current;
    if (!current?.roomId || !current.hostKey) throw new Error('no-room');
    const view = await promoteMiltyRoom(current.roomId, { hostKey: current.hostKey });
    if (view?.state) {
      setGame({ type: '__REPLACE__', state: view.state });
    }
    setRoom((prev) => (prev ? {
      ...prev,
      seq: view.seq ?? prev.seq,
      milty: view.milty ?? prev.milty,
      phase: view.phase || 'setup',
      claimedSeats: view.claimedSeats ?? prev.claimedSeats,
    } : prev));
    return view;
  }, []);

  const claimHostByKey = useCallback(async (roomId, hostKey) => {
    const id = String(roomId || '').trim().toUpperCase();
    const key = String(hostKey || '').trim();
    if (!id) throw new Error('missing-room');
    if (!key) throw new Error('missing-host-key');
    const gen = sessionGenRef.current;
    setRoomStatus('connecting');
    setRoomError(null);
    try {
      const claimed = await claimHostSession(id, { hostKey: key });
      if (sessionGenRef.current !== gen) return claimed;
      seqRef.current = claimed.seq || 0;
      if (claimed.state) {
        setGame({ type: '__REPLACE__', state: claimed.state });
      }
      clearSoloUndo();
      setCanUndo(typeof claimed.canUndo === 'boolean' ? claimed.canUndo : false);
      if (claimed.seatSecret && claimed.seatPlayerId != null) {
        saveSeatSecret(claimed.roomId || id, claimed.seatPlayerId, claimed.seatSecret);
      }
      const next = {
        roomId: claimed.roomId || id,
        hostKey: claimed.hostKey || key,
        sessionToken: claimed.sessionToken,
        seq: claimed.seq || 0,
        role: ROLES.ADMIN,
        seatPlayerId: claimed.seatPlayerId ?? null,
        seatSecret: claimed.seatSecret || null,
        claimedSeats: claimed.claimedSeats || [],
        milty: claimed.milty || null,
        phase: claimed.phase || (claimed.milty?.status === 'drafting' ? 'milty' : 'setup'),
        miltySecret: null,
        miltyAdminSecret: claimed.miltyAdminSecret || null,
        hostOnline: true,
      };
      roomRef.current = next;
      setRoom(next);
      saveRoomSession(next);
      rememberRecentRoom({
        roomId: next.roomId,
        role: ROLES.ADMIN,
        seatPlayerId: next.seatPlayerId,
      });
      setRoomStatus('live');
      return claimed;
    } catch (err) {
      if (sessionGenRef.current !== gen) throw err;
      setRoomStatus('error');
      setRoomError(String(err.message || err));
      throw err;
    }
  }, [clearSoloUndo]);

  const joinRoomById = useCallback(async (roomId, { role, seatPlayerId, seatSecret } = {}) => {
    const id = String(roomId || '').trim().toUpperCase();
    if (!id) throw new Error('missing-room');
    const joinRole = role === ROLES.VIEWER ? ROLES.VIEWER : ROLES.PLAYER;
    const gen = sessionGenRef.current;
    // Status-only: do not stub `room` here — a roomId without sessionToken
    // would save to sessionStorage and open SSE too early.
    setRoomStatus('connecting');
    setRoomError(null);
    try {
      const joined = await joinRoom(id, {
        role: joinRole,
        seatPlayerId: joinRole === ROLES.PLAYER ? seatPlayerId : undefined,
        seatSecret: joinRole === ROLES.PLAYER ? seatSecret : undefined,
      });
      if (sessionGenRef.current !== gen) return joined;
      seqRef.current = joined.seq || 0;
      // Milty party rooms are created with state=null until "На стол".
      if (joined.state) {
        setGame({ type: '__REPLACE__', state: joined.state });
      }
      clearSoloUndo();
      setCanUndo(typeof joined.canUndo === 'boolean' ? joined.canUndo : false);
      if (joined.seatSecret && joined.seatPlayerId != null) {
        saveSeatSecret(joined.roomId || id, joined.seatPlayerId, joined.seatSecret);
      }
      const next = {
        roomId: joined.roomId || id,
        hostKey: null,
        sessionToken: joined.sessionToken,
        seq: joined.seq || 0,
        role: joined.role,
        seatPlayerId: joined.seatPlayerId ?? null,
        seatSecret: joined.seatSecret || null,
        claimedSeats: joined.claimedSeats || [],
        milty: joined.milty || null,
        phase: joined.phase || (joined.milty?.status === 'drafting' ? 'milty' : 'setup'),
        miltySecret: joined.miltySecret || null,
        miltyAdminSecret: null,
        hostOnline: joined.hostOnline !== false,
      };
      roomRef.current = next;
      setRoom(next);
      saveRoomSession(next);
      rememberRecentRoom({
        roomId: next.roomId,
        role: next.role,
        seatPlayerId: next.seatPlayerId,
      });
      setRoomStatus('live');
      return joined;
    } catch (err) {
      if (sessionGenRef.current !== gen) throw err;
      setRoomStatus('error');
      setRoomError(String(err.message || err));
      throw err;
    }
  }, [clearSoloUndo]);

  const releaseSeatById = useCallback(async (seatPlayerId) => {
    const current = roomRef.current;
    if (!current?.roomId) throw new Error('no-room');
    const result = await releaseSeatApi(current.roomId, {
      seatPlayerId,
      sessionToken: current.sessionToken,
      hostKey: current.hostKey,
    });
    setRoom(prev => (prev ? {
      ...prev,
      claimedSeats: result.claimedSeats ?? prev.claimedSeats,
      seatPlayerId: String(prev.seatPlayerId) === String(seatPlayerId) ? null : prev.seatPlayerId,
      seatSecret: String(prev.seatPlayerId) === String(seatPlayerId) ? null : prev.seatSecret,
      miltySecret: String(prev.seatPlayerId) === String(seatPlayerId) ? null : prev.miltySecret,
    } : prev));
    return result;
  }, []);

  const claimHostSeatById = useCallback(async (seatPlayerId) => {
    const current = roomRef.current;
    if (!current?.roomId || !current.hostKey) throw new Error('no-host');
    const result = await claimHostSeatApi(current.roomId, {
      seatPlayerId,
      sessionToken: current.sessionToken,
      hostKey: current.hostKey,
    });
    if (result.seatSecret && result.seatPlayerId != null) {
      saveSeatSecret(current.roomId, result.seatPlayerId, result.seatSecret);
    }
    setRoom(prev => (prev ? {
      ...prev,
      claimedSeats: result.claimedSeats ?? prev.claimedSeats,
      seatPlayerId: result.seatPlayerId ?? null,
      seatSecret: result.seatSecret || prev.seatSecret,
      miltySecret: result.miltySecret || prev.miltySecret,
      role: ROLES.ADMIN,
    } : prev));
    return result;
  }, []);

  const leaveRoom = useCallback(async () => {
    const current = roomRef.current;
    const inMiltyLobby = current?.phase === 'milty'
      || current?.milty?.status === 'drafting';

    // Host "Выйти" during milty must NOT kill the party — PWA reopen / rejoin
    // needs the room alive. Only end the table game on host leave after setup.
    let endedParty = false;
    if (
      current?.roomId
      && (current.role === ROLES.ADMIN || current.hostKey)
      && !inMiltyLobby
    ) {
      try {
        await postRoomAction(current.roomId, { type: 'RESET_GAME' }, {
          sessionToken: current.sessionToken,
          hostKey: current.hostKey,
        });
        endedParty = true;
      } catch (err) {
        console.error('[room] end party on host leave failed', err);
      }
    }

    // Keep seat/host codes for silent reclaim after PWA restart.
    if (current?.roomId && !endedParty) {
      rememberRecentRoom({
        roomId: current.roomId,
        role: current.role || null,
        seatPlayerId: current.seatPlayerId ?? null,
      });
      if (current.hostKey) {
        saveRoomShare({
          roomId: current.roomId,
          hostKey: current.hostKey,
          role: current.role || ROLES.ADMIN,
        });
      }
      // Soft leave (milty lobby): keep ti4_room_session so process-kill reopen
      // can hydrate milty. Active games can still rebuild UI from ti4_game alone.
      saveRoomSession(current);
    }

    sessionGenRef.current += 1;
    roomRef.current = null;
    // Hard end drops the local party copy; soft leave keeps session for reopen.
    if (endedParty) clearRoomSession();
    if (endedParty || !current?.hostKey) clearRoomShare();
    if (endedParty) clearWasLiveRoom();
    clearGameState();
    clearSoloUndo();
    setGame({ type: 'RESET_GAME' });
    setRoom(null);
    if (endedParty || !current?.hostKey) setRoomShare(null);
    setMiltyLiveDraft(null);
    setRoomStatus('solo');
    setRoomError(null);
    setSyncLink('idle');
    seqRef.current = 0;
  }, [clearSoloUndo]);

  const dismissRoomError = useCallback(() => {
    setRoomError(null);
  }, []);

  /** Escape stuck room boot without freeing the seat claim. */
  const abandonRoomRestore = useCallback(() => {
    sessionGenRef.current += 1;
    roomRef.current = null;
    clearRoomSession();
    clearRoomShare();
    clearWasLiveRoom();
    clearGameState();
    clearSoloUndo();
    setGame({ type: 'RESET_GAME' });
    setRoom(null);
    setRoomShare(null);
    setMiltyLiveDraft(null);
    setRoomStatus('solo');
    setRoomError(null);
    setSyncLink('idle');
    seqRef.current = 0;
  }, [clearSoloUndo]);

  /** End the live party for everyone, then return this client to the hub. */
  const resetLocalGame = useCallback(async () => {
    await leaveRoom();
  }, [leaveRoom]);

  const role = roomStatus === 'solo'
    ? ROLES.ADMIN
    : (room?.role || ROLES.VIEWER);
  const perms = {
    role,
    seatPlayerId: room?.seatPlayerId ?? null,
    isSolo: roomStatus === 'solo',
    isLive: roomStatus === 'live',
    can: (capability) => can(role, capability),
  };

  return {
    game,
    dispatch,
    room,
    roomShare,
    roomStatus,
    roomError,
    syncLink,
    resumeLiveSync,
    dismissRoomError,
    abandonRoomRestore,
    perms,
    canUndo,
    miltyLiveDraft,
    startHostRoom,
    promoteMiltyToSetup,
    joinRoomById,
    claimHostByKey,
    releaseSeatById,
    claimHostSeatById,
    leaveRoom,
    resetLocalGame,
  };
}

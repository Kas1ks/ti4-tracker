import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import brandMarkLg from '../assets/brand-mark-lg.png';
import { useAllowPageZoom } from '../hooks/useAllowPageZoom';
import { useAppDialog } from '../hooks/useAppDialog';
import { assembleResult } from '../milty/draftEngine.js';
import { factionReferenceUrl, resolveFaction } from '../milty/factions.js';
import { sliceSpecialties, wormholeSymbol } from '../milty/tiles.js';
import {
  claimMiltySeat,
  fetchMiltyDraft,
  pickMilty,
  regenMilty,
  subscribeMilty,
  unclaimMiltySeat,
  undoMilty,
} from '../sync/miltyApi';
import { pickMiltyInRoom, regenMiltyInRoom, undoMiltyInRoom } from '../sync/roomApi';
import {
  clearLastStandaloneRoute,
  saveLastStandaloneRoute,
} from '../sync/lastStandaloneRoute';
import { AppDialog } from './AppDialog';
import { HubCosmosBackdrop } from './HubCosmosBackdrop';
import { MiltyDraftMap } from './MiltyDraftMap';
import { MiltySliceGraph } from './MiltySliceGraph';

const TECH_ICON = {
  biotic: '/tech-icons/biotic.webp',
  propulsion: '/tech-icons/propulsion.webp',
  cybernetic: '/tech-icons/cybernetic.webp',
  warfare: '/tech-icons/warfare.webp',
};

function sessionKey(id) {
  return `ti4_milty_${String(id).toUpperCase()}`;
}

function loadSession(id) {
  try {
    // localStorage survives PWA kill; migrate any leftover sessionStorage row.
    const key = sessionKey(id);
    const fromLocal = localStorage.getItem(key);
    if (fromLocal) return JSON.parse(fromLocal) || {};
    const fromSession = sessionStorage.getItem(key);
    if (fromSession) {
      localStorage.setItem(key, fromSession);
      sessionStorage.removeItem(key);
      return JSON.parse(fromSession) || {};
    }
    return {};
  } catch {
    return {};
  }
}

function saveSession(id, patch) {
  try {
    const prev = loadSession(id);
    const next = JSON.stringify({ ...prev, ...patch });
    localStorage.setItem(sessionKey(id), next);
    try {
      sessionStorage.removeItem(sessionKey(id));
    } catch {
      /* ignore */
    }
  } catch {
    /* ignore */
  }
}

function draftIdFromPath(pathname) {
  const m = String(pathname || '').match(/^\/milty\/([^/]+)$/);
  return m ? decodeURIComponent(m[1]) : null;
}

/** Russian masculine ordinal label: 2-ой, 3-ий, 4-ый… */
function seatOrdinalLabel(n) {
  const mod100 = n % 100;
  const mod10 = n % 10;
  if (mod100 >= 11 && mod100 <= 14) return `${n}-ый`;
  if (mod10 === 2) return `${n}-ой`;
  if (mod10 === 3) return `${n}-ий`;
  if (mod10 === 6 || mod10 === 7 || mod10 === 8) return `${n}-ой`;
  return `${n}-ый`;
}

function FactionIcon({ faction, size = 28 }) {
  const f = resolveFaction(faction);
  if (!f?.iconUrl) {
    return (
      <span
        className="milty-draft-fac-icon milty-draft-fac-icon--ph"
        style={{ width: size, height: size }}
        aria-hidden="true"
      />
    );
  }
  return (
    <img
      src={f.iconUrl}
      alt=""
      className="milty-draft-fac-icon"
      style={{ width: size, height: size }}
      draggable={false}
    />
  );
}

function SliceMeta({ slice }) {
  const specs = sliceSpecialties(slice.tileIds);
  const worms = slice.wormholes || [];
  const legends = slice.legendaryPlanets || [];
  return (
    <div className="milty-draft-slice-meta">
      {specs.map((s, i) =>
        TECH_ICON[s] ? (
          <img
            key={`${s}-${i}`}
            src={TECH_ICON[s]}
            alt={s}
            title={s}
            className="milty-draft-slice-meta__tech"
            draggable={false}
          />
        ) : (
          <span key={`${s}-${i}`} className="milty-draft-slice-meta__letter" title={s}>
            {s.slice(0, 1)}
          </span>
        ),
      )}
      {legends.map((l, i) => (
        <img
          key={i}
          src="/milty/legendary.png"
          alt="Legendary"
          title={l}
          className="milty-draft-slice-meta__leg"
          draggable={false}
        />
      ))}
      {worms.map((w) => {
        const kind = String(w).toLowerCase();
        return (
          <span
            key={w}
            className={`milty-draft-slice-meta__wh milty-draft-slice-meta__wh--${kind}`}
            title={w}
            aria-label={`Wormhole ${kind}`}
          >
            {wormholeSymbol(w)}
          </span>
        );
      })}
    </div>
  );
}

/** Yellow resources + blue influence pills like miltydraft. */
function SliceResourceCount({ label, resources, influence }) {
  const fmt = (n) => {
    const v = Number(n);
    if (!Number.isFinite(v)) return '—';
    return Number.isInteger(v) ? String(v) : String(v);
  };
  return (
    <div className="milty-res-row">
      <span className="milty-res-label">{label}</span>
      <span className="milty-res-pair" title={`Resources ${fmt(resources)} / Influence ${fmt(influence)}`}>
        <abbr className="milty-res milty-res--resources" title="resources">{fmt(resources)}</abbr>
        <abbr className="milty-res milty-res--influence" title="influence">{fmt(influence)}</abbr>
      </span>
    </div>
  );
}

/**
 * @param {{
 *   roomBinding?: null | {
 *     roomId: string,
 *     draftId: string,
 *     hostKey?: string|null,
 *     sessionToken?: string|null,
 *     seatPlayerId?: string|number|null,
 *     seatSecret?: string|null,
 *     miltySecret?: string|null,
 *     miltyAdminSecret?: string|null,
 *     onPromote?: () => Promise<void>,
 *     onHostClaimSeat?: (seatPlayerId: string|number) => Promise<void>,
 *     onHostReleaseSeat?: (seatPlayerId: string|number) => Promise<void>,
 *     onLeave?: () => void,
 *   },
 *   liveDraftFromRoom?: object|null,
 * }} [props]
 */
export function MiltyDraftPage({ roomBinding = null, liveDraftFromRoom = null } = {}) {
  const location = useLocation();
  const pathId = draftIdFromPath(location.pathname);
  const id = roomBinding?.draftId || pathId;
  const inRoom = !!roomBinding?.roomId;
  const [search] = useSearchParams();
  const navigate = useNavigate();
  const { dialog, close, uiAlert, uiConfirm, uiPrompt } = useAppDialog();
  useAllowPageZoom(true);
  const [draft, setDraft] = useState(null);
  const [archived, setArchived] = useState(false);
  const [error, setError] = useState(null);
  const [sseGeneration, setSseGeneration] = useState(0);
  const draftDoneRef = useRef(false);
  const [busy, setBusy] = useState(false);
  const [pageTab, setPageTab] = useState('draft');
  const [codeCopied, setCodeCopied] = useState(false);
  const [hostKeyCopied, setHostKeyCopied] = useState(false);
  const [seatSecretCopied, setSeatSecretCopied] = useState(false);
  const [playerCodeCopied, setPlayerCodeCopied] = useState(false);
  const [sessionCode, setSessionCode] = useState('');
  const [sessionNote, setSessionNote] = useState(null);
  const [connOpen, setConnOpen] = useState(false);
  const connRef = useRef(null);
  const [regenSel, setRegenSel] = useState({ slices: false, factions: false, order: false });
  const [referenceFaction, setReferenceFaction] = useState(null);
  const [auth, setAuth] = useState(() => {
    if (roomBinding) {
      return {
        playerId: roomBinding.seatPlayerId != null ? String(roomBinding.seatPlayerId) : null,
        secret: roomBinding.miltySecret || null,
        adminSecret: roomBinding.miltyAdminSecret || null,
      };
    }
    const draftId = draftIdFromPath(window.location.pathname);
    const stored = draftId ? loadSession(draftId) : {};
    const params = new URLSearchParams(window.location.search);
    return {
      playerId: stored.playerId || null,
      secret: stored.secret || null,
      adminSecret: params.get('admin') || stored.adminSecret || null,
    };
  });

  useEffect(() => {
    document.documentElement.classList.add('milty-page');
    document.body.classList.add('hub-cinematic');
    return () => {
      document.documentElement.classList.remove('milty-page', 'milty-page--map');
      document.body.classList.remove('hub-cinematic');
    };
  }, []);

  // Solo milty is not ti4_room_session — remember /milty/:id so PWA kill
  // (start_url "/") can reopen the draft instead of the hub.
  const allowHistoryLeaveRef = useRef(false);
  useEffect(() => {
    if (inRoom || !id) return undefined;
    const path = `/milty/${encodeURIComponent(id)}`;
    saveLastStandaloneRoute(path);
    const flush = () => saveLastStandaloneRoute(path);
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
    };
  }, [inRoom, id]);

  // Browser/PWA swipe-back must not dump the player onto hub/create mid-draft.
  // Intentional leave (Назад / создать новый) sets allowHistoryLeaveRef first.
  useEffect(() => {
    if (inRoom || !id) return undefined;
    const path = `/milty/${encodeURIComponent(id)}`;
    allowHistoryLeaveRef.current = false;
    const seal = () => {
      try {
        window.history.pushState({ ti4MiltySeal: id }, '', path);
      } catch {
        /* ignore */
      }
    };
    seal();
    const onPopState = () => {
      if (allowHistoryLeaveRef.current) return;
      seal();
      const here = String(window.location.pathname || '').replace(/\/$/, '');
      if (here !== path) {
        navigate(path, { replace: true });
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => {
      window.removeEventListener('popstate', onPopState);
    };
  }, [inRoom, id, navigate]);

  useEffect(() => {
    document.documentElement.classList.toggle('milty-page--map', pageTab === 'map');
  }, [pageTab]);

  useEffect(() => {
    if (roomBinding) {
      setAuth({
        playerId: roomBinding.seatPlayerId != null ? String(roomBinding.seatPlayerId) : null,
        secret: roomBinding.miltySecret || null,
        adminSecret: roomBinding.miltyAdminSecret || null,
      });
    }
  }, [
    roomBinding?.seatPlayerId,
    roomBinding?.miltySecret,
    roomBinding?.miltyAdminSecret,
  ]);

  useEffect(() => {
    if (inRoom || !id) return;
    const adminFromUrl = search.get('admin');
    if (!adminFromUrl) return;
    // Keep host powers in session, then strip ?admin= so the address bar is shareable.
    saveSession(id, { adminSecret: adminFromUrl });
    setAuth((a) => ({ ...a, adminSecret: adminFromUrl }));
    navigate(`/milty/${encodeURIComponent(id)}`, { replace: true });
  }, [id, search, inRoom, navigate]);

  const refreshDraft = useCallback(async () => {
    if (!id) return null;
    const data = await fetchMiltyDraft(id, {
      playerId: auth.playerId,
      secret: auth.secret,
      adminSecret: auth.adminSecret,
    });
    draftDoneRef.current = !!data.draft?.done;
    setArchived(!!data.archived);
    setDraft(data.draft);
    setError(null);
    return data.draft;
  }, [id, auth.playerId, auth.secret, auth.adminSecret]);

  const sawDraft = useRef(false);
  useEffect(() => {
    if (!draft || sawDraft.current) return;
    sawDraft.current = true;
    if (draft.done) setPageTab('map');
  }, [draft]);

  useEffect(() => {
    draftDoneRef.current = !!draft?.done;
  }, [draft?.done]);

  // Host freed this seat → drop local player code so copy UI vanishes and
  // Занять appears again on any open seat.
  useEffect(() => {
    if (inRoom || !id || !draft || auth.playerId == null) return;
    const me = draft.players?.[auth.playerId]
      || draft.players?.[String(auth.playerId)];
    if (me?.claimed) return;
    setAuth((a) => {
      if (a.playerId == null && !a.secret) return a;
      return { ...a, playerId: null, secret: null };
    });
    saveSession(id, { playerId: null, secret: null });
  }, [inRoom, id, draft, auth.playerId]);

  // After create: host must copy the admin code (also their future player code).
  useEffect(() => {
    if (inRoom || !id || !location.state?.showHostSessionCode) return;
    const code = auth.adminSecret;
    if (!code) return;
    navigate(location.pathname, { replace: true, state: {} });
    uiAlert(
      [
        'Это код админа — права хоста (undo, перегенерация, снятие игроков).',
        'Код игрока выдаётся отдельно, когда вы займёте место. Оба кода вводятся во вкладке «Сессия».',
      ],
      {
        title: 'Код админа',
        variant: 'success',
        copyLabel: 'Код админа',
        copyValue: code,
        confirmLabel: 'Скопировал',
      },
    );
  }, [
    inRoom,
    id,
    location.state?.showHostSessionCode,
    location.pathname,
    auth.adminSecret,
    navigate,
    uiAlert,
  ]);

  useEffect(() => {
    if (!id) {
      setError('not-found');
      return undefined;
    }
    let cancelled = false;
    setError(null);
    (async () => {
      try {
        await refreshDraft();
      } catch (err) {
        if (cancelled) return;
        setError(String(err?.message || err));
      }
    })();

    const unsub = subscribeMilty(id, async (ev) => {
      if (ev?.type !== 'state' && ev?.type !== 'milty') return;
      // Apply payload immediately so UI moves even if follow-up fetch lags.
      if (!cancelled && ev.draft) {
        draftDoneRef.current = !!ev.draft.done;
        setArchived(false);
        setDraft(ev.draft);
      }
      try {
        await refreshDraft();
      } catch {
        /* keep payload draft if refresh fails */
      }
    });

    // Prod DO SSE can go zombie; poll while the draft is open.
    const poll = setInterval(() => {
      if (cancelled || document.visibilityState === 'hidden' || draftDoneRef.current) return;
      refreshDraft().catch(() => {});
    }, 5000);

    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      refreshDraft().catch(() => {});
      setSseGeneration((g) => g + 1);
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);

    return () => {
      cancelled = true;
      unsub();
      clearInterval(poll);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
    };
  }, [id, refreshDraft, sseGeneration]);

  // In-room picks are also broadcast on the room SSE — apply immediately, then
  // re-fetch with seat auth so private slice matches the picker's view.
  useEffect(() => {
    if (!liveDraftFromRoom || typeof liveDraftFromRoom !== 'object') return;
    draftDoneRef.current = !!liveDraftFromRoom.done;
    setDraft(liveDraftFromRoom);
    refreshDraft().catch(() => {});
  }, [liveDraftFromRoom, refreshDraft]);

  useEffect(() => {
    if (!connOpen) return undefined;
    const onPointerDown = (event) => {
      if (!connRef.current?.contains(event.target)) setConnOpen(false);
    };
    const onKeyDown = (event) => {
      if (event.key === 'Escape') setConnOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [connOpen]);

  // Plain value (not useMemo): must not sit after loading/error early returns —
  // a conditional hook here blanked the whole page (black screen) on mobile.
  let adminLink = null;
  if (!inRoom && id && auth.adminSecret && typeof window !== 'undefined') {
    const url = new URL(`/milty/${encodeURIComponent(id)}`, window.location.origin);
    url.searchParams.set('admin', auth.adminSecret);
    adminLink = url.toString();
  }

  const currentName = draft?.players?.[draft.currentPlayerId]?.name;
  const pickTotal = draft?.playerOrder?.length ? draft.playerOrder.length * 3 : 0;
  const pickNow = draft
    ? (draft.done ? pickTotal : Math.min((draft.log?.length || 0) + 1, pickTotal || 1))
    : 0;
  const turnIdx = draft?.currentPlayerId != null && draft?.playerOrder
    ? Math.max(1, draft.playerOrder.indexOf(draft.currentPlayerId) + 1)
    : 1;
  const statusProgress = pickTotal > 0
    ? (draft?.done ? 1 : (draft.log?.length || 0) / pickTotal)
    : 0;
  const currentPlayer = draft?.currentPlayerId ? draft?.players?.[draft.currentPlayerId] : null;
  // In a room, seat session is enough — miltySecret is resolved server-side.
  const mySeatId = inRoom
    ? (roomBinding?.seatPlayerId ?? auth.playerId)
    : auth.playerId;
  // Host+player keeps full admin powers (undo/regen/pick for any turn).
  const isHost = !archived && !!(auth.adminSecret || (inRoom && roomBinding?.hostKey));
  const canPick = !!(
    !archived
    && draft
    && !draft.done
    && (
      isHost
      || (inRoom && mySeatId != null && String(draft.currentPlayerId) === String(mySeatId))
      || (!inRoom && draft?.you?.canPick)
    )
  );
  const myPlayer = (mySeatId != null ? draft?.players?.[mySeatId] : null)
    || (auth.playerId ? draft?.players?.[auth.playerId] : null);
  const pickPlayer = currentPlayer;
  const isMyTurn = !!(
    draft
    && !draft.done
    && mySeatId != null
    && String(draft.currentPlayerId) === String(mySeatId)
  );
  const openCats = {
    faction: pickPlayer?.faction == null,
    slice: pickPlayer?.slice == null,
    position: pickPlayer?.position == null,
  };
  const openCatList = [
    openCats.faction ? 'фракцию' : null,
    openCats.slice ? 'слайс' : null,
    openCats.position ? 'место' : null,
  ].filter(Boolean);

  const onClaim = async (playerId) => {
    // Solo only: one seat per device. In-room seating stays on room host rules.
    if (!inRoom && auth.playerId != null) {
      setError('Уже занято одно место — второе занять нельзя');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (inRoom) {
        if (typeof roomBinding?.onHostClaimSeat !== 'function') {
          throw new Error('Только хост может сесть за место');
        }
        await roomBinding.onHostClaimSeat(playerId);
        return;
      }
      // Host may already have adminSecret — keep it; player code is a separate secret.
      const res = await claimMiltySeat(id, {
        playerId,
        adminSecret: auth.adminSecret || undefined,
      });
      const next = { playerId: res.playerId, secret: res.secret };
      setAuth((a) => ({ ...a, ...next }));
      saveSession(id, next);
      setDraft(res.draft);
      if (res.secret) {
        await uiAlert(
          [
            'Место за вами. Сохраните код игрока — он нужен, чтобы зайти с другого устройства.',
            auth.adminSecret
              ? 'Код админа у вас отдельный (права хоста). Оба кода — во вкладке «Сессия».'
              : 'Как войти снова: вкладка «Сессия» или зелёный кружок у своего места → введите код.',
          ],
          {
            title: 'Место занято',
            variant: 'success',
            copyLabel: 'Код игрока',
            copyValue: res.secret,
            confirmLabel: 'Понятно',
          },
        );
      }
    } catch (err) {
      setError(String(err?.message || err));
    } finally {
      setBusy(false);
    }
  };

  /** Re-open a claimed solo seat from another device with the player code. */
  const onReclaim = async (playerId) => {
    if (inRoom || !id) return;
    const entered = await uiPrompt('Введите код игрока для этого места', {
      title: 'Код игрока',
      placeholder: 'Код с того устройства, где садились',
      confirmLabel: 'Войти',
      cancelLabel: 'Отмена',
    });
    if (entered == null) return;
    const secret = String(entered).trim();
    if (!secret) return;
    setBusy(true);
    setError(null);
    try {
      const data = await fetchMiltyDraft(id, { playerId, secret });
      if (!data?.draft?.you) {
        throw new Error('Неверный код игрока');
      }
      const next = {
        playerId: String(data.draft.you.playerId || playerId),
        secret,
      };
      setAuth((a) => ({ ...a, ...next }));
      saveSession(id, next);
      setDraft(data.draft);
      setArchived(!!data.archived);
    } catch (err) {
      setError(String(err?.message || err));
    } finally {
      setBusy(false);
    }
  };

  const onUnclaim = async (playerId) => {
    const ok = await uiConfirm(
      inRoom ? 'Освободить это место?' : 'Снять игрока с этого места?',
      {
        title: inRoom ? 'Отменить занятие' : 'Место хоста',
        confirmLabel: inRoom ? 'Освободить' : 'Снять',
        cancelLabel: 'Отмена',
        variant: 'info',
      },
    );
    if (!ok) return;
    setBusy(true);
    setError(null);
    try {
      if (inRoom) {
        if (typeof roomBinding?.onHostReleaseSeat !== 'function') {
          throw new Error('Только хост может освободить место');
        }
        await roomBinding.onHostReleaseSeat(playerId);
        return;
      }
      if (!auth.adminSecret) {
        throw new Error('Только хост может снять игрока с места');
      }
      const res = await unclaimMiltySeat(id, {
        playerId,
        adminSecret: auth.adminSecret,
      });
      const wasMine = String(auth.playerId) === String(playerId);
      if (wasMine) {
        setAuth((a) => ({ ...a, playerId: null, secret: null }));
        saveSession(id, { playerId: null, secret: null });
      }
      setDraft(res.draft);
    } catch (err) {
      const msg = String(err?.message || err);
      setError(msg === 'has-picks'
        ? 'Сначала отмените выборы этого игрока (Undo)'
        : msg);
    } finally {
      setBusy(false);
    }
  };

  const pickLabel = (category, value) => {
    if (category === 'faction') {
      const f = resolveFaction(draft?.factionPool?.find((x) => x.id === value) || value);
      return `фракцию «${f?.displayName || f?.name || value}»`;
    }
    if (category === 'slice') {
      return `слайс ${Number(value) + 1}`;
    }
    if (category === 'position') {
      const n = Number(value) + 1;
      return n === 1 ? 'место 1 (Speaker)' : `место ${n}`;
    }
    return String(value);
  };

  const onPick = async (category, value) => {
    if (!draft) return;
    const ok = await uiConfirm(`Точно выбрать ${pickLabel(category, value)}?`, {
      title: 'Подтверждение пика',
      confirmLabel: 'Выбрать',
      cancelLabel: 'Отмена',
      variant: 'info',
    });
    if (!ok) return;

    setBusy(true);
    setError(null);
    try {
      // Host always acts for the current turn player; sitting as a player must not steal picks.
      const pickAsId = isHost
        ? draft.currentPlayerId
        : (mySeatId != null ? mySeatId : draft.currentPlayerId);
      if (inRoom) {
        const res = await pickMiltyInRoom(roomBinding.roomId, {
          sessionToken: roomBinding.sessionToken,
          hostKey: roomBinding.hostKey,
          playerId: pickAsId,
          category,
          value,
          logIndex: draft.log?.length ?? 0,
        });
        setDraft(res.draft);
      } else {
        const res = await pickMilty(id, {
          playerId: pickAsId,
          secret: auth.secret,
          adminSecret: auth.adminSecret,
          category,
          value,
          logIndex: draft.log?.length ?? 0,
        });
        setDraft(res.draft);
      }
    } catch (err) {
      setError(String(err?.message || err?.data?.error || err));
    } finally {
      setBusy(false);
    }
  };

  const onUndo = async () => {
    setBusy(true);
    try {
      if (inRoom) {
        const res = await undoMiltyInRoom(roomBinding.roomId, { hostKey: roomBinding.hostKey });
        setDraft(res.draft);
      } else {
        const res = await undoMilty(id, { adminSecret: auth.adminSecret });
        setDraft(res.draft);
      }
    } catch (err) {
      setError(String(err?.message || err));
    } finally {
      setBusy(false);
    }
  };

  const toggleRegenPart = (part) => {
    setRegenSel((prev) => ({ ...prev, [part]: !prev[part] }));
  };

  const onRegenConfirm = async () => {
    const parts = ['slices', 'factions', 'order'].filter((key) => regenSel[key]);
    if (!parts.length) {
      setError('Выберите, что перегенерировать');
      return;
    }
    if ((draft?.log?.length || 0) > 0) {
      setError('Перегенерация только до первого выбора');
      return;
    }
    const labels = {
      slices: 'слайсы',
      factions: 'расы',
      order: 'порядок игроков',
    };
    const list = parts.map((p) => labels[p]).join(', ');
    const ok = await uiConfirm(`Перегенерировать: ${list}?`, {
      title: 'Подтверждение перегенерации',
      confirmLabel: 'Подтвердить',
      cancelLabel: 'Отмена',
      variant: 'info',
    });
    if (!ok) return;
    setBusy(true);
    setError(null);
    try {
      if (inRoom) {
        const res = await regenMiltyInRoom(roomBinding.roomId, {
          hostKey: roomBinding.hostKey,
          parts,
        });
        setDraft(res.draft);
      } else {
        const res = await regenMilty(id, {
          adminSecret: auth.adminSecret,
          parts,
        });
        setDraft(res.draft);
      }
      setRegenSel({ slices: false, factions: false, order: false });
    } catch (err) {
      setError(String(err?.message || err));
    } finally {
      setBusy(false);
    }
  };

  const onPromote = async () => {
    if (!roomBinding?.onPromote) return;
    setBusy(true);
    setError(null);
    try {
      await roomBinding.onPromote();
    } catch (err) {
      setError(String(err?.message || err));
    } finally {
      setBusy(false);
    }
  };

  const onSessionLogin = async () => {
    if (inRoom || !id) return;
    const code = String(sessionCode || '').trim();
    if (!code) {
      setSessionNote('Введите код игрока или код админа');
      return;
    }
    setBusy(true);
    setError(null);
    setSessionNote(null);
    try {
      const asAdmin = await fetchMiltyDraft(id, { adminSecret: code });
      if (asAdmin?.draft?.you?.isAdmin || asAdmin?.draft?.adminSecret) {
        const next = {
          adminSecret: code,
          playerId: auth.playerId,
          secret: auth.secret,
        };
        setDraft(asAdmin.draft);
        setArchived(!!asAdmin.archived);
        setAuth((a) => ({ ...a, ...next }));
        saveSession(id, { adminSecret: code });
        setSessionNote('Вход как хост (код админа). Код игрока вводится отдельно, если нужно место.');
        setSessionCode('');
        return;
      }

      const order = draft?.playerOrder || asAdmin?.draft?.playerOrder || [];
      const players = draft?.players || asAdmin?.draft?.players || {};
      for (const pid of order) {
        if (!players?.[pid]?.claimed) continue;
        const data = await fetchMiltyDraft(id, { playerId: pid, secret: code });
        if (data?.draft?.you && !data.draft.you.isAdmin) {
          const next = {
            playerId: String(data.draft.you.playerId || pid),
            secret: code,
          };
          setAuth((a) => ({ ...a, ...next }));
          saveSession(id, next);
          setDraft(data.draft);
          setArchived(!!data.archived);
          setSessionNote('Вход как игрок');
          setSessionCode('');
          return;
        }
      }
      setSessionNote('Неверный код игрока или админа');
    } catch (err) {
      setSessionNote(String(err?.message || err));
    } finally {
      setBusy(false);
    }
  };

  const result = draft?.done ? assembleResult(draft) : null;

  if (error && !draft) {
    return (
      <div className="milty-draft hub-shell hub-shell--column">
        <HubCosmosBackdrop />
        <div className="milty-draft__scroll">
          <div className="milty-draft__stage milty-draft__stage--center">
            <p className="milty-draft-error">{error}</p>
            <button
              type="button"
              className="milty-draft-tool"
              onClick={() => {
                allowHistoryLeaveRef.current = true;
                navigate('/milty/history', id ? { state: { backToDraftId: id } } : undefined);
              }}
            >
              История драфтов
            </button>
            <button
              type="button"
              className="milty-draft-tool"
              onClick={() => {
                allowHistoryLeaveRef.current = true;
                clearLastStandaloneRoute();
                navigate('/milty');
              }}
            >
              Создать новый
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!draft) {
    return (
      <div className="milty-draft hub-shell hub-shell--column">
        <HubCosmosBackdrop />
        <div className="milty-draft__scroll">
          <div className="milty-draft__stage milty-draft__stage--center">
            <i className="fa-solid fa-spinner fa-spin milty-draft-spinner" aria-hidden="true" />
          </div>
        </div>
      </div>
    );
  }

  const takenFactions = new Set(draft.taken?.factions || []);
  const takenSlices = new Set(draft.taken?.slices || []);
  const takenPositions = new Set(draft.taken?.positions || []);
  const factionById = Object.fromEntries(
    (draft.factionPool || []).map((f) => [f.id, resolveFaction(f)]),
  );
  const claimedBy = { faction: {}, slice: {}, position: {} };
  for (const p of Object.values(draft.players || {})) {
    if (p.faction != null) claimedBy.faction[p.faction] = p.name;
    if (p.slice != null) claimedBy.slice[p.slice] = p.name;
    if (p.position != null) claimedBy.position[p.position] = p.name;
  }

  const colHint = (open) => {
    if (draft.done) return null;
    if (canPick && open) {
      return <span className="milty-draft-label__hint is-open">выберите</span>;
    }
    if (canPick && !open) {
      return <span className="milty-draft-label__hint is-done">выбрано</span>;
    }
    if (!canPick && isMyTurn === false && myPlayer) {
      return <span className="milty-draft-label__hint is-wait">ожидание</span>;
    }
    return null;
  };
  const colStateClass = (open) => {
    if (draft.done || !canPick) return '';
    return open ? ' is-pick-open' : ' is-pick-done';
  };
  const pageTabs = [
    { id: 'draft', label: 'Драфт' },
    { id: 'map', label: 'Карта' },
    { id: 'log', label: 'Лог' },
    ...(!inRoom && !archived ? [{ id: 'session', label: 'Сессия' }] : []),
    ...(isHost ? [{ id: 'regen', label: 'Перегенерация' }] : []),
  ];
  const activePage = pageTabs.some((t) => t.id === pageTab) ? pageTab : 'draft';
  const draftTitle = draft.settings?.gameName
    || (inRoom ? `Комната ${roomBinding.roomId}` : `Milty ${draft.id}`);
  const draftCode = inRoom ? String(roomBinding.roomId) : String(draft.id);

  const copyText = async (text, markCopied) => {
    if (!text) return;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(String(text));
      } else {
        const ta = document.createElement('textarea');
        ta.value = String(text);
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      markCopied(true);
      window.setTimeout(() => markCopied(false), 1600);
    } catch {
      markCopied(true);
      window.setTimeout(() => markCopied(false), 1600);
    }
  };

  const copyRoomCode = () => copyText(draftCode, setCodeCopied);

  const hostKey = inRoom ? (roomBinding?.hostKey || null) : null;
  const seatSecret = inRoom ? (roomBinding?.seatSecret || null) : null;
  const playerCode = !inRoom ? (auth.secret || null) : null;
  const copyHostKey = () => copyText(hostKey, setHostKeyCopied);
  const copyAdminLink = () => copyText(adminLink, setHostKeyCopied);
  const copySeatSecret = () => copyText(seatSecret, setSeatSecretCopied);
  const copyPlayerCode = () => copyText(playerCode, setPlayerCodeCopied);

  return (
    <div className="milty-draft hub-shell hub-shell--column">
      <HubCosmosBackdrop />
      <div className="milty-draft__scroll">
      <div className={`milty-draft__stage${activePage === 'map' ? ' milty-draft__stage--map' : ''}`}>
        <header className="milty-draft__topbar">
          <div className="milty-draft__brand">
            <img
              className="milty-draft__brand-mark"
              src={brandMarkLg}
              alt=""
              width={64}
              height={64}
              draggable={false}
            />
            <div className="min-w-0">
              <h1 className="milty-draft__title">Milty Draft</h1>
              <p className="milty-draft__lead truncate" title={draftTitle}>{draftTitle}</p>
              {archived ? (
                <p className="milty-draft__lead">Архивная копия. Живой драфт уже истёк, карта и лог сохранены.</p>
              ) : null}
            </div>
          </div>

          <nav className="milty-page-tabs" role="tablist" aria-label="Разделы драфта">
            {pageTabs.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={activePage === t.id}
                onClick={() => setPageTab(t.id)}
                className={`milty-page-tab${activePage === t.id ? ' is-active' : ''}`}
              >
                {t.label}
              </button>
            ))}
          </nav>

          <div className="milty-draft__tools">
            <div className="milty-draft__codes">
              <div className="milty-draft__codes-wide">
                {inRoom ? (
                  <>
                    <span className="milty-draft-code" title={draftCode}>{draftCode}</span>
                    <button
                      type="button"
                      className={`milty-draft-tool milty-draft-tool--share${codeCopied ? ' is-copied' : ''}`}
                      onClick={copyRoomCode}
                      title={`Скопировать код ${draftCode}`}
                    >
                      <i className={`fa-solid ${codeCopied ? 'fa-check' : 'fa-copy'}`} aria-hidden="true" />
                      {codeCopied ? 'Скопировано' : 'Код'}
                    </button>
                  </>
                ) : null}
                {playerCode && (
                  <button
                    type="button"
                    className={`milty-draft-tool milty-draft-tool--seat-key${playerCodeCopied ? ' is-copied' : ''}`}
                    onClick={copyPlayerCode}
                    title={`Код игрока ${playerCode}: вход на своё место с другого устройства`}
                    aria-label="Скопировать код игрока"
                  >
                    <i className={`fa-solid ${playerCodeCopied ? 'fa-check' : 'fa-chair'}`} aria-hidden="true" />
                    {playerCodeCopied ? 'Игрок ✓' : 'Игрок'}
                  </button>
                )}
                {auth.adminSecret && !inRoom && (
                  <button
                    type="button"
                    className={`milty-draft-tool milty-draft-tool--host-key${hostKeyCopied ? ' is-copied' : ''}`}
                    onClick={() => copyText(auth.adminSecret, setHostKeyCopied)}
                    title={`Код админа: вкладка «Сессия» на другом устройстве`}
                    aria-label="Скопировать код админа"
                  >
                    <i className={`fa-solid ${hostKeyCopied ? 'fa-check' : 'fa-key'}`} aria-hidden="true" />
                    {hostKeyCopied ? 'Админ ✓' : 'Админ'}
                  </button>
                )}
                {seatSecret && (
                  <button
                    type="button"
                    className={`milty-draft-tool milty-draft-tool--seat-key${seatSecretCopied ? ' is-copied' : ''}`}
                    onClick={copySeatSecret}
                    title={`Код места ${seatSecret}: сесть сюда с другого устройства (хаб → Войти по коду)`}
                    aria-label="Скопировать код места"
                  >
                    <i className={`fa-solid ${seatSecretCopied ? 'fa-check' : 'fa-chair'}`} aria-hidden="true" />
                    {seatSecretCopied ? 'Место ✓' : 'Место'}
                  </button>
                )}
                {hostKey && (
                  <button
                    type="button"
                    className={`milty-draft-tool milty-draft-tool--host-key${hostKeyCopied ? ' is-copied' : ''}`}
                    onClick={copyHostKey}
                    title="Код хоста: перенос на другое устройство (хаб → Настройки → Я хост)"
                    aria-label="Скопировать код хоста"
                  >
                    <i className={`fa-solid ${hostKeyCopied ? 'fa-check' : 'fa-key'}`} aria-hidden="true" />
                    {hostKeyCopied ? 'Хост ✓' : 'Хост'}
                  </button>
                )}
              </div>

              <div className="milty-draft__conn" ref={connRef}>
                <button
                  type="button"
                  className={`milty-draft-tool milty-draft-tool--conn${connOpen ? ' is-open' : ''}`}
                  aria-expanded={connOpen}
                  aria-label={
                    seatSecret
                      ? 'Подключение: код комнаты и код места'
                      : (inRoom
                        ? 'Подключение: код комнаты'
                        : (playerCode ? 'Код драфта и код игрока' : 'Код драфта и админ-ссылка'))
                  }
                  title="Подключение"
                  onClick={() => setConnOpen((v) => !v)}
                >
                  <i className="fa-solid fa-wifi" aria-hidden="true" />
                </button>
                {connOpen && (
                  <div role="status" className="milty-draft-conn-pop">
                    <div className="milty-draft-conn-block">
                      <div className="milty-draft-conn-label">
                        {inRoom ? 'Код комнаты' : 'Код для игроков'}
                      </div>
                      <div className="milty-draft-conn-row">
                        <span className="milty-draft-conn-code" title={draftCode}>
                          {draftCode}
                        </span>
                        <button
                          type="button"
                          className="milty-draft-conn-copy"
                          onClick={copyRoomCode}
                          aria-label={inRoom ? 'Скопировать код комнаты' : 'Скопировать код драфта'}
                          title={codeCopied ? 'Скопировано' : 'Скопировать'}
                        >
                          <i className={`fa-solid ${codeCopied ? 'fa-check' : 'fa-copy'}`} aria-hidden="true" />
                        </button>
                      </div>
                      {!inRoom ? (
                        <p className="milty-draft-conn-hint">
                          Игроки: ссылка /milty/… или главная → «Войти по коду». Место — в драфте; после посадки сохраните код игрока.
                        </p>
                      ) : null}
                    </div>
                    {playerCode && (
                      <div className="milty-draft-conn-block">
                        <div className="milty-draft-conn-label">Код игрока</div>
                        <div className="milty-draft-conn-row">
                          <span className="milty-draft-conn-code">{playerCode}</span>
                          <button
                            type="button"
                            className="milty-draft-conn-copy"
                            onClick={copyPlayerCode}
                            aria-label="Скопировать код игрока"
                            title={playerCodeCopied ? 'Скопировано' : 'Скопировать'}
                          >
                            <i className={`fa-solid ${playerCodeCopied ? 'fa-check' : 'fa-copy'}`} aria-hidden="true" />
                          </button>
                        </div>
                        <p className="milty-draft-conn-hint">
                          С другого устройства: вкладка «Сессия» → код игрока.
                        </p>
                      </div>
                    )}
                    {auth.adminSecret && !inRoom && (
                      <div className="milty-draft-conn-block">
                        <div className="milty-draft-conn-label">Код админа</div>
                        <div className="milty-draft-conn-row">
                          <span className="milty-draft-conn-code is-host">{auth.adminSecret}</span>
                          <button
                            type="button"
                            className="milty-draft-conn-copy"
                            onClick={() => copyText(auth.adminSecret, setHostKeyCopied)}
                            aria-label="Скопировать код админа"
                            title={hostKeyCopied ? 'Скопировано' : 'Скопировать'}
                          >
                            <i className={`fa-solid ${hostKeyCopied ? 'fa-check' : 'fa-copy'}`} aria-hidden="true" />
                          </button>
                        </div>
                        <p className="milty-draft-conn-hint">
                          Отдельно от кода игрока. Вкладка «Сессия» → код админа.
                        </p>
                      </div>
                    )}
                    {seatSecret && (
                      <div className="milty-draft-conn-block">
                        <div className="milty-draft-conn-label">Код места</div>
                        <div className="milty-draft-conn-row">
                          <span className="milty-draft-conn-code">{seatSecret}</span>
                          <button
                            type="button"
                            className="milty-draft-conn-copy"
                            onClick={copySeatSecret}
                            aria-label="Скопировать код места"
                            title={seatSecretCopied ? 'Скопировано' : 'Скопировать'}
                          >
                            <i className={`fa-solid ${seatSecretCopied ? 'fa-check' : 'fa-copy'}`} aria-hidden="true" />
                          </button>
                        </div>
                      </div>
                    )}
                    {hostKey && (
                      <div className="milty-draft-conn-block">
                        <div className="milty-draft-conn-label">Код хоста</div>
                        <div className="milty-draft-conn-row">
                          <span className="milty-draft-conn-code is-host" title={hostKey}>
                            {String(hostKey).slice(0, 8)}…
                          </span>
                          <button
                            type="button"
                            className="milty-draft-conn-copy"
                            onClick={copyHostKey}
                            aria-label="Скопировать код хоста"
                            title={hostKeyCopied ? 'Скопировано' : 'Скопировать'}
                          >
                            <i className={`fa-solid ${hostKeyCopied ? 'fa-check' : 'fa-copy'}`} aria-hidden="true" />
                          </button>
                        </div>
                      </div>
                    )}
                    {!inRoom && adminLink && (
                      <div className="milty-draft-conn-block">
                        <div className="milty-draft-conn-label">Ссылка хоста</div>
                        <div className="milty-draft-conn-row">
                          <span className="milty-draft-conn-code is-host" title={adminLink}>
                            …?admin=…
                          </span>
                          <button
                            type="button"
                            className="milty-draft-conn-copy"
                            onClick={copyAdminLink}
                            aria-label="Скопировать админ-ссылку"
                            title={hostKeyCopied ? 'Скопировано' : 'Скопировать'}
                          >
                            <i className={`fa-solid ${hostKeyCopied ? 'fa-check' : 'fa-copy'}`} aria-hidden="true" />
                          </button>
                        </div>
                        <p className="milty-draft-conn-hint">
                          Только для вас: открывает драфт с правами хоста. Игрокам не отправлять.
                        </p>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
            {isHost && (
              <button
                type="button"
                disabled={busy || !draft.log?.length}
                onClick={onUndo}
                className="milty-draft-tool milty-draft-tool--undo"
              >
                <i className="fa-solid fa-rotate-left" aria-hidden="true" />
                Undo
              </button>
            )}
            {inRoom && draft.done && roomBinding?.onPromote && roomBinding?.hostKey && (
              <button
                type="button"
                disabled={busy}
                onClick={onPromote}
                className="milty-draft-tool milty-draft-tool--accent milty-draft-tool--promote"
              >
                На стол
              </button>
            )}
            <button
              type="button"
              className="milty-draft-tool milty-draft-tool--exit"
              aria-label={inRoom ? 'Выйти' : 'Назад'}
              title={inRoom ? 'Выйти' : 'Назад'}
              onClick={() => {
                if (roomBinding?.onLeave) {
                  roomBinding.onLeave();
                  return;
                }
                allowHistoryLeaveRef.current = true;
                clearLastStandaloneRoute();
                navigate('/');
              }}
            >
              <i className="fa-solid fa-right-from-bracket" aria-hidden="true" />
              <span className="milty-draft-tool__label">{inRoom ? 'Выйти' : 'Назад'}</span>
            </button>
          </div>
        </header>

        {activePage === 'draft' && (
          <>
            <div className="milty-draft__overview">
              <section className={`milty-draft__panel milty-draft__status${isMyTurn ? ' is-your-turn' : ''}`}>
                <h2 className="milty-draft-label">
                  Статус
                  {isMyTurn ? (
                    <span className="milty-draft-label__hint is-your-turn">Ваш ход</span>
                  ) : null}
                </h2>
                <div
                  className={`milty-draft-status__body${draft.done ? ' is-done' : ''}${isMyTurn ? ' is-your-turn' : ''}`}
                  style={{ '--status-progress': statusProgress }}
                >
                  <div className="milty-draft-status__row">
                    <div className="milty-draft-status__dial" aria-hidden="true">
                      <span className="milty-draft-status__dial-num">
                        {draft.done ? '✓' : turnIdx}
                      </span>
                    </div>
                    <div className="milty-draft-status__copy">
                      {draft.done ? (
                        <p className="milty-draft-status__done">Драфт завершён</p>
                      ) : (
                        <p className="milty-draft-status__turn">
                          Ход: <strong>{currentName || '…'}</strong>
                          <span className="milty-draft-status__pick">
                            {' '}· Пик {pickNow}/{pickTotal}
                          </span>
                        </p>
                      )}
                      {(myPlayer || isHost) && (
                        <div className="milty-draft-status__meta">
                          {myPlayer ? <span>Вы: {myPlayer.name}</span> : null}
                          {myPlayer && isHost ? (
                            <span className="milty-draft-status__sep" aria-hidden="true">·</span>
                          ) : null}
                          {isHost ? (
                            <span>
                              {inRoom
                                ? <>Хост · <code>{draftCode}</code></>
                                : 'Админ'}
                            </span>
                          ) : null}
                        </div>
                      )}
                      {!draft.done && canPick && openCatList.length > 0 && (
                        <div className="milty-draft-status__picks" aria-label="Что выбрать">
                          <span className="milty-draft-status__picks-label">Выберите:</span>
                          {openCatList.map((label) => (
                            <span key={label} className="milty-draft-pick-chip is-open">{label}</span>
                          ))}
                        </div>
                      )}
                      {!draft.done && !canPick && myPlayer && !isMyTurn && (
                        <p className="milty-draft-status__guide is-wait">
                          Сейчас ходит {currentName || 'другой игрок'}. Доступные блоки подсветятся на вашем ходу.
                        </p>
                      )}
                      {!inRoom && !archived && !draft.done && !auth.secret && !auth.playerId && (
                        <p className="milty-draft-status__guide">
                          Выберите место в очереди ниже — кнопка «Занять».
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="milty-draft-status__bar" aria-hidden="true" />
                </div>
                {error && <p className="milty-draft-error" role="alert">{error}</p>}
              </section>

              <section className="milty-draft__panel milty-draft__queue">
                <h2 className="milty-draft-label">Очередь драфта</h2>
                <div className="milty-turn-order">
                  {draft.playerOrder.map((pid, i) => {
                    const p = draft.players[pid];
                    const fac = p.faction ? (factionById[p.faction] || resolveFaction(p.faction)) : null;
                    const isTurn = pid === draft.currentPlayerId && !draft.done;
                    const isYou = String(pid) === String(auth.playerId)
                      || (inRoom && mySeatId != null && String(pid) === String(mySeatId));
                    const seatTaken = !!p.claimed;
                    const hostCanSit = isHost
                      && (
                        inRoom
                          ? typeof roomBinding?.onHostClaimSeat === 'function'
                          : !!auth.adminSecret
                      );
                    // In-room: keep original seat-dot UX. Solo: Занять + host free / reclaim.
                    const noPicks = p.faction == null && p.slice == null && p.position == null;
                    const alreadySeatedSolo = !inRoom && mySeatId != null;
                    const canClaimHere = !seatTaken && (
                      inRoom
                        ? hostCanSit
                        : (!alreadySeatedSolo && (hostCanSit || !auth.secret))
                    );
                    const canFreeHere = inRoom
                      && seatTaken
                      && noPicks
                      && (
                        isYou
                        || (hostCanSit && (isYou || !!auth.adminSecret || !!roomBinding?.hostKey))
                      );
                    const canHostFreeHere = !inRoom && seatTaken && hostCanSit;
                    const canReclaimHere = !inRoom
                      && seatTaken
                      && !auth.secret
                      && !isYou
                      && !canHostFreeHere;
                    const roomDotActive = !busy && (canClaimHere || canFreeHere);
                    const soloSeatActive = !busy && (canHostFreeHere || canReclaimHere);
                    return (
                      <article
                        key={pid}
                        className={`milty-turn-card${isTurn ? ' is-current' : ''}${isYou ? ' is-you' : ''}${seatTaken ? ' is-claimed' : ' is-open'}`}
                      >
                        <span className="milty-turn-card__idx">{i + 1}</span>
                        <span className="milty-turn-card__fac">
                          {fac ? (
                            <FactionIcon faction={fac} size={26} />
                          ) : (
                            <span className="milty-turn-card__fac-ph" aria-hidden="true" />
                          )}
                        </span>
                        <div className="milty-turn-card__main min-w-0">
                          <div className="milty-turn-card__name">
                            <span className="milty-turn-card__name-text">{p.name}</span>
                            {isYou ? <span className="milty-turn-card__you">вы</span> : null}
                            {isTurn ? <span className="milty-turn-card__badge">ход</span> : null}
                            {inRoom ? (
                              <button
                                type="button"
                                className={`milty-turn-card__seat-dot${seatTaken ? ' is-on' : ''}${roomDotActive ? ' is-clickable' : ''}`}
                                title={
                                  seatTaken
                                    ? (canFreeHere ? 'Освободить место' : 'Место занято')
                                    : (canClaimHere
                                      ? (hostCanSit ? 'Сесть как игрок (хост+игрок)' : 'Занять место')
                                      : 'Место свободно')
                                }
                                aria-label={
                                  seatTaken
                                    ? (canFreeHere ? 'Освободить место' : 'Место занято')
                                    : (canClaimHere ? 'Занять место' : 'Место свободно')
                                }
                                disabled={!roomDotActive}
                                onClick={() => {
                                  if (seatTaken && canFreeHere) onUnclaim(pid);
                                  else if (!seatTaken && canClaimHere) onClaim(pid);
                                }}
                              />
                            ) : canClaimHere ? (
                              <button
                                type="button"
                                className="milty-turn-card__act"
                                disabled={busy}
                                onClick={() => onClaim(pid)}
                              >
                                Занять
                              </button>
                            ) : seatTaken ? (
                              <button
                                type="button"
                                className={`milty-turn-card__seat-dot is-on${soloSeatActive ? ' is-clickable' : ''}`}
                                title={
                                  canHostFreeHere
                                    ? 'Снять игрока с места'
                                    : (canReclaimHere ? 'Войти по коду игрока' : 'Место занято')
                                }
                                aria-label={
                                  canHostFreeHere
                                    ? 'Снять игрока с места'
                                    : (canReclaimHere ? 'Войти по коду игрока' : 'Место занято')
                                }
                                disabled={!soloSeatActive}
                                onClick={() => {
                                  if (canHostFreeHere) onUnclaim(pid);
                                  else if (canReclaimHere) onReclaim(pid);
                                }}
                              />
                            ) : null}
                          </div>
                          <div className="milty-turn-card__meta">
                            {!fac ? (
                              <>
                                <span className="is-empty">раса —</span>
                                <span className="milty-turn-card__sep" aria-hidden="true">|</span>
                              </>
                            ) : null}
                            <span className={p.slice != null ? '' : 'is-empty'}>
                              {p.slice != null ? `слайс ${p.slice + 1}` : 'слайс —'}
                            </span>
                            <span className="milty-turn-card__sep" aria-hidden="true">|</span>
                            <span className={p.position != null ? '' : 'is-empty'}>
                              {p.position != null
                                ? (p.position === 0 ? 'Speaker' : seatOrdinalLabel(p.position + 1))
                                : 'место —'}
                            </span>
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </section>
            </div>

            <div className="milty-draft__board">
              <section className={`milty-draft__panel milty-draft__col milty-draft__col--factions${colStateClass(openCats.faction)}`}>
                <h2 className="milty-draft-label">
                  <span>Фракции</span>
                  {colHint(openCats.faction)}
                </h2>
                <div className="milty-draft-factions">
                  {draft.factionPool.map((raw) => {
                    const f = resolveFaction(raw);
                    const taken = takenFactions.has(f.id);
                    const catLocked = pickPlayer?.faction != null;
                    const locked = busy || draft.done || !canPick || catLocked;
                    const canSelect = !taken && !locked;
                    const by = claimedBy.faction[f.id];
                    const wiki = f?.wiki || null;
                    const refUrl = factionReferenceUrl(f?.id);
                    return (
                      <div
                        key={f.id}
                        role={canSelect ? 'button' : undefined}
                        tabIndex={canSelect ? 0 : undefined}
                        onClick={() => {
                          if (!canSelect) return;
                          onPick('faction', f.id);
                        }}
                        onKeyDown={(e) => {
                          if (!canSelect) return;
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            onPick('faction', f.id);
                          }
                        }}
                        className={`milty-pick milty-draft-fac${taken ? ' milty-pick--taken' : ''}${canSelect ? ' is-pickable' : ''}${!taken && catLocked && canPick ? ' milty-pick--cat-locked' : ''}`}
                      >
                        {by ? <span className="milty-pick-tag" title={by}>{by}</span> : null}
                        <div className="milty-draft-fac__main">
                          <div className="milty-draft-fac__visual">
                            <FactionIcon faction={f} size={56} />
                          </div>
                          <div className="milty-draft-fac__title">{f.displayName || f.name}</div>
                        </div>
                        <div className="milty-draft-fac__side">
                          {wiki ? (
                            <a
                              href={wiki}
                              target="_blank"
                              rel="noreferrer"
                              className="milty-draft-fac__link"
                              onClick={(e) => e.stopPropagation()}
                            >
                              [wiki]
                            </a>
                          ) : null}
                          {refUrl ? (
                            <button
                              type="button"
                              className="milty-draft-fac__link"
                              onClick={(e) => {
                                e.stopPropagation();
                                setReferenceFaction({
                                  id: f.id,
                                  name: f.displayName || f.name,
                                  url: refUrl,
                                });
                              }}
                            >
                              [reference]
                            </button>
                          ) : null}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>

              <section className={`milty-draft__panel milty-draft__panel--overflow milty-draft__col milty-draft__col--slices${colStateClass(openCats.slice)}`}>
                <h2 className="milty-draft-label">
                  <span>Слайсы</span>
                  {colHint(openCats.slice)}
                </h2>
                <div className="milty-draft-slices">
                  {draft.slicePool.map((s, idx) => {
                    const taken = takenSlices.has(idx);
                    const catLocked = pickPlayer?.slice != null;
                    const locked = busy || draft.done || !canPick || catLocked;
                    const canSelect = !taken && !locked;
                    const by = claimedBy.slice[idx];
                    return (
                      <div
                        key={idx}
                        role={canSelect ? 'button' : undefined}
                        tabIndex={canSelect ? 0 : undefined}
                        onClick={() => {
                          if (!canSelect) return;
                          onPick('slice', idx);
                        }}
                        onKeyDown={(e) => {
                          if (!canSelect) return;
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            onPick('slice', idx);
                          }
                        }}
                        className={`milty-pick milty-slice-card milty-draft-slice${
                          taken ? ' milty-pick--taken' : ''
                        }${canSelect ? ' is-pickable' : ''}${!taken && catLocked && canPick ? ' milty-pick--cat-locked' : ''}`}
                      >
                        {by ? <span className="milty-pick-tag" title={by}>{by}</span> : null}
                        <div className="milty-draft-slice__title">Слайс {idx + 1}</div>
                        <div className="milty-draft-slice__visual">
                          <MiltySliceGraph tileIds={s.tileIds} />
                        </div>
                        <div className="milty-slice-card__body">
                          <div className="milty-slice-stats-rail">
                            <div className="milty-slice-stats-rail__icons">
                              <SliceMeta slice={s} />
                            </div>
                            <div className="milty-res-block">
                              <SliceResourceCount
                                label="Total:"
                                resources={s.totalResources}
                                influence={s.totalInfluence}
                              />
                              <SliceResourceCount
                                label="Optimal:"
                                resources={s.optimalResources}
                                influence={s.optimalInfluence}
                              />
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>

              <section className={`milty-draft__panel milty-draft__col milty-draft__col--seats${colStateClass(openCats.position)}`}>
                <h2 className="milty-draft-label">
                  <span>Места за столом</span>
                  {colHint(openCats.position)}
                </h2>
                <div className="milty-draft-seats">
                  {draft.playerOrder.map((_, idx) => {
                    const taken = takenPositions.has(idx);
                    const catLocked = pickPlayer?.position != null;
                    const locked = busy || draft.done || !canPick || catLocked;
                    const canSelect = !taken && !locked;
                    const by = claimedBy.position[idx];
                    return (
                      <button
                        key={idx}
                        type="button"
                        disabled={taken || locked}
                        onClick={() => onPick('position', idx)}
                        className={`milty-pick milty-draft-seat${taken ? ' milty-pick--taken' : ''}${canSelect ? ' is-pickable' : ''}${!taken && catLocked && canPick ? ' milty-pick--cat-locked' : ''}`}
                      >
                        {by ? <span className="milty-pick-tag" title={by}>{by}</span> : null}
                        <span className="milty-draft-seat__title">
                          {idx === 0 ? 'Speaker' : seatOrdinalLabel(idx + 1)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </section>
            </div>

            {draft.done && result && (
              <section className="milty-draft__panel milty-draft__panel--result">
                <div className="milty-draft-result-head">
                  <h2 className="milty-draft-label">Итог</h2>
                  {inRoom && roomBinding?.onPromote && roomBinding?.hostKey && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={onPromote}
                      className="milty-draft-cta"
                    >
                      На стол — создать партию
                    </button>
                  )}
                </div>
                <div className="milty-draft-result-grid">
                  {result.map((seat, idx) => {
                    const fac = seat?.faction ? resolveFaction(seat.faction) : null;
                    return (
                      <div key={idx} className="milty-draft-result-card">
                        <div className="milty-draft-label">
                          Место {idx + 1}
                          {idx === 0 ? ' · Speaker' : ''}
                        </div>
                        {seat ? (
                          <>
                            <div className="milty-draft-result-card__name">{seat.name}</div>
                            <div className="milty-draft-result-card__fac">
                              {fac && <FactionIcon faction={fac} size={28} />}
                              <span>{fac?.displayName || fac?.name || '—'}</span>
                            </div>
                            {seat.slice?.tileIds && (
                              <div className="milty-draft-result-card__slice">
                                <MiltySliceGraph tileIds={seat.slice.tileIds} />
                                <div className="milty-res-block">
                                  <SliceResourceCount
                                    label="Optimal:"
                                    resources={seat.slice.optimalResources}
                                    influence={seat.slice.optimalInfluence}
                                  />
                                </div>
                              </div>
                            )}
                          </>
                        ) : (
                          <div className="milty-draft-seat__empty">пусто</div>
                        )}
                      </div>
                    );
                  })}
                </div>
                <p className="milty-draft-hint">Seed: {draft.settings?.seed}</p>
              </section>
            )}
          </>
        )}

        {activePage === 'map' && (
          <section className="milty-draft__panel milty-draft__panel--overflow milty-draft__panel--map">
            <h2 className="milty-draft-label">Общая карта</h2>
            <MiltyDraftMap draft={draft} />
            <p className="milty-draft-hint milty-draft-hint--center milty-draft-hint--map">
              Карта собирается по мере выбора позиции и слайса.
              {' '}Кнопки поворота сдвигают игроков по местам за столом (только вид).
              {' '}Для 3–5 игроков пустой сектор закрывают гиперлинии.
            </p>
          </section>
        )}

        {activePage === 'log' && (
          <section className="milty-draft__panel">
            <h2 className="milty-draft-label">Лог ходов</h2>
            {!(draft.log?.length) ? (
              <p className="milty-draft-hint">Пока пусто</p>
            ) : (
              <ol className="milty-log">
                {[...draft.log].map((entry, i) => {
                  const name = draft.players?.[entry.playerId]?.name || '—';
                  return (
                    <li
                      key={`${i}-${entry.playerId}-${entry.category}`}
                      className="milty-log__item"
                    >
                      <span className="milty-log__n">{i + 1}.</span>
                      <strong className="milty-log__who">{name}</strong>
                      <span className="milty-log__what"> выбрал {pickLabel(entry.category, entry.value)}</span>
                    </li>
                  );
                }).reverse()}
              </ol>
            )}
          </section>
        )}

        {activePage === 'session' && !inRoom && (
          <section className="milty-draft__panel">
            <h2 className="milty-draft-label">Сессия</h2>
            <p className="milty-draft-hint">
              Код админа и код игрока — разные. Введите нужный: админ даёт права хоста, игрок — ваше место.
            </p>
            <label className="milty-session-field">
              <span className="milty-draft-conn-label">Код</span>
              <div className="milty-session-row">
                <input
                  className="milty-session-input"
                  value={sessionCode}
                  onChange={(e) => setSessionCode(e.target.value)}
                  placeholder="Код игрока или админа"
                  autoComplete="off"
                  spellCheck={false}
                  disabled={busy}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      onSessionLogin();
                    }
                  }}
                />
                <button
                  type="button"
                  className="milty-draft-tool milty-draft-tool--accent"
                  disabled={busy || !String(sessionCode || '').trim()}
                  onClick={onSessionLogin}
                >
                  Войти
                </button>
              </div>
            </label>
            {sessionNote ? (
              <p className={`milty-draft-hint${/неверн|ошиб|error/i.test(sessionNote) ? ' milty-draft-error' : ''}`} role="status">
                {sessionNote}
              </p>
            ) : null}
            {(auth.adminSecret || auth.secret) ? (
              <div className="milty-draft-conn-block" style={{ marginTop: '1rem' }}>
                <div className="milty-draft-conn-label">Текущая сессия на устройстве</div>
                {auth.adminSecret ? (
                  <p className="milty-draft-hint">Хост: код сохранён</p>
                ) : null}
                {auth.secret ? (
                  <p className="milty-draft-hint">
                    Игрок: место {auth.playerId != null ? `#${auth.playerId}` : '—'}
                  </p>
                ) : (
                  <p className="milty-draft-hint">Игрок: место не занято</p>
                )}
              </div>
            ) : null}
          </section>
        )}

        {activePage === 'regen' && (
          <section className="milty-draft__panel">
            <h2 className="milty-draft-label">Перегенерация</h2>
            {draft.done ? (
              <p className="milty-draft-hint">Драфт завершён — перегенерация недоступна.</p>
            ) : (draft.log?.length || 0) > 0 ? (
              <p className="milty-draft-hint">
                Перегенерация доступна только до первого выбора. Уже есть пики — сбросить можно через Undo.
              </p>
            ) : (
              <>
                <p className="milty-draft-hint">
                  Отметьте, что нужно обновить, затем подтвердите. Можно выбрать несколько пунктов.
                  При перегенерации рас новые расы стараются не повторять текущий пул.
                </p>
                <div className="milty-draft-regen" role="group" aria-label="Что перегенерировать">
                  <button
                    type="button"
                    disabled={busy}
                    aria-pressed={regenSel.slices}
                    onClick={() => toggleRegenPart('slices')}
                    className={`milty-draft-tool milty-draft-tool--wide milty-draft-regen__opt${
                      regenSel.slices ? ' is-active' : ''
                    }`}
                  >
                    <i className={`fa-solid ${regenSel.slices ? 'fa-square-check' : 'fa-square'}`} aria-hidden="true" />
                    Слайсы
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    aria-pressed={regenSel.factions}
                    onClick={() => toggleRegenPart('factions')}
                    className={`milty-draft-tool milty-draft-tool--wide milty-draft-regen__opt${
                      regenSel.factions ? ' is-active' : ''
                    }`}
                  >
                    <i className={`fa-solid ${regenSel.factions ? 'fa-square-check' : 'fa-square'}`} aria-hidden="true" />
                    Расы
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    aria-pressed={regenSel.order}
                    onClick={() => toggleRegenPart('order')}
                    className={`milty-draft-tool milty-draft-tool--wide milty-draft-regen__opt${
                      regenSel.order ? ' is-active' : ''
                    }`}
                  >
                    <i className={`fa-solid ${regenSel.order ? 'fa-square-check' : 'fa-square'}`} aria-hidden="true" />
                    Порядок игроков
                  </button>
                </div>
                <button
                  type="button"
                  disabled={busy || !(regenSel.slices || regenSel.factions || regenSel.order)}
                  onClick={onRegenConfirm}
                  className="milty-draft-tool milty-draft-tool--wide milty-draft-tool--accent milty-draft-regen__confirm"
                >
                  Подтвердить перегенерацию
                </button>
              </>
            )}
          </section>
        )}

        <p className="milty-draft-foot">
          Inspired by miltydraft / shenanigans-be. Неофициальный фанатский инструмент. Тайлы: milty.shenanigans.be.
        </p>
      </div>
      </div>

      {referenceFaction ? (
        <div
          className="milty-ref-popup"
          role="dialog"
          aria-modal="true"
          aria-label={`Reference: ${referenceFaction.name}`}
          onClick={() => setReferenceFaction(null)}
        >
          <button
            type="button"
            className="milty-ref-popup__close"
            aria-label="Закрыть"
            onClick={() => setReferenceFaction(null)}
          >
            ×
          </button>
          <img
            src={referenceFaction.url}
            alt={referenceFaction.name}
            className="milty-ref-popup__img"
            onClick={(e) => e.stopPropagation()}
            draggable={false}
          />
        </div>
      ) : null}

      <AppDialog dialog={dialog} onClose={close} />
    </div>
  );
}

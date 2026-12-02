import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { MiltyDraftMap } from './MiltyDraftMap';
import { MiltySliceGraph } from './MiltySliceGraph';
import { HubCosmosBackdrop } from './HubCosmosBackdrop';
import { AppDialog } from './AppDialog';
import { fallCardById } from '../twilightFall/cards';
import { currentFallActor, fallMapDraft } from '../twilightFall/draft';
import { sliceSpecialties, tileImageUrl, wormholeSymbol } from '../milty/tiles';
import { KING_UNITS, allKings, kingById } from '../twilightFall/kings';
import { useAppDialog } from '../hooks/useAppDialog';
import { ROLES } from '../sync/permissions';

const ECHO_LABEL = {
  creuss: 'Врата Креуса и карта «Эхо»',
  sorrow: 'Скорбь и карта «Эхо»',
};

const TECH_ICON = {
  biotic: '/tech-icons/biotic.webp',
  propulsion: '/tech-icons/propulsion.webp',
  cybernetic: '/tech-icons/cybernetic.webp',
  warfare: '/tech-icons/warfare.webp',
};

function SliceMeta({ slice }) {
  const specs = sliceSpecialties(slice.tileIds);
  const worms = slice.wormholes || [];
  const legends = slice.legendaryPlanets || [];
  return (
    <div className="milty-draft-slice-meta">
      {specs.map((spec, index) => (
        TECH_ICON[spec] ? (
          <img
            key={`${spec}-${index}`}
            src={TECH_ICON[spec]}
            alt={spec}
            title={spec}
            className="milty-draft-slice-meta__tech"
            draggable={false}
          />
        ) : (
          <span key={`${spec}-${index}`} className="milty-draft-slice-meta__letter" title={spec}>
            {spec.slice(0, 1)}
          </span>
        )
      ))}
      {legends.map((name, index) => (
        <img
          key={index}
          src="/milty/legendary.png"
          alt="Legendary"
          title={name}
          className="milty-draft-slice-meta__leg"
          draggable={false}
        />
      ))}
      {worms.map((worm) => (
        <span
          key={worm}
          className={`milty-draft-slice-meta__wh milty-draft-slice-meta__wh--${String(worm).toLowerCase()}`}
          title={worm}
          aria-label={`Wormhole ${worm}`}
        >
          {wormholeSymbol(worm)}
        </span>
      ))}
    </div>
  );
}

const SHEET_STATS = [
  ['cost', 'Цена'],
  ['combat', 'Бой'],
  ['move', 'Ход'],
  ['capacity', 'Вмест.'],
];

function sheetValue(unit, key) {
  const value = unit[key];
  if (value == null || value === '') return null;
  return value === 0.5 ? '½' : value;
}

function SheetStats({ unit }) {
  const stats = SHEET_STATS.flatMap(([key, label]) => {
    const value = sheetValue(unit, key);
    if (value == null) return [];
    const dice = key === 'combat' && unit.dice > 1 ? unit.dice : null;
    return [[label, value, dice]];
  });
  if (!stats.length) return null;
  return (
    <div className="tf-sheet-stats">
      {stats.map(([label, value, dice]) => (
        <div key={label} className={dice ? 'is-dice' : undefined}>
          <b>
            {value}
            {dice ? <i>×{dice}</i> : null}
          </b>
          <span>{label}</span>
        </div>
      ))}
    </div>
  );
}

const KING_FIGURINE = {
  ruby: 'red',
  aur: 'orange',
  avarice: 'yellow',
  lakoe: 'green',
  saint: 'blue',
  viroset: 'purple',
  janovet: 'pink',
  lurch: 'black',
};

const UNIT_FILE = {
  warsun: 'War_Sun_Plastic.webp',
  cruiser: 'Cruiser_Plastic.webp',
  dread: 'Dreadnought_Plastic.webp',
  destroyer: 'Destroyer_Plastic.webp',
  carrier: 'Carrier_Plastic.webp',
  fighter: 'Fighter_Plastic.webp',
  infantry: 'Infantry_Plastic.webp',
  flagship: 'Flagship_Plastic.webp',
  mech: 'Mech_Plastic.webp',
};

function unitIcon(slot, kingId) {
  if (slot === 'pds') return '/units/pds.png?v=2';
  if (slot === 'dock') return '/units/space-dock.png?v=2';
  const file = UNIT_FILE[slot];
  if (!file) return null;
  return `/figurines/${KING_FIGURINE[kingId] || 'orange'}/${file}`;
}

function SheetCard({ unit, kicker, slot = null, kingId = null, compact = false, className = '' }) {
  const icon = slot ? unitIcon(slot, kingId) : null;
  const tint = slot === 'pds' || slot === 'dock' ? kingId : null;
  return (
    <article className={`tf-sheet-card${compact ? ' is-compact' : ''} ${className}`.trim()}>
      <div className="tf-sheet-card-title">
        {icon ? (
          <span className={`tf-sheet-unit-token${tint ? ` is-${tint}` : ''}`}>
            <img src={icon} alt="" className="tf-sheet-unit-icon" />
          </span>
        ) : null}
        <h4>{unit.nameRu || unit.name}</h4>
      </div>
      {kicker ? <p className="tf-sheet-kicker">{kicker}</p> : null}
      {unit.traits?.length ? (
        <p className="tf-sheet-traits">
          {unit.traits.map((trait) => <span key={trait}>+ {trait}</span>)}
        </p>
      ) : null}
      {unit.ability ? <p className="tf-sheet-ability" title={unit.ability}>{unit.ability}</p> : null}
      {unit.text ? <p className="tf-sheet-ability" title={unit.text}>{unit.text}</p> : null}
      <SheetStats unit={unit} />
    </article>
  );
}

function KingSheet({ king, canPick = false, onPick = null, onClose }) {
  const units = Object.fromEntries(KING_UNITS.map((unit) => [unit.slot, unit]));
  return (
    <div className="tf-choice-popup" role="dialog" aria-modal="true" aria-label={king.nameRu} onClick={onClose}>
      <button type="button" className="milty-ref-popup__close" aria-label="Закрыть" onClick={onClose}>×</button>
      <div className="tf-king-sheet-wrap" onClick={(event) => event.stopPropagation()}>
        <article
          className={`tf-king-sheet${king.id === 'lurch' ? ' is-dark' : ''}`}
          style={{ '--king-color': king.color }}
        >
          <SheetCard className="tf-sheet-flag" unit={king.flagship} kicker={king.flagship.kind || 'Флагман'} slot="flagship" kingId={king.id} />
          <h3 className="tf-sheet-title">{king.nameRu}</h3>
          <div className="tf-sheet-body">
            <div className="tf-sheet-lead">
              <SheetCard unit={units.warsun} slot="warsun" kingId={king.id} />
              <SheetCard unit={king.mech} kicker={king.mech.kind || 'Мех'} slot="mech" kingId={king.id} />
            </div>
            <div className="tf-sheet-units">
              <SheetCard unit={units.cruiser} slot="cruiser" kingId={king.id} compact />
              <SheetCard unit={units.dread} slot="dread" kingId={king.id} compact />
              <SheetCard unit={units.destroyer} slot="destroyer" kingId={king.id} compact />
              <SheetCard unit={units.carrier} slot="carrier" kingId={king.id} compact />
              <SheetCard unit={units.fighter} slot="fighter" kingId={king.id} compact />
              <SheetCard unit={units.infantry} slot="infantry" kingId={king.id} compact />
            </div>
          </div>
          <div className="tf-sheet-side">
            <div className={`tf-sheet-portrait${king.portrait ? '' : ' is-empty'}`}>
              {king.portrait ? <img src={king.portrait} alt={king.nameRu} /> : null}
              <p className="tf-sheet-flavor">{king.flavor}</p>
            </div>
            <SheetCard unit={units.pds} slot="pds" kingId={king.id} compact />
            <SheetCard unit={units.dock} slot="dock" kingId={king.id} compact />
          </div>
          <div className="tf-sheet-rail">
            <div className="tf-sheet-commodities">
              <b>{king.commodities}</b>
              <span>Продукция</span>
            </div>
          </div>
        </article>
        {canPick ? (
          <button type="button" className="tf-keep" onClick={onPick}>Выбрать короля</button>
        ) : null}
      </div>
    </div>
  );
}

function SliceResourceCount({ label, resources, influence }) {
  const fmt = (value) => (Number.isFinite(Number(value)) ? String(value) : '—');
  return (
    <div className="milty-res-row">
      <span className="milty-res-label">{label}</span>
      <span className="milty-res-pair">
        <abbr className="milty-res milty-res--resources" title="resources">{fmt(resources)}</abbr>
        <abbr className="milty-res milty-res--influence" title="influence">{fmt(influence)}</abbr>
      </span>
    </div>
  );
}

function seatList(draft) {
  return (draft?.playerOrder || []).map((id) => draft.players[id]).filter(Boolean);
}

function cardChoiceSeats(draft, seats, { isAdmin, myId }) {
  if (isAdmin || (draft?.phase !== 'pass' && draft?.phase !== 'assign')) return seats;
  if (myId == null) return [];
  return seats.filter((seat) => String(seat.id) === String(myId));
}

function SeatBlock({
  seat,
  draft,
  sealed = false,
  onReveal = null,
  connected = null,
  children,
}) {
  const picked = !!(draft.picks?.[seat.id] || seat.ready);
  const keptCount = seat.keptCount ?? seat.kept?.length ?? 0;
  const assigned = !!(seat.assign || (draft.phase === 'assign' && seat.ready));
  const pinned = ['priorityId', 'homeId', 'fleetId'].filter((key) => seat.pending?.[key]).length;
  const ready = draft.phase === 'assign' ? assigned : picked;
  const status = draft.phase === 'assign'
    ? (assigned ? 'Назначил' : pinned > 0 ? `Назначает · ${pinned} из 3` : 'Назначает')
    : (picked ? 'Карта выбрана' : 'Выбирает');
  return (
    <section className={`tf-seat${ready ? ' is-ready' : ''}${sealed ? ' is-sealed' : ''}`}>
      <header className="tf-seat-head">
        <div className="tf-seat-title">
          <h2>{seat.name}</h2>
          {connected != null ? (
            <span
              className={`tf-seat-link${connected ? ' is-on' : ''}`}
              title={connected ? 'Игрок подключился' : 'Ждёт подключения'}
              aria-label={connected ? 'Игрок подключился' : 'Ждёт подключения'}
            >
              <i
                className={`fa-solid ${connected ? 'fa-wifi' : 'fa-hourglass-half'}`}
                aria-hidden="true"
              />
            </span>
          ) : null}
        </div>
        <span className="tf-seat-status">
          {status}
          {keptCount > 0 && draft.phase === 'pass' ? ` · оставил ${keptCount}` : ''}
        </span>
      </header>
      <div className="tf-seat-secret" aria-hidden={sealed || undefined}>
        {children}
      </div>
      {sealed ? (
        <button type="button" className="tf-seat-veil" onClick={() => onReveal?.(seat)}>
          <strong>Карты скрыты</strong>
          <span>Нажмите, чтобы открыть</span>
        </button>
      ) : null}
    </section>
  );
}

function keptCardIds(seat, draft) {
  const ids = [...(seat?.kept || [])];
  const picked = draft?.picks?.[seat?.id];
  if (picked && !ids.includes(picked)) ids.push(picked);
  return ids;
}

function CardFace({
  card,
  picked = false,
  passing = false,
  onPick = null,
  onReference = null,
  disabled = false,
}) {
  if (!card) return null;
  const fleet = card.startingFleet || [];
  return (
    <article className={`tf-card${picked ? ' is-picked' : ''}${passing ? ' is-passing' : ''}`}>
      <header className="tf-card-head">
        {card.iconUrl ? <img src={card.iconUrl} alt="" className="tf-card-icon" /> : <span className="tf-card-icon" />}
        <span className="tf-card-num" title="Номер под гербом">{card.priority}</span>
      </header>
      <h3 className="tf-card-name">{card.name}</h3>
      {card.keleresHome || !card.home?.tileId ? (
        <p className="tf-card-line">
          <span>Родная система</span>
          Случайная нерозданная система
        </p>
      ) : (
        <figure className="tf-home">
          <img src={tileImageUrl(card.home.tileId)} alt="" />
          <figcaption>
            {card.home.label}
            {card.boardTileId ? (
              <span className="tf-gate">
                <img src={tileImageUrl(card.boardTileId)} alt="" />
                На поле: {card.boardName}
              </span>
            ) : null}
          </figcaption>
        </figure>
      )}
      <div className="tf-units" aria-label="Стартовый флот">
        {fleet.map((unit) => (
          <span key={unit.id} className="tf-unit" title={unit.text}>
            <img src={unit.image} alt="" />
            <b>×{unit.count}</b>
          </span>
        ))}
      </div>
      <div className="tf-card-actions">
        {card.referenceUrl ? (
          <button
            type="button"
            className="tf-ref"
            onClick={() => onReference?.(card)}
          >
            reference
          </button>
        ) : null}
        {onPick ? (
          <button type="button" className="tf-keep" disabled={disabled} onClick={onPick}>
            {picked ? 'Выбрана' : 'Оставить'}
          </button>
        ) : null}
      </div>
    </article>
  );
}

const ASSIGN_SLOTS = [
  ['priorityId', 'Номер хода'],
  ['homeId', 'Родная система'],
  ['fleetId', 'Стартовый флот'],
];

function AssignValue({ card, kind }) {
  if (!card) return <span className="tf-assign-empty">Выбрать</span>;
  if (kind === 'priorityId') return <b className="tf-assign-num">{card.priority}</b>;
  if (kind === 'homeId') {
    if (card.keleresHome || !card.home?.tileId) {
      return <span className="tf-assign-note">Случайная нерозданная система</span>;
    }
    return (
      <figure className="tf-home">
        <img src={tileImageUrl(card.home.tileId)} alt="" />
        <figcaption>{card.home.label}</figcaption>
      </figure>
    );
  }
  return (
    <div className="tf-units" aria-label="Стартовый флот">
      {(card.startingFleet || []).map((unit) => (
        <span key={unit.id} className="tf-unit" title={unit.text}>
          <img src={unit.image} alt="" />
          <b>×{unit.count}</b>
        </span>
      ))}
    </div>
  );
}

function AssignSeat({ seat, onAssign, onSlot, onReference = null }) {
  const kept = (seat.kept || []).map(fallCardById).filter(Boolean);
  const slots = {
    priorityId: seat.pending?.priorityId || '',
    homeId: seat.pending?.homeId || '',
    fleetId: seat.pending?.fleetId || '',
  };
  const [picking, setPicking] = useState(null);
  const locked = ASSIGN_SLOTS.map(([key]) => [key, fallCardById(seat.assign?.[key])]);
  const ready = ASSIGN_SLOTS.every(([key]) => slots[key]);

  useEffect(() => {
    if (!picking) return undefined;
    const onKey = (event) => {
      if (event.key === 'Escape') setPicking(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [picking]);

  const setSlot = (key, cardId) => {
    onSlot?.(key, cardId || '');
  };

  const usedIds = new Set(
    seat.assign
      ? [seat.assign.priorityId, seat.assign.homeId, seat.assign.fleetId].filter(Boolean)
      : Object.values(slots).filter(Boolean),
  );
  const keptCards = (
    <div className="tf-kept">
      <p className="tf-kept-label">Оставил</p>
      <div className="tf-hand">
        {kept.map((card) => (
          <CardFace
            key={card.id}
            card={card}
            picked
            passing={usedIds.has(card.id)}
            onReference={onReference}
          />
        ))}
      </div>
    </div>
  );
  const pickingLabel = ASSIGN_SLOTS.find(([key]) => key === picking)?.[1] || '';
  const options = picking
    ? kept.filter((card) => !ASSIGN_SLOTS.some(([key]) => key !== picking && slots[key] === card.id))
    : [];

  const picker = picking && typeof document !== 'undefined'
    ? createPortal(
      <div
        className="tf-choice-popup"
        role="dialog"
        aria-modal="true"
        aria-label={pickingLabel}
        onClick={() => setPicking(null)}
      >
        <button
          type="button"
          className="milty-ref-popup__close"
          aria-label="Закрыть"
          onClick={() => setPicking(null)}
        >
          ×
        </button>
        <div className="tf-choice-dialog" onClick={(event) => event.stopPropagation()}>
          <h3>{pickingLabel}</h3>
          <div className="tf-choice-grid">
            {options.map((card) => (
              <button
                key={card.id}
                type="button"
                className={`tf-choice${slots[picking] === card.id ? ' is-on' : ''}`}
                onClick={() => {
                  setSlot(picking, card.id);
                  setPicking(null);
                }}
              >
                <AssignValue card={card} kind={picking} />
              </button>
            ))}
          </div>
        </div>
      </div>,
      document.body,
    )
    : null;

  if (seat.assign) {
    return (
      <>
        {keptCards}
        <div className="tf-assign is-locked">
          {locked.map(([key, card]) => (
            <div key={key} className="tf-assign-pick">
              <strong>{ASSIGN_SLOTS.find(([slot]) => slot === key)?.[1]}</strong>
              <AssignValue card={card} kind={key} />
            </div>
          ))}
        </div>
      </>
    );
  }

  return (
    <div className="tf-assign-wrap">
      {keptCards}
      <div className="tf-assign">
        {ASSIGN_SLOTS.map(([key, label]) => {
          const card = fallCardById(slots[key]);
          return (
            <button
              key={key}
              type="button"
              className={`tf-assign-pick${card ? ' is-chosen' : ' is-empty'}`}
              title={card ? 'Нажмите ещё раз, чтобы снять выбор' : label}
              onClick={() => {
                if (slots[key]) setSlot(key, '');
                else setPicking(key);
              }}
            >
              <strong>{label}</strong>
              <AssignValue card={card} kind={key} />
              {card ? <span className="tf-assign-clear">Снять</span> : null}
            </button>
          );
        })}
      </div>
      <button
        type="button"
        className="tf-keep"
        disabled={!ready}
        onClick={() => onAssign(slots)}
      >
        Подтвердить
      </button>
      {picker}
    </div>
  );
}

/**
 * Twilight's Fall opening draft. The table after «К столу» is the normal game.
 */
export function TwilightFallDraftPage({
  draft,
  role,
  seatPlayerId = null,
  roomId = null,
  claimedSeats = [],
  canUndo = false,
  dispatch,
  onLeave,
}) {
  const [codeCopied, setCodeCopied] = useState(false);
  const [openSeats, setOpenSeats] = useState(() => new Set());
  const [reference, setReference] = useState(null);
  const [kingSheet, setKingSheet] = useState(null);
  const [pageTab, setPageTab] = useState('draft');
  const holdLoneKeep = useRef(false);
  const { dialog, close, uiConfirm } = useAppDialog();
  useEffect(() => {
    document.body.classList.add('hub-cinematic');
    return () => {
      document.documentElement.classList.remove('milty-page', 'milty-page--map');
      document.body.classList.remove('hub-cinematic');
    };
  }, []);
  useEffect(() => {
    if (!reference && !kingSheet) return undefined;
    const onKey = (event) => {
      if (event.key !== 'Escape') return;
      if (kingSheet) setKingSheet(null);
      else setReference(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [reference, kingSheet]);

  const isAdmin = role === ROLES.ADMIN;
  const roomCode = roomId ? String(roomId).toUpperCase() : '';
  const myId = seatPlayerId != null ? String(seatPlayerId) : null;
  const seats = seatList(draft);
  const mapDraft = useMemo(() => fallMapDraft(draft), [draft]);
  const actor = currentFallActor(draft);
  const kings = draft.kingPool?.length
    ? allKings().filter((king) => draft.kingPool.includes(king.id))
    : allKings();

  useEffect(() => {
    if (!draft || draft.phase !== 'pass') {
      holdLoneKeep.current = false;
      return;
    }
    const lone = (draft.playerOrder || []).filter((id) => {
      const seat = draft.players?.[id];
      return seat && seat.hand?.length === 1 && !draft.picks?.[id];
    });
    if (holdLoneKeep.current) {
      if (lone.length === 0) holdLoneKeep.current = false;
      return;
    }
    for (const id of lone) {
      const allowed = isAdmin || (myId != null && String(id) === myId);
      if (!allowed) continue;
      dispatch({ type: 'FALL_KEEP', playerId: id, cardId: draft.players[id].hand[0] });
    }
  }, [draft, dispatch, isAdmin, myId]);

  useEffect(() => {
    if (draft?.phase === 'map') setPageTab('map');
    else if (draft?.phase === 'slices' || draft?.phase === 'kings') setPageTab('draft');
  }, [draft?.phase]);

  useEffect(() => {
    const boardPhase = draft?.phase === 'slices' || draft?.phase === 'kings' || draft?.phase === 'map';
    const mapPage = boardPhase && pageTab === 'map';
    document.documentElement.classList.toggle('milty-page', mapPage);
    document.documentElement.classList.toggle('milty-page--map', mapPage);
    return () => {
      document.documentElement.classList.remove('milty-page', 'milty-page--map');
    };
  }, [draft?.phase, pageTab]);

  if (!draft) return null;

  const canControl = (id) => isAdmin || (myId != null && String(id) === myId);
  const choiceSeats = cardChoiceSeats(draft, seats, { isAdmin, myId });
  const phaseTitle = {
    pass: `Карты фракций · круг ${draft.round || 1} из 3`,
    assign: 'Номер, родная система, флот',
    slices: 'Драфт слайсов',
    kings: 'Драфт королей',
    map: 'Карта галактики',
  }[draft.phase] || 'Падение сумерек';

  const actorSeat = actor ? draft.players?.[actor] : null;
  const boardPhase = draft.phase === 'slices' || draft.phase === 'kings' || draft.phase === 'map';
  const sliceOrder = draft.seatOrder || [];
  const boardSteps = Math.max(sliceOrder.length, 1) * 2;
  const boardDone = draft.phase === 'slices'
    ? draft.sliceCursor || 0
    : draft.phase === 'kings'
      ? sliceOrder.length + (draft.kingCursor || 0)
      : boardSteps;
  const myTurn = boardPhase && draft.phase !== 'map' && canControl(actor);
  const pageTabs = boardPhase
    ? [
      { id: 'draft', label: 'Драфт' },
      { id: 'map', label: 'Карта' },
    ]
    : [];
  const activePage = pageTabs.some((tab) => tab.id === pageTab) ? pageTab : 'draft';
  const mapPage = boardPhase && activePage === 'map';

  const copyRoomCode = async () => {
    if (!roomCode) return;
    try {
      await navigator.clipboard?.writeText(roomCode);
    } catch {
      /* The code stays visible if the clipboard is blocked. */
    }
    setCodeCopied(true);
    window.setTimeout(() => setCodeCopied(false), 1600);
  };

  const cardsAreSecret = draft.phase === 'pass' || draft.phase === 'assign';
  const seatIsSealed = (seat) => isAdmin && cardsAreSecret && !openSeats.has(String(seat.id));
  const showSeatLink = isAdmin && !!roomCode && cardsAreSecret;
  const seatConnected = (seat) => claimedSeats.some((id) => String(id) === String(seat.id));

  const revealSeat = async (seat) => {
    if (!seatIsSealed(seat)) return;
    const ok = await uiConfirm(`Показать карты игрока ${seat.name}?`, {
      title: 'Открыть блок',
      confirmLabel: 'Показать',
      cancelLabel: 'Отмена',
      variant: 'info',
    });
    if (!ok) return;
    setOpenSeats((prev) => {
      const next = new Set(prev);
      next.add(String(seat.id));
      return next;
    });
  };

  const undoLast = () => {
    holdLoneKeep.current = true;
    dispatch({ type: 'UNDO_LAST' });
  };

  const topbar = (
    <div className={`tf-topbar${mapPage ? ' tf-topbar--map' : ''}`}>
      <div className="tf-topbar-row">
        <button type="button" className="hub-back" onClick={onLeave}>
          <i className="fa-solid fa-arrow-left" aria-hidden="true" />
          <span className="tf-topbar-exit-label">Выйти</span>
        </button>
        {isAdmin ? (
          <div className="tf-topbar-tools">
            {draft.phase === 'pass' || draft.phase === 'assign' ? (
              <button
                type="button"
                className="milty-draft-tool"
                title="Тест: доиграть выбор карт и открыть слайсы"
                onClick={() => dispatch({ type: 'FALL_SKIP_CARDS' })}
              >
                Пропустить карты
              </button>
            ) : null}
            <button
              type="button"
              className="milty-draft-tool milty-draft-tool--undo"
              disabled={!canUndo}
              title={canUndo ? 'Отменить последнее действие' : 'Нечего отменять'}
              onClick={undoLast}
            >
              <i className="fa-solid fa-rotate-left" aria-hidden="true" />
              Undo
            </button>
          </div>
        ) : null}
      </div>
      {pageTabs.length > 0 ? (
        <nav className="milty-page-tabs tf-page-tabs" role="tablist" aria-label="Разделы драфта">
          {pageTabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={activePage === tab.id}
              onClick={() => setPageTab(tab.id)}
              className={`milty-page-tab${activePage === tab.id ? ' is-active' : ''}`}
            >
              {tab.label}
            </button>
          ))}
        </nav>
      ) : null}
    </div>
  );

  return (
    <div className={`hub-shell hub-shell--column tf-draft${mapPage ? ' milty-draft' : ''}`}>
      <HubCosmosBackdrop />
      <div className={mapPage ? 'milty-draft__scroll' : undefined}>
      <div
        className={
          mapPage
            ? 'milty-draft__stage milty-draft__stage--map'
            : `tf-draft-stage${boardPhase ? ' tf-draft-stage--wide' : ''}`
        }
      >
        {topbar}
        {!mapPage ? (
          <header className="hub-stage-head">
            <h1 className="hub-stage-title">Падение сумерек</h1>
            <p className="hub-stage-sub">{phaseTitle}</p>
            {isAdmin && roomCode && (
              <p className="tf-room-code">
                <span>Код комнаты</span>
                <strong>{roomCode}</strong>
                <button type="button" className="tf-keep" onClick={copyRoomCode}>
                  {codeCopied ? 'Скопировано' : 'Скопировать'}
                </button>
              </p>
            )}
          </header>
        ) : null}

        {draft.phase === 'pass' && (
          <div className="tf-columns">
            {choiceSeats.length === 0 && (
              <p className="tf-muted">Ваше место ещё не назначено.</p>
            )}
            {choiceSeats.map((seat) => {
              const picked = draft.picks?.[seat.id];
              const keptIds = keptCardIds(seat, draft);
              const loneCard = !picked && (seat.hand || []).length === 1 ? seat.hand[0] : null;
              if (loneCard && !keptIds.includes(loneCard)) keptIds.push(loneCard);
              const kept = keptIds.map(fallCardById).filter(Boolean);
              const hand = (seat.hand || [])
                .filter((id) => !keptIds.includes(id))
                .map(fallCardById)
                .filter(Boolean);
              const split = kept.length > 0 && hand.length > 0;
              const keptPane = kept.length > 0 ? (
                <div className="tf-subblock">
                  <p className="tf-kept-label">Оставил</p>
                  <div className="tf-hand">
                    {kept.map((card) => (
                      <CardFace key={card.id} card={card} picked onReference={setReference} />
                    ))}
                  </div>
                </div>
              ) : null;
              const handPane = (
                <div className={split ? 'tf-subblock' : undefined}>
                  {split ? <p className="tf-hand-label">В руке</p> : null}
                  <div className="tf-hand">
                    {hand.map((card) => (
                      <CardFace
                        key={card.id}
                        card={card}
                        picked={picked === card.id}
                        passing={!!picked}
                        disabled={!!picked}
                        onReference={setReference}
                        onPick={picked ? null : () => dispatch({
                          type: 'FALL_KEEP',
                          playerId: seat.id,
                          cardId: card.id,
                        })}
                      />
                    ))}
                  </div>
                </div>
              );
              return (
                <SeatBlock
                  key={seat.id}
                  seat={seat}
                  draft={draft}
                  sealed={seatIsSealed(seat)}
                  onReveal={revealSeat}
                  connected={showSeatLink ? seatConnected(seat) : null}
                >
                  {split ? (
                    <div className="tf-seat-split">
                      {keptPane}
                      {handPane}
                    </div>
                  ) : (
                    <>
                      {keptPane}
                      {hand.length > 0 ? handPane : null}
                    </>
                  )}
                </SeatBlock>
              );
            })}
          </div>
        )}

        {draft.phase === 'assign' && (
          <div className="tf-columns">
            {choiceSeats.length === 0 && (
              <p className="tf-muted">Ваше место ещё не назначено.</p>
            )}
            {choiceSeats.map((seat) => (
                <SeatBlock
                  key={seat.id}
                  seat={seat}
                  draft={draft}
                  sealed={seatIsSealed(seat)}
                  onReveal={revealSeat}
                  connected={showSeatLink ? seatConnected(seat) : null}
                >
                  <AssignSeat
                    seat={seat}
                    onReference={setReference}
                    onSlot={(key, cardId) => dispatch({
                      type: 'FALL_SET_SLOT',
                      playerId: seat.id,
                      key,
                      cardId,
                    })}
                    onAssign={(slots) => dispatch({
                      type: 'FALL_ASSIGN',
                      playerId: seat.id,
                      slots,
                    })}
                  />
              </SeatBlock>
            ))}
          </div>
        )}

        {boardPhase && mapDraft && activePage === 'draft' && (
          <div className="tf-milty">
            <div className="milty-draft__overview">
              <section className={`milty-draft__panel milty-draft__status${myTurn ? ' is-your-turn' : ''}`}>
                <h2 className="milty-draft-label">
                  Статус
                  {myTurn ? <span className="milty-draft-label__hint is-your-turn">Ваш ход</span> : null}
                </h2>
                <div
                  className={`milty-draft-status__body${draft.phase === 'map' ? ' is-done' : ''}${myTurn ? ' is-your-turn' : ''}`}
                  style={{ '--status-progress': boardDone / boardSteps }}
                >
                  <div className="milty-draft-status__row">
                    <div className="milty-draft-status__dial" aria-hidden="true">
                      <span className="milty-draft-status__dial-num">
                        {draft.phase === 'map' ? '✓' : boardDone + 1}
                      </span>
                    </div>
                    <div className="milty-draft-status__copy">
                      {draft.phase === 'map' ? (
                        <p className="milty-draft-status__done">Драфт завершён</p>
                      ) : (
                        <p className="milty-draft-status__turn">
                          Ход: <strong>{actorSeat?.name || '—'}</strong>
                          <span className="milty-draft-status__pick">
                            {' '}· {draft.phase === 'kings' ? 'Король' : 'Слайс'}
                          </span>
                        </p>
                      )}
                      {!myTurn && draft.phase !== 'map' ? (
                        <p className="milty-draft-status__guide is-wait">
                          Сейчас ходит {actorSeat?.name || 'другой игрок'}.
                        </p>
                      ) : null}
                    </div>
                  </div>
                  <div className="milty-draft-status__bar" aria-hidden="true" />
                </div>
              </section>
              <section className="milty-draft__panel milty-draft__queue">
                <h2 className="milty-draft-label">Очередь драфта</h2>
                <div className="milty-turn-order">
                  {sliceOrder.map((id, index) => {
                    const seat = draft.players[id];
                    const king = kingById(seat?.kingId);
                    const isTurn = id === actor && draft.phase !== 'map';
                    const isYou = myId != null && String(id) === myId;
                    return (
                      <article
                        key={id}
                        className={`milty-turn-card${isTurn ? ' is-current' : ''}${isYou ? ' is-you' : ''}`}
                      >
                        <span className="milty-turn-card__idx">{index + 1}</span>
                        <span className="milty-turn-card__fac">
                          <i className="tf-king-swatch" style={{ background: king?.color || 'transparent' }} aria-hidden="true" />
                        </span>
                        <div className="milty-turn-card__main min-w-0">
                          <div className="milty-turn-card__name">
                            <span className="milty-turn-card__name-text">{seat?.name}</span>
                            {isYou ? <span className="milty-turn-card__you">вы</span> : null}
                            {isTurn ? <span className="milty-turn-card__badge">ход</span> : null}
                          </div>
                          <div className="milty-turn-card__meta">
                            <span className={seat?.slice != null ? '' : 'is-empty'}>
                              {seat?.slice != null ? `слайс ${seat.slice + 1}` : 'слайс —'}
                            </span>
                            <span className="milty-turn-card__sep" aria-hidden="true">|</span>
                            <span className={king ? '' : 'is-empty'}>{king?.nameRu || 'король —'}</span>
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </section>
            </div>

            <div className="milty-draft__board milty-draft__board--pair">
              <section className="milty-draft__panel milty-draft__panel--overflow milty-draft__col milty-draft__col--slices">
                <h2 className="milty-draft-label">
                  <span>Слайсы</span>
                  <span className={`milty-draft-label__hint${draft.phase === 'slices' ? ' is-open' : ' is-done'}`}>
                    {draft.phase === 'slices' ? 'ход' : 'выбраны'}
                  </span>
                </h2>
                <div className="milty-draft-slices">
                  {(draft.slicePool || []).map((slice, index) => {
                    const owner = seats.find((seat) => seat.slice === index);
                    const canPick = !owner && draft.phase === 'slices' && canControl(actor);
                    const locked = draft.phase !== 'slices' && !owner;
                    return (
                      <div
                        key={index}
                        role={canPick ? 'button' : undefined}
                        tabIndex={canPick ? 0 : undefined}
                        className={`milty-pick milty-slice-card milty-draft-slice${owner ? ' milty-pick--taken' : ''}${canPick ? ' is-pickable' : ''}${locked ? ' milty-pick--cat-locked' : ''}`}
                        onClick={() => {
                          if (!canPick) return;
                          dispatch({ type: 'FALL_PICK_SLICE', playerId: actor, sliceIndex: index });
                        }}
                        onKeyDown={(event) => {
                          if (!canPick || (event.key !== 'Enter' && event.key !== ' ')) return;
                          event.preventDefault();
                          dispatch({ type: 'FALL_PICK_SLICE', playerId: actor, sliceIndex: index });
                        }}
                      >
                        {owner ? <span className="milty-pick-tag" title={owner.name}>{owner.name}</span> : null}
                        <div className="milty-draft-slice__title">Слайс {index + 1}</div>
                        <div className="milty-draft-slice__visual">
                          <MiltySliceGraph
                            tileIds={slice.tileIds}
                            homeTileId={owner?.homeTileId || actorSeat?.homeTileId || 0}
                          />
                        </div>
                        <div className="milty-slice-card__body">
                          <div className="milty-slice-stats-rail">
                            <div className="milty-slice-stats-rail__icons">
                              <SliceMeta slice={slice} />
                            </div>
                            <div className="milty-res-block">
                              <SliceResourceCount label="Total:" resources={slice.totalResources} influence={slice.totalInfluence} />
                              <SliceResourceCount label="Optimal:" resources={slice.optimalResources} influence={slice.optimalInfluence} />
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>

              <section className="milty-draft__panel milty-draft__col milty-draft__col--kings">
                <h2 className="milty-draft-label">
                  <span>Короли</span>
                  <span className={`milty-draft-label__hint${draft.phase === 'kings' ? ' is-open' : draft.phase === 'map' ? ' is-done' : ' is-wait'}`}>
                    {draft.phase === 'kings' ? 'ход' : draft.phase === 'map' ? 'выбраны' : 'после слайсов'}
                  </span>
                </h2>
                <div className="milty-draft-kings">
                  {kings.map((king) => {
                    const owner = seats.find((seat) => seat.kingId === king.id);
                    const canPick = !owner && draft.phase === 'kings' && canControl(actor);
                    const locked = !owner && !canPick;
                    return (
                      <button
                        key={king.id}
                        type="button"
                        className={`milty-pick milty-draft-king${owner ? ' milty-pick--taken' : ''}${canPick ? ' is-pickable' : ''}${locked ? ' is-locked' : ''}`}
                        onClick={() => setKingSheet({ king, canPick })}
                      >
                        {owner ? <span className="milty-pick-tag" title={owner.name}>{owner.name}</span> : null}
                        <i style={{ background: king.color }} aria-hidden="true" />
                        <span>
                          <strong>{king.nameRu}</strong>
                          <em>{king.flagship.nameRu} · {king.mech.nameRu}</em>
                          <em>{king.colorName} · продукция {king.commodities} · планшет</em>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </section>
            </div>
          </div>
        )}

        {boardPhase && mapDraft && activePage === 'map' && (
          <section className="milty-draft__panel milty-draft__panel--overflow milty-draft__panel--map">
            <div className="tf-map-head">
              <h2 className="milty-draft-label">Общая карта</h2>
              {draft.phase === 'map' && isAdmin ? (
                <button
                  type="button"
                  className="hub-cta-primary"
                  onClick={() => dispatch({ type: 'FALL_TO_TABLE' })}
                >
                  <span className="hub-cta-label">К обычному столу</span>
                </button>
              ) : null}
            </div>
            <MiltyDraftMap draft={mapDraft} />
            <p className="milty-draft-hint milty-draft-hint--center milty-draft-hint--map">
              Карта собирается по мере выбора слайсов. Домашние системы ставятся из драфта карт.
            </p>
            {draft.phase === 'map' ? (
              <div className="tf-summary tf-summary--map">
                {draft.seatOrder.map((id) => {
                  const seat = draft.players[id];
                  const king = kingById(seat.kingId);
                  const fleet = fallCardById(seat.assign?.fleetId);
                  const homeCard = fallCardById(seat.homeSourceId);
                  return (
                    <p key={id}>
                      <strong>{seat.name}</strong>
                      {' · №'}{seat.assign?.priority}
                      {' · '}{king?.nameRu || 'король'}
                      {' · '}{homeCard?.home?.label || seat.homeTileId}
                      {seat.echo ? ` · ${ECHO_LABEL[seat.echo] || seat.echo}` : ''}
                      {' · '}{fleet?.startingUnits?.join(', ')}
                    </p>
                  );
                })}
              </div>
            ) : null}
          </section>
        )}
      </div>
      </div>
      <AppDialog dialog={dialog} onClose={close} />
      {kingSheet ? (
        <KingSheet
          king={kingSheet.king}
          canPick={kingSheet.canPick}
          onClose={() => setKingSheet(null)}
          onPick={() => {
            dispatch({
              type: 'FALL_PICK_KING',
              playerId: actor,
              kingId: kingSheet.king.id,
            });
            setKingSheet(null);
          }}
        />
      ) : null}
      {reference ? (
        <div
          className="milty-ref-popup"
          role="dialog"
          aria-modal="true"
          aria-label={`Справка: ${reference.name}`}
          onClick={() => setReference(null)}
        >
          <button
            type="button"
            className="milty-ref-popup__close"
            aria-label="Закрыть"
            onClick={() => setReference(null)}
          >
            ×
          </button>
          <img
            src={reference.referenceUrl}
            alt={reference.name}
            className="milty-ref-popup__img"
            onClick={(event) => event.stopPropagation()}
            draggable={false}
          />
        </div>
      ) : null}
    </div>
  );
}

/**
 * Twilight's Fall opening draft:
 * 1. Deal 3 faction reference cards. Keep 1, pass the rest clockwise, three times.
 * 2. Assign the three cards to priority number, home system, and starting fleet.
 * 3. Lowest number picks a milty slice first; kings are picked in reverse.
 */

import { createEmptyGameState } from '../game/gameState.js';
import { generateSlicePool } from '../milty/generateSlicePool.js';
import { createRng, randomSeed, shuffleCopy } from '../milty/rng.js';
import { defaultMiltySettings } from '../milty/settings.js';
import { EDITIONS } from '../milty/tiles.js';
import { allFallCardIds, fallCardById } from './cards.js';
import { generateKingPool } from './generateKingPool.js';
import { readRecentKingIds, rememberKingIds } from './kingHistory.js';
import { allKings } from './kings.js';

export const FALL_PHASE = Object.freeze({
  PASS: 'pass',
  ASSIGN: 'assign',
  SLICES: 'slices',
  KINGS: 'kings',
  MAP: 'map',
  TABLE: 'table',
});

function sid(id) {
  return String(id);
}

function packSlice(slice) {
  return {
    tileIds: slice.tileIds,
    totalInfluence: slice.totalInfluence,
    totalResources: slice.totalResources,
    optimalInfluence: slice.optimalInfluence,
    optimalResources: slice.optimalResources,
    optimalTotal: slice.optimalTotal,
    wormholes: slice.wormholes,
    legendaryPlanets: slice.legendaryPlanets,
    hasLegendaries: slice.hasLegendaries,
  };
}

function buildSlices(seed, playerCount, sliceCount) {
  const wanted = Math.max(playerCount, Number(sliceCount) || playerCount + 2);
  const make = (numberOfSlices) => generateSlicePool(defaultMiltySettings({
    seed,
    numPlayers: playerCount,
    playerNames: Array.from({ length: playerCount }, (_, i) => `Игрок ${i + 1}`),
    numberOfSlices,
    tileSets: [EDITIONS.BaseGame, EDITIONS.PoK, EDITIONS.TE],
    factionSets: ['base', 'pok'],
  }));
  try {
    return make(wanted).slices.map(packSlice);
  } catch {
    return make(playerCount).slices.map(packSlice);
  }
}

function blankSeat(player) {
  return {
    id: sid(player.id),
    name: String(player.name || 'Игрок').slice(0, 40),
    hand: [],
    kept: [],
    assign: null,
    slice: null,
    kingId: null,
    position: null,
    homeTileId: null,
    homeSourceId: null,
    echo: null,
  };
}

/**
 * @param {{ players: { id: string|number, name?: string }[], seed?: number, cardOrder?: string[] }} opts
 */
function clampPool(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isInteger(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export function createFallDraft({ players, seed, cardOrder, sliceCount, kingCount } = {}) {
  const seats = (players || []).map(blankSeat);
  if (seats.length < 3 || seats.length > 6) {
    throw new Error('fall-draft-player-count');
  }
  const seeded = seed != null && Number.isFinite(Number(seed));
  const dealSeed = seeded ? Number(seed) : randomSeed();
  const order = cardOrder?.length
    ? [...cardOrder]
    : shuffleCopy(allFallCardIds(), createRng(dealSeed));
  if (order.length < seats.length * 3) {
    throw new Error('fall-draft-deck');
  }

  const playerOrder = seats.map((seat) => seat.id);
  const kingsInPool = clampPool(kingCount, seats.length, allKings().length, allKings().length);
  // Fresh seed for kings when the host did not lock the draft seed — avoids
  // correlating the king deal with cards/slices, and prefers unused kings.
  const kingSeed = seeded ? dealSeed + 3 : randomSeed();
  const excludeIds = seeded ? [] : readRecentKingIds();
  const kingPool = generateKingPool({
    count: kingsInPool,
    seed: kingSeed,
    excludeIds,
  });
  if (!seeded) rememberKingIds(kingPool);
  const slicesInPool = clampPool(sliceCount, seats.length, 12, seats.length + 2);
  const byId = {};
  playerOrder.forEach((id, index) => {
    byId[id] = {
      ...seats[index],
      hand: order.slice(index * 3, index * 3 + 3),
    };
  });

  return {
    phase: FALL_PHASE.PASS,
    seed: dealSeed,
    round: 1,
    playerOrder,
    players: byId,
    picks: {},
    undealt: order.slice(seats.length * 3),
    sliceCount: slicesInPool,
    kingPool,
    slicePool: [],
    seatOrder: [],
    sliceCursor: 0,
    kingCursor: 0,
  };
}

function cloneDraft(draft) {
  const players = {};
  for (const [id, player] of Object.entries(draft.players || {})) {
    players[id] = {
      ...player,
      hand: [...(player.hand || [])],
      kept: [...(player.kept || [])],
      assign: player.assign ? { ...player.assign } : null,
      pending: player.pending ? { ...player.pending } : null,
    };
  }
  return {
    ...draft,
    players,
    picks: { ...(draft.picks || {}) },
    undealt: [...(draft.undealt || [])],
    playerOrder: [...(draft.playerOrder || [])],
    seatOrder: [...(draft.seatOrder || [])],
    kingPool: [...(draft.kingPool || [])],
    slicePool: draft.slicePool || [],
  };
}

function advancePass(draft) {
  const next = cloneDraft(draft);
  for (const id of next.playerOrder) {
    const cardId = next.picks[id];
    const seat = next.players[id];
    seat.hand = seat.hand.filter((card) => card !== cardId);
    seat.kept = [...seat.kept, cardId];
  }
  next.picks = {};
  const lastCardLeft = next.playerOrder.every((id) => next.players[id].hand.length <= 1);
  if (next.round >= 3 || lastCardLeft) {
    for (const id of next.playerOrder) {
      const seat = next.players[id];
      const [only] = seat.hand;
      if (!only) continue;
      seat.kept = [...seat.kept, only];
      seat.hand = [];
    }
    next.round = Math.max(next.round, 3);
    next.phase = FALL_PHASE.ASSIGN;
    return next;
  }
  const hands = next.playerOrder.map((id) => next.players[id].hand);
  const count = next.playerOrder.length;
  next.playerOrder.forEach((id, index) => {
    const from = (index - 1 + count) % count;
    next.players[id].hand = [...hands[from]];
  });
  next.round += 1;
  return next;
}

/** Test shortcut: finish the card pass and the three-slot assignment. */
export function skipFallCards(draft) {
  if (!draft || (draft.phase !== FALL_PHASE.PASS && draft.phase !== FALL_PHASE.ASSIGN)) return draft;
  let next = draft;
  let guard = (next.playerOrder?.length || 0) * 8;
  while (next.phase === FALL_PHASE.PASS && guard > 0) {
    guard -= 1;
    const id = next.playerOrder.find((seatId) => !next.picks[seatId]);
    const cardId = id ? next.players[id].hand[0] : null;
    if (!cardId) break;
    const stepped = keepFallCard(next, id, cardId);
    if (stepped === next) break;
    next = stepped;
  }
  guard = (next.playerOrder?.length || 0) + 2;
  while (next.phase === FALL_PHASE.ASSIGN && guard > 0) {
    guard -= 1;
    const id = next.playerOrder.find((seatId) => !next.players[seatId].assign);
    const kept = id ? next.players[id].kept : [];
    if (!kept || kept.length < 3) break;
    const stepped = assignFallCards(next, id, {
      priorityId: kept[0],
      homeId: kept[1],
      fleetId: kept[2],
    });
    if (stepped === next) break;
    next = stepped;
  }
  return next;
}

export function keepFallCard(draft, playerId, cardId) {
  if (!draft || draft.phase !== FALL_PHASE.PASS) return draft;
  const id = sid(playerId);
  const seat = draft.players?.[id];
  if (!seat || draft.picks?.[id]) return draft;
  if (!seat.hand.includes(cardId)) return draft;
  const next = cloneDraft(draft);
  next.picks[id] = cardId;
  if (next.playerOrder.every((pid) => next.picks[pid])) return advancePass(next);
  return next;
}

function resolveHome(cardId, undealt, rng) {
  const card = fallCardById(cardId);
  if (!card) return { homeTileId: null, homeSourceId: null, echo: null, spent: null };
  if (!card.keleresHome) {
    return {
      homeTileId: card.boardTileId || card.homeTileId,
      homeSourceId: cardId,
      echo: card.echo,
      spent: null,
    };
  }
  const pool = undealt.filter((candidate) => {
    const other = fallCardById(candidate);
    return other && !other.keleresHome && other.homeTileId;
  });
  if (!pool.length) {
    return { homeTileId: null, homeSourceId: null, echo: null, spent: null };
  }
  const spent = pool[Math.floor(rng() * pool.length)];
  const drawn = fallCardById(spent);
  return {
    homeTileId: drawn.boardTileId || drawn.homeTileId,
    homeSourceId: spent,
    echo: drawn.echo,
    spent,
  };
}

function beginSlices(draft) {
  const next = cloneDraft(draft);
  const rng = createRng(next.seed + 91);
  for (const id of next.playerOrder) {
    const seat = next.players[id];
    const home = resolveHome(seat.assign.homeId, next.undealt, rng);
    if (home.spent) {
      next.undealt = next.undealt.filter((cardId) => cardId !== home.spent);
    }
    seat.homeTileId = home.homeTileId;
    seat.homeSourceId = home.homeSourceId;
    seat.echo = home.echo;
  }
  next.seatOrder = [...next.playerOrder].sort((a, b) => (
    next.players[a].assign.priority - next.players[b].assign.priority
  ));
  next.seatOrder.forEach((id, position) => {
    next.players[id].position = position;
  });
  next.slicePool = buildSlices(next.seed + 17, next.playerOrder.length, next.sliceCount);
  next.sliceCursor = 0;
  next.kingCursor = 0;
  next.phase = FALL_PHASE.SLICES;
  return next;
}

export function assignFallCards(draft, playerId, slots = {}) {
  if (!draft || draft.phase !== FALL_PHASE.ASSIGN) return draft;
  const id = sid(playerId);
  const seat = draft.players?.[id];
  if (!seat || seat.assign) return draft;
  const priorityId = slots.priorityId;
  const homeId = slots.homeId;
  const fleetId = slots.fleetId;
  const chosen = [priorityId, homeId, fleetId];
  if (new Set(chosen).size !== 3) return draft;
  if (!chosen.every((cardId) => seat.kept.includes(cardId))) return draft;
  const priority = fallCardById(priorityId)?.priority;
  if (!Number.isFinite(priority)) return draft;
  const next = cloneDraft(draft);
  next.players[id].assign = { priorityId, homeId, fleetId, priority };
  next.players[id].pending = null;
  if (next.playerOrder.every((pid) => next.players[pid].assign)) return beginSlices(next);
  return next;
}

const FALL_SLOT_KEYS = ['priorityId', 'homeId', 'fleetId'];

/** Pin or clear one assignment value before the seat confirms. */
export function setFallSlot(draft, playerId, key, cardId) {
  if (!draft || draft.phase !== FALL_PHASE.ASSIGN) return draft;
  if (!FALL_SLOT_KEYS.includes(key)) return draft;
  const id = sid(playerId);
  const seat = draft.players?.[id];
  if (!seat || seat.assign) return draft;
  const nextId = cardId ? String(cardId) : '';
  if (nextId && !(seat.kept || []).includes(nextId)) return draft;
  const pending = {
    priorityId: '',
    homeId: '',
    fleetId: '',
    ...(seat.pending || {}),
  };
  if ((pending[key] || '') === nextId) return draft;
  const updated = { ...pending, [key]: nextId };
  if (nextId) {
    for (const other of FALL_SLOT_KEYS) {
      if (other !== key && updated[other] === nextId) updated[other] = '';
    }
  }
  const next = cloneDraft(draft);
  const filled = FALL_SLOT_KEYS.some((slot) => updated[slot]);
  next.players[id].pending = filled ? updated : null;
  return next;
}

export function pickFallSlice(draft, playerId, sliceIndex) {
  if (!draft || draft.phase !== FALL_PHASE.SLICES) return draft;
  const expected = draft.seatOrder?.[draft.sliceCursor];
  if (sid(playerId) !== sid(expected)) return draft;
  const index = Number(sliceIndex);
  if (!Number.isInteger(index) || !draft.slicePool?.[index]) return draft;
  if (Object.values(draft.players).some((seat) => seat.slice === index)) return draft;
  const next = cloneDraft(draft);
  next.players[sid(playerId)].slice = index;
  next.sliceCursor += 1;
  if (next.sliceCursor >= next.seatOrder.length) {
    next.phase = FALL_PHASE.KINGS;
    next.kingCursor = 0;
  }
  return next;
}

export function kingTurnOrder(draft) {
  return [...(draft?.seatOrder || [])].reverse();
}

export function pickFallKing(draft, playerId, kingId) {
  if (!draft || draft.phase !== FALL_PHASE.KINGS) return draft;
  const expected = kingTurnOrder(draft)[draft.kingCursor];
  if (sid(playerId) !== sid(expected)) return draft;
  if (!kingId) return draft;
  if (draft.kingPool?.length && !draft.kingPool.includes(kingId)) return draft;
  if (Object.values(draft.players).some((seat) => seat.kingId === kingId)) return draft;
  const next = cloneDraft(draft);
  next.players[sid(playerId)].kingId = kingId;
  next.kingCursor += 1;
  if (next.kingCursor >= next.seatOrder.length) next.phase = FALL_PHASE.MAP;
  return next;
}

/** Milty map input: speaker (lowest priority) sits at position 0, then clockwise. */
export function fallMapDraft(draft) {
  if (!draft?.seatOrder?.length) return null;
  if (draft.phase !== FALL_PHASE.SLICES
    && draft.phase !== FALL_PHASE.KINGS
    && draft.phase !== FALL_PHASE.MAP
    && draft.phase !== FALL_PHASE.TABLE) {
    return null;
  }
  const players = {};
  for (const id of draft.seatOrder) {
    const seat = draft.players[id];
    players[id] = {
      id,
      name: seat.name,
      position: seat.position,
      slice: seat.slice,
      homeTileId: seat.homeTileId,
    };
  }
  return {
    playerOrder: draft.seatOrder,
    players,
    slicePool: draft.slicePool || [],
    factionPool: [],
  };
}

export function currentFallActor(draft) {
  if (!draft) return null;
  if (draft.phase === FALL_PHASE.SLICES) return draft.seatOrder?.[draft.sliceCursor] ?? null;
  if (draft.phase === FALL_PHASE.KINGS) return kingTurnOrder(draft)[draft.kingCursor] ?? null;
  return null;
}

function emptySeat(id, name) {
  return {
    id,
    name,
    factionId: null,
    color: '',
    secrets: 0,
    extra: 0,
    totalTime: 0,
    damageDealt: 0,
    eliminated: false,
    eliminatedRound: null,
    breakthrough: false,
    techIds: [],
    startingTechIds: [],
  };
}

/** Lobby document for a Twilight's Fall room. Player count is 3–6 (milty map). */
export function createFallPartyState(count, seedOrOptions) {
  const options = seedOrOptions && typeof seedOrOptions === 'object'
    ? seedOrOptions
    : { seed: seedOrOptions };
  const n = Math.max(3, Math.min(6, Number(count) || 6));
  const names = Array.isArray(options.names) ? options.names : [];
  const state = createEmptyGameState();
  const players = Array.from({ length: n }, (_, index) => {
    const raw = String(names[index] || '').trim();
    return emptySeat(index + 1, (raw || `Игрок ${index + 1}`).slice(0, 40));
  });
  return {
    ...state,
    meta: {
      ...state.meta,
      module: 'twilight-fall',
      usePok: true,
      useTe: false,
      isPoliticsActive: false,
      isAgendaPhasePending: false,
    },
    players,
    fallDraft: createFallDraft({
      players: players.map((player) => ({ id: player.id, name: player.name })),
      seed: options.seed,
      sliceCount: options.sliceCount,
      kingCount: options.kingCount,
    }),
  };
}

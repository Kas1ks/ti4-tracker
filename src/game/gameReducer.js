import {
  EMPTY_STATUS_CHECKS,
  EMPTY_STRATEGY_RESOLUTION,
  EMPTY_IMPERIAL_CLAIM,
  EMPTY_TECH_RESEARCH,
  EMPTY_COMBAT,
  EMPTY_STARTING_TECH_DRAFT,
  createEmptyGameState,
  normalizeGameState,
  decksForExpansions,
} from './gameState';
import { emptyExpeditionSlices } from '../data/expedition';
import {
  availableTechs,
  canConfirmStartingTech,
  canResearch,
  isStartingTechWaveAReady,
  maxResearchSlots,
  playersNeedingStartingTechDraft,
  resolveStartingTechIds,
  sanitizeStartingTechPicks,
  startingTechChoice,
  researchSynergyOpts,
  techById,
} from '../data/technologies';
import {
  claimExpeditionSlice,
  resolveThundersEdgeControl,
  setExpeditionSlice,
} from './expeditionActions';
import {
  NEUTRAL_OPPONENT_ID,
  NEUTRAL_UNITS,
  emptyNeutralCounts,
} from '../data/neutralUnits';
import { isVictoryActionAllowed, isVictoryReached } from './victory';
import {
  mapPlayers,
  patchPlayer,
  withBlessing,
  withMeta,
  withObjectives,
  withPolitics,
  withRound,
  withStatusPhase,
} from './stateHelpers';
import {
  activePlayer,
  activePlayers,
  areAllStrategiesPlayed,
  canMarkStrategyPlayed,
  nextSpeakerAfter,
  playersNotPassed,
  turnOrder,
} from './selectors';
import { reduceDraftPhase } from './reducers/draftPhase';
import { reduceDevTools } from './reducers/devTools';
import { reducePoliticsPhase } from './reducers/politicsPhase';
import { reduceStatusPhase } from './reducers/statusPhase';
import { reduceSecretObjectives } from './reducers/secretObjectives';
import { startNewRound } from './reducers/roundLifecycle';
import {
  assignFallCards,
  keepFallCard,
  pickFallKing,
  pickFallSlice,
  setFallSlot,
  skipFallCards,
} from '../twilightFall/draft.js';
import { kingById } from '../twilightFall/kings.js';
import { assignCensureTarget, emptyBlessing, pickBlessingCard } from '../twilightFall/blessings.js';
import { isTwilightFall } from '../twilightFall/strategyCards.js';
import { buildShuffledAgendaDeck } from './agendaDeck';
import {
  canRevealPublicObjectives,
  overflowForPlayer,
  secretCapOf,
} from './secretDeck';

/** Naalu always goes last-to-act first, then lowest strategy card, then seat order. */
function sortedForTurnOrder(players) {
  return players.filter(p => !p.eliminated).sort((a, b) => {
    const aNaalu = a.factionId === 'naalu';
    const bNaalu = b.factionId === 'naalu';
    if (aNaalu !== bNaalu) return aNaalu ? -1 : 1;

    const aInit = a.lastMinInitiative ?? 99;
    const bInit = b.lastMinInitiative ?? 99;
    if (aInit !== bInit) return aInit - bInit;

    return a.id - b.id;
  });
}

const actionAt = (action) => (
  Number.isFinite(action?.at) ? action.at : Date.now()
);

/** Seconds on the clock for the active turn (paused accum + live segment). */
function liveTurnElapsed(state, at) {
  const accum = Math.max(0, state.round?.turnPausedAccum || 0);
  const started = state.round?.turnStartedAt;
  if (Number.isFinite(started)) {
    return accum + Math.max(0, Math.floor((at - started) / 1000));
  }
  return accum;
}

/** Credit the active player's totalTime before the clock resets. */
function bankActivePlayerTime(state, at) {
  if (!state.round.active) return state;
  const player = activePlayer(state);
  if (!player) return state;
  const elapsed = liveTurnElapsed(state, at);
  let next = state;
  if (elapsed > 0) {
    next = patchPlayer(next, player.id, p => ({ totalTime: (p.totalTime || 0) + elapsed }));
  }
  return withRound(next, { turnPausedAccum: 0, turnTime: 0 });
}

/** Freeze action-phase duration into meta.roundTimes for the current round number. */
function bankRoundTime(state, at) {
  const started = state.round?.roundStartedAt;
  if (!Number.isFinite(started)) {
    return withRound(state, { roundStartedAt: null });
  }
  const secs = Math.max(0, Math.floor((at - started) / 1000));
  const roundNum = state.meta?.roundNumber || 1;
  const prev = Array.isArray(state.meta?.roundTimes) ? state.meta.roundTimes : [];
  const roundTimes = [
    ...prev.filter(entry => entry.round !== roundNum),
    { round: roundNum, seconds: secs },
  ].sort((a, b) => a.round - b.round);
  return withMeta(
    withRound(state, { roundStartedAt: null }),
    { roundTimes },
  );
}

/**
 * First Mecatol take unlocks agenda for the rest of the game (status → politics).
 * Only fires when the board had no custodians/controller yet and politics is still off.
 * Later transfers / manual SET_MECATOL_CONTROLLER do not flip the switch back on.
 */
function withPoliticsAfterFirstMecatol(state, nextVpTrack) {
  const prev = state.vpTrack || {};
  const boardWasEmpty = prev.custodiansPlayerId == null && prev.mecatolControllerId == null;
  const gainsControl = nextVpTrack?.mecatolControllerId != null
    || nextVpTrack?.custodiansPlayerId != null;
  const base = { ...state, vpTrack: nextVpTrack };
  if (!boardWasEmpty || !gainsControl || state.meta?.isPoliticsActive) return base;
  return withMeta(base, { isPoliticsActive: true });
}

/** End of round: agenda phase if one is pending, otherwise the status checklist. */
function endRound(state, at = Date.now()) {
  let next = bankActivePlayerTime(state, at);
  next = bankRoundTime(next, at);
  next = withRound(next, {
    turnTime: 0,
    turnStartedAt: null,
    turnPausedAccum: 0,
    roundStartedAt: null,
    strategyResolution: { ...EMPTY_STRATEGY_RESOLUTION },
    imperialClaim: { ...EMPTY_IMPERIAL_CLAIM },
    techResearch: { ...EMPTY_TECH_RESEARCH, picks: [], queueIds: [], byPlayer: {} },
    combat: { ...EMPTY_COMBAT },
  });
  if (next.meta.isAgendaPhasePending) {
    return withPolitics(next, { showModal: true });
  }
  return withStatusPhase(next, {
    show: true,
    checks: { ...EMPTY_STATUS_CHECKS },
    scoring: { active: false, responses: {}, orderIds: [], currentIdx: 0 },
    objectiveRevealed: false,
    revealShow: null,
  });
}

function startRound(state, at = Date.now()) {
  const ordered = sortedForTurnOrder(state.players);

  const next = mapPlayers(state, player => ({
    ...player,
    passed: !!player.eliminated,
    strategyPlayed: !!player.eliminated,
    playedCardIds: player.eliminated
      ? (player.cards || []).map(c => c.id).filter(id => Number.isFinite(id))
      : [],
  }));

  return withStatusPhase(
    withRound(next, {
      active: true,
      turnOrderIds: ordered.map(p => p.id),
      activeTurnIdx: 0,
      passed: {},
      turnTime: 0,
      turnStartedAt: at,
      roundStartedAt: at,
      turnPausedAccum: 0,
      strategyActionTaken: false,
      secretExchangeUsed: false,
      expeditionClaimedThisTurn: false,
      expeditionClaimedSliceId: null,
      strategyResolution: { ...EMPTY_STRATEGY_RESOLUTION },
      imperialClaim: { ...EMPTY_IMPERIAL_CLAIM },
      techResearch: { ...EMPTY_TECH_RESEARCH, picks: [], queueIds: [], byPlayer: {} },
      combat: { ...EMPTY_COMBAT },
    }),
    {
      show: false,
      scoring: { active: false, responses: {}, orderIds: [], currentIdx: 0 },
      objectiveRevealed: false,
      revealShow: null,
    },
  );
}

function combatOf(state) {
  return state.round?.combat || EMPTY_COMBAT;
}

function emptyPvpHits(attackerId, defenderId) {
  return {
    [attackerId]: null,
    [defenderId]: null,
  };
}

function emptyPvpAssigned(attackerId, defenderId) {
  return {
    [attackerId]: false,
    [defenderId]: false,
  };
}

function combatParticipantIds(combat) {
  if (!combat?.active || combat.mode !== 'pvp') return [];
  const ids = [];
  if (combat.attackerId != null) ids.push(combat.attackerId);
  if (combat.defenderId != null) ids.push(combat.defenderId);
  return ids;
}

/** Damage / hit keys for the current combat (PvP seats or player + neutral). */
function combatSideIds(combat) {
  if (!combat?.active) return [];
  if (combat.mode === 'pvp') return combatParticipantIds(combat);
  if (combat.mode === 'neutral' && combat.attackerId != null) {
    return [combat.attackerId, NEUTRAL_OPPONENT_ID];
  }
  return [];
}

function bothHitsEntered(combat) {
  const ids = combatParticipantIds(combat);
  if (ids.length < 2) return false;
  return ids.every((id) => {
    const v = combat.hits?.[id];
    return v != null && Number.isFinite(Number(v));
  });
}

function bothAssigned(combat) {
  const ids = combatParticipantIds(combat);
  if (ids.length < 2) return false;
  return ids.every((id) => !!combat.assigned?.[id]);
}

function emptyNeutralAssigned(attackerId) {
  return {
    [attackerId]: false,
    [NEUTRAL_OPPONENT_ID]: false,
  };
}

function bothNeutralAssigned(combat) {
  if (combat?.attackerId == null) return false;
  return !!combat.assigned?.[combat.attackerId] && !!combat.assigned?.[NEUTRAL_OPPONENT_ID];
}

function sanitizeNeutralCounts(raw) {
  const base = emptyNeutralCounts();
  const src = raw && typeof raw === 'object' ? raw : {};
  const out = { ...base };
  for (const unit of NEUTRAL_UNITS) {
    let n = Math.max(0, Math.floor(Number(src[unit.id]) || 0));
    if (unit.max != null) n = Math.min(n, unit.max);
    out[unit.id] = n;
  }
  return out;
}

function neutralUnitTotal(counts) {
  return Object.values(counts || {}).reduce((s, n) => s + (Number(n) || 0), 0);
}

function emptyNeutralHits(attackerId) {
  return {
    [attackerId]: null,
    [NEUTRAL_OPPONENT_ID]: null,
  };
}

function buildPvpCombat(at, attackerId, defenderId, prevTotals = {}) {
  return {
    active: true,
    startedAt: at,
    mode: 'pvp',
    round: 1,
    phase: 'input',
    attackerId,
    defenderId,
    hits: emptyPvpHits(attackerId, defenderId),
    assigned: emptyPvpAssigned(attackerId, defenderId),
    totals: { ...prevTotals },
    neutralCounts: {},
    neutralRoll: null,
    retreatPlayerId: null,
    winnerId: null,
    loserId: null,
    resultKind: null,
  };
}

function buildNeutralCombat(at, attackerId, prevTotals = {}, counts = null) {
  const neutralCounts = sanitizeNeutralCounts(counts);
  return {
    active: true,
    startedAt: at,
    mode: 'neutral',
    round: 1,
    phase: 'setup',
    attackerId,
    defenderId: null,
    hits: emptyNeutralHits(attackerId),
    assigned: emptyNeutralAssigned(attackerId),
    totals: { ...prevTotals },
    neutralCounts,
    neutralRoll: null,
    retreatPlayerId: null,
    winnerId: null,
    loserId: null,
    resultKind: null,
  };
}

/** Pause turn clock for combat; combat seconds are tracked separately (meta.combatTime). */
function startCombat(state, at = Date.now(), opts = {}) {
  if (!state.round?.active) return state;
  if (combatOf(state).active) return state;
  if (strategyResolutionOf(state).active) return state;
  if (imperialClaimOf(state).active) return state;
  if (techResearchOf(state)?.active) return state;

  const pausedAccum = liveTurnElapsed(state, at);
  const attackerId = opts.attackerId ?? activePlayer(state)?.id ?? null;
  const defenderId = opts.defenderId ?? null;
  const mode = opts.mode === 'neutral'
    ? 'neutral'
    : (defenderId != null && attackerId != null ? 'pvp' : null);

  let combat;
  if (mode === 'pvp') {
    if (String(attackerId) === String(defenderId)) return state;
    const defender = state.players.find((p) => String(p.id) === String(defenderId) && !p.eliminated);
    if (!defender) return state;
    combat = buildPvpCombat(at, attackerId, defender.id);
  } else if (mode === 'neutral') {
    if (attackerId == null) return state;
    combat = buildNeutralCombat(at, attackerId);
  } else {
    combat = {
      ...EMPTY_COMBAT,
      active: true,
      startedAt: at,
      mode: null,
      phase: 'pick',
      attackerId,
    };
  }

  return withRound(state, {
    turnStartedAt: null,
    turnPausedAccum: pausedAccum,
    combat,
  });
}

function endCombat(state, at = Date.now()) {
  const combat = combatOf(state);
  if (!combat.active) return state;

  let combatSecs = 0;
  if (Number.isFinite(combat.startedAt)) {
    combatSecs = Math.max(0, Math.floor((at - combat.startedAt) / 1000));
  }
  const combatTime = Math.max(0, (state.meta?.combatTime || 0) + combatSecs);

  return withMeta(
    withRound(state, {
      combat: { ...EMPTY_COMBAT },
      // Resume action-phase turn clock; paused accum still holds pre-combat turn time.
      turnStartedAt: Number.isFinite(state.round?.turnStartedAt) ? state.round.turnStartedAt : at,
    }),
    { combatTime },
  );
}

function combatSetOpponent(state, action) {
  const combat = combatOf(state);
  if (!combat.active) return state;
  if (combat.mode === 'pvp' && combat.phase !== 'pick' && !action.clear && !action.neutral) {
    return state;
  }

  const at = Number.isFinite(combat.startedAt) ? combat.startedAt : actionAt(action);
  const attackerId = action.attackerId ?? combat.attackerId ?? activePlayer(state)?.id ?? null;

  if (action.neutral) {
    if (attackerId == null) return state;
    return withRound(state, {
      combat: buildNeutralCombat(at, attackerId, combat.totals || {}),
    });
  }

  if (action.clear) {
    return withRound(state, {
      combat: {
        ...EMPTY_COMBAT,
        active: true,
        startedAt: at,
        mode: null,
        phase: 'pick',
        attackerId,
        defenderId: null,
      },
    });
  }

  const defenderId = action.defenderId;
  if (defenderId == null || attackerId == null) return state;
  if (String(attackerId) === String(defenderId)) return state;
  const defender = state.players.find((p) => String(p.id) === String(defenderId) && !p.eliminated);
  if (!defender) return state;

  return withRound(state, {
    combat: buildPvpCombat(at, attackerId, defender.id, combat.totals || {}),
  });
}

function combatSetNeutralCounts(state, action) {
  const combat = combatOf(state);
  if (!combat.active || combat.mode !== 'neutral') return state;
  // setup/input: compose force; reveal: host removes casualties before assign.
  if (combat.phase !== 'setup' && combat.phase !== 'input' && combat.phase !== 'reveal') {
    return state;
  }
  const neutralCounts = sanitizeNeutralCounts(action.counts);
  return withRound(state, { combat: { ...combat, neutralCounts } });
}

/** Leave setup → input once composition has at least one unit. */
function combatBeginNeutral(state, action) {
  const combat = combatOf(state);
  if (!combat.active || combat.mode !== 'neutral' || combat.phase !== 'setup') return state;
  const counts = sanitizeNeutralCounts(action.counts ?? combat.neutralCounts);
  if (neutralUnitTotal(counts) < 1) return state;
  const attackerId = combat.attackerId;
  if (attackerId == null) return state;
  return withRound(state, {
    combat: {
      ...combat,
      neutralCounts: counts,
      phase: 'input',
      hits: emptyNeutralHits(attackerId),
      assigned: emptyNeutralAssigned(attackerId),
      neutralRoll: null,
    },
  });
}

function combatSetHits(state, action) {
  const combat = combatOf(state);
  if (!combat.active) return state;
  const playerId = action.playerId;
  if (playerId == null) return state;

  if (combat.mode === 'pvp') {
    // Host steppers send adjust:true — change numbers without locking into reveal.
    // Phones omit adjust — when both sides submitted, auto-advance to reveal.
    const hostAdjust = !!action.adjust;
    if (hostAdjust) {
      if (combat.phase !== 'input' && combat.phase !== 'reveal') return state;
    } else if (combat.phase !== 'input') {
      return state;
    }
    if (!combatParticipantIds(combat).some((id) => String(id) === String(playerId))) return state;
    const hitsVal = Math.max(0, Math.floor(Number(action.hits) || 0));
    const hits = { ...(combat.hits || {}), [playerId]: hitsVal };
    let next = { ...combat, hits };
    if (hostAdjust) {
      // Editing after lock-in: clear assign checkmarks so host can re-confirm.
      if (combat.phase === 'reveal') {
        next = {
          ...next,
          assigned: emptyPvpAssigned(next.attackerId, next.defenderId),
        };
      }
      return withRound(state, { combat: next });
    }
    if (bothHitsEntered(next)) {
      next = {
        ...next,
        phase: 'reveal',
        assigned: emptyPvpAssigned(next.attackerId, next.defenderId),
      };
    }
    return withRound(state, { combat: next });
  }

  if (combat.mode === 'neutral') {
    if (combat.phase !== 'input' && combat.phase !== 'rolling') return state;
    if (String(playerId) !== String(combat.attackerId)) return state;
    if (neutralUnitTotal(combat.neutralCounts) < 1) return state;
    const hitsVal = Math.max(0, Math.floor(Number(action.hits) || 0));
    // Host finishes the dice spectacle with a roll payload; phone only sends hits → rolling.
    const completingRoll = action.neutralRoll != null
      || Object.prototype.hasOwnProperty.call(action, 'neutralHits');

    if (!completingRoll) {
      if (combat.phase !== 'input') return state;
      return withRound(state, {
        combat: {
          ...combat,
          hits: {
            [combat.attackerId]: hitsVal,
            [NEUTRAL_OPPONENT_ID]: null,
          },
          neutralRoll: null,
          phase: 'rolling',
          assigned: emptyNeutralAssigned(combat.attackerId),
        },
      });
    }

    const neutralHits = Math.max(0, Math.floor(Number(action.neutralHits) || 0));
    const neutralRoll = action.neutralRoll && typeof action.neutralRoll === 'object'
      ? {
        hits: neutralHits,
        diceTotal: Math.max(0, Math.floor(Number(action.neutralRoll.diceTotal) || 0)),
        details: Array.isArray(action.neutralRoll.details) ? action.neutralRoll.details : [],
      }
      : { hits: neutralHits, diceTotal: 0, details: [] };
    // Prefer locked player hits from rolling phase if host only attaches the roll.
    const playerHits = combat.phase === 'rolling' && combat.hits?.[combat.attackerId] != null
      ? Math.max(0, Math.floor(Number(combat.hits[combat.attackerId]) || 0))
      : hitsVal;

    return withRound(state, {
      combat: {
        ...combat,
        hits: {
          [combat.attackerId]: playerHits,
          [NEUTRAL_OPPONENT_ID]: neutralHits,
        },
        neutralRoll,
        phase: 'reveal',
        assigned: emptyNeutralAssigned(combat.attackerId),
      },
    });
  }

  return state;
}

function combatAssign(state, action) {
  let combat = combatOf(state);
  if (!combat.active) return state;
  // Host "Присвоить оба" from input: both hits already in → enter reveal, then assign.
  if (
    combat.mode === 'pvp'
    && combat.phase === 'input'
    && action.hostAdvance
    && bothHitsEntered(combat)
  ) {
    combat = {
      ...combat,
      phase: 'reveal',
      assigned: emptyPvpAssigned(combat.attackerId, combat.defenderId),
    };
  }
  if (combat.phase !== 'reveal') return state;
  const playerId = action.playerId;
  if (playerId == null) return state;

  if (combat.mode === 'pvp') {
    if (!combatParticipantIds(combat).some((id) => String(id) === String(playerId))) return state;
    const assigned = { ...(combat.assigned || {}), [playerId]: true };
    let next = { ...combat, assigned };
    if (bothAssigned(next)) {
      const totals = { ...(next.totals || {}) };
      for (const id of combatParticipantIds(next)) {
        const dealt = Number(next.hits?.[id]) || 0;
        totals[id] = (Number(totals[id]) || 0) + dealt;
      }
      const cleared = {
        ...next,
        totals,
        hits: emptyPvpHits(next.attackerId, next.defenderId),
        assigned: emptyPvpAssigned(next.attackerId, next.defenderId),
      };
      if (cleared.retreatPlayerId != null) {
        next = { ...cleared, phase: 'retreat_check' };
      } else {
        next = {
          ...cleared,
          round: (Number(next.round) || 1) + 1,
          phase: 'input',
        };
      }
    }
    return withRound(state, { combat: next });
  }

  if (combat.mode === 'neutral') {
    // Player assigns for self (attackerId); host assigns for neutrals (NEUTRAL_OPPONENT_ID + counts).
    const isPlayerAssign = String(playerId) === String(combat.attackerId);
    const isNeutralAssign = String(playerId) === NEUTRAL_OPPONENT_ID;
    if (!isPlayerAssign && !isNeutralAssign) return state;

    let nextCounts = combat.neutralCounts;
    const assigned = { ...(combat.assigned || {}) };
    if (isNeutralAssign) {
      if (action.counts != null) nextCounts = sanitizeNeutralCounts(action.counts);
      assigned[NEUTRAL_OPPONENT_ID] = true;
    }
    if (isPlayerAssign) {
      assigned[combat.attackerId] = true;
    }

    let next = { ...combat, assigned, neutralCounts: nextCounts };
    if (bothNeutralAssigned(next)) {
      const totals = { ...(next.totals || {}) };
      for (const id of combatSideIds(next)) {
        const dealt = Number(next.hits?.[id]) || 0;
        totals[id] = (Number(totals[id]) || 0) + dealt;
      }
      const cleared = {
        ...next,
        totals,
        hits: emptyNeutralHits(next.attackerId),
        assigned: emptyNeutralAssigned(next.attackerId),
        neutralRoll: null,
      };
      if (cleared.retreatPlayerId != null) {
        next = { ...cleared, phase: 'retreat_check' };
      } else {
        next = {
          ...cleared,
          round: (Number(next.round) || 1) + 1,
          phase: 'input',
        };
      }
    }
    return withRound(state, { combat: next });
  }

  return state;
}

/** One participant announces retreat; current round must still be completed. */
function combatDeclareRetreat(state, action) {
  const combat = combatOf(state);
  if (!combat.active) return state;
  if (combat.mode !== 'pvp' && combat.mode !== 'neutral') return state;
  if (combat.phase !== 'input' && combat.phase !== 'reveal') return state;
  if (combat.retreatPlayerId != null) return state;
  const playerId = action.playerId;
  if (playerId == null) return state;
  if (combat.mode === 'pvp') {
    if (!combatParticipantIds(combat).some((id) => String(id) === String(playerId))) return state;
  } else if (String(playerId) !== String(combat.attackerId)) {
    return state;
  }
  return withRound(state, {
    combat: { ...combat, retreatPlayerId: playerId },
  });
}

/**
 * After retreat_check: success ends the fight (retreater loses the system);
 * failure clears the flag and continues with the next combat round.
 */
function combatResolveRetreat(state, action) {
  const combat = combatOf(state);
  if (!combat.active || combat.phase !== 'retreat_check') return state;
  if (combat.mode !== 'pvp' && combat.mode !== 'neutral') return state;
  const retreatPlayerId = combat.retreatPlayerId;
  if (retreatPlayerId == null) return state;

  if (action.success) {
    return finalizeCombatResult(state, {
      loserId: retreatPlayerId,
      resultKind: 'retreat',
    });
  }

  const hits = combat.mode === 'neutral'
    ? emptyNeutralHits(combat.attackerId)
    : emptyPvpHits(combat.attackerId, combat.defenderId);
  const assigned = combat.mode === 'neutral'
    ? emptyNeutralAssigned(combat.attackerId)
    : emptyPvpAssigned(combat.attackerId, combat.defenderId);

  return withRound(state, {
    combat: {
      ...combat,
      retreatPlayerId: null,
      phase: 'input',
      round: (Number(combat.round) || 1) + 1,
      hits,
      assigned,
      neutralRoll: null,
    },
  });
}

/** Fold current-round hits into totals for damage / result display. */
function foldedCombatTotals(combat) {
  const totals = { ...(combat.totals || {}) };
  for (const id of combatSideIds(combat)) {
    const roundHits = combat.hits?.[id];
    if (roundHits != null && Number.isFinite(Number(roundHits))) {
      totals[id] = (Number(totals[id]) || 0) + Math.max(0, Math.floor(Number(roundHits)));
    }
  }
  return totals;
}

/** Apply folded damage and open the result screen (PvP or neutral). */
function finalizeCombatResult(state, { loserId, resultKind }) {
  const combat = combatOf(state);
  if (!combat.active || (combat.mode !== 'pvp' && combat.mode !== 'neutral')) return state;
  if (combat.phase === 'result') return state;
  if (loserId == null) return state;

  const sides = combatSideIds(combat);
  if (!sides.some((id) => String(id) === String(loserId))) return state;

  const foldedTotals = foldedCombatTotals(combat);
  const damageByPlayerId = {};
  for (const id of sides) {
    if (String(id) === NEUTRAL_OPPONENT_ID) continue;
    const dealt = Number(foldedTotals[id]) || 0;
    if (dealt > 0) damageByPlayerId[id] = dealt;
  }

  let next = state;
  if (Object.keys(damageByPlayerId).length > 0) {
    next = mapPlayers(next, (player) => (
      damageByPlayerId[player.id]
        ? { ...player, damageDealt: (player.damageDealt || 0) + damageByPlayerId[player.id] }
        : player
    ));
  }

  const winnerId = sides.find((id) => String(id) !== String(loserId)) ?? null;
  const clearedHits = combat.mode === 'neutral'
    ? emptyNeutralHits(combat.attackerId)
    : emptyPvpHits(combat.attackerId, combat.defenderId);
  const clearedAssigned = combat.mode === 'neutral'
    ? emptyNeutralAssigned(combat.attackerId)
    : emptyPvpAssigned(combat.attackerId, combat.defenderId);

  return withRound(next, {
    combat: {
      ...combat,
      phase: 'result',
      hits: clearedHits,
      assigned: clearedAssigned,
      totals: foldedTotals,
      winnerId,
      loserId,
      resultKind: resultKind === 'retreat' ? 'retreat' : 'defeat',
      retreatPlayerId: null,
      neutralRoll: null,
    },
  });
}

/**
 * Sum totals + current-round hits into damageDealt.
 * With playerId (loser): keep combat in phase=result for victory/defeat screen.
 * Without loser: end immediately (host abort).
 */
function combatDefeat(state, action) {
  const combat = combatOf(state);
  if (!combat.active) return state;
  if (combat.phase === 'result') return state;
  // During retreat_check players must answer the retreat dialog; host abort (no loser) still closes.
  if (combat.phase === 'retreat_check' && action.playerId != null) return state;

  const loserId = action.playerId ?? null;
  if (
    (combat.mode === 'pvp' || combat.mode === 'neutral')
    && loserId != null
    && combatSideIds(combat).some((id) => String(id) === String(loserId))
  ) {
    return finalizeCombatResult(state, {
      loserId,
      resultKind: 'defeat',
    });
  }

  // Host abort: bank player damage then close.
  const foldedTotals = (combat.mode === 'pvp' || combat.mode === 'neutral')
    ? foldedCombatTotals(combat)
    : {};
  const damageByPlayerId = {};
  for (const id of combatSideIds(combat)) {
    if (String(id) === NEUTRAL_OPPONENT_ID) continue;
    const dealt = Number(foldedTotals[id]) || 0;
    if (dealt > 0) damageByPlayerId[id] = dealt;
  }

  let next = state;
  if (Object.keys(damageByPlayerId).length > 0) {
    next = mapPlayers(next, (player) => (
      damageByPlayerId[player.id]
        ? { ...player, damageDealt: (player.damageDealt || 0) + damageByPlayerId[player.id] }
        : player
    ));
  }

  return endCombat(next, actionAt(action));
}

/** Advance to the next player who has not passed; end the round if nobody is left. */
function nextTurn(state, at = Date.now()) {
  if (combatOf(state).active) return state;
  if (state.round?.strategyResolution?.active) return state;
  if (state.round?.imperialClaim?.active) return state;
  if (state.round?.techResearch?.active) return state;
  const order = turnOrder(state);
  if (order.length === 0) return state;
  if (playersNotPassed(state).length === 0) return endRound(state, at);

  let next = bankActivePlayerTime(state, at);

  let nextIdx = (next.round.activeTurnIdx + 1) % order.length;
  let checked = 0;
  const orderAfter = turnOrder(next);
  while (next.round.passed[orderAfter[nextIdx].id] && checked < orderAfter.length) {
    nextIdx = (nextIdx + 1) % orderAfter.length;
    checked += 1;
  }

  const activeTurnIdx = checked < orderAfter.length ? nextIdx : next.round.activeTurnIdx;
  return withRound(next, {
    activeTurnIdx,
    turnTime: 0,
    turnStartedAt: at,
    turnPausedAccum: 0,
    strategyActionTaken: false,
    expeditionClaimedThisTurn: false,
    expeditionClaimedSliceId: null,
    strategyResolution: { ...EMPTY_STRATEGY_RESOLUTION },
    imperialClaim: { ...EMPTY_IMPERIAL_CLAIM },
    techResearch: { ...EMPTY_TECH_RESEARCH, picks: [], queueIds: [], byPlayer: {} },
    combat: { ...EMPTY_COMBAT },
  });
}

function passTurn(state, playerId, at = Date.now()) {
  if (combatOf(state).active) return state;
  if (state.round?.strategyResolution?.active) return state;
  if (state.round?.imperialClaim?.active) return state;
  if (state.round?.techResearch?.active) return state;
  const player = state.players.find(p => p.id === playerId);
  if (!player || player.eliminated) return state;
  if (state.round.passed?.[playerId]) return state;
  if (activePlayer(state)?.id !== playerId) return state;
  if (!areAllStrategiesPlayed(player)) return state;

  const passed = { ...state.round.passed, [playerId]: true };
  const next = withRound(state, { passed });
  return playersNotPassed(next).length === 0 ? endRound(next, at) : nextTurn(next, at);
}

function eliminatePlayer(state, playerId, at = Date.now()) {
  if (!state.players.some(p => p.id === playerId)) return state;

  const resolution = strategyResolutionOf(state);
  let next = state;
  // Bank pending resolution time before removing the seat from the poll.
  if (resolution.active && resolution.responses?.[playerId] === 'pending') {
    const started = resolution.startedAt;
    const secs = Number.isFinite(started) ? Math.max(0, Math.floor((at - started) / 1000)) : 0;
    if (secs > 0) {
      next = patchPlayer(next, playerId, p => ({ totalTime: (p.totalTime || 0) + secs }));
    }
  }

  next = patchPlayer(next, playerId, (p) => ({
    eliminated: true,
    eliminatedRound: Number.isFinite(p.eliminatedRound) && p.eliminatedRound > 0
      ? p.eliminatedRound
      : (state.meta?.roundNumber || 1),
  }));
  next = withRound(next, { passed: { ...next.round.passed, [playerId]: true } });

  const openResolution = next.round?.strategyResolution;
  if (openResolution?.active && openResolution.responses?.[playerId] != null) {
    const { [playerId]: _removed, ...rest } = openResolution.responses;
    const responses = rest;
    next = withRound(next, {
      strategyResolution: { ...openResolution, responses },
    });
    if (Object.keys(responses).length === 0
      || Object.values(responses).every(s => s === 'played' || s === 'passed')) {
      next = commitStrategyPlay(next, at);
    }
  }

  if (next.meta.speakerId === playerId) {
    next = withMeta(next, { speakerId: nextSpeakerAfter(next, playerId) });
  }

  const claim = imperialClaimOf(next);
  if (claim.active && claim.playerId === playerId) {
    next = clearImperialClaim(next);
  }

  const tech = techResearchOf(next);
  if (tech.active) {
    if (tech.concurrent) {
      const byPlayer = { ...(tech.byPlayer || {}) };
      delete byPlayer[playerId];
      next = withRound(next, { techResearch: { ...tech, byPlayer } });
    } else if (tech.playerId === playerId) {
      next = clearTechResearch(next);
    }
  }

  const wasActive = activePlayer(state)?.id === playerId;
  if (next.round.active && playersNotPassed(next).length === 0) return endRound(next, at);
  return wasActive ? nextTurn(next, at) : next;
}

function strategyResolutionOf(state) {
  return state.round?.strategyResolution || EMPTY_STRATEGY_RESOLUTION;
}

/** Ensure a shuffled agenda deck exists for Politics primary (peek). */
function ensurePoliticsAgendaDeck(state) {
  const deck = state.politics?.agendaDeck;
  if (Array.isArray(deck) && deck.length > 0) return state;
  const discard = new Set((state.politics?.agendaDiscard || []).map(String));
  const inPlay = new Set((state.politics?.activeLaws || []).map((l) => String(l.id)));
  const inAgendas = new Set(
    (state.politics?.agendas || [])
      .flatMap((a) => [a?.cardId, a?.hidden?.cardId, a?.revote?.id])
      .filter(Boolean)
      .map(String),
  );
  const built = buildShuffledAgendaDeck(!!state.meta?.usePok).filter(
    (id) => !discard.has(String(id)) && !inPlay.has(String(id)) && !inAgendas.has(String(id)),
  );
  return withPolitics(state, {
    agendaDeck: built,
    agendaDiscard: Array.isArray(state.politics?.agendaDiscard) ? state.politics.agendaDiscard : [],
  });
}

function startStrategyResolution(state, cardId, at = Date.now(), { peekFirst = false } = {}) {
  const player = activePlayer(state);
  if (!player?.cards?.length) return state;
  if (state.round.strategyActionTaken) return state;
  if (strategyResolutionOf(state).active) return state;
  if (imperialClaimOf(state).active) return state;
  if (techResearchOf(state).active) return state;

  const already = new Set(
    Array.isArray(player.playedCardIds) ? player.playedCardIds : [],
  );
  if (player.strategyPlayed && already.size === 0) return state;

  let resolvedCardId = cardId;
  if (resolvedCardId == null) {
    const nextCard = [...player.cards]
      .filter(c => !already.has(c.id))
      .sort((a, b) => a.id - b.id)[0];
    resolvedCardId = nextCard?.id;
  }
  if (resolvedCardId == null || already.has(resolvedCardId)) return state;
  if (!player.cards.some(c => c.id === resolvedCardId)) return state;

  // Pause the active-player turn clock; resolution time is billed per seat instead.
  const pausedAccum = liveTurnElapsed(state, at);

  if (peekFirst && resolvedCardId === 3) {
    let next = ensurePoliticsAgendaDeck(state);
    const deck = [...(next.politics.agendaDeck || [])];
    const peekCards = deck.slice(0, 2);
    if (peekCards.length === 0) {
      return startStrategyResolution(state, 3, at, { peekFirst: false });
    }
    const rest = deck.slice(peekCards.length);
    next = withPolitics(next, { agendaDeck: rest });
    // Secondaries may answer played/pass while primary peeks the agenda deck.
    const responses = {};
    activePlayers(next).forEach((p) => {
      responses[p.id] = p.id === player.id ? 'peeking' : 'pending';
    });
    return withRound(next, {
      turnStartedAt: null,
      turnPausedAccum: pausedAccum,
      strategyActionTaken: true,
      strategyResolution: {
        active: true,
        cardId: 3,
        playerId: player.id,
        startedAt: at,
        responses,
        resolvedAt: {},
        phase: 'peek',
        peekCards,
      },
    });
  }

  const responses = {};
  activePlayers(state).forEach(p => {
    responses[p.id] = 'pending';
  });

  return withRound(state, {
    turnStartedAt: null,
    turnPausedAccum: pausedAccum,
    strategyActionTaken: true,
    strategyResolution: {
      active: true,
      cardId: resolvedCardId,
      playerId: player.id,
      startedAt: at,
      responses,
      resolvedAt: {},
      phase: 'resolve',
      peekCards: [],
    },
  });
}

/**
 * Politics primary: put peeked agendas on top/bottom.
 * placements: [{ cardId, dest: 'top'|'bottom' }, ...]
 * Among "top" cards, list order = draw order (first draws next).
 * Among "bottom" cards, list order = near→deep (last is deepest).
 * Sequential push-to-top would reverse two "top" cards — avoid that.
 */
function commitPoliticsPeek(state, placements) {
  const resolution = strategyResolutionOf(state);
  if (!resolution.active || resolution.cardId !== 3 || resolution.phase !== 'peek') return state;
  const peek = Array.isArray(resolution.peekCards) ? resolution.peekCards.map(String) : [];
  if (!peek.length) {
    // Nothing to place — open normal resolution.
  } else {
    const list = Array.isArray(placements) ? placements : [];
    if (list.length !== peek.length) return state;
    const seen = new Set();
    const tops = [];
    const bottoms = [];
    for (const row of list) {
      const id = String(row?.cardId || '');
      const dest = row?.dest === 'bottom' ? 'bottom' : 'top';
      if (!id || !peek.includes(id) || seen.has(id)) return state;
      seen.add(id);
      if (dest === 'bottom') bottoms.push(id);
      else tops.push(id);
    }
    if (seen.size !== peek.length) return state;

    const rest = [...(state.politics?.agendaDeck || [])];
    state = withPolitics(state, { agendaDeck: [...tops, ...rest, ...bottoms] });
  }

  // Keep secondary answers already made during peek; unlock primary to played/pass.
  const responses = { ...(resolution.responses || {}) };
  activePlayers(state).forEach((p) => {
    if (p.id === resolution.playerId || responses[p.id] === 'peeking' || responses[p.id] == null) {
      responses[p.id] = 'pending';
    }
  });

  return withRound(state, {
    strategyResolution: {
      ...resolution,
      phase: 'resolve',
      peekCards: [],
      responses,
      resolvedAt: { ...(resolution.resolvedAt || {}) },
    },
  });
}

/** Technology (7) opens concurrent tech + shared resolution; Imperial (8) primary UI first. */
function beginStrategyPlay(state, cardId, at = Date.now()) {
  const player = activePlayer(state);
  if (!player?.cards?.length) return state;
  if (combatOf(state).active) return state;
  if (state.round.strategyActionTaken) return state;
  if (strategyResolutionOf(state).active) return state;
  if (imperialClaimOf(state).active) return state;
  if (techResearchOf(state).active) return state;

  const already = new Set(
    Array.isArray(player.playedCardIds) ? player.playedCardIds : [],
  );
  if (player.strategyPlayed && already.size === 0) return state;

  let resolvedCardId = cardId;
  if (resolvedCardId == null) {
    const nextCard = [...player.cards]
      .filter(c => !already.has(c.id))
      .sort((a, b) => a.id - b.id)[0];
    resolvedCardId = nextCard?.id;
  }
  if (resolvedCardId == null || already.has(resolvedCardId)) return state;
  if (!player.cards.some(c => c.id === resolvedCardId)) return state;

  // Twilight's Fall: base Сыграно/Пас only — no Tech / Imperial / Politics extras.
  if (isTwilightFall(state)) {
    return startStrategyResolution(state, resolvedCardId, at, { peekFirst: false });
  }

  if (resolvedCardId === 7) {
    const withPoll = startStrategyResolution(state, 7, at);
    if (!strategyResolutionOf(withPoll).active) return state;
    return withRound(withPoll, {
      techResearch: {
        active: true,
        concurrent: true,
        playerId: null,
        mode: 'primary',
        picks: [],
        ignorePrereq: 0,
        queueIds: [],
        primaryPlayerId: player.id,
        byPlayer: {},
      },
    });
  }

  if (resolvedCardId === 8) {
    // Primary is automatic: Mecatol VP if controlling Mecatol, otherwise a secret.
    const controlsMecatol = state.vpTrack?.mecatolControllerId === player.id;
    return withRound(state, {
      imperialClaim: {
        active: true,
        playerId: player.id,
        publicId: null,
        mecatol: controlsMecatol,
        secret: !controlsMecatol,
      },
    });
  }

  if (resolvedCardId === 3) {
    return startStrategyResolution(state, 3, at, { peekFirst: true });
  }

  return startStrategyResolution(state, resolvedCardId, at);
}

function commitStrategyPlay(state, at = Date.now()) {
  const resolution = strategyResolutionOf(state);
  if (!resolution.active) return state;

  const player = state.players.find(p => p.id === resolution.playerId);
  const cardId = resolution.cardId;
  // Resume the active-player turn clock after the shared resolution window.
  const cleared = withRound(state, {
    strategyResolution: { ...EMPTY_STRATEGY_RESOLUTION },
    strategyActionTaken: true,
    turnStartedAt: at,
  });

  if (!player || cardId == null) return cleared;
  return markStrategyCardPlayed(cleared, player.id, cardId, at);
}

/** Mark a strategy card played and clear tech session (Technology / commit helpers). */
function markStrategyCardPlayed(state, playerId, cardId, at = Date.now()) {
  const player = state.players.find(p => p.id === playerId);
  let next = withRound(state, {
    strategyResolution: { ...EMPTY_STRATEGY_RESOLUTION },
    strategyActionTaken: true,
    techResearch: { ...EMPTY_TECH_RESEARCH, picks: [], queueIds: [], byPlayer: {} },
    // Keep / restore turn clock if already resumed by commitStrategyPlay.
    turnStartedAt: Number.isFinite(state.round?.turnStartedAt) ? state.round.turnStartedAt : at,
  });
  if (!player || cardId == null) return next;
  if (!player.cards?.some(c => c.id === cardId)) return next;

  const already = new Set(
    Array.isArray(player.playedCardIds) ? player.playedCardIds : [],
  );
  if (already.has(cardId)) return next;

  const playedCardIds = [...already, cardId];
  const strategyPlayed = player.cards.every(c => playedCardIds.includes(c.id));
  return patchPlayer(next, player.id, () => ({ playedCardIds, strategyPlayed }));
}

function resolveStrategyResponse(state, playerId, choice, at = Date.now()) {
  const resolution = strategyResolutionOf(state);
  if (!resolution.active) return state;
  if (choice !== 'played' && choice !== 'passed') return state;

  const current = resolution.responses?.[playerId] ?? resolution.responses?.[String(playerId)];
  // Primary cannot answer while still peeking the agenda deck.
  if (current === 'peeking' || current == null || current !== 'pending') return state;
  if (resolution.phase === 'peek' && String(playerId) === String(resolution.playerId)) {
    return state;
  }

  // Imperial secondary: Сыграно only clockwise after speaker; Пас anytime.
  if (choice === 'played' && !canMarkStrategyPlayed(state, playerId)) {
    return state;
  }

  // Sequential (legacy) tech sessions block the shared poll; concurrent card-7 does not.
  const tech = techResearchOf(state);
  if (tech.active && !tech.concurrent) return state;

  const started = resolution.startedAt;
  const secs = Number.isFinite(started) ? Math.max(0, Math.floor((at - started) / 1000)) : 0;
  let next = state;
  if (secs > 0) {
    next = patchPlayer(next, playerId, p => ({ totalTime: (p.totalTime || 0) + secs }));
  }

  let finalChoice = choice;
  // Imperial secondary: Сыграно draws a secret; over-cap gates "played" until discard.
  if (
    choice === 'played'
    && resolution.cardId === 8
    && String(playerId) !== String(resolution.playerId)
  ) {
    const drawn = reduceSecretObjectives(next, {
      type: 'DRAW_SECRET',
      playerId,
      resolveStrategy: true,
    });
    if (drawn) next = drawn;
    if (overflowForPlayer(next.secretObjectives, playerId)) {
      finalChoice = 'discarding';
    }
  }

  const responses = { ...resolution.responses, [playerId]: finalChoice };
  const resolvedAt = { ...(resolution.resolvedAt || {}), [playerId]: at };
  next = withRound(next, {
    strategyResolution: { ...resolution, responses, resolvedAt },
  });

  // Never finish Politics while the agenda peek is still open.
  // "discarding" is not done — wait for DISCARD_SECRET.
  const allDone = resolution.phase !== 'peek'
    && Object.values(responses).every(s => s === 'played' || s === 'passed');
  if (allDone) next = commitStrategyPlay(next, at);
  return next;
}

/** After over-cap discard from Imperial secondary, mark Сыграно and maybe commit. */
function completeStrategyDiscardPlayed(state, playerId, at = Date.now()) {
  const resolution = strategyResolutionOf(state);
  if (!resolution.active) return state;
  const current = resolution.responses?.[playerId] ?? resolution.responses?.[String(playerId)];
  if (current !== 'discarding') return state;

  const responses = { ...resolution.responses, [playerId]: 'played' };
  const resolvedAt = { ...(resolution.resolvedAt || {}), [playerId]: at };
  let next = withRound(state, {
    strategyResolution: { ...resolution, responses, resolvedAt },
  });
  const allDone = resolution.phase !== 'peek'
    && Object.values(responses).every(s => s === 'played' || s === 'passed');
  if (allDone) next = commitStrategyPlay(next, at);
  return next;
}

/** Remove a revealed objective from the board and its stage deck; reveal the next undrawn card if any. */
function discardObjectiveAndRevealNext(state, objectiveId) {
  const removed = state.objectives.active.find(o => o.id === objectiveId);
  if (!removed) return state;

  const stage = Number(removed.stage) === 2 ? 2 : 1;
  const deckKey = stage === 2 ? 'stage2Deck' : 'stage1Deck';
  const active = state.objectives.active.filter(o => o.id !== objectiveId);
  const deck = (state.objectives[deckKey] || []).filter(o => o.id !== objectiveId);

  // Host "extra" (6th+) slots must not pull another official card into cadence.
  const officialLeft = active.filter((o) => {
    if (o?.extra) return false;
    const isII = Number(o.stage) === 2;
    return stage === 2 ? isII : !isII;
  }).length;
  const shouldReplace = !removed.extra && officialLeft < 5;
  const next = shouldReplace
    ? deck.find(o => !active.some(a => a.id === o.id))
    : null;
  const newActive = next ? [...active, next] : active;

  const completions = { ...state.objectives.completions };
  for (const key of Object.keys(completions)) {
    if (key.endsWith(`_${objectiveId}`)) delete completions[key];
  }

  return withObjectives(state, {
    active: newActive,
    [deckKey]: deck,
    completions,
  });
}

function imperialClaimOf(state) {
  return state.round?.imperialClaim || EMPTY_IMPERIAL_CLAIM;
}

function clearImperialClaim(state) {
  return withRound(state, { imperialClaim: { ...EMPTY_IMPERIAL_CLAIM } });
}

/** Draft picks live only in claim until confirm — nothing to undo on pass. */
function applyImperialClaim(state, claim) {
  let next = state;
  const playerId = claim.playerId;

  if (claim.publicId) {
    const key = `${playerId}_${claim.publicId}`;
    if (!next.objectives.completions[key]) {
      next = withObjectives(next, {
        completions: { ...next.objectives.completions, [key]: true },
      });
    }
  }

  // Controller already owns Mecatol — Imperial primary only awards +1 VP (no re-claim).
  if (claim.mecatol) {
    next = patchPlayer(next, playerId, p => ({
      extra: (p.extra || 0) + 1,
    }));
  }
  if (claim.secret) {
    const drawn = reduceSecretObjectives(next, { type: 'DRAW_SECRET', playerId });
    if (drawn) next = drawn;
  }

  return next;
}

/** Mark card played on the player without clearing an open strategy resolution. */
function stampStrategyCardPlayed(state, playerId, cardId) {
  const player = state.players.find(p => p.id === playerId);
  if (!player || cardId == null) return state;
  if (!player.cards?.some(c => c.id === cardId)) return state;
  const already = new Set(
    Array.isArray(player.playedCardIds) ? player.playedCardIds : [],
  );
  if (already.has(cardId)) return state;
  const playedCardIds = [...already, cardId];
  const strategyPlayed = player.cards.every(c => playedCardIds.includes(c.id));
  return patchPlayer(state, player.id, () => ({ playedCardIds, strategyPlayed }));
}

function selectImperialPublic(state, playerId, objectiveId) {
  const claim = imperialClaimOf(state);
  if (!claim.active || claim.playerId !== playerId) return state;
  if (!state.objectives.active.some(o => o.id === objectiveId)) return state;

  const key = `${playerId}_${objectiveId}`;
  if (state.objectives.completions[key]) return state;

  const publicId = claim.publicId === objectiveId ? null : objectiveId;
  return withRound(state, {
    imperialClaim: { ...claim, publicId },
  });
}

function toggleImperialMecatol(state, playerId) {
  const claim = imperialClaimOf(state);
  if (!claim.active || claim.playerId !== playerId) return state;

  if (claim.mecatol) {
    return withRound(state, {
      imperialClaim: { ...claim, mecatol: false },
    });
  }

  return withRound(state, {
    imperialClaim: { ...claim, mecatol: true, secret: false },
  });
}

function toggleImperialSecret(state, playerId) {
  const claim = imperialClaimOf(state);
  if (!claim.active || claim.playerId !== playerId) return state;
  if (claim.mecatol) return state;

  return withRound(state, {
    imperialClaim: { ...claim, secret: !claim.secret },
  });
}

function confirmImperialClaim(state, playerId, at = Date.now()) {
  const claim = imperialClaimOf(state);
  if (!claim.active || claim.playerId !== playerId) return state;
  let next = clearImperialClaim(applyImperialClaim(state, claim));
  next = startStrategyResolution(next, 8, at);
  const resolution = strategyResolutionOf(next);
  if (!resolution.active) {
    return stampStrategyCardPlayed(next, playerId, 8);
  }
  // Primary is marked Сыграно immediately (even while viewing a new secret).
  const responses = { ...resolution.responses, [playerId]: 'played' };
  const resolvedAt = { ...(resolution.resolvedAt || {}), [playerId]: at };
  next = withRound(next, {
    strategyResolution: { ...resolution, responses, resolvedAt },
  });
  next = stampStrategyCardPlayed(next, playerId, 8);
  const allDone = Object.values(responses).every(s => s === 'played' || s === 'passed');
  if (allDone) next = commitStrategyPlay(next, at);
  return next;
}

function passImperialClaim(state, playerId, at = Date.now()) {
  const claim = imperialClaimOf(state);
  if (!claim.active || claim.playerId !== playerId) return state;
  return startStrategyResolution(clearImperialClaim(state), 8, at);
}

function techResearchOf(state) {
  return state.round?.techResearch || { ...EMPTY_TECH_RESEARCH, picks: [], queueIds: [], byPlayer: {} };
}

function clearTechResearch(state) {
  return withRound(state, {
    techResearch: { ...EMPTY_TECH_RESEARCH, picks: [], queueIds: [], byPlayer: {} },
  });
}

function techModeForPlayer(state, session, playerId) {
  if (playerId === session.primaryPlayerId) return 'primary';
  // Brilliant: when resolving Technology secondary, Jol-Nar may use primary instead.
  const player = state.players.find(p => p.id === playerId);
  if (player?.factionId === 'jolnar') return 'primary';
  return 'secondary';
}

function techEntryForPlayer(session, playerId) {
  const entry = session.byPlayer?.[playerId] || session.byPlayer?.[String(playerId)];
  return {
    picks: Array.isArray(entry?.picks) ? entry.picks : [],
    ignorePrereq: entry?.ignorePrereq ? 1 : 0,
  };
}

/**
 * How many color prereqs to waive for this RESEARCH_TECH.
 * Planet/marker → 1. Cabal Riftmeld (return captured plastic) → all, unit upgrades only.
 */
function researchIgnoreCount(player, tech, opts, entry) {
  const raw = opts?.ignorePrereq;
  if (raw === 'all' || opts?.ignoreAll) {
    if (player?.factionId === 'vuilraith' && tech?.kind === 'unit') {
      return Math.max((tech.prereqs || []).length, 1);
    }
    return 0;
  }
  if (raw != null) {
    const n = Number(raw);
    if (Number.isFinite(n)) return Math.max(0, Math.floor(n));
    return raw ? 1 : 0;
  }
  return entry?.ignorePrereq ? 1 : 0;
}

function resolutionStatus(resolution, playerId) {
  const responses = resolution?.responses || {};
  if (responses[playerId] != null) return responses[playerId];
  if (responses[String(playerId)] != null) return responses[String(playerId)];
  const n = Number(playerId);
  if (Number.isFinite(n) && responses[n] != null) return responses[n];
  return null;
}

function researchTech(state, playerId, techId, opts = {}, at = Date.now()) {
  const session = techResearchOf(state);
  if (!session.active || !session.concurrent) return state;

  const resolution = strategyResolutionOf(state);
  if (!resolution.active || resolution.cardId !== 7) return state;
  if (resolutionStatus(resolution, playerId) !== 'pending') return state;

  const mode = techModeForPlayer(state, session, playerId);
  const maxSlots = maxResearchSlots(mode);
  const entry = techEntryForPlayer(session, playerId);
  if (entry.picks.length >= maxSlots) return state;

  const player = state.players.find(p => p.id === playerId);
  if (!player) return state;
  const tech = techById(techId);
  if (!tech) return state;

  const catalog = availableTechs({
    usePok: !!state.meta?.usePok,
    useTe: !!state.meta?.useTe,
    factionId: player.factionId,
  });
  if (!catalog.some(t => t.id === techId)) return state;

  const owned = player.techIds || [];
  const ignoreCount = researchIgnoreCount(player, tech, opts, entry);
  if (!opts.force && !canResearch(tech, owned, {
    ...researchSynergyOpts(player, state),
    ignoreCount,
  })) {
    return state;
  }

  let next = patchPlayer(state, playerId, p => ({
    techIds: [...(p.techIds || []), techId],
  }));
  const picks = [...entry.picks, techId];
  next = withRound(next, {
    techResearch: {
      ...session,
      byPlayer: {
        ...(session.byPlayer || {}),
        [playerId]: { picks, ignorePrereq: 0 },
      },
    },
  });

  if (picks.length >= maxSlots) {
    return resolveStrategyResponse(next, playerId, 'played', at);
  }
  return next;
}

function passTechResearch(state, playerId, at = Date.now()) {
  const session = techResearchOf(state);
  if (!session.active || !session.concurrent) return state;

  const resolution = strategyResolutionOf(state);
  if (!resolution.active || resolution.cardId !== 7) return state;
  if (resolutionStatus(resolution, playerId) !== 'pending') return state;
  const entry = techEntryForPlayer(session, playerId);
  const choice = entry.picks.length > 0 ? 'played' : 'passed';
  return resolveStrategyResponse(state, playerId, choice, at);
}

function setTechIgnorePrereq(state, playerId, enabled) {
  const session = techResearchOf(state);
  if (!session.active || !session.concurrent) return state;

  const resolution = strategyResolutionOf(state);
  if (!resolution.active || resolution.cardId !== 7) return state;
  if (resolutionStatus(resolution, playerId) !== 'pending') return state;
  const entry = techEntryForPlayer(session, playerId);
  return withRound(state, {
    techResearch: {
      ...session,
      byPlayer: {
        ...(session.byPlayer || {}),
        [playerId]: { ...entry, ignorePrereq: enabled ? 1 : 0 },
      },
    },
  });
}

/** Host / manual grant outside strategy 7 — no prereq check. */
function grantTech(state, playerId, techId) {
  if (!techById(techId)) return state;
  const player = state.players.find(p => p.id === playerId);
  if (!player) return state;
  if ((player.techIds || []).includes(techId)) return state;
  return patchPlayer(state, playerId, p => ({
    techIds: [...(p.techIds || []), techId],
  }));
}

function revokeTech(state, playerId, techId) {
  const player = state.players.find(p => p.id === playerId);
  if (!player) return state;
  if (!(player.techIds || []).includes(techId)) return state;
  return patchPlayer(state, playerId, p => ({
    techIds: (p.techIds || []).filter(id => id !== techId),
  }));
}

function toggleTech(state, playerId, techId) {
  if (!techById(techId)) return state;
  const player = state.players.find(p => p.id === playerId);
  if (!player) return state;
  if ((player.techIds || []).includes(techId)) {
    return revokeTech(state, playerId, techId);
  }
  return grantTech(state, playerId, techId);
}

function startingTechDraftOf(state) {
  return state.startingTechDraft || { ...EMPTY_STARTING_TECH_DRAFT, responses: {} };
}

function withStartingTechDraft(state, draft) {
  return { ...state, startingTechDraft: { ...startingTechDraftOf(state), ...draft } };
}

function applyStartingTechDraftIfComplete(state) {
  const draft = startingTechDraftOf(state);
  if (!draft.active) return state;
  const needers = playersNeedingStartingTechDraft(state.players);
  if (needers.length === 0) {
    return withStartingTechDraft(state, { ...EMPTY_STARTING_TECH_DRAFT, responses: {} });
  }
  const allConfirmed = needers.every(
    p => draft.responses?.[p.id]?.status === 'confirmed',
  );
  if (!allConfirmed) return state;

  return {
    ...state,
    players: state.players.map((p) => {
      const response = draft.responses?.[p.id];
      if (!response || response.status !== 'confirmed') return p;
      return { ...p, techIds: [...(response.picks || [])] };
    }),
    startingTechDraft: { ...EMPTY_STARTING_TECH_DRAFT, responses: {} },
  };
}

export function gameReducer(state, action) {
  if (
    state?.isGameActive
    && action?.type
    && isVictoryReached(state)
    && !isVictoryActionAllowed(action.type)
  ) {
    return state;
  }

  const draftResult = reduceDraftPhase(state, action);
  if (draftResult != null) return draftResult;

  const politicsResult = reducePoliticsPhase(state, action);
  if (politicsResult != null) return politicsResult;

  const statusResult = reduceStatusPhase(state, action);
  if (statusResult != null) return statusResult;

  const secretResult = reduceSecretObjectives(state, action);
  if (secretResult != null) {
    if (action.type === 'DISCARD_SECRET') {
      const hadOverflow = overflowForPlayer(state.secretObjectives, action.playerId);
      const stillOverflow = overflowForPlayer(
        secretResult.secretObjectives,
        action.playerId,
      );
      if (hadOverflow && !stillOverflow && hadOverflow.resolveStrategy) {
        return completeStrategyDiscardPlayed(
          secretResult,
          action.playerId,
          actionAt(action),
        );
      }
    }
    return secretResult;
  }

  const isPassBlocked = (s) => (
    !!combatOf(s).active
    || !!s.round?.strategyResolution?.active
    || !!s.round?.imperialClaim?.active
    || !!s.round?.techResearch?.active
  );
  const devResult = reduceDevTools(state, action, {
    startRound,
    endRound,
    isPassBlocked,
  });
  if (devResult != null) return devResult;

  switch (action.type) {
    // --- Setup ---
    case 'SET_TARGET_SCORE':
      return withMeta(state, { targetScore: action.value });

    case 'SET_EXPANSION': {
      // Fall has no TE track and keeps PoK content fixed for its objective decks.
      if (isTwilightFall(state)) return state;
      const isTe = action.expansion === 'te';
      const enabled = !!action.enabled;
      let usePok = state.meta.usePok;
      let useTe = state.meta.useTe;
      if (isTe) {
        useTe = enabled;
        // TE assumes PoK content; turning TE on forces PoK on.
        if (enabled) usePok = true;
      } else {
        // Cannot disable PoK while TE is active.
        if (!enabled && state.meta.useTe) {
          return state;
        }
        usePok = enabled;
      }
      const next = withMeta(state, { usePok, useTe });
      if (state.isGameActive) return next;
      return withObjectives(next, decksForExpansions({ usePok, useTe }));
    }

    case 'ADD_PLAYER': {
      if (state.players.length >= 8) return state;
      return {
        ...state,
        players: [...state.players, {
          id: action.playerId,
          name: action.name ?? `Игрок ${state.players.length + 1}`,
          factionId: action.factionId,
          color: '',
          secrets: 0,
          secretHand: [],
          secretScored: [],
          secretDraft: null,
          secretCap: 3,
          extra: 0,
          totalTime: 0,
          damageDealt: 0,
          eliminated: false,
          eliminatedRound: null,
          breakthrough: false,
          techIds: [],
          startingTechIds: [],
        }],
      };
    }

    case 'REMOVE_PLAYER': {
      // Mid-game seat removal must go through ELIMINATE_PLAYER so turn/speaker
      // /resolution state stays consistent.
      if (state.isGameActive) return state;
      const next = {
        ...state,
        players: state.players.filter(p => p.id !== action.playerId),
      };
      if (next.meta.speakerId === action.playerId) {
        return withMeta(next, { speakerId: next.players[0]?.id ?? null });
      }
      return next;
    }

    case 'UPDATE_PLAYER': {
      const patch = { ...action.patch };
      if (Object.prototype.hasOwnProperty.call(patch, 'factionId')) {
        patch.startingTechIds = [];
      }
      // Legacy field — starting techs are chosen in startingTechDraft after start.
      if (Object.prototype.hasOwnProperty.call(patch, 'startingTechIds')) {
        delete patch.startingTechIds;
      }
      return patchPlayer(state, action.playerId, () => patch);
    }

    case 'START_GAME': {
      const needers = playersNeedingStartingTechDraft(state.players);
      const usePok = !!state.meta.usePok || !!state.meta.useTe;
      const useTe = !!state.meta.useTe;
      const next = {
        ...state,
        isGameActive: true,
        meta: { ...state.meta, usePok, useTe },
        objectives: {
          ...state.objectives,
          ...decksForExpansions({ usePok, useTe }),
        },
        vpTrack: {
          custodiansPlayerId: null,
          mecatolControllerId: null,
          supportHolders: {},
        },
        secretObjectives: {
          deck: [],
          scored: [],
          dealStarted: false,
          draftPending: false,
        },
        expedition: {
          slices: emptyExpeditionSlices(),
          completed: false,
          controllerId: null,
          placedById: null,
          awaitingControlPick: false,
        },
        players: state.players.map(p => ({
          ...p,
          breakthrough: p.factionId === 'crimson',
          techIds: resolveStartingTechIds(p),
          secretHand: [],
          secretScored: [],
          secretDraft: null,
          secretCap: 3,
        })),
        startingTechDraft: needers.length > 0
          ? { needed: true, active: false, responses: {} }
          : { ...EMPTY_STARTING_TECH_DRAFT, responses: {} },
      };
      return withMeta(next, {
        speakerId: state.meta.speakerId ?? state.players[0]?.id ?? null,
      });
    }

    case 'START_STARTING_TECH_DRAFT': {
      if (isTwilightFall(state) || !state.isGameActive) return state;
      const draft = startingTechDraftOf(state);
      if (!draft.needed || draft.active) return state;
      const needers = playersNeedingStartingTechDraft(state.players);
      if (needers.length === 0) {
        return withStartingTechDraft(state, { ...EMPTY_STARTING_TECH_DRAFT, responses: {} });
      }
      const responses = {};
      needers.forEach((p) => {
        responses[p.id] = { status: 'waiting', picks: [] };
      });
      return withStartingTechDraft(state, {
        needed: true,
        active: true,
        responses,
      });
    }

    case 'SET_STARTING_TECH_PICK': {
      if (isTwilightFall(state)) return state;
      const draft = startingTechDraftOf(state);
      if (!draft.active) return state;
      const player = state.players.find(p => p.id === action.playerId);
      if (!player || player.eliminated) return state;
      const choice = startingTechChoice(player.factionId);
      if (!choice) return state;
      const current = draft.responses?.[player.id];
      if (!current || current.status === 'confirmed') return state;
      if (choice.wave === 'C') {
        if (!isStartingTechWaveAReady(state)) return state;
      }
      const picks = sanitizeStartingTechPicks(
        player.factionId,
        action.picks,
        state,
        { playerId: player.id },
      );
      const responses = {
        ...draft.responses,
        [player.id]: {
          status: picks.length > 0 ? 'picking' : 'waiting',
          picks,
        },
      };
      return withStartingTechDraft(state, { responses });
    }

    case 'CONFIRM_STARTING_TECH': {
      if (isTwilightFall(state)) return state;
      const draft = startingTechDraftOf(state);
      if (!draft.active) return state;
      const player = state.players.find(p => p.id === action.playerId);
      if (!player || player.eliminated) return state;
      if (!canConfirmStartingTech(player, state)) return state;
      const response = draft.responses?.[player.id];
      const picks = sanitizeStartingTechPicks(
        player.factionId,
        response?.picks,
        state,
        { playerId: player.id },
      );
      const next = withStartingTechDraft(state, {
        responses: {
          ...draft.responses,
          [player.id]: { status: 'confirmed', picks },
        },
      });
      return applyStartingTechDraftIfComplete(next);
    }

    // --- Scoring ---
    case 'ADJUST_SECRETS':
      return patchPlayer(state, action.playerId, player => {
        const cap = secretCapOf(player);
        return {
          secrets: Math.min(cap, Math.max(0, player.secrets + action.delta)),
        };
      });

    case 'ADJUST_MECATOL': {
      const playerId = action.playerId;
      const delta = Number(action.delta) || 0;
      let next = patchPlayer(state, playerId, player => ({
        extra: Math.max(0, player.extra + delta),
      }));
      // Gaining Mecatol points transfers the control token (VP custodians stay).
      if (delta > 0) {
        const track = next.vpTrack || {};
        next = withPoliticsAfterFirstMecatol(next, {
          ...track,
          custodiansPlayerId: track.custodiansPlayerId ?? null,
          mecatolControllerId: playerId,
          supportHolders: { ...(track.supportHolders || {}) },
        });
      }
      return next;
    }

    case 'SET_CUSTODIANS': {
      if (!state.isGameActive) return state;
      const playerId = action.playerId == null ? null : Number(action.playerId);
      if (playerId != null && !state.players.some(p => p.id === playerId && !p.eliminated)) {
        return state;
      }
      const track = state.vpTrack || { supportHolders: {} };
      const currentVp = track.custodiansPlayerId ?? null;
      // First claim: award VP + control. Later / same-seat toggle: control only
      // (VP never moves once awarded; host can clear VP by toggling first holder off).
      if (currentVp == null) {
        return withPoliticsAfterFirstMecatol(state, {
          ...track,
          custodiansPlayerId: playerId,
          mecatolControllerId: playerId,
          supportHolders: { ...(track.supportHolders || {}) },
        });
      }
      if (playerId != null && currentVp === playerId && action.force !== true) {
        // Legacy toggle-off of the original claim clears VP; control follows.
        // Politics stays on — agenda remains available after first Mecatol take.
        return {
          ...state,
          vpTrack: {
            ...track,
            custodiansPlayerId: null,
            mecatolControllerId: null,
            supportHolders: { ...(track.supportHolders || {}) },
          },
        };
      }
      return {
        ...state,
        vpTrack: {
          ...track,
          mecatolControllerId: playerId,
          supportHolders: { ...(track.supportHolders || {}) },
        },
      };
    }

    case 'SET_MECATOL_CONTROLLER': {
      if (!state.isGameActive) return state;
      const playerId = action.playerId == null ? null : Number(action.playerId);
      if (playerId != null && !state.players.some(p => p.id === playerId && !p.eliminated)) {
        return state;
      }
      const track = state.vpTrack || { supportHolders: {} };
      return withPoliticsAfterFirstMecatol(state, {
        ...track,
        custodiansPlayerId: track.custodiansPlayerId ?? null,
        mecatolControllerId: playerId,
        supportHolders: { ...(track.supportHolders || {}) },
      });
    }

    case 'SET_SUPPORT': {
      if (!state.isGameActive) return state;
      const fromPlayerId = Number(action.fromPlayerId);
      const holderPlayerId = action.holderPlayerId == null
        ? null
        : Number(action.holderPlayerId);
      if (!Number.isFinite(fromPlayerId)) return state;
      if (!state.players.some(p => p.id === fromPlayerId)) return state;
      if (holderPlayerId != null) {
        if (!Number.isFinite(holderPlayerId)) return state;
        if (holderPlayerId === fromPlayerId) return state;
        if (!state.players.some(p => p.id === holderPlayerId && !p.eliminated)) return state;
      }
      const supportHolders = { ...(state.vpTrack?.supportHolders || {}) };
      if (holderPlayerId == null) delete supportHolders[fromPlayerId];
      else supportHolders[fromPlayerId] = holderPlayerId;
      return {
        ...state,
        vpTrack: {
          custodiansPlayerId: state.vpTrack?.custodiansPlayerId ?? null,
          mecatolControllerId: state.vpTrack?.mecatolControllerId ?? null,
          supportHolders,
        },
      };
    }

    case 'START_COMBAT':
      return startCombat(state, actionAt(action), {
        mode: action.mode,
        attackerId: action.attackerId,
        defenderId: action.defenderId,
      });

    case 'COMBAT_SET_OPPONENT':
      return combatSetOpponent(state, action);

    case 'COMBAT_SET_NEUTRAL_COUNTS':
      return combatSetNeutralCounts(state, action);

    case 'COMBAT_BEGIN_NEUTRAL':
      return combatBeginNeutral(state, action);

    case 'COMBAT_SET_HITS':
      return combatSetHits(state, action);

    case 'COMBAT_ASSIGN':
      return combatAssign(state, action);

    case 'COMBAT_DECLARE_RETREAT':
      return combatDeclareRetreat(state, action);

    case 'COMBAT_RESOLVE_RETREAT':
      return combatResolveRetreat(state, action);

    case 'COMBAT_DEFEAT':
      return combatDefeat(state, action);

    case 'END_COMBAT':
      return endCombat(state, actionAt(action));

    case 'ADD_COMBAT_DAMAGE':
      return mapPlayers(state, player => (
        action.damageByPlayerId[player.id]
          ? { ...player, damageDealt: (player.damageDealt || 0) + action.damageByPlayerId[player.id] }
          : player
      ));

    case 'TOGGLE_COMPLETION': {
      const key = `${action.playerId}_${action.objectiveId}`;
      return withObjectives(state, {
        completions: { ...state.objectives.completions, [key]: !state.objectives.completions[key] },
      });
    }

    case 'ADD_OBJECTIVE':
      if (!canRevealPublicObjectives(state)) return state;
      return withObjectives(state, { active: [...state.objectives.active, action.objective] });

    case 'REMOVE_OBJECTIVE':
      return withObjectives(state, {
        active: state.objectives.active.filter(obj => obj.id !== action.objectiveId),
      });

    case 'DISCARD_OBJECTIVE':
      return discardObjectiveAndRevealNext(state, action.objectiveId);

    // --- Round ---
    case 'START_ROUND':
      return startRound(state, actionAt(action));

    case 'PLAY_STRATEGY':
      return beginStrategyPlay(state, action.cardId, actionAt(action));

    case 'RESOLVE_STRATEGY':
      return resolveStrategyResponse(state, action.playerId, action.choice, actionAt(action));

    case 'COMMIT_POLITICS_PEEK':
      return commitPoliticsPeek(state, action.placements);

    case 'TICK': {
      // Legacy solo tick: display-only turnTime. totalTime is banked on turn change.
      return withRound(state, { turnTime: state.round.turnTime + 1 });
    }

    case 'NEXT_TURN':
      return nextTurn(state, actionAt(action));

    case 'PASS_TURN':
      return passTurn(state, action.playerId, actionAt(action));

    case 'ELIMINATE_PLAYER':
      return eliminatePlayer(state, action.playerId, actionAt(action));

    case 'END_ROUND':
      if (state.statusPhase?.show || state.statusPhase?.scoring?.active) return state;
      if (playersNotPassed(state).length > 0) return state;
      return endRound(state, actionAt(action));

    case 'SELECT_IMPERIAL_PUBLIC':
      return selectImperialPublic(state, action.playerId, action.objectiveId);

    case 'TOGGLE_IMPERIAL_MECATOL':
      return toggleImperialMecatol(state, action.playerId);

    case 'TOGGLE_IMPERIAL_SECRET':
      return toggleImperialSecret(state, action.playerId);

    case 'CONFIRM_IMPERIAL_CLAIM':
      return confirmImperialClaim(state, action.playerId, actionAt(action));

    case 'PASS_IMPERIAL_CLAIM':
      return passImperialClaim(state, action.playerId, actionAt(action));

    case 'RESEARCH_TECH':
      if (isTwilightFall(state)) return state;
      return researchTech(state, action.playerId, action.techId, {
        force: !!action.force,
        ignorePrereq: action.ignorePrereq,
      }, actionAt(action));

    case 'PASS_TECH_RESEARCH':
      if (isTwilightFall(state)) return state;
      return passTechResearch(state, action.playerId, actionAt(action));

    case 'SET_TECH_IGNORE_PREREQ':
      if (isTwilightFall(state)) return state;
      return setTechIgnorePrereq(state, action.playerId, !!action.enabled);

    case 'GRANT_TECH':
      if (isTwilightFall(state)) return state;
      return grantTech(state, action.playerId, action.techId);

    case 'REVOKE_TECH':
      if (isTwilightFall(state)) return state;
      return revokeTech(state, action.playerId, action.techId);

    case 'GRANT_BREAKTHROUGH':
      if (isTwilightFall(state)) return state;
      return patchPlayer(state, action.playerId, () => ({ breakthrough: true }));

    case 'REVOKE_BREAKTHROUGH':
      if (isTwilightFall(state)) return state;
      return patchPlayer(state, action.playerId, () => ({ breakthrough: false }));

    case 'TOGGLE_TECH':
      if (isTwilightFall(state)) return state;
      return toggleTech(state, action.playerId, action.techId);

    case 'CLAIM_EXPEDITION_SLICE':
      if (isTwilightFall(state)) return state;
      return claimExpeditionSlice(state, action.playerId, action.sliceId, action.cardId);

    case 'SET_EXPEDITION_SLICE':
      if (isTwilightFall(state)) return state;
      return setExpeditionSlice(state, action.sliceId, action.playerId);

    case 'RESOLVE_THUNDERS_EDGE_CONTROL':
      if (isTwilightFall(state)) return state;
      return resolveThundersEdgeControl(state, action.playerId, action.controllerId);

    case 'FALL_SKIP_CARDS': {
      if (!state.fallDraft) return state;
      const nextDraft = skipFallCards(state.fallDraft);
      if (nextDraft === state.fallDraft) return state;
      return { ...state, fallDraft: nextDraft };
    }

    case 'FALL_KEEP':
    case 'FALL_SET_SLOT':
    case 'FALL_ASSIGN':
    case 'FALL_PICK_SLICE':
    case 'FALL_PICK_KING': {
      if (!state.fallDraft) return state;
      const nextDraft = action.type === 'FALL_KEEP'
        ? keepFallCard(state.fallDraft, action.playerId, action.cardId)
        : action.type === 'FALL_SET_SLOT'
          ? setFallSlot(state.fallDraft, action.playerId, action.key, action.cardId)
          : action.type === 'FALL_ASSIGN'
            ? assignFallCards(state.fallDraft, action.playerId, action.slots || {})
            : action.type === 'FALL_PICK_SLICE'
              ? pickFallSlice(state.fallDraft, action.playerId, action.sliceIndex)
              : pickFallKing(state.fallDraft, action.playerId, action.kingId);
      if (nextDraft === state.fallDraft) return state;
      return { ...state, fallDraft: nextDraft };
    }

    case 'FALL_TO_TABLE': {
      const draft = state.fallDraft;
      if (!draft || draft.phase !== 'map') return state;
      const order = (draft.seatOrder || [])
        .map((id) => Number(id))
        .filter((id) => Number.isFinite(id));
      if (!order.length) return state;
      const byId = new Map(state.players.map((player) => [Number(player.id), player]));
      const usePok = true;
      const useTe = false;
      const players = order.map((id) => {
        const prev = byId.get(id) || {};
        const seat = draft.players?.[String(id)] || {};
        const king = kingById(seat.kingId);
        return {
          ...prev,
          id,
          name: String(seat.name || prev.name || `Игрок ${id}`).slice(0, 40),
          factionId: null,
          color: king?.color || prev.color || '',
          secrets: 0,
          extra: 0,
          totalTime: prev.totalTime || 0,
          damageDealt: prev.damageDealt || 0,
          eliminated: false,
          eliminatedRound: null,
          breakthrough: false,
          techIds: [],
          startingTechIds: [],
          cards: [],
          playedCardIds: [],
          strategyPlayed: false,
          passed: false,
          secretHand: [],
          secretScored: [],
          secretDraft: null,
          secretCap: 3,
          fall: {
            kingId: seat.kingId || null,
            priority: seat.assign?.priority ?? null,
            homeTileId: seat.homeTileId ?? null,
            homeCardId: seat.assign?.homeId ?? null,
            fleetCardId: seat.assign?.fleetId ?? null,
            echo: seat.echo || null,
            slice: seat.slice ?? null,
          },
        };
      });
      const speaker = order[0];
      return {
        ...state,
        isGameActive: true,
        players,
        meta: {
          ...state.meta,
          module: 'twilight-fall',
          usePok,
          useTe,
          speakerId: speaker,
          tyrantId: null,
          isPoliticsActive: false,
          isAgendaPhasePending: false,
          roundNumber: 1,
          strategyPickHistory: [],
          roundTimes: [],
          combatTime: 0,
        },
        objectives: {
          ...state.objectives,
          ...decksForExpansions({ usePok, useTe }),
        },
        vpTrack: {
          custodiansPlayerId: null,
          mecatolControllerId: null,
          supportHolders: {},
        },
        secretObjectives: {
          deck: [],
          scored: [],
          dealStarted: false,
          draftPending: false,
          pendingReveals: {},
          overflows: {},
        },
        expedition: {
          slices: emptyExpeditionSlices(),
          completed: false,
          controllerId: null,
          placedById: null,
          awaitingControlPick: false,
        },
        startingTechDraft: { ...EMPTY_STARTING_TECH_DRAFT, responses: {} },
        blessing: emptyBlessing(),
        fallDraft: { ...draft, phase: 'table' },
      };
    }

    case 'SET_TYRANT': {
      const playerId = Number(action.playerId);
      if (!Number.isFinite(playerId)) return state;
      if (!state.players.some((player) => Number(player.id) === playerId && !player.eliminated)) {
        return state;
      }
      return withMeta(state, { tyrantId: playerId });
    }

    case 'PICK_BLESSING': {
      if (!isTwilightFall(state) || !state.blessing?.showModal) return state;
      if (state.blessing.awaitingTarget || state.blessing.awaitingPeek) return state;
      const nextBlessing = pickBlessingCard(state.blessing, action.cardId);
      if (nextBlessing === state.blessing) return state;
      return withBlessing(state, nextBlessing);
    }

    case 'SET_CENSURE_TARGET': {
      if (!isTwilightFall(state) || !state.blessing?.awaitingTarget) return state;
      const playerId = Number(action.playerId);
      if (!state.players.some((player) => Number(player.id) === playerId && !player.eliminated)) {
        return state;
      }
      const nextBlessing = assignCensureTarget(state.blessing, playerId);
      if (nextBlessing === state.blessing) return state;
      return withBlessing(state, nextBlessing);
    }

    case 'FINISH_FORETELL': {
      if (!isTwilightFall(state) || !state.blessing?.awaitingPeek) return state;
      return withBlessing(state, {
        awaitingPeek: false,
        showModal: false,
        revealShow: true,
        hand: [],
      });
    }

    case 'DISMISS_BLESSING_REVEAL': {
      if (!isTwilightFall(state) || !state.blessing?.revealShow) return state;
      const cleared = withBlessing(state, {
        revealShow: false,
        hand: [],
      });
      return startNewRound(withMeta(cleared, { isAgendaPhasePending: false }));
    }

    // --- Whole-document changes ---
    case 'LOAD_STATE':
      // Preserve active/lobby flag from the snapshot (do not force a started game).
      return normalizeGameState(action.state);

    case 'RESET_GAME':
      return createEmptyGameState();

    default:
      return state;
  }
}

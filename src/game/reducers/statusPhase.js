import {
  EMPTY_STATUS_CHECKS,
  EMPTY_OBJECTIVE_SCORING,
} from '../gameState';
import {
  patchPlayer,
  withBlessing,
  withMeta,
  withObjectives,
  withPolitics,
  withStatusPhase,
} from '../stateHelpers';
import { activePlayers } from '../selectors';
import { startNewRound } from './roundLifecycle';
import { buildShuffledAgendaDeck, drawIntoAgenda, emptyAgenda } from '../agendaDeck';
import { scoreSecret, unscoreSecret } from './secretObjectives';
import { secretCapOf } from '../secretDeck';
import { dealBlessingHand, recycleBlessingDiscard } from '../../twilightFall/blessings';
import { isTwilightFall } from '../../twilightFall/strategyCards';

export const STAGE_PUBLIC_MAX = 5;

/** Official (non-extra) public objectives for a stage. Host extras do not affect cadence. */
export function officialStageObjectives(active, stage) {
  const list = Array.isArray(active) ? active : [];
  return list.filter((o) => {
    if (o?.extra) return false;
    const isII = Number(o.stage) === 2;
    return stage === 2 ? isII : !isII;
  });
}

/** Stage I fills to 5 first, then Stage II (TI4 public objective cadence). */
function nextRevealStage(state) {
  const active = state.objectives?.active || [];
  const stage1 = officialStageObjectives(active, 1).length;
  const stage2 = officialStageObjectives(active, 2).length;
  if (stage1 < STAGE_PUBLIC_MAX) return 1;
  if (stage2 < STAGE_PUBLIC_MAX) return 2;
  return null;
}

/** Unrevealed public objectives in the order status will open them. */
export function upcomingPublicObjectives(state) {
  const active = state?.objectives?.active || [];
  const taken = new Set(active.map((objective) => objective?.id));
  const undrawn = (deck) => (Array.isArray(deck) ? deck : []).filter((objective) => objective && !taken.has(objective.id));
  const stage1Need = Math.max(0, STAGE_PUBLIC_MAX - officialStageObjectives(active, 1).length);
  const stage2Need = Math.max(0, STAGE_PUBLIC_MAX - officialStageObjectives(active, 2).length);
  return [
    ...undrawn(state?.objectives?.stage1Deck).slice(0, stage1Need),
    ...undrawn(state?.objectives?.stage2Deck).slice(0, stage2Need),
  ];
}

/** Draw the next undrawn card from the stage deck onto the board. */
function revealNextPublicObjective(state) {
  const stage = nextRevealStage(state);
  if (!stage) return { state, objective: null };

  const deckKey = stage === 2 ? 'stage2Deck' : 'stage1Deck';
  const active = state.objectives.active;
  const nextCard = (state.objectives[deckKey] || []).find(
    (o) => !active.some((a) => a.id === o.id),
  );
  if (!nextCard) return { state, objective: null };

  return {
    state: withObjectives(state, { active: [...active, { ...nextCard }] }),
    objective: nextCard,
  };
}

/**
 * Force-draw a stage I/II public objective (Incentive Program etc.).
 * Always `extra: true` — does not fill the normal 5-per-stage status cadence.
 */
export function drawStageObjectiveIgnoringCap(state, stage) {
  const stageNum = Number(stage) === 2 ? 2 : 1;
  const deckKey = stageNum === 2 ? 'stage2Deck' : 'stage1Deck';
  const active = state.objectives?.active || [];
  const nextCard = (state.objectives?.[deckKey] || []).find(
    (o) => !active.some((a) => a.id === o.id),
  );
  if (!nextCard) return { state, objective: null };

  const objective = { ...nextCard, extra: true };
  return {
    state: withObjectives(state, { active: [...active, objective] }),
    objective,
  };
}

function clearStatusReveal(state, patch = {}) {
  return withStatusPhase(state, {
    objectiveRevealed: false,
    revealShow: null,
    ...patch,
  });
}

function confirmStatusPhase(state) {
  const next = clearStatusReveal(state, {
    show: false,
    checks: { ...EMPTY_STATUS_CHECKS },
    scoring: { active: false, responses: {}, orderIds: [], currentIdx: 0 },
  });

  if (isTwilightFall(next)) {
    const recycled = recycleBlessingDiscard(next.blessing);
    const cleared = {
      ...recycled,
      showModal: false,
      revealShow: false,
      awaitingTarget: false,
      hand: [],
      chosenId: null,
    };
    const tyrantId = Number(next.meta?.tyrantId);
    const tyrantOk = Number.isFinite(tyrantId)
      && next.players.some((player) => Number(player.id) === tyrantId && !player.eliminated);
    if (!tyrantOk) return startNewRound(withBlessing(next, cleared));
    return withBlessing(
      withMeta(next, { isAgendaPhasePending: true }),
      dealBlessingHand(cleared),
    );
  }

  if (!next.meta.isPoliticsActive) return startNewRound(next);

  const oneVoteLaw = !!next.politics?.oneVoteLaw;
  const step = oneVoteLaw ? 'VOTE' : 'SETUP';
  const activeLaws = Array.isArray(next.politics?.activeLaws) ? next.politics.activeLaws : [];
  const inPlay = new Set(activeLaws.map((l) => String(l.id)));

  // Keep Politics peek order + prior discards. Never wipe the deck each status confirm
  // (that made peeked placements disappear and reshuffled resolved agendas back in).
  let deck = Array.isArray(next.politics?.agendaDeck)
    ? next.politics.agendaDeck.filter((id) => !inPlay.has(String(id)))
    : [];
  let discard = Array.isArray(next.politics?.agendaDiscard)
    ? next.politics.agendaDiscard.filter((id) => !inPlay.has(String(id)))
    : [];

  if (deck.length === 0 && discard.length === 0) {
    deck = buildShuffledAgendaDeck(!!next.meta?.usePok).filter(
      (id) => !inPlay.has(String(id)),
    );
  }

  let agendas = [emptyAgenda()];
  if (step === 'VOTE') {
    const drawn = drawIntoAgenda(emptyAgenda(), deck, discard, { state: next });
    agendas = [drawn.agenda];
    deck = drawn.agendaDeck;
    discard = drawn.agendaDiscard;
  }
  return withPolitics(withMeta(next, { isAgendaPhasePending: true }), {
    showModal: true,
    step,
    agendas,
    currentAgendaIndex: 0,
    influenceLocked: {},
    voteReversed: false,
    agendaDeck: deck,
    agendaDiscard: discard,
    // Preserve lasting laws across agenda phases.
    activeLaws,
  });
}

function scoringOf(state) {
  return state.statusPhase?.scoring || EMPTY_OBJECTIVE_SCORING;
}

function withScoring(state, scoringPatch) {
  const scoring = { ...scoringOf(state), ...scoringPatch };
  return withStatusPhase(state, { scoring });
}

function patchScoringResponse(state, playerId, patch) {
  const scoring = scoringOf(state);
  const prev = scoring.responses[playerId];
  if (!prev) return state;
  return withScoring(state, {
    responses: {
      ...scoring.responses,
      [playerId]: { ...prev, ...patch },
    },
  });
}

function allScoringResolved(responses) {
  const list = Object.values(responses);
  return list.length > 0 && list.every(r => r.status === 'done' || r.status === 'passed');
}

function currentScoringPlayerId(scoring) {
  if (!scoring?.active) return null;
  const ids = scoring.orderIds || [];
  return ids[scoring.currentIdx] ?? null;
}

function isScoringTurn(scoring, playerId) {
  const currentId = currentScoringPlayerId(scoring);
  if (currentId == null || playerId == null) return false;
  return String(currentId) === String(playerId);
}

function finishScoringIfComplete(state) {
  const scoring = scoringOf(state);
  if (!scoring.active || !allScoringResolved(scoring.responses)) return state;
  return withStatusPhase(state, {
    show: true,
    scoring: { ...scoring, active: false },
    checks: { ...state.statusPhase.checks, scoreObjectives: true },
  });
}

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

/** After a player resolves, advance to the next pending seat in initiative order. */
function advanceScoringTurn(state) {
  const scoring = scoringOf(state);
  if (allScoringResolved(scoring.responses)) {
    return finishScoringIfComplete(state);
  }
  const nextIdx = (scoring.orderIds || []).findIndex(
    id => scoring.responses[id]?.status === 'pending',
  );
  if (nextIdx < 0) return finishScoringIfComplete(state);
  return withScoring(state, { currentIdx: nextIdx });
}

function scoringOrderIds(state) {
  const active = activePlayers(state);
  const activeIds = new Set(active.map(p => p.id));
  const fromRound = (state.round.turnOrderIds || []).filter(id => activeIds.has(id));
  if (fromRound.length > 0) return fromRound;
  return sortedForTurnOrder(active).map(p => p.id);
}

function startObjectiveScoring(state) {
  if (!state.statusPhase?.show) return state;
  if (state.statusPhase.checks.scoreObjectives) return state;
  if (scoringOf(state).active) return state;

  const orderIds = scoringOrderIds(state);
  const responses = {};
  orderIds.forEach(id => {
    responses[id] = { status: 'pending', publicId: null, secret: false };
  });
  // Include any active player missing from order (safety).
  activePlayers(state).forEach(p => {
    if (!responses[p.id]) {
      responses[p.id] = { status: 'pending', publicId: null, secret: false };
      orderIds.push(p.id);
    }
  });

  if (Object.keys(responses).length === 0) {
    return withStatusPhase(state, {
      scoring: { active: false, responses: {}, orderIds: [], currentIdx: 0 },
      checks: { ...state.statusPhase.checks, scoreObjectives: true },
    });
  }
  return withScoring(state, { active: true, responses, orderIds, currentIdx: 0 });
}

function undoWindowScores(state, playerId, response) {
  let next = state;
  if (response.publicId) {
    const key = `${playerId}_${response.publicId}`;
    next = withObjectives(next, {
      completions: { ...next.objectives.completions, [key]: false },
    });
  }
  if (response.secret) {
    if (response.secretId) {
      next = unscoreSecret(next, playerId);
    } else {
      next = patchPlayer(next, playerId, player => ({
        secrets: Math.min(4, Math.max(0, player.secrets - 1)),
      }));
    }
  }
  return next;
}

function selectScoringPublic(state, playerId, objectiveId) {
  const scoring = scoringOf(state);
  if (!scoring.active || !isScoringTurn(scoring, playerId)) return state;
  const response = scoring.responses[playerId];
  if (!response || response.status !== 'pending') return state;
  if (!state.objectives.active.some(o => o.id === objectiveId)) return state;

  const key = `${playerId}_${objectiveId}`;
  const alreadyOwned = !!state.objectives.completions[key] && response.publicId !== objectiveId;
  if (alreadyOwned) return state;

  let completions = { ...state.objectives.completions };
  let publicId = response.publicId;

  if (publicId === objectiveId) {
    completions[key] = false;
    publicId = null;
  } else {
    if (publicId) {
      completions[`${playerId}_${publicId}`] = false;
    }
    completions[key] = true;
    publicId = objectiveId;
  }

  return patchScoringResponse(
    withObjectives(state, { completions }),
    playerId,
    { publicId },
  );
}

function toggleScoringSecret(state, playerId, cardId = null) {
  const scoring = scoringOf(state);
  if (!scoring.active || !isScoringTurn(scoring, playerId)) return state;
  const response = scoring.responses[playerId];
  if (!response || response.status !== 'pending') return state;

  const player = state.players.find(p => p.id === playerId);
  if (!player) return state;

  if (response.secret) {
    if (response.secretId && cardId && cardId !== response.secretId) {
      const cleared = unscoreSecret(state, playerId);
      return scoreSecret(cleared, playerId, cardId, { scoringWindow: true });
    }
    if (response.secretId) return unscoreSecret(state, playerId);
    return patchScoringResponse(
      patchPlayer(state, playerId, p => ({
        secrets: Math.min(4, Math.max(0, p.secrets - 1)),
      })),
      playerId,
      { secret: false, secretId: null },
    );
  }

  const hand = Array.isArray(player.secretHand) ? player.secretHand : [];
  if (hand.length > 0) {
    const pick = cardId && hand.includes(cardId) ? cardId : hand[0];
    return scoreSecret(state, playerId, pick, { scoringWindow: true });
  }

  // Legacy: no hand cards — boolean VP toggle within secretCap.
  const cap = Math.min(3, secretCapOf(player));
  if (player.secrets >= cap) return state;
  return patchScoringResponse(
    patchPlayer(state, playerId, p => ({
      secrets: Math.min(cap, p.secrets + 1),
    })),
    playerId,
    { secret: true, secretId: null },
  );
}

function confirmObjectiveScoring(state, playerId) {
  const scoring = scoringOf(state);
  if (!scoring.active || !isScoringTurn(scoring, playerId)) return state;
  const response = scoring.responses[playerId];
  if (!response || response.status !== 'pending') return state;
  return advanceScoringTurn(patchScoringResponse(state, playerId, { status: 'done' }));
}

function passObjectiveScoring(state, playerId) {
  const scoring = scoringOf(state);
  if (!scoring.active || !isScoringTurn(scoring, playerId)) return state;
  const response = scoring.responses[playerId];
  if (!response || response.status !== 'pending') return state;

  const cleared = undoWindowScores(state, playerId, response);
  return advanceScoringTurn(
    patchScoringResponse(cleared, playerId, {
      status: 'passed',
      publicId: null,
      secret: false,
      secretId: null,
    }),
  );
}

const STATUS_ACTIONS = new Set([
  'TOGGLE_STATUS_CHECK',
  'START_OBJECTIVE_SCORING',
  'SELECT_SCORING_PUBLIC',
  'TOGGLE_SCORING_SECRET',
  'CONFIRM_OBJECTIVE_SCORING',
  'PASS_OBJECTIVE_SCORING',
  'SET_STATUS_PHASE_VISIBLE',
  'CONFIRM_STATUS_PHASE',
]);

export function reduceStatusPhase(state, action) {
  if (!STATUS_ACTIONS.has(action.type)) return null;

  switch (action.type) {
    case 'TOGGLE_STATUS_CHECK': {
      // scoreObjectives is controlled by the scoring window, not the checklist click.
      if (action.key === 'scoreObjectives') return state;
      if (!Object.prototype.hasOwnProperty.call(EMPTY_STATUS_CHECKS, action.key)) return state;

      const turningOn = !state.statusPhase.checks[action.key];
      let next = withStatusPhase(state, {
        checks: { ...state.statusPhase.checks, [action.key]: turningOn },
      });

      // Checking «Раскрытие новой цели» draws Stage I (to 5), then Stage II.
      // Only once per status phase — uncheck/recheck must not draw again.
      if (action.key === 'revealObjective' && turningOn && !state.statusPhase.objectiveRevealed) {
        const revealed = revealNextPublicObjective(next);
        next = withStatusPhase(revealed.state, {
          objectiveRevealed: true,
          revealShow: {
            objectiveId: revealed.objective?.id ?? null,
            at: Number.isFinite(action.at) ? action.at : Date.now(),
          },
        });
      }

      return next;
    }

    case 'START_OBJECTIVE_SCORING':
      return startObjectiveScoring(state);

    case 'SELECT_SCORING_PUBLIC':
      return selectScoringPublic(state, action.playerId, action.objectiveId);

    case 'TOGGLE_SCORING_SECRET':
      return toggleScoringSecret(state, action.playerId, action.cardId ?? null);

    case 'CONFIRM_OBJECTIVE_SCORING':
      return confirmObjectiveScoring(state, action.playerId);

    case 'PASS_OBJECTIVE_SCORING':
      return passObjectiveScoring(state, action.playerId);

    case 'SET_STATUS_PHASE_VISIBLE':
      return withStatusPhase(state, { show: !!action.visible });

    case 'CONFIRM_STATUS_PHASE':
      return confirmStatusPhase(state);

    default:
      return null;
  }
}

import { describe, expect, it } from 'vitest';
import { gameReducer } from '../game/gameReducer.js';
import { normalizeGameState } from '../game/gameState.js';
import {
  createFallPartyState,
  currentFallActor,
  pickFallKing,
  pickFallSlice,
  skipFallCards,
} from './draft.js';
import {
  assignCensureTarget,
  blessingById,
  CENSURE_BLESSING_ID,
  dealBlessingHand,
  FORETELL_BLESSING_ID,
  pickBlessingCard,
} from './blessings.js';
import { upcomingPublicObjectives } from '../game/reducers/statusPhase.js';
import { FALL_STRATEGY_CARDS, strategyCardsFor } from './strategyCards.js';

function dispatch(state, action) {
  return gameReducer(state, action);
}

function walkToMap(state) {
  let next = skipFallCards(state.fallDraft);
  state = { ...state, fallDraft: next };
  let guard = 0;
  while (state.fallDraft.phase === 'slices' && guard < 20) {
    guard += 1;
    const draft = state.fallDraft;
    const actor = currentFallActor(draft);
    const free = draft.slicePool.findIndex((_, index) => (
      !Object.values(draft.players).some((seat) => seat.slice === index)
    ));
    next = pickFallSlice(draft, actor, free);
    state = { ...state, fallDraft: next };
  }
  guard = 0;
  while (state.fallDraft.phase === 'kings' && guard < 20) {
    guard += 1;
    const draft = state.fallDraft;
    const actor = currentFallActor(draft);
    const taken = new Set(
      Object.values(draft.players).map((seat) => seat.kingId).filter(Boolean),
    );
    const pool = draft.kingPool?.length
      ? draft.kingPool
      : ['ruby', 'aur', 'avarice', 'lakoe', 'saint', 'viroset', 'janovet', 'lurch'];
    const kingId = pool.find((id) => !taken.has(id));
    next = pickFallKing(draft, actor, kingId);
    state = { ...state, fallDraft: next };
  }
  return state;
}

describe('FALL_TO_TABLE', () => {
  it('starts the active game with king colors, speaker, and seat order', () => {
    let state = normalizeGameState(createFallPartyState(3, {
      seed: 42,
      names: ['Аня', 'Борис', 'Вера'],
    }));
    state = walkToMap(state);
    expect(state.fallDraft.phase).toBe('map');

    const next = dispatch(state, { type: 'FALL_TO_TABLE' });
    expect(next.isGameActive).toBe(true);
    expect(next.fallDraft.phase).toBe('table');
    expect(next.meta.module).toBe('twilight-fall');
    expect(next.meta.tyrantId).toBe(null);
    expect(next.meta.speakerId).toBe(Number(next.fallDraft.seatOrder[0]));
    expect(next.players.map((p) => p.id)).toEqual(next.fallDraft.seatOrder.map(Number));
    expect(next.players.every((p) => !!p.color && !!p.fall?.kingId)).toBe(true);
    expect(next.players.every((p) => p.factionId == null)).toBe(true);
    expect(strategyCardsFor(next)).toEqual(FALL_STRATEGY_CARDS);
  });
});

describe('blessing skeleton', () => {
  it('deals 3 cards and returns them to the deck after pick', () => {
    const dealt = dealBlessingHand(undefined, () => 0.2);
    expect(dealt.showModal).toBe(true);
    expect(dealt.hand).toHaveLength(3);
    const plainId = dealt.hand.find((id) => id !== 5) ?? dealt.hand[0];
    const picked = pickBlessingCard(dealt, plainId, () => 0.2);
    expect(picked.showModal).toBe(false);
    expect(picked.revealShow).toBe(true);
    expect(picked.chosenId).toBe(plainId);
    expect(picked.hand).toEqual([]);
    expect(picked.deck).toHaveLength(10);
    expect(picked.discard).toEqual([]);
  });

  it('holds Censure until the tyrant names a player, then clears it at the next status', () => {
    const dealt = {
      showModal: true,
      revealShow: false,
      awaitingTarget: false,
      censurePlayerId: null,
      deck: [3, 4, 6, 7, 8, 9, 10],
      discard: [],
      hand: [5, 1, 2],
      chosenId: null,
    };
    const picked = pickBlessingCard(dealt, 5, () => 0.2);
    expect(picked.awaitingTarget).toBe(true);
    expect(picked.revealShow).toBe(false);
    expect(picked.discard).toEqual([5]);

    const named = assignCensureTarget(picked, 2);
    expect(named.censurePlayerId).toBe(2);
    expect(named.revealShow).toBe(true);
    expect(named.awaitingTarget).toBe(false);

    let state = normalizeGameState(createFallPartyState(3, { seed: 7 }));
    state = walkToMap(state);
    state = dispatch(state, { type: 'FALL_TO_TABLE' });
    state = {
      ...state,
      blessing: named,
      statusPhase: { ...state.statusPhase, show: true },
      meta: { ...state.meta, roundNumber: 1, tyrantId: null },
    };
    const ended = dispatch(state, { type: 'CONFIRM_STATUS_PHASE' });
    expect(ended.blessing.censurePlayerId).toBe(null);
    expect(ended.blessing.discard).toEqual([]);
    expect(ended.blessing.deck).toHaveLength(10);
  });

  it('skips blessing without tyrant and opens it with tyrant after status', () => {
    let state = normalizeGameState(createFallPartyState(3, { seed: 7 }));
    state = walkToMap(state);
    state = dispatch(state, { type: 'FALL_TO_TABLE' });
    state = {
      ...state,
      statusPhase: {
        ...state.statusPhase,
        show: true,
      },
    };
    const skipped = dispatch(state, { type: 'CONFIRM_STATUS_PHASE' });
    expect(skipped.blessing?.showModal).toBe(false);
    expect(skipped.meta.roundNumber).toBe(2);

    state = dispatch(state, { type: 'SET_TYRANT', playerId: state.players[1].id });
    state = {
      ...state,
      statusPhase: {
        ...state.statusPhase,
        show: true,
      },
      meta: { ...state.meta, roundNumber: 1 },
    };
    const opened = dispatch(state, { type: 'CONFIRM_STATUS_PHASE' });
    expect(opened.blessing.showModal).toBe(true);
    expect(opened.blessing.hand).toHaveLength(3);

    // Avoid lasting/peek cards — those keep showModal for a follow-up step.
    const plainId = opened.blessing.hand.find((id) => (
      id !== CENSURE_BLESSING_ID
      && id !== FORETELL_BLESSING_ID
      && !blessingById(id)?.lasting
    ));
    expect(plainId).toBeTruthy();
    const picked = dispatch(opened, { type: 'PICK_BLESSING', cardId: plainId });
    expect(picked.blessing.showModal).toBe(false);
    expect(picked.blessing.revealShow).toBe(true);
    expect(picked.meta.roundNumber).toBe(1);

    const finished = dispatch(picked, { type: 'DISMISS_BLESSING_REVEAL' });
    expect(finished.blessing.revealShow).toBe(false);
    expect(finished.meta.roundNumber).toBe(2);
  });

  it('DEV_FORCE_CENSURE deals Порицание to the tyrant', () => {
    let state = normalizeGameState(createFallPartyState(3, { seed: 7 }));
    state = walkToMap(state);
    state = dispatch(state, { type: 'FALL_TO_TABLE' });
    expect(dispatch(state, { type: 'DEV_FORCE_CENSURE' })).toBe(state);

    state = dispatch(state, { type: 'SET_TYRANT', playerId: state.players[0].id });
    state = dispatch(state, { type: 'DEV_FORCE_CENSURE' });
    expect(state.blessing.showModal).toBe(true);
    expect(state.blessing.hand).toContain(5);
    expect(state.blessing.hand).toHaveLength(3);
  });

  it('Предсказать shows the reveal queue privately, then the edict', () => {
    let state = normalizeGameState(createFallPartyState(3, { seed: 7 }));
    state = walkToMap(state);
    state = dispatch(state, { type: 'FALL_TO_TABLE' });
    state = dispatch(state, { type: 'SET_TYRANT', playerId: state.players[0].id });
    const stage1 = state.objectives.stage1Deck.slice(0, 2);
    state = {
      ...state,
      objectives: {
        ...state.objectives,
        active: stage1.map((card) => ({ ...card })),
        stage1Deck: state.objectives.stage1Deck.slice(2),
      },
    };
    const upcoming = upcomingPublicObjectives(state);
    expect(upcoming.map((card) => card.id)).toEqual([
      ...state.objectives.stage1Deck.slice(0, 3).map((card) => card.id),
      ...state.objectives.stage2Deck.slice(0, 5).map((card) => card.id),
    ]);
    expect(upcoming.slice(0, 3).every((card) => Number(card.stage) !== 2)).toBe(true);
    expect(upcoming.slice(3).every((card) => Number(card.stage) === 2)).toBe(true);

    state = dispatch(state, { type: 'DEV_FORCE_FORETELL' });
    const peeked = dispatch(state, { type: 'PICK_BLESSING', cardId: 8 });
    expect(peeked.blessing.awaitingPeek).toBe(true);
    expect(peeked.blessing.revealShow).toBe(false);
    expect(peeked.blessing.showModal).toBe(true);
    expect(peeked.objectives.active).toEqual(state.objectives.active);

    const finished = dispatch(peeked, { type: 'FINISH_FORETELL' });
    expect(finished.blessing.awaitingPeek).toBe(false);
    expect(finished.blessing.revealShow).toBe(true);
    expect(finished.blessing.chosenId).toBe(8);
    expect(finished.objectives.active).toEqual(state.objectives.active);
    expect(finished.objectives.stage1Deck.map((card) => card.id)).toEqual(
      state.objectives.stage1Deck.map((card) => card.id),
    );
  });

  it('DEV_FORCE_FORETELL deals Предсказать to the tyrant', () => {
    let state = normalizeGameState(createFallPartyState(3, { seed: 7 }));
    state = walkToMap(state);
    state = dispatch(state, { type: 'FALL_TO_TABLE' });
    state = dispatch(state, { type: 'SET_TYRANT', playerId: state.players[0].id });
    state = dispatch(state, { type: 'DEV_FORCE_FORETELL' });
    expect(state.blessing.showModal).toBe(true);
    expect(state.blessing.hand).toContain(8);
    expect(state.blessing.hand).toHaveLength(3);
  });
});

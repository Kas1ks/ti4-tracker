import { describe, expect, it } from 'vitest';
import { assembleDraftMap } from '../milty/assembleMap.js';
import { allTiles } from '../milty/tiles.js';
import { ROLES } from '../sync/permissions.js';
import { allFallCardIds, fallCardById } from './cards.js';
import {
  assignFallCards,
  createFallDraft,
  createFallPartyState,
  currentFallActor,
  fallMapDraft,
  keepFallCard,
  kingTurnOrder,
  pickFallKing,
  pickFallSlice,
  setFallSlot,
  skipFallCards,
} from './draft.js';
import { allKings } from './kings.js';
import { redactFallDraft } from './redact.js';

const seats = (n = 3) => Array.from({ length: n }, (_, i) => ({
  id: i + 1,
  name: `Игрок ${i + 1}`,
}));

function finishPass(draft) {
  let next = draft;
  while (next.phase === 'pass') {
    for (const id of next.playerOrder) {
      const cardId = next.players[id].hand[0];
      next = keepFallCard(next, id, cardId);
    }
  }
  return next;
}

function finishAssign(draft) {
  let next = draft;
  for (const id of next.playerOrder) {
    const [priorityId, homeId, fleetId] = next.players[id].kept;
    next = assignFallCards(next, id, { priorityId, homeId, fleetId });
  }
  return next;
}

describe('twilight fall cards', () => {
  it('has 30 reference cards with a unique priority', () => {
    const ids = allFallCardIds();
    expect(ids).toHaveLength(30);
    const numbers = ids.map((id) => fallCardById(id).priority);
    expect(new Set(numbers).size).toBe(30);
    expect(fallCardById('sol').priority).toBe(3);
    expect(fallCardById('sol').homeTileId).toBe('1');
    expect(fallCardById('sol').boardTileId).toBeNull();
    expect(fallCardById('creuss').homeTileId).toBe('51');
    expect(fallCardById('creuss').boardTileId).toBe('17');
    expect(fallCardById('creuss').home.label).toMatch(/Creuss/);
    expect(fallCardById('crimson_rebellion').homeTileId).toBe('118');
    expect(fallCardById('crimson_rebellion').boardTileId).toBe('94');
    expect(fallCardById('crimson_rebellion').home.label).toMatch(/Ahk Creuxx/);
    expect(fallCardById('sol').startingUnits.join(' ')).toMatch(/транспортник/);
    expect(allKings()).toHaveLength(8);
  });
});

describe('twilight fall draft', () => {
  it('uses typed seat names and falls back when a name is blank', () => {
    const state = createFallPartyState(4, { names: ['  Аня ', '', 'Борис'] });
    expect(state.players.map((p) => p.name)).toEqual(['Аня', 'Игрок 2', 'Борис', 'Игрок 4']);
    expect(state.fallDraft.players['1'].name).toBe('Аня');
    expect(state.fallDraft.players['4'].name).toBe('Игрок 4');
  });
  it('deals 3 distinct cards and passes the rest clockwise', () => {
    const draft = createFallDraft({ players: seats(3), seed: 7 });
    const dealt = draft.playerOrder.flatMap((id) => draft.players[id].hand);
    expect(dealt).toHaveLength(9);
    expect(new Set(dealt).size).toBe(9);

    const kept = Object.fromEntries(draft.playerOrder.map((id) => [id, draft.players[id].hand[0]]));
    const passedFromFirst = draft.players['1'].hand.slice(1);
    let next = draft;
    for (const id of draft.playerOrder) next = keepFallCard(next, id, kept[id]);

    expect(next.round).toBe(2);
    expect(next.players['1'].kept).toEqual([kept['1']]);
    expect(next.players['2'].hand).toEqual(passedFromFirst);
    expect(next.players['1'].hand).not.toContain(kept['1']);
  });

  it('keeps the last card and skips the third confirmation', () => {
    let draft = createFallDraft({ players: seats(3), seed: 4 });
    const keepFirst = (current) => {
      let next = current;
      for (const id of next.playerOrder) {
        next = keepFallCard(next, id, next.players[id].hand[0]);
      }
      return next;
    };
    draft = keepFirst(draft);
    expect(draft.phase).toBe('pass');
    expect(draft.round).toBe(2);
    const pending = Object.fromEntries(
      draft.playerOrder.map((id) => [id, [...draft.players[id].hand]]),
    );
    draft = keepFirst(draft);
    expect(draft.phase).toBe('assign');
    expect(draft.round).toBe(3);
    for (const id of draft.playerOrder) {
      expect(draft.players[id].hand).toEqual([]);
      expect(draft.players[id].kept).toHaveLength(3);
      expect(draft.players[id].kept.slice(-2)).toEqual(pending[id]);
    }
  });

  it('skips the card pass and assignment for a test', () => {
    const draft = skipFallCards(createFallDraft({ players: seats(4), seed: 11 }));
    expect(draft.phase).toBe('slices');
    expect(draft.seatOrder).toHaveLength(4);
    for (const id of draft.playerOrder) {
      expect(draft.players[id].kept).toHaveLength(3);
      expect(draft.players[id].assign?.priority).toBeGreaterThan(0);
      expect(draft.players[id].homeTileId).toBeTruthy();
    }
    expect(skipFallCards(draft)).toBe(draft);
    const catalog = allTiles();
    const teTiles = draft.slicePool
      .flatMap((slice) => slice.tileIds)
      .filter((id) => catalog[String(id)]?.edition === 'TE');
    expect(teTiles.length).toBeGreaterThan(0);
  });

  it('keeps the chosen number of slices and kings', () => {
    const draft = createFallDraft({
      players: seats(4),
      seed: 11,
      sliceCount: 5,
      kingCount: 5,
    });
    expect(draft.sliceCount).toBe(5);
    expect(draft.kingPool).toHaveLength(5);
    let ready = skipFallCards(draft);
    expect(ready.slicePool).toHaveLength(5);
    expect(ready.kingPool).toEqual(draft.kingPool);
    while (ready.phase === 'slices') {
      const actor = currentFallActor(ready);
      const free = ready.slicePool.findIndex((_, index) => (
        !Object.values(ready.players).some((seat) => seat.slice === index)
      ));
      ready = pickFallSlice(ready, actor, free);
    }
    expect(ready.phase).toBe('kings');
    const outsider = allKings().find((king) => !draft.kingPool.includes(king.id));
    expect(pickFallKing(ready, currentFallActor(ready), outsider.id)).toBe(ready);
  });

  it('ends the pass with 3 cards, then orders slices and kings by priority', () => {
    let draft = finishAssign(finishPass(createFallDraft({ players: seats(4), seed: 11 })));
    expect(draft.phase).toBe('slices');
    expect(draft.slicePool.length).toBeGreaterThanOrEqual(4);

    const priorities = draft.seatOrder.map((id) => draft.players[id].assign.priority);
    expect([...priorities].sort((a, b) => a - b)).toEqual(priorities);
    expect(kingTurnOrder(draft)).toEqual([...draft.seatOrder].reverse());

    while (draft.phase === 'slices') {
      const actor = currentFallActor(draft);
      const free = draft.slicePool.findIndex((_, index) => (
        !Object.values(draft.players).some((seat) => seat.slice === index)
      ));
      draft = pickFallSlice(draft, actor, free);
    }
    expect(draft.phase).toBe('kings');

    const kings = allKings();
    while (draft.phase === 'kings') {
      const actor = currentFallActor(draft);
      const taken = new Set(Object.values(draft.players).map((seat) => seat.kingId));
      const king = kings.find((item) => !taken.has(item.id));
      draft = pickFallKing(draft, actor, king.id);
    }
    expect(draft.phase).toBe('map');

    const map = fallMapDraft(draft);
    const assembled = assembleDraftMap(map);
    const speaker = draft.seatOrder[0];
    const home = assembled.cells.find((cell) => cell.kind === 'home' && cell.seatIndex === 0);
    expect(String(home.tileId)).toBe(String(draft.players[speaker].homeTileId));
    expect(assembled.cells.some((cell) => cell.kind === 'slice')).toBe(true);
  });

  it('replaces a Keleres home with an undealt faction system', () => {
    const rest = allFallCardIds().filter((id) => !['keleres', 'sol', 'yin', 'hacan', 'letnev', 'mentak', 'muaat', 'xxcha', 'saar'].includes(id));
    const cardOrder = ['keleres', 'sol', 'yin', 'hacan', 'letnev', 'mentak', 'muaat', 'xxcha', 'saar', ...rest];
    let draft = finishPass(createFallDraft({
      players: seats(3),
      seed: 3,
      cardOrder,
    }));
    expect(draft.players['1'].kept).toContain('keleres');
    const others = draft.players['1'].kept.filter((id) => id !== 'keleres');
    draft = assignFallCards(draft, '1', {
      priorityId: others[0],
      homeId: 'keleres',
      fleetId: others[1],
    });
    draft = assignFallCards(draft, '2', {
      priorityId: draft.players['2'].kept[0],
      homeId: draft.players['2'].kept[1],
      fleetId: draft.players['2'].kept[2],
    });
    draft = assignFallCards(draft, '3', {
      priorityId: draft.players['3'].kept[0],
      homeId: draft.players['3'].kept[1],
      fleetId: draft.players['3'].kept[2],
    });
    expect(draft.phase).toBe('slices');
    expect(draft.players['1'].homeTileId).toBeTruthy();
    expect(draft.players['1'].homeTileId).not.toBe('0');
    expect(draft.players['1'].homeSourceId).not.toBe('keleres');
    expect(draft.undealt).not.toContain(draft.players['1'].homeSourceId);
  });

  it('puts the gate on the map when Creuss or Crimson home is drafted', () => {
    const others = allFallCardIds().filter((id) => id !== 'creuss' && id !== 'crimson_rebellion');
    const cardOrder = [
      others[0],
      'crimson_rebellion',
      others[1],
      others[2],
      others[3],
      others[4],
      others[5],
      'creuss',
      others[6],
      ...others.slice(7),
    ];
    const draft = finishAssign(finishPass(createFallDraft({
      players: seats(3),
      seed: 2,
      cardOrder,
    })));
    expect(draft.players['1'].assign.homeId).toBe('creuss');
    expect(draft.players['1'].homeTileId).toBe('17');
    expect(draft.players['2'].assign.homeId).toBe('crimson_rebellion');
    expect(draft.players['2'].homeTileId).toBe('94');

    const assembled = assembleDraftMap(fallMapDraft(draft));
    const tileFor = (name) => assembled.cells.find((cell) => cell.kind === 'home' && cell.playerName === name);
    expect(String(tileFor('Игрок 1').tileId)).toBe('17');
    expect(String(tileFor('Игрок 2').tileId)).toBe('94');
  });

  it('stores a slot pin for the host and hides it from the other seats', () => {
    let draft = finishPass(createFallDraft({ players: seats(3), seed: 5 }));
    const cardId = draft.players['1'].kept[0];
    draft = setFallSlot(draft, 1, 'homeId', cardId);
    expect(draft.players['1'].pending.homeId).toBe(cardId);
    draft = setFallSlot(draft, '1', 'priorityId', cardId);
    expect(draft.players['1'].pending.priorityId).toBe(cardId);
    expect(draft.players['1'].pending.homeId).toBe('');
    draft = setFallSlot(draft, '1', 'priorityId', '');
    expect(draft.players['1'].pending).toBeNull();

    draft = setFallSlot(draft, '1', 'homeId', cardId);
    const hidden = redactFallDraft(draft, { role: ROLES.PLAYER, seatPlayerId: 2 });
    expect(hidden.players['1'].pending).toBeNull();
    expect(hidden.players['1'].kept).toEqual([]);
    expect(redactFallDraft(draft, { role: ROLES.ADMIN }).players['1'].pending.homeId).toBe(cardId);
  });

  it('hides another seat\'s hand until the cards are assigned', () => {
    const draft = createFallDraft({ players: seats(3), seed: 5 });
    const hidden = redactFallDraft(draft, { role: ROLES.PLAYER, seatPlayerId: 2 });
    expect(hidden.players['1'].hand).toEqual([]);
    expect(hidden.players['1'].handCount).toBe(3);
    expect(hidden.players['2'].hand).toHaveLength(3);
    expect(redactFallDraft(draft, { role: ROLES.ADMIN })).toBe(draft);
  });
});

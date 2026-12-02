import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { TwilightFallDraftPage } from '../components/TwilightFallDraftPage.jsx';
import { ROLES } from '../sync/permissions.js';
import { fallCardById } from './cards.js';
import { assignFallCards, createFallPartyState, keepFallCard, pickFallSlice, setFallSlot } from './draft.js';
import { redactFallDraft } from './redact.js';

const state = createFallPartyState(6, {
  names: ['Аня', 'Борис', 'Вера', 'Глеб', 'Дана', 'Егор'],
  seed: 3,
});

function render(role, seatPlayerId, roomId = null) {
  return renderToStaticMarkup(createElement(TwilightFallDraftPage, {
    draft: state.fallDraft,
    role,
    seatPlayerId,
    roomId,
    dispatch: () => {},
    onLeave: () => {},
  }));
}

describe('twilight fall card screen', () => {
  it('gives the host a separate block for every seat', () => {
    const html = render(ROLES.ADMIN, null);
    expect(html.match(/class="tf-seat(?: |")/g)).toHaveLength(6);
    expect(html.match(/class="tf-card(?: |")/g)).toHaveLength(18);
    expect(html.match(/is-sealed/g)).toHaveLength(6);
    expect(html).toContain('Карты скрыты');
    for (const name of ['Аня', 'Борис', 'Вера', 'Глеб', 'Дана', 'Егор']) {
      expect(html).toContain(name);
    }
  });

  it('shows the kept card, the home tile, and fleet counts', () => {
    const cardId = state.fallDraft.players['1'].hand[0];
    const card = fallCardById(cardId);
    const draft = keepFallCard(state.fallDraft, '1', cardId);
    const host = renderToStaticMarkup(createElement(TwilightFallDraftPage, {
      draft,
      role: ROLES.ADMIN,
      dispatch: () => {},
      onLeave: () => {},
    }));
    expect(host).toContain('Оставил');
    expect(host).toContain(card.name);
    expect(host).toContain(`×`);
    expect(host).toContain('/figurines/orange/');
    if (card.home?.tileId) expect(host).toContain(`ST_${card.home.tileId}.png`);
    const player = renderToStaticMarkup(createElement(TwilightFallDraftPage, {
      draft,
      role: ROLES.PLAYER,
      seatPlayerId: 2,
      dispatch: () => {},
      onLeave: () => {},
    }));
    expect(player).not.toContain('Оставил');
    expect(player).not.toContain('Аня');
  });

  it('gives only the host an undo button', () => {
    const host = renderToStaticMarkup(createElement(TwilightFallDraftPage, {
      draft: state.fallDraft,
      role: ROLES.ADMIN,
      canUndo: true,
      dispatch: () => {},
      onLeave: () => {},
    }));
    expect(host).toContain('Undo');
    expect(host).not.toContain('disabled');
    const waiting = renderToStaticMarkup(createElement(TwilightFallDraftPage, {
      draft: state.fallDraft,
      role: ROLES.ADMIN,
      canUndo: false,
      dispatch: () => {},
      onLeave: () => {},
    }));
    expect(waiting).toContain('disabled');
    const player = renderToStaticMarkup(createElement(TwilightFallDraftPage, {
      draft: state.fallDraft,
      role: ROLES.PLAYER,
      seatPlayerId: 2,
      canUndo: true,
      dispatch: () => {},
      onLeave: () => {},
    }));
    expect(player).not.toContain('Undo');
    expect(host).toContain('Пропустить карты');
    expect(player).not.toContain('Пропустить карты');
  });

  it('shows the room code only on the host screen', () => {
    const host = render(ROLES.ADMIN, null, 'bftg7p');
    expect(host).toContain('Код комнаты');
    expect(host).toContain('BFTG7P');
    const player = render(ROLES.PLAYER, 2, 'bftg7p');
    expect(player).not.toContain('BFTG7P');
    expect(player).not.toContain('Код комнаты');
  });

  it('keeps the drafted cards and puts the value buttons under them', () => {
    let draft = state.fallDraft;
    const guard = draft.playerOrder.length * 6;
    for (let step = 0; draft.phase === 'pass' && step < guard; step += 1) {
      const id = draft.playerOrder.find((seatId) => !draft.picks[seatId]);
      draft = keepFallCard(draft, id, draft.players[id].hand[0]);
    }
    expect(draft.phase).toBe('assign');
    const html = renderToStaticMarkup(createElement(TwilightFallDraftPage, {
      draft,
      role: ROLES.PLAYER,
      seatPlayerId: 1,
      dispatch: () => {},
      onLeave: () => {},
    }));
    expect(html).toContain('Оставил');
    expect(html.match(/class="tf-card(?: |")/g)).toHaveLength(3);
    const cardsAt = html.indexOf('class="tf-card');
    const buttonsAt = html.indexOf('Номер хода');
    expect(cardsAt).toBeGreaterThan(-1);
    expect(buttonsAt).toBeGreaterThan(cardsAt);
    expect(html).toContain('Родная система');
    expect(html).toContain('Стартовый флот');
    expect(html).toContain('Выбрать');
    expect(html).not.toContain('<select');
  });

  it('shows a phone pin on the host screen', () => {
    let draft = state.fallDraft;
    const guard = draft.playerOrder.length * 6;
    for (let step = 0; draft.phase === 'pass' && step < guard; step += 1) {
      const id = draft.playerOrder.find((seatId) => !draft.picks[seatId]);
      draft = keepFallCard(draft, id, draft.players[id].hand[0]);
    }
    const cardId = draft.players['1'].kept[0];
    draft = setFallSlot(draft, '1', 'homeId', cardId);
    const host = renderToStaticMarkup(createElement(TwilightFallDraftPage, {
      draft,
      role: ROLES.ADMIN,
      dispatch: () => {},
      onLeave: () => {},
    }));
    expect(host).toContain('Назначает · 1 из 3');
    expect(host).toContain('is-passing');
    expect(host).toContain('Снять');
    const other = redactFallDraft(draft, { role: ROLES.PLAYER, seatPlayerId: 2 });
    const player = renderToStaticMarkup(createElement(TwilightFallDraftPage, {
      draft: other,
      role: ROLES.PLAYER,
      seatPlayerId: 2,
      dispatch: () => {},
      onLeave: () => {},
    }));
    expect(player).not.toContain('is-passing');
    expect(player).not.toContain('Назначает · 1 из 3');
  });

  it('splits the later draft into slices and kings', () => {
    let draft = state.fallDraft;
    const guard = draft.playerOrder.length * 8;
    for (let step = 0; draft.phase === 'pass' && step < guard; step += 1) {
      const id = draft.playerOrder.find((seatId) => !draft.picks[seatId]);
      draft = keepFallCard(draft, id, draft.players[id].hand[0]);
    }
    for (let step = 0; draft.phase === 'assign' && step < guard; step += 1) {
      const id = draft.playerOrder.find((seatId) => !draft.players[seatId].assign);
      const [priorityId, homeId, fleetId] = draft.players[id].kept;
      draft = assignFallCards(draft, id, { priorityId, homeId, fleetId });
    }
    expect(draft.phase).toBe('slices');
    const html = renderToStaticMarkup(createElement(TwilightFallDraftPage, {
      draft,
      role: ROLES.ADMIN,
      dispatch: () => {},
      onLeave: () => {},
    }));
    expect(html).toContain('milty-draft__board--pair');
    expect(html).toContain('Слайсы');
    expect(html).toContain('Короли');
    expect(html).toContain('после слайсов');
    expect(html).not.toContain('Пропустить карты');
    expect(html).not.toContain('Фракции');
    expect(html).not.toContain('Места за столом');

    while (draft.phase === 'slices') {
      const free = draft.slicePool.findIndex((_, index) => (
        !Object.values(draft.players).some((seat) => seat.slice === index)
      ));
      draft = pickFallSlice(draft, draft.seatOrder[draft.sliceCursor], free);
    }
    expect(draft.phase).toBe('kings');
    const kings = renderToStaticMarkup(createElement(TwilightFallDraftPage, {
      draft,
      role: ROLES.ADMIN,
      dispatch: () => {},
      onLeave: () => {},
    }));
    const names = [...kings.matchAll(/milty-turn-card__name-text">([^<]+)/g)].map((match) => match[1]);
    expect(names).toEqual(draft.seatOrder.map((id) => draft.players[id].name));
    expect(kings).toContain('Очередь драфта');
    expect(kings).not.toContain('Очередь королей');
    const current = kings.match(/milty-turn-card is-current[\s\S]*?milty-turn-card__name-text">([^<]+)/);
    expect(current?.[1]).toBe(draft.players[draft.seatOrder.at(-1)].name);
  });

  it('shows a player only their own cards', () => {
    const html = render(ROLES.PLAYER, 2);
    expect(html.match(/class="tf-seat(?: |")/g)).toHaveLength(1);
    expect(html).toContain('Борис');
    expect(html).not.toContain('Аня');
    expect(html).not.toContain('Вера');
    expect(html).not.toContain('Глеб');
    expect(html.match(/class="tf-card(?: |")/g)).toHaveLength(3);
    expect(html).not.toContain('is-sealed');
  });
});

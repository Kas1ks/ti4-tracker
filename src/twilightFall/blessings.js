/** Twilight's Fall Edict (Benediction / Blessing) deck. */

export const BLESSING_CARDS = [
  {
    id: 1,
    key: 'arbitrate',
    title: 'Рассудить',
    titleEn: 'Arbitrate',
    effect:
      'Вы можете сбросить любые свои карты сращивания. За каждую сброшенную карту возьмите 1 карту того же типа. Затем можете позволить любому другому игроку сделать то же самое.',
  },
  {
    id: 2,
    key: 'arise',
    title: 'Воспрять',
    titleEn: 'Arise',
    effect:
      'Либо разместите 1 пехоту на каждой планете под вашим контролем, либо разместите 1 истребитель в каждой системе, где есть ваши корабли.',
  },
  {
    id: 3,
    key: 'artifice',
    title: 'Исхитриться',
    titleEn: 'Artifice',
    effect:
      'Возьмите 1 реликвию и 1 парадигму; за каждое ПО, на которое вы отстаёте от лидера, можете взять ещё 1 карту из любой из этих колод. Оставьте по одной карте каждого типа, остальные верните в колоды.',
  },
  {
    id: 4,
    key: 'bless',
    title: 'Благословить',
    titleEn: 'Bless',
    effect:
      'Получите всё из списка, затем каждый другой игрок выбирает 1 пункт: 1 командный жетон; 2 карты действий; 3 торговых товара.',
  },
  {
    id: 5,
    key: 'censure',
    title: 'Порицание',
    titleEn: 'Censure',
    lasting: true,
    effect:
      'Положите жетон контроля любого игрока на эту карту. Этот игрок не может совершать сделки в этом игровом раунде. Сбросьте карту в конце фазы статуса.',
  },
  {
    id: 6,
    key: 'convene',
    title: 'Созвать',
    titleEn: 'Convene',
    effect:
      'Откройте карты способностей по числу игроков. Спикер выбирает 1 из них для вас. Затем вы выбираете по 1 способности для каждого другого игрока.',
  },
  {
    id: 7,
    key: 'execute',
    title: 'Казнить',
    titleEn: 'Execute',
    effect:
      'Выберите до 3 планет; уничтожьте половину пехоты на каждой из них (округляя вверх).',
  },
  {
    id: 8,
    key: 'foretell',
    title: 'Предсказать',
    titleEn: 'Foretell',
    effect: 'Посмотрите до 3 нераскрытых публичных целей.',
  },
  {
    id: 9,
    key: 'legacy_of_ixth',
    title: 'Наследие Икста',
    titleEn: 'Legacy of Ixth',
    effect:
      'Бросьте 1 кубик: 1–5 — уничтожьте каждый юнит в системе Мекатол Рекс, затем каждый игрок уничтожает 3 своих юнита в каждой системе, смежной с Мекатол Рекс. 6–9 — каждый игрок берёт 1 карту сращивания из любой колоды. 10 — возьмите до 2 карт сращивания из любых колод.',
  },
  {
    id: 10,
    key: 'splice',
    title: 'Срастить',
    titleEn: 'Splice',
    effect: 'Начните сращивание любого типа с участием всех игроков.',
  },
];

export const CENSURE_BLESSING_ID = 5;
export const FORETELL_BLESSING_ID = 8;

export const EMPTY_BLESSING = Object.freeze({
  showModal: false,
  revealShow: false,
  awaitingTarget: false,
  awaitingPeek: false,
  censurePlayerId: null,
  deck: BLESSING_CARDS.map((card) => card.id),
  discard: [],
  hand: [],
  chosenId: null,
});

export function emptyBlessing() {
  return {
    showModal: false,
    revealShow: false,
    awaitingTarget: false,
    awaitingPeek: false,
    censurePlayerId: null,
    deck: BLESSING_CARDS.map((card) => card.id),
    discard: [],
    hand: [],
    chosenId: null,
  };
}

export function blessingById(id) {
  return BLESSING_CARDS.find((card) => card.id === Number(id)) || null;
}

function shuffleCopy(list, random = Math.random) {
  const next = [...list];
  for (let i = next.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    const tmp = next[i];
    next[i] = next[j];
    next[j] = tmp;
  }
  return next;
}

/** Return lasting discards (e.g. Censure) into the deck before a new deal. */
export function recycleBlessingDiscard(blessing, random = Math.random) {
  const current = blessing && typeof blessing === 'object' ? blessing : emptyBlessing();
  const discard = Array.isArray(current.discard) ? current.discard.map(Number) : [];
  if (!discard.length) return current;
  const deck = Array.isArray(current.deck) ? current.deck.map(Number) : [];
  return {
    ...current,
    deck: shuffleCopy([...deck, ...discard], random),
    discard: [],
    awaitingTarget: false,
    awaitingPeek: false,
    censurePlayerId: null,
  };
}

/** Draw up to 3 edicts for the tyrant from the remaining deck. */
export function dealBlessingHand(blessing, random = Math.random) {
  const recycled = recycleBlessingDiscard(blessing, random);
  let deck = Array.isArray(recycled.deck) ? [...recycled.deck] : [];
  let discard = Array.isArray(recycled.discard) ? [...recycled.discard] : [];
  if (deck.length === 0) {
    deck = shuffleCopy(BLESSING_CARDS.map((card) => card.id), random);
    discard = [];
  } else {
    deck = shuffleCopy(deck, random);
  }
  const hand = deck.slice(0, Math.min(3, deck.length));
  const rest = deck.slice(hand.length);
  return {
    ...recycled,
    showModal: true,
    revealShow: false,
    awaitingTarget: false,
    awaitingPeek: false,
    censurePlayerId: null,
    deck: rest,
    discard,
    hand,
    chosenId: null,
  };
}

/** Dev helper: open a 3-card blessing hand that always includes `cardId`. */
export function forceBlessingHand(blessing, cardId, random = Math.random) {
  const forced = Number(cardId);
  const current = blessing && typeof blessing === 'object' ? blessing : emptyBlessing();
  const others = shuffleCopy(
    BLESSING_CARDS.map((card) => card.id).filter((id) => id !== forced),
    random,
  );
  return {
    ...current,
    showModal: true,
    revealShow: false,
    awaitingTarget: false,
    awaitingPeek: false,
    deck: others.slice(2),
    discard: [],
    hand: [forced, others[0], others[1]],
    chosenId: null,
  };
}

/** Dev helper: open a 3-card blessing hand that always includes Censure. */
export function forceCensureHand(blessing, random = Math.random) {
  return forceBlessingHand(blessing, CENSURE_BLESSING_ID, random);
}

/** Tyrant names the player who cannot make deals for Censure. */
export function assignCensureTarget(blessing, playerId) {
  const current = blessing && typeof blessing === 'object' ? blessing : emptyBlessing();
  const target = Number(playerId);
  if (!current.awaitingTarget || !Number.isFinite(target)) return current;
  return {
    ...current,
    awaitingTarget: false,
    showModal: false,
    revealShow: true,
    censurePlayerId: target,
  };
}

/**
 * Resolve one of the three drawn edicts.
 * Per rules: unless stated otherwise, all three return to the deck.
 * Censure stays in discard until the next status phase ends.
 */
export function pickBlessingCard(blessing, cardId, random = Math.random) {
  const current = blessing && typeof blessing === 'object' ? blessing : emptyBlessing();
  const chosen = Number(cardId);
  const hand = Array.isArray(current.hand) ? current.hand.map(Number) : [];
  if (!hand.includes(chosen)) return current;
  const deck = Array.isArray(current.deck) ? current.deck.map(Number) : [];
  const discard = Array.isArray(current.discard) ? current.discard.map(Number) : [];
  const lasting = blessingById(chosen)?.lasting;

  if (chosen === FORETELL_BLESSING_ID) {
    return {
      ...current,
      showModal: true,
      revealShow: false,
      awaitingTarget: false,
      awaitingPeek: true,
      deck: shuffleCopy([...deck, ...hand], random),
      discard,
      hand: [],
      chosenId: chosen,
    };
  }

  if (lasting) {
    const returned = hand.filter((id) => id !== chosen);
    return {
      ...current,
      showModal: true,
      revealShow: false,
      awaitingTarget: true,
      censurePlayerId: null,
      deck: shuffleCopy([...deck, ...returned], random),
      discard: [...discard, chosen],
      hand: [],
      chosenId: chosen,
    };
  }

  return {
    ...current,
    showModal: false,
    revealShow: true,
    deck: shuffleCopy([...deck, ...hand], random),
    discard,
    hand: [],
    chosenId: chosen,
  };
}

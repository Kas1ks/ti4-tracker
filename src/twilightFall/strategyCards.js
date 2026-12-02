import { STRATEGY_CARDS } from '../data/gameData';

/** Twilight's Fall strategy deck (initiative 1–8). */
export const FALL_STRATEGY_CARDS = [
  {
    id: 1,
    name: '1. Люкс',
    initiative: 1,
    color: 'border-red-500 bg-red-950/50 text-red-300',
    imageUrl: '/strategy-cards-fall/1.png?v=1',
  },
  {
    id: 2,
    name: '2. Ноктис',
    initiative: 2,
    color: 'border-amber-500 bg-amber-950/50 text-amber-300',
    imageUrl: '/strategy-cards-fall/2.png?v=1',
  },
  {
    id: 3,
    name: '3. Тираннус',
    initiative: 3,
    color: 'border-yellow-500 bg-yellow-950/50 text-yellow-300',
    imageUrl: '/strategy-cards-fall/3.png?v=1',
  },
  {
    id: 4,
    name: '4. Цивитас',
    initiative: 4,
    color: 'border-emerald-500 bg-emerald-950/50 text-emerald-300',
    imageUrl: '/strategy-cards-fall/4.png?v=1',
  },
  {
    id: 5,
    name: '5. Амикус',
    initiative: 5,
    color: 'border-teal-500 bg-teal-950/50 text-teal-300',
    imageUrl: '/strategy-cards-fall/5.png?v=1',
  },
  {
    id: 6,
    name: '6. Каламитас',
    initiative: 6,
    color: 'border-cyan-500 bg-cyan-950/50 text-cyan-300',
    imageUrl: '/strategy-cards-fall/6.png?v=1',
  },
  {
    id: 7,
    name: '7. Магус',
    initiative: 7,
    color: 'border-blue-500 bg-blue-950/50 text-blue-300',
    imageUrl: '/strategy-cards-fall/7.png?v=1',
  },
  {
    id: 8,
    name: '8. Аэтерна',
    initiative: 8,
    color: 'border-purple-500 bg-purple-950/50 text-purple-300',
    imageUrl: '/strategy-cards-fall/8.png?v=1',
  },
];

export function isTwilightFall(gameOrModule) {
  if (typeof gameOrModule === 'string') return gameOrModule === 'twilight-fall';
  return gameOrModule?.meta?.module === 'twilight-fall';
}

/** Strategy card catalog for the active module. */
export function strategyCardsFor(gameOrModule) {
  return isTwilightFall(gameOrModule) ? FALL_STRATEGY_CARDS : STRATEGY_CARDS;
}

export function strategyCardById(gameOrModule, cardId) {
  return strategyCardsFor(gameOrModule).find((card) => card.id === Number(cardId)) || null;
}

/**
 * Twilight's Fall faction reference cards.
 * The three drafted values are the printed priority (under the faction symbol),
 * the home system, and the starting fleet. The reference sheet is the rest.
 */

import { allFactions, factionReferenceUrl } from '../milty/factions.js';
import { allTiles } from '../milty/tiles.js';

/** Priority printed under the faction symbol, lowest speaks first. */
const PRIORITY = {
  mahact: 1,
  nomad: 2,
  sol: 3,
  yin: 4,
  l1z1x: 5,
  vuilraith: 6,
  deepwrought_scholarate: 7,
  letnev: 8,
  empyrean: 9,
  norr: 10,
  yssaril: 11,
  ral_nel: 12,
  ul: 13,
  muaat: 14,
  mentak: 15,
  crimson_rebellion: 16,
  saar: 17,
  hacan: 18,
  naazrokha: 19,
  creuss: 20,
  last_bastion: 21,
  nekro: 22,
  keleres: 23,
  jolnar: 24,
  argent: 25,
  xxcha: 26,
  winnu: 27,
  naalu: 28,
  arborec: 29,
  firmament_obsidian: 30,
};

/** Plastic figurines, plus structure art for the base and PDS. */
const UNIT_ART = {
  carrier: { name: ['транспортник', 'транспортника', 'транспортников'], image: '/figurines/orange/Carrier_Plastic.webp' },
  destroyer: { name: ['эсминец', 'эсминца', 'эсминцев'], image: '/figurines/orange/Destroyer_Plastic.webp' },
  cruiser: { name: ['крейсер', 'крейсера', 'крейсеров'], image: '/figurines/orange/Cruiser_Plastic.webp' },
  dreadnought: { name: ['дредноут', 'дредноута', 'дредноутов'], image: '/figurines/orange/Dreadnought_Plastic.webp' },
  fighter: { name: ['истребитель', 'истребителя', 'истребителей'], image: '/figurines/orange/Fighter_Plastic.webp' },
  infantry: { name: ['пехота', 'пехоты', 'пехоты'], image: '/figurines/orange/Infantry_Plastic.webp' },
  flagship: { name: ['флагман', 'флагмана', 'флагманов'], image: '/figurines/orange/Flagship_Plastic.webp' },
  warsun: { name: ['War Sun', 'War Sun', 'War Sun'], image: '/figurines/orange/War_Sun_Plastic.webp' },
  mech: { name: ['мех', 'меха', 'мехов'], image: '/figurines/orange/Mech_Plastic.webp' },
  dock: { name: ['база', 'базы', 'баз'], image: '/units/space-dock.png?v=2' },
  pds: { name: ['PDS', 'PDS', 'PDS'], image: '/units/pds.png?v=2' },
};

function unitLabel(count, forms) {
  const n = Math.abs(Number(count) || 0);
  const n10 = n % 10;
  const n100 = n % 100;
  if (n10 === 1 && n100 !== 11) return forms[0];
  if (n10 >= 2 && n10 <= 4 && (n100 < 12 || n100 > 14)) return forms[1];
  return forms[2];
}

/** Starting fleet printed on the faction reference card: [unitId, count]. */
const STARTING_FLEET = {
  sol: [['carrier', 2], ['destroyer', 1], ['fighter', 3], ['infantry', 5], ['dock', 1]],
  jolnar: [['dreadnought', 1], ['carrier', 2], ['fighter', 1], ['infantry', 2], ['dock', 1], ['pds', 2]],
  hacan: [['carrier', 2], ['cruiser', 1], ['fighter', 2], ['infantry', 4], ['dock', 1]],
  muaat: [['warsun', 1], ['fighter', 2], ['infantry', 4], ['dock', 1]],
  letnev: [['dreadnought', 1], ['carrier', 1], ['destroyer', 1], ['fighter', 1], ['infantry', 3], ['dock', 1]],
  mentak: [['carrier', 1], ['cruiser', 2], ['fighter', 3], ['infantry', 4], ['dock', 1], ['pds', 1]],
  empyrean: [['carrier', 2], ['destroyer', 1], ['fighter', 2], ['infantry', 4], ['dock', 1]],
  mahact: [['dreadnought', 1], ['carrier', 1], ['cruiser', 1], ['fighter', 2], ['infantry', 3], ['dock', 1]],
  nomad: [['flagship', 1], ['carrier', 1], ['destroyer', 1], ['fighter', 3], ['infantry', 4], ['dock', 1]],
  arborec: [['carrier', 1], ['cruiser', 1], ['fighter', 2], ['infantry', 4], ['dock', 1], ['pds', 1]],
  saar: [['carrier', 2], ['cruiser', 1], ['fighter', 2], ['infantry', 4], ['dock', 1]],
  creuss: [['carrier', 1], ['destroyer', 2], ['fighter', 2], ['infantry', 4], ['dock', 1]],
  l1z1x: [['dreadnought', 1], ['carrier', 1], ['fighter', 3], ['infantry', 5], ['dock', 1], ['pds', 1]],
  naalu: [['carrier', 1], ['cruiser', 1], ['destroyer', 1], ['fighter', 3], ['infantry', 4], ['dock', 1], ['pds', 1]],
  nekro: [['dreadnought', 1], ['carrier', 1], ['cruiser', 1], ['fighter', 2], ['infantry', 2], ['dock', 1]],
  norr: [['carrier', 2], ['cruiser', 1], ['infantry', 5], ['dock', 1], ['pds', 1]],
  winnu: [['carrier', 1], ['cruiser', 1], ['fighter', 2], ['infantry', 2], ['dock', 1], ['pds', 1]],
  xxcha: [['carrier', 1], ['cruiser', 2], ['fighter', 3], ['infantry', 4], ['dock', 1], ['pds', 1]],
  yin: [['carrier', 2], ['destroyer', 1], ['fighter', 4], ['infantry', 4], ['dock', 1]],
  yssaril: [['carrier', 2], ['cruiser', 1], ['fighter', 2], ['infantry', 5], ['dock', 1], ['pds', 1]],
  argent: [['carrier', 1], ['destroyer', 2], ['fighter', 2], ['infantry', 5], ['dock', 1], ['pds', 1]],
  naazrokha: [['carrier', 2], ['destroyer', 1], ['fighter', 2], ['mech', 1], ['infantry', 3], ['dock', 1]],
  ul: [['dreadnought', 1], ['cruiser', 2], ['fighter', 2], ['infantry', 3], ['dock', 1]],
  vuilraith: [['dreadnought', 1], ['carrier', 1], ['cruiser', 1], ['fighter', 3], ['infantry', 3], ['dock', 1]],
  keleres: [['carrier', 2], ['cruiser', 1], ['fighter', 2], ['infantry', 2], ['dock', 1]],
  ral_nel: [['dreadnought', 1], ['carrier', 1], ['destroyer', 1], ['fighter', 2], ['infantry', 4], ['dock', 1], ['pds', 2]],
  last_bastion: [['dreadnought', 1], ['carrier', 1], ['cruiser', 1], ['fighter', 2], ['infantry', 3], ['dock', 1]],
  deepwrought_scholarate: [['dreadnought', 1], ['carrier', 1], ['fighter', 4], ['infantry', 3], ['dock', 1]],
  crimson_rebellion: [['carrier', 1], ['destroyer', 2], ['fighter', 3], ['infantry', 4], ['dock', 1], ['pds', 1]],
  firmament_obsidian: [['carrier', 1], ['cruiser', 1], ['destroyer', 1], ['fighter', 3], ['infantry', 3], ['dock', 1]],
};

function fleetOf(pairs) {
  return (pairs || []).map(([id, count]) => {
    const art = UNIT_ART[id];
    const label = unitLabel(count, art.name);
    return {
      id,
      count,
      label,
      image: art.image,
      text: `${count} ${label}`,
    };
  });
}

const ECHO = {
  creuss: 'creuss',
  crimson_rebellion: 'sorrow',
};

/**
 * Creuss and Crimson Rebellion keep a home system off the board.
 * The drafted home is that system. The hex in the home slot on the galaxy
 * is the gate that sits in the field.
 */
const OFF_BOARD_HOME = {
  creuss: { tileId: '51', boardName: 'Врата Креуса' },
  crimson_rebellion: { tileId: '118', boardName: 'Скорбь' },
};

let cache = null;

function planetLine(planet) {
  const res = planet?.resources ?? 0;
  const inf = planet?.influence ?? 0;
  return `${planet?.name || 'Планета'} ${res}/${inf}`;
}

export function homeSummary(tileId) {
  if (tileId == null || tileId === '' || tileId === '0') {
    return { tileId: null, label: 'Нет своей системы', planets: [] };
  }
  const tile = allTiles()[String(tileId)];
  if (!tile) return { tileId: String(tileId), label: `Система ${tileId}`, planets: [] };
  const planets = (tile.planets || []).map(planetLine);
  const worm = (tile.wormholes || []).filter(Boolean);
  const bits = [...planets];
  if (worm.length) bits.push(worm.join(', '));
  if (tile.anomaly) bits.push(String(tile.anomaly));
  return {
    tileId: tile.id,
    label: bits.join(' · ') || `Система ${tile.id}`,
    planets,
  };
}

export function allFallCards() {
  if (!cache) {
    cache = allFactions().map((faction) => {
      const priority = PRIORITY[faction.id];
      const fleet = fleetOf(STARTING_FLEET[faction.id]);
      const gateTileId = faction.homesystem && faction.homesystem !== '0'
        ? String(faction.homesystem)
        : null;
      const offBoard = OFF_BOARD_HOME[faction.id];
      const homeTileId = offBoard?.tileId || gateTileId;
      return {
        id: faction.id,
        priority,
        name: faction.displayName || faction.name,
        iconUrl: faction.iconUrl || null,
        referenceUrl: factionReferenceUrl(faction.id),
        homeTileId,
        boardTileId: offBoard ? gateTileId : null,
        boardName: offBoard?.boardName || null,
        home: homeSummary(homeTileId),
        keleresHome: faction.id === 'keleres',
        echo: ECHO[faction.id] || null,
        startingFleet: fleet,
        startingUnits: fleet.map((unit) => unit.text),
      };
    }).filter((card) => Number.isFinite(card.priority));
    cache.sort((a, b) => a.priority - b.priority);
  }
  return cache;
}

const cardMap = () => Object.fromEntries(allFallCards().map((card) => [card.id, card]));

export function fallCardById(id) {
  return cardMap()[id] || null;
}

export function allFallCardIds() {
  return allFallCards().map((card) => card.id);
}

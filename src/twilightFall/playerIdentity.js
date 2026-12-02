import { ALL_FACTIONS } from '../data/gameData';
import { kingById } from './kings';

/** Faction-like view for UI: Fall kings replace ordinary factions. */
export function playerIdentity(player) {
  const kingId = player?.fall?.kingId;
  if (kingId) {
    const king = kingById(kingId);
    if (king) {
      return {
        id: king.id,
        name: king.nameRu,
        iconUrl: king.crest || null,
        color: king.color || player.color || '#64748b',
        kind: 'king',
      };
    }
  }
  const faction = ALL_FACTIONS.find((entry) => entry.id === player?.factionId) || null;
  if (!faction) {
    return {
      id: null,
      name: null,
      iconUrl: null,
      color: player?.color || '#64748b',
      kind: 'none',
    };
  }
  return {
    id: faction.id,
    name: faction.name,
    iconUrl: faction.iconUrl || null,
    color: player?.color || faction.color || '#64748b',
    kind: 'faction',
  };
}

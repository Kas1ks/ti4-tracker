import { createRng, shuffleCopy } from '../milty/rng.js';
import { allKings } from './kings.js';

/**
 * Deal a king pool for the Fall draft.
 * Prefer kings not in `excludeIds` (same idea as Milty faction regen).
 *
 * @param {{ count: number, seed?: number, excludeIds?: string[] }} opts
 * @returns {string[]} king ids
 */
export function generateKingPool({ count, seed = 1, excludeIds = [] } = {}) {
  const catalog = allKings();
  const need = Math.max(0, Math.min(Number(count) || 0, catalog.length));
  if (need === 0) return [];
  if (need >= catalog.length) {
    return shuffleCopy(catalog.map((king) => king.id), createRng(seed));
  }

  const rng = createRng(seed);
  const exclude = new Set(
    (excludeIds || []).map((id) => String(id)).filter(Boolean),
  );
  const preferred = shuffleCopy(
    catalog.filter((king) => !exclude.has(String(king.id))).map((king) => king.id),
    rng,
  );
  const avoided = shuffleCopy(
    catalog.filter((king) => exclude.has(String(king.id))).map((king) => king.id),
    rng,
  );

  let gathered = preferred.slice(0, need);
  const fill = need - gathered.length;
  if (fill > 0) gathered = gathered.concat(avoided.slice(0, fill));

  return shuffleCopy(gathered, rng).slice(0, need);
}

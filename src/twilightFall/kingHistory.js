/** Recently dealt Twilight Fall kings — soft anti-repeat across draft creates. */
export const RECENT_KINGS_KEY = 'ti4_recentFallKings';
const RECENT_KINGS_MAX = 24;

export function readRecentKingIds() {
  try {
    const raw = localStorage.getItem(RECENT_KINGS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map((id) => String(id)).filter(Boolean);
  } catch {
    return [];
  }
}

/** Prepend newly dealt ids; keep unique; cap length. */
export function rememberKingIds(ids) {
  const incoming = (Array.isArray(ids) ? ids : [])
    .map((id) => String(id))
    .filter(Boolean);
  if (incoming.length === 0) return readRecentKingIds();

  const prev = readRecentKingIds();
  const merged = [];
  const seen = new Set();
  [...incoming, ...prev].forEach((id) => {
    if (seen.has(id)) return;
    seen.add(id);
    merged.push(id);
  });
  const next = merged.slice(0, RECENT_KINGS_MAX);
  try {
    localStorage.setItem(RECENT_KINGS_KEY, JSON.stringify(next));
  } catch {
    /* ignore quota / private mode */
  }
  return next;
}

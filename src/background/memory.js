/**
 * Which tabs to unload so that at most `keep` pages stay loaded, oldest first.
 * The map is free; active, pinned and audible pages use up slots but are never picked.
 * @param {{id: number, lastAccessed: number, active: boolean, pinned: boolean,
 *   audible: boolean, discarded: boolean, isCanvas: boolean}[]} tabs
 */
export function pickTabsToDiscard(tabs, keep) {
  const loaded = tabs.filter((t) => !t.discarded && !t.isCanvas);
  return loaded
    .filter((t) => !t.active && !t.pinned && !t.audible)
    .sort((a, b) => a.lastAccessed - b.lastAccessed)
    .slice(0, Math.max(0, loaded.length - keep))
    .map((t) => t.id);
}

// The map is an extension page in a tab of its own, one per window. The tab is always there
// and loaded, so that opening the map takes a few frames and no loading. Hiding it from
// Ctrl+Tab and friends is the job of browser/window.js.
import { CANVAS_URL, isCanvas } from './cards.js';

const pending = new Map(); // windowId -> promise, so two callers never create two maps

/** The window's map tab, created when missing. Null for pop-up windows, which get no map. */
export function getCanvasTab(windowId) {
  if (!pending.has(windowId)) {
    pending.set(windowId, findOrCreate(windowId).finally(() => pending.delete(windowId)));
  }
  return pending.get(windowId);
}

async function findOrCreate(windowId) {
  const maps = (await browser.tabs.query({ windowId })).filter(isCanvas);
  // An unloaded map cannot answer, and a second one has no use.
  const map = maps.find((t) => t.active) ?? maps.find((t) => !t.discarded);
  const rest = maps.filter((t) => t !== map).map((t) => t.id);
  if (rest.length) await browser.tabs.remove(rest);
  if (map) return map.id;
  if ((await browser.windows.get(windowId)).type !== 'normal') return null;
  return (await browser.tabs.create({ url: CANVAS_URL(), windowId, active: false })).id;
}

/** Sends to one map and returns its answer, or null if it never answers. */
export async function sendToMap(tabId, message) {
  // Retries, because a map created a moment ago is not listening yet.
  for (let i = 0; i < 40; i++) {
    const reply = await browser.tabs.sendMessage(tabId, message).catch(() => null);
    if (reply) return reply;
    await new Promise((r) => setTimeout(r, 50));
  }
  return null;
}

// The map is an ordinary tab. The tab bar is hidden by userChrome.css, so it
// needs no tabs.hide(); and because it counts as a visible tab, closing the last
// page leaves the window open on the map.
import { CANVAS_URL, isCanvas } from './cards.js';

const pending = new Map(); // windowId -> promise, so two callers never create two maps

/** The window's map tab, created when missing. Null for popups, which get no map. */
export function getCanvasTab(windowId) {
  if (!pending.has(windowId)) {
    pending.set(windowId, findOrCreate(windowId).finally(() => pending.delete(windowId)));
  }
  return pending.get(windowId);
}

async function findOrCreate(windowId) {
  const [first, ...extra] = (await browser.tabs.query({ windowId })).filter(isCanvas);
  if (extra.length) await browser.tabs.remove(extra.map((t) => t.id));
  if (first) return first.id;
  if ((await browser.windows.get(windowId)).type !== 'normal') return null;
  return (await browser.tabs.create({ url: CANVAS_URL(), windowId, active: false })).id;
}

/**
 * Sends to one map and returns its answer, or null if it never answers.
 * Retries because a map created a moment ago is not listening yet. Messages reach
 * every open map, so each carries the tab id it is meant for.
 */
export async function sendToMap(tabId, message) {
  for (let i = 0; i < 40; i++) {
    const reply = await browser.runtime.sendMessage({ ...message, to: tabId }).catch(() => null);
    if (reply) return reply;
    // An unloaded map (memory pressure) only wakes up when shown.
    if (i === 5 && (await browser.tabs.get(tabId)).discarded) return null;
    await new Promise((r) => setTimeout(r, 50));
  }
  return null;
}

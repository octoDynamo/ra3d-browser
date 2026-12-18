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

const made = new Map(); // windowId -> the map made last; at first its tab has no address to know it by

async function findOrCreate(windowId) {
  const maps = (await browser.tabs.query({ windowId })).filter((t) => isCanvas(t) || t.id === made.get(windowId));
  // An unloaded map cannot answer, and a second one has no use.
  const map = maps.find((t) => t.active) ?? maps.find((t) => !t.discarded);
  const rest = maps.filter((t) => t !== map).map((t) => t.id);
  if (rest.length) await browser.tabs.remove(rest);
  if (map) return map.id;
  if ((await browser.windows.get(windowId)).type !== 'normal') return null;
  const { id } = await browser.tabs.create({ url: CANVAS_URL(), windowId, active: false });
  made.set(windowId, id);
  return id;
}

const PATIENCE = 3000; // ms; every key press waits for the one before it, so none may wait forever

/** Sends to one map and returns its answer, or null if none comes in time. */
export async function sendToMap(tabId, message) {
  let late = false;
  const limit = new Promise((r) => setTimeout(r, PATIENCE)).then(() => ((late = true), null));
  const ask = async () => {
    // Retries, because a map created a moment ago is not listening yet.
    while (!late) {
      const reply = await browser.tabs.sendMessage(tabId, message).catch(() => null);
      if (reply) return reply;
      await new Promise((r) => setTimeout(r, 50));
    }
    return null;
  };
  return Promise.race([ask(), limit]);
}

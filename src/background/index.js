// Wires browser events to the modules. Firefox stops this script when it is idle
// and restarts it on the next event, so nothing here may rely on module variables
// surviving: lasting state goes to storage.session or storage.local.
import { MSG } from '../shared/messages.js';
import { isCapturable, isSensitive, toDomain } from '../shared/sensitive.js';
import * as cards from './cards.js';
import { pickTabsToDiscard } from './memory.js';
import { deleteThumb, loadSettings, saveSettings } from './store.js';
import { captureCard, grab, saveThumb } from './thumbnails.js';
import { getCanvasTab, sendToMap } from './map-tab.js';

const { isCanvas } = cards;
const quiet = (promise) => promise.catch((e) => console.debug('ra3d:', e?.message ?? e));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// --- Which page was last shown in each window -------------------------------

const lastKey = (windowId) => `last:${windowId}`;
const rememberPage = (tab) => browser.storage.session.set({ [lastKey(tab.windowId)]: tab.id });

async function lastPage(windowId) {
  const key = lastKey(windowId);
  const id = (await browser.storage.session.get(key))[key];
  const pages = (await browser.tabs.query({ windowId })).filter((t) => !isCanvas(t));
  return pages.find((t) => t.id === id) ?? pages.sort((a, b) => b.lastAccessed - a.lastAccessed)[0];
}

// --- Page <-> map -----------------------------------------------------------

async function enterMap(tab, { palette = false } = {}) {
  // A page that is slow to draw must not hold the hotkey hostage.
  const shot = grab(tab);
  const { image } = await Promise.race([shot, wait(400).then(() => ({}))]);
  const [card, mapId] = await Promise.all([cards.ensureCard(tab), getCanvasTab(tab.windowId)]);
  // The map answers once the picture is decoded, so the switch shows no gap.
  await sendToMap(mapId, { type: MSG.ENTER_MAP, cardId: card.cardId, image, palette });
  await browser.tabs.update(mapId, { active: true });
  const late = await shot;
  if (late.image) await saveThumb(tab, late.image);
}

async function onCommand(name, tab) {
  tab ??= (await browser.tabs.query({ active: true, lastFocusedWindow: true }))[0];
  if (!tab || tab.incognito) return;
  const palette = name === 'open-palette';
  if (!isCanvas(tab)) return enterMap(tab, { palette });
  const answered = await sendToMap(tab.id, { type: palette ? MSG.OPEN_PALETTE : MSG.EXIT_MAP });
  if (answered || palette) return;
  const page = await lastPage(tab.windowId);
  if (page) await browser.tabs.update(page.id, { active: true });
}

async function activateCard(cardId, windowId) {
  const card = (await cards.getCards()).find((c) => c.cardId === cardId);
  if (!card) return false;
  const tabId = card.tabId ?? (await cards.wakeCard(cardId, windowId));
  if (tabId === null) return false;
  const tab = await browser.tabs.update(tabId, { active: true });
  if (tab.windowId !== windowId) await browser.windows.update(tab.windowId, { focused: true });
  return true;
}

async function closeCard(cardId) {
  const card = (await cards.getCards()).find((c) => c.cardId === cardId);
  if (!card) return;
  if (card.tabId === null) await cards.forgetCard(cardId);
  else await browser.tabs.remove(card.tabId); // onRemoved deletes the card
}

// --- Settings and memory ----------------------------------------------------

async function applySettings(raw) {
  const blocklist = [...new Set((raw.blocklist ?? []).map(toDomain).filter(Boolean))];
  await saveSettings({ ...raw, blocklist });
  for (const card of await cards.getCards()) {
    if (!isCapturable(card.url) || !isSensitive(card.url, blocklist)) continue;
    await deleteThumb(card.cardId);
    cards.notify({ thumb: card.cardId });
  }
  scheduleUnload();
  return loadSettings();
}

let unloadTimer;
function scheduleUnload() {
  clearTimeout(unloadTimer);
  unloadTimer = setTimeout(() => quiet(unloadOld()), 2000);
}
async function unloadOld() {
  const [tabs, { keepInMemory }] = await Promise.all([browser.tabs.query({}), loadSettings()]);
  const ids = pickTabsToDiscard(tabs.map((t) => ({ ...t, isCanvas: isCanvas(t) })), keepInMemory);
  if (ids.length) await browser.tabs.discard(ids);
}

// --- Events -----------------------------------------------------------------

async function onActivated({ tabId, previousTabId, windowId }) {
  const tab = await browser.tabs.get(tabId);
  scheduleUnload();
  if (isCanvas(tab)) return; // enterMap already took the picture
  await rememberPage(tab);
  if (previousTabId !== undefined) {
    const previous = await browser.tabs.get(previousTabId).catch(() => null);
    if (previous && !isCanvas(previous)) quiet(captureCard(previous));
  }
  // Closing this page should land on the map: make the map its successor.
  const mapId = await getCanvasTab(windowId);
  if (mapId !== null) await browser.tabs.update(tabId, { successorTabId: mapId });
}

browser.tabs.onCreated.addListener((tab) => void (isCanvas(tab) || quiet(cards.ensureCard(tab))));
browser.tabs.onRemoved.addListener((tabId, { isWindowClosing }) =>
  void quiet(isWindowClosing ? cards.sleepCard(tabId) : cards.removeCard(tabId)));
browser.tabs.onUpdated.addListener(
  (tabId, change, tab) => void quiet(isCanvas(tab) ? cards.removeCard(tabId) : cards.updateCard(tabId, change)),
  { properties: ['title', 'url'] },
);
browser.tabs.onActivated.addListener((info) => void quiet(onActivated(info)));
browser.commands.onCommand.addListener((name, tab) => void quiet(onCommand(name, tab)));

async function start() {
  await cards.reattachAll();
  for (const tab of await browser.tabs.query({})) {
    if (isCanvas(tab)) continue;
    await cards.ensureCard(tab);
    if (tab.active) await quiet(onActivated({ tabId: tab.id, windowId: tab.windowId }));
  }
}
browser.runtime.onStartup.addListener(() => void quiet(start()));
browser.runtime.onInstalled.addListener(() => void quiet(start()));

const handlers = {
  [MSG.GET_STATE]: async (_m, { windowId }) => {
    const page = await lastPage(windowId);
    const current = page ? await cards.cardForTab(page.id) : null;
    return { cards: await cards.getCards(), settings: await loadSettings(), currentId: current?.cardId ?? null };
  },
  [MSG.ACTIVATE_CARD]: (m, { windowId }) => activateCard(m.cardId, windowId),
  [MSG.MOVE_CARD]: (m) => cards.moveCard(m.cardId, m.x, m.y),
  [MSG.CLOSE_CARD]: (m) => closeCard(m.cardId),
  [MSG.CLOSE_LAST]: async (_m, { windowId }) => {
    const page = await lastPage(windowId);
    if (page) await browser.tabs.remove(page.id);
  },
  [MSG.OPEN_URL]: async (m, { windowId }) => {
    if (isCapturable(m.url)) await browser.tabs.create({ url: m.url, windowId, active: true });
  },
  [MSG.SEARCH]: (m) => browser.search.query({ text: m.text, disposition: 'NEW_TAB' }),
  [MSG.SAVE_SETTINGS]: (m) => applySettings(m.settings),
  [MSG.BLOCK_SITE]: async (m) => {
    const card = (await cards.getCards()).find((c) => c.cardId === m.cardId);
    const settings = await loadSettings();
    return applySettings({ ...settings, blocklist: [...settings.blocklist, card?.url ?? ''] });
  },
};
browser.runtime.onMessage.addListener((m, sender) => {
  if (!sender.tab || !isCanvas(sender.tab)) return undefined;
  return handlers[m.type]?.(m, sender.tab);
});

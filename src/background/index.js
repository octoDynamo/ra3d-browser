// Wires browser events to the modules. Firefox stops this script when it is idle
// and restarts it on the next event, so nothing here may rely on module variables
// surviving: lasting state goes to storage.session or storage.local.
import { MSG } from '../shared/messages.js';
import { isBlank, isCapturable, isSensitive, toDomain } from '../shared/sensitive.js';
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
  const pages = (await browser.tabs.query({ windowId })).filter((t) => !isCanvas(t) && !cards.isUnused(t));
  return pages.find((t) => t.id === id) ?? pages.sort((a, b) => b.lastAccessed - a.lastAccessed)[0];
}

// --- Page <-> map -----------------------------------------------------------

/** @returns {Promise<import('../shared/types.js').MapState>} */
async function getState(windowId) {
  const [all, tabs, settings, page] = await Promise.all([
    cards.getCards(), browser.tabs.query({}), loadSettings(), lastPage(windowId),
  ]);
  const tabOf = new Map(tabs.map((t) => [t.id, t]));
  return {
    settings,
    currentId: all.find((c) => c.tabId === page?.id)?.cardId ?? null,
    cards: all.map((c) => {
      const tab = tabOf.get(c.tabId);
      return {
        ...c,
        elsewhere: tab !== undefined && tab.windowId !== windowId,
        audible: tab?.audible ?? false,
        seen: tab?.lastAccessed ?? c.updatedAt,
      };
    }),
  };
}

let photographed; // the tab enterMap just took a picture of, so that onActivated does not repeat it

async function enterMap(tab, palette) {
  const shot = grab(tab);
  const [mapId, card] = await Promise.all([getCanvasTab(tab.windowId), cards.ensureCard(tab), rememberPage(tab)]);
  if (mapId === null) return;
  // A page that is slow to draw must not hold the hotkey hostage, least of all when the
  // palette was asked for and the person is already typing.
  const [{ image }, state] = await Promise.all([
    Promise.race([shot, wait(palette ? 100 : 300).then(() => ({}))]),
    getState(tab.windowId),
  ]);
  // The map answers once the picture is decoded, so the switch shows no gap.
  const size = { width: tab.width, height: tab.height }; // see src/canvas/room.js
  await sendToMap(mapId, { type: MSG.ENTER_MAP, state, from: card?.cardId ?? null, image, palette, size });
  photographed = tab.id;
  await browser.tabs.update(mapId, { active: true });
  quiet(shot.then((late) => late.image && saveThumb(tab, late.image)));
}

// Two quick presses must mean "there and back", so a press waits for the one before it and
// looks at the window only when it is its turn.
let presses = Promise.resolve();
let lastPress = -Infinity; // not 0: a press can be what started this script, a moment ago
function onCommand(name, tab) {
  // All extensions share one process. While another one keeps it busy, presses pile up and then
  // arrive together. Nobody presses twice in 50 ms: that was impatience, and counts as one.
  const burst = performance.now() - lastPress < 50;
  lastPress = performance.now();
  if (!burst) presses = presses.then(() => quiet(press(name, tab?.windowId)));
}

async function press(name, windowId) {
  const where = windowId === undefined ? { lastFocusedWindow: true } : { windowId };
  const [tab] = await browser.tabs.query({ active: true, ...where });
  if (!tab || tab.incognito) return;
  const palette = name === 'open-palette';
  if (!isCanvas(tab)) return enterMap(tab, palette);
  const answered = await sendToMap(tab.id, { type: palette ? MSG.OPEN_PALETTE : MSG.EXIT_MAP });
  if (answered || palette) return;
  const page = await lastPage(tab.windowId); // the map is broken, but there must be a way out
  if (page) await browser.tabs.update(page.id, { active: true });
}

const findCard = async (cardId) => (await cards.getCards()).find((c) => c.cardId === cardId);

/** The mouse is down on a card: get its page and a sharp picture ready for the click. */
async function prepareCard(cardId) {
  const tabId = (await findCard(cardId))?.tabId ?? null;
  const tab = tabId === null ? null : await browser.tabs.get(tabId);
  if (!tab || tab.discarded) return null;
  quiet(browser.tabs.warmup(tab.id));
  return (await grab(tab)).image ?? null;
}

async function activateCard(cardId, windowId) {
  const card = await findCard(cardId);
  if (!card) return false;
  const tabId = card.tabId ?? (await cards.wakeCard(cardId, windowId));
  if (tabId === null) return false;
  const tab = await browser.tabs.update(tabId, { active: true });
  if (tab.windowId !== windowId) await browser.windows.update(tab.windowId, { focused: true });
  return true;
}

async function closeCard(cardId) {
  const card = await findCard(cardId);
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

// A page is photographed when it is left. One that loads while nobody looks (Ctrl+click, or
// the map is open) was never left, so it gets its picture half a second after loading.
async function captureUnseen(tabId) {
  const tab = await browser.tabs.get(tabId);
  if (!tab.active && tab.status === 'complete') await captureCard(tab);
}

// --- Events -----------------------------------------------------------------

async function onActivated({ tabId, previousTabId, windowId }) {
  const [tab, previous] = await Promise.all([
    browser.tabs.get(tabId),
    previousTabId === undefined ? null : browser.tabs.get(previousTabId).catch(() => null),
  ]);
  // Before anything that can take long: who comes late would overwrite a newer page.
  if (!isCanvas(tab)) await rememberPage(tab);
  scheduleUnload();
  if (previous && !isCanvas(previous)) {
    // An unused new tab is not on the map, so nobody could find it again: close it. A tab
    // with a card has shown a page before and can go back to it.
    const unused = isBlank(previous.url) && cards.isUnused(previous) && previous.status === 'complete';
    if (unused && !(await cards.cardForTab(previous.id))) quiet(browser.tabs.remove(previous.id));
    else if (previous.id !== photographed) quiet(captureCard(previous));
  }
  photographed = undefined;
  await getCanvasTab(windowId); // have the map ready before anyone asks for it
}

browser.tabs.onCreated.addListener((tab) => void (isCanvas(tab) || quiet(cards.ensureCard(tab))));
browser.tabs.onRemoved.addListener((tabId, { isWindowClosing }) =>
  void quiet(isWindowClosing ? cards.sleepCard(tabId) : cards.removeCard(tabId)));
browser.tabs.onUpdated.addListener((tabId, change, tab) => {
  if (isCanvas(tab)) return void quiet(cards.removeCard(tabId));
  if ('audible' in change) cards.notify();
  if ('title' in change || 'url' in change) quiet(cards.updateCard(tabId, change));
  else if (change.status === 'loading') quiet(cards.ensureCard(tab));
  if (change.status === 'complete' && !tab.active) setTimeout(() => quiet(captureUnseen(tabId)), 500);
}, { properties: ['title', 'url', 'audible', 'status'] });
browser.tabs.onActivated.addListener((info) => void quiet(onActivated(info)));
browser.commands.onCommand.addListener(onCommand);
browser.action.onClicked.addListener((tab) => onCommand('toggle-map', tab)); // the button, or a pinch

async function start() {
  await cards.reattachAll();
  for (const tab of await browser.tabs.query({})) {
    if (isCanvas(tab)) continue;
    const card = await cards.ensureCard(tab);
    if (tab.active) await quiet(onActivated({ tabId: tab.id, windowId: tab.windowId }));
    // Version 0.1 left empty pages behind, which no map shows. Not about:blank: a tab that is
    // being restored says that too.
    else if (!card && /^about:(home|newtab)$/.test(tab.url)) quiet(browser.tabs.remove(tab.id));
  }
}
browser.runtime.onStartup.addListener(() => void quiet(start()));
browser.runtime.onInstalled.addListener(async ({ reason, previousVersion }) => {
  await quiet(start());
  // Version 0.1 put every page in one endless row.
  if (reason === 'update' && previousVersion?.startsWith('0.1.')) await quiet(cards.tidyCards({ onlyIfUntouched: true }));
});

const handlers = {
  [MSG.GET_STATE]: (_m, { windowId }) => getState(windowId),
  [MSG.PREPARE_CARD]: (m) => prepareCard(m.cardId),
  [MSG.ACTIVATE_CARD]: (m, { windowId }) => activateCard(m.cardId, windowId),
  [MSG.MOVE_CARD]: (m) => cards.moveCard(m.cardId, m.x, m.y),
  [MSG.TIDY]: () => cards.tidyCards(),
  [MSG.CLOSE_CARD]: (m) => closeCard(m.cardId),
  [MSG.CLOSE_LAST]: async (_m, { windowId }) => {
    const page = await lastPage(windowId);
    if (page) await browser.tabs.remove(page.id);
  },
  [MSG.OPEN_PAGE]: (m, { windowId }) => cards.openCard(m, windowId),
  [MSG.SAVE_SETTINGS]: (m) => applySettings(m.settings),
  [MSG.BLOCK_SITE]: async (m) => {
    const settings = await loadSettings();
    return applySettings({ ...settings, blocklist: [...settings.blocklist, (await findCard(m.cardId))?.url ?? ''] });
  },
};
browser.runtime.onMessage.addListener((m, sender) => {
  if (!sender.tab || !isCanvas(sender.tab)) return undefined;
  return handlers[m.type]?.(m, sender.tab);
});

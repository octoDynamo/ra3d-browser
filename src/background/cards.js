// Cards and their tabs. Tab ids change on every restart, so each tab carries its
// cardId in the session store, and that value (never the tab id) is the identity.
import { isCapturable } from '../shared/sensitive.js';
import { MSG } from '../shared/messages.js';
import { placeNewCard } from './layout.js';
import { deleteThumb, loadLayout, saveLayout } from './store.js';

export const CANVAS_URL = () => browser.runtime.getURL('canvas.html');
export const isCanvas = (tab) => (tab?.url ?? '').startsWith(CANVAS_URL());

const storedId = (tabId) => browser.sessions.getTabValue(tabId, 'cardId').catch(() => undefined);
const byTab = (layout, tabId) => Object.values(layout.cards).find((c) => c.tabId === tabId);

/** Tells open maps that something changed. No map open is not an error. */
export const notify = (extra = {}) =>
  browser.runtime.sendMessage({ type: MSG.CARDS_CHANGED, ...extra }).catch(() => {});

// Every change is load -> edit -> save, so two at once would lose one. This
// queue runs them one after another. An edit returns null when it changed nothing.
let queue = Promise.resolve();
function mutate(edit, { attach = true } = {}) {
  const run = queue.then(async () => {
    if (attach) await attachOnce();
    const layout = await loadLayout();
    const result = await edit(layout);
    if (result !== null) {
      await saveLayout(layout);
      notify();
    }
    return result;
  });
  queue = run.catch(() => {});
  return run;
}

// storage.session is emptied when the browser restarts, which is exactly when
// the saved tab ids stop being true.
async function attachOnce() {
  const { attached } = await browser.storage.session.get('attached');
  if (attached) return;
  const layout = await loadLayout();
  await attachAll(layout);
  await saveLayout(layout);
  await browser.storage.session.set({ attached: true });
}

async function attachAll(layout) {
  for (const card of Object.values(layout.cards)) card.tabId = null;
  for (const tab of await browser.tabs.query({})) {
    const card = layout.cards[await storedId(tab.id)];
    if (card) card.tabId = tab.id;
  }
  for (const card of Object.values(layout.cards)) {
    // Nothing can reopen an about: page, so it cannot sleep.
    if (card.tabId === null && !isCapturable(card.url)) drop(layout, card);
  }
}

function drop(layout, card) {
  delete layout.cards[card.cardId];
  deleteThumb(card.cardId).catch(() => {});
}

/** Re-links saved cards to the tabs that exist now; cards without one sleep. */
export const reattachAll = () => mutate(attachAll, { attach: false });

async function ensureIn(layout, tab) {
  let cardId = await storedId(tab.id);
  let card = layout.cards[cardId];
  const linked = byTab(layout, tab.id);
  if (card && card === linked) return card;

  // "Duplicate tab" copies session values too: two live tabs, one id.
  if (card && card.tabId !== null && (await storedId(card.tabId)) === cardId) {
    card = undefined;
    cardId = undefined;
  }
  if (card) {
    // A restored tab can get its saved id back after we already gave it a new card.
    if (linked) drop(layout, linked);
    card.tabId = tab.id;
    return card;
  }
  cardId ??= crypto.randomUUID();
  const opener = tab.openerTabId === undefined ? undefined : await storedId(tab.openerTabId);
  const parentId = layout.cards[opener] ? opener : null;
  card = {
    cardId, tabId: tab.id, ...placeNewCard(Object.values(layout.cards), parentId),
    title: tab.title ?? '', url: tab.url ?? '', parentId, updatedAt: Date.now(),
  };
  layout.cards[cardId] = card;
  await browser.sessions.setTabValue(tab.id, 'cardId', cardId);
  return card;
}

/** The tab's card, created next to its opener's card when it has none. */
export const ensureCard = (tab) => mutate((layout) => ensureIn(layout, tab));

/** A closed page loses its card. */
export const removeCard = (tabId) =>
  mutate((layout) => {
    const card = byTab(layout, tabId);
    if (!card) return null;
    drop(layout, card);
  });

/** A closed window keeps its cards, asleep. */
export const sleepCard = (tabId) =>
  mutate((layout) => {
    const card = byTab(layout, tabId);
    if (!card) return null;
    if (isCapturable(card.url)) card.tabId = null;
    else drop(layout, card);
  });

export const updateCard = (tabId, { title, url }) =>
  mutate(async (layout) => {
    const tab = await browser.tabs.get(tabId).catch(() => null);
    if (!tab || isCanvas(tab)) return null;
    const card = await ensureIn(layout, tab);
    Object.assign(card, { title: title ?? card.title, url: url ?? card.url, updatedAt: Date.now() });
  });

export const moveCard = (cardId, x, y) =>
  mutate((layout) => {
    const card = layout.cards[cardId];
    if (!card || !Number.isFinite(x) || !Number.isFinite(y)) return null;
    Object.assign(card, { x, y });
  });

/** Deletes a sleeping card, which has no tab whose closing would do it. */
export const forgetCard = (cardId) =>
  mutate((layout) => (layout.cards[cardId] ? drop(layout, layout.cards[cardId]) : null));

/** Reopens a sleeping card in a new background tab and returns that tab's id. */
export const wakeCard = (cardId, windowId) =>
  mutate(async (layout) => {
    const card = layout.cards[cardId];
    if (!card || !isCapturable(card.url)) return null;
    const tab = await browser.tabs.create({ url: card.url, windowId, active: false });
    await browser.sessions.setTabValue(tab.id, 'cardId', cardId);
    card.tabId = tab.id;
    return tab.id;
  });

export const getCards = async () => (await queue, Object.values((await loadLayout()).cards));
export const cardForTab = async (tabId) => (await queue, byTab(await loadLayout(), tabId) ?? null);

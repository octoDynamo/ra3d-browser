// Cards and their tabs. Tab ids change on every restart, so each tab carries its
// cardId in the session store, and that value (never the tab id) is the identity.
import { isBlank, isCapturable } from '../shared/sensitive.js';
import { MSG } from '../shared/messages.js';
import { isFree, isUntouched, placeNewCard, tidy, tubeFor } from './layout.js';
import { deleteThumb, loadLayout, saveLayout } from './store.js';

export const CANVAS_URL = () => browser.runtime.getURL('canvas.html');
export const isCanvas = (tab) => (tab?.url ?? '').startsWith(CANVAS_URL());

/** A new tab without a page gets no card, or the map would fill up with them. A tab that is
 *  still loading its page says about:blank too, and so does one that a page opened. */
export const isUnused = ({ url, status, openerTabId }) =>
  isBlank(url) && !(url === 'about:blank' && (status === 'loading' || openerTabId !== undefined));

/** Only web addresses are ever opened again. Others can be pictures, megabytes long. */
const shorten = (url) => (isCapturable(url) ? url : url.slice(0, 100));

const storedId = (tabId) => browser.sessions.getTabValue(tabId, 'cardId').catch(() => undefined);
const byTab = (layout, tabId) => Object.values(layout.cards).find((c) => c.tabId === tabId);

/** Tells open maps that something changed. No map open is not an error. */
export const notify = (extra = {}) =>
  browser.runtime.sendMessage({ type: MSG.CARDS_CHANGED, ...extra }).catch(() => {});

// Every change is load -> edit -> save, so two at once would lose one. This queue runs
// them one after another. Reading goes through it too, so nobody sees a half-made change.
let queue = Promise.resolve();
function mutate(edit, { attach = true } = {}) {
  const run = queue.then(async () => {
    if (attach) await attachOnce();
    const layout = await loadLayout();
    const before = JSON.stringify(layout);
    const result = await edit(layout);
    if (JSON.stringify(layout) !== before) {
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
    if (isBlank(card.url) || (card.tabId === null && !isCapturable(card.url))) drop(layout, card);
    // Cards from before version 0.3 have no colour yet.
    card.tube ??= tubeFor(Object.values(layout.cards), card.parentId);
  }
}

function drop(layout, card) {
  delete layout.cards[card.cardId];
  deleteThumb(card.cardId).catch(() => {});
}

/** Re-links saved cards to the tabs that exist now; cards without one sleep. */
export const reattachAll = () => mutate(attachAll, { attach: false });

// Ctrl+Shift+T brings a closed tab back together with its cardId. Remembering where the
// last few closed cards were lets them return to the same place.
const closedCards = async () => (await browser.storage.session.get('closed')).closed ?? {};
async function rememberPlace({ cardId, x, y, parentId }) {
  const recent = Object.entries(await closedCards()).slice(-24);
  await browser.storage.session.set({ closed: Object.fromEntries([...recent, [cardId, { x, y, parentId }]]) });
}

/** The tab's card, created when missing. Null for an unused tab. */
async function ensureIn(layout, tab) {
  let cardId = await storedId(tab.id);
  const linked = byTab(layout, tab.id);
  const owner = layout.cards[cardId];
  // "Duplicate tab" copies the stored id too. The original keeps it, the copy gets its own.
  if (owner && owner !== linked && owner.tabId !== null && (await storedId(owner.tabId)) === cardId) {
    cardId = undefined;
  }
  if (linked && (cardId ?? linked.cardId) === linked.cardId) {
    if (!cardId) await browser.sessions.setTabValue(tab.id, 'cardId', linked.cardId);
    return linked;
  }
  // A restored tab can get its saved id back after we already gave it a new card.
  if (linked) drop(layout, linked);
  if (layout.cards[cardId]) {
    layout.cards[cardId].tabId = tab.id;
    return layout.cards[cardId];
  }
  if (isUnused(tab)) return null;

  cardId ??= crypto.randomUUID();
  const others = Object.values(layout.cards);
  const closed = (await closedCards())[cardId];
  const opener = tab.openerTabId === undefined ? undefined : await storedId(tab.openerTabId);
  const parentId = [closed?.parentId, opener].find((id) => layout.cards[id]) ?? null;
  const { x, y } = closed && isFree(others, closed) ? closed : placeNewCard(others, parentId);
  return addCard(layout, tab, { cardId, x, y, parentId, title: tab.title ?? '', url: shorten(tab.url) });
}

async function addCard(layout, tab, { cardId, x, y, parentId, title, url }) {
  const tube = tubeFor(Object.values(layout.cards), parentId);
  const card = { cardId, tabId: tab.id, x, y, title, url, parentId, tube, updatedAt: Date.now() };
  layout.cards[cardId] = card;
  await browser.sessions.setTabValue(tab.id, 'cardId', cardId);
  return card;
}

/** The tab's card, created next to its opener's card when it has none. */
export const ensureCard = (tab) => mutate((layout) => ensureIn(layout, tab));

/** A closed page loses its card. */
export const removeCard = (tabId) =>
  mutate(async (layout) => {
    const card = byTab(layout, tabId);
    if (!card) return;
    await rememberPlace(card);
    drop(layout, card);
  });

/** A closed window keeps its cards, asleep. */
export const sleepCard = (tabId) =>
  mutate((layout) => {
    const card = byTab(layout, tabId);
    if (!card) return;
    if (isCapturable(card.url)) card.tabId = null;
    else drop(layout, card);
  });

export const updateCard = (tabId, { title, url }) =>
  mutate(async (layout) => {
    const tab = await browser.tabs.get(tabId).catch(() => null);
    if (!tab || isCanvas(tab)) return;
    const card = await ensureIn(layout, tab);
    // A tab being restored is blank for a moment; its card must keep the real address.
    if (card && !isBlank(tab.url)) Object.assign(card, { title: title ?? card.title, url: shorten(url ?? card.url), updatedAt: Date.now() });
  });

export const moveCard = (cardId, x, y) =>
  mutate((layout) => {
    const card = layout.cards[cardId];
    if (card && Number.isFinite(x) && Number.isFinite(y)) Object.assign(card, { x, y });
  });

export const tidyCards = ({ onlyIfUntouched = false } = {}) =>
  mutate((layout) => {
    const all = Object.values(layout.cards);
    if (!onlyIfUntouched || isUntouched(all)) tidy(all);
  });

/** Deletes a sleeping card, which has no tab whose closing would do it. */
export const forgetCard = (cardId) =>
  mutate((layout) => void (layout.cards[cardId] && drop(layout, layout.cards[cardId])));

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

/**
 * Opens a new page behind the map. Its card is there at once, before anything is loaded, so
 * that the map can zoom into it meanwhile.
 * @param {{url?: string, text?: string, title?: string}} target an address, or a text to search for
 * @returns {Promise<string|null>} the cardId
 */
export const openCard = ({ url, text, title }, windowId) =>
  mutate(async (layout) => {
    if (!text && !isCapturable(url)) return null;
    const tab = await browser.tabs.create({ windowId, active: false, ...(text ? {} : { url }) });
    if (text) await browser.search.query({ text, tabId: tab.id });
    const place = placeNewCard(Object.values(layout.cards), null);
    const card = await addCard(layout, tab, {
      cardId: crypto.randomUUID(), ...place, parentId: null, title: title ?? text ?? '', url: text ? '' : shorten(url),
    });
    return card.cardId;
  });

export const getCards = () => mutate((layout) => Object.values(layout.cards));
export const cardForTab = (tabId) => mutate((layout) => byTab(layout, tabId) ?? null);

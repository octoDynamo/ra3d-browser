import 'fake-indexeddb/auto';
import { beforeEach, expect, test } from 'vitest';
import { fakeBrowser } from './fake-browser.js';
import * as cards from '../src/background/cards.js';
import { getThumb, loadLayout, putThumb, saveLayout } from '../src/background/store.js';

const tab = (id, over = {}) => ({ id, windowId: 1, url: `https://site${id}.com/`, title: `t${id}`, ...over });
const saved = (cardId, tabId, over = {}) =>
  ({ cardId, tabId, x: 0, y: 0, title: '', url: 'https://a.com/', parentId: null, updatedAt: 0, ...over });

let b;
beforeEach(() => (b = fakeBrowser([tab(1), tab(2, { openerTabId: 1 })])));

test('a new tab gets a card and a stored id', async () => {
  const card = await cards.ensureCard(b._tabs[0]);
  expect(b.sessions.setTabValue).toHaveBeenCalledWith(1, 'cardId', card.cardId);
  expect((await loadLayout()).cards[card.cardId]).toMatchObject({ tabId: 1, x: 0, y: 0 });
});
test('a tab opened from another gets its parent', async () => {
  const parent = await cards.ensureCard(b._tabs[0]);
  expect((await cards.ensureCard(b._tabs[1])).parentId).toBe(parent.cardId);
});
test('simultaneous changes do not overwrite each other', async () => {
  await Promise.all([cards.ensureCard(b._tabs[0]), cards.ensureCard(b._tabs[1]), cards.ensureCard(b._tabs[0])]);
  expect(await cards.getCards()).toHaveLength(2);
});
test('removeCard deletes the card and its thumbnail', async () => {
  const { cardId } = await cards.ensureCard(b._tabs[0]);
  await putThumb(cardId, new Blob(['x']));
  await cards.removeCard(1);
  expect(await cards.getCards()).toEqual([]);
  expect(await getThumb(cardId)).toBe(null);
});
test('restart: card A follows its tab from id 5 to id 17', async () => {
  b = fakeBrowser([tab(17)]);
  b._values.set(17, 'A');
  await saveLayout({ cards: { A: saved('A', 5, { x: 70 }) } });
  await cards.reattachAll();
  expect((await loadLayout()).cards.A).toMatchObject({ tabId: 17, x: 70 });
});
test('restart: a card without a tab sleeps, but an about: page is dropped', async () => {
  await saveLayout({ cards: { A: saved('A', 5), B: saved('B', 6, { url: 'about:config' }) } });
  await cards.reattachAll();
  const { cards: left } = await loadLayout();
  expect(left.A.tabId).toBe(null);
  expect(left.B).toBeUndefined();
});
test('restart: stale tab ids are cleared even when the first event is not startup', async () => {
  await saveLayout({ cards: { A: saved('A', 1) } }); // id 1 now belongs to an unrelated tab
  const card = await cards.ensureCard(b._tabs[0]);
  expect(card.cardId).not.toBe('A');
  expect((await loadLayout()).cards.A.tabId).toBe(null);
});
test('a saved id that arrives late replaces the temporary card', async () => {
  await saveLayout({ cards: { A: saved('A', 5, { x: 70 }) } });
  await cards.ensureCard(b._tabs[0]);
  b._values.set(1, 'A');
  await cards.updateCard(1, { title: 'restored' });
  expect(await cards.getCards()).toMatchObject([{ cardId: 'A', tabId: 1, x: 70, title: 'restored' }]);
});
test('a duplicated tab gets its own card', async () => {
  const a = await cards.ensureCard(b._tabs[0]);
  b._values.set(2, a.cardId);
  expect((await cards.ensureCard(b._tabs[1])).cardId).not.toBe(a.cardId);
  expect(await cards.getCards()).toHaveLength(2);
});
test('sleeping and waking keeps the same card', async () => {
  const { cardId } = await cards.ensureCard(b._tabs[0]);
  await cards.sleepCard(1);
  expect((await loadLayout()).cards[cardId].tabId).toBe(null);
  const tabId = await cards.wakeCard(cardId, 1);
  await cards.ensureCard(b._tabs.find((t) => t.id === tabId)); // the onCreated event
  expect(await cards.getCards()).toMatchObject([{ cardId, tabId }]);
});
test('a blank new tab gets no card until it shows a page', async () => {
  b = fakeBrowser([tab(1), tab(2, { url: 'about:newtab', openerTabId: 1 })]);
  const parent = await cards.ensureCard(b._tabs[0]);
  expect(await cards.ensureCard(b._tabs[1])).toBe(null);
  await cards.updateCard(2, { title: 'New Tab' });
  expect(await cards.getCards()).toHaveLength(1);
  b._tabs[1].url = 'https://site2.com/';
  await cards.updateCard(2, { url: 'https://site2.com/' });
  expect(await cards.getCards()).toMatchObject([{ tabId: 1 }, { tabId: 2, parentId: parent.cardId }]);
});
test.each([
  ['a page that is still loading', { status: 'loading', title: 'site2.com/slow' }],
  ['a window that a page opened and fills itself', { status: 'complete', openerTabId: 1 }],
])('%s has a card although its address is about:blank', async (_name, over) => {
  b = fakeBrowser([tab(1), tab(2, { url: 'about:blank', ...over })]);
  expect(await cards.ensureCard(b._tabs[1])).toMatchObject({ tabId: 2 });
});
test('a tab that is blank while it is being restored keeps its card and address', async () => {
  const { cardId } = await cards.ensureCard(b._tabs[0]);
  b._tabs[0].url = 'about:blank';
  await cards.updateCard(1, { url: 'about:blank', title: '' });
  expect(await cards.getCards()).toMatchObject([{ cardId, url: 'https://site1.com/', title: 't1' }]);
});
test('a closed page that is reopened returns to its place, with one card', async () => {
  const { cardId } = await cards.ensureCard(b._tabs[0]);
  await cards.moveCard(cardId, 777, 333);
  await cards.removeCard(1);
  b._tabs.push(tab(9));
  await cards.ensureCard(b._tabs[2]); // it looks like a new tab at first...
  b._values.set(9, cardId); // ...then Firefox gives it its old id back
  await cards.updateCard(9, { title: 'again' });
  expect(await cards.getCards()).toMatchObject([{ cardId, tabId: 9, x: 777, y: 333, title: 'again' }]);
});
test('a duplicate whose id arrives late keeps the card it already has', async () => {
  const original = await cards.ensureCard(b._tabs[0]);
  const copy = await cards.ensureCard(b._tabs[1]);
  b._values.set(2, original.cardId);
  await cards.updateCard(2, { title: 'copy' });
  const all = await cards.getCards();
  expect(all.map((c) => [c.cardId, c.tabId])).toEqual([[original.cardId, 1], [copy.cardId, 2]]);
  expect(b._values.get(2)).toBe(copy.cardId);
});
test('a change that changes nothing is not saved and wakes no map', async () => {
  await cards.ensureCard(b._tabs[0]);
  b.runtime.sendMessage.mockClear();
  b.storage.local.set.mockClear();
  await cards.ensureCard(b._tabs[0]);
  await cards.removeCard(999);
  await cards.getCards();
  expect(b.storage.local.set).not.toHaveBeenCalled();
  expect(b.runtime.sendMessage).not.toHaveBeenCalled();
});
test('the one-time tidy leaves a hand-made layout alone', async () => {
  await b.storage.session.set({ attached: true });
  const row = (ids) => ({ cards: Object.fromEntries(ids.map((id, i) => [id, saved(id, null, { x: i * 360 })])) });
  await saveLayout(row(['a', 'b', 'c', 'd', 'e', 'f']));
  await cards.tidyCards({ onlyIfUntouched: true });
  expect(Math.max(...(await cards.getCards()).map((c) => c.x))).toBe(3 * 360);
  await cards.moveCard('a', 12, 34);
  await cards.tidyCards({ onlyIfUntouched: true });
  expect((await cards.getCards())[0]).toMatchObject({ x: 12, y: 34 });
});
test('a page opened from the map has its card at once, before anything is loaded', async () => {
  await cards.ensureCard(b._tabs[0]);
  const cardId = await cards.openCard({ url: 'https://new.example/', title: 'New' }, 1);
  expect(b.tabs.create).toHaveBeenCalledWith({ windowId: 1, active: false, url: 'https://new.example/' });
  const tabId = b._tabs.at(-1).id;
  expect((await cards.getCards()).find((c) => c.cardId === cardId)).toMatchObject({ tabId, title: 'New', url: 'https://new.example/', parentId: null });
  await cards.ensureCard(b._tabs.at(-1)); // the onCreated event
  expect(await cards.getCards()).toHaveLength(2);
});
test('a search gets a card that is called like the search', async () => {
  const cardId = await cards.openCard({ text: 'night trains' }, 1);
  const tab = b._tabs.at(-1);
  expect(b.search.query).toHaveBeenCalledWith({ text: 'night trains', tabId: tab.id });
  expect(await cards.getCards()).toMatchObject([{ cardId, tabId: tab.id, title: 'night trains' }]);
});
test.each(['javascript:alert(1)', 'file:///C:/a.txt', 'about:config', undefined])('openCard refuses %s', async (url) => {
  expect(await cards.openCard({ url }, 1)).toBe(null);
  expect(b.tabs.create).not.toHaveBeenCalled();
});
test('cards from an older version get a colour when ra3d starts', async () => {
  b = fakeBrowser([]);
  await saveLayout({ cards: { A: saved('A', 5), B: saved('B', 6), C: saved('C', 7, { parentId: 'B' }) } });
  await cards.reattachAll();
  expect(Object.values((await loadLayout()).cards).map((c) => c.tube)).toEqual([0, 1, 1]);
});

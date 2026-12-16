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

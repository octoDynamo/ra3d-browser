import 'fake-indexeddb/auto';
import { beforeEach, expect, test } from 'vitest';
import { fakeBrowser } from './fake-browser.js';
import * as store from '../src/background/store.js';

beforeEach(() => fakeBrowser());

test('thumbnail round-trip, missing and delete', async () => {
  await store.putThumb('a', new Blob(['hello']));
  expect(await (await store.getThumb('a')).text()).toBe('hello');
  expect(await store.getThumb('missing')).toBe(null);
  await store.deleteThumb('a');
  expect(await store.getThumb('a')).toBe(null);
});
test('layout defaults to empty and persists', async () => {
  expect(await store.loadLayout()).toEqual({ cards: {} });
  await store.saveLayout({ cards: { a: { cardId: 'a' } } });
  expect((await store.loadLayout()).cards.a.cardId).toBe('a');
});
test('settings are defaulted and clamped', async () => {
  expect(await store.loadSettings()).toEqual({ keepInMemory: 8, blocklist: [] });
  await browser.storage.local.set({ settings: { keepInMemory: 99 } });
  expect((await store.loadSettings()).keepInMemory).toBe(30);
  await store.saveSettings({ keepInMemory: 'junk', blocklist: null });
  expect(await store.loadSettings()).toEqual({ keepInMemory: 8, blocklist: [] });
});

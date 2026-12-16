import 'fake-indexeddb/auto';
import { beforeEach, expect, test, vi } from 'vitest';
import { fakeBrowser } from './fake-browser.js';
import { ensureCard, removeCard } from '../src/background/cards.js';
import { getThumb, saveSettings } from '../src/background/store.js';
import { captureCard } from '../src/background/thumbnails.js';

const page = { id: 1, windowId: 1, url: 'https://a.com/', title: 'a' };
const JPEG = 'data:image/jpeg;base64,AAAA';
Uint8Array.fromBase64 ??= (text) => Uint8Array.from(Buffer.from(text, 'base64')); // Node 22 lacks it
let b, card;

beforeEach(async () => {
  b = fakeBrowser([{ ...page }]);
  card = await ensureCard(b._tabs[0]);
  globalThis.createImageBitmap = vi.fn(async () => ({ width: 1600, height: 1000, close() {} }));
  globalThis.OffscreenCanvas = class {
    constructor(w, h) { Object.assign(this, { width: w, height: h }); }
    getContext() { return { drawImage() {} }; }
    async convertToBlob(o) { return new Blob([`${this.width}x${this.height} ${o.type}`]); }
  };
});

test('saves a 320px WebP', async () => {
  b.tabs.captureTab.mockResolvedValue(JPEG);
  expect(await captureCard(page)).toBe('saved');
  expect(await (await getThumb(card.cardId)).text()).toBe('320x200 image/webp');
});
test.each([
  ['about: page', { url: 'about:config' }],
  ['private window', { incognito: true }],
  ['unloaded tab', { discarded: true }],
])('skips %s without capturing', async (_name, over) => {
  expect(await captureCard({ ...page, ...over })).toBe('skipped');
  expect(b.tabs.captureTab).not.toHaveBeenCalled();
});
test('skips a blocked site', async () => {
  await saveSettings({ blocklist: ['a.com'] });
  expect(await captureCard(page)).toBe('skipped');
  expect(b.tabs.captureTab).not.toHaveBeenCalled();
});
test('a rejected capture is a result, not an error', async () => {
  b.tabs.captureTab.mockRejectedValue(new Error('no'));
  expect(await captureCard(page)).toBe('failed');
});
test('page moved to a blocked site during capture: image discarded', async () => {
  await saveSettings({ blocklist: ['bank.com'] });
  b.tabs.captureTab.mockImplementation(async () => ((b._tabs[0].url = 'https://bank.com/'), JPEG));
  expect(await captureCard(page)).toBe('skipped');
  expect(await getThumb(card.cardId)).toBe(null);
});
test('tab closed during capture leaves nothing behind', async () => {
  b.tabs.captureTab.mockImplementation(async () => (await removeCard(1), JPEG));
  expect(await captureCard(page)).toBe('skipped');
  expect(await getThumb(card.cardId)).toBe(null);
});

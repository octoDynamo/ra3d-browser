import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { getCanvasTab, sendToMap } from '../src/background/map-tab.js';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());
const mapThat = (sendMessage) => (globalThis.browser = { tabs: { sendMessage: vi.fn(sendMessage) } });

test('a map that is not listening yet is asked again until it answers', async () => {
  let calls = 0;
  mapThat(async () => {
    calls += 1;
    if (calls < 4) throw new Error('Receiving end does not exist');
    return 'ready';
  });
  const answer = sendToMap(7, { type: 'enter-map' });
  await vi.advanceTimersByTimeAsync(200);
  expect(await answer).toBe('ready');
});
test('a map that never answers does not hold up the next key press', async () => {
  const b = mapThat(() => new Promise(() => {}));
  const answer = sendToMap(7, { type: 'exit-map' });
  await vi.advanceTimersByTimeAsync(3000);
  expect(await answer).toBe(null);
  expect(b.tabs.sendMessage).toHaveBeenCalledTimes(1);
});
test('a map that is gone is given up, and not asked for ever', async () => {
  const b = mapThat(async () => Promise.reject(new Error('Invalid tab ID')));
  const answer = sendToMap(7, { type: 'exit-map' });
  await vi.advanceTimersByTimeAsync(3000);
  expect(await answer).toBe(null);
  const { calls } = b.tabs.sendMessage.mock;
  const before = calls.length;
  await vi.advanceTimersByTimeAsync(5000);
  expect(calls.length - before).toBeLessThanOrEqual(1);
});
test('a second map is never made, not even while the first one has no address yet', async () => {
  const tabs = [];
  const b = (globalThis.browser = {
    runtime: { getURL: (path) => `moz-extension://id/${path}` },
    windows: { get: vi.fn(async () => ({ type: 'normal' })) },
    tabs: {
      query: vi.fn(async () => [...tabs]),
      remove: vi.fn(async (ids) => ids.forEach((id) => tabs.splice(tabs.findIndex((t) => t.id === id), 1))),
      create: vi.fn(async () => {
        const tab = { id: 50 + tabs.length, url: 'about:blank', active: false, discarded: false };
        tabs.push(tab);
        return tab;
      }),
    },
  });
  expect(await getCanvasTab(3)).toBe(50);
  expect(await getCanvasTab(3)).toBe(50); // asked again before it has loaded
  expect(b.tabs.create).toHaveBeenCalledTimes(1);
  tabs.length = 0; // lost
  tabs.push({ id: 7, url: 'https://a.example/', active: true });
  expect(await getCanvasTab(3)).toBe(51);
});

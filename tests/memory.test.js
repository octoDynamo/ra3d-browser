import { expect, test } from 'vitest';
import { pickTabsToDiscard } from '../src/background/memory.js';

const tab = (id, over = {}) => ({
  id, lastAccessed: id, active: false, pinned: false, audible: false, discarded: false, isCanvas: false, ...over,
});
const twelve = (over = {}) => Array.from({ length: 12 }, (_, i) => tab(i + 1, over[i + 1]));

test('unloads the least recently used beyond keep', () => {
  expect(pickTabsToDiscard(twelve(), 8)).toEqual([1, 2, 3, 4]);
});
test('never picks active, pinned, audible or canvas tabs', () => {
  const tabs = twelve({ 1: { active: true }, 2: { pinned: true }, 3: { audible: true }, 4: { isCanvas: true } });
  expect(pickTabsToDiscard(tabs, 8)).toEqual([5, 6, 7]);
});
test('already unloaded tabs are neither counted nor returned', () => {
  expect(pickTabsToDiscard(twelve({ 1: { discarded: true }, 2: { discarded: true } }), 8)).toEqual([3, 4]);
});
test('nothing to do when keep covers everything', () => {
  expect(pickTabsToDiscard(twelve(), 12)).toEqual([]);
  expect(pickTabsToDiscard([], 8)).toEqual([]);
});

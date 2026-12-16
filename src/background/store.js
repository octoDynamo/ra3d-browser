// Persistence. Thumbnails are blobs, so they live in IndexedDB; layout and
// settings are small JSON, so they live in storage.local.
import { KEEP_DEFAULT, KEEP_MAX, KEEP_MIN } from '../shared/types.js';

/** @type {Promise<IDBDatabase>|undefined} */
let dbPromise;

const asPromise = (req) =>
  new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

function openDb() {
  if (!dbPromise) {
    const req = indexedDB.open('ra3d', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('thumbs');
    dbPromise = asPromise(req);
    dbPromise.catch(() => (dbPromise = undefined)); // let the next call retry
  }
  return dbPromise;
}

const thumbs = async (mode) => (await openDb()).transaction('thumbs', mode).objectStore('thumbs');

export const putThumb = async (cardId, blob) => void (await asPromise((await thumbs('readwrite')).put(blob, cardId)));
export const getThumb = async (cardId) => (await asPromise((await thumbs('readonly')).get(cardId))) ?? null;
export const deleteThumb = async (cardId) => void (await asPromise((await thumbs('readwrite')).delete(cardId)));

export async function loadLayout() {
  const { layout } = await browser.storage.local.get('layout');
  return layout ?? { cards: {} };
}
export const saveLayout = (layout) => browser.storage.local.set({ layout });

export function cleanSettings(raw) {
  const n = Math.round(Number(raw?.keepInMemory ?? KEEP_DEFAULT));
  return {
    keepInMemory: Number.isFinite(n) ? Math.min(KEEP_MAX, Math.max(KEEP_MIN, n)) : KEEP_DEFAULT,
    blocklist: Array.isArray(raw?.blocklist) ? raw.blocklist : [],
  };
}
export const loadSettings = async () => cleanSettings((await browser.storage.local.get('settings')).settings);
export const saveSettings = (settings) => browser.storage.local.set({ settings: cleanSettings(settings) });

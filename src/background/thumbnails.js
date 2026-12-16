import { THUMB_W } from '../shared/types.js';
import { isCapturable, isSensitive } from '../shared/sensitive.js';
import { cardForTab, notify } from './cards.js';
import { deleteThumb, loadSettings, putThumb } from './store.js';

async function allowed(tab) {
  if (tab.incognito || tab.discarded || !isCapturable(tab.url)) return false;
  return !isSensitive(tab.url, (await loadSettings()).blocklist);
}

/**
 * Photographs a tab at full size. Never throws.
 * @returns {Promise<{status: 'ok'|'skipped'|'failed', image?: string}>} image is a data: URL
 */
export async function grab(tab) {
  if (!(await allowed(tab))) return { status: 'skipped' };
  try {
    const image = await browser.tabs.captureTab(tab.id, { format: 'jpeg', quality: 80 });
    // The page may have moved to a blocked site while we were capturing.
    if (!(await allowed(await browser.tabs.get(tab.id)))) return { status: 'skipped' };
    return { status: 'ok', image };
  } catch {
    return { status: 'failed' };
  }
}

/** Shrinks a full-size image and stores it, unless the page closed meanwhile. */
export async function saveThumb(tab, image) {
  try {
    const blob = await shrink(image);
    const card = await cardForTab(tab.id);
    if (!card) return 'skipped';
    await putThumb(card.cardId, blob);
    if (!(await cardForTab(tab.id))) {
      await deleteThumb(card.cardId); // closed while we were writing
      return 'skipped';
    }
    notify({ thumb: card.cardId });
    return 'saved';
  } catch {
    return 'failed';
  }
}

export async function captureCard(tab) {
  const { status, image } = await grab(tab);
  return image ? saveThumb(tab, image) : status;
}

async function shrink(dataUrl) {
  // Decoded by hand: fetch(dataUrl) is blocked by our own connect-src 'none'.
  const bytes = Uint8Array.from(atob(dataUrl.slice(dataUrl.indexOf(',') + 1)), (c) => c.charCodeAt(0));
  const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }));
  const scale = Math.min(1, THUMB_W / bitmap.width);
  const canvas = new OffscreenCanvas(Math.round(bitmap.width * scale), Math.round(bitmap.height * scale));
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas.convertToBlob({ type: 'image/webp', quality: 0.7 });
}

// Shared shapes and constants. JSDoc only: the typedefs cost nothing at runtime.

/** @typedef {{ cardId: string, tabId: number|null, x: number, y: number,
 *   title: string, url: string, parentId: string|null, tube: number, updatedAt: number }} Card
 *  A card with tabId null is "sleeping": its page is closed but reopens on click. "tube" is
 *  the number of its neon colour. */
/** @typedef {{ cards: Record<string, Card> }} Layout */
/** @typedef {{ cards: (Card & { elsewhere: boolean, audible: boolean, seen: number })[],
 *   settings: Settings, currentId: string|null }} MapState
 *  What one window's map shows. "elsewhere": the page is open in another window. "seen": when
 *  it was last in front. */
/** @typedef {{ keepInMemory: number, blocklist: string[] }} Settings */

export const CARD_W = 320;
export const CARD_H = 200;
export const GAP = 40;
export const THUMB_W = 320;
export const TUBES = 4; // neon colours: --tube-0 to --tube-3 in canvas.css

export const KEEP_MIN = 2;
export const KEEP_MAX = 30;
export const KEEP_DEFAULT = 8;

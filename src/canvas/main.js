// The map page: holds the view, talks to the background script, runs transitions.
import { getThumb } from '../background/store.js';
import { MSG } from '../shared/messages.js';
import { setupPalette } from './palette.js';
import { setupPointer } from './pointer.js';
import { nodeFor, renderCards } from './render.js';
import { playFlip } from './transition.js';
import { fitAll, reveal, toTransform } from './viewport.js';

const $ = (id) => document.getElementById(id);
const [stage, world, flip] = [$('stage'), $('world'), $('flip')];
const flipImg = flip.querySelector('img');
const ask = (type, data = {}) => browser.runtime.sendMessage({ type, ...data });

let state = { cards: [], settings: null, currentId: null };
const thumbs = new Map(); // cardId -> object URL
let view = { x: 0, y: 0, scale: 1 };
let autoFit = true; // show everything until the user pans or zooms; double-click turns it back on
let busy = false;

// --- View: many events per frame, one style write per frame ------------------

let frame = 0;
function setView(next) {
  view = next;
  frame ||= requestAnimationFrame(applyView);
}
function applyView() {
  cancelAnimationFrame(frame);
  frame = 0;
  world.style.transform = toTransform(view);
}

/** Points the view at everything, or at least at the current card. */
function aim() {
  const current = state.cards.find((c) => c.cardId === state.currentId);
  if (autoFit) view = fitAll(state.cards, innerWidth, innerHeight);
  else if (current) view = reveal(view, current, innerWidth, innerHeight);
  applyView();
}

// --- Data ---------------------------------------------------------------------

async function loadThumb(cardId) {
  const blob = await getThumb(cardId); // same origin, so we read the database directly
  const old = thumbs.get(cardId);
  if (blob) thumbs.set(cardId, URL.createObjectURL(blob));
  else thumbs.delete(cardId);
  if (old) URL.revokeObjectURL(old);
}

const draw = () => {
  renderCards(world, state.cards, thumbs, state.currentId);
  $('empty').hidden = state.cards.length > 0;
};

async function refresh(changedThumb) {
  state = await ask(MSG.GET_STATE);
  const ids = new Set(state.cards.map((c) => c.cardId));
  for (const [id, url] of thumbs) {
    if (ids.has(id)) continue;
    URL.revokeObjectURL(url);
    thumbs.delete(id);
  }
  await Promise.all([...ids].filter((id) => id === changedThumb || !thumbs.has(id)).map(loadThumb));
  // Refitting under the user's eyes would be a jump, so only do it while hidden.
  if (document.visibilityState === 'hidden') aim();
  draw();
}

// Loading one page fires several changes; run one refresh at a time and fold the rest into the next.
let running = null;
let again = false;
const stale = new Set();
function scheduleRefresh(thumb) {
  if (thumb) stale.add(thumb);
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    do {
      again = false;
      const [next] = stale;
      stale.delete(next);
      await refresh(next);
    } while (again || stale.size);
  })().finally(() => (running = null));
  return running;
}

// --- Transitions ----------------------------------------------------------------

const fullRect = () => ({ x: 0, y: 0, width: innerWidth, height: innerHeight });
const shotRect = (cardId) => nodeFor(cardId)?.el.querySelector('.shot').getBoundingClientRect();

const shown = () =>
  document.visibilityState === 'visible'
    ? Promise.resolve()
    : new Promise((r) => document.addEventListener('visibilitychange', r, { once: true }));
const hiddenOr = (ms) =>
  Promise.race([
    new Promise((r) => document.addEventListener('visibilitychange', r, { once: true })),
    new Promise((r) => setTimeout(r, ms)),
  ]);

function toBlobUrl(dataUrl) {
  const bytes = Uint8Array.from(atob(dataUrl.slice(dataUrl.indexOf(',') + 1)), (c) => c.charCodeAt(0));
  return URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' }));
}

async function cover(src) {
  flipImg.hidden = !src;
  if (src) {
    flipImg.src = src;
    await flipImg.decode().catch(() => (flipImg.hidden = true));
  }
  flip.getAnimations().forEach((a) => a.cancel());
  flip.hidden = false;
}
function uncover() {
  flip.hidden = true;
  flip.getAnimations().forEach((a) => a.cancel());
  flipImg.removeAttribute('src');
}

/** Prepares the zoom-out while still hidden; it plays once the tab is shown. */
async function prepareEnter({ cardId, image, palette }) {
  await scheduleRefresh();
  state.currentId = cardId;
  aim();
  draw();
  const src = image && toBlobUrl(image); // full size, for this animation only, never stored
  await cover(src);
  busy = true;
  shown().then(async () => {
    const to = shotRect(cardId);
    if (to) await playFlip(flip, fullRect(), to);
    uncover();
    if (src) URL.revokeObjectURL(src);
    nodeFor(cardId)?.el.focus({ preventScroll: true });
    busy = false;
    if (palette) openPalette();
  });
}

async function exitTo(cardId) {
  if (busy || !nodeFor(cardId)) return;
  busy = true;
  try {
    const from = shotRect(cardId);
    await cover(thumbs.get(cardId));
    await playFlip(flip, fullRect(), from, true);
    const left = hiddenOr(1000);
    if (await ask(MSG.ACTIVATE_CARD, { cardId })) await left;
  } finally {
    uncover();
    busy = false;
  }
}
const exitMap = async () => {
  await scheduleRefresh();
  if (state.currentId) await exitTo(state.currentId);
};

// --- Palette, settings, keyboard ---------------------------------------------------

const openPalette = setupPalette($('palette'), ({ type, value }) => {
  if (type === 'url') ask(MSG.OPEN_URL, { url: value });
  else if (type === 'search') ask(MSG.SEARCH, { text: value });
  else ask(MSG.CLOSE_LAST);
});

const settings = $('settings');
$('settings-open').addEventListener('click', () => {
  $('keep').value = state.settings.keepInMemory;
  $('blocklist').value = state.settings.blocklist.join('\n');
  settings.returnValue = '';
  settings.showModal();
});
settings.addEventListener('close', async () => {
  if (settings.returnValue !== 'save') return;
  const next = { keepInMemory: $('keep').valueAsNumber, blocklist: $('blocklist').value.split('\n') };
  state.settings = await ask(MSG.SAVE_SETTINGS, { settings: next });
});

setupPointer(stage, {
  getView: () => view,
  setView(next) {
    autoFit = false;
    setView(next);
  },
  onCardClick: exitTo,
  onCardMove(cardId, x, y) {
    Object.assign(nodeFor(cardId).card, { x, y });
    ask(MSG.MOVE_CARD, { cardId, x, y });
  },
});

stage.addEventListener('dblclick', (e) => {
  if (e.target !== stage) return;
  autoFit = true;
  aim();
});

world.addEventListener('click', (e) => {
  const action = e.target.dataset.action;
  const cardId = e.target.closest('.card')?.dataset.cardId;
  if (action === 'close') ask(MSG.CLOSE_CARD, { cardId });
  if (action === 'block') ask(MSG.BLOCK_SITE, { cardId });
});

addEventListener('keydown', (e) => {
  if (document.querySelector('dialog[open]')) return;
  if (e.ctrlKey && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    openPalette();
  } else if (e.key === 'Escape') {
    exitMap();
  } else if (e.key === 'Enter' && e.target.matches('.card')) {
    exitTo(e.target.dataset.cardId);
  }
});

// --- Messages ------------------------------------------------------------------------

const { id: myTabId } = await browser.tabs.getCurrent();
browser.runtime.onMessage.addListener((m) => {
  if (m.type === MSG.CARDS_CHANGED) {
    scheduleRefresh(m.thumb);
    return undefined;
  }
  if (m.to !== myTabId) return undefined;
  if (m.type === MSG.ENTER_MAP) return prepareEnter(m).then(() => true);
  if (m.type === MSG.EXIT_MAP) return exitMap(), Promise.resolve(true);
  if (m.type === MSG.OPEN_PALETTE) return openPalette(), Promise.resolve(true);
  return undefined;
});
await scheduleRefresh();
aim();
addEventListener('resize', () => autoFit && aim());

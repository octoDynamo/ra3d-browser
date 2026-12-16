// The map page. It shows what the background script knows and turns what the person does
// into messages. It stays loaded while hidden, so opening the map is only a tab switch.
import { getThumb } from '../background/store.js';
import { toBlob } from '../shared/image.js';
import { MSG } from '../shared/messages.js';
import { CARD_W } from '../shared/types.js';
import { createCamera } from './camera.js';
import { setupPalette } from './palette.js';
import { CLICK_SLOP, setupPointer } from './pointer.js';
import { nodeFor, renderCards } from './render.js';
import { stopAnimations, zoomInto, zoomOut } from './transition.js';
import { fillWith, fitAll, neighbor, reveal, toTransform, zoomAt } from './viewport.js';

const $ = (id) => document.getElementById(id);
const [stage, world, picture] = [$('stage'), $('world'), $('flip')];
const ask = (type, data = {}) => browser.runtime.sendMessage({ type, ...data });

/** @type {import('../shared/types.js').MapState} */
let state = { cards: [], settings: null, currentId: null };
const cardOf = (cardId) => state.cards.find((c) => c.cardId === cardId);
const thumbs = new Map(); // cardId -> object URL of its small picture

// Is the map what this window shows? document.hidden learns that a tab was left only a third
// of a second later, and a person can be back before that. So listen to the browser as well.
const me = await browser.tabs.getCurrent();
let shown = !document.hidden;
let onShown = () => {};
function setShown(now) {
  if (now === shown) return;
  shown = now;
  if (!now) return;
  if (leaving) settle(); // back so soon that the zoom into the page was not cleared away yet
  onShown();
}
browser.tabs.onActivated.addListener(({ tabId, windowId }) => windowId === me.windowId && setShown(tabId === me.id));

// --- View ------------------------------------------------------------------------

// Titles would be too small to read when zoomed out, so they grow in two steps.
const camera = createCamera(world, ({ scale }) => {
  const zoom = scale < 0.35 ? 'farther' : scale < 0.65 ? 'far' : 'near';
  if (world.dataset.zoom !== zoom) world.dataset.zoom = zoom;
});
let autoFit = true; // show everything until the person pans or zooms; Ctrl+0 turns it back on

/** Points the view at everything, or at least at the current card. */
const aimAt = () => {
  const current = cardOf(state.currentId);
  if (autoFit) return fitAll(state.cards, innerWidth, innerHeight);
  return current ? reveal(camera.goal, current, innerWidth, innerHeight) : camera.goal;
};
async function fit() {
  await zooming;
  autoFit = true;
  camera.glide(aimAt());
}
async function zoomBy(factor) {
  await zooming;
  autoFit = false;
  camera.glide(zoomAt(camera.goal, innerWidth / 2, innerHeight / 2, factor));
}

// --- Data --------------------------------------------------------------------------

async function loadThumb(cardId) {
  // Same origin, so we read the database directly. A card without a picture is better than no map.
  const blob = await getThumb(cardId).catch(() => null);
  const old = thumbs.get(cardId);
  if (blob) thumbs.set(cardId, URL.createObjectURL(blob));
  else thumbs.delete(cardId);
  if (old) URL.revokeObjectURL(old);
}

const moves = new Map(); // cardId -> the place it was dropped, until that is saved

async function show(next, changedThumb) {
  for (const card of next.cards) Object.assign(card, moves.get(card.cardId));
  const ids = new Set(next.cards.map((c) => c.cardId));
  for (const [id, url] of thumbs) {
    if (ids.has(id)) continue;
    URL.revokeObjectURL(url);
    thumbs.delete(id);
  }
  await Promise.all([...ids].filter((id) => id === changedThumb || !thumbs.has(id)).map(loadThumb));
  state = next;
  // Refitting under the person's eyes would be a jump, so only do it while nobody looks.
  if (!shown) camera.jump(aimAt());
  renderCards($('cards'), state, thumbs);
  $('empty').hidden = state.cards.length > 0;
}

// Loading one page fires several changes; run one refresh at a time and fold the rest into the next.
let running = null;
let again = false;
const stale = new Set();
function refresh(thumb) {
  if (thumb) stale.add(thumb);
  again = true;
  running ??= (async () => {
    while (again || stale.size) {
      again = false;
      const [next] = stale;
      stale.delete(next);
      await show(await ask(MSG.GET_STATE), next);
    }
  })().finally(() => (running = null));
  return running;
}

// --- Zooming to and from a page -------------------------------------------------------

/** An image that can be drawn at once. */
async function decode(url) {
  const img = new Image();
  img.src = url;
  await img.decode();
  return img;
}
const thumbImage = (cardId) => (thumbs.has(cardId) ? decode(thumbs.get(cardId)).catch(() => null) : null);

// A full-size picture of one page, so that the zoom is sharp. Memory only, never stored.
let sharp = { cardId: null, img: null };
function keepSharp(cardId, dataUrl) {
  const load = async () => {
    const blob = toBlob(await dataUrl);
    const url = blob && URL.createObjectURL(blob);
    return url && decode(url).finally(() => URL.revokeObjectURL(url));
  };
  sharp = { cardId, img: load().catch(() => null) };
}
const prepare = (cardId) => keepSharp(cardId, ask(MSG.PREPARE_CARD, { cardId }));

/** Lays a picture of the whole window over a card, whose own picture is cropped and small. */
function cover({ x, y }, img) {
  picture.style.transform = `translate(${x}px, ${y}px)`;
  picture.style.height = `${(CARD_W * innerHeight) / innerWidth}px`;
  picture.replaceChildren(...(img ? [img] : []));
}

let zooming = null; // the zoom that is running
let leaving = false; // into a page; its last frame stays until the page has taken its place

/** @param {() => Promise<boolean>} run resolves to whether the map was left */
function zoom(run) {
  document.body.classList.add('zooming', 'bare');
  zooming = run().catch((e) => console.error('ra3d:', e)).then((left) => {
    zooming = null;
    if (left !== true) settle();
  });
  return zooming;
}
/** Takes away what a zoom has left behind. */
function settle() {
  leaving = false;
  camera.jump(camera.view);
  stopAnimations(world, picture);
  picture.replaceChildren();
  document.body.classList.remove('zooming', 'bare');
}

/** Gets ready while the page is still there and answers; the zoom plays once the map is shown. */
async function enter({ state: next, from, image, palette }) {
  await zooming;
  settle();
  closeDialogs();
  if (image) keepSharp(from, image);
  await running; // it may still bring an older state
  await show(next);
  const card = cardOf(from);
  if (card) {
    cover(card, await (image ? sharp.img : thumbImage(from)));
    world.style.transform = toTransform(fillWith(card, innerWidth)); // the first frame looks like the page
  }
  if (palette) openPalette({ fromPage: true }); // before the switch, so that not one key is lost
  zoom(async () => {
    await new Promise((resolve) => {
      onShown = resolve;
      setTimeout(resolve, 2000); // should the switch fail, the map must not stay stuck
    });
    document.body.classList.remove('bare'); // the buttons fade in meanwhile
    focusCurrent(); // the keyboard does not have to wait for the zoom
    if (card) await zoomOut(world, picture, card, camera.view);
    return false;
  });
}

async function exitTo(cardId) {
  await zooming;
  const card = cardOf(cardId);
  if (leaving || !card) return;
  if (card.elsewhere) return void ask(MSG.ACTIVATE_CARD, { cardId }); // that window comes to the front
  leaving = true;
  closeDialogs();
  if (sharp.cardId !== cardId) prepare(cardId);
  await zoom(async () => {
    camera.jump(camera.view); // ends a glide
    // The sharp picture if the press on the card left enough time for it; else it takes
    // over from the small one on the way.
    const ready = await Promise.race([sharp.img, null]);
    cover(card, ready ?? (await thumbImage(cardId)));
    if (!ready) sharp.img.then((img) => img && leaving && cover(card, img));
    await zoomInto(world, picture, card, camera.view);
    return ask(MSG.ACTIVATE_CARD, { cardId });
  });
}
async function exitMap() {
  await zooming;
  if (shown) await exitTo(state.currentId);
}

function focusCurrent() {
  if (dialogOpen()) return; // the person is typing there
  nodeFor(state.currentId)?.el.focus({ preventScroll: true });
}

// --- Palette and settings ----------------------------------------------------------------

const dialogOpen = () => document.querySelector('dialog[open]') !== null;
const closeDialogs = () => document.querySelectorAll('dialog[open]').forEach((d) => d.close('cancel'));

let paletteFromPage = false;
const leavePalette = () => {
  if (paletteFromPage) exitMap(); // it was opened on a page, so that is where Esc leads
};
const showPalette = setupPalette($('palette'), ({ type, value }) => {
  if (type === 'url') ask(MSG.OPEN_URL, { url: value });
  else if (type === 'search') ask(MSG.SEARCH, { text: value });
  else ask(MSG.CLOSE_LAST);
}, leavePalette);
function openPalette({ fromPage = false, text } = {}) {
  closeDialogs();
  paletteFromPage = fromPage;
  showPalette(text);
}
/** Alt+K on the map. The second press undoes the first. */
function togglePalette() {
  if (!$('palette').open) return openPalette();
  closeDialogs();
  leavePalette();
}

const settings = $('settings');
function openSettings() {
  $('keep').value = state.settings.keepInMemory;
  $('blocklist').value = state.settings.blocklist.join('\n');
  settings.returnValue = '';
  settings.showModal();
}
settings.addEventListener('close', async () => {
  if (settings.returnValue !== 'save') return;
  const next = { keepInMemory: $('keep').valueAsNumber, blocklist: $('blocklist').value.split('\n') };
  state.settings = await ask(MSG.SAVE_SETTINGS, { settings: next });
});

// --- Mouse and keyboard --------------------------------------------------------------------

async function tidyUp() {
  world.classList.add('tidying'); // cards slide to their new places
  await ask(MSG.TIDY);
  await refresh();
  fit();
  setTimeout(() => world.classList.remove('tidying'), 400);
}

setupPointer(stage, camera, {
  isBusy: () => zooming !== null || leaving,
  onMapMove: () => (autoFit = false),
  onCardDown: prepare,
  onCardClick: exitTo,
  onCardMove(cardId, x, y) {
    const spot = { x, y };
    moves.set(cardId, spot);
    ask(MSG.MOVE_CARD, { cardId, x, y }).finally(() => moves.get(cardId) === spot && moves.delete(cardId));
  },
  onCardClose: (cardId) => ask(MSG.CLOSE_CARD, { cardId }),
});

// A click can come before the zoom is over. It is meant for what ends up there.
let early = null;
addEventListener('pointerdown', (e) => {
  early = zooming && !leaving && e.button === 0 && !dialogOpen() ? e : null;
}, true);
addEventListener('click', async (e) => {
  const down = early;
  early = null;
  if (!down || Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) > CLICK_SLOP) return;
  await zooming;
  const target = document.elementFromPoint(e.clientX, e.clientY)?.closest('.card, #controls button');
  if (target?.matches('.card')) exitTo(target.dataset.cardId);
  else target?.click();
});

stage.addEventListener('dblclick', (e) => e.target === stage && fit());
$('cards').addEventListener('click', (e) => {
  const action = e.target.dataset.action;
  const cardId = e.target.closest('.card')?.dataset.cardId;
  if (action === 'close') ask(MSG.CLOSE_CARD, { cardId });
  if (action === 'block') ask(MSG.BLOCK_SITE, { cardId });
});
$('new-page').addEventListener('click', () => openPalette());
$('tidy').addEventListener('click', tidyUp);
$('settings-open').addEventListener('click', openSettings);

// Firefox's menu for web pages has nothing to offer here, except in text fields.
addEventListener('contextmenu', (e) => e.target.matches?.('input, textarea') || e.preventDefault());
// A file or link dropped here would replace the map.
for (const type of ['dragover', 'drop']) addEventListener(type, (e) => e.preventDefault());
// Firefox would zoom the whole page, buttons and all.
addEventListener('wheel', (e) => e.ctrlKey && e.preventDefault(), { passive: false });

const ARROWS = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1] };

function withCtrl(e) {
  // The 0 key types something else on many keyboards, so go by its position too.
  if (e.key === '0' || e.code === 'Digit0') return fit;
  if (e.key === '+' || e.key === '=') return () => zoomBy(1.25);
  if (e.key === '-') return () => zoomBy(0.8);
  // An Arabic keyboard types another letter here, but the key code is K on every keyboard.
  if (e.keyCode === KeyboardEvent.DOM_VK_K && !e.shiftKey) return openPalette;
}
function withoutCtrl(e) {
  const focused = cardOf(e.target.dataset?.cardId);
  if (e.key === 'Escape') return exitMap;
  if (ARROWS[e.key]) return () => moveFocus(focused, ...ARROWS[e.key]);
  if (focused && (e.key === 'Enter' || e.key === ' ')) return () => exitTo(focused.cardId);
  if (focused && e.key === 'Delete') return () => ask(MSG.CLOSE_CARD, { cardId: focused.cardId });
  if (e.key.length === 1 && e.key !== ' ') return () => openPalette({ text: e.key }); // just start typing
}

addEventListener('keydown', (e) => {
  if (e.altKey || e.metaKey) return;
  const run = e.ctrlKey ? withCtrl(e) : !dialogOpen() && withoutCtrl(e);
  if (!run) return;
  e.preventDefault(); // even when it does nothing now, or Firefox would do its own thing
  if (!leaving && !dialogOpen()) run();
});

function moveFocus(from, dx, dy) {
  const next = from ? neighbor(state.cards, from, dx, dy) : (cardOf(state.currentId) ?? state.cards[0]);
  if (next) nodeFor(next.cardId).el.focus({ preventScroll: true });
}
async function bringIntoView(element) {
  await zooming;
  const card = cardOf(element.closest('.card').dataset.cardId);
  if (leaving || !card) return;
  const view = reveal(camera.goal, card, innerWidth, innerHeight);
  if (view === camera.goal) return;
  autoFit = false;
  camera.glide(view);
}
// However a card got the keyboard's attention, with an arrow or with Tab.
$('cards').addEventListener('focusin', ({ target }) => target.matches(':focus-visible') && bringIntoView(target));
// Ctrl+F is Firefox's own search. It selects the title it finds; after Esc, Enter opens that page.
document.addEventListener('selectionchange', () => {
  const found = getSelection().anchorNode?.parentElement?.closest('.card');
  if (!found) return;
  found.focus({ preventScroll: true });
  bringIntoView(found);
});

// --- Messages ---------------------------------------------------------------------------------

browser.runtime.onMessage.addListener((m) => {
  const run = {
    [MSG.CARDS_CHANGED]: () => void refresh(m.thumb),
    [MSG.ENTER_MAP]: () => enter(m).then(() => true),
    [MSG.EXIT_MAP]: () => exitMap().then(() => true), // when done: the next key press waits for it
    [MSG.OPEN_PALETTE]: () => (togglePalette(), Promise.resolve(true)),
  }[m.type];
  return run?.();
});
await refresh();
camera.jump(aimAt());
addEventListener('resize', () => autoFit && camera.jump(aimAt()));
document.addEventListener('visibilitychange', () => {
  setShown(!document.hidden);
  if (document.hidden && leaving) settle();
  // Closing a page leads here without a zoom; the keyboard should work at once then too.
  if (!document.hidden && !zooming) focusCurrent();
});

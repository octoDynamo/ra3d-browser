// The map page. It shows what the background script knows and turns what the person does
// into messages. It stays loaded while hidden, so opening the map is only a tab switch.
import { getThumb } from '../background/store.js';
import { toBlob } from '../shared/image.js';
import { MSG } from '../shared/messages.js';
import { CARD_W } from '../shared/types.js';
import { createCamera } from './camera.js';
import { paintGround } from './ground.js';
import { createLinks } from './links.js';
import { animate } from './motion.js';
import { setupPalette } from './palette.js';
import { CLICK_SLOP, setupPointer } from './pointer.js';
import { currentLines, flicker, isSliding, nodeFor, renderCards } from './render.js';
import { room, setRoom } from './room.js';
import { WEEK, isOld, madeOn } from './update.js';
import { MAX_SCALE, fillWith, fitAll, keepInSight, neighbor, reveal, zoomAt } from './viewport.js';

const $ = (id) => document.getElementById(id);
const [stage, world, picture] = [$('stage'), $('world'), $('flip')];
const ask = (type, data = {}) => browser.runtime.sendMessage({ type, ...data });

/** @type {import('../shared/types.js').MapState} */
let state = { cards: [], settings: null, currentId: null };
const cardOf = (cardId) => state.cards.find((c) => c.cardId === cardId);
const thumbs = new Map(); // cardId -> object URL of its small picture
const unseen = new Set(); // cards that were added while the map was hidden

// Is the map the tab that this window shows? document.hidden means something else: it is also
// true while the window is minimised, and learns only a third of a second later that the tab
// was left. A person can be back before that.
const me = await browser.tabs.getCurrent();
let shown = me.active;
let onShown = () => {};
function setShown(now) {
  if (now === shown) return;
  shown = now;
  if (!now) return;
  if (leaving) settle(); // back so soon that the zoom into the page was not cleared away yet
  hand.arrive();
  onShown();
  remind();
  [...unseen].slice(0, 12).forEach((id, i) => nodeFor(id) && flicker(nodeFor(id), 150 + i * 60));
  unseen.clear();
}
browser.tabs.onActivated.addListener(({ tabId, windowId }) => windowId === me.windowId && setShown(tabId === me.id));

// --- View ------------------------------------------------------------------------

const colors = ['--tube-0', '--tube-1', '--tube-2', '--tube-3'];
const links = createLinks($('links'), colors.map((name) => getComputedStyle(document.documentElement).getPropertyValue(name)));
const drawLines = () => links.draw(looked, currentLines());
let looked = { x: 0, y: 0, scale: 1 }; // the view of the map that everything is drawn for
let resting = 0;

const camera = createCamera(world, $('ground'), (view) => {
  if (view.scale > MAX_SCALE) return; // inside a page: nothing of the map can be seen
  looked = view;
  // Titles would be too small to read when zoomed out, so they grow in two steps.
  const zoom = view.scale < 0.35 ? 'farther' : view.scale < 0.65 ? 'far' : 'near';
  if (world.dataset.zoom !== zoom) world.dataset.zoom = zoom;
  if (!links.shows(view)) drawLines();
  // Once it is still, the lines may take the time to be perfectly sharp.
  clearTimeout(resting);
  resting = setTimeout(() => links.shows(looked, 1.01) || drawLines(), 120);
});
let autoFit = true; // show everything until the person pans or zooms; Ctrl+0 turns it back on

/** Points a view at everything, or at least at the current card. */
const aimAt = (view = camera.goal) => {
  const current = cardOf(state.currentId);
  if (autoFit) return fitAll(state.cards, room.width, room.height);
  return current ? reveal(view, current, room.width, room.height) : view;
};
function fit() {
  autoFit = true;
  camera.glide(aimAt());
}
function zoomBy(factor) {
  autoFit = false;
  camera.glide(zoomAt(camera.goal, room.width / 2, room.height / 2, factor));
}

let bending = 0;
/** Draws the lines again, and goes on doing so while cards slide, so that the lines go along. */
function bendLines() {
  cancelAnimationFrame(bending);
  drawLines();
  if (isSliding()) bending = requestAnimationFrame(bendLines);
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
  const born = renderCards($('cards'), state, thumbs, shown);
  if (!shown) born.forEach((id) => unseen.add(id));
  // Refitting under the person's eyes would be a jump, so only do it while nobody looks.
  if (!shown && !zooming && !leaving) camera.jump(aimAt());
  bendLines();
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

// The map is one big sheet, and the picture of the page lies on it, exactly over its card. So
// the camera has to move only once for both, and the two cannot drift apart.
const FLIGHT = 260; // ms; nine tenths of the way are over after 100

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

let covered = null; // the card under the picture
/** Lays a picture of the whole window over a card, whose own picture is cropped and small. */
function cover({ cardId, x, y }, img) {
  covered = cardId;
  picture.style.transform = `translate(${x}px, ${y}px)`;
  picture.style.height = `${(CARD_W * room.height) / room.width}px`;
  picture.replaceChildren(...(img ? [img] : []));
}
function uncover() {
  covered = null;
  picture.getAnimations().forEach((a) => a.cancel());
  picture.replaceChildren();
}
function fade(from, to, duration, delay = 0) {
  picture.getAnimations().forEach((a) => a.cancel());
  return animate(picture, { opacity: [from, to] }, duration, { delay, easing: 'linear', fill: 'both' });
}

let zooming = null; // the zoom that is running
let leaving = false; // into a page; its last frame stays until the page has taken its place
let home = null; // how the map looked before it was left

/**
 * A zoom can be interrupted by the next one. Only the latest may clean up.
 * @param {(isLatest: () => boolean) => Promise<boolean>} run resolves to whether the map was left
 */
function zoom(run) {
  document.body.classList.add('zooming', 'bare');
  const mine = run(() => zooming === mine).catch((e) => console.error('ra3d:', e)).then((left) => {
    if (zooming !== mine) return;
    zooming = null;
    if (left !== true) settle();
  });
  zooming = mine;
  return mine;
}
/** Takes away what a zoom has left behind. */
function settle() {
  document.body.classList.remove('zooming', 'bare');
  if (!leaving) return;
  leaving = false;
  uncover();
  document.querySelector('.opening')?.classList.remove('opening');
  camera.jump(home);
}

/** Gets ready while the page is still there and answers; the zoom plays once the map is shown. */
async function enter({ state: next, from, image, palette, size }) {
  await zooming;
  settle();
  setRoom(size.width, size.height);
  closeDialogs();
  if (image) keepSharp(from, image);
  await running; // it may still bring an older state
  await show(next);
  const card = cardOf(from);
  home = aimAt();
  if (card) {
    cover(card, await (image ? sharp.img : thumbImage(from)));
    fade(1, 1, 0);
    camera.jump(fillWith(card, room.width)); // the first frame looks like the page
  }
  if (palette) openPalette({ fromPage: true }); // before the switch, so that not one key is lost
  zoom(async (isLatest) => {
    await new Promise((resolve) => {
      onShown = resolve;
      setTimeout(resolve, 2000); // should the switch fail, the map must not stay stuck
    });
    if (!isLatest()) return false;
    document.body.classList.remove('bare'); // the buttons come in meanwhile
    focusCurrent(); // the keyboard does not have to wait for the zoom
    if (!card) return false;
    // The picture has the window's shape and the card does not quite, so one melts into the other.
    fade(1, 0, 130, 60).finished.then(uncover, () => {}); // unless it is needed again before that
    await camera.fly(aimAt(home), FLIGHT);
    return false;
  });
}

/** @param {{isNew?: boolean}} [how] a new page has nothing to show yet */
async function exitTo(cardId, { isNew = false } = {}) {
  const card = cardOf(cardId);
  if (leaving || !card) return;
  if (card.elsewhere) return void ask(MSG.ACTIVATE_CARD, { cardId }); // that window comes to the front
  leaving = true;
  if (camera.goal.scale <= MAX_SCALE) home = camera.goal;
  closeDialogs();
  if (!isNew && sharp.cardId !== cardId) prepare(cardId);
  await zoom(async () => {
    if (isNew) {
      uncover();
      nodeFor(cardId).el.classList.add('opening');
    } else if (covered === cardId) {
      fade(getComputedStyle(picture).opacity, 1, 90); // there and back: the picture is still there
    } else {
      // The sharp picture if the press on the card left enough time for it; else it takes
      // over from the small one on the way.
      const ready = await Promise.race([sharp.img, null]);
      const first = ready ?? (await thumbImage(cardId));
      cover(card, first);
      if (!ready) sharp.img.then((img) => img && leaving && cover(card, img));
      fade(0, 1, 90);
    }
    await camera.fly(fillWith(card, room.width), FLIGHT);
    return ask(MSG.ACTIVATE_CARD, { cardId });
  });
}
const exitMap = () => exitTo(state.currentId);

function focusCurrent() {
  if (dialogOpen()) return; // the person is typing there
  nodeFor(state.currentId)?.el.focus({ preventScroll: true });
}

// --- Palette, settings, update -----------------------------------------------------------

const dialogOpen = () => document.querySelector('dialog[open]') !== null;
const closeDialogs = () => document.querySelectorAll('dialog[open]').forEach((d) => d.close('cancel'));

/** Opens a page that is not on the map yet: it gets its card first, and the map zooms into that. */
async function open(target) {
  const cardId = await ask(MSG.OPEN_PAGE, target);
  if (!cardId) return;
  await refresh();
  await exitTo(cardId, { isNew: true });
}

let paletteFromPage = false;
const leavePalette = () => {
  if (paletteFromPage) exitMap(); // it was opened on a page, so that is where Esc leads
};
const showPalette = setupPalette($('palette'), {
  map: () => state,
  picture: (cardId) => thumbs.get(cardId),
  visited: (text) => browser.history.search({ text, startTime: 0, maxResults: 60 }),
  onRun({ type, value, title }) {
    if (type === 'page') exitTo(value);
    else if (type === 'close') ask(MSG.CLOSE_LAST);
    else if (type === 'search') open({ text: value });
    else open({ url: value, title });
  },
  onEscape: leavePalette,
});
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

function openPanel(panel) {
  panel.returnValue = '';
  panel.showModal();
}
const settings = $('settings');
function openSettings() {
  $('keep').value = state.settings.keepInMemory;
  $('blocklist').value = state.settings.blocklist.join('\n');
  openPanel(settings);
}
settings.addEventListener('close', async () => {
  if (settings.returnValue !== 'save') return;
  const next = { keepInMemory: $('keep').valueAsNumber, blocklist: $('blocklist').value.split('\n') };
  state.settings = await ask(MSG.SAVE_SETTINGS, { settings: next });
});

const update = $('update');
async function remind() {
  const [{ buildID }, { quietUntil }] = await Promise.all([
    browser.runtime.getBrowserInfo(), browser.storage.local.get('quietUntil'),
  ]);
  $('made').textContent = new Date(madeOn(buildID)).toLocaleDateString('en-GB', { dateStyle: 'long' });
  $('update-open').hidden = !isOld(buildID, quietUntil);
}
update.addEventListener('close', async () => {
  if (update.returnValue !== 'later') return;
  await browser.storage.local.set({ quietUntil: Date.now() + WEEK });
  remind();
});

// --- Mouse and keyboard --------------------------------------------------------------------

async function tidyUp() {
  await ask(MSG.TIDY);
  await refresh(); // the cards slide to their new places
  fit();
}

const hand = setupPointer(stage, camera, {
  isBusy: () => leaving,
  isFlying: () => zooming !== null,
  limit: (view) => keepInSight(view, state.cards, room.width, room.height),
  onMapMove: () => (autoFit = false),
  onCardDown: prepare,
  onCardClick: (cardId) => exitTo(cardId),
  onCardMoving: bendLines,
  onCardMove(cardId, x, y) {
    const spot = { x, y };
    moves.set(cardId, spot);
    ask(MSG.MOVE_CARD, { cardId, x, y }).finally(() => moves.get(cardId) === spot && moves.delete(cardId));
  },
  onCardClose: (cardId) => ask(MSG.CLOSE_CARD, { cardId }),
});

// A click on the map can come before the zoom is over. It is meant for what ends up there.
let early = null;
addEventListener('pointerdown', (e) => {
  early = zooming && !leaving && e.button === 0 && stage.contains(e.target) ? e : null;
}, true);
addEventListener('click', async (e) => {
  const down = early;
  early = null;
  if (!down || Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) > CLICK_SLOP) return;
  await zooming;
  const target = document.elementFromPoint(e.clientX, e.clientY)?.closest('.card, #dock button');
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
$('update-open').addEventListener('click', () => openPanel(update));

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
function bringIntoView(element) {
  const card = cardOf(element.closest('.card').dataset.cardId);
  if (leaving || !card) return;
  const view = reveal(camera.goal, card, room.width, room.height);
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
await Promise.all([refresh(), paintGround($('ground')), remind()]);
unseen.clear();
camera.jump(aimAt());
addEventListener('resize', () => {
  if (!setRoom(innerWidth, innerHeight)) return; // enter() knew it already
  if (zooming && !leaving) camera.fly(aimAt(), FLIGHT); // such as out of a film in full screen
  else if (autoFit && !leaving) camera.jump(aimAt());
  else drawLines();
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return void (leaving && settle());
  setShown(true);
  // Closing a page leads here without a zoom; the keyboard should work at once then too.
  if (!zooming) focusCurrent();
});

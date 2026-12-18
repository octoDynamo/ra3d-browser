// Cards -> DOM. Each card keeps its element for life; updates touch only what changed.
import { animate, isCalm, pullFor, spring } from './motion.js';
import { hostOf } from './search.js';

const SLIDE = 420; // ms for a card that gets a new place
const BIRTH = 360;
const DEATH = 220;

const nodes = new Map(); // cardId -> { el, img, letter, title, block, card, from, since, drawn }

export const nodeFor = (cardId) => nodes.get(cardId);

function make(tag, className, parent, text = '') {
  const el = document.createElement(tag);
  el.className = className;
  el.textContent = text; // page titles are untrusted: text only, never innerHTML
  parent.append(el);
  return el;
}

function createNode(cardsEl, cardId) {
  const el = make('div', 'card', cardsEl);
  el.dataset.cardId = cardId;
  el.tabIndex = 0;
  el.setAttribute('role', 'button');
  const face = make('div', 'face', el);
  const shot = make('div', 'shot', face);
  const letter = make('span', 'letter', shot);
  const img = make('img', '', shot);
  img.alt = '';
  img.hidden = true;
  const title = make('p', 'title', face);
  title.dir = 'auto'; // an Arabic title starts on the right and is cut on the left
  const actions = make('div', 'actions', face);
  const block = make('button', '', actions, 'No picture');
  block.title = 'Never take a picture of this site';
  block.dataset.action = 'block';
  make('button', '', actions, 'Close').dataset.action = 'close';
  return { el, img, letter, title, block, card: null, from: null, since: 0, drawn: '' };
}

// --- Places ------------------------------------------------------------------------

/** Where a card is right now, also while it slides. The same spring as in slide(). */
function placeOf({ card, from, since }, now = performance.now()) {
  if (!from || now - since >= SLIDE) return card;
  const [left] = spring(1, 0, 0, pullFor(SLIDE), Math.max(0, now - since));
  return { x: card.x + (from.x - card.x) * left, y: card.y + (from.y - card.y) * left };
}
const at = ({ x, y }) => `${x}px ${y}px`;

function slide(node, from) {
  Object.assign(node, { from, since: performance.now() });
  animate(node.el, { translate: [at(from), at(node.card)] }, SLIDE, { id: 'slide' });
}
export const isSliding = (now = performance.now()) => [...nodes.values()].some((n) => n.from && now - n.since < SLIDE);

/** Puts a card somewhere else at once, as a hand does. */
export function moveNode(cardId, { x, y }) {
  const node = nodes.get(cardId);
  Object.assign(node.card, { x, y });
  node.from = null;
  node.el.getAnimations().forEach((a) => a.id === 'slide' && a.cancel());
  node.el.style.translate = at(node.card);
}

/** Every line from a page to one that was opened from it; while cards slide, it goes along. */
export function currentLines() {
  const now = performance.now();
  return [...nodes.values()].flatMap((node) => {
    const parent = nodes.get(node.card.parentId);
    return parent ? [{ from: placeOf(parent, now), to: placeOf(node, now), tube: node.card.tube ?? 0 }] : [];
  });
}

// --- Cards ---------------------------------------------------------------------------

/** Lights up the tube around a card, a little unsteady at first, as neon does. */
export const flicker = ({ el }, delay = 0) =>
  animate(el, { opacity: [0, 0.8, 0.1, 1, 0.7, 0] }, 900, { pseudoElement: '::before', delay, easing: 'ease-out' });

/**
 * @param {HTMLElement} cardsEl
 * @param {import('../shared/types.js').MapState} state
 * @param {Map<string, string>} thumbs cardId -> object URL
 * @param {boolean} watched is somebody looking? Then nothing just appears, jumps or vanishes.
 * @returns {string[]} the ids of the new cards
 */
export function renderCards(cardsEl, { cards, currentId }, thumbs, watched) {
  const alive = new Set(cards.map((c) => c.cardId));
  for (const [id, { el }] of nodes) {
    if (alive.has(id)) continue;
    nodes.delete(id);
    if (!watched || isCalm()) {
      el.remove();
      continue;
    }
    el.inert = true;
    animate(el, { opacity: [1, 0], scale: [1, 0.8] }, DEATH, { fill: 'both' }).finished.finally(() => el.remove());
  }
  const born = [];
  for (const card of cards) {
    let node = nodes.get(card.cardId);
    const isNew = !node;
    if (isNew) {
      nodes.set(card.cardId, (node = createNode(cardsEl, card.cardId)));
      born.push(card.cardId);
    }
    const { el, img, letter, title, block } = node;
    // A card in the person's hand stays there whatever the background says.
    const inHand = el.classList.contains('dragging');
    const before = isNew ? card : placeOf(node);
    const moved = !inHand && (isNew || node.card.x !== card.x || node.card.y !== card.y);
    node.card = inHand ? { ...card, x: node.card.x, y: node.card.y } : card;
    if (moved) {
      el.style.translate = at(card);
      if (isNew && watched) animate(el, { opacity: [0, 1], scale: [0.7, 1] }, BIRTH);
      else if (!isNew && watched) slide(node, before);
    }
    const src = thumbs.get(card.cardId);
    const name = card.title || hostOf(card.url) || 'New page';
    const look = {
      text: card.elsewhere ? `${name} (other window)` : name,
      url: card.url,
      src,
      tube: card.tube ?? 0,
      sleeping: card.tabId === null,
      audible: card.audible,
      current: card.cardId === currentId,
    };
    // Most updates are about one card out of many.
    if (JSON.stringify(look) === node.drawn) continue;
    node.drawn = JSON.stringify(look);
    title.textContent = look.text;
    el.title = card.url;
    el.dataset.tube = look.tube;
    el.setAttribute('aria-label', look.text);
    letter.textContent = (hostOf(card.url) || name).charAt(0).toUpperCase();
    for (const state of ['sleeping', 'audible', 'current']) el.classList.toggle(state, look[state]);
    if (src && img.src !== src) img.src = src;
    img.hidden = block.hidden = !src;
    letter.hidden = Boolean(src);
  }
  return born;
}

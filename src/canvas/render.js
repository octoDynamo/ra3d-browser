// Cards -> DOM. Each card keeps its element for life; updates touch only what changed.
import { CARD_W, CARD_H } from '../shared/types.js';

const nodes = new Map(); // cardId -> { el, img, letter, title, block, link, card, drawn }

export const nodeFor = (cardId) => nodes.get(cardId);

const hostOf = (url) => {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
};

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
  const shot = make('div', 'shot', el);
  const letter = make('span', 'letter', shot);
  const img = make('img', '', shot);
  img.alt = '';
  img.hidden = true;
  const title = make('p', 'title', el);
  title.dir = 'auto'; // an Arabic title starts on the right and is cut on the left
  const actions = make('div', 'actions', el);
  const block = make('button', '', actions, 'No picture');
  block.title = 'Never take a picture of this site';
  block.dataset.action = 'block';
  make('button', '', actions, 'Close').dataset.action = 'close';
  return { el, img, letter, title, block, link: null, card: null, drawn: '' };
}

// The line to the page this one was opened from. A stretched box and not an SVG: the
// graphics card can draw boxes at any zoom, while an SVG is drawn again for every frame.
function drawLink(node, linksEl) {
  const parent = nodes.get(node.card.parentId);
  if (!parent) {
    node.link?.remove();
    node.link = null;
    return;
  }
  node.link ??= make('div', 'link', linksEl);
  const [dx, dy] = [node.card.x - parent.card.x, node.card.y - parent.card.y];
  node.link.style.transform =
    `translate(${parent.card.x + CARD_W / 2}px, ${parent.card.y + CARD_H / 2}px) ` +
    `rotate(${Math.atan2(dy, dx)}rad) scaleX(${Math.hypot(dx, dy)})`;
}

/** Puts a card somewhere else, with the lines that end at it. */
export function moveNode(cardId, { x, y }) {
  const node = nodes.get(cardId);
  Object.assign(node.card, { x, y });
  node.el.style.transform = `translate(${x}px, ${y}px)`;
  for (const other of nodes.values()) {
    if (other === node || other.card.parentId === cardId) drawLink(other, linksOf(node));
  }
}
const linksOf = (node) => node.el.parentElement.previousElementSibling;

/**
 * @param {HTMLElement} cardsEl the element after the one that holds the lines
 * @param {import('../shared/types.js').MapState} state
 * @param {Map<string, string>} thumbs cardId -> object URL
 */
export function renderCards(cardsEl, { cards, currentId }, thumbs) {
  const alive = new Set(cards.map((c) => c.cardId));
  for (const [id, node] of nodes) {
    if (alive.has(id)) continue;
    node.el.remove();
    node.link?.remove();
    nodes.delete(id);
  }
  for (const card of cards) {
    let node = nodes.get(card.cardId);
    if (!node) nodes.set(card.cardId, (node = createNode(cardsEl, card.cardId)));
    const { el, img, letter, title, block } = node;
    // A card in the person's hand stays there whatever the background says.
    const inHand = el.classList.contains('dragging');
    node.card = inHand ? { ...card, x: node.card.x, y: node.card.y } : card;
    if (!inHand) el.style.transform = `translate(${card.x}px, ${card.y}px)`;
    const src = thumbs.get(card.cardId);
    const name = card.title || hostOf(card.url) || 'New page';
    const look = {
      text: card.elsewhere ? `${name} (other window)` : name,
      url: card.url,
      src,
      sleeping: card.tabId === null,
      audible: card.audible,
      current: card.cardId === currentId,
    };
    // Most updates are about one card out of many.
    if (JSON.stringify(look) === node.drawn) continue;
    node.drawn = JSON.stringify(look);
    title.textContent = look.text;
    el.title = card.url;
    el.setAttribute('aria-label', look.text);
    letter.textContent = (hostOf(card.url) || name).charAt(0).toUpperCase();
    for (const state of ['sleeping', 'audible', 'current']) el.classList.toggle(state, look[state]);
    if (src && img.src !== src) img.src = src;
    img.hidden = block.hidden = !src;
    letter.hidden = Boolean(src);
  }
  for (const node of nodes.values()) drawLink(node, cardsEl.previousElementSibling);
}

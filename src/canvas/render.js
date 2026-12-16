// Cards -> DOM. Each card keeps its element for life; updates touch only what changed.
const nodes = new Map(); // cardId -> { el, img, letter, title, card }

export const place = (el, x, y) => (el.style.transform = `translate(${x}px, ${y}px)`);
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

function createNode(world, cardId) {
  const el = make('div', 'card', world);
  el.dataset.cardId = cardId;
  el.tabIndex = 0;
  el.setAttribute('role', 'button');
  const shot = make('div', 'shot', el);
  const letter = make('span', 'letter', shot);
  const img = make('img', '', shot);
  img.alt = '';
  img.hidden = true;
  const title = make('p', 'title', el);
  const actions = make('div', 'actions', el);
  make('button', '', actions, 'Never capture').dataset.action = 'block';
  make('button', '', actions, 'Close').dataset.action = 'close';
  return { el, img, letter, title, card: null };
}

/**
 * @param {HTMLElement} world
 * @param {import('../shared/types.js').Card[]} cards
 * @param {Map<string, string>} thumbs cardId -> object URL
 */
export function renderCards(world, cards, thumbs, currentId) {
  const alive = new Set(cards.map((c) => c.cardId));
  for (const [id, node] of nodes) {
    if (alive.has(id)) continue;
    node.el.remove();
    nodes.delete(id);
  }
  for (const card of cards) {
    let node = nodes.get(card.cardId);
    if (!node) nodes.set(card.cardId, (node = createNode(world, card.cardId)));
    node.card = card;
    const { el, img, letter, title } = node;
    // A card in the user's hand stays there whatever the background says.
    if (!el.classList.contains('dragging')) place(el, card.x, card.y);
    const name = card.title || hostOf(card.url) || 'New page';
    title.textContent = name;
    el.title = card.url;
    el.setAttribute('aria-label', name);
    letter.textContent = (hostOf(card.url) || name).charAt(0).toUpperCase();
    el.classList.toggle('sleeping', card.tabId === null);
    el.classList.toggle('current', card.cardId === currentId);
    const src = thumbs.get(card.cardId);
    if (src && img.src !== src) img.src = src;
    img.hidden = !src;
    letter.hidden = Boolean(src);
  }
}

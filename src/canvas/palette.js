// The palette: one field for everything you can go to. search.js decides what it offers; this
// file shows it and listens to the keys. The lit row says what Enter does.
import { hostOf, suggest } from './search.js';

const SECTIONS = { page: 'On the map', visited: 'Visited before', url: 'Web', search: 'Web', close: 'Command' };
const LABELS = {
  page: (r) => r.title || hostOf(r.url) || 'New page',
  visited: (r) => r.title,
  url: (r) => `Open ${r.value}`,
  search: (r) => `Search for “${r.value}”`,
  close: () => 'Close the last page',
};
const PATIENCE = 150; // ms that Enter waits for the visited pages of the text just typed

function make(tag, className, parent, text = '') {
  const el = document.createElement(tag);
  el.className = className;
  el.textContent = text; // titles come from web pages: text only
  parent.append(el);
  return el;
}

/**
 * Connects the palette dialog.
 * @param {HTMLDialogElement} dialog
 * @param {object} uses
 * @param {() => {cards: object[], currentId: string|null}} uses.map
 * @param {(cardId: string) => string|undefined} uses.picture the address of a page's picture
 * @param {(text: string) => Promise<object[]>} uses.visited looks a text up in the history
 * @param {(row: ReturnType<typeof suggest>[number]) => void} uses.onRun a row was chosen
 * @param {() => void} uses.onEscape called when Esc closes it. A click beside it closes it too,
 *   but whoever clicks on the map wants to be there.
 * @returns {(text?: string) => void} opens it, with the first letters already typed
 */
export function setupPalette(dialog, { map, picture, visited, onRun, onEscape }) {
  const input = dialog.querySelector('input');
  const list = dialog.querySelector('[role=listbox]');
  const light = dialog.querySelector('.light'); // lies under the chosen row and slides with it
  const preview = dialog.querySelector('img');
  const empty = dialog.querySelector('.empty');
  let rows = [];
  let chosen = 0;
  let found = []; // visited pages for the present text
  let looking = Promise.resolve();

  const optionOf = (i) => list.querySelector(`#row-${i}`);

  function choose(i) {
    optionOf(chosen)?.setAttribute('aria-selected', 'false');
    chosen = i;
    const el = optionOf(i);
    light.hidden = !el;
    if (!el) input.removeAttribute('aria-activedescendant');
    else {
      el.setAttribute('aria-selected', 'true');
      input.setAttribute('aria-activedescendant', el.id);
      light.style.translate = `0 ${el.offsetTop}px`;
      light.dataset.tube = el.dataset.tube ?? '';
      el.scrollIntoView({ block: 'nearest' });
    }
    const src = rows[i]?.type === 'page' ? picture(rows[i].value) : undefined;
    preview.hidden = !src;
    if (src) preview.src = src;
  }

  function draw() {
    const { cards, currentId } = map();
    rows = suggest(input.value, cards, found, currentId);
    const tubes = new Map(cards.map((c) => [c.cardId, c]));
    list.replaceChildren(light);
    let section = '';
    rows.forEach((row, i) => {
      const name = !input.value.trim() ? 'Last used' : row.loose ? 'Other matches' : SECTIONS[row.type];
      if (name !== section) make('p', 'section', list, name).setAttribute('role', 'presentation');
      section = name;
      const el = make('div', `row ${row.type}`, list);
      el.id = `row-${i}`;
      el.setAttribute('role', 'option');
      el.setAttribute('aria-selected', 'false');
      const card = tubes.get(row.value);
      if (card) el.dataset.tube = card.tube ?? 0;
      if (card?.tabId === null) el.classList.add('sleeping');
      make('span', 'lamp', el);
      make('span', 'name', el, LABELS[row.type](row)).dir = 'auto';
      if (row.url) make('span', 'host', el, hostOf(row.url));
    });
    empty.hidden = rows.length > 0;
    choose(0);
  }

  function refresh() {
    const text = input.value.trim();
    if (!text) found = [];
    draw(); // the open pages at once, the visited ones as soon as they are known
    looking = !text ? Promise.resolve() : visited(text).catch(() => []).then((pages) => {
      if (input.value.trim() !== text) return; // something else is typed by now
      const before = rows[chosen];
      const touched = chosen > 0;
      found = pages;
      draw();
      // Whoever has already moved the light means that row, wherever it is now.
      const again = touched ? rows.findIndex((r) => r.type === before.type && r.value === before.value) : 0;
      if (again > 0) choose(again);
    });
  }

  async function run() {
    const late = new Promise((r) => setTimeout(r, PATIENCE));
    if (chosen === 0) await Promise.race([looking, late]);
    const row = rows[chosen];
    if (!row || !dialog.open) return;
    dialog.close();
    onRun(row);
  }

  input.addEventListener('input', refresh);
  dialog.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') onEscape();
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (!step || e.isComposing) return;
    e.preventDefault(); // the cursor in the text stays where it is
    if (rows.length) choose((chosen + step + rows.length) % rows.length);
  });
  dialog.querySelector('form').addEventListener('submit', (e) => {
    e.preventDefault();
    run();
  });
  const indexOf = (e) => Number(e.target.closest('[role=option]')?.id.slice(4) ?? -1);
  // Only a mouse that moves chooses. One that lies still where the palette opens does not.
  list.addEventListener('mousemove', (e) => {
    const i = indexOf(e);
    if (i >= 0 && i !== chosen && (e.movementX || e.movementY)) choose(i);
  });
  list.addEventListener('mousedown', (e) => e.preventDefault()); // the field keeps the keyboard
  list.addEventListener('click', (e) => {
    const i = indexOf(e);
    if (i < 0) return;
    choose(i);
    run();
  });

  return function open(text = '') {
    if (dialog.open) return;
    input.value = text;
    found = [];
    dialog.showModal();
    refresh();
    input.focus();
  };
}

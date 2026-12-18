// What the palette offers for a typed text: pages that are open, pages you have been to, and
// the web. Only thinking, no drawing, so tests/search.test.js can try it without a browser.

// The own computer and the home network, where hardly anything answers to https.
const LOCAL = /^(localhost|127(\.\d+){3}|10(\.\d+){3}|192\.168(\.\d+){2}|172\.(1[6-9]|2\d|3[01])(\.\d+){2}|[\w-]+\.local)(?=[:/]|$)/i;
// Has a dot and no spaces, and still hardly ever means a site: "3.14", "node.js".
const NO_SITE = /^\d+(\.\d+){0,2}$|^[^/]+\.(js|jsx|ts|tsx|css|html|json|txt|pdf|exe)$/i;

/**
 * Decides what typed text means. Only http(s) ever becomes a URL, so typing or
 * pasting "javascript:..." searches for it instead of running it.
 * @returns {{type: 'url'|'search'|'close', value: string}}
 */
export function parseInput(text) {
  const value = text.trim();
  if (value === '>close') return { type: 'close', value: '' };
  const explicit = /^https?:\/\//i.test(value);
  const otherScheme = !explicit && /^[a-z][\w+-]*:\/\//i.test(value); // file://, ftp://...
  const local = LOCAL.test(value);
  if (explicit || (!otherScheme && /^[^\s@]+$/.test(value) && (local || (value.includes('.') && !NO_SITE.test(value))))) {
    try {
      const url = new URL(explicit ? value : `${local ? 'http' : 'https'}://${value}`);
      if (url.hostname) return { type: 'url', value: url.href };
    } catch {
      // Not an address after all: fall through to search.
    }
  }
  return { type: 'search', value };
}

const MAX_OPEN = 6;
const MAX_VISITED = 5;
const DAY = 24 * 60 * 60 * 1000;

/** Small letters without accents, so that "cafe" finds "Café". */
const plain = (text) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const wordsOf = (text) => plain(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean);

export function hostOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}
/** An address the way people type it. */
const bare = (url) => url.replace(/^(https?:\/\/)?(www\.)?/i, '');
/** Two addresses that differ only in these, in "#part" or in a last "/" lead to the same page. */
const same = (url) => bare(url).replace(/#.*$/, '').replace(/\/$/, '');

/** Every typed word has to be the start of a word in the text. */
function fits(typed, text) {
  const words = wordsOf(text);
  return typed.length > 0 && typed.every((t) => words.some((w) => w.startsWith(t)));
}
const inName = (typed, { title, url }) => fits(typed, `${title ?? ''} ${hostOf(url)}`);
/** Addresses are full of numbers and odd words, so this alone does not mean much. */
const inAddress = (typed, { title, url }) => fits(typed, `${title ?? ''} ${bare(url)}`);
/** The page is called just like that, or its site is. */
const isNamed = (text, { title, url }) => plain(title ?? '').startsWith(text) || hostOf(url).startsWith(text);

/** Often and lately beats once and long ago. */
const weight = ({ visitCount = 1, lastVisitTime = 0 }, now) => Math.log2(1 + visitCount) - (now - lastVisitTime) / (30 * DAY);

/**
 * The rows of the palette, best first: Enter takes the first one.
 * @param {string} text what was typed
 * @param {{cardId: string, title: string, url: string, seen: number}[]} cards the open pages
 * @param {{title?: string, url: string, visitCount?: number, lastVisitTime?: number}[]} visited
 * @param {string|null} currentId the page the person comes from
 * @returns {{type: 'page'|'visited'|'url'|'search'|'close', value: string, title?: string,
 *   url?: string, loose?: boolean}[]} "loose" rows come after the web, because they only fit a little
 */
export function suggest(text, cards, visited = [], currentId = null, now = Date.now()) {
  const typed = parseInput(text);
  if (typed.type === 'close') return [typed];
  const start = plain(bare(text.trim()));
  const words = wordsOf(start);
  const toPage = ({ cardId, title, url }) => ({ type: 'page', value: cardId, title, url });
  const recent = [...cards].sort((a, b) => b.seen - a.seen);
  // Nothing typed: the pages used last. The first one is where you were before this page.
  if (!text.trim()) return recent.filter((c) => c.cardId !== currentId).slice(0, MAX_OPEN + 2).map(toPage);

  const open = recent
    .filter((c) => inAddress(words, c))
    .map((c) => ({ ...toPage(c), loose: !inName(words, c) }))
    .sort((a, b) => a.loose - b.loose || isNamed(start, b) - isNamed(start, a))
    .slice(0, MAX_OPEN);
  const known = new Set(cards.map((c) => same(c.url)));
  const before = visited
    .filter((v) => /^https?:/i.test(v.url) && inAddress(words, v) && !known.has(same(v.url)))
    .sort((a, b) => isNamed(start, b) - isNamed(start, a) || weight(b, now) - weight(a, now))
    .filter((v, i, all) => all.findIndex((w) => same(w.url) === same(v.url) || (w.title && w.title === v.title)) === i)
    .slice(0, MAX_VISITED)
    // A page you visited comes before the web only if it is called like that. Otherwise a search
    // for "python list" would end at any old page with both words somewhere in its title.
    .map((v) => ({ type: 'visited', value: v.url, title: v.title || hostOf(v.url), url: v.url, loose: !isNamed(start, v) }));

  if (typed.type === 'url') {
    // An address is meant literally, unless that very page is open already.
    const here = recent.find((c) => same(c.url) === same(typed.value));
    return [...(here ? [toPage(here)] : []), typed, ...open.filter((p) => p.value !== here?.cardId), ...before];
  }
  const pages = [...open, ...before];
  return [...pages.filter((p) => !p.loose), typed, ...pages.filter((p) => p.loose)];
}

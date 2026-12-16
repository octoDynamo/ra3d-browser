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
  if (explicit || (!otherScheme && /^[^\s@]+$/.test(value) && value.includes('.'))) {
    try {
      const url = new URL(explicit ? value : `https://${value}`);
      if (url.hostname) return { type: 'url', value: url.href };
    } catch {
      // Not an address after all: fall through to search.
    }
  }
  return { type: 'search', value };
}

const HINTS = {
  url: (v) => `Open ${v}`,
  search: (v) => (v ? `Search for “${v}”` : 'Type an address, a search, or >close to close the last page.'),
  close: () => 'Close the last page',
};

/**
 * Connects the palette dialog.
 * @param {(action: ReturnType<typeof parseInput>) => void} onRun called when Enter is pressed
 * @param {() => void} onEscape called when Esc closes it. A click beside it closes it too, but
 *   whoever clicks on the map wants to be there.
 * @returns {(text?: string) => void} opens it, with the first letters already typed
 */
export function setupPalette(dialog, onRun, onEscape) {
  const input = dialog.querySelector('input');
  const hint = dialog.querySelector('output');
  const refresh = () => {
    const { type, value } = parseInput(input.value);
    hint.textContent = HINTS[type](value);
  };
  input.addEventListener('input', refresh);
  dialog.addEventListener('keydown', (e) => e.key === 'Escape' && onEscape());
  dialog.querySelector('form').addEventListener('submit', (e) => {
    const action = parseInput(input.value);
    if (action.type !== 'search' || action.value) onRun(action);
    else e.preventDefault(); // Enter on nothing
  });
  return function open(text = '') {
    if (dialog.open) return;
    input.value = text;
    refresh();
    dialog.showModal();
    input.focus();
  };
}

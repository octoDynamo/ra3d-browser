# Canvas Browser Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Firefox/LibreWolf setup with no tab UI, where pages fill the window and a hotkey zooms out to an animated canvas map of every open page.

**Architecture:** Three layers. (1) `userChrome.css` hides all browser chrome. (2) A background script tracks tabs as "cards", captures a small WebP thumbnail when you leave a page, and unloads old tabs. (3) A canvas extension page (kept open in one hidden tab) renders cards with pan/zoom, and runs FLIP transitions between page and map. Ad/tracker blocking and hardening come from LibreWolf + uBlock Origin; we write no blocking code.

**Tech Stack:** Firefox WebExtensions (Manifest V3), vanilla JS ES modules with JSDoc types, esbuild (bundling), Vitest + fake-indexeddb (unit tests), web-ext (run/lint).

**Spec:** Built from the chat of 2026-12-16 (no separate spec file). Requirements:
- R1: Gecko engine only (LibreWolf or Firefox); no Chromium.
- R2: No visible tab bar, toolbar or sidebar; the page uses the whole window; Ctrl+L still shows the address bar.
- R3: A hotkey toggles between the current page and the canvas map.
- R4: Map shows one card per page with a thumbnail; cards can be dragged; layout persists across restarts.
- R5: Links opened in a new page appear next to the page they came from.
- R6: Motion: page↔map transitions animate (zoom in/out); pan/zoom stays smooth with 300 cards.
- R7: Speed: switching to a recent page is instant; old pages are unloaded; "pages kept in memory" is a setting.
- R8: Security: extension makes zero network requests, loads no remote code, requests minimum permissions; no thumbnails for private windows or sensitive domains.
- R9: Command palette replaces hidden UI: open URL, search, close page.

## Global Constraints

- Manifest: `"manifest_version": 3`, `browser_specific_settings.gecko.strict_min_version: "128.0"`.
- Permissions exactly: `tabs`, `storage`, `unlimitedStorage`, `sessions`, `tabHide`, `search`; host permission `<all_urls>` (required by `tabs.captureTab`). Nothing else.
- `"incognito": "not_allowed"`.
- CSP: `"extension_pages": "script-src 'self'; object-src 'none'; img-src 'self' blob:; connect-src 'none'"`.
- No runtime dependencies. Dev dependencies only: `esbuild`, `vitest`, `fake-indexeddb`, `web-ext`.
- Thumbnails: max width 320 px, `image/webp`, quality 0.7.
- Default pages kept in memory: 8. Range 2–30.
- Toggle hotkey: `Ctrl+Shift+Space` (command name `toggle-map`). Palette hotkey: `Ctrl+K` inside the canvas, `Ctrl+Shift+K` from a page (command `open-palette`).
- Animations change only `transform` and `opacity`; duration 220 ms, easing `cubic-bezier(0.2, 0, 0, 1)`.
- Each task's diff stays under ~100 lines (excluding tests).

## Review Focus

1. **Uncapturable pages** (`about:*`, `moz-extension:`, add-on store, PDF viewer): `captureTab` rejects → card shows a placeholder, no error escapes. Test in Task 6.
2. **Browser restart:** tab IDs change on restart → cards must reattach to their tabs through a stable `cardId` stored with `sessions.setTabValue`. Test in Task 5.
3. **Tab closed during capture:** a capture finishing after `onRemoved` must not resurrect the card or leave an orphan thumbnail. Test in Task 6.
4. **Canvas tab closed by the user:** the next toggle recreates it instead of failing. Test in Task 8.
5. **300 cards:** a new card never overlaps an existing one, and zoom stays bounded (0.1–2). Tests in Tasks 1 and 2.

---

## File Structure

```
canvas-browser/
  chrome/userChrome.css          # hides Firefox UI (copied into the profile)
  manifest.json
  package.json
  build.mjs                      # esbuild: src → dist
  src/shared/types.js            # JSDoc typedefs: Card, Layout, Settings
  src/shared/sensitive.js        # isSensitive(url, blocklist)
  src/shared/messages.js         # message type constants
  src/background/index.js        # wires browser events
  src/background/layout.js       # placeNewCard (pure)
  src/background/store.js        # thumbnails (IndexedDB) + layout/settings (storage.local)
  src/background/cards.js        # stable card IDs, card lifecycle
  src/background/thumbnails.js   # capture + resize + filter
  src/background/memory.js       # pickTabsToDiscard (pure)
  src/canvas/canvas.html
  src/canvas/canvas.css
  src/canvas/main.js             # boot, message handling
  src/canvas/viewport.js         # pan/zoom math (pure)
  src/canvas/render.js           # cards → DOM, drag
  src/canvas/transition.js       # computeFlip (pure) + animate
  src/canvas/palette.js          # parseInput (pure) + palette UI
  tests/*.test.js
```

Shared types (Task 0 defines them, every task uses them):

```js
/** @typedef {{ cardId: string, tabId: number|null, x: number, y: number,
 *   title: string, url: string, parentId: string|null, updatedAt: number }} Card */
/** @typedef {{ cards: Record<string, Card> }} Layout */
/** @typedef {{ keepInMemory: number, blocklist: string[] }} Settings */
```

Card size constant: `CARD_W = 320`, `CARD_H = 200`, `GAP = 40` (in `types.js`).

---

### Task 0: Scaffold + strip the UI

**Files:**
- Create: `package.json`, `build.mjs`, `manifest.json`, `src/shared/types.js`, `src/shared/messages.js`, `chrome/userChrome.css`, `README.md`

**Interfaces:**
- Produces: `npm run build` → `dist/`; `npm test`; `npm run start` (web-ext run on LibreWolf/Firefox); the typedefs and constants above; `MSG = { ENTER_MAP, ACTIVATE_CARD, CARDS_CHANGED, GET_STATE }`.

- [ ] **Step 1:** Create `package.json` with scripts `build: node build.mjs`, `test: vitest run`, `start: web-ext run -s dist`, `lint: web-ext lint -s dist`.
- [ ] **Step 2:** Create `manifest.json` with exactly the Global Constraints (permissions, CSP, incognito, commands `toggle-map` and `open-palette`, background `scripts: ["background.js"]`).
- [ ] **Step 3:** Create `userChrome.css` that hides `#TabsToolbar`, `#nav-bar` (shown again when `#urlbar[focused]`), `#sidebar-box`, `#PersonalToolbar`. Document in README: set `toolkit.legacyUserProfileCustomizations.stylesheets = true` and copy the file to `<profile>/chrome/`.
- [ ] **Step 4: Verify.** Run `npm run build && npm run lint`. Expected: 0 errors. Restart the browser with the CSS installed. Expected: page fills the window, Ctrl+L shows the address bar.
- [ ] **Step 5: Commit** `chore: scaffold extension and hide browser UI`

### Task 1: Card placement (R5, Review Focus 5)

**Files:** Create `src/background/layout.js`; Test `tests/layout.test.js`

**Interfaces:**
- Consumes: `Card`, `CARD_W`, `CARD_H`, `GAP`.
- Produces: `placeNewCard(cards: Card[], parentId: string|null) => {x: number, y: number}`.

- [ ] **Step 1: Write failing tests**

```js
test('first card goes to origin', () => {
  expect(placeNewCard([], null)).toEqual({ x: 0, y: 0 });
});
test('child goes right of parent', () => {
  const p = card('p', 0, 0);
  expect(placeNewCard([p], 'p')).toEqual({ x: CARD_W + GAP, y: 0 });
});
test('second child stacks below first child', () => {
  const cards = [card('p', 0, 0), card('c1', CARD_W + GAP, 0, 'p')];
  expect(placeNewCard(cards, 'p')).toEqual({ x: CARD_W + GAP, y: CARD_H + GAP });
});
test('300 cards never overlap', () => {
  const cards = [];
  for (let i = 0; i < 300; i++) {
    const parent = i ? cards[Math.floor(i / 3)].cardId : null;
    cards.push(card(String(i), ...Object.values(placeNewCard(cards, parent)), parent));
  }
  expect(anyOverlap(cards)).toBe(false);
});
```

- [ ] **Step 2:** Run `npx vitest run tests/layout.test.js`. Expected: FAIL (`placeNewCard` not defined).
- [ ] **Step 3:** Implement `placeNewCard`. Approach: candidate = right of parent (or right of the rightmost root card for `null`); step down by `CARD_H + GAP` until no rectangle intersects.
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5: Commit** `feat: place new cards next to their parent`

### Task 2: Viewport math (R6, Review Focus 5)

**Files:** Create `src/canvas/viewport.js`; Test `tests/viewport.test.js`

**Interfaces:**
- Produces: `type View = {x: number, y: number, scale: number}`; `screenToWorld(view, sx, sy) => {x, y}`; `zoomAt(view, sx, sy, factor) => View` (clamped 0.1–2, the world point under the cursor stays fixed); `toTransform(view) => string` (`translate(x px, y px) scale(s)`); `fitAll(cards, screenW, screenH) => View`.

- [ ] **Step 1: Write failing tests**

```js
test('zoomAt keeps the point under the cursor fixed', () => {
  const v = { x: 10, y: 20, scale: 1 };
  const before = screenToWorld(v, 300, 200);
  const after = screenToWorld(zoomAt(v, 300, 200, 1.5), 300, 200);
  expect(after.x).toBeCloseTo(before.x); expect(after.y).toBeCloseTo(before.y);
});
test('scale is clamped', () => {
  expect(zoomAt({ x: 0, y: 0, scale: 1 }, 0, 0, 100).scale).toBe(2);
  expect(zoomAt({ x: 0, y: 0, scale: 1 }, 0, 0, 0.001).scale).toBe(0.1);
});
test('toTransform format', () => {
  expect(toTransform({ x: 5, y: -3, scale: 0.5 })).toBe('translate(5px, -3px) scale(0.5)');
});
test('fitAll on no cards returns identity', () => {
  expect(fitAll([], 1000, 800)).toEqual({ x: 0, y: 0, scale: 1 });
});
```

- [ ] **Step 2:** Run tests. Expected: FAIL.
- [ ] **Step 3:** Implement the four functions.
- [ ] **Step 4:** Run tests. Expected: PASS.
- [ ] **Step 5: Commit** `feat: canvas pan/zoom math`

### Task 3: Storage (R4)

**Files:** Create `src/background/store.js`; Test `tests/store.test.js` (uses `fake-indexeddb/auto` and a stub `browser.storage.local`)

**Interfaces:**
- Produces: `putThumb(cardId: string, blob: Blob) => Promise<void>`; `getThumb(cardId) => Promise<Blob|null>`; `deleteThumb(cardId) => Promise<void>`; `loadLayout() => Promise<Layout>` (default `{cards:{}}`); `saveLayout(layout) => Promise<void>`; `loadSettings() => Promise<Settings>` (default `{keepInMemory: 8, blocklist: []}`, `keepInMemory` clamped 2–30).

- [ ] **Step 1: Write failing tests:** thumb put/get round-trip; `getThumb('missing')` → `null`; delete then get → `null`; `loadLayout()` on empty storage → `{cards:{}}`; `loadSettings()` with stored `keepInMemory: 99` → `30`.
- [ ] **Step 2:** Run tests. Expected: FAIL.
- [ ] **Step 3:** Implement. IndexedDB database `canvas-browser`, store `thumbs`, key = `cardId`. Layout/settings in `browser.storage.local` under keys `layout` and `settings`.
- [ ] **Step 4:** Run tests. Expected: PASS.
- [ ] **Step 5: Commit** `feat: thumbnail and layout storage`

### Task 4: Sensitive-page filter (R8)

**Files:** Create `src/shared/sensitive.js`; Test `tests/sensitive.test.js`

**Interfaces:**
- Produces: `isSensitive(url: string, blocklist: string[]) => boolean`; `isCapturable(url: string) => boolean` (only `http:` and `https:`).

- [ ] **Step 1: Write failing tests**

```js
expect(isSensitive('https://www.mybank.ma/login', ['mybank.ma'])).toBe(true);   // subdomain match
expect(isSensitive('https://notmybank.ma/', ['mybank.ma'])).toBe(false);        // no suffix trick
expect(isSensitive('not a url', [])).toBe(true);                                 // fail closed
expect(isCapturable('about:config')).toBe(false);
expect(isCapturable('moz-extension://abc/canvas.html')).toBe(false);
expect(isCapturable('https://example.com')).toBe(true);
```

- [ ] **Step 2:** Run tests. Expected: FAIL.
- [ ] **Step 3:** Implement with `new URL()`; a host matches when `host === d || host.endsWith('.' + d)`; parse errors return `true`.
- [ ] **Step 4:** Run tests. Expected: PASS.
- [ ] **Step 5: Commit** `feat: sensitive and uncapturable URL filter`

### Task 5: Card lifecycle with stable IDs (R4, R5, Review Focus 2)

**Files:** Create `src/background/cards.js`, `src/background/index.js`; Test `tests/cards.test.js` (stub `browser.tabs`, `browser.sessions`)

**Interfaces:**
- Consumes: `placeNewCard`, `loadLayout`, `saveLayout`, `deleteThumb`.
- Produces: `ensureCard(tab) => Promise<Card>` (reads `sessions.getTabValue(tab.id,'cardId')`, creates one with `crypto.randomUUID()` + `setTabValue` if missing, parent from `tab.openerTabId`); `removeCard(tabId) => Promise<void>`; `updateCard(tabId, {title, url}) => Promise<void>`; `reattachAll() => Promise<void>` (on startup: for every tab, match stored `cardId` → set `card.tabId`; cards whose tab no longer exists are removed). Each change sends `MSG.CARDS_CHANGED`.

- [ ] **Step 1: Write failing tests:** new tab gets a card and a `setTabValue` call; tab with `openerTabId` gets `parentId` of the opener's card; `removeCard` deletes the card and calls `deleteThumb`; **restart:** layout has card `A` with `tabId: 5`, tabs now report id 17 with session value `A` → after `reattachAll`, card `A` has `tabId: 17`; a card with no matching tab is removed.
- [ ] **Step 2:** Run tests. Expected: FAIL.
- [ ] **Step 3:** Implement; in `index.js` wire `tabs.onCreated → ensureCard`, `onRemoved → removeCard`, `onUpdated (title/url) → updateCard`, `runtime.onStartup → reattachAll`. Skip the canvas tab itself (URL starts with `browser.runtime.getURL('')`).
- [ ] **Step 4:** Run tests. Expected: PASS.
- [ ] **Step 5: Commit** `feat: card lifecycle with restart-stable IDs`

### Task 6: Thumbnail on leave (R4, R8, Review Focus 1 and 3)

**Files:** Create `src/background/thumbnails.js`; Modify `src/background/index.js`; Test `tests/thumbnails.test.js`

**Interfaces:**
- Consumes: `isSensitive`, `isCapturable`, `putThumb`, `loadSettings`, card map from Task 5.
- Produces: `captureCard(tab: browser.tabs.Tab) => Promise<'saved'|'skipped'|'failed'>`.

- [ ] **Step 1: Write failing tests:** `about:` URL → `'skipped'`, `captureTab` never called; blocklisted domain → `'skipped'`; `tab.incognito` → `'skipped'`; `captureTab` rejects → `'failed'`, no throw; tab removed while capture is pending (card gone when it resolves) → `putThumb` not called.
- [ ] **Step 2:** Run tests. Expected: FAIL.
- [ ] **Step 3:** Implement: `tabs.captureTab(tab.id, {format: 'jpeg', quality: 80})` → `createImageBitmap` → `OffscreenCanvas` scaled to width 320 → `convertToBlob({type: 'image/webp', quality: 0.7})` → re-check card still exists → `putThumb`. In `index.js`: `tabs.onActivated` captures `previousTabId`. Also capture the current tab before entering the map (Task 8 calls `captureCard`).
- [ ] **Step 4:** Run tests. Expected: PASS.
- [ ] **Step 5: Manual check:** browse 3 sites, open `about:debugging` → extension storage → `thumbs` has 3 entries, each under ~30 KB.
- [ ] **Step 6: Commit** `feat: capture WebP thumbnails when leaving a page`

### Task 7: Canvas rendering + click to switch (R4, R6)

**Files:** Create `src/canvas/canvas.html`, `canvas.css`, `main.js`, `render.js`

**Interfaces:**
- Consumes: `View`, `zoomAt`, `toTransform`, `fitAll`, `getThumb` (through `MSG.GET_STATE` reply `{cards, thumbs: Record<cardId, objectURL>}`), `MSG.ACTIVATE_CARD`.
- Produces: `renderCards(world: HTMLElement, cards: Card[], thumbs) => void` (keyed by `cardId`, updates in place); drag updates `card.x/y` and sends the new layout on pointerup; click sends `{type: ACTIVATE_CARD, cardId}`; background answers by `tabs.update(tabId, {active: true})`.

- [ ] **Step 1:** Build the page: one `#world` div; pan with drag on empty space, zoom with wheel through `zoomAt`; apply `toTransform` inside `requestAnimationFrame` only. Cards are `<div>` with `<img>` + title; no thumbnail → placeholder showing the favicon letter.
- [ ] **Step 2:** Revoke old object URLs on each `CARDS_CHANGED` refresh.
- [ ] **Step 3: Verify (manual):** open 10 pages, open the canvas page → 10 cards; drag one, reload the canvas → position kept; click a card → that page shows. With a script creating 300 test cards, Firefox Profiler during pan/zoom shows no "Layout" or "Styles" entries per frame.
- [ ] **Step 4: Commit** `feat: canvas map with pan, zoom, drag and click to switch`

### Task 8: Toggle hotkey + FLIP transitions (R3, R6, Review Focus 4)

**Files:** Create `src/canvas/transition.js`; Modify `src/background/index.js`, `src/canvas/main.js`; Test `tests/transition.test.js`

**Interfaces:**
- Produces: `computeFlip(from: DOMRectLike, to: DOMRectLike) => {tx, ty, scale}` (pure); `playFlip(el, from, to, reverse=false) => Promise<void>` (Web Animations API, 220 ms, Global Constraints easing); background `getCanvasTab() => Promise<number>` (finds the canvas tab by URL; creates and hides it with `tabs.hide` if missing).

- [ ] **Step 1: Write failing tests**

```js
test('full screen into card', () => {
  const r = computeFlip({ x: 0, y: 0, width: 1600, height: 1000 }, { x: 100, y: 50, width: 320, height: 200 });
  expect(r).toEqual({ tx: 100, ty: 50, scale: 0.2 });
});
test('identical rects is identity', () => {
  const a = { x: 3, y: 4, width: 10, height: 10 };
  expect(computeFlip(a, a)).toEqual({ tx: 0, ty: 0, scale: 1 });
});
```

- [ ] **Step 2:** Run tests. Expected: FAIL.
- [ ] **Step 3:** Implement `computeFlip` (scale = `to.width / from.width`) and `playFlip`.
- [ ] **Step 4:** Run tests. Expected: PASS.
- [ ] **Step 5:** Wire `commands.onCommand('toggle-map')`: on a page → `captureCard(tab)` → `getCanvasTab()` → activate → send `{type: ENTER_MAP, cardId}`; the canvas shows that thumbnail full screen and plays the flip into the card. On the canvas → return to the last page. Card click → reverse flip, then `ACTIVATE_CARD`.
- [ ] **Step 6: Verify (manual):** hotkey zooms out smoothly; close the canvas tab via `about:debugging` or the palette, press the hotkey → canvas comes back.
- [ ] **Step 7: Commit** `feat: hotkey toggle with zoom transitions`

### Task 9: Memory policy (R7)

**Files:** Create `src/background/memory.js`; Modify `src/background/index.js`; Test `tests/memory.test.js`

**Interfaces:**
- Consumes: `loadSettings().keepInMemory`.
- Produces: `pickTabsToDiscard(tabs: {id, lastAccessed, active, pinned, audible, discarded, isCanvas}[], keep: number) => number[]`.

- [ ] **Step 1: Write failing tests:** 12 tabs, `keep = 8` → 4 least recently accessed IDs; active, pinned, audible and canvas tabs never returned; already-discarded tabs aren't counted toward `keep` and aren't returned again; `keep` ≥ tab count → `[]`.
- [ ] **Step 2:** Run tests. Expected: FAIL.
- [ ] **Step 3:** Implement; in `index.js` call it on `tabs.onActivated` (debounced 2 s) and run `tabs.discard(ids)`.
- [ ] **Step 4:** Run tests. Expected: PASS.
- [ ] **Step 5: Commit** `feat: unload least-recently-used pages`

### Task 10: Command palette (R9)

**Files:** Create `src/canvas/palette.js`; Modify `src/canvas/main.js`, `src/background/index.js`; Test `tests/palette.test.js`

**Interfaces:**
- Produces: `parseInput(text: string) => {type: 'url'|'search'|'close', value: string}`; palette UI opened by `Ctrl+K` in the canvas or the `open-palette` command (which switches to the canvas first).

- [ ] **Step 1: Write failing tests**

```js
expect(parseInput('example.com')).toEqual({ type: 'url', value: 'https://example.com/' });
expect(parseInput('https://a.b/c?d')).toEqual({ type: 'url', value: 'https://a.b/c?d' });
expect(parseInput('rust borrow checker')).toEqual({ type: 'search', value: 'rust borrow checker' });
expect(parseInput('javascript:alert(1)').type).toBe('search');   // never navigate to javascript:
expect(parseInput('>close')).toEqual({ type: 'close', value: '' });
```

- [ ] **Step 2:** Run tests. Expected: FAIL.
- [ ] **Step 3:** Implement: only `http:`/`https:` become URLs; a bare word containing a dot and no spaces gets `https://`. `search` uses `browser.search.query({text, disposition: 'NEW_TAB'})` (the user's default engine). `close` closes the last active page.
- [ ] **Step 4:** Run tests. Expected: PASS.
- [ ] **Step 5: Commit** `feat: command palette`

### Task 11: Security pass (R1, R8)

**Files:** Modify `README.md`

- [ ] **Step 1:** README setup section: install LibreWolf (or Firefox + arkenfox `user.js`), install uBlock Origin, enable HTTPS-Only mode, load the extension.
- [ ] **Step 2: Verify:** `npm run lint` → 0 warnings; `grep -rE "fetch\(|XMLHttpRequest|WebSocket|eval\(|new Function" src` → no matches; with the browser's Network Monitor open on the canvas page during a full toggle cycle → 0 requests.
- [ ] **Step 3: Verify:** in a private window the toggle does nothing and no thumbnails are created.
- [ ] **Step 4: Commit** `docs: hardened setup and security checks`

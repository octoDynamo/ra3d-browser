# How ra3d works

This explains how ra3d is built and why, with links into the code. Read it top to bottom once, then use it as a map. Links point at line numbers as of version 0.1.0; if the code has moved, search for the function name.

**Contents**

1. [The big picture](#1-the-big-picture)
2. [Follow one key press](#2-follow-one-key-press)
3. [Hiding the browser](#3-hiding-the-browser)
4. [The background script](#4-the-background-script)
5. [Cards that survive a restart](#5-cards-that-survive-a-restart)
6. [Thumbnails](#6-thumbnails)
7. [The map page](#7-the-map-page)
8. [The zoom animation](#8-the-zoom-animation)
9. [Memory](#9-memory)
10. [Security](#10-security)
11. [Turning LibreWolf into ra3d](#11-turning-librewolf-into-ra3d)
12. [Testing](#12-testing)
13. [What changed from the plan](#13-what-changed-from-the-plan)
14. [Going further: compiling your own engine](#14-going-further-compiling-your-own-engine)
15. [Exercises](#15-exercises)

## 1. The big picture

A browser is roughly two things: an **engine** (Gecko: networking, HTML, CSS, JavaScript, video, sandboxing; tens of millions of lines) and an **interface** around it (tabs, address bar, menus). ra3d keeps the engine and replaces the interface.

| Layer | What it does | Where |
|---|---|---|
| Engine | Draws pages, blocks fingerprinting, isolates sites | LibreWolf, not our code |
| Window style | Hides the tab bar and parks the toolbar off-screen | [`chrome/userChrome.css`](../chrome/userChrome.css) |
| Extension: background | Knows which pages exist, photographs and unloads them | [`src/background/`](../src/background) |
| Extension: map | Draws the cards, pan, zoom, drag, animation | [`src/canvas/`](../src/canvas) |
| Packaging | Name, icon, default settings, bundling | [`scripts/make-browser.mjs`](../scripts/make-browser.mjs), [`browser/`](../browser) |

The map is an ordinary browser tab showing a page that belongs to the extension. You never see it as a tab because the tab bar is hidden.

```
 a page  --hotkey-->  background script  --message-->  map page
   ^                        |      |                      |
   |                  storage.local  IndexedDB <--reads---+
   |                    (layout)    (thumbnails)          |
   +------- background activates the tab <---- click -----+
```

## 2. Follow one key press

The quickest way to understand the code is to trace Ctrl+Shift+Space on a page:

1. The shortcut is declared in [`manifest.json`](../manifest.json#L22). The browser calls [`onCommand`](../src/background/index.js#L42) with the current tab.
2. [`enterMap`](../src/background/index.js#L30) photographs the page with [`grab`](../src/background/thumbnails.js#L15). It waits at most 400 ms, so a slow page cannot block the hotkey.
3. It sends that picture to the map with [`sendToMap`](../src/background/map-tab.js#L29), **before** showing the map.
4. The map covers itself with the picture in [`prepareEnter`](../src/canvas/main.js#L128), waits until it is decoded, and answers.
5. Only now does the background switch tabs. You see a page replaced by a picture of itself, so nothing seems to change.
6. The picture shrinks into its card ([`playFlip`](../src/canvas/transition.js#L14)).
7. Afterwards a 320 px copy is stored by [`saveThumb`](../src/background/thumbnails.js#L28).

**The lesson:** a smooth transition is mostly about *order*. Prepare the next thing while it is hidden, then swap.

## 3. Hiding the browser

Firefox's own interface is made of HTML-like elements styled with CSS. If `toolkit.legacyUserProfileCustomizations.stylesheets` is on ([set here](../browser/ra3d.cfg#L8)), Firefox also loads `chrome/userChrome.css` from your profile, so you can restyle the browser itself.

- The tab bar is removed with [`display: none`](../chrome/userChrome.css#L25).
- The toolbar is only [moved off the top edge](../chrome/userChrome.css#L9). With `display: none`, Ctrl+L would stop working, because an element that is not displayed cannot receive focus.
- Two pixels stay inside the window to catch the mouse. `:hover`, focus, or an open menu [bring it back](../chrome/userChrome.css#L14).
- The minimize, maximize and close buttons normally live in the tab bar. Firefox has a second set in the toolbar for its vertical-tabs mode, so we [switch those on](../chrome/userChrome.css#L35).

`userChrome.css` is not a stable API. A browser update can rename an element, and then a toolbar may reappear. That is cosmetic, and fixed by editing this one file.

## 4. The background script

[`src/background/index.js`](../src/background/index.js) has no interface. It listens to browser events and calls small modules.

**It does not run all the time.** Under Manifest V3, Firefox stops the script when idle and starts it again for the next event. Ordinary variables are then lost, so state has to live in storage:

| Storage | Lifetime | Used for |
|---|---|---|
| Module variable | Until the script is stopped | Timers, calls in progress |
| `storage.session` | Until the browser closes | [last page per window](../src/background/index.js#L19) |
| `storage.local` | Permanent | [layout and settings](../src/background/store.js#L30) |
| IndexedDB | Permanent, good with binary data | [thumbnails](../src/background/store.js#L14) |

**Every change goes through a queue.** Changing a card means load the layout, edit it, save it. Suppose two events do that at once:

```
A loads {1}          B loads {1}
A saves {1, 2}       B saves {1, 3}     <- card 2 is lost
```

This is a *lost update*, a classic race condition. JavaScript running on one thread does not prevent it, because every `await` lets other code run. [`mutate`](../src/background/cards.js#L21) chains each change onto the previous one, so they run strictly one at a time. The test "simultaneous changes do not overwrite each other" in [`tests/cards.test.js`](../tests/cards.test.js) checks it.

**Only the background writes the layout.** The map asks for changes by [message](../src/shared/messages.js#L2), and [`handlers`](../src/background/index.js#L132) performs them. One writer means one place to look when data is wrong.

## 5. Cards that survive a restart

The browser numbers tabs from 1 again at every start. If cards remembered tab numbers, a restart would attach them to the wrong pages.

So each card has its own random `cardId`, and the tab carries it through `sessions.setTabValue`. Firefox saves that value with the tab and restores it with the tab. The tab number is only a cache. [`ensureIn`](../src/background/cards.js#L67) handles the awkward cases:

- **Restored tab:** has a known id, so it is linked to its old card.
- **Duplicated tab:** Firefox copies the value too, so two live tabs share one id. The second gets a new card.
- **Late id:** a tab can appear before its saved value does. It gets a temporary card, replaced once the real id shows up.

[`attachOnce`](../src/background/cards.js#L38) clears the old tab numbers the first time anything happens after a start. It knows it is a new start because `storage.session` is empty. Relying on the "browser started" event would be fragile, since other events can arrive first.

**Sleeping cards.** When a window closes, its cards stay with `tabId: null` ([`sleepCard`](../src/background/cards.js#L108)). Clicking one opens a new tab and gives it the old id ([`wakeCard`](../src/background/cards.js#L136)). Only closing a page deletes its card.

**Placement.** [`placeNewCard`](../src/background/layout.js#L12) tries the spot right of the parent and steps down until nothing overlaps. Two rectangles overlap when they overlap on both axes, which is the four comparisons at the top of that file.

## 6. Thumbnails

[`src/background/thumbnails.js`](../src/background/thumbnails.js) does: capture → shrink to 320 px → compress to WebP → store.

Two races are handled explicitly, because capturing takes time and the world moves on meanwhile:

- The page may have **navigated to a blocked site**. [The rule is checked again after capturing](../src/background/thumbnails.js#L19).
- The tab may have **closed**. The card is looked up [just before saving](../src/background/thumbnails.js#L31) and [once more after](../src/background/thumbnails.js#L35), so no orphan picture is left behind.

Failures are returned as values (`'saved'`, `'skipped'`, `'failed'`), not thrown. A page that cannot be photographed is normal, not an error.

[`shrink`](../src/background/thumbnails.js#L50) decodes the image by hand with `atob`. The usual shortcut, `fetch(dataUrl)`, is blocked by our own security policy, and keeping that policy strict is worth one extra line.

## 7. The map page

**Coordinates.** Cards live in *world* coordinates that never change when you pan. The *view* `{x, y, scale}` says how the world maps to the screen:

```
screen = world * scale + offset
world  = (screen - offset) / scale
```

[`zoomAt`](../src/canvas/viewport.js#L13) keeps the point under the cursor still: find the world point under the cursor, change the scale, then choose the offset that puts the same point back. These functions are *pure* (same input, same output, no browser needed), so they are trivial to test.

**Why 300 cards stay smooth.** A browser draws a frame in stages: style → layout → paint → composite. Changing `left` or `width` triggers all of them. Changing `transform` usually needs only the last, which the GPU does. So:

- Panning changes [one `transform` on one element](../src/canvas/main.js#L28), however many cards there are.
- A mouse can send several events per frame. [`setView`](../src/canvas/main.js#L24) remembers the latest and writes once per frame through `requestAnimationFrame`.
- [`contain: strict`](../src/canvas/canvas.css#L23) promises that nothing inside a card affects anything outside it.
- [`renderCards`](../src/canvas/render.js#L45) reuses existing elements instead of rebuilding them. This is the idea behind "keys" in React.

**Click or drag?** Hands shake, so [a movement under 4 px counts as a click](../src/canvas/pointer.js#L5).

**Bursts of updates.** Loading one page fires several change events. [`scheduleRefresh`](../src/canvas/main.js#L75) runs one refresh at a time and folds the rest into a single follow-up.

**Object URLs.** `URL.createObjectURL` keeps its image in memory until told otherwise. [`loadThumb`](../src/canvas/main.js#L44) revokes the old one on replacement; forgetting that is a common leak.

## 8. The zoom animation

The technique is called **FLIP**: lay the element out in its *final* place, then use a transform to make it look as if it is somewhere else, and animate that. [`computeFlip`](../src/canvas/transition.js#L7) is three lines of arithmetic: how far to move, and how much to scale.

- Going to the map uses a full-size picture that is dropped afterwards, because a 320 px image stretched to full screen looks blurry.
- Returning uses the small thumbnail. It is blurry for a moment, but the real page replaces it within a quarter of a second.
- Returning swaps the keyframes instead of playing backwards. Backwards would also reverse the easing, and the motion would start slowly and stop abruptly.
- If Windows is set to reduce motion, the duration becomes 0.

## 9. Memory

[`pickTabsToDiscard`](../src/background/memory.js#L7) is a **least recently used** (LRU) policy: sort by last use, unload from the old end. Active, pinned and audible pages use up slots but are never unloaded. `tabs.discard` frees the page but keeps the tab, and it reloads when opened.

It is [debounced](../src/background/index.js#L85) by two seconds: flicking through ten pages triggers one cleanup, not ten.

## 10. Security

| Rule | How it is enforced |
|---|---|
| The extension never talks to the network | [`connect-src 'none'`](../manifest.json#L19): the browser blocks it, so a mistake in our code cannot leak anything |
| No remote code | `script-src 'self'` in the same line, and zero runtime dependencies |
| Page titles cannot inject HTML | [`textContent`](../src/canvas/render.js#L18), never `innerHTML` |
| Typed text cannot run code | [`parseInput`](../src/canvas/palette.js#L6) only ever produces `http(s)` addresses. `javascript:…` becomes a search |
| Private windows are invisible to us | [`"incognito": "not_allowed"`](../manifest.json#L14) |
| Only our map can give orders | The [message listener](../src/background/index.js#L156) ignores every other sender |
| Blocked sites are never photographed | [`isSensitive`](../src/shared/sensitive.js#L2) |

Two details in `isSensitive` are worth learning:

- **It fails closed.** A URL that cannot be parsed counts as sensitive. When a security check is unsure, it should refuse.
- **It matches on a dot.** `host.endsWith('mybank.ma')` would also match `notmybank.ma`. Comparing with `'.mybank.ma'` does not.

**Know the limits:**

- Thumbnails are stored unencrypted in your profile. Anyone who can read your Windows files can see them. Add banks, mail and health sites to the list in Settings.
- `xpinstall.signatures.required` is off so that our unsigned extension can install. ra3d will therefore also accept other unsigned extensions if you approve them. Install extensions only from addons.mozilla.org.
- With the toolbar hidden, you do not see the address. Touch the top edge before typing a password, to check which site you are on.
- Browsing history is kept on disk, because restoring your pages needs it. Cookies are still cleared on exit (LibreWolf's default), so sites will ask you to log in again unless you add exceptions in the browser's privacy settings.

## 11. Turning LibreWolf into ra3d

`npm run browser` runs [`makeApp`](../scripts/make-browser.mjs#L23), which copies LibreWolf into its own folder and changes the copy:

1. **Program:** `librewolf.exe` becomes `ra3d.exe`, with our icon and name written into it.
2. **Name inside the interface:** Firefox keeps its interface in `omni.ja`, which is a zip file. [`rebrand`](../scripts/make-browser.mjs#L65) replaces the brand files and logos, and [`rewriteZip`](../scripts/zip.mjs#L37) writes the zip back. A zip is simply file bodies followed by a directory of where each one starts.
3. **Settings:** [`browser/ra3d.cfg`](../browser/ra3d.cfg) is appended to LibreWolf's configuration.
4. **Extension:** an enterprise policy ([`force_installed`](../scripts/make-browser.mjs#L48)) installs ours automatically, from a file on disk.

The new copy is built next to the old one and [swapped in at the end](../scripts/make-browser.mjs#L52), so a failure halfway leaves your working browser alone.

The icon is drawn by [`scripts/icon.mjs`](../scripts/icon.mjs) with no image library: for each pixel it asks whether 16 sample points fall inside the bolt. A PNG is compressed rows of pixels plus checksums, and an ICO is a list of PNGs.

| What | Where |
|---|---|
| Program | `%LOCALAPPDATA%\Programs\ra3d` |
| Your data | `%APPDATA%\ra3d\profile` |

Rebuilding replaces the program and never touches your data, apart from refreshing `userChrome.css`.

### Updating, which matters

ra3d does not update itself. Browser security bugs are found constantly, so **do this every couple of weeks**, with ra3d closed:

```
winget upgrade LibreWolf.LibreWolf
npm run browser
npm run e2e
```

After changing the extension, raise `version` in **both** `manifest.json` and `package.json`, then run `npm run browser`. If the version stays the same, the browser assumes it already has that extension and skips it.

## 12. Testing

- **Unit tests** (`npm test`) cover logic and run without a browser. [`tests/fake-browser.js`](../tests/fake-browser.js) is a small imitation of the extension API.
- **End-to-end tests** (`npm run e2e`) start the real ra3d with a temporary profile and press real keys. [`scripts/marionette.mjs`](../scripts/marionette.mjs) talks to Marionette, the remote control built into Firefox, over a plain TCP socket.

You need both. The first end-to-end run found a bug that every unit test had missed: the map kept its old zoom, so newer cards were off-screen. Each function was correct; the combination was not.

## 13. What changed from the plan

The original is in [`PLAN.md`](PLAN.md). These are the deliberate differences:

| Plan | Built | Why |
|---|---|---|
| Map in a hidden tab, `tabHide` permission | Ordinary tab, no such permission | The tab bar is already hidden. A visible tab can also be the page's *successor*, so closing a page [lands on the map](../src/background/index.js#L108) and closing the last one does not close the window |
| `Ctrl+Shift+K` from a page | `Alt+K` | Firefox uses `Ctrl+Shift+K` for its web console |
| Cards without a tab are deleted | They sleep | One failed session restore would have erased the map |
| Background sends thumbnails to the map | The map reads IndexedDB itself | The background script can be stopped, which would break the images it handed out |
| Thumbnail used for the zoom-out | Full-size picture, never stored | Sharpness |
| Minimum version 128 | 142 | Needed for the privacy declaration in the manifest. ra3d ships its own engine anyway |
| Four dev dependencies | Plus `rcedit` | Writes the icon into the `.exe` |
| Under 100 lines per task | Some are larger | Splitting the map page further would have left commits that do not run |

## 14. Going further: compiling your own engine

**What you have now** controls the name, interface, settings, defaults and bundled extension. **What it cannot do** is change the engine itself, such as adding a new extension API, changing how pages render, or removing code from the program.

That needs a source build. My advice is to wait until you hit something this setup cannot do. The cost is not the first build, it is every one after it: each security release means merging, compiling and testing again, and a fork that falls behind is less safe than LibreWolf.

When you are ready:

1. Read Mozilla's [Building Firefox on Windows](https://firefox-source-docs.mozilla.org/setup/windows_build.html). It asks for MozillaBuild, 8 GB of RAM or more and about 40 GB of disk. This PC has 16 GB and had 146 GB free, so it qualifies, but expect full builds to take hours.
2. Get plain Firefox to compile with `./mach build` and start with `./mach run` before changing anything.
3. Then look at LibreWolf's source. It is a set of patches and settings applied on top of Firefox, not a separate codebase. Yours would work the same way.
4. Move this project's parts in:

| Here | In a source build |
|---|---|
| `rebrand()` and `browser/icon.svg` | A branding folder, `browser/branding/ra3d/` |
| `browser/ra3d.cfg` | Default preferences in the source |
| `chrome/userChrome.css` | The browser's own theme CSS |
| `src/` | A built-in extension |

The extension would move over almost unchanged, so nothing here is wasted.

**Names and licence:** Firefox and LibreWolf are open source under the MPL 2.0, so you may modify them. Their *names and logos* are separate. If you ever share ra3d, keep it under your own name, keep the licence notices, and publish the source of any MPL files you changed.

## 15. Exercises

Roughly in order of difficulty. Run `npm test` after each one.

1. Change the accent colour: `--bolt` in [`canvas.css`](../src/canvas/canvas.css) and the colour in `icon.svg` and `icon.mjs`.
2. Make the animation 400 ms, then 120 ms. Notice how the feel changes.
3. Add a `>settings` command to the palette. Write the test in `tests/palette.test.js` first.
4. Show the site name under each title.
5. Draw a line from each card to its parent. `parentId` is already stored.
6. Let the palette find open pages by title.
7. Remove the queue in `mutate` (call `edit` directly) and watch which test fails. Then put it back.

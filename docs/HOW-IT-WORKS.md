# How ra3d works

This explains how ra3d is built and why, with links into the code. Read it top to bottom once, then use it as a map. The links point at line numbers as of version 0.2.1. If the code has moved, search for the function name.

**Contents**

1. [The big picture](#1-the-big-picture)
2. [Follow one key press](#2-follow-one-key-press)
3. [The window](#3-the-window)
4. [The background script](#4-the-background-script)
5. [Cards that survive a restart](#5-cards-that-survive-a-restart)
6. [Pictures](#6-pictures)
7. [The map page](#7-the-map-page)
8. [The zoom](#8-the-zoom)
9. [Memory](#9-memory)
10. [Security](#10-security)
11. [Turning LibreWolf into ra3d](#11-turning-librewolf-into-ra3d)
12. [Testing](#12-testing)
13. [Mistakes worth learning from](#13-mistakes-worth-learning-from)
14. [What changed from the plan](#14-what-changed-from-the-plan)
15. [Going further: compiling your own engine](#15-going-further-compiling-your-own-engine)
16. [Exercises](#16-exercises)

## 1. The big picture

A browser is roughly two things: an **engine** (Gecko: networking, HTML, CSS, JavaScript, video, sandboxing; tens of millions of lines) and an **interface** around it (tabs, address bar, menus). ra3d keeps the engine and replaces the interface.

| Layer | What it does | Where |
|---|---|---|
| Engine | Draws pages, blocks fingerprinting, isolates sites | LibreWolf, not our code |
| Window style | Hides the tab bar and parks the toolbar above the window | [`chrome/userChrome.css`](../chrome/userChrome.css) |
| Window script | Slides the toolbar in and out, gives the map its place, guards the hotkeys | [`browser/window.js`](../browser/window.js) |
| Extension: background | Knows which pages exist, photographs and unloads them | [`src/background/`](../src/background) |
| Extension: map | Draws the cards; pan, zoom, drag, palette | [`src/canvas/`](../src/canvas) |
| Packaging | Name, icon, default settings, bundling | [`scripts/make-browser.mjs`](../scripts/make-browser.mjs), [`browser/`](../browser) |

The map is a browser tab that shows a page of the extension. You never see it as a tab because the tab bar is hidden.

```
 a page  --hotkey-->  background script  --message-->  map page
   ^                        |      |                      |
   |                  storage.local  IndexedDB <--reads---+
   |                     (cards)     (pictures)           |
   +----- background brings the tab to the front <--------+ click
```

**Why both an extension and a window script?** An extension has few rights and a documented set of functions, so it is safe and survives browser updates. But it cannot touch the window around the page. A window script can do everything, and the next update may rename whatever it uses. So the extension does all it can, and the window script does only the rest, in small parts that fail one by one.

## 2. Follow one key press

The quickest way to understand the code is to trace Ctrl+Shift+Space on a page:

1. The hotkey is declared in [`manifest.json`](../manifest.json#L22). The window script makes sure that [no page can see or block it](../browser/window.js#L248).
2. The browser calls [`onCommand`](../src/background/index.js#L69). Presses wait in line, and [`press`](../src/background/index.js#L77) looks at which tab is in front only when it is its turn.
3. [`enterMap`](../src/background/index.js#L48) photographs the page with [`grab`](../src/background/thumbnails.js#L16). It waits at most 300 ms, so a slow page cannot hold up the hotkey.
4. It sends the picture and the list of cards to the map with [`sendToMap`](../src/background/map-tab.js#L28), **before** showing the map.
5. The map lays the picture over its card and moves in so far that this card fills the window ([`enter`](../src/canvas/main.js#L162)). Its first frame now looks exactly like the page. Then it answers.
6. Only now does the background switch tabs. You see a page replaced by a picture of itself, so nothing seems to change.
7. The map [zooms out](../src/canvas/transition.js#L20).
8. Afterwards a 320 px copy of the picture is stored by [`saveThumb`](../src/background/thumbnails.js#L29).

**The lesson:** a smooth transition is mostly about *order*. Prepare the next thing while it is hidden, then swap.

## 3. The window

### Hiding the browser

Firefox's own interface is made of HTML-like elements styled with CSS. If `toolkit.legacyUserProfileCustomizations.stylesheets` is on ([set here](../browser/ra3d.cfg#L8)), Firefox also loads `chrome/userChrome.css` from your profile, so you can restyle the browser itself.

- The tab bar is removed with [`display: none`](../chrome/userChrome.css#L62).
- The toolbar is only [moved above the top edge](../chrome/userChrome.css#L16). With `display: none`, Ctrl+L would stop working, because an element that is not displayed cannot take the keyboard.
- The minimize, maximize and close buttons normally live in the tab bar. Firefox has a second set in the toolbar, so we [switch those on](../chrome/userChrome.css#L66).

**It fails safely.** Every rule needs [an attribute](../chrome/userChrome.css#L7) that the window script sets. If the script breaks after an update, [the attribute goes away](../browser/window.js#L377), the normal toolbar comes back, and you can keep working.

### The toolbar

The first version used CSS alone (`:hover`). The toolbar covered the top of the page, and CSS cannot know whether somebody is using it. [`toolbar()`](../browser/window.js#L29) replaced that:

- **The page moves down** by the toolbar's height, so [nothing is covered](../chrome/userChrome.css#L31). It is moved with `transform`, not resized. A resize makes the site lay itself out again, once when the toolbar comes and once when it goes.
- **It waits for intent.** The mouse has to [rest on the edge](../browser/window.js#L25) for a moment. A click there [belongs to the page](../browser/window.js#L85).
- **It asks whether the toolbar is in use:** does it have the keyboard, an open menu, or a panel that hangs from it ([`inUse`](../browser/window.js#L41))? Apart from the mouse, nothing else keeps it out.
- **It never moves the page at a bad moment** ([`apply`](../browser/window.js#L50)). Not between the press and the release of a mouse button, or the click would miss. Not while a drop-down list is open, or the list would stay behind.

### The map's place

Left alone, Firefox treats the map like any tab: Ctrl+Tab stops there, and an address typed on the map replaces it. But Firefox already has one tab without these problems, its own "Firefox View". So [one assignment](../browser/window.js#L147) puts the map in that place. Before you fight a program, look for something in it that already behaves the way you want.

Closing a page has to lead to the map. For that, [`map()`](../browser/window.js#L139) replaces a few of Firefox's functions, such as [the one that picks the next tab](../browser/window.js#L171), and calls the original whenever the map is not involved. This is called *monkey patching*. It is powerful and fragile, so it happens in this one file only.

One detail shows how such things go. Firefox does not count hidden tabs, so closing the last page would open an empty one. The map is therefore [an ordinary tab](../browser/window.js#L178) while a page closes. But a page can ask "Leave this page?" first, and that question can stay open for minutes, so during the question the map gets its place back.

**When the map crashes.** All extensions share one process, and a crash of that process leaves a dead tab where the map was. The extension cannot repair this, because it has crashed as well. So the window script [clears the dead tab away](../browser/window.js#L229). Firefox then shows the page you came from, and ra3d makes a new map.

### The hotkeys

A web page sees keys before the browser does. It could keep ours for itself, or be too busy to pass them on. And Ctrl+Shift+Space contains Space, which presses the button you clicked last. [`hotkeys()`](../browser/window.js#L246) marks them as *reserved*, as Firefox does with Ctrl+T, so pages never get them.

That does not cover what Firefox draws itself: settings, print preview, question boxes. Those run in the same process as the window, so there [the key is taken first](../browser/window.js#L262).

Firefox starts extensions a moment after its window, and forgets a hotkey that was pressed before that. Until ra3d is ready, the window script therefore [holds the key press](../browser/window.js#L273), wakes ra3d up, and presses the key again.

### Signs of life

Without a tab bar, nothing tells you that a page is loading or that a link opened in the background. [`signs()`](../browser/window.js#L290) adds a thin line and a short note. The line also appears when the map takes longer than 150 ms to come.

### Warming up

A graphics driver compiles each kind of drawing when it is first needed. Because of that, the first zoom after a start froze for a sixth of a second. [`warmUp()`](../browser/window.js#L342) draws a few cards in a corner of 4 by 4 pixels shortly after the start, so it is done before you need it.

## 4. The background script

[`src/background/index.js`](../src/background/index.js) has no interface. It listens to browser events and calls small modules.

**It does not run all the time.** Under Manifest V3, Firefox stops the script when idle and starts it again for the next event. Ordinary variables are then lost, so state has to live in storage:

| Storage | Lifetime | Used for |
|---|---|---|
| Module variable | Until the script is stopped | Timers, calls in progress |
| `storage.session` | Until the browser closes | [Last page per window](../src/background/index.js#L19), [places of closed cards](../src/background/cards.js#L79) |
| `storage.local` | Permanent | [Cards and settings](../src/background/store.js#L30) |
| IndexedDB | Permanent, good with binary data | [Pictures](../src/background/store.js#L16) |

**Every change goes through a queue.** Changing a card means: load the cards, edit, save. Suppose two events do that at once:

```
A loads {1}          B loads {1}
A saves {1, 2}       B saves {1, 3}     <- card 2 is lost
```

This is a *lost update*, a classic race condition. JavaScript running on one thread does not prevent it, because every `await` lets other code run. [`mutate`](../src/background/cards.js#L29) chains each change onto the previous one, so they run strictly one at a time.

**Only the background writes the cards.** The map asks for changes by [message](../src/shared/messages.js#L8), and [`handlers`](../src/background/index.js#L201) performs them. One writer means one place to look when data is wrong.

**Answers can come late.** Go quickly from page A to B to C, and three copies of [`onActivated`](../src/background/index.js#L151) run at the same time. If each one saved "last page" at its end, a slow A could overwrite C. So it saves [first](../src/background/index.js#L157) and does the slow work after.

**It is not alone.** Firefox runs all extensions in one process. When uBlock prepares its filter lists, soon after a start, ours can wait for a second or more. ra3d cannot prevent that. It shows the loading line, and [counts impatient presses as one](../src/background/index.js#L72).

## 5. Cards that survive a restart

The browser numbers tabs from 1 again at every start. If cards remembered tab numbers, a restart would attach them to the wrong pages.

So each card has its own random `cardId`, and the tab carries it through `sessions.setTabValue`. Firefox saves that value with the tab and restores it with the tab. The tab number is only a cache. [`ensureIn`](../src/background/cards.js#L85) handles the awkward cases:

- **Restored tab:** has a known id, so it is linked to its old card.
- **Duplicated tab:** Firefox copies the value too, so two live tabs share one id. The second gets a new card.
- **Late id:** a tab can appear before its saved value does. It gets a temporary card, replaced once the real id shows up.
- **Reopened tab** (Ctrl+Shift+T): the id comes back, but the card was deleted. Its [place was remembered](../src/background/cards.js#L79), so it returns there.
- **Empty new tab:** gets [no card](../src/background/cards.js#L13) until it shows a page, and is closed when you leave it.

[`attachOnce`](../src/background/cards.js#L47) clears the old tab numbers the first time anything happens after a start. It knows it is a new start because `storage.session` is empty. Relying on the "browser started" event would be fragile, since other events can arrive first.

**Sleeping cards.** When a window closes, its cards stay with `tabId: null` ([`sleepCard`](../src/background/cards.js#L130)). Clicking one opens a new tab and gives it the old id ([`wakeCard`](../src/background/cards.js#L164)). Only closing a page deletes its card.

**Placement.** A page opened from another one goes to the [nearest free place](../src/background/layout.js#L34) beside it. Any other page takes the [next place in a grid](../src/background/layout.js#L24) that has about the shape of a screen, so "show everything" keeps the cards large. Two rectangles overlap when they overlap on both axes, which is the four comparisons in [`isFree`](../src/background/layout.js#L6). "Tidy up" [places all cards again](../src/background/layout.js#L45), as if you had just opened them one after another.

## 6. Pictures

[`src/background/thumbnails.js`](../src/background/thumbnails.js) does: capture → shrink to 320 px → compress to WebP → store. A page is photographed when you leave it. One that loads in the background was never left, so it gets its picture [half a second after loading](../src/background/index.js#L144).

Capturing takes time and the world moves on meanwhile. Two races are handled explicitly:

- The page may have **navigated to a blocked site**. [The rule is checked again after capturing](../src/background/thumbnails.js#L20).
- The tab may have **closed**. The card is looked up just before saving and [once more after](../src/background/thumbnails.js#L36), so no orphan picture is left behind.

Failures are returned as values (`'saved'`, `'skipped'`, `'failed'`), not thrown. A page that cannot be photographed is normal, not an error.

[`toBlob`](../src/shared/image.js#L2) decodes the image by hand. The usual shortcut, `fetch(dataUrl)`, is blocked by our own security policy, and keeping that policy strict is worth one extra line.

## 7. The map page

**Coordinates.** Cards live in *world* coordinates that never change when you pan. The *view* `{x, y, scale}` says how the world maps to the screen:

```
screen = world * scale + offset
world  = (screen - offset) / scale
```

[`zoomAt`](../src/canvas/viewport.js#L13) keeps the point under the mouse still: find the world point under it, change the scale, then choose the offset that puts the same point back. These functions are *pure* (same input, same output, no browser needed), so they are easy to test.

**The camera.** [`createCamera`](../src/canvas/camera.js#L8) owns the view. A hand on the map moves it directly. One step of the mouse wheel would be a jump of 15 %, so the camera *glides* there: in every frame it covers a share of the way that is left. The share depends on [the time since the last frame](../src/canvas/camera.js#L22), so it feels the same on a 60 Hz and a 144 Hz screen.

**Why 300 cards stay smooth.** A browser draws a frame in stages: style → layout → paint → composite. Changing `left` or `width` triggers all of them. Changing `transform` usually needs only the last, which the graphics card does. So:

- Panning and zooming change [one `transform` on one element](../src/canvas/camera.js#L17), however many cards there are.
- [`contain: strict`](../src/canvas/canvas.css#L25) promises that nothing inside a card affects anything outside it.
- [`renderCards`](../src/canvas/render.js#L76) keeps the elements it has and [skips cards that look the same as before](../src/canvas/render.js#L103). React's "virtual DOM" follows the same idea.
- Firefox normally decodes a picture again for every new size, and forgets the result when nobody has looked at it for a minute. With 300 cards, the zoom then froze for about 300 ms, which is as long as the zoom itself. [`image-rendering: smooth`](../src/canvas/canvas.css#L40) leaves the shrinking to the graphics card, and the longest wait is about 35 ms. The price is a little grain when you are zoomed far out.

**Click or drag?** Hands shake, so [a movement under 4 px counts as a click](../src/canvas/pointer.js#L6).

**Bursts of updates.** Loading one page fires several change events. [`refresh`](../src/canvas/main.js#L96) runs one update at a time and folds the rest into a single follow-up.

**Object URLs.** `URL.createObjectURL` keeps its image in memory until told otherwise. [`loadThumb`](../src/canvas/main.js#L65) revokes the old one on replacement; forgetting that is a common leak.

**Search.** Ctrl+F is Firefox's own. It selects the title it finds, the map hears [`selectionchange`](../src/canvas/main.js#L354) and moves that card into view.

**Languages.** [`dir="auto"`](../src/canvas/render.js#L35) lets every title decide its own direction. Without it, a long Arabic title loses its beginning instead of its end. Keys need the same care: K types ن on an Arabic keyboard, so Ctrl+K is recognised by its [key code](../src/canvas/main.js#L319), which is the same everywhere.

## 8. The zoom

Think of the map as one big sheet of paper with a camera above it. A zoom moves only the camera.

- **To the map:** [`cover`](../src/canvas/main.js#L134) lays a full-size picture of the page exactly over its card. [`fillWith`](../src/canvas/viewport.js#L45) computes the view in which that card is as wide as the window. That is the first frame, and [`zoomOut`](../src/canvas/transition.js#L20) moves from there to the normal view. The picture is dropped afterwards. The stored 320 px copy would look blurry at that size.
- **Into a page:** the same the other way round ([`zoomInto`](../src/canvas/transition.js#L26)). The two views are swapped instead of playing the animation backwards. Backwards would also reverse the easing, and the motion would start slowly and stop abruptly.
- **A head start:** between pressing and releasing the mouse button lies about a tenth of a second. [`prepareCard`](../src/background/index.js#L92) uses it to photograph the page and to wake its tab.

In the first version the picture flew separately over the map (a technique called FLIP), so the picture and the cards could get out of step. Now the picture lies *on* the sheet, and they cannot.

**Busy scripts do not matter.** The browser plays `transform` and `opacity` animations outside the page's own thread, so a script that is computing cannot make them stutter.

**You do not have to wait for it.** The zoom takes about a third of a second, which is long enough to press the next key. The keyboard works from the first frame, and an early click is [given to whatever ends up under the mouse](../src/canvas/main.js#L278).

**What is in front?** `document.hidden` tells a page whether it is visible, but it can be a third of a second late. Someone who goes back and forth quickly would find the map confused, so [`setShown`](../src/canvas/main.js#L28) also listens to the browser's own events.

**Animations off?** Programs are expected to stop animating when "Animation effects" is off in Windows. ra3d [plays them anyway](../browser/ra3d.cfg#L21), because the zoom shows which card a page belongs to. Set `ui.prefersReducedMotion` to 1 in `about:config` to turn them off.

## 9. Memory

[`pickTabsToDiscard`](../src/background/memory.js#L7) is a **least recently used** (LRU) policy: sort by last use, unload from the old end. Active, pinned and audible pages use up slots but are never unloaded. `tabs.discard` frees the page but keeps the tab, and it reloads when opened.

It is [debounced](../src/background/index.js#L132) by two seconds: flicking through ten pages triggers one cleanup, not ten.

## 10. Security

| Rule | How it is enforced |
|---|---|
| The extension never talks to the network | [`connect-src 'none'`](../manifest.json#L19): the browser blocks it, so a mistake in our code cannot leak anything |
| No remote code | `script-src 'self'` in the same line, and zero runtime dependencies |
| Page titles cannot inject HTML | [`textContent`](../src/canvas/render.js#L19), never `innerHTML` |
| Typed text cannot run code | [`parseInput`](../src/canvas/palette.js#L6) only ever produces `http(s)` addresses. `javascript:…` becomes a search |
| Private windows are invisible to us | [`"incognito": "not_allowed"`](../manifest.json#L14) |
| Only our map can give orders | The [message listener](../src/background/index.js#L222) ignores every other sender |
| Blocked sites are never photographed | [`isSensitive`](../src/shared/sensitive.js#L2), and Firefox's own page pictures are [switched off](../browser/ra3d.cfg#L25) |
| Sites cannot tell that this is ra3d | The window script has [a package of its own](../scripts/make-browser.mjs#L69); websites can read Firefox's main one |

Two details in `isSensitive` are worth learning:

- **It fails closed.** A URL that cannot be parsed counts as sensitive. When a security check is unsure, it should refuse.
- **It matches on a dot.** `host.endsWith('mybank.ma')` would also match `notmybank.ma`. Comparing with `'.mybank.ma'` does not.

**Know the limits:**

- Pictures are stored unencrypted in your profile. Anyone who can read your Windows files can see them. Add banks, mail and health sites to the list in Settings.
- `xpinstall.signatures.required` is off so that our unsigned extension can install. ra3d will therefore also accept other unsigned extensions if you approve them. Install extensions only from addons.mozilla.org.
- With the toolbar hidden, you do not see the address. Rest the mouse on the top edge before typing a password, to check which site you are on.
- Browsing history is kept on disk, because restoring your pages needs it. Cookies are still cleared on exit (LibreWolf's default), so sites will ask you to log in again unless you add exceptions in the browser's privacy settings.

## 11. Turning LibreWolf into ra3d

`npm run browser` runs [`makeApp`](../scripts/make-browser.mjs#L23), which copies LibreWolf into its own folder and changes the copy:

1. **Program:** `librewolf.exe` becomes `ra3d.exe`, with our icon and name written into it.
2. **Interface:** Firefox keeps its interface in `omni.ja`, which is a zip file. [`editInterface`](../scripts/make-browser.mjs#L85) replaces names and logos and adds the window script, and [`rewriteZip`](../scripts/zip.mjs#L49) writes the zip back. A zip is simply file bodies followed by a directory of where each one starts.
3. **Settings:** [`browser/ra3d.cfg`](../browser/ra3d.cfg) is appended to LibreWolf's configuration.
4. **Extension:** an enterprise policy ([`force_installed`](../scripts/make-browser.mjs#L49)) installs ours automatically, from a file on disk.

The new copy is built next to the old one and [swapped in at the end](../scripts/make-browser.mjs#L53), so a failure halfway leaves your working browser alone. If LibreWolf ever changes the place where the window script goes, packaging [stops with a message](../scripts/make-browser.mjs#L93) instead of building a broken browser. Changes that are [only about looks](../scripts/make-browser.mjs#L73), such as the name on the new-tab page, are skipped instead. For every change, decide what should happen on the day it no longer fits.

The icon is drawn by [`scripts/icon.mjs`](../scripts/icon.mjs) with no image library: for each pixel it asks whether 16 sample points fall inside the bolt. A PNG is compressed rows of pixels plus checksums, and an ICO is a list of PNGs.

| What | Where |
|---|---|
| Program | `%LOCALAPPDATA%\Programs\ra3d` |
| Your data | `%APPDATA%\ra3d\profile` |

Rebuilding replaces the program and never touches your data, apart from refreshing `userChrome.css` and emptying Firefox's cache of compiled scripts.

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
- **End-to-end tests** (`npm run e2e`) start the real ra3d with a temporary profile and use it with keys and mouse. [`scripts/marionette.mjs`](../scripts/marionette.mjs) talks to Marionette, the remote control built into Firefox, over a plain TCP socket.

**Try things on a copy.** These lines make a second ra3d for experiments, and the one you browse with stays as it is. They count until you close the terminal:

```
$env:RA3D_APP = "$env:TEMP\ra3d-test\app"
$env:RA3D_PROFILE = "$env:TEMP\ra3d-test\profile"
npm run browser
npm run e2e
```

You need both kinds of tests. Most bugs in section 13 got past the unit tests: each function was correct, the combination was not.

**Test what people use.** Marionette quietly changes more than a hundred settings to make tests easy. With those, some real bugs were invisible, and some failures appeared that no person would ever see. [One setting](../scripts/e2e.mjs#L47) switches that off.

**Measure, do not guess.** One check fills the map with 300 cards and [measures the longest wait for a frame](../scripts/e2e.mjs#L569) while the map moves. A 60 Hz screen shows a frame every 16.7 ms. The check runs three rounds and takes the middle one, so that one disturbance raises no false alarm.

**A check that cannot fail proves nothing.** The first version of that check still passed after the fix it was written for had been taken out: Firefox remembered the pictures from the round before. Now the check [makes Firefox forget them](../scripts/e2e.mjs#L586) before every round, as after some time on a page. So once a check is written, break the code on purpose and see whether it notices (exercise 6).

**A failure that comes and goes has a cause too.** Some checks failed once in a while. Running them without uBlock showed why (section 4). Typed addresses came out garbled. An untouched LibreWolf did the same when a machine typed, so [the test now types like a person](../scripts/e2e.mjs#L134).

## 13. Mistakes worth learning from

All of these were in ra3d at some point. Most have an end-to-end check now.

| What happened | Why | Lesson |
|---|---|---|
| The hotkey pressed "Buy" again | Ctrl+Shift+Space contains Space, and the page got it too | A key combination is also its single keys |
| It also answered "Leave this page?" with yes | The first fix covered web pages, not Firefox's own boxes | After a fix, ask where else the same cause lives |
| Pressing a button with the keyboard brought the toolbar | The browser reports such a press as a click at position 0, 0, which is [the top edge](../browser/window.js#L64) | Check where an event comes from |
| After a pause, the hotkey sometimes did nothing | That press had just started the script, and the time of the "last press" began [at 0, a moment ago](../src/background/index.js#L68) | "Never" is not 0 |
| The hotkey led to the wrong page | A slow handler saved after a newer one | Save first, then do the slow work |
| There was no zoom at all | "Animation effects" was off in Windows, and the code obeyed | Look at the computer it really runs on |
| The zoom vanished with 300 cards | Every picture was decoded again | Try realistic amounts of data |
| The map ignored quick clicks | Clicks were switched off during the zoom | People are faster than animations |
| A hotkey pressed right after the start did nothing | Firefox was not ready to pass it on | The first second counts too |
| After a crash, the map was gone until a restart | A dead tab kept its place | Ask of every part: what if it dies? |
| One unreadable picture kept new pages off the map | The error stopped all of the drawing | Decide what may be missing: a picture yes, a page no |
| Ctrl+K on the map went to the address bar on an Arabic keyboard | The code looked at the letter, not at the key | Not everyone has your keyboard |

## 14. What changed from the plan

The original is in [`PLAN.md`](PLAN.md). These are the deliberate differences:

| Plan | Built | Why |
|---|---|---|
| Extension and CSS only | Plus a window script | CSS cannot know whether the toolbar is in use, so it covered parts of sites |
| Map in a hidden tab, `tabHide` permission | The place of "Firefox View", no such permission | Firefox already treats that place the right way |
| FLIP (`computeFlip`, `playFlip`) | One camera movement (`zoomOut`, `zoomInto`) | Picture and cards cannot get out of step |
| New pages in one row | A grid, and "Tidy up" | The row became endless |
| `Ctrl+Shift+K` from a page | `Alt+K` | Firefox uses `Ctrl+Shift+K` for its web console |
| Cards without a tab are deleted | They sleep | One failed session restore would have erased the map |
| Background sends thumbnails to the map | The map reads IndexedDB itself | The background script can be stopped, which would break the images it handed out |
| Thumbnail used for the zoom | Full-size picture, never stored | Sharpness |
| Minimum version 128 | 142 | Needed for the privacy declaration in the manifest. ra3d ships its own engine anyway |
| Four dev dependencies | Plus `rcedit` | Writes the icon into the `.exe` |
| Under 100 lines per task | Some are larger | Splitting further would have left commits that do not run |

## 15. Going further: compiling your own engine

**What you have now** controls the name, interface, settings, defaults and bundled extension. **What it cannot do** is change the engine itself, such as adding a new extension API, changing how pages render, or removing code from the program.

That needs a source build. My advice is to wait until you hit something this setup cannot do. The cost is not the first build, it is every one after it: each security release means merging, compiling and testing again, and a fork that falls behind is less safe than LibreWolf.

When you are ready:

1. Read Mozilla's [Building Firefox on Windows](https://firefox-source-docs.mozilla.org/setup/windows_build.html). It asks for MozillaBuild, 8 GB of RAM or more and about 40 GB of disk. This PC has 16 GB and had 146 GB free, so it qualifies, but expect full builds to take hours.
2. Get plain Firefox to compile with `./mach build` and start with `./mach run` before changing anything.
3. Then look at LibreWolf's source. It is a set of patches and settings applied on top of Firefox, not a separate codebase. Yours would work the same way.
4. Move this project's parts in:

| Here | In a source build |
|---|---|
| `editInterface()` and `browser/icon.svg` | A branding folder, `browser/branding/ra3d/` |
| `browser/ra3d.cfg` | Default preferences in the source |
| `chrome/userChrome.css` and `browser/window.js` | The browser's own CSS and scripts |
| `src/` | A built-in extension |

The extension would move over almost unchanged, so nothing here is wasted.

**Names and licence:** Firefox and LibreWolf are open source under the MPL 2.0, so you may modify them. Their *names and logos* are separate. If you ever share ra3d, keep it under your own name, keep the licence notices, and publish the source of any MPL files you changed.

## 16. Exercises

Roughly in order of difficulty. Use a second copy of ra3d (section 12) and run `npm test` after each one.

1. Change the accent colour: `--bolt` in [`canvas.css`](../src/canvas/canvas.css), `YELLOW` in [`icon.mjs`](../scripts/icon.mjs), and every other place that has the colour (`git grep -i ffc83d` finds them).
2. Make the zoom 400 ms, then 120 ms ([`DURATION`](../src/canvas/transition.js#L7)). Notice how the feel changes.
3. Add a `>settings` command to the palette. Write the test in `tests/palette.test.js` first.
4. Show the name of the site under each title. [`hostOf`](../src/canvas/render.js#L8) already finds it.
5. Let the palette find open pages by title.
6. Break something on purpose and see who notices. Then bring the file back with `git checkout` and its name.

| Where | Break it like this | Who notices |
|---|---|---|
| `mutate` in `cards.js` | Replace `queue.then(` with `Promise.resolve().then(`, so that changes no longer wait for each other | `npm test`: "simultaneous changes do not overwrite each other" |
| `hotkeys()` in `window.js` | `const reserve = () => {};` | `npm run e2e`: "a site can neither block the hotkey nor be touched by it", and some checks after it |
| `canvas.css` | Delete `image-rendering: smooth;` | `npm run e2e`: "with 300 cards the map still moves smoothly" |

7. Choose several cards by dragging with Shift held down, and move them together. Start in [`pointer.js`](../src/canvas/pointer.js).

# How ra3d works

This explains how ra3d is built and why, with links into the code. Read it top to bottom once, then use it as a map. The links point at line numbers as of version 0.3.0. If the code has moved, search for the function name.

**Contents**

1. [The big picture](#1-the-big-picture)
2. [Follow one key press](#2-follow-one-key-press)
3. [The window](#3-the-window)
4. [The background script](#4-the-background-script)
5. [Cards that survive a restart](#5-cards-that-survive-a-restart)
6. [Pictures](#6-pictures)
7. [The map page](#7-the-map-page)
8. [Movement](#8-movement)
9. [The zoom](#9-the-zoom)
10. [Neon](#10-neon)
11. [The palette](#11-the-palette)
12. [Memory](#12-memory)
13. [Security and privacy](#13-security-and-privacy)
14. [Turning LibreWolf into ra3d](#14-turning-librewolf-into-ra3d)
15. [A normal Windows program](#15-a-normal-windows-program)
16. [Testing](#16-testing)
17. [Mistakes worth learning from](#17-mistakes-worth-learning-from)
18. [What changed from the plan](#18-what-changed-from-the-plan)
19. [Going further: compiling your own engine](#19-going-further-compiling-your-own-engine)
20. [Exercises](#20-exercises)

## 1. The big picture

A browser is roughly two things: an **engine** (Gecko: networking, HTML, CSS, JavaScript, video, sandboxing; tens of millions of lines) and an **interface** around it (tabs, address bar, menus). ra3d keeps the engine and replaces the interface.

| Layer | What it does | Where |
|---|---|---|
| Engine | Draws pages, blocks trackers, isolates sites | LibreWolf, not our code |
| Window style | Hides the tab bar, parks the toolbar above the window, gives everything its colours | [`chrome/`](../chrome) |
| Window script | Slides the toolbar in and out, gives the map its place, guards the hotkeys, notices a pinch | [`browser/window.js`](../browser/window.js), [`browser/pinch.sys.mjs`](../browser/pinch.sys.mjs) |
| Extension: background | Knows which pages exist, photographs and unloads them | [`src/background/`](../src/background) |
| Extension: map | Draws the cards; pan, zoom, drag, palette | [`src/canvas/`](../src/canvas) |
| Packaging | Name, icon, default settings, bundling | [`scripts/make-browser.mjs`](../scripts/make-browser.mjs), [`browser/`](../browser) |
| Windows | Start menu, default browser, updates | [`scripts/windows.ps1`](../scripts/windows.ps1), [`scripts/update.mjs`](../scripts/update.mjs) |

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

1. The hotkey is declared in [`manifest.json`](../manifest.json#L23). The window script makes sure that [no page can see or block it](../browser/window.js#L268).
2. The browser calls [`onCommand`](../src/background/index.js#L75). Presses wait in line, and [`press`](../src/background/index.js#L83) looks at which tab is in front only when it is its turn.
3. [`enterMap`](../src/background/index.js#L53) photographs the page with [`grab`](../src/background/thumbnails.js#L16). It waits at most 300 ms, so a slow page cannot hold up the hotkey.
4. It sends the picture, the list of cards and the size of the window to the map with [`sendToMap`](../src/background/map-tab.js#L34), **before** showing the map. The size, because [a hidden page does not hear](../src/canvas/room.js#L7) that the window has changed.
5. The map lays the picture over its card and moves in so far that this card fills the window ([`enter`](../src/canvas/main.js#L214)). Its first frame now looks exactly like the page. Then it answers.
6. Only now does the background switch tabs. You see a page replaced by a picture of itself, so nothing seems to change.
7. The map [zooms out](../src/canvas/main.js#L241).
8. Afterwards a 320 px copy of the picture is stored by [`saveThumb`](../src/background/thumbnails.js#L29).

**The lesson:** a smooth transition is mostly about *order*. Prepare the next thing while it is hidden, then swap.

## 3. The window

### Hiding the browser

Firefox's own interface is made of HTML-like elements styled with CSS. If `toolkit.legacyUserProfileCustomizations.stylesheets` is on ([set here](../browser/ra3d.cfg#L8)), Firefox also loads `chrome/userChrome.css` from your profile, so you can restyle the browser itself.

- The tab bar is removed with [`display: none`](../chrome/userChrome.css#L122).
- The toolbar is only [moved above the top edge](../chrome/userChrome.css#L64). With `display: none`, Ctrl+L would stop working, because an element that is not displayed cannot take the keyboard.
- The minimize, maximize and close buttons normally live in the tab bar. Firefox has a second set in the toolbar, so we [switch those on](../chrome/userChrome.css#L126).

**It fails safely.** Every rule needs [an attribute](../chrome/userChrome.css#L55) that the window script sets. If the script breaks after an update, [the attribute goes away](../browser/window.js#L456), the normal toolbar comes back, and you can keep working.

### The toolbar

The first version used CSS alone (`:hover`). The toolbar covered the top of the page, and CSS cannot know whether somebody is using it. [`toolbar()`](../browser/window.js#L31) replaced that:

- **The page moves down** by the toolbar's height, so [nothing is covered](../chrome/userChrome.css#L91). It is moved with `transform`, not resized. A resize makes the site lay itself out again, once when the toolbar comes and once when it goes.
- **It waits for intent.** The mouse has to [rest on the edge](../browser/window.js#L27) for a moment. A click there [belongs to the page](../browser/window.js#L87).
- **It asks whether the toolbar is in use:** does it have the keyboard, an open menu, or a panel that hangs from it ([`inUse`](../browser/window.js#L43))? Apart from the mouse, nothing else keeps it out.
- **It never moves the page at a bad moment** ([`apply`](../browser/window.js#L52)). Not between the press and the release of a mouse button, or the click would miss. Not while a drop-down list is open, or the list would stay behind.

### The map's place

Left alone, Firefox treats the map like any tab: Ctrl+Tab stops there, and an address typed on the map replaces it. But Firefox already has one tab without these problems, its own "Firefox View". So [one assignment](../browser/window.js#L150) puts the map in that place. Before you fight a program, look for something in it that already behaves the way you want.

Closing a page has to lead to the map. For that, [`map()`](../browser/window.js#L141) replaces a few of Firefox's functions, such as [the one that picks the next tab](../browser/window.js#L186), and calls the original whenever the map is not involved. This is called *monkey patching*. It is powerful and fragile, so it happens in this one file only.

One detail shows how such things go. Firefox does not count hidden tabs, so closing the last page would open an empty one. The map is therefore [an ordinary tab](../browser/window.js#L193) while a page closes. But a page can ask "Leave this page?" first, and that question can stay open for minutes, so during the question the map gets its place back.

**A borrowed place has its own rules.** Firefox leaves the tab in that place out when it saves your session, but it still counts it when it notes which page is in front. With the map between your pages, every page behind it had the wrong number, and a restart brought back the one next to it. So the map [stays at the end of the row](../browser/window.js#L181), where it changes nobody's number.

**When the map dies.** The extension cannot repair its own map when it is gone itself, so the window script [clears the dead tab away](../browser/window.js#L244). Firefox then shows the page you came from, and ra3d makes a new map. It happens in two ways:

- **A crash.** All extensions share one process, and a crash of that process leaves a dead tab.
- **An update.** Firefox closes the pages of an extension that stops, but it overlooks a page that is [still loading](../browser/window.js#L254). An empty page was then left on the map.

### The hotkeys

A web page sees keys before the browser does. It could keep ours for itself, or be too busy to pass them on. And Ctrl+Shift+Space contains Space, which presses the button you clicked last. [`hotkeys()`](../browser/window.js#L266) marks them as *reserved*, as Firefox does with Ctrl+T, so pages never get them.

That does not cover what Firefox draws itself: settings, print preview, question boxes. Those run in the same process as the window, so there [the key is taken first](../browser/window.js#L282).

Firefox starts extensions a moment after its window, and forgets a hotkey that was pressed before that. Until ra3d is ready, the window script therefore [holds the key press](../browser/window.js#L293), wakes ra3d up, and presses the key again.

### To the map without a keyboard

[`mouse()`](../browser/window.js#L311) adds two ways. Both end in [the same function as the hotkey](../src/background/index.js#L188), so they cannot behave differently.

**A button.** Every extension can have one, but Firefox would put it into a menu. The script [places it](../browser/window.js#L316) at the left end of the toolbar, where the mouse finds it without looking. It does so only once: if you move the button, you had a reason.

**Two fingers drawn together on the touchpad.** A page gets this movement first, as a mouse wheel that turns with Ctrl held. A street map zooms with it, and then ra3d must stay out. Only the process that shows the page can know that, so [Firefox runs one half of `pinch.sys.mjs` there](../browser/pinch.sys.mjs#L19):

- It hears the movement [after the page did](../browser/pinch.sys.mjs#L23). If the page has [used it](../browser/pinch.sys.mjs#L56), that was that.
- Events that a script of the page made up [do not count](../browser/pinch.sys.mjs#L50). Otherwise any site could open your map.
- If the movement is ours, it tells the other half, which lives in the browser's own process.

Websites attack the process they run in, and one day one may take it over. Then it can send whatever it likes to the other half. So [that half](../browser/pinch.sys.mjs#L64) believes nothing: the message has no content, and all it can do is open the map. When you build something that spans two processes, ask what happens if the weaker one lies.

### Signs of life

Without a tab bar, nothing tells you that a page is loading or that a link opened in the background. [`signs()`](../browser/window.js#L338) adds a thin line and a short note. The line also appears when the map takes longer than 150 ms to come.

### Warming up

A graphics driver compiles each kind of drawing when it is first needed, and the zoom is played by the compositor (section 8). If it has to wait for the driver, the zoom goes on without being shown, and the first zoom after a start jumped straight to its end. So [`warmUp()`](../browser/window.js#L410) draws the same ingredients shortly after the start, in a corner of 4 by 4 pixels: the grid of the ground, a line, round boxes, a picture, text.

Three details decide whether that works:

- **Text comes in three kinds.** On a solid ground Firefox draws it with ClearType, on a see-through ground without, and while something moves in a third way. Only an animation that is running counts as moving, so the one in the corner [never ends](../chrome/userChrome.css#L318) while the corner is there.
- **The corner stays until it has been drawn.** On a slow start the driver needs a second or more for all of it. So the corner goes [600 ms after](../browser/window.js#L436) Firefox reports that it was drawn, not 600 ms after it was added.
- **One kind is missing on purpose.** The lines between the cards lie on a layer of their own, as a video does. Such a layer needs one more kind, which only a page of an extension can show. It costs about 10 ms, once. Taking the layer away was tried: then the picture needs another kind instead, which costs more.

How the cause was found: the profiler that is built into Firefox marks every compile with "compile shader" and the name of the kind. [A check](../scripts/e2e.mjs#L725) runs it during the first zoom after a restart, and fails if anything else is compiled.

## 4. The background script

[`src/background/index.js`](../src/background/index.js) has no interface. It listens to browser events and calls small modules.

**It does not run all the time.** Under Manifest V3, Firefox stops the script when idle and starts it again for the next event. Ordinary variables are then lost, so state has to live in storage:

| Storage | Lifetime | Used for |
|---|---|---|
| Module variable | Until the script is stopped | Timers, calls in progress |
| `storage.session` | Until the browser closes | [Last page per window](../src/background/index.js#L19), [places of closed cards](../src/background/cards.js#L81) |
| `storage.local` | Permanent | [Cards and settings](../src/background/store.js#L30) |
| IndexedDB | Permanent, good with binary data | [Pictures](../src/background/store.js#L16) |

**Every change goes through a queue.** Changing a card means: load the cards, edit, save. Suppose two events do that at once:

```
A loads {1}          B loads {1}
A saves {1, 2}       B saves {1, 3}     <- card 2 is lost
```

This is a *lost update*, a classic race condition. JavaScript running on one thread does not prevent it, because every `await` lets other code run. [`mutate`](../src/background/cards.js#L29) chains each change onto the previous one, so they run strictly one at a time.

**Only the background writes the cards.** The map asks for changes by [message](../src/shared/messages.js#L8), and [`handlers`](../src/background/index.js#L208) performs them. One writer means one place to look when data is wrong.

**Answers can come late.** Go quickly from page A to B to C, and three copies of [`onActivated`](../src/background/index.js#L157) run at the same time. If each one saved "last page" at its end, a slow A could overwrite C. So it saves [first](../src/background/index.js#L163) and does the slow work after.

**Nobody may wait for ever.** Presses wait in line, so a press that never gets its answer would block all later ones. The map might have crashed, or the window is minimised, where Firefox plays no animations and a zoom would never end. So [`sendToMap` gives up](../src/background/map-tab.js#L31) after three seconds, and a zoom [also ends by the clock](../src/canvas/camera.js#L138). Whenever you write `await`, ask what happens if the answer never comes.

**It is not alone.** Firefox runs all extensions in one process. When uBlock prepares its filter lists, soon after a start, ours can wait for a second or more. I measured it: of 50 trips from a page to the map and back, two took one and a half seconds. Without uBlock, the slowest of 170 took 0.6. ra3d cannot prevent that. It shows the loading line, and [counts impatient presses as one](../src/background/index.js#L78).

## 5. Cards that survive a restart

The browser numbers tabs from 1 again at every start. If cards remembered tab numbers, a restart would attach them to the wrong pages.

So each card has its own random `cardId`, and the tab carries it through `sessions.setTabValue`. Firefox saves that value with the tab and restores it with the tab. The tab number is only a cache. [`ensureIn`](../src/background/cards.js#L87) handles the awkward cases:

- **Restored tab:** has a known id, so it is linked to its old card.
- **Duplicated tab:** Firefox copies the value too, so two live tabs share one id. The second gets a new card.
- **Late id:** a tab can appear before its saved value does. It gets a temporary card, replaced once the real id shows up.
- **Reopened tab** (Ctrl+Shift+T): the id comes back, but the card was deleted. Its [place was remembered](../src/background/cards.js#L81), so it returns there.
- **Empty new tab:** gets [no card](../src/background/cards.js#L13) until it shows a page, and is closed when you leave it.

[`attachOnce`](../src/background/cards.js#L47) clears the old tab numbers the first time anything happens after a start. It knows it is a new start because `storage.session` is empty. Relying on the "browser started" event would be fragile, since other events can arrive first.

**Sleeping cards.** When a window closes, its cards stay with `tabId: null` ([`sleepCard`](../src/background/cards.js#L137)). Clicking one opens a new tab and gives it the old id ([`wakeCard`](../src/background/cards.js#L171)). Only closing a page deletes its card.

**New pages from the palette.** [`openCard`](../src/background/cards.js#L187) makes the card first and lets the page load afterwards. The map can zoom into that card at once, and you do not look at a map that seems to ignore you.

**Placement.** A page opened from another one goes to the [nearest free place](../src/background/layout.js#L40) beside it. Any other page takes the [next place in a grid](../src/background/layout.js#L30) that has about the shape of a screen, so "show everything" keeps the cards large. Two rectangles overlap when they overlap on both axes, which is the four comparisons in [`isFree`](../src/background/layout.js#L6). "Tidy up" [places all cards again](../src/background/layout.js#L51), as if you had just opened them one after another.

**Colours.** A page that was opened from another one [gets the same colour](../src/background/layout.js#L11), any other page the next of four. So you can see what belongs together, even after you have moved the cards.

## 6. Pictures

[`src/background/thumbnails.js`](../src/background/thumbnails.js) does: capture → shrink to 320 px → compress to WebP → store. A page is photographed when you leave it. One that loads in the background was never left, so it gets its picture [half a second after loading](../src/background/index.js#L150).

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

**The camera.** [`createCamera`](../src/canvas/camera.js#L28) owns the view, and nothing else may change it. A hand on the map moves it directly. Everything else is a spring, which is the subject of section 8.

**Why 300 cards stay smooth.** A browser draws a frame in stages: style → layout → paint → composite. Changing `left` or `width` triggers all of them. Changing `transform` usually needs only the last, which the graphics card does. So:

- Panning and zooming change [one `transform` on one element](../src/canvas/camera.js#L43), however many cards there are.
- [`contain: layout size`](../src/canvas/canvas.css#L59) promises that nothing inside a card moves anything outside it.
- [`renderCards`](../src/canvas/render.js#L89) keeps the elements it has and [skips cards that look the same as before](../src/canvas/render.js#L132). React's "virtual DOM" follows the same idea.
- Firefox normally decodes a picture again for every new size, and forgets the result when nobody has looked at it for a minute. With 300 cards, the zoom then froze for about 300 ms, which is as long as the zoom itself. [`image-rendering: smooth`](../src/canvas/canvas.css#L77) leaves the shrinking to the graphics card, and the longest wait is about 35 ms. The price is a little grain when you are zoomed far out.

**Click or drag?** Hands shake, so [a movement under 4 px counts as a click](../src/canvas/pointer.js#L6).

**Bursts of updates.** Loading one page fires several change events. [`refresh`](../src/canvas/main.js#L126) runs one update at a time and folds the rest into a single follow-up.

**Object URLs.** `URL.createObjectURL` keeps its image in memory until told otherwise. [`loadThumb`](../src/canvas/main.js#L93) revokes the old one on replacement; forgetting that is a common leak.

**Lines between pages** are curves in [one prepared picture](../src/canvas/links.js#L39) that lies under the cards. Moving a finished picture costs next to nothing, so it shows a little more than the window does and is drawn again only when you leave that part.

**Finding a title.** Ctrl+F is Firefox's own. It selects the title it finds, the map hears [`selectionchange`](../src/canvas/main.js#L452) and moves that card into view.

**Languages.** [`dir="auto"`](../src/canvas/render.js#L33) lets every title decide its own direction. Without it, a long Arabic title loses its beginning instead of its end. Keys need the same care: K types ن on an Arabic keyboard, so Ctrl+K is recognised by its [key code](../src/canvas/main.js#L418), which is the same everywhere.

## 8. Movement

The wish was to move like the demo film of [canvasbrowser.io](https://canvasbrowser.io/), a Mac browser with a similar idea. I went through that film frame by frame and wrote down where things were. None of its code or pictures is in here, only what can be learned by watching:

- Everything is one place. You travel through it, and nothing is swapped or blinks.
- A movement starts at once and lands softly, without bouncing. After a tenth of a second, nine tenths of the way are behind you.
- Curved lines join what belongs together.

**One formula.** [`spring`](../src/canvas/motion.js#L11) describes a weight on a spring, damped just so much that it does not swing. From rest, after `t` milliseconds, this share of the way is left:

```
(1 + w t) e^(-w t)          w: how hard the spring pulls
```

**Why a spring and not an easing curve?** An easing curve knows a start, an end and a duration. Interrupt it, and the next one begins from a standstill: a jerk. A spring has a place *and a speed*. You can send it somewhere else at any moment, and it goes on from the speed it has. That is why you can turn the wheel again during a zoom, or catch the map while it flies.

**Why a formula and not small steps?** Many programs calculate a spring frame by frame: force, then speed, then place. Every step is slightly wrong, and at 144 frames a second it is wrong in another way than at 60. This formula is exact, so [a test](../tests/motion.test.js#L15) can ask for the same result from one step and from seventeen.

**Two ways to play it:**

| | Who moves the map | Used for |
|---|---|---|
| [`glide`](../src/canvas/camera.js#L102) | Our script, in every frame | The wheel, the way to a card |
| [`fly`](../src/canvas/camera.js#L124) | The browser's compositor, along 25 places calculated in advance | From a page to the map and back |

The compositor is a part of the browser that only moves finished pictures, outside the page's own thread. A busy script cannot make it stutter, and scripts are busiest just then, while a page wakes up. If you interrupt a flight, [`stop`](../src/canvas/camera.js#L48) asks the formula where the map is at this moment and how fast, and the next movement goes on from there.

**A throw** is the same spring. When you let go of the map, [`letGo`](../src/canvas/pointer.js#L64) takes the speed of the last 80 ms, and [`throw`](../src/canvas/camera.js#L111) puts the goal exactly where that speed runs out. [`keepInSight`](../src/canvas/viewport.js#L58) pulls the goal back if you would lose the map out of sight.

**Depth.** The faint grid under the cards follows [only a third](../src/canvas/camera.js#L9) of every movement, as mountains do beside a train ([`follow`](../src/canvas/viewport.js#L26)). The eye takes that for distance, and it costs the graphics chip next to nothing.

**Cards** slide to a new place, grow when they are born and shrink when they are closed, but [only while you watch](../src/canvas/render.js#L118). What changes behind your back is simply done. The lines have to go along with a sliding card, and [`placeOf`](../src/canvas/render.js#L45) calculates where it is from the same formula.

**Animations off?** Programs are expected to stop animating when "Animation effects" is off in Windows. ra3d [plays them anyway](../browser/ra3d.cfg#L21), because the zoom shows which card a page belongs to. Set `ui.prefersReducedMotion` to 1 in `about:config` to turn them off.

## 9. The zoom

Think of the map as one big sheet of paper with a camera above it. A zoom moves only the camera.

- **To the map:** [`cover`](../src/canvas/main.js#L169) lays a full-size picture of the page exactly over its card. [`fillWith`](../src/canvas/viewport.js#L69) computes the view in which that card is as wide as the window. That is the first frame, and the camera flies from there to the normal view. On the way, the picture [melts into the card](../src/canvas/main.js#L239), whose own copy is only 320 px wide.
- **Into a page:** [`exitTo`](../src/canvas/main.js#L247) sends the same spring the other way. Playing the first animation backwards would not do: it would start slowly and stop abruptly.
- **A head start:** between pressing and releasing the mouse button lies about a tenth of a second. [`prepareCard`](../src/background/index.js#L98) uses it to photograph the page and to wake its tab.

In the first version the picture flew separately over the map (a technique called FLIP), so the picture and the cards could get out of step. Now the picture lies *on* the sheet, and they cannot.

**You do not have to wait for it.** The zoom takes a quarter of a second, which is long enough to press the next key. The keyboard works from the first frame, and an early click is [given to whatever ends up under the mouse](../src/canvas/main.js#L376).

**What is in front?** `document.hidden` should tell a page whether somebody sees it. But it can be a third of a second late, and it is also true in a minimised window. So [`setShown`](../src/canvas/main.js#L34) goes by the browser's own events. The state of a thing and what you happen to hear about it are not the same.

**The window has another size now.** The map prepares its first frame while it is hidden, and a hidden page still believes in the old size. After maximising on a page, the zoom used to end in the wrong place. That is why [the message brings the size along](../src/canvas/room.js#L7).

## 10. Neon

**Light has a meaning.** Decoration that says nothing becomes noise after a week. So on the map:

| What you see | What it says |
|---|---|
| A glowing edge | This page is awake |
| A dark edge | It sleeps, and loads again when you open it |
| A white edge | The page you came from |
| The same colour, a line | One was opened from the other |
| Pink | What your next click or Enter does |
| Yellow | Something is waiting for you: an update |

**Light costs time.** A glow is a blurred shadow, and with 300 cards nothing else takes the graphics chip as long. So:

- Each card has [one shadow](../src/canvas/canvas.css#L60), and its bright edge is not a border. It is the card's own ground, which the dark face on top of it [leaves free](../src/canvas/canvas.css#L63).
- The brighter light under the mouse is [always there](../src/canvas/canvas.css#L65), invisible. Only its `opacity` changes, and the compositor does that alone.
- `contain` must not say `paint` here. That would save work, and cut off every glow at the edge of its card.

**The same colours everywhere.** They are named in one place per world: [`canvas.css`](../src/canvas/canvas.css#L13) for the map, [`userChrome.css`](../chrome/userChrome.css#L15) for the window, [`userContent.css`](../chrome/userContent.css#L5) for Firefox's own pages. Firefox draws all its buttons, menus and panels with about two dozen named colours, so [giving those new values](../chrome/userChrome.css#L23) is enough.

**Windows of their own.** The menu of a right click, the list of saved logins, Ctrl+Tab and tooltips are small windows, and Firefox gives each of them its own colours instead of the shared ones. So [they get theirs](../chrome/userChrome.css#L167) as well. Windows 11 would even paint the menus itself, in grey glass, until [one setting](../browser/ra3d.cfg#L30) tells it not to. A question such as "Leave this page?" is a document of its own inside the window, so it [gets the colours](../chrome/userChrome.css#L203) of Firefox's own pages. The list of a `<select>` on a website keeps the website's colours: it is part of the page.

The last file leaves out `about:blank`. That sounds like a page of Firefox, but websites use it for frames of their own, and a site would suddenly show dark holes.

**The icon** is drawn by [`icon.mjs`](../scripts/icon.mjs#L20) without an image library: for each pixel it asks how far the bolt is away, and the light fades with that distance.

## 11. The palette

[`suggest`](../src/canvas/search.js#L74) decides and [`palette.js`](../src/canvas/palette.js) draws. `suggest` is pure: a text, the open pages and the history go in, rows come out. So [its tests](../tests/search.test.js) need no browser.

**The order is the design.** Enter takes the first row, so the first row has to be what you meant:

1. Open pages with these words in their title or site.
2. Pages you have been to, but only if they are [called like that](../src/canvas/search.js#L60). A search for "python list" must not end at some old page that has both words somewhere in its title.
3. The web.
4. Everything else that fits a little, such as a word that is only in the address.

An address is meant literally, except when that very page is open already. Then [you go there](../src/canvas/search.js#L101) and do not open it twice. Some things only look like an address ("node.js", "3.14"), and [those are searched for](../src/canvas/search.js#L7).

**Nothing typed?** Then the first row is the page you had before this one, so `Alt+K`, `Enter` goes back and forth.

**Two speeds.** The open pages are known at once, the history takes a moment. So the list [is drawn right away](../src/canvas/palette.js#L94) and again when the history has answered. If you have already moved the light to a row, it stays on that row, wherever the row is now. And Enter [waits a moment](../src/canvas/palette.js#L13) for the history, so that fast fingers get the same result as slow ones.

## 12. Memory

[`pickTabsToDiscard`](../src/background/memory.js#L7) is a **least recently used** (LRU) policy: sort by last use, unload from the old end. Active, pinned and audible pages use up slots but are never unloaded. `tabs.discard` frees the page but keeps the tab, and it reloads when opened.

It is [debounced](../src/background/index.js#L138) by two seconds: flicking through ten pages triggers one cleanup, not ten.

## 13. Security and privacy

| Rule | How it is enforced |
|---|---|
| The extension never talks to the network | [`connect-src 'none'`](../manifest.json#L20): the browser blocks it, so a mistake in our code cannot leak anything. That includes your history, which the palette reads |
| No remote code | `script-src 'self'` in the same line, and zero runtime dependencies |
| Page titles cannot inject HTML | [`textContent`](../src/canvas/render.js#L16), never `innerHTML` |
| Typed text cannot run code | [`parseInput`](../src/canvas/search.js#L14) only ever produces `http(s)` addresses. `javascript:…` becomes a search |
| Private windows are invisible to us | [`"incognito": "not_allowed"`](../manifest.json#L14) |
| Only our map can give orders | The [message listener](../src/background/index.js#L226) ignores every other sender |
| Blocked sites are never photographed | [`isSensitive`](../src/shared/sensitive.js#L2), and Firefox's own page pictures are [switched off](../browser/ra3d.cfg#L25) |
| Sites cannot tell that this is ra3d | The window script has [a package of its own](../scripts/make-browser.mjs#L149); websites can read Firefox's main one |
| A link in another program cannot give orders | Windows starts ra3d with [`-osint`](../scripts/windows.ps1#L68), and then the engine accepts nothing but one address |

Two details in `isSensitive` are worth learning:

- **It fails closed.** A URL that cannot be parsed counts as sensitive. When a security check is unsure, it should refuse.
- **It matches on a dot.** `host.endsWith('mybank.ma')` would also match `notmybank.ma`. Comparing with `'.mybank.ma'` does not.

**Know the limits:**

- Pictures are stored unencrypted in your profile. Anyone who can read your Windows files can see them. Add banks, mail and health sites to the list in Settings.
- `xpinstall.signatures.required` is off so that our unsigned extension can install. ra3d will therefore also accept other unsigned extensions if you approve them. Install extensions only from addons.mozilla.org.
- With the toolbar hidden, you do not see the address. Rest the mouse on the top edge before typing a password, to check which site you are on.
- Your history, your open pages and your logins are kept on disk. Whoever can use your Windows account can open ra3d as you.

**What you gave up in 0.3, and for what.** LibreWolf is stricter than most people can live with. These settings are in [`ra3d.cfg`](../browser/ra3d.cfg#L34), and each can be turned back in `about:config`:

| LibreWolf | ra3d | What you get | What it costs |
|---|---|---|---|
| Deletes cookies when it closes | Keeps them | You stay logged in | Sites recognise you the next day, as in any normal browser |
| Gives every site the same false answers: light colours, the clock of Iceland, noise in pictures (`privacy.resistFingerprinting`) | Firefox's own, milder protection (`privacy.fingerprintingProtection`) | Dark pages, the right time, photo editors that work | Your browser is easier to recognise |
| No protected film and music | Google's Widevine, which Firefox downloads by itself | What Netflix and Spotify ask for | A closed program that nobody outside can check. Firefox locks it into a process with few rights, and each site has to ask you first |

Security is always a trade. The important thing is to know the price, and to decide on purpose.

## 14. Turning LibreWolf into ra3d

`npm run browser` runs [`makeApp`](../scripts/make-browser.mjs#L76), which copies LibreWolf into its own folder and changes the copy:

1. **Program:** `librewolf.exe` becomes `ra3d.exe`, with our icon and name written into it, and with [a data folder of its own](../scripts/make-browser.mjs#L66).
2. **Interface:** Firefox keeps its interface in `omni.ja`, which is a zip file. [`editInterface`](../scripts/make-browser.mjs#L169) replaces names and logos and adds the window script, and [`rewriteZip`](../scripts/zip.mjs#L49) writes the zip back. A zip is simply file bodies followed by a directory of where each one starts.
3. **Settings:** [`browser/ra3d.cfg`](../browser/ra3d.cfg) is appended to LibreWolf's configuration.
4. **Extension:** an enterprise policy ([`force_installed`](../scripts/make-browser.mjs#L106)) installs ours automatically, from a file on disk.

**A failure must leave your browser alone.** The new copy is built next to the old one and [swapped in at the end](../scripts/make-browser.mjs#L111). Windows locks the files of a program that runs, so this step [waits until you close ra3d](../scripts/make-browser.mjs#L42). Then [`tryOut`](../scripts/make-browser.mjs#L123) starts the new one unseen, with an empty profile, and presses the hotkey. If the map does not open, the old ra3d comes back. That way back needs a test of its own: at first it failed, because Windows keeps the files of a program locked for some seconds after it has ended.

**Decide what should happen on the day a change no longer fits.** LibreWolf changes every four weeks. If the place is gone where the window script goes, packaging [stops with a message](../scripts/make-browser.mjs#L177) instead of building a broken browser. Changes that are [only about looks](../scripts/make-browser.mjs#L153), such as the name on the new-tab page, are skipped instead.

| What | Where |
|---|---|
| Program | `%LOCALAPPDATA%\Programs\ra3d` |
| Your data | `%APPDATA%\ra3d\profile` |

Rebuilding replaces the program and never touches your data, apart from refreshing the two style sheets and emptying Firefox's cache of compiled scripts.

### Updating, which matters

ra3d does not update itself. Browser security bugs are found constantly, so this has to be easy, and something has to remind you of it:

- **The reminder** asks no server. The engine's build number is a date, Firefox gets a new version every four weeks, so an engine that is older than 30 days has missed one. [That is all the arithmetic](../src/canvas/update.js#L15). A yellow "Update" then appears on the map.
- **"Update ra3d"** in the Start menu runs [`update.mjs`](../scripts/update.mjs): it lets `winget` fetch the newest LibreWolf, and builds ra3d from it if that brought something new. You can go on browsing until it asks you to close ra3d.

After changing the extension, raise `version` in **both** `manifest.json` and `package.json`, then run `npm run browser`. If the version stays the same, the browser assumes it already has that extension and skips it.

## 15. A normal Windows program

Windows starts a browser in many ways: from the Start menu, from the taskbar, for a link in a mail. In most of them it adds no options of ours. So `ra3d.exe` has to find your pages without being told where they are.

**Where is my data?** The engine builds the path from a name that is written inside the program, "librewolf". [`ownDataFolder`](../scripts/make-browser.mjs#L66) overwrites it with "ra3d", which is shorter, so nothing else in the file has to move. It insists that the name is there exactly once: with a guess in this place, two browsers would share one profile.

**What Windows knows about ra3d** is a handful of registry entries, written by [`windows.ps1`](../scripts/windows.ps1). They are for your user only, so nobody has to be administrator:

- [What to run](../scripts/windows.ps1#L68) for a link. `-osint` comes first, for safety (section 13).
- [What ra3d can open](../scripts/windows.ps1#L78): that puts it on the list in Settings > Apps > Default apps. Only you can choose it there. Windows does not let programs do that, and that is a good thing.

**A button that did nothing.** Firefox's settings have a button "Make default". It looks for entries that Firefox's own installer makes, finds none, and gives up without a word. And after you had chosen ra3d in Windows, the page would still have said that it is not your default browser. So [`asDefault()`](../browser/window.js#L391) replaces both answers: the question goes to Windows, and the button opens the settings of Windows at the page about ra3d. When you take over a program, you take over its promises too, so press every button that you leave in.

**Entries that were not ours.** On its first start the engine makes Start menu entries, as LibreWolf does. Version 0.2 let it, and it pointed LibreWolf's own entry at ra3d and added "ra3d Private Browsing", which did nothing. Two settings in [`ra3d.cfg`](../browser/ra3d.cfg#L58) stop that now, and `windows.ps1` [gives LibreWolf its entry back](../scripts/windows.ps1#L40) and removes the other one. It only touches entries that lead into ra3d's own folder.

`npm run remove` takes the program and all of these entries away again, and keeps your data.

## 16. Testing

- **Unit tests** (`npm test`) cover logic and run without a browser. [`tests/fake-browser.js`](../tests/fake-browser.js) is a small imitation of the extension API.
- **End-to-end tests** (`npm run e2e`) start the real ra3d with a temporary profile and use it with keys and mouse. [`scripts/marionette.mjs`](../scripts/marionette.mjs) talks to Marionette, the remote control built into Firefox, over a plain TCP socket.

**Try things on a copy.** These lines make a second ra3d for experiments, and the one you browse with stays as it is. They count until you close the terminal:

```
$env:RA3D_APP = "$env:TEMP\ra3d-test\app"
$env:RA3D_PROFILE = "$env:TEMP\ra3d-test\profile"
npm run browser
npm run e2e
```

**Seen or unseen.** `npm run e2e -- --headless` shows no window and does not disturb you. But then no graphics chip is involved either, so it cannot judge how smooth something is. For that, run it without the option and leave the mouse alone.

You need both kinds of tests. Most bugs in section 17 got past the unit tests: each function was correct, the combination was not.

**Test what people use.** Marionette quietly changes more than a hundred settings to make tests easy. With those, some real bugs were invisible, and some failures appeared that no person would ever see. [One setting](../scripts/e2e.mjs#L53) switches that off.

**Measure, do not guess.** One check fills the map with 300 cards and [measures the longest wait for a frame](../scripts/e2e.mjs#L797) while the map moves. A 60 Hz screen shows a frame every 16.7 ms. The check runs three rounds and takes the middle one, so that one disturbance raises no false alarm.

**A check that cannot fail proves nothing.** The first version of that check still passed after the fix it was written for had been taken out: Firefox remembered the pictures from the round before. Now the check [makes Firefox forget them](../scripts/e2e.mjs#L814) before every round, as after some time on a page. So once a check is written, break the code on purpose and see whether it notices (exercise 6).

**One failure should give one red line.** All checks run one after another in the same browser, so a check that stops halfway leaves its mess to the next ones. When I broke the hotkey protection on purpose, the check with a page that swallows every key failed and left that page open. 30 checks after it failed as well, and then a step outside any check stopped the run before the count. Now that check [closes its page in any case](../scripts/e2e.mjs#L298), and the step before the restart [can no longer end the run](../scripts/e2e.mjs#L717). With the same break, 5 of the 71 checks fail.

**A failure that comes and goes has a cause too.** Some checks failed once in a while. Running them without uBlock showed why (section 4). Typed addresses came out garbled. An untouched LibreWolf did the same when a machine typed, so [the test now types like a person](../scripts/e2e.mjs#L148).

Another check failed only now and then: "page 5" in the palette led to page 2. The test website gets a random port from Windows, and that time the port began with a 5. So every page had a "5" in its address, and fitted. It was not the test that was wrong but the palette: a number somewhere in an address means little. That is why those pages now come after the web.

## 17. Mistakes worth learning from

All of these were in ra3d at some point. Most have an end-to-end check now.

| What happened | Why | Lesson |
|---|---|---|
| The hotkey pressed "Buy" again | Ctrl+Shift+Space contains Space, and the page got it too | A key combination is also its single keys |
| It also answered "Leave this page?" with yes | The first fix covered web pages, not Firefox's own boxes | After a fix, ask where else the same cause lives |
| Pressing a button with the keyboard brought the toolbar | The browser reports such a press as a click at position 0, 0, which is [the top edge](../browser/window.js#L66) | Check where an event comes from |
| After a pause, the hotkey sometimes did nothing | That press had just started the script, and the time of the "last press" began [at 0, a moment ago](../src/background/index.js#L74) | "Never" is not 0 |
| The hotkey led to the wrong page | A slow handler saved after a newer one | Save first, then do the slow work |
| There was no zoom at all | "Animation effects" was off in Windows, and the code obeyed | Look at the computer it really runs on |
| The zoom vanished with 300 cards | Every picture was decoded again | Try realistic amounts of data |
| The map ignored quick clicks | Clicks were switched off during the zoom | People are faster than animations |
| A hotkey pressed right after the start did nothing | Firefox was not ready to pass it on | The first second counts too |
| After a crash, the map was gone until a restart | A dead tab kept its place | Ask of every part: what if it dies? |
| One unreadable picture kept new pages off the map | The error stopped all of the drawing | Decide what may be missing: a picture yes, a page no |
| Ctrl+K on the map went to the address bar on an Arabic keyboard | The code looked at the letter, not at the key | Not everyone has your keyboard |
| After maximising, the zoom ended at one card instead of the whole map | A hidden page is not told about the new size | What is hidden lives in the past |
| In a minimised window the hotkey did nothing | The map thought that it was not in front, because nobody could see it | "Not visible" has more than one reason |
| A click on "New page" during the zoom opened the palette twice | The button took the click, and so did the code for early clicks | If you do the browser's work, make sure it does not do it as well |
| A double click on the empty map did nothing | The new grid lay on top and caught it | What is only there to be looked at needs `pointer-events: none` |
| The pinch did nothing on websites, without any error in our code | Firefox keeps such helpers away from websites until their author says that it is safe | Read the log of the whole program, not only your own |
| After a restart, the page next to the right one was in front | The map was counted, but not saved | Who borrows a place also gets its rules |
| An empty page was left behind by an update, about once in thirty times | The update came while the map was loading | Do not wait for a rare moment. Make it happen: the check keeps the process busy on purpose |
| The old version did not come back after a bad update | The bad one had just ended, and its files were still locked | Try the emergency exit too |
| The first zoom after a start jumped straight to its end | The driver was still compiling. The warm-up had no grid yet, and on a slow start it was taken away before it had been drawn | "After 600 ms" is a guess. Wait for the event that says it is done |
| The menu of a right click stayed grey | Windows painted it, and Firefox's colours never reached it | Look at every window, not only the main one |
| A check for two fingers failed as soon as it ran with a window | It sent real pixels, and on a screen set to 125 % the map gets a fifth fewer CSS pixels. Without a window there is no scaling | Tests that nobody sees still have to run as people see |
| A pasted address opened a page that was open already | One of the two ended with "/" | Decide what "the same" means before you compare |

## 18. What changed from the plan

The original is in [`PLAN.md`](PLAN.md). These are the deliberate differences:

| Plan | Built | Why |
|---|---|---|
| Extension and CSS only | Plus a window script | CSS cannot know whether the toolbar is in use, so it covered parts of sites |
| Map in a hidden tab, `tabHide` permission | The place of "Firefox View", no such permission | Firefox already treats that place the right way |
| FLIP (`computeFlip`, `playFlip`) | One camera movement (`fly`) | Picture and cards cannot get out of step |
| 220 ms with a fixed easing curve | Springs | They can be interrupted without a jerk |
| The smallest set of permissions | Plus `history` | The palette finds pages you have been to |
| New pages in one row | A grid, and "Tidy up" | The row became endless |
| `Ctrl+Shift+K` from a page | `Alt+K` | Firefox uses `Ctrl+Shift+K` for its web console |
| Cards without a tab are deleted | They sleep | One failed session restore would have erased the map |
| Background sends thumbnails to the map | The map reads IndexedDB itself | The background script can be stopped, which would break the images it handed out |
| Thumbnail used for the zoom | Full-size picture, never stored | Sharpness |
| Minimum version 128 | 142 | Needed for the privacy declaration in the manifest. ra3d ships its own engine anyway |
| Four dev dependencies | Plus `rcedit` | Writes the icon into the `.exe` |
| Under 100 lines per task | Some are larger | Splitting further would have left commits that do not run |

## 19. Going further: compiling your own engine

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
| `chrome/`, `browser/window.js` and `browser/pinch.sys.mjs` | The browser's own CSS and scripts |
| `src/` | A built-in extension |

The extension would move over almost unchanged, so nothing here is wasted.

**Names and licence:** Firefox and LibreWolf are open source under the MPL 2.0, so you may modify them. Their *names and logos* are separate. If you ever share ra3d, keep it under your own name, keep the licence notices, and publish the source of any MPL files you changed.

## 20. Exercises

Roughly in order of difficulty. Use a second copy of ra3d (section 16) and run `npm test` after each one.

1. Change the pink to another colour. `git grep -i ff3dbe` finds every place that has it.
2. Make the zoom 600 ms, then 120 ms ([`FLIGHT`](../src/canvas/main.js#L144)). Notice how the feel changes.
3. Let the ground follow three quarters of every movement ([`DEPTH`](../src/canvas/camera.js#L9)), then none of it. From which value on does it stop looking far away?
4. Add a `>settings` command to the palette. Write the test in `tests/search.test.js` first.
5. Show the name of the site under each title. [`hostOf`](../src/canvas/search.js#L39) already finds it.
6. Break something on purpose and see who notices. Then bring the file back with `git checkout` and its name.

| Where | Break it like this | Who notices |
|---|---|---|
| `mutate` in `cards.js` | Replace `queue.then(` with `Promise.resolve().then(`, so that changes no longer wait for each other | `npm test`: "simultaneous changes do not overwrite each other" |
| `hotkeys()` in `window.js` | `const reserve = () => {};` | `npm run e2e`: "a site can neither block the hotkey nor be touched by it", and a few checks after it |
| `canvas.css` | Delete `image-rendering: smooth;` from `.shot img` | `npm run e2e`: "with 300 cards the map still moves smoothly" |

7. Let springs bounce a little. Find the formula for a spring with less damping, change `spring`, and see which tests in `tests/motion.test.js` still make sense.
8. Choose several cards by dragging with Shift held down, and move them together. Start in [`pointer.js`](../src/canvas/pointer.js).

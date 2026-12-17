// Uses ra3d the way a person does, with real keys and a real mouse, in a throwaway profile.
//   npm run e2e            pictures of it land in artifacts/e2e/
// Most checks here stand for something that was broken once.
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import http from 'node:http';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launch } from './marionette.mjs';
import { EXE, styleProfile } from './make-browser.mjs';

const SHOTS = 'artifacts/e2e';
// WebDriver's codes for keys that type no character.
const CTRL = '', SHIFT = '', ALT = '', TAB = '', ENTER = '', ESC = '', RIGHT = '', DELETE = '';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// --- A small website ------------------------------------------------------------

const server = http.createServer((req, res) => {
  const n = parseInt(req.url.slice(1)) || 0;
  res.setHeader('content-type', 'text/html');
  res.end(`<!doctype html><title>Page ${n}</title>
    <body style="margin: 0; background: hsl(${n * 47} 60% 45%); font: 40px sans-serif">
    <a id="top" onclick="document.title = 'Top clicked'" style="position: absolute; inset: 0 0 auto; height: 8px"></a>
    <h1>Page ${n}</h1>
    <p><a id="new" href="/${n + 100}" target="_blank">New page</a> <a id="same" href="/${n + 200}">Same page</a>
    <p><button id="where" onclick="navigator.geolocation.getCurrentPosition(() => {}, () => {})">Where am I?</button>
    <button id="ask" onclick="confirm('Really?')">Ask</button> <select id="list"><option>One<option>Two</select> <button id="buy" onclick="bought = (window.bought ?? 0) + 1">Buy</button>
    <p><textarea id="text"></textarea>
    ${req.url.endsWith('popup') ? '<script>open("/999")</script>' : ''}
    ${req.url.endsWith('greedy') ? '<script>addEventListener("keydown", (e) => e.preventDefault(), true)</script>' : ''}
    ${req.url.endsWith('asks') ? '<script>addEventListener("beforeunload", (e) => e.preventDefault())</script>' : ''}
    ${req.url.endsWith('canvas') ? '<script>const c = document.createElement("canvas"); c.getContext("2d"); c.toDataURL()</script>' : ''}
    <script src="chrome://ra3d/content/window.js" onload="leaked = true"></script>`);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const site = (n) => `http://127.0.0.1:${server.address().port}/${n}`;

// --- Driving the browser -----------------------------------------------------------

const profile = await mkdtemp(join(tmpdir(), 'ra3d-e2e-'));
await styleProfile(profile);
// Marionette quietly changes a hundred settings to make tests easy. That hid real problems
// here and caused others that no person ever sees, so it has to leave them alone.
await writeFile(join(profile, 'user.js'), `
  user_pref("remote.prefs.recommended", false);
  user_pref("focusmanager.testmode", true); // works behind other windows too
  user_pref("widget.windows.window_occlusion_tracking.enabled", false);`);
await mkdir(SHOTS, { recursive: true });

let b;
const shot = async (name) => writeFile(join(SHOTS, `${name}.png`), await b.screenshot());

async function until(what, probe, ms = 8000) {
  const deadline = Date.now() + ms;
  let last;
  while (Date.now() < deadline) {
    last = await probe().catch((e) => e);
    if (last && !(last instanceof Error)) return last;
    await sleep(50);
  }
  throw new Error(`Timed out: ${what} (last: ${last})`);
}

const keys = (actions) => b.send('WebDriver:PerformActions', { actions: [{ type: 'key', id: 'keyboard', actions }] });
const down = (value) => ({ type: 'keyDown', value });
const up = (value) => ({ type: 'keyUp', value });
const press = (...held) => keys([...held.map(down), ...held.toReversed().map(up)]);
const type = (text) => keys([...text].flatMap((c) => [down(c), up(c)]));

/** Each step is a place [x, y, ms], 'down' or 'up'. */
async function mouse(...steps) {
  const actions = steps.map((s) => (Array.isArray(s)
    ? { type: 'pointerMove', x: Math.round(s[0]), y: Math.round(s[1]), duration: s[2] ?? 0, origin: 'viewport' }
    : { type: s === 'down' ? 'pointerDown' : 'pointerUp', button: 0 }));
  await b.send('WebDriver:PerformActions', { actions: [{ type: 'pointer', id: 'mouse', parameters: { pointerType: 'mouse' }, actions }] });
}
const click = (place) => mouse(place, 'down', 'up');
const wheel = ([x, y], lines) => b.chrome(
  `window.windowUtils.sendWheelEvent(args[0], args[1], 0, args[2], 0, WheelEvent.DOM_DELTA_LINE, 0, 0, Math.sign(args[2]), 0)`, x, y, lines);

const MAP = `(t) => t.linkedBrowser.currentURI.spec.endsWith('/canvas.html')`;
const FRONT = `(t) => t.selected`;
/** Runs a function body inside a page and returns its result. */
async function inPage(which, body) {
  const json = await b.chrome(`
    const { messageManager } = gBrowser.tabs.find(${which}).linkedBrowser;
    const id = 'ra3d-e2e:' + Math.random();
    const answer = new Promise((resolve, reject) => messageManager.addMessageListener(id, function on({ data }) {
      messageManager.removeMessageListener(id, on);
      data.error ? reject(data.error) : resolve(data.json);
    }));
    // A sandbox, because the map page itself forbids eval.
    const code = '(async () => JSON.stringify(await (async () => {' + args[0] + '})()))()';
    messageManager.loadFrameScript('data:,' + encodeURIComponent(\`(async () => {
      const box = Cu.Sandbox(content, { sandboxPrototype: content, wantXrays: false });
      return { json: await Cu.evalInSandbox(\${JSON.stringify(code)}, box) };
    })().catch((e) => ({ error: String(e) })).then((data) => sendAsyncMessage('\${id}', data))\`), false);
    return answer;`, body);
  return json === undefined ? undefined : JSON.parse(json);
}
const inMap = (body) => inPage(MAP, body);
const middle = (which, selector) => inPage(which,
  `const r = document.querySelector('${selector}').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]`);

const open = (url) => b.chrome('gBrowser.selectedTab = gBrowser.addTrustedTab(args[0]); gBrowser.selectedBrowser.focus();', url);
const current = () => b.chrome('return gBrowser.selectedBrowser.currentURI.spec');
const tabs = () => b.chrome(`return gBrowser.tabs.map((t) => ({ url: t.linkedBrowser.currentURI.spec, hidden: t.hidden, loaded: Boolean(t.linkedPanel) }))`);
const pages = async () => (await tabs()).map((t) => t.url).filter((url) => !url.endsWith('/canvas.html'));
const toolbar = () => b.chrome(`const [bar, page] = [gNavToolbox, gBrowser.selectedBrowser].map((e) => e.getBoundingClientRect());
  return { out: bar.y >= 0 && getComputedStyle(gNavToolbox).opacity === '1', height: bar.height, page: page.y }`);

const onMap = async () => (await current()).endsWith('/canvas.html');
async function isAt(n) {
  await until(`page ${n}`, async () => (await current()) === site(n));
  await sleep(300); // Firefox ignores clicks on a page that has only just appeared
}
const still = () => until('the zoom is over', () => inMap(
  `return !document.body.classList.contains('zooming') && !document.getElementById('flip').firstChild`));
const hotkey = () => press(CTRL, SHIFT, ' ');
async function toMap() {
  if (!(await onMap())) await hotkey();
  await until('the map', onMap);
  await still();
}
const select = (n) => b.chrome(
  `gBrowser.selectedTab = gBrowser.tabs.find((t) => t.linkedBrowser.currentURI.spec === args[0]); gBrowser.selectedBrowser.focus()`, site(n));
async function toPage(n) {
  await select(n);
  await sleep(400);
}
/** Firefox's address bar mixes up letters that come at machine speed, so this one is typed like a person does. */
async function address(n) {
  await press(CTRL, 'l'); await sleep(200);
  for (const c of site(n)) { await type(c); await sleep(15); }
  await sleep(100); await press(ENTER);
}
/** Is one of Firefox's question boxes open on the page in front? */
const asked = () => b.chrome('return gBrowser.getTabDialogBox(gBrowser.selectedBrowser).getContentDialogManager()._dialogs.length === 1');

const cards = async () => Object.values((await inMap(`return (await browser.storage.local.get('layout')).layout`)).cards);
const cardOf = async (n) => (await cards()).find((c) => c.url === site(n));
const onCard = async (n) => middle(MAP, `[data-card-id="${(await cardOf(n)).cardId}"]`);
const hasPicture = async (n) => inMap(`const i = document.querySelector('[data-card-id="${(await cardOf(n)).cardId}"] img'); return !i.hidden && i.naturalWidth === 320`);
const palette = () => inMap(`const d = document.getElementById('palette'); return { open: d.open, text: d.querySelector('input').value }`);
const saveSettings = (settings) => inMap(`await browser.runtime.sendMessage({ type: 'save-settings', settings: ${JSON.stringify(settings)} })`);

const results = [];
async function check(name, fn) {
  try {
    await fn();
    results.push(true);
    console.log(`  ok    ${name}`);
  } catch (e) {
    results.push(false);
    console.log(`  FAIL  ${name}\n        ${e.message}`);
    await shot(`fail-${results.length}`).catch(() => {});
  }
}

// --- The checks -----------------------------------------------------------------------

try {
  b = await launch(EXE, profile);
  await until('extension ready', async () => (await tabs()).some((t) => t.url.endsWith('/canvas.html')), 20000);
  await b.chrome('window.maximize()');
  // Count every request the extension itself makes, for the zero-network rule.
  await b.chrome(`
    window.ra3dRequests = [];
    Services.obs.addObserver(window.ra3dObserver = { observe(s) {
      const c = s.QueryInterface(Ci.nsIHttpChannel);
      const from = c.loadInfo.loadingPrincipal?.addonId ?? c.loadInfo.triggeringPrincipal?.addonId;
      if (from === 'ra3d@ra3d.local' && c.loadInfo.externalContentPolicyType !== Ci.nsIContentPolicy.TYPE_DOCUMENT) window.ra3dRequests.push(c.URI.spec);
    } }, 'http-on-modify-request');`);

  console.log('\nThe page and the toolbar');
  const parked = () => until('the toolbar is away', async () => { const t = await toolbar(); return !t.out && t.page === 0; });
  const isOut = () => until('the toolbar is out', async () => { const t = await toolbar(); return t.out && Math.abs(t.page - t.height) < 1; });

  await check('the page fills the window', async () => {
    await open(site(1)); await isAt(1); await mouse([700, 400]); await parked();
    const [page, width, height] = await b.chrome('const r = gBrowser.selectedBrowser.getBoundingClientRect(); return [[r.x, r.y, r.width, r.height], innerWidth, innerHeight]');
    assert.deepEqual(page, [0, 0, width, height]);
  });
  await check('a click on the very top edge reaches the site', async () => {
    await click([700, 0]);
    await until('the link was clicked', async () => (await inPage(FRONT, 'return document.title')) === 'Top clicked');
    await sleep(600);
    assert.equal((await toolbar()).out, false);
    await mouse([700, 400]);
  });
  await check('resting on the edge brings the toolbar and moves the page down', async () => {
    await mouse([700, 0]); await isOut(); await shot('toolbar');
    assert.ok(await b.chrome(`return document.querySelector('#nav-bar .titlebar-close').getBoundingClientRect().width > 0`), 'no window buttons');
    await mouse([700, 400]); await parked();
  });
  await check('Ctrl+L shows the address bar, Esc puts it away', async () => {
    await press(CTRL, 'l'); await isOut();
    await press(ESC); await press(ESC); await parked();
  });
  await check('used before the map, it does not come back with the page', async () => {
    await press(CTRL, 'l'); await isOut();
    await toMap(); await hotkey(); await isAt(1); await sleep(800);
    assert.equal((await toolbar()).out, false);
  });
  await check('the page does not slide away under an open list', async () => {
    await mouse([700, 0]); await isOut();
    const [x, y] = await middle(FRONT, '#list');
    await click([x, y + (await toolbar()).height]);
    await until('the list', () => b.chrome(`return document.getElementById('ContentSelectDropdownPopup')?.state === 'open'`));
    await sleep(900);
    assert.ok((await toolbar()).out, 'the list is left behind');
    await press(ESC); await parked();
  });
  await check('a question of the site shows the toolbar until it is answered', async () => {
    await click(await middle(FRONT, '#where'));
    await until('the question', () => b.chrome(`return PopupNotifications.panel.state === 'open'`)); await isOut();
    await press(ESC); await parked();
  });
  await check('an icon without a question does not', async () => {
    await open(site('1canvas'));
    await until('the icon', () => b.chrome(`return document.getElementById('canvas-notification-icon').hasAttribute('showing')`));
    await sleep(800);
    assert.equal((await toolbar()).out, false);
    await b.chrome('gBrowser.removeCurrentTab()'); await toPage(1);
  });
  await check('a button pressed without the mouse is not the mouse on the edge', async () => {
    await click(await middle(FRONT, '#ask')); await until('the question', asked);
    const dialogs = 'gBrowser.getTabDialogBox(gBrowser.selectedBrowser).getContentDialogManager()._dialogs';
    await until('it is closed', () => b.chrome(`
      ${dialogs}[0]?._frame.contentDocument?.querySelector('dialog')?.getButton('cancel').click();
      return ${dialogs}.length === 0`)); // its buttons take a second to work
    await sleep(800);
    assert.equal((await toolbar()).out, false);
  });
  await check('the bar about a blocked pop-up has its own place', async () => {
    await open(site('2popup'));
    await until('the bar between the edge and the page', () => b.chrome(`
      const bar = document.querySelector('notification-message[value=popup-blocked]')?.getBoundingClientRect();
      return bar && bar.y === 0 && bar.height > 20 && gBrowser.selectedBrowser.getBoundingClientRect().y >= bar.height`));
    await b.chrome('gBrowser.removeCurrentTab()');
  });

  console.log('\nThe map');
  await check('pages opened in a hurry get their cards in order', async () => {
    for (const n of [2, 3]) { await open(site(n)); await sleep(150); }
    await until('three cards', async () => (await cardOf(3))?.title === 'Page 3');
    assert.deepEqual([1, 2, 3].map(site), (await cards()).sort((c, d) => c.x - d.x).map((c) => c.url));
    for (const n of [1, 2]) await until(`a picture of page ${n}`, () => hasPicture(n));
  });
  await check('the hotkey zooms out to the map and back', async () => {
    const started = Date.now();
    await hotkey(); await until('the map', onMap);
    console.log(`        (map shown after ${Date.now() - started} ms, test overhead included)`);
    await still(); await sleep(300); await shot('map');
    assert.equal(await inMap(`return document.querySelector('.current .title').textContent`), 'Page 3');
    await until('a picture of page 3, too', () => hasPicture(3));
    assert.equal(await inMap(`return matchMedia('(prefers-reduced-motion: reduce)').matches`), false, 'animations are off');
    await hotkey(); await isAt(3);
  });
  await check('a site can neither block the hotkey nor be touched by it', async () => {
    await open(site('1greedy')); await sleep(800);
    await click(await middle(FRONT, '#buy')); // Space in Ctrl+Shift+Space would press it again
    await hotkey(); await until('the map', onMap); await still();
    assert.equal(await inPage(`(t) => t.linkedBrowser.currentURI.spec.endsWith('greedy')`, 'return bought'), 1);
    await toPage('1greedy'); await press(CTRL, 'w'); await toPage(3);
  });
  await check('nor does it answer a question that is open', async () => {
    await toPage(1); await click(await middle(FRONT, '#ask')); await until('the question', asked); await sleep(1500);
    await hotkey(); await until('the map', onMap); await still();
    await hotkey(); await isAt(1);
    assert.ok(await asked(), 'the hotkey has answered it');
    await press(ESC); await until('it is answered', async () => !(await asked())); await toPage(3);
  });
  await check('two quick presses go there and back', async () => {
    await hotkey(); await sleep(90); await hotkey();
    await sleep(1200); await isAt(3); await still();
  });
  await check('the hotkey wakes a background script that was stopped', async () => {
    await b.chrome(`await WebExtensionPolicy.getByID('ra3d@ra3d.local').extension.terminateBackground({ disableResetIdleForTest: true })`);
    await hotkey(); await until('the map', onMap); await still();
  });
  await check('a hotkey that comes before ra3d has started is not lost', async () => {
    await toPage(3);
    // As in the first second after a start: the script does not run, and Firefox forgets its events.
    await b.chrome(`
      const { extension } = WebExtensionPolicy.getByID('ra3d@ra3d.local');
      await extension.terminateBackground({ disableResetIdleForTest: true });
      const { ExtensionCommon } = ChromeUtils.importESModule('resource://gre/modules/ExtensionCommon.sys.mjs');
      ExtensionCommon.EventManager.clearPrimedListeners(extension, false);`);
    await hotkey(); await until('the map', onMap); await still();
  });
  await check('the page shown last is known, also after a busy moment', async () => {
    await inMap(`setTimeout(() => { const end = Date.now() + 700; while (Date.now() < end); })`);
    await press(CTRL, 't'); await sleep(100); // leaving an empty page takes the script longer
    await select(2); await sleep(40); await select(3); await sleep(1500);
    assert.equal(await inMap(`
      const { windowId } = await browser.tabs.getCurrent();
      const [id] = Object.values(await browser.storage.session.get('last:' + windowId));
      return (await browser.tabs.get(id)).title`), 'Page 3');
    await toMap();
  });
  await check('a dragged card stays where it is dropped', async () => {
    const before = await cardOf(2);
    const [x, y] = await onCard(2);
    await mouse([x, y], 'down', [x + 40, y + 90, 50], [x + 60, y + 220, 50], 'up');
    const after = await until('the move is saved', async () => { const c = await cardOf(2); return c.y !== before.y && c; });
    assert.ok(after.x > before.x && after.y > before.y);
    assert.ok(await onMap(), 'a drag must not open the page');
    const [nowX, nowY] = await onCard(2);
    assert.ok(Math.abs(nowX - x - 60) < 2 && Math.abs(nowY - y - 220) < 2, 'it is not under the mouse');
  });
  await check('"Tidy up" puts it back in line', async () => {
    await click(await middle(MAP, '#tidy'));
    await until('a grid', async () => (await cards()).every((c) => c.x % 360 === 0 && c.y % 240 === 0));
  });
  await check('the mouse wheel zooms the map, not the browser', async () => {
    const at = await onCard(1);
    const width = () => inMap(`return document.querySelector('.card').getBoundingClientRect().width`);
    const before = await width();
    await wheel(at, -3); await sleep(500);
    assert.ok((await width()) > before * 1.1);
    const now = await onCard(1);
    assert.ok(Math.abs(now[0] - at[0]) < 2 && Math.abs(now[1] - at[1]) < 2, 'the spot under the mouse moved');
    await press(CTRL, '+'); await sleep(300); await press(CTRL, '0'); await sleep(500);
    assert.equal(await b.chrome('return ZoomManager.zoom'), 1);
    assert.ok(Math.abs((await width()) - before) < 1, 'Ctrl+0 shows everything again');
  });
  await check('a click on a card opens its page', async () => {
    await click(await onCard(1)); await isAt(1);
  });
  await check('arrow keys choose a card and Enter opens it, even before the zoom is over', async () => {
    await hotkey(); await until('the map', onMap); await press(RIGHT); await press(ENTER);
    await isAt(3); // page 2 was dragged down, so tidying has put it last
  });
  await check('an early click opens the card that ends up under the mouse', async () => {
    await toMap(); const place = await onCard(2);
    await hotkey(); await isAt(3); await still(); await mouse(place);
    await hotkey(); await until('the map', onMap); await mouse('down', 'up'); await isAt(2);
  });
  await check('or presses the button that ends up there', async () => {
    await toMap(); const place = await middle(MAP, '#new-page');
    await hotkey(); await isAt(2); await mouse(place);
    await hotkey(); await until('the map', onMap); await mouse('down', 'up');
    await until('the palette', async () => (await palette()).open);
    await press(ESC);
  });
  await check('Ctrl+F finds a page by its title, also outside the view', async () => {
    const at = await onCard(2);
    for (let i = 0; i < 8; i++) await wheel(at, -3);
    await sleep(600);
    const inView = async () => {
      const [[x, y], [width, height]] = [await onCard(1), await inMap('return [innerWidth, innerHeight]')];
      return x > 0 && y > 0 && x < width && y < height;
    };
    assert.equal(await inView(), false);
    await press(CTRL, 'f'); await until('the search field', () => b.chrome(`return document.activeElement.closest('findbar') !== null`));
    await type('top cl'); await until('the map moves there', inView); // "Top clicked", since the second check await sleep(400); await shot('search');
    await press(ESC); await sleep(400); await press(ENTER); await isAt(1);
    await toMap(); await press(CTRL, '0'); await sleep(500);
  });

  console.log('\nOpening and closing pages');
  await check('a page opened from another one lands next to it', async () => {
    await toPage(1); await click(await middle(FRONT, '#new')); await isAt(101);
    const child = await until('its card', () => cardOf(101));
    const parent = await cardOf(1);
    assert.equal(child.parentId, parent.cardId);
    assert.ok(Math.abs(child.x - parent.x) <= 360 && Math.abs(child.y - parent.y) <= 240, `${[child.x, child.y]} is not next to ${[parent.x, parent.y]}`);
  });
  await check('closing a page leads to the map, also right after opening it from there', async () => {
    await toMap(); await click(await onCard(101));
    await until('page 101', async () => (await current()) === site(101));
    await press(CTRL, 'w'); await until('the map', onMap); await still();
    await until('the card is gone', async () => !(await cardOf(101)));
  });
  await check('Ctrl+Shift+T brings it back to its old place', async () => {
    const place = (c) => [c.x, c.y, c.parentId];
    await toMap(); const before = await cardOf(3);
    await toPage(3); await press(CTRL, 'w'); await until('gone', async () => !(await cardOf(3)));
    await press(CTRL, SHIFT, 't'); await isAt(3);
    assert.deepEqual(place(await until('its card', () => cardOf(3))), place(before));
    assert.equal((await cards()).filter((c) => c.url === site(3)).length, 1);
  });
  await check('Ctrl+click opens in the background, says so, and takes a picture', async () => {
    await toPage(1);
    const [x, y] = (await middle(FRONT, '#same')).map(Math.round);
    await b.send('WebDriver:PerformActions', { actions: [
      { type: 'key', id: 'keyboard', actions: [down(CTRL), { type: 'pause' }, { type: 'pause' }, { type: 'pause' }, up(CTRL)] },
      { type: 'pointer', id: 'mouse', parameters: { pointerType: 'mouse' }, actions: [{ type: 'pause' },
        { type: 'pointerMove', x, y, origin: 'viewport' }, { type: 'pointerDown', button: 0 }, { type: 'pointerUp', button: 0 }] }] });
    await until('the note', () => b.chrome(`return document.getElementById('ra3d-toast').hasAttribute('shown')`));
    assert.equal(await current(), site(1));
    await until('a picture of a page that was never in front', () => hasPicture(201));
  });
  await check('Ctrl+Tab goes to the page used before, never to the map', async () => {
    await toPage(2); await toPage(3); await press(CTRL, TAB); await isAt(2);
    assert.ok((await tabs()).find((t) => t.url.endsWith('/canvas.html')).hidden);
  });
  await check('the map stays: Ctrl+W does not close it, an address does not replace it', async () => {
    await toMap(); const before = (await pages()).length;
    await press(CTRL, 'w'); await sleep(400); assert.ok(await onMap());
    await address(5); await isAt(5);
    assert.equal((await pages()).length, before + 1);
    assert.equal((await tabs()).filter((t) => t.url.endsWith('/canvas.html')).length, 1);
  });
  await check('an empty new tab gets no card and closes when it is left', async () => {
    const before = (await cards()).length;
    await press(CTRL, 't'); await until('a new tab', async () => /^about:(newtab|home)$/.test(await current()));
    await press(ESC); await toMap();
    await until('it is closed', async () => !(await pages()).some((url) => url.startsWith('about:')));
    assert.equal((await cards()).length, before);
  });
  await check('while a page asks "Leave?", the map works as always', async () => {
    const asks = site('8asks');
    await open(asks); await sleep(800); await click(await middle(FRONT, '#text')); await sleep(200);
    await b.chrome('setTimeout(() => gBrowser.removeCurrentTab())'); await until('the question', asked); await sleep(1500);
    await hotkey(); await until('the map', onMap); await still();
    await address(6); await isAt(6); // beside the map, not in it
    await press(CTRL, 'w'); await until('the map', onMap); await still();
    assert.ok((await pages()).includes(asks), 'closed without an answer');
    await toPage('8asks'); assert.ok(await asked()); await sleep(1500);
    await press(ENTER); await until('it is closed', async () => !(await pages()).includes(asks));
  });
  await check('Delete closes the page of the chosen card', async () => {
    await toPage(5); await toMap(); await press(DELETE);
    await until('it is gone', async () => !(await pages()).includes(site(5)));
  });

  console.log('\nThe palette');
  await check('Alt+K on a page, an address, Enter', async () => {
    await toPage(1); await press(ALT, 'k'); await until('the palette', async () => (await palette()).open);
    await type(site(7)); await shot('palette');
    assert.equal((await palette()).text, site(7), 'letters got lost');
    await press(ENTER); await isAt(7);
  });
  await check('Esc leads back to where it was opened', async () => {
    await press(ALT, 'k'); await until('the palette', async () => (await palette()).open && onMap()); await still();
    await press(ESC); await isAt(7); await toMap();
    await press(CTRL, 'k'); await until('the palette', async () => (await palette()).open);
    await press(ESC); await sleep(400);
    assert.ok(await onMap()); assert.equal((await palette()).open, false);
  });
  await check('typing on the map opens it with every letter', async () => {
    await type('maps'); await sleep(200);
    assert.deepEqual(await palette(), { open: true, text: 'maps' });
    await press(ALT, 'k'); await until('closed by Alt+K', async () => !(await palette()).open);
  });
  await check('Ctrl+K works on an Arabic keyboard too, where K types ن', async () => {
    await b.chrome(`
      const tip = Cc['@mozilla.org/text-input-processor;1'].createInstance(Ci.nsITextInputProcessor);
      tip.beginInputTransactionForTests(window);
      const ctrl = new KeyboardEvent('', { key: 'Control', code: 'ControlLeft', keyCode: 17 });
      const k = new KeyboardEvent('', { key: 'ن', code: 'KeyK', keyCode: 75 });
      tip.keydown(ctrl); tip.keydown(k); tip.keyup(k); tip.keyup(ctrl);`);
    await until('the palette', async () => (await palette()).open);
    await press(ESC); await until('it is closed', async () => !(await palette()).open);
  });

  console.log('\nSettings, memory, privacy');
  await check('the settings panel saves', async () => {
    await toMap(); await click(await middle(MAP, '#settings-open'));
    await until('the panel', () => inMap(`return document.getElementById('settings').open`)); await shot('settings');
    await inMap(`document.getElementById('keep').value = 5; document.getElementById('blocklist').value = 'https://www.MyBank.ma/login';
      document.querySelector('#settings [value=save]').click()`);
    await until('saved', () => inMap(`const { settings: s } = await browser.storage.local.get('settings'); return s.keepInMemory === 5 && s.blocklist[0] === 'mybank.ma'`));
  });
  await check('old pages are unloaded and keep what was typed', async () => {
    await toPage(1); await click(await middle(FRONT, '#text')); await type('half a sentence');
    await toPage(2); await toPage(3);
    await saveSettings({ keepInMemory: 2, blocklist: [] });
    await until('two left', async () => (await tabs()).filter((t) => t.loaded && !t.url.endsWith('/canvas.html')).length === 2);
    await toPage(1);
    await until('the text is back', async () => (await inPage(FRONT, `return document.getElementById('text').value`)) === 'half a sentence');
    await saveSettings({ keepInMemory: 8, blocklist: [] });
  });
  await check('a blocked site loses its picture and gets no new one', async () => {
    const none = () => inMap(`return [...document.querySelectorAll('.shot img')].every((i) => i.hidden)`);
    await saveSettings({ keepInMemory: 8, blocklist: ['127.0.0.1'] });
    await until('the pictures are gone', none);
    await toPage(2); await toPage(3); await toMap(); await sleep(800);
    assert.ok(await none());
    await saveSettings({ keepInMemory: 8, blocklist: [] });
  });
  await check('Ctrl+Tab writes no pictures of pages to the disk', async () => {
    const folder = join(profile, 'thumbnails');
    assert.ok(!existsSync(folder) || readdirSync(folder).length === 0);
  });
  await check('a website cannot see that this is ra3d', async () => {
    assert.equal(await inPage(`(t) => t.linkedBrowser.currentURI.spec === '${site(3)}'`, 'return typeof leaked'), 'undefined');
  });
  await check('private windows have no map and leave no cards', async () => {
    const before = (await cards()).length;
    const urls = await b.chrome(`
      const w = OpenBrowserWindow({ private: true });
      await new Promise((r) => w.addEventListener('load', r, { once: true }));
      await new Promise((r) => setTimeout(r, 1500));
      const u = w.gBrowser.tabs.map((t) => t.linkedBrowser.currentURI.spec); w.close(); return u;`);
    assert.ok(!urls.some((u) => u.includes('canvas.html')));
    assert.equal((await cards()).length, before);
  });
  await check('a page whose picture cannot be read is on the map all the same', async () => {
    await inMap(`IDBObjectStore.prototype.get = () => { throw new Error('broken on purpose'); }`);
    await open(site(11)); await isAt(11); await toMap();
    await press(ESC); await isAt(11);
  });
  await check('a lost map comes back', async () => {
    await toPage(3);
    await b.chrome(`gBrowser.removeTab(gBrowser.tabs.find(${MAP}))`); await sleep(300);
    await toMap();
  });
  await check('so does a map whose process has crashed', async () => {
    process.kill(await b.chrome(`return (await ChromeUtils.requestProcInfo()).children.find((c) => c.type === 'extension').pid`));
    await isAt(3); await toMap();
    const others = (await tabs()).filter((t) => !t.url.startsWith('http'));
    assert.equal(others.length, 1, `left behind: ${others.map((t) => t.url)}`);
  });

  console.log('\nRestart');
  await toPage(7); await toMap(); await sleep(800);
  const saved = await cards();
  await b.quit(); // on the map, so the page before it has to be the one that comes back
  b = await launch(EXE, profile);
  await check('every card is back in its place', async () => {
    await until('the map', async () => (await tabs()).some((t) => t.url.endsWith('/canvas.html')), 20000);
    await b.chrome('window.maximize()');
    await isAt(7); await sleep(3000);
    const now = await cards();
    const place = (list) => Object.fromEntries(list.map((c) => [c.cardId, [c.url, c.x, c.y]]));
    assert.deepEqual(place(now), place(saved));
    assert.ok(now.every((c) => c.tabId !== null), 'a card has lost its page');
    assert.equal((await tabs()).filter((t) => t.url.endsWith('/canvas.html')).length, 1, 'more than one map');
    await toMap(); await shot('after-restart');
    assert.ok(await hasPicture(7), 'its picture is gone');
  });
  await check('a card without a tab sleeps, and wakes on a click', async () => {
    await inMap(`
      const { layout } = await browser.storage.local.get('layout');
      layout.cards.sleeper = { cardId: 'sleeper', tabId: null, x: 0, y: -240, title: 'Sleeper', url: '${site(9)}', parentId: null, updatedAt: 0 };
      await browser.storage.local.set({ layout });
      await browser.runtime.sendMessage({ type: 'tidy' });`);
    await until('it is drawn', () => inMap(`return document.querySelector('[data-card-id=sleeper].sleeping') !== null`));
    await press(CTRL, '0'); await sleep(500);
    await click(await onCard(9)); await isAt(9);
    assert.equal((await cards()).filter((c) => c.url === site(9)).length, 1);
  });
  await check('closing every page leaves the map, not an empty page', async () => {
    for (const url of await pages()) await b.chrome(`gBrowser.removeTab(gBrowser.tabs.find((t) => t.linkedBrowser.currentURI.spec === args[0]))`, url);
    await until('only the map', async () => (await onMap()) && (await tabs()).length === 1);
  });
  await check('with 300 cards the map still moves smoothly', async () => {
    await open(site(1)); await isAt(1); await toMap();
    await inMap(`
      const db = await new Promise((r) => { const q = indexedDB.open('ra3d', 1); q.onsuccess = () => r(q.result); });
      const { layout } = await browser.storage.local.get('layout');
      const canvas = new OffscreenCanvas(320, 180), ctx = canvas.getContext('2d');
      for (let i = 0; i < 299; i++) {
        ctx.fillStyle = 'hsl(' + i * 47 + ' 60% 60%)'; ctx.fillRect(0, 0, 320, 180); ctx.fillStyle = '#222';
        for (let line = 0; line < 14; line++) ctx.fillText('Some text to draw on page number ' + i, 12, 20 + line * 11);
        const cardId = 'many' + i, picture = await canvas.convertToBlob({ type: 'image/webp', quality: 0.7 });
        await new Promise((r) => { db.transaction('thumbs', 'readwrite').objectStore('thumbs').put(picture, cardId).onsuccess = r; });
        layout.cards[cardId] = { cardId, tabId: null, x: i * 360, y: 0, title: 'Page number ' + i, url: 'https://site' + i + '.example/', parentId: null, updatedAt: 0 };
      }
      await browser.storage.local.set({ layout });
      await browser.runtime.sendMessage({ type: 'tidy' });`);
    await until('300 pictures', () => inMap(`return [...document.images].filter((i) => !i.hidden && i.complete).length === 300`), 20000);
    await press(CTRL, '0'); await sleep(1000); await shot('300-cards');
    const longestGap = async (act) => {
      const longest = inMap(`
        if (document.hidden) await new Promise((r) => document.addEventListener('visibilitychange', r, { once: true }));
        let last = performance.now(), gap = 0;
        for (const end = last + 700; last < end;) {
          // No frame for a long time means that the page has taken over.
          const now = await Promise.race([new Promise(requestAnimationFrame), new Promise((r) => setTimeout(r, 600))]);
          if (!now) break;
          gap = Math.max(gap, now - last);
          last = now;
        }
        return gap;`);
      await act();
      return longest;
    };
    // Firefox forgets unpacked pictures that were not shown for a minute. Forgetting them now
    // makes every zoom like the first one after a while on a page, which is the hard case.
    const afterPause = async (act) => {
      await b.chrome(`gBrowser.tabs.find(${MAP}).linkedBrowser.messageManager.loadFrameScript(
        'data:,' + encodeURIComponent('Services.obs.notifyObservers(null, "memory-pressure", "heap-minimize")'), false)`);
      await sleep(800);
      return longestGap(act);
    };
    const [into, out, wheeled] = [[], [], []];
    for (let i = 0; i < 3; i++) {
      wheeled.push(await afterPause(async () => { for (let k = 0; k < 10; k++) { await wheel([700, 400], k < 5 ? -3 : 3); await sleep(40); } }));
      await press(CTRL, '0'); await sleep(500);
      into.push(await afterPause(hotkey)); await isAt(1);
      out.push(await afterPause(hotkey)); await until('the map', onMap); await still();
    }
    // The middle one of three rounds counts: uBlock shares our process and can slow one down.
    const typical = [into, out, wheeled].map((times) => Math.round(times.sort((a, b) => a - b)[1]));
    console.log(`        (longest wait for a frame: ${typical[0]} ms zooming into a page, ${typical[1]} ms out of it, ${typical[2]} ms with the wheel)`);
    assert.ok(Math.max(...typical) < 100, 'the map is not smooth');
  });
  await check('the extension made no network requests', async () => {
    assert.deepEqual(await b.chrome(`return window.ra3dRequests ?? []`), []);
  });
} finally {
  await b?.quit();
  server.close();
  await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }).catch(() => {});
}
const failed = results.filter((r) => !r).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exitCode = failed ? 1 : 0;

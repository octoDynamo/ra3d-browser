// Drives the installed ra3d with real keys and mouse, in a throwaway profile.
//   npm run e2e            screenshots land in artifacts/e2e/
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launch } from './marionette.mjs';
import { EXE, styleProfile } from './make-browser.mjs';

const SHOTS = 'artifacts/e2e';
const CTRL = '', SHIFT = '', ALT = '', ENTER = '', ESC = '';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const server = http.createServer((req, res) => {
  const n = Number(req.url.slice(1)) || 0;
  res.setHeader('content-type', 'text/html');
  res.end(`<!doctype html><title>Page ${n}</title><body style="margin:0;background:hsl(${n * 47} 60% 45%);
    font:700 120px sans-serif;color:#fff"><a id="next" href="/${n + 100}" target="_blank" style="color:#fff">Page ${n}</a>`);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const site = (n) => `http://127.0.0.1:${server.address().port}/${n}`;

const profile = await mkdtemp(join(tmpdir(), 'ra3d-e2e-'));
await styleProfile(profile);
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

async function press(...keys) {
  const actions = [...keys.map((value) => ({ type: 'keyDown', value })), ...keys.toReversed().map((value) => ({ type: 'keyUp', value }))];
  await b.send('WebDriver:PerformActions', { actions: [{ type: 'key', id: 'kb', actions }] });
}
const type = async (text) => { for (const c of text) await press(c); };
async function mouse(...steps) {
  const actions = steps.map((s) => (Array.isArray(s)
    ? { type: 'pointerMove', x: Math.round(s[0]), y: Math.round(s[1]), duration: s[2] ?? 0, origin: 'viewport' }
    : { type: s === 'down' ? 'pointerDown' : 'pointerUp', button: 0 }));
  await b.send('WebDriver:PerformActions', { actions: [{ type: 'pointer', id: 'mouse', parameters: { pointerType: 'mouse' }, actions }] });
}

const open = (url) => b.chrome('gBrowser.selectedTab = gBrowser.addTrustedTab(args[0]);', url);
const current = () => b.chrome('return gBrowser.selectedBrowser.currentURI.spec');
const tabs = () => b.chrome(`return gBrowser.tabs.map((t) => ({ url: t.linkedBrowser.currentURI.spec, loaded: !!t.linkedPanel }))`);
const onMap = async () => (await current()).endsWith('/canvas.html');

/** Runs code inside this window's map page. */
const inMap = (body) => b.chrome(`
  const tab = gBrowser.tabs.find((t) => t.linkedBrowser.currentURI.spec.endsWith('/canvas.html'));
  return tab.linkedBrowser.browsingContext.currentWindowGlobal.getActor('MarionetteCommands') && args[0] &&
    await new Promise((resolve, reject) => {
      const mm = tab.linkedBrowser.messageManager;
      const id = 'ra3d-e2e:' + Math.random();
      mm.addMessageListener(id, function on({ data }) { mm.removeMessageListener(id, on); data.error ? reject(data.error) : resolve(data.value); });
      mm.loadFrameScript('data:,' + encodeURIComponent(\`(async () => {
        try {
          const w = content.wrappedJSObject;
          const value = await w.eval; // CSP forbids eval in the page, so use a privileged sandbox
          const box = Cu.Sandbox(content, { sandboxPrototype: content, wantXrays: false });
          box.browser = w.browser;
          const result = await Cu.evalInSandbox('(async () => JSON.stringify(await (async () => {' + \${JSON.stringify(args[0])} + '})()))()', box);
          sendAsyncMessage(\${JSON.stringify(id)}, { value: result });
        } catch (e) { sendAsyncMessage(\${JSON.stringify(id)}, { error: String(e) }); }
      })()\`), false);
    });`, body).then((v) => (v === undefined ? v : JSON.parse(v)));

const cards = async () => Object.values((await inMap(`return (await browser.storage.local.get('layout')).layout`)).cards);
const cardOf = async (n) => (await cards()).find((c) => c.url === site(n));
const settled = () => until('animation finished', () => inMap(`return document.getElementById('flip').hidden`));
const rectOf = (id) => inMap(`const r = document.querySelector('[data-card-id="${id}"]').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }`);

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

try {
  b = await launch(EXE, profile);
  await until('extension ready', async () => (await tabs()).some((t) => t.url.endsWith('/canvas.html')), 20000);
  // Count every request the extension itself makes, for the zero-network rule.
  await b.chrome(`
    const root = Services.wm.getMostRecentWindow('navigator:browser');
    root.ra3dRequests = [];
    Services.obs.addObserver(root.ra3dObserver = { observe(s) {
      const c = s.QueryInterface(Ci.nsIHttpChannel);
      const from = c.loadInfo.loadingPrincipal?.addonId ?? c.loadInfo.triggeringPrincipal?.addonId;
      if (from === 'ra3d@ra3d.local' && c.loadInfo.externalContentPolicyType !== Ci.nsIContentPolicy.TYPE_DOCUMENT) root.ra3dRequests.push(c.URI.spec);
    } }, 'http-on-modify-request');`);

  await check('R2 the page fills the window', async () => {
    const [r, w, h] = await b.chrome('const r = gBrowser.selectedBrowser.getBoundingClientRect(); return [[r.x, r.y, r.width, r.height], innerWidth, innerHeight]');
    assert.deepEqual(r, [0, 0, w, h]);
  });
  await check('R2 Ctrl+L shows the address bar', async () => {
    await press(CTRL, 'l');
    await until('toolbar visible', () => b.chrome(`const t = document.getElementById('navigator-toolbox'); return getComputedStyle(t).opacity === '1' && t.getBoundingClientRect().y === 0`));
    await shot('address-bar');
    await press(ESC); await press(ESC);
    await b.chrome('gBrowser.selectedBrowser.focus()');
  });
  await check('3a touching the top edge shows the toolbar and window buttons', async () => {
    const toolbar = `const t = document.getElementById('navigator-toolbox'); const y = t.getBoundingClientRect().y;`;
    await mouse([700, 400]);
    await until('toolbar parked', () => b.chrome(`${toolbar} return y < -20`));
    await mouse([700, 0]);
    await until('toolbar visible', () => b.chrome(`${toolbar} return y === 0 && document.querySelector('#nav-bar .titlebar-close').getBoundingClientRect().width > 0`));
    await mouse([700, 400]);
    await until('toolbar parked again', () => b.chrome(`${toolbar} return y < -20`));
  });
  await check('R4 every page gets a card', async () => {
    for (const n of [1, 2, 3]) { await open(site(n)); await until(`page ${n}`, async () => (await cardOf(n))?.title === `Page ${n}`); await sleep(400); }
  });
  await check('R3 the hotkey opens the map', async () => {
    const t = Date.now();
    await press(CTRL, SHIFT, ' ');
    await until('map', onMap);
    console.log(`        (map shown after ${Date.now() - t} ms, test overhead included)`);
    await settled();
    await sleep(400);
    await shot('map');
  });
  await check('R4 cards show thumbnails', async () => {
    const n = await until('3 thumbnails', async () => {
      const c = await inMap(`return [...document.querySelectorAll('.shot img')].filter((i) => !i.hidden && i.naturalWidth === 320).length`);
      return c >= 3 && c;
    });
    assert.equal(n, 3);
  });
  await check('R3 the hotkey returns to the page', async () => {
    await press(CTRL, SHIFT, ' ');
    await until('page 3', async () => (await current()) === site(3));
  });
  await check('R4 dragging a card moves it and is saved', async () => {
    await press(CTRL, SHIFT, ' '); await until('map', onMap); await settled();
    const before = await cardOf(2);
    const r = await rectOf(before.cardId);
    const [x, y] = [r.x + r.w / 2, r.y + r.h / 2];
    await mouse([x, y], 'down', [x + 40, y + 90, 50], [x + 60, y + 180, 50], 'up');
    const after = await until('move saved', async () => { const c = await cardOf(2); return c.y !== before.y && c; });
    assert.ok(after.x > before.x && after.y > before.y);
    assert.ok(await onMap(), 'a drag must not open the page');
  });
  await check('R6 clicking a card opens its page', async () => {
    const r = await rectOf((await cardOf(1)).cardId);
    await mouse([r.x + r.w / 2, r.y + r.h / 2], 'down', 'up');
    await until('page 1', async () => (await current()) === site(1));
  });
  await check('R5 a link opened in a new page lands next to its parent', async () => {
    await sleep(300);
    await mouse([100, 80], 'down', 'up');
    const child = await until('child card', () => cardOf(101));
    const parent = await cardOf(1);
    assert.equal(child.parentId, parent.cardId);
    assert.ok(child.x > parent.x);
  });
  await check('5a closing a page shows the map', async () => {
    await b.chrome('gBrowser.selectedTab = gBrowser.tabs.find((t) => t.linkedBrowser.currentURI.spec === args[0])', site(101));
    await sleep(500);
    await press(CTRL, 'w');
    await until('map', onMap);
    await until('card removed', async () => !(await cardOf(101)));
  });
  await check('R9 palette opens an address', async () => {
    await b.chrome('gBrowser.selectedTab = gBrowser.tabs.find((t) => t.linkedBrowser.currentURI.spec === args[0])', site(1));
    await sleep(300);
    await press(ALT, 'k');
    await until('palette', () => inMap(`return document.getElementById('palette').open`));
    await type(site(7)); await shot('palette');
    await press(ENTER);
    await until('page 7', async () => (await current()) === site(7));
  });
  await check('Review 4: a closed map comes back', async () => {
    await b.chrome(`gBrowser.removeTab(gBrowser.tabs.find((t) => t.linkedBrowser.currentURI.spec.endsWith('/canvas.html')))`);
    await sleep(300);
    await press(CTRL, SHIFT, ' ');
    await until('map', onMap); await settled();
  });
  await check('R8 a blocked site loses its picture and gets no new one', async () => {
    await inMap(`await browser.runtime.sendMessage({ type: 'save-settings', settings: { keepInMemory: 8, blocklist: ['127.0.0.1'] } })`);
    await until('pictures gone', () => inMap(`return [...document.querySelectorAll('.shot img')].every((i) => i.hidden)`));
    await press(ESC); await until('page', async () => !(await onMap()));
    await press(CTRL, SHIFT, ' '); await until('map', onMap); await settled(); await sleep(500);
    assert.ok(await inMap(`return [...document.querySelectorAll('.shot img')].every((i) => i.hidden)`));
  });
  await check('R7 old pages are unloaded', async () => {
    await inMap(`await browser.runtime.sendMessage({ type: 'save-settings', settings: { keepInMemory: 2, blocklist: [] } })`);
    await until('2 loaded', async () => (await tabs()).filter((t) => !t.url.endsWith('/canvas.html') && t.loaded).length === 2);
  });
  await check('R6 300 cards pan and zoom smoothly', async () => {
    const r = await inMap(`
      const world = document.getElementById('world');
      const extra = Array.from({ length: 300 }, (_, i) => { const el = document.querySelector('.card').cloneNode(true);
        el.style.transform = 'translate(' + (i % 20) * 360 + 'px,' + Math.floor(i / 20) * 240 + 'px)'; world.append(el); return el; });
      const stage = document.getElementById('stage'); const times = [];
      await new Promise((r) => requestAnimationFrame(r));
      for (let i = 0; i < 120; i++) {
        stage.dispatchEvent(new WheelEvent('wheel', { deltaY: i < 60 ? 20 : -20, clientX: 600, clientY: 400, cancelable: true }));
        times.push(await new Promise((r) => requestAnimationFrame(() => r(performance.now()))));
      }
      extra.forEach((e) => e.remove());
      const gaps = times.slice(1).map((t, i) => t - times[i]).sort((a, b) => a - b);
      return { median: gaps[60], p95: gaps[Math.floor(gaps.length * 0.95)] };`);
    console.log(`        (median frame ${r.median.toFixed(1)} ms, 95th percentile ${r.p95.toFixed(1)} ms)`);
    assert.ok(r.p95 < 34, `p95 ${r.p95}`);
  });
  await check('R8 the extension made no network requests', async () => {
    assert.deepEqual(await b.chrome(`return Services.wm.getMostRecentWindow('navigator:browser').ra3dRequests`), []);
  });
  await check('R8 private windows are left alone', async () => {
    const before = (await cards()).length;
    const urls = await b.chrome(`
      const w = OpenBrowserWindow({ private: true });
      await new Promise((r) => w.addEventListener('load', r, { once: true }));
      await new Promise((r) => setTimeout(r, 1500));
      const u = w.gBrowser.tabs.map((t) => t.linkedBrowser.currentURI.spec); w.close(); return u;`);
    assert.ok(!urls.some((u) => u.includes('canvas.html')));
    assert.equal((await cards()).length, before);
  });

  await check('7a the settings panel saves', async () => {
    const button = await inMap(`const r = document.getElementById('settings-open').getBoundingClientRect(); return [r.x + 10, r.y + 10]`);
    await mouse(button, 'down', 'up');
    await until('panel', () => inMap(`return document.getElementById('settings').open`));
    await shot('settings');
    await inMap(`document.getElementById('keep').value = 5; document.getElementById('blocklist').value = 'https://www.MyBank.ma/login';
      document.querySelector('#settings [value=save]').click()`);
    await until('saved', () => inMap(`const { settings: s } = await browser.storage.local.get('settings'); return s.keepInMemory === 5 && s.blocklist[0] === 'mybank.ma'`));
  });
  await b.chrome('gBrowser.selectedTab = gBrowser.tabs.find((t) => t.linkedBrowser.currentURI.spec === args[0])', site(7));
  await sleep(800);
  await press(CTRL, SHIFT, ' '); await until('map', onMap); await settled(); await sleep(800);

  const saved = await cards();
  await b.quit();
  b = await launch(EXE, profile);
  await check('Review 2: restart keeps every card and its place', async () => {
    await until('map tab', async () => (await tabs()).some((t) => t.url.endsWith('/canvas.html')), 20000);
    await sleep(4000);
    const now = await cards();
    for (const old of saved.filter((c) => c.url.startsWith('http'))) {
      const c = now.find((x) => x.cardId === old.cardId);
      assert.ok(c, `card for ${old.url} is gone`);
      assert.deepEqual([c.x, c.y], [old.x, old.y]);
      assert.notEqual(c.tabId, null, `${old.url} is not attached to a tab`);
    }
    assert.equal(now.filter((c) => c.url.startsWith('http')).length, saved.filter((c) => c.url.startsWith('http')).length, 'duplicate cards');
    assert.equal((await tabs()).filter((t) => t.url.endsWith('/canvas.html')).length, 1, 'duplicate maps');
    await until('a thumbnail survived', () => inMap(`return [...document.querySelectorAll('.shot img')].some((i) => !i.hidden && i.naturalWidth === 320)`));
    await shot('after-restart');
  });
  await check('4a a card without a tab sleeps, and wakes on click', async () => {
    if (!(await onMap())) { await press(CTRL, SHIFT, ' '); await until('map', onMap); }
    await settled();
    await inMap(`
      const { layout } = await browser.storage.local.get('layout');
      layout.cards.sleeper = { cardId: 'sleeper', tabId: null, x: 0, y: -260, title: 'Sleeper', url: '${site(9)}', parentId: null, updatedAt: 0 };
      await browser.storage.local.set({ layout });
      await browser.runtime.sendMessage({ type: 'move-card', cardId: 'sleeper', x: 0, y: -260 });
      await browser.runtime.sendMessage({ type: 'activate-card', cardId: 'sleeper' });`);
    await until('page 9', async () => (await current()) === site(9));
    assert.equal((await cards()).filter((c) => c.url === site(9)).length, 1);
  });
} finally {
  await b?.quit();
  server.close();
  await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }).catch(() => {});
}
const failed = results.filter((r) => !r).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exitCode = failed ? 1 : 0;

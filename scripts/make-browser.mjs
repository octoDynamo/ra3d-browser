// Assembles ra3d: a private copy of LibreWolf with our name, icon, settings,
// window script, window style and extension. LibreWolf's own folder is only ever read.
//
//   npm run browser                 build, then install or update ra3d
//   npm run browser -- --shortcut   also put a shortcut on the desktop
//   npm run update                  the same with the newest LibreWolf; see update.mjs
//   npm run remove                  uninstall it; your pages and settings stay
//
// With RA3D_APP and RA3D_PROFILE set it makes a second copy there, for experiments, and tells
// Windows nothing about it.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { cp, copyFile, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { rcedit } from 'rcedit';
import { ico, png } from './icon.mjs';
import { launch } from './marionette.mjs';
import { rewriteZip } from './zip.mjs';

const { APPDATA, LOCALAPPDATA, RA3D_APP, RA3D_ENGINE, RA3D_PROFILE } = process.env;
export const ENGINE = RA3D_ENGINE ?? 'C:/Program Files/LibreWolf';
export const APP = RA3D_APP ?? join(LOCALAPPDATA, 'Programs', 'ra3d');
export const EXE = join(APP, 'ra3d.exe');
const DATA = join(APPDATA, 'ra3d'); // where ra3d.exe looks for its profiles; see ownDataFolder()
export const PROFILE = RA3D_PROFILE ?? join(DATA, 'profile');

/** @returns {Promise<{version: string, build: string}|undefined>} what a copy of LibreWolf is */
export async function engineOf(folder) {
  const about = await readFile(join(folder, 'application.ini'), 'utf8').catch(() => '');
  const [version, build] = ['Version', 'BuildID'].map((name) => about.match(new RegExp(`^${name}=(.+?)\\s*$`, 'm'))?.[1]);
  return build && { version, build };
}

/**
 * Renames a folder as soon as nobody uses it. Windows locks the files of a program while it runs
 * and some seconds longer, and a virus scanner does the same with files that are new.
 * @param {string} [request] what to tell the person if it takes longer than `patience` seconds
 * @returns {Promise<boolean>} whether the person had to be asked
 */
async function move(from, to, request, patience = 3) {
  for (let seconds = 0; ; seconds++) {
    try {
      await rename(from, to);
      return seconds > patience;
    } catch (error) {
      if (!['EPERM', 'EBUSY', 'EACCES'].includes(error.code)) throw error;
      if (seconds === patience && request) console.log(`\n${request}`);
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
}
const erase = (folder) => rm(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });

// LibreWolf's updater and uninstaller would act on LibreWolf, not on this copy, and its starter
// for private windows looks for librewolf.exe.
const LEAVE_OUT = /[\\/](LibreWolf-WinUpdater\.exe|ScheduledTask-.*\.ps1|uninstall(\.exe)?|desktop-launcher|private_browsing\.exe)$/i;

/**
 * The program holds the name of its folder under %APPDATA% as plain text, in one place. With our
 * own name there, ra3d finds its pages when it is started without any option. That is how
 * Windows starts a program from the taskbar, or for a link in another program.
 * @param {Buffer} program the .exe; changed in place
 */
export function ownDataFolder(program) {
  const theirs = Buffer.from('\0librewolf\0');
  const at = program.indexOf(theirs);
  if (at < 0 || program.indexOf(theirs, at + 1) >= 0) {
    throw new Error('This LibreWolf keeps its name somewhere else; ownDataFolder() needs an update.');
  }
  program.fill(0, at, at + theirs.length).write('ra3d', at + 1);
  return program;
}

async function makeApp() {
  const { version } = JSON.parse(await readFile('manifest.json', 'utf8'));
  const staging = `${APP}.new`;
  await erase(staging);
  await cp(ENGINE, staging, { recursive: true, filter: (src) => !LEAVE_OUT.test(src) });

  await writeFile(join(staging, 'ra3d.exe'), ownDataFolder(await readFile(join(staging, 'librewolf.exe'))));
  await rm(join(staging, 'librewolf.exe'));
  await writeFile(join(staging, 'ra3d.ico'), ico());
  await rcedit(join(staging, 'ra3d.exe'), {
    icon: join(staging, 'ra3d.ico'),
    'version-string': { ProductName: 'ra3d', FileDescription: 'ra3d', InternalName: 'ra3d', OriginalFilename: 'ra3d.exe' },
  });

  const omni = join(staging, 'browser', 'omni.ja');
  const added = {
    [`${PACKAGE}/window.js`]: await readFile('browser/window.js'),
    [`${PACKAGE}/pinch.sys.mjs`]: await readFile('browser/pinch.sys.mjs'),
  };
  await writeFile(omni, rewriteZip(await readFile(omni), await editInterface(version), added));

  const cfg = join(staging, 'librewolf.cfg');
  await writeFile(cfg, (await readFile(cfg, 'utf8')) + (await readFile('browser/ra3d.cfg', 'utf8')));

  const xpi = `ra3d-${version}.xpi`;
  await copyFile(join('artifacts', xpi), join(staging, 'distribution', xpi));
  const policiesPath = join(staging, 'distribution', 'policies.json');
  const policies = JSON.parse(await readFile(policiesPath, 'utf8'));
  policies.policies.ExtensionSettings['ra3d@ra3d.local'] = {
    install_url: pathToFileURL(join(APP, 'distribution', xpi)).href,
    installation_mode: 'force_installed',
  };
  delete policies.policies.EncryptedMediaExtensions; // ra3d.cfg decides about protected video
  await writeFile(policiesPath, JSON.stringify(policies, null, 2));

  // Swap only when everything above worked, so a failure leaves the old ra3d usable.
  const old = `${APP}.old`;
  if (existsSync(APP)) await erase(old); // or else it is all that a broken-off attempt has left
  const wasOpen = existsSync(APP) && (await move(APP, old, 'Everything is ready. Please close ra3d now; this goes on by itself.'));
  await move(staging, APP);
  return { old, wasOpen };
}

/**
 * Starts the new ra3d once, unseen and with an empty profile, to see whether its parts work.
 * @returns {Promise<string>} the number by which the engine knows this folder
 */
async function tryOut() {
  const profile = await mkdtemp(join(tmpdir(), 'ra3d-try-'));
  let b;
  try {
    await styleProfile(profile);
    b = await launch(EXE, profile, ['--headless']);
    return await b.chrome(`
      const until = async (what, done) => {
        for (let i = 0; i < 200 && !done(); i++) await new Promise((r) => setTimeout(r, 100));
        if (!done()) throw new Error(what);
      };
      const map = () => FirefoxViewHandler.tab;
      const key = () => document.querySelector('[id^="ext-keyset-id-ra3d"] > key');
      await until('The toolbar or the map did not start', () => document.documentElement.hasAttribute('ra3d') && map() && key());
      key().doCommand();
      await until('The hotkey does not open the map', () => map()?.selected);
      return Cc['@mozilla.org/xre/directory-provider;1'].getService(Ci.nsIXREDirProvider).getInstallHash();`);
  } finally {
    await b?.quit();
    await erase(profile).catch(() => {});
  }
}

// Our own chrome package. Firefox's browser package would be simpler, but websites can
// read that one, and any site could then tell ra3d apart from other browsers.
const PACKAGE = 'chrome/ra3d/content';
const PACKAGE_LINE = 'content ra3d ra3d/content/';
const LAST_SCRIPT = '<script src="chrome://browser/content/browser-main.js"></script>';

// LibreWolf's name inside its pages. Only looks, so a page that has changed is no error.
const looks = (version) => ({
  'browser/content/browser/aboutDialog.xhtml': (t) => t
    .replace('>LibreWolf</label>', `>ra3d ${version}</label>`)
    .replace('<label id="versionNumber"', '<label>Built on LibreWolf</label><label id="versionNumber"'),
  'browser/content/browser/aboutDialog.css': (t) => t
    .replace(/url\("data:.+?"\)/, 'url("chrome://branding/content/about-logo.svg")')
    .replaceAll('#00acff', '#ff3dbe')
    .concat(`
      #aboutDialog { --link-color: #25e6ff; background: #07060f; color: #f3f1ff; }
      #wordmark { background: linear-gradient(100deg, #25e6ff, #a06bff 50%, #ff3dbe) text; color: transparent; }
      `),
  // The new-tab page. Our name is shorter, and the two together should be in the middle.
  'browser/builtin-addons/newtab/data/css/activity-stream.css': (t) => t
    .replace(/\n\.logo-and-wordmark \.wordmark \{[^}]+\}/, (rule) => rule.replaceAll('200px', '112px')),
});

async function editInterface(version) {
  const restyle = looks(version);
  const [logo, wordmark] = await Promise.all([readFile('browser/icon.svg'), readFile('browser/wordmark.svg')]);
  const sizes = { 'about-logo.png': 192, 'about-logo@2x.png': 384, 'about-logo-private.png': 192, 'about-logo-private@2x.png': 384 };
  return (name, read) => {
    if (name === 'chrome/chrome.manifest') return Buffer.from(`${read().toString('utf8').trimEnd()}\n${PACKAGE_LINE}\n`);
    if (name === 'chrome/browser/content/browser/browser.xhtml') {
      const page = read().toString('utf8');
      if (!page.includes(LAST_SCRIPT)) throw new Error('This LibreWolf has a different browser.xhtml; LAST_SCRIPT needs an update.');
      return Buffer.from(page.replace(LAST_SCRIPT, `${LAST_SCRIPT}\n  <script src="chrome://ra3d/content/window.js"></script>`));
    }
    if (/branding\/brand\.(ftl|properties|dtd)$/.test(name)) {
      return Buffer.from(read().toString('utf8').replaceAll('LibreWolf', 'ra3d'));
    }
    const edit = restyle[name.replace(/^chrome\//, '')];
    if (edit) return Buffer.from(edit(read().toString('utf8')));
    const file = name.match(/^chrome\/browser\/content\/branding\/(.+)$/)?.[1];
    if (file === 'about-logo.svg') return logo;
    if (file === 'firefox-wordmark.svg') return wordmark;
    const size = sizes[file] ?? Number(file?.match(/^icon(\d+)\.png$/)?.[1]);
    return size ? png(size) : undefined;
  };
}

/** Puts our styles into a profile: one for the window, one for Firefox's own pages. */
export async function styleProfile(profile) {
  await mkdir(join(profile, 'chrome'), { recursive: true });
  for (const file of ['userChrome.css', 'userContent.css']) await copyFile(`chrome/${file}`, join(profile, 'chrome', file));
  // Firefox keeps compiled copies of its scripts and checks only its own version, so it would go
  // on running our old window script. They are beside the profile's twin under %LOCALAPPDATA%;
  // before version 0.3 they were in the profile itself.
  for (const place of [profile, profile.replace(APPDATA, LOCALAPPDATA)]) {
    await erase(join(place, 'startupCache'));
  }
}

/** The list in which the engine looks up the profile of the program that was started. */
async function listProfile(installHash) {
  const list = join(DATA, 'profiles.ini');
  if (existsSync(list)) return;
  await writeFile(list, [
    `[Install${installHash}]`, 'Default=profile', 'Locked=1', '',
    '[Profile0]', 'Name=ra3d', 'IsRelative=1', 'Path=profile', 'Default=1', '',
    '[General]', 'StartWithLastProfile=1', 'Version=2', '',
  ].join('\r\n'));
}

function tellWindows(...options) {
  const script = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'scripts/windows.ps1'];
  try {
    execFileSync('powershell', [...script, '-App', APP, '-Engine', ENGINE, ...options], { stdio: 'inherit' });
  } catch {
    console.log('ra3d itself is fine, but its entries in Windows could not be changed. The lines above say why.');
  }
}

async function install() {
  if (!existsSync(join(ENGINE, 'librewolf.exe'))) throw new Error(`LibreWolf not found in ${ENGINE}`);
  const { old, wasOpen } = await makeApp();
  if (RA3D_APP) {
    await styleProfile(PROFILE);
  } else {
    const hash = await tryOut().catch(async (error) => {
      if (existsSync(old)) {
        await move(APP, `${APP}.broken`, 'The new ra3d does not work. Please close it, so that the old one can come back.', 30);
        await move(old, APP);
        await erase(`${APP}.broken`);
      }
      throw new Error(`The new ra3d does not work, so the old one stays. ${error.message.split('\n')[0]}`);
    });
    await styleProfile(PROFILE); // only now, or the old one would get the new style
    await listProfile(hash);
    tellWindows('-Project', process.cwd(), ...(process.argv.includes('--shortcut') ? ['-Desktop'] : []));
    if (wasOpen) spawn(EXE, { detached: true, stdio: 'ignore' }).unref();
  }
  await erase(old);
  console.log(`ra3d is ready: ${EXE}`);
}

async function remove() {
  if (!existsSync(APP)) throw new Error(`There is no ra3d in ${APP}`);
  await erase(`${APP}.old`);
  await move(APP, `${APP}.old`, 'Please close ra3d now; this goes on by itself.');
  await erase(`${APP}.old`);
  tellWindows('-Remove');
  console.log(`ra3d is gone. Your pages and settings are still in ${DATA}; delete that folder too if you do not need them.`);
}

if (process.argv[1]?.endsWith('make-browser.mjs')) {
  await (process.argv.includes('--remove') ? remove() : install()).catch((error) => {
    console.error(`\n${error.message}`);
    process.exitCode = 1;
  });
}

// Assembles ra3d: a private copy of LibreWolf with our name, icon, settings,
// window script, window style and extension. LibreWolf's own folder is only ever read.
//
//   npm run browser                 build, then install or update ra3d
//   npm run browser -- --shortcut   also put a shortcut on the desktop
//   npm run remove                  uninstall it; your pages and settings stay
//
// With RA3D_APP and RA3D_PROFILE set it makes a second copy there, for experiments, and tells
// Windows nothing about it.
import { execFileSync } from 'node:child_process';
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
  await rm(staging, { recursive: true, force: true });
  await cp(ENGINE, staging, { recursive: true, filter: (src) => !LEAVE_OUT.test(src) });

  await writeFile(join(staging, 'ra3d.exe'), ownDataFolder(await readFile(join(staging, 'librewolf.exe'))));
  await rm(join(staging, 'librewolf.exe'));
  await writeFile(join(staging, 'ra3d.ico'), ico());
  await rcedit(join(staging, 'ra3d.exe'), {
    icon: join(staging, 'ra3d.ico'),
    'version-string': { ProductName: 'ra3d', FileDescription: 'ra3d', InternalName: 'ra3d', OriginalFilename: 'ra3d.exe' },
  });

  const omni = join(staging, 'browser', 'omni.ja');
  const added = { [WINDOW_SCRIPT]: await readFile('browser/window.js') };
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
  // Moving fails while ra3d is running, because Windows locks its files.
  const old = `${APP}.old`;
  await rm(old, { recursive: true, force: true });
  if (existsSync(APP)) {
    await rename(APP, old).catch(() => {
      throw new Error('ra3d is running. Close it, then run this again.');
    });
  }
  await rename(staging, APP);
  return old;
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
      const ready = () => document.documentElement.hasAttribute('ra3d') && FirefoxViewHandler.tab;
      for (let i = 0; i < 200 && !ready(); i++) await new Promise((r) => setTimeout(r, 100));
      if (!ready()) throw new Error('The toolbar or the map did not start');
      return Cc['@mozilla.org/xre/directory-provider;1'].getService(Ci.nsIXREDirProvider).getInstallHash();`);
  } finally {
    await b?.quit();
    await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }).catch(() => {});
  }
}

// Our own chrome package. Firefox's browser package would be simpler, but websites can
// read that one, and any site could then tell ra3d apart from other browsers.
const WINDOW_SCRIPT = 'chrome/ra3d/content/window.js';
const PACKAGE_LINE = 'content ra3d ra3d/content/';
const LAST_SCRIPT = '<script src="chrome://browser/content/browser-main.js"></script>';

// LibreWolf's name inside its pages. Only looks, so a page that has changed is no error.
const looks = (version) => ({
  'browser/content/browser/aboutDialog.xhtml': (t) => t
    .replace('>LibreWolf</label>', `>ra3d ${version}</label>`)
    .replace('<label id="versionNumber"', '<label>Built on LibreWolf</label><label id="versionNumber"'),
  'browser/content/browser/aboutDialog.css': (t) => t
    .replace(/url\("data:.+?"\)/, 'url("chrome://branding/content/about-logo.svg")')
    .replaceAll('#00acff', '#ffc83d'),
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

/** Puts the window style into a profile. */
export async function styleProfile(profile) {
  await mkdir(join(profile, 'chrome'), { recursive: true });
  await copyFile('chrome/userChrome.css', join(profile, 'chrome', 'userChrome.css'));
  // Firefox keeps compiled copies of its scripts and checks only its own version, so it would go
  // on running our old window script. They are beside the profile's twin under %LOCALAPPDATA%;
  // before version 0.3 they were in the profile itself.
  for (const place of [profile, profile.replace(APPDATA, LOCALAPPDATA)]) {
    await rm(join(place, 'startupCache'), { recursive: true, force: true });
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

const tellWindows = (...options) => execFileSync('powershell',
  ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'scripts/windows.ps1', '-App', APP, ...options], { stdio: 'inherit' });

async function install() {
  if (!existsSync(join(ENGINE, 'librewolf.exe'))) throw new Error(`LibreWolf not found in ${ENGINE}`);
  const old = await makeApp();
  await styleProfile(PROFILE);
  if (!RA3D_APP) {
    const hash = await tryOut().catch(async (error) => {
      if (existsSync(old)) {
        await rename(APP, `${APP}.broken`);
        await rename(old, APP);
        await rm(`${APP}.broken`, { recursive: true, force: true });
      }
      throw new Error(`The new ra3d does not start, so the old one stays: ${error.message}`);
    });
    await listProfile(hash);
    tellWindows(...(process.argv.includes('--shortcut') ? ['-Desktop'] : []));
  }
  await rm(old, { recursive: true, force: true });
  console.log(`ra3d is ready: ${EXE}`);
}

async function remove() {
  await rename(APP, `${APP}.old`).catch(() => {
    throw new Error('ra3d is running, or not installed.');
  });
  await rm(`${APP}.old`, { recursive: true, force: true });
  tellWindows('-Remove');
  console.log(`ra3d is gone. Your pages and settings are still in ${DATA}; delete that folder too if you do not need them.`);
}

if (process.argv[1]?.endsWith('make-browser.mjs')) await (process.argv.includes('--remove') ? remove() : install());

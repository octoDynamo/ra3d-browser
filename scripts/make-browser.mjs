// Assembles ra3d: a private copy of LibreWolf with our name, icon, settings,
// window script, window style and extension. LibreWolf's own folder is only ever read.
//
//   npm run browser              build, then install or update ra3d
//   npm run browser -- --shortcut   also put a shortcut on the desktop
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { cp, copyFile, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { rcedit } from 'rcedit';
import { ico, png } from './icon.mjs';
import { rewriteZip } from './zip.mjs';

export const ENGINE = process.env.RA3D_ENGINE ?? 'C:/Program Files/LibreWolf';
export const APP = process.env.RA3D_APP ?? join(process.env.LOCALAPPDATA, 'Programs', 'ra3d');
export const PROFILE = process.env.RA3D_PROFILE ?? join(process.env.APPDATA, 'ra3d', 'profile');
export const EXE = join(APP, 'ra3d.exe');

// LibreWolf's updater and uninstaller would act on LibreWolf, not on this copy.
const LEAVE_OUT = /[\\/](LibreWolf-WinUpdater\.exe|ScheduledTask-.*\.ps1|uninstall(\.exe)?|desktop-launcher)$/i;

async function makeApp() {
  const { version } = JSON.parse(await readFile('manifest.json', 'utf8'));
  const staging = `${APP}.new`;
  await rm(staging, { recursive: true, force: true });
  await cp(ENGINE, staging, { recursive: true, filter: (src) => !LEAVE_OUT.test(src) });

  await rename(join(staging, 'librewolf.exe'), join(staging, 'ra3d.exe'));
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
  await rm(old, { recursive: true, force: true });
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
  // Firefox keeps compiled copies of its scripts here and checks only its own version, so
  // it would go on running our old window script.
  await rm(join(profile, 'startupCache'), { recursive: true, force: true });
}

function makeShortcut() {
  const quote = (s) => `'${s.replaceAll("'", "''")}'`;
  execFileSync('powershell', ['-NoProfile', '-Command', `
    $shell = New-Object -ComObject WScript.Shell
    $link = $shell.CreateShortcut((Join-Path ([Environment]::GetFolderPath('Desktop')) 'ra3d.lnk'))
    $link.TargetPath = ${quote(EXE)}
    $link.Arguments = '-profile "' + ${quote(PROFILE)} + '"'
    $link.WorkingDirectory = ${quote(APP)}
    $link.IconLocation = ${quote(join(APP, 'ra3d.ico'))}
    $link.Save()`]);
}

if (process.argv[1]?.endsWith('make-browser.mjs')) {
  if (!existsSync(join(ENGINE, 'librewolf.exe'))) throw new Error(`LibreWolf not found in ${ENGINE}`);
  await makeApp();
  await styleProfile(PROFILE);
  if (process.argv.includes('--shortcut')) makeShortcut();
  console.log(`ra3d is ready: ${EXE}`);
}

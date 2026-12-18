// npm run update, or "Update ra3d" in the Start menu: gets the newest LibreWolf and builds ra3d
// from it. ra3d can stay open until the last step, which says when to close it.
import { spawnSync } from 'node:child_process';
import { APP, ENGINE, engineOf } from './make-browser.mjs';

const run = (command) => spawnSync(command, { stdio: 'inherit', shell: true }).status === 0;

console.log('Looking for a newer LibreWolf, the browser that ra3d is made of...\n');
run('winget upgrade --id LibreWolf.LibreWolf --exact --accept-source-agreements --accept-package-agreements');

const [newest, ours] = await Promise.all([engineOf(ENGINE), engineOf(APP)]);
if (!newest) {
  console.log('\nLibreWolf is not on this PC. Install it with: winget install LibreWolf.LibreWolf');
  process.exitCode = 1;
} else if (newest.build === ours?.build) {
  console.log(`\nra3d is already made of the LibreWolf on this PC, version ${newest.version}. There is nothing to do.`);
} else if (run('npm run browser')) {
  console.log(`\nDone: ra3d is now made of LibreWolf ${newest.version}.`);
} else {
  console.log('\nThat did not work, so the old ra3d stays as it was.');
  process.exitCode = 1;
}

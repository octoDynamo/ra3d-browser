import { readFile } from 'node:fs/promises';
import { expect, test } from 'vitest';
import { ownDataFolder } from '../scripts/make-browser.mjs';

const program = (...names) => Buffer.from(['MZ', ...names, 'end'].join('\0'));

test('the program gets its own data folder and nothing else changes', () => {
  expect(ownDataFolder(program('LibreWolf', 'librewolf', 'librewolf.exe')).toString())
    .toBe(program('LibreWolf', 'ra3d\0\0\0\0\0', 'librewolf.exe').toString());
});
test.each([
  ['has no such name', program('LibreWolf', 'librewolf.exe')],
  ['has it twice', program('librewolf', 'x', 'librewolf')],
])('a program that %s is refused', (_what, bytes) => expect(() => ownDataFolder(bytes)).toThrow('needs an update'));

test('"Make default" opens the settings at the name under which Windows knows ra3d', async () => {
  const button = await readFile('browser/window.js', 'utf8');
  const entries = await readFile('scripts/windows.ps1', 'utf8');
  const name = button.match(/registeredAppUser=([\w-]+)/)[1];
  expect(entries).toContain(`Set-ItemProperty -LiteralPath $registered -Name '${name}'`);
});

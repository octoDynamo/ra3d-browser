// A minimal client for Marionette, Firefox's built-in remote control.
// Wire format: "<byte length>:<json>", where json is [0, id, command, params].
import net from 'node:net';
import { spawn } from 'node:child_process';

const PORT = 2828;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const connect = () =>
  new Promise((resolve, reject) => {
    const socket = net.connect(PORT, '127.0.0.1', () => resolve(socket));
    socket.once('error', reject);
  });

export async function launch(exe, profile, args = []) {
  const child = spawn(exe, ['--marionette', '-no-remote', '-profile', profile, ...args],
    { stdio: 'ignore', env: { ...process.env, MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: '1' } });
  let socket;
  for (let i = 0; i < 120 && !socket; i++) socket = await connect().catch(() => sleep(500));
  if (!socket) throw new Error('The browser did not open its Marionette port');

  let buffer = Buffer.alloc(0);
  let lastId = 0;
  const waiting = new Map();
  socket.on('data', (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    for (;;) {
      const colon = buffer.indexOf(58);
      if (colon < 0) return;
      const end = colon + 1 + Number(buffer.subarray(0, colon));
      if (buffer.length < end) return;
      const message = JSON.parse(buffer.subarray(colon + 1, end));
      buffer = buffer.subarray(end);
      if (!Array.isArray(message)) continue; // the greeting
      const [, id, error, result] = message;
      const { resolve, reject } = waiting.get(id) ?? {};
      waiting.delete(id);
      if (error) reject?.(new Error(`${error.error}: ${error.message}`));
      else resolve?.(result);
    }
  });
  const drop = () => waiting.forEach(({ reject }) => reject(new Error('The browser closed the connection')));
  socket.on('close', drop);
  socket.on('error', drop);

  const send = (command, params = {}) =>
    new Promise((resolve, reject) => {
      if (socket.destroyed) return reject(new Error('The browser closed the connection'));
      const id = ++lastId;
      waiting.set(id, { resolve, reject });
      const body = Buffer.from(JSON.stringify([0, id, command, params]));
      socket.write(Buffer.concat([Buffer.from(`${body.length}:`), body]));
    });

  await send('WebDriver:NewSession', { capabilities: { alwaysMatch: { pageLoadStrategy: 'none' } } });
  await send('Marionette:SetContext', { value: 'chrome' });

  return {
    send,
    /** Runs a function body inside the browser's own window, with full privileges. */
    async chrome(script, ...args) {
      const wrapped = `const done = arguments[arguments.length - 1]; const args = [...arguments].slice(0, -1);
        (async () => { ${script}
        })().then((v) => done({ v }), (e) => done({ e: e + '\\n' + e.stack }));`;
      const { value } = await send('WebDriver:ExecuteAsyncScript', { script: wrapped, args, newSandbox: true });
      if (value.e) throw new Error(value.e);
      return value.v;
    },
    installAddon: (path, temporary = true) => send('Addon:Install', { path, temporary }),
    screenshot: async () =>
      Buffer.from((await send('WebDriver:TakeScreenshot', { full: false, hash: false })).value, 'base64'),
    /** Quits the way a person does, so the session is saved. */
    async quit() {
      const exited = new Promise((r) => child.once('exit', r));
      await send('Marionette:Quit', { flags: ['eAttemptQuit'] }).catch(() => {});
      await Promise.race([exited, sleep(20000)]);
      if (child.exitCode === null) child.kill();
    },
  };
}

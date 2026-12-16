# ra3d

A browser with no tab bar. Pages fill the window, and a hotkey zooms out to a map of every open page.

Built on [LibreWolf](https://librewolf.net). **[How it works](docs/HOW-IT-WORKS.md)** explains the code from start to finish.

## Keys

| Key | Does |
|---|---|
| `Ctrl+Shift+Space` | Page ↔ map |
| `Alt+K` (or `Ctrl+K` on the map) | Command palette: address, search, or `>close` |
| `Ctrl+L`, or touch the top edge | Address bar and window buttons |
| `Ctrl+W` | Close the page and show the map |
| `Esc` on the map | Back to the page |

On the map: drag empty space to pan, use the wheel to zoom, drag a card to move it, and double-click empty space to fit everything. Hover over a card to close it or to stop its site from being photographed.

## Install

Windows, with Node 22 or newer:

```
winget install LibreWolf.LibreWolf
npm install
npm run browser -- --shortcut
```

This creates ra3d in `%LOCALAPPDATA%\Programs\ra3d`, with its own profile and a desktop shortcut. uBlock Origin and HTTPS-Only mode are on by default, from LibreWolf.

## Update

ra3d does not update itself. Every couple of weeks, close it and run:

```
winget upgrade LibreWolf.LibreWolf
npm run browser
npm run e2e
```

## Develop

| Command | Does |
|---|---|
| `npm test` | Unit tests |
| `npm run lint` | Checks the built extension (`npm run build` first) |
| `npm run start` | Tries the extension in a temporary LibreWolf, without the window style |
| `npm run browser` | Rebuilds and reinstalls ra3d. Raise the version in `manifest.json` and `package.json` first |
| `npm run e2e` | Drives the installed ra3d with real keys, in a temporary profile |

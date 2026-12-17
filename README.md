# ra3d

A browser with no tab bar. Pages fill the window, and a hotkey zooms out to a map of every open page.

Built on [LibreWolf](https://librewolf.net). **[How it works](docs/HOW-IT-WORKS.md)** explains the code from start to finish.

## Keys

| Anywhere | Does |
|---|---|
| `Ctrl+Shift+Space` | Page ↔ map |
| `Alt+K` | Command palette: an address, a search, or `>close` |
| `Ctrl+L`, or rest the mouse on the top edge | Address bar and window buttons |
| `Ctrl+W` | Close the page and show the map |
| `Ctrl+Shift+T` | Bring the closed page back to its place |
| `Ctrl+Tab` | Go to the page you used before |

| On the map | Does |
|---|---|
| Click a card, or arrow keys and `Enter` | Open the page |
| `Esc` | Back to the page you came from |
| Type anything | Opens the palette with what you typed |
| `Ctrl+F` | Find a page by its title |
| `Delete` or middle click | Close the page |
| Drag a card | Move it. "Tidy up" puts all cards in order again |
| Drag empty space | Move the map (touchpad: two fingers) |
| Wheel, or `Ctrl` with `+` and `-` | Zoom (touchpad: pinch) |
| `Ctrl+0`, or double-click empty space | Show everything |

Hover over a card to close it, or to stop its site from being photographed. "Settings" has the full list of those sites, and how many pages stay in memory.

ra3d shows its animations even when "Animation effects" is off in Windows. To turn them off, set `ui.prefersReducedMotion` to 1 in `about:config`.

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
| `npm run start` | Tries the extension alone in a temporary LibreWolf, without the window style and script |
| `npm run browser` | Rebuilds and reinstalls ra3d. Raise the version in `manifest.json` and `package.json` first |
| `npm run e2e` | Uses the installed ra3d with keys and mouse, in a temporary profile |

[Section 12 of the guide](docs/HOW-IT-WORKS.md#12-testing) shows how to make a second copy for experiments.

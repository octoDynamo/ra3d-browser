# ra3d

A browser with no tab bar. Pages fill the window, and a hotkey zooms out to a glowing map of every open page.

Built on [LibreWolf](https://librewolf.net). **[How it works](docs/HOW-IT-WORKS.md)** explains the code from start to finish.

## Keys and mouse

| Anywhere | Does |
|---|---|
| `Ctrl+Shift+Space` | Page ↔ map |
| Draw two fingers together on the touchpad | Page → map, unless the site zooms by itself |
| `Alt+K` | Palette: the name of a page, an address, or a search |
| `Ctrl+L`, or rest the mouse on the top edge | Address bar, window buttons, and the button for the map |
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
| Drag empty space, and let go while moving | Move or throw the map (touchpad: two fingers) |
| Wheel, or `Ctrl` with `+` and `-` | Zoom (touchpad: pinch; spread far enough on a card to open it) |
| `Ctrl+0`, or double-click empty space | Show everything |

The palette looks through your open pages first, then pages you have been to, then the web. Open it and press `Enter` at once to go to the page before this one. `>close` closes the last page.

**What the light means:** a glowing card is awake, and a dark one loads again when you open it. White is the page you came from, and pages with the same colour were opened from each other.

Hover over a card to close it, or to stop its site from being photographed. "Settings" has the full list of those sites, and how many pages stay in memory.

ra3d shows its animations even when "Animation effects" is off in Windows. To turn them off, set `ui.prefersReducedMotion` to 1 in `about:config`.

## Install

Windows, with Node 22 or newer:

```
winget install LibreWolf.LibreWolf
npm install
npm run browser -- --shortcut
```

This puts ra3d into `%LOCALAPPDATA%\Programs\ra3d` and into the Start menu, with its own profile and a desktop shortcut. uBlock Origin and HTTPS-Only mode are on by default, from LibreWolf.

**As your default browser:** in the menu at the right end of the toolbar, open Settings > Home and startup and press "Make default". Windows then shows its page about ra3d, where you press "Set default".

**To remove it:** `npm run remove`. Your pages and settings stay in `%APPDATA%\ra3d` until you delete that folder.

## Update

ra3d does not update itself. After a month, a yellow "Update" appears on the map. Then press the Windows key, type **Update ra3d** and press `Enter`. You can go on browsing until it asks you to close ra3d, and it opens again with all your pages.

## Films and music

Netflix, Spotify and others need Widevine, a part made by Google that checks the copy protection. ra3d downloads it soon after the first start. The first time, each site asks "Allow this site to play DRM-controlled content?". Tick "Remember this decision" and choose "Allow".

## Develop

| Command | Does |
|---|---|
| `npm test` | Unit tests |
| `npm run lint` | Checks the built extension (`npm run build` first) |
| `npm run start` | Tries the extension alone in a temporary LibreWolf, without the window style and script |
| `npm run browser` | Rebuilds and reinstalls ra3d. Raise the version in `manifest.json` and `package.json` first |
| `npm run update` | The same as "Update ra3d" in the Start menu |
| `npm run e2e` | Uses the installed ra3d with keys and mouse, in a temporary profile. Add `-- --headless` to see no window |

[Section 16 of the guide](docs/HOW-IT-WORKS.md#16-testing) shows how to make a second copy for experiments.

// ra3d's part of the browser window itself. scripts/make-browser.mjs puts this file into
// omni.ja and a <script> tag for it into browser.xhtml, so it runs in every window with the
// rights of Firefox's own interface code. It does what an extension cannot:
//
//   toolbar()   slides the toolbar in from the top edge and moves the page down with it,
//               so that nothing on the page is ever covered
//   map()       gives the map tab the special place Firefox has for its "Firefox View" tab
//   hotkeys()   keeps ra3d's hotkeys away from the page
//   mouse()     leads to the map without a keyboard: a button, and a pinch on the touchpad
//   signs()     shows that a page is loading, or that one opened in the background
//   asDefault() makes the button "Make default" in the settings work
//   warmUp()    gets the graphics driver ready for the first zoom
//
// userChrome.css hides things only while the root element has the ra3d attribute. If
// toolbar() ever breaks after a LibreWolf update, the attribute goes away and the normal
// toolbar comes back, so the browser stays usable.
/* global gBrowser, gNavToolbox, gURLBar, gInitialPages, CustomizableUI, FirefoxViewHandler, ctrlTab, WebExtensionPolicy */
'use strict';

{
  const root = document.documentElement;
  const $ = (id) => document.getElementById(id);
  const ID = 'ra3d@ra3d.local'; // our extension

  // --- Toolbar ------------------------------------------------------------------

  const DWELL = 150; // ms the mouse rests on the edge first, so passing over it does nothing
  const LINGER = 500; // ms the toolbar stays after the mouse has left it
  const REACH = 10; // px below the toolbar that still count as being on it

  function toolbar() {
    const panels = new Set(); // open menus and panels that belong to the toolbar
    const others = new Set(); // and those of the page
    let menubar = false;
    let over = false; // the mouse is on the toolbar, or on the edge that calls it
    let ignored = false; // a click on the edge was meant for the page
    let pressed = false;
    let goal = false; // what the toolbar is, or is about to be
    let timer = 0;

    const shown = () => root.hasAttribute('ra3d-toolbar');
    const anyOpen = (popups) => [...popups].some((p) => p.state === 'open' || p.state === 'showing');
    const inUse = () => menubar || gNavToolbox.contains(document.activeElement) || anyOpen(panels);

    function go(show, delay) {
      if (show === goal && delay) return; // already so, or on its way
      goal = show;
      clearTimeout(timer);
      if (delay) timer = setTimeout(apply, delay);
      else apply();
    }
    function apply() {
      // Moving the page between press and release would break the click, and an open drop-down
      // list would stay behind.
      if (!goal && (pressed || anyOpen(others))) timer = setTimeout(apply, 100);
      else root.toggleAttribute('ra3d-toolbar', goal);
    }
    function update() {
      if (inUse()) go(true, 0);
      else go(over, over ? DWELL : LINGER);
    }

    const { MOZ_SOURCE_KEYBOARD, MOZ_SOURCE_UNKNOWN } = MouseEvent;
    function onMouse(event) {
      if (event.type === 'mouseout' && event.relatedTarget) return; // moved between elements
      // A button that was pressed without the mouse claims a click at 0, 0: on the edge.
      if ([MOZ_SOURCE_KEYBOARD, MOZ_SOURCE_UNKNOWN].includes(event.mozInputSource)) return;
      pressed = event.buttons !== 0;
      // Built-in pages run in this process with their own zoom, so compare screen positions.
      const source = event.view ?? window;
      const scale = source === window ? 1 : source.devicePixelRatio / devicePixelRatio;
      const y = event.screenY * scale - mozInnerScreenY;
      const leftWindow = event.type === 'mouseout';
      // Windows keeps the first pixels of a normal window for resizing; they count as leaving.
      const edge = root.getAttribute('sizemode') === 'normal' ? 10 : 2;

      over = shown() ? !leftWindow && y < height + REACH : y < edge;
      if (over && leftWindow) {
        // No event will say when the mouse goes away again, so look in and leave.
        over = false;
        if (!ignored && Services.focus.activeWindow === window) {
          go(true, DWELL);
          setTimeout(update, DWELL + 1500);
        }
        return;
      }
      if (over && pressed && !shown()) ignored = true;
      if (!over) ignored = false;
      over &&= !ignored && !root.hasAttribute('inDOMFullscreen');
      update();
    }
    for (const type of ['mousemove', 'mousedown', 'mouseup', 'mouseout']) addEventListener(type, onMouse, true);

    gNavToolbox.addEventListener('focusin', update);
    gNavToolbox.addEventListener('focusout', () => setTimeout(update));
    gNavToolbox.addEventListener('DOMMenuBarActive', () => ((menubar = true), update()));
    gNavToolbox.addEventListener('DOMMenuBarInactive', () => ((menubar = false), update()));

    // Firefox remembers for every page whether its address bar was in use, and goes back to it on
    // return: the toolbar would come out uncalled. An empty new tab asks for it, and gets it.
    gBrowser.tabContainer.addEventListener('TabSelect', ({ target }) => {
      if (gURLBar.focused && !gURLBar.getBrowserState(target.linkedBrowser).urlbarFocused) gURLBar.blur();
    });

    // Permission prompts, downloads and menus hang from a toolbar button, so it has to be
    // there before they open. An icon without an open panel is no reason to show anything.
    addEventListener('popupshowing', ({ composedTarget: popup }) => {
      if (popup.localName === 'tooltip') return;
      if (![popup, popup.anchorNode, popup.triggerNode].some((node) => gNavToolbox.contains(node))) {
        others.add(popup);
        return;
      }
      panels.add(popup);
      if (!shown()) {
        root.setAttribute('ra3d-instant', ''); // a panel is placed once, so no sliding now
        requestAnimationFrame(() => requestAnimationFrame(() => root.removeAttribute('ra3d-instant')));
      }
      update();
    }, true);
    addEventListener('popuphidden', ({ composedTarget: popup }) => {
      others.delete(popup);
      if (panels.delete(popup)) update();
    }, true);

    let height = 0;
    new ResizeObserver(([entry]) => {
      height = entry.borderBoxSize[0].blockSize;
      root.style.setProperty('--ra3d-toolbar', `${height}px`);
    }).observe(gNavToolbox);

    // Bars such as "this site tried to open a pop-up" live in the toolbar. Between the
    // toolbar and the page they can be seen, and take their own space while they exist.
    $('browser').before($('notifications-toolbar'));
  }

  // --- The map --------------------------------------------------------------------

  // Firefox gives one tab per window special treatment: it stays hidden from Ctrl+Tab even
  // while selected, typed addresses open beside it instead of replacing it, and it is not
  // saved with the session. That tab is FirefoxViewHandler.tab; ra3d puts the map there.
  function map() {
    let address; // remembered, because ra3d itself is gone for a moment while it is updated
    const mapUrl = () => (address ??= WebExtensionPolicy.getByID(ID)?.getURL('canvas.html'));
    let mapTab = null;
    let page = null; // the page shown last

    function adopt(tab) {
      if (mapTab || tab.closing) return;
      mapTab = tab;
      FirefoxViewHandler.tab = tab;
      if (!gInitialPages.includes(address)) gInitialPages.push(address); // the address bar stays empty on the map
      if (!tab.selected) gBrowser.hideTab(tab);
      mark();
    }
    const mark = () => root.toggleAttribute('ra3d-map', mapTab !== null && mapTab.selected);

    const { addTab } = gBrowser;
    gBrowser.addTab = function (url, ...rest) {
      const tab = addTab.call(this, url, ...rest);
      if (url && url === mapUrl()) adopt(tab); // before it has loaded: that can take a while
      return tab;
    };
    gBrowser.addTabsProgressListener({
      onLocationChange(browser, progress, _request, uri) {
        if (progress.isTopLevel && uri.spec === mapUrl()) adopt(gBrowser.getTabForBrowser(browser));
      },
    });
    gBrowser.tabContainer.addEventListener('TabSelect', ({ target, detail }) => {
      if (target !== mapTab) page = target;
      if (mapTab && detail.previousTab === mapTab) gBrowser.hideTab(mapTab);
      mark();
    });
    gBrowser.tabContainer.addEventListener('TabClose', ({ target }) => {
      if (target === page) page = null;
      if (target === mapTab) mapTab = FirefoxViewHandler.tab = null;
    });
    // Firefox leaves the map out when it saves the session, but counts it when it notes which
    // page is in front: after a restart that would be the page next to it. So the map stays at
    // the end of the row, behind every page that opens (once Firefox is done with opening it).
    gBrowser.tabContainer.addEventListener('TabOpen', () => setTimeout(() => {
      if (mapTab && !mapTab.closing) gBrowser.moveTabToEnd(mapTab);
    }));

    // Closing a page leads to the map...
    const { _findTabToBlurTo, removeTab, removeCurrentTab } = gBrowser;
    gBrowser._findTabToBlurTo = function (tab, exclude) {
      return mapTab && tab.selected && tab !== mapTab ? mapTab : _findTabToBlurTo.call(this, tab, exclude);
    };
    // ...also when it was the last one. Firefox does not count hidden tabs and would open a
    // blank page, so the map is an ordinary tab for as long as the closing takes. Except while
    // the page asks "Leave?": that can take minutes, and the map can be used meanwhile.
    let ordinary = false;
    function mapIsOrdinary(value, run) {
      const set = (now) => {
        ordinary = now;
        if (!mapTab) return;
        FirefoxViewHandler.tab = now ? null : mapTab;
        if (now) mapTab.removeAttribute('hidden');
        else mapTab.setAttribute('hidden', 'true');
        gBrowser.tabContainer._invalidateCachedVisibleTabs();
      };
      const before = ordinary;
      set(value);
      try {
        return run();
      } finally {
        set(before);
      }
    }
    gBrowser.removeTab = function (tab, options) {
      if (tab === mapTab) return removeTab.call(this, tab, options);
      return mapIsOrdinary(true, () => removeTab.call(this, tab, options));
    };
    const { prototype } = customElements.get('browser');
    const { permitUnload } = prototype; // asks, and returns when there is an answer
    prototype.permitUnload = function (...args) {
      return mapIsOrdinary(false, () => permitUnload.apply(this, args));
    };
    // Ctrl+W on the map has no page to close.
    gBrowser.removeCurrentTab = function (options) {
      if (this.selectedTab !== mapTab) removeCurrentTab.call(this, options);
    };

    // Ctrl+Shift+Tab asks for a list of all pages. That is what the map is.
    const { showAllTabs } = ctrlTab;
    ctrlTab.showAllTabs = function (...args) {
      if (!mapTab) return showAllTabs.apply(this, args);
      this.close();
      gBrowser.selectedTab = mapTab;
    };

    // The map is not in the saved session. Leave it first, so that the page you were on is
    // the one that comes back.
    const leaveMap = () => {
      if (mapTab?.selected && page) gBrowser.selectedTab = page;
    };
    addEventListener('SSWindowClosing', leaveMap);
    const onQuit = { observe: leaveMap };
    Services.obs.addObserver(onQuit, 'quit-application-requested');
    addEventListener('unload', () => Services.obs.removeObserver(onQuit, 'quit-application-requested'), { once: true });

    // Without its tab, ra3d makes a new map as soon as one is needed. Two things can leave a tab
    // that is dead: all extensions share one process, and it can crash...
    const drop = () => {
      leaveMap();
      if (mapTab) gBrowser.removeTab(mapTab);
    };
    addEventListener('oop-browser-crashed', ({ originalTarget }) => {
      if (mapTab && originalTarget === mapTab.linkedBrowser) setTimeout(drop); // once Firefox is done with it
    });
    // ...and an update stops the old ra3d. Firefox then closes its pages, but overlooks a map
    // that is still loading.
    const { apiManager } = ChromeUtils.importESModule('resource://gre/modules/ExtensionParent.sys.mjs').ExtensionParent;
    const onStop = (_event, { id }) => void (id === ID && drop());
    apiManager.on('shutdown', onStop);
    addEventListener('unload', () => apiManager.off('shutdown', onStop), { once: true });
  }

  // --- Hotkeys -----------------------------------------------------------------------

  const KEYS = 'ext-keyset-id-ra3d_ra3d_local'; // the element Firefox makes for an extension's hotkeys

  // A page normally sees every key first. It could keep ours for itself, or be too busy to pass
  // them on. And Ctrl+Shift+Space contains Space, which presses the button that was clicked
  // last: "Buy" would be pressed again. Reserved keys, like Ctrl+T, never reach the page.
  function hotkeys() {
    const keys = () => [...document.querySelectorAll(`#${KEYS} > key`)];
    const reserve = () => keys().forEach((key) => key.setAttribute('reserved', 'true'));
    new MutationObserver(reserve).observe(root, { childList: true }); // made anew when a hotkey is changed
    reserve();

    // That does not cover what Firefox itself shows: its settings, the print preview, question
    // boxes. There Space would open a list, or answer "Leave this page?" with "Leave". Those run
    // in this process, so here the key can be taken before they get it.
    const isFor = (key, { keyCode, ctrlKey, altKey, shiftKey }) => {
      const modifiers = key.getAttribute('modifiers') ?? '';
      return KeyEvent[`DOM_${key.getAttribute('keycode')}`] === keyCode &&
        ctrlKey === modifiers.includes('accel') &&
        altKey === modifiers.includes('alt') &&
        shiftKey === modifiers.includes('shift');
    };
    addEventListener('keydown', (event) => {
      if (event.defaultPrevented || event.composedTarget.isRemoteBrowser) return;
      const key = keys().find((k) => isFor(k, event));
      if (!key) return;
      event.preventDefault();
      event.stopPropagation();
      key.doCommand();
    }, { capture: true, mozSystemGroup: true }); // the group in which lists and buttons listen

    // Firefox starts extensions a moment after the window, and forgets a hotkey that is pressed
    // before that. So while ra3d cannot hear it, wake ra3d up and then press the key again.
    let again = false;
    addEventListener('command', async (event) => {
      const key = event.target;
      if (key.parentNode?.id !== KEYS || again) return;
      const { extension } = WebExtensionPolicy.getByID(ID);
      if (!['stopped', 'starting'].includes(extension.backgroundState)) return;
      event.stopPropagation();
      await extension.wakeupBackground();
      again = true;
      key.doCommand();
      again = false;
    }, true);
  }

  // --- To the map without a keyboard ----------------------------------------------------

  const BUTTON = 'ra3d_ra3d_local-browser-action'; // Firefox's name for the button of our extension

  function mouse() {
    // The button belongs at the left end of the toolbar, where the mouse finds it without
    // looking. Only once: whoever moves it or takes it away has a reason.
    const placed = 'ra3d.button.placed';
    if (!Services.prefs.getBoolPref(placed, false)) {
      CustomizableUI.addWidgetToArea(BUTTON, CustomizableUI.AREA_NAVBAR, 0);
      Services.prefs.setBoolPref(placed, true);
    }

    // A pinch and scrolling with Ctrl look the same to a page, but the second one means its size.
    let ctrl = false;
    for (const type of ['keydown', 'keyup']) {
      addEventListener(type, (event) => (ctrl = event.ctrlKey), { capture: true, mozSystemGroup: true });
    }
    addEventListener('deactivate', () => (ctrl = false));
    const { ExtensionParent } = ChromeUtils.importESModule('resource://gre/modules/ExtensionParent.sys.mjs');
    addEventListener('ra3d-pinch', () => {
      if (ctrl || gBrowser.selectedTab === FirefoxViewHandler.tab) return;
      const { extension } = WebExtensionPolicy.getByID(ID);
      ExtensionParent.apiManager.global.browserActionFor(extension)?.triggerAction(window);
    });
    ChromeUtils.importESModule('chrome://ra3d/content/pinch.sys.mjs').register();
  }

  // --- Signs of life ---------------------------------------------------------------

  // Without a tab bar nothing else says that a click worked.
  function signs() {
    const line = document.createElement('div');
    line.id = 'ra3d-loading';
    const toast = document.createElement('div');
    toast.id = 'ra3d-toast';
    toast.setAttribute('role', 'status');
    document.body.append(line, toast);

    let called = 0; // a timer, while a hotkey waits for its answer
    const busy = () => {
      const tab = gBrowser.selectedTab;
      root.toggleAttribute('ra3d-loading', tab.hasAttribute('busy') && tab !== FirefoxViewHandler.tab);
    };
    const answered = () => {
      clearTimeout(called);
      busy();
    };
    gBrowser.tabContainer.addEventListener('TabSelect', answered);
    // The map can be late when another extension keeps their common process busy.
    addEventListener('command', ({ target }) => {
      const ours = target.parentNode?.id === KEYS || target.closest('[data-extensionid]')?.dataset.extensionid === ID;
      if (!ours || gBrowser.selectedTab === FirefoxViewHandler.tab) return;
      clearTimeout(called);
      called = setTimeout(() => {
        root.toggleAttribute('ra3d-loading', true);
        called = setTimeout(answered, 5000);
      }, 150);
    }, true);
    gBrowser.tabContainer.addEventListener('TabAttrModified', ({ target, detail }) => {
      if (target.selected && detail.changed.includes('busy')) busy();
    });

    let timer = 0;
    gBrowser.tabContainer.addEventListener('TabOpen', ({ target: tab }) => {
      // Wait a moment: many pages open in the background and come forward at once. On the map
      // the new card says it.
      setTimeout(() => {
        const quiet = tab.closing || tab.selected || tab.hidden || tab.hasAttribute('pending') ||
          gBrowser.selectedTab === FirefoxViewHandler.tab;
        if (quiet || Services.focus.activeWindow !== window) return;
        toast.textContent = 'Opened in the background';
        toast.toggleAttribute('shown', true);
        clearTimeout(timer);
        timer = setTimeout(() => toast.removeAttribute('shown'), 1800);
      }, 250);
    });
  }

  // --- The default browser --------------------------------------------------------------

  // Firefox looks for entries in Windows that only its own installer makes. Without them its
  // button "Make default" does nothing, and it would never notice that ra3d has been chosen. Only
  // the person can choose, so the button opens the settings of Windows at the page about ra3d.
  function asDefault() {
    const { ShellService } = ChromeUtils.importESModule('moz-src:///browser/components/shell/ShellService.sys.mjs');
    const programs = Cc['@mozilla.org/uriloader/external-protocol-service;1'].getService(Ci.nsIExternalProtocolService);
    ShellService.isDefaultBrowser = () => programs.isCurrentAppOSDefaultForProtocol('https');
    ShellService.setDefaultBrowser = async () => {
      const settings = programs.getProtocolHandlerInfo('ms-settings');
      settings.preferredAction = Ci.nsIHandlerInfo.useSystemDefault;
      settings.launchWithURI(Services.io.newURI('ms-settings:defaultapps?registeredAppUser=ra3d'), null);
    };
  }

  // --- Warming up --------------------------------------------------------------------

  // The graphics driver compiles each kind of drawing when it is first used. For the map that
  // would be during the first zoom, which then freezes for a quarter of a second. So shortly
  // after the start, the same ingredients are drawn in a corner of 4 by 4 pixels: the grid of the
  // ground, a line, and cards with a glow, two round boxes in each other, a picture and words.
  // The cards are small, large and zooming, each on a solid and on a see-through ground. Firefox
  // draws the text of every one of these in a different way.
  function warmUp() {
    const add = (parent, tag, name = '') => {
      const el = document.createElement(tag);
      el.className = name;
      parent.append(el);
      return el;
    };
    const box = document.createElement('div');
    box.id = 'ra3d-warmup';
    for (const ground of ['solid', 'see-through']) {
      const group = add(box, 'div', ground);
      add(group, 'div', 'grid');
      const line = add(group, 'canvas').getContext('2d');
      line.strokeStyle = '#25e6ff';
      line.bezierCurveTo(0, 0, 9, 2, 20, 20);
      line.stroke();
      for (const size of ['small', 'large', 'zooming']) {
        const face = add(add(group, 'p', size), 'span');
        add(face, 'img').src = 'chrome://branding/content/icon32.png';
        face.append('ra3d');
      }
    }
    requestIdleCallback(() => {
      const before = window.windowUtils.lastTransactionId;
      document.body.append(box);
      // Drawing it takes as long as the driver needs. Taken away too early, it would be for nothing.
      addEventListener('MozAfterPaint', function drawn({ transactionId }) {
        if (transactionId <= before) return;
        removeEventListener('MozAfterPaint', drawn);
        setTimeout(() => box.remove(), 600);
      });
    }, { timeout: 3000 });
  }

  // ------------------------------------------------------------------------------------

  // Windows that a site opened as a small pop-up keep their own plain toolbar.
  if (window.toolbar.visible) {
    root.setAttribute('ra3d', ''); // before the first paint, or the toolbar would flash
    addEventListener('load', () => {
      for (const part of [toolbar, map, hotkeys, mouse, signs, asDefault, warmUp]) {
        if ([map, mouse].includes(part) && root.hasAttribute('privatebrowsingmode')) continue; // no map there
        try {
          part();
        } catch (error) {
          console.error(`ra3d: ${part.name}() failed`, error);
          if (part === toolbar) root.removeAttribute('ra3d');
        }
      }
    }, { once: true });
  }
}

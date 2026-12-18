// Two fingers drawn together on the touchpad lead from a page to the map.
//
// Only the process that shows a page can know whether the page used the movement itself, as a
// street map does. So Firefox runs one half of this file there (the "child"). When a movement
// is ours, it tells the half in the browser's own process (the "parent"), and that one tells
// the window, where browser/window.js listens.

const NAME = 'Ra3dPinch';
const GESTURE = 250; // ms without an event end a movement of the fingers
const ENOUGH = 25; // how far they have to come together, in the numbers that Firefox gives

let registered = false;

/** Called by every window; the first call counts for all. */
export function register() {
  if (registered) return;
  registered = true;
  const esModuleURI = 'chrome://ra3d/content/pinch.sys.mjs';
  ChromeUtils.registerWindowActor(NAME, {
    parent: { esModuleURI },
    // In the system group we hear an event after the page has, and passive means that scrolling
    // never waits for us.
    child: { esModuleURI, events: { wheel: { mozSystemGroup: true, passive: true } } },
    messageManagerGroups: ['browsers'],
    allFrames: true,
    // Firefox asks whoever writes this to think about a website that has taken over its process
    // and sends what it likes. Here that can do no harm: the message holds nothing, and all it
    // does is open the map.
    safeForUntrustedWebProcess: true,
  });
}

/** How much the page is magnified. A frame from another site cannot see that; it says 1. */
function magnified(window) {
  try {
    return window.top.visualViewport.scale;
  } catch {
    return 1;
  }
}

export class Ra3dPinchChild extends JSWindowActorChild {
  #last = -Infinity;
  #way = 0;
  #ours = false;

  handleEvent(event) {
    // A pinch arrives as a wheel with Ctrl that counts in pixels. A mouse wheel counts in lines.
    // Events that a script made up do not count.
    if (!event.isTrusted || !event.ctrlKey || event.deltaMode !== event.DOM_DELTA_PIXEL) return;
    if (event.timeStamp - this.#last > GESTURE) {
      this.#way = 0;
      this.#ours = magnified(this.contentWindow) === 1; // or it only makes the page small again
    }
    this.#last = event.timeStamp;
    if (event.defaultPrevented) this.#ours = false; // the page used it
    this.#way += event.deltaY;
    if (!this.#ours || this.#way < ENOUGH) return;
    this.#ours = false; // once for every movement
    this.sendAsyncMessage('pinch');
  }
}

export class Ra3dPinchParent extends JSWindowActorParent {
  receiveMessage() {
    const { topChromeWindow: window, top } = this.browsingContext ?? {};
    if (!window || top.embedderElement !== window.gBrowser?.selectedBrowser) return;
    window.dispatchEvent(new window.CustomEvent('ra3d-pinch'));
  }
}

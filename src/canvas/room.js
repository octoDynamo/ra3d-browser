// How large the map is on the screen.
//
// A hidden page is not told when the window gets another size: its innerWidth stays the old one
// until it is shown. But the first picture of a zoom has to be ready before that. So the message
// that starts a zoom brings the size of the page it starts from.

export const room = { width: globalThis.innerWidth, height: globalThis.innerHeight };

const same = (a, b) => Math.abs(a - b) < 1; // tabs are measured in whole pixels, windows are not

/** @returns {boolean} whether that is news */
export function setRoom(width, height) {
  if (!(width > 0 && height > 0) || (same(width, room.width) && same(height, room.height))) return false;
  Object.assign(room, { width, height });
  return true;
}

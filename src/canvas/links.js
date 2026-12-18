// The lines from every page to the pages that were opened from it, as glowing curves.
//
// They are drawn into one picture that lies on the map, under the cards. Moving a finished
// picture costs next to nothing, but drawing it takes some milliseconds. So it shows more than
// the window does, and is drawn again only when a line changes or the view leaves the picture.
import { CARD_H, CARD_W } from '../shared/types.js';
import { room } from './room.js';

const MARGIN = 0.2; // how much more it shows on every side, as a share of the window
const BLUR = 1.5; // stretched by more than this, it would look blurred
const GLOW = [[13, 0.1], [6.5, 0.22], [2.4, 1]]; // px wide and how strong, from the outside in

/** Where a line leaves one card and reaches the other: side to side, or top to bottom. */
export function ends(from, to) {
  const sideways = Math.abs(to.x - from.x) >= CARD_W;
  const middle = ({ x, y }) => ({ x: x + CARD_W / 2, y: y + CARD_H / 2 });
  const [a, b] = [middle(from), middle(to)];
  const out = sideways ? { x: (Math.sign(b.x - a.x) * CARD_W) / 2, y: 0 } : { x: 0, y: (Math.sign(b.y - a.y) * CARD_H) / 2 };
  return { sideways, a: { x: a.x + out.x, y: a.y + out.y }, b: { x: b.x - out.x, y: b.y - out.y } };
}

/** An S that leaves both cards at a right angle. */
function addCurve(path, { sideways, a, b }) {
  const [mx, my] = [(a.x + b.x) / 2, (a.y + b.y) / 2];
  path.moveTo(a.x, a.y);
  if (sideways) path.bezierCurveTo(mx, a.y, mx, b.y, b.x, b.y);
  else path.bezierCurveTo(a.x, my, b.x, my, b.x, b.y);
}

/** The part of the map that a view shows, with a share of the window added on every side. */
const areaOf = ({ x, y, scale }, margin = 0) => ({
  left: (-margin * room.width - x) / scale,
  top: (-margin * room.height - y) / scale,
  right: ((1 + margin) * room.width - x) / scale,
  bottom: ((1 + margin) * room.height - y) / scale,
});

/** @param {string[]} colors one for every tube, see canvas.css */
export function createLinks(canvas, colors) {
  const pen = canvas.getContext('2d');
  let drawn = null; // the part of the map in the picture, and the zoom it was made for

  return {
    /** Is the picture good enough for this view? */
    shows(view, blur = BLUR) {
      if (!drawn) return false;
      const { left, top, right, bottom } = areaOf(view);
      const stretch = view.scale / drawn.scale;
      return left >= drawn.left && top >= drawn.top && right <= drawn.right && bottom <= drawn.bottom &&
        stretch <= blur && stretch >= 1 / blur;
    },
    /** @param {{from: {x, y}, to: {x, y}, tube: number}[]} lines */
    draw(view, lines) {
      const { scale } = view;
      drawn = { ...areaOf(view, MARGIN), scale };
      const [width, height] = [room.width, room.height].map((n) => Math.ceil(n * (1 + 2 * MARGIN)));
      if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height });
      pen.setTransform(1, 0, 0, 1, 0, 0);
      pen.clearRect(0, 0, width, height);
      pen.setTransform(scale, 0, 0, scale, -drawn.left * scale, -drawn.top * scale);
      canvas.style.transform = `translate(${drawn.left}px, ${drawn.top}px) scale(${1 / scale})`;

      const paths = colors.map(() => new Path2D());
      for (const { from, to, tube } of lines) {
        const line = ends(from, to);
        const { a, b } = line;
        const seen = Math.max(a.x, b.x) >= drawn.left && Math.min(a.x, b.x) <= drawn.right &&
          Math.max(a.y, b.y) >= drawn.top && Math.min(a.y, b.y) <= drawn.bottom;
        if (seen) addCurve(paths[tube % paths.length], line);
      }
      paths.forEach((path, i) => {
        pen.strokeStyle = colors[i];
        for (const [wide, strong] of GLOW) {
          pen.lineWidth = Math.max(wide, (wide * 0.5) / scale); // from far away it must not vanish
          pen.globalAlpha = strong;
          pen.stroke(path);
        }
      });
    },
  };
}

// Mouse input: drag empty space to pan, wheel to zoom, drag a card to move it.
import { zoomAt } from './viewport.js';
import { nodeFor, place } from './render.js';

const CLICK_SLOP = 4; // px of hand shake that still counts as a click

export function setupPointer(stage, { getView, setView, onCardClick, onCardMove }) {
  stage.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.target.closest('button')) return;
    const cardEl = e.target.closest('.card');
    const start = { x: e.clientX, y: e.clientY, view: getView() };
    const node = cardEl && nodeFor(cardEl.dataset.cardId);
    const origin = node && { x: node.card.x, y: node.card.y };
    let pos = origin;
    let moved = false;
    stage.setPointerCapture(e.pointerId);

    const move = (ev) => {
      const dx = ev.clientX - start.x;
      const dy = ev.clientY - start.y;
      if (!moved && Math.hypot(dx, dy) < CLICK_SLOP) return;
      moved = true;
      if (node) {
        node.el.classList.add('dragging');
        pos = { x: origin.x + dx / start.view.scale, y: origin.y + dy / start.view.scale };
        place(node.el, pos.x, pos.y);
      } else {
        stage.classList.add('panning');
        setView({ ...start.view, x: start.view.x + dx, y: start.view.y + dy });
      }
    };
    const end = (ev) => {
      stage.removeEventListener('pointermove', move);
      stage.removeEventListener('pointerup', end);
      stage.removeEventListener('pointercancel', end);
      stage.classList.remove('panning');
      node?.el.classList.remove('dragging');
      if (!node) return;
      if (ev.type === 'pointercancel') place(node.el, origin.x, origin.y);
      else if (moved) onCardMove(node.card.cardId, pos.x, pos.y);
      else onCardClick(node.card.cardId);
    };
    stage.addEventListener('pointermove', move);
    stage.addEventListener('pointerup', end);
    stage.addEventListener('pointercancel', end);
  });

  stage.addEventListener('wheel', (e) => {
    e.preventDefault();
    const pixels = e.deltaMode === WheelEvent.DOM_DELTA_LINE ? e.deltaY * 33 : e.deltaY;
    setView(zoomAt(getView(), e.clientX, e.clientY, Math.exp(-pixels * 0.0015)));
  }, { passive: false });
}

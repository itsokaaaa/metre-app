import { initLibrary, openLibrary, closeLibrary } from './modules/library.js';
import { initCanvas } from './modules/canvas.js';
import { initViewport } from './modules/viewport.js';
import { initExport } from './modules/export.js';
import { initInspector } from './modules/inspector.js';

// Fires fn on touch OR click without double-firing
function onTap(el, fn) {
  let didTouch = false;
  el.addEventListener('touchend', (e) => {
    didTouch = true;
    e.preventDefault();
    fn(e);
  }, { passive: false });
  el.addEventListener('click', (e) => {
    if (didTouch) { didTouch = false; return; }
    fn(e);
  });
}

// ── Global state (extended by Parts 3–7) ──────────────────────
export const state = {
  rooms: [],
  selectedRoomId: null,
  pendingConnector: null,
  zoom: 1,
  pan: { x: 0, y: 0 },
};

// ── Init ───────────────────────────────────────────────────────
initLibrary();
initCanvas(state);
initViewport(state);
initExport(state);
initInspector(state);

// ── Controls ───────────────────────────────────────────────────
onTap(document.getElementById('btn-open-library'),  openLibrary);
onTap(document.getElementById('btn-close-library'), closeLibrary);
onTap(document.getElementById('fab-add'),           openLibrary);
onTap(document.getElementById('library-overlay'),   closeLibrary);

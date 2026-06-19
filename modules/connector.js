import { getPolygonPoints } from './shape.js';
import { openLibrary } from './library.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const CONN_R = 13; // tap-target radius (px)

let _state;

function onTap(el, fn) {
  let didTouch = false;
  el.addEventListener('touchend', (e) => {
    didTouch = true; e.preventDefault(); fn(e);
  }, { passive: false });
  el.addEventListener('click', (e) => {
    if (didTouch) { didTouch = false; return; } fn(e);
  });
}

// For each polygon edge (CW winding in screen-space), compute:
//   midpoint (mx, my) and outward cardinal direction (dir)
// Outward normal for screen-space CW winding: n = (dy, -dx)
export function edgeConnectors(room) {
  const pts = getPolygonPoints(room.shape, room.x, room.y, room.w, room.h, room.polygon ?? null);
  const n = pts.length;

  return pts.map(([x1, y1], i) => {
    const [x2, y2] = pts[(i + 1) % n];
    const dx = x2 - x1, dy = y2 - y1;
    const nx = dy, ny = -dx; // outward normal
    const dir = Math.abs(nx) > Math.abs(ny)
      ? (nx > 0 ? 'right' : 'left')
      : (ny < 0 ? 'top'   : 'bottom');
    return { id: `e${i}`, mx: (x1 + x2) / 2, my: (y1 + y2) / 2, dir };
  });
}

// Remove all connector SVG elements belonging to a room
export function removeConnectors(roomId) {
  document.querySelectorAll(`.connector[data-room-id="${roomId}"]`)
    .forEach(el => el.remove());
}

// Clear the orange highlight from whatever connector is currently pending
export function clearPendingHighlight() {
  document.querySelectorAll('.connector.pending').forEach(el => {
    el.classList.remove('pending');
    const circle = el.querySelector('circle');
    const text   = el.querySelector('text');
    if (circle) { circle.setAttribute('fill', '#fff'); circle.setAttribute('stroke', '#4a5568'); }
    if (text)   { text.setAttribute('fill', '#2d6cdf'); }
  });
}

// Wipe connector state (call before cycling shape)
export function resetConnectors(room) {
  room.connectors = {};
}

// Returns true if the edge midpoint (mx, my) lies on the bounding box of the room.
// Inner notch edges of L-shapes do NOT touch the bounding box → filtered out.
function isOuterEdge(mx, my, room) {
  const EPS = 0.5;
  return (
    Math.abs(mx - room.x)              < EPS ||
    Math.abs(mx - (room.x + room.w))   < EPS ||
    Math.abs(my - room.y)              < EPS ||
    Math.abs(my - (room.y + room.h))   < EPS
  );
}

// Draw "+" handles on OUTER edges only (edges on the bounding-box boundary).
// Inner notch edges of L-shapes are skipped — they create confusing offset placements.
// Custom (fused) rooms have no connectors: they're final shapes, freely positioned.
export function renderConnectors(room) {
  removeConnectors(room.id);
  if (room.shape === 'custom') return;
  const layer    = document.getElementById('connectors-layer');
  const allEdges = edgeConnectors(room);
  // Keep only edges whose midpoint touches the bounding box
  const edges    = allEdges.filter(({ mx, my }) => isOuterEdge(mx, my, room));

  // Prune connector entries that are no longer outer edges (e.g. after shape change)
  const outerIds = new Set(edges.map(e => e.id));
  Object.keys(room.connectors).forEach(id => {
    if (!outerIds.has(id)) delete room.connectors[id];
  });

  // Init/update connector state — preserve linkedTo; always refresh dir/mx/my
  edges.forEach(({ id, dir, mx, my }) => {
    if (!room.connectors[id]) {
      room.connectors[id] = { dir, linkedTo: null };
    }
    room.connectors[id].dir = dir;
    room.connectors[id].mx  = mx;
    room.connectors[id].my  = my;
  });

  edges.forEach(({ id, mx, my, dir }) => {
    if (room.connectors[id]?.linkedTo) return; // occupied — hide "+"

    const g = document.createElementNS(SVG_NS, 'g');
    g.setAttribute('class', 'connector');
    g.setAttribute('data-room-id', room.id);
    g.setAttribute('data-connector-id', id);
    g.setAttribute('data-dir', dir);
    g.style.cursor = 'pointer';

    const circle = document.createElementNS(SVG_NS, 'circle');
    circle.setAttribute('cx', mx);
    circle.setAttribute('cy', my);
    circle.setAttribute('r', CONN_R);
    circle.setAttribute('fill', '#fff');
    circle.setAttribute('stroke', '#4a5568');
    circle.setAttribute('stroke-width', '2');

    const plus = document.createElementNS(SVG_NS, 'text');
    plus.setAttribute('x', mx);
    plus.setAttribute('y', my);
    plus.setAttribute('text-anchor', 'middle');
    plus.setAttribute('dominant-baseline', 'middle');
    plus.setAttribute('font-size', '18');
    plus.setAttribute('font-weight', '700');
    plus.setAttribute('fill', '#2d6cdf');
    plus.setAttribute('pointer-events', 'none');
    plus.setAttribute('font-family', 'sans-serif');
    plus.textContent = '+';

    g.appendChild(circle);
    g.appendChild(plus);

    // Prevent background pan from starting when touching a connector
    g.addEventListener('pointerdown', (e) => { e.stopPropagation(); e.preventDefault(); });

    onTap(g, (e) => {
      e.stopPropagation(); // don't bubble to room polygon (would cycle shape)

      clearPendingHighlight();
      _state.pendingConnector = { roomId: room.id, connectorId: id, dir };

      // Highlight this connector orange
      g.classList.add('pending');
      circle.setAttribute('fill', '#fff7ed');
      circle.setAttribute('stroke', '#f97316');
      plus.setAttribute('fill', '#f97316');

      openLibrary();
    });

    layer.appendChild(g);
  });
}

// Cancel pending connector if library is dismissed without a room selection
// (library-closed fires from closeLibrary() in library.js)
function handleLibraryClosed() {
  if (!_state?.pendingConnector) return;
  // Part 4 clears pendingConnector synchronously inside room-selected,
  // so by the time library-closed fires it's already null in the connected case.
  // Here we only clear it when the user cancelled (no room was selected).
  clearPendingHighlight();
  _state.pendingConnector = null;
}

// Mark a connector as occupied and remove its "+" SVG element.
// Called by canvas.js after creating a connected room.
export function linkConnector(room, connId, linkedToId) {
  const conn = room.connectors[connId];
  if (!conn) return;
  conn.linkedTo = linkedToId;
  const el = document.querySelector(
    `.connector[data-room-id="${room.id}"][data-connector-id="${connId}"]`
  );
  if (el) el.remove();
}

export function initConnector(state) {
  _state = state;
  document.addEventListener('library-closed', handleLibraryClosed);
}

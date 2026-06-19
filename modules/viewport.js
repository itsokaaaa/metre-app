let _state;

function applyTransform() {
  const { zoom, pan } = _state;
  document.getElementById('viewport')
    .setAttribute('transform', `translate(${pan.x},${pan.y}) scale(${zoom})`);
}

function clampZoom(z) { return Math.min(4, Math.max(0.15, z)); }

// Zoom around a screen-space point (cx, cy in page coords)
function zoomAround(factor, cx, cy) {
  const svg = document.getElementById('plan-svg');
  const r   = svg.getBoundingClientRect();
  const px  = cx - r.left, py = cy - r.top;
  const oldZ = _state.zoom, newZ = clampZoom(oldZ * factor);
  // Keep the SVG point under (px, py) fixed: newPan = ptr - (ptr - pan) * (newZ/oldZ)
  _state.pan.x = px - (px - _state.pan.x) * (newZ / oldZ);
  _state.pan.y = py - (py - _state.pan.y) * (newZ / oldZ);
  _state.zoom  = newZ;
  applyTransform();
}

export function initViewport(state) {
  _state = state;
  applyTransform();

  const svg = document.getElementById('plan-svg');

  // ── Mouse-wheel zoom ──────────────────────────────────────────
  svg.addEventListener('wheel', (e) => {
    e.preventDefault();
    zoomAround(e.deltaY < 0 ? 1.12 : 0.88, e.clientX, e.clientY);
  }, { passive: false });

  // ── Pointer pan + pinch-zoom (background only) ────────────────
  // Rooms/connectors call stopPropagation on pointerdown, so only
  // background taps reach this handler.
  const ptrs   = {};  // pointerId → {x, y}
  let panBase  = null; // anchor for single-finger pan

  svg.addEventListener('pointerdown', (e) => {
    const tgt = e.target;
    if (tgt.closest('.room-group') || tgt.closest('.connector') || tgt.closest('.room-delete')) return;
    e.preventDefault();
    svg.setPointerCapture(e.pointerId);
    ptrs[e.pointerId] = { x: e.clientX, y: e.clientY };
    if (Object.keys(ptrs).length === 1) {
      panBase = { sx: e.clientX, sy: e.clientY, px: _state.pan.x, py: _state.pan.y };
    } else {
      panBase = null; // pinch mode, no single-finger pan
    }
  });

  svg.addEventListener('pointermove', (e) => {
    if (!(e.pointerId in ptrs)) return;
    const ids = Object.keys(ptrs);

    if (ids.length === 1 && panBase) {
      _state.pan.x = panBase.px + (e.clientX - panBase.sx);
      _state.pan.y = panBase.py + (e.clientY - panBase.sy);
      applyTransform();
      ptrs[e.pointerId] = { x: e.clientX, y: e.clientY };

    } else if (ids.length === 2) {
      const otherId = ids.find(id => +id !== e.pointerId);
      const other   = ptrs[otherId];
      const prev    = ptrs[e.pointerId];
      const prevDist = Math.hypot(prev.x - other.x, prev.y - other.y);
      ptrs[e.pointerId] = { x: e.clientX, y: e.clientY };
      const newDist = Math.hypot(e.clientX - other.x, e.clientY - other.y);
      if (prevDist > 0) {
        zoomAround(
          newDist / prevDist,
          (e.clientX + other.x) / 2,
          (e.clientY + other.y) / 2,
        );
      }
    }
  });

  function onPtrEnd(e) {
    delete ptrs[e.pointerId];
    panBase = null;
    const ids = Object.keys(ptrs);
    if (ids.length === 1) {
      // Remaining finger restarts single-finger pan from current state
      const p = ptrs[ids[0]];
      panBase = { sx: p.x, sy: p.y, px: _state.pan.x, py: _state.pan.y };
    }
  }
  svg.addEventListener('pointerup',     onPtrEnd);
  svg.addEventListener('pointercancel', onPtrEnd);
}

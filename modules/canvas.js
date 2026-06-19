import { getPolygonPoints, nextShape, labelAnchor, SHAPE_DEFAULTS } from './shape.js';
import {
  renderConnectors,
  removeConnectors,
  resetConnectors,
  initConnector,
  clearPendingHighlight,
  linkConnector,
  edgeConnectors,
} from './connector.js';
import { fuseRooms } from './fusion.js';

const SVG_NS   = 'http://www.w3.org/2000/svg';
const OPPOSITE = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' };
const SNAP_DIST = 38;

let _state;

// ── Fusion mode ────────────────────────────────────────────────
let _fusionSource = null;
let _fusionBanner = null;

export function startFusionMode(room) {
  _fusionSource = room;
  if (!_fusionBanner) {
    _fusionBanner = document.createElement('div');
    _fusionBanner.className = 'fusion-banner';
    document.getElementById('canvas-area').appendChild(_fusionBanner);
  }
  _fusionBanner.innerHTML = '';
  const msg = document.createElement('span');
  msg.textContent = `Toucher une pièce à fusionner avec ${room.label}`;
  const cancelBtn = document.createElement('button');
  cancelBtn.textContent = 'Annuler';
  cancelBtn.addEventListener('click', cancelFusionMode);
  _fusionBanner.appendChild(msg);
  _fusionBanner.appendChild(cancelBtn);
  _fusionBanner.style.display = 'flex';
}

export function cancelFusionMode() {
  _fusionSource = null;
  if (_fusionBanner) _fusionBanner.style.display = 'none';
}

// ── Helpers ────────────────────────────────────────────────────

function svgCenter() {
  const r = document.getElementById('plan-svg').getBoundingClientRect();
  return { cx: r.width / 2, cy: r.height / 2 };
}

function svgText(x, y, content, opts = {}) {
  const el = document.createElementNS(SVG_NS, 'text');
  el.setAttribute('x', x);
  el.setAttribute('y', y);
  el.setAttribute('text-anchor', 'middle');
  el.setAttribute('dy', '0.35em');
  el.setAttribute('pointer-events', 'none');
  if (opts.fontSize)   el.setAttribute('font-size',   opts.fontSize);
  if (opts.fontWeight) el.setAttribute('font-weight', opts.fontWeight);
  if (opts.fill)       el.setAttribute('fill',        opts.fill);
  if (opts.fontFamily) el.setAttribute('font-family', opts.fontFamily);
  el.textContent = content;
  return el;
}

function totalOpeningArea(room) {
  return Object.values(room.inspect?.walls ?? {}).reduce((s, wall) =>
    s + (wall.openings ?? []).reduce((ss, op) => ss + (op.count ?? 1) * (parseFloat(op.surface) || 0), 0)
  , 0);
}

function deleteBtnPos(room) {
  if (room.shape === 'L270')
    return { bx: room.x + 10,          by: room.y + 10 };
  return   { bx: room.x + room.w - 10, by: room.y + 10 };
}

// Position new room so its face is flush against src's connector edge.
function snapPosition(srcRoom, connId, nbW, nbH) {
  const conn = srcRoom.connectors[connId];
  if (!conn) return { x: srcRoom.x, y: srcRoom.y };
  const { dir, mx, my } = conn;
  if (mx == null) {
    switch (dir) {
      case 'right':  return { x: srcRoom.x + srcRoom.w, y: srcRoom.y };
      case 'left':   return { x: srcRoom.x - nbW,       y: srcRoom.y };
      case 'bottom': return { x: srcRoom.x,  y: srcRoom.y + srcRoom.h };
      case 'top':    return { x: srcRoom.x,  y: srcRoom.y - nbH };
      default:       return { x: srcRoom.x,  y: srcRoom.y };
    }
  }
  switch (dir) {
    case 'right':  return { x: mx,           y: my - nbH / 2 };
    case 'left':   return { x: mx - nbW,     y: my - nbH / 2 };
    case 'bottom': return { x: mx - nbW / 2, y: my           };
    case 'top':    return { x: mx - nbW / 2, y: my - nbH     };
    default:       return { x: srcRoom.x, y: srcRoom.y };
  }
}

// Among free connectors facing `dir`, return the outermost one.
function outermostConnector(room, dir) {
  const candidates = Object.entries(room.connectors)
    .filter(([, c]) => c.dir === dir && !c.linkedTo);
  if (!candidates.length) return null;
  const key    = (dir === 'right' || dir === 'left')   ? 'mx' : 'my';
  const maxWin = (dir === 'right' || dir === 'bottom');
  candidates.sort((a, b) => maxWin
    ? b[1][key] - a[1][key]
    : a[1][key] - b[1][key]);
  return candidates[0][0];
}

// ── BFS group move ─────────────────────────────────────────────
function moveGroup(rootRoom, dx, dy, visitedIds = new Set()) {
  if (visitedIds.has(rootRoom.id)) return;
  visitedIds.add(rootRoom.id);
  rootRoom.x += dx;
  rootRoom.y += dy;
  if (rootRoom.shape === 'custom' && rootRoom.polygon) {
    rootRoom.polygon = rootRoom.polygon.map(([px, py]) => [px + dx, py + dy]);
  }
  drawRoom(rootRoom);
  Object.values(rootRoom.connectors).forEach(conn => {
    if (!conn.linkedTo || visitedIds.has(conn.linkedTo)) return;
    const nb = _state.rooms.find(r => r.id === conn.linkedTo);
    if (nb) moveGroup(nb, dx, dy, visitedIds);
  });
}

// ── Shape cycle ────────────────────────────────────────────────
function cycleShape(room) {
  if (room.shape === 'custom') return; // custom shapes don't cycle

  const saved = [];
  Object.values(room.connectors).forEach(conn => {
    if (!conn.linkedTo) return;
    const nb = _state.rooms.find(r => r.id === conn.linkedTo);
    if (!nb) return;
    const backId = Object.keys(nb.connectors)
      .find(id => nb.connectors[id].linkedTo === room.id);
    saved.push({ dir: conn.dir, nb, backId });
    if (backId) nb.connectors[backId].linkedTo = null;
  });

  resetConnectors(room);
  const newShape = nextShape(room.shape);
  const { w, h } = SHAPE_DEFAULTS[newShape];
  const prevCx = room.x + room.w / 2, prevCy = room.y + room.h / 2;
  room.shape = newShape; room.w = w; room.h = h;
  room.x = prevCx - w / 2; room.y = prevCy - h / 2;
  drawRoom(room);

  saved.forEach(({ dir, nb, backId }) => {
    const myConnId = outermostConnector(room, dir);
    if (!myConnId) return;

    const newPos = snapPosition(room, myConnId, nb.w, nb.h);
    const dx = newPos.x - nb.x, dy = newPos.y - nb.y;
    if (dx || dy) moveGroup(nb, dx, dy, new Set([room.id]));

    const nbConnId = (backId && nb.connectors[backId] && !nb.connectors[backId].linkedTo)
      ? backId
      : Object.keys(nb.connectors)
          .find(id => nb.connectors[id].dir === OPPOSITE[dir]
                   && !nb.connectors[id].linkedTo);

    if (myConnId) linkConnector(room, myConnId, nb.id);
    if (nbConnId) linkConnector(nb, nbConnId, room.id);
  });
}

// ── Detach room from all connections ───────────────────────────
function detachRoom(room) {
  Object.values(room.connectors).forEach(conn => {
    if (!conn.linkedTo) return;
    const nb = _state.rooms.find(r => r.id === conn.linkedTo);
    if (nb) {
      Object.values(nb.connectors).forEach(nc => {
        if (nc.linkedTo === room.id) nc.linkedTo = null;
      });
      drawRoom(nb);
    }
    conn.linkedTo = null;
  });
}

// ── Magnetic snap detection ────────────────────────────────────
function findSnapTarget(movedRoom) {
  const myEdges = edgeConnectors(movedRoom);
  let best = null, bestDist = SNAP_DIST;

  for (const other of _state.rooms) {
    if (other.id === movedRoom.id) continue;
    const otherEdges = edgeConnectors(other);

    for (const myEdge of myEdges) {
      const myConn = movedRoom.connectors[myEdge.id];
      if (!myConn || myConn.linkedTo) continue;
      for (const otherEdge of otherEdges) {
        const otherConn = other.connectors[otherEdge.id];
        if (!otherConn || otherConn.linkedTo) continue;
        if (OPPOSITE[myEdge.dir] !== otherEdge.dir) continue;
        const dist = Math.hypot(myEdge.mx - otherEdge.mx, myEdge.my - otherEdge.my);
        if (dist < bestDist) {
          bestDist = dist;
          best = { myConnId: myEdge.id, myEdge, otherRoom: other, otherConnId: otherEdge.id, otherEdge };
        }
      }
    }
  }
  return best;
}

// ── Delete room ────────────────────────────────────────────────
function deleteRoom(room) {
  Object.values(room.connectors).forEach(conn => {
    if (!conn.linkedTo) return;
    const nb = _state.rooms.find(r => r.id === conn.linkedTo);
    if (!nb) return;
    Object.values(nb.connectors).forEach(nc => { if (nc.linkedTo === room.id) nc.linkedTo = null; });
    drawRoom(nb);
  });
  _state.rooms = _state.rooms.filter(r => r.id !== room.id);
  removeConnectors(room.id);
  document.getElementById(`room-${room.id}`)?.remove();
}

// ── Interactions ───────────────────────────────────────────────
function attachRoomInteraction(g, room) {
  const SVG = document.getElementById('plan-svg');
  let start = null, lastPos = null, didDrag = false;
  let snapTarget = null, prevSnapEl = null;
  const THRESHOLD = 8;
  let lastTapTime = 0, tapTimer = null;

  function clearSnapHighlight() {
    if (prevSnapEl) {
      prevSnapEl.querySelector('circle')?.setAttribute('stroke', '#4a5568');
      prevSnapEl.querySelector('circle')?.setAttribute('fill', '#fff');
      prevSnapEl = null;
    }
  }

  g.addEventListener('pointerdown', (e) => {
    if (e.target.closest('.room-delete')) return;
    e.stopPropagation();
    e.preventDefault();
    start   = { x: e.clientX, y: e.clientY };
    lastPos = { x: e.clientX, y: e.clientY };
    didDrag = false;
    snapTarget = null;

    const onMove = (ev) => {
      if (!didDrag) {
        if (Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < THRESHOLD) return;
        detachRoom(room);
        didDrag = true;
      }

      const dx = (ev.clientX - lastPos.x) / _state.zoom;
      const dy = (ev.clientY - lastPos.y) / _state.zoom;
      lastPos = { x: ev.clientX, y: ev.clientY };
      room.x += dx;
      room.y += dy;
      if (room.shape === 'custom' && room.polygon) {
        room.polygon = room.polygon.map(([px, py]) => [px + dx, py + dy]);
      }

      snapTarget = findSnapTarget(room);
      if (snapTarget) {
        const { myEdge, otherEdge } = snapTarget;
        const sdx = otherEdge.mx - myEdge.mx, sdy = otherEdge.my - myEdge.my;
        room.x += sdx; room.y += sdy;
        if (room.shape === 'custom' && room.polygon)
          room.polygon = room.polygon.map(([px, py]) => [px + sdx, py + sdy]);
      }

      drawRoom(room);

      clearSnapHighlight();
      if (snapTarget) {
        const el = document.querySelector(
          `.connector[data-room-id="${snapTarget.otherRoom.id}"][data-connector-id="${snapTarget.otherConnId}"]`
        );
        if (el) {
          el.querySelector('circle')?.setAttribute('stroke', '#f97316');
          el.querySelector('circle')?.setAttribute('fill', 'rgba(249,115,22,0.15)');
          prevSnapEl = el;
        }
      }
    };

    const onUp = () => {
      SVG.removeEventListener('pointermove', onMove);
      SVG.removeEventListener('pointerup',   onUp);
      clearSnapHighlight();

      if (!didDrag) {
        // Fusion mode: tap another room to fuse
        if (_fusionSource && room.id !== _fusionSource.id) {
          const src = _fusionSource;
          cancelFusionMode();
          const fused = fuseRooms(_state, src, room);
          if (fused) {
            drawRoom(fused);
            document.dispatchEvent(new CustomEvent('room-inspect', { detail: fused }));
          } else {
            // Show brief error
            const err = document.createElement('div');
            err.className = 'fusion-error';
            err.textContent = 'Ces pièces ne sont pas adjacentes';
            document.getElementById('canvas-area').appendChild(err);
            setTimeout(() => err.remove(), 2500);
          }
          return;
        }

        // Double-tap → inspect; single tap → cycle shape
        const now = Date.now();
        if (now - lastTapTime < 300) {
          clearTimeout(tapTimer);
          tapTimer = null; lastTapTime = 0;
          document.dispatchEvent(new CustomEvent('room-inspect', { detail: room }));
        } else {
          lastTapTime = now;
          clearTimeout(tapTimer);
          tapTimer = setTimeout(() => {
            tapTimer = null; lastTapTime = 0;
            cycleShape(room);
          }, 300);
        }
      } else if (snapTarget) {
        const { myConnId, otherRoom, otherConnId } = snapTarget;
        linkConnector(room,      myConnId,    otherRoom.id);
        linkConnector(otherRoom, otherConnId, room.id);
        drawRoom(room);
        drawRoom(otherRoom);
        snapTarget = null;
      }
      start = null; didDrag = false;
    };

    SVG.addEventListener('pointermove', onMove);
    SVG.addEventListener('pointerup',   onUp);
  });
}

// ── Draw room ──────────────────────────────────────────────────
export function drawRoom(room) {
  removeConnectors(room.id);
  document.getElementById(`room-${room.id}`)?.remove();

  const points    = getPolygonPoints(room.shape, room.x, room.y, room.w, room.h, room.polygon ?? null);
  const pointsStr = points.map(([px, py]) => `${px},${py}`).join(' ');
  const [tx, ty]  = labelAnchor(room.shape, room.x, room.y, room.w, room.h, room.polygon ?? null);

  const g = document.createElementNS(SVG_NS, 'g');
  g.setAttribute('id', `room-${room.id}`);
  g.setAttribute('class', 'room-group');
  g.style.cursor = 'grab';

  const polygon = document.createElementNS(SVG_NS, 'polygon');
  polygon.setAttribute('points', pointsStr);
  polygon.setAttribute('fill', room.color);
  polygon.setAttribute('stroke', '#4a5568');
  polygon.setAttribute('stroke-width', '2');
  polygon.setAttribute('stroke-linejoin', 'round');

  const FONT  = '-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif';
  const gross = parseFloat(room.inspect?.m2) || 0;
  const netM2 = gross > 0
    ? Math.max(0, Math.round((gross - totalOpeningArea(room)) * 100) / 100)
    : 0;
  const hasM2 = netM2 > 0;
  const abbrY = hasM2 ? ty - 8 : ty;

  const abbrEl = svgText(tx, abbrY, room.abbr, {
    fontSize: '15', fontWeight: '800',
    fill: 'rgba(0,0,0,0.65)', fontFamily: FONT,
  });

  const { bx, by } = deleteBtnPos(room);
  const delG = document.createElementNS(SVG_NS, 'g');
  delG.setAttribute('class', 'room-delete');
  delG.style.cursor = 'pointer';

  const delCircle = document.createElementNS(SVG_NS, 'circle');
  delCircle.setAttribute('cx', bx); delCircle.setAttribute('cy', by);
  delCircle.setAttribute('r', '8');
  delCircle.setAttribute('fill', 'rgba(255,255,255,0.75)');
  delCircle.setAttribute('stroke', '#94a3b8');
  delCircle.setAttribute('stroke-width', '1.2');

  const delTxt = document.createElementNS(SVG_NS, 'text');
  delTxt.setAttribute('x', bx); delTxt.setAttribute('y', by);
  delTxt.setAttribute('text-anchor', 'middle'); delTxt.setAttribute('dy', '0.35em');
  delTxt.setAttribute('font-size', '11'); delTxt.setAttribute('font-weight', '600');
  delTxt.setAttribute('fill', '#64748b'); delTxt.setAttribute('pointer-events', 'none');
  delTxt.textContent = '×';

  delG.appendChild(delCircle);
  delG.appendChild(delTxt);
  delG.addEventListener('pointerdown', (e) => { e.stopPropagation(); });
  delG.addEventListener('click',       (e) => { e.stopPropagation(); deleteRoom(room); });

  g.appendChild(polygon);
  g.appendChild(abbrEl);

  if (hasM2) {
    const m2Str = Number.isInteger(netM2) ? `${netM2} m²` : `${netM2.toFixed(1)} m²`;
    g.appendChild(svgText(tx, ty + 9, m2Str, {
      fontSize: '10', fontWeight: '600',
      fill: 'rgba(0,0,0,0.45)', fontFamily: FONT,
    }));
  }

  g.appendChild(delG);

  attachRoomInteraction(g, room);
  document.getElementById('rooms-layer').appendChild(g);
  renderConnectors(room);
}

// ── Init ───────────────────────────────────────────────────────
export function initCanvas(state) {
  _state = state;
  initConnector(state);

  document.addEventListener('room-selected', (e) => {
    const { type, label, color, abbr } = e.detail;
    const { w, h } = SHAPE_DEFAULTS['square'];

    if (_state.pendingConnector) {
      const { roomId, connectorId, dir } = _state.pendingConnector;
      const srcRoom = _state.rooms.find(r => r.id === roomId);
      clearPendingHighlight();
      _state.pendingConnector = null;
      if (!srcRoom) return;

      const pos = snapPosition(srcRoom, connectorId, w, h);
      const newRoom = {
        id: crypto.randomUUID(), type, label, color, abbr,
        shape: 'square', x: pos.x, y: pos.y, w, h, connectors: {},
      };
      _state.rooms.push(newRoom);
      drawRoom(newRoom);
      linkConnector(srcRoom, connectorId, newRoom.id);
      const oppId = Object.keys(newRoom.connectors)
        .find(id => newRoom.connectors[id].dir === OPPOSITE[dir]
                 && !newRoom.connectors[id].linkedTo);
      if (oppId) linkConnector(newRoom, oppId, srcRoom.id);
      return;
    }

    const { cx, cy } = svgCenter();
    const room = {
      id: crypto.randomUUID(), type, label, color, abbr,
      shape: 'square', x: cx - w / 2, y: cy - h / 2, w, h, connectors: {},
    };
    _state.rooms.push(room);
    drawRoom(room);
  });
}

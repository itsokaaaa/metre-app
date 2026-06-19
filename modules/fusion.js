import { getPolygonPoints } from './shape.js';
import { edgeConnectors, removeConnectors } from './connector.js';

const EPS = 1.0; // tolerance in SVG pixels

// ── Geometry helpers ───────────────────────────────────────────

function ptOnSeg(a, b, px, py) {
  const [ax, ay] = a, [bx, by] = b;
  if (Math.abs(ax - bx) < EPS) // vertical
    return Math.abs(px - ax) < EPS && py >= Math.min(ay, by) - EPS && py <= Math.max(ay, by) + EPS;
  // horizontal
  return Math.abs(py - ay) < EPS && px >= Math.min(ax, bx) - EPS && px <= Math.max(ax, bx) + EPS;
}

function ptOnBoundary(px, py, poly) {
  const n = poly.length;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    if (ptOnSeg(poly[j], poly[i], px, py)) return true;
  }
  return false;
}

function ptInPoly(px, py, poly) {
  let inside = false;
  const n = poly.length;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > py) !== (yj > py) && px < (xj - xi) * (py - yi) / (yj - yi) + xi)
      inside = !inside;
  }
  return inside;
}

// Split edge [a→b] at any vertices of `vertices` that lie strictly inside it.
function splitEdge(a, b, vertices) {
  const [ax, ay] = a, [bx, by] = b;
  const dx = bx - ax, dy = by - ay;
  const mid = [];
  for (const v of vertices) {
    const [vx, vy] = v;
    if (ptOnSeg(a, b, vx, vy)
        && !(Math.abs(vx - ax) < EPS && Math.abs(vy - ay) < EPS)
        && !(Math.abs(vx - bx) < EPS && Math.abs(vy - by) < EPS))
      mid.push(v);
  }
  mid.sort((p, q) => (p[0] - ax) * dx + (p[1] - ay) * dy - ((q[0] - ax) * dx + (q[1] - ay) * dy));
  const pts = [a, ...mid, b];
  return pts.slice(0, -1).map((p, i) => [p, pts[i + 1]]);
}

function polyEdges(poly) {
  return poly.map((p, i) => [p, poly[(i + 1) % poly.length]]);
}

function midpoint(a, b) {
  return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
}

function vertexKey(v) {
  return `${Math.round(v[0])},${Math.round(v[1])}`;
}

function signedArea(poly) {
  let a = 0;
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    a += poly[i][0] * poly[j][1] - poly[j][0] * poly[i][1];
  }
  return a / 2;
}

function removeCollinear(poly) {
  const n = poly.length;
  return poly.filter((curr, i) => {
    const prev = poly[(i + n - 1) % n];
    const next = poly[(i + 1) % n];
    const dx1 = curr[0] - prev[0], dy1 = curr[1] - prev[1];
    const dx2 = next[0] - curr[0], dy2 = next[1] - curr[1];
    return Math.abs(dx1 * dy2 - dy1 * dx2) > 0.01;
  });
}

// ── Polygon union (axis-aligned rectilinear polygons only) ─────

export function unionRectilinear(polyA, polyB) {
  // Split each polygon's edges at T-junctions from the other polygon's vertices
  const edgesA = polyEdges(polyA).flatMap(([a, b]) => splitEdge(a, b, polyB));
  const edgesB = polyEdges(polyB).flatMap(([a, b]) => splitEdge(a, b, polyA));

  function isRemoved(a, b, otherPoly) {
    const [mx, my] = midpoint(a, b);
    return ptInPoly(mx, my, otherPoly) || ptOnBoundary(mx, my, otherPoly);
  }

  const all = [
    ...edgesA.filter(([a, b]) => !isRemoved(a, b, polyB)),
    ...edgesB.filter(([a, b]) => !isRemoved(a, b, polyA)),
  ];

  if (all.length < 3) return null;

  // Build start-vertex → edge-index map for O(1) chain traversal
  const byStart = new Map();
  all.forEach((e, i) => {
    const k = vertexKey(e[0]);
    if (!byStart.has(k)) byStart.set(k, []);
    byStart.get(k).push(i);
  });

  // Stitch edges into a single closed polygon
  const used = new Set([0]);
  const result = [all[0][0]];
  let curKey = vertexKey(all[0][1]);
  const firstKey = vertexKey(all[0][0]);

  for (let step = 0; step < all.length; step++) {
    if (curKey === firstKey) break;
    const candidates = (byStart.get(curKey) || []).filter(i => !used.has(i));
    if (!candidates.length) return null; // disconnected — rooms not adjacent
    const i = candidates[0];
    used.add(i);
    result.push(all[i][0]);
    curKey = vertexKey(all[i][1]);
  }

  if (result.length < 3) return null;
  // If some edges were never reached, the polygons weren't properly adjacent
  if (used.size < all.length) return null;

  const clean = removeCollinear(result);
  // Ensure CW winding (negative signed area in screen coords where y↓)
  if (signedArea(clean) > 0) clean.reverse();
  return clean;
}

// ── Fuse two rooms into one custom room ────────────────────────

export function fuseRooms(state, roomA, roomB) {
  const polyA = getPolygonPoints(roomA.shape, roomA.x, roomA.y, roomA.w, roomA.h, roomA.polygon ?? null);
  const polyB = getPolygonPoints(roomB.shape, roomB.x, roomB.y, roomB.w, roomB.h, roomB.polygon ?? null);

  const union = unionRectilinear(polyA, polyB);
  if (!union) return null;

  // Bounding box
  const xs = union.map(p => p[0]), ys = union.map(p => p[1]);
  const x = Math.min(...xs), y = Math.min(...ys);
  const w = Math.max(...xs) - x,  h = Math.max(...ys) - y;

  // Transfer wall data by midpoint matching
  const oldWalls = [];
  [roomA, roomB].forEach(room => {
    const conns = edgeConnectors(room);
    const walls = room.inspect?.walls ?? {};
    conns.forEach(e => {
      if (walls[e.id]) oldWalls.push({ mx: e.mx, my: e.my, data: walls[e.id] });
    });
  });

  const newWalls = {};
  const edges = union.map((p, i) => [p, union[(i + 1) % union.length]]);
  edges.forEach(([a, b], idx) => {
    const [mx, my] = midpoint(a, b);
    const match = oldWalls.find(ww => Math.abs(ww.mx - mx) < EPS && Math.abs(ww.my - my) < EPS);
    newWalls[`e${idx}`] = match
      ? JSON.parse(JSON.stringify(match.data))
      : { length: '', openings: [] };
  });

  // Sum parent m² for initial estimate
  const m2A = parseFloat(roomA.inspect?.m2) || 0;
  const m2B = parseFloat(roomB.inspect?.m2) || 0;
  const initM2 = m2A > 0 || m2B > 0 ? m2A + m2B : '';

  const inspA = roomA.inspect ?? {};
  const inspect = {
    m2:       initM2,
    ceilH:    inspA.ceilH   ?? 2.50,
    dropH:    inspA.dropH   ?? 0.00,
    plinthH:  inspA.plinthH ?? 0.10,
    dissociated: true, // custom rooms always have independent walls
    walls:    newWalls,
  };

  const fused = {
    id:         crypto.randomUUID(),
    type:       'custom',
    shape:      'custom',
    label:      `${roomA.label} + ${roomB.label}`,
    abbr:       roomA.abbr,
    color:      roomA.color,
    polygon:    union,
    x, y, w, h,
    connectors: {},
    inspect,
  };

  // Disconnect and remove original rooms
  [roomA, roomB].forEach(r => {
    Object.values(r.connectors).forEach(conn => {
      if (!conn.linkedTo) return;
      const nb = state.rooms.find(x => x.id === conn.linkedTo);
      if (nb) Object.values(nb.connectors).forEach(nc => { if (nc.linkedTo === r.id) nc.linkedTo = null; });
    });
    state.rooms = state.rooms.filter(x => x.id !== r.id);
    removeConnectors(r.id);
    document.getElementById(`room-${r.id}`)?.remove();
  });

  state.rooms.push(fused);
  return fused;
}

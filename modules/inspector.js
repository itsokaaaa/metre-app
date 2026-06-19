import { closeLibrary } from './library.js';
import { edgeConnectors } from './connector.js';
import { drawRoom, startFusionMode } from './canvas.js';

let _state;
let _currentRoom    = null;
let _currentDefs    = [];
let _wallInputs     = {};
let _m2Input        = null;
let _openingTotalEl = null;
let _netM2El        = null;

const CARDINAL = { top: 'Haut', right: 'Droite', bottom: 'Bas', left: 'Gauche' };
const EPS      = 0.5;

const OPEN_TYPES = [
  { key: 'porte',         label: 'Porte',          surface: 1.68 },
  { key: 'fenetre',       label: 'Fenêtre',        surface: 0.94 },
  { key: 'porte-fenetre', label: 'Porte-fenêtre',  surface: 1.26 },
  { key: 'baie',          label: 'Baie vitrée',    surface: 2.52 },
];

// ── Shape constraints ──────────────────────────────────────────
const SHAPE_CONSTRAINTS = {
  square: {
    groups: [{ rule: 'all-equal', ids: ['e0','e1','e2','e3'] }],
    area:   n => n('e0') ** 2,
  },
  rectangle: {
    groups: [
      { rule: 'equal', ids: ['e0','e2'] },
      { rule: 'equal', ids: ['e1','e3'] },
    ],
    area: n => n('e0') * n('e1'),
  },
  // L0: e0=Haut, e1=Droite, e2=RetourH, e3=RetourV, e4=Bas, e5=Gauche
  L0: {
    groups: [
      { rule: 'sum', sum: 'e0', parts: ['e2','e4'] },
      { rule: 'sum', sum: 'e5', parts: ['e1','e3'] },
    ],
    area: n => n('e0')*n('e5') - n('e2')*n('e3'),
  },
  // L90: e5=Haut, e0=Droite, e4=Gauche_ext, e1=Bas_ext, e2=RetourV, e3=RetourH
  L90: {
    groups: [
      { rule: 'sum', sum: 'e5', parts: ['e3','e1'] },
      { rule: 'sum', sum: 'e0', parts: ['e4','e2'] },
    ],
    area: n => n('e5')*n('e0') - n('e3')*n('e2'),
  },
  // L180: e0=Bas, e1=Gauche_ext, e2=RetourH, e3=RetourV, e4=Haut_ext, e5=Droite
  L180: {
    groups: [
      { rule: 'sum', sum: 'e0', parts: ['e2','e4'] },
      { rule: 'sum', sum: 'e5', parts: ['e1','e3'] },
    ],
    area: n => n('e0')*n('e5') - n('e2')*n('e3'),
  },
  // L270: e5=Bas, e0=Gauche, e1=Haut_ext, e2=RetourV, e3=RetourH, e4=Droite_ext
  L270: {
    groups: [
      { rule: 'sum', sum: 'e5', parts: ['e3','e1'] },
      { rule: 'sum', sum: 'e0', parts: ['e2','e4'] },
    ],
    area: n => n('e5')*n('e0') - n('e3')*n('e2'),
  },
};

// ── Computation ────────────────────────────────────────────────

function totalOpeningArea(room) {
  return Object.values(room.inspect?.walls ?? {}).reduce((s, w) =>
    s + (w.openings ?? []).reduce((ss, op) => ss + (op.count ?? 1) * (parseFloat(op.surface) || 0), 0)
  , 0);
}

// Shoelace pixel area for custom polygon
function shoelaceAreaPx(poly) {
  let a = 0, n = poly.length;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    a += poly[i][0] * poly[j][1] - poly[j][0] * poly[i][1];
  }
  return Math.abs(a) / 2;
}

// Derive m/px scale from the first wall with a known meter length
function scaleFromWalls(room) {
  if (!room.polygon || !room.inspect?.walls) return 0;
  const poly  = room.polygon;
  const edges = poly.map((p, i) => [p, poly[(i + 1) % poly.length]]);
  for (const [id, wall] of Object.entries(room.inspect.walls)) {
    const lenM = parseFloat(wall.length);
    if (!lenM) continue;
    const idx = parseInt(id.replace('e', ''), 10);
    if (!edges[idx]) continue;
    const [a, b] = edges[idx];
    const pxLen = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (pxLen > 0) return lenM / pxLen;
  }
  return 0;
}

function recomputeM2(room) {
  const c = SHAPE_CONSTRAINTS[room.shape];
  if (c) {
    const n = id => parseFloat(room.inspect.walls[id]?.length) || 0;
    const gross = c.area(n);
    if (gross > 0) room.inspect.m2 = Math.round(gross * 100) / 100;
    return;
  }
  // Custom shape: Shoelace + wall-based scale
  if (room.shape === 'custom' && room.polygon) {
    const scale = scaleFromWalls(room);
    if (scale > 0) {
      const gross = shoelaceAreaPx(room.polygon) * scale * scale;
      room.inspect.m2 = Math.round(gross * 100) / 100;
    }
  }
}

function deduceAndCompute(room) {
  const c = SHAPE_CONSTRAINTS[room.shape];
  if (!c) { recomputeM2(room); return; } // custom: try Shoelace
  if (room.inspect.dissociated) { recomputeM2(room); return; }

  const walls = room.inspect.walls;
  const n   = id => parseFloat(walls[id]?.length) || 0;
  const has = id => !!(walls[id] && walls[id].length !== '' && parseFloat(walls[id].length) > 0);
  const set = (id, val) => { if (walls[id] && val > 0) walls[id].length = String(Math.round(val * 100) / 100); };
  const setIfEmpty = (id, val) => { if (!has(id)) set(id, val); };

  c.groups.forEach(g => {
    if (g.rule === 'all-equal') {
      const src = g.ids.find(id => has(id));
      if (src) g.ids.forEach(id => set(id, n(src)));
    } else if (g.rule === 'equal') {
      const [a, b] = g.ids;
      if (has(a)) setIfEmpty(b, n(a));
      else if (has(b)) setIfEmpty(a, n(b));
    } else if (g.rule === 'sum') {
      const { sum: A, parts: [B, C] } = g;
      if      (has(A) && has(B) && !has(C)) set(C, Math.max(0, n(A) - n(B)));
      else if (has(A) && has(C) && !has(B)) set(B, Math.max(0, n(A) - n(C)));
      else if (!has(A) && has(B) && has(C)) set(A, n(B) + n(C));
    }
  });

  recomputeM2(room);
}

// ── DOM sync ───────────────────────────────────────────────────

function syncInputs(room) {
  const active = document.activeElement;
  _currentDefs.forEach(def => {
    const inp = _wallInputs[def.id];
    const val = room.inspect.walls[def.id]?.length;
    if (inp && inp !== active && val !== undefined && val !== '') inp.value = val;
  });
  if (_m2Input) {
    const m2 = room.inspect.m2;
    if (m2 !== undefined && m2 !== '') _m2Input.value = m2;
  }
  refreshOpeningTotal(room);
}

function refreshOpeningTotal(room) {
  const total = totalOpeningArea(room);
  if (_openingTotalEl)
    _openingTotalEl.textContent = total > 0 ? `− ${total.toFixed(2)} m²` : '0 m²';
  if (_netM2El) {
    const gross = parseFloat(room.inspect?.m2) || 0;
    const net   = gross > 0 ? Math.max(0, Math.round((gross - total) * 100) / 100) : 0;
    _netM2El.textContent = gross > 0 ? `${net} m²` : '—';
    _netM2El.style.color = total > 0 ? '#16a34a' : 'var(--c-subtle)';
  }
}

function onOpeningChange() {
  if (!_currentRoom) return;
  recomputeM2(_currentRoom);  // re-read wall values, re-set gross m²
  syncInputs(_currentRoom);
  refreshOpeningTotal(_currentRoom);
  drawRoom(_currentRoom);
}

// ── Wall discovery ─────────────────────────────────────────────

function getWallDefs(room) {
  return edgeConnectors(room).map(edge => {
    const outer =
      Math.abs(edge.mx - room.x)            < EPS ||
      Math.abs(edge.mx - (room.x + room.w)) < EPS ||
      Math.abs(edge.my - room.y)            < EPS ||
      Math.abs(edge.my - (room.y + room.h)) < EPS;
    const label = outer
      ? CARDINAL[edge.dir]
      : (edge.dir === 'top' || edge.dir === 'bottom') ? 'Décroch. L.' : 'Décroch. P.';
    return { id: edge.id, dir: edge.dir, label, outer };
  });
}

function syncWalls(room) {
  if (!room.inspect)
    room.inspect = { ceilH: 2.50, dropH: 0.00, plinthH: 0.10, m2: '', dissociated: false, walls: {} };
  const defs       = getWallDefs(room);
  const currentIds = new Set(defs.map(d => d.id));
  Object.keys(room.inspect.walls).forEach(id => { if (!currentIds.has(id)) delete room.inspect.walls[id]; });
  defs.forEach(d => { if (!room.inspect.walls[d.id]) room.inspect.walls[d.id] = { length: '', openings: [] }; });
  return defs;
}

// ── Public API ─────────────────────────────────────────────────

export function openInspector(room) {
  _wallInputs     = {};
  _m2Input        = null;
  _openingTotalEl = null;
  _netM2El        = null;
  _currentRoom    = room;
  _currentDefs    = syncWalls(room);
  deduceAndCompute(room);
  closeLibrary();
  document.getElementById('inspector-room-name').textContent = room.label;
  render(room, _currentDefs);
  const p = document.getElementById('inspector-panel');
  p.classList.remove('panel-hidden');
  p.classList.add('panel-open');
}

export function closeInspector() {
  document.getElementById('inspector-panel').classList.add('panel-hidden');
  document.getElementById('inspector-panel').classList.remove('panel-open');
  _currentRoom = null;
}

// ── DOM helpers ────────────────────────────────────────────────

function el(tag, cls) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  return e;
}

function numInput(value, placeholder) {
  const inp = el('input', 'insp-input');
  inp.type  = 'number';
  inp.step  = '0.01';
  inp.min   = '0';
  if (value !== '' && value != null) inp.value = value;
  if (placeholder) inp.placeholder = placeholder;
  return inp;
}

function unit(text) {
  const s = el('span', 'insp-unit');
  s.textContent = text;
  return s;
}

// ── Render ─────────────────────────────────────────────────────

function render(room, defs) {
  const body = document.getElementById('inspector-body');
  body.innerHTML = '';
  body.appendChild(renderGlobal(room));
  defs.forEach(def => body.appendChild(renderWall(room, def)));
  // Fusion button
  const fuseBtn = el('button', 'insp-fuse-btn');
  fuseBtn.textContent = 'Fusionner avec une autre pièce…';
  fuseBtn.addEventListener('click', () => {
    closeInspector();
    startFusionMode(room);
  });
  body.appendChild(fuseBtn);
  syncInputs(room);
}

function renderGlobal(room) {
  const ins = room.inspect;
  const sec = el('section', 'insp-section');
  const h   = el('h3', 'insp-section-title');
  h.textContent = 'Généralités';
  sec.appendChild(h);

  // Surface brute (auto-computed from walls, or manual)
  const m2Row = el('div', 'insp-row');
  const m2Lbl = el('span', 'insp-field-label');
  m2Lbl.textContent = 'Surface brute';
  const m2Inp = numInput(ins.m2 || '', '');
  _m2Input    = m2Inp;
  m2Inp.addEventListener('input', () => {
    ins.m2 = parseFloat(m2Inp.value) || '';
    refreshOpeningTotal(room);
    if (_currentRoom) drawRoom(_currentRoom);
  });
  m2Row.appendChild(m2Lbl);
  m2Row.appendChild(m2Inp);
  m2Row.appendChild(unit('m²'));
  sec.appendChild(m2Row);

  // Opening total (read-only, live)
  const opRow = el('div', 'insp-row');
  const opLbl = el('span', 'insp-field-label insp-field-label--sub');
  opLbl.textContent = 'Ouvertures';
  _openingTotalEl = el('span', 'insp-opening-total');
  const total = totalOpeningArea(room);
  _openingTotalEl.textContent = total > 0 ? `− ${total.toFixed(2)} m²` : '0 m²';
  opRow.appendChild(opLbl);
  opRow.appendChild(_openingTotalEl);
  sec.appendChild(opRow);

  // Surface nette (read-only, live = brute - ouvertures)
  const netRow = el('div', 'insp-row insp-row--net');
  const netLbl = el('span', 'insp-field-label insp-field-label--net');
  netLbl.textContent = 'Surface nette';
  _netM2El = el('span', 'insp-net-m2');
  const gross0 = parseFloat(ins.m2) || 0;
  const net0   = gross0 > 0 ? Math.max(0, Math.round((gross0 - total) * 100) / 100) : 0;
  _netM2El.textContent = gross0 > 0 ? `${net0} m²` : '—';
  _netM2El.style.color = total > 0 ? '#16a34a' : 'var(--c-subtle)';
  netRow.appendChild(netLbl);
  netRow.appendChild(_netM2El);
  sec.appendChild(netRow);

  // Plafond / Retombée / Plinthe
  [
    ['Plafond',  ins.ceilH,   v => { ins.ceilH   = v; }],
    ['Retombée', ins.dropH,   v => { ins.dropH   = v; }],
    ['Plinthe',  ins.plinthH, v => { ins.plinthH = v; }],
  ].forEach(([label, val, onChange]) => {
    const row = el('div', 'insp-row');
    const lbl = el('span', 'insp-field-label');
    lbl.textContent = label;
    const inp = numInput(val, '');
    inp.addEventListener('input', () => onChange(parseFloat(inp.value) || 0));
    row.appendChild(lbl);
    row.appendChild(inp);
    row.appendChild(unit('m'));
    sec.appendChild(row);
  });

  // Dissociation toggle
  const dissRow = el('div', 'insp-toggle-row');
  const dissLbl = el('label', 'insp-toggle-label');
  const dissChk = el('input', '');
  dissChk.type    = 'checkbox';
  dissChk.checked = !!ins.dissociated;
  dissChk.addEventListener('change', () => {
    ins.dissociated = dissChk.checked;
    if (!ins.dissociated) {
      deduceAndCompute(room);
      syncInputs(room);
      if (_currentRoom) drawRoom(_currentRoom);
    }
  });
  dissLbl.appendChild(dissChk);
  dissLbl.append(' Murs indépendants');
  dissRow.appendChild(dissLbl);
  sec.appendChild(dissRow);

  return sec;
}

function renderWall(room, def) {
  const wall = room.inspect.walls[def.id];
  const sec  = el('section', 'insp-section');
  if (!def.outer) sec.classList.add('insp-section--inner');

  const hdr  = el('div', 'insp-wall-header');
  const name = el('span', 'insp-wall-name');
  name.textContent = `Mur ${def.label}`;

  const lenWrap = el('div', 'insp-len-wrap');
  const lenInp  = numInput(wall.length, '');
  lenInp.className += ' insp-wall-len';
  _wallInputs[def.id] = lenInp;

  lenInp.addEventListener('input', () => {
    wall.length = lenInp.value === '' ? '' : (parseFloat(lenInp.value) || '');
    deduceAndCompute(room);
    syncInputs(room);
    if (_currentRoom) drawRoom(_currentRoom);
  });

  lenWrap.appendChild(lenInp);
  lenWrap.appendChild(unit('m'));
  hdr.appendChild(name);
  hdr.appendChild(lenWrap);
  sec.appendChild(hdr);

  const list = el('div', 'insp-openings');
  wall.openings.forEach(op => list.appendChild(renderOpening(wall, op)));
  sec.appendChild(list);

  const addBtn = el('button', 'insp-add-btn');
  addBtn.textContent = '+ ouverture';
  addBtn.addEventListener('click', () => {
    const op = { type: 'porte', count: 1, surface: 1.68 };
    wall.openings.push(op);
    list.appendChild(renderOpening(wall, op));
    onOpeningChange();
  });
  sec.appendChild(addBtn);

  return sec;
}

function renderOpening(wall, opening) {
  if (!opening.count) opening.count = 1;
  const row = el('div', 'insp-opening');

  const sel = el('select', 'insp-open-type');
  OPEN_TYPES.forEach(ot => {
    const opt = document.createElement('option');
    opt.value       = ot.key;
    opt.textContent = ot.label;
    if (ot.key === opening.type) opt.selected = true;
    sel.appendChild(opt);
  });

  const stepper  = el('div', 'insp-stepper');
  const minusBtn = el('button', 'insp-step-btn');
  minusBtn.type  = 'button';
  minusBtn.textContent = '−';
  const countEl  = el('span', 'insp-step-val');
  countEl.textContent  = opening.count;
  const plusBtn  = el('button', 'insp-step-btn');
  plusBtn.type   = 'button';
  plusBtn.textContent  = '+';
  stepper.appendChild(minusBtn);
  stepper.appendChild(countEl);
  stepper.appendChild(plusBtn);

  const surfInp = numInput(opening.surface, '');
  surfInp.className += ' insp-open-surface';

  const del  = el('button', 'insp-del-btn');
  del.type   = 'button';
  del.textContent = '×';

  sel.addEventListener('change', () => {
    opening.type = sel.value;
    const ot = OPEN_TYPES.find(t => t.key === sel.value);
    if (ot) { surfInp.value = ot.surface; opening.surface = ot.surface; }
    onOpeningChange();
  });

  function setCount(n) {
    opening.count = Math.max(1, n);
    countEl.textContent = opening.count;
    minusBtn.disabled   = opening.count <= 1;
    onOpeningChange();
  }
  minusBtn.addEventListener('click', () => setCount(opening.count - 1));
  plusBtn.addEventListener('click',  () => setCount(opening.count + 1));
  setCount(opening.count);

  surfInp.addEventListener('input', () => {
    opening.surface = parseFloat(surfInp.value) || 0;
    onOpeningChange();
  });

  del.addEventListener('click', () => {
    const idx = wall.openings.indexOf(opening);
    if (idx !== -1) wall.openings.splice(idx, 1);
    row.remove();
    onOpeningChange();
  });

  row.appendChild(sel);
  row.appendChild(stepper);
  row.appendChild(surfInp);
  row.appendChild(unit('m²'));
  row.appendChild(del);
  return row;
}

// ── Init ───────────────────────────────────────────────────────

export function initInspector(state) {
  _state = state;
  document.addEventListener('room-inspect', e => openInspector(e.detail));
  document.getElementById('btn-close-inspector').addEventListener('click', closeInspector);
}

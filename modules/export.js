import { drawRoom } from './canvas.js';

let _state;

function triggerDownload(url, filename) {
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
}

function timestamp() {
  return new Date().toISOString().slice(0, 10);
}

// ── JSON save ──────────────────────────────────────────────────
function saveJSON() {
  const blob = new Blob([JSON.stringify(_state.rooms, null, 2)], {
    type: 'application/json',
  });
  const url = URL.createObjectURL(blob);
  triggerDownload(url, `plan-${timestamp()}.json`);
  URL.revokeObjectURL(url);
}

// ── JSON load ──────────────────────────────────────────────────
function loadJSON() {
  const input = document.createElement('input');
  input.type   = 'file';
  input.accept = '.json,application/json';
  input.onchange = (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      try {
        const rooms = JSON.parse(ev.target.result);
        if (!Array.isArray(rooms)) throw new Error();
        _state.rooms = [];
        document.getElementById('rooms-layer').innerHTML      = '';
        document.getElementById('connectors-layer').innerHTML = '';
        rooms.forEach(room => {
          _state.rooms.push(room);
          drawRoom(room);
        });
      } catch {
        alert('Fichier JSON invalide.');
      }
    };
    reader.readAsText(file);
  };
  input.click();
}

// ── PNG export ─────────────────────────────────────────────────
function exportPNG() {
  const svg = document.getElementById('plan-svg');
  const { width, height } = svg.getBoundingClientRect();

  // Clone SVG, set explicit pixel dimensions, remove connector layer
  const clone = svg.cloneNode(true);
  clone.setAttribute('width',  width);
  clone.setAttribute('height', height);
  clone.querySelector('#connectors-layer')?.remove();

  const svgStr  = new XMLSerializer().serializeToString(clone);
  const svgBlob = new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' });
  const url     = URL.createObjectURL(svgBlob);

  const img = new Image();
  img.onload = () => {
    const scale = Math.max(window.devicePixelRatio || 1, 2);
    const canvas = document.createElement('canvas');
    canvas.width  = width  * scale;
    canvas.height = height * scale;
    const ctx = canvas.getContext('2d');
    ctx.scale(scale, scale);
    ctx.fillStyle = '#f4f6fa';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);
    URL.revokeObjectURL(url);
    triggerDownload(canvas.toDataURL('image/png'), `plan-${timestamp()}.png`);
  };
  img.onerror = () => URL.revokeObjectURL(url);
  img.src = url;
}

// ── New plan ───────────────────────────────────────────────────
function newPlan() {
  if (!confirm('Créer un nouveau plan ? Les modifications non sauvegardées seront perdues.')) return;
  _state.rooms = [];
  document.getElementById('rooms-layer').innerHTML      = '';
  document.getElementById('connectors-layer').innerHTML = '';
}

// ── Init ───────────────────────────────────────────────────────
export function initExport(state) {
  _state = state;

  function onTap(id, fn) {
    const el = document.getElementById(id);
    if (!el) return;
    let didTouch = false;
    el.addEventListener('touchend', (e) => {
      didTouch = true; e.preventDefault(); fn();
    }, { passive: false });
    el.addEventListener('click', () => {
      if (didTouch) { didTouch = false; return; }
      fn();
    });
  }

  onTap('btn-new-plan',   newPlan);
  onTap('btn-save-json',  saveJSON);
  onTap('btn-load-json',  loadJSON);
  onTap('btn-export-png', exportPNG);
}

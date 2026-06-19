import { ROOM_TYPES } from '../data/rooms.js';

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

const isMobile = () => window.innerWidth <= 768;

export function openLibrary() {
  const panel = document.getElementById('library-panel');
  if (isMobile()) {
    panel.classList.add('panel-open');
    document.getElementById('library-overlay').classList.add('visible');
  } else {
    panel.classList.remove('panel-hidden');
  }
}

export function closeLibrary() {
  const panel = document.getElementById('library-panel');
  if (isMobile()) {
    panel.classList.remove('panel-open');
    document.getElementById('library-overlay').classList.remove('visible');
  } else {
    panel.classList.add('panel-hidden');
  }
  // Notify connector.js so it can cancel any pending highlight
  document.dispatchEvent(new Event('library-closed'));
}

export function initLibrary() {
  const grid = document.getElementById('library-grid');
  grid.innerHTML = '';

  ROOM_TYPES.forEach((room) => {
    const btn = document.createElement('button');
    btn.className = 'room-btn';
    btn.dataset.roomKey = room.key;
    btn.setAttribute('aria-label', room.label);
    btn.innerHTML = `
      <span class="room-icon" style="background:${room.defaultColor}">${room.abbr}</span>
      <span class="room-label">${room.label}</span>
    `;

    onTap(btn, () => {
      document.dispatchEvent(new CustomEvent('room-selected', {
        detail: {
          type:  room.key,
          label: room.label,
          color: room.defaultColor,
          abbr:  room.abbr,
        },
      }));
      closeLibrary();
    });

    grid.appendChild(btn);
  });
}

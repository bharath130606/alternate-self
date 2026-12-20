const paths = {
  compare: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M12 5v14"/>',
  library: '<rect x="4" y="6" width="16" height="14" rx="2"/><path d="M7 3h10M8 11h8m-8 4h6"/>',
  camera: '<rect x="3" y="6" width="13" height="12" rx="2"/><path d="m16 10 5-3v10l-5-3"/>',
  mic: '<rect x="9" y="3" width="6" height="12" rx="3"/><path d="M5 11a7 7 0 0 0 14 0m-7 7v3m-3 0h6"/>',
  upload: '<path d="M12 16V4m-4 4 4-4 4 4M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4"/>',
  download: '<path d="M12 4v12m-4-4 4 4 4-4M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/>',
  archive: '<rect x="4" y="7" width="16" height="13" rx="2"/><path d="M3 7V4h18v3M10 12h4"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  arrow: '<path d="M4 12h15m-6-6 6 6-6 6"/>',
  back: '<path d="M20 12H5m6-6-6 6 6 6"/>',
  chevron: '<path d="m9 18 6-6-6-6"/>',
  down: '<path d="m7 10 5 5 5-5"/>',
  play: '<path d="m9 5 11 7-11 7z" fill="currentColor" stroke-linejoin="round"/>',
  pause: '<path d="M9 5v14M16 5v14" stroke-width="3"/>',
  replay: '<path d="M4 11a8 8 0 1 1 2 6M4 5v6h6"/>',
  align: '<path d="M8 6v12m8-12v12M3 12h18m-9-3v6"/>',
  full: '<path d="M4 9V4h5m6 0h5v5M4 15v5h5m11-5v5h-5"/>',
  expand: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="m4 8 8-4m-8 9 16-8M4 18l16-8m-10 10 10-5"/>',
  sound: '<path d="M4 10v4h4l5 4V6l-5 4zm12-1a4 4 0 0 1 0 6m2-8a7 7 0 0 1 0 10"/>',
  mute: '<path d="M4 10v4h4l5 4V6l-5 4zm12 0 5 5m0-5-5 5"/>',
  wave: '<path d="M4 11v2m4-5v8m4-12v16m4-12v8m4-5v2"/>',
  calendar: '<rect x="4" y="6" width="16" height="14" rx="2"/><path d="M8 4v4m8-4v4M4 11h16"/>',
  clock: '<circle cx="12" cy="12" r="8"/><path d="M12 8v4l3 2"/>',
  dots: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
  star: '<path d="m12 3 2.7 5.6 6.3.9-4.5 4.4 1 6.2-5.5-3-5.5 3 1-6.2L3 9.5l6.3-.9z"/>',
  lock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 4v3"/>',
  close: '<path d="m6 6 12 12m0-12L6 18"/>',
  settings: '<path d="M4 7h16M4 12h16M4 17h16"/><circle cx="9" cy="7" r="2" fill="var(--panel)"/><circle cx="15" cy="12" r="2" fill="var(--panel)"/><circle cx="10" cy="17" r="2" fill="var(--panel)"/>',
  photo: '<rect x="4" y="4" width="16" height="16" rx="2"/><circle cx="9" cy="9" r="1"/><path d="m4 17 5-4 3 2 4-5 4 4"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9 9a3 3 0 1 1 4 2.8c-1 .4-1 1.2-1 2.2m0 3h.01"/>',
  left: '<path d="M6 5v14m12-13-9 6 9 6z"/>',
  right: '<path d="M18 5v14M6 6l9 6-9 6z"/>',
};

export const icon = name => `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">${paths[name] || ''}</svg>`;
export const escape = value => String(value ?? '').replace(/[&<>"']/g, char =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
export const $ = (selector, root = document) => root.querySelector(selector);
export const all = (selector, root = document) => [...root.querySelectorAll(selector)];
export const button = (label, attrs = '', glyph = '', classes = '') => `<button class="button ${classes}" ${attrs}>${glyph ? icon(glyph) : ''}${label}</button>`;
export const iconButton = (glyph, label, attrs = '') =>
  `<button class="icon-button" title="${escape(label)}" aria-label="${escape(label)}" ${attrs}>${icon(glyph)}</button>`;
export const fileAccept = 'video/*,audio/*,.m4a,.mkv,.opus,.ogg,.mov,.flac';

export function populateIcons() {
  all('[data-icon]').forEach(element => element.insertAdjacentHTML('afterbegin', icon(element.dataset.icon)));
}

export function click(root, selector, handler) {
  root.addEventListener('click', event => {
    const target = event.target.closest(selector);
    if (target && root.contains(target)) handler(target, event);
  });
}

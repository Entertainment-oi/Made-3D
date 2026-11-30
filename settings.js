import {
  PAINT_DEFAULT_PALETTE,
  parseHexColor,
  rgbToHex,
  hexToHsv,
  hsvToHex,
  generateColorWheelBuffer,
  polarPointOnColorWheel,
  sampleColorWheelPoint,
} from './src/modules/paint.js';
import {
  clientToLocalPoint,
  isMobilePhoneDevice,
} from './made3d.module.js';
import { createMobileLandscapeController } from './editor/ui/mobileLandscape.js';
import { bindRangeControls, syncRangeVisual } from './editor/ui/rangeControls.js';
import { bindWebControls } from './editor/ui/webControls.js';
import { bindVirtualKeyboard } from './editor/ui/virtualKeyboard.js';
import { bindScrollbars } from './editor/ui/scrollbars.js';
import {
  isPreloadMode,
  notifyPreloadReady,
  finishPageBoot,
  navigateWithPreload,
  verifyOrientationBeforeSwitch,
} from './editor/ui/pageTransition.js';
import {
  DEFAULT_THEME_CONFIG,
  THEME_PRESETS,
  readThemeConfig,
  writeThemeConfig,
  applyThemeToDocument,
  syncThemeAcrossTabs,
  readEditorLayoutMode,
  writeEditorLayoutMode,
} from './editor/ui/themePreferences.js';

const toastEl = document.getElementById('settings-toast');
let _toastTimer = 0;

function showToast(message, isError = false, duration = 2600) {
  if (!toastEl || !message) return;
  if (_toastTimer) clearTimeout(_toastTimer);
  toastEl.textContent = message;
  toastEl.classList.toggle('is-error', Boolean(isError));
  toastEl.hidden = false;
  if (duration > 0) {
    _toastTimer = setTimeout(() => {
      toastEl.hidden = true;
      _toastTimer = 0;
    }, duration);
  }
}

// ============================================================
// Navegación entre secciones (barra izquierda)
// ============================================================
const navButtons = Array.from(document.querySelectorAll('[data-settings-section]'));
const panelSections = Array.from(document.querySelectorAll('[data-settings-panel]'));
let _activeSection = 'preferencias';
let _renderThemeWheelFn = () => {};
let _syncScrollbarsFn = () => {};

function setActiveSection(sectionId, { updateUrl = true } = {}) {
  const valid = navButtons.some((btn) => btn.dataset.settingsSection === sectionId)
    ? sectionId
    : 'preferencias';
  _activeSection = valid;

  for (const btn of navButtons) {
    const isMatch = btn.dataset.settingsSection === valid;
    btn.classList.toggle('is-active', isMatch);
    btn.setAttribute('aria-selected', isMatch ? 'true' : 'false');
  }
  for (const panel of panelSections) {
    panel.hidden = panel.dataset.settingsPanel !== valid;
  }

  if (updateUrl && typeof window !== 'undefined' && window.history?.replaceState) {
    try {
      const url = new URL(window.location.href);
      url.searchParams.set('section', valid);
      window.history.replaceState({}, '', url.toString());
    } catch (_) {}
  }

  requestAnimationFrame(() => {
    if (valid === 'tema') _renderThemeWheelFn();
    _syncScrollbarsFn();
  });
}

for (const btn of navButtons) {
  btn.addEventListener('click', () => {
    setActiveSection(btn.dataset.settingsSection || 'preferencias');
  });
}

// ============================================================
// Sección 1: Preferencias (Orientación vertical / horizontal)
// ============================================================
const mobileOrientCtrl = createMobileLandscapeController({
  btnVertical: document.getElementById('btn-pref-orient-vertical'),
  btnHorizontal: document.getElementById('btn-pref-orient-horizontal'),
  stateLabel: document.getElementById('pref-orient-state'),
  deviceHintEl: document.getElementById('pref-orient-hint'),
  modal: document.getElementById('mobile-rotate-modal'),
  countdownEl: document.getElementById('mobile-rotate-countdown'),
  btnNow: document.getElementById('btn-mobile-rotate-now'),
  btnCancel: document.getElementById('btn-mobile-rotate-cancel'),
  onSyncLayout: () => {
    requestAnimationFrame(() => {
      if (_activeSection === 'tema') _renderThemeWheelFn();
      _syncScrollbarsFn();
    });
  },
  onStatus: (msg) => showToast(msg),
});

// ============================================================
// Sección 2: Tema (Presets + Círculo cromático existente)
// ============================================================
function initThemeSection() {
  const presetsGrid = document.getElementById('theme-presets-grid');
  const activeBadge = document.getElementById('theme-active-badge');
  const previewHex = document.getElementById('theme-preview-hex');
  const btnReset = document.getElementById('btn-theme-reset');

  const wheelWrap = document.getElementById('theme-color-wheel-wrap');
  const wheelCanvas = document.getElementById('theme-color-wheel');
  const wheelCursor = document.getElementById('theme-wheel-cursor');
  const valueSlider = document.getElementById('theme-color-value');
  const valueNum = document.getElementById('theme-color-value-num');
  const wheelSwatch = document.getElementById('theme-wheel-swatch');
  const hexInput = document.getElementById('theme-hex-input');
  const paletteGrid = document.getElementById('theme-palette-grid');

  let currentConfig = readThemeConfig();
  const appliedInit = applyThemeToDocument(currentConfig);
  const wheelHsv = { ...hexToHsv(appliedInit.accentHex) };
  if (wheelHsv.v < 0.25) wheelHsv.v = 0.96;

  let _baseWheelCanvas = null;
  let _baseWheelSize = 0;

  function ensureBaseWheel(pxSize) {
    if (_baseWheelCanvas && _baseWheelSize === pxSize) return _baseWheelCanvas;
    const cv = document.createElement('canvas');
    cv.width = pxSize;
    cv.height = pxSize;
    const ctx = cv.getContext('2d');
    if (!ctx) return null;
    const img = ctx.createImageData(pxSize, pxSize);
    generateColorWheelBuffer(pxSize, img.data);
    ctx.putImageData(img, 0, 0);
    _baseWheelCanvas = cv;
    _baseWheelSize = pxSize;
    return cv;
  }

  function renderThemeWheel() {
    if (!wheelCanvas || !wheelWrap) return;
    const cssSize = Math.max(112, Math.round(wheelWrap.clientWidth || wheelCanvas.clientWidth || 176));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const pxSize = Math.round(cssSize * dpr);
    if (wheelCanvas.width !== pxSize || wheelCanvas.height !== pxSize) {
      wheelCanvas.width = pxSize;
      wheelCanvas.height = pxSize;
    }
    const ctx = wheelCanvas.getContext('2d');
    if (!ctx) return;

    const base = ensureBaseWheel(pxSize);
    ctx.clearRect(0, 0, pxSize, pxSize);
    ctx.save();
    ctx.beginPath();
    ctx.arc(pxSize * 0.5, pxSize * 0.5, Math.max(1, pxSize * 0.5 - 2 * dpr), 0, Math.PI * 2);
    ctx.clip();
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, pxSize, pxSize);
    if (base) {
      ctx.globalAlpha = Math.max(0.25, Math.min(1, wheelHsv.v));
      ctx.drawImage(base, 0, 0, pxSize, pxSize);
    }
    ctx.restore();

    const { x: cx, y: cy } = polarPointOnColorWheel(wheelHsv.h, wheelHsv.s, cssSize, 3);
    const currentHex = hsvToHex(wheelHsv.h, wheelHsv.s, wheelHsv.v);
    if (wheelCursor) {
      wheelCursor.style.left = `${cx.toFixed(1)}px`;
      wheelCursor.style.top = `${cy.toFixed(1)}px`;
      wheelCursor.style.background = currentHex;
    }
    if (valueSlider) {
      const fullBrightHex = hsvToHex(wheelHsv.h, wheelHsv.s, 1);
      valueSlider.style.setProperty('--val-full-color', fullBrightHex);
    }
  }
  _renderThemeWheelFn = renderThemeWheel;

  function renderPresetCards() {
    if (!presetsGrid) return;
    presetsGrid.innerHTML = '';
    for (const preset of THEME_PRESETS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'theme-preset-card';
      btn.dataset.presetId = preset.id;
      btn.setAttribute('role', 'radio');
      btn.setAttribute('aria-checked', currentConfig.presetId === preset.id ? 'true' : 'false');
      if (currentConfig.presetId === preset.id) btn.classList.add('is-active');

      const sw = document.createElement('span');
      sw.className = 'theme-preset-swatch';
      sw.style.background = `linear-gradient(135deg, ${preset.accent} 0%, ${preset.accentStrong} 100%)`;

      const meta = document.createElement('div');
      meta.className = 'theme-preset-meta';
      const title = document.createElement('strong');
      title.textContent = preset.name;
      const desc = document.createElement('small');
      desc.textContent = preset.description;
      meta.append(title, desc);

      btn.append(sw, meta);
      btn.addEventListener('click', () => {
        applyAndSaveTheme({ presetId: preset.id, customHex: preset.accent }, { syncHsv: true });
        showToast(`Tema aplicado: ${preset.name}`);
      });
      presetsGrid.appendChild(btn);
    }
  }

  function renderPaletteSwatches() {
    if (!paletteGrid) return;
    paletteGrid.innerHTML = '';
    for (const hex of PAINT_DEFAULT_PALETTE) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'theme-swatch-btn';
      btn.dataset.themeSwatch = hex.toLowerCase();
      btn.style.background = hex;
      btn.title = hex.toUpperCase();
      btn.setAttribute('aria-label', `Color ${hex.toUpperCase()}`);
      btn.addEventListener('click', () => {
        applyAndSaveTheme({ presetId: 'custom', customHex: hex }, { syncHsv: true });
      });
      paletteGrid.appendChild(btn);
    }
  }

  function syncThemeUI(applied, { syncHsv = false } = {}) {
    currentConfig = applied.config;
    const accentHex = applied.accentHex.toLowerCase();
    const upper = accentHex.toUpperCase();

    if (syncHsv) {
      const nextHsv = hexToHsv(accentHex);
      if (nextHsv.s > 0.01 && nextHsv.v > 0.01) wheelHsv.h = nextHsv.h;
      if (nextHsv.v > 0.01) wheelHsv.s = nextHsv.s;
      wheelHsv.v = Math.max(0.25, nextHsv.v);
    }

    const activePreset = THEME_PRESETS.find((p) => p.id === currentConfig.presetId);
    if (activeBadge) {
      activeBadge.textContent = activePreset ? activePreset.name : `Personalizado · ${upper}`;
    }
    if (previewHex) previewHex.textContent = upper;
    if (wheelSwatch) wheelSwatch.style.background = accentHex;
    if (hexInput && document.activeElement !== hexInput) {
      hexInput.value = upper;
    }

    const vPct = Math.round(wheelHsv.v * 100);
    if (valueSlider) {
      if (document.activeElement !== valueSlider) {
        valueSlider.value = String(vPct);
      }
      syncRangeVisual(valueSlider);
    }
    if (valueNum) valueNum.textContent = `${vPct}%`;

    presetsGrid?.querySelectorAll('[data-preset-id]').forEach((el) => {
      const active = el.dataset.presetId === currentConfig.presetId;
      el.classList.toggle('is-active', active);
      el.setAttribute('aria-checked', active ? 'true' : 'false');
    });

    paletteGrid?.querySelectorAll('[data-theme-swatch]').forEach((el) => {
      el.classList.toggle('is-active', el.dataset.themeSwatch === accentHex);
    });

    renderThemeWheel();
  }

  function applyAndSaveTheme(nextConfig, { syncHsv = false } = {}) {
    const saved = writeThemeConfig(nextConfig);
    const applied = applyThemeToDocument(saved);
    syncThemeUI(applied, { syncHsv });
  }

  renderPresetCards();
  renderPaletteSwatches();
  syncThemeUI(appliedInit, { syncHsv: true });

  if (wheelWrap) {
    let wheelPointerId = null;
    const pickFromWheelEvent = (e) => {
      const w = wheelWrap.clientWidth || 176;
      const h = wheelWrap.clientHeight || 176;
      if (!w || !h) return;
      const [lx, ly] = clientToLocalPoint(wheelWrap, e, w, h);
      const sampled = sampleColorWheelPoint(lx, ly, w, h, 3);
      wheelHsv.h = sampled.h;
      wheelHsv.s = sampled.s;
      if (wheelHsv.v < 0.25) wheelHsv.v = 0.96;
      const nextHex = hsvToHex(wheelHsv.h, wheelHsv.s, wheelHsv.v);
      applyAndSaveTheme({ presetId: 'custom', customHex: nextHex }, { syncHsv: false });
    };

    wheelWrap.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.preventDefault();
      wheelPointerId = e.pointerId;
      try { wheelWrap.setPointerCapture(e.pointerId); } catch (_) {}
      pickFromWheelEvent(e);
    });
    wheelWrap.addEventListener('pointermove', (e) => {
      if (wheelPointerId !== e.pointerId) return;
      pickFromWheelEvent(e);
    });
    const endDrag = (e) => {
      if (wheelPointerId !== e.pointerId) return;
      wheelPointerId = null;
      try {
        if (wheelWrap.hasPointerCapture?.(e.pointerId)) {
          wheelWrap.releasePointerCapture(e.pointerId);
        }
      } catch (_) {}
    };
    wheelWrap.addEventListener('pointerup', endDrag);
    wheelWrap.addEventListener('pointercancel', endDrag);
  }

  valueSlider?.addEventListener('input', (e) => {
    const pct = Math.max(25, Math.min(100, Number(e.target.value) || 100));
    wheelHsv.v = pct / 100;
    const nextHex = hsvToHex(wheelHsv.h, wheelHsv.s, wheelHsv.v);
    applyAndSaveTheme({ presetId: 'custom', customHex: nextHex }, { syncHsv: false });
  });

  hexInput?.addEventListener('change', (e) => {
    const raw = String(e.target.value || '').trim();
    const cleaned = raw.startsWith('#') ? raw : `#${raw}`;
    if (/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(cleaned)) {
      const [r, g, b] = parseHexColor(cleaned);
      applyAndSaveTheme({ presetId: 'custom', customHex: rgbToHex(r, g, b) }, { syncHsv: true });
      showToast('Color personalizado aplicado.');
    } else {
      e.target.value = (currentConfig.customHex || '#F59E0B').toUpperCase();
    }
  });

  btnReset?.addEventListener('click', () => {
    applyAndSaveTheme({ ...DEFAULT_THEME_CONFIG }, { syncHsv: true });
    showToast('Tema restablecido al valor predeterminado.');
  });

  syncThemeAcrossTabs((applied) => {
    syncThemeUI(applied, { syncHsv: true });
  });
}

// ============================================================
// Sección 3: Editor (Horizontal y Vertical según dispositivo)
// ============================================================
function initEditorSection() {
  const btnVertical = document.getElementById('btn-editor-layout-vertical');
  const btnHorizontal = document.getElementById('btn-editor-layout-horizontal');
  const stateLabel = document.getElementById('editor-layout-state');
  const hintEl = document.getElementById('editor-layout-hint');

  const syncEditorLayoutUI = () => {
    const isPhone = isMobilePhoneDevice();
    const activeMode = readEditorLayoutMode(isPhone);
    if (!isPhone) {
      writeEditorLayoutMode('horizontal', false);
    }

    if (btnHorizontal) {
      btnHorizontal.disabled = false;
      const active = !isPhone || activeMode === 'horizontal';
      btnHorizontal.classList.toggle('is-active', active);
      btnHorizontal.setAttribute('aria-pressed', active ? 'true' : 'false');
      btnHorizontal.title = 'Abrir editor visual de distribución horizontal';
    }

    if (btnVertical) {
      btnVertical.disabled = !isPhone;
      const active = isPhone && activeMode === 'vertical';
      btnVertical.classList.toggle('is-active', active);
      btnVertical.setAttribute('aria-pressed', active ? 'true' : 'false');
      btnVertical.title = isPhone
        ? 'Modo vertical para teléfonos (próximamente personalizable)'
        : 'Solo disponible en teléfonos móviles';
    }

    if (stateLabel) {
      stateLabel.textContent = !isPhone
        ? 'Horizontal (Laptop)'
        : activeMode === 'vertical'
        ? 'Vertical (Móvil)'
        : 'Horizontal (Móvil)';
    }

    if (hintEl) {
      hintEl.textContent = isPhone
        ? 'Teléfono detectado: Horizontal y Vertical están habilitados. Toca "Modo horizontal" para abrir la vista del editor y mover botones o la barra del Gizmo.'
        : 'Tu laptop usa pantalla apaisada, así que toma la configuración Horizontal (el modo vertical es exclusivo para teléfonos). Toca "Modo horizontal" para abrir el editor visual de controles.';
    }
  };

  btnVertical?.addEventListener('click', () => {
    if (!isMobilePhoneDevice()) {
      syncEditorLayoutUI();
      return;
    }
    writeEditorLayoutMode('vertical', true);
    syncEditorLayoutUI();
    showToast('Modo vertical seleccionado (teléfono). Por ahora la edición visual está en Modo horizontal.');
  });

  btnHorizontal?.addEventListener('click', () => {
    const isPhone = isMobilePhoneDevice();
    writeEditorLayoutMode('horizontal', isPhone);
    syncEditorLayoutUI();
    void navigateWithPreload('./studio.html?layoutEditor=horizontal', {
      targetKind: 'studio',
      message: 'Abriendo editor de controles (Horizontal)...',
      preloadMessage: 'Verificando orientación y preparando vista previa del estudio...',
      nextBootMessage: 'Abriendo editor de controles...',
    });
  });

  window.addEventListener('resize', syncEditorLayoutUI);
  window.addEventListener('orientationchange', syncEditorLayoutUI);
  if (typeof window.matchMedia === 'function') {
    window.matchMedia('(pointer: coarse)').addEventListener?.('change', syncEditorLayoutUI);
  }

  syncEditorLayoutUI();
}

// ============================================================
// Enlaces de navegación con pantalla de carga y verificación
// ============================================================
document.getElementById('btn-settings-projects')?.addEventListener('click', (e) => {
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  e.preventDefault();
  const href = e.currentTarget.getAttribute('href') || './index.html';
  void navigateWithPreload(href, {
    targetKind: 'projects',
    message: 'Volviendo a proyectos...',
    preloadMessage: 'Verificando orientación y cargando proyectos...',
    nextBootMessage: 'Abriendo gestor de proyectos...',
  });
});

document.getElementById('btn-settings-studio')?.addEventListener('click', (e) => {
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  e.preventDefault();
  const href = e.currentTarget.getAttribute('href') || './studio.html';
  void navigateWithPreload(href, {
    targetKind: 'studio',
    message: 'Abriendo estudio 3D...',
    preloadMessage: 'Verificando orientación y cargando escena...',
    nextBootMessage: 'Abriendo estudio 3D...',
  });
});

window.addEventListener('resize', () => {
  if (_activeSection === 'tema') _renderThemeWheelFn();
});

// Arranque inicial
verifyOrientationBeforeSwitch();
initThemeSection();
initEditorSection();
bindRangeControls();
bindWebControls();
bindVirtualKeyboard();
const _scrollbarHandles = bindScrollbars(['.settings-sidebar', '.settings-content'], { axis: 'y' });
_syncScrollbarsFn = () => {
  for (const h of _scrollbarHandles) h.sync();
};

try {
  const initialSection = new URLSearchParams(window.location.search).get('section') || 'preferencias';
  setActiveSection(initialSection, { updateUrl: false });
} catch (_) {
  setActiveSection('preferencias', { updateUrl: false });
}

const _preload = isPreloadMode();
if (_preload) {
  notifyPreloadReady('settings', {
    section: _activeSection,
    orientState: mobileOrientCtrl.getDeviceState(),
  });
} else {
  requestAnimationFrame(() => finishPageBoot());
}

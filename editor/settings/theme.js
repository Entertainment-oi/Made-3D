import {
  PAINT_DEFAULT_PALETTE,
  parseHexColor,
  rgbToHex,
  hexToHsv,
  hsvToHex,
  generateColorWheelBuffer,
  polarPointOnColorWheel,
  sampleColorWheelPoint,
} from '../../src/modules/paint.js';
import { clientToLocalPoint } from '../../made3d.module.js';
import { syncRangeVisual } from '../ui/rangeControls.js';
import {
  DEFAULT_THEME_CONFIG,
  DEFAULT_APP_ICON_CONFIG,
  THEME_PRESETS,
  readThemeConfig,
  writeThemeConfig,
  readAppIconConfig,
  writeAppIconConfig,
  buildAppIconDataUri,
  applyThemeToDocument,
  applyAppIconToDocument,
  syncThemeAcrossTabs,
} from '../ui/themePreferences.js';
import { tSettings } from '../ui/languagePreferences.js';
import { showToast, settingsRuntime } from './state.js';

export function initThemeSection() {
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

  const iconGrid = document.getElementById('theme-icon-grid');
  const iconBadge = document.getElementById('theme-icon-active-badge');
  const iconPreviewLg = document.getElementById('theme-icon-preview-lg');
  const iconPreviewSm = document.getElementById('theme-icon-preview-sm');
  const iconPreviewState = document.getElementById('theme-icon-preview-state');

  let currentConfig = readThemeConfig();
  let currentIconConfig = readAppIconConfig();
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
  settingsRuntime.renderThemeWheel = renderThemeWheel;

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
      sw.style.background =
        preset.swatchGradient || `linear-gradient(135deg, ${preset.accent} 0%, ${preset.accentStrong} 100%)`;

      const meta = document.createElement('div');
      meta.className = 'theme-preset-meta';
      const title = document.createElement('strong');
      title.textContent = preset.name;
      if (preset.fontDisplay || preset.font) {
        title.style.fontFamily = preset.fontDisplay || preset.font;
      }
      if (preset.id === 'gta6') {
        title.style.fontWeight = '400';
        title.style.letterSpacing = '0.03em';
      }
      const desc = document.createElement('small');
      desc.textContent = preset.description;
      if (preset.font) {
        desc.style.fontFamily = preset.font;
      }
      meta.append(title, desc);

      btn.append(sw, meta);
      btn.addEventListener('click', () => {
        applyAndSaveTheme({ presetId: preset.id, customHex: preset.accent }, { syncHsv: true });
        showToast(`Tema aplicado: ${preset.name}`);
      });
      presetsGrid.appendChild(btn);
    }
  }

  function renderIconCards(applied) {
    if (!iconGrid) return;
    iconGrid.innerHTML = '';

    const themePalette = {
      bg: applied?.vars?.['--bg'] || '#0d0e12',
      ink: applied?.vars?.['--accent-ink'] || '#fde68a',
      accent: applied?.vars?.['--accent'] || '#f59e0b',
      accentStrong: applied?.vars?.['--accent-strong'] || '#d97706',
    };

    const createIconOptionCard = ({
      mode,
      presetId = 'amber',
      titleText,
      descText,
      palette,
      isAuto = false,
    }) => {
      const active =
        mode === 'theme'
          ? currentIconConfig.mode === 'theme'
          : currentIconConfig.mode === 'preset' && currentIconConfig.presetId === presetId;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `theme-icon-card${isAuto ? ' is-auto' : ''}${active ? ' is-active' : ''}`;
      btn.dataset.iconMode = mode;
      btn.dataset.iconPresetId = presetId;
      btn.setAttribute('role', 'radio');
      btn.setAttribute('aria-checked', active ? 'true' : 'false');

      const thumb = document.createElement('img');
      thumb.className = 'theme-icon-thumb';
      thumb.width = 34;
      thumb.height = 34;
      thumb.alt = titleText;
      thumb.src = buildAppIconDataUri(palette, {
        gradientId: `madeThumb_${isAuto ? 'auto' : presetId}`,
      });

      const meta = document.createElement('div');
      meta.className = 'theme-preset-meta';
      const title = document.createElement('strong');
      title.textContent = titleText;
      const desc = document.createElement('small');
      desc.textContent = descText;
      meta.append(title, desc);

      btn.append(thumb, meta);
      btn.addEventListener('click', () => {
        const nextIcon = writeAppIconConfig({ mode, presetId });
        currentIconConfig = nextIcon;
        const iconRes = applyAppIconToDocument(applied, nextIcon);
        syncIconUI(applied, iconRes);
        showToast(
          mode === 'theme'
            ? 'Icono sincronizado con el tema actual.'
            : `Icono cambiado a: ${titleText}`
        );
      });
      return btn;
    };

    const activePreset = THEME_PRESETS.find((p) => p.id === applied?.presetId);
    const activeThemeName = activePreset ? activePreset.name : applied?.accentHex?.toUpperCase() || '#F59E0B';
    iconGrid.appendChild(
      createIconOptionCard({
        mode: 'theme',
        presetId: applied?.presetId || 'amber',
        titleText: tSettings('theme.icon.auto'),
        descText: `${tSettings('theme.icon.autoDesc')} (${activeThemeName})`,
        palette: themePalette,
        isAuto: true,
      })
    );

    for (const preset of THEME_PRESETS) {
      iconGrid.appendChild(
        createIconOptionCard({
          mode: 'preset',
          presetId: preset.id,
          titleText: preset.name,
          descText: preset.accent.toUpperCase(),
          palette: {
            bg: preset.bg,
            ink: preset.accentInk,
            accent: preset.accent,
            accentStrong: preset.accentStrong,
          },
        })
      );
    }
  }

  function syncIconUI(applied, iconResult = null) {
    currentIconConfig = readAppIconConfig();
    const resolvedIcon = iconResult || applyAppIconToDocument(applied, currentIconConfig);
    const { palette, dataUri } = resolvedIcon;
    const isAuto = currentIconConfig.mode === 'theme';
    const badgeLabel = isAuto
      ? `${tSettings('theme.icon.auto')} (${palette.name})`
      : palette.name;

    if (iconBadge) iconBadge.textContent = badgeLabel;
    if (iconPreviewLg) iconPreviewLg.src = dataUri;
    if (iconPreviewSm) iconPreviewSm.src = dataUri;
    if (iconPreviewState) {
      iconPreviewState.textContent = isAuto
        ? `${tSettings('theme.icon.auto')} · ${palette.accent.toUpperCase()}`
        : `${palette.name} · ${palette.accent.toUpperCase()}`;
    }

    renderIconCards(applied);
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

    syncIconUI(applied, applied.appIcon);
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
    writeAppIconConfig({ ...DEFAULT_APP_ICON_CONFIG });
    applyAndSaveTheme({ ...DEFAULT_THEME_CONFIG }, { syncHsv: true });
    showToast('Tema e icono restablecidos al valor predeterminado.');
  });

  settingsRuntime.syncThemeUI = () => {
    const applied = applyThemeToDocument();
    syncThemeUI(applied, { syncHsv: true });
  };

  syncThemeAcrossTabs((applied) => {
    syncThemeUI(applied, { syncHsv: true });
  });

  if (typeof window !== 'undefined') {
    window.addEventListener('made3d:languagechange', () => {
      settingsRuntime.syncThemeUI?.();
    });
  }
}

import {
  parseHexColor,
  rgbToHex,
  hexToHsv,
  hsvToHex,
  hsvToRgb,
} from '../../src/modules/paint.js';

export const THEME_STORAGE_KEY = 'made3d_theme_config_v1';
export const APP_ICON_STORAGE_KEY = 'made3d_app_icon_v1';
export const EDITOR_LAYOUT_MODE_KEY = 'made3d_editor_layout_target_v1';

export const DEFAULT_FONT_UI =
  "'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif";
export const DEFAULT_FONT_DISPLAY = DEFAULT_FONT_UI;
export const DEFAULT_FONT_MONO =
  "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";

export const THEME_PRESETS = [
  {
    id: 'amber',
    name: 'Ámbar Studio',
    description: 'Clásico cálido de Made3D',
    accent: '#f59e0b',
    accentStrong: '#d97706',
    accentInk: '#fde68a',
    bg: '#0d0e12',
    bgElev: '#14161d',
    panel: 'rgba(20, 22, 28, 0.94)',
    panelSolid: '#16181f',
    panelHover: '#1c1f29',
    panelElev: '#1e212b',
    font: DEFAULT_FONT_UI,
    fontDisplay: DEFAULT_FONT_DISPLAY,
    mono: DEFAULT_FONT_MONO,
  },
  {
    id: 'ocean',
    name: 'Océano Cian',
    description: 'Azul frío de alto contraste',
    accent: '#38bdf8',
    accentStrong: '#0284c7',
    accentInk: '#bae6fd',
    bg: '#0a0f16',
    bgElev: '#101723',
    panel: 'rgba(17, 24, 36, 0.94)',
    panelSolid: '#131b29',
    panelHover: '#192335',
    panelElev: '#1c273b',
    font: DEFAULT_FONT_UI,
    fontDisplay: DEFAULT_FONT_DISPLAY,
    mono: DEFAULT_FONT_MONO,
  },
  {
    id: 'emerald',
    name: 'Esmeralda',
    description: 'Verde técnico equilibrado',
    accent: '#34d399',
    accentStrong: '#059669',
    accentInk: '#a7f3d0',
    bg: '#0a100e',
    bgElev: '#101916',
    panel: 'rgba(17, 27, 23, 0.94)',
    panelSolid: '#131f1b',
    panelHover: '#192823',
    panelElev: '#1c2d27',
    font: DEFAULT_FONT_UI,
    fontDisplay: DEFAULT_FONT_DISPLAY,
    mono: DEFAULT_FONT_MONO,
  },
  {
    id: 'violet',
    name: 'Amatista',
    description: 'Violeta creativo moderno',
    accent: '#a78bfa',
    accentStrong: '#7c3aed',
    accentInk: '#ddd6fe',
    bg: '#0e0c14',
    bgElev: '#151220',
    panel: 'rgba(22, 18, 34, 0.94)',
    panelSolid: '#181425',
    panelHover: '#201a31',
    panelElev: '#241e38',
    font: DEFAULT_FONT_UI,
    fontDisplay: DEFAULT_FONT_DISPLAY,
    mono: DEFAULT_FONT_MONO,
  },
  {
    id: 'crimson',
    name: 'Carmesí',
    description: 'Rosa coral energético',
    accent: '#fb7185',
    accentStrong: '#e11d48',
    accentInk: '#fecdd3',
    bg: '#120c10',
    bgElev: '#1a1217',
    panel: 'rgba(28, 19, 24, 0.94)',
    panelSolid: '#1f151b',
    panelHover: '#281b23',
    panelElev: '#2c1e27',
    font: DEFAULT_FONT_UI,
    fontDisplay: DEFAULT_FONT_DISPLAY,
    mono: DEFAULT_FONT_MONO,
  },
  {
    id: 'graphite',
    name: 'Grafito Puro',
    description: 'Neutro monocromático suave',
    accent: '#94a3b8',
    accentStrong: '#64748b',
    accentInk: '#e2e8f0',
    bg: '#0c0d10',
    bgElev: '#13151a',
    panel: 'rgba(20, 22, 27, 0.94)',
    panelSolid: '#17191f',
    panelHover: '#1e2129',
    panelElev: '#222630',
    font: DEFAULT_FONT_UI,
    fontDisplay: DEFAULT_FONT_DISPLAY,
    mono: DEFAULT_FONT_MONO,
  },
  {
    id: 'christmas',
    name: 'Navidad',
    description: 'Rojo festivo, pino y tipografía navideña',
    accent: '#ef4444',
    accentStrong: '#b91c1c',
    accentInk: '#fde08e',
    bg: '#07120d',
    bgElev: '#0d1e17',
    panel: 'rgba(13, 29, 22, 0.94)',
    panelSolid: '#0f221a',
    panelHover: '#152e23',
    panelElev: '#193629',
    swatchGradient: 'linear-gradient(135deg, #ef4444 0%, #15803d 55%, #fbbf24 100%)',
    font: "'Lora', Georgia, 'Times New Roman', serif",
    fontDisplay: "'Mountains of Christmas', 'Lora', Georgia, serif",
    mono: DEFAULT_FONT_MONO,
  },
  {
    id: 'gta6',
    name: 'GTA VI',
    description: 'Vice neón, atardecer y fuente urbana',
    accent: '#ff4da6',
    accentStrong: '#c026d3',
    accentInk: '#ffd6a5',
    bg: '#0c0814',
    bgElev: '#140d22',
    panel: 'rgba(20, 13, 34, 0.94)',
    panelSolid: '#170f26',
    panelHover: '#221638',
    panelElev: '#281a42',
    swatchGradient: 'linear-gradient(135deg, #ff4da6 0%, #8b5cf6 52%, #ff9e44 100%)',
    font: "'Chakra Petch', 'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, sans-serif",
    fontDisplay: "'Anton', 'Chakra Petch', Impact, sans-serif",
    mono: DEFAULT_FONT_MONO,
  },
];

export const DEFAULT_THEME_CONFIG = {
  presetId: 'amber',
  customHex: '#f59e0b',
};

export const DEFAULT_APP_ICON_CONFIG = {
  mode: 'theme',
  presetId: 'amber',
};

export function normalizeHexColor(raw, fallback = DEFAULT_THEME_CONFIG.customHex) {
  const str = String(raw || '').trim();
  if (!str) return fallback;
  const prefixed = str.startsWith('#') ? str : `#${str}`;
  if (!/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(prefixed)) return fallback;
  const [r, g, b] = parseHexColor(prefixed);
  return rgbToHex(r, g, b).toLowerCase();
}

function mixRgbHex(baseRgb, tintRgb, amount) {
  const t = Math.max(0, Math.min(1, Number(amount) || 0));
  const r = Math.round(baseRgb[0] + (tintRgb[0] - baseRgb[0]) * t);
  const g = Math.round(baseRgb[1] + (tintRgb[1] - baseRgb[1]) * t);
  const b = Math.round(baseRgb[2] + (tintRgb[2] - baseRgb[2]) * t);
  return rgbToHex(r, g, b);
}

function getRelativeLuminance([r, g, b]) {
  const toLin = (c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * toLin(r) + 0.7152 * toLin(g) + 0.0722 * toLin(b);
}

export function normalizeThemeConfig(raw) {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_THEME_CONFIG };
  }
  const presetId = typeof raw.presetId === 'string' ? raw.presetId.trim() : '';
  const preset = THEME_PRESETS.find((p) => p.id === presetId);
  if (preset) {
    return {
      presetId: preset.id,
      customHex: normalizeHexColor(raw.customHex, preset.accent),
    };
  }
  if (presetId === 'custom') {
    return {
      presetId: 'custom',
      customHex: normalizeHexColor(raw.customHex, DEFAULT_THEME_CONFIG.customHex),
    };
  }
  return { ...DEFAULT_THEME_CONFIG };
}

export function buildThemeCssVars(rawConfig = null) {
  const cfg = normalizeThemeConfig(rawConfig);
  const preset = THEME_PRESETS.find((p) => p.id === cfg.presetId);

  if (preset) {
    const rgb = parseHexColor(preset.accent);
    const contrast = getRelativeLuminance(rgb) > 0.36 ? '#111215' : '#f8fafc';
    return {
      presetId: preset.id,
      accentHex: preset.accent,
      vars: {
        '--accent': preset.accent,
        '--accent-strong': preset.accentStrong,
        '--accent-soft': `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, 0.16)`,
        '--accent-border': `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, 0.48)`,
        '--accent-ink': preset.accentInk,
        '--accent-contrast': contrast,
        '--bg': preset.bg,
        '--bg-elev': preset.bgElev,
        '--panel': preset.panel,
        '--panel-solid': preset.panelSolid,
        '--panel-hover': preset.panelHover,
        '--panel-elev': preset.panelElev,
        '--font': preset.font || DEFAULT_FONT_UI,
        '--font-display': preset.fontDisplay || preset.font || DEFAULT_FONT_DISPLAY,
        '--mono': preset.mono || DEFAULT_FONT_MONO,
      },
    };
  }

  const accentHex = normalizeHexColor(cfg.customHex, DEFAULT_THEME_CONFIG.customHex);
  const rgb = parseHexColor(accentHex);
  const hsv = hexToHsv(accentHex);
  const strongHex = hsvToHex(hsv.h, Math.min(1, hsv.s * 1.05), Math.max(0.18, hsv.v * 0.8));
  const [ir, ig, ib] = hsvToRgb(hsv.h, Math.max(0.18, hsv.s * 0.45), Math.max(0.92, hsv.v));
  const accentInk = rgbToHex(ir, ig, ib);
  const contrast = getRelativeLuminance(rgb) > 0.36 ? '#111215' : '#f8fafc';

  const bg = mixRgbHex([13, 14, 18], rgb, 0.04);
  const bgElev = mixRgbHex([20, 22, 29], rgb, 0.055);
  const panelSolid = mixRgbHex([22, 24, 31], rgb, 0.06);
  const panelHover = mixRgbHex([28, 31, 41], rgb, 0.08);
  const panelElev = mixRgbHex([30, 33, 43], rgb, 0.085);
  const [pr, pg, pb] = parseHexColor(panelSolid);

  return {
    presetId: 'custom',
    accentHex,
    vars: {
      '--accent': accentHex,
      '--accent-strong': strongHex,
      '--accent-soft': `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, 0.16)`,
      '--accent-border': `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, 0.48)`,
      '--accent-ink': accentInk,
      '--accent-contrast': contrast,
      '--bg': bg,
      '--bg-elev': bgElev,
      '--panel': `rgba(${pr}, ${pg}, ${pb}, 0.94)`,
      '--panel-solid': panelSolid,
      '--panel-hover': panelHover,
      '--panel-elev': panelElev,
      '--font': DEFAULT_FONT_UI,
      '--font-display': DEFAULT_FONT_DISPLAY,
      '--mono': DEFAULT_FONT_MONO,
    },
  };
}

export function readThemeConfig() {
  try {
    const raw = localStorage.getItem(THEME_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_THEME_CONFIG };
    return normalizeThemeConfig(JSON.parse(raw));
  } catch (_) {
    return { ...DEFAULT_THEME_CONFIG };
  }
}

export function writeThemeConfig(config) {
  const normalized = normalizeThemeConfig(config);
  try {
    localStorage.setItem(THEME_STORAGE_KEY, JSON.stringify(normalized));
  } catch (_) {
    /* ignore storage errors */
  }
  return normalized;
}

export function normalizeAppIconConfig(raw) {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_APP_ICON_CONFIG };
  }
  const mode = raw.mode === 'preset' ? 'preset' : 'theme';
  const rawPresetId = typeof raw.presetId === 'string' ? raw.presetId.trim() : '';
  const preset = THEME_PRESETS.find((p) => p.id === rawPresetId);
  if (mode === 'preset' && preset) {
    return {
      mode: 'preset',
      presetId: preset.id,
    };
  }
  return {
    mode: 'theme',
    presetId: preset ? preset.id : DEFAULT_APP_ICON_CONFIG.presetId,
  };
}

export function readAppIconConfig(storage = typeof localStorage !== 'undefined' ? localStorage : null) {
  if (!storage || typeof storage.getItem !== 'function') {
    return { ...DEFAULT_APP_ICON_CONFIG };
  }
  try {
    const raw = storage.getItem(APP_ICON_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_APP_ICON_CONFIG };
    return normalizeAppIconConfig(JSON.parse(raw));
  } catch (_) {
    return { ...DEFAULT_APP_ICON_CONFIG };
  }
}

export function writeAppIconConfig(
  config,
  storage = typeof localStorage !== 'undefined' ? localStorage : null
) {
  const normalized = normalizeAppIconConfig(config);
  if (storage && typeof storage.setItem === 'function') {
    try {
      storage.setItem(APP_ICON_STORAGE_KEY, JSON.stringify(normalized));
    } catch (_) {
      /* ignore storage errors */
    }
  }
  return normalized;
}

export function resolveAppIconPalette(themeResult = null, iconConfig = null) {
  const resolvedTheme = themeResult?.vars ? themeResult : buildThemeCssVars(readThemeConfig());
  const resolvedIcon = normalizeAppIconConfig(iconConfig || readAppIconConfig());
  if (resolvedIcon.mode === 'preset') {
    const preset = THEME_PRESETS.find((p) => p.id === resolvedIcon.presetId);
    if (preset) {
      return {
        mode: 'preset',
        presetId: preset.id,
        name: preset.name,
        bg: preset.bg,
        ink: preset.accentInk,
        accent: preset.accent,
        accentStrong: preset.accentStrong,
      };
    }
  }
  const activePreset = THEME_PRESETS.find((p) => p.id === resolvedTheme.presetId);
  return {
    mode: 'theme',
    presetId: resolvedTheme.presetId,
    name: activePreset ? activePreset.name : resolvedTheme.accentHex.toUpperCase(),
    bg: resolvedTheme.vars['--bg'],
    ink: resolvedTheme.vars['--accent-ink'],
    accent: resolvedTheme.vars['--accent'],
    accentStrong: resolvedTheme.vars['--accent-strong'],
  };
}

export function buildAppIconSvg(
  palette,
  { gradientId = 'madeIconGrad', ariaLabel = 'Made3D Studio Beta' } = {}
) {
  const bg = normalizeHexColor(palette?.bg, '#0d0e12');
  const ink = normalizeHexColor(palette?.ink, '#fde68a');
  const accent = normalizeHexColor(palette?.accent, '#f59e0b');
  const accentStrong = normalizeHexColor(palette?.accentStrong, '#d97706');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" role="img" aria-label="${ariaLabel}">
  <defs>
    <linearGradient id="${gradientId}" x1="140" y1="120" x2="370" y2="390" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="${ink}" />
      <stop offset="55%" stop-color="${accent}" />
      <stop offset="100%" stop-color="${accentStrong}" />
    </linearGradient>
  </defs>
  <rect width="512" height="512" rx="116" fill="${bg}" />
  <rect x="2" y="2" width="508" height="508" rx="114" fill="none" stroke="#ffffff" stroke-opacity="0.09" stroke-width="4" />
  <path d="M242,126 Q256,118 270,126 L360,178 Q374,186 374,202 V310 Q374,326 360,334 L270,386 Q256,394 242,386 L152,334 Q138,326 138,310 V202 Q138,186 152,178 Z" fill="url(#${gradientId})" />
  <path d="M138,194 L256,262 L374,194 M256,262 V394" fill="none" stroke="${bg}" stroke-width="18" stroke-linecap="round" stroke-linejoin="round" />
</svg>`;
}

export function buildAppIconDataUri(palette, options = {}) {
  const svg = buildAppIconSvg(palette, options);
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export function applyAppIconToDocument(
  themeResult = null,
  iconConfig = null,
  doc = typeof document !== 'undefined' ? document : null
) {
  const resolvedIcon = normalizeAppIconConfig(iconConfig || readAppIconConfig());
  const palette = resolveAppIconPalette(themeResult, resolvedIcon);
  const svg = buildAppIconSvg(palette);
  const dataUri = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

  if (doc) {
    try {
      if (doc.documentElement?.dataset) {
        doc.documentElement.dataset.appIconMode = resolvedIcon.mode;
        doc.documentElement.dataset.appIconPreset = palette.presetId || 'custom';
      }
      if (typeof doc.querySelectorAll === 'function') {
        for (const link of doc.querySelectorAll('link[rel="icon"]')) {
          link.setAttribute?.('href', dataUri);
          if ('href' in link) link.href = dataUri;
        }
        for (const img of doc.querySelectorAll(
          'img.hub-logo, img.settings-logo, img.boot-loader-logo, .info-brand-mark img'
        )) {
          img.setAttribute?.('src', dataUri);
          if ('src' in img) img.src = dataUri;
        }
      }
      if (typeof doc.querySelector === 'function') {
        const themeMeta = doc.querySelector('meta[name="theme-color"]');
        const metaBg = themeResult?.vars?.['--bg'] || palette.bg;
        if (themeMeta && metaBg) {
          themeMeta.setAttribute?.('content', metaBg);
        }
      }
    } catch (_) {
      /* ignore DOM errors in partial mock environments */
    }
  }

  return { iconConfig: resolvedIcon, palette, svg, dataUri };
}

export function applyThemeToDocument(
  config = null,
  doc = typeof document !== 'undefined' ? document : null
) {
  const targetDoc = doc;
  const resolvedConfig = config ? normalizeThemeConfig(config) : readThemeConfig();
  const built = buildThemeCssVars(resolvedConfig);
  if (targetDoc?.documentElement?.style) {
    const style = targetDoc.documentElement.style;
    for (const [key, val] of Object.entries(built.vars)) {
      style.setProperty(key, val);
    }
    targetDoc.documentElement.dataset.themePreset = built.presetId;
  }
  const appIcon = applyAppIconToDocument(built, null, targetDoc);
  return { config: resolvedConfig, ...built, appIcon };
}

export function syncThemeAcrossTabs(onThemeUpdated = null) {
  if (typeof window === 'undefined') return () => {};
  const refresh = () => {
    const applied = applyThemeToDocument();
    if (typeof onThemeUpdated === 'function') onThemeUpdated(applied);
  };
  const onStorage = (e) => {
    if (!e.key || e.key === THEME_STORAGE_KEY || e.key === APP_ICON_STORAGE_KEY) {
      refresh();
    }
  };
  window.addEventListener('storage', onStorage);
  window.addEventListener('pageshow', refresh);
  window.addEventListener('focus', refresh);
  return () => {
    window.removeEventListener('storage', onStorage);
    window.removeEventListener('pageshow', refresh);
    window.removeEventListener('focus', refresh);
  };
}

export function readEditorLayoutMode(
  isPhone = false,
  storage = typeof localStorage !== 'undefined' ? localStorage : null
) {
  if (!isPhone) return 'horizontal';
  if (!storage) return 'horizontal';
  try {
    const saved = storage.getItem(EDITOR_LAYOUT_MODE_KEY);
    return saved === 'vertical' ? 'vertical' : 'horizontal';
  } catch (_) {
    return 'horizontal';
  }
}

export function writeEditorLayoutMode(
  mode,
  isPhone = false,
  storage = typeof localStorage !== 'undefined' ? localStorage : null
) {
  const next = isPhone && mode === 'vertical' ? 'vertical' : 'horizontal';
  if (storage) {
    try {
      storage.setItem(EDITOR_LAYOUT_MODE_KEY, next);
    } catch (_) {
      /* ignore */
    }
  }
  return next;
}

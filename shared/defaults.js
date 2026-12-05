/**
 * Shared configuration schema, defaults, presets, i18n, storage helpers,
 * constants, and color utilities for "Better UI for Google Calendar".
 */
(function (global) {
  'use strict';

  const STORAGE_KEY = 'betterUiGCalSettings';
  const CALENDAR_ORIGIN = 'https://calendar.google.com';
  const CALENDAR_URL = 'https://calendar.google.com/';
  const CALENDAR_URL_PATTERN = 'https://calendar.google.com/*';
  const DONATE_URL = 'https://ko-fi.com/troggi1';
  const SUPPORT_EMAIL = 'troggi.info@gmail.com';

  const MSG = Object.freeze({
    CLOSE_DRAWER: 'OL_CLOSE_DRAWER',
    SWITCH_TAB: 'OL_SWITCH_TAB',
    REQUEST_EVENTS: 'OL_REQUEST_EVENTS',
    EVENTS_RESULT: 'OL_EVENTS_RESULT',
    OPEN_DRAWER: 'BETTER_UI_OPEN_DRAWER',
    EXTRACT_VISIBLE_EVENTS: 'EXTRACT_VISIBLE_EVENTS'
  });

  function getApi() {
    if (typeof browser !== 'undefined' && (browser.storage || browser.i18n)) {
      return browser;
    }
    if (typeof chrome !== 'undefined' && (chrome.storage || chrome.i18n)) {
      return chrome;
    }
    return null;
  }

  function getUiLanguage() {
    const api = getApi();
    try {
      if (api && api.i18n && typeof api.i18n.getUILanguage === 'function') {
        const lang = api.i18n.getUILanguage();
        if (lang) return lang;
      }
    } catch (e) {}
    return (typeof navigator !== 'undefined' && navigator.language) ? navigator.language : 'en';
  }

  function t(key, substitutions) {
    const api = getApi();
    try {
      if (api && api.i18n && typeof api.i18n.getMessage === 'function') {
        const subs =
          substitutions === undefined
            ? undefined
            : Array.isArray(substitutions)
              ? substitutions.map(String)
              : [String(substitutions)];
        const msg = api.i18n.getMessage(key, subs);
        if (msg) return msg;
      }
    } catch (e) {}
    return key;
  }

  function formatCount(count, oneKey, otherKey) {
    let category = count === 1 ? 'one' : 'other';
    try {
      if (typeof Intl !== 'undefined' && Intl.PluralRules) {
        category = new Intl.PluralRules(getUiLanguage()).select(count);
      }
    } catch (e) {}
    return t(category === 'one' ? oneKey : otherKey, [String(count)]);
  }

  function resolveIsDark(theme) {
    if (theme === 'dark') return true;
    if (theme === 'light') return false;
    return Boolean(
      typeof window !== 'undefined' &&
        window.matchMedia &&
        window.matchMedia('(prefers-color-scheme: dark)').matches
    );
  }

  function getDefaultEventTags() {
    return [
      { id: 'tag-work', name: 'Work', color: '#0F6CBD' },
      { id: 'tag-private', name: 'Private', color: '#107C10' },
      { id: 'tag-meeting', name: 'Meeting', color: '#5B5FC7' },
      { id: 'tag-important', name: 'Important', color: '#C50F1F' }
    ];
  }

  // Single Source of Truth for every setting: type, default, range/enum, unit, and root HTML attribute.
  const SETTINGS_SCHEMA = Object.freeze({
    enabled: { type: 'bool', default: true },

    // Design & Theme
    theme: { type: 'enum', default: 'light', options: ['light', 'dark', 'auto'] },
    headerStyle: { type: 'enum', default: 'accent-bar', options: ['accent-bar', 'neutral'], rootAttr: 'data-ol-header' },
    accentColor: { type: 'hex', default: '#0F6CBD' },
    fontFamily: { type: 'enum', default: 'segoe', options: ['segoe', 'system', 'google'], rootAttr: 'data-ol-font' },
    borderRadius: { type: 'int', default: 4, min: 0, max: 12, unit: ' px' },
    density: { type: 'enum', default: 'standard', options: ['compact', 'standard', 'comfortable'], rootAttr: 'data-ol-density' },

    // Events
    eventStyle: { type: 'enum', default: 'rich-bar', options: ['soft-bar', 'rich-bar', 'solid'], rootAttr: 'data-ol-event-style' },
    eventBarWidth: { type: 'int', default: 4, min: 2, max: 6, unit: ' px' },
    eventFontSize: { type: 'int', default: 12, min: 10, max: 15, unit: ' px' },
    eventBoldTitle: { type: 'bool', default: true, rootAttr: 'data-ol-event-bold' },
    eventHoverLift: { type: 'bool', default: true, rootAttr: 'data-ol-event-hover' },
    dimPastEvents: { type: 'bool', default: true, rootAttr: 'data-ol-dim-past' },
    enableEventTags: { type: 'bool', default: true },
    eventTags: { type: 'tags', default: getDefaultEventTags },
    tintAllDayColumns: { type: 'bool', default: true, rootAttr: 'data-ol-allday-tint' },
    allDayTintStrength: { type: 'int', default: 11, min: 4, max: 24, unit: ' %' },

    // Calendar & Grid
    selectBeforeCreate: { type: 'bool', default: false },
    enableDaySelection: { type: 'bool', default: true, rootAttr: 'data-ol-day-select' },
    disableMonthScroll: { type: 'bool', default: true },
    workingHoursEnabled: { type: 'bool', default: true, rootAttr: 'data-ol-working-hours' },
    workStartHour: { type: 'int', default: 8, min: 0, max: 23 },
    workEndHour: { type: 'int', default: 18, min: 1, max: 24 },
    highlightToday: { type: 'bool', default: true, rootAttr: 'data-ol-highlight-today' },
    shadeWeekends: { type: 'bool', default: true, rootAttr: 'data-ol-shade-weekends' },
    shadedDays: { type: 'weekdays', default: () => [0, 6] },
    weekendShadeColorMode: { type: 'enum', default: 'auto', options: ['auto', 'custom'] },
    weekendShadeColor: { type: 'hex', default: '#8A8886' },
    weekendShadeStrength: { type: 'int', default: 6, min: 2, max: 24, unit: ' %' },
    nowLineProminent: { type: 'bool', default: false, rootAttr: 'data-ol-now-prominent' },
    nowLineColor: { type: 'enum', default: 'red', options: ['accent', 'red', 'custom'] },
    nowLineCustomColor: { type: 'hex', default: '#D13438' },
    nowLineThickness: { type: 'int', default: 2, min: 1, max: 6, unit: ' px' },
    crispGridLines: { type: 'bool', default: false, rootAttr: 'data-ol-crisp-grid' },

    // Interface & Cleanup
    showActionToolbar: { type: 'bool', default: true, rootAttr: 'data-ol-ribbon' },
    accentCreateButton: { type: 'bool', default: true, rootAttr: 'data-ol-create-btn' },
    compactHeader: { type: 'bool', default: true, rootAttr: 'data-ol-compact-header' },
    highlightMiniCalRange: { type: 'bool', default: true, rootAttr: 'data-ol-minical-range' },
    linkSettingsInGearMenu: { type: 'bool', default: false, rootAttr: 'data-ol-gear-settings' },
    hideUpgradeButton: { type: 'bool', default: true, rootAttr: 'data-ol-hide-upgrade' },
    hideRightPanel: { type: 'bool', default: true, rootAttr: 'data-ol-hide-right' },
    hideMeetPeople: { type: 'bool', default: true, rootAttr: 'data-ol-hide-meet' },
    hideHelpButton: { type: 'bool', default: true, rootAttr: 'data-ol-hide-help' },
    hideGeminiButton: { type: 'bool', default: false, rootAttr: 'data-ol-hide-gemini' },
    hideGoogleApps: { type: 'bool', default: false, rootAttr: 'data-ol-hide-apps' },
    hideMiniCalendar: { type: 'bool', default: false, rootAttr: 'data-ol-hide-minical' },

    // Extras & Advanced
    enableExportTool: { type: 'bool', default: true, rootAttr: 'data-ol-export' },
    pinnedToolbarMode: { type: 'bool', default: false },
    pinnedFocusExisting: { type: 'bool', default: false },
    showLiveDateIcon: { type: 'bool', default: true },
    customCss: { type: 'string', default: '' }
  });

  function buildDefaultSettings() {
    const out = {};
    for (const [key, spec] of Object.entries(SETTINGS_SCHEMA)) {
      out[key] = typeof spec.default === 'function' ? spec.default() : spec.default;
    }
    return out;
  }

  const DEFAULT_SETTINGS = Object.freeze(buildDefaultSettings());

  const ACCENT_PRESETS = [
    { nameKey: 'accentDefaultBlue', hex: '#0F6CBD' },
    { nameKey: 'accentClassicBlue', hex: '#0078D4' },
    { nameKey: 'accentIndigo', hex: '#5B5FC7' },
    { nameKey: 'accentEmerald', hex: '#107C10' },
    { nameKey: 'accentTeal', hex: '#038387' },
    { nameKey: 'accentCoral', hex: '#D83B01' },
    { nameKey: 'accentCrimson', hex: '#C50F1F' },
    { nameKey: 'accentSlate', hex: '#4A5459' }
  ];

  // Presets specify ONLY the visual properties they customize (preserving user tags, tools & behavior).
  const PRESETS = {
    'classic-blue': {
      labelKey: 'presetClassicBlue',
      settings: {
        theme: 'light',
        headerStyle: 'accent-bar',
        accentColor: '#0078D4',
        fontFamily: 'segoe',
        borderRadius: 4,
        density: 'standard',
        eventStyle: 'soft-bar',
        eventBarWidth: 4,
        weekendShadeStrength: 6
      }
    },
    'modern-light': {
      labelKey: 'presetModernLight',
      settings: {
        theme: 'light',
        headerStyle: 'neutral',
        accentColor: '#0F6CBD',
        fontFamily: 'segoe',
        borderRadius: 6,
        density: 'standard',
        eventStyle: 'soft-bar',
        eventBarWidth: 4,
        weekendShadeStrength: 5
      }
    },
    'dark-pro': {
      labelKey: 'presetDarkPro',
      settings: {
        theme: 'dark',
        headerStyle: 'neutral',
        accentColor: '#479EF5',
        fontFamily: 'segoe',
        borderRadius: 5,
        density: 'standard',
        eventStyle: 'rich-bar',
        eventBarWidth: 4,
        weekendShadeStrength: 7
      }
    },
    'minimal-focus': {
      labelKey: 'presetMinimalFocus',
      settings: {
        theme: 'auto',
        headerStyle: 'neutral',
        accentColor: '#0F6CBD',
        fontFamily: 'segoe',
        borderRadius: 6,
        density: 'compact',
        eventStyle: 'soft-bar',
        eventBarWidth: 3,
        weekendShadeStrength: 5,
        workStartHour: 9,
        workEndHour: 17,
        hideGoogleApps: true,
        hideGeminiButton: true
      }
    }
  };

  function clamp(num, min, max) {
    return Math.min(max, Math.max(min, num));
  }

  function sanitizeBool(val, def) {
    if (typeof val === 'boolean') return val;
    if (val === 'true' || val === 1 || val === '1') return true;
    if (val === 'false' || val === 0 || val === '0' || val === '') return false;
    return def;
  }

  function sanitizeSettings(raw) {
    const input = raw && typeof raw === 'object' ? raw : {};
    const clean = {};

    for (const [key, spec] of Object.entries(SETTINGS_SCHEMA)) {
      const hasVal = Object.prototype.hasOwnProperty.call(input, key);
      const val = hasVal ? input[key] : undefined;

      if (spec.type === 'bool') {
        clean[key] = hasVal ? sanitizeBool(val, spec.default) : spec.default;
      } else if (spec.type === 'enum') {
        clean[key] = spec.options.includes(val) ? val : spec.default;
      } else if (spec.type === 'hex') {
        clean[key] = /^#[0-9a-fA-F]{6}$/.test(String(val || '')) ? String(val) : spec.default;
      } else if (spec.type === 'int') {
        const parsed = typeof val === 'number' ? val : parseInt(val, 10);
        clean[key] = Number.isFinite(parsed) ? clamp(Math.round(parsed), spec.min, spec.max) : spec.default;
      } else if (spec.type === 'weekdays') {
        if (Array.isArray(val)) {
          const uniq = new Set();
          for (const d of val) {
            const n = typeof d === 'number' ? d : parseInt(d, 10);
            if (Number.isInteger(n) && n >= 0 && n <= 6) uniq.add(n);
          }
          clean[key] = Array.from(uniq).sort((a, b) => a - b);
        } else {
          clean[key] = spec.default();
        }
      } else if (spec.type === 'tags') {
        if (Array.isArray(val)) {
          clean[key] = val
            .filter((item) => item && typeof item.name === 'string')
            .map((item, idx) => ({
              id: typeof item.id === 'string' && item.id ? item.id : `tag-${idx}-${Date.now()}`,
              name: item.name.replace(/[\[\]]/g, '').trim().slice(0, 28),
              color: /^#[0-9a-fA-F]{6}$/.test(String(item.color || '')) ? item.color : '#0F6CBD'
            }))
            .filter((item) => item.name.length > 0);
        } else {
          clean[key] = getDefaultEventTags();
        }
      } else if (spec.type === 'string') {
        clean[key] = typeof val === 'string' ? val : spec.default;
      }
    }

    if (clean.workEndHour <= clean.workStartHour) {
      clean.workEndHour = Math.min(24, clean.workStartHour + 1);
    }

    return clean;
  }

  async function loadSettings() {
    const api = getApi();
    if (!api) return sanitizeSettings({});
    try {
      const result = await api.storage.local.get(STORAGE_KEY);
      return sanitizeSettings(result ? result[STORAGE_KEY] : {});
    } catch (err) {
      return sanitizeSettings({});
    }
  }

  async function saveSettings(settings) {
    const clean = sanitizeSettings(settings);
    const api = getApi();
    if (!api) return clean;
    try {
      await api.storage.local.set({ [STORAGE_KEY]: clean });
    } catch (err) {
      // Ignore storage write errors in restricted contexts
    }
    return clean;
  }

  // --- Color Utilities ---

  function hexToRgb(hex) {
    if (!hex || typeof hex !== 'string') return { r: 15, g: 108, b: 189 };
    const clean = hex.replace('#', '').trim();
    if (clean.length === 3) {
      return {
        r: parseInt(clean[0] + clean[0], 16),
        g: parseInt(clean[1] + clean[1], 16),
        b: parseInt(clean[2] + clean[2], 16)
      };
    }
    if (clean.length !== 6) return { r: 15, g: 108, b: 189 };
    return {
      r: parseInt(clean.slice(0, 2), 16),
      g: parseInt(clean.slice(2, 4), 16),
      b: parseInt(clean.slice(4, 6), 16)
    };
  }

  function parseCssColor(str) {
    if (!str || typeof str !== 'string') return null;
    const trimmed = str.trim();
    if (trimmed === 'transparent' || trimmed === 'rgba(0, 0, 0, 0)') return null;
    if (trimmed.startsWith('#')) return hexToRgb(trimmed);
    const match = trimmed.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?\s*\)/i);
    if (!match) return null;
    const a = match[4] !== undefined ? parseFloat(match[4]) : 1;
    if (a < 0.05) return null;
    return {
      r: parseInt(match[1], 10),
      g: parseInt(match[2], 10),
      b: parseInt(match[3], 10)
    };
  }

  function rgbToHex({ r, g, b }) {
    const toHex = (v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0');
    return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
  }

  function mixRgb(c1, c2, ratio) {
    return {
      r: c1.r * (1 - ratio) + c2.r * ratio,
      g: c1.g * (1 - ratio) + c2.g * ratio,
      b: c1.b * (1 - ratio) + c2.b * ratio
    };
  }

  function relativeLuminance({ r, g, b }) {
    const normalize = (v) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * normalize(r) + 0.7152 * normalize(g) + 0.0722 * normalize(b);
  }

  function deriveAccentPalette(hex, isDark) {
    const base = hexToRgb(hex);
    const white = { r: 255, g: 255, b: 255 };
    const black = { r: 0, g: 0, b: 0 };
    const darkSurface = { r: 31, g: 31, b: 31 };

    const hover = isDark ? mixRgb(base, white, 0.14) : mixRgb(base, black, 0.14);
    const active = isDark ? mixRgb(base, white, 0.24) : mixRgb(base, black, 0.24);
    const soft = isDark ? mixRgb(darkSurface, base, 0.22) : mixRgb(white, base, 0.12);
    const softHover = isDark ? mixRgb(darkSurface, base, 0.30) : mixRgb(white, base, 0.19);
    const headerBg = isDark ? mixRgb(base, black, 0.38) : base;
    const onAccent = relativeLuminance(base) > 0.45 ? '#1B1A19' : '#FFFFFF';
    const onHeader = relativeLuminance(headerBg) > 0.45 ? '#1B1A19' : '#FFFFFF';

    return {
      base: rgbToHex(base),
      rgb: `${base.r}, ${base.g}, ${base.b}`,
      hover: rgbToHex(hover),
      active: rgbToHex(active),
      soft: rgbToHex(soft),
      softHover: rgbToHex(softHover),
      headerBg: rgbToHex(headerBg),
      onAccent,
      onHeader
    };
  }

  /**
   * Derives Fluent event card colors (strong left bar + tinted fill + legible text)
   * from an event's original RGB color.
   */
  function deriveEventColors(rgb, isDark, eventStyle) {
    const white = { r: 255, g: 255, b: 255 };
    const black = { r: 0, g: 0, b: 0 };
    const darkBase = { r: 28, g: 28, b: 30 };

    if (eventStyle === 'solid') {
      const bar = isDark ? mixRgb(rgb, white, 0.25) : mixRgb(rgb, black, 0.25);
      const text = relativeLuminance(rgb) > 0.42 ? '#1B1A19' : '#FFFFFF';
      return {
        bar: rgbToHex(bar),
        bg: rgbToHex(rgb),
        bgHover: rgbToHex(isDark ? mixRgb(rgb, white, 0.1) : mixRgb(rgb, black, 0.1)),
        text,
        subtext: text === '#FFFFFF' ? 'rgba(255,255,255,0.88)' : 'rgba(27,26,25,0.80)'
      };
    }

    const isRich = eventStyle === 'rich-bar';
    if (isDark) {
      const bar = mixRgb(rgb, white, 0.18);
      const bg = mixRgb(darkBase, rgb, isRich ? 0.36 : 0.24);
      const bgHover = mixRgb(darkBase, rgb, isRich ? 0.46 : 0.33);
      const text = mixRgb(rgb, white, 0.78);
      const subtext = mixRgb(rgb, white, 0.62);
      return {
        bar: rgbToHex(bar),
        bg: rgbToHex(bg),
        bgHover: rgbToHex(bgHover),
        text: rgbToHex(text),
        subtext: rgbToHex(subtext)
      };
    } else {
      const bar = mixRgb(rgb, black, 0.08);
      const bg = mixRgb(white, rgb, isRich ? 0.24 : 0.15);
      const bgHover = mixRgb(white, rgb, isRich ? 0.33 : 0.23);
      const text = mixRgb(rgb, black, 0.56);
      const subtext = mixRgb(rgb, black, 0.42);
      return {
        bar: rgbToHex(bar),
        bg: rgbToHex(bg),
        bgHover: rgbToHex(bgHover),
        text: rgbToHex(text),
        subtext: rgbToHex(subtext)
      };
    }
  }

  global.BetterUiConfig = {
    STORAGE_KEY,
    CALENDAR_ORIGIN,
    CALENDAR_URL,
    CALENDAR_URL_PATTERN,
    DONATE_URL,
    SUPPORT_EMAIL,
    MSG,
    SETTINGS_SCHEMA,
    DEFAULT_SETTINGS,
    ACCENT_PRESETS,
    PRESETS,
    getApi,
    getUiLanguage,
    t,
    formatCount,
    resolveIsDark,
    getDefaultEventTags,
    sanitizeSettings,
    loadSettings,
    saveSettings,
    hexToRgb,
    parseCssColor,
    rgbToHex,
    mixRgb,
    relativeLuminance,
    deriveAccentPalette,
    deriveEventColors
  };
})(typeof window !== 'undefined' ? window : globalThis);

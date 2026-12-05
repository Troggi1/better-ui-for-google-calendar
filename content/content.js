/**
 * Content script for "Better UI for Google Calendar".
 * - Top Action Toolbar (+ New event, Day, Week, Month, Year, Schedule, Export, Settings)
 * - Clickable Day Selection & optional Select-Before-Create time-slot marking
 * - Transparent All-Day Event Day/Column Tinting & customizable Weekday Shading
 * - Event Tags picker & color override, Mini-Calendar visible-range highlight
 * - Gear menu integration, Slide-over Settings Drawer, and visible event extraction
 */
(function () {
  'use strict';

  const cfg = window.BetterUiConfig;
  if (!cfg) return;

  const CUSTOM_CSS_ID = 'ol-gcal-custom-css';
  const RIBBON_ID = 'ol-action-ribbon';
  const DRAWER_ID = 'ol-settings-drawer';
  const BACKDROP_ID = 'ol-settings-backdrop';
  const BRIDGE_ID = 'ol-selected-day-bridge';
  const SLOT_SEL_ID = 'ol-slot-selection';
  const SELECTED_DATE_KEY = 'ol_selected_date';

  let currentSettings = cfg.sanitizeSettings({});
  let observer = null;
  let scheduledFrame = null;
  let mediaQuery = null;
  let isEnhancing = false;
  let selectedDate = null; // { year, month, day, ymd }
  let selectedTimeRange = null; // { year, month, day, ymd, startMin, endMin }
  let isDraggingSlot = false;
  let dragSlotCol = null;
  let dragAnchorSlot = 0;
  let allowNativeGridCreate = false;
  let suppressGridClickUntil = 0;
  let lastMonthSelectAt = 0;
  let monthPointerHandled = false;
  let midnightTimer = null;

  // ---------- Date Utilities (Locale-Independent) ----------

  function decodeDateKey(rawKey) {
    const key = parseInt(rawKey, 10);
    if (Number.isNaN(key) || key <= 0) return null;
    const day = key & 31;
    const month = (key >> 5) & 15;
    const year = (key >> 9) + 1970;
    if (month < 1 || month > 12 || day < 1 || day > 31 || year < 1970 || year > 2100) {
      return null;
    }
    return new Date(year, month - 1, day);
  }

  function toYmd(year, month1To12, day) {
    return `${year}-${month1To12}-${day}`;
  }

  function dateToYmd(date) {
    return toYmd(date.getFullYear(), date.getMonth() + 1, date.getDate());
  }

  function getTodayParts() {
    const now = new Date();
    return {
      year: now.getFullYear(),
      month: now.getMonth(),
      day: now.getDate(),
      ymd: toYmd(now.getFullYear(), now.getMonth() + 1, now.getDate()),
      midnightMs: new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
    };
  }

  const MONTH_NAME_MAP = {
    januar: 1, jan: 1, january: 1,
    februar: 2, feb: 2, february: 2,
    märz: 3, maerz: 3, mrz: 3, mar: 3, march: 3,
    april: 4, apr: 4,
    mai: 5, may: 5,
    juni: 6, jun: 6, june: 6,
    juli: 7, jul: 7, july: 7,
    august: 8, aug: 8,
    september: 9, sep: 9, sept: 9,
    oktober: 10, okt: 10, oct: 10, october: 10,
    november: 11, nov: 11,
    dezember: 12, dez: 12, dec: 12, december: 12
  };

  function parseMonthYearTitle(text) {
    if (!text) return null;
    const clean = text.trim().toLowerCase().replace(/\./g, '');
    const m = clean.match(/([a-zäöüß]+)\s+(\d{4})/);
    if (!m) return null;
    const month = MONTH_NAME_MAP[m[1]];
    const year = parseInt(m[2], 10);
    if (!month || Number.isNaN(year)) return null;
    return { year, month };
  }

  function parseLocalizedDateLabel(label) {
    if (!label) return null;
    const lower = label.toLowerCase();

    let m = lower.match(/(\d{1,2})\.?\s+([a-zäöüß]+)\.?\s+(\d{4})/);
    if (m) {
      const day = parseInt(m[1], 10);
      const month = MONTH_NAME_MAP[m[2]];
      const year = parseInt(m[3], 10);
      if (month && day >= 1 && day <= 31 && year >= 1970 && year <= 2100) {
        return toYmd(year, month, day);
      }
    }

    m = lower.match(/([a-zäöüß]+)\.?\s+(\d{1,2}),?\s+(\d{4})/);
    if (m) {
      const month = MONTH_NAME_MAP[m[1]];
      const day = parseInt(m[2], 10);
      const year = parseInt(m[3], 10);
      if (month && day >= 1 && day <= 31 && year >= 1970 && year <= 2100) {
        return toYmd(year, month, day);
      }
    }

    return null;
  }

  function parseCompactIsoDate(str) {
    if (!str) return null;
    let m = str.match(/^(\d{4})(\d{2})(\d{2})$/);
    if (m) return toYmd(parseInt(m[1], 10), parseInt(m[2], 10), parseInt(m[3], 10));
    m = str.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
    if (m) return toYmd(parseInt(m[1], 10), parseInt(m[2], 10), parseInt(m[3], 10));
    return null;
  }

  function saveSelectedDate(obj) {
    selectedDate = obj;
    try {
      if (obj) sessionStorage.setItem(SELECTED_DATE_KEY, JSON.stringify(obj));
      else sessionStorage.removeItem(SELECTED_DATE_KEY);
    } catch (e) {}
  }

  function loadSelectedDate() {
    try {
      const raw = sessionStorage.getItem(SELECTED_DATE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (parsed && parsed.year && parsed.month && parsed.day && parsed.ymd) return parsed;
    } catch (e) {}
    return null;
  }

  function detectGoogleView() {
    const path = (window.location.pathname || '').toLowerCase();
    if (/\/r\/day(\/|$)/.test(path)) return 'day';
    if (/\/r\/week(\/|$)/.test(path)) return 'week';
    if (/\/r\/month(\/|$)/.test(path)) return 'month';
    if (/\/r\/customday(\/|$)/.test(path)) return 'custom';
    if (/\/r\/agenda(\/|$)/.test(path)) return 'agenda';
    if (/\/r\/year(\/|$)/.test(path)) return 'year';

    const switcher = findNativeViewSwitcherButton();
    if (switcher) {
      const txt = (switcher.textContent || '').trim().toLowerCase();
      if (txt === 'tag' || txt === 'day') return 'day';
      if (txt === 'woche' || txt === 'week') return 'week';
      if (txt === 'monat' || txt === 'month') return 'month';
      if (txt === 'jahr' || txt === 'year') return 'year';
      if (txt === 'terminübersicht' || txt === 'schedule' || txt === 'agenda') return 'agenda';
    }
    return 'week';
  }

  function detectCurrentView() {
    return detectGoogleView();
  }

  // ---------- Apply Settings to <html> Attributes & CSS Variables ----------

  function applyRootSettings(settings) {
    currentSettings = cfg.sanitizeSettings(settings);
    const root = document.documentElement;
    if (!root) return;

    if (!currentSettings.enabled) {
      root.removeAttribute('data-ol-enabled');
      removeCustomCss();
      removeRibbon();
      clearDynamicDomDecorations();
      enhanceGearSettingsMenu();
      return;
    }

    const isDark = cfg.resolveIsDark(currentSettings.theme);
    const palette = cfg.deriveAccentPalette(currentSettings.accentColor, isDark);

    root.setAttribute('data-ol-enabled', 'true');
    root.setAttribute('data-ol-theme', isDark ? 'dark' : 'light');

    // Sync all schema-declared HTML root attributes automatically from SETTINGS_SCHEMA
    for (const [key, spec] of Object.entries(cfg.SETTINGS_SCHEMA)) {
      if (!spec.rootAttr) continue;
      const val = spec.type === 'bool' ? String(Boolean(currentSettings[key])) : String(currentSettings[key]);
      root.setAttribute(spec.rootAttr, val);
    }

    const s = root.style;
    s.setProperty('--ol-accent', palette.base);
    s.setProperty('--ol-accent-rgb', palette.rgb);
    s.setProperty('--ol-accent-hover', palette.hover);
    s.setProperty('--ol-accent-active', palette.active);
    s.setProperty('--ol-accent-soft', palette.soft);
    s.setProperty('--ol-accent-soft-hover', palette.softHover);
    s.setProperty('--ol-on-accent', palette.onAccent);
    s.setProperty('--ol-header-bg', palette.headerBg);
    s.setProperty('--ol-on-header', palette.onHeader);

    s.setProperty('--ol-radius', `${currentSettings.borderRadius}px`);
    s.setProperty('--ol-radius-lg', `${Math.min(14, currentSettings.borderRadius + 4)}px`);
    s.setProperty('--ol-event-bar-w', `${currentSettings.eventBarWidth}px`);
    s.setProperty('--ol-event-font-size', `${currentSettings.eventFontSize}px`);
    const wkAlpha = (currentSettings.weekendShadeStrength / 100).toFixed(3);
    s.setProperty('--ol-weekend-alpha', String(wkAlpha));
    if (currentSettings.weekendShadeColorMode === 'custom') {
      const wrgb = cfg.hexToRgb(currentSettings.weekendShadeColor);
      s.setProperty('--ol-weekend-bg', `rgba(${wrgb.r}, ${wrgb.g}, ${wrgb.b}, ${wkAlpha})`);
    } else {
      s.removeProperty('--ol-weekend-bg');
    }
    s.setProperty('--ol-allday-alpha', String((currentSettings.allDayTintStrength / 100).toFixed(3)));

    const startPct = (currentSettings.workStartHour / 24) * 100;
    const endPct = (currentSettings.workEndHour / 24) * 100;
    s.setProperty('--ol-work-start-pct', `${startPct.toFixed(3)}%`);
    s.setProperty('--ol-work-end-pct', `${endPct.toFixed(3)}%`);

    let nowColor = palette.base;
    if (currentSettings.nowLineColor === 'red') nowColor = '#D13438';
    else if (currentSettings.nowLineColor === 'custom') nowColor = currentSettings.nowLineCustomColor;
    s.setProperty('--ol-now-color', nowColor);
    s.setProperty('--ol-now-thickness', `${currentSettings.nowLineThickness}px`);
    s.setProperty('--ol-now-dot-size', `${Math.max(10, currentSettings.nowLineThickness * 2 + 8)}px`);

    applyCustomCss(currentSettings.customCss);
    scheduleEnhanceDom(true);
  }

  function applyCustomCss(cssText) {
    let styleEl = document.getElementById(CUSTOM_CSS_ID);
    const trimmed = (cssText || '').trim();
    if (!trimmed) {
      if (styleEl) styleEl.remove();
      return;
    }
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = CUSTOM_CSS_ID;
      (document.head || document.documentElement).appendChild(styleEl);
    }
    if (styleEl.textContent !== trimmed) {
      styleEl.textContent = trimmed;
    }
  }

  function removeCustomCss() {
    const styleEl = document.getElementById(CUSTOM_CSS_ID);
    if (styleEl) styleEl.remove();
  }

  function clearDynamicDomDecorations() {
    document.querySelectorAll('[data-ol-event-styled="true"]').forEach((el) => {
      el.removeAttribute('data-ol-event-styled');
      el.removeAttribute('data-ol-month-event');
      el.removeAttribute('data-ol-past');
      if (el.dataset.olYShift) {
        el.style.removeProperty('transform');
        delete el.dataset.olYShift;
      }
      if (el.dataset.olOrigZ !== undefined) {
        if (el.dataset.olOrigZ) el.style.zIndex = el.dataset.olOrigZ;
        else el.style.removeProperty('z-index');
        delete el.dataset.olOrigZ;
      }
      el.style.removeProperty('--ol-ev-bar');
      el.style.removeProperty('--ol-ev-bg');
      el.style.removeProperty('--ol-ev-bg-hover');
      el.style.removeProperty('--ol-ev-text');
      el.style.removeProperty('--ol-ev-subtext');
    });
    document.querySelectorAll('[data-ol-mini-selected], [data-ol-mini-today], [data-ol-mini-user-selected]').forEach((el) => {
      el.removeAttribute('data-ol-mini-selected');
      el.removeAttribute('data-ol-mini-cap');
      el.removeAttribute('data-ol-mini-today');
      el.removeAttribute('data-ol-mini-user-selected');
    });
    document.querySelectorAll('[data-ol-user-selected], [data-ol-allday-tinted]').forEach((el) => {
      el.removeAttribute('data-ol-user-selected');
      el.removeAttribute('data-ol-allday-tinted');
      el.style.removeProperty('--ol-allday-tint');
      el.style.removeProperty('--ol-allday-bar');
    });
    const bridge = document.getElementById(BRIDGE_ID);
    if (bridge) bridge.remove();
    const slotSel = document.getElementById(SLOT_SEL_ID);
    if (slotSel) slotSel.remove();
  }

  // ---------- Top Action Ribbon ----------

  function createSvgIcon(shapes) {
    const svgNS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('viewBox', '0 0 20 20');
    svg.setAttribute('stroke-width', '1.6');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    for (const [tag, attrs] of shapes) {
      const node = document.createElementNS(svgNS, tag);
      for (const [k, v] of Object.entries(attrs)) {
        node.setAttribute(k, v);
      }
      svg.appendChild(node);
    }
    return svg;
  }

  function buildRibbonButton({ id, label, iconShapes, className, onClick, viewKey }) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `ol-ribbon-btn ${className || ''}`.trim();
    if (id) btn.id = id;
    if (viewKey) btn.dataset.olView = viewKey;
    if (iconShapes) btn.appendChild(createSvgIcon(iconShapes));
    const span = document.createElement('span');
    span.textContent = label;
    btn.appendChild(span);
    btn.addEventListener('click', onClick);
    return btn;
  }

  function ensureActionRibbon() {
    if (!currentSettings.showActionToolbar) {
      removeRibbon();
      return;
    }

    let ribbon = document.getElementById(RIBBON_ID);
    if (!ribbon) {
      const header = document.querySelector('header[role="banner"]');
      if (!header) return;

      ribbon = document.createElement('div');
      ribbon.id = RIBBON_ID;
      ribbon.setAttribute('role', 'toolbar');
      ribbon.setAttribute('aria-label', cfg.t('ribbonAriaLabel'));

      const gNew = document.createElement('div');
      gNew.className = 'ol-ribbon-group';
      gNew.appendChild(buildRibbonButton({
        id: 'ol-btn-new-event',
        label: cfg.t('ribbonNewEvent'),
        className: 'ol-primary',
        iconShapes: [['path', { d: 'M10 4v12M4 10h12' }]],
        onClick: triggerNewEventDirect
      }));

      const div1 = document.createElement('div');
      div1.className = 'ol-ribbon-divider';

      const gViews = document.createElement('div');
      gViews.className = 'ol-ribbon-group';

      gViews.appendChild(buildRibbonButton({
        label: cfg.t('ribbonDay'),
        viewKey: 'day',
        iconShapes: [
          ['rect', { x: '3', y: '4', width: '14', height: '13', rx: '2' }],
          ['path', { d: 'M3 8h14M7 2.5v3M13 2.5v3' }]
        ],
        onClick: () => switchCalendarView('day')
      }));

      gViews.appendChild(buildRibbonButton({
        label: cfg.t('ribbonWeek'),
        viewKey: 'week',
        iconShapes: [
          ['rect', { x: '3', y: '4', width: '14', height: '13', rx: '2' }],
          ['path', { d: 'M3 8h14M6.5 8v9M10 8v9M13.5 8v9' }]
        ],
        onClick: () => switchCalendarView('week')
      }));

      gViews.appendChild(buildRibbonButton({
        label: cfg.t('ribbonMonth'),
        viewKey: 'month',
        iconShapes: [
          ['rect', { x: '3', y: '4', width: '14', height: '13', rx: '2' }],
          ['path', { d: 'M3 8h14M3 12.5h14M7.5 8v9M12.5 8v9' }]
        ],
        onClick: () => switchCalendarView('month')
      }));

      gViews.appendChild(buildRibbonButton({
        label: cfg.t('ribbonYear'),
        viewKey: 'year',
        iconShapes: [
          ['rect', { x: '3', y: '3.5', width: '5.5', height: '5.5', rx: '1.2' }],
          ['rect', { x: '11.5', y: '3.5', width: '5.5', height: '5.5', rx: '1.2' }],
          ['rect', { x: '3', y: '11', width: '5.5', height: '5.5', rx: '1.2' }],
          ['rect', { x: '11.5', y: '11', width: '5.5', height: '5.5', rx: '1.2' }]
        ],
        onClick: () => switchCalendarView('year')
      }));

      gViews.appendChild(buildRibbonButton({
        label: cfg.t('ribbonAgenda'),
        viewKey: 'agenda',
        iconShapes: [
          ['path', { d: 'M7 5.5h10M7 10h10M7 14.5h10' }],
          ['circle', { cx: '4', cy: '5.5', r: '1' }],
          ['circle', { cx: '4', cy: '10', r: '1' }],
          ['circle', { cx: '4', cy: '14.5', r: '1' }]
        ],
        onClick: () => switchCalendarView('agenda')
      }));

      const spacer = document.createElement('div');
      spacer.className = 'ol-ribbon-spacer';

      const gRight = document.createElement('div');
      gRight.className = 'ol-ribbon-group';
      gRight.appendChild(buildRibbonButton({
        id: 'ol-btn-export',
        label: cfg.t('ribbonExport'),
        className: 'ol-subtle',
        iconShapes: [
          ['path', { d: 'M10 3v9M6.5 8.5L10 12l3.5-3.5' }],
          ['path', { d: 'M4 14v2a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1v-2' }]
        ],
        onClick: () => openSettingsDrawer('extras')
      }));
      gRight.appendChild(buildRibbonButton({
        id: 'ol-btn-settings',
        label: cfg.t('settingsTitle'),
        className: 'ol-subtle',
        iconShapes: [
          ['circle', { cx: '10', cy: '10', r: '2.6' }],
          ['path', { d: 'M10 3v1.6M10 15.4V17M3 10h1.6M15.4 10H17M5.05 5.05l1.13 1.13M13.82 13.82l1.13 1.13M14.95 5.05l-1.13 1.13M6.18 13.82l-1.13 1.13' }]
        ],
        onClick: () => openSettingsDrawer('design')
      }));

      ribbon.append(gNew, div1, gViews, spacer, gRight);

      let anchor = header;
      while (
        anchor.parentElement &&
        anchor.parentElement !== document.body &&
        anchor.parentElement.children.length === 1
      ) {
        anchor = anchor.parentElement;
      }
      anchor.insertAdjacentElement('afterend', ribbon);
    }

    updateRibbonActiveState();
  }

  function removeRibbon() {
    const ribbon = document.getElementById(RIBBON_ID);
    if (ribbon) ribbon.remove();
  }

  function updateRibbonActiveState() {
    const ribbon = document.getElementById(RIBBON_ID);
    const active = detectCurrentView();
    if (ribbon) {
      ribbon.querySelectorAll('[data-ol-view]').forEach((btn) => {
        btn.classList.toggle('ol-active', btn.dataset.olView === active);
      });
    }
  }

  // ---------- Native Google Calendar Actions & View Navigation ----------

  function getAccountBasePath() {
    const acctMatch = window.location.pathname.match(/\/calendar\/u\/(\d+)/);
    return acctMatch ? `/calendar/u/${acctMatch[1]}` : '/calendar';
  }

  function findNativeCreateButton() {
    const tagged = document.querySelector('[data-ol-create-button="true"]');
    if (tagged) return tagged;
    const candidates = document.querySelectorAll('button, [role="button"]');
    for (const el of candidates) {
      if (el.closest('header') || el.closest('[role="dialog"]') || el.closest('[role="main"]') || el.closest(`#${RIBBON_ID}`)) continue;
      const label = (el.getAttribute('aria-label') || '').trim().toLowerCase();
      const text = (el.textContent || '').trim().toLowerCase().replace(/\s+/g, ' ');
      if (text.length > 35) continue;
      if (
        label === 'eintragen' ||
        label === 'erstellen' ||
        label === 'create' ||
        label.includes('eintragen') ||
        label.startsWith('termin erstellen') ||
        label.startsWith('create event') ||
        text === 'eintragen' ||
        text === 'erstellen' ||
        text === 'create' ||
        /\bcreate\b/.test(text) ||
        /\bcreate\b/.test(label) ||
        text.includes('eintragen') ||
        text.includes('erstellen')
      ) {
        if (el.offsetWidth >= 48 && el.offsetHeight >= 32) {
          return el;
        }
      }
    }
    return null;
  }

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function formatMinutes(totalMin) {
    const clamped = Math.max(0, Math.min(1440, totalMin));
    const h = Math.floor(clamped / 60);
    const m = clamped % 60;
    return `${pad2(h)}:${pad2(m)}`;
  }

  function buildEventEditDatesParam(year, month, day, startMin, endMin) {
    const ymdStr = `${year}${pad2(month)}${pad2(day)}`;
    if (typeof startMin === 'number' && typeof endMin === 'number') {
      const sh = Math.floor(startMin / 60);
      const sm = startMin % 60;
      let eh = Math.floor(endMin / 60);
      let em = endMin % 60;
      let endDateStr = ymdStr;
      if (eh >= 24) {
        const next = new Date(year, month - 1, day + 1);
        endDateStr = `${next.getFullYear()}${pad2(next.getMonth() + 1)}${pad2(next.getDate())}`;
        eh = 0;
        em = 0;
      }
      return `${ymdStr}T${pad2(sh)}${pad2(sm)}00/${endDateStr}T${pad2(eh)}${pad2(em)}00`;
    }
    const next = new Date(year, month - 1, day + 1);
    const nextStr = `${next.getFullYear()}${pad2(next.getMonth() + 1)}${pad2(next.getDate())}`;
    return `${ymdStr}/${nextStr}`;
  }

  function dispatchSyntheticPointer(el, type, clientX, clientY, buttons) {
    if (!el) return;
    const base = {
      bubbles: true,
      cancelable: true,
      view: window,
      clientX,
      clientY,
      button: 0,
      buttons: buttons !== undefined ? buttons : 0
    };
    if (type.startsWith('pointer') && typeof PointerEvent !== 'undefined') {
      el.dispatchEvent(new PointerEvent(type, { ...base, pointerId: 1, pointerType: 'mouse', isPrimary: true }));
    } else {
      el.dispatchEvent(new MouseEvent(type, base));
    }
  }

  function scrollSlotIntoInnerGrid(timeCol, startMin) {
    // Only scroll the inner calendar scroll container — NEVER window/body/header!
    let scroller = timeCol.parentElement;
    while (scroller && scroller !== document.body && scroller !== document.documentElement) {
      const cs = window.getComputedStyle(scroller);
      if (
        (cs.overflowY === 'auto' || cs.overflowY === 'scroll') &&
        scroller.scrollHeight > scroller.clientHeight + 20
      ) {
        const targetY = (startMin / 1440) * timeCol.offsetHeight;
        const desiredScroll = Math.max(0, targetY - scroller.clientHeight * 0.35);
        scroller.scrollTop = desiredScroll;
        return;
      }
      scroller = scroller.parentElement;
    }
  }

  function keepViewportPinnedTop() {
    if (window.scrollY !== 0 || document.documentElement.scrollTop !== 0 || document.body.scrollTop !== 0) {
      window.scrollTo(0, 0);
      document.documentElement.scrollTop = 0;
      if (document.body) document.body.scrollTop = 0;
    }
  }

  function replayGridCreateOnTimeCol(timeCol, startMin, endMin, fallbackUrl) {
    const colRect = timeCol.getBoundingClientRect();
    const x = Math.round(colRect.left + colRect.width * 0.5);
    const yStart = Math.round(colRect.top + (startMin / 1440) * colRect.height + 4);
    const yEnd = Math.round(colRect.top + (endMin / 1440) * colRect.height - 4);
    const isRange = endMin - startMin > 30;

    allowNativeGridCreate = true;
    try {
      const targetStart = document.elementFromPoint(x, yStart) || timeCol;
      dispatchSyntheticPointer(targetStart, 'pointerdown', x, yStart, 1);
      dispatchSyntheticPointer(targetStart, 'mousedown', x, yStart, 1);

      if (isRange) {
        const steps = 3;
        for (let i = 1; i <= steps; i++) {
          const yi = Math.round(yStart + ((yEnd - yStart) * i) / steps);
          const targetStep = document.elementFromPoint(x, yi) || targetStart;
          dispatchSyntheticPointer(targetStep, 'pointermove', x, yi, 1);
          dispatchSyntheticPointer(targetStep, 'mousemove', x, yi, 1);
        }
        const targetEnd = document.elementFromPoint(x, yEnd) || targetStart;
        dispatchSyntheticPointer(targetEnd, 'pointerup', x, yEnd, 0);
        dispatchSyntheticPointer(targetEnd, 'mouseup', x, yEnd, 0);
      } else {
        dispatchSyntheticPointer(targetStart, 'pointerup', x, yStart, 0);
        dispatchSyntheticPointer(targetStart, 'mouseup', x, yStart, 0);
        dispatchSyntheticPointer(targetStart, 'click', x, yStart, 0);
      }
    } finally {
      setTimeout(() => {
        allowNativeGridCreate = false;
        keepViewportPinnedTop();
      }, 60);
    }

    setTimeout(() => {
      keepViewportPinnedTop();
      const dialogOpened = hasOpenGoogleOverlay();
      if (dialogOpened) {
        clearSlotSelection();
      } else if (fallbackUrl) {
        window.location.href = fallbackUrl;
      }
    }, 260);
  }

  function replayGridCreateOnMonthCell(cell, fallbackUrl) {
    const rect = cell.getBoundingClientRect();
    const x = Math.round(rect.left + rect.width * 0.5);
    const y = Math.round(rect.bottom - Math.min(18, rect.height * 0.2));

    allowNativeGridCreate = true;
    try {
      const target = document.elementFromPoint(x, y) || cell;
      dispatchSyntheticPointer(target, 'pointerdown', x, y, 1);
      dispatchSyntheticPointer(target, 'mousedown', x, y, 1);
      dispatchSyntheticPointer(target, 'pointerup', x, y, 0);
      dispatchSyntheticPointer(target, 'mouseup', x, y, 0);
      dispatchSyntheticPointer(target, 'click', x, y, 0);
    } finally {
      setTimeout(() => {
        allowNativeGridCreate = false;
        keepViewportPinnedTop();
      }, 60);
    }

    setTimeout(() => {
      keepViewportPinnedTop();
      const dialogOpened = hasOpenGoogleOverlay();
      if (!dialogOpened && fallbackUrl) {
        window.location.href = fallbackUrl;
      }
    }, 260);
  }

  function triggerNewEventDirect() {
    const main = document.querySelector('[role="main"]');

    // 1. If a specific time slot / range is marked, create directly at that exact day & time!
    if (selectedTimeRange) {
      const { year, month, day, ymd, startMin, endMin } = selectedTimeRange;
      const datesParam = buildEventEditDatesParam(year, month, day, startMin, endMin);
      const fallbackUrl = `${getAccountBasePath()}/r/eventedit?dates=${datesParam}`;

      if (main) {
        const timeCol = Array.from(main.querySelectorAll('[data-ol-time-col="true"]')).find(
          (c) => c.dataset.olYmd === ymd && c.offsetWidth > 0
        );
        if (timeCol) {
          const slotEl = document.getElementById(SLOT_SEL_ID);
          if (slotEl) {
            const sr = slotEl.getBoundingClientRect();
            const mr = main.getBoundingClientRect();
            if (sr.top < mr.top + 60 || sr.bottom > window.innerHeight - 10) {
              scrollSlotIntoInnerGrid(timeCol, startMin);
            }
          }
          requestAnimationFrame(() => {
            keepViewportPinnedTop();
            replayGridCreateOnTimeCol(timeCol, startMin, endMin, fallbackUrl);
          });
          return;
        }
      }
      window.location.href = fallbackUrl;
      return;
    }

    // 2. If a day is selected (e.g. clicked "DI 29" or Month cell), create directly on THAT day!
    if (currentSettings.enableDaySelection && selectedDate) {
      const { year, month, day, ymd } = selectedDate;
      const gView = detectGoogleView();

      if (main && gView === 'month') {
        const cell = Array.from(main.querySelectorAll('[data-ol-month-cell="true"]')).find(
          (c) => c.dataset.olYmd === ymd && c.offsetWidth > 0
        );
        const fallbackUrl = `${getAccountBasePath()}/r/eventedit?dates=${buildEventEditDatesParam(year, month, day)}`;
        if (cell) {
          replayGridCreateOnMonthCell(cell, fallbackUrl);
          return;
        }
        window.location.href = fallbackUrl;
        return;
      }

      if (main && (gView === 'week' || gView === 'day' || gView === 'custom')) {
        const timeCol = Array.from(main.querySelectorAll('[data-ol-time-col="true"]')).find(
          (c) => c.dataset.olYmd === ymd && c.offsetWidth > 0
        );
        if (timeCol) {
          // Choose a clean visible hour inside the selected column (prefer current rounded hour if visible)
          const colRect = timeCol.getBoundingClientRect();
          const mainRect = main.getBoundingClientRect();
          const visTop = Math.max(colRect.top, mainRect.top + 80);
          const visBot = Math.min(colRect.bottom, window.innerHeight - 20);
          const now = new Date();
          let startMin = (now.getHours() + (now.getMinutes() >= 30 ? 0.5 : 0)) * 60;
          const nowY = colRect.top + (startMin / 1440) * colRect.height;
          if (nowY < visTop + 10 || nowY > visBot - 20) {
            const midY = (visTop + visBot) / 2;
            startMin = Math.max(0, Math.min(23 * 60, Math.floor((((midY - colRect.top) / colRect.height) * 1440) / 60) * 60));
          }
          const endMin = Math.min(1440, startMin + 60);
          const fallbackUrl = `${getAccountBasePath()}/r/eventedit?dates=${buildEventEditDatesParam(year, month, day, startMin, endMin)}`;
          replayGridCreateOnTimeCol(timeCol, startMin, startMin + 30, fallbackUrl);
          return;
        }
      }

      window.location.href = `${getAccountBasePath()}/r/eventedit?dates=${buildEventEditDatesParam(year, month, day)}`;
      return;
    }

    // 3. Default: open Google's native "+ Eintragen -> Termin" dialog
    const nativeBtn = findNativeCreateButton();
    if (!nativeBtn) {
      window.location.href = `${getAccountBasePath()}/r/eventedit`;
      return;
    }

    const root = document.documentElement;
    root.setAttribute('data-ol-switching', 'true');
    nativeBtn.click();

    let attempts = 0;
    const poll = setInterval(() => {
      attempts++;
      const items = document.querySelectorAll('[role="menu"] [role="menuitem"]');
      for (const item of items) {
        const txt = (item.textContent || '').trim().toLowerCase();
        if (txt === 'termin' || txt === 'event' || txt.startsWith('termin ') || txt.startsWith('event ')) {
          clearInterval(poll);
          item.click();
          setTimeout(() => root.removeAttribute('data-ol-switching'), 80);
          return;
        }
      }
      if (attempts >= 16) {
        clearInterval(poll);
        root.removeAttribute('data-ol-switching');
      }
    }, 20);
  }

  function simulateNativeClick(el) {
    if (!el) return;
    const opts = { bubbles: true, cancelable: true, view: window };
    el.dispatchEvent(new MouseEvent('mousedown', opts));
    el.dispatchEvent(new MouseEvent('mouseup', opts));
    el.click();
  }

  function findNativeViewSwitcherButton() {
    const header = document.querySelector('header[role="banner"]');
    if (!header) return null;
    const viewWords = ['tag', 'woche', 'monat', 'jahr', 'terminübersicht', '4 tage', 'day', 'week', 'month', 'year', 'schedule', '4 days'];
    const buttons = header.querySelectorAll('button, [role="button"]');
    for (const btn of buttons) {
      if (btn.closest('[role="menu"]')) continue;
      const txt = (btn.textContent || '').trim().toLowerCase().replace(/\s+/g, ' ');
      const aria = (btn.getAttribute('aria-label') || '').trim().toLowerCase();
      if (
        btn.hasAttribute('data-active-view') ||
        aria.includes('ansicht') ||
        aria.includes('view switcher') ||
        viewWords.some((w) => txt === w || txt.startsWith(`${w} `) || txt.startsWith(`${w}▾`))
      ) {
        return btn;
      }
    }
    return null;
  }

  function switchCalendarView(targetView) {
    const googleTarget = targetView;

    // If the user explicitly clicked/selected a day (e.g. March 17), jump directly to that day/week!
    if (currentSettings.enableDaySelection && selectedDate) {
      const { year, month, day } = selectedDate;
      const targetUrl = `${getAccountBasePath()}/r/${googleTarget}/${year}/${month}/${day}`;
      if (window.location.pathname !== targetUrl) {
        window.location.href = targetUrl;
        return;
      }
    }

    const currentGoogleView = detectGoogleView();
    if (currentGoogleView === googleTarget) {
      updateRibbonActiveState();
      scheduleEnhanceDom(true);
      return;
    }

    const switcher = findNativeViewSwitcherButton();
    if (!switcher) {
      fallbackNavigateView(googleTarget);
      return;
    }

    const root = document.documentElement;
    root.setAttribute('data-ol-switching', 'true');
    simulateNativeClick(switcher);

    const matchers = {
      day: (txt, key) => key === 'day' || /^(tag|day)([td1])?$/i.test(txt.replace(/\s+/g, '')),
      week: (txt, key) => key === 'week' || /^(woche|week)([w2])?$/i.test(txt.replace(/\s+/g, '')),
      month: (txt, key) => key === 'month' || /^(monat|month)([m3])?$/i.test(txt.replace(/\s+/g, '')),
      year: (txt, key) => key === 'year' || /^(jahr|year)([yj4])?$/i.test(txt.replace(/\s+/g, '')),
      agenda: (txt, key) =>
        key === 'agenda' ||
        key === 'schedule' ||
        /^(terminübersicht|schedule|agenda)([a5])?$/i.test(txt.replace(/\s+/g, ''))
    };

    let attempts = 0;
    const poll = setInterval(() => {
      attempts++;
      const items = document.querySelectorAll('[role="menu"] [role="menuitem"], [role="listbox"] [role="option"]');
      for (const item of items) {
        if (item.offsetWidth === 0 && item.offsetHeight === 0) continue;
        const txt = (item.textContent || '').trim();
        const key = (item.getAttribute('data-viewkey') || '').toLowerCase();
        if (matchers[googleTarget] && matchers[googleTarget](txt, key)) {
          clearInterval(poll);
          simulateNativeClick(item);
          setTimeout(() => {
            root.removeAttribute('data-ol-switching');
            updateRibbonActiveState();
            scheduleEnhanceDom(true);
          }, 100);
          setTimeout(() => scheduleEnhanceDom(true), 350);
          setTimeout(() => scheduleEnhanceDom(false), 750);
          return;
        }
      }
      if (attempts >= 14) {
        clearInterval(poll);
        root.removeAttribute('data-ol-switching');
        fallbackNavigateView(googleTarget);
      }
    }, 20);
  }

  function fallbackNavigateView(googleTarget) {
    const keyMap = { day: 'd', week: 'w', month: 'm', year: 'y', agenda: 'a' };
    const k = keyMap[googleTarget];
    if (k) {
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
    }
    setTimeout(() => {
      const p = (window.location.pathname || '').toLowerCase();
      if (!p.includes(`/r/${googleTarget}`)) {
        window.location.href = `${getAccountBasePath()}/r/${googleTarget}`;
      } else {
        updateRibbonActiveState();
        scheduleEnhanceDom(true);
      }
    }, 180);
  }

  // ---------- Clickable Day & Time-Slot Selection (Select Before Create) ----------

  function isElementVisible(el) {
    if (!el || !(el instanceof Element)) return false;
    if (el.offsetWidth === 0 || el.offsetHeight === 0) return false;
    const cs = window.getComputedStyle(el);
    return cs.display !== 'none' && cs.visibility !== 'hidden' && parseFloat(cs.opacity || '1') > 0.05;
  }

  function hasOpenGoogleOverlay() {
    const overlays = document.querySelectorAll('[role="dialog"]:not(#ol-settings-drawer), [role="menu"]');
    for (const el of overlays) {
      if (isElementVisible(el)) return true;
    }
    return false;
  }

  function findTimeColAtPoint(clientX, clientY) {
    const main = document.querySelector('[role="main"]');
    if (!main) return null;
    const cols = main.querySelectorAll('[data-ol-time-col="true"]');
    for (const col of cols) {
      const r = col.getBoundingClientRect();
      if (r.width > 0 && r.height > 0 && clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom) {
        return col;
      }
    }
    return null;
  }

  function findMonthCellAtPoint(clientX, clientY) {
    const main = document.querySelector('[role="main"]');
    if (!main) return null;
    const cells = main.querySelectorAll('[data-ol-month-cell="true"]');
    for (const cell of cells) {
      const r = cell.getBoundingClientRect();
      if (r.width > 0 && r.height > 0 && clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom) {
        return cell;
      }
    }
    return null;
  }

  function clearSlotSelection() {
    selectedTimeRange = null;
    const el = document.getElementById(SLOT_SEL_ID);
    if (el) el.remove();
  }

  function renderSlotSelection() {
    const existing = document.getElementById(SLOT_SEL_ID);
    if (!currentSettings.enabled || !currentSettings.selectBeforeCreate || !selectedTimeRange) {
      if (existing) existing.remove();
      return;
    }

    const main = document.querySelector('[role="main"]');
    if (!main) return;

    const timeCol = Array.from(main.querySelectorAll('[data-ol-time-col="true"]')).find(
      (c) => c.dataset.olYmd === selectedTimeRange.ymd && c.offsetWidth > 0
    );
    if (!timeCol) {
      if (existing) existing.remove();
      return;
    }

    if (window.getComputedStyle(timeCol).position === 'static') {
      timeCol.style.position = 'relative';
    }

    let box = existing;
    if (!box || box.parentElement !== timeCol) {
      if (box) box.remove();
      box = document.createElement('div');
      box.id = SLOT_SEL_ID;
      const lbl = document.createElement('span');
      lbl.className = 'ol-slot-label';
      box.appendChild(lbl);
      timeCol.appendChild(box);
    }

    const topPct = (selectedTimeRange.startMin / 1440) * 100;
    const heightPct = Math.max((30 / 1440) * 100, ((selectedTimeRange.endMin - selectedTimeRange.startMin) / 1440) * 100);
    box.style.top = `${topPct.toFixed(4)}%`;
    box.style.height = `${heightPct.toFixed(4)}%`;

    const lbl = box.querySelector('.ol-slot-label');
    if (lbl) {
      lbl.textContent = `${formatMinutes(selectedTimeRange.startMin)} – ${formatMinutes(selectedTimeRange.endMin)}`;
    }
  }

  function getSlotIndexFromY(timeCol, clientY) {
    const rect = timeCol.getBoundingClientRect();
    if (rect.height <= 0) return 0;
    const ratio = Math.max(0, Math.min(0.999, (clientY - rect.top) / rect.height));
    return Math.min(47, Math.max(0, Math.floor((ratio * 1440) / 30)));
  }

  function isInteractiveGridChild(target) {
    return Boolean(
      target.closest(
        '[data-eventchip], [data-eventid], [data-draggable-id], [role="dialog"], [role="menu"], [role="listbox"], button, a, input, textarea, [role="button"]'
      )
    );
  }

  function handleGridPointerDown(e) {
    if (allowNativeGridCreate) return;
    if (!currentSettings.enabled || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    if (hasOpenGoogleOverlay()) return;

    const target = e.target;
    if (!(target instanceof Element) || !target.closest('[role="main"]')) return;

    const gView = detectGoogleView();

    // Case A: Month view empty cell or top date header -> prevent Google's instant create-event modal
    if (gView === 'month') {
      if (target.closest('[data-eventchip], [data-eventid], [data-draggable-id], [role="dialog"], [role="menu"]')) return;
      const cell =
        target.closest('[data-ol-month-cell="true"], [role="gridcell"][data-datekey], [data-datekey]') ||
        findMonthCellAtPoint(e.clientX, e.clientY);
      if (!cell) return;
      const rect = cell.getBoundingClientRect();
      const offsetY = e.clientY - rect.top;
      const isDateHeader = Boolean(target.closest('h2, h3, [role="heading"]')) || (offsetY >= 0 && offsetY <= 30);

      // Ignore "+ X weitere" overflow link buttons inside Month cells
      if (!isDateHeader && target.closest('button, a, [role="button"]')) return;

      if ((currentSettings.enableDaySelection && isDateHeader) || currentSettings.selectBeforeCreate) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        suppressGridClickUntil = Date.now() + 450;
        monthPointerHandled = true;

        // Run on pointerdown (preventDefault on pointerdown cancels mousedown in Firefox!)
        const now = Date.now();
        if (now - lastMonthSelectAt > 120) {
          lastMonthSelectAt = now;
          const dk = cell.getAttribute('data-datekey') || cell.querySelector('[data-datekey]')?.getAttribute('data-datekey');
          let selObj = null;
          const d = decodeDateKey(dk);
          if (d) {
            selObj = { year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate(), ymd: dateToYmd(d) };
          } else if (cell.dataset.olYmd) {
            const parts = cell.dataset.olYmd.split('-').map(Number);
            if (parts.length === 3) selObj = { year: parts[0], month: parts[1], day: parts[2], ymd: cell.dataset.olYmd };
          }

          if (selObj) {
            clearSlotSelection();
            if (isDateHeader && selectedDate && selectedDate.ymd === selObj.ymd) {
              saveSelectedDate(null);
            } else {
              saveSelectedDate(selObj);
            }
            applySelectedDayHighlights();
            enhanceMiniCalendarSelection();
          }
        }
      }
      return;
    }

    // Case B: Week / Day view empty time column -> mark 30-min slot (and allow dragging a range!)
    if (!currentSettings.selectBeforeCreate) return;
    if (isInteractiveGridChild(target)) return;

    const timeCol = target.closest('[data-ol-time-col="true"]') || findTimeColAtPoint(e.clientX, e.clientY);
    if (!timeCol) return;

    const d = decodeDateKey(timeCol.getAttribute('data-datekey'));
    if (!d) return;

    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    suppressGridClickUntil = Date.now() + 500;

    // Initialize selection on pointerdown or mousedown (avoid double-init when both fire)
    if (e.type === 'pointerdown' || (e.type === 'mousedown' && !isDraggingSlot)) {
      const slot = getSlotIndexFromY(timeCol, e.clientY);
      const ymd = dateToYmd(d);
      isDraggingSlot = true;
      dragSlotCol = timeCol;
      dragAnchorSlot = slot;

      saveSelectedDate({ year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate(), ymd });
      selectedTimeRange = {
        year: d.getFullYear(),
        month: d.getMonth() + 1,
        day: d.getDate(),
        ymd,
        startMin: slot * 30,
        endMin: (slot + 1) * 30
      };
      applySelectedDayHighlights();
      renderSlotSelection();
      enhanceMiniCalendarSelection();
    }
  }

  function handleGridPointerMove(e) {
    if (!isDraggingSlot || !dragSlotCol || !selectedTimeRange) return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    const curSlot = getSlotIndexFromY(dragSlotCol, e.clientY);
    const minSlot = Math.min(dragAnchorSlot, curSlot);
    const maxSlot = Math.max(dragAnchorSlot, curSlot);
    selectedTimeRange.startMin = minSlot * 30;
    selectedTimeRange.endMin = (maxSlot + 1) * 30;
    renderSlotSelection();
  }

  function resetDragState() {
    isDraggingSlot = false;
    dragSlotCol = null;
    monthPointerHandled = false;
  }

  function handleGridPointerUp(e) {
    if (allowNativeGridCreate) return;
    if (isDraggingSlot) {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      if (e.type === 'mouseup' || e.type === 'pointerup' || e.type === 'pointercancel') {
        isDraggingSlot = false;
        dragSlotCol = null;
        suppressGridClickUntil = Date.now() + 450;
      }
      return;
    }
    if (monthPointerHandled && e.target instanceof Element && e.target.closest('[role="main"]')) {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      suppressGridClickUntil = Date.now() + 450;
      setTimeout(() => {
        monthPointerHandled = false;
      }, 150);
      return;
    }
    if (Date.now() < suppressGridClickUntil && e.target instanceof Element && e.target.closest('[role="main"]')) {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
    }
  }

  function handleDayHeaderClick(e) {
    if (allowNativeGridCreate) return;
    if (!currentSettings.enabled) return;

    // Suppress trailing click right after we handled a slot drag or Month cell mark (even on long press > 450ms!)
    if (monthPointerHandled) {
      monthPointerHandled = false;
      if (e.target instanceof Element && e.target.closest('[role="main"]')) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        return;
      }
    }

    if (Date.now() < suppressGridClickUntil && e.target instanceof Element && e.target.closest('[role="main"]')) {
      if (!isInteractiveGridChild(e.target) || detectGoogleView() === 'month') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        return;
      }
    }

    if (!currentSettings.enableDaySelection) return;
    if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    if (hasOpenGoogleOverlay()) return;

    const target = e.target;
    if (!(target instanceof Element)) return;
    if (!target.closest('[role="main"]')) return;
    if (target.closest('[data-eventchip], [data-eventid], [role="dialog"], [role="menu"]')) return;

    let dateKeyStr = null;

    const colHdr = target.closest('[role="columnheader"]');
    if (colHdr) {
      const dkEl = colHdr.hasAttribute('data-datekey') ? colHdr : colHdr.querySelector('[data-datekey]');
      if (dkEl) dateKeyStr = dkEl.getAttribute('data-datekey');
    }

    if (!dateKeyStr && detectGoogleView() === 'month') {
      const cell = target.closest('[role="gridcell"][data-datekey], [data-datekey]') || findMonthCellAtPoint(e.clientX, e.clientY);
      if (cell && cell.closest('[role="main"]')) {
        const rect = cell.getBoundingClientRect();
        const clickOffsetY = e.clientY - rect.top;
        const isHeading = Boolean(target.closest('h2, h3, [role="heading"]'));
        if (isHeading || (clickOffsetY >= 0 && clickOffsetY <= 30)) {
          dateKeyStr = cell.getAttribute('data-datekey') || cell.querySelector('[data-datekey]')?.getAttribute('data-datekey');
        }
      }
    }

    if (!dateKeyStr) return;
    const d = decodeDateKey(dateKeyStr);
    if (!d) return;

    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();

    const ymd = dateToYmd(d);
    clearSlotSelection();
    if (selectedDate && selectedDate.ymd === ymd) {
      saveSelectedDate(null);
    } else {
      saveSelectedDate({
        year: d.getFullYear(),
        month: d.getMonth() + 1,
        day: d.getDate(),
        ymd
      });
    }

    applySelectedDayHighlights();
    enhanceMiniCalendarSelection();
  }

  function handleDayHeaderDblClick(e) {
    if (allowNativeGridCreate) return;
    if (!currentSettings.enabled) return;
    if (hasOpenGoogleOverlay()) return;

    const target = e.target;
    if (!(target instanceof Element) || !target.closest('[role="main"]')) return;
    if (target.closest('[data-eventchip], [data-eventid], [data-draggable-id], [role="dialog"]')) return;

    if (currentSettings.selectBeforeCreate && !isInteractiveGridChild(target)) {
      const timeCol = target.closest('[data-ol-time-col="true"]') || findTimeColAtPoint(e.clientX, e.clientY);
      if (timeCol) {
        const d = decodeDateKey(timeCol.getAttribute('data-datekey'));
        if (d) {
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();
          const slot = getSlotIndexFromY(timeCol, e.clientY);
          const ymd = dateToYmd(d);
          saveSelectedDate({ year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate(), ymd });
          selectedTimeRange = {
            year: d.getFullYear(),
            month: d.getMonth() + 1,
            day: d.getDate(),
            ymd,
            startMin: slot * 30,
            endMin: (slot + 1) * 30
          };
          renderSlotSelection();
          triggerNewEventDirect();
          return;
        }
      }
    }

    if (currentSettings.selectBeforeCreate && detectGoogleView() === 'month' && !isInteractiveGridChild(target)) {
      const cell = target.closest('[data-ol-month-cell="true"], [data-datekey]') || findMonthCellAtPoint(e.clientX, e.clientY);
      if (cell) {
        const rect = cell.getBoundingClientRect();
        if (e.clientY - rect.top > 30) {
          const dk = cell.getAttribute('data-datekey') || cell.querySelector('[data-datekey]')?.getAttribute('data-datekey');
          const d = decodeDateKey(dk);
          if (d) {
            e.preventDefault();
            e.stopPropagation();
            e.stopImmediatePropagation();
            saveSelectedDate({ year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate(), ymd: dateToYmd(d) });
            clearSlotSelection();
            triggerNewEventDirect();
            return;
          }
        }
      }
    }

    if (!currentSettings.enableDaySelection) return;
    const cell = target.closest('[role="columnheader"][data-datekey], [role="gridcell"][data-datekey], [data-datekey]');
    if (!cell) return;
    const rect = cell.getBoundingClientRect();
    if (e.clientY - rect.top > 34 && !target.closest('[role="columnheader"]')) return;

    const d = decodeDateKey(cell.getAttribute('data-datekey'));
    if (!d) return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    const sel = { year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate(), ymd: dateToYmd(d) };
    saveSelectedDate(sel);
    clearSlotSelection();
    window.location.href = `${getAccountBasePath()}/r/day/${sel.year}/${sel.month}/${sel.day}`;
  }

  function resolveMonthDayBox(el) {
    const maxCellWidth = Math.max(380, window.innerWidth * 0.25);
    let box = el;
    while (
      box.parentElement &&
      box.parentElement !== document.body &&
      !box.parentElement.matches('[role="row"], [role="grid"], [role="main"]') &&
      box.offsetHeight < 50 &&
      box.parentElement.offsetWidth < maxCellWidth
    ) {
      box = box.parentElement;
    }
    return box;
  }

  function hideSelectedDayBridge() {
    const bridge = document.getElementById(BRIDGE_ID);
    if (bridge) bridge.classList.remove('ol-visible');
  }

  function applySelectedDayHighlights() {
    document.querySelectorAll('[data-ol-user-selected="true"]').forEach((el) => {
      el.removeAttribute('data-ol-user-selected');
    });
    hideSelectedDayBridge();

    if (!currentSettings.enableDaySelection || !selectedDate) return;

    const main = document.querySelector('[role="main"]');
    if (!main) return;

    main.querySelectorAll('[data-ol-month-cell="true"]').forEach((cell) => {
      if (cell.dataset.olYmd === selectedDate.ymd) {
        cell.setAttribute('data-ol-user-selected', 'true');
      }
    });

    let selectedHdr = null;
    let selectedTimeCol = null;

    main.querySelectorAll('[data-datekey]').forEach((el) => {
      const d = decodeDateKey(el.getAttribute('data-datekey'));
      if (d && dateToYmd(d) === selectedDate.ymd) {
        el.setAttribute('data-ol-user-selected', 'true');
        const colHdr = el.closest('[role="columnheader"]');
        if (colHdr) {
          colHdr.setAttribute('data-ol-user-selected', 'true');
          selectedHdr = colHdr;
        }
        if (el.hasAttribute('data-ol-time-col')) {
          selectedTimeCol = el;
        }
        if (detectGoogleView() === 'month') {
          const box = resolveMonthDayBox(el);
          if (box && box.offsetHeight >= 45 && box.offsetWidth >= 45) {
            box.setAttribute('data-ol-month-cell', 'true');
            box.setAttribute('data-ol-user-selected', 'true');
          }
        }
      }
    });

    // Bridge the all-day event strip gap seamlessly between columnheader and the VISIBLE top of the timed column!
    if (selectedHdr && selectedTimeCol) {
      const hdrRect = selectedHdr.getBoundingClientRect();
      const colRect = selectedTimeCol.getBoundingClientRect();
      const mainRect = main.getBoundingClientRect();

      // When the time grid is scrolled down (e.g. to 06:00), colRect.top is negative/above the viewport!
      // Find the scroll viewport enclosing selectedTimeCol so we measure to its visible top edge.
      let visibleColTop = colRect.top;
      let scroller = selectedTimeCol.parentElement;
      while (scroller && scroller !== main && scroller !== document.body) {
        const cs = window.getComputedStyle(scroller);
        if (
          (cs.overflowY === 'auto' || cs.overflowY === 'scroll' || cs.overflowY === 'hidden') &&
          scroller.scrollHeight > scroller.clientHeight + 20
        ) {
          visibleColTop = Math.max(visibleColTop, scroller.getBoundingClientRect().top);
          break;
        }
        scroller = scroller.parentElement;
      }

      const gapHeight = Math.round(visibleColTop - hdrRect.bottom);

      if (hdrRect.width > 20 && gapHeight > 1 && gapHeight < 400) {
        if (window.getComputedStyle(main).position === 'static') {
          main.style.position = 'relative';
        }
        let bridge = document.getElementById(BRIDGE_ID);
        if (!bridge || bridge.parentElement !== main) {
          if (bridge) bridge.remove();
          bridge = document.createElement('div');
          bridge.id = BRIDGE_ID;
          main.appendChild(bridge);
        }
        bridge.style.left = `${Math.round(hdrRect.left - mainRect.left)}px`;
        bridge.style.top = `${Math.round(hdrRect.bottom - mainRect.top)}px`;
        bridge.style.width = `${Math.round(hdrRect.width)}px`;
        bridge.style.height = `${gapHeight}px`;
        bridge.classList.add('ol-visible');
      }
    }
  }

  // ---------- All-Day Event Transparent Day Tinting ----------

  function isLikelyTimedMonthEvent(chip) {
    if (chip.querySelector('[data-ol-event-dot="true"]')) return true;
    const txt = (chip.textContent || '').trim();
    // Timed month events start with a clock time like "10:00", "12:00", "2:30pm", "10am"
    return /^\d{1,2}(:\d{2}|\s?(am|pm))\b/i.test(txt);
  }

  function enhanceAllDayColumnTinting() {
    // Clear previous tinting
    document.querySelectorAll('[data-ol-allday-tinted="true"]').forEach((el) => {
      el.removeAttribute('data-ol-allday-tinted');
      el.style.removeProperty('--ol-allday-tint');
      el.style.removeProperty('--ol-allday-bar');
    });

    if (!currentSettings.tintAllDayColumns) return;
    const main = document.querySelector('[role="main"]');
    if (!main) return;

    const gView = detectGoogleView();
    const styledChips = Array.from(main.querySelectorAll('[data-ol-event-styled="true"]'));
    if (styledChips.length === 0) return;

    if (gView === 'month') {
      // Month view: 2D bounding-box match against tagged full-height Month cells
      const monthCells = Array.from(
        main.querySelectorAll('[data-ol-month-cell="true"]')
      ).filter((c) => c.offsetWidth > 40 && c.offsetHeight > 40);

      for (const chip of styledChips) {
        if (isLikelyTimedMonthEvent(chip)) continue;
        const origHex = chip.dataset.olDisplayColor || chip.dataset.olOrigColor;
        if (!origHex) continue;
        const rgb = cfg.hexToRgb(origHex);
        const evRect = chip.getBoundingClientRect();
        if (evRect.width <= 0 || evRect.height <= 0) continue;
        const evMidY = (evRect.top + evRect.bottom) / 2;

        for (const cell of monthCells) {
          if (cell.hasAttribute('data-ol-allday-tinted')) continue;
          const cRect = cell.getBoundingClientRect();
          if (evMidY < cRect.top || evMidY > cRect.bottom) continue;
          const overlapX = Math.min(evRect.right, cRect.right) - Math.max(evRect.left, cRect.left);
          if (overlapX > cRect.width * 0.25) {
            cell.style.setProperty('--ol-allday-tint', `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, var(--ol-allday-alpha))`);
            cell.style.setProperty('--ol-allday-bar', origHex);
            cell.setAttribute('data-ol-allday-tinted', 'true');
          }
        }
      }
      return;
    }

    // Week / Arbeitswoche / Day / Custom views:
    // All-day chips sit inside [role="main"] but OUTSIDE [data-ol-time-col="true"]!
    const allDayChips = styledChips.filter((chip) => !chip.closest('[data-ol-time-col="true"]'));
    if (allDayChips.length === 0) return;

    const timeCols = Array.from(main.querySelectorAll('[data-ol-time-col="true"]')).filter(
      (c) => c.offsetWidth > 0
    );
    const colHeaders = Array.from(main.querySelectorAll('[role="columnheader"]')).filter(
      (h) => h.offsetWidth > 0
    );

    for (const chip of allDayChips) {
      const origHex = chip.dataset.olDisplayColor || chip.dataset.olOrigColor;
      if (!origHex) continue;
      const rgb = cfg.hexToRgb(origHex);
      const evRect = chip.getBoundingClientRect();
      if (evRect.width <= 0 || evRect.height <= 0) continue;

      const tintValue = `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, var(--ol-allday-alpha))`;

      for (const col of timeCols) {
        if (col.hasAttribute('data-ol-allday-tinted')) continue;
        const cRect = col.getBoundingClientRect();
        const overlap = Math.min(evRect.right, cRect.right) - Math.max(evRect.left, cRect.left);
        if (overlap > cRect.width * 0.25) {
          col.style.setProperty('--ol-allday-tint', tintValue);
          col.style.setProperty('--ol-allday-bar', origHex);
          col.setAttribute('data-ol-allday-tinted', 'true');
        }
      }

      for (const hdr of colHeaders) {
        if (hdr.hasAttribute('data-ol-allday-tinted')) continue;
        const hRect = hdr.getBoundingClientRect();
        const overlap = Math.min(evRect.right, hRect.right) - Math.max(evRect.left, hRect.left);
        if (overlap > hRect.width * 0.25) {
          hdr.style.setProperty('--ol-allday-tint', tintValue);
          hdr.style.setProperty('--ol-allday-bar', origHex);
          hdr.setAttribute('data-ol-allday-tinted', 'true');
        }
      }
    }
  }

  // ---------- Gear Menu Integration & Slide-Over Drawer ----------

  function getExtensionOrigin() {
    const api = cfg.getApi();
    if (!api || !api.runtime || !api.runtime.getURL) return '';
    try {
      return new URL(api.runtime.getURL('')).origin;
    } catch (e) {
      return '';
    }
  }

  function enhanceGearSettingsMenu() {
    const menus = document.querySelectorAll('[role="menu"]');
    const labelText = cfg.t(currentSettings.enabled ? 'settingsTitle' : 'settingsTitlePaused');
    // Show in Gear Menu when explicitly moved there, OR as fallback when Ribbon is hidden / extension is paused
    const shouldShowInGear =
      !currentSettings.enabled ||
      !currentSettings.showActionToolbar ||
      Boolean(currentSettings.linkSettingsInGearMenu);

    for (const menu of menus) {
      const existing = menu.querySelector('[data-ol-gear-item="true"]');
      if (existing) {
        if (!shouldShowInGear) {
          const prev = existing.previousElementSibling;
          if (prev && prev.classList.contains('ol-gear-divider')) prev.remove();
          existing.remove();
          continue;
        }
        const span = existing.querySelector('span');
        if (span && span.textContent !== labelText) {
          span.textContent = labelText;
        }
        continue;
      }

      if (!shouldShowInGear) continue;

      const fullText = (menu.textContent || '').toLowerCase();
      const isGearMenu =
        (fullText.includes('einstellungen') || /\bsettings\b/.test(fullText)) &&
        (fullText.includes('papierkorb') ||
          /\btrash\b/.test(fullText) ||
          /\bbin\b/.test(fullText) ||
          fullText.includes('darstellung') ||
          /\bappearance\b/.test(fullText) ||
          fullText.includes('drucken') ||
          /\bprint\b/.test(fullText) ||
          fullText.includes('add-ons'));

      if (!isGearMenu) continue;

      const divider = document.createElement('div');
      divider.className = 'ol-gear-divider';
      divider.setAttribute('role', 'separator');

      const item = document.createElement('div');
      item.className = 'ol-gear-item';
      item.setAttribute('role', 'menuitem');
      item.setAttribute('tabindex', '0');
      item.setAttribute('data-ol-gear-item', 'true');

      const api = cfg.getApi();
      const iconUrl = api && api.runtime && api.runtime.getURL ? api.runtime.getURL('icons/icon.svg') : '';
      if (iconUrl) {
        const img = document.createElement('img');
        img.src = iconUrl;
        img.alt = '';
        item.appendChild(img);
      }

      const label = document.createElement('span');
      label.textContent = labelText;
      item.appendChild(label);

      const activate = (e) => {
        e.preventDefault();
        e.stopPropagation();
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true }));
        openSettingsDrawer();
      };

      item.addEventListener('click', activate);
      item.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') activate(e);
      });

      menu.appendChild(divider);
      menu.appendChild(item);
    }
  }

  function openSettingsDrawer(initialTab) {
    let backdrop = document.getElementById(BACKDROP_ID);
    let drawer = document.getElementById(DRAWER_ID);

    if (!backdrop) {
      backdrop = document.createElement('div');
      backdrop.id = BACKDROP_ID;
      backdrop.addEventListener('click', closeSettingsDrawer);
      document.body.appendChild(backdrop);
    }

    const tabParam = typeof initialTab === 'string' && initialTab ? `&tab=${encodeURIComponent(initialTab)}` : '';

    if (!drawer) {
      drawer = document.createElement('div');
      drawer.id = DRAWER_ID;
      drawer.setAttribute('role', 'dialog');
      drawer.setAttribute('aria-label', cfg.t('settingsTitle'));

      const api = cfg.getApi();
      const popupUrl = api && api.runtime && api.runtime.getURL
        ? api.runtime.getURL(`popup/popup.html?embedded=1${tabParam}`)
        : '';

      const iframe = document.createElement('iframe');
      iframe.src = popupUrl;
      iframe.title = cfg.t('settingsTitle');
      drawer.appendChild(iframe);
      document.body.appendChild(drawer);
    } else if (typeof initialTab === 'string' && initialTab) {
      const iframe = drawer.querySelector('iframe');
      const extOrigin = getExtensionOrigin();
      if (iframe && iframe.contentWindow && extOrigin) {
        iframe.contentWindow.postMessage({ type: cfg.MSG.SWITCH_TAB, tab: initialTab }, extOrigin);
      }
    }

    requestAnimationFrame(() => {
      backdrop.classList.add('ol-open');
      drawer.classList.add('ol-open');
    });
  }

  // ---------- Month Scroll Disable ----------

  function handleMonthWheelDisable(e) {
    if (!currentSettings.enabled || !currentSettings.disableMonthScroll) return;
    const gView = detectGoogleView();
    if (gView !== 'month' && gView !== 'year') return;
    const target = e.target;
    if (!(target instanceof Element)) return;
    if (!target.closest('[role="main"]')) return;
    if (target.closest('[role="dialog"], [role="menu"], [role="listbox"]')) return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
  }

  // ---------- Termin-Tags (Tag Matching, Event Coloring & Dialog Picker) ----------

  function sanitizeTagName(raw) {
    return String(raw || '').replace(/[\[\]]/g, '').trim().slice(0, 28);
  }

  function escapeRegExp(str) {
    return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function matchEventTagFromText(text) {
    if (!currentSettings.enableEventTags || !text) return null;
    const tags = currentSettings.eventTags || [];
    if (tags.length === 0) return null;
    const str = String(text);
    for (const m of str.matchAll(/\[([^\]]{1,30})\]/g)) {
      const foundName = m[1].trim().toLowerCase();
      if (!foundName) continue;
      const matched = tags.find((t) => t.name.toLowerCase() === foundName);
      if (matched) return matched;
    }
    return null;
  }

  function stripKnownTagFromTitle(title, tag) {
    const cur = String(title || '');
    if (!tag || !tag.name) return cur.trim();
    const rx = new RegExp(`\\[\\s*${escapeRegExp(tag.name)}\\s*\\]`, 'ig');
    return cur.replace(rx, ' ').replace(/\s{2,}/g, ' ').trim();
  }

  function setNativeInputValue(input, nextValue) {
    const proto = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value');
    if (proto && proto.set) {
      proto.set.call(input, nextValue);
    } else {
      input.value = nextValue;
    }
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function findEventTitleInputs() {
    const found = [];
    const inputs = document.querySelectorAll('input[type="text"], input:not([type])');
    for (const inp of inputs) {
      if (!isElementVisible(inp)) continue;
      if (inp.closest('header') || inp.closest(`#${DRAWER_ID}`) || inp.closest('.ol-tag-bar')) continue;
      const aria = (inp.getAttribute('aria-label') || '').toLowerCase();
      const ph = (inp.getAttribute('placeholder') || '').toLowerCase();
      const combined = `${aria} ${ph}`;
      if (
        combined.includes('titel hinzufügen') ||
        combined.includes('titel und zeit') ||
        combined.includes('titel und uhrzeit') ||
        combined.includes('add title') ||
        aria === 'titel' ||
        aria === 'title' ||
        ph === 'titel' ||
        ph === 'title'
      ) {
        // Ensure it's inside an event dialog or full /r/eventedit page
        if (inp.closest('[role="dialog"]') || /\/r\/eventedit/i.test(window.location.pathname)) {
          found.push(inp);
        }
      }
    }
    return found;
  }

  function refreshTagBarButtons(bar, titleInput) {
    const row = bar.querySelector('.ol-tag-bar-row');
    if (!row) return;
    row.textContent = '';

    const lbl = document.createElement('span');
    lbl.className = 'ol-tag-bar-label';
    lbl.textContent = cfg.t('tagBarLabel');
    row.appendChild(lbl);

    const activeTag = matchEventTagFromText(titleInput.value);
    const tags = currentSettings.eventTags || [];

    for (const tag of tags) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ol-tag-pill';
      btn.style.setProperty('--tag-color', tag.color);
      if (activeTag && activeTag.id === tag.id) {
        btn.classList.add('ol-tag-active');
      }

      const dot = document.createElement('span');
      dot.className = 'ol-tag-dot';
      const txt = document.createElement('span');
      txt.textContent = tag.name;
      btn.append(dot, txt);

      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const cur = titleInput.value || '';
        const currentMatched = matchEventTagFromText(cur);
        const stripped = stripKnownTagFromTitle(cur, currentMatched);
        const isSame = currentMatched && currentMatched.id === tag.id;
        const nextVal = isSame
          ? stripped
          : (stripped ? `[${tag.name}] ${stripped}` : `[${tag.name}] `);
        setNativeInputValue(titleInput, nextVal);
        titleInput.focus();
        refreshTagBarButtons(bar, titleInput);
      });
      row.appendChild(btn);
    }

    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'ol-tag-add-btn';
    addBtn.textContent = cfg.t('btnAddTag');
    addBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      let editor = bar.querySelector('.ol-tag-inline-editor');
      if (editor) {
        editor.remove();
        return;
      }
      editor = document.createElement('div');
      editor.className = 'ol-tag-inline-editor';

      const nameInp = document.createElement('input');
      nameInp.type = 'text';
      nameInp.placeholder = cfg.t('tagNamePlaceholder');
      nameInp.maxLength = 28;

      const colorInp = document.createElement('input');
      colorInp.type = 'color';
      colorInp.value = currentSettings.accentColor || '#0F6CBD';

      const saveBtn = document.createElement('button');
      saveBtn.type = 'button';
      saveBtn.textContent = cfg.t('tagBarSave');
      saveBtn.addEventListener('click', async (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        const name = sanitizeTagName(nameInp.value);
        if (!name) {
          nameInp.focus();
          return;
        }
        const existingIdx = (currentSettings.eventTags || []).findIndex(
          (t) => t.name.toLowerCase() === name.toLowerCase()
        );
        const nextTags = [...(currentSettings.eventTags || [])];
        if (existingIdx >= 0) {
          nextTags[existingIdx] = { ...nextTags[existingIdx], name, color: colorInp.value };
        } else {
          nextTags.push({ id: `tag-${Date.now()}`, name, color: colorInp.value });
        }
        await cfg.saveSettings({ ...currentSettings, eventTags: nextTags });
        // Also immediately apply the new tag to the current event title!
        const cur = titleInput.value || '';
        const stripped = stripKnownTagFromTitle(cur, matchEventTagFromText(cur));
        setNativeInputValue(titleInput, stripped ? `[${name}] ${stripped}` : `[${name}] `);
        editor.remove();
        refreshTagBarButtons(bar, titleInput);
      });

      editor.append(nameInp, colorInp, saveBtn);
      bar.appendChild(editor);
      nameInp.focus();
    });
    row.appendChild(addBtn);
  }

  function enhanceEventDialogTags() {
    if (!currentSettings.enableEventTags) {
      document.querySelectorAll('.ol-tag-bar').forEach((el) => el.remove());
      return;
    }

    const isFullPageEdit = /\/r\/eventedit/i.test(window.location.pathname);
    const titleInputs = findEventTitleInputs();
    for (const titleInput of titleInputs) {
      const inDialog = Boolean(titleInput.closest('[role="dialog"]'));

      if (isFullPageEdit && !inDialog) {
        // On /r/eventedit, Google's top title/date header uses rigid fixed heights.
        // Place the tag bar cleanly inside the "Termindetails" tabpanel (normal vertical flow, zero overlap!).
        const panels = Array.from(document.querySelectorAll('[role="tabpanel"]')).filter(isElementVisible);
        const detailsPanel =
          panels.find((p) => {
            const txt = (p.textContent || '').toLowerCase();
            return (
              txt.includes('ort hinzufügen') ||
              txt.includes('add location') ||
              txt.includes('benachrichtigung') ||
              txt.includes('notification') ||
              txt.includes('beschreibung') ||
              txt.includes('description')
            );
          }) || panels[0];

        if (!detailsPanel) continue;

        let bar = detailsPanel.querySelector(':scope > .ol-tag-bar');
        if (!bar) {
          bar = document.createElement('div');
          bar.className = 'ol-tag-bar ol-tag-bar-fullpage';
          const row = document.createElement('div');
          row.className = 'ol-tag-bar-row';
          bar.appendChild(row);
          detailsPanel.insertAdjacentElement('afterbegin', bar);

          titleInput.addEventListener('input', () => {
            refreshTagBarButtons(bar, titleInput);
          });
        }

        const tagsSig = JSON.stringify(currentSettings.eventTags || []);
        if (bar.dataset.olTagsSig !== tagsSig) {
          bar.dataset.olTagsSig = tagsSig;
          refreshTagBarButtons(bar, titleInput);
        }
        continue;
      }

      // Quick-create popup dialog: place cleanly right under the Title input
      let host = titleInput.parentElement;
      if (host && host.parentElement && host.offsetHeight < 52) {
        host = host.parentElement;
      }
      if (!host) continue;

      let bar = host.parentElement ? host.parentElement.querySelector(':scope > .ol-tag-bar') : null;
      if (!bar) {
        bar = document.createElement('div');
        bar.className = 'ol-tag-bar';
        const row = document.createElement('div');
        row.className = 'ol-tag-bar-row';
        bar.appendChild(row);
        host.insertAdjacentElement('afterend', bar);

        titleInput.addEventListener('input', () => {
          refreshTagBarButtons(bar, titleInput);
        });
      }

      const tagsSig = JSON.stringify(currentSettings.eventTags || []);
      if (bar.dataset.olTagsSig !== tagsSig) {
        bar.dataset.olTagsSig = tagsSig;
        refreshTagBarButtons(bar, titleInput);
      }
    }
  }

  // ---------- Visible Events Extraction for CSV & Excel Export ----------

  function formatLocalDate(d) {
    try {
      return d.toLocaleDateString(cfg.getUiLanguage(), {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
      });
    } catch (e) {
      return `${pad2(d.getDate())}.${pad2(d.getMonth() + 1)}.${d.getFullYear()}`;
    }
  }

  function normalizeTime24(rawTime) {
    const m = String(rawTime || '').trim().match(/^(\d{1,2}):(\d{2})$/);
    if (!m) return String(rawTime || '').trim();
    return `${pad2(parseInt(m[1], 10))}:${m[2]}`;
  }

  function isScreenReaderOnlyElement(el) {
    if (!el || el.nodeType !== 1) return false;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 2 && rect.height <= 2) return true;
    const cs = window.getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') return true;
    if (cs.clip === 'rect(1px, 1px, 1px, 1px)' || cs.clipPath === 'inset(50%)') return true;
    return false;
  }

  function extractVisibleChipTitle(chip) {
    const timeOnlyRx = /^(\d{1,2}:\d{2}(\s*(?:bis|–|-|to)\s*\d{1,2}:\d{2})?|\d{1,2}(?::\d{2})?\s*(?:am|pm)(\s*(?:–|-|to)\s*\d{1,2}(?::\d{2})?\s*(?:am|pm))?|[,–\-·•]+)$/i;
    const parts = [];
    const walker = document.createTreeWalker(chip, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      const txt = (node.nodeValue || '').replace(/\s+/g, ' ').trim();
      if (!txt || timeOnlyRx.test(txt)) continue;
      let anc = node.parentElement;
      let hidden = false;
      while (anc && anc !== chip) {
        if (isScreenReaderOnlyElement(anc)) {
          hidden = true;
          break;
        }
        anc = anc.parentElement;
      }
      if (!hidden) {
        parts.push(txt);
      }
    }
    if (parts.length === 0) return '';
    // Usually the first non-time visible text node in a Google Calendar chip is the exact title (preserving commas)
    return parts[0];
  }

  function isMetadataSegment(seg) {
    if (!seg) return true;
    if (/^(ort|location|kalender|calendar|organisator|organizer)\s*:/i.test(seg)) return true;
    if (/^(kein ort|no location|angenommen|abgelehnt|vielleicht|accepted|declined|tentative|keine rückmeldung|needs rsvp)$/i.test(seg)) return true;
    if (/^(montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonntag|monday|tuesday|wednesday|thursday|friday|saturday|sunday)$/i.test(seg)) return true;
    if (parseLocalizedDateLabel(seg) && seg.length <= 42) return true;
    return false;
  }

  function parseEventChipBasic(chip) {
    const eventId =
      chip.getAttribute('data-eventid') ||
      chip.getAttribute('data-draggable-id') ||
      chip.closest('[data-eventid]')?.getAttribute('data-eventid') ||
      '';

    // Collect full accessible text (Google Calendar embeds detailed screen-reader text in aria-label or hidden spans)
    const aria = chip.getAttribute('aria-label') || '';
    const rawText = (aria || chip.innerText || chip.textContent || '').replace(/\s+/g, ' ').trim();
    if (!rawText) return null;

    // Infer date from parent day column or Month cell
    let fallbackDate = null;
    const datedParent = chip.closest('[data-datekey]');
    if (datedParent) {
      fallbackDate = decodeDateKey(datedParent.getAttribute('data-datekey'));
    }
    if (!fallbackDate) {
      const r = chip.getBoundingClientRect();
      const midX = (r.left + r.right) / 2;
      const midY = (r.top + r.bottom) / 2;
      const col = findTimeColAtPoint(midX, midY) || findMonthCellAtPoint(midX, midY);
      if (col && col.dataset.olYmd) {
        const [y, m, d] = col.dataset.olYmd.split('-').map(Number);
        if (y && m && d) fallbackDate = new Date(y, m - 1, d);
      }
    }

    // Parse localized date if embedded in screen-reader string (e.g. "2. Dezember 2026")
    const parsedYmd = parseLocalizedDateLabel(rawText);
    let dateObj = fallbackDate;
    if (parsedYmd) {
      const [y, m, d] = parsedYmd.split('-').map(Number);
      dateObj = new Date(y, m - 1, d);
    }
    const dateStr = dateObj ? formatLocalDate(dateObj) : '';

    // Parse time range ("10:45 bis 12:15", "10:45–12:15", "9:00", "10am to 11am")
    let startTime = '';
    let endTime = '';
    let allDay = false;

    const rangeMatch = rawText.match(/(\d{1,2}:\d{2})\s*(?:bis|–|-|to)\s*(\d{1,2}:\d{2})/i);
    if (rangeMatch) {
      startTime = normalizeTime24(rangeMatch[1]);
      endTime = normalizeTime24(rangeMatch[2]);
    } else if (/ganztägig|all day/i.test(rawText) || (!chip.closest('[data-ol-time-col="true"]') && !/\d{1,2}:\d{2}/.test(rawText))) {
      allDay = true;
    } else {
      const singleTime = rawText.match(/\b(\d{1,2}:\d{2})\b/);
      if (singleTime) startTime = normalizeTime24(singleTime[1]);
    }

    // Extract Ort & Kalender/Organisator if present in screen-reader segments
    const segments = rawText.split(',').map((s) => s.trim()).filter(Boolean);
    let location = '';
    let organizer = '';
    for (const seg of segments) {
      if (/^(ort|location)\s*:/i.test(seg)) {
        location = seg.replace(/^(ort|location)\s*:\s*/i, '').trim();
      } else if (/^(kalender|calendar)\s*:/i.test(seg)) {
        organizer = seg.replace(/^(kalender|calendar)\s*:\s*/i, '').trim();
      }
    }

    // Extract title cleanly: prefer visible title text in chip (preserves commas inside titles!),
    // falling back to filtered aria-label segments joined with ', '.
    let title = extractVisibleChipTitle(chip);
    if (!title) {
      if (segments.length >= 2) {
        const startIdx = /^(\d{1,2}:\d{2}|ganztägig|all day)/i.test(segments[0]) ? 1 : 0;
        let endIdx = segments.length;
        while (endIdx > startIdx + 1 && isMetadataSegment(segments[endIdx - 1])) {
          endIdx--;
        }
        const titleSegments = segments.slice(startIdx, endIdx).filter((s) => !isMetadataSegment(s));
        title = titleSegments.join(', ') || segments[startIdx] || segments[0];
      } else {
        title = rawText
          .replace(/(\d{1,2}:\d{2})\s*(?:bis|–|-|to)\s*(\d{1,2}:\d{2})/gi, '')
          .replace(/^\d{1,2}:\d{2}\s*/, '')
          .trim();
      }
    }

    const matchedTag = matchEventTagFromText(title);
    const sortDateMs = String(dateObj ? dateObj.getTime() : 0).padStart(15, '0');
    const sortTime = allDay ? '00:00' : (startTime || '00:00');

    const allDayLabel = cfg.t('exportAllDay');

    return {
      id: eventId || `${dateStr}|${startTime}|${title}`,
      title: title || rawText,
      start: allDay ? `${dateStr} (${allDayLabel})`.trim() : `${dateStr} ${startTime}`.trim(),
      end: allDay ? dateStr : `${dateStr} ${endTime}`.trim(),
      location,
      description: '',
      organizer,
      guests: '',
      tag: matchedTag ? matchedTag.name : '',
      sortKey: `${sortDateMs}-${sortTime}`
    };
  }

  function extractVisibleEventsQuick() {
    const main = document.querySelector('[role="main"]');
    if (!main) return [];
    const chips = Array.from(
      main.querySelectorAll('[data-eventchip], [data-eventid][role="button"], [data-draggable-id][role="button"]')
    ).filter((c) => !c.querySelector('[data-eventchip]') && c.offsetWidth > 0 && c.offsetHeight > 0);

    const byId = new Map();
    for (const chip of chips) {
      const parsed = parseEventChipBasic(chip);
      if (!parsed) continue;
      if (!byId.has(parsed.id)) {
        byId.set(parsed.id, { parsed, chip });
      }
    }

    return Array.from(byId.values())
      .map((x) => x.parsed)
      .sort((a, b) => a.sortKey.localeCompare(b.sortKey));
  }

  function closeSettingsDrawer() {
    const backdrop = document.getElementById(BACKDROP_ID);
    const drawer = document.getElementById(DRAWER_ID);
    if (backdrop) backdrop.classList.remove('ol-open');
    if (drawer) drawer.classList.remove('ol-open');
  }

  // ---------- Mini-Calendar Selected Days Highlighting ----------

  function collectVisibleMainYmds() {
    const main = document.querySelector('[role="main"]');
    if (!main) return new Set();

    const visibleYmds = new Set();
    const view = detectCurrentView();

    if (view === 'month') {
      const cells = main.querySelectorAll('[data-datekey]');
      const countsByMonth = new Map();
      const parsed = [];
      cells.forEach((el) => {
        const d = decodeDateKey(el.getAttribute('data-datekey'));
        if (!d) return;
        const ym = `${d.getFullYear()}-${d.getMonth()}`;
        countsByMonth.set(ym, (countsByMonth.get(ym) || 0) + 1);
        parsed.push({ ymd: dateToYmd(d), ym });
      });

      let bestYm = null;
      let maxCount = 0;
      for (const [ym, count] of countsByMonth.entries()) {
        if (count > maxCount) {
          maxCount = count;
          bestYm = ym;
        }
      }

      if (bestYm) {
        for (const item of parsed) {
          if (item.ym === bestYm) visibleYmds.add(item.ymd);
        }
      }
      return visibleYmds;
    }

    const cols = main.querySelectorAll('[data-ol-time-col="true"][data-datekey], [role="columnheader"][data-datekey]');
    cols.forEach((el) => {
      const d = decodeDateKey(el.getAttribute('data-datekey'));
      if (d) visibleYmds.add(dateToYmd(d));
    });

    if (visibleYmds.size === 0) {
      main.querySelectorAll('[role="grid"] [data-datekey]').forEach((el) => {
        const d = decodeDateKey(el.getAttribute('data-datekey'));
        if (d) visibleYmds.add(dateToYmd(d));
      });
    }

    return visibleYmds;
  }

  function resolveMiniCellYmd(cell, headerMonthYear, weekRowIdx) {
    const dkEl = cell.hasAttribute('data-datekey') ? cell : cell.querySelector('[data-datekey]');
    if (dkEl) {
      const d = decodeDateKey(dkEl.getAttribute('data-datekey'));
      if (d) return dateToYmd(d);
    }

    const ddEl = cell.hasAttribute('data-date')
      ? cell
      : cell.querySelector('[data-date], [data-iso-date]');
    if (ddEl) {
      const iso = parseCompactIsoDate(ddEl.getAttribute('data-date') || ddEl.getAttribute('data-iso-date'));
      if (iso) return iso;
    }

    const ariaCandidates = [cell, ...cell.querySelectorAll('[aria-label]')];
    for (const aEl of ariaCandidates) {
      const lbl = aEl.getAttribute('aria-label');
      if (!lbl) continue;
      const parsed = parseLocalizedDateLabel(lbl);
      if (parsed) return parsed;
    }

    if (headerMonthYear) {
      const numMatch = (cell.textContent || '').trim().match(/^(\d{1,2})$/);
      if (numMatch) {
        const dayNum = parseInt(numMatch[1], 10);
        let y = headerMonthYear.year;
        let m = headerMonthYear.month;
        if (weekRowIdx === 0 && dayNum > 20) {
          m -= 1;
          if (m < 1) { m = 12; y -= 1; }
        } else if (weekRowIdx >= 4 && dayNum < 15) {
          m += 1;
          if (m > 12) { m = 1; y += 1; }
        }
        return toYmd(y, m, dayNum);
      }
    }

    return null;
  }

  function enhanceMiniCalendarSelection() {
    const miniCals = Array.from(document.querySelectorAll('[data-ol-minical="true"]')).filter(
      (el) => el.offsetWidth > 0 && el.offsetHeight > 0
    );
    if (miniCals.length === 0) return;

    const visibleYmds = collectVisibleMainYmds();
    const today = getTodayParts();

    for (const miniCal of miniCals) {
      miniCal.querySelectorAll('[data-ol-mini-selected], [data-ol-mini-today], [data-ol-mini-user-selected]').forEach((el) => {
        el.removeAttribute('data-ol-mini-selected');
        el.removeAttribute('data-ol-mini-cap');
        el.removeAttribute('data-ol-mini-today');
        el.removeAttribute('data-ol-mini-user-selected');
      });

      if (!currentSettings.highlightMiniCalRange || visibleYmds.size === 0) continue;

      let headerMonthYear = null;
      const searchRoot =
        miniCal.parentElement && miniCal.parentElement.offsetWidth < 340 ? miniCal.parentElement : miniCal;
      for (const h of searchRoot.querySelectorAll('span, div, h2, h3')) {
        if (h.children.length === 0) {
          const parsed = parseMonthYearTitle(h.textContent);
          if (parsed) {
            headerMonthYear = parsed;
            break;
          }
        }
      }

      const rows = Array.from(miniCal.querySelectorAll('[role="row"], tr'));
      const seenRows = new Set();
      let weekRowIdx = 0;
      let matchedAnyCell = false;

      for (const row of rows) {
        if (seenRows.has(row)) continue;
        seenRows.add(row);

        let cells = Array.from(row.querySelectorAll('[role="gridcell"], td'));
        if (cells.length < 7) {
          cells = Array.from(row.querySelectorAll('button, [role="button"]'));
        }
        if (cells.length < 7) continue;

        const numericCells = cells.filter((c) => /^\d{1,2}$/.test((c.textContent || '').trim()));
        if (numericCells.length < 5) continue;

        const dayCells = cells.length >= 8 ? cells.slice(cells.length - 7) : cells;
        const selectedInRow = [];

        dayCells.forEach((cell) => {
          const ymd = resolveMiniCellYmd(cell, headerMonthYear, weekRowIdx);
          if (!ymd) return;
          matchedAnyCell = true;

          if (ymd === today.ymd) {
            cell.setAttribute('data-ol-mini-today', 'true');
          }

          if (currentSettings.enableDaySelection && selectedDate && ymd === selectedDate.ymd) {
            cell.setAttribute('data-ol-mini-user-selected', 'true');
          }

          if (visibleYmds.has(ymd)) {
            cell.setAttribute('data-ol-mini-selected', 'true');
            selectedInRow.push(cell);
          }
        });

        if (selectedInRow.length === 1) {
          selectedInRow[0].setAttribute('data-ol-mini-cap', 'both');
        } else if (selectedInRow.length > 1) {
          selectedInRow[0].setAttribute('data-ol-mini-cap', 'start');
          selectedInRow[selectedInRow.length - 1].setAttribute('data-ol-mini-cap', 'end');
        }

        weekRowIdx++;
      }

      if (!matchedAnyCell) {
        const flatDays = Array.from(miniCal.querySelectorAll('[role="gridcell"], button, [role="button"]')).filter(
          (el) => /^\d{1,2}$/.test((el.textContent || '').trim())
        );
        flatDays.forEach((cell, idx) => {
          const approxRow = Math.floor(idx / 7);
          const ymd = resolveMiniCellYmd(cell, headerMonthYear, approxRow);
          if (!ymd) return;
          if (ymd === today.ymd) {
            cell.setAttribute('data-ol-mini-today', 'true');
          }
          if (currentSettings.enableDaySelection && selectedDate && ymd === selectedDate.ymd) {
            cell.setAttribute('data-ol-mini-user-selected', 'true');
          }
          if (visibleYmds.has(ymd)) {
            cell.setAttribute('data-ol-mini-selected', 'true');
            cell.setAttribute('data-ol-mini-cap', 'both');
          }
        });
      }
    }
  }

  // ---------- Event Chips & Grid Cells Enhancement ----------

  function tagInnerEventDot(chip) {
    // Detect tiny circular colored dot used in Google Calendar Month view timed events
    const candidates = chip.querySelectorAll('div, span');
    for (const el of candidates) {
      if (el.children.length > 0 || (el.textContent || '').trim().length > 0) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width >= 4 && rect.width <= 14 && rect.height >= 4 && rect.height <= 14 && Math.abs(rect.width - rect.height) <= 2) {
        const cs = window.getComputedStyle(el);
        const hasColor =
          cfg.parseCssColor(cs.backgroundColor) ||
          cfg.parseCssColor(cs.borderColor) ||
          cfg.parseCssColor(el.style.borderColor) ||
          cfg.parseCssColor(el.style.backgroundColor);
        if (hasColor) {
          el.setAttribute('data-ol-event-dot', 'true');
          return hasColor;
        }
      }
    }
    return null;
  }

  function extractOriginalEventRgb(chip) {
    // Always tag inner dot so Month view hides redundant dot cleanly
    const dotRgb = tagInnerEventDot(chip);

    if (chip.dataset.olOrigColor) {
      const cached = cfg.parseCssColor(chip.dataset.olOrigColor);
      if (cached) return cached;
    }

    const inlineBg = cfg.parseCssColor(chip.style.backgroundColor);
    if (inlineBg) {
      chip.dataset.olOrigColor = cfg.rgbToHex(inlineBg);
      return inlineBg;
    }

    const inlineBorder = cfg.parseCssColor(chip.style.borderColor);
    if (inlineBorder) {
      chip.dataset.olOrigColor = cfg.rgbToHex(inlineBorder);
      return inlineBorder;
    }

    if (dotRgb) {
      chip.dataset.olOrigColor = cfg.rgbToHex(dotRgb);
      return dotRgb;
    }

    const coloredChild = chip.querySelector('[style*="background-color"], [style*="border-color"]');
    if (coloredChild) {
      const childRgb =
        cfg.parseCssColor(coloredChild.style.backgroundColor) ||
        cfg.parseCssColor(coloredChild.style.borderColor);
      if (childRgb) {
        chip.dataset.olOrigColor = cfg.rgbToHex(childRgb);
        return childRgb;
      }
    }

    if (!chip.hasAttribute('data-ol-event-styled')) {
      const computed = window.getComputedStyle(chip);
      const compRgb = cfg.parseCssColor(computed.backgroundColor);
      if (compRgb && !(compRgb.r > 245 && compRgb.g > 245 && compRgb.b > 245)) {
        chip.dataset.olOrigColor = cfg.rgbToHex(compRgb);
        return compRgb;
      }
    }

    return null;
  }

  function enhanceEventChips(forceRestyle) {
    const isDark = cfg.resolveIsDark(currentSettings.theme);
    const styleMode = currentSettings.eventStyle;
    const tagsHash = currentSettings.enableEventTags
      ? (currentSettings.eventTags || []).map((t) => `${t.name}:${t.color}`).join('|')
      : 'off';
    const styleKey = `${isDark ? 'd' : 'l'}-${styleMode}-${tagsHash}`;
    const isMonthView = detectGoogleView() === 'month';

    const chips = document.querySelectorAll('[data-eventchip], [data-eventid][role="button"], [data-draggable-id][role="button"]');
    chips.forEach((chip) => {
      if (chip.querySelector('[data-eventchip]')) return;

      if (isMonthView && chip.closest('[role="main"]')) {
        chip.setAttribute('data-ol-month-event', 'true');
      } else {
        chip.removeAttribute('data-ol-month-event');
      }

      const matchedTag = matchEventTagFromText(chip.textContent || chip.getAttribute('aria-label') || '');
      const chipStyleKey = `${styleKey}-${matchedTag ? matchedTag.id : 'none'}`;
      const isTimedChip = !isMonthView && Boolean(chip.closest('[data-ol-time-col="true"]'));
      const currentInlineZ = isTimedChip ? parseInt(chip.style.zIndex || '0', 10) : 10;
      const hasInlineVars =
        Boolean(chip.style.getPropertyValue('--ol-ev-bg')) &&
        Boolean(chip.style.getPropertyValue('--ol-ev-bar')) &&
        (!isTimedChip || currentInlineZ >= 10);

      if (!forceRestyle && hasInlineVars && chip.dataset.olStyleKey === chipStyleKey && chip.dataset.olEventStyled === 'true') {
        return;
      }

      // Always capture Google's original color BEFORE applying any tag override so removing a tag restores it
      const origRgb = extractOriginalEventRgb(chip);
      const rgb = matchedTag ? cfg.hexToRgb(matchedTag.color) : origRgb;
      if (!rgb) return;
      if (matchedTag) {
        chip.dataset.olDisplayColor = matchedTag.color;
      } else {
        delete chip.dataset.olDisplayColor;
      }

      const evColors = cfg.deriveEventColors(rgb, isDark, styleMode);
      chip.style.setProperty('--ol-ev-bar', evColors.bar);
      chip.style.setProperty('--ol-ev-bg', evColors.bg);
      chip.style.setProperty('--ol-ev-bg-hover', evColors.bgHover);
      chip.style.setProperty('--ol-ev-text', evColors.text);
      chip.style.setProperty('--ol-ev-subtext', evColors.subtext);

      // Keep timed events reliably above horizontal hour gridlines (z-index: 3) while preserving overlap order
      if (isTimedChip) {
        if (chip.dataset.olOrigZ === undefined) {
          const parsedZ = parseInt(chip.style.zIndex || window.getComputedStyle(chip).zIndex, 10);
          chip.dataset.olOrigZ = Number.isFinite(parsedZ) && parsedZ > 0 && parsedZ < 10 ? String(parsedZ) : '';
        }
        const baseZ = Math.min(9, Math.max(1, parseInt(chip.dataset.olOrigZ || '4', 10) || 4));
        chip.style.setProperty('z-index', String(10 + baseZ), 'important');
      }

      chip.setAttribute('data-ol-event-styled', 'true');
      chip.dataset.olStyleKey = chipStyleKey;

      // Determine past status in ALL views (timed columns, all-day strip, and Month view overlay!)
      let isPastEvent = Boolean(chip.closest('[data-ol-past-day="true"]'));
      if (!isPastEvent) {
        const today = getTodayParts();
        const datedAnc = chip.closest('[data-datekey]');
        let evDate = datedAnc ? decodeDateKey(datedAnc.getAttribute('data-datekey')) : null;
        if (!evDate) {
          const ymdStr = parseLocalizedDateLabel(chip.getAttribute('aria-label') || chip.textContent || '');
          if (ymdStr) {
            const [y, m, d] = ymdStr.split('-').map(Number);
            if (y && m && d) evDate = new Date(y, m - 1, d);
          }
        }
        if (!evDate) {
          const r = chip.getBoundingClientRect();
          if (r.width > 0 && r.height > 0) {
            const cell = findMonthCellAtPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2);
            if (cell && cell.getAttribute('data-ol-past-day') === 'true') {
              isPastEvent = true;
            }
          }
        }
        if (evDate && evDate.getTime() < today.midnightMs) {
          isPastEvent = true;
        }
      }
      if (isPastEvent) {
        chip.setAttribute('data-ol-past', 'true');
      } else {
        chip.removeAttribute('data-ol-past');
      }
    });
  }

  function fixMonthEventOverlaps() {
    const main = document.querySelector('[role="main"]');
    if (!main) return;

    const monthChips = Array.from(main.querySelectorAll('[data-ol-month-event="true"]'));
    if (detectGoogleView() !== 'month' || monthChips.length < 2) {
      for (const chip of monthChips) {
        if (chip.dataset.olYShift) {
          chip.style.removeProperty('transform');
          delete chip.dataset.olYShift;
        }
      }
      return;
    }

    const monthCells = Array.from(main.querySelectorAll('[data-ol-month-cell="true"]')).filter(
      (c) => c.offsetWidth > 40 && c.offsetHeight > 40
    );
    if (monthCells.length === 0) return;

    // Measure natural (unshifted) rects WITHOUT touching style first to avoid redundant mutations & reflows
    const naturalRects = new Map();
    const desiredShifts = new Map();
    for (const chip of monthChips) {
      const r = chip.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        const prevShift = parseInt(chip.dataset.olYShift || '0', 10) || 0;
        naturalRects.set(chip, {
          top: r.top - prevShift,
          bottom: r.bottom - prevShift,
          left: r.left,
          right: r.right,
          width: r.width,
          height: r.height
        });
        desiredShifts.set(chip, 0);
      }
    }

    for (const cell of monthCells) {
      const cRect = cell.getBoundingClientRect();
      const inCell = [];
      for (const [chip, r] of naturalRects.entries()) {
        const midY = (r.top + r.bottom) / 2;
        if (midY < cRect.top || midY > cRect.bottom) continue;
        const overlapX = Math.min(r.right, cRect.right) - Math.max(r.left, cRect.left);
        if (overlapX > Math.min(r.width, cRect.width) * 0.25) {
          inCell.push({ chip, rect: r });
        }
      }

      if (inCell.length < 2) continue;
      inCell.sort((a, b) => a.rect.top - b.rect.top);

      let cursorY = -Infinity;
      for (const item of inCell) {
        const currentShift = desiredShifts.get(item.chip) || 0;
        const effTop = item.rect.top + currentShift;
        const effBottom = item.rect.bottom + currentShift;
        if (effTop < cursorY) {
          const extra = Math.ceil(cursorY - effTop);
          const totalShift = currentShift + extra;
          desiredShifts.set(item.chip, totalShift);
          cursorY = effBottom + extra + 2;
        } else {
          cursorY = effBottom + 2;
        }
      }
    }

    // Apply DOM style writes ONLY when a chip's shift actually changed
    for (const chip of monthChips) {
      const prevShift = parseInt(chip.dataset.olYShift || '0', 10) || 0;
      const nextShift = desiredShifts.get(chip) || 0;
      if (nextShift === prevShift) continue;
      if (nextShift > 0) {
        chip.style.setProperty('transform', `translateY(${nextShift}px)`, 'important');
        chip.dataset.olYShift = String(nextShift);
      } else {
        chip.style.removeProperty('transform');
        delete chip.dataset.olYShift;
      }
    }
  }

  function enhanceDateCells() {
    const today = getTodayParts();
    const isMonthView = detectGoogleView() === 'month';
    const shadedDays = Array.isArray(currentSettings.shadedDays) ? currentSettings.shadedDays : [0, 6];
    const shadedSig = shadedDays.join(',');
    const dateEls = document.querySelectorAll('[data-datekey]');
    dateEls.forEach((el) => {
      const raw = el.getAttribute('data-datekey');
      const decodeSig = `${raw}|${today.ymd}|${shadedSig}`;
      const needsReeval =
        el.dataset.olDecodedKey !== decodeSig ||
        (el.closest('[role="grid"]') && el.offsetHeight > 450 && !el.hasAttribute('data-ol-time-col')) ||
        (isMonthView && el.closest('[role="main"]') && !el.hasAttribute('data-ol-month-checked'));
      if (!needsReeval) return;
      el.dataset.olDecodedKey = decodeSig;

      const date = decodeDateKey(raw);
      if (!date) return;

      const ymd = dateToYmd(date);
      const dow = date.getDay();
      const isWeekend = shadedDays.includes(dow);
      const isToday =
        date.getFullYear() === today.year &&
        date.getMonth() === today.month &&
        date.getDate() === today.day;
      const isPast = date.getTime() < today.midnightMs;

      const applyFlags = (target) => {
        target.dataset.olYmd = ymd;
        if (isWeekend) target.setAttribute('data-ol-weekend', 'true');
        else target.removeAttribute('data-ol-weekend');
        if (isToday) target.setAttribute('data-ol-today', 'true');
        else target.removeAttribute('data-ol-today');
        if (isPast) target.setAttribute('data-ol-past-day', 'true');
        else target.removeAttribute('data-ol-past-day');
      };

      applyFlags(el);

      if (el.closest('[role="grid"]') && el.offsetHeight > 450) {
        el.setAttribute('data-ol-time-col', 'true');
      } else if (isMonthView && el.closest('[role="main"]') && !el.closest('[role="columnheader"]')) {
        el.setAttribute('data-ol-month-checked', '1');
        const box = resolveMonthDayBox(el);
        const maxCellWidth = Math.max(380, window.innerWidth * 0.25);
        if (box && box.offsetHeight >= 45 && box.offsetWidth >= 45 && box.offsetWidth < maxCellWidth) {
          box.setAttribute('data-ol-month-cell', 'true');
          applyFlags(box);
        }
      }
    });
  }

  function enhanceSemanticElements() {
    // 1. Tag Header & Header Wrapper
    const header = document.querySelector('header[role="banner"]');
    if (header) {
      if (
        header.parentElement &&
        header.parentElement !== document.body &&
        header.parentElement.children.length === 1
      ) {
        header.parentElement.setAttribute('data-ol-header-wrap', 'true');
      }

      // Ensure no element inside <header> ever has data-ol-sidebar!
      header.querySelectorAll('[data-ol-sidebar]').forEach((el) => el.removeAttribute('data-ol-sidebar'));

      // Tag ONLY the real visible top bar child inside <header>; collapse non-interactive ghost divs!
      for (const child of header.children) {
        if (child.tagName !== 'DIV') continue;
        if (child.querySelector('button, [role="button"], input, form, [role="menu"], [role="dialog"]')) {
          child.setAttribute('data-ol-header-bar', 'true');
          child.removeAttribute('data-ol-header-ghost');
        } else if ((child.textContent || '').trim().length === 0) {
          child.setAttribute('data-ol-header-ghost', 'true');
        }
      }

      const burger =
        header.querySelector('[aria-label="Hauptmenü"], [aria-label="Hauptleiste"], [aria-label="Main drawer"], [aria-label*="menü" i], [aria-label*="menu" i]') ||
        header.querySelector('button, [role="button"]');
      if (burger) {
        burger.setAttribute('data-ol-role', 'hamburger-btn');
        if (burger.parentElement && burger.parentElement.offsetWidth <= 64) {
          burger.parentElement.setAttribute('data-ol-role', 'hamburger-btn');
        }
      }

      header.querySelectorAll('span, div').forEach((el) => {
        if (el.children.length === 0 && !el.dataset.olKwChecked) {
          const t = (el.textContent || '').trim();
          if (!t) return;
          if (/^(KW|W)\s?\d{1,2}$/i.test(t)) {
            el.setAttribute('data-ol-role', 'kw-badge');
          }
          el.dataset.olKwChecked = '1';
        }
      });

      header.querySelectorAll('button[aria-label], [role="button"][aria-label], a[aria-label], button[data-tooltip], [role="button"][data-tooltip]').forEach((el) => {
        if (el.dataset.olTagged) return;
        const label = `${el.getAttribute('aria-label') || ''} ${el.getAttribute('data-tooltip') || ''}`.trim().toLowerCase();
        if (!label) return;
        if (
          label.includes('google apps') ||
          label.includes('google-apps') ||
          label.includes('apps von google')
        ) {
          const wrap = el.closest('[data-ogsr-up]') || el.parentElement || el;
          wrap.setAttribute('data-ol-role', 'google-apps');
          el.dataset.olTagged = '1';
        } else if (
          label === 'support' ||
          label === 'hilfe' ||
          label.includes('hilfe und feedback') ||
          /\b(support|help)\b/.test(label)
        ) {
          el.setAttribute('data-ol-role', 'help-btn');
          el.dataset.olTagged = '1';
        } else if (label.includes('gemini')) {
          el.setAttribute('data-ol-role', 'gemini-btn');
          el.dataset.olTagged = '1';
        }
      });

      // Tag Google Workspace / Google One "Upgrade" CTA button in header
      header.querySelectorAll('a, button, [role="button"]').forEach((el) => {
        if (el.dataset.olUpgradeChecked) return;
        const label = (el.getAttribute('aria-label') || '').toLowerCase();
        const txt = (el.textContent || '').trim().toLowerCase();
        const href = (el.getAttribute('href') || '').toLowerCase();
        if (!label && !txt && !href) return;
        el.dataset.olUpgradeChecked = '1';
        const combined = `${label} ${txt}`;
        if (
          /\b(upgrade|upgraden)\b/i.test(combined) ||
          href.includes('one.google.com') ||
          href.includes('workspace.google.com/pricing') ||
          href.includes('workspace.google.com/individual')
        ) {
          let target = el;
          if (
            target.parentElement &&
            target.parentElement !== header &&
            !target.parentElement.hasAttribute('data-ol-header-bar') &&
            target.parentElement.children.length === 1 &&
            target.parentElement.offsetWidth <= 190
          ) {
            target = target.parentElement;
          }
          target.setAttribute('data-ol-role', 'upgrade-btn');
        }
      });
    }

    // 2. Tag Create Button & its empty top slot so sidebar sits flush at top when Ribbon is on
    const createBtn = findNativeCreateButton();
    if (createBtn && !createBtn.hasAttribute('data-ol-create-button')) {
      createBtn.setAttribute('data-ol-create-button', 'true');
      let wrap = createBtn.parentElement;
      while (
        wrap &&
        wrap !== document.body &&
        !wrap.querySelector('[role="grid"]') &&
        !wrap.querySelector('[role="main"]') &&
        wrap.offsetHeight > 0 &&
        wrap.offsetHeight <= 110 &&
        wrap.offsetWidth <= 300
      ) {
        wrap.setAttribute('data-ol-create-wrap', 'true');
        wrap = wrap.parentElement;
      }
    }

    // 3. Tag mini-calendar in left drawer FIRST (so sidebar fallback can always locate it on frame 1!)
    document.querySelectorAll('[role="grid"], table').forEach((grid) => {
      if (grid.dataset.olMiniTagged || grid.closest('[role="dialog"]') || grid.closest('[role="main"]')) return;
      if (grid.offsetWidth > 120 && grid.offsetWidth < 310 && grid.offsetHeight > 100 && grid.offsetHeight < 340) {
        let card = grid;
        for (let i = 0; i < 3; i++) {
          const p = card.parentElement;
          if (!p || p === document.body || p.hasAttribute('data-ol-sidebar')) break;
          if (p.offsetWidth < 320 && p.offsetHeight < 360) {
            card = p;
          } else {
            break;
          }
        }
        card.setAttribute('data-ol-minical', 'true');
        grid.dataset.olMiniTagged = '1';

        // Walk up to remove Google's reserved ~64px top padding/margin above the mini-calendar!
        let anc = card;
        for (let i = 0; i < 5; i++) {
          if (!anc || anc === document.body || anc.closest('header') || anc.closest('[role="main"]')) break;
          if (anc.offsetWidth > 360) break;
          const cs = window.getComputedStyle(anc);
          if (parseFloat(cs.paddingTop) > 14 || parseFloat(cs.marginTop) > 14) {
            anc.setAttribute('data-ol-sidebar-top', 'true');
          }
          anc = anc.parentElement;
        }
      }
    });

    // 4. Tag left sidebar container (ONLY outside <header>!) so sidebar-scoped scans can target it
    let sidebarEl = document.querySelector('[data-ol-sidebar="true"]');
    if (!sidebarEl || !document.contains(sidebarEl)) {
      const navCandidates = document.querySelectorAll(
        '[role="navigation"], [aria-label="Hauptleiste"], [aria-label="Main drawer"], [aria-label="Navigation"]'
      );
      for (const nav of navCandidates) {
        if (nav.closest('header') || nav.closest('[role="main"]')) continue;
        if (nav.offsetHeight > 250 && nav.offsetWidth > 150 && nav.offsetWidth < 360) {
          nav.setAttribute('data-ol-sidebar', 'true');
          sidebarEl = nav;
          break;
        }
      }
      if (!sidebarEl) {
        const miniCal = document.querySelector('[data-ol-minical="true"]');
        let anc = miniCal ? miniCal.parentElement : null;
        while (anc && anc !== document.body && !anc.closest('header') && !anc.closest('[role="main"]')) {
          if (anc.offsetHeight > 250 && anc.offsetWidth > 150 && anc.offsetWidth < 360) {
            sidebarEl = anc;
          } else if (anc.offsetWidth >= 360) {
            break;
          }
          anc = anc.parentElement;
        }
        if (sidebarEl) sidebarEl.setAttribute('data-ol-sidebar', 'true');
      }
    }

    // 5. Tag "Personen suchen" / "Search for people" (strictly scoped to sidebar & memoized per element)
    const peoplePhrases = ['personen suchen', 'search for people', 'mit anderen treffen', 'meet with'];
    if (sidebarEl) {
      sidebarEl.querySelectorAll('input, button, [role="button"], [role="combobox"], div').forEach((el) => {
        if (el.dataset.olPeopleChecked) return;

        const isControl =
          el.tagName === 'INPUT' ||
          el.tagName === 'BUTTON' ||
          el.getAttribute('role') === 'button' ||
          el.getAttribute('role') === 'combobox';
        if (!isControl && el.children.length > 2) return;

        const combined = `${el.getAttribute('aria-label') || ''} ${el.getAttribute('placeholder') || ''} ${(el.textContent || '').trim()}`.trim().toLowerCase();
        if (!combined) return;
        el.dataset.olPeopleChecked = '1';
        if (combined.length > 60) return;

        if (peoplePhrases.some((p) => combined.includes(p))) {
          let box = el;
          while (
            box.parentElement &&
            box.parentElement !== document.body &&
            !box.parentElement.hasAttribute('data-ol-sidebar') &&
            box.parentElement.offsetHeight <= 76 &&
            box.parentElement.offsetWidth <= 300
          ) {
            box = box.parentElement;
          }
          box.setAttribute('data-ol-role', 'meet-people');
        }
      });
    }

    // 5b. Tag ONLY the RIGHT-HAND Google Workspace side panel (Keep/Tasks/Add-ons)
    // NEVER touch [role="complementary"] on the LEFT sidebar ("Meine Kalender" / "Weitere Kalender")!
    document.querySelectorAll('[role="complementary"]').forEach((el) => {
      if (el.closest('header') || el.closest('[data-ol-sidebar="true"]')) {
        el.removeAttribute('data-ol-role');
        return;
      }
      const rect = el.getBoundingClientRect();
      // Right-hand side panel always sits at the far right edge of the viewport
      if (rect.width > 0 && rect.left > window.innerWidth * 0.65) {
        el.setAttribute('data-ol-role', 'right-panel');
      }
    });

    // 6b. Tag the 24-row horizontal hour-lines layer inside Week/Day grid so its z-index stays below events
    const curViewForGrid = detectGoogleView();
    const mainEl = curViewForGrid !== 'month' && curViewForGrid !== 'year' ? document.querySelector('[role="main"]') : null;
    if (mainEl && !mainEl.querySelector('[data-ol-gridlines="true"]')) {
      const candidates = mainEl.querySelectorAll('div');
      for (const div of candidates) {
        if (div.children.length !== 24) continue;
        if (div.offsetHeight < 700) continue;
        if ((div.textContent || '').trim().length > 0) continue;
        if (div.querySelector('[data-eventchip], [data-datekey], [role="gridcell"], [role="button"]')) continue;
        const firstH = div.children[0].offsetHeight;
        const lastH = div.children[23].offsetHeight;
        if (firstH >= 24 && firstH <= 96 && Math.abs(firstH - lastH) <= 4) {
          div.setAttribute('data-ol-gridlines', 'true');
          break;
        }
      }
    }

    // 7. Tag "Now" current-time indicator line (handles both 1-4px bars and 0px border-top lines with ::before dot)
    const todayCol = document.querySelector('[data-ol-today="true"][data-ol-time-col="true"]');
    if (todayCol && !todayCol.querySelector('[data-ol-now-line="true"]')) {
      const candidates = todayCol.querySelectorAll('div[style*="top:"]');
      for (const el of candidates) {
        if (el.hasAttribute('data-eventchip') || el.hasAttribute('data-eventid') || el.id === SLOT_SEL_ID) continue;
        const rect = el.getBoundingClientRect();
        if (rect.height >= 0 && rect.height <= 6 && rect.width > 30) {
          const cs = window.getComputedStyle(el);
          const hasLine =
            (cs.borderTopWidth && parseFloat(cs.borderTopWidth) >= 1 && cs.borderTopStyle !== 'none') ||
            (cs.backgroundColor && cs.backgroundColor !== 'rgba(0, 0, 0, 0)' && cs.backgroundColor !== 'transparent');
          if (hasLine) {
            el.setAttribute('data-ol-now-line', 'true');
            const dot = el.previousElementSibling || el.firstElementChild;
            if (dot) {
              const dr = dot.getBoundingClientRect();
              if (dr.width >= 6 && dr.width <= 16 && Math.abs(dr.width - dr.height) <= 2) {
                dot.setAttribute('data-ol-now-dot', 'true');
              }
            }
            break;
          }
        }
      }
    }
  }

  // ---------- Main Enhancement Scheduler ----------

  let pendingForceRestyle = false;

  function scheduleEnhanceDom(forceRestyle = false) {
    if (forceRestyle) pendingForceRestyle = true;
    if (scheduledFrame) return;
    scheduledFrame = window.requestAnimationFrame(() => {
      scheduledFrame = null;
      if (!document.body) return;
      isEnhancing = true;
      try {
        enhanceGearSettingsMenu();

        if (!currentSettings.enabled) return;

        const shouldForce = pendingForceRestyle;
        pendingForceRestyle = false;
        ensureActionRibbon();
        enhanceDateCells();
        enhanceSemanticElements();
        enhanceEventChips(shouldForce);
        enhanceEventDialogTags();
        fixMonthEventOverlaps();
        enhanceAllDayColumnTinting();
        applySelectedDayHighlights();
        renderSlotSelection();
        enhanceMiniCalendarSelection();
        updateRibbonActiveState();
      } finally {
        if (observer) observer.takeRecords();
        isEnhancing = false;
      }
    });
  }

  function scheduleMidnightRefresh() {
    if (midnightTimer) {
      clearTimeout(midnightTimer);
      midnightTimer = null;
    }
    const now = new Date();
    const nextMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 5, 0);
    const delayMs = Math.max(5000, nextMidnight.getTime() - now.getTime());
    midnightTimer = window.setTimeout(() => {
      scheduleEnhanceDom(true);
      scheduleMidnightRefresh();
    }, delayMs);
  }

  function startObserver() {
    if (observer || !document.body) return;
    observer = new MutationObserver((mutations) => {
      if (isEnhancing) return;
      let shouldRun = false;
      for (const m of mutations) {
        if (m.type === 'childList' && m.addedNodes.length > 0) {
          shouldRun = true;
          break;
        }
        if (currentSettings.enabled && m.type === 'attributes') {
          if (m.attributeName === 'data-datekey') {
            shouldRun = true;
            break;
          }
          if (
            m.attributeName === 'style' &&
            m.target instanceof Element &&
            (m.target.hasAttribute('data-eventchip') ||
              m.target.hasAttribute('data-eventid') ||
              m.target.hasAttribute('data-draggable-id') ||
              m.target.hasAttribute('data-ol-event-styled'))
          ) {
            shouldRun = true;
            break;
          }
        }
      }
      if (shouldRun) {
        scheduleEnhanceDom(false);
      }
    });
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['data-datekey', 'style']
    });
  }

  // ---------- Initialization & Event Listeners ----------

  async function init() {
    selectedDate = loadSelectedDate();

    // Attach capture-phase listeners directly on window synchronously BEFORE async storage load
    // so they ALWAYS run ahead of Google Calendar's own jsaction listeners!
    window.addEventListener('pointerdown', handleGridPointerDown, true);
    window.addEventListener('mousedown', handleGridPointerDown, true);
    window.addEventListener('pointermove', handleGridPointerMove, true);
    window.addEventListener('mousemove', handleGridPointerMove, true);
    window.addEventListener('mouseup', handleGridPointerUp, true);
    window.addEventListener('pointerup', handleGridPointerUp, true);
    window.addEventListener('pointercancel', resetDragState, true);
    window.addEventListener('blur', resetDragState);
    window.addEventListener('click', handleDayHeaderClick, true);
    window.addEventListener('dblclick', handleDayHeaderDblClick, true);
    window.addEventListener('wheel', handleMonthWheelDisable, { capture: true, passive: false });

    const settings = await cfg.loadSettings();
    applyRootSettings(settings);
    scheduleMidnightRefresh();

    if (window.matchMedia) {
      mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
      const onMediaChange = () => {
        if (currentSettings.enabled && currentSettings.theme === 'auto') {
          applyRootSettings(currentSettings);
        }
      };
      if (mediaQuery.addEventListener) mediaQuery.addEventListener('change', onMediaChange);
    }

    window.addEventListener('message', (e) => {
      if (!e.data || typeof e.data !== 'object') return;
      const extOrigin = getExtensionOrigin();
      const drawerIframe = document.querySelector(`#${DRAWER_ID} iframe`);
      if (!extOrigin || e.origin !== extOrigin || !drawerIframe || e.source !== drawerIframe.contentWindow) {
        return;
      }
      if (e.data.type === cfg.MSG.CLOSE_DRAWER) {
        closeSettingsDrawer();
      } else if (e.data.type === cfg.MSG.REQUEST_EVENTS) {
        const events = extractVisibleEventsQuick();
        if (e.source && e.source.postMessage) {
          e.source.postMessage({ type: cfg.MSG.EVENTS_RESULT, requestId: e.data.requestId, events }, extOrigin);
        }
      }
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        const drawer = document.getElementById(DRAWER_ID);
        if (drawer && drawer.classList.contains('ol-open')) {
          closeSettingsDrawer();
          return;
        }
        if (hasOpenGoogleOverlay()) {
          return;
        }
        if (selectedDate || selectedTimeRange) {
          clearSlotSelection();
          saveSelectedDate(null);
          applySelectedDayHighlights();
          enhanceMiniCalendarSelection();
        }
      }
    });

    window.addEventListener('popstate', () => scheduleEnhanceDom(true));
    window.addEventListener('resize', () => scheduleEnhanceDom(false));

    const api = cfg.getApi();
    if (api && api.storage && api.storage.onChanged) {
      api.storage.onChanged.addListener((changes, areaName) => {
        if (areaName !== 'local' && areaName !== 'sync') return;
        if (changes[cfg.STORAGE_KEY]) {
          applyRootSettings(changes[cfg.STORAGE_KEY].newValue || {});
        }
      });
    }

    if (api && api.runtime && api.runtime.onMessage) {
      api.runtime.onMessage.addListener((msg) => {
        if (!msg || typeof msg !== 'object') return;
        if (msg.type === cfg.MSG.OPEN_DRAWER) {
          openSettingsDrawer(msg.tab || 'design');
        } else if (msg.type === cfg.MSG.EXTRACT_VISIBLE_EVENTS) {
          return Promise.resolve({ events: extractVisibleEventsQuick() });
        }
      });
    }

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', () => {
        startObserver();
        scheduleEnhanceDom(true);
      }, { once: true });
    } else {
      startObserver();
      scheduleEnhanceDom(true);
    }

    setTimeout(() => scheduleEnhanceDom(true), 1000);
    setTimeout(() => scheduleEnhanceDom(false), 2500);
  }

  init();
})();

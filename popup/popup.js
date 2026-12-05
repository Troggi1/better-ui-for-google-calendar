/**
 * Popup settings controller for "Better UI for Google Calendar".
 * Syncs every adjustment immediately to storage and active Google Calendar tabs.
 */
(function () {
  'use strict';

  const cfg = window.BetterUiConfig;
  if (!cfg) return;

  let settings = cfg.sanitizeSettings({});
  let statusTimer = null;

  const SCHEMA = cfg.SETTINGS_SCHEMA;
  const CHECKBOX_KEYS = Object.keys(SCHEMA).filter((k) => SCHEMA[k].type === 'bool');
  const RANGE_KEYS = Object.entries(SCHEMA)
    .filter(([, spec]) => spec.type === 'int' && spec.unit)
    .map(([key, spec]) => ({ key, min: spec.min, max: spec.max, unit: spec.unit }));

  let exportedEvents = [];
  let isEmbedded = false;
  let pendingPostMsgResolvers = new Map();

  // ---------- Helpers ----------

  function applyI18n() {
    document.documentElement.lang = cfg.getUiLanguage();
    document.title = cfg.t('settingsTitle');
    document.querySelectorAll('[data-i18n]').forEach((el) => {
      const msg = cfg.t(el.dataset.i18n);
      if (msg) el.textContent = msg;
    });
    document.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
      const msg = cfg.t(el.dataset.i18nPlaceholder);
      if (msg) el.setAttribute('placeholder', msg);
    });
    document.querySelectorAll('[data-i18n-title]').forEach((el) => {
      const msg = cfg.t(el.dataset.i18nTitle);
      if (msg) el.setAttribute('title', msg);
    });
    document.querySelectorAll('[data-i18n-aria]').forEach((el) => {
      const msg = cfg.t(el.dataset.i18nAria);
      if (msg) el.setAttribute('aria-label', msg);
    });
  }

  function showStatus(message) {
    const el = document.getElementById('statusText');
    if (!el) return;
    el.textContent = message;
    clearTimeout(statusTimer);
    statusTimer = setTimeout(() => {
      el.textContent = cfg.t('footerDefaultStatus');
    }, 2200);
  }

  let persistDebounceTimer = null;

  async function flushPersistAndNotify(toastMessage) {
    // Saving to storage automatically notifies all Google Calendar tabs & background via storage.onChanged
    await cfg.saveSettings(settings);
    if (toastMessage) showStatus(toastMessage);
  }

  function persistAndNotify(nextSettings, toastMessage, options) {
    // Update settings synchronously BEFORE any async write to eliminate rapid-click race conditions!
    settings = cfg.sanitizeSettings(nextSettings);
    renderUi();

    if (options && options.debounce) {
      clearTimeout(persistDebounceTimer);
      persistDebounceTimer = setTimeout(() => {
        flushPersistAndNotify(toastMessage);
      }, 100);
      return Promise.resolve(settings);
    }

    clearTimeout(persistDebounceTimer);
    return flushPersistAndNotify(toastMessage);
  }

  // ---------- Populate Static Controls ----------

  function initHourSelects() {
    const startSel = document.getElementById('workStartHour');
    const endSel = document.getElementById('workEndHour');
    startSel.replaceChildren();
    endSel.replaceChildren();

    for (let h = 0; h <= 23; h++) {
      const opt = document.createElement('option');
      opt.value = String(h);
      opt.textContent = `${String(h).padStart(2, '0')}:00`;
      startSel.appendChild(opt);
    }
    for (let h = 1; h <= 24; h++) {
      const opt = document.createElement('option');
      opt.value = String(h);
      opt.textContent = `${String(h).padStart(2, '0')}:00`;
      endSel.appendChild(opt);
    }
  }

  function initSwatches() {
    const container = document.getElementById('accentSwatches');
    container.replaceChildren();
    for (const preset of cfg.ACCENT_PRESETS) {
      const accentName = cfg.t(preset.nameKey);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'swatch';
      btn.style.backgroundColor = preset.hex;
      btn.title = accentName;
      btn.dataset.hex = preset.hex.toUpperCase();
      btn.addEventListener('click', () => {
        persistAndNotify({ ...settings, accentColor: preset.hex }, cfg.t('statusAccentPrefix', [accentName]));
      });
      container.appendChild(btn);
    }
  }

  function switchToTab(target) {
    const normalized = target === 'export' ? 'extras' : target === 'grid' ? 'calendar' : target === 'advanced' ? 'extras' : target;
    const tabs = document.querySelectorAll('.tab');
    const panels = document.querySelectorAll('.tab-panel');
    tabs.forEach((t) => {
      const active = t.dataset.tab === normalized;
      t.classList.toggle('active', active);
      t.setAttribute('aria-selected', String(active));
    });
    panels.forEach((p) => {
      p.classList.toggle('active', p.dataset.panel === normalized);
    });

    // Show live mini-preview only on visual tabs (Design & Termine) for maximum space on other tabs
    const previewStrip = document.getElementById('previewStrip');
    if (previewStrip) {
      previewStrip.classList.toggle('is-hidden', normalized !== 'design' && normalized !== 'events');
    }

    if (normalized === 'extras' && settings.enableExportTool) {
      loadVisibleEvents();
    }
  }

  function initTabs() {
    document.querySelectorAll('.tab').forEach((tab) => {
      tab.addEventListener('click', () => switchToTab(tab.dataset.tab));
    });
  }

  // ---------- Tag Manager Rendering ----------

  function renderTagManager() {
    const list = document.getElementById('tagManagerList');
    const badge = document.getElementById('eventTagsCount');
    if (!list) return;

    const tags = settings.eventTags || [];
    if (badge) badge.textContent = cfg.formatCount(tags.length, 'tagCountOne', 'tagCountOther');

    list.textContent = '';
    for (const tag of tags) {
      const row = document.createElement('div');
      row.className = 'tag-row';

      const colorInp = document.createElement('input');
      colorInp.type = 'color';
      colorInp.value = tag.color;
      colorInp.title = cfg.t('tagChangeColorTitle');
      colorInp.addEventListener('change', () => {
        const nextTags = (settings.eventTags || []).map((t) =>
          t.id === tag.id ? { ...t, color: colorInp.value } : t
        );
        persistAndNotify({ ...settings, eventTags: nextTags }, cfg.t('statusTagColorUpdated'));
      });

      const nameInp = document.createElement('input');
      nameInp.type = 'text';
      nameInp.className = 'fluent-input';
      nameInp.value = tag.name;
      nameInp.maxLength = 28;
      nameInp.addEventListener('change', () => {
        const clean = nameInp.value.replace(/[\[\]]/g, '').trim();
        if (!clean) {
          nameInp.value = tag.name;
          return;
        }
        const nextTags = (settings.eventTags || []).map((t) =>
          t.id === tag.id ? { ...t, name: clean } : t
        );
        persistAndNotify({ ...settings, eventTags: nextTags }, cfg.t('statusTagUpdated'));
      });

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'tag-del-btn';
      delBtn.textContent = '✕';
      delBtn.title = cfg.t('tagDeleteTitle');
      delBtn.addEventListener('click', () => {
        const nextTags = (settings.eventTags || []).filter((t) => t.id !== tag.id);
        persistAndNotify({ ...settings, eventTags: nextTags }, cfg.t('statusTagDeleted'));
      });

      row.append(colorInp, nameInp, delBtn);
      list.appendChild(row);
    }
  }

  // ---------- Visible Events Fetch & CSV / Excel / Clipboard Export ----------

  async function fetchVisibleEventsFromCalendar() {
    if (isEmbedded && window.parent && window.parent !== window) {
      return new Promise((resolve) => {
        const reqId = `req-${Date.now()}-${Math.random().toString(36).slice(2)}`;
        const timer = setTimeout(() => {
          pendingPostMsgResolvers.delete(reqId);
          resolve([]);
        }, 2500);
        pendingPostMsgResolvers.set(reqId, (events) => {
          clearTimeout(timer);
          resolve(events || []);
        });
        window.parent.postMessage({ type: cfg.MSG.REQUEST_EVENTS, requestId: reqId }, cfg.CALENDAR_ORIGIN);
      });
    }

    const api = cfg.getApi();
    if (!api || !api.tabs) return [];
    try {
      let tabs = await api.tabs.query({ active: true, currentWindow: true, url: cfg.CALENDAR_URL_PATTERN });
      if (!tabs || tabs.length === 0) {
        tabs = await api.tabs.query({ url: cfg.CALENDAR_URL_PATTERN });
      }
      if (!tabs || tabs.length === 0) return [];
      const resp = await api.tabs.sendMessage(tabs[0].id, { type: cfg.MSG.EXTRACT_VISIBLE_EVENTS });
      return resp && Array.isArray(resp.events) ? resp.events : [];
    } catch (e) {
      return [];
    }
  }

  function renderExportList() {
    const list = document.getElementById('exportEventsList');
    const badge = document.getElementById('exportEventCount');
    if (!list) return;
    if (badge) {
      badge.textContent = cfg.formatCount(exportedEvents.length, 'eventCountOne', 'eventCountOther');
    }

    list.textContent = '';
    if (exportedEvents.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'export-empty';
      empty.textContent = cfg.t('exportEmptyNone');
      list.appendChild(empty);
      return;
    }

    for (const ev of exportedEvents) {
      const item = document.createElement('div');
      item.className = 'export-event-item';

      const head = document.createElement('div');
      head.className = 'export-ev-head';
      const title = document.createElement('span');
      title.className = 'export-ev-title';
      title.textContent = ev.title || cfg.t('exportUntitled');
      head.appendChild(title);

      const meta = document.createElement('div');
      meta.className = 'export-ev-meta';
      const parts = [ev.start && ev.end && ev.end !== ev.start ? `${ev.start} – ${ev.end}` : ev.start];
      if (ev.location) parts.push(`📍 ${ev.location}`);
      if (ev.organizer) parts.push(ev.organizer);
      if (ev.guests) parts.push(`👥 ${ev.guests}`);
      meta.textContent = parts.filter(Boolean).join(' · ');

      item.append(head, meta);
      list.appendChild(item);
    }
  }

  async function loadVisibleEvents() {
    const list = document.getElementById('exportEventsList');
    if (list) {
      list.textContent = '';
      const msg = document.createElement('div');
      msg.className = 'export-empty';
      msg.textContent = cfg.t('exportLoading');
      list.appendChild(msg);
    }
    exportedEvents = await fetchVisibleEventsFromCalendar();
    renderExportList();
    showStatus(cfg.formatCount(exportedEvents.length, 'statusEventsLoadedOne', 'statusEventsLoadedOther'));
  }

  // Single Source of Truth for export columns (headers + row extraction)
  const EXPORT_COLUMNS = [
    { field: 'title', labelKey: 'exportColTitle' },
    { field: 'start', labelKey: 'exportColStart' },
    { field: 'end', labelKey: 'exportColEnd' },
    { field: 'location', labelKey: 'exportColLocation' },
    { field: 'description', labelKey: 'exportColDescription' },
    { field: 'organizer', labelKey: 'exportColOrganizer' },
    { field: 'guests', labelKey: 'exportColGuests' }
  ];

  function getExportHeaders() {
    return EXPORT_COLUMNS.map((col) => cfg.t(col.labelKey));
  }

  function eventToRow(ev) {
    return EXPORT_COLUMNS.map((col) => ev[col.field] || '');
  }

  function neutralizeFormula(val) {
    const s = String(val || '').replace(/\r?\n/g, ' ');
    return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  }

  function escapeCsvCell(val) {
    const s = neutralizeFormula(val);
    if (/[;"\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
    return s;
  }

  function buildCsvContent(events) {
    const lines = [getExportHeaders().map(escapeCsvCell).join(';')];
    for (const ev of events) {
      lines.push(eventToRow(ev).map(escapeCsvCell).join(';'));
    }
    return '\uFEFF' + lines.join('\r\n');
  }

  function escapeXml(val) {
    return String(val || '')
      .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // Pure-JS STORE ZIP (CRC-32) for genuine zero-warning OOXML .xlsx workbooks
  const CRC32_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) {
        c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      }
      table[i] = c >>> 0;
    }
    return table;
  })();

  function crc32(bytes) {
    let crc = 0xFFFFFFFF;
    for (let i = 0; i < bytes.length; i++) {
      crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
    }
    return (crc ^ 0xFFFFFFFF) >>> 0;
  }

  function createZipStore(files) {
    const enc = new TextEncoder();
    const localParts = [];
    const centralParts = [];
    let offset = 0;

    for (const file of files) {
      const nameBytes = enc.encode(file.name);
      const dataBytes = enc.encode(file.content);
      const crc = crc32(dataBytes);

      const local = new ArrayBuffer(30 + nameBytes.length);
      const lv = new DataView(local);
      lv.setUint32(0, 0x04034B50, true);
      lv.setUint16(4, 20, true);
      lv.setUint16(6, 0x0800, true); // UTF-8 flag
      lv.setUint16(8, 0, true);      // STORE (no compression)
      lv.setUint16(10, 0, true);
      lv.setUint16(12, 0x5421, true);
      lv.setUint32(14, crc, true);
      lv.setUint32(18, dataBytes.length, true);
      lv.setUint32(22, dataBytes.length, true);
      lv.setUint16(26, nameBytes.length, true);
      lv.setUint16(28, 0, true);
      new Uint8Array(local, 30).set(nameBytes);

      const central = new ArrayBuffer(46 + nameBytes.length);
      const cv = new DataView(central);
      cv.setUint32(0, 0x02014B50, true);
      cv.setUint16(4, 20, true);
      cv.setUint16(6, 20, true);
      cv.setUint16(8, 0x0800, true);
      cv.setUint16(10, 0, true);
      cv.setUint16(12, 0, true);
      cv.setUint16(14, 0x5421, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, dataBytes.length, true);
      cv.setUint32(24, dataBytes.length, true);
      cv.setUint16(28, nameBytes.length, true);
      cv.setUint16(30, 0, true);
      cv.setUint16(32, 0, true);
      cv.setUint16(34, 0, true);
      cv.setUint16(36, 0, true);
      cv.setUint32(38, 0, true);
      cv.setUint32(42, offset, true);
      new Uint8Array(central, 46).set(nameBytes);

      localParts.push(new Uint8Array(local), dataBytes);
      centralParts.push(new Uint8Array(central));
      offset += local.byteLength + dataBytes.length;
    }

    const centralSize = centralParts.reduce((sum, p) => sum + p.byteLength, 0);
    const eocd = new ArrayBuffer(22);
    const ev = new DataView(eocd);
    ev.setUint32(0, 0x06054B50, true);
    ev.setUint16(4, 0, true);
    ev.setUint16(6, 0, true);
    ev.setUint16(8, files.length, true);
    ev.setUint16(10, files.length, true);
    ev.setUint32(12, centralSize, true);
    ev.setUint32(16, offset, true);
    ev.setUint16(20, 0, true);

    const totalLen = offset + centralSize + 22;
    const out = new Uint8Array(totalLen);
    let pos = 0;
    for (const part of [...localParts, ...centralParts, new Uint8Array(eocd)]) {
      out.set(part, pos);
      pos += part.byteLength;
    }
    return out;
  }

  function buildXlsxBytes(events) {
    const colLetters = ['A', 'B', 'C', 'D', 'E', 'F', 'G'];
    const allRows = [getExportHeaders(), ...events.map(eventToRow)];
    const rowsXml = allRows
      .map((cols, rIdx) => {
        const rowNum = rIdx + 1;
        const styleAttr = rIdx === 0 ? ' s="1"' : '';
        const cells = cols
          .map((val, cIdx) => {
            const ref = `${colLetters[cIdx]}${rowNum}`;
            return `<c r="${ref}" t="inlineStr"${styleAttr}><is><t xml:space="preserve">${escapeXml(val)}</t></is></c>`;
          })
          .join('');
        return `<row r="${rowNum}">${cells}</row>`;
      })
      .join('');

    const contentTypes =
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
      '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
      '</Types>';

    const rootRels =
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
      '</Relationships>';

    const sheetName = escapeXml(cfg.t('exportSheetName').slice(0, 31));
    const workbook =
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
      `<sheets><sheet name="${sheetName}" sheetId="1" r:id="rId1"/></sheets>` +
      '</workbook>';

    const wbRels =
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
      '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
      '</Relationships>';

    const styles =
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      '<fonts count="2"><font><sz val="11"/><name val="Segoe UI"/></font><font><b/><sz val="11"/><name val="Segoe UI"/></font></fonts>' +
      '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFEBF3FC"/><bgColor indexed="64"/></patternFill></fill></fills>' +
      '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
      '<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/></cellXfs>' +
      '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
      '</styleSheet>';

    const sheet1 =
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      '<cols>' +
      '<col min="1" max="1" width="28" customWidth="1"/>' +
      '<col min="2" max="3" width="20" customWidth="1"/>' +
      '<col min="4" max="4" width="22" customWidth="1"/>' +
      '<col min="5" max="5" width="32" customWidth="1"/>' +
      '<col min="6" max="7" width="24" customWidth="1"/>' +
      '</cols>' +
      `<sheetData>${rowsXml}</sheetData>` +
      '</worksheet>';

    return createZipStore([
      { name: '[Content_Types].xml', content: contentTypes },
      { name: '_rels/.rels', content: rootRels },
      { name: 'xl/workbook.xml', content: workbook },
      { name: 'xl/_rels/workbook.xml.rels', content: wbRels },
      { name: 'xl/styles.xml', content: styles },
      { name: 'xl/worksheets/sheet1.xml', content: sheet1 }
    ]);
  }

  function buildTsvContent(events) {
    const clean = (v) => neutralizeFormula(v).replace(/\t+/g, ' ');
    const lines = [getExportHeaders().join('\t')];
    for (const ev of events) {
      lines.push(eventToRow(ev).map(clean).join('\t'));
    }
    return lines.join('\n');
  }

  function triggerDownload(content, mimeType, filename) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }

  // ---------- Render State to Popup & Live Preview ----------

  function renderPreview(isDark, palette) {
    const bar = document.getElementById('previewBar');
    const pill = bar.querySelector('.preview-bar-pill');
    const todayCol = document.querySelector('.preview-today');
    const weekendCol = document.querySelector('.preview-weekend');

    // Header bar preview
    if (settings.headerStyle === 'accent-bar') {
      bar.style.backgroundColor = palette.headerBg;
      bar.style.color = palette.onHeader;
      pill.style.backgroundColor = 'rgba(255,255,255,0.22)';
      pill.style.color = palette.onHeader;
    } else {
      bar.style.backgroundColor = isDark ? '#1F1F1F' : '#F0F0F0';
      bar.style.color = isDark ? '#F3F2F1' : '#242424';
      pill.style.backgroundColor = palette.base;
      pill.style.color = palette.onAccent;
    }
    pill.style.borderRadius = `${settings.borderRadius}px`;

    // Today & Weekend preview columns
    todayCol.style.backgroundColor = settings.highlightToday
      ? `rgba(${palette.rgb}, ${isDark ? 0.11 : 0.06})`
      : 'transparent';

    const wkAlpha = (settings.weekendShadeStrength / 100).toFixed(3);
    const satShaded = Array.isArray(settings.shadedDays) && settings.shadedDays.includes(6);
    if (settings.shadeWeekends && satShaded) {
      if (settings.weekendShadeColorMode === 'custom') {
        const wrgb = cfg.hexToRgb(settings.weekendShadeColor);
        weekendCol.style.backgroundColor = `rgba(${wrgb.r},${wrgb.g},${wrgb.b},${wkAlpha})`;
      } else {
        weekendCol.style.backgroundColor = isDark ? `rgba(255,255,255,${wkAlpha})` : `rgba(0,0,0,${wkAlpha})`;
      }
    } else {
      weekendCol.style.backgroundColor = 'transparent';
    }

    // Preview Event Cards
    const sampleEvents = [
      { id: 'previewEvent1', rgb: cfg.hexToRgb(settings.accentColor), past: false },
      { id: 'previewEvent2', rgb: { r: 16, g: 124, b: 16 }, past: false },
      { id: 'previewEvent3', rgb: { r: 91, g: 95, b: 199 }, past: true }
    ];

    for (const item of sampleEvents) {
      const el = document.getElementById(item.id);
      if (!el) continue;
      const colors = cfg.deriveEventColors(item.rgb, isDark, settings.eventStyle);
      el.style.backgroundColor = colors.bg;
      el.style.color = colors.text;
      el.style.borderLeft = `${settings.eventBarWidth}px solid ${colors.bar}`;
      el.style.borderRadius = `${settings.borderRadius}px`;
      el.style.fontSize = `${Math.min(12, Math.max(10, settings.eventFontSize - 1))}px`;
      el.style.opacity = item.past && settings.dimPastEvents ? '0.58' : '1';
      const title = el.querySelector('.preview-ev-title');
      if (title) title.style.fontWeight = settings.eventBoldTitle ? '600' : '400';
    }
  }

  function renderUi() {
    const isDark = cfg.resolveIsDark(settings.theme);
    const palette = cfg.deriveAccentPalette(settings.accentColor, isDark);

    // Theme the popup itself to match the user's selected theme & accent
    document.body.classList.toggle('dark', isDark);
    const rootStyle = document.documentElement.style;
    rootStyle.setProperty('--accent', palette.base);
    rootStyle.setProperty('--accent-hover', palette.hover);
    rootStyle.setProperty('--accent-soft', palette.soft);
    rootStyle.setProperty('--on-accent', palette.onAccent);
    rootStyle.setProperty('--header-bg', palette.headerBg);
    rootStyle.setProperty('--on-header', palette.onHeader);

    document.getElementById('app').classList.toggle('disabled-ui', !settings.enabled);

    // Checkboxes
    for (const key of CHECKBOX_KEYS) {
      const el = document.getElementById(key);
      if (el) el.checked = Boolean(settings[key]);
    }

    // Segmented controls
    document.querySelectorAll('.segmented').forEach((group) => {
      const key = group.dataset.setting;
      const val = settings[key];
      group.querySelectorAll('button').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.value === val);
      });
    });

    // Swatches & color picker
    const upperHex = settings.accentColor.toUpperCase();
    document.getElementById('accentHexLabel').textContent = upperHex;
    document.getElementById('accentColorPicker').value = settings.accentColor;
    document.querySelectorAll('.swatch').forEach((sw) => {
      sw.classList.toggle('active', sw.dataset.hex === upperHex);
    });

    // Ranges (min/max synced from SETTINGS_SCHEMA)
    for (const { key, min, max, unit } of RANGE_KEYS) {
      const input = document.getElementById(key);
      const badge = document.getElementById(`${key}Value`);
      if (input) {
        input.min = String(min);
        input.max = String(max);
        input.value = String(settings[key]);
      }
      if (badge) badge.textContent = `${settings[key]}${unit}`;
    }

    // Selects, Custom Color & Custom CSS (avoid clobbering active typing during live storage sync)
    document.getElementById('fontFamily').value = settings.fontFamily;
    document.getElementById('workStartHour').value = String(settings.workStartHour);
    document.getElementById('workEndHour').value = String(settings.workEndHour);
    const customCssEl = document.getElementById('customCss');
    if (customCssEl && document.activeElement !== customCssEl) {
      customCssEl.value = settings.customCss || '';
    }

    const nowCustomPicker = document.getElementById('nowLineCustomColorPicker');
    const nowCustomLabel = document.getElementById('nowLineCustomHexLabel');
    if (nowCustomPicker) nowCustomPicker.value = settings.nowLineCustomColor;
    if (nowCustomLabel) nowCustomLabel.textContent = settings.nowLineCustomColor.toUpperCase();

    const wkCustomPicker = document.getElementById('weekendShadeColorPicker');
    const wkCustomLabel = document.getElementById('weekendShadeColorHexLabel');
    if (wkCustomPicker) wkCustomPicker.value = settings.weekendShadeColor;
    if (wkCustomLabel) wkCustomLabel.textContent = settings.weekendShadeColor.toUpperCase();

    const activeDays = new Set(settings.shadedDays || []);
    document.querySelectorAll('#shadedDaysPicker .weekday-pill').forEach((btn) => {
      const dayNum = parseInt(btn.dataset.day, 10);
      const isOn = activeDays.has(dayNum);
      btn.classList.toggle('active', isOn);
      btn.setAttribute('aria-pressed', String(isOn));
    });

    // Hide all dependent sub-menus whenever their parent option is off / unmatched
    document.querySelectorAll('[data-depends-on]').forEach((el) => {
      const depKey = el.dataset.dependsOn;
      const expected = el.dataset.dependsValue;
      const actual = settings[depKey];
      const visible = expected !== undefined ? String(actual) === expected : Boolean(actual);
      el.classList.toggle('is-hidden', !visible);
    });

    renderTagManager();
    renderPreview(isDark, palette);
  }

  // ---------- Event Binding ----------

  function bindEvents() {
    // Checkboxes
    for (const key of CHECKBOX_KEYS) {
      const el = document.getElementById(key);
      if (!el) continue;
      el.addEventListener('change', () => {
        persistAndNotify(
          { ...settings, [key]: el.checked },
          key === 'enabled' ? cfg.t(el.checked ? 'statusEnabled' : 'statusPaused') : cfg.t('statusSaved')
        );
      });
    }

    // Segmented controls
    document.querySelectorAll('.segmented').forEach((group) => {
      const key = group.dataset.setting;
      group.querySelectorAll('button').forEach((btn) => {
        btn.addEventListener('click', () => {
          persistAndNotify({ ...settings, [key]: btn.dataset.value }, cfg.t('statusSaved'));
        });
      });
    });

    // Color pickers (debounced on drag, immediate flush on release)
    const colorPicker = document.getElementById('accentColorPicker');
    colorPicker.addEventListener('input', () => {
      persistAndNotify({ ...settings, accentColor: colorPicker.value }, cfg.t('statusAccentUpdated'), { debounce: true });
    });
    colorPicker.addEventListener('change', () => {
      persistAndNotify({ ...settings, accentColor: colorPicker.value }, cfg.t('statusAccentUpdated'));
    });

    const nowColorPicker = document.getElementById('nowLineCustomColorPicker');
    if (nowColorPicker) {
      nowColorPicker.addEventListener('input', () => {
        persistAndNotify({ ...settings, nowLineCustomColor: nowColorPicker.value }, cfg.t('statusNowLineColorUpdated'), { debounce: true });
      });
      nowColorPicker.addEventListener('change', () => {
        persistAndNotify({ ...settings, nowLineCustomColor: nowColorPicker.value }, cfg.t('statusNowLineColorUpdated'));
      });
    }

    const wkColorPicker = document.getElementById('weekendShadeColorPicker');
    if (wkColorPicker) {
      wkColorPicker.addEventListener('input', () => {
        persistAndNotify({ ...settings, weekendShadeColor: wkColorPicker.value }, cfg.t('statusSaved'), { debounce: true });
      });
      wkColorPicker.addEventListener('change', () => {
        persistAndNotify({ ...settings, weekendShadeColor: wkColorPicker.value }, cfg.t('statusSaved'));
      });
    }

    document.querySelectorAll('#shadedDaysPicker .weekday-pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        const dayNum = parseInt(btn.dataset.day, 10);
        const set = new Set(settings.shadedDays || []);
        if (set.has(dayNum)) set.delete(dayNum);
        else set.add(dayNum);
        const nextDays = Array.from(set).sort((a, b) => a - b);
        persistAndNotify({ ...settings, shadedDays: nextDays }, cfg.t('statusSaved'));
      });
    });

    // Sliders (debounced on drag, immediate flush on release)
    for (const { key } of RANGE_KEYS) {
      const input = document.getElementById(key);
      if (!input) continue;
      input.addEventListener('input', () => {
        persistAndNotify({ ...settings, [key]: Number(input.value) }, null, { debounce: true });
      });
      input.addEventListener('change', () => {
        persistAndNotify({ ...settings, [key]: Number(input.value) }, null);
      });
    }

    // Flush any pending debounced write if popup closes within 100ms
    window.addEventListener('pagehide', () => {
      if (persistDebounceTimer) {
        clearTimeout(persistDebounceTimer);
        persistDebounceTimer = null;
        flushPersistAndNotify(null);
      }
    });

    // Selects
    document.getElementById('fontFamily').addEventListener('change', (e) => {
      persistAndNotify({ ...settings, fontFamily: e.target.value }, cfg.t('statusFontUpdated'));
    });

    document.getElementById('workStartHour').addEventListener('change', (e) => {
      const start = parseInt(e.target.value, 10);
      const end = settings.workEndHour <= start ? Math.min(24, start + 1) : settings.workEndHour;
      persistAndNotify({ ...settings, workStartHour: start, workEndHour: end }, cfg.t('statusWorkingHoursUpdated'));
    });

    document.getElementById('workEndHour').addEventListener('change', (e) => {
      const end = parseInt(e.target.value, 10);
      const start = settings.workStartHour >= end ? Math.max(0, end - 1) : settings.workStartHour;
      persistAndNotify({ ...settings, workStartHour: start, workEndHour: end }, cfg.t('statusWorkingHoursUpdated'));
    });

    // Presets (keep user's custom tags, tools, export & behavior settings intact!)
    document.querySelectorAll('.preset-card').forEach((btn) => {
      btn.addEventListener('click', () => {
        const preset = cfg.PRESETS[btn.dataset.preset];
        if (!preset) return;
        const presetName = cfg.t(preset.labelKey);
        persistAndNotify(
          { ...settings, ...preset.settings, enabled: true },
          cfg.t('statusPresetApplied', [presetName])
        );
      });
    });

    // Add new Event Tag
    const addTagBtn = document.getElementById('addTagBtn');
    const newTagName = document.getElementById('newTagName');
    const newTagColor = document.getElementById('newTagColor');
    const handleAddTag = () => {
      const name = (newTagName.value || '').replace(/[\[\]]/g, '').trim();
      if (!name) {
        newTagName.focus();
        return;
      }
      const existing = settings.eventTags || [];
      const nextTags = [...existing, { id: `tag-${Date.now()}`, name, color: newTagColor.value || '#0F6CBD' }];
      newTagName.value = '';
      persistAndNotify({ ...settings, eventTags: nextTags }, cfg.t('statusTagAdded', [name]));
    };
    if (addTagBtn) addTagBtn.addEventListener('click', handleAddTag);
    if (newTagName) {
      newTagName.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') handleAddTag();
      });
    }

    // Export Tab buttons
    const refreshBtn = document.getElementById('refreshEventsBtn');
    if (refreshBtn) refreshBtn.addEventListener('click', () => loadVisibleEvents());

    const dlCsvBtn = document.getElementById('downloadCsvBtn');
    if (dlCsvBtn) {
      dlCsvBtn.addEventListener('click', async () => {
        if (exportedEvents.length === 0) await loadVisibleEvents();
        if (exportedEvents.length === 0) {
          showStatus(cfg.t('statusNoEventsToExport'));
          return;
        }
        const stamp = new Date().toISOString().slice(0, 10);
        triggerDownload(buildCsvContent(exportedEvents), 'text/csv;charset=utf-8', `google-calendar-${stamp}.csv`);
        showStatus(cfg.t('statusCsvDownloaded'));
      });
    }

    const dlExcelBtn = document.getElementById('downloadExcelBtn');
    if (dlExcelBtn) {
      dlExcelBtn.addEventListener('click', async () => {
        if (exportedEvents.length === 0) await loadVisibleEvents();
        if (exportedEvents.length === 0) {
          showStatus(cfg.t('statusNoEventsToExport'));
          return;
        }
        const stamp = new Date().toISOString().slice(0, 10);
        triggerDownload(
          buildXlsxBytes(exportedEvents),
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          `google-calendar-${stamp}.xlsx`
        );
        showStatus(cfg.t('statusExcelDownloaded'));
      });
    }

    const copyCellsBtn = document.getElementById('copyCellsBtn');
    if (copyCellsBtn) {
      copyCellsBtn.addEventListener('click', async () => {
        if (exportedEvents.length === 0) await loadVisibleEvents();
        if (exportedEvents.length === 0) {
          showStatus(cfg.t('statusNoEventsToCopy'));
          return;
        }
        try {
          await navigator.clipboard.writeText(buildTsvContent(exportedEvents));
          showStatus(cfg.t('statusCellsCopied'));
        } catch (err) {
          showStatus(cfg.t('statusCopyFailed'));
        }
      });
    }

    // Custom CSS
    document.getElementById('applyCustomCssBtn').addEventListener('click', () => {
      const css = document.getElementById('customCss').value;
      persistAndNotify({ ...settings, customCss: css }, cfg.t('statusCssApplied'));
    });

    // Export JSON (uses triggerDownload with 10s revoke delay)
    document.getElementById('exportBtn').addEventListener('click', () => {
      triggerDownload(
        JSON.stringify(settings, null, 2),
        'application/json;charset=utf-8',
        'google-calendar-better-ui-settings.json'
      );
      showStatus(cfg.t('statusSettingsExported'));
    });

    // Import JSON (in Firefox toolbar popup, opening a file picker closes the popup —
    // open in a normal extension tab when not embedded/standalone so file import always works!)
    const importInput = document.getElementById('importFile');
    document.getElementById('importBtn').addEventListener('click', () => {
      const params = new URLSearchParams(window.location.search);
      const isStandaloneTab = params.get('standalone') === '1';
      if (!isEmbedded && !isStandaloneTab) {
        const api = cfg.getApi();
        if (api && api.tabs && api.runtime && api.runtime.getURL) {
          api.tabs.create({ url: api.runtime.getURL('popup/popup.html?standalone=1&tab=extras') });
          return;
        }
      }
      importInput.click();
    });
    importInput.addEventListener('change', async () => {
      const file = importInput.files && importInput.files[0];
      if (!file) return;
      try {
        const text = await file.text();
        const parsed = JSON.parse(text);
        await persistAndNotify(parsed, cfg.t('statusSettingsImported'));
      } catch (err) {
        showStatus(cfg.t('statusInvalidJson'));
      } finally {
        importInput.value = '';
      }
    });

    // Reset
    document.getElementById('resetBtn').addEventListener('click', () => {
      persistAndNotify(
        { ...cfg.DEFAULT_SETTINGS, eventTags: cfg.getDefaultEventTags() },
        cfg.t('statusResetDone')
      );
    });

    // Close button when embedded inside Google Calendar's drawer or opened as standalone tab
    const closeDrawerBtn = document.getElementById('closeDrawerBtn');
    if (closeDrawerBtn) {
      closeDrawerBtn.addEventListener('click', async () => {
        if (window.parent && window.parent !== window) {
          window.parent.postMessage({ type: cfg.MSG.CLOSE_DRAWER }, cfg.CALENDAR_ORIGIN);
          return;
        }
        const api = cfg.getApi();
        if (api && api.tabs && typeof api.tabs.getCurrent === 'function') {
          try {
            const tab = await api.tabs.getCurrent();
            if (tab && tab.id !== undefined) {
              await api.tabs.remove(tab.id);
              return;
            }
          } catch (e) {}
        }
        window.close();
      });
    }

    // Support / Ko-fi link & centralized Support Email
    const supportEmailLink = document.getElementById('supportEmailLink');
    if (supportEmailLink && cfg.SUPPORT_EMAIL) {
      supportEmailLink.href = `mailto:${cfg.SUPPORT_EMAIL}`;
      supportEmailLink.textContent = cfg.SUPPORT_EMAIL;
    }

    const donateBtn = document.getElementById('donateBtn');
    if (donateBtn) {
      donateBtn.addEventListener('click', () => {
        const api = cfg.getApi();
        if (api && api.tabs) {
          api.tabs.create({ url: cfg.DONATE_URL });
        } else {
          window.open(cfg.DONATE_URL, '_blank', 'noopener,noreferrer');
        }
      });
    }

    // Pressing Escape inside the embedded settings drawer iframe closes the drawer cleanly
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && isEmbedded && window.parent && window.parent !== window) {
        window.parent.postMessage({ type: cfg.MSG.CLOSE_DRAWER }, cfg.CALENDAR_ORIGIN);
      }
    });

    // Open Google Calendar
    document.getElementById('openCalBtn').addEventListener('click', () => {
      const api = cfg.getApi();
      if (api && api.tabs) {
        api.tabs.create({ url: cfg.CALENDAR_URL });
      } else {
        window.open(cfg.CALENDAR_URL, '_blank', 'noopener,noreferrer');
      }
    });
  }

  // ---------- Init ----------

  async function init() {
    const params = new URLSearchParams(window.location.search);
    if (params.get('embedded') === '1') {
      isEmbedded = true;
      document.body.classList.add('embedded');
    } else if (params.get('standalone') === '1') {
      document.body.classList.add('embedded');
    }

    window.addEventListener('message', (e) => {
      if (e.origin !== cfg.CALENDAR_ORIGIN || e.source !== window.parent) return;
      if (!e.data || typeof e.data !== 'object') return;
      if (e.data.type === cfg.MSG.SWITCH_TAB && e.data.tab) {
        switchToTab(e.data.tab);
      } else if (e.data.type === cfg.MSG.EVENTS_RESULT && e.data.requestId) {
        const resolver = pendingPostMsgResolvers.get(e.data.requestId);
        if (resolver) {
          pendingPostMsgResolvers.delete(e.data.requestId);
          resolver(e.data.events || []);
        }
      }
    });

    applyI18n();
    initHourSelects();
    initSwatches();
    initTabs();
    bindEvents();
    settings = await cfg.loadSettings();
    renderUi();

    // Keep embedded drawer & toolbar popup synced live whenever settings change elsewhere (e.g. inline tag or other popup)
    const api = cfg.getApi();
    if (api && api.storage && api.storage.onChanged) {
      api.storage.onChanged.addListener((changes, areaName) => {
        if (areaName !== 'local' && areaName !== 'sync') return;
        if (!changes[cfg.STORAGE_KEY] || persistDebounceTimer) return;
        settings = cfg.sanitizeSettings(changes[cfg.STORAGE_KEY].newValue || {});
        renderUi();
      });
    }

    const initialTab = params.get('tab');
    if (initialTab) {
      switchToTab(initialTab);
    }
  }

  init();
})();

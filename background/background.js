/**
 * Background event script for "Better UI for Google Calendar".
 * Handles:
 * - Dynamic live date number on the Firefox toolbar icon (updates right after midnight)
 * - Optional "Pinned Google Calendar" one-click toolbar mode (loads fresh settings on wakeup)
 * - Right-click toolbar context menu to always reach Settings & Export even in Pinned mode
 */
(function () {
  'use strict';

  const cfg = self.BetterUiConfig || (typeof window !== 'undefined' ? window.BetterUiConfig : null);
  const api = typeof browser !== 'undefined' ? browser : typeof chrome !== 'undefined' ? chrome : null;
  if (!cfg || !api) return;

  const MENU_SETTINGS_ID = 'better-gcal-open-settings';
  const MENU_EXPORT_ID = 'better-gcal-open-export';
  const ALARM_MIDNIGHT_ICON = 'better-gcal-midnight-icon';
  const ALARM_FALLBACK_ICON = 'better-gcal-refresh-date-icon';

  let currentSettings = cfg.sanitizeSettings({});

  // ---------- Dynamic Live Date Toolbar Icon ----------

  function drawCalendarIconImageData(size, dayNumber, accentHex) {
    let canvas;
    if (typeof document !== 'undefined') {
      canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
    } else if (typeof OffscreenCanvas !== 'undefined') {
      canvas = new OffscreenCanvas(size, size);
    } else {
      return null;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    const r = Math.max(3, Math.round(size * 0.18));
    const pad = Math.max(1, Math.round(size * 0.06));
    const w = size - pad * 2;
    const h = size - pad * 2;
    const topH = Math.round(h * 0.30);

    const roundRect = (x, y, rw, rh, rad) => {
      ctx.beginPath();
      ctx.moveTo(x + rad, y);
      ctx.lineTo(x + rw - rad, y);
      ctx.quadraticCurveTo(x + rw, y, x + rw, y + rad);
      ctx.lineTo(x + rw, y + rh - rad);
      ctx.quadraticCurveTo(x + rw, y + rh, x + rw - rad, y + rh);
      ctx.lineTo(x + rad, y + rh);
      ctx.quadraticCurveTo(x, y + rh, x, y + rh - rad);
      ctx.lineTo(x, y + rad);
      ctx.quadraticCurveTo(x, y, x + rad, y);
      ctx.closePath();
    };

    ctx.fillStyle = accentHex || '#1A73E8';
    roundRect(pad, pad, w, h, r);
    ctx.fill();

    ctx.save();
    roundRect(pad, pad, w, h, r);
    ctx.clip();
    ctx.fillStyle = 'rgba(0, 0, 0, 0.22)';
    ctx.fillRect(pad, pad, w, topH);

    const fold = Math.round(size * 0.2);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.24)';
    ctx.beginPath();
    ctx.moveTo(pad + w - fold, pad + h);
    ctx.lineTo(pad + w, pad + h - fold);
    ctx.lineTo(pad + w, pad + h);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    ctx.fillStyle = '#FFFFFF';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const fontSize = dayNumber >= 10 ? Math.round(size * 0.44) : Math.round(size * 0.48);
    ctx.font = `700 ${fontSize}px "Segoe UI", system-ui, sans-serif`;
    ctx.fillText(String(dayNumber), size / 2, pad + topH + (h - topH) * 0.54);

    return ctx.getImageData(0, 0, size, size);
  }

  function scheduleNextMidnightAlarm() {
    if (!api.alarms) return;
    const now = new Date();
    const nextMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 5);
    api.alarms.create(ALARM_MIDNIGHT_ICON, { when: nextMidnight.getTime() });
    api.alarms.create(ALARM_FALLBACK_ICON, { periodInMinutes: 60 });
  }

  async function updateToolbarAction(settings) {
    currentSettings = cfg.sanitizeSettings(settings);
    const actionApi = api.action || api.browserAction;
    if (!actionApi) return;

    try {
      await actionApi.setPopup({
        popup: currentSettings.pinnedToolbarMode ? '' : 'popup/popup.html'
      });
    } catch (e) {}

    const today = new Date();
    const uiLang = cfg.getUiLanguage();
    const dateLabel = today.toLocaleDateString(uiLang, { day: 'numeric', month: 'short' });
    try {
      await actionApi.setTitle({
        title: currentSettings.pinnedToolbarMode
          ? cfg.t(currentSettings.pinnedFocusExisting ? 'tooltipPinnedFocus' : 'tooltipPinnedNewTab', [dateLabel])
          : cfg.t('tooltipDefault', [dateLabel])
      });
    } catch (e) {}

    if (currentSettings.showLiveDateIcon || currentSettings.pinnedToolbarMode) {
      const day = today.getDate();
      const accent = currentSettings.accentColor || '#0F6CBD';
      const img16 = drawCalendarIconImageData(16, day, accent);
      const img32 = drawCalendarIconImageData(32, day, accent);
      const img64 = drawCalendarIconImageData(64, day, accent);
      if (img16 && img32) {
        try {
          const imageData = { 16: img16, 32: img32 };
          if (img64) imageData[64] = img64;
          await actionApi.setIcon({ imageData });
        } catch (e) {}
      }
    } else {
      try {
        await actionApi.setIcon({ path: 'icons/icon.svg' });
      } catch (e) {}
    }
  }

  // ---------- Open or Focus Pinned Google Calendar Tab ----------

  function waitForTabCompleteAndSend(tabId, message) {
    if (!api.tabs || !api.tabs.onUpdated) return;
    let settled = false;
    const cleanup = () => {
      if (settled) return;
      settled = true;
      api.tabs.onUpdated.removeListener(onUpdated);
      clearTimeout(timeoutId);
    };
    const onUpdated = (updatedTabId, changeInfo) => {
      if (updatedTabId === tabId && changeInfo.status === 'complete') {
        cleanup();
        setTimeout(() => {
          api.tabs.sendMessage(tabId, message).catch(() => {});
        }, 250);
      }
    };
    const timeoutId = setTimeout(cleanup, 15000);
    api.tabs.onUpdated.addListener(onUpdated);
  }

  async function openOrFocusPinnedCalendar(openDrawerTab) {
    // Always load fresh settings first in case the MV3 event page just woke up!
    currentSettings = await cfg.loadSettings();

    const shouldFocusExisting = Boolean(openDrawerTab) || Boolean(currentSettings.pinnedFocusExisting);
    const shouldPinTab = Boolean(currentSettings.pinnedToolbarMode && currentSettings.pinnedFocusExisting);

    try {
      if (shouldFocusExisting) {
        const tabs = await api.tabs.query({ url: cfg.CALENDAR_URL_PATTERN });
        if (tabs && tabs.length > 0) {
          const targetTab = tabs.find((t) => t.pinned) || tabs[0];
          if (shouldPinTab && !targetTab.pinned) {
            await api.tabs.update(targetTab.id, { active: true, pinned: true });
          } else {
            await api.tabs.update(targetTab.id, { active: true });
          }
          if (api.windows && targetTab.windowId !== undefined) {
            await api.windows.update(targetTab.windowId, { focused: true });
          }
          if (openDrawerTab) {
            api.tabs.sendMessage(targetTab.id, {
              type: cfg.MSG.OPEN_DRAWER,
              tab: openDrawerTab
            }).catch(() => {});
          }
          return;
        }
      }

      const created = await api.tabs.create({
        url: cfg.CALENDAR_URL,
        pinned: shouldPinTab,
        active: true
      });
      if (openDrawerTab && created && created.id !== undefined) {
        waitForTabCompleteAndSend(created.id, {
          type: cfg.MSG.OPEN_DRAWER,
          tab: openDrawerTab
        });
      }
    } catch (e) {}
  }

  // ---------- Right-Click Context Menus on Toolbar Icon ----------

  let menuSetupPromise = Promise.resolve();

  function setupContextMenus() {
    const menusApi = api.menus || api.contextMenus;
    if (!menusApi) return;
    // Serialize removeAll -> create so concurrent init/onInstalled/onStartup calls never collide on menu IDs
    menuSetupPromise = menuSetupPromise
      .then(() => menusApi.removeAll())
      .then(() => {
        menusApi.create({
          id: MENU_SETTINGS_ID,
          title: cfg.t('menuOpenSettings'),
          contexts: ['action']
        });
        menusApi.create({
          id: MENU_EXPORT_ID,
          title: cfg.t('menuExportEvents'),
          contexts: ['action']
        });
      })
      .catch(() => {});
  }

  // ---------- Event Listeners ----------

  const actionApi = api.action || api.browserAction;
  if (actionApi && actionApi.onClicked) {
    actionApi.onClicked.addListener(() => {
      openOrFocusPinnedCalendar(null);
    });
  }

  const menusApi = api.menus || api.contextMenus;
  if (menusApi && menusApi.onClicked) {
    menusApi.onClicked.addListener((info) => {
      if (info.menuItemId === MENU_SETTINGS_ID) {
        openOrFocusPinnedCalendar('design');
      } else if (info.menuItemId === MENU_EXPORT_ID) {
        openOrFocusPinnedCalendar('extras');
      }
    });
  }

  if (api.storage && api.storage.onChanged) {
    api.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== 'local' && areaName !== 'sync') return;
      if (changes[cfg.STORAGE_KEY]) {
        updateToolbarAction(changes[cfg.STORAGE_KEY].newValue || {});
      }
    });
  }

  if (api.alarms) {
    scheduleNextMidnightAlarm();
    api.alarms.onAlarm.addListener((alarm) => {
      if (!alarm) return;
      if (alarm.name === ALARM_MIDNIGHT_ICON || alarm.name === ALARM_FALLBACK_ICON) {
        if (alarm.name === ALARM_MIDNIGHT_ICON) {
          scheduleNextMidnightAlarm();
        }
        cfg.loadSettings().then(updateToolbarAction);
      }
    });
  }

  async function init() {
    setupContextMenus();
    scheduleNextMidnightAlarm();
    const settings = await cfg.loadSettings();
    await updateToolbarAction(settings);
  }

  if (api.runtime && api.runtime.onInstalled) {
    api.runtime.onInstalled.addListener(init);
  }
  if (api.runtime && api.runtime.onStartup) {
    api.runtime.onStartup.addListener(init);
  }

  init();
})();

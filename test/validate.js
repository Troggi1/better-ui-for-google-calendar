'use strict';

const fs = require('fs');
const vm = require('vm');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');

function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

// 1. Validate manifest.json & referenced files
const manifestRaw = read('manifest.json');
const manifest = JSON.parse(manifestRaw);
assert(manifest.manifest_version === 3, 'Expected manifest_version 3');
assert(manifest.default_locale === 'en', 'Expected default_locale "en"');
assert(!manifest.permissions.includes('tabs'), 'Unnecessary "tabs" permission should stay removed');
const gecko = manifest.browser_specific_settings?.gecko || {};
assert(/^[a-zA-Z0-9-._]*@[a-zA-Z0-9-._]+$/.test(gecko.id || ''), `Invalid gecko.id: ${gecko.id}`);
assert(parseFloat(gecko.strict_min_version) >= 140, 'strict_min_version must be >= 140.0 for data_collection_permissions');
assert(
  JSON.stringify(gecko.data_collection_permissions?.required) === '["none"]',
  'Expected data_collection_permissions.required to be ["none"]'
);
assert(
  JSON.stringify(manifest.web_accessible_resources?.[0]?.resources) === '["popup/popup.html","icons/icon.svg"]',
  'web_accessible_resources should stay minimal (popup.html and icon.svg only)'
);
assert(
  JSON.stringify(manifest.web_accessible_resources?.[0]?.matches) === '["https://calendar.google.com/*"]',
  'web_accessible_resources matches must be restricted to calendar.google.com'
);

const referencedFiles = [
  ...Object.values(manifest.icons || {}),
  ...Object.values(manifest.action?.default_icon || {}),
  manifest.action?.default_popup,
  ...(manifest.background?.scripts || []),
  ...(manifest.content_scripts || []).flatMap((cs) => [...(cs.js || []), ...(cs.css || [])])
].filter(Boolean);

for (const rel of referencedFiles) {
  assert(fs.existsSync(path.join(ROOT, rel)), `Missing file referenced in manifest.json: ${rel}`);
}
console.log(`Manifest OK (v${manifest.version}, gecko >= ${manifest.browser_specific_settings.gecko.strict_min_version})`);

// 2. Validate JS syntax, security rules, and zero legacy references
const jsFiles = [
  'shared/defaults.js',
  'background/background.js',
  'content/content.js',
  'popup/popup.js'
];
for (const f of jsFiles) {
  const code = read(f);
  new vm.Script(code, { filename: f });
  assert(!/postMessage\([^)]*['"]\*['"]/.test(code), `Wildcard postMessage found in ${f}`);
  assert(!/\b(innerHTML|outerHTML|insertAdjacentHTML|eval\s*\(|new\s+Function|fetch\s*\(|XMLHttpRequest)\b/.test(code), `Disallowed unsafe/network API found in ${f}`);
  assert(!/outlook/i.test(code), `Legacy "outlook" reference found in ${f}`);
  assert(!/cfg\.t\(\s*'[^']+'\s*,\s*[^,)]+,\s*'/.test(code), `Redundant 3rd fallback argument to cfg.t() in ${f}`);
}
console.log('JS syntax, security & cleanliness checks OK');

// 3. Validate CSS balanced braces & zero legacy references
const cssFiles = ['content/better-ui.css', 'popup/popup.css'];
const contentCss = read('content/better-ui.css');
for (const f of cssFiles) {
  const css = read(f);
  let depth = 0;
  for (const ch of css) {
    if (ch === '{') depth++;
    else if (ch === '}') depth--;
    assert(depth >= 0, `Unbalanced } in ${f}`);
  }
  assert(depth === 0, `Unbalanced { in ${f} (depth=${depth})`);
  assert(!/outlook/i.test(css), `Legacy "outlook" reference found in ${f}`);
}
console.log('CSS braces & cleanliness checks OK');

// 4. Validate all locales under _locales/
const localesDir = path.join(ROOT, '_locales');
const localeNames = fs.readdirSync(localesDir).filter((d) => fs.statSync(path.join(localesDir, d)).isDirectory());
assert(localeNames.includes('en') && localeNames.includes('de'), 'Expected en and de locales');

const locales = {};
for (const lang of localeNames) {
  locales[lang] = JSON.parse(read(`_locales/${lang}/messages.json`));
}
const enKeys = new Set(Object.keys(locales.en));
for (const lang of localeNames) {
  const dict = locales[lang];
  const keys = new Set(Object.keys(dict));
  for (const k of enKeys) {
    assert(/^[a-zA-Z0-9_@]+$/.test(k), `Invalid i18n key: ${k}`);
    assert(keys.has(k), `Key "${k}" missing in _locales/${lang}/messages.json`);
    assert(dict[k] && typeof dict[k].message === 'string' && dict[k].message.trim().length > 0, `Empty message "${k}" in ${lang}`);
  }
  for (const k of keys) {
    assert(enKeys.has(k), `Extra key "${k}" in _locales/${lang}/messages.json not in en`);
  }
}

// Verify every referenced i18n key exists and no unused keys remain
const html = read('popup/popup.html');
const usedKeys = new Set();
for (const m of manifestRaw.matchAll(/__MSG_([a-zA-Z0-9_@]+)__/g)) usedKeys.add(m[1]);
for (const m of html.matchAll(/data-i18n(?:-[a-z]+)?="([a-zA-Z0-9_@]+)"/g)) usedKeys.add(m[1]);
for (const f of jsFiles) {
  const code = read(f);
  for (const m of code.matchAll(/\bt\(\s*'([a-zA-Z0-9_@]+)'/g)) usedKeys.add(m[1]);
  for (const m of code.matchAll(/\bt\([^)]*'([a-zA-Z0-9_@]+)'\s*:\s*'([a-zA-Z0-9_@]+)'/g)) {
    usedKeys.add(m[1]);
    usedKeys.add(m[2]);
  }
  for (const m of code.matchAll(/formatCount\([^,]+,\s*'([a-zA-Z0-9_@]+)',\s*'([a-zA-Z0-9_@]+)'/g)) {
    usedKeys.add(m[1]);
    usedKeys.add(m[2]);
  }
  for (const m of code.matchAll(/(?:nameKey|labelKey)\s*:\s*'([a-zA-Z0-9_@]+)'/g)) usedKeys.add(m[1]);
}
const missingKeys = [...usedKeys].filter((k) => !enKeys.has(k));
const unusedKeys = [...enKeys].filter((k) => !usedKeys.has(k));
assert(missingKeys.length === 0, `Missing i18n keys: ${missingKeys.join(', ')}`);
assert(unusedKeys.length === 0, `Unused i18n keys: ${unusedKeys.join(', ')}`);
console.log(`Locales OK (${localeNames.join(', ')}: ${enKeys.size} keys, 100% coverage)`);

// 5. Runtime unit tests for shared/defaults.js (EN & DE)
function loadConfig(lang, dict) {
  const browserMock = {
    i18n: {
      getUILanguage: () => lang,
      getMessage: (key, subs) => {
        const entry = dict[key];
        if (!entry) return '';
        let msg = entry.message;
        if (entry.placeholders && Array.isArray(subs)) {
          for (const [phName, phDef] of Object.entries(entry.placeholders)) {
            const idx = parseInt(String(phDef.content).replace('$', ''), 10) - 1;
            msg = msg.replace(new RegExp(`\\$${phName}\\$`, 'ig'), subs[idx] ?? '');
          }
        }
        return msg;
      }
    }
  };
  const sb = { browser: browserMock, Intl, window: {}, globalThis: {} };
  sb.window = sb;
  sb.globalThis = sb;
  vm.runInNewContext(read('shared/defaults.js'), sb);
  return sb.BetterUiConfig;
}

const cfgEn = loadConfig('en-US', locales.en);
const cfgDe = loadConfig('de-DE', locales.de);

assert(cfgEn.formatCount(1, 'eventCountOne', 'eventCountOther') === '1 event', 'EN singular failed');
assert(cfgEn.formatCount(4, 'eventCountOne', 'eventCountOther') === '4 events', 'EN plural failed');
assert(cfgDe.formatCount(1, 'eventCountOne', 'eventCountOther') === '1 Termin', 'DE singular failed');
assert(cfgDe.formatCount(4, 'eventCountOne', 'eventCountOther') === '4 Termine', 'DE plural failed');

// Strict sanitizeSettings tests
const sanitized = cfgEn.sanitizeSettings({
  hideHelpButton: 'false',
  hideGeminiButton: 'true',
  dimPastEvents: '0',
  enableDaySelection: 1,
  borderRadius: 999,
  workStartHour: 22,
  workEndHour: 10,
  theme: 'invalid-theme',
  accentColor: 'javascript:alert(1)',
  shadedDays: [6, 0, 6, 99, -1, '3'],
  eventTags: [{ name: '[Work]', color: 'bad' }, { name: '[]', color: '#123456' }],
  evilKey: 'must-be-dropped'
});

assert(sanitized.hideHelpButton === false, 'String "false" must become boolean false');
assert(sanitized.hideGeminiButton === true, 'String "true" must become boolean true');
assert(sanitized.dimPastEvents === false, 'String "0" must become boolean false');
assert(sanitized.enableDaySelection === true, 'Number 1 must become boolean true');
assert(sanitized.borderRadius === 12, 'borderRadius must clamp to 12');
assert(sanitized.workEndHour === 23, 'workEndHour must be > workStartHour');
assert(sanitized.theme === 'light', 'Invalid enum must fall back to default');
assert(sanitized.accentColor === '#0F6CBD', 'Invalid hex must fall back to default');
assert(JSON.stringify(sanitized.shadedDays) === '[0,3,6]', `shadedDays invalid: ${JSON.stringify(sanitized.shadedDays)}`);
assert(!('evilKey' in sanitized), 'Unknown keys must be dropped');
assert(sanitized.eventTags.length === 1 && sanitized.eventTags[0].name === 'Work' && sanitized.eventTags[0].color === '#0F6CBD', 'Tag sanitization failed');

// Verify all presets only contain valid schema keys & values
for (const [presetId, preset] of Object.entries(cfgEn.PRESETS)) {
  assert(html.includes(`data-preset="${presetId}"`), `Preset "${presetId}" missing in popup.html`);
  for (const [k, v] of Object.entries(preset.settings)) {
    assert(k in cfgEn.SETTINGS_SCHEMA, `Unknown key "${k}" in preset "${presetId}"`);
    const roundtrip = cfgEn.sanitizeSettings({ [k]: v });
    assert(roundtrip[k] === v, `Invalid value "${v}" for "${k}" in preset "${presetId}"`);
  }
}

// Verify every schema setting is wired in popup.html and consumed in runtime/CSS
const contentJs = read('content/content.js');
const bgJs = read('background/background.js');
for (const [key, spec] of Object.entries(cfgEn.SETTINGS_SCHEMA)) {
  const isCustomControl = ['accentColor', 'nowLineCustomColor', 'weekendShadeColor', 'shadedDays', 'eventTags'].includes(key);
  assert(
    isCustomControl || html.includes(`id="${key}"`) || html.includes(`data-setting="${key}"`),
    `Setting "${key}" missing UI control in popup.html`
  );
  if (spec.rootAttr) {
    assert(contentCss.includes(spec.rootAttr), `rootAttr "${spec.rootAttr}" not used in better-ui.css`);
  } else {
    assert(contentJs.includes(`.${key}`) || bgJs.includes(`.${key}`), `Setting "${key}" unused in runtime`);
  }
}

console.log(`Schema & unit tests OK (${Object.keys(cfgEn.SETTINGS_SCHEMA).length} settings verified)`);
console.log('ALL TESTS PASSED!');

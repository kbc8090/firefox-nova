// ==UserScript==
// @name           Theme Startup
// @description    Starts Firefox in the theme your theme add-on made (HeliumFox Colors, Firefox Color...), instead of showing your selected theme first
// ==/UserScript==
//
// For fx-autoconfig. The .sys.mjs ending matters: it makes the loader run this once, right at
// launch, before Firefox has any window.
//
// Firefox starts with the theme selected in Add-ons, and only runs add-ons once the window is up,
// so a theme made by an add-on always arrives a moment late. This remembers the last theme an
// add-on applied and has it ready before the first window is made. When the add-on itself has
// started it takes over as usual, normally with the very same look, so nothing visibly changes.
//
// It works with any add-on that sets a theme for the whole browser, and only ever repeats what
// that add-on last did. Switch the add-on's colours off (or pick another theme) and the memory is
// wiped, so Firefox starts in your selected theme again.
//
// The memory is theme-startup.json in your profile folder. To see what it did, open the Browser
// Console (Ctrl+Shift+J) and filter for "Theme Startup".

import { AppConstants } from 'resource://gre/modules/AppConstants.sys.mjs';
import { setTimeout, clearTimeout } from 'resource://gre/modules/Timer.sys.mjs';
import { LightweightThemeManager as manager } from 'resource://gre/modules/LightweightThemeManager.sys.mjs';

const TOPIC = 'lightweight-theme-styling-update';
const GIVE_UP = 20000; // ms to wait for the add-on before letting go

const launched = Date.now();
const say = text => console.info(`Theme Startup: ${text} (${Date.now() - launched} ms after launch)`);

// A theme made by a running add-on, as opposed to an installed theme?
const madeByAddon = data => {
  const id = data?.theme?.id;
  return !!id && WebExtensionPolicy.getByID(id)?.extension?.type === 'extension';
};

// Some add-ons have a dark and a light version and follow the system, so each is remembered
// separately
const sideOf = win => (win.matchMedia('(-moz-system-dark-theme)').matches ? 'dark' : 'light');

// ── Remembering ───────────────────────────────────────────────────────────
const file = Services.dirsvc.get('ProfD', Ci.nsIFile);
file.append('theme-startup.json');

function readMemory() {
  try { return JSON.parse(Cu.readUTF8File(file)) || {}; } catch (e) { return {}; } // none yet
}

// Pictures that live inside the add-on can't be shown until it runs, so keep a copy of them
async function withPictures(theme) {
  const copy = async image => {
    if (typeof image !== 'string' || !image.startsWith('moz-extension:')) return image;
    try {
      const blob = await (await fetch(image)).blob();
      return `data:${blob.type};base64,${new Uint8Array(await blob.arrayBuffer()).toBase64()}`;
    } catch (e) { return image; }
  };
  const out = { ...theme };
  if (theme.headerImage) out.headerImage = await copy(theme.headerImage);
  if (theme.additionalBackgrounds) {
    out.additionalBackgrounds = await Promise.all(theme.additionalBackgrounds.map(copy));
  }
  return out;
}

let pending = null, saveTimer = 0, turn = 0;

async function save() {
  clearTimeout(saveTimer);
  if (!pending) return;
  const { dataVersion, theme, darkTheme } = pending, mine = ++turn;
  pending = null;
  const win = Services.wm.getMostRecentWindow('navigator:browser');
  const follows = theme.color_scheme === 'system' && win;
  const memory = follows ? readMemory() : {};
  const entry = { dataVersion, theme: await withPictures(theme) };
  if (darkTheme) entry.darkTheme = await withPictures(darkTheme);
  if (mine !== turn) return; // a newer theme (or "forget") came along meanwhile
  // Another add-on's theme for the other side is no use
  for (const s of ['dark', 'light']) if (memory[s]?.theme.id !== theme.id) delete memory[s];
  if (follows) memory[memory.last = sideOf(win)] = entry;
  else memory.dark = memory.light = entry;
  try { await IOUtils.writeUTF8(file.path, JSON.stringify(memory), { tmpPath: file.path + '.tmp' }); }
  catch (e) { console.error('Theme Startup: could not save', e); }
  placeholder(false);
}

function remember(data) {
  pending = data;
  clearTimeout(saveTimer);
  // Wait for a moment's calm: dragging a colour slider sends a new theme many times a second
  saveTimer = setTimeout(save, 400);
}

function forget() {
  pending = null;
  turn++;
  clearTimeout(saveTimer);
  IOUtils.remove(file.path, { ignoreAbsent: true }).catch(() => {});
  placeholder(true);
}

// With Firefox's default theme selected, Windows shows a plain grey window first, drawn before the
// real one and always in Firefox's own colours. Firefox skips it by itself for any other theme, so
// skip it here too while there's an add-on theme to start with, and put the setting back when there
// isn't. (Part of it is drawn before any script can run, so the change counts from the next start.)
function placeholder(wanted) {
  const SETTING = 'browser.startup.blankWindow', MINE = 'themeStartup.placeholderOff', P = Services.prefs;
  if (!wanted && P.getBoolPref(SETTING, false)) {
    P.setBoolPref(SETTING, false);
    P.setBoolPref(MINE, true);
  } else if (wanted && P.getBoolPref(MINE, false)) {
    P.clearUserPref(SETTING);
    P.clearUserPref(MINE);
  }
}

// ── Standing in for the add-on ────────────────────────────────────────────
let memory = readMemory();
let early = null;   // the remembered theme, while it's standing in for the real thing
let real = null;    // what Firefox wanted to show instead

function pick(side) {
  const data = memory[side] || memory.dark || memory.light;
  if (!data?.theme?.id || data.dataVersion !== manager.DATA_VERSION) return null;
  data.standIn = true;
  return data;
}

// For windows that open from now on
function prepare() {
  if (manager.themeData.standIn) return;
  if (manager.themeData.theme) real = manager.themeData;
  manager.fallbackThemeData = early;
}
// ...and for the ones already open
function show(data) {
  manager.fallbackThemeData = data;
  Services.obs.notifyObservers(data, TOPIC);
}

function onWindow(win) {
  if (win.location.href !== AppConstants.BROWSER_CHROME_URL) return;
  // Now that there's a window, we can ask which side (dark or light) the system is on
  early = pick(sideOf(win));
  manager.themeData.standIn ? manager.fallbackThemeData = early : prepare();
  // Firefox can load your selected theme between here and the window's first look at the theme
  win.addEventListener('DOMContentLoaded', () => {
    if (!early) return;
    const now = win.document.documentElement.getAttribute('theme-effective-id');
    if (now !== early.theme.id) { prepare(); show(early); }
    say(`first window is ready in ${early.theme.id}'s colours`);
  }, { once: true });
}

const WINDOW_TOPIC = 'chrome-document-global-created'; // a window's page is about to load
const windows = subject => { if (early && subject.isChromeWindow) onWindow(subject); };
let giveUpTimer = 0;

function stop() {
  early = null;
  clearTimeout(giveUpTimer);
  Services.obs.removeObserver(windows, WINDOW_TOPIC);
}

function letGo() {
  if (!early) return;
  say(`${early.theme.id} isn't running: back to the selected theme`);
  stop();
  forget();
  show(real || { theme: null });
}

const onTheme = subject => {
  const data = subject?.wrappedJSObject;
  if (!data || data.window || data.standIn) return; // (data.window: a theme for one window only)
  if (early && data.theme?.id !== early.theme.id) {
    real = data;              // your selected theme (or another add-on's) loading behind it: put the
    show(early);              // remembered one back on top, before anything is drawn
    return;
  }
  if (early) {
    say(`${early.theme.id} is running now and took over`);
    stop();
  }
  if (madeByAddon(data)) remember(data);
  else forget();              // the add-on's colours were switched off, or another theme picked
};
Services.obs.addObserver(onTheme, TOPIC);

early = pick(memory.last);
if (early) {
  say(`starting with the last colours from ${early.theme.id}`);
  placeholder(false);
  prepare();
  Services.obs.addObserver(windows, WINDOW_TOPIC);
  // The add-on was removed or turned off in the meantime, or never got going: back to your theme
  giveUpTimer = setTimeout(letGo, GIVE_UP);
  const check = async () => {
    Services.obs.removeObserver(check, 'browser-delayed-startup-finished');
    if (!early) return;
    const { AddonManager } = ChromeUtils.importESModule('resource://gre/modules/AddonManager.sys.mjs');
    const addon = await AddonManager.getAddonByID(early.theme.id);
    if (!addon?.isActive) letGo();
  };
  Services.obs.addObserver(check, 'browser-delayed-startup-finished');
} else {
  say('nothing remembered yet; this start shows your selected theme first');
}

// Closing right after a change: don't lose it
Services.obs.addObserver(() => { if (pending) save(); }, 'quit-application-granted');

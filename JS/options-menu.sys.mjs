// ==UserScript==
// @name           Options Menu
// @description    A toolbar button with a small panel to switch this userChrome.css's options: Chrome or Helium mode, the rounded page frame, small tabs, icons in menus, the loading spinner and reduced motion, switch your scripts on and off, open HeliumFox Colors, and restart Firefox
// ==/UserScript==
//
// For fx-autoconfig. The .sys.mjs ending matters: it makes the loader run this once for all windows.
//
// Each choice sets one of the userChrome.ui-... prefs that userChrome.css reads, so it applies right
// away, in every window, and Firefox remembers it. Changing the prefs in about:config works too.
// (Prefs in user.js win at every start, so leave these out of it if you use the panel.)
//
// The button is a normal one: right-click it or use "Customize toolbar" to move or remove it.

const BUTTON = 'uc-options-button';
const VIEW = 'uc-options-view';
const SCRIPTS_VIEW = 'uc-options-scripts-view';
const TITLE = 'Firefox Nova Tweaks'; // the panel's heading, and the button's name

const CHROME = 'userChrome.ui-chrome-mode';
const HELIUM = 'userChrome.ui-helium-mode';
const CHROME_V2 = 'userChrome.ui-chrome-mode-v2';
const BLEND = 'userChrome.ui-chrome-mode.tab-blend';
const VIBRANT = 'userChrome.ui-helium-mode-vibrant';
const FRAME = 'userChrome.ui-rounded-corners';
const SMALL_TABS = 'userChrome.ui-small-tabs';
const MENU_ICONS = 'userChrome.ui-menu-icons';
const CHROME_SPINNER = 'userChrome.ui-chrome-throbber';
const EDGE_SPINNER = 'userChrome.ui-edge-throbber';
const MOTION = 'ui.prefersReducedMotion'; // Firefox's own: 1 or 0, and not set means it follows the system

const COLORS = 'heliumfox-colors@local'; // the add-on's ID

const isOn = pref => Services.prefs.getBoolPref(pref, false);
const setTo = (pref, on) => Services.prefs.setBoolPref(pref, on);
const lessMotion = win => win.matchMedia('(prefers-reduced-motion: reduce)').matches;

// With both of a pair on, the CSS lets Helium mode and the Edge spinner win
const look = () => (isOn(HELIUM) ? HELIUM : isOn(CHROME) ? CHROME : '');
const spinner = () => (isOn(EDGE_SPINNER) ? EDGE_SPINNER : isOn(CHROME_SPINNER) ? CHROME_SPINNER : '');

// The alternate look only changes Nova's own themes
const isNova = win => win.document.documentElement.matches('[theme-in-app], [theme-effective-id^="nova-"]');

// One of several: switches its pref on and the others off
function choose(pref, prefs) {
  // Off first, so two are never on together
  for (const other of prefs) if (other !== pref && isOn(other)) setTo(other, false);
  if (pref) setTo(pref, true);
}

// The HeliumFox Colors add-on lives in the sidebar. Gives that sidebar's name in this window, or
// nothing if the add-on isn't installed or is turned off.
function colorsSidebar(win) {
  for (const [id, sidebar] of win.SidebarController?.sidebars ?? []) if (sidebar.extensionId === COLORS) return id;
  return null;
}

// The script loader's own functions, or nothing if it has none we know
let loader;
function scriptLoader() {
  if (loader === undefined) {
    try { loader = ChromeUtils.importESModule('chrome://userchromejs/content/uc_api.sys.mjs').Scripts ?? null; } catch { loader = null; }
  }
  return loader;
}

// The scripts that are switched off, by file name. The loader reads this list when Firefox starts, so
// what was on it then is what's off now.
const switchedOff = () => new Set(Services.prefs.getStringPref('userChromeJS.scriptsDisabled', '').split(','));
const offAtStart = switchedOff();

// All scripts but this one: without it there would be no panel to switch it back on
const getScripts = () => [...(scriptLoader()?.getScriptData() ?? []), ...(scriptLoader()?.getStyleData?.() ?? [])]
  .filter(script => !import.meta.url.split('?')[0].endsWith(`/${script.filename}`))
  .map(({ filename, name, description }) => ({ filename, name: name || filename, description }))
  .sort((a, b) => a.name.localeCompare(b.name));

// Restarts the way about:support's "Clear startup cache" does, so changed scripts and CSS are picked
// up, and with the same question first (Firefox's own text, so it's in your language). Your windows and
// tabs come back; private windows don't.
async function restart(win) {
  const words = new Localization(['branding/brand.ftl', 'toolkit/about/aboutSupport.ftl']);
  const [title, text, yes] = await words.formatValues(['startup-cache-dialog-title2', 'startup-cache-dialog-body2', 'restart-button-label']
    .map(id => ({ id })));
  const P = Services.prompt;
  const buttons = P.BUTTON_POS_0 * P.BUTTON_TITLE_IS_STRING + P.BUTTON_POS_1 * P.BUTTON_TITLE_CANCEL + P.BUTTON_POS_0_DEFAULT;
  if (P.confirmEx(win, title || 'Restart Firefox?', text || '', buttons, yes || 'Restart', null, null, null, {}) !== 0) return;
  // A page with unsaved text, say, can still stop it
  const cancel = Cc['@mozilla.org/supports-PRBool;1'].createInstance(Ci.nsISupportsPRBool);
  Services.obs.notifyObservers(cancel, 'quit-application-requested', 'restart');
  if (cancel.data) return;
  Services.appinfo.invalidateCachesOnRestart();
  Services.startup.quit(Ci.nsIAppStartup.eAttemptQuit | Ci.nsIAppStartup.eRestart);
}

// "shown": only when it does something. "unused": greyed out while another switch makes it do nothing. A switch sets a pref, unless it has an "isOn" and "set" of its own.
// "opens": a second page of the panel.
const PANEL = [
  { label: 'Look', current: look, choices: [['Normal', ''], ['Chrome', CHROME], ['Helium', HELIUM]] },
  {
    // The add-on uses the same two names
    label: () => (look() === CHROME ? 'ChromeFox Colors' : 'HeliumFox Colors'),
    shown: win => !!colorsSidebar(win),
    run: win => win.SidebarController.toggle(colorsSidebar(win)),
  },
  { label: 'Gradient on selected tab', pref: BLEND, shown: () => look() === CHROME, unused: win => isOn(CHROME_V2) && isNova(win) },
  {
    label: 'Alternate Nova look', pref: CHROME_V2, tooltip: 'The selected tab and toolbars are lighter than the tab strip, with a soft shadow',
    shown: win => look() === CHROME && isNova(win),
  },
  { label: 'Vibrant colors', pref: VIBRANT, shown: () => look() === HELIUM },
  { label: 'Loading spinner', current: spinner, choices: [['Firefox', ''], ['Chrome', CHROME_SPINNER], ['Edge', EDGE_SPINNER]] },
  { label: 'Rounded frame', pref: FRAME },
  { label: 'Small tabs', pref: SMALL_TABS, tooltip: 'With many tabs open, they shrink down to just their icons before the tab strip starts to scroll' },
  { label: 'Menu icons', pref: MENU_ICONS, tooltip: 'Icons in the right-click menus, the main menu and panels' },
  {
    label: 'Reduce motion',
    tooltip: 'Less movement in Firefox, and on websites that support it',
    isOn: win => Services.prefs.getIntPref(MOTION, lessMotion(win) ? 1 : 0) === 1,
    set: on => Services.prefs.setIntPref(MOTION, on ? 1 : 0),
  },
  { label: 'Scripts', opens: SCRIPTS_VIEW, tooltip: 'Switch your scripts on and off', shown: () => !!scriptLoader() },
  { label: 'Clear startup cache & Restart', run: restart },
];

// Everything takes its colours from the panel, so it follows your theme
const STYLE = `
.uc-options-view {
  --_accent: var(--color-accent-primary, AccentColor);
  --_tint: color-mix(in srgb, currentColor 9%, transparent);
  --_hover: color-mix(in srgb, currentColor 15%, transparent);
  --_picked: color-mix(in srgb, currentColor 22%, transparent);
  --_line: color-mix(in srgb, currentColor 45%, transparent);
  /* On the accent: white, or a very dark shade of it on light accents (as in Settings) */
  --_on-accent: oklch(from var(--_accent) clamp(0.27, (0.6 - l) * 1000, 1) clamp(0, (l - 0.6) * 1000, min(c, 0.05)) h);

  min-width: 0;
  .uc-body { display: flex; flex-direction: column; gap: 12px; min-width: 268px; padding: 12px; box-sizing: border-box; font-size: calc(1em + 1px); }
  .uc-heading { margin: 0 0 6px 2px; font-size: 1em; font-weight: 600; color: var(--_accent); }
  button {
    appearance: none; margin: 0; border: none; border-radius: 6px; min-height: 0;
    font: inherit; color: inherit; background: transparent;
    transition: background-color .12s;
    &:focus-visible { outline: 2px solid var(--_accent); outline-offset: -1px; }
  }
  .uc-group + .uc-run, .uc-run + .uc-switches { margin-top: -6px; } /* belong to the buttons above them */
  .uc-choices { display: flex; gap: 2px; padding: 2px; border-radius: 8px; background: var(--_tint); }
  .uc-choices button {
    flex: 1 1 0; padding: 6px 0;
    &:hover { background: var(--_hover); }
    &[aria-checked="true"] { background: var(--_picked); }
  }
  .uc-switches { display: flex; flex-direction: column; margin-inline: -4px; }
  .uc-switches:not(:has(> button:not([hidden]))) { display: none; }
  .uc-switches button {
    display: flex; align-items: center; justify-content: space-between; padding: 6px; text-align: start;
    &[hidden] { display: none; }
    &:hover { background: var(--_tint); }
    &:disabled { background: none; opacity: .5; }
  }
  /* The same as Firefox's own switches in Settings */
  .uc-switch {
    box-sizing: border-box; flex: none; width: 34px; height: 18px; border: 1px solid var(--_line); border-radius: 9px;
    background-color: var(--_tint); transition: background-color .1s;
    &::before {
      content: ""; display: block; width: 14px; height: 14px; margin: 1px; border-radius: 50%;
      background-color: var(--_line); transition: translate .1s;
    }
  }
  [aria-checked="true"] > .uc-switch {
    border-color: transparent; background-color: var(--_accent); background-clip: border-box;
    &::before { translate: 16px; background-color: var(--_on-accent); }
    &:dir(rtl)::before { translate: -16px; }
  }
  .uc-next {
    flex: none; width: 16px; height: 16px; background: url("chrome://global/skin/icons/arrow-right.svg") center no-repeat;
    -moz-context-properties: fill; fill: currentColor; opacity: .7;
    &:dir(rtl) { transform: scaleX(-1); }
  }
  .uc-run { padding: 8px; &[hidden] { display: none; } background: var(--_tint); &:hover { background: var(--_hover); } &:active { background: var(--_picked); } }
  .uc-row { display: flex; gap: 6px; > .uc-run { flex: 1 1 auto; } }
  .uc-apply:not(:disabled) { &, &:hover, &:active { background: var(--_accent); color: var(--_on-accent); } &:hover { opacity: .9; } }
  .uc-apply:disabled { background: var(--_tint); opacity: .5; }
}
/* With a lot of scripts, the list scrolls and the buttons stay */
#${SCRIPTS_VIEW} {
  .uc-body { flex: 0 1 auto; min-height: 0; > :not(.uc-switches) { flex: none; } }
  .uc-switches { overflow-y: auto; min-height: 0; > button { flex: none; } }
}`;

// The panel opens with Firefox's own animation, the same one as the main menu's. But Firefox makes a new
// window for a panel like this on every click, and on a slower PC the animation was over before that was
// drawn. So it waits at its first step until the panel is there. With reduced motion on, Firefox doesn't
// animate it and there's nothing to wait for.
function animateFully(panel) {
  const win = panel.ownerDocument.defaultView;
  const animations = panel.getAnimations().filter(animation => animation.transitionProperty);
  if (!animations.length) return;
  for (const animation of animations) animation.pause();
  const play = () => {
    win.clearTimeout(late);
    // Not if the panel was closed again in the meantime
    for (const animation of animations) if (animation.playState === 'paused') animation.play();
  };
  const late = win.setTimeout(play, 400); // no frames, when the window is covered up, say
  win.requestAnimationFrame(() => win.requestAnimationFrame(play)); // the first one draws it
}

function makeTools(doc) {
  const html = (tag, className, text) => {
    const el = doc.createElementNS('http://www.w3.org/1999/xhtml', tag);
    if (className) el.className = className;
    if (text) el.textContent = text;
    return el;
  };
  const updates = [];
  const refresh = () => updates.forEach(update => update());
  const button = (label, role, pick) => {
    const el = html('button', '', label);
    if (role) el.setAttribute('role', role);
    el.addEventListener('click', () => { pick(); refresh(); });
    return el;
  };
  const toggle = (label, tooltip, isOn, flip) => {
    const el = button(label, 'switch', flip);
    el.append(html('span', 'uc-switch'));
    if (tooltip) el.title = tooltip;
    updates.push(() => el.setAttribute('aria-checked', isOn()));
    return el;
  };
  const page = id => {
    const view = doc.createXULElement('panelview');
    view.id = id;
    view.className = 'uc-options-view';
    view.setAttribute('tooltip', 'aHTMLTooltip'); // Firefox's tooltip for HTML titles
    return view;
  };
  return { html, updates, refresh, button, toggle, page };
}

function buildView(doc) {
  const { html, updates, refresh, button, toggle, page } = makeTools(doc);
  const view = page(VIEW), body = html('div', 'uc-body');
  // The same heading as Firefox's own panels. In the overflow menu, Firefox adds a back arrow to it.
  view.setAttribute('mainview-with-header', 'true');
  const header = doc.createXULElement('box'), h1 = html('h1');
  header.className = 'panel-header';
  h1.append(html('span', '', TITLE));
  header.append(h1);
  view.append(header, doc.createXULElement('toolbarseparator'), html('style', '', STYLE), body);

  // Rows that follow each other share a block
  const addRow = el => {
    if (!body.lastElementChild?.matches('.uc-switches')) body.append(html('div', 'uc-switches'));
    body.lastElementChild.append(el);
  };

  for (const entry of PANEL) {
    if (entry.choices) {
      const group = html('div', 'uc-group'), row = html('div', 'uc-choices');
      row.setAttribute('role', 'radiogroup');
      row.setAttribute('aria-label', entry.label);
      const prefs = entry.choices.map(([, pref]) => pref).filter(Boolean);
      for (const [label, pref] of entry.choices) {
        const el = button(label, 'radio', () => choose(pref, prefs));
        updates.push(() => el.setAttribute('aria-checked', entry.current() === pref));
        row.append(el);
      }
      group.append(html('div', 'uc-heading', entry.label), row);
      body.append(group);
    } else if (entry.pref || entry.set) {
      const { pref, isOn: on = () => isOn(pref), set = value => setTo(pref, value) } = entry;
      const el = toggle(entry.label, entry.tooltip, () => on(doc.defaultView), () => set(!on(doc.defaultView)));
      updates.push(() => {
        el.hidden = entry.shown ? !entry.shown(doc.defaultView) : false;
        el.disabled = entry.unused?.(doc.defaultView) ?? false;
      });
      addRow(el);
    } else if (entry.opens) {
      const el = button(entry.label, '', () => view.closest('panelmultiview').showSubView(entry.opens, el));
      el.append(html('span', 'uc-next'));
      el.title = entry.tooltip;
      updates.push(() => { el.hidden = !entry.shown(); });
      addRow(el);
    } else {
      const { label, shown } = entry;
      const el = button('', '', () => {
        view.closest('panel')?.hidePopup();
        entry.run(doc.defaultView);
      });
      el.className = 'uc-run';
      updates.push(() => {
        el.textContent = typeof label === 'function' ? label() : label;
        el.hidden = shown ? !shown(doc.defaultView) : false;
      });
      body.append(el);
    }
  }
  view.addEventListener('ViewShowing', () => {
    refresh();
    const panel = view.closest('panel'); // already open if this is in the overflow menu
    if (panel?.state !== 'closed') return;
    panel.addEventListener('popupshowing', event => { if (event.target === panel) animateFully(panel); }, { once: true });
  });
  return view;
}

// The same as the loader's own "userScripts" menu in the menu bar's Tools menu
function buildScriptsView(doc) {
  const { html, updates, refresh, button, toggle, page } = makeTools(doc);
  const view = page(SCRIPTS_VIEW), body = html('div', 'uc-body'), list = html('div', 'uc-switches'), row = html('div', 'uc-row');
  view.setAttribute('title', 'Scripts'); // Firefox makes the heading and the back arrow from it
  const run = (label, tooltip, action) => {
    const el = button(label, '', () => {
      view.closest('panel')?.hidePopup();
      action();
    });
    el.className = 'uc-run';
    el.title = tooltip;
    return el;
  };

  const apply = run('Restart to apply', '', () => restart(doc.defaultView));
  apply.classList.add('uc-apply');
  updates.push(() => {
    const off = switchedOff();
    apply.disabled = !getScripts().some(({ filename }) => off.has(filename) !== offAtStart.has(filename));
  });
  const checkItem = () => scriptLoader().getScriptMenuForDocument?.(doc)?.querySelector('#userScriptsMenu-CheckUpdate');
  const check = run('Check for updates', 'Looks for a new version of fx-autoconfig, which loads your scripts', () => checkItem()?.doCommand());
  updates.push(() => { check.hidden = !checkItem(); });
  row.append(run('Open folder', 'The folder your scripts are in', () => scriptLoader().openScriptDir()), check);
  body.append(list, apply, row);
  view.append(body);

  view.addEventListener('ViewShowing', () => {
    if (!list.hasChildNodes()) {
      for (const { filename, name, description } of getScripts()) {
        list.append(toggle(name, description, () => !switchedOff().has(filename), () => scriptLoader().toggleScript(filename)));
      }
    }
    refresh();
  });
  return view;
}

function addButton() {
  const { CustomizableUI } = ChromeUtils.importESModule('moz-src:///browser/components/customizableui/CustomizableUI.sys.mjs');
  CustomizableUI.createWidget({
    id: BUTTON,
    type: 'view',
    viewId: VIEW,
    label: TITLE,
    tooltiptext: TITLE,
    defaultArea: CustomizableUI.AREA_NAVBAR,
    // Firefox keeps the panels of its own buttons here until they're first opened
    onBeforeCreated: doc => { doc.getElementById('appMenu-viewCache').content.append(buildView(doc), buildScriptsView(doc)); },
    onCreated: button => { button.style.listStyleImage = 'url("chrome://browser/skin/customize.svg")'; },
  });
}

// Tabs are a different width in each mode. Firefox looks up the widest a tab can get once per window, the first
// time you close a tab with the mouse, and with the old mode's width the tabs jumped after a close until the
// mouse moved. This makes it look again.
const measureTabsAgain = () => {
  for (const { gBrowser } of Services.wm.getEnumerator('navigator:browser')) {
    const tabs = gBrowser?.tabContainer;
    if (!tabs?._tabDefaultMaxWidth) continue;
    tabs._unlockTabSizing?.();
    tabs._tabDefaultMaxWidth = 0;
  }
};
for (const mode of [CHROME, HELIUM]) Services.prefs.addObserver(mode, measureTabsAgain);

// As soon as there's a first window, before it's drawn
if (Services.wm.getMostRecentWindow('navigator:browser')) addButton();
else {
  const TOPIC = 'browser-window-before-show';
  const first = () => { Services.obs.removeObserver(first, TOPIC); addButton(); };
  Services.obs.addObserver(first, TOPIC);
}

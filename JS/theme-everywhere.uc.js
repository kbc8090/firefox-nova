// ==UserScript==
// @name           Theme Everywhere
// @description    Passes the window's theme colours to the pages Firefox leaves out: sidebars, their right-click menus, dialogs and the new tab page
// @include        main
// ==/UserScript==
//
// Sidebars and dialogs are separate pages inside the window, and Firefox tells them little or
// nothing about your theme. This gives each of them the window's own theme attributes and colour
// variables, plus a [uc-theme] mark. Your userChrome.css already applies to those pages, so its
// normal rules then work there just as they do in the window: same menus, same accent, same
// address bar colours, in every mode. All the colour choices stay in the CSS.
//
// The new tab page runs in another process, so it gets its colours the way Firefox sends a theme's
// own new tab colours, plus --uc-newtab-color and --uc-newtab-image, which userContent.css paints.

(function () {
  'use strict';

  // Some loaders run scripts before Firefox has built the window, so wait for startup.
  if (window.gBrowserInit?.delayedStartupFinished) return start();
  const ready = subject => {
    if (subject !== window) return;
    Services.obs.removeObserver(ready, 'browser-delayed-startup-finished');
    start();
  };
  Services.obs.addObserver(ready, 'browser-delayed-startup-finished');
  window.addEventListener('unload', () => {
    try { Services.obs.removeObserver(ready, 'browser-delayed-startup-finished'); } catch (e) {}
  }, { once: true });

  function start() {
    const root = document.documentElement;
    const MARK = 'uc-theme';

    // ── What the pages get ──────────────────────────────────────────────────
    // Attributes that Firefox's and your own CSS use to tell themes apart
    const ATTRIBUTES = ['lwtheme', 'lwtheme-brighttext', 'theme-in-app', 'theme-effective-id',
                        'builtintheme', 'lwt-popup', 'lwt-toolbar', 'lwt-has-toolbar-color'];

    // Window colours, copied under their own names
    const WINDOW_VARS = [
      '--lwt-accent-color', '--lwt-text-color',
      '--toolbox-background-color', '--toolbox-text-color', '--toolbox-background-image',
      '--toolbar-background-color', '--toolbar-text-color',
      '--toolbarbutton-icon-fill', '--toolbarbutton-icon-fill-attention',
      '--toolbarbutton-background-color-hover', '--toolbarbutton-background-color-active',
      '--tab-background-color-selected', '--tab-text-color-selected', '--tab-border-color-selected',
      '--tab-border-color-selected-leading', '--tab-border-color-selected-trailing',
      '--panel-background-color', '--panel-text-color', '--panel-border-color',
      '--panel-banner-item-active-bgcolor',
      '--button-background-color-menu-hover', '--button-background-color-menu-active',
    ];
    // Address bar colours, read from the bar itself (some modes change them just for the bar)
    const FIELD_VARS = [
      '--toolbar-field-background-color', '--toolbar-field-background-color-focus',
      '--toolbar-field-text-color', '--toolbar-field-text-color-focus',
      '--toolbar-field-border-color-focus',
    ];

    // ── Reading colours from the window ─────────────────────────────────────
    const probe = document.createElement('div');
    probe.id = 'uc-theme-probe';
    probe.hidden = true;
    document.body.append(probe);
    window.addEventListener('unload', () => probe.remove(), { once: true });

    const styleOf = el => window.getComputedStyle(el);

    // Works a colour down to plain numbers, so it can't change meaning on a page with a different
    // light/dark setting. Colours based on the text around them stay as they are.
    function settle(value, scheme) {
      if (!value || /currentcolor/i.test(value) || !CSS.supports('color', value)) return value;
      probe.style.colorScheme = scheme;
      probe.style.color = value;
      return styleOf(probe).color;
    }

    function readVars(names, el, out) {
      const style = styleOf(el), scheme = style.colorScheme;
      for (const name of names) {
        const value = style.getPropertyValue(name).trim();
        // Pictures belong to the theme's add-on and won't load in these pages
        if (value && !value.includes('url(')) out[name] = settle(value, scheme);
      }
      return out;
    }

    function readTheme() {
      const vars = readVars(WINDOW_VARS, root, {});
      const bar = document.getElementById('urlbar');
      if (bar) readVars(FIELD_VARS, bar, vars);
      // The light/dark side the window's own menus are on
      probe.style.colorScheme = '';
      probe.style.color = 'light-dark(rgb(1, 1, 1), rgb(2, 2, 2))';
      vars['--uc-menu-scheme'] = styleOf(probe).color.includes('2') ? 'dark' : 'light';
      const attrs = {};
      for (const name of ATTRIBUTES) attrs[name] = root.getAttribute(name);
      return { attrs, vars };
    }

    // ── Sidebars and dialogs ────────────────────────────────────────────────
    const pages = new Set();   // pages we've coloured, to keep up to date
    let theme = readTheme();

    // One of this window's own sidebar or dialog pages? (Not web pages, and not developer tools.)
    function isOurs(win) {
      if (!win || win === window || !win.location.href.startsWith('chrome://')) return false;
      const frame = win.browsingContext?.embedderElement;
      return frame?.ownerDocument === document &&
             (frame.id === 'sidebar' || frame.classList.contains('dialogFrame'));
    }

    function colour(doc) {
      const el = doc.documentElement;
      for (const [name, value] of Object.entries(theme.attrs)) {
        if (value === null) el.removeAttribute(name);
        else el.setAttribute(name, value);
      }
      for (const name of [...WINDOW_VARS, ...FIELD_VARS, '--uc-menu-scheme']) {
        if (theme.vars[name]) el.style.setProperty(name, theme.vars[name]);
        else el.style.removeProperty(name);
      }
      el.setAttribute(MARK, '');
    }

    function adopt(doc) {
      const win = doc?.defaultView;
      if (!isOurs(win) || !doc.documentElement) return;
      try {
        // Dialogs and add-on sidebars don't load Firefox's theme variables; the rest do already
        win.windowUtils.loadSheetUsingURIString('chrome://browser/skin/browser-colors.css',
                                                win.windowUtils.AUTHOR_SHEET);
      } catch (e) {}
      colour(doc);
      pages.add(doc);
      win.addEventListener('unload', () => pages.delete(doc), { once: true });
    }

    // Fires before the page is drawn, so there's no flash of the wrong colours
    const onPage = doc => { try { adopt(doc); } catch (e) { console.error('Theme Everywhere:', e); } };
    Services.obs.addObserver(onPage, 'document-element-inserted');

    // ── New tab page ────────────────────────────────────────────────────────
    const toRGBA = value => InspectorUtils.colorToRGBA(settle(value, ''), document);
    // One colour laid over another
    const over = (top, base) => {
      if (!top) return base;
      const mix = k => Math.round(top[k] * top.a + base[k] * (1 - top.a));
      return { r: mix('r'), g: mix('g'), b: mix('b'), a: 1 };
    };
    const rgb = c => `rgb(${c.r}, ${c.g}, ${c.b})`;

    function readNewTab() {
      const style = styleOf(root);
      const base = toRGBA(style.getPropertyValue('--uc-newtab-color').trim());
      if (!base) return null; // userChrome.css without the new tab settings: leave the page alone
      const page = over(toRGBA(style.getPropertyValue('--uc-newtab-tint').trim()), { ...base, a: 1 });
      const card = over(toRGBA(style.getPropertyValue('--uc-newtab-card').trim()), page);
      const text = toRGBA(style.getPropertyValue('--uc-newtab-text').trim());
      let image = style.getPropertyValue('--uc-newtab-image').trim();
      if (!image || image.includes('url(')) image = 'none';
      probe.style.colorScheme = '';
      probe.style.backgroundImage = image;
      image = styleOf(probe).backgroundImage;
      return { page, card, text, image, color: rgb(page) };
    }

    const themeKey = `theme/${window.docShell.outerWindowID}`;
    let sent = '';

    function sendNewTab() {
      const tab = readNewTab();
      if (!tab) return;
      // Behind a tab until its page has painted: the same colour, so new tabs don't flash
      root.style.setProperty('--uc-newtab-painted', tab.color);
      // Firefox hands this record to its new tab page; swap in the window's colours
      const shared = Services.ppmm.sharedData;
      const next = { ...(shared.get(themeKey) || { hasTheme: true }),
                     ntp_background: tab.page, ntp_card_background: tab.card, ntp_text: tab.text,
                     ucNewTab: { color: tab.color, image: tab.image } };
      const key = JSON.stringify(next);
      if (key === sent && shared.get(themeKey)?.ucNewTab) return;
      sent = key;
      shared.set(themeKey, next);
      shared.flush();
      window.messageManager.broadcastAsyncMessage('ThemeEverywhere:NewTab', next.ucNewTab);
    }

    // Runs in each tab's own process, and does nothing except on the three pages below
    const PAGE_SCRIPT = 'data:,' + encodeURIComponent('(' + function () {
      const isNewTab = doc => /^about:(newtab|home|privatebrowsing)\b/.test(doc?.documentURI || '');
      const paint = (doc, data) => {
        if (!data || !isNewTab(doc) || !doc.documentElement) return;
        const el = doc.documentElement;
        el.setAttribute('uc-theme', '');
        el.style.setProperty('--uc-newtab-color', data.color);
        el.style.setProperty('--uc-newtab-image', data.image);
      };
      const stored = () => {
        try {
          const id = docShell.browserChild.chromeOuterWindowID;
          return Services.cpmm.sharedData.get('theme/' + id)?.ucNewTab;
        } catch (e) { return null; }
      };
      addEventListener('DOMDocElementInserted', e => {
        if (isNewTab(e.target)) paint(e.target, stored());
      }, true);
      addMessageListener('ThemeEverywhere:NewTab', msg => paint(content?.document, msg.data));
      if (isNewTab(content?.document)) paint(content.document, stored());
    } + ')()');

    // ── Keeping up with changes ─────────────────────────────────────────────
    function refresh() {
      theme = readTheme();
      for (const doc of pages) {
        if (doc.defaultView) colour(doc);
        else pages.delete(doc);
      }
      sendNewTab();
    }
    // Once right away, and once more after any stylesheet the theme brings has loaded
    let timer = 0;
    function refreshSoon() {
      refresh();
      clearTimeout(timer);
      timer = setTimeout(refresh, 300);
    }

    window.addEventListener('windowlwthemeupdate', refreshSoon);
    // Switching a userChrome mode in about:config
    const onPref = () => { clearTimeout(timer); timer = setTimeout(refresh, 50); };
    Services.prefs.addObserver('userChrome.', onPref);

    window.addEventListener('unload', () => {
      clearTimeout(timer);
      Services.obs.removeObserver(onPage, 'document-element-inserted');
      Services.prefs.removeObserver('userChrome.', onPref);
      pages.clear();
    }, { once: true });

    // Anything already open, then the new tab page
    for (const frame of document.querySelectorAll('#sidebar, .dialogFrame')) {
      if (frame.contentDocument) onPage(frame.contentDocument);
    }
    sendNewTab();
    window.messageManager.loadFrameScript(PAGE_SCRIPT, true);
  }
})();

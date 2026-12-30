// ==UserScript==
// @name           Theme Everywhere
// @description    Passes the window's theme colours to the places Firefox leaves out: sidebars, their right-click menus, dialogs, the Library window, the new tab page, Settings, add-ons and the other about: pages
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
//
// Settings, add-ons and the other about: pages, and the dialogs that open inside them, get a short
// list of values (--uc-page-...): the new tab page's colours, the accent, and the address bar's
// colours, size and selection. userContent.css does the rest there too. Lists on the left of those
// pages also get their accent bar moved here, because a style sheet can't tell where it came from.
//
// The Library (bookmarks, history and downloads) is a window of its own. It and the dialogs (confirm
// boxes, website prompts, bookmark editors, Page Info, About Firefox, "open or save"...) get both sets, the window's colours and the
// --uc-page-... values, and userChrome.css does the rest. The picture preview in Page Info is a small
// page inside that window, so it gets the colour of the box around it.
//
// The bar with Copy and Download that you get when you take a screenshot is something Firefox puts on
// top of the website, where neither CSS file can reach it. So its CSS is in here (OVERLAY_CSS).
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
    // The about: pages to theme. Not: empty pages and frames inside websites, the reader (it has its
    // own colours), the new tab pages (done separately), developer tools, and the red warning page.
    const LIBRARY = 'chrome://browser/content/places/places.xhtml';
    // Dialogs that are windows of their own when the Library opens them
    const OWN_WINDOW = /^chrome:\/\/(browser\/content\/(aboutDialog|places\/bookmarkProperties|pageinfo\/pageInfo|setDesktopBackground|preferences\/dialogs\/siteDataRemoveSelected)|global\/content\/(commonDialog|selectDialog|appPicker)|mozapps\/content\/downloads\/unknownContentType)\.xhtml$/;
    const PAGE_INFO = 'chrome://browser/content/pageinfo/pageInfo.xhtml';
    const ABOUT_PAGE = /^about:(?!(blank|srcdoc|reader|newtab|home|privatebrowsing|devtools-toolbox|blocked|mozilla|logo)\b)/;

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
    const aboutPages = new Set(); // about: pages and their dialogs
    const sheets = new WeakMap(); // our own stylesheet in each page that has one
    let theme = readTheme();

    // One of this window's own sidebar or dialog pages? (Not web pages, and not developer tools.)
    function isOurs(win) {
      if (!win || win === window || !win.location.href.startsWith('chrome://')) return false;
      const frame = win.browsingContext?.embedderElement;
      return frame?.ownerDocument === document &&
             (frame.id === 'sidebar' || frame.classList.contains('dialogFrame'));
    }

    // A normal dialog? (Not the big welcome and "what's new" screens, which have a look of their own.)
    const isDialog = win => !!win.browsingContext.embedderElement?.closest('.dialogBox:not(.spotlightBox)');

    // Values in a stylesheet of our own, for pages whose style="" gets replaced when they're
    // translated, as many dialogs' are
    function setSheet(doc, values, where = ':root') {
      let sheet = sheets.get(doc);
      if (!sheet) {
        sheet = new doc.defaultView.CSSStyleSheet();
        doc.adoptedStyleSheets.push(sheet);
        sheets.set(doc, sheet);
      }
      sheet.replaceSync(!values ? '' : `${where} { ${Object.entries(values).filter(([, value]) => value)
        .map(([name, value]) => `${name}: ${value};`).join(' ')} }`);
    }

    function colour(doc, mark = '') {
      const el = doc.documentElement;
      for (const [name, value] of Object.entries(theme.attrs)) {
        if (value === null) el.removeAttribute(name);
        else el.setAttribute(name, value);
      }
      for (const name of [...WINDOW_VARS, ...FIELD_VARS, '--uc-menu-scheme']) {
        if (theme.vars[name]) el.style.setProperty(name, theme.vars[name]);
        else el.style.removeProperty(name);
      }
      el.setAttribute(MARK, mark);
    }

    // Dialogs also get what the about: pages get
    function colourDialog(doc) {
      const values = readAbout();
      colour(doc, values ? 'dialog' : '');
      setSheet(doc, values && { ...theme.vars, ...values });
    }

    const colourOurs = doc => isDialog(doc.defaultView) ? colourDialog(doc) : colour(doc);

    // The box a dialog sits in is part of this window
    const colourBoxes = () => setSheet(document, readAbout(), '.dialogOverlay');

    // Dialogs, the Library and add-on sidebars don't load Firefox's theme variables
    function addThemeSheet(win) {
      try {
        win.windowUtils.loadSheetUsingURIString('chrome://browser/skin/browser-colors.css',
                                                win.windowUtils.AUTHOR_SHEET);
      } catch (e) {}
    }

    function adopt(doc) {
      const win = doc?.defaultView;
      if (!isOurs(win) || !doc.documentElement) return;
      addThemeSheet(win);
      colourOurs(doc);
      pages.add(doc);
      win.addEventListener('unload', () => pages.delete(doc), { once: true });
    }

    // Fires before the page is drawn, so there's no flash of the wrong colours
    const onPage = doc => {
      try { adopt(doc); adoptAbout(doc); adoptWindow(doc); } catch (e) { console.error('Theme Everywhere:', e); }
    };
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
                     ucNewTab: { color: tab.color, image: tab.image }, ucPage: readAbout(tab) };
      const key = JSON.stringify(next);
      if (key === sent && shared.get(themeKey)?.ucNewTab) return;
      sent = key;
      shared.set(themeKey, next);
      shared.flush();
      window.messageManager.broadcastAsyncMessage('ThemeEverywhere:Colours', { newTab: next.ucNewTab, page: next.ucPage });
    }

    // The screenshot bar: the same buttons as in the dialogs (userChrome.css)
    const OVERLAY_CSS = `
      :host {
        --_text: var(--uc-page-text);
        --_on-accent: oklch(from var(--uc-page-accent) clamp(0.27, (0.6 - l) * 1000, 1) clamp(0, (l - 0.6) * 1000, min(c, 0.05)) h);
        color-scheme: var(--uc-page-scheme) !important;
        --background-color-canvas: var(--uc-page-card) !important;
        --text-color: var(--_text) !important;
        --border-color: color-mix(in srgb, var(--_text) 14%, transparent) !important;
        --focus-outline-color: var(--uc-page-ring) !important;
        --button-border-radius: 8px !important;
        --button-min-height: 30px !important;
        --button-border-color: transparent !important;
        --button-border-color-hover: transparent !important;
        --button-border-color-active: transparent !important;
        --button-text-color: var(--_text) !important;
        --button-text-color-hover: var(--_text) !important;
        --button-text-color-active: var(--_text) !important;
        --button-background-color: color-mix(in srgb, var(--_text) 10%, transparent) !important;
        --button-background-color-hover: color-mix(in srgb, var(--_text) 17%, transparent) !important;
        --button-background-color-active: color-mix(in srgb, var(--_text) 24%, transparent) !important;
        --button-border-color-primary: transparent !important;
        --button-border-color-primary-hover: transparent !important;
        --button-border-color-primary-active: transparent !important;
        --button-text-color-primary: var(--_on-accent) !important;
        --button-text-color-primary-hover: var(--_on-accent) !important;
        --button-text-color-primary-active: var(--_on-accent) !important;
        --button-background-color-primary: var(--uc-page-accent) !important;
        --button-background-color-primary-hover: color-mix(in srgb, var(--uc-page-accent), white 15%) !important;
        --button-background-color-primary-active: color-mix(in srgb, var(--uc-page-accent), white 30%) !important;
      }
      #buttons-container {
        border-radius: 12px !important; /* 8px buttons + the 4px around them */
        box-shadow: 0 0 0 1px var(--border-color), 0 4px 16px rgb(0 0 0 / 0.45) !important;
      }
      #selection-size { border-radius: 6px !important; }`;

    // Runs in each tab's own process, and does nothing except on about: pages and while you take a
    // screenshot. (The about: pages that run in Firefox's main process are coloured from here instead,
    // further down.) It also runs in the Page Info window, for the picture preview.
    const pageScript = inPageInfo => 'data:,' + encodeURIComponent('(' + function (ABOUT_PAGE, inPageInfo, OVERLAY_CSS) {
      const inMain = Services.appinfo.processType === Services.appinfo.PROCESS_TYPE_DEFAULT;
      const paint = (doc, data) => {
        const el = doc?.documentElement, address = doc?.documentURI || '';
        if (!el || !data) return;
        if (inPageInfo) {
          if (data.preview) Object.assign(el.style, data.preview);
        } else if (data.newTab && /^about:(newtab|home|privatebrowsing)\b/.test(address)) {
          el.setAttribute('uc-theme', '');
          el.style.setProperty('--uc-newtab-color', data.newTab.color);
          el.style.setProperty('--uc-newtab-image', data.newTab.image);
        } else if (data.page && !inMain && ABOUT_PAGE.test(address)) {
          el.setAttribute('uc-theme', 'page');
          for (const name in data.page) {
            if (data.page[name]) el.style.setProperty(name, data.page[name]);
            else el.style.removeProperty(name);
          }
        }
      };
      const stored = () => {
        try {
          const id = inMain ? content.browsingContext.topChromeWindow.docShell.outerWindowID : docShell.browserChild.chromeOuterWindowID;
          const theme = Services.cpmm.sharedData.get('theme/' + id);
          return theme && { newTab: theme.ucNewTab, page: theme.ucPage, preview: theme.ucPreview };
        } catch (e) { return null; }
      };
      addEventListener('DOMDocElementInserted', e => {
        if (e.target.documentURI?.startsWith('about:') || inPageInfo) paint(e.target, stored());
      }, true);
      // The screenshot bar, if it's there. (A <style> element would be blocked on many sites.)
      const overlaySheets = new WeakMap();
      const paintOverlay = data => {
        const root = content?.windowGlobalChild?.getExistingActor('ScreenshotsComponent')?.overlay?.content?.root;
        if (!root) return;
        let sheet = overlaySheets.get(root);
        if (!sheet) {
          sheet = new content.CSSStyleSheet();
          root.adoptedStyleSheets.push(sheet);
          overlaySheets.set(root, sheet);
        }
        const values = Object.entries(data?.page ?? {}).filter(([, value]) => value).map(([name, value]) => `${name}: ${value};`);
        sheet.replaceSync(values.length ? `:host { ${values.join(' ')} } ${OVERLAY_CSS}` : '');
      };
      addMessageListener('ThemeEverywhere:Colours', msg => {
        paint(content?.document, msg.data);
        if (!inPageInfo) paintOverlay(msg.data);
      });
      // Firefox sends this as soon as it has put the screenshot bar on the page, still hidden
      if (!inPageInfo) addEventListener('Screenshots:ShowPanel', () => paintOverlay(stored()), true);
      if (content?.document) paint(content.document, stored());
    } + `)(${ABOUT_PAGE}, ${inPageInfo}, ${JSON.stringify(OVERLAY_CSS)})`);

    // ── about: pages ────────────────────────────────────────────────────────
    // An about: page in one of this window's tabs, or a dialog opened inside one?
    function isAboutPage(win) {
      const frame = win?.browsingContext?.embedderElement;
      if (!frame) return false;
      if (ABOUT_PAGE.test(win.document.documentURI)) return frame.ownerDocument === document;
      return win.location.href.startsWith('chrome://') && aboutPages.has(frame.ownerDocument);
    }

    function readAbout(tab = readNewTab()) {
      if (!tab) return null; // userChrome.css without the new tab settings: leave the pages alone
      const style = styleOf(root), scheme = style.colorScheme;
      const get = name => style.getPropertyValue(name).trim();
      const bar = document.getElementById('urlbar'), barStyle = bar && styleOf(bar);
      const ofBar = name => barStyle?.getPropertyValue(name).trim() || '';
      const on = pref => Services.prefs.getBoolPref('userChrome.' + pref, false);
      const helium = on('ui-helium-mode'), chrome = on('ui-chrome-mode') && !helium;
      const light = c => c.r * 0.299 + c.g * 0.587 + c.b * 0.114;
      // Helium mode has its own, softer accent
      const soft = get('--uc-he-accent');
      const ring = settle(soft || ofBar('--toolbar-field-border-color-focus') ||
                          get('--focus-outline-color'), scheme);
      // A length worked out to pixels
      const px = (value, fallback) => {
        probe.style.height = '';
        probe.style.height = value;
        const size = parseFloat(styleOf(probe).height);
        probe.style.height = '';
        return size > 0 ? size : fallback;
      };
      const height = px(ofBar('--urlbar-height'), 28);
      const mix = (colour, amount, other) =>
        settle(`color-mix(in srgb, ${colour} ${amount}%, ${other})`, scheme);
      const accent = settle(soft || get('--color-accent-primary'), scheme);
      // A solid colour a little lighter (or darker) than the page, for menus. On the gradient themes
      // the page's own colour is a plain grey, so there it gets some of the accent.
      let card = mix(rgb(tab.text), 9, rgb(tab.page));
      if (tab.image && tab.image !== 'none') card = mix(accent, 16, card);
      // The address bar's hover colour is see-through. Where the toolbar has a colour of its own, work
      // out how it looks on top of that, so it's the same here.
      let hover = settle(helium ? get('--uc-he-field-hovered')
        : `color-mix(in oklab, ${get('--_uc-tint') || rgb(tab.text)} 14%, transparent)`, scheme);
      const toolbar = !helium && tab.image === 'none' && toRGBA(styleOf(document.getElementById('nav-bar')).backgroundColor);
      if (toolbar?.a === 1 && toRGBA(hover)) hover = rgb(over(toRGBA(hover), toolbar));
      return {
        '--uc-page-color': tab.color,
        '--uc-page-image': tab.image,
        '--uc-page-text': rgb(tab.text),
        '--uc-page-card': card,
        '--uc-page-accent': accent,
        '--uc-page-scheme': light(tab.text) > light(tab.page) ? 'dark' : 'light',
        // The address bar
        '--uc-page-ring': ring,
        '--uc-page-field': settle(ofBar('--toolbar-field-background-color'), scheme),
        '--uc-page-field-text': settle(ofBar('--toolbar-field-text-color'), scheme),
        '--uc-page-field-hover': hover,
        // Always outlined, except in Helium mode. The gradient themes' own line is very faint, so
        // there it's the accent, as strong as in the outline of the menus.
        '--uc-page-field-line': helium ? 'transparent'
          : tab.image && tab.image !== 'none' ? mix(ring, 35, 'transparent')
          : settle(get('--chrome-content-separator-color'), scheme),
        '--uc-page-field-height': `${height}px`,
        '--uc-page-field-radius': `${chrome ? height / 2 : px(ofBar('--urlbar-border-radius'), 8)}px`,
        '--uc-page-field-font-size': window.gURLBar?.inputField && styleOf(gURLBar.inputField).fontSize,
        '--uc-page-select': mix(ring, 78, get('--color-violet-desaturated-10') || 'white'),
        '--uc-page-select-text': mix(ring, 6, 'black'),
      };
    }

    function colourAbout(doc) {
      const values = readAbout(), el = doc.documentElement;
      aboutPages.add(doc);
      setSheet(doc, values);
      if (values) el.setAttribute(MARK, 'page');
      else el.removeAttribute(MARK); // back to Firefox's own, for now
    }

    function adoptAbout(doc) {
      const win = doc?.defaultView;
      if (!isAboutPage(win) || !doc.documentElement) return;
      colourAbout(doc);
      win.addEventListener('unload', () => aboutPages.delete(doc), { once: true });
      win.addEventListener('DOMContentLoaded', () => slideBar(doc), { once: true });
      if (doc.readyState !== 'loading') slideBar(doc);
    }

    // ── The Library window, and dialogs with a window of their own ──────────
    // They belong to no browser window, so they take their colours from the one used last
    const givesColours = () => Services.wm.getMostRecentWindow('navigator:browser') === window;

    function colourLibrary(doc) {
      const values = readAbout(), style = doc.documentElement.style;
      if (!values) { // no usable colours (high contrast, say): back to Firefox's own
        doc.documentElement.removeAttribute(MARK);
        for (const name of [...style]) if (name.startsWith('--')) style.removeProperty(name);
        return;
      }
      colour(doc, 'library');
      for (const name in values) {
        if (values[name]) style.setProperty(name, values[name]);
        else style.removeProperty(name);
      }
    }

    function adoptWindow(doc) {
      const win = doc?.defaultView;
      if (!win || win.browsingContext.embedderElement || !givesColours()) return;
      const library = win.location.href === LIBRARY;
      if (!library && !(OWN_WINDOW.test(win.location.href) && readAbout())) return;
      addThemeSheet(win);
      if (library) colourLibrary(doc);
      else colourDialog(doc);
      if (win.location.href === PAGE_INFO) {
        colourPreview(win);
        win.messageManager.loadFrameScript(pageScript(true), true);
        const key = previewKey(win);
        win.addEventListener('unload', () => Services.ppmm.sharedData.delete(key), { once: true });
      }
    }

    // The picture preview in Page Info: the colour of its box, worked out on top of the window's
    const previewKey = win => `theme/${win.docShell.outerWindowID}`;
    function colourPreview(win) {
      const tab = readNewTab();
      if (!tab) return;
      const shared = Services.ppmm.sharedData;
      const preview = { background: rgb(over({ ...tab.text, a: 0.06 }, tab.page)), color: rgb(tab.text) };
      shared.set(previewKey(win), { ucPreview: preview });
      shared.flush();
      win.messageManager.broadcastAsyncMessage('ThemeEverywhere:Colours', { preview });
    }

    // The accent bar beside the open page in the list on the left: when you pick another page it
    // stretches from the old place to the new one, then lets go
    function slideBar(doc) {
      const win = doc.defaultView;
      const watched = new win.WeakSet();
      let last = null;
      // Lengths, so they can be animated
      for (const name of ['--uc-bar-top', '--uc-bar-bottom']) {
        try {
          win.CSS.registerProperty({ name, syntax: '<length>', inherits: false, initialValue: '0px' });
        } catch {} // already done for this page
      }
      const placeOf = item => {
        const nav = item.closest('moz-page-nav').getBoundingClientRect(), box = item.getBoundingClientRect();
        return { item, middle: box.top + box.height / 2 - nav.top, height: box.height };
      };
      const buttonOf = item => item.shadowRoot?.querySelector('button[selected]');
      const onSelect = new win.MutationObserver(changes => {
        const item = changes.map(change => change.target.getRootNode().host).find(buttonOf);
        if (!item) return;
        const from = last, to = last = placeOf(item);
        if (!from || from.item === item || !from.height || !to.height) return;
        if (win.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
        const far = from.middle - to.middle;
        if (!far) return;
        // Its top and bottom edge move separately, so the round ends keep their shape however long
        // it gets (scaling it would stretch them into points). userContent.css adds these two up.
        const edges = (top, bottom) => ({ '--uc-bar-top': `${top}px`, '--uc-bar-bottom': `${bottom}px` });
        buttonOf(item).animate([
          { ...edges(far, -far), easing: 'cubic-bezier(0.5, 0, 0.9, 0.6)' },
          { ...edges(Math.min(far, 0), Math.min(-far, 0)), offset: 0.4, easing: 'cubic-bezier(0.1, 0.8, 0.2, 1)' },
          edges(0, 0),
        ], { duration: 340, pseudoElement: '::before' });
        // The gear beside the title turns the way the bar went
        const nav = item.closest('moz-page-nav');
        const turn = (parseFloat(nav.style.getPropertyValue('--uc-page-turn')) || 0) + (far > 0 ? -90 : 90);
        nav.style.setProperty('--uc-page-turn', `${turn}deg`);
      });
      const watch = () => {
        for (const item of doc.querySelectorAll('moz-page-nav-button')) {
          if (watched.has(item) || !item.shadowRoot) continue;
          watched.add(item);
          onSelect.observe(item.shadowRoot, { subtree: true, attributes: true, attributeFilter: ['selected'] });
          if (buttonOf(item)) last = placeOf(item);
        }
      };
      watch();
      // Lists that are filled in later (add-ons), and items that show up later
      const nav = doc.querySelector('moz-page-nav, categories-box');
      if (nav) new win.MutationObserver(watch).observe(nav, { childList: true, subtree: true });
    }

    // Dropdown lists opened on these pages (userChrome.css colours the ones marked here)
    function onDropdown(e) {
      const popup = e.target;
      if (popup.id !== 'ContentSelectDropdownPopup' && popup.parentNode?.id !== 'ContentSelectDropdown') return;
      const values = ABOUT_PAGE.test(gBrowser.selectedBrowser.currentURI?.spec) && readAbout();
      popup.toggleAttribute(MARK, !!values);
      for (const name of ['--uc-page-color', '--uc-page-text', '--uc-page-card', '--uc-page-accent', '--uc-page-scheme']) {
        if (values) popup.style.setProperty(name, values[name]);
        else popup.style.removeProperty(name);
      }
    }
    window.addEventListener('popupshowing', onDropdown, true);

    // ── Keeping up with changes ─────────────────────────────────────────────
    function refresh() {
      theme = readTheme();
      for (const doc of pages) {
        if (doc.defaultView) colourOurs(doc);
        else pages.delete(doc);
      }
      for (const doc of aboutPages) {
        if (doc.defaultView) colourAbout(doc);
        else aboutPages.delete(doc);
      }
      colourBoxes();
      if (givesColours()) {
        for (const win of Services.wm.getEnumerator('Places:Organizer')) colourLibrary(win.document);
        for (const win of Services.wm.getEnumerator('Browser:page-info')) {
          colourDialog(win.document);
          colourPreview(win);
        }
        for (const win of Services.wm.getEnumerator('Browser:About')) colourDialog(win.document);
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
      window.removeEventListener('popupshowing', onDropdown, true);
      pages.clear();
      aboutPages.clear();
    }, { once: true });

    colourBoxes();
    // Anything already open (after a restart the Library can be first), then the new tab page
    for (const frame of document.querySelectorAll('#sidebar, .dialogFrame')) {
      if (frame.contentDocument) onPage(frame.contentDocument);
    }
    for (const browser of gBrowser.browsers) {
      if (!browser.isRemoteBrowser && browser.contentDocument) onPage(browser.contentDocument);
    }
    for (const win of Services.wm.getEnumerator('Places:Organizer')) onPage(win.document);
    sendNewTab();
    window.messageManager.loadFrameScript(pageScript(false), true);
  }
})();

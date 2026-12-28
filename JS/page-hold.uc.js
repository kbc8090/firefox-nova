// ==UserScript==
// @name           Page Hold
// @description    Keeps the old page on screen until the next one has drawn, instead of flashing the window colour in between
// @include        main
// @ignorecache
// ==/UserScript==
//
// Going to a different site swaps the page area over to another process. Firefox covers that gap
// with the old page, but only if the old page can go in the back/forward cache. Pages that can't
// (ones with an "unload" handler, a "no-store" header, a live call, Firefox's own pages...) are
// thrown away at once, and you see the window's colour until the new page draws.
//
// So this takes a picture of the page you're on and puts it BEHIND the page, where the window's
// colour would show. No load ever waits for it. For links it's taken as the mouse button goes
// down, since the load only starts when it comes back up. For anything else (the address bar,
// bookmarks, Back) it's taken as the request goes out, and again if you scroll while waiting. If a
// site answers before the picture is ready, you get the flash as before.
//
// A link that opens in a new tab has the same gap, as the new tab starts out empty. The picture of
// the page you clicked on moves over to the new tab to cover it.

(function () {
  'use strict';

  const AFTER_PRESS = 3000;  // ms: a press on a link that never led to a load
  const LOADING = 30000;     // ms: longest wait for a site to answer, then for its page to draw
  const NEW_TAB = 3000;      // ms: the same for a new tab, where the old page would look out of place
  const DRAWN = 100;         // ms: after the new page has drawn, to be sure it's on screen
  const FRESH = 700;         // ms: a picture this new doesn't need taking again

  // The page area has a solid colour of its own, which would hide the picture. Loaded as a user sheet,
  // because rules in userChrome.css beat anything set on the element itself.
  const SHEET = 'data:text/css,' + encodeURIComponent(
    ':root:root:root #tabbrowser-tabpanels#tabbrowser-tabpanels browser[uc-page-hold] { background: transparent !important; }');
  window.windowUtils.loadSheetUsingURIString(SHEET, window.windowUtils.USER_SHEET);

  // browser → { page: the page it's a picture of, canvas, taken: when, timer,
  //             gone: true once that page has been swapped out }
  const pictures = new Map();
  const pinches = new WeakMap(); // page → the part of it on screen, while it's pinch zoomed

  const pageOf = browser => browser.browsingContext?.currentWindowGlobal;

  function remove(browser) {
    const p = pictures.get(browser);
    if (!p) return;
    clearTimeout(p.timer);
    p.canvas?.remove();
    browser.removeAttribute('uc-page-hold');
    pictures.delete(browser);
  }

  function removeIn(browser, ms) {
    const p = pictures.get(browser);
    if (!p) return;
    clearTimeout(p.timer);
    p.timer = setTimeout(remove, ms, browser);
  }

  // The page in a visible tab of this window
  function visiblePage(browser) {
    if (browser?.ownerDocument !== document || !browser.docShellIsActive || !gBrowser.getTabForBrowser(browser)) return null;
    const page = pageOf(browser);
    return page && !page.isInitialDocument ? page : null; // (a brand new tab has nothing to keep)
  }

  // Pictures come back at 100% unless the page's own zoom is asked for too. Firefox rounds each
  // zoom level to a whole number of its internal units (60 to a pixel), so 110% is really 109%.
  function scaleOf(browser) {
    const units = Math.round(60 / window.devicePixelRatio);
    return 60 / Math.max(1, Math.round(units / browser.fullZoom));
  }

  async function takePicture(browser, page, again = false) {
    let p = pictures.get(browser);
    if (p && p.page !== page) { remove(browser); p = null; } // of some earlier page
    if (p && !again && performance.now() - p.taken < FRESH) return;
    if (!p) {
      pictures.set(browser, p = { page });
      browser.messageManager.sendAsyncMessage('PageHold:Watch');
    }
    p.taken = performance.now();
    const pinch = pinches.get(page), scale = scaleOf(browser);
    const image = pinch
      ? await page.drawSnapshot(new DOMRect(pinch.x, pinch.y, pinch.width, pinch.height), scale * pinch.scale, 'transparent', { drawView: true })
      : await page.drawSnapshot(null, scale, 'transparent');
    // Too late if the page has already gone
    if (pictures.get(browser) !== p || p.gone || pageOf(browser) !== page) { image.close(); return; }
    const canvas = document.createElementNS('http://www.w3.org/1999/xhtml', 'canvas');
    // Sized to the page area: pictures of Firefox's own pages come back bigger, with empty space
    // to the right and below. The size is fixed, and the margins cancel it out, so the picture
    // neither stretches nor pushes anything if the page area changes size.
    const { width, height } = browser.getBoundingClientRect();
    canvas.width = Math.round(width * window.devicePixelRatio);
    canvas.height = Math.round(height * window.devicePixelRatio);
    canvas.style.cssText = `grid-area: 1 / 1; place-self: start; width: ${width}px; height: ${height}px; margin: 0 -${width}px -${height}px 0; pointer-events: none;`;
    canvas.getContext('2d').drawImage(image, 0, 0);
    image.close();
    p.canvas?.remove();
    p.canvas = canvas;
    show(browser, p);
  }

  function show(browser, p) {
    pictures.set(browser, p);
    browser.before(p.canvas); // before = underneath
    browser.setAttribute('uc-page-hold', '');
  }

  // ── When to take one ────────────────────────────────────────────────────
  let pressed = null; // the last press on a link: which tab, and when

  function onPress(e) {
    pressed = null;
    const link = window.XULBrowserWindow?.overLink; // the address in the corner
    if (e.button > 1 || !link) return; // left or middle button
    const browser = e.target, page = visiblePage(browser);
    if (!page) return;
    const to = URL.parse(/^[a-z-]+:/i.test(link) && !/^[^/]+:\d/.test(link) ? link : `https://${link}`);
    if (!to?.host) return;
    pressed = { browser, time: performance.now() };
    takePicture(browser, page).catch(() => {});
    removeIn(browser, AFTER_PRESS);
  }

  function onRequest(channel) {
    try {
      const { loadInfo, URI } = channel.QueryInterface(Ci.nsIHttpChannel);
      if (loadInfo.externalContentPolicyType !== Ci.nsIContentPolicy.TYPE_DOCUMENT) return;
      const context = loadInfo.targetBrowsingContext;
      if (!context || context !== context.top) return; // a frame inside the page
      const browser = context.embedderElement, page = visiblePage(browser);
      if (!page) return;
      // Links within the same site don't swap, so there's no need to take one for them
      const next = Services.scriptSecurityManager.createContentPrincipal(URI, {});
      if (page.documentPrincipal.siteOriginNoSuffix !== next.siteOriginNoSuffix) takePicture(browser, page).catch(() => {});
      if (pictures.get(browser)?.page === page) removeIn(browser, LOADING);
    } catch (e) {}
  }

  // A tab that a link has just opened: the picture goes with it
  function onTabSelect(e) {
    const from = pressed?.browser, recent = pressed && performance.now() - pressed.time < 1500;
    pressed = null;
    const tab = e.target, browser = tab.linkedBrowser, p = pictures.get(from);
    if (!recent || !p?.canvas || p.gone || visiblePage(browser)) return;
    // Firefox notes which tab a link came from; tabs you open yourself have none
    if (tab.openerTab?.linkedBrowser !== from || e.detail?.previousTab !== tab.openerTab) return;
    const { canvas, page } = p;
    p.canvas = null;
    remove(from);
    show(browser, { canvas, page, gone: true });
    removeIn(browser, NEW_TAB);
  }

  // ── What the page tells us ──────────────────────────────────────────────
  // Runs in the page's process
  const PAGE_SCRIPT = 'data:application/javascript;charset=utf-8,' + encodeURIComponent(`(() => {
    let watching = null, timer = 0; // watching: the page there's a picture of
    const view = () => {
      const v = content.visualViewport;
      return v && v.scale > 1.001 ? { scale: v.scale, x: v.offsetLeft, y: v.offsetTop, width: v.width, height: v.height } : null;
    };
    let pinched = false;
    const moved = () => {
      const v = view();
      if (!v && !pinched && watching !== content.document) return;
      pinched = !!v;
      content.clearTimeout(timer);
      timer = content.setTimeout(() => {
        sendAsyncMessage('PageHold:Moved', { pinch: view(), again: watching === content.document });
      }, 80);
    };
    addMessageListener('PageHold:Watch', () => { watching = content.document; });
    addEventListener('scroll', moved, { capture: true, passive: true });
    addEventListener('mozvisualresize', moved, { capture: true, mozSystemGroup: true });
    addEventListener('mozvisualscroll', moved, { capture: true, mozSystemGroup: true });

    let drawn = null; // the last page that said it has drawn
    addEventListener('MozAfterPaint', e => {
      const doc = content.document;
      if (e.target !== content || doc === drawn || doc.isInitialDocument) return;
      drawn = doc;
      sendAsyncMessage('PageHold:Drawn');
    });
  })()`);

  function onMoved({ target: browser, data }) {
    const page = pageOf(browser);
    if (!page) return;
    data.pinch ? pinches.set(page, data.pinch) : pinches.delete(page);
    const p = pictures.get(browser);
    if (data.again && p?.page === page && !p.gone) takePicture(browser, page, true).catch(() => {});
  }

  // A new page has drawn, so the picture of the one before it is done
  function onDrawn({ target: browser }) {
    const p = pictures.get(browser);
    if (p && (p.gone || p.page !== pageOf(browser))) removeIn(browser, DRAWN);
  }

  // Sent just before a swap
  function onSwap({ target: browser }) {
    const p = pictures.get(browser);
    if (!p || p.gone) return;
    if (p.page !== pageOf(browser)) { remove(browser); return; }
    p.gone = true;
    removeIn(browser, LOADING);
  }

  window.addEventListener('mousedown', onPress, true);
  window.addEventListener('TabSelect', onTabSelect);
  window.addEventListener('WillChangeBrowserRemoteness', onSwap);
  window.addEventListener('TabClose', e => remove(e.target.linkedBrowser));
  Services.obs.addObserver(onRequest, 'http-on-modify-request');
  window.messageManager.addMessageListener('PageHold:Moved', onMoved);
  window.messageManager.addMessageListener('PageHold:Drawn', onDrawn);
  window.messageManager.loadFrameScript(PAGE_SCRIPT, true);
  window.addEventListener('unload', () => {
    Services.obs.removeObserver(onRequest, 'http-on-modify-request');
    window.messageManager.removeDelayedFrameScript(PAGE_SCRIPT);
  }, { once: true });
})();

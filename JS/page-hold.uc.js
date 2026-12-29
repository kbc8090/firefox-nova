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
// colour would show. No load ever waits for it.
//
// For links, bookmarks and the Back and Forward buttons it's taken as the mouse button goes down,
// since the load only starts when it comes back up. That leaves time to copy the very pixels on
// screen, so nothing moves when the picture takes over. For anything else (the address bar, the
// keyboard) there's no head start, and copying would hold Firefox up. Those ask the page to draw
// itself again instead, as the request goes out. That costs nothing, but things on moving layers or
// at in-between zoom levels can land up to a pixel off. If a site answers before the picture is
// ready, you get the flash as before.
//
// Pages with a video on screen draw themselves too. Windows shows videos on a layer of their own, and
// if Firefox takes one off it, even briefly, the video changes size and colour. Copying the screen
// does that. So does adding a normal canvas: Firefox gives those layers of their own, which moves
// the page up a few, and it then takes the video for a new one. A canvas that only shows a finished
// image ("bitmaprenderer") goes in as a plain picture and leaves the layers alone.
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
  const withVideo = new WeakSet(); // pages that have had a video in them, on screen or not
  const asked = new WeakMap();     // browser → what to do with the page's answer about that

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

  // The page area, in whole screen pixels
  function areaOf(browser) {
    const r = browser.getBoundingClientRect(), dpr = window.devicePixelRatio;
    return { x: Math.round(r.x * dpr), y: Math.round(r.y * dpr), width: Math.round(r.width * dpr), height: Math.round(r.height * dpr) };
  }

  function newCanvas({ width, height }) {
    const canvas = document.createElementNS('http://www.w3.org/1999/xhtml', 'canvas');
    canvas.width = width;
    canvas.height = height;
    return canvas;
  }

  // The pixels on screen. These flags are the only combination Firefox does that for.
  function copyScreen(browser) {
    const area = areaOf(browser), dpr = window.devicePixelRatio;
    const canvas = newCanvas(area), ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);
    ctx.drawWindow(window, area.x / dpr, area.y / dpr, area.width / dpr, area.height / dpr, 'transparent',
      ctx.DRAWWINDOW_USE_WIDGET_LAYERS | ctx.DRAWWINDOW_DRAW_VIEW | ctx.DRAWWINDOW_DRAW_CARET);
    return isBlank(canvas) ? null : canvas;
  }

  // All one colour? Then the graphics driver may not have given us anything (or the page really is
  // blank, and drawing it again is just as good)
  function isBlank(canvas) {
    const small = newCanvas({ width: 32, height: 32 }), ctx = small.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(canvas, 0, 0, 32, 32);
    const px = new Uint32Array(ctx.getImageData(0, 0, 32, 32).data.buffer);
    return px.every(v => v === px[0]);
  }

  // Is there a video on screen? Only pages that have one get asked, so the others don't have to wait
  function showsVideo(browser, page) {
    if (page.browsingContext.mediaController?.isPlaying) return true; // also one in a frame from another site
    if (!withVideo.has(page)) return false;
    return new Promise(resolve => {
      asked.set(browser, resolve);
      browser.messageManager.sendAsyncMessage('PageHold:Video?');
    });
  }

  // The page, drawn again by its own process
  async function drawAgain(browser, page) {
    const pinch = pinches.get(page), scale = scaleOf(browser);
    const image = pinch
      ? await page.drawSnapshot(new DOMRect(pinch.x, pinch.y, pinch.width, pinch.height), scale * pinch.scale, 'transparent', { drawView: true })
      : await page.drawSnapshot(null, scale, 'transparent');
    // Pictures of Firefox's own pages come back bigger, with empty space to the right and below
    const area = areaOf(browser), canvas = newCanvas(area);
    canvas.getContext('bitmaprenderer').transferFromImageBitmap(await createImageBitmap(image, 0, 0, area.width, area.height));
    image.close();
    return canvas;
  }

  // The link's address in the corner, if it's showing: where it is in the picture
  function labelIn(browser) {
    const r = document.getElementById('statuspanel-label')?.getBoundingClientRect();
    if (!r?.height) return null;
    const area = areaOf(browser), dpr = window.devicePixelRatio;
    const x = Math.floor(r.x * dpr) - area.x, y = Math.floor(r.y * dpr) - area.y;
    return { x, y, width: Math.ceil(r.right * dpr) - area.x - x, height: Math.ceil(r.bottom * dpr) - area.y - y };
  }

  // It's on screen, so it's in a copy of the screen too, and would show up under the next page's
  // "Waiting for...". Hiding it for the copy makes it flicker, so the page draws that bit again.
  async function eraseLabel(browser, page, canvas, { x, y, width, height }) {
    const pinch = pinches.get(page) ?? { x: 0, y: 0, scale: 1 }, scale = scaleOf(browser) * pinch.scale;
    const image = await page.drawSnapshot(new DOMRect(pinch.x + x / scale, pinch.y + y / scale, width / scale, height / scale),
      scale, 'transparent', { drawView: true });
    const ctx = canvas.getContext('2d');
    ctx.clearRect(x, y, width, height);
    ctx.drawImage(image, 0, 0, width, height, x, y, width, height);
    image.close();
  }

  // early: the load hasn't started yet, so there's time to copy the screen
  async function takePicture(browser, page, { early = false, again = false } = {}) {
    let p = pictures.get(browser);
    if (p && p.page !== page) { remove(browser); p = null; } // of some earlier page
    if (p && !again && performance.now() - p.taken < FRESH) return;
    if (!p) {
      pictures.set(browser, p = { page });
      browser.messageManager.sendAsyncMessage('PageHold:Watch');
    }
    p.taken = performance.now();
    let canvas = null;
    if (early && !await showsVideo(browser, page) && pageOf(browser) === page) try { canvas = copyScreen(browser); } catch (e) {}
    const label = canvas && labelIn(browser);
    if (label) eraseLabel(browser, page, canvas, label).catch(() => {});
    canvas ??= await drawAgain(browser, page);
    // Too late if the page has already gone
    if (pictures.get(browser) !== p || p.gone || pageOf(browser) !== page) return;
    // The size is fixed, and the margins cancel it out, so the picture neither stretches nor pushes
    // anything if the page area changes size
    const width = canvas.width / window.devicePixelRatio, height = canvas.height / window.devicePixelRatio;
    canvas.style.cssText = `grid-area: 1 / 1; place-self: start; width: ${width}px; height: ${height}px; margin: 0 -${width}px -${height}px 0; pointer-events: none;`;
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

  // Is this press on a web link in the page?
  function onLink() {
    const link = window.XULBrowserWindow?.overLink; // the address in the corner
    if (!link) return false;
    return !!URL.parse(/^[a-z-]+:/i.test(link) && !/^[^/]+:\d/.test(link) ? link : `https://${link}`)?.host;
  }

  // ...or on something in the toolbars that loads a page: a bookmark, Back or Forward
  const onLoader = target =>
    !!target.closest?.('#back-button, #forward-button') ||
    /^https?:/.test(target.closest?.('toolbarbutton, menuitem')?._placesNode?.uri);

  function onPress(e) {
    pressed = null;
    if (e.button > 1) return; // left or middle button
    const inPage = visiblePage(e.target);
    if (!(inPage ? onLink() : onLoader(e.target))) return;
    const browser = inPage ? e.target : gBrowser.selectedBrowser, page = inPage || visiblePage(browser);
    if (!page) return;
    if (inPage) pressed = { browser, time: performance.now() };
    // Let Firefox pass the press on to the page first
    setTimeout(() => {
      if (pageOf(browser) !== page) return;
      takePicture(browser, page, { early: true }).catch(() => {});
      removeIn(browser, AFTER_PRESS);
    });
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

    // Firefox's own event for every video that's put in the page
    let videos = [];
    addEventListener('UAWidgetSetupOrChange', e => {
      const video = e.composedTarget;
      if (video.localName !== 'video') return;
      videos = videos.filter(ref => ref.get()?.isConnected && ref.get() !== video);
      videos.push(Cu.getWeakReference(video));
      sendAsyncMessage('PageHold:HasVideo');
    }, true);
    addMessageListener('PageHold:Video?', () => {
      const { innerWidth, innerHeight } = content;
      sendAsyncMessage('PageHold:Video', videos.some(ref => {
        const video = ref.get();
        if (!video?.isConnected || video.readyState < 2) return false; // nothing to show yet
        const r = video.getBoundingClientRect(), framed = video.ownerDocument !== content.document;
        return r.width > 0 && r.height > 0 && (framed || (r.right > 0 && r.bottom > 0 && r.x < innerWidth && r.y < innerHeight));
      }));
    });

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
    if (data.again && p?.page === page && !p.gone) takePicture(browser, page, { again: true }).catch(() => {});
  }

  function onHasVideo({ target: browser }) {
    const page = pageOf(browser);
    if (page) withVideo.add(page);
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
  window.messageManager.addMessageListener('PageHold:HasVideo', onHasVideo);
  window.messageManager.addMessageListener('PageHold:Video', ({ target, data }) => asked.get(target)?.(data));
  window.messageManager.loadFrameScript(PAGE_SCRIPT, true);
  window.addEventListener('unload', () => {
    Services.obs.removeObserver(onRequest, 'http-on-modify-request');
    window.messageManager.removeDelayedFrameScript(PAGE_SCRIPT);
  }, { once: true });
})();

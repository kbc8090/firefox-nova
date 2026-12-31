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
// Links within the same site can swap too. Firefox keeps the old page up for those, but lets go of it
// once the new page is allowed to draw, not once it has. If the new page is still busy then, you see
// the window's colour in between.
//
// So this takes a picture of the page you're on and puts it BEHIND the page, where the window's
// colour would show. No load ever waits for it.
//
// For links, bookmarks and the Back and Forward buttons it's taken as the mouse button goes down,
// since the load only starts when it comes back up. That leaves time to copy the very pixels on
// screen, so nothing moves when the picture takes over. For anything else (the address bar, the
// keyboard) there's no head start, and copying would hold Firefox up. Those ask the page to draw
// itself again instead, as the request goes out. That costs nothing, but things on moving layers can
// land up to a pixel off (images are put right, see misdrawnIn), and blur behind see-through bars is
// missing.
// If a site answers before the picture is ready, you get the flash as before.
//
// Links within the same site never get theirs early. Many of them don't load a new page at all (on
// YouTube, say), and copying the screen for those would be for nothing. The screen is copied right
// after the request has gone out instead. The old page stays until the site answers, so there's time.
//
// With a video on screen it's never taken early, and from a page that has had a video, links within
// the same site get no picture at all: on YouTube it would sit under the next video while that plays.
// Windows shows videos on a layer of their own, and if Firefox takes one off it, even briefly, the
// video changes size and colour. Copying the screen does that. So does adding a normal canvas: Firefox
// gives those layers of their own, which moves the page up a few, and it then takes the video for a
// new one. A canvas that only shows a finished image ("bitmaprenderer") goes in as a plain picture and
// leaves the layers alone.
//
// Links that open in a new tab are left alone too.

(function () {
  'use strict';

  const AFTER_PRESS = 3000;  // ms: a press on a link that never led to a load
  const LOADING = 30000;     // ms: longest wait for a site to answer, then for its page to draw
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
  const answers = new Map(); // question → what to do with the page's answer about its images
  let lastId = 0;
  const withVideo = new WeakSet(); // pages that have had a video in them, on screen or not
  const asked = new WeakMap();     // browser → what to do with the page's answer about that
  const pressed = new WeakMap();   // browser → { page, at: when } of the last press on a link within the same site

  const pageOf = browser => browser.browsingContext?.currentWindowGlobal;

  // Gives the memory back at once (about 8 MB for a full HD screen). Otherwise it's only freed when
  // Firefox next cleans up, and the pictures pile up until then.
  function discard(canvas) {
    if (!canvas) return;
    canvas.remove();
    canvas.getContext('bitmaprenderer')?.transferFromImageBitmap(null); // (null for a copy of the screen)
    canvas.width = canvas.height = 0;
  }

  function remove(browser) {
    const p = pictures.get(browser);
    if (!p) return;
    clearTimeout(p.timer);
    discard(p.canvas);
    browser.removeAttribute('uc-page-hold');
    pictures.delete(browser);
    browser.messageManager?.sendAsyncMessage('PageHold:Watch', false);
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

  const hasHadVideo = page => withVideo.has(page) || !!page.browsingContext.mediaController?.isPlaying;

  // Is there a video on screen? Only pages that have one get asked, so the others don't have to wait
  function showsVideo(browser, page) {
    if (page.browsingContext.mediaController?.isPlaying) return true; // also one in a frame from another site
    if (!withVideo.has(page)) return false;
    return new Promise(resolve => {
      asked.set(browser, resolve);
      browser.messageManager.sendAsyncMessage('PageHold:Video?');
    });
  }

  // Images can come out up to a pixel larger or smaller when the page draws itself again. It happens to
  // the ones inside something with a transform (YouTube's thumbnails, say) whose size isn't a whole
  // number of pixels. The page works out which ones those are, and by how much.
  function misdrawnIn(browser) {
    const id = ++lastId;
    return new Promise(resolve => {
      answers.set(id, resolve);
      browser.messageManager.sendAsyncMessage('PageHold:Misdrawn?', id);
      setTimeout(resolve, 1000);
    }).finally(() => answers.delete(id));
  }

  // Drawn on its own, at a very slightly different size and from a different starting point, such an
  // image does come out like it is on screen: Firefox then rounds its edges the other way. This finds
  // that size and starting point, as close to normal as possible.
  function howToDraw({ from, to, seen, drawn }, scale) {
    // → [where to start, in the page's pixels, where the image then begins], or nothing if it won't fit
    const start = (a, b, size, first, by) => {
      const sure = v => Math.abs(v - Math.floor(v) - 0.5) > 0.03; // or Firefox might round it the other way
      for (let i = 2; i < 500; i++) {
        const at = Math.floor(first / scale) - i, near = (a - at * scale) * by, far = (b - at * scale) * by;
        if (Math.round(far) - Math.round(near) === size && sure(near) && sure(far)) return [at, Math.round(near)];
      }
    };
    for (let step = 0; step <= 10; step++) {
      for (const by of step ? [1 - step / 2000, 1 + step / 2000] : [1]) {
        const x = start(from[0], from[2], to[2] - to[0], Math.min(seen[0], drawn[0]), by);
        const y = x && start(from[1], from[3], to[3] - to[1], Math.min(seen[1], drawn[1]), by);
        if (!y) continue;
        const size = [Math.ceil(seen[2] / scale) - x[0] + 3, Math.ceil(seen[3] / scale) - y[0] + 3];
        return { seen, drawn, by, area: [x[0], y[0], ...size], left: to[0] - x[1], top: to[1] - y[1] };
      }
    }
  }

  // Puts those images in the picture
  function mend(image, { width, height }, mends) {
    const canvas = new OffscreenCanvas(width, height), ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(image, 0, 0);
    for (const { seen: [L, T, R, B], drawn: [l, t, r, b], left, top, image: part } of mends) {
      // Where the image was too large, what's next to it moves up
      if (b > B) ctx.drawImage(image, l, b, r - l, b - B, l, B, r - l, b - B);
      if (t < T) ctx.drawImage(image, l, t - (T - t), r - l, T - t, l, t, r - l, T - t);
      if (r > R) ctx.drawImage(image, r, t, r - R, b - t, R, t, r - R, b - t);
      if (l < L) ctx.drawImage(image, l - (L - l), t, L - l, b - t, l, t, L - l, b - t);
      ctx.drawImage(part, L - left, T - top, R - L, B - T, L, T, R - L, B - T);
      part.close();
    }
    return canvas.transferToImageBitmap();
  }

  // The page, drawn again by its own process
  async function drawAgain(browser, page) {
    const pinch = pinches.get(page), scale = scaleOf(browser);
    const drawn = pinch
      ? page.drawSnapshot(new DOMRect(pinch.x, pinch.y, pinch.width, pinch.height), scale * pinch.scale, 'transparent', { drawView: true })
      : page.drawSnapshot(null, scale, 'transparent');
    const misdrawn = pinch ? null : misdrawnIn(browser);
    const image = await drawn;
    // Pictures of Firefox's own pages come back bigger, with empty space to the right and below
    const area = areaOf(browser), canvas = newCanvas(area), shown = canvas.getContext('bitmaprenderer');
    shown.transferFromImageBitmap(await createImageBitmap(image, 0, 0, area.width, area.height));
    // The picture is ready to use now. Its images are put right behind the page, so nothing waits for that
    mendImages(browser, page, scale, image, misdrawn)
      .then(mended => { if (mended && page.isCurrentGlobal) shown.transferFromImageBitmap(mended); })
      .catch(() => {}) // the page has gone
      .finally(() => image.close());
    return canvas;
  }

  async function mendImages(browser, page, scale, image, asked) {
    const misdrawn = await asked;
    const mends = misdrawn?.map(one => howToDraw(one, scale)).filter(Boolean);
    if (!mends?.length) return null;
    const parts = Promise.all(mends.map(async one => {
      one.image = await page.drawSnapshot(new DOMRect(...one.area), scale * one.by, 'transparent', { drawView: true });
    }));
    const after = misdrawnIn(browser);
    await parts;
    // If anything has moved in the meantime, the images would end up in the wrong place
    if (JSON.stringify(await after) !== JSON.stringify(misdrawn)) return null;
    return mend(image, areaOf(browser), mends);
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

  // copy: there's time to copy the screen
  async function takePicture(browser, page, { copy = false, again = false } = {}) {
    let p = pictures.get(browser);
    if (p && p.page !== page) { remove(browser); p = null; } // of some earlier page
    if (p && !again && performance.now() - p.taken < FRESH) return;
    if (!p) {
      pictures.set(browser, p = { page });
      browser.messageManager.sendAsyncMessage('PageHold:Watch', true);
    }
    p.taken = performance.now();
    let canvas = null;
    if (copy) try { canvas = copyScreen(browser); } catch (e) {}
    p.copied = !!canvas;
    const label = canvas && labelIn(browser);
    if (label) eraseLabel(browser, page, canvas, label).catch(() => {});
    canvas ??= await drawAgain(browser, page);
    // Too late if the page has already gone
    if (pictures.get(browser) !== p || p.gone || pageOf(browser) !== page) return discard(canvas);
    // The size is fixed, and the margins cancel it out, so the picture neither stretches nor pushes
    // anything if the page area changes size
    const width = canvas.width / window.devicePixelRatio, height = canvas.height / window.devicePixelRatio;
    canvas.style.cssText = `grid-area: 1 / 1; place-self: start; width: ${width}px; height: ${height}px; margin: 0 -${width}px -${height}px 0; pointer-events: none;`;
    discard(p.canvas);
    p.canvas = canvas;
    show(browser, p);
  }

  function show(browser, p) {
    pictures.set(browser, p);
    browser.before(p.canvas); // before = underneath
    browser.setAttribute('uc-page-hold', '');
  }

  // ── When to take one ────────────────────────────────────────────────────
  // Links within the same site get no early picture, and none at all from a page with a video
  function staysOnSite(page, uri) {
    const next = Services.scriptSecurityManager.createContentPrincipal(uri, {});
    return page.documentPrincipal.siteOriginNoSuffix === next.siteOriginNoSuffix;
  }

  async function takeEarly(browser, url) {
    const page = visiblePage(browser);
    if (!page) return;
    if (url && staysOnSite(page, Services.io.newURI(url))) { // onRequest does it, if this loads a page
      pressed.set(browser, { page, at: performance.now() });
      return;
    }
    if (await showsVideo(browser, page) || visiblePage(browser) !== page) return; // onRequest does it, if the page goes
    takePicture(browser, page, { copy: true }).catch(() => {});
    removeIn(browser, AFTER_PRESS);
  }

  // A press on something in the toolbars that loads a page in this tab: a bookmark, Back or Forward.
  // Presses on links are reported by the page, see below.
  function onPress(e) {
    if (e.button || e.ctrlKey || e.shiftKey || e.metaKey) return; // those open a new tab or window
    const url = e.target.closest?.('toolbarbutton, menuitem')?._placesNode?.uri;
    if (e.target.closest?.('#back-button, #forward-button') || /^https?:/.test(url)) {
      setTimeout(takeEarly, 0, gBrowser.selectedBrowser, url); // let the button react first
    }
  }

  // For a link that was clicked, the screen is copied once the request is on its way. Not for the
  // address bar: its list may still be on screen.
  function takeOnSite(browser, page) {
    const press = pressed.get(browser);
    pressed.delete(browser);
    if (press?.page !== page || performance.now() - press.at > AFTER_PRESS) {
      takePicture(browser, page).catch(() => {});
      return;
    }
    setTimeout(() => {
      if (visiblePage(browser) !== page) return;
      takePicture(browser, page, { copy: true }).catch(() => {});
      removeIn(browser, LOADING);
    }, 0);
  }

  function onRequest(channel) {
    try {
      const { loadInfo, URI } = channel.QueryInterface(Ci.nsIHttpChannel);
      if (loadInfo.externalContentPolicyType !== Ci.nsIContentPolicy.TYPE_DOCUMENT) return;
      const context = loadInfo.targetBrowsingContext;
      if (!context || context !== context.top) return; // a frame inside the page
      const browser = context.embedderElement, page = visiblePage(browser);
      if (!page) return;
      if (!staysOnSite(page, URI)) takePicture(browser, page).catch(() => {});
      else if (!hasHadVideo(page)) takeOnSite(browser, page);
      if (pictures.get(browser)?.page === page) removeIn(browser, LOADING);
    } catch (e) {}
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
    addMessageListener('PageHold:Watch', ({ data }) => { watching = data ? content.document : null; });
    addEventListener('scroll', moved, { capture: true, passive: true });
    addEventListener('mozvisualresize', moved, { capture: true, mozSystemGroup: true });
    addEventListener('mozvisualscroll', moved, { capture: true, mozSystemGroup: true });

    // A press on a web link that opens in this tab
    addEventListener('mousedown', e => {
      if (e.button || e.ctrlKey || e.shiftKey || e.metaKey || e.altKey) return;
      let link = e.composedTarget;
      while (link && !link.matches?.('a[*|href], area[href]')) link = link.parentNode ?? link.host;
      if (!link) return;
      const target = link.getAttribute('target') || link.ownerDocument.querySelector('base[target]')?.target || '_self';
      const url = link.href?.baseVal ?? link.href;
      if (/^_(self|top|parent)$/i.test(target) && URL.parse(url, link.baseURI)?.host) sendAsyncMessage('PageHold:Press', new URL(url, link.baseURI).href);
    }, true);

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

    // Drawing the page again rounds the position of anything with a transform to whole pixels first, and
    // places its images from there. On screen, every edge is rounded from where it really is in the page,
    // and how far the page is scrolled is rounded separately.
    addMessageListener('PageHold:Misdrawn?', ({ data: id }) => {
      const { document: doc, innerWidth, innerHeight } = content, found = [], known = new Map();
      const units = Math.round(60 / content.devicePixelRatio);
      const px = v => Math.round(v * 60) / units; // in screen pixels, exactly as Firefox stores it
      const inside = (a, b) => a.map((v, i) => i < 2 ? Math.max(v, b[i]) : Math.min(v, b[i]));
      const edges = r => [r.left, r.top, r.right, r.bottom].map(px);
      const shift = (box, { x, y }) => box.map((v, i) => v + (i % 2 ? y : x));

      const extra = v => px(v) - Math.round(px(v)); // what rounding a scroll distance leaves out

      // How far off everything in this element is when it's drawn again (x, y), what cuts it off on
      // screen and when drawn again, the last thing around it with a transform, and what rounding the
      // scroll distance adds (scrolled)
      const about = el => {
        if (!el?.localName) {
          return { x: 0, y: 0, left: 0, top: 0, scrolled: { x: extra(content.scrollX), y: extra(content.scrollY) } };
        }
        if (known.has(el)) return known.get(el);
        const a = { ...about(el.flattenedTreeParentNode) }, style = content.getComputedStyle(el);
        const { transform, translate, scale, rotate, perspective, willChange } = style;
        if (scale !== 'none' || rotate !== 'none' || perspective !== 'none' || translate !== 'none') a.odd = true;
        else if (transform !== 'none' || /transform|translate|scale|rotate|perspective/.test(willChange)) {
          const m = new content.DOMMatrixReadOnly(transform === 'none' ? '' : transform);
          if (!m.is2D || m.a !== 1 || m.d !== 1 || m.b || m.c) a.odd = true;
          else {
            const [left, top] = edges(el.getBoundingClientRect());
            const x = left - m.e * 60 / units - a.left, y = top - m.f * 60 / units - a.top;
            Object.assign(a, { x: a.x + Math.round(x) - x, y: a.y + Math.round(y) - y, left, top, layer: el });
          }
        }
        if (style.position === 'fixed') a.scrolled = { x: 0, y: 0 };
        if (style.overflowX !== 'visible' && el !== doc.documentElement && el !== doc.body) {
          const box = edges(el.getBoundingClientRect()), seen = shift(box, a.scrolled), drawn = shift(box, a);
          a.seen = a.seen ? inside(a.seen, seen) : seen;
          a.drawn = a.drawn ? inside(a.drawn, drawn) : drawn;
          a.scrolled = { x: a.scrolled.x + extra(el.scrollLeft), y: a.scrolled.y + extra(el.scrollTop) };
        }
        known.set(el, a);
        return a;
      };
      // Something that stays put while the page scrolls, like YouTube's header, can be on top of it
      const covered = (img, r) => [0.02, 0.98].some(h => [0.02, 0.98].some(v => {
        let el = doc.elementFromPoint(r.left + r.width * h, r.top + r.height * v);
        for (; el?.localName && !el.contains(img); el = el.flattenedTreeParentNode) {
          if (/fixed|sticky/.test(content.getComputedStyle(el).position)) return true;
        }
        return false;
      }));

      try {
        for (const img of doc.images) {
          const r = img.getBoundingClientRect();
          if (r.width < 8 || r.height < 8 || r.right <= 0 || r.bottom <= 0 || r.left >= innerWidth || r.top >= innerHeight) continue;
          const a = about(img);
          if (!a.layer || a.odd) continue;
          const { objectFit, objectPosition } = content.getComputedStyle(img), { naturalWidth, naturalHeight } = img;
          if (!naturalWidth || !naturalHeight) continue;
          // The whole image can be larger than the part of it you see
          let { left, top, width, height } = r;
          if (objectFit !== 'fill') {
            const at = objectPosition.split(' ').map(v => v.endsWith('%') ? parseFloat(v) / 100 : NaN);
            if (!/^(cover|contain)$/.test(objectFit) || at.some(isNaN)) continue;
            const by = Math[objectFit === 'cover' ? 'max' : 'min'](width / naturalWidth, height / naturalHeight);
            left += (width - naturalWidth * by) * at[0];
            top += (height - naturalHeight * by) * at[1];
            width = naturalWidth * by;
            height = naturalHeight * by;
          }
          const whole = [left, top, left + width, top + height].map(px), box = inside(edges(r), whole);
          const view = [0, 0, innerWidth, innerHeight].map(px);
          const seen = inside(inside(shift(box, a.scrolled), a.seen ?? view), view).map(Math.round);
          const drawn = inside(inside(shift(box, a), a.drawn ?? view), view).map(Math.round);
          const to = shift(whole, a.scrolled).map(Math.round), from = shift(whole, a);
          if (seen[2] <= seen[0] || seen[3] <= seen[1]) continue;
          if (from.every((v, i) => Math.round(v) === to[i]) && drawn.every((v, i) => v === seen[i])) continue;
          if (!covered(img, r)) found.push({ from, to, seen, drawn });
          if (found.length === 40) break; // plenty
        }
      } catch (e) {}
      sendAsyncMessage('PageHold:Misdrawn', { id, found });
    });

    let drawn = null; // the last page that said it has drawn
    const onPaint = e => {
      const doc = content.document;
      if (e.target !== content || doc.isInitialDocument) return;
      removeEventListener('MozAfterPaint', onPaint); // only the first one matters
      if (doc === drawn) return;
      drawn = doc;
      sendAsyncMessage('PageHold:Drawn');
    };
    const waitForPaint = () => { if (content?.document !== drawn) addEventListener('MozAfterPaint', onPaint); };
    waitForPaint();
    for (const type of ['DOMWindowCreated', 'pageshow']) {
      addEventListener(type, e => { if (e.target === content?.document) waitForPaint(); }, true);
    }
  })()`);

  function onMoved({ target: browser, data }) {
    const page = pageOf(browser);
    if (!page) return;
    data.pinch ? pinches.set(page, data.pinch) : pinches.delete(page);
    const p = pictures.get(browser);
    if (data.again && p?.page === page && !p.gone) takePicture(browser, page, { again: true, copy: p.copied && !hasHadVideo(page) }).catch(() => {});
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
  window.addEventListener('WillChangeBrowserRemoteness', onSwap);
  window.addEventListener('TabClose', e => remove(e.target.linkedBrowser));
  Services.obs.addObserver(onRequest, 'http-on-modify-request');
  window.messageManager.addMessageListener('PageHold:Press', ({ target, data }) => takeEarly(target, data).catch(() => {}));
  window.messageManager.addMessageListener('PageHold:Moved', onMoved);
  window.messageManager.addMessageListener('PageHold:Drawn', onDrawn);
  window.messageManager.addMessageListener('PageHold:HasVideo', onHasVideo);
  window.messageManager.addMessageListener('PageHold:Misdrawn', ({ data }) => answers.get(data.id)?.(data.found));
  window.messageManager.addMessageListener('PageHold:Video', ({ target, data }) => asked.get(target)?.(data));
  window.messageManager.loadFrameScript(PAGE_SCRIPT, true);
  window.addEventListener('unload', () => {
    Services.obs.removeObserver(onRequest, 'http-on-modify-request');
    window.messageManager.removeDelayedFrameScript(PAGE_SCRIPT);
  }, { once: true });
})();

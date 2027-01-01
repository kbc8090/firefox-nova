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
// colour would show. No request ever waits for it.
//
// For links, bookmarks and the Back and Forward buttons it's taken as the mouse button goes down,
// since the load only starts when it comes back up. That leaves time to copy the very pixels on
// screen, so nothing moves when the picture takes over. For anything else (the address bar, the
// keyboard) there's no head start, and copying would hold Firefox up. Those ask the page to draw
// itself again instead, as the request goes out. That costs nothing, but text and anything that moves
// can land up to a pixel off, and blur behind see-through bars is missing. So on Windows an exact copy
// replaces it a moment later: Windows can copy a window by itself, without holding Firefox up (see
// realPicture). If a site answers before that's in, its answer waits for it, see onResponse. Elsewhere,
// a site that answers before there's a picture at all gets you the flash as before.
//
// Links within the same site never get theirs early. Many of them don't load a new page at all (on
// YouTube, say), and copying the screen for those would be for nothing. The screen is copied right
// after the request has gone out instead. The old page stays until the site answers, so there's time.
//
// With a video on screen it's never taken early, and from a page that has had a video, links within
// the same site get no picture at all: on YouTube it would sit under the next video while that plays.
// Windows shows videos on a layer of their own, and if Firefox takes one off it, even briefly, the
// video changes size and colour. Firefox copying the screen does that (Windows doing it doesn't). So
// does adding a normal canvas: it gives those a layer of their own, which moves the page up a few, and
// it then takes the video for a new one. A canvas that only shows a finished image ("bitmaprenderer")
// goes in as a plain picture and leaves the layers alone.
//
// Links that open in a new tab are left alone too.

(function () {
  'use strict';

  if (typeof window === 'undefined') return runThread(); // in the thread, see startThread

  const SELF = Components.stack.filename.split(' -> ').pop().replace(/\?.*/, '');

  const AFTER_PRESS = 3000;  // ms: a press on a link that never led to a load
  const LOADING = 30000;     // ms: longest wait for a site to answer, then for its page to draw
  const DRAWN = 100;         // ms: after the new page has drawn, to be sure it's on screen
  const STOPPED = 250;       // ms: after a load has ended without a new page
  const WINDOWS = Services.appinfo.OS === 'WINNT';
  const MOST_WAIT = 300;     // ms: for an answer to wait until the exact picture is in
  const FRESH = 700;         // ms: a picture this new doesn't need taking again

  // The page area has a solid colour of its own, which would hide the picture. Loaded as a user sheet,
  // because rules in userChrome.css beat anything set on the element itself.
  const SHEET = 'data:text/css,' + encodeURIComponent(
    ':root:root:root #tabbrowser-tabpanels#tabbrowser-tabpanels browser[uc-page-hold] { background: transparent !important; }');
  window.windowUtils.loadSheetUsingURIString(SHEET, window.windowUtils.USER_SHEET);

  // browser → { page: the page it's a picture of, canvas, taken: when, timer, image: the page as it drew
  //             itself again, without anything on top of it, area: its size, videos: see videosIn,
  //             hasVideo: in the exact picture, coming: until that's in (or can't be had),
  //             requested: a load has begun, gone: true once that page has been swapped out }
  const pictures = new Map();
  const pinches = new WeakMap(); // page → the part of it on screen, while it's pinch zoomed
  const answers = new Map();     // question → what to do with the page's answer about its videos
  let lastId = 0;
  const withVideo = new WeakSet(); // pages that have had a video in them, on screen or not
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
    p.image?.close();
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
    const [x, y, right, bottom] = [r.x, r.y, r.right, r.bottom].map(v => Math.round(v * dpr));
    return { x, y, width: right - x, height: bottom - y }; // (rounding the size itself can end up outside the window)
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

  // Frames from another site run in a process of their own, so the page can't tell if there's a video in them
  const hasOtherFrames = page => page.browsingContext.getAllBrowsingContextsInSubtree()
    .some(({ currentWindowGlobal: other }) => other && other.osPid !== page.osPid);

  // Where the videos and the frames from other sites on screen are, in the picture: { videos, frames }.
  // null: the page is too busy to say
  function videosIn(browser) {
    const id = ++lastId;
    return new Promise(resolve => {
      answers.set(id, resolve);
      setTimeout(resolve, 1000, null);
      browser.messageManager.sendAsyncMessage('PageHold:Videos?', id);
    }).finally(() => answers.delete(id));
  }

  // Is there a video on screen? Only pages that have one get asked, so the others don't have to wait
  async function showsVideo(browser, page) {
    if (page.browsingContext.mediaController?.isPlaying) return true; // also one in a frame from another site
    return withVideo.has(page) && (await videosIn(browser))?.videos.length !== 0;
  }

  // The page, drawn again by its own process
  async function drawAgain(browser, page) {
    const pinch = pinches.get(page), scale = scaleOf(browser);
    const image = await (pinch
      ? page.drawSnapshot(new DOMRect(pinch.x, pinch.y, pinch.width, pinch.height), scale * pinch.scale, 'transparent', { drawView: true })
      : page.drawSnapshot(null, scale, 'transparent'));
    // Pictures of Firefox's own pages come back bigger, with empty space to the right and below
    const area = areaOf(browser), canvas = newCanvas(area);
    canvas.getContext('bitmaprenderer').transferFromImageBitmap(await createImageBitmap(image, 0, 0, area.width, area.height));
    return { canvas, image, area };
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

  // ── The real picture ────────────────────────────────────────────────────
  // Windows can copy a window as it's showing it, video and all, without Firefox doing anything for it.
  // That takes a moment, so a thread of its own does it. It starts while the page is still drawing itself
  // again, because until the copy is in, leaving the page shows the redrawn one. Then the thread makes
  // sure the copy looks like that: one that came out blank, or still has the address bar's list on it, is
  // no use.
  let thread = null;
  function startThread() {
    thread = { worker: new ChromeWorker(SELF), asked: new Map(), last: 0, failed: false };
    thread.worker.onmessage = ({ data: { id, answer } }) => {
      thread.asked.get(id)(answer);
      thread.asked.delete(id);
    };
    thread.worker.onerror = e => { // it can't be done here, so the pictures stay as they are
      e.preventDefault();
      thread.failed = true;
      for (const answer of thread.asked.values()) answer(null);
    };
  }

  function askThread(question, give = []) {
    if (thread.failed) return null;
    return new Promise(resolve => {
      const id = ++thread.last;
      thread.asked.set(id, resolve);
      thread.worker.postMessage({ id, ...question }, give);
    });
  }

  const around = (a, b) => {
    if (!a || !b) return a ?? b;
    const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
    return { x, y, width: Math.max(a.x + a.width, b.x + b.width) - x, height: Math.max(a.y + a.height, b.y + b.height) - y };
  };

  // The address bar's list would be in the copy, and comparing doesn't always show that: it can lie on a video,
  // or be as dark as the page. So this keeps track of when it's off the screen: Firefox says what it has drawn.
  let listSeen = -Infinity, listGone = Promise.resolve(), listIsGone = () => {}; // listSeen: when it was last open
  new MutationObserver(changes => {
    const list = changes.findLast(({ target }) => target.localName === 'moz-urlbar')?.target;
    if (!list) return;
    if (list.hasAttribute('open')) {
      if (listSeen !== Infinity) listGone = new Promise(resolve => { listIsGone = resolve; });
      listSeen = Infinity;
      return;
    }
    listSeen = performance.now();
    const { lastTransactionId: before } = window.windowUtils, gone = listIsGone;
    const onPaint = e => {
      if (e.target !== window || e.transactionId <= before) return;
      window.removeEventListener('MozAfterPaint', onPaint);
      gone();
    };
    window.addEventListener('MozAfterPaint', onPaint);
  }).observe(document.getElementById('navigator-toolbox'), { subtree: true, attributeFilter: ['open'] });

  // → the copy's number (0: it failed), the area it's of, and where the corner's text was while it was taken
  async function copyWindow(browser) {
    if (!thread) startThread();
    const handle = window.docShell.treeOwner.QueryInterface(Ci.nsIInterfaceRequestor).getInterface(Ci.nsIBaseWindow).nativeHandle;
    let label = labelIn(browser);
    await listGone;
    label = around(label, labelIn(browser));
    const area = areaOf(browser), copy = await askThread({ handle, area });
    return { copy, area, label: around(label, labelIn(browser)) };
  }

  async function realPicture(browser, page, p, copying) {
    const { canvas, image, area: { width, height } } = p; // (the redrawn picture itself can be a pixel bigger)
    const over = () => p.canvas !== canvas || p.gone || visiblePage(browser) !== page;
    for (let tries = 0; tries < 2; tries++) { // if it isn't right the second time, the page itself is changing
      const { copy, area, label } = await (tries ? copyWindow(browser) : copying);
      const { videos, frames } = await p.videos ?? { videos: [], frames: [] };
      if (over() || thread.failed || area.width !== width || area.height !== height) return;
      const like = await createImageBitmap(image, 0, 0, width, height);
      const real = await askThread({ copy, like, moving: [...videos, ...frames], label }, [like]);
      if (over()) return real?.close();
      if (real) {
        canvas.getContext('bitmaprenderer').transferFromImageBitmap(real);
        place(canvas);
        p.hasVideo = videos.length > 0 || !!page.browsingContext.mediaController?.isPlaying;
        return;
      }
      await new Promise(resolve => setTimeout(resolve, 30));
    }
  }

  // Runs in the thread
  function runThread() {
    let last = null, count = 0, timer = 0; // last: the latest copy, until it's been checked
    const { voidptr_t: PTR, int32_t: INT, uint32_t: UINT, size_t: SIZE, void_t: NOTHING } = ctypes;
    const use = (file, list) => {
      const lib = ctypes.open(file);
      return Object.fromEntries(Object.entries(list).map(([name, types]) => [name, lib.declare(name, ctypes.winapi_abi, ...types)]));
    };
    const { GetDC, ReleaseDC, GetClientRect, PrintWindow } = use('user32.dll', {
      GetDC: [PTR, PTR], ReleaseDC: [INT, PTR, PTR], GetClientRect: [INT, PTR, PTR], PrintWindow: [INT, PTR, PTR, UINT],
    });
    const { CreateCompatibleDC, DeleteDC, SelectObject, DeleteObject, CreateDIBSection, BitBlt, GdiFlush } = use('gdi32.dll', {
      CreateCompatibleDC: [PTR, PTR], DeleteDC: [INT, PTR], SelectObject: [PTR, PTR, PTR], DeleteObject: [INT, PTR],
      CreateDIBSection: [PTR, PTR, PTR, UINT, PTR.ptr, PTR, UINT], BitBlt: [INT, PTR, INT, INT, INT, INT, PTR, INT, INT, UINT], GdiFlush: [INT],
    });
    const { RtlMoveMemory } = use('kernel32.dll', { RtlMoveMemory: [NOTHING, PTR, PTR, SIZE] });
    const { DwmFlush } = use('dwmapi.dll', { DwmFlush: [INT] });
    const SRCCOPY = 0x00CC0020, CLIENT_ONLY = 1, FULL_CONTENT = 2; // the last one is what includes videos

    // An image in memory to draw on, with the colours in the order Windows has them: it ignores any other
    function newImage(dc, width, height) {
      const head = new DataView(new ArrayBuffer(40)); // a BITMAPINFOHEADER
      head.setUint32(0, 40, true);
      head.setInt32(4, width, true);
      head.setInt32(8, -height, true); // from top to bottom
      head.setUint16(12, 1, true);
      head.setUint16(14, 32, true);
      const bits = PTR(0), bitmap = CreateDIBSection(dc, new Uint8Array(head.buffer), 0, bits.address(), null, 0);
      if (bitmap.isNull()) throw new Error('no memory');
      const own = CreateCompatibleDC(dc), old = SelectObject(own, bitmap);
      return { dc: own, bits, free() { SelectObject(own, old); DeleteObject(bitmap); DeleteDC(own); } };
    }

    function copy(handle, { x, y, width, height }) {
      const hwnd = PTR(ctypes.UInt64(handle)), rect = new Int32Array(4);
      if (!GetClientRect(hwnd, rect) || rect[2] < x + width || rect[3] < y + height) return null;
      const screen = GetDC(null), images = [];
      try {
        const all = newImage(screen, rect[2], rect[3]);
        images.push(all);
        const part = newImage(screen, width, height);
        images.push(part);
        DwmFlush(); // what Firefox drew last is on screen after this
        if (!PrintWindow(hwnd, all.dc, CLIENT_ONLY | FULL_CONTENT)) return null;
        BitBlt(part.dc, 0, 0, width, height, all.dc, x, y, SRCCOPY);
        GdiFlush();
        const pixels = new Uint8ClampedArray(width * height * 4);
        RtlMoveMemory(pixels, part.bits, pixels.length);
        // A canvas has red and blue the other way around, and Windows leaves it see-through
        const a = new Uint32Array(pixels.buffer);
        for (let i = 0; i < a.length; i++) {
          const v = a[i];
          a[i] = 0xff000000 | (v & 0xff) << 16 | v & 0xff00 | v >> 16 & 0xff;
        }
        return { number: ++count, pixels, width, height };
      } finally {
        for (const image of images) image.free();
        ReleaseDC(null, screen);
      }
    }

    // Is this the page? It's compared in blocks, so text and edges that are drawn a little differently
    // don't matter. What's moving (videos, and maybe frames) has moved on since, but it can't be missing.
    function looksLike(a, b, width, height, moving) {
      const SIZE = 32, STEP = 4, across = Math.ceil(width / SIZE), total = across * Math.ceil(height / SIZE);
      const red = new Int32Array(total), green = new Int32Array(total), blue = new Int32Array(total);
      const isMoving = (x, y) => moving.some(([l, t, r, b]) => x >= l && x < r && y >= t && y < b);
      const one = { a: new Map(), b: new Map() }, count = (map, v) => map.set(v, (map.get(v) ?? 0) + 1);
      let inside = 0, outside = 0;
      for (let y = 0; y < height; y += STEP) {
        for (let x = 0; x < width; x += STEP) {
          const i = y * width + x, p = a[i], q = b[i];
          if (moving.length && isMoving(x, y)) {
            inside++;
            count(one.a, p);
            count(one.b, q);
          } else {
            outside++;
            const block = (y >> 5) * across + (x >> 5);
            red[block] += (p & 255) - (q & 255);
            green[block] += (p >> 8 & 255) - (q >> 8 & 255);
            blue[block] += (p >> 16 & 255) - (q >> 16 & 255);
          }
        }
      }
      const most = map => Math.max(0, ...map.values()) / inside;
      if (inside && most(one.a) > 0.95 && most(one.b) < 0.9) return false; // all one colour where a video should be
      const samples = (SIZE / STEP) ** 2, off = sum => Math.abs(sum) > samples * 24;
      const wrong = red.filter((sum, i) => off(sum) || off(green[i]) || off(blue[i])).length;
      return wrong * samples <= outside * 0.04;
    }

    // like: the page as it drew itself again → an image of the copy, or null if that's not what it shows
    async function check({ pixels, width, height }, { like, moving, label }) {
      const ctx = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true });
      ctx.drawImage(like, 0, 0);
      const a = new Uint32Array(pixels.buffer), b = new Uint32Array(ctx.getImageData(0, 0, width, height).data.buffer);
      // The link's address, or "Waiting for...", isn't part of the page
      if (label) {
        const left = Math.max(0, label.x), right = Math.min(width, label.x + label.width);
        const bottom = Math.min(height, label.y + label.height);
        for (let y = Math.max(0, label.y); y < bottom; y++) a.set(b.subarray(y * width + left, y * width + right), y * width + left);
      }
      return looksLike(a, b, width, height, moving) ? createImageBitmap(new ImageData(pixels, width, height)) : null;
    }

    onmessage = async ({ data: { id, ...question } }) => {
      let answer = null;
      try {
        if (question.handle) {
          last = copy(question.handle, question.area);
          answer = last?.number ?? 0;
          clearTimeout(timer);
          timer = setTimeout(() => { last = null; }, 2000); // in case nobody asks for it any more
        } else if (question.copy && question.copy === last?.number) {
          const copied = last;
          last = null;
          answer = await check(copied, question);
        }
      } catch (e) {}
      question.like?.close();
      postMessage({ id, answer }, answer instanceof ImageBitmap ? [answer] : []);
    };
  }

  // Until this is done, there's an exact picture on its way
  function expect(p, work) {
    const coming = p.coming = work.catch(() => {}).then(() => { if (p.coming === coming) p.coming = null; });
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
    let canvas = null, image = null, area = null;
    // (Firefox copying the screen would disturb a video in a frame)
    if (copy && !(WINDOWS && hasOtherFrames(page))) try { canvas = copyScreen(browser); } catch (e) {}
    p.copied = !!canvas;
    const label = canvas && labelIn(browser);
    if (label) eraseLabel(browser, page, canvas, label).catch(() => {});
    const videos = !canvas && WINDOWS && (hasHadVideo(page) || hasOtherFrames(page)) ? videosIn(browser) : null;
    const copying = !canvas && WINDOWS ? copyWindow(browser) : null;
    copying?.catch(() => {}); // realPicture finds out
    const { promise, resolve: arrived } = Promise.withResolvers();
    if (copying) expect(p, promise);
    try {
      if (!canvas) ({ canvas, image, area } = await drawAgain(browser, page));
      if (!copying) image?.close(); // only needed for checking copies
      // Too late if the page has already gone
      if (pictures.get(browser) !== p || p.gone || pageOf(browser) !== page) {
        image?.close();
        return discard(canvas);
      }
      place(canvas);
      discard(p.canvas);
      p.image?.close();
      Object.assign(p, { canvas, image, area, videos });
      show(browser, p);
      if (copying) await realPicture(browser, page, p, copying);
    } finally {
      arrived();
    }
  }

  // The size is fixed, and the margins cancel it out, so the picture neither stretches nor pushes
  // anything if the page area changes size
  function place(canvas) {
    const width = canvas.width / window.devicePixelRatio, height = canvas.height / window.devicePixelRatio;
    canvas.style.cssText = `grid-area: 1 / 1; place-self: start; width: ${width}px; height: ${height}px; margin: 0 -${width}px -${height}px 0; pointer-events: none;`;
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
  // address bar (so not if its list has been open since): that may still be on screen.
  function takeOnSite(browser, page) {
    const press = pressed.get(browser);
    pressed.delete(browser);
    if (press?.page !== page || performance.now() - press.at > AFTER_PRESS || press.at < listSeen) {
      takePicture(browser, page).catch(() => {});
      return;
    }
    setTimeout(() => {
      if (visiblePage(browser) !== page) return;
      takePicture(browser, page, { copy: true }).catch(() => {});
      pictures.get(browser).requested = true;
      removeIn(browser, LOADING);
    }, 0);
  }

  // The tab this loads a page in. null: it's something else, or a frame inside the page
  function browserOf(channel) {
    const { loadInfo } = channel.QueryInterface(Ci.nsIHttpChannel), context = loadInfo.targetBrowsingContext;
    return loadInfo.externalContentPolicyType === Ci.nsIContentPolicy.TYPE_DOCUMENT && context === context?.top ? context?.embedderElement : null;
  }

  function onRequest(channel) {
    try {
      const browser = browserOf(channel), page = visiblePage(browser);
      if (!page) return;
      if (!staysOnSite(page, channel.URI)) takePicture(browser, page).catch(() => {});
      else if (!hasHadVideo(page)) takeOnSite(browser, page);
      const p = pictures.get(browser);
      if (p?.page !== page) return;
      p.requested = true;
      removeIn(browser, LOADING);
    } catch (e) {}
  }

  // The site has answered, and the page goes in a moment. If the exact picture isn't in yet, this keeps the
  // answer back until it is. If it is, and there's a video, it's taken again first: one that's playing would
  // jump back to where it was then.
  async function onResponse(channel) {
    try {
      const browser = browserOf(channel), p = pictures.get(browser), page = p?.page;
      if (!p || p.gone || page !== pageOf(browser)) return;
      if (!p.coming && p.hasVideo) {
        p.taken = performance.now();
        expect(p, realPicture(browser, page, p, copyWindow(browser)));
      }
      const left = MOST_WAIT - (performance.now() - p.taken);
      if (!p.coming || left <= 0) return;
      channel.suspend();
      try {
        await Promise.race([p.coming, new Promise(resolve => setTimeout(resolve, left))]);
      } finally {
        channel.resume();
      }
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
    addMessageListener('PageHold:Videos?', ({ data: id }) => {
      const { x, y, scale } = view() ?? { x: 0, y: 0, scale: 1 }, { devicePixelRatio: dpr, innerWidth, innerHeight } = content;
      const boxOf = el => {
        let { left, top, width, height } = el.getBoundingClientRect(), doc = el.ownerDocument;
        for (let frame; (frame = doc.defaultView?.frameElement); doc = frame.ownerDocument) { // the frames it's in
          const r = frame.getBoundingClientRect();
          left += r.left + frame.clientLeft;
          top += r.top + frame.clientTop;
        }
        if (doc !== content.document) return []; // in the page before this one
        const box = [left - x, top - y, left - x + width, top - y + height].map(v => v * scale * dpr);
        return width && height && box[2] > 0 && box[3] > 0 && box[0] < innerWidth * dpr && box[1] < innerHeight * dpr ? [box] : [];
      };
      const shown = videos.map(ref => ref.get()).filter(video => video?.isConnected && video.readyState >= 2); // the others are still empty
      const others = docShell.browsingContext.getAllBrowsingContextsInSubtree().filter(c => !c.docShell && c.embedderElement);
      sendAsyncMessage('PageHold:Videos', { id, found: { videos: shown.flatMap(boxOf), frames: others.flatMap(c => boxOf(c.embedderElement)) } });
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

  // Nothing came after all: a download, say, or the load was stopped
  function onStop(browser) {
    const p = pictures.get(browser);
    if (!p || p.gone || !p.requested) return;
    setTimeout(() => {
      if (pictures.get(browser) === p && !p.gone && p.page === pageOf(browser) && !browser.webProgress?.isLoadingDocument) remove(browser);
    }, STOPPED);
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
  const PROGRESS = {
    onStateChange(browser, { isTopLevel }, request, flags) {
      if (isTopLevel && flags & Ci.nsIWebProgressListener.STATE_STOP && flags & Ci.nsIWebProgressListener.STATE_IS_NETWORK) onStop(browser);
    },
  };
  gBrowser.addTabsProgressListener(PROGRESS);
  Services.obs.addObserver(onRequest, 'http-on-modify-request');
  const ANSWERS = WINDOWS ? ['http-on-examine-response', 'http-on-examine-cached-response', 'http-on-examine-merged-response'] : [];
  for (const topic of ANSWERS) Services.obs.addObserver(onResponse, topic);
  window.messageManager.addMessageListener('PageHold:Press', ({ target, data }) => takeEarly(target, data).catch(() => {}));
  window.messageManager.addMessageListener('PageHold:Moved', onMoved);
  window.messageManager.addMessageListener('PageHold:Drawn', onDrawn);
  window.messageManager.addMessageListener('PageHold:HasVideo', onHasVideo);
  window.messageManager.addMessageListener('PageHold:Videos', ({ data }) => answers.get(data.id)?.(data.found));
  window.messageManager.loadFrameScript(PAGE_SCRIPT, true);
  if (WINDOWS) requestIdleCallback(() => { if (!thread) startThread(); });
  window.addEventListener('unload', () => {
    gBrowser.removeTabsProgressListener(PROGRESS);
    Services.obs.removeObserver(onRequest, 'http-on-modify-request');
    for (const topic of ANSWERS) Services.obs.removeObserver(onResponse, topic);
    window.messageManager.removeDelayedFrameScript(PAGE_SCRIPT);
  }, { once: true });
})();

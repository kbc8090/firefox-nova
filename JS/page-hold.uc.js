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
// video changes size and colour. Firefox copying the screen does that. So does adding a normal canvas: it
// gives those a layer of their own, which moves the page up a few, and it then takes the video for a
// new one. A canvas that only shows a finished image ("bitmaprenderer") goes in as a plain picture and
// leaves the layers alone.
//
// On Windows, a page with a video gets an exact picture anyway. Windows itself can copy the window
// without Firefox noticing, so that replaces the redrawn one as soon as it's there. See realPicture.
//
// Links that open in a new tab are left alone too.

(function () {
  'use strict';

  if (typeof window === 'undefined') return copyWindows(); // in the thread, see realPicture

  const SELF = Components.stack.filename.split(' -> ').pop().replace(/\?.*/, '');

  const AFTER_PRESS = 3000;  // ms: a press on a link that never led to a load
  const LOADING = 30000;     // ms: longest wait for a site to answer, then for its page to draw
  const DRAWN = 100;         // ms: after the new page has drawn, to be sure it's on screen
  const WINDOWS = Services.appinfo.OS === 'WINNT';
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
  const real = new WeakSet();    // pictures that are an exact copy of the screen by now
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

  // Images can come out up to a pixel larger or smaller when the page draws itself again, and what's on
  // top of them up to a pixel off. It happens inside anything with a transform (YouTube's thumbnails,
  // say) that isn't on a whole pixel: drawing again moves it to one first. Videos on Windows can be a
  // pixel larger on screen than they should be. The page works out where all of those are.
  function misdrawnIn(browser) {
    const id = ++lastId;
    return new Promise(resolve => {
      answers.set(id, resolve);
      browser.messageManager.sendAsyncMessage('PageHold:Misdrawn?', id);
      setTimeout(resolve, 1000);
    }).finally(() => answers.delete(id));
  }

  // The starting point of a drawing is a whole pixel of the page. But drawn a tiny bit larger or smaller,
  // everything ends up a little further along the further away it is from there. So this finds a size and
  // a starting point that put the image at the same fraction of a pixel as it is on screen. Then
  // Firefox rounds it, and what's on top of it, the way it did there.
  function howToDraw({ from, to, seen, drawn, alone, ...rest }, scale) {
    let best = null;
    // → [where to start, in the page's pixels, where the image then begins, how far away that is]
    const start = (a, b, A, B, first, by) => {
      const size = Math.round(B) - Math.round(A);
      let want = A - Math.floor(A);
      if (Math.abs(want - 0.5) < 0.06) want = want < 0.5 ? 0.44 : 0.56; // not where it could round either way
      for (let i = 2; i < 520; i++) {
        const at = Math.floor(first / scale) - i, near = (a - at * scale) * by;
        const far = (b - at * scale) * by, part = near - Math.floor(near), off = Math.abs(part - want);
        // With nothing else in there, only the size has to be right
        if (alone ? Math.abs(part - 0.5) < 0.03 || Math.abs(far - Math.floor(far) - 0.5) < 0.03 : Math.min(off, 1 - off) > 0.04) continue;
        if (Math.round(far) - Math.round(near) === size) return [at, Math.round(near), i];
      }
    };
    for (const by of [1, 1.001, 0.999, 1.002, 0.998, 1.003, 0.997]) {
      const x = start(from[0], from[2], to[0], to[2], Math.min(seen[0], drawn[0]), by);
      const y = x && start(from[1], from[3], to[1], to[3], Math.min(seen[1], drawn[1]), by);
      if (!y) continue;
      const cost = x[2] + y[2] + Math.abs(by - 1) * 1e5; // less to draw, and as close to the real size as possible
      if (best?.cost <= cost) continue;
      const size = [Math.ceil(seen[2] / scale) - x[0] + 3, Math.ceil(seen[3] / scale) - y[0] + 3];
      best = { ...rest, cost, seen, drawn, by, area: [x[0], y[0], ...size], left: Math.round(to[0]) - x[1], top: Math.round(to[1]) - y[1] };
    }
    // Better only the image than nothing
    return best ?? (alone ? null : howToDraw({ from, to, seen, drawn, alone: true, ...rest }, scale));
  }

  // Windows only shows videos in even sizes: Firefox adds a pixel to the odd ones. Like Windows, this takes
  // the video in its own size and scales it once, so it stays sharp
  function howToDrawVideo({ from, to, own, ...rest }, scale) {
    const [l, t, r, b] = from.map(Math.round), [L, T] = to.map(Math.round);
    const w = r - l, h = b - t, W = w + (WINDOWS ? w % 2 : 0), H = h + (WINDOWS ? h % 2 : 0);
    // And it scales from the corner of each pixel, not its middle: the video ends up a bit to the right and down
    const moved = (size, shown) => (WINDOWS ? (size / shown - 1) / 2 / size : 0);
    const right = moved(own[0], W), down = moved(own[1], H);
    if (W === w && H === h && L === l && T === t && Math.abs(right * W) < 0.03 && Math.abs(down * H) < 0.03) return null;
    const by = own[0] > w ? Math.min(own[0] / w, 2) : 2;
    // Starting where the video lands on a whole pixel, or it gets blurry
    const start = first => {
      const off = at => { const v = (first - at * scale) * by; return Math.abs(v - Math.round(v)); };
      const near = Math.floor(first / scale) - 2;
      return Array.from({ length: 40 }, (_, i) => near - i).reduce((a, b) => (off(b) < off(a) - 0.02 ? b : a));
    };
    const x = start(l), y = start(t);
    return {
      ...rest, by, area: [x, y, Math.ceil(r / scale) - x + 2, Math.ceil(b / scale) - y + 2],
      part: [(l - x * scale - right * w) * by, (t - y * scale - down * h) * by, w * by, h * by, L, T, W, H],
    };
  }

  // Puts all of that in the picture
  function mend(image, { width, height }, mends) {
    const canvas = new OffscreenCanvas(width, height), ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(image, 0, 0);
    for (const { seen: [L, T, R, B], drawn: [l, t, r, b], left, top, part, image: drawing, frame, others } of mends) {
      ctx.save();
      ctx.beginPath();
      if (frame) {
        // What cuts it off is right already, so its edge and round corners stay
        const [x, y, x2, y2] = [L + (l <= L), T + (t <= T), R - (r >= R), B - (b >= B)];
        ctx.roundRect(x, y, x2 - x, y2 - y, frame.map(v => Math.max(0, v - 1)));
      } else {
        // Where the image was too large, what's next to it moves up
        if (b > B) ctx.drawImage(image, l, b, r - l, b - B, l, B, r - l, b - B);
        if (t < T) ctx.drawImage(image, l, t - (T - t), r - l, T - t, l, t, r - l, T - t);
        if (r > R) ctx.drawImage(image, r, t, r - R, b - t, R, t, r - R, b - t);
        if (l < L) ctx.drawImage(image, l - (L - l), t, L - l, b - t, l, t, L - l, b - t);
        ctx.rect(L - 1, T - 1, R - L + 2, B - T + 2); // a pixel more, for soft edges
      }
      ctx.clip();
      if (part) ctx.drawImage(drawing, ...part);
      else ctx.drawImage(drawing, left, top);
      ctx.restore();
      drawing.close();
      // Tags and labels on top of it that aren't in a layer
      for (const [x, y, w, h, X, Y] of others) ctx.drawImage(image, x, y, w, h, X, Y, w, h);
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
    const plain = WINDOWS && hasHadVideo(page) ? createImageBitmap(image, 0, 0, area.width, area.height) : null;
    mendImages(browser, page, scale, image, misdrawn)
      .then(mended => { if (mended && page.isCurrentGlobal && !real.has(canvas)) shown.transferFromImageBitmap(mended); })
      .catch(() => {}) // the page has gone
      .finally(() => image.close());
    return { canvas, plain, videos: Promise.resolve(misdrawn).then(found => found?.videos ?? []) };
  }

  async function mendImages(browser, page, scale, image, asked) {
    const misdrawn = await asked;
    if (!misdrawn) return null;
    const { videos, images } = misdrawn;
    const mends = [...videos.map(one => howToDrawVideo(one, scale)), ...images.map(one => howToDraw(one, scale))].filter(Boolean);
    if (!mends.length) return null;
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

  // ── The real picture ────────────────────────────────────────────────────
  // Windows can copy a window as it's showing it, video and all, without Firefox doing anything for it.
  // That takes a moment, so a thread of its own does it, and then makes sure it looks like the page: one
  // that came out blank, or still has the address bar's list on it, is no use.
  let thread = null;
  function startThread() {
    thread = { worker: new ChromeWorker(SELF), asked: new Map(), last: 0 };
    thread.worker.onmessage = ({ data: { id, copy } }) => {
      thread.asked.get(id)?.(copy);
      thread.asked.delete(id);
    };
    thread.worker.onerror = e => { // no pictures like this then
      e.preventDefault();
      for (const answer of thread.asked.values()) answer(null);
      thread.asked = { set: (id, answer) => answer(null) };
    };
  }

  function askThread(question, give) {
    if (!thread) startThread();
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

  // plain: the page as it drew itself again, without anything on top of it
  async function realPicture(browser, page, p, { canvas, plain, videos }) {
    const gone = () => p.canvas !== canvas || p.gone || visiblePage(browser) !== page;
    const handle = window.docShell.treeOwner.QueryInterface(Ci.nsIInterfaceRequestor).getInterface(Ci.nsIBaseWindow).nativeHandle;
    let label = null;
    for (let tries = 0; tries < 8; tries++) {
      // The address bar's list has to be off the screen first
      for (let i = 0; i < 2; i++) await new Promise(requestAnimationFrame);
      if (gone()) break;
      label = around(label, labelIn(browser));
      const like = await createImageBitmap(await plain);
      const copy = await askThread({ handle, area: areaOf(browser), like, videos: await videos, label }, [like]);
      if (gone()) { copy?.close(); break; }
      const now = around(label, labelIn(browser));
      if (copy && JSON.stringify(now) === JSON.stringify(label)) {
        canvas.getContext('bitmaprenderer').transferFromImageBitmap(copy);
        real.add(canvas);
        break;
      }
      copy?.close();
      label = now; // it got wider in the meantime
      await new Promise(resolve => setTimeout(resolve, 30));
    }
    (await plain).close();
  }

  // Runs in the thread
  function copyWindows() {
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

    function copyWindow(handle, { x, y, width, height }) {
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
        return pixels;
      } finally {
        for (const image of images) image.free();
        ReleaseDC(null, screen);
      }
    }

    // Is this the page? It's compared in blocks, so text and edges that are drawn a little differently
    // don't matter. Videos have moved on since, but they can't be missing.
    function looksLike(a, b, width, height, videos) {
      const SIZE = 32, across = Math.ceil(width / SIZE), total = across * Math.ceil(height / SIZE);
      const red = new Int32Array(total), green = new Int32Array(total), blue = new Int32Array(total);
      const inVideo = (x, y) => videos.some(({ seen: [l, t, r, b] }) => x >= l && x < r && y >= t && y < b);
      const one = { a: new Map(), b: new Map() }, count = (map, v) => map.set(v, (map.get(v) ?? 0) + 1);
      let inside = 0, outside = 0;
      for (let y = 0; y < height; y += 2) {
        for (let x = 0; x < width; x += 2) {
          const i = y * width + x, p = a[i], q = b[i];
          if (videos.length && inVideo(x, y)) {
            if (!(x & 7) && !(y & 7)) { inside++; count(one.a, p); count(one.b, q); }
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
      if (inside && most(one.a) > 0.95 && most(one.b) < 0.9) return false; // all one colour where the video should be
      const off = sum => Math.abs(sum) > SIZE * SIZE / 4 * 24;
      const wrong = red.filter((sum, i) => off(sum) || off(green[i]) || off(blue[i])).length;
      return wrong * SIZE * SIZE / 4 <= outside * 0.04;
    }

    onmessage = async ({ data: { id, handle, area, like, videos, label } }) => {
      let copy = null;
      try {
        const { width, height } = area, pixels = copyWindow(handle, area);
        if (pixels) {
          const ctx = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true });
          ctx.drawImage(like, 0, 0);
          const a = new Uint32Array(pixels.buffer), b = new Uint32Array(ctx.getImageData(0, 0, width, height).data.buffer);
          // A canvas has red and blue the other way around, and Windows leaves it see-through
          for (let i = 0; i < a.length; i++) {
            const v = a[i];
            a[i] = 0xff000000 | (v & 0xff) << 16 | v & 0xff00 | v >> 16 & 0xff;
          }
          // The link's address, or "Waiting for...", isn't part of the page
          if (label) {
            const right = Math.min(width, label.x + label.width), bottom = Math.min(height, label.y + label.height);
            for (let y = Math.max(0, label.y); y < bottom; y++) {
              const row = y * width;
              a.set(b.subarray(row + Math.max(0, label.x), row + right), row + Math.max(0, label.x));
            }
          }
          if (looksLike(a, b, width, height, videos)) copy = await createImageBitmap(new ImageData(pixels, width, height));
        }
      } catch (e) {}
      like.close();
      postMessage({ id, copy }, copy ? [copy] : []);
    };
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
    const redrawn = canvas ? null : await drawAgain(browser, page);
    canvas ??= redrawn.canvas;
    // Too late if the page has already gone
    if (pictures.get(browser) !== p || p.gone || pageOf(browser) !== page) { redrawn?.plain?.then(image => image.close()); return discard(canvas); }
    // The size is fixed, and the margins cancel it out, so the picture neither stretches nor pushes
    // anything if the page area changes size
    const width = canvas.width / window.devicePixelRatio, height = canvas.height / window.devicePixelRatio;
    canvas.style.cssText = `grid-area: 1 / 1; place-self: start; width: ${width}px; height: ${height}px; margin: 0 -${width}px -${height}px 0; pointer-events: none;`;
    discard(p.canvas);
    p.canvas = canvas;
    show(browser, p);
    if (redrawn?.plain) realPicture(browser, page, p, redrawn).catch(() => {});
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
      const { document: doc, innerWidth, innerHeight } = content, images = [], known = new Map();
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
          // Whatever cuts it off closest, and whether drawing again puts that in the right place
          a.frame = { exact: drawn.every((v, i) => Math.abs(v - seen[i]) < 0.02), layer: a.layer, el, style };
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

      // Where the whole image or video is: it can be larger or smaller than its box
      const wholeOf = (el, r, natural) => {
        const { objectFit, objectPosition } = content.getComputedStyle(el);
        let { left, top, width, height } = r;
        if (!natural.width || !natural.height) return null;
        if (objectFit !== 'fill') {
          const at = objectPosition.split(' ').map(v => v.endsWith('%') ? parseFloat(v) / 100 : NaN);
          if (!/^(cover|contain)$/.test(objectFit) || at.some(isNaN)) return null;
          const by = Math[objectFit === 'cover' ? 'max' : 'min'](width / natural.width, height / natural.height);
          left += (width - natural.width * by) * at[0];
          top += (height - natural.height * by) * at[1];
          width = natural.width * by;
          height = natural.height * by;
        }
        return [left, top, left + width, top + height].map(px);
      };
      const view = [0, 0, innerWidth, innerHeight].map(px);
      const look = (el, natural) => {
        const r = el.getBoundingClientRect();
        if (r.width < 8 || r.height < 8 || r.right <= 0 || r.bottom <= 0 || r.left >= innerWidth || r.top >= innerHeight) return null;
        const a = about(el), whole = !a.odd && wholeOf(el, r, natural);
        if (!whole) return null;
        const box = inside(edges(r), whole);
        const seen = inside(inside(shift(box, a.scrolled), a.seen ?? view), view).map(Math.round);
        if (seen[2] <= seen[0] || seen[3] <= seen[1]) return null;
        const drawn = inside(inside(shift(box, a), a.drawn ?? view), view).map(Math.round);
        return { r, a, seen, drawn, from: shift(whole, a), to: shift(whole, a.scrolled) };
      };

      // What's on top of an image but not in a layer, so it isn't off: [where it is when drawn again, and on screen]
      const othersOn = (img, r) => {
        let card = img;
        for (let up = img; (up = up.flattenedTreeParentNode)?.localName; card = up) {
          const box = up.getBoundingClientRect();
          if (box.width > r.width + 6 || box.height > r.height + 6) break;
        }
        const others = [];
        for (const el of [...card.querySelectorAll('*')].slice(0, 80)) {
          if (el === img || el.contains(img)) continue;
          const box = el.getBoundingClientRect(), style = content.getComputedStyle(el);
          if (!box.width || !box.height || box.width * box.height > r.width * r.height * 0.6) continue;
          const paints = style.backgroundColor !== 'rgba(0, 0, 0, 0)' || style.backgroundImage !== 'none' || el.localName === 'svg'
            || [...el.childNodes].some(node => node.nodeType === 3 && node.data.trim());
          if (!paints || style.visibility !== 'visible' || style.opacity === '0') continue;
          const a = about(el);
          if (a.odd || a.layer) continue;
          const [x, y, x2, y2] = shift(edges(box), a).map(Math.round), [X, Y] = shift(edges(box), a.scrolled).map(Math.round);
          others.push([x, y, x2 - x, y2 - y, X, Y]);
        }
        return others;
      };

      // The controls, texts and so on that show on top of a video. Only the video itself is larger
      const controlsOn = (video, r) => {
        let player = video;
        for (let up = video; (up = up.flattenedTreeParentNode)?.localName; player = up) {
          const box = up.getBoundingClientRect();
          if (box.width > r.width + 6 || box.height > r.height + 6) break;
        }
        const controls = [];
        for (const el of player.querySelectorAll('*')) {
          if (controls.length === 60) break;
          const icon = el.localName === 'svg';
          if (!icon && ![...el.childNodes].some(node => node.nodeType === 3 && node.data.trim())) continue;
          const box = el.getBoundingClientRect();
          if (!box.width || !box.height || box.height > 150) continue;
          if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
          const [x, y, x2, y2] = edges(box).map(Math.round);
          controls.push([x, y, x2 - x, y2 - y, x, y]);
        }
        return controls;
      };

      const roundings = frame => frame?.exact
        ? ['TopLeft', 'TopRight', 'BottomRight', 'BottomLeft'].map(c => px(parseFloat(frame.style['border' + c + 'Radius']) || 0))
        : null;

      const shown = [];
      try {
        for (const ref of videos) {
          const video = ref.get();
          if (!video?.isConnected || video.ownerDocument !== doc || video.readyState < 2) continue;
          const v = look(video, { width: video.videoWidth, height: video.videoHeight });
          if (v) shown.push({ own: [video.videoWidth, video.videoHeight], from: v.from, to: v.to, seen: v.seen, drawn: v.drawn, frame: roundings(v.a.frame), others: controlsOn(video, v.r) });
        }
        for (const img of doc.images) {
          const v = look(img, { width: img.naturalWidth, height: img.naturalHeight });
          if (!v?.a.layer || v.from.every((n, i) => Math.abs(n - v.to[i]) < 0.02) || covered(img, v.r)) continue;
          const { a, from, to, seen, drawn } = v, { frame } = a;
          images.push({
            from, to, seen, drawn, alone: a.layer === img,
            frame: frame?.layer !== a.layer ? roundings(frame) : null,
            others: othersOn(img, v.r),
          });
          if (images.length === 40) break; // plenty
        }
      } catch (e) {}
      sendAsyncMessage('PageHold:Misdrawn', { id, found: { images, videos: shown } });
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
    if (WINDOWS && !thread) startThread();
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

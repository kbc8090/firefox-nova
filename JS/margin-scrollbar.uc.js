// ==UserScript==
// @name           Margin Scrollbar (native)
// @description    Grab or wheel-scroll the page from the frame margin, using Firefox's own scrolling
// @include        main
// ==/UserScript==
//
// This script never scrolls anything itself. When you press the mouse in the margin next to
// the page, it presses Firefox's real scrollbar at the same height. Firefox then runs its normal
// drag on the compositor thread and your real mouse movement drives it, so a busy page can't
// make it stutter. Wheel events in the margin are handed over the same way.
//
// It needs a real margin beside the page (e.g. the rounded frame CSS). With no margin it does nothing.

(function () {
  'use strict';

  // Some loaders run scripts before Firefox has created its tabs, so wait until startup is done.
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

  if (typeof window.synthesizeMouseEvent !== 'function') {
    console.error('Margin Scrollbar: this Firefox version has no window.synthesizeMouseEvent; not starting.');
    return;
  }

  const MAX_GAP   = 40;   // px: anything further from the page than this isn't "the margin"
  const RECHECK   = 250;  // ms: how often to re-ask the page about its scrollbar while hovering
  const LATE_CLICK = 600; // ms: drop a click if the page took longer than this to answer

  // ── Runs in the page's process ────────────────────────────────────────────
  // Answers "is there a scrollbar at the right edge at this height?", and lights that scrollbar up
  // while the mouse is on it or beside it. It only runs while the mouse is there.
  //
  // The scrollbar can belong to a page embedded in the page (an iframe), and Firefox runs embedded
  // sites in processes of their own. So every process gets this helper, and a message that arrives at
  // an embedded page is passed on into it. A message says which page it is for (`page`), where the
  // mouse is in it (`x`, `y`), and how far that page is from the tab's own right and top edge
  // (`right`, `top`). All of these are in device px.
  const HELPER = 'data:,' + encodeURIComponent('(' + function (processGlobal) {
    if (processGlobal.marginScrollHelper) return;   // another browser window already started it
    processGlobal.marginScrollHelper = true;
    Cu.importGlobalProperties(['InspectorUtils']);

    // The page's window, or null if it's gone or runs in another process.
    const windowOf = page => { const context = BrowsingContext.get(page); return context?.docShell ? context.window : null; };
    const px = value => parseFloat(value) || 0;

    // What is at the right edge of this page at this height: its own scrollbar, a scrolling box's, or
    // an embedded page (`inner`). Distances are in this page's CSS px.
    const find = (win, y) => {
      try {
        const utils = win.windowUtils, w = {}, h = {};
        utils.getScrollbarSize(false, w, h);
        if (w.value > 0) return { el: win.document.documentElement, inset: w.value / 2, top: 0, bottom: win.innerHeight };
        const x = win.innerWidth - 4;
        const el = utils.elementFromPoint(x, y / win.devicePixelRatio, false, false);
        if (!el) return null;
        const cs = win.getComputedStyle(el), r = el.getBoundingClientRect(), right = r.right - px(cs.borderRightWidth);
        if (el.browsingContext) {
          return { inner: el.browsingContext, right: win.innerWidth - right + px(cs.paddingRight),
                   left: r.left + el.clientLeft + px(cs.paddingLeft), top: r.top + el.clientTop + px(cs.paddingTop) };
        }
        if (el.scrollHeight > el.clientHeight) {
          const width = el.offsetWidth - el.clientWidth - px(cs.borderRightWidth) - px(cs.borderLeftWidth);
          if (width > 0 && x >= right - width && x <= right) {
            return { el, inset: win.innerWidth - right + width / 2, top: r.top, bottom: r.bottom };
          }
        }
      } catch (e) {}
      return null;
    };

    // Hand a message on to an embedded page, by way of the browser window if it's in another process.
    const passOn = msg => { if (windowOf(msg.page)) receive(msg); else sendAsyncMessage('MarginScroll:PassOn', msg); };
    const into = (msg, win, { inner, left, right, top }) => {
      const dpr = win.devicePixelRatio;
      passOn({ ...msg, embedded: true, page: inner.id, x: msg.x - left * dpr, y: msg.y - top * dpr,
               right: msg.right + right * dpr, top: msg.top + top * dpr });
    };

    const ask = msg => {
      const win = windowOf(msg.page), found = win && find(win, msg.y);
      if (found?.inner) return into(msg, win, found);
      const dpr = win?.devicePixelRatio;
      const whole = found?.el === win?.document.documentElement && !msg.embedded;   // the tab's own scrollbar
      sendAsyncMessage('MarginScroll:Answer', { id: msg.id, tab: msg.tab, bar: found ? {
        root: whole, inset: msg.right + found.inset * dpr,
        top: whole ? -Infinity : msg.top + found.top * dpr, bottom: whole ? Infinity : msg.top + found.bottom * dpr,
      } : null });
    };

    // Hover uses the inspector's "hold this element as :hover" switch on the thumb or arrow at
    // that height. No mouse events are faked, so the page sees nothing and the real mouse can't undo it.
    const kids = node => InspectorUtils.getChildrenForNode(node, true, false);
    const partsIn = node => node.localName === 'thumb' || node.localName === 'scrollbarbutton' ? [node] : kids(node).flatMap(partsIn);
    const hovers = new Map();   // page -> what is lit there, and which embedded page we passed the mouse to
    const partsOf = (hover, el) => {
      if (el !== hover.el || !hover.parts[0]?.isConnected) {
        const bar = kids(el).find(n => n.localName === 'scrollbar' && n.hasAttribute('vertical'));
        hover.el = el;
        hover.parts = bar ? partsIn(bar) : [];
      }
      return hover.parts;
    };
    const light = (hover, parts) => {
      if (parts.length === hover.lit.length && parts.every((part, i) => part === hover.lit[i])) return;
      for (const part of hover.lit) try { InspectorUtils.removePseudoClassLock(part, ':hover'); } catch (e) {}
      hover.lit = parts;
      for (const part of parts) InspectorUtils.addPseudoClassLock(part, ':hover');
    };
    // With scrollbar-arrows.uc.js each end has two buttons, one drawn and one clicked: light both.
    const end = part => part.getAttribute('sbattr')?.split('-').pop();
    const update = hover => {
      const { win, msg } = hover;
      let on = [], found = null;
      try {
        found = msg && find(win, msg.y);
        if (found?.el) {
          const dpr = win.devicePixelRatio, parts = partsOf(hover, found.el);
          const at = parts.find(part => {
            if (win.getComputedStyle(part).pointerEvents === 'none') return false;
            const r = win.windowUtils.getBoundsWithoutFlushing(part);
            return msg.x / dpr >= r.left && msg.y / dpr >= r.top && msg.y / dpr < r.bottom;
          });
          if (at) on = at.localName === 'thumb' ? [at] : parts.filter(part => end(part) === end(at));
        }
      } catch (e) {}
      light(hover, on);
      const inner = found?.inner?.id ?? null;
      if (hover.inner !== null && hover.inner !== inner) passOn({ kind: 'leave', page: hover.inner });
      hover.inner = inner;
      if (inner !== null) into(msg, win, found);
    };
    const hoverOn = msg => {
      const win = windowOf(msg.page);
      let hover = hovers.get(msg.page);
      if (hover && hover.doc !== win?.document) { hover.stop(); hover = null; }
      if (!hover) {
        if (!win || msg.kind === 'leave') return;
        const scrolled = () => { if (hover.msg) update(hover); };
        const stop = () => {
          win.removeEventListener('scroll', scrolled, true);
          win.removeEventListener('pagehide', stop, true);
          try { light(hover, []); } catch (e) {}
          if (hovers.get(msg.page) === hover) hovers.delete(msg.page);
        };
        hover = { win, doc: win.document, msg: null, el: null, parts: [], lit: [], inner: null, stop };
        hovers.set(msg.page, hover);
        win.addEventListener('scroll', scrolled, { capture: true, passive: true });
        win.addEventListener('pagehide', stop, true);
      }
      hover.msg = msg.kind === 'leave' ? null : msg;
      update(hover);
    };

    const receive = msg => msg.kind === 'ask' ? ask(msg) : hoverOn(msg);
    addMessageListener('MarginScroll:Page', ({ data }) => receive(data));
  } + ')(this)');

  const processes = Services.ppmm;
  if (!processes.getDelayedProcessScripts().some(([url]) => url === HELPER)) processes.loadProcessScript(HELPER, true);

  // Send a message to the process that runs the page it's for. False if the page is gone.
  function toPage(msg) {
    const page = BrowsingContext.get(msg.page)?.currentWindowGlobal;
    if (!page) return false;
    for (let i = 0; i < processes.childCount; i++) {
      const child = processes.getChildAt(i);
      if (page.isInProcess ? !child.isInProcess : child.isInProcess || child.osPid !== page.osPid) continue;
      child.sendAsyncMessage('MarginScroll:Page', msg);
      return true;
    }
    return false;
  }

  // ── Runs in the browser window ────────────────────────────────────────────
  let bar;              // undefined = not known yet, null = no scrollbar here, object = where it is
  let barBrowser = null;
  let askId = 0, askedAt = 0, waiting = false;
  let press = null;     // a click made before the page has answered
  let spot = null;      // where the mouse is, while it's on the scrollbar or in the margin beside it
  let held = null;      // the page we last told about that (its browsing context id)
  let faking = false;   // true while we send a mouse event of our own

  // Which margin of the selected page is this event in? Returns null when it isn't in one.
  function marginAt(e) {
    const browser = gBrowser.selectedBrowser;
    const t = e.target;
    // Margin events land on one of the page's containers, never on the page or on other UI.
    if (!browser || t === browser || !t || t.nodeType !== 1 || !t.contains(browser)) return null;
    const r = browser.getBoundingClientRect(), x = e.clientX, y = e.clientY;
    if (x < r.left - MAX_GAP || x > r.right + MAX_GAP || y < r.top || y > r.bottom + MAX_GAP) return null;
    const side = x >= r.right ? 'right' : x < r.left ? 'left' : y >= r.bottom ? 'bottom' : null;
    return side && { browser, r, side, x, y: Math.min(y, r.bottom - 1) };
  }

  function ask(m) {
    askId++; askedAt = performance.now(); waiting = true;
    const tab = m.browser.browsingContext?.id;
    const sent = toPage({ kind: 'ask', id: askId, tab, page: tab, x: 0, y: (m.y - m.r.top) * window.devicePixelRatio, right: 0, top: 0 });
    if (!sent) forget();
  }

  // Bumping askId makes any answer still on its way from the old page be ignored.
  function forget() { askId++; bar = undefined; waiting = false; press = null; }

  // The known scrollbar for this spot, or undefined when we have to ask.
  function knownBar(m) {
    if (m.browser !== barBrowser) { forget(); barBrowser = m.browser; }
    if (!bar) return bar;
    const y = (m.y - m.r.top) * window.devicePixelRatio;
    return y >= bar.top && y <= bar.bottom ? bar : undefined;
  }

  const barX = (r, b) => r.right - Math.max(2, b.inset / window.devicePixelRatio);

  // isAsyncEnabled sends the event through Firefox's async scrolling code without moving the cursor.
  function mouse(type, x, y, button = 0) {
    faking = true;
    try {
      window.synthesizeMouseEvent(type, x, y, { button, buttons: type === 'mousedown' ? 1 : 0 },
                                  { isAsyncEnabled: true, isDOMEventSynthesized: false });
    } finally { faking = false; }
  }

  // Like marginAt, but for the strip of the page that holds the scrollbar.
  function scrollbarAt(e) {
    const browser = gBrowser.selectedBrowser;
    if (!browser || (e.target !== browser && e.target?.ownerDocument === document)) return null;
    // about: pages live inside this window and report their own coordinates, so go by the screen.
    const r = browser.getBoundingClientRect(), x = e.screenX - window.mozInnerScreenX, y = e.screenY - window.mozInnerScreenY;
    return x >= r.right - MAX_GAP && x < r.right && y >= r.top && y < r.bottom ? { browser, r, side: 'right', x, y } : null;
  }

  // Tell the page where the mouse is: straight away, then at most once per frame while it moves.
  let hoverFrame = 0, hoverAgain = false;
  function hover() {
    const page = spot?.browser.browsingContext?.id ?? null;
    if (held !== null && held !== page) toPage({ kind: 'leave', page: held });
    held = page;
    if (page === null) return;
    const dpr = window.devicePixelRatio, { r, x, y } = spot;
    toPage({ kind: 'hover', page, x: (x - r.left) * dpr, y: (y - r.top) * dpr, right: 0, top: 0 });
  }
  function hoverSoon() {
    if (hoverFrame) { hoverAgain = true; return; }
    hover();
    hoverFrame = requestAnimationFrame(() => {
      hoverFrame = 0;
      if (hoverAgain) { hoverAgain = false; hoverSoon(); }
    });
  }
  function moveTo(next) {
    spot = next;
    if (spot) hoverSoon(); else hover();
  }

  function answered(msg) {
    if (msg.data.tab !== barBrowser?.browsingContext?.id || msg.data.id !== askId) return;
    waiting = false;
    bar = msg.data.bar;
    const p = press;
    press = null;
    if (!p || !bar || (p.released && performance.now() - p.time > LATE_CLICK)) return;
    const x = barX(barBrowser.getBoundingClientRect(), bar);
    mouse('mousedown', x, p.y);
    if (p.released) mouse('mouseup', x, p.y);
  }
  function passedOn(msg) {
    const page = BrowsingContext.get(msg.data.page);
    if (page && page.topChromeWindow !== window) return;   // another browser window's page
    if (!toPage(msg.data) && msg.data.id === askId && msg.data.tab === barBrowser?.browsingContext?.id) forget();
  }
  processes.addMessageListener('MarginScroll:Answer', answered);
  processes.addMessageListener('MarginScroll:PassOn', passedOn);
  window.addEventListener('unload', () => {
    processes.removeMessageListener('MarginScroll:Answer', answered);
    processes.removeMessageListener('MarginScroll:PassOn', passedOn);
  }, { once: true });

  // Works out where the mouse is now and updates the scrollbar's hover to match.
  function track(e) {
    const m = marginAt(e);
    moveTo(m ? (m.side === 'right' ? m : null) : scrollbarAt(e));
    if (!m) return;
    const known = knownBar(m);
    if (!waiting && (known === undefined || performance.now() - askedAt > RECHECK)) ask(m);
  }

  window.addEventListener('mousemove', e => {
    if (!faking && !e.buttons) track(e);
  }, { capture: true, passive: true });

  // The mouse left the window.
  window.addEventListener('mouseout', e => {
    if (!faking && !e.relatedTarget && !e.buttons && e.target.ownerDocument === document) moveTo(null);
  }, { capture: true, passive: true });

  window.addEventListener('mousedown', e => {
    if (e.button !== 0) return;
    const m = marginAt(e);
    if (!m || m.side !== 'right') return;
    const known = knownBar(m);
    e.preventDefault();
    e.stopImmediatePropagation();
    if (known) {
      mouse('mousedown', barX(m.r, known), m.y);
    } else {
      // Not known, or there was none last time we looked: check again before pressing anything.
      press = { y: m.y, time: performance.now(), released: false };
      if (!waiting) ask(m);
    }
  }, true);

  window.addEventListener('mouseup', e => {
    if (faking) {
      if (e.button === 1) e.stopImmediatePropagation();   // only meant for the wheel code, see below
      return;
    }
    if (e.button !== 0) return;
    if (press) press.released = true;
    // After a drag, look again at what the mouse is over once the page has let go of the thumb.
    const { screenX, screenY } = e, clientX = screenX - window.mozInnerScreenX, clientY = screenY - window.mozInnerScreenY;
    Services.tm.dispatchToMainThread(() => track({ target: document.elementFromPoint(clientX, clientY), clientX, clientY, screenX, screenY }));
  }, true);
  window.addEventListener('pointerup', e => { if (faking && e.button === 1) e.stopImmediatePropagation(); }, true);

  // Firefox applies the mousewheel.* speed prefs before we see an event, and will apply them again
  // to the one we send. Undo them here so the margin scrolls exactly as far as the page does.
  function rawDeltas(e) {
    const P = Services.prefs, held = ['alt', 'ctrl', 'meta', 'shift'].filter(k => e[k + 'Key']);
    const group = held.length === 1 ? 'with_' + (held[0] === 'ctrl' ? 'control' : held[0]) : 'default';
    const mult = a => P.getIntPref(`mousewheel.${group}.delta_multiplier_${a}`, 100) / 100;
    const custom = ['x', 'y', 'z'].some(a => mult(a) !== 1);
    const speedup = a => {
      if (custom) return mult(a);
      if (e.deltaMode !== e.DOM_DELTA_LINE || !P.getBoolPref('mousewheel.system_scroll_override.enabled', false)) return 1;
      return Math.max(1, P.getIntPref(`mousewheel.system_scroll_override.${a === 'x' ? 'horizontal' : 'vertical'}.factor`, 100) / 100);
    };
    const px = e.deltaMode === e.DOM_DELTA_PIXEL ? window.devicePixelRatio : 1;
    const raw = (d, a) => d ? d * px / (speedup(a) || 1) : 0;
    return [raw(e.deltaX, 'x'), raw(e.deltaY, 'y')];
  }

  window.addEventListener('wheel', e => {
    const m = marginAt(e);
    if (!m) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    const U = window.windowUtils, known = knownBar(m), { r } = m, mode = e.deltaMode;
    // Aim at the page's scrollbar if it has one, otherwise at whatever is next to the cursor.
    const x = known && (known.root || m.side === 'right') ? barX(r, known)
                                                          : Math.min(Math.max(m.x, r.left + 2), r.right - 2);
    const [dx, dy] = rawDeltas(e);
    const mods = (e.ctrlKey && U.MODIFIER_CONTROL) | (e.shiftKey && U.MODIFIER_SHIFT) |
                 (e.altKey && U.MODIFIER_ALT) | (e.metaKey && U.MODIFIER_META);
    let flags = U.WHEEL_EVENT_ASYNC_ENABLED;
    if (mode === e.DOM_DELTA_PIXEL) flags |= U.WHEEL_EVENT_CAUSED_BY_NO_LINE_OR_PAGE_DELTA_DEVICE;
    const cx = e.clientX, cy = e.clientY;
    // Must wait until this event is finished. Firefox also ties a run of wheel events to whatever
    // the first one hit (here, the margin). Any button release ends that, so send one for the
    // middle button before and after; nothing else in the window gets to see it.
    Services.tm.dispatchToMainThread(() => {
      mouse('mouseup', cx, cy, 1);
      U.sendWheelEvent(x, m.y, dx, dy, 0, mode, mods, Math.trunc(dx), Math.trunc(dy), flags);
      mouse('mouseup', cx, cy, 1);
    });
  }, { capture: true, passive: false });

  gBrowser.tabContainer.addEventListener('TabSelect', () => { moveTo(null); forget(); });
  gBrowser.addProgressListener({
    onLocationChange(progress, request, uri, flags) {
      if (progress.isTopLevel && !(flags & Ci.nsIWebProgressListener.LOCATION_CHANGE_SAME_DOCUMENT)) forget();
    },
  });
  }
})();

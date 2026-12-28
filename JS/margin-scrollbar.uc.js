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
  const RECHECK   = 250;  // ms: how often to re-ask about the tab's own scrollbar while the mouse is beside it
  const RECHECK_BOX = 16; // ms: the same for other scrollbars, which can end or be covered at any height
  const LOST      = 2000; // ms: stop waiting for an answer after this and ask again
  const NEAR      = 16;   // px: a click goes by the last answer if that was for a height this close to it
  const LATE_CLICK = 600; // ms: drop a click if the page took longer than this to answer

  // ── Runs in the page's process ────────────────────────────────────────────
  // Answers "is there a scrollbar at the right edge at this height?", and lights that scrollbar up
  // while the mouse is on it or beside it. It only runs while the mouse is there.
  //
  // The scrollbar can belong to a page embedded in the page (an iframe), and Firefox runs embedded
  // sites in processes of their own. So every process gets this helper, and a message that arrives at
  // an embedded page is passed on into it. A message says which page it is for (`page`), where the
  // mouse is in it (`x`, `y`), how far that page is from the tab's own right and top edge (`right`,
  // `top`), and how much it is drawn bigger or smaller (`scale`). Distances are in device px.
  const HELPER = 'data:,' + encodeURIComponent('(' + function (processGlobal) {
    if (processGlobal.marginScrollHelper) return;   // another browser window already started it
    processGlobal.marginScrollHelper = true;
    Cu.importGlobalProperties(['InspectorUtils']);

    // The page's window, or null if it's gone or runs in another process.
    const windowOf = page => { const context = BrowsingContext.get(page); return context?.docShell ? context.window : null; };
    const px = value => parseFloat(value) || 0;

    const kids = node => InspectorUtils.getChildrenForNode(node, true, false);
    const bars = new WeakMap();   // scrolling element -> its vertical scrollbar
    const barOf = el => {
      if (!bars.get(el)?.isConnected) bars.set(el, kids(el).find(n => n.localName === 'scrollbar' && n.hasAttribute('vertical')));
      return bars.get(el);
    };

    // What is at the right edge of this page at this height: its own scrollbar, a scrolling box's, or
    // an embedded page (`inner`). Distances are in this page's CSS px.
    const find = (win, y) => {
      try {
        // Look 4 px in from the edge. Page zoom doesn't make scrollbars any wider, so it must not move this.
        const utils = win.windowUtils, x = win.innerWidth - 4 / win.browsingContext.fullZoom;
        // This goes by where the scrollbar really is: right-to-left boxes have theirs on the left.
        const scrollbar = el => {
          const bar = barOf(el), r = bar && utils.getBoundsWithoutFlushing(bar);
          return r?.height > 0 && x >= r.left && x <= r.right
            ? { el, bar, inset: win.innerWidth - (r.left + r.right) / 2, top: r.top, bottom: r.bottom } : null;
        };
        const own = scrollbar(win.document.documentElement);
        if (own) return own;
        // Unlike elementFromPoint, this also sees what is inside web components.
        const el = utils.nodesFromRect(x, y / win.devicePixelRatio, 0, 0, 0, 0, false, false, false)[0];
        if (el?.browsingContext) {
          const cs = win.getComputedStyle(el), r = el.getBoundingClientRect();
          const scale = Math.abs(r.width - el.offsetWidth) < 1 ? 1 : r.width / el.offsetWidth;
          return { inner: el.browsingContext, scale,
                   right: win.innerWidth - r.right + (px(cs.borderRightWidth) + px(cs.paddingRight)) * scale,
                   left: r.left + (el.clientLeft + px(cs.paddingLeft)) * scale,
                   top: r.top + (el.clientTop + px(cs.paddingTop)) * scale };
        }
        if (el?.scrollHeight > el?.clientHeight) return scrollbar(el);
      } catch (e) {}
      return null;
    };

    // Hand a message on to an embedded page, by way of the browser window if it's in another process.
    const passOn = msg => { if (windowOf(msg.page)) receive(msg); else sendAsyncMessage('MarginScroll:PassOn', msg); };
    const into = (msg, win, { inner, scale, left, right, top }) => {
      const dpr = win.devicePixelRatio;
      passOn({ ...msg, embedded: true, page: inner.id, scale: msg.scale * scale,
               x: (msg.x - left * dpr) / scale, y: (msg.y - top * dpr) / scale,
               right: msg.right + right * dpr * msg.scale, top: msg.top + top * dpr * msg.scale });
    };

    const ask = msg => {
      const win = windowOf(msg.page), found = win && find(win, msg.y);
      if (found?.inner) return into(msg, win, found);
      const unit = win?.devicePixelRatio * msg.scale;
      const whole = found?.el === win?.document.documentElement && !msg.embedded;   // the tab's own scrollbar
      sendAsyncMessage('MarginScroll:Answer', { id: msg.id, tab: msg.tab, bar: found ? {
        root: whole, inset: msg.right + found.inset * unit,
        top: whole ? -Infinity : msg.top + found.top * unit, bottom: whole ? Infinity : msg.top + found.bottom * unit,
      } : null });
    };

    // Hover uses the inspector's "hold this element as :hover" switch on the thumb or arrow at
    // that height. No mouse events are faked, so the page sees nothing and the real mouse can't undo it.
    const partsIn = node => node.localName === 'thumb' || node.localName === 'scrollbarbutton' ? [node] : kids(node).flatMap(partsIn);
    const hovers = new Map();   // page -> what is lit there, and which embedded page we passed the mouse to
    const partsOf = (hover, bar) => {
      if (bar !== hover.bar || !hover.parts[0]?.isConnected) {
        hover.bar = bar;
        hover.parts = partsIn(bar);
      }
      return hover.parts;
    };
    // Scroll events inside a web component don't reach the window, so listen on the box itself there.
    const watch = (hover, el) => {
      const box = el?.containingShadowRoot ? el : null;
      if (box === hover.box) return;
      hover.box?.removeEventListener('scroll', hover.scrolled);
      hover.box = box;
      box?.addEventListener('scroll', hover.scrolled, { passive: true });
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
          const dpr = win.devicePixelRatio, parts = partsOf(hover, found.bar);
          const at = parts.find(part => {
            if (win.getComputedStyle(part).pointerEvents === 'none') return false;
            const r = win.windowUtils.getBoundsWithoutFlushing(part);
            return msg.x / dpr >= r.left && msg.y / dpr >= r.top && msg.y / dpr < r.bottom;
          });
          if (at) on = at.localName === 'thumb' ? [at] : parts.filter(part => end(part) === end(at));
        }
        watch(hover, found?.el);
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
          try { light(hover, []); watch(hover, null); } catch (e) {}
          if (hovers.get(msg.page) === hover) hovers.delete(msg.page);
        };
        hover = { win, doc: win.document, msg: null, bar: null, parts: [], lit: [], box: null, inner: null, scrolled, stop };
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
  let barY = 0;         // the height that is known for
  let barBrowser = null;
  let lastId = 0, askedAt = 0;
  let question = null;  // the last question, while its answer is on the way: { id, y, time }
  let press = null;     // a click that is waiting for its answer
  let handedBack = 0;   // when we last sent a click on to the margin itself
  let spot = null;      // where the mouse is, while it's on the scrollbar or in the margin beside it
  let held = null;      // the page we last told about that (its browsing context id)
  let resting = 0;      // timer that keeps asking while the mouse sits still in the margin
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

  // Ask the page what is beside this spot. `click` is the click that waits for the answer, if any.
  function ask(m, click) {
    const id = ++lastId, tab = m.browser.browsingContext?.id;
    askedAt = performance.now();
    question = { id, y: m.y, time: askedAt };
    if (click) click.id = id;
    const sent = toPage({ kind: 'ask', id, tab, page: tab, x: 0, y: (m.y - m.r.top) * window.devicePixelRatio, right: 0, top: 0, scale: 1 });
    if (!sent) answered({ data: { id, tab, bar: null } });
  }

  // Answers still on their way from the old page are ignored after this.
  function forget() {
    clearTimeout(press?.timer);
    bar = undefined; question = press = null;
  }

  // The known scrollbar for this spot, or undefined when we have to ask.
  function knownBar(m) {
    if (m.browser !== barBrowser) { forget(); barBrowser = m.browser; }
    if (!bar) return bar;
    const y = (m.y - m.r.top) * window.devicePixelRatio;
    return y >= bar.top && y <= bar.bottom ? bar : undefined;
  }

  const barX = (r, b) => r.right - Math.max(2, b.inset / window.devicePixelRatio);

  // isAsyncEnabled sends the event through Firefox's async scrolling code without moving the cursor.
  function mouse(type, x, y, button = 0, modifiers = 0) {
    faking = true;
    try {
      window.synthesizeMouseEvent(type, x, y, { button, buttons: type === 'mousedown' ? 1 : 0, modifiers },
                                  { isAsyncEnabled: true, isDOMEventSynthesized: false });
    } finally { faking = false; }
  }

  function modifiers(e) {
    const U = window.windowUtils;
    return (e.ctrlKey && U.MODIFIER_CONTROL) | (e.shiftKey && U.MODIFIER_SHIFT) |
           (e.altKey && U.MODIFIER_ALT) | (e.metaKey && U.MODIFIER_META);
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
    toPage({ kind: 'hover', page, x: (x - r.left) * dpr, y: (y - r.top) * dpr, right: 0, top: 0, scale: 1 });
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
    clearTimeout(resting);
    spot = next;
    if (spot) hoverSoon(); else hover();
  }

  // Answers come from the page's process, which could have been taken over by an attacker. Only believe
  // in a scrollbar at the page's right edge, so that a click can't be sent anywhere else.
  const sane = found => found && found.inset >= 0 && found.inset <= MAX_GAP * window.devicePixelRatio ? found : null;

  function answered({ data: { id, tab, bar: found } }) {
    if (tab !== barBrowser?.browsingContext?.id) return;
    const click = press?.id === id ? press : null, asked = question?.id === id ? question : click;
    if (!asked) return;   // too late, or about another page
    bar = sane(found);
    barY = asked.y;
    if (asked === question) question = null;
    if (click) finish(click);
  }

  // Do what a click in the margin should do, now that we know what is beside it.
  function finish(click) {
    clearTimeout(click.timer);
    press = null;
    if (click.released && performance.now() - click.time > LATE_CLICK) return;
    let { x, y } = click;
    const known = knownBar(click.margin);
    if (known) x = barX(click.margin.browser.getBoundingClientRect(), known);
    else { y = click.clientY; handedBack = performance.now(); }   // no scrollbar, so it's an ordinary click
    mouse('mousedown', x, y, 0, click.modifiers);
    if (click.released) mouse('mouseup', x, y, 0, click.modifiers);
  }

  // Go by the last answer, if that holds for this height. Otherwise the click waits for the new one.
  function goByLast(click) {
    if (bar?.root || (bar !== undefined && Math.abs(barY - click.y) <= NEAR)) finish(click);
  }

  function passedOn(msg) {
    const { kind, id, tab, page } = msg.data, context = BrowsingContext.get(page);
    if (context && context.topChromeWindow !== window) return;   // another browser window's page
    if (!toPage(msg.data) && kind === 'ask') answered({ data: { id, tab, bar: null } });
  }
  processes.addMessageListener('MarginScroll:Answer', answered);
  processes.addMessageListener('MarginScroll:PassOn', passedOn);
  window.addEventListener('unload', () => {
    processes.removeMessageListener('MarginScroll:Answer', answered);
    processes.removeMessageListener('MarginScroll:PassOn', passedOn);
  }, { once: true });

  // The page can change under a mouse that sits still, so keep the answer fresh for the next click.
  function rest(m) {
    const waiting = question && performance.now() - question.time < LOST;
    if (!waiting && Services.focus.activeWindow === window) ask(m);
    resting = setTimeout(rest, RECHECK, m);
  }

  // Works out where the mouse is now and updates the scrollbar's hover to match.
  function track(e) {
    const m = marginAt(e);
    moveTo(m ? (m.side === 'right' ? m : null) : scrollbarAt(e));
    if (!m) return;
    if (m.side === 'right') resting = setTimeout(rest, RECHECK, m);
    const known = knownBar(m), now = performance.now();
    const recheck = known?.root || m.side !== 'right' ? RECHECK : RECHECK_BOX;
    if (question && now - question.time < LOST) return;
    if (known === undefined || now - askedAt > recheck) ask(m);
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
    if (performance.now() - handedBack < 100) { handedBack = 0; return; }   // our own, see finish()
    e.preventDefault();
    e.stopImmediatePropagation();
    clearTimeout(resting);
    knownBar(m);   // forgets the last answer if that was about another tab
    if (press) goByLast(press);   // a fast second click: don't lose the first one
    clearTimeout(press?.timer);
    const click = press = { margin: m, x: m.x, y: m.y, clientY: e.clientY, modifiers: modifiers(e), time: performance.now(), released: false };
    ask(m, click);
    // Not straight away: a drag that starts while Firefox handles the real click gets stuck on a frozen page.
    if (press === click) click.timer = setTimeout(goByLast, 0, click);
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
    // Smooth wheels send parts of a line. This flag has Firefox add them up, which Ctrl+wheel zoom needs.
    const flags = U.WHEEL_EVENT_ASYNC_ENABLED | U.WHEEL_EVENT_CAUSED_BY_NO_LINE_OR_PAGE_DELTA_DEVICE;
    const mods = modifiers(e), cx = e.clientX, cy = e.clientY;
    // Must wait until this event is finished. Firefox also ties a run of wheel events to whatever
    // the first one hit (here, the margin). Any button release ends that, so send one for the
    // middle button before and after; nothing else in the window gets to see it.
    Services.tm.dispatchToMainThread(() => {
      mouse('mouseup', cx, cy, 1);
      U.sendWheelEvent(x, m.y, dx, dy, 0, mode, mods, 0, 0, flags);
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

// ==UserScript==
// @name           Tab Drag
// @description    Drag a tab as far as the tab strip has room, with the + button moving along, like in Chrome, Edge and Helium
// @include        main
// ==/UserScript==
//
// While you drag a tab, Firefox stops it at the + button. It looks up where that button is every
// time the mouse moves, so this answers with the end of the tab strip instead. The dragging itself
// is still Firefox's own. When the tab reaches the + button, it pushes the button ahead of it.
//
// When you let go, the button slides back with the tab. It copies the tab's own animation, so the
// two stay together whatever speed userChrome.css or Windows' "Animation effects" setting gives it.
//
// Let go in the middle of a quick drag, and Firefox starts the other tabs' slide over from wherever they
// are, so they trail behind. Here they finish the slide they're in, like in Chromium.
//
// With reduced motion on, Firefox doesn't slide the dropped tab either. Chromium does, so this lets it.
// The other tabs still jump.
//
// Firefox only puts the tab in its new place when you let go, and the tab stood still until that was done.
// Chromium has done that by then, during the drag. Here the tab slides first, and Firefox does its part right
// after the slide, or as soon as you press a key or a mouse button.
//
// It also works out the tab strip once per frame, not once per mouse report. That keeps a drag smooth
// with a mouse that reports 1000 times a second.
//
// One thing about closing: when you close a tab with the mouse, Firefox keeps every tab as wide as the one
// you closed until the mouse leaves. Half of a split view is half a tab, so all your tabs would shrink. Not then.
// And with userChrome.css's small tabs the selected tab is the widest, so there they keep the width of the others.
//
// Firefox also hands every dragged tab to Windows' drag and drop, which takes a moment to get going. In a
// quick drag the tab stood still for that long and then jumped. Here the tab follows the mouse itself for as
// long as it's over the tab strip or the address bar's row, like in Chrome. Pull it further out and Windows
// takes over, so you can still drop it in another window or make a new one.
//
// In userChrome.css's Chrome mode the address bar's row has a round corner at the top left, but a square one
// under the first tab. While you drag, it goes square as soon as the tab gets to the first tab's icon.
//
// Firefox also makes a small picture of the page at the start of every drag, to show beside the mouse.
// It's only made here when it can be seen: outside the tab strip, with nglayout.enable_drag_images on.
//
// Not stretched: pinned tabs, vertical tabs, right-to-left layouts, and a tab strip that's already full.
// Windows still does the whole drag for vertical tabs, right-to-left layouts, a full tab strip, tab groups,
// several tabs at once, and with Ctrl held down (which copies the tab).
// If an update changes the parts of Firefox this needs, it does nothing.

(function () {
  'use strict';

  const TAB = 'application/x-moz-tabbrowser-tab'; // what Firefox calls a dragged tab
  const SETTLING = 'tabdrop-samewindow';          // Firefox marks a tab with this while it slides into place

  const strip = window.gBrowser?.tabContainer;
  const drag = strip?.tabDragAndDrop;
  const end = document.getElementById('tabbrowser-arrowscrollbox-periphery'); // holds the + button
  const plus = document.getElementById('tabs-newtab-button');

  // With userChrome.css's small tabs, the selected tab is wider than the others. Firefox would let them all
  // grow to the width of the one you closed, and the next close button would move away from the mouse. This
  // gives the width of the others, or nothing when all tabs are equally wide.
  function smallTabWidth(closed) {
    const width = tab => window.windowUtils.getBoundsWithoutFlushing(tab).width;
    const normal = strip.visibleTabs.filter(tab => !tab.pinned && !tab.closing && tab !== closed && !tab.closest('tab-split-view-wrapper'));
    const others = normal.filter(tab => !tab.selected);
    const other = Math.max(0, ...others.map(width));
    if (!other || width(closed) - other < 1) return undefined;
    // After the last tab, Firefox shares out the room it leaves as if all tabs were equally wide
    const last = !normal.some(tab => tab.compareDocumentPosition(closed) & Node.DOCUMENT_POSITION_PRECEDING);
    return last ? (other * (others.length + 1) / others.length) * normal.length / (normal.length + 1) : other;
  }

  const lock = strip?._lockTabSizing;
  if (typeof lock === 'function') {
    strip._lockTabSizing = function (tab, width, ...rest) {
      if (tab?.closest('tab-split-view-wrapper')) return undefined;
      return lock.call(this, tab, smallTabWidth(tab) ?? width, ...rest);
    };
  }

  if (!end || !plus || !['_animateTabMove', 'finishAnimateTabMove', 'handle_dragover', 'handle_drop'].every(name => typeof drag?.[name] === 'function')) {
    console.warn('Tab Drag: this Firefox version moves tabs in another way, so the script is off');
    return;
  }

  const { startTabDrag: start } = drag;
  const { PageThumbs } = ChromeUtils.importESModule('resource://gre/modules/PageThumbs.sys.mjs');
  if (typeof start === 'function' && typeof PageThumbs?.captureToCanvas === 'function') {
    drag.startTabDrag = function (...args) {
      if (!direct && Services.prefs.getBoolPref('nglayout.enable_drag_images', true)) return start.apply(this, args);
      const capture = PageThumbs.captureToCanvas;
      PageThumbs.captureToCanvas = () => new Promise(() => {}); // a picture that never comes
      try {
        return start.apply(this, args);
      } finally {
        PageThumbs.captureToCanvas = capture; // other parts of Firefox use it too
      }
    };
  }

  const { _animateTabMove: move, finishAnimateTabMove: finish, handle_dragover: over, handle_drop: drop } = drag;

  let pushed = 0;        // how far the + button is pushed, in pixels
  let place = 0;         // where that put it, for the slide back
  let gap = null;        // the space between the last tab and the + button, measured as a drag starts
  let lead = null;       // the element that's being dragged
  let waiting = null;    // the latest mouse position, and the frame that's going to use it
  let dropping = false;  // in the middle of a drop
  let settling = null;   // the slide back: the frame it starts in, then its animation
  let direct = null;     // a drag that goes by the mouse: the tab, and what Firefox thinks is being dragged
  let handing = null;    // the tab that's being handed over to Windows
  let pressing = false;  // in the middle of the extra mouse press that needs
  let released = false;  // a tab was just let go, and the click that comes with it is still to come
  let pressCheck = null; // Firefox's own check for a drag that got stuck, as it is while the mouse does the drag
  let landing = null;    // a tab that was let go and slides first: what's left to do when it's there

  const rect = el => el.getBoundingClientRect();
  // Where an element is without its transform. Tabs aren't on whole pixels, and screenX leaves out the rest
  const placeOf = el => rect(el).left - new DOMMatrix(getComputedStyle(el).transform).m41;
  // A tab group is dragged by its label, and Firefox moves the box around that
  const boxOf = item => item.closest('.tab-group-label-container') ?? item;

  function push(distance) {
    pushed = distance;
    plus.style.transform = distance ? `translateX(${distance}px)` : '';
  }

  function stopSettling() {
    if (settling?.frame) cancelAnimationFrame(settling.frame);
    settling?.animation?.cancel();
    settling = null;
  }

  function moveTab(event) {
    const item = event.dataTransfer.mozGetDataAt(TAB, 0);
    if (!item?._dragData || item.pinned || strip.overflowing || strip.verticalMode || drag._rtlMode) {
      push(0);
      return move.call(drag, event);
    }

    if (settling) { // picked up again before the last drop was done
      stopSettling();
      push(0);
    }
    lead = boxOf(item);
    if (gap === null) {
      const last = strip.dragAndDropElements.at(-1);
      gap = last ? Math.min(Math.max(rect(plus).left - rect(boxOf(last)).right, 0), 12) : 0;
    }
    // When several tabs are dragged, some can stick out in front of the one under the mouse
    const others = (item._dragData.movingTabs ?? []).map(boxOf)
      .filter(el => el !== lead && el.checkVisibility({ visibilityProperty: true }));
    const front = () => Math.max(rect(lead).right, ...others.map(el => rect(el).right));
    const ahead = front() - rect(lead).right;

    // Where the button is itself, so userChrome.css's own overshoot for the + button makes no difference
    const natural = window.mozInnerScreenX + rect(plus).left - pushed;
    // The tab can go as far as the + button can, with the usual space between them. In a full strip
    // that's where the last tab already is, so that one stays put.
    const room = window.mozInnerScreenX + rect(strip).right - rect(plus).width;
    const furthest = Math.max(natural, room) - gap - ahead;

    // Out in the empty space the tab isn't over another one, and then Firefox keeps the last drop spot
    // it found. A fast flick can jump there from halfway along the strip, so this stops at the last
    // tab on the way.
    const { screenX: grabbed, translatePos: moved = 0 } = item._dragData;
    const start = window.mozInnerScreenX + rect(lead).right - moved;
    const last = natural - gap - 1;
    // Firefox keeps the tab 1px away from this, and goes by the tab's place in whole pixels
    const rounded = item.screenX + rect(item).width - start;
    const wall = furthest + 1 + (Math.abs(rounded) < 1 ? rounded : 0);
    const stop = start + moved < last && start + event.screenX - grabbed > last;

    Object.defineProperty(end, 'screenX', { configurable: true, get: () => wall });
    try {
      if (stop) move.call(drag, { ...event, screenX: grabbed + last - start });
      move.call(drag, event);
    } finally {
      delete end.screenX; // Firefox's own again
    }
    push(Math.max(0, front() + gap - (rect(plus).left - pushed)));
    place = rect(plus).left;
  }

  // A mouse can report many times per frame (a 1000 Hz one does), and Firefox would work out the whole
  // tab strip each time. Only the last position gets drawn, so this waits for the frame and does it once.
  drag._animateTabMove = function (event) {
    const { screenX, screenY, dataTransfer } = event;
    const item = dataTransfer.mozGetDataAt(TAB, 0); // can't be read any more once the event is over
    waiting ??= { frame: requestAnimationFrame(catchUp) };
    waiting.effect = dataTransfer.dropEffect;
    waiting.event = { screenX, screenY, dataTransfer: { mozGetDataAt: () => item } };
  };

  // Further reports in the same frame only change the position, unless Ctrl turned the move into a copy.
  // Over the arrows of a full strip Firefox needs every one of them, because each one scrolls it a bit.
  drag.handle_dragover = function (event) {
    const { _scrollButtonUp: back, _scrollButtonDown: forward } = strip.arrowScrollbox;
    const onArrow = strip.overflowing && [back, forward].includes(event.originalTarget);
    if (!waiting || onArrow || event.dataTransfer.dropEffect !== waiting.effect) {
      return over.call(this, event);
    }
    event.preventDefault();
    event.stopPropagation();
    waiting.event.screenX = event.screenX;
    waiting.event.screenY = event.screenY;
  };

  function catchUp() {
    if (!waiting) return;
    const { frame, event } = waiting;
    waiting = null;
    cancelAnimationFrame(frame);
    const item = event.dataTransfer.mozGetDataAt();
    if (!item?._dragData) return;
    moveTab(event);
    bendCorner(item);
  }

  // Firefox clears its hints when the drag leaves the window, and that has to come after the last move
  window.addEventListener('dragleave', event => { if (!event.relatedTarget) catchUp(); }, true);

  // Runs when a drag is over: dropped, cancelled, or taken to another window
  drag.finishAnimateTabMove = function () {
    if (waiting) cancelAnimationFrame(waiting.frame);
    waiting = null;
    finish.call(this);
    if (pressCheck) window.removeEventListener('mousedown', pressCheck, true);
    pressCheck = null;
    gap = null;
    if (!dropping && !settling) push(0);
    followCorner();
  };

  const slideOf = el => el.getAnimations().find(animation => animation.transitionProperty === 'transform');

  // ── The corner under the first tab ──

  const CORNER = '--uc-drag-corner'; // userChrome.css draws the corner with this while it's there
  const navBar = document.getElementById('nav-bar');
  let corner = null; // the tab it goes by, how far left that is when it goes square, and how it is now
  // Only for the row itself. Otherwise everything in it would be worked out again when it changes
  try { CSS.registerProperty({ name: CORNER, syntax: '*', inherits: false }); } catch {}

  function measureCorner(item) {
    const round = getComputedStyle(navBar).getPropertyValue('--uc-nav-corner'); // only in Chrome mode
    const first = strip.dragAndDropElements[0];
    const joined = item.matches('[visuallyselected], [hasactivetab]'); // only this one is joined to the row
    if (!round || !first || !joined || strip.verticalMode || drag._rtlMode) return { item };
    const box = boxOf(first), icon = first.querySelector('.tab-icon-stack');
    const inset = icon ? rect(icon).left - rect(box).left : 0;
    return { item, round, el: boxOf(item), edge: placeOf(box) + inset };
  }

  function drawCorner() {
    const { round, el, edge } = corner;
    const size = rect(el).left < edge ? '0' : round;
    if (size === corner.size) return;
    corner.size = size;
    navBar.style.setProperty(CORNER, size);
  }

  function bendCorner(item) {
    if (corner?.frame) cancelAnimationFrame(corner.frame); // picked up again
    if (corner?.item !== item) corner = measureCorner(item);
    corner.frame = 0;
    if (corner.round) drawCorner();
  }

  // After the drop, until the tab has slid into place. Firefox starts that slide a frame later
  function followCorner(wait = 3) {
    if (!corner) return;
    cancelAnimationFrame(corner.frame);
    if (!corner.round || !wait || !corner.el.isConnected) {
      navBar.style.removeProperty(CORNER);
      corner = null;
      return;
    }
    drawCorner();
    const still = landing || slideOf(corner.el);
    corner.frame = requestAnimationFrame(() => followCorner(still ? 3 : wait - 1));
  }

  // The tabs that are sliding out of the way right now, and how long they still need
  function slidingTabs() {
    const now = document.timeline.currentTime;
    return strip.dragAndDropElements.map(boxOf).flatMap(el => {
      const slide = el === lead ? null : slideOf(el);
      return slide ? [{ el, now, left: slide.effect.getComputedTiming().endTime - (slide.currentTime ?? 0) }] : [];
    });
  }

  // Runs right after Firefox started them over, before that's drawn. The rest of Chromium's curve is that
  // same curve again, only shorter.
  function carryOn(sliding) {
    for (const { el, now, left } of sliding) {
      const slide = el.hasAttribute(SETTLING) && slideOf(el);
      if (!slide) continue;
      slide.effect.updateTiming({ delay: 0, duration: Math.max(left, 0) });
      slide.startTime = now; // no pause for the frame in between
    }
  }

  // Firefox takes its mark off a tab when the slide ends. Without userChrome.css there's no slide with
  // reduced motion on, so take it off right away. A slide of less than a pixel only makes the title
  // shiver for a moment, so that one is over right away too.
  function tidy() {
    for (const el of strip.querySelectorAll(`[${SETTLING}]`)) {
      const slide = slideOf(el);
      if (!slide) el.removeAttribute(SETTLING);
      else if (!strip.verticalMode && Math.abs(rect(el).left - placeOf(el)) < 1) slide.finish();
    }
  }

  drag.handle_drop = function (event) {
    catchUp(); // the drop goes by the last move
    const sliding = strip.verticalMode ? [] : slidingTabs();
    dropping = true;
    const { gReduceMotionOverride: override } = window; // Firefox's own switch for this
    window.gReduceMotionOverride = false;
    try {
      return drop.call(this, event);
    } finally {
      window.gReduceMotionOverride = override;
      dropping = false;
      requestAnimationFrame(tidy);
      if (sliding.length) requestAnimationFrame(() => carryOn(sliding));
      // Firefox starts the tab's slide in the next frame. This runs right after that, before it's drawn
      if (pushed) settling = { frame: requestAnimationFrame(settle) };
    }
  };

  // The button goes back along with the tab. Some drops don't slide (a tab
  // group, for one), and then it's simply back in its place.
  function settle() {
    push(0);
    const slide = lead?.hasAttribute(SETTLING) && lead.getAnimations().find(a => a.transitionProperty === 'transform');
    if (!slide) {
      settling = null;
      return;
    }
    const { duration, delay, easing } = slide.effect.getTiming();
    const animation = plus.animate(
      [{ transform: `translateX(${place - rect(plus).left}px)` }, { transform: 'none' }],
      { duration, delay, easing, fill: 'backwards' });
    const mine = settling = { animation };
    animation.onfinish = () => { if (settling === mine) settling = null; };
  }

  // ── Following the mouse, without Windows' drag and drop ──

  const REACH = 40; // how far below the tab strip a tab still follows, in pixels: the address bar's row
  const { handle_dragstart: dragstart, handle_dragend: dragend, _getDragTarget: targetOf } = drag;
  if (![dragstart, dragend, targetOf, start, window.synthesizeMouseEvent].every(method => typeof method === 'function')) return;

  // Firefox's drag code gets its tab from a DataTransfer, and a real one only works in a real drag
  function makeTransfer() {
    const items = [];
    return {
      dropEffect: 'move',
      mozUserCancelled: false,
      get mozItemCount() { return items.length; },
      mozSetDataAt(type, value, index) { (items[index] ??= new Map()).set(type, value); },
      mozGetDataAt: (type, index) => items[index]?.get(type) ?? null,
      mozTypesAt: index => [...(items[index]?.keys() ?? [])],
      setDragImage() {},
      updateDragImage() {},
      addElement() {},
    };
  }

  const asDrag = (event, dataTransfer) => ({
    dataTransfer,
    target: event.target, originalTarget: event.originalTarget, relatedTarget: null,
    screenX: event.screenX, screenY: event.screenY, clientX: event.clientX, clientY: event.clientY,
    screen: event.screen, shiftKey: event.shiftKey, ctrlKey: event.ctrlKey,
    preventDefault() {}, stopPropagation() {},
  });

  // Firefox checks every second whether Windows is still dragging, and stops the drag if it isn't. It also
  // stops it at the next mouse press. Both have to wait for as long as the mouse does it.
  function quietly(callback) {
    const { setInterval } = window;
    window.setInterval = (check, delay) => setInterval.call(window, () => { if (!direct && !handing) check(); }, delay);
    window.addEventListener = function (type, check, options) {
      if (type !== 'mousedown') return EventTarget.prototype.addEventListener.call(this, type, check, options);
      pressCheck = event => { if (!direct && !handing) check(event); };
      return EventTarget.prototype.addEventListener.call(window, type, pressCheck, true);
    };
    try {
      return callback();
    } finally {
      delete window.addEventListener;
      window.setInterval = setInterval;
    }
  }

  let mouse = false; // pressed with a mouse, not a finger or a pen
  window.addEventListener('pointerdown', event => { mouse = event.pointerType === 'mouse'; }, true);

  drag.handle_dragstart = function (event) {
    if (landing) land(true);
    if (handing) { // Windows takes over a drag that's under way
      const { item, data } = handing;
      handing = null;
      dragstart.call(this, event);
      if (item._dragData) item._dragData = data; // the tab stays where it is, and goes on from there
      return;
    }
    const tab = targetOf.call(this, event, { findClosestTarget: false });
    const item = tab?.splitview ?? tab;
    if (!item || item.multiselected || item.matches('.tab-group-label') || strip._isCustomizing
      || strip.verticalMode || strip.overflowing || drag._rtlMode || event.ctrlKey || !mouse) {
      dragstart.call(this, event);
      return;
    }
    const transfer = makeTransfer();
    direct = { item, transfer };
    quietly(() => dragstart.call(this, asDrag(event, transfer)));
    if (!item._dragData) { // Firefox didn't want to drag it
      direct = null;
      return;
    }
    event.preventDefault(); // no Windows drag
    event.stopPropagation();
    // The mouse shouldn't light up what it passes on the way
    const moving = item._dragData.movingTabs ?? [item];
    direct.passed = [plus, ...strip.dragAndDropElements.filter(el => !moving.includes(el)).map(boxOf)];
    for (const el of direct.passed) el.style.pointerEvents = 'none';
    listen(true);
  };

  function listen(on) {
    const change = on ? 'addEventListener' : 'removeEventListener';
    for (const type of ['mousemove', 'mouseup', 'keydown', 'blur']) window[change](type, follow, true);
  }

  function letGo() {
    listen(false);
    for (const el of direct.passed) el.style.pointerEvents = '';
  }

  function follow(event) {
    if (event.type === 'blur') {
      if (event.target === window || event.target === document) stop(event, true);
    } else if (event.type === 'keydown') {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopImmediatePropagation();
      stop(event, true);
    } else if (!direct.item.isConnected) { // the tab was closed
      stop(event, true);
    } else if (event.type === 'mouseup') {
      if (event.button === 0) stop(event);
    } else if (!(event.buttons & 1)) { // let go where Firefox couldn't see it
      stop(event);
    } else if (event.clientX < 0 || event.clientX >= window.innerWidth
      || event.clientY < 0 || event.clientY >= window.windowUtils.getBoundsWithoutFlushing(strip).bottom + REACH) {
      handOver();
    } else {
      quietly(() => drag.handle_dragover(asDrag(event, direct.transfer)));
    }
  }

  function stop(event, cancelled = false) {
    const { transfer } = direct;
    letGo();
    transfer.mozUserCancelled = cancelled;
    released = event.type !== 'blur';
    const last = asDrag(event, transfer);
    const drop = () => {
      try {
        if (!cancelled) quietly(() => drag.handle_drop(last));
      } finally {
        dragend.call(drag, last);
        direct = null;
      }
    };
    if (cancelled || !slideFirst(event, drop)) drop();
  }

  // How far the tab is from its old place when it's in its new one. Null: leave this drop to Firefox
  function newPlace(item, target) {
    const data = item._dragData;
    if (lead !== item || item.pinned || strip.overflowing || data.fromTabList || data.movingTabs?.length !== 1
      || data.shouldCreateGroupOnDrop || data.shouldDropIntoCollapsedTabGroup || gBrowser.tabGroups?.length
      || strip.pinnedTabsContainer?.contains(target) || document.getElementById('drag-to-pin-promo-card')?.contains(target)
      || document.getElementById('pinned-drop-indicator')?.hasAttribute('visible')) return null;
    const items = strip.dragAndDropElements;
    const from = items.indexOf(item);
    const others = items.filter(el => el !== item);
    const beside = others.indexOf(data.dropElement);
    if (from < 0 || beside < 0 || data.dropBefore === undefined) return null;
    const to = data.dropBefore ? beside : beside + 1;
    if (to === from) return 0;
    const start = placeOf;
    const finish = el => placeOf(el) + rect(el).width;
    return to > from ? finish(items[to]) - finish(item) : start(items[to]) - start(item);
  }

  function slideFirst(event, drop) {
    catchUp();
    const { item } = direct;
    const to = newPlace(item, event.target);
    if (to === null || Math.abs(to - (item._dragData.translatePos ?? 0)) < 1) return false;
    // Firefox's mark for a tab that was dropped, so userChrome.css sets the speed
    const before = item.style.transform;
    item.setAttribute(SETTLING, '');
    item.style.transform = `translateX(${to}px)`;
    const slide = slideOf(item);
    if (!slide) { // no slide without userChrome.css and with reduced motion on
      item.removeAttribute(SETTLING);
      item.style.transform = before;
      return false;
    }
    // Firefox lets the mouse through a tab while it's dragged. This one can be pressed again
    for (const tab of item.tabs ?? [item]) tab.style.pointerEvents = 'auto';
    if (pushed) settle();
    landing = { item, drop };
    followCorner();
    const mine = landing;
    slide.finished.catch(() => {}).then(() => { if (landing === mine && !mine.held) land(); });
    return true;
  }

  function land(picked = false) {
    const { item, drop } = landing;
    landing = null;
    // Still on its way: Firefox slides it on from here. Not when it's picked up again
    if (!picked && slideOf(item)?.playState === 'running') item.style.transform = getComputedStyle(item).transform;
    item.removeAttribute(SETTLING);
    drop();
  }

  // Everything that could need the real order of the tabs
  for (const type of ['pointerdown', 'keydown', 'blur', 'unload']) {
    window.addEventListener(type, event => {
      if (!landing || (type === 'blur' && event.target !== window)) return;
      // Moving a tab that's just being pressed would make Firefox forget about the press. That one waits
      // until it's dragged again or let go.
      if (type === 'pointerdown' && landing.item.contains(event.target)) landing.held = true;
      else land();
    }, true);
  }
  for (const type of ['pointerup', 'pointercancel']) {
    window.addEventListener(type, () => {
      const mine = landing;
      if (mine?.held) setTimeout(() => { if (landing === mine) land(); }, 0); // after the click
    }, true);
  }
  for (const name of ['addTab', 'removeTab', 'moveTabTo', 'pinTab']) {
    const method = gBrowser[name];
    if (typeof method !== 'function') continue;
    gBrowser[name] = function (...args) {
      if (landing) land();
      return method.apply(this, args);
    };
  }

  // Firefox only starts a real drag after a mouse press, so this presses once more on the tab.
  // The next time the mouse moves, that starts the drag.
  function handOver() {
    catchUp();
    const { item, transfer } = direct;
    letGo();
    direct = null;
    handing = { item, transfer, data: item._dragData };
    const tab = item.tabs?.find(tab => tab.selected) ?? item;
    const before = tab.style.pointerEvents;
    tab.style.pointerEvents = 'auto'; // Firefox lets clicks through a tab while it's dragged
    const { x, y, width, height } = rect(tab);
    pressing = true;
    window.synthesizeMouseEvent('mousedown', x + width / 2, y + height / 2,
      { button: 0, buttons: 1, clickCount: 1 }, { isDOMEventSynthesized: false });
    pressing = false;
    tab.style.pointerEvents = before;
  }

  // The drag ended before Windows could take over: it's as if the tab was dropped right there
  function handBack(event, cancelled) {
    const { transfer } = handing;
    handing = null;
    transfer.dropEffect = 'none';
    transfer.mozUserCancelled = cancelled;
    dragend.call(drag, asDrag(event, transfer));
  }

  window.addEventListener('mousedown', event => {
    if (pressing) event.stopImmediatePropagation(); // nothing else should react to that extra press
    else {
      released = false;
      if (handing) handBack(event, true); // let go where Firefox couldn't see it
    }
  }, true);

  window.addEventListener('mouseup', event => { if (handing && event.button === 0) handBack(event, false); }, true);

  // Letting go of a tab also counts as a click, and the mouse can still be on its close button
  window.addEventListener('click', event => {
    if (!released || !event.detail) return; // 0 = from the keyboard
    released = false;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);
})();

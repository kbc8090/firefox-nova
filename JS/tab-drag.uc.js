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
// It also works out the tab strip once per frame, not once per mouse report. That keeps a drag smooth
// with a mouse that reports 1000 times a second.
//
// One thing about closing: when you close a tab with the mouse, Firefox keeps every tab as wide as the one
// you closed until the mouse leaves. Half of a split view is half a tab, so all your tabs would shrink. Not then.
//
// Firefox also makes a small picture of the page at the start of every drag, to show beside the mouse.
// With nglayout.enable_drag_images off it's never shown but still made, so then this skips it.
//
// Not stretched: pinned tabs, vertical tabs, right-to-left layouts, and a tab strip that's already full.
// If an update changes the parts of Firefox this needs, it does nothing.

(function () {
  'use strict';

  const TAB = 'application/x-moz-tabbrowser-tab'; // what Firefox calls a dragged tab
  const SETTLING = 'tabdrop-samewindow';          // Firefox marks a tab with this while it slides into place

  const strip = window.gBrowser?.tabContainer;
  const drag = strip?.tabDragAndDrop;
  const end = document.getElementById('tabbrowser-arrowscrollbox-periphery'); // holds the + button
  const plus = document.getElementById('tabs-newtab-button');

  const lock = strip?._lockTabSizing;
  if (typeof lock === 'function') {
    strip._lockTabSizing = function (tab, ...rest) {
      return tab?.closest('tab-split-view-wrapper') ? undefined : lock.call(this, tab, ...rest);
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
      if (Services.prefs.getBoolPref('nglayout.enable_drag_images', true)) return start.apply(this, args);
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

  const rect = el => el.getBoundingClientRect();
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

    // Firefox keeps the tab 1px away from this
    const room = window.mozInnerScreenX + rect(strip).right - rect(plus).width - gap - ahead - 1;
    // Where the button is itself, so userChrome.css's own overshoot for the + button makes no difference
    const natural = window.mozInnerScreenX + rect(plus).left - pushed;
    const wall = Math.max(natural, room);

    // Out in the empty space the tab isn't over another one, and then Firefox keeps the last drop spot
    // it found. A fast flick can jump there from halfway along the strip, so this stops at the last
    // tab on the way.
    const { screenX: grabbed, translatePos: moved = 0 } = item._dragData;
    const start = window.mozInnerScreenX + rect(lead).right - moved;
    const last = natural - gap - 1;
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
    if (event.dataTransfer.mozGetDataAt()?._dragData) moveTab(event);
  }

  // Firefox clears its hints when the drag leaves the window, and that has to come after the last move
  window.addEventListener('dragleave', event => { if (!event.relatedTarget) catchUp(); }, true);

  // Runs when a drag is over: dropped, cancelled, or taken to another window
  drag.finishAnimateTabMove = function () {
    if (waiting) cancelAnimationFrame(waiting.frame);
    waiting = null;
    finish.call(this);
    gap = null;
    if (!dropping && !settling) push(0);
  };

  drag.handle_drop = function (event) {
    catchUp(); // the drop goes by the last move
    dropping = true;
    try {
      return drop.call(this, event);
    } finally {
      dropping = false;
      // Firefox starts the tab's slide in the next frame. This runs right after that, before it's drawn
      if (pushed) settling = { frame: requestAnimationFrame(settle) };
    }
  };

  // The button goes back along with the tab. Some drops don't slide (a tab group, or with reduced
  // motion), and then it's simply back in its place.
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
})();

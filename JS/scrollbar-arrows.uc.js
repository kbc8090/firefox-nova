// ==UserScript==
// @name           Scrollbar Arrows
// @description    Triangle arrows like Edge's, and hover / pressed shades for the thumb
// @include        main
// ==/UserScript==
//
// The bar's width and the thumb's thickness are normal Firefox settings (see user.js).
// To go back to Firefox's own look, delete this file and restart.

(function () {
  'use strict';

  // Thumb shades. Sites that color their own scrollbar are left to Firefox.
  const DARK = { rest: 40, hover: 30, pressed: 58 };    // rest: % white (Firefox's own is 40), then % lighter
  const LIGHT = { rest: 40, hover: 22, pressed: 40 };   // rest: % black (Firefox's own is 20), then % darker

  // These only change Firefox's defaults, so nothing is left behind when this file is removed. Settings you
  // set yourself are skipped: Firefox stops saving a setting once it matches the default, so it would be lost.
  const defaults = Services.prefs.getDefaultBranch('');
  const setDefault = (type, pref, value) => {
    if (!Services.prefs.prefHasUserValue(pref)) defaults[`set${type}Pref`](pref, value);
  };
  setDefault('Int', 'ui.scrollArrowStyle', 0x1111);
  setDefault('Bool', 'widget.non-native-theme.gtk.scrollbar.allow-buttons', true);
  setDefault('String', 'widget.non-native-theme.gtk.scrollbar.thumb-size', '0.8');

  const mix = (rest, by) => 1 - (1 - rest / 100) * (1 - by / 100);
  const gray = black => `rgb(${Array(3).fill(Math.round(255 * (1 - black))).join(', ')})`;
  for (const [name, state] of [['', ''], ['Hover', 'hover'], ['Active', 'pressed']]) {
    const pref = 'ui.themedScrollbarThumb' + name;
    // Firefox keeps old user.js colors even after the lines are deleted, and they would win over these.
    Services.prefs.clearUserPref(pref);
    Services.prefs.clearUserPref(pref + '.dark');
    defaults.setStringPref(pref, gray(mix(LIGHT.rest, LIGHT[state] ?? 0)));
    defaults.setStringPref(pref + '.dark', `rgba(249, 249, 250, ${mix(DARK.rest, DARK[state] ?? 0).toFixed(3)})`);
  }

  // Each arrow is a piece of scrollbar thumb cut to a triangle. Firefox picks the thumb's color, so the
  // arrows follow light pages, dark pages, and sites that color their own scrollbar.

  // The triangle on a 15px bar, pointing up, with a blunt tip like Edge's: px from the middle of its flat
  // side. It is 6px tall. This is the right half, tip first.
  const HALF = [[0.7, -6], [1, -5.8], [1.22, -5.45], [4.1, -1.23], [4.16, -0.8], [3.95, -0.3], [3.4, 0]];
  const SHAPE = [...HALF, ...HALF.map(([x, y]) => [-x, y]).reverse()];

  // Everything is a share of the bar's width, so the shape stays the same at any bar width, thumb size
  // or page zoom. The arrow is as wide as the thumb. Its flat side sits on a whole pixel, 6px from the thumb
  // on a 15px bar, like Edge.
  const bar = Math.round((Services.prefs.getIntPref('widget.non-native-theme.scrollbar.size.override', 0) || 12) * devicePixelRatio);
  const inset = 1 - Services.prefs.getFloatPref('widget.non-native-theme.gtk.scrollbar.thumb-size', 0.8);
  const unit = Math.max(4, bar - 2 * Math.round(bar * inset)) / 9;
  const base = Math.round(bar * (0.6 + inset));

  // How thick the see-through click buttons are (see below), as a share of the bar's width.
  const THIN = 0.005;

  // It is cut small out of the thumb piece, away from the piece's rounded edge and its center (which can
  // have a faint dot), then enlarged and moved into place, by whole pixels to stay sharp.
  const ZOOM = 3, edge = Math.round(base - 3 * unit - 0.37 * ZOOM * bar), from = (base - edge) / bar / ZOOM;
  const pct = v => (100 * v).toFixed(3) + '%';
  const arrow = (atEnd, vertical) => {
    const flip = v => atEnd ? 1 - v : v, move = edge / bar + (ZOOM - 1) / 2 - THIN;
    // The 0.02 and 0.03 px keep Firefox's smoothing from spilling into the next pixel.
    const points = SHAPE.map(([x, y]) => {
      const a = pct(0.5 + (x + 0.02) * unit / bar / ZOOM), b = pct(flip(from + (y + 0.03) * unit / bar / ZOOM));
      return vertical ? `${a} ${b}` : `${b} ${a}`;
    });
    return `clip-path: polygon(${points.join(', ')}) !important;
      transform: translate${vertical ? 'Y' : 'X'}(${pct(atEnd ? -move : move)}) scale(${ZOOM}) !important;`;
  };

  // Firefox can put two buttons at each end. At each end one is the arrow you see, and the other is
  // see-through, very thin, stretched over it, and takes the clicks. Thin matters: any space it takes shifts
  // the thumb by part of a pixel, and at 2% the thumb jumped 1px when let go at the bottom.
  const SEEN_START = 'scrollbarbutton[sbattr="scrollbar-down-top"]', CLICK_START = 'scrollbarbutton[sbattr="scrollbar-up-top"]';
  const SEEN_END = 'scrollbarbutton[sbattr="scrollbar-up-bottom"]', CLICK_END = 'scrollbarbutton[sbattr="scrollbar-down-bottom"]';
  const CSS = `
    @namespace url("http://www.mozilla.org/keymaster/gatekeeper/there.is.only.xul");
    scrollbar { container-type: size !important; }
    ${SEEN_START}, ${SEEN_END} {
      -moz-default-appearance: scrollbarthumb-vertical !important;
      min-width: 0 !important;
      pointer-events: none !important;
    }
    scrollbar[vertical] > :is(${SEEN_START}, ${SEEN_END}) {
      -moz-default-appearance: scrollbarthumb-horizontal !important;
      min-width: 0 !important;
      min-height: 0 !important;
    }
    ${CLICK_START}, ${CLICK_END} {
      appearance: none !important;
      min-width: ${100 * THIN}cqh !important;
      transform: scaleX(${1 / THIN + 1}) !important;
      transform-origin: left !important;
    }
    ${CLICK_END} { transform-origin: right !important; }
    scrollbar[vertical] > :is(${CLICK_START}, ${CLICK_END}) {
      min-width: 0 !important;
      min-height: ${100 * THIN}cqw !important;
      transform: scaleY(${1 / THIN + 1}) !important;
      transform-origin: top !important;
    }
    scrollbar[vertical] > ${CLICK_END} { transform-origin: bottom !important; }
    /* only for the moment of a press, see HELPER */
    scrollbar[arrow-press] > :is(${CLICK_START}, ${CLICK_END}) { min-width: 100cqh !important; transform: scale(1) !important; } /* not "none": that would rebuild the scrollbar */
    scrollbar[arrow-press][vertical] > :is(${CLICK_START}, ${CLICK_END}) { min-width: 0 !important; min-height: 100cqw !important; }
    scrollbar[vertical] > ${SEEN_START} { ${arrow(false, true)} }
    scrollbar[vertical] > ${SEEN_END} { ${arrow(true, true)} }
    scrollbar:not([vertical]) > ${SEEN_START} { ${arrow(false, false)} }
    scrollbar:not([vertical]) > ${SEEN_END} { ${arrow(true, false)} }
  `;

  const sheets = Cc['@mozilla.org/content/style-sheet-service;1'].getService(Ci.nsIStyleSheetService);
  const uri = Services.io.newURI('data:text/css;charset=utf-8,' + encodeURIComponent(CSS));
  if (!sheets.sheetRegistered(uri, sheets.AGENT_SHEET)) sheets.loadAndRegisterSheet(uri, sheets.AGENT_SHEET);

  // Firefox only finds a stretched button on the tab's own scrollbar. In embedded pages and scrolling boxes a
  // press on an arrow lands on the bare scrollbar. This runs in every page process and hands such a press to the
  // real button: it makes the buttons full size, presses again, and puts them back before anything is drawn.
  // (Don't use preserve-3d on the scrollbar for this instead. It breaks dragging on Windows, see slider.snapMultiplier.)
  const HELPER = 'data:,' + encodeURIComponent('(' + function (processGlobal) {
    if (processGlobal.scrollbarArrows) return;   // another browser window already started it
    processGlobal.scrollbarArrows = true;
    Cu.importGlobalProperties(['InspectorUtils']);
    let pressing = false, held = null;
    // While an arrow is held down it gets the thumb's pressed shade. The button that takes the click is
    // see-through, so this goes to the other one at the same end, the arrow you see.
    const release = () => {
      try { if (held) InspectorUtils.removePseudoClassLock(held, ':active'); } catch (e) {}
      held = null;
    };
    const end = button => button.getAttribute('sbattr')?.split('-').pop();
    const press = event => {
      release();   // in case the last mouseup never came
      const bar = event.originalTarget;
      if (event.button !== 0 || !event.isTrusted) return;
      if (bar.localName === 'scrollbarbutton') {
        held = InspectorUtils.getChildrenForNode(bar.parentNode, true, false).find(node => node !== bar && end(node) === end(bar)) ?? null;
        if (held) InspectorUtils.addPseudoClassLock(held, ':active');
        return;
      }
      if (pressing || bar.localName !== 'scrollbar') return;
      event.stopImmediatePropagation();
      event.preventDefault();
      pressing = true;
      bar.setAttribute('arrow-press', '');
      bar.getBoundingClientRect();   // apply the new size now
      try {
        bar.ownerDocument.defaultView.synthesizeMouseEvent('mousedown', event.clientX, event.clientY,
          { button: 0, buttons: 1, clickCount: event.detail || 1 }, { isDOMEventSynthesized: false });
      } finally {
        bar.removeAttribute('arrow-press');
        pressing = false;
      }
    };
    // The page already got a pointerdown for this press.
    const hideRepeat = event => { if (pressing) event.stopImmediatePropagation(); };
    Services.obs.addObserver(doc => {
      const root = doc.defaultView?.windowRoot;
      root?.addEventListener('mousedown', press, true);
      root?.addEventListener('pointerdown', hideRepeat, true);
      root?.addEventListener('mouseup', release, true);
    }, 'document-element-inserted');
  } + ')(this)');
  if (!Services.ppmm.getDelayedProcessScripts().some(([url]) => url === HELPER)) Services.ppmm.loadProcessScript(HELPER, true);
})();

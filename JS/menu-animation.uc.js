// ==UserScript==
// @name           Menu Animation
// @description    Right-click menus, submenus and bookmark folders open and close with the same animation as the main menu and Extensions panel
// @include        main
// ==/UserScript==
//
// This is Firefox's own animation, not a copy of it: menus with the class "animatable-menupopup"
// use the same rule as the main menu (Firefox's popup.css), but it only gives that class to the
// Bookmarks menu button. This gives it to the other menus too, and sets the "animate" attribute
// at the same moments Firefox does. So the speed, curve and distance always match the main menu,
// and Windows' "Animation effects" setting turns both off together.
//
// Every menu grows out of what opened it: a right-click menu out of the mouse pointer, a submenu
// out of its row, and a bookmark folder out of its button.
//
// Closing only fades when you dismiss a menu (click elsewhere, or Escape). When you pick something,
// or move along to the next folder or submenu, it closes at once so the next one isn't held up.
// That's Firefox's own rule for "animate=cancel".
//
// Left alone: the menu bar's menus (File, Edit...) and dropdown lists in forms.

(function () {
  'use strict';

  const CLASS = 'animatable-menupopup';
  const ORIGIN_X = '--panel-animation-origin-x';
  const ORIGIN_Y = '--panel-animation-origin-y';
  const DIRECTION = '--panel-animation-direction-y';

  const closing = new Set();   // menus in the middle of their closing animation
  let pointer = null;          // where and when the right mouse button was last used

  // The row or button a menu hangs from. Right-click menus have none.
  const anchorOf = popup =>
    popup.parentElement?.matches('menu, toolbarbutton') ? popup.parentElement : null;

  // Firefox's own animated menus already have the class and look after themselves
  const wanted = popup =>
    popup?.localName === 'menupopup' &&
    !popup.parentElement?.matches('menubar > menu, menulist, menubar, button, splitmenu') &&
    !(popup.classList.contains(CLASS) && !popup.hasAttribute('uc-animated'));

  function onShowing(e) {
    const popup = e.target;
    // Firefox cancels a menu that would have nothing in it
    if (e.defaultPrevented || !wanted(popup)) return;
    // Put the menu in its closed look without animating that step, so the real animation has
    // something to start from
    popup.style.transition = 'none';
    popup.setAttribute('uc-animated', '');
    popup.classList.add(CLASS);
    popup.removeAttribute('animate');
    // Assume it opens down and to the right; checked again once it's placed
    popup.style.setProperty(ORIGIN_X, '0%');
    popup.style.setProperty(ORIGIN_Y, '0%');
    popup.style.setProperty(DIRECTION, '1');
    void popup.ownerDocument.defaultView.getComputedStyle(popup).opacity;
    popup.style.removeProperty('transition');
    popup.setAttribute('animate', 'open');
    nextFrame(popup, () => aim(popup));
    checkLater(popup, 'showing', 'transitionend');
  }

  const nextFrame = (popup, fn) => popup.ownerDocument.defaultView.requestAnimationFrame(fn);

  // What the menu grows out of, as a box on the screen
  function sourceOf(popup) {
    const anchor = anchorOf(popup);
    if (anchor) {
      const { width, height } = anchor.getBoundingClientRect();
      return { x: anchor.screenX, y: anchor.screenY, width, height };
    }
    if (!pointer || performance.now() - pointer.time > 1500) return null; // opened from the keyboard
    return { x: pointer.x, y: pointer.y, width: 0, height: 0 };
  }

  // Once Firefox has placed the menu (a frame or two later, before it's first drawn): if it had to
  // open upwards or to the left to fit the screen, grow it from that side, and let it rise instead
  // of drop.
  function aim(popup, tries = 5) {
    const from = sourceOf(popup);
    if (!from) return;
    const r = popup.getOuterScreenRect(), near = 16;
    const placed = from.x + from.width > r.left - near && from.x < r.right + near &&
                   from.y + from.height > r.top - near && from.y < r.bottom + near && r.width > near;
    if (!placed) {
      if (tries > 1) nextFrame(popup, () => aim(popup, tries - 1));
      return;
    }
    // How far along the menu the middle of the source is; past either end counts as that corner
    const share = (pos, start, size) => Math.min(1, Math.max(0, (pos - start) / size));
    const x = share(from.x + from.width / 2, r.left, r.width);
    const y = share(from.y + from.height / 2, r.top, r.height);
    popup.style.setProperty(ORIGIN_X, `${Math.round(x * 100)}%`);
    popup.style.setProperty(ORIGIN_Y, `${Math.round(y * 100)}%`);
    popup.style.setProperty(DIRECTION, y > 0.5 ? '-1' : '1');
  }

  // Firefox keeps an animated menu half open (or half closed) until it hears that the transition
  // is over. Telling it so finishes the job right away.
  function finish(popup, type) {
    const win = popup.ownerDocument.defaultView;
    if (win) popup.dispatchEvent(new win.TransitionEvent(type));
  }

  // Safety net: if that signal never came (the window got covered up mid-animation, say), send it,
  // so a menu can't get stuck
  function checkLater(popup, state, type) {
    setTimeout(() => { if (popup.state === state) finish(popup, type); }, 500);
  }

  function onHiding(e) {
    const popup = e.target;
    if (e.defaultPrevented || !popup.hasAttribute?.('uc-animated')) return;
    popup.setAttribute('animate', 'cancel');
    closing.add(popup);
    checkLater(popup, 'hiding', 'transitioncancel');
  }

  function onHidden(e) {
    const popup = e.target;
    if (!popup.hasAttribute?.('uc-animated')) return;
    closing.delete(popup);
    popup.removeAttribute('animate');
  }

  function onMouse(e) {
    if (e.button === 2) pointer = { x: e.screenX, y: e.screenY, time: performance.now() };
    // Firefox won't reopen a menu that's still closing, so without this a quick second right-click
    // would do nothing. Pressing a mouse button finishes any closing menu on the spot.
    if (e.type === 'mousedown') {
      for (const popup of [...closing]) if (popup.state === 'hiding') finish(popup, 'transitioncancel');
    }
  }

  const watched = new WeakSet();
  function watch(win) {
    if (watched.has(win)) return;
    watched.add(win);
    // After the page's own listeners, so we know whether the menu was cancelled
    const last = { mozSystemGroup: true };
    win.addEventListener('popupshowing', onShowing, last);
    win.addEventListener('popuphiding', onHiding, last);
    win.addEventListener('popuphidden', onHidden, last);
    win.addEventListener('mousedown', onMouse, true);
    win.addEventListener('mouseup', onMouse, true);
  }

  watch(window);

  // Sidebars and dialogs have their own copies of the menus, in pages of their own
  const onPage = doc => {
    const win = doc?.defaultView;
    if (!win || win === window || !win.location.href.startsWith('chrome://')) return;
    const frame = win.browsingContext?.embedderElement;
    if (frame?.ownerDocument !== document) return;
    if (frame.id === 'sidebar' || frame.classList.contains('dialogFrame')) watch(win);
  };
  Services.obs.addObserver(onPage, 'document-element-inserted');
  for (const frame of document.querySelectorAll('#sidebar, .dialogFrame')) {
    if (frame.contentDocument) onPage(frame.contentDocument);
  }
  window.addEventListener('unload', () => {
    Services.obs.removeObserver(onPage, 'document-element-inserted');
    closing.clear();
  }, { once: true });
})();

// ==UserScript==
// @name           Address Bar Hover Hold
// @description    After you press Enter, the address bar stays at rest until the mouse really moves, like Chrome
// @include        main
// ==/UserScript==
//
// Firefox thinks the mouse is still hovering the address bar when you finish typing with the
// pointer parked over it, so the hover colour pops in the moment you press Enter. This marks the
// bar with [uc-hover-hold] when it loses focus under the pointer, and takes the mark off again
// the next time the mouse moves or clicks. It paints nothing itself: the address bar hover rules
// in userChrome.css skip a bar that has the mark.

(function () {
  'use strict';

  const HOLD = 'uc-hover-hold';

  // Some loaders run scripts before Firefox has built the address bar, so wait for startup.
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
    const bar = document.getElementById('urlbar');
    if (!bar) return;

    const release = e => {
      // Firefox can repeat a mouse move without the mouse having moved; ignore those.
      if (e?.type === 'mousemove' && !e.movementX && !e.movementY) return;
      bar.removeAttribute(HOLD);
      window.removeEventListener('mousemove', release, true);
      window.removeEventListener('mousedown', release, true);
    };

    // [focused] is what the CSS goes by. This runs before the next frame is drawn, so the
    // hover colour never gets a chance to show.
    new MutationObserver(() => {
      if (bar.hasAttribute('focused')) {
        if (bar.hasAttribute(HOLD)) release();
      } else if (bar.matches(':hover') && !bar.hasAttribute(HOLD)) {
        bar.setAttribute(HOLD, '');
        window.addEventListener('mousemove', release, true);
        window.addEventListener('mousedown', release, true);
      }
    }).observe(bar, { attributes: true, attributeFilter: ['focused'] });
  }
})();

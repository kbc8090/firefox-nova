// ==UserScript==
// @name           Find Options
// @description    A button in the find bar that opens switches for Highlight all, Match case, Match diacritics and Whole words
// @include        main
// ==/UserScript==
//
// userChrome.css hides these four options to keep the find bar small. This adds a button that
// opens them as a small menu, attached to the find bar. The switches press Firefox's own (hidden)
// checkboxes, so everything works and is remembered the way Firefox does it.
//
// The button, the menu and their looks all come from this file. Without the script, the find bar
// is exactly the one from userChrome.css.
//
// The menu stays open while you type or step through the matches. The button, Escape or a click
// outside the find bar closes it.

(function () {
  'use strict';

  const OPTIONS = [ // Firefox's checkbox, and the text next to our switch
    ['highlight', 'Highlight all'],
    ['find-case-sensitive', 'Match case'],
    ['find-match-diacritics', 'Match diacritics'],
    ['find-entire-word', 'Whole words'],
  ];

  const STYLE = `
@media not (width <= 550px) { /* userChrome.css drops the options in tiny windows too */
  .uc-find-options:not([hidden]) { display: grid !important; }
}
.uc-find-options {
  order: 4; display: none; place-items: center;
  appearance: none; box-sizing: border-box; width: 24px; height: 24px; min-height: 0;
  margin: 0 0 0 2px; padding: 0; border: none; border-radius: 4px;
  color: inherit; background: transparent;
  > svg { width: 16px; height: 16px; stroke: currentColor; stroke-width: 1.4; stroke-linecap: round; }
  &:hover { background: var(--toolbarbutton-hover-background, color-mix(in srgb, currentColor 12%, transparent)); }
  &:active, &[aria-expanded="true"] { background: var(--toolbarbutton-active-background, color-mix(in srgb, currentColor 25%, transparent)); }
}

findbar > .uc-find-menu {
  --_accent: var(--uc-find-accent, AccentColor);
  --_tint: color-mix(in srgb, currentColor 9%, transparent);
  --_line: color-mix(in srgb, currentColor 45%, transparent);
  --_on-accent: oklch(from var(--_accent) clamp(0.27, (0.6 - l) * 1000, 1) clamp(0, (l - 0.6) * 1000, min(c, 0.05)) h);

  position: absolute; top: 100%; inset-inline-end: -1px; /* its border lies on the find bar's */
  box-sizing: border-box; width: 230px; padding: 5px;
  display: flex; flex-direction: column;
  border: 1px solid var(--chrome-content-separator-color, ThreeDShadow); border-radius: 0 0 10px 10px;
  color: inherit; background: inherit; font-size: 1.1em;
  box-shadow: inset 0 0 0 100vmax color-mix(in srgb, currentColor 8%, transparent), var(--soft-menu-shadow, 0 4px 12px rgb(0 0 0 / 30%));
  /* Slides out from under the find bar, and back. The clip hides what's still under it, and keeps
     the menu's shadow off it. */
  translate: 0 -100%; clip-path: inset(100% -60px -60px);
  &[open] { translate: none; clip-path: inset(0 -60px -60px); }
  &:not([open]) { pointer-events: none; }
  &[hidden] { display: none; }
  :root:is([theme-in-app], [theme-effective-id^="nova-"], :not([lwtheme])) & { border-color: transparent; } /* as on the find bar */

  > button {
    display: flex; align-items: center; justify-content: space-between;
    appearance: none; box-sizing: border-box; height: 30px; min-height: 0; margin: 0; padding: 0 8px;
    border: none; border-radius: 6px; font: inherit; color: inherit; background: transparent;
    &:hover { background: var(--_tint); }
  }
  /* The same switch as in Settings and the options panel */
  > button > span {
    box-sizing: border-box; flex: none; width: 34px; height: 18px; border: 1px solid var(--_line); border-radius: 9px;
    background-color: var(--_tint); transition: background-color .1s;
    &::before {
      content: ""; display: block; width: 14px; height: 14px; margin: 1px; border-radius: 50%;
      background-color: var(--_line); transition: translate .1s;
    }
  }
  > [aria-checked="true"] > span {
    border-color: transparent; background-color: var(--_accent); background-clip: border-box;
    &::before { translate: 16px; background-color: var(--_on-accent); }
    &:dir(rtl)::before { translate: -16px; }
  }
}
:is(.uc-find-options, .uc-find-menu > button):focus-visible { outline: 2px solid var(--uc-find-accent, AccentColor); outline-offset: -1px; }
/* Opens like the address bar's dropdown, and closes a bit quicker. With reduced motion it just
   appears and disappears. */
@media (prefers-reduced-motion: no-preference) {
  findbar > .uc-find-menu {
    transition: translate 150ms cubic-bezier(.4, 0, 1, 1), clip-path 150ms cubic-bezier(.4, 0, 1, 1);
    &[open] {
      transition-duration: 230ms; transition-timing-function: cubic-bezier(0, 0, .2, 1);
      @starting-style { translate: 0 -100%; clip-path: inset(100% -60px -60px); }
    }
  }
}
@media (prefers-reduced-motion: reduce) { .uc-find-menu > button > span { &, &::before { transition: none !important; } } }
`;
  // While it's open, the find bar runs on into the menu. userChrome.css sets some of this with
  // !important, so it has to be in the same kind of style sheet as that to win.
  const OPEN_STYLE = `
.browserContainer > findbar[uc-find-options-open] {
  contain: layout style !important; /* these two: or the menu would be cut off */
  overflow: visible !important;
  border-end-end-radius: 0 !important;
}
`;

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
    const load = (css, type) => windowUtils.loadSheetUsingURIString('data:text/css,' + encodeURIComponent(css), type);
    load(STYLE, windowUtils.AUTHOR_SHEET);
    load(OPEN_STYLE, windowUtils.USER_SHEET);
    // Every tab gets its own find bar, the first time you search in it
    gBrowser.tabContainer.addEventListener('TabFindInitialized', e => addTo(gBrowser.getCachedFindBar(e.target)));
    for (const tab of gBrowser.tabs) if (gBrowser.isFindBarInitialized(tab)) addTo(gBrowser.getCachedFindBar(tab));
  }

  function html(tag, className) {
    const el = document.createElementNS('http://www.w3.org/1999/xhtml', tag);
    el.className = className;
    if (tag === 'button') el.type = 'button';
    el.setAttribute('tooltip', 'aHTMLTooltip'); // Firefox's tooltip for HTML titles
    return el;
  }

  function icon() {
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg'), path = document.createElementNS(NS, 'path');
    svg.setAttribute('viewBox', '0 0 16 16');
    path.setAttribute('d', 'M2 4.5h12M4.5 8h7M6.5 11.5h3');
    svg.append(path);
    return svg;
  }

  function addTo(findbar) {
    const container = findbar?.getElement('findbar-container');
    if (!container || findbar.querySelector('.uc-find-menu')) return;

    const button = html('button', 'uc-find-options'), menu = html('div', 'uc-find-menu');
    button.title = 'Find options';
    button.setAttribute('aria-expanded', 'false');
    button.append(icon());
    menu.hidden = true;

    const switches = OPTIONS.map(([id, label]) => {
      const checkbox = findbar.getElement(id), row = html('button', '');
      if (!checkbox) return null;
      row.setAttribute('role', 'switch');
      row.append(label, html('span', ''));
      row.addEventListener('click', () => checkbox.click());
      menu.append(row);
      return { checkbox, row };
    }).filter(Boolean);
    const refresh = () => {
      for (const { checkbox, row } of switches) {
        row.setAttribute('aria-checked', checkbox.checked);
        row.title = checkbox.getAttribute('tooltiptext') ?? '';
      }
    };
    // Also when something else changes them, like Ctrl+Enter for Highlight all
    const changes = new MutationObserver(refresh);

    const outside = e => { if (!findbar.contains(e.target)) close(); };
    const escape = e => {
      if (e.key !== 'Escape' || !findbar.contains(e.target)) return;
      e.preventDefault(); // only the menu: the next Escape closes the find bar
      e.stopPropagation();
      if (menu.contains(document.activeElement)) button.focus();
      close();
    };
    function open() {
      refresh();
      for (const { checkbox } of switches) changes.observe(checkbox, { attributes: true, attributeFilter: ['checked'] });
      window.addEventListener('mousedown', outside, true);
      window.addEventListener('keydown', escape, true);
      menu.hidden = false;
      menu.toggleAttribute('open', true);
      button.setAttribute('aria-expanded', 'true');
      findbar.toggleAttribute('uc-find-options-open', true);
    }
    function close() {
      changes.disconnect();
      window.removeEventListener('mousedown', outside, true);
      window.removeEventListener('keydown', escape, true);
      menu.toggleAttribute('open', false);
      button.setAttribute('aria-expanded', 'false');
      // Gone once it has slid back, unless it was opened again on the way
      Promise.allSettled(menu.getAnimations().map(slide => slide.finished))
        .then(() => { if (!menu.hasAttribute('open')) hide(); });
    }
    function hide() {
      menu.hidden = true;
      findbar.toggleAttribute('uc-find-options-open', false);
    }

    button.addEventListener('click', () => (menu.hasAttribute('open') ? close : open)());
    findbar.addEventListener('findbarclose', () => { close(); hide(); }); // at once, with the find bar
    // Keep the cursor in the text field, so you can go on typing
    for (const el of [button, menu]) el.addEventListener('mousedown', e => e.preventDefault());

    // In the container, Firefox hides the button by itself in Quick Find (the "/" key)
    button.hidden = findbar.findMode !== findbar.FIND_NORMAL;
    container.append(button);
    container.after(menu);
  }
})();

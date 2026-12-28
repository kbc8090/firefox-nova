// ==UserScript==
// @name           Tooltips
// @description    Makes Firefox's tooltips match its menus
// @include        main
// @ignorecache
// ==/UserScript==
//
// Firefox makes the tooltip for toolbar buttons itself and hides it from userChrome.css (a "tooltip"
// rule there only reaches the ones for web pages). Rules loaded at the same level as Firefox's own
// do reach it, and that takes a script. It can't see the theme's colours either, so those are
// looked up and set on it directly, again on every theme change.
//
// To change something, set it on :root in userChrome.css. These are the four, with their defaults:
//   --uc-tooltip-background   the menus' colour
//   --uc-tooltip-text         the theme's text colour
//   --uc-tooltip-border       the text colour at 20%
//   --uc-tooltip-radius       6px

(function () {
  'use strict';

  const BACKGROUND = 'var(--uc-tooltip-background, var(--lwt-accent-color, Menu))';
  const TEXT = 'var(--uc-tooltip-text, var(--lwt-text-color, MenuText))';
  const BORDER = 'var(--uc-tooltip-border, color-mix(in srgb, currentColor 20%, transparent))';
  const RADIUS = 'var(--uc-tooltip-radius, 6px)';

  const CSS = `
    @namespace url("http://www.mozilla.org/keymaster/gatekeeper/there.is.only.xul");
    tooltip {
      appearance: none !important;
      background-color: ${BACKGROUND} !important;
      color: ${TEXT} !important;
      border: 1px solid ${BORDER} !important;
      border-radius: ${RADIUS} !important;
      padding: 5px 9px !important;
    }`;
  const { windowUtils } = window;
  windowUtils.loadSheetUsingURIString('data:text/css,' + encodeURIComponent(CSS), windowUtils.AGENT_SHEET);

  // The toolbar buttons' tooltip, which Firefox keeps hidden under the window's root
  const buttonTooltip = () => InspectorUtils.getChildrenForNode(document.documentElement, true, false)
    .find(node => node.localName === 'tooltip' && node.isNativeAnonymous);

  function update() {
    const tooltip = buttonTooltip();
    if (!tooltip) return;
    const probe = document.createElement('div');
    probe.hidden = true;
    probe.style.cssText = `color: ${TEXT}; background-color: ${BACKGROUND}; border: 1px solid ${BORDER}; border-radius: ${RADIUS};`;
    document.body.append(probe);
    const now = getComputedStyle(probe);
    tooltip.style.setProperty('--uc-tooltip-background', now.backgroundColor);
    tooltip.style.setProperty('--uc-tooltip-text', now.color);
    tooltip.style.setProperty('--uc-tooltip-border', now.borderTopColor);
    tooltip.style.setProperty('--uc-tooltip-radius', now.borderTopLeftRadius);
    probe.remove();
  }

  // Firefox sends this just after it has put a theme on the window
  const later = () => requestAnimationFrame(update);
  window.addEventListener('windowlwthemeupdate', later);
  // Light/dark switch, for themes without colours of their own
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', later);
  document.readyState === 'complete' ? update() : window.addEventListener('load', update, { once: true });
})();

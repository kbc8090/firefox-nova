# Firefox Nova Tweaks

My personal Firefox setup: a tuned `user.js` built on [Betterfox](https://github.com/yokoffing/Betterfox), a `userChrome.css` / `userContent.css` that restyle Firefox's **Nova** interface (Firefox 161+), and eleven small [JavaScript tweaks](#scripts) for the things CSS can't do.

The theme follows whatever Firefox theme you use. Nova color themes, the new Classic themes, and older themes from addons.mozilla.org all get matching accents, menus and URL bar styling. With one of the scripts, [Theme Everywhere](#theme-everywhere), so do the parts of Firefox that themes normally leave out: Settings, the Library window, dialogs and sidebars. On top of that, it fine-tunes the tab strip: separators, animations and drag-and-drop. An optional **Chrome mode** reshapes the tab strip to look like Chrome's, an optional **Helium mode** gives the whole toolbar area the look of the [Helium](https://github.com/imputnet/helium) browser, an optional **rounded page frame** sits the page in a thin frame like Edge does, and the tab loading spinner can be switched to Chrome's or Edge's.

**Helium mode**, with the rounded page frame:

![Firefox in Helium mode: floating tab pills and one blue-to-purple gradient running through the tab strip, address bar and bookmarks bar](screenshots/helium-mode.png)

**Chrome mode**, with the rounded page frame:

![Firefox in Chrome mode: the selected tab flows into a teal toolbar with a fully rounded address bar](screenshots/chrome-mode.png)

The colors in both come from my add-on, [HeliumFox Colors](#heliumfox-colors). It's optional: everything here works with any Firefox theme.

<sub>Screenshots were taken with Firefox 162 on Linux, so the font isn't the one you'll see on Windows, and the window buttons are missing.</sub>

### Contents

- [Requirements](#requirements) · [Installation](#installation) · [Options](#options)
- [HeliumFox Colors](#heliumfox-colors), the matching theme add-on
- [Scripts](#scripts): [Options Menu](#options-menu), [Theme Everywhere](#theme-everywhere), [Theme Startup](#theme-startup), [Tooltips](#tooltips), [Menu Animation](#menu-animation), [Margin Scrollbar](#margin-scrollbar), [Scrollbar Arrows](#scrollbar-arrows), [Address Bar Complete](#address-bar-complete), [Address Bar Hover Hold](#address-bar-hover-hold), [Find Options](#find-options), [Tab Drag](#tab-drag), [Page Hold](#page-hold)
- [user.js](#userjs) · [userChrome.css](#userchromecss) · [userContent.css](#usercontentcss)
- [Rounded page frame](#rounded-page-frame) · [Chrome mode](#chrome-mode) · [Helium mode](#helium-mode)
- [Known limitations](#known-limitations) · [Credits](#credits)

---

## Requirements

- **Firefox 161 or newer** with the Nova interface. `user.js` sets `browser.nova.enabled` so the Nova-only rules always apply.
- **Windows.** Everything was built and tested on Windows 10. Most of it should work elsewhere, but it isn't tested.
- **`toolkit.legacyUserProfileCustomizations.stylesheets` set to `true`.** `user.js` handles this.
- **For the animations:** this `user.js` sets `ui.prefersReducedMotion` to `1`, which turns most of them off. Set it to `0` to have them, whatever Windows' "Animation effects" setting says. Remove the line to follow Windows, or to use the **Reduce motion** switch in the [Options Menu](#options-menu), which would otherwise be undone at every start.
- **For the scripts only:** [fx-autoconfig](https://github.com/MrOtherGuy/fx-autoconfig), a small loader. See [Scripts](#scripts). Everything else works without it.
- **Optional fonts:** [Inter](https://rsms.me/inter/) for add-on badges and the zoom indicator. Without it, Firefox falls back to the default font.

## Installation

1. Open `about:support` and click **Open Folder** next to **Profile Folder**.
2. Copy `user.js` into the profile folder itself.
3. Create a folder named `chrome` in the profile folder and copy in the files listed below.
4. Restart Firefox.
5. Optional: add the [scripts](#scripts).

```
<profile folder>/
├── user.js
└── chrome/
    ├── userChrome.css     # browser interface
    ├── userContent.css    # Settings, new tab and Firefox's other pages
    ├── Back.svg           # custom back icon (not used in Helium mode)
    ├── Forward.svg        # custom forward icon (not used in Helium mode)
    ├── back-mac.svg       # back icon for Helium mode
    ├── forward-mac.svg    # forward icon for Helium mode
    ├── reload-helium.svg  # reload icon (Brave's, resized to match the arrows)
    ├── reload-stop-helium.svg  # the pictures in between reload and stop, for the button's animation
    └── JS/                # the scripts (optional, need fx-autoconfig)
```

`gradient_purple_soft_4k.png` is a 4K purple gradient to use as a wallpaper if you like it. Nothing here needs it.

> **Note:** Firefox reapplies `user.js` every time it starts. If you change one of its prefs in `about:config`, the change is reverted on the next launch. Edit `user.js` instead.

## Options

The easiest way is the [Options Menu](#options-menu) script, which puts all of these in a panel on the toolbar. Without it, optional features are switched on with prefs. Add any of these to `user.js` (or flip them in `about:config`, where they apply live, without a restart):

```js
user_pref("userChrome.ui-chrome-mode", true);            // Chrome-style tab strip
user_pref("userChrome.ui-chrome-mode.tab-blend", true);  // selected tab gets some color: a fade (Classic) or a fade and glow (Nova)
user_pref("userChrome.ui-chrome-mode-v2", true);         // Chrome mode: another look for Nova's own themes
user_pref("userChrome.ui-helium-mode", true);            // Helium-style toolbar area (wins over Chrome mode if both are on)
user_pref("userChrome.ui-helium-mode-vibrant", true);    // Helium mode: selected tab and address bar take the theme's selected-tab color
user_pref("userChrome.ui-rounded-corners", true);        // rounded frame around the page, like Edge
user_pref("userChrome.ui-small-tabs", true);             // with many tabs open, they shrink down to just their icons, like in Chrome
user_pref("userChrome.ui-menu-icons", true);             // icons in the right-click menus, the main menu and panels
user_pref("userChrome.ui-chrome-throbber", true);        // Chrome / Helium loading spinner
user_pref("userChrome.ui-edge-throbber", true);          // Edge loading spinner (wins if both are on)
```

| Pref | What it does |
|---|---|
| `userChrome.ui-chrome-mode` | Chrome-style tab strip. See [Chrome mode](#chrome-mode). |
| `userChrome.ui-chrome-mode.tab-blend` | In Chrome mode, gives the selected tab some color. Classic and add-on themes fade from their own selected-tab color at the top into the nav bar. Nova themes get the same fade plus a soft glow behind the tab in the theme's accent, so it stands out on the bright end of the strip. See [Colors](#colors). Off: the selected tab is just the nav bar's color, like Chrome. |
| `userChrome.ui-chrome-mode-v2` | In Chrome mode, a second look for the default theme and the Nova color themes: the selected tab and toolbars are lighter than the tab strip instead of darker. Other themes look the same with it on. See [Alternate Nova look](#alternate-nova-look). |
| `userChrome.ui-helium-mode` | Helium-style toolbar area: one color from the tab strip to the bookmarks bar, with floating tab pills. See [Helium mode](#helium-mode). If Chrome mode is also on, Helium mode takes over and Chrome mode switches itself off. |
| `userChrome.ui-helium-mode-vibrant` | Only with Helium mode on. On Nova's Classic themes and add-on themes, the selected tab and the address bar (and their hovers) are mixed 40% toward the theme's own selected-tab color instead of a plain grey lift, and the toolbar background is blended 35% toward the nav bar color, so the theme's hue comes back. On Nova's Classic themes the address bar text is whitened 55% instead of 60%. The default theme and Nova color themes have no colored tabs to mix in, so there it leaves the gradient at full brightness instead of darkening it. |
| `userChrome.ui-rounded-corners` | A rounded frame around the page. Works with every mode. See [Rounded page frame](#rounded-page-frame). |
| `userChrome.ui-small-tabs` | With many tabs open, they keep shrinking down to just their icons, like in Chrome, and the tab strip scrolls much later. Works with every mode. See [Small tabs](#small-tabs). |
| `userChrome.ui-menu-icons` | Icons in the right-click menus, the main menu and panels. See [Menu icons](#menu-icons). |
| `userChrome.ui-chrome-throbber` | Chrome's loading spinner. See [Loading spinner](#loading-spinner). |
| `userChrome.ui-edge-throbber` | Edge's loading spinner. Takes priority if both spinner prefs are on. |

With none of them set, you get the normal compact tab strip and Firefox's own spinner.

The two modes follow the theme you pick. Here with two themes that come with Firefox:

| | Helium mode | Chrome mode |
|---|---|---|
| **Dark** | ![Helium mode with the Dark theme](screenshots/theme-dark-helium.png) | ![Chrome mode with the Dark theme](screenshots/theme-dark-chrome.png) |
| **Alpenglow** | ![Helium mode with the Alpenglow theme](screenshots/theme-alpenglow-helium.png) | ![Chrome mode with the Alpenglow theme](screenshots/theme-alpenglow-chrome.png) |

---

## HeliumFox Colors

[**HeliumFox Colors**](https://github.com/kbc8090/HeliumFox-Colors) is my own Firefox add-on, made to go with this setup. Pick a preset or any color, and the whole browser gets a matching theme, the way Helium and Chrome do it. It's what colors the two big screenshots at the top.

- **14 presets**, a custom hue slider, or one exact color of your own.
- **Light, dark, or following your system.**
- **Two-color gradients** behind the tab strip and toolbars.
- **Two looks:** in Chrome mode it switches by itself to **ChromeFox Colors**, a paler palette measured from Chrome's own themes. The rule it needs for that is already in this `userContent.css`.

Get it from its [GitHub page](https://github.com/kbc8090/HeliumFox-Colors), which has the install steps. Two of the scripts below go well with it: [Theme Startup](#theme-startup) starts Firefox in its colors, and [Theme Everywhere](#theme-everywhere) carries them into Settings, the Library, dialogs and sidebars.

---

## Scripts

Twelve small scripts in the `JS` folder. Each one fixes something CSS can't reach. They're separate and all optional, so take only the ones you like.

| Script | What you get | Needs |
|---|---|---|
| [Options Menu](#options-menu)<br>`options-menu.sys.mjs` | A toolbar button for switching the theme's looks and your scripts, instead of digging in `about:config` | this `userChrome.css` |
| [Theme Everywhere](#theme-everywhere)<br>`theme-everywhere.uc.js` | Settings, the Library, dialogs and sidebars in your theme's colors, instead of Firefox's standard ones | this `userChrome.css` and `userContent.css` |
| [Theme Startup](#theme-startup)<br>`theme-startup.sys.mjs` | Firefox opens in your add-on's theme, without showing another one first | a theme add-on, such as HeliumFox Colors |
| [Tooltips](#tooltips)<br>`tooltips.uc.js` | Tooltips that match your menus, all of them | |
| [Menu Animation](#menu-animation)<br>`menu-animation.uc.js` | Right-click menus that open as smoothly as the main menu | |
| [Margin Scrollbar](#margin-scrollbar)<br>`margin-scrollbar.uc.js` | Throw the mouse to the edge of the window and drag: you've got the scrollbar | `userChrome.ui-rounded-corners` |
| [Scrollbar Arrows](#scrollbar-arrows)<br>`scrollbar-arrows.uc.js` | A scrollbar like Edge's, with solid arrows and a thumb that reacts to the mouse | the scrollbar lines in `user.js` |
| [Address Bar Complete](#address-bar-complete)<br>`urlbar-complete.sys.mjs` | Type `wor`, press Enter, and you're at Wordle, like in Chrome. The site's favicon shows in the address bar as you type | |
| [Address Bar Hover Hold](#address-bar-hover-hold)<br>`urlbar-hover.uc.js` | An address bar that doesn't change color by itself after you press Enter | this `userChrome.css` |
| [Find Options](#find-options)<br>`find-options.uc.js` | Match case, whole words and the other search options, one click away in the find bar | this `userChrome.css` |
| [Tab Drag](#tab-drag)<br>`tab-drag.uc.js` | Tabs that stick to the mouse and can be dragged across the whole tab strip | |
| [Page Hold](#page-hold)<br>`page-hold.uc.js` | No empty flash between two pages | |

### Installing the scripts

Firefox doesn't load scripts like these by itself, so they need a loader: [fx-autoconfig](https://github.com/MrOtherGuy/fx-autoconfig) by MrOtherGuy.

1. Download fx-autoconfig (**Code → Download ZIP**) and unzip it.
2. Copy what's **inside** its `program` folder (`config.js` and `defaults`) to where `firefox.exe` is, normally `C:\Program Files\Mozilla Firefox\`.
3. Copy what's **inside** its `profile` folder to your profile folder. Its `chrome` folder merges with the one you already have.
4. Copy the scripts you want into `chrome\JS`.
5. Open `about:support`, click **Clear startup cache…** and let Firefox restart.

To turn a script off, use the **Scripts** page of the [Options Menu](#options-menu) or **Tools → userScripts** in the menu bar (right-click the tab strip and tick **Menu Bar** to show it), or take its file out of the `JS` folder. Then restart.

> **Good to know**
> - Scripts like these can do anything Firefox can, so only add ones you trust. None of these twelve goes online.
> - They lean on Firefox's internals, so a big update can break one. If something acts up after an update, take them all out, then put them back one at a time.

### Options Menu

| Helium mode | Chrome mode | The Scripts page |
|---|---|---|
| <img src="screenshots/options-panel-helium.png" width="260" alt="The options panel open below its toolbar button in Helium mode, with buttons for the look and the loading spinner, and switches"> | <img src="screenshots/options-panel-chrome.png" width="260" alt="The same panel in Chrome mode"> | <img src="screenshots/options-panel-scripts.png" width="260" alt="The Scripts page of the panel, with a switch for each script and buttons to restart, open the folder and check for updates"> |

Adds a paintbrush button to the toolbar. It opens a small panel with all the theme's [options](#options), so you can try a look with one click. Changes show right away, in every window.

**In the panel:**

- **Look:** normal, Chrome mode or Helium mode, each with its own extra color option. With Chrome mode and one of Nova's own themes, there's also **Alternate Nova look** (see [Alternate Nova look](#alternate-nova-look)).
- **HeliumFox Colors:** opens or closes the [add-on](#heliumfox-colors)'s sidebar. It only shows if you have the add-on, and says ChromeFox Colors in Chrome mode.
- **Loading spinner:** Firefox's, Chrome's or Edge's.
- **Rounded frame, [Small tabs](#small-tabs), [Menu icons](#menu-icons) and Reduce motion** switches. Reduce motion also tells websites you want less movement.
- **Scripts:** a second page with a switch for each script. Switching one needs a restart, and **Restart to apply** lights up when it does. **Open folder** shows your scripts, and **Check for updates** looks for a new fx-autoconfig (you only hear back if there is one).
- **Clear startup cache & Restart:** makes Firefox pick up scripts and CSS you changed. It asks first.

**Good to know:**

- **Leave these options out of `user.js`** if you use the panel. `user.js` wins at every start and would undo your choice.
- The Options Menu isn't in its own list of scripts, since switching it off would take the panel away. Use **Tools → userScripts** for that.
- Move or remove the button like any other, with **Customize toolbar**.

### Theme Everywhere

Firefox themes normally stop at the toolbar. Open Settings, the Library or a dialog, and you're back to Firefox's standard colors. This script passes your theme's colors on to the rest of Firefox, and they change along when you switch themes. The History sidebar, for example:

| Without | With |
|---|---|
| <img src="screenshots/theme-everywhere-without.png" width="350" alt="The History sidebar in a purple theme, with a blue search box outline and a blue button"> | <img src="screenshots/theme-everywhere-with.png" width="350" alt="The same sidebar with the search box and button in the theme's own purple"> |

It covers:

- **Sidebars** and their right-click menus
- **[Settings](#settings-add-ons-and-other-firefox-pages)**, add-ons, the new tab page and Firefox's other `about:` pages
- **The [Library window](#library-window)**, with your bookmarks, history and downloads
- **[Dialogs](#dialogs)**, such as confirm boxes and website prompts
- **The screenshot bar**, with Copy and Download, that shows on the page when you take a screenshot

**To change the look,** edit `userChrome.css` or `userContent.css`; the script only hands over the colors. The screenshot bar is the one exception: its look is in the script, under `OVERLAY_CSS`.

### Theme Startup

If an add-on makes your theme, Firefox starts in a different one and switches a moment later. This script remembers your add-on's last theme and has it ready before the first window appears.

- **Works with** any add-on that themes the whole browser, such as HeliumFox Colors or Firefox Color.
- **Forgets by itself** when you turn the add-on's colors off or pick another theme.
- **Where it's kept:** in `theme-startup.json` in your profile folder.
- **If you remove it** and don't use this `user.js`, reset `browser.startup.blankWindow` in `about:config`, since the script may have turned it off.

### Tooltips

Gives every tooltip in Firefox the colors of your menus. That includes the ones on toolbar buttons, which `userChrome.css` can't change. They follow your theme, also when you switch themes or go from light to dark.

It works by itself, with or without the rest of this setup. To change something, set any of these on `:root` in `userChrome.css`:

| Variable | What it sets | Default |
|---|---|---|
| `--uc-tooltip-background` | background | the menus' color |
| `--uc-tooltip-text` | text | the theme's text color |
| `--uc-tooltip-border` | border | the text color at 20% |
| `--uc-tooltip-radius` | corners | `6px` |

### Menu Animation

Firefox animates its main menu, but right-click menus just pop up. This script gives right-click menus, submenus and bookmark folders the same animation.

- **They open from where you clicked:** right-click menus grow out of the mouse pointer, submenus out of their row, and bookmark folders out of their button.
- **It doesn't slow you down:** pick something and the menu closes at once.
- **It's Firefox's own animation,** so the speed always matches. Turn off "Animation effects" in Windows and they all stop together.

| Helium mode | Chrome mode |
|---|---|
| <img src="screenshots/helium-context-menu.png" width="300" alt="A right-click menu in Helium mode"> | <img src="screenshots/chrome-context-menu.png" width="300" alt="A right-click menu in Chrome mode"> |

### Margin Scrollbar

<img src="screenshots/margin-scrollbar.webp" width="380" alt="The mouse pointer in the thin gap to the right of the scrollbar, dragging the page up and down">

With the [rounded page frame](#rounded-page-frame) on, there's a thin gap between the scrollbar and the edge of the window. Throw the mouse to the edge, and you miss the scrollbar. This script makes the gap part of the scrollbar, like in Edge: drag it, click it, click the arrows or use the mouse wheel there. The scrollbar also lights up as you come near.

- **Smooth on heavy pages too:** it's Firefox's own scrolling. The script only presses the real scrollbar for you.
- **Works for scrollbars inside a page** as well, if they sit at the right edge.
- **No gap, no change:** without a gap beside the page, it does nothing.

### Scrollbar Arrows

| Firefox's own | With the script | Hovered | Pressed | Light pages | Hovered | Pressed |
|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| <img src="screenshots/scrollbar-firefox.png" width="90" alt="Firefox's own scrollbar arrow, a thin chevron"> | <img src="screenshots/scrollbar-dark-rest.png" width="90" alt="A solid triangle arrow above a grey thumb"> | <img src="screenshots/scrollbar-dark-hover.png" width="90" alt="The thumb slightly lighter"> | <img src="screenshots/scrollbar-dark-pressed.png" width="90" alt="The thumb much lighter"> | <img src="screenshots/scrollbar-light-rest.png" width="90" alt="The scrollbar on a light page"> | <img src="screenshots/scrollbar-light-hover.png" width="90" alt="The thumb slightly darker"> | <img src="screenshots/scrollbar-light-pressed.png" width="90" alt="The thumb much darker"> |

Swaps Firefox's thin scrollbar arrows for solid triangles shaped like Edge's, and makes the thumb change shade when you hover or press it.

- **Fits the page:** there are separate shades for dark and light pages. If a site colors its own scrollbar, those colors stay and the arrows match them.
- **Fits your sizes:** the arrows scale with the scrollbar width and thumb size set in `user.js`.
- **To change the shades,** edit the `DARK` and `LIGHT` lines at the top of the file.

### Address Bar Complete

Firefox only completes addresses that *start* with what you typed, so `wor` never gets you to `nytimes.com/games/wordle`. With this script it does, like in Chrome: it also looks at the other words in the address, and at the page's name. Type a few letters, press Enter, and you're there.

**You see where you're going:** as you type, the site's favicon shows in the address bar itself, on the top row, like in Chrome and Helium. Firefox only shows it in the list below. When the script completes a word, the page's address stands next to it, in the accent color. And a bookmark keeps its star when it's the first row of the list. Firefox leaves it out when it completes the address itself.

![The open address bar: "alb" is completed to "album" on the top row, with the page's favicon in front and its address beside it](screenshots/chrome-address-bar.png)

**How it picks a page:**

1. The page you picked most after typing the same letters
2. A site whose address starts with them
3. A bookmark, or a page you visited at least 3 times, if a word in its address or the start of its name matches

If nothing fits, Enter searches like before.

**Getting the page you want:**

- **Pick it from the list once,** and from then on those letters go there. The one exception: a word from the middle of a page's name never beats a site that starts with what you typed.
- **Bookmark it.** A bookmark goes before the pages inside it: with `reddit.com/r/browsers` bookmarked, `browsers` goes there and not to an old thread. And if another bookmark fits what you typed, it's the second row, one Tab away.
- **End with a slash** if the word is complete. When `firefox` goes to `reddit.com/r/FirefoxCSS`, `firefox/` goes to `reddit.com/r/firefox`. If several pages fit, the one you use most wins.
- **A site's own name** means its front page, unless you picked another page for it.

**When you don't want it:**

- **To search instead,** press Backspace or Space before Enter, or go down to the search row.
- **To get rid of a completion,** delete it three times in a row. Firefox then leaves that site's pages alone for two days. That's Firefox's own rule, and needs `browser.urlbar.autoFill.adaptiveHistory.enabled` on.
- **To make it pickier,** raise `MIN_CHARS` or `MIN_VISITS` at the top of the file.

**Straight to the page:** Firefox keeps the address bar focused until you let go of Enter. With this script it leaves the address bar as soon as the page starts loading, for searches and typed addresses too. Firefox waits so that no page can catch that key press; the script keeps your keys away from the page until you let go of Enter, so that stays safe.

It only reads the bookmarks and history on your PC. Nothing is sent anywhere.

### Address Bar Hover Hold

Press Enter while the mouse happens to rest on the address bar, and Firefox suddenly gives the bar its hover color. With this script the bar stays calm until you really move the mouse, like in Chrome.

### Find Options

| Helium mode | Chrome mode |
|---|---|
| ![The find bar in Helium mode, with four switches in a small menu under it](screenshots/helium-find-options.png) | ![The find bar in Chrome mode, with four switches in a small menu under it](screenshots/chrome-find-options.png) |

`userChrome.css` hides Firefox's search options to keep the find bar small. This script adds a button that brings them back as switches: **Highlight all**, **Match case**, **Match diacritics** (so `resume` doesn't find `résumé`) and **Whole words**.

- **Keep typing:** the menu stays open while you type or go through the matches. The button, Escape or a click on the page closes it.
- **Firefox does the work:** the switches press Firefox's own hidden checkboxes. Firefox remembers Highlight all and Whole words, but Match case and Match diacritics only count for the tab you're in.
- **Slides open and shut** like the address bar's dropdown, or just appears and disappears with reduced motion.
- **Without the script** the find bar stays exactly as it was.

### Tab Drag

Firefox stops a dragged tab at the + button, and in a quick drag the tab lags behind the mouse and then jumps. With this script the tab follows the mouse right away, and you can drag it across the whole tab strip, like in Chrome, Edge and Helium. The + button moves out of the way and slides back when you let go.

- **You can still pull a tab out,** to drop it in another window or make a new one.
- **Smoother with fast mice:** Firefox redoes the tab strip every time the mouse reports, up to 1000 times a second. The script does it once per frame.
- **Quicker when you let go:** Firefox first puts the tab in its new place, and the tab stands still until that's done. Here it slides right away, and Firefox does its part after the slide.
- **Let go early** and the other tabs finish their slide, like in Chrome.
- **In Chrome mode,** the nav bar's rounded corner goes square when you drag the selected tab over the first pinned tab's icon, so the tab's curve meets it cleanly. This needs the `userChrome.css`.
- **With reduced motion on,** the tab you drop still slides into place, like in Chrome and Helium. This needs the `userChrome.css`.
- **Closing half of a split view** no longer shrinks all the other tabs until the mouse leaves the strip.
- **Closing [small tabs](#small-tabs) one after the other:** the next close button stays right under the mouse.
- **Works without this `userChrome.css`,** and the CSS works without the script: you then get the same animations with Firefox's own dragging.

**What stays Firefox's own:** pinned tabs, vertical tabs, right-to-left layouts and a tab strip that's full enough to scroll keep Firefox's limits. Tab groups, several tabs at once and dragging with Ctrl held down still go through Windows' drag and drop, so those can start a little later.

<details>
<summary>How it works</summary>

Firefox hands every dragged tab to Windows' drag and drop, which takes a moment to start. Over the tab strip and the address bar's row, the script moves the tab itself instead. Pull the tab further out and Windows takes over.

Firefox also makes a small picture of the page for every drag. The script only lets it when you can see that picture: outside the tab strip, with `nglayout.enable_drag_images` on.

</details>

### Page Hold

Going from one page to another, Firefox can show an empty window for a moment before the new page draws. This script keeps the old page on screen until the new one is ready.

- **Only where it's needed:** Firefox already does this for some pages, and the script covers the rest. Links that open in a new tab are left alone, and so are links within the same site on a page with a video.
- **Nothing is saved:** what you see is a picture of the old page. It stays in memory and is thrown away once the new page has drawn.
- **Exact on Windows:** Windows itself is asked for a copy of the window, video included, so nothing moves as you leave. If a site answers before that's in, its page waits for it, usually for less than a tenth of a second. If the copy fails, the page draws itself again, which can be very slightly off.
- **On very heavy pages** a quick click on a link can register slightly later, because the picture is taken as you press. If links feel slow, turn this one off first.

---

## user.js

Based on Betterfox's four sections (Fastfox, Securefox, Peskyfox, Smoothfox), adjusted for a desktop with a dedicated GPU, a 240Hz monitor and a fast connection. Overall it favors speed and a clean interface. Privacy settings are strict where they don't break sites.

### Performance (Fastfox)
- **GPU rendering:** WebRender forced on, with the layer compositor, precached shaders, and GPU-accelerated canvas with larger canvas caches.
- **Font rendering:** ClearType tuned (gamma, contrast, rendering mode) for crisper text on Windows.
- **Caching:** bigger image cache, immediate image decoding (no flash between pictures in galleries), and longer media read-ahead.
- **Networking:** more connections per server, larger DNS cache, faster TLS session reuse, HTTP/3, and speculative loading (DNS prefetch, preconnect on hover, and speculation rules, which let a site load its next page in advance).
- **Media and formats:** JPEG XL, WebCodecs H.265 and WebGPU enabled.
- **Processes:** 8 content processes. Windows "efficiency mode" throttling is disabled for background tabs, and the foreground tab's main thread is raised in priority.
- **Frame rate:** follows the monitor's refresh rate (`layout.frame_rate = -1`).

### Privacy and security (Securefox)
- **Tracking protection:** Enhanced Tracking Protection set to Strict, with a few social sites exempted so embeds keep working.
- **Encrypted DNS:** DNS over HTTPS in strict mode (`network.trr.mode = 3`). Lookups never fall back to plain DNS.
- **Connections:** HTTPS-Only: a site without HTTPS shows a warning page first, with a button to continue anyway. Certificate revocation uses CRLite instead of OCSP, TLS 0-RTT is disabled, and mixed content is blocked or upgraded.
- **Privacy signals:** Global Privacy Control enabled, and cross-origin referrers trimmed.
- **Data collection:** telemetry, studies, Normandy, Nimbus rollouts and crash report auto-submission all off.
- **Permissions:** geolocation off (BeaconDB set as the provider if it's ever enabled), and notification requests denied by default.
- **Forms and files:** saved addresses and credit cards off, PDF scripting off, and downloads go to a temp folder first.

### AI features and clutter (Peskyfox)
- **AI features blocked:** the AI controls, the ML engine, the AI chatbot sidebar and menus, link previews, smart tab groups and "smart window".
- **Promos off:** sponsored content, VPN promos, add-on and feature recommendations, and the welcome and upgrade pages. Firefox's built-in VPN is turned off too (`browser.ipProtection.enabled`).
- **URL bar:** trimmed to the essentials. No trending, weather, Wikipedia, Yelp or quick suggestions, and no top sites. Calculator and unit conversion stay on, and right-clicking a result offers "Open in New Tab", "New Window" and so on.
- **New tab page:** top sites, stories, weather and sponsored items off.
- **Tabs:** tab groups off, the hint for pinning a tab by dragging effectively disabled (a 50-second delay), tab hover previews without the page picture, unloaded tabs faded out, and Ctrl+Tab ordered by recent use.
- **Fullscreen:** no transition animation and no warning popup.

### Interface prefs
Nova enabled, compact density available, 15px GTK-style scrollbars with arrow buttons (also on sites that ask for thin ones), no sidebar slide animation, a minimum tab width of 57px (not used with [Small tabs](#small-tabs) on), a 600ms delay for tooltips and tab previews, and the Alt key no longer focusing the menu bar.

### Smooth scrolling (Smoothfox)
Tuned to scroll like Chrome, Edge and Helium.

- **Same distance:** one click of the mouse wheel moves the page as far as it does there, about 33px for each line in Windows' mouse settings (`mousewheel.default.delta_multiplier_y` at `196`). That's at 100% zoom with Windows' default font. Firefox goes by the height of a line of text, so the distance changes with zoom and font. Chrome's doesn't.
- **Same feel:** Firefox's physics-based scrolling ("MSD") is off. Its simpler curve is set to speed up and slow down nearly like Chrome's, and a click takes 100 to 162ms, shorter when you scroll fast.
- **Keyboard:** the arrow keys, Page Up, Page Down, Space, Home and End take 150ms.

### Things to be aware of
- **Strict encrypted DNS:** with `network.trr.mode = 3`, sites won't load at all if the DNS-over-HTTPS provider is unreachable, for example on some captive-portal Wi-Fi. Set it to `2` to allow a fallback.
- **Pages kept for Back:** `docshell.shistory.bfcache.allow_unload_listeners` is off, so sites that need to know when you leave them always do. Turn it on to keep more pages ready in memory, which means less flashing and a faster Back button.
- **Dragging the scrollbar:** `slider.snapMultiplier` is set to `50`. If you pull the mouse very far sideways while dragging, the page jumps back to where you started. `0` turns that off.
- **IPv6 is disabled.**
- **Hardware video:** `media.wmf.zero-copy-nv12-textures-force-enabled` forces a hardware video path that isn't enabled for every GPU by default. Remove it if videos glitch.
- **Leftover MaterialFox block:** the commented-out MaterialFox section is from an older setup and isn't used. Leave it commented out: it also contains `userChrome.ui-rounded-corners`, which now controls the [page frame](#rounded-page-frame).

---

## userChrome.css

### Theme-aware colors
The goal is that any theme looks intentional, with no stray Windows accent color.

- **Nova color themes** (Sun, Spark, Flame, Dusk, Lagoon and the rest): an accent color is generated from the theme's own frame color by shifting its hue and boosting its saturation. Teal and green themes get their own tuning. That accent replaces the Windows system accent on focus rings, toggles, buttons, checkboxes, progress bars, and the bookmark star and download "done" icons.
- **Classic and add-on themes:** use the theme's own focus color when it has one. Otherwise they fall back to the classic Firefox teal.
- **Classic themes' URL bar:** the dark `#161616` URL bar is replaced with the theme's top bar color.
- **Nova color themes' URL bar:** its thin border matches the line between the toolbars and the page, instead of a dark gray. Firefox painted the field's dark fill under the see-through border; the fill now stops inside it (except while hovered, focused or open).
- **Hover and selection:** URL bar, find bar and bookmark-editor fields get a soft tinted hover. Text selection is tinted with the accent.
- **Content area:** the area behind web pages matches the tab strip, so there's no white flash while a page loads and new tabs don't flash the toolbar color first.

### Tab strip
- **Size:** a compact 32px strip with 27px tabs, a 209px maximum tab width and 8px rounded tab backgrounds.
- **Pinned tabs:** 40px wide with centered icons.
- **Close buttons:** only shown on the selected and hovered tabs, with a smaller click target. They stay usable on very narrow tabs.
- **Split view:** the two tabs line up with the others and show the way each browser draws them: one merged tab with two titles in Chrome mode, two pills side by side in Helium mode, and one box around the pair in the default mode.
- **Vertical tabs:** Firefox's own layout with 8px corners, and in Helium mode the same pills as the normal tab strip.
- **Tab label:** the "Playing" / "Muted" text is hidden, and unselected tabs have slightly dimmer text.
- **Loading:** see [Loading spinner](#loading-spinner). When a page finishes, its icon pops in with a small bounce.
- **Tooltips:** tab tooltips and hover previews are hidden.

### Small tabs
Turned on with `userChrome.ui-small-tabs` (see [Options](#options)), or the **Small tabs** switch in the [Options Menu](#options-menu). Off by default.

Firefox makes your tabs narrower with each one you open, but stops early and then starts to scroll. With this on they go on shrinking, like in Chrome, down to just the site's icon. In a 1920px wide window about 67 tabs fit, instead of about 30. It works in the default look, Chrome mode and Helium mode.

![Chrome mode and Helium mode with 12, 20 and 30 tabs: first the titles get shorter, then only the icons are left and the separators are gone](screenshots/small-tabs.png)

As you open more tabs (the sizes are those of the tab's background):

- **Wide tabs** look the same as without it.
- **Under 56px:** the icon glides to the middle and squeezes the title out. Pointing at a tab you haven't selected no longer shows a close button, so you can't close it by accident.
- **Under 48px:** the title and the separators are gone, and the gaps between the tabs close to 2px.
- **At 24px** they stop, and from there the tab strip scrolls as usual.
- **The selected tab** shrinks along, but stops at 32px. Under 48px it only has its close button, like in Chrome.

**Good to know:**

- **To change the smallest sizes,** edit the two settings at the top of the Small tabs block in `userChrome.css`. With `--uc-tab-smallest-selected` at `52px`, the selected tab always keeps its icon next to the close button.
- **Sound:** a small tab that plays sound shows the speaker in place of its icon, and the selected one the speaker and the close button for as long as both fit. To mute a tab that's too small for that, right-click it.
- **Double clicks are safe:** selecting a small tab puts its close button right under the mouse. So the button takes no clicks for the first 0.35 seconds.
- **Closing several in a row** works best with the [Tab Drag](#tab-drag) script, which keeps the next close button under the mouse.
- **Split views** don't shrink to icons.

### Tab separators
Thin 1px separators drawn with pseudo-elements, built to behave like part of the tabs rather than fixed lines:
- **Hover and selection:** they disappear around the selected and hovered tabs and reappear instantly.
- **Closing:** they stay hidden while a neighboring tab closes, so they never flash.
- **Pinned divider:** the line between pinned and normal tabs has its own rules, including when the tab strip is overflowing. It hides while the first normal tab is closing, or while you drag another tab into first place. When a tab slides into first place, or back to it, it brings the line along, also if you let go halfway.
- **Dragging:** separators slide along with the tabs in both directions, even when you change direction mid-drag. When you drop, they hand back to the normal separators on the exact same pixel, with no flicker.

### Tab animations
- **Open and close:** quicker than Firefox's default (90ms and 80ms) on a Material-style curve.
- **Dragging and dropping:** the other tabs move aside, and a dropped tab slides into place, with Chromium's timing (200ms) and curve. They set off in the same frame, too: CSS normally spends the first frame of a slide standing still, and the `-7ms` in that rule skips it (that's for 144 Hz; use `-17ms` for 60 Hz or `-4ms` for 240 Hz). In a quick drag, the first tabs you pass no longer jump, and the others no longer come in late when you let go early. All of this is CSS. With reduced motion on, the other tabs jump to their new place, like in Chrome and Helium; the dropped tab still slides if you use the [Tab Drag](#tab-drag) script.
- **Drag overshoot:** a 27px overshoot zone lets you drag a tab slightly past the last tab, over the + button. To drag it all the way across, add the [Tab Drag](#tab-drag) script.
- **Fixes:** corrects Firefox's 1px jump when dragging the last tab, and makes the + button keep up when tabs close.

### Loading spinner
Three styles, picked with prefs (see [Options](#options)). Both custom spinners use the theme's focus color, and keep turning while a heavy page keeps Firefox busy.

| Chrome / Helium | Edge |
|---|---|
| <img src="screenshots/spinner-chrome.webp" width="306" alt="A tab with a growing and shrinking arc turning around the site's icon"> | <img src="screenshots/spinner-edge.webp" width="345" alt="A tab with five dots orbiting"> |

- **Firefox's own** (no pref set).
- **Chrome / Helium** (`userChrome.ui-chrome-throbber`): taken from Chromium's source. The arc keeps growing to 270° and shrinking to a dot as it turns, with Material easing, which gives it a "weighted" feel. It's a 16px ring with a 2px stroke. The site's icon shows inside it as a 10px circle. When the page finishes, the circle opens out into the full square icon, like Chrome.
- **Edge** (`userChrome.ui-edge-throbber`): five dots orbiting like the Windows progress ring, which Edge uses for its tabs. The timing was matched to frame-by-frame recordings of Edge to within about 2°, then sped up from Edge's 4.32s loop to 3.8s. Like Edge, no icon shows inside while loading.

**The reload/stop button** has an animation too. It's always on, whichever spinner you use. Press it and the reload icon curls up into the X, then unwinds again when the page is done. How it works is under [Everything else](#everything-else).

<img src="screenshots/reload-stop.webp" width="340" alt="The reload button is pressed, its icon curls up into an X while the page loads, and unwinds into the reload icon again">

### URL bar and dropdown

| Helium mode | Chrome mode |
|---|---|
| ![The open address bar in Helium mode: "alb" is completed to "album", with the page it opens beside it](screenshots/helium-address-bar.png) | ![The open address bar in Chrome mode: "alb" is completed to "album", with the page it opens beside it](screenshots/chrome-address-bar.png) |

- **Selection:** a taller, Chrome-like text selection highlight, using a font with adjusted line metrics.
- **Placeholder:** the "Search with Google or enter address" text is hidden.
- **Hover:** fades in over 180ms on Chrome's Material 3 easing curve. Hovering an icon inside the bar (the trust panel or page actions) fades the bar back over 240ms. The bookmark editor's fields use the same curve.
- **Nova themes:** the dropdown reuses the toolbar's gradient with a subtle accent sweep.
- **Opens fast:** the dropdown rolls out in 230ms on Material Design's curve for things that enter the screen, or instantly with reduced motion. `browser.urlbar.delay` at `0` in `user.js` makes all its rows show together. Without that, Firefox shows one row and adds the rest a moment later.
- **Results:** tighter rows and no badge on history results. The dropdown is as tall as its results; set how many with `browser.urlbar.maxRichResults`.
- **Chrome mode** has a dropdown like Chrome's: taller rows, and a quiet highlight that runs from edge to edge, with an accent bar at the left. The sizes are at the top of that block in `userChrome.css` (`--uc-drop-...`).
- **Shape:** slightly tighter corner rounding than Nova's defaults.
- **Site identity:** the site identity box is hidden on normal secure pages, leaving room for the trust panel icon.
- **Permissions icon:** hidden until you open the trust panel (shield icon), then it slides out next to it so you can click it. Other notification icons, such as DRM, stay visible.

### Menus and panels
- **Backgrounds:** context menus and panels follow the theme.
  - **Default theme:** a gradient ring like the selected tab.
  - **Nova themes:** a shared dark surface made from the toolbar's gradient and the accent.
  - **Older themes:** the theme's frame color.
- **Shape and states:** soft shadows, 8px corners, consistent hover and active states, and disabled items that don't react to the mouse.
- **Context menus:** cleaned up. No Send to Device, Share, Strip on Share, send image or video, or "Add search engine". The address bar's "Paste and Go" always has its name, where Firefox sometimes leaves it blank.
- **Panel headers:** fade from the address bar's color at the top to nothing at the separator, which runs to the panel's edges.
- **Trust panel (shield icon):** compacted, with an accent border, and a "No trackers blocked on this site" message when the list is empty.
- **Site permissions popup:** the "Allowed ×" buttons have a soft fill instead of an outline.
- **Bookmark editor:** its fields and folder dropdown match the address bar: same color, height, corners, hover, focus ring and tall text selection.
- **Downloads:** themed panel with tidier spacing, and a toolbar progress ring that glides instead of jumping.

| Helium mode | Chrome mode |
|---|---|
| ![The bookmark editor in Helium mode](screenshots/helium-bookmark-editor.png) | ![The bookmark editor in Chrome mode](screenshots/chrome-bookmark-editor.png) |

### Menu icons

Turned on with `userChrome.ui-menu-icons` (see [Options](#options)), or the **Menu icons** switch in the [Options Menu](#options-menu). Off by default.

| Right-click menu | Main menu |
|---|---|
| <img src="screenshots/menu-icons-context.png" width="242" alt="The right-click menu of a tab in dark blue, with an icon in front of every row"> | <img src="screenshots/menu-icons-main.png" width="336" alt="Firefox's main menu in teal, with an icon in front of every row"> |

- **Where:** the right-click menus, the main menu and its pages, the bookmarks button's menu, the Library's menus, and panels such as site information, List all tabs, tab groups and your account.
- **Lined up:** the text starts at the same place in every row of a right-click menu, with or without an icon. Something that's ticked shows its checkmark instead.
- **Colors:** the icons take the menu's text color, and fade with it when a row is greyed out.
- **The icons** are nearly all Firefox's own. The rest are from Microsoft's Fluent set and are written into `userChrome.css`, so there are no extra files. Those need `svg.context-properties.content.enabled`, which `user.js` turns on.
- **Opening:** with icons on, menus fade and slide in but don't grow, because growing made the icons jump at the end.
- **Without icons:** the old menu bar (File, Edit, View and so on), and a few rows that had no fitting one.
- **To change or drop one,** find its `url()` in the Menu icons block in `userChrome.css`. The comment at the top explains how.

### Sidebars
- **Search fields** in the Bookmarks and History sidebars match the address bar. For the exact theme colors, add [Theme Everywhere](#theme-everywhere).
- **Neutral highlights:** hovered and selected rows use a light tint of the text color instead of Firefox's purple.
- **Spacing:** a shorter header, rounded top corners on the list, and both sidebars lined up the same way.

### Find bar and status panel

| Helium mode | Chrome mode |
|---|---|
| ![The find bar in Helium mode](screenshots/helium-find-bar.png) | ![The find bar in Chrome mode](screenshots/chrome-find-bar.png) |

- **Find bar:** a floating, rounded card in the top-right of the page. It's themed like the menus (on Classic and add-on themes, the nav bar's color), opens and closes instantly, and only shows the controls you actually use. The [Find Options](#find-options) script adds a button for the rest.
- **Find bar's text field:** made to match the address bar: same color, 28px height, 1px border and 8px corners, the same hover tint fading in on the same 180ms curve, the same 2px focus ring, and the same tall text selection.
- **Match count:** the numbers are bold, and the count flashes in the accent color when the search wraps around to the start.
- **Status panel:** the link and loading label in the bottom-left uses the same styling.

### Library window

The window with your bookmarks, history and downloads (Ctrl+Shift+O). Its colors come from [Theme Everywhere](#theme-everywhere); without the script it keeps Firefox's own.

| Helium mode | Chrome mode |
|---|---|
| ![The Library window in Helium mode, in dark blue](screenshots/library-helium.png) | ![The Library window in Chrome mode, in teal](screenshots/library-chrome.png) |

- **Search field:** matches the address bar in every mode: same height, corners, font, hover fade and focus ring.
- **List on the left:** like the one in Settings, with a short accent bar beside the folder you're in, and its icon and all the arrows in a soft accent color.
- **Boxes:** the left side, the bookmark list and its details sit in matching rounded boxes with a soft shadow. Drag the gap between the two sides to resize them.
- **Rows:** compact, with faint stripes, and the icons line up under the column's name.
- **Details:** the fields match the address bar too.
- **Sizes:** row heights and spacing are the `--uc-lib-…` values at the top of the Library section in `userChrome.css`.

### Dialogs

Confirm boxes, website prompts, sign-in boxes, the bookmark dialogs, "Delete browsing data", "Removing cookies and site data", the print window, Page Info, "About Firefox", "Set desktop background" and the "open or save this file?" window. The colors need [Theme Everywhere](#theme-everywhere) here as well.

| Helium mode | Chrome mode |
|---|---|
| ![A confirm box in Helium mode](screenshots/dialog-helium.png) | ![The Delete browsing data dialog in Chrome mode](screenshots/dialog-chrome.png) |

- **Shape:** 8px corners, a thin outline and a deeper shadow. The main button takes the accent color.
- **Opening:** they fade in while settling from slightly too big.
- **Page Info** gets flat icons instead of the old colored ones, and boxes like the ones in Settings. The picture preview on its Media tab takes the theme's color too.

### Everything else
- **Icons:** custom back and forward icons (`Back.svg`, `Forward.svg`; Helium mode uses `back-mac.svg` and `forward-mac.svg` instead), and Brave's reload icon (`reload-helium.svg`), sized to the same 14px so all three line up.
- **Reload/stop button:** works like Helium's, in every mode, in plain CSS. The reload icon curls up into the X and unwinds again, 300ms each way, but only after you pressed the button yourself. Any other page load just swaps the icons. While the mouse stays on the button after a press, it waits half a second before it becomes the X, so a double click can't stop the page. If the page finishes with the mouse on the X, the X stays, greyed out, for 1.35 seconds or until you move away. The movement comes from Chromium's own animation file, redrawn for these two icons (`reload-stop-helium.svg`). With "Reduce motion" on, the icons just swap.
- **Toolbars:** rounded top corners on the navigation bar, and adjusted bookmarks toolbar spacing and separators. In compact density, the bookmarks toolbar's first and last icon line up with the buttons above them, 4px from the window's edges. Bookmarks toolbar items sit 1px higher, moved without shifting the bar itself, since overlapping the nav bar darkened see-through Nova themes. Its separators are a fixed 16px, matching the icons.
- **GitHub's icon** is turned white in dark mode in the bookmarks bar, bookmark menus and sidebars, since Firefox keeps the black one.
- **Mute button:** the tab speaker icons are loaded in advance, so the button doesn't go blank the first time you click it.
- **Small details:** cleaner add-on badges (such as uBlock Origin's count) and a bolder zoom indicator.

---

## Rounded page frame

Turned on with `userChrome.ui-rounded-corners` (see [Options](#options)). The page sits in a rounded frame modelled on Edge's: a 4px gap on the left, right and bottom (Edge's is 3px), a 1px line around the page and 8px corners. You can see it in both big screenshots at the top.

- **Color:** the gap continues the nav bar's color (or Helium mode's background), gradients included.
- **Scrolling:** add [Margin Scrollbar](#margin-scrollbar) so you can still grab the scrollbar from the window's edge.
- **When it's off:** in fullscreen and in popup windows. Split view keeps Firefox's own frames.
- **Settings**, at the top of the block at the end of `userChrome.css`:

| Variable | Default | What it changes |
|---|---|---|
| `--uc-frame-gap` | 4px | Width of the gap (Edge's is 3px) |
| `--uc-frame-radius` | 8px | Roundness of the page's corners |
| `--uc-frame-line` | nav bar color + 14% white | The line around the page. Raise the percentage if it's hard to see next to grey sites. (Helium mode and the alternate Nova look set their own.) |

---

## Chrome mode

Turned on with `userChrome.ui-chrome-mode` (see [Options](#options)). It reshapes the tab strip after Chrome's current design, using measurements taken from Chromium's source (`tab_style.cc`, `layout_constants.cc`). A few of them are tightened to suit Firefox's more compact interface. Everything lives in one block near the end of `userChrome.css`, so turning the pref off gives you the normal layout back. If [Helium mode](#helium-mode) is also on, Chrome mode switches itself off. Every value worth tweaking is in a settings panel at the top of the block; see [Chrome mode settings](#chrome-mode-settings).

### Shape
- **Selected tab:** joins the nav bar, with 8px top corners and 10px curves at the bottom corners that flow into the bar. (Chrome's are 11.5px; the size is `--uc-tab-flare`.) The nav bar's top-left corner squares off when the first tab is selected, so the curve meets it cleanly.
- **Spacing:** a 38px strip: 5px above the tabs, 33px selected tab, and even 5px gaps between tabs and before the + button.
- **Hover:** a 28px rounded background with 8px corners, 5px above and below it.
- **Widths:** 218px tabs with 213px backgrounds, and 45px pinned tabs with 40px backgrounds. The minimum tab width is your `browser.tabs.tabMinWidth` plus 6px, so the close button always fits. With [Small tabs](#small-tabs) on they get much narrower.
- **Separators:** 1px × 16px, centered in the gaps. All the normal separator behavior still applies, including hover, closing, the pinned divider and dragging.
- **Address bar:** 30px tall with fully round ends and no border, and 5px of room above and below. Open, it has 12px corners, like in Helium mode (Chrome's are 16px).
- **Buttons:** the + button is 28px with 8px corners to match the hover background. The close and audio buttons are both 18px with a 12px icon, so they line up.
- **Favicon and close button:** the favicon is 9px in from the tab's left edge. The close button is 5px from the right edge and 5px from the top.
- **Edges of the strip:** the first and last tabs' curves can draw past the strip's clipping edge, but only at an end with nothing scrolled off it, so scrolled tabs never peek out beside the scroll arrows. Overflow detection still works normally.

### Selecting a tab
The tab joins the nav bar at once, with no animation. The old one (the hover background stretched down into the bar, then the two curves grew out of the corners) is still in `userChrome.css`, commented out: search for `ANIMATION OFF`.

### Colors
- **Every theme:** the selected tab and its curves use the nav bar's own color, so they join it seamlessly under any theme.
- **Classic and add-on themes (with tab-blend on):** these have a separate "selected tab" color that often doesn't match the bar, so the tab fades from that color at the top into the bar.
- **Hovered tabs, Classic and add-on themes:** a muted version of the theme's accent, like Chrome's own themes, instead of grey.
- **Nova themes (with tab-blend on):**
  - **Fade:** the tab fades from the theme's selected-tab color (from 5% down) into the nav bar. Tune it with `--uc-tab-fade-from`, `--uc-tab-fade-start` and `--uc-tab-fade-end`.
  - **Glow:** a soft glow behind the tab, curves included, so it stands out even on the bright left end of the Nova color themes' gradient. Nova color themes use their accent color. The default Nova theme goes from Firefox's purple on the tab's left to orange on its right, the same two colors as its selected-tab line. Tune it with `--uc-tab-glow-strength` (72%), `--uc-tab-glow-blur` (5px), `--uc-tab-glow-y` (-1px, nudging it toward the top edge), `--uc-tab-glow-white` and `--uc-tab-glow-dark`.
  - **Outline (off by default):** a 1px outline around the tab in the theme's own colors, ending flat against the nav bar. Turn it on with `--uc-tab-stroke-strength` (for example 70%).
  - **Why a separate glow layer:** Nova's toolbar color is see-through, so a shadow on the tab itself came out faint and showed through the tab. The glow is drawn from a solid copy of the tab's shape, with the tab's own shape cut out of it.

### Alternate Nova look
A second look for the default theme and the Nova color themes, turned on with `userChrome.ui-chrome-mode-v2` or with **Alternate Nova look** in the [Options Menu](#options-menu). Shape and sizes stay the same. Classic and add-on themes don't change.

| | Chrome mode | Alternate Nova look |
|---|---|---|
| **Dark** | ![Chrome mode with the Dark theme: the selected tab is darker than the tab strip, with a purple and orange glow](screenshots/chrome-nova-dark.png) | ![The alternate look with the Dark theme: the selected tab and toolbars are a lighter purple than the tab strip](screenshots/chrome-nova-dark-alternate.png) |
| **Light** | ![Chrome mode with the Light theme: a white selected tab on a nearly white tab strip, with a soft glow](screenshots/chrome-nova-light.png) | ![The alternate look with the Light theme: a white selected tab and toolbars under a light purple tab strip](screenshots/chrome-nova-light-alternate.png) |

- **Lighter tab and toolbars:** the selected tab and the toolbars are lighter than the tab strip, like in Chrome, with a tint of the theme's accent. In the first look, the selected tab is the darkest thing in the window. The tab strip is a bit darker than usual.
- **Shadow:** a soft shadow around the selected tab instead of the glow. Tab-blend has no effect here.
- **Hovered tabs:** the same color as in the first look.
- **Address bar:** a bit darker (or more tinted, in light mode), so it stands out from the lighter toolbar.
- **Sidebar and rounded frame:** they go with the toolbars.

Its settings are at the top of the `ALTERNATE NOVA LOOK` block in `userChrome.css`:

| Variable | Default | What it changes |
|---|---|---|
| `--uc-v2-strip-dark` / `-light` | 19% / 18% | Dark mode: how much the tab strip is darkened. Light mode: how much of the accent it gets |
| `--uc-v2-bar-dark` / `-light` | 17% / 78% | Dark mode: strength of the tint on the selected tab and toolbars. Light mode: how white they are |
| `--uc-v2-shadow` | 60% | The shadow around the selected tab (0% = off) |
| `--uc-v2-shadow-blur` | 9px | How far it spreads |

### Loading flash
When the selected tab finishes loading, Firefox's flash covers the tab and fades from top to bottom, so it never lights up the edge where the tab joins the bar. It also grows faster than Firefox's (70× instead of 40×), so it reaches the far end of the tab while it's still visible. Background tabs get the same faster flash at their lighter strength.

### Chrome mode settings

All in one `:root` rule at the top of the Chrome mode block, in this order.

| Variable | Default | What it changes |
|---|---|---|
| `--uc-tab-flare` | 10px | Size of the curves at the selected tab's bottom corners |
| `--uc-burst-fade-start` / `-end` | 0% / 75% | Loading flash: full strength down to here, fully faded by here |
| `--uc-tab-fade-from` | the theme's selected-tab color | Tab-blend, Nova themes: color at the top of the selected tab (`transparent` lets the strip show) |
| `--uc-tab-fade-start` / `-end` | 5% / 100% | Where the fade begins and where it reaches the nav bar color |
| `--uc-tab-glow-strength` | 72% | Glow behind the selected tab (0% = off) |
| `--uc-tab-glow-blur` | 5px | How far the glow spreads |
| `--uc-tab-glow-y` | -1px | Negative pushes the glow up toward the tab's top edge |
| `--uc-tab-glow-white` / `-dark` | 0% / 10% | How far the glow color is whitened / darkened |
| `--uc-tab-glow-left-dark` / `-right-light` | 0% / 0% | Nova color themes: extra darkening on the left, whitening on the right |
| `--uc-tab-stroke-strength` | 0% | Outline around the selected tab (0% = off) |
| `--uc-tab-stroke-lift` | 20% | Nova color themes: how far the outline color is lifted toward white |
| `--uc-tab-stroke-hold` | 18px | How far down the outline stays at full strength |

---

## Helium mode

Turned on with `userChrome.ui-helium-mode` (see [Options](#options)). It restyles the toolbar area after [Helium](https://github.com/imputnet/helium), a Chromium-based browser, using values taken from Helium's own patches (`tabs.patch`, `layout-constants.patch`, `helium-color-mixers.patch`, `location-bar.patch`, `tab-strip-controls.patch`, `toolbar.patch`) and Chromium's color code. A few are adjusted to suit Firefox. Everything lives in one block at the end of `userChrome.css`, so turning the pref off gives you the normal layout back. Every value worth tweaking is in a settings panel at the top of the block; see [Helium mode settings](#helium-mode-settings).

### One color
- **See-through bars:** the tab strip, nav bar and bookmarks toolbar have no background of their own, so the theme's background runs through all of them: a flat color on Classic and add-on themes, the gradient on Nova themes. The nav bar's rounded top corners and top border are gone.
- **Darker Nova gradient:** on the default Nova theme and the Nova color themes in dark mode, the whole gradient is darkened by 25% (`--uc-he-gradient-dim`). The open address bar and its dropdown, which paint their own copy of the gradient, get the same darkening.
- **Line under the toolbars:** kept, but drawn in the toolbar text color at 12% (`--uc-he-separator`; Helium's is 23%), so it's the same small step above whatever theme is behind it.

### Tabs
- **Pills:** tabs are floating 28px pills with 8px corners on all four sides, in a 31px strip: 3px above the pills and nothing under them, since the address bar already has 3px of its own above it. That gives Helium's 3px gap under the tabs.
- **Spacing:** 3px gaps between pills, like Helium's, with the separator in the middle pixel. The first pill starts 4px in.
- **Widths:** normal pills are up to 198px. Pinned tabs are 36px pills, 39px apart like Helium's, with the icon centered 11px from each separator.
- **Selected tab:** the same color as the address bar: the background with 15% white on top in dark mode, or 6% black in light mode (`--uc-he-raised-dark`, `--uc-he-raised-light`; Helium's is 10% white).
- **Vibrant variant:** with `userChrome.ui-helium-mode-vibrant` on, the selected tab and address bar are mixed 40% toward the theme's own selected-tab color (`--uc-he-vibrance`). Helium's see-through lift stays underneath, so it comes out as 40% theme color, about half background and a little of the lift. The background of the whole toolbar area is also moved 35% from the dark tab-strip color toward the theme's nav bar color (`--uc-he-bg-blend`). On Nova's Classic themes the address bar text is whitened 55% instead of 60% (`--uc-he-field-whiten-vibrant`). The default theme and the Nova color themes have no colored tabs or toolbars to mix toward, so there it leaves the gradient at full brightness instead (`--uc-he-gradient-dim-vibrant`).
- **Hover:** the selected tab's color at 50% strength (`--uc-he-hover`; Helium's `kTabInactiveHoverAlpha` is 45%).
- **Inside the pill:** the icon sits 6px from the left edge, Helium's `kTabPreTitlePadding` (`--uc-he-tab-pad-start`), and the close button's × 10px from the right (`--uc-he-tab-pad-end`, 7px, plus the button's own 3px padding). The contents are centered on the pill, so the icon lines up with the separators.
- **Close and audio buttons:** the same 18px buttons with 12px icons as Chrome mode.
- **Separators:** 1px × 16px in the gap between pills, centered on them. All the normal separator behavior still applies, including hover, closing, the pinned divider and dragging. The pinned divider gets 2px of extra room at the strip's edges so it isn't clipped, using the same scroll-edge check as Chrome mode.
- **New tab button:** 28px with 8px corners, 3px after the last tab, like Helium's. Toolbar buttons get 8px corners too.

### Address bar
- **Color:** the same as the selected tab, with 8px corners and no outline. It keeps that color when focused, like Helium, which only adds the focus ring.
- **Hover:** 26% white in dark mode, 12% black in light mode (`--uc-he-field-hover-dark`, `--uc-he-field-hover-light`). Helium's hover layer (16% / 6%) on top of the bar's own color would make about 29% / 12%.
- **Open:** the open bar and its results use 12px corners, like Helium's results frame. Highlighted results show about 6px corners (`--uc-he-row-radius`, 10px; Firefox draws the highlight inset, so it shows about 4px less than it's set to).
- **Softer accent:** the focus outline, the selected text in the address bar, the highlighted result row, add-on badges (such as uBlock Origin's count) and the Chrome or Edge tab spinner use a less saturated copy of the theme's focus color (86% of its chroma, same lightness and hue, `--uc-he-accent-chroma`), so they don't look so vivid next to the greyer bar. The spinner also gets the selected text's lighter mix.
- **Classic themes' text:** Nova's Classic themes (Gray, Blue, Cyan and the rest, through OLED Black) tint the address bar text strongly, which looks off on the greyer bar, so it's moved 60% of the way to white (`--uc-he-field-whiten`). The find bar's text field gets the same, and so does the text in menus and panels.

### Find bar
- **Background:** on Classic and add-on themes, the same color as the toolbar area (with the vibrant variant's blend when that's on). The default theme and the Nova color themes keep their gradient find bar.
- **Text field:** like the address bar: the same lift and hover, no border, and the softened accent for the focus ring.

### Helium mode settings

All in one `:root` rule at the top of the Helium mode block, in this order.

| Variable | Default | What it changes |
|---|---|---|
| `--uc-he-raised-dark` | 15% | White over the background for the selected tab and address bar, dark mode (Helium: 10%) |
| `--uc-he-raised-light` | 6% | Black over the background for the same, light mode |
| `--uc-he-hover` | 50% | Hovered tab, as a share of the selected tab's lift (Helium: 45%) |
| `--uc-he-field-hover-dark` / `-light` | 26% / 12% | Address bar while hovered (the total, not added to the lift) |
| `--uc-he-separator` | 12% | Line between the toolbars and the page (Helium: 23%) |
| `--uc-he-gradient-dim` | 25% | Darkening of the Nova gradient in dark mode |
| `--uc-he-gradient-dim-vibrant` | 0% | The same, while the vibrant variant is on |
| `--uc-he-tab-pad-start` / `-end` | 6px / 7px | Space before the icon and after the close button |
| `--uc-he-row-radius` | 10px | Corners of highlighted results (shows about 4px less) |
| `--uc-he-accent-chroma` | 0.86 | How much color the focus outline, selected text, highlighted result, add-on badges and tab spinner keep (1 = normal, 0 = grey) |
| `--uc-he-field-whiten` | 60% | How far Classic themes' address bar, menu and panel text moves toward white |
| `--uc-he-field-whiten-vibrant` | 55% | The same for the address bar, while the vibrant variant is on (menus and panels keep the theme's own text color) |
| `--uc-he-vibrance` | 40% | Vibrant variant: how far the selected tab and address bar move toward the theme's selected-tab color |
| `--uc-he-bg-blend` | 35% | Vibrant variant: how far the toolbar background moves from the tab-strip color toward the nav bar color |

---

## userContent.css

### Settings, add-ons and other Firefox pages

| Helium mode | Chrome mode |
|---|---|
| ![The Settings page in Helium mode, in dark blue](screenshots/settings-helium.png) | ![The Settings page in Chrome mode, in teal](screenshots/settings-chrome.png) |

- **Colors:** Settings, add-ons, `about:config`, `about:support` and the other `about:` pages take the theme's background, text and accent colors, and so do the dialogs that open inside them. This needs [Theme Everywhere](#theme-everywhere).
- **Shape:** 8px corners instead of Nova's big pills, less padding, and a soft shadow round each box. The general idea comes from Edge's settings page.
- **List on the left:** in a box of its own on Settings and add-ons. A short accent bar marks the open page, and slides to the next one you pick.
- **Icons on the add-ons page:** the heading has the icon of the open page in front of it, like on Settings. On both pages that icon has a hint of the accent, like the one picked in the list, and sits on a soft tile. The title on the left has three tiles and a plus instead of a third puzzle piece.
- **The list on the left, in Settings and Add-ons:** with reduced motion on, its rows light up right away. Firefox always fades them.
- **Light, Dark and Device on the Themes page:** in a box like the others. The picked one is in the accent color, with 6px corners inside the box's 8px.
- **Saved Themes and Recommended Themes:** their headings are as big and bold as "Classic themes", and the arrow has the soft tint of the other icons. Open, there's a small gap under them, so the shading on mouseover doesn't touch the first theme.
- **Search fields:** match the address bar, and change shape with Helium and Chrome mode. On Settings and Add-ons the field is taller (36px), has the same outline and shadow as the boxes, and lines up with the top of the left one.
- **Checkboxes and radio buttons:** bigger, with a bolder tick.
- **Tables:** one line between cells instead of two, on pages like `about:support`.
- **Left alone:** the reader view, developer tools, and the red warning page for dangerous sites.
- **Sizes:** corner and checkbox sizes are the `--uc-page-…` values at the top of that section. The text size for Settings and add-ons is `--font-size-root` (15px), in their own part further down. `--uc-page-zoom` there makes everything on those pages bigger, but anything other than 1 puts the icons between pixels.

### New tab and private browsing

- **Background:** with [Theme Everywhere](#theme-everywhere) installed, the new tab, home and private browsing pages take the theme's colors, gradients included. Your own wallpaper still shows on top.
- **New tab page:** the **Customize** button is smaller and slightly see-through until you hover it, it takes the theme's colors with an add-on such as HeliumFox Colors, and the wallpaper credit is hidden.
- **Private browsing page:** reduced to a single centered logo.
- **HeliumFox Colors:** a small rule tells the add-on when Chrome mode is on, so it can switch to its ChromeFox colors.

---

## Known limitations

- **Firefox updates can break things.** The CSS relies on Firefox's internal markup (attributes like `movingtab`, `dragtarget` and inline styles set during drags), and any update can change that, as Nova did.
- **Context menu animation:** Firefox 161 added an open animation to panels like the main menu. Context menus can't get it from CSS alone, so that takes the [Menu Animation](#menu-animation) script.
- **The Library's title bar** is drawn by Windows, so it doesn't take the theme's color.
- **Overflowing tab strip:** the drag overshoot is disabled when tabs overflow. And when you drag your first normal tab away, the pinned divider appears instantly instead of sliding in with the next tab, because the sliding version gets clipped there.
- **Chrome mode, dragging over pinned tabs:** dragging a normal tab all the way left over your pinned tabs doesn't square the nav bar's corner. Firefox never drops a normal tab before pinned tabs, and CSS can't tell how far the dragged tab has moved. With the [Tab Drag](#tab-drag) script it does go square.
- **Chrome mode, glow colors:** the default theme's purple-to-orange glow runs across each tab's own glow, not across the window. CSS can't tell where a tab sits in the strip.
- **Helium mode, Classic themes:** CSS can't tell Nova's Classic themes from any other installed theme, so they're matched by their add-on IDs. A Classic theme Mozilla adds later won't get the whiter address bar text until its ID is added to the list.
- **Helium mode, dragging:** the pills are see-through, so a dragged tab shows a blurred hint of the tabs it passes over. A solid dragged tab didn't look right against the see-through strip.
- **Helium mode, open address bar edge:** on Nova themes, the darkening stops inside the open address bar's 1px border, so a faint light edge shows around it. It's kept because it separates the box from the page.
- **Favicon inside the Chrome spinner:** Firefox keeps the previous page's icon until the new page names its own or finishes loading, and CSS can't tell the two apart. So the small icon inside the spinner can briefly be the previous site's. Chromium avoids this by looking up the new site's icon from history as soon as the page starts arriving.
- **Tab hover previews:** Firefox starts the preview countdown when the mouse enters the tab strip and doesn't restart it when you move to another tab, so sweeping across tabs pops up a preview. Chromium waits until you settle on a tab. Fixing this needs JavaScript, so previews are just hidden here.

## Credits

- [fx-autoconfig](https://github.com/MrOtherGuy/fx-autoconfig) by MrOtherGuy, which loads the scripts.
- [Betterfox](https://github.com/yokoffing/Betterfox) by yokoffing, the base of `user.js`.
- [material-fox-updated](https://github.com/edelvarden/material-fox-updated) by edelvarden, and [joshuataylor's fork](https://github.com/joshuataylor/material-fox-updated-fork) for Nova, for the technique behind Chrome mode's tab curves and for reaching the tab strip's clipping edge.
- Chromium's source code, for Chrome mode's measurements and the Chrome spinner's timing.
- [Helium](https://github.com/imputnet/helium) by imput, whose source Helium mode's measurements and colors are taken from.
- [Fluent UI System Icons](https://github.com/microsoft/fluentui-system-icons) by Microsoft (MIT license), for the menu icons Firefox doesn't have.
- Firefox's own source code, used throughout to track down variable names, theme behavior and tab drag internals.

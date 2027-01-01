# Firefox Nova Tweaks

A Firefox theme (`userChrome.css`, `userContent.css`), twelve small scripts for Firefox's own window (`JS/`), and a `user.js`. The README explains every feature, and each script's header explains how it works and why. Read those before changing something.

This repo is public. Keep personal details, and names of private sites, out of files and commit messages.

## The setup it's made for

- Windows 10, Firefox 162 with the Nova design, compact density, 100% display scale, 144 Hz.
- The scripts run through fx-autoconfig, from `chrome\JS`. HeliumFox Colors and uBlock Origin are installed.
- It should also hold up with Nova's Classic themes, add-on themes, Chrome mode, Helium mode and the rounded frame, each on and off.

## Rules

- Never push to `main` without the owner's OK for that push. Work on a branch. No pull request unless asked.
- After changing a script or the CSS, send the file, so it can be tried on a real PC before it goes to `main`.
- No rules for websites in `userContent.css`. Those belong in uBlock Origin.
- Don't restyle more of Firefox's `about:` pages than asked.
- The theme's options (`userChrome.ui-...`) are switched in the Options Menu or `about:config`. Don't add them to `user.js`: it overrides them at every start.
- When behaviour changes, update that feature's part of the README too.
- Keep answers short and plain. Say what was tested, how, and what wasn't.

## Settings that are on purpose

Leave these in `user.js` as they are:

- `browser.urlbar.delay` 0
- `ui.prefersReducedMotion`: the owner switches it often, so leave whichever value is there
- `dom.events.dataTransfer.imageAsFile.enabled` false (true freezes the page after dragging a picture)
- `image.decode-immediately.enabled` true
- `browser.highlightToSearch.featureGate` false
- `gfx.webrender.dcomp-video-hw-overlay-win` and `gfx.webrender.dcomp-video-sw-overlay-win` true

## Editing

- Line endings differ: `userChrome.css`, `userContent.css`, `user.js`, `margin-scrollbar.uc.js` and `scrollbar-arrows.uc.js` use CRLF, the rest LF. Keep each file's own, and check `git diff --stat` for a whole-file change.
- Comments are plain English and say why, not what.
- `*.uc.js` runs in each window, `*.sys.mjs` once for all of them. Check with `node --check`.

## Easy to get wrong

- After replacing a script: `about:support` > Clear startup cache. Otherwise the old one can keep running.
- `userChrome.css` is a user sheet, so its `!important` rules beat Firefox's own and the page's.
- Firefox's internals change. Read the source of the right version instead of going by memory. For example, `ownerGlobal` is gone in 162: use `ownerDocument.defaultView`.
- A site can run in several processes. Frames from other sites can't be reached from the page's own frame script.
- On Windows, videos have a layer of their own. Copying the screen with `drawWindow`, or adding a normal canvas, makes them visibly change. See `page-hold.uc.js`.
- Firefox makes a `bitmaprenderer` canvas as big as the uncropped image, so don't use the canvas's size as the page's.
- Animations and dragging have to keep up with 144 Hz, and with heavy pages. Measure frames instead of judging by eye.

## Testing

- **On Linux:** Firefox under Xvfb, driven through Marionette (`--marionette --remote-allow-system-access`, in the chrome context). Compare screenshots pixel by pixel, and the old version against the new one. Good for CSS, layout and most script logic.
- **Windows-only code:** Windows Firefox under Wine works for logic and timing. It needs software rendering, and `PrintWindow` has to be replaced by a `BitBlt` from the window.
- **Only a real PC shows:** video layers, `PrintWindow`, text rendering and how smooth it feels. Ask for a try there, and call it untested until then.
- Reproduce a bug before fixing it. If it only happens on the PC, ask for a screen recording.

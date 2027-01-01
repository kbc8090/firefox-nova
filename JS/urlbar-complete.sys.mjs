// ==UserScript==
// @name           Address Bar Complete
// @description    Type any word of a page's address or name and press Enter to go there, like in Chrome: "wor" goes to nytimes.com/games/wordle
// ==/UserScript==
//
// For fx-autoconfig. The .sys.mjs ending matters: it makes the loader run this once for all windows.
//
// Firefox only fills in an address that starts with what you typed, so "wor" can never become
// nytimes.com/games/wordle. This also looks at the start of every other word, in the address and in
// the page's name, and makes the best page the first row, so Enter opens it. Right below it comes
// your best bookmark for what you typed, if there's another one that fits, and then the search row.
//
// Which page wins follows Chromium's own rules (shortcuts_provider.cc and history_url_provider.cc):
//   1. A page you picked before after typing this. The one you picked most wins, and picking a site
//      for "vi" counts for "vid" and "video" too.
//   2. A site whose address starts with it. Firefox's own completion does most of these.
// Chromium stops there, so it has to be shown a page once. This goes on, so your bookmarks and the
// pages you visited a few times (MIN_VISITS) work right away:
//   3. A page with a word in its address, or a name, that starts with it.
// A word in the middle of a page's name only counts if you picked that page before, and it never beats
// a site that starts with what you typed. Everything else you type searches like before.
//
// A bookmark also goes before the pages inside it, even ones you picked before: with
// reddit.com/r/browsers bookmarked, "browsers" goes there and not to some old thread in it.
//
// A slash at the end means the word ends there: "firefox/" is reddit.com/r/firefox, never r/FirefoxCSS.
// If firefox.com fits too, the one you use most wins.
// More of the address works too, like "r/firefox/".
//
// To search anyway: press Backspace or Space first, or go down to the search row. If you delete a site's
// completion three times in a row, Firefox leaves that site's pages alone for two days (its own rule,
// with browser.urlbar.autoFill.adaptiveHistory.enabled on).
//
// It only reads the bookmarks and history on your PC; nothing is sent anywhere.

const MIN_CHARS = 3;  // letters to type before it starts looking
const MIN_VISITS = 3; // visits a page needs when it's not a bookmark and you never picked it before
const READ_DELAY = 1500; // how long after a change its pages are read again, in milliseconds
const MANY = 50; // with more changes than this at once, it reads everything again

const { XPCOMUtils } = ChromeUtils.importESModule('resource://gre/modules/XPCOMUtils.sys.mjs');
const URLBAR = 'moz-src:///browser/components/urlbar/';
const lazy = XPCOMUtils.declareLazy({
  PlacesUtils: 'resource://gre/modules/PlacesUtils.sys.mjs',
  ProvidersManager: `${URLBAR}UrlbarProvidersManager.sys.mjs`,
  SearchService: 'moz-src:///toolkit/components/search/SearchService.sys.mjs',
  setTimeout: 'resource://gre/modules/Timer.sys.mjs',
  UrlbarProvider: `${URLBAR}UrlbarUtils.sys.mjs`,
  UrlbarProviderHeuristicFallback: `${URLBAR}UrlbarProviderHeuristicFallback.sys.mjs`,
  UrlbarResult: 'chrome://browser/content/urlbar/UrlbarResult.mjs',
  UrlbarShared: 'chrome://browser/content/urlbar/UrlbarShared.mjs',
});

// ---- The pages that may be filled in ----

// Bookmarks, pages picked from the address bar before, and pages visited often: all of them, or one
const pagesWhere = condition => `
  SELECT h.url, h.title, h.frecency, h.recalc_frecency AS unranked,
         EXISTS (SELECT 1 FROM moz_bookmarks WHERE fk = h.id) AS bookmarked,
         (SELECT title FROM moz_bookmarks WHERE fk = h.id AND title NOTNULL ORDER BY lastModified DESC LIMIT 1) AS name,
         (SELECT json_group_array(json_array(input, use_count)) FROM moz_inputhistory WHERE place_id = h.id AND input <> '') AS picks
  FROM moz_places h
  WHERE h.url BETWEEN 'http' AND 'httpt' AND ${condition}
  ORDER BY h.frecency DESC
  LIMIT 5000`;
const ALL_PAGES = pagesWhere(`
    h.id IN (SELECT fk FROM moz_bookmarks WHERE type = 1
             UNION SELECT place_id FROM moz_inputhistory
             UNION SELECT id FROM moz_places WHERE visit_count >= :visits AND hidden = 0)`);
const ONE_PAGE = pagesWhere(`
    h.url_hash = hash(:url) AND h.url = :url
    AND (h.visit_count >= :visits AND h.hidden = 0
         OR EXISTS (SELECT 1 FROM moz_bookmarks WHERE fk = h.id AND type = 1)
         OR EXISTS (SELECT 1 FROM moz_inputhistory WHERE place_id = h.id))`);

// Is it still there, and not switched off by deleting its completion a few times?
const ALLOWED = `
  SELECT 1 FROM moz_places h JOIN moz_origins o ON o.id = h.origin_id
  WHERE h.url_hash = hash(:url) AND h.url = :url
    AND IFNULL(CASE WHEN fixup_url(h.url) = fixup_url(o.host) || '/' THEN o.block_until_ms ELSE o.block_pages_until_ms END, 0) <= :now`;

const CHANGES = ['page-visited', 'page-title-changed', 'page-removed', 'history-cleared',
  'bookmark-added', 'bookmark-removed', 'bookmark-title-changed', 'bookmark-url-changed', 'pages-rank-changed'];

let pages = null; // the list, in Firefox's own order
let readAll = true; // the next time, read all of it and not just what changed
const changed = new Set(); // addresses to read again
const unranked = new Set(); // pages that Firefox still has to give their new place in its order
const picked = new Set(); // picked from the address bar since the start
let reading = Promise.resolve();
let planned = false;

async function query(sql, params, onRow) {
  const db = await lazy.PlacesUtils.promiseLargeCacheDBConnection();
  return db.executeCached(sql, params, onRow);
}

function toPage(row) {
  const get = name => row.getResultByName(name);
  const url = get('url');
  const names = [get('name'), get('title')].filter(Boolean);
  return {
    url, ...address(url),
    title: names[0] ?? '',
    names: names.map(text => ({ text, plain: plain(text) })),
    bookmarked: !!get('bookmarked'),
    picks: JSON.parse(get('picks')).map(([input, count]) => [plain(input), count]),
    frecency: get('frecency'),
  };
}

// Getting thousands of pages ready takes a moment, and doing that while the address bar opens makes it
// stutter. So the whole list is read once, soon after the start, and then only the pages that changed.
async function update() {
  const urls = [...changed];
  const all = readAll || urls.length > MANY;
  changed.clear();
  readAll = false;
  const fresh = [];
  const add = row => { // (gets a few rows at a time, so Firefox can draw in between)
    const page = toPage(row);
    fresh.push(page);
    if (row.getResultByName('unranked')) unranked.add(page.url);
  };
  if (all) {
    await query(ALL_PAGES, { visits: MIN_VISITS }, add);
    pages = fresh;
  } else if (urls.length) {
    for (const url of urls) await query(ONE_PAGE, { visits: MIN_VISITS, url }, add);
    pages = [...pages.filter(page => !urls.includes(page.url)), ...fresh].sort((a, b) => b.frecency - a.frecency);
  }
}

function read() {
  reading = reading.then(update).catch(error => {
    readAll = true;
    console.error('Address Bar Complete:', error);
  });
  return reading;
}

async function getPages() {
  if (!pages) await read();
  return pages ?? [];
}

// A moment later, because Firefox is still busy with the page then. Until that's done the old list is used.
function readSoon() {
  if (planned) return;
  planned = true;
  lazy.setTimeout(() => {
    planned = false;
    read();
  }, READ_DELAY);
}

const isKnown = url => !pages || picked.has(url) || pages.some(page => page.url === url);

function onChanges(events) {
  for (const { type, url, visitCount } of events) {
    if (type === 'history-cleared' || type === 'bookmark-url-changed') {
      readAll = true;
    } else if (type === 'pages-rank-changed') {
      for (const one of unranked) changed.add(one);
      unranked.clear();
    } else {
      // Most visits are to pages that aren't in the list, and still aren't after that
      const matters = type === 'page-visited' ? visitCount >= MIN_VISITS || isKnown(url)
        : type !== 'page-title-changed' || isKnown(url);
      if (url && matters) changed.add(url);
    }
  }
  if (readAll || changed.size) readSoon();
}

// ---- Matching ----

// For comparing: lower case, and "brave shields" finds "brave-shields". Same length as the original
// (İ is the one letter that gets longer in lower case).
const plain = text => text.replace(/İ/g, 'I').toLowerCase().replace(/[-_+\s]/g, ' ');

// What to show for an address, and the part of it that's searched: not www, .com, index.html or
// anything after a ? or #, since those say nothing about the page.
function address(url) {
  const { host, pathname } = new URL(url);
  let path = pathname;
  try { path = decodeURI(pathname); } catch {}
  const site = host.replace(/^www\./, '');
  let ending = '';
  try { ending = Services.eTLD.getPublicSuffixFromHost(site.replace(/:\d+$/, '')); } catch {} // (an IP address, localhost)
  const own = ending && site.length > ending.length ? site.slice(0, site.lastIndexOf(`.${ending}`)) : site;
  return {
    shown: (site + path).replace(/\/$/, ''),
    where: { text: own + path, plain: plain(own + path.replace(/\/index\.\w+$/, '')) },
    siteEnd: pathname === '/' ? 0 : own.length,
  };
}

const LETTER = /[\p{L}\p{N}]/u;

// Where a word that starts with what you typed is, or -1
function wordStart(where, typed, from = 0, last = false) {
  if (last) return where.lastIndexOf(typed);
  let at = where.indexOf(typed, from);
  while (at > 0 && LETTER.test(where[at - 1])) at = where.indexOf(typed, at + 1);
  return at;
}

// "firefox/" or "r/firefox": Firefox takes these for a site called "firefox" or "r"
const PART = /^[^\s.:?#@\\/]+\/[^\s:?#\\]*$/;

const PICKED = 3, SITE = 2, PICKED_BY_NAME = 1, WORD = 0;

// What you typed, taken apart once for all pages
const takeApart = typed => ({
  typed,
  word: typed.replace(/\/$/, ''),
  slash: typed.includes('/'),
  whole: typed.endsWith('/'),
});

// How well a page fits what you typed: { page, rank, times, at }, or null if it doesn't. "times" is how
// often you picked it for this, "at" where it is in the address (-1: only in the name).
function judge(page, { typed, word, slash, whole }) {
  const { where, names, picks, siteEnd } = page;
  if (!where.plain.includes(word) && !names.some(part => part.plain.includes(word))) return null; // (quick, for most pages)
  if (whole && !`/${where.plain.replace(/\/$/, '')}/`.endsWith(`/${typed}`)) return null;
  const nameStarts = names.some(part => part.plain.startsWith(typed));
  let times = 0;
  for (const [before, count] of picks) {
    if (PART.test(before) !== slash) continue; // "firefox/" says nothing about "fire", or the other way round
    // What you typed then starts with this, or the other way round: "vi" then, and "vid" now
    if (before.startsWith(typed) || (typed.startsWith(before) && (nameStarts || where.plain.startsWith(typed)))) times += count;
  }

  // The site's own name means its front page ("nyt" isn't Wordle), unless you picked another one before
  const at = wordStart(where.plain, word, times || slash ? 0 : siteEnd, whole);
  const byName = at < 0 && !nameStarts;
  if (byName && !(times && names.some(part => wordStart(part.plain, typed) > 0))) return null;
  const rank = times ? (byName ? PICKED_BY_NAME : PICKED) : at === 0 && !whole ? SITE : WORD;
  return { page, rank, times, at };
}

// The end of the word you're typing: "dle" for "wor"
function restOfWord({ page, at }, { typed, whole }) {
  if (whole) return '';
  const end = (part, from) => (from < 0 ? '' : part.text.slice(from + typed.length).match(/^[\p{L}\p{N}]*/u)[0]);
  return end(page.where, at) || page.names.map(part => end(part, wordStart(part.plain, typed))).find(Boolean) || '';
}

// The bookmark a page is inside of, if what you typed is in the bookmark's own part of the address
// ("browsers" for reddit.com/r/browsers/comments/...). Not a site's front page: it's above everything.
function bookmarkAbove({ page, rank, at }, bookmarks) {
  if (page.bookmarked || at < 0) return null;
  const above = bookmarks.filter(other => other.page.siteEnd && other.at === at && page.shown.startsWith(`${other.page.shown}/`));
  const [first] = above.sort((a, b) => a.page.shown.length - b.page.shown.length);
  return first ? { ...first, rank } : null; // takes the page's place
}

const isSearch = url => {
  try { return !!lazy.SearchService.parseSubmissionURL(url)?.engine; } catch { return false; }
};

async function best(typed, usable) {
  const search = takeApart(typed);
  const found = [];
  for (const page of await getPages()) {
    const fit = usable(page) && judge(page, search);
    if (fit) found.push(fit);
  }
  // (the list is in Firefox's own order already, and sorting keeps that among equals)
  found.sort((a, b) => b.rank - a.rank || b.times - a.times);
  const bookmarks = found.filter(fit => fit.page.bookmarked);
  const top = found.slice(0, 10).flatMap(fit => [bookmarkAbove(fit, bookmarks), fit]).filter(Boolean);
  for (const fit of top) {
    const { url } = fit.page;
    if (isSearch(url)) continue;
    if ((await query(ALLOWED, { url, now: Date.now() })).length) {
      const others = [];
      for (const { page } of bookmarks) {
        if (!isSearch(page.url)) others.push(page);
        if (others.length === 3) break;
      }
      return { page: fit.page, rank: fit.rank, rest: restOfWord(fit, search), bookmarks: others };
    }
  }
  return null;
}

// ---- The address bar's side ----

// The page Firefox itself completes to, for each search. It works that out before any row is made.
const completions = new WeakMap();

function watchCompletions() {
  const autofill = lazy.ProvidersManager.getInstanceForSap('urlbar').getProvider('UrlbarProviderAutofill');
  const original = autofill?._getAutofillResult;
  if (!original) return;
  autofill._getAutofillResult = async function (context) {
    const found = await original.call(this, context);
    completions.set(context, found?.result?.payload.url);
    // Firefox calls all of these history, even your bookmarks, and then they don't get their star
    for (const name of ['result', 'fallbackResult']) {
      if (isBookmark(found?.[name]?.payload.url)) {
        found[name] = lazy.UrlbarResult.fromWire({ ...found[name].toWire(), source: lazy.UrlbarShared.RESULT_SOURCE.BOOKMARKS });
      }
    }
    return found;
  };
}

// Every "www." address starts with a "w", so for that one letter Firefox goes through nearly the whole
// history, and the letters after it have to wait. This leaves out the ones that only match by their "www.":
// "w" still completes to wikipedia.org and www.washingtonpost.com.
function speedUpW() {
  const autofill = lazy.ProvidersManager.getInstanceForSap('urlbar').getProvider('UrlbarProviderAutofill');
  const original = autofill?._getOriginQuery;
  if (!original) return;
  autofill._getOriginQuery = function (context) {
    const [sql, params] = original.call(this, context);
    if (!'www.'.startsWith(params.searchString)) return [sql, params];
    return [sql.replace(/\(host BETWEEN :searchString AND [^)]*(?=\))/, "$& AND substr(host, 1, 4) <> 'www.'"), params];
  };
}

const withoutScheme = url => url.replace(/^https?:\/\/(www\.)?/, '');
const isBookmark = url => !!url && !!pages?.some(page => page.bookmarked && withoutScheme(page.url) === withoutScheme(url));

function makeProvider() {
  const { RESULT_TYPE, RESULT_SOURCE, RESULT_GROUP, PROVIDER_TYPE, HIGHLIGHT } = lazy.UrlbarShared;

  const details = page => ({
    payload: {
      url: page.url,
      title: page.title || page.shown,
      icon: lazy.UrlbarShared.getIconForUrl(page.url),
    },
    highlights: { url: HIGHLIGHT.TYPED, title: HIGHLIGHT.TYPED },
  });

  return new class UrlbarProviderWordComplete extends lazy.UrlbarProvider {
    #found = null;

    get type() { return PROVIDER_TYPE.HEURISTIC; }

    getPriority() { return 0; }

    // Looks here already, like Firefox's own autofill, so the rows never have to wait for it
    async isActive(context) {
      const query = this.queryInstance;
      this.#found = null;

      const text = context.searchString;
      if (!context.allowAutofill || context.searchMode || context.restrictToken || context.restrictSource) return false;
      if (text.length < MIN_CHARS || text.length > 100 || text !== text.trim()) return false;
      const typed = plain(text);
      if (!LETTER.test(typed)) return false;
      const history = context.sources.includes(RESULT_SOURCE.HISTORY);
      const bookmarks = context.sources.includes(RESULT_SOURCE.BOOKMARKS);
      if (!history && !bookmarks) return false;
      if (!PART.test(text) && lazy.UrlbarProviderHeuristicFallback.matchUnknownUrl(context)) return false; // you typed an address

      const found = await best(typed, page => (page.bookmarked ? bookmarks || history : history));
      if (!found || query !== this.queryInstance) return false;
      this.#found = { ...found, query };
      return true;
    }

    async startQuery(context, add) {
      const { page, rank, rest, bookmarks, query } = this.#found ?? {};
      this.#found = null;
      if (!page || query !== this.queryInstance) return;

      const text = context.searchString;
      const isStart = page.shown.toLowerCase().startsWith(text.toLowerCase());
      const goesFirst = rank === PICKED && !isStart;
      const value = text + (isStart ? page.shown.slice(text.length) : rest);
      add(this, new lazy.UrlbarResult({
        type: RESULT_TYPE.URL,
        source: page.bookmarked ? RESULT_SOURCE.BOOKMARKS : RESULT_SOURCE.HISTORY,
        heuristic: true,
        // Firefox's own completion goes first, except when you picked this page for these letters before
        group: goesFirst ? RESULT_GROUP.HEURISTIC_BOOKMARK_KEYWORD : RESULT_GROUP.HEURISTIC_HISTORY_URL,
        autofill: {
          type: 'adaptive_url', // Firefox remembers what you typed when you pick one of these
          adaptiveHistoryInput: text.toLowerCase(),
          value,
          selectionStart: text.length,
          selectionEnd: value.length,
          noVisitAction: true,
          goesTo: isStart ? '' : page.shown, // for showCompletions
        },
        ...details(page),
      }));

      // The bookmark for the second row: not the page that's first
      const first = withoutScheme((!goesFirst && completions.get(context)) || page.url);
      const bookmark = bookmarks.find(other => withoutScheme(other.url) !== first);
      if (bookmark) {
        add(this, new lazy.UrlbarResult({
          type: RESULT_TYPE.URL, source: RESULT_SOURCE.BOOKMARKS, suggestedIndex: 1, ...details(bookmark),
        }));
      }

      // Firefox drops its search row when a page is first, so put it back below those
      const fallback = lazy.ProvidersManager.getInstanceForSap('urlbar').getProvider('UrlbarProviderHeuristicFallback');
      const search = context.keywordEnabled && await fallback?._engineSearchResult({ queryContext: context, suggestedIndex: bookmark ? 2 : 1 });
      if (search && query === this.queryInstance) add(this, search);
    }

    cancelQuery() { this.#found = null; }

    // You went somewhere from the address bar: Firefox notes what you typed for that page
    onSearchSessionEnd(context, controller, details) {
      const url = details?.result?.payload.url;
      if (!url) return;
      picked.add(url); // (for a new page it waits with that until you're there)
      changed.add(url);
      readSoon();
    }
  }();
}

// ---- What the address bar shows ----

// Like in Chrome: the address it completes to stands next to what you typed, and the icon is that of
// the page Enter goes to. The address is only drawn there. It isn't part of the text, so it doesn't
// get selected, copied or edited.
const HINT = `
  position: absolute; inset: 0; display: flex; align-items: center; overflow: hidden;
  white-space: pre; direction: ltr; pointer-events: none;`;
const HINT_COLOR = 'color-mix(in oklab, var(--toolbar-field-border-color-focus, var(--focus-outline-color, AccentColor)) 75%, currentColor)';

function showCompletions(win) {
  const bar = win.gURLBar, field = bar?.inputField, { document } = win;
  const box = field?.closest('.urlbar-input-box'), icon = document.getElementById('identity-icon');
  if (!box || !icon || typeof bar.setValue !== 'function' || typeof bar.setResultForCurrentValue !== 'function') return;

  const make = (parent, style) => {
    const el = parent.appendChild(document.createElementNS('http://www.w3.org/1999/xhtml', 'span'));
    el.style.cssText = style;
    return el;
  };
  const hint = make(box, HINT);
  hint.style.display = 'none';
  hint.setAttribute('aria-hidden', 'true'); // the first row says it already
  const typed = make(hint, 'visibility: hidden; flex: none;'); // takes up the room of the text in front
  const dot = make(hint, 'flex: none; opacity: 0.6; margin: 0 var(--urlbarview-separator-margin-inline, 0.6em);');
  dot.textContent = '•'; // as in the rows below
  const address = make(hint, `overflow: hidden; text-overflow: ellipsis; color: ${HINT_COLOR};`);

  let completion = null; // the one on show
  let lined = false;     // is the hint in line with the text? (checked once each time you go to the address bar)

  function showHint(goesTo) {
    if (goesTo) {
      if (!lined) {
        const style = win.getComputedStyle(field);
        for (const name of ['margin-inline-start', 'padding-inline-start', 'font', 'letter-spacing']) {
          hint.style.setProperty(name, style.getPropertyValue(name));
        }
        lined = true;
      }
      typed.textContent = field.value;
      address.textContent = goesTo;
    }
    hint.style.display = goesTo ? 'flex' : 'none';
  }

  function showIcon(url) {
    if (url) icon.style.setProperty('list-style-image', `url("${url.replace(/["\\\n]/g, encodeURIComponent)}")`, 'important');
    else icon.style.removeProperty('list-style-image');
  }

  function refresh() {
    const typing = document.activeElement === field && bar.getAttribute('pageproxystate') !== 'valid' && field.value;
    if (!typing) {
      completion = null;
      showHint('');
      showIcon('');
      return;
    }
    const result = bar._resultForCurrentValue;
    if (result) {
      completion = result.autofill;
      showIcon(result.type === lazy.UrlbarShared.RESULT_TYPE.URL && result.payload.icon);
    } else if (!bar._autofillPlaceholder) {
      completion = null;
    } // else you typed the next letter of the same completion, and the new rows aren't there yet
    const fits = completion?.goesTo && completion.value.toLowerCase() === field.value.toLowerCase();
    showHint(fits ? completion.goesTo : '');
  }

  // Firefox tells nobody about these two, so this goes along with them
  for (const name of ['setValue', 'setResultForCurrentValue']) {
    const original = bar[name];
    bar[name] = function (...args) {
      const answer = original.apply(this, args);
      refresh();
      return answer;
    };
  }
  field.addEventListener('focus', () => { lined = false; refresh(); });
  field.addEventListener('blur', refresh);
  win.addEventListener('input', event => { if (event.composedTarget === field) refresh(); }); // after Firefox itself
  new win.MutationObserver(refresh).observe(bar, { attributeFilter: ['pageproxystate'] });
}

// ---- After Enter, straight to the page ----

// Firefox keeps the address bar focused until you let go of Enter. Until then the address stays white,
// with the caret in it. It's there for safety: a page that gets that key could send you somewhere else
// before the new one loads (CVE-2020-26979). This leaves the address bar as soon as the load starts,
// and keeps every key away from the page until you let go of Enter.
function leaveOnEnter(win) {
  const bar = win.gURLBar, field = bar?.inputField;
  if (!field) return;
  let down = false; // Enter is down
  let left = false; // and this left the address bar since then
  let edits = 0;

  const onKey = event => {
    const enter = event.keyCode === event.DOM_VK_RETURN;
    if (enter && event.type === 'keydown' && !event.repeat) {
      down = true;
      left = false;
      return;
    }
    if (left) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
    if (enter && event.type === 'keyup') down = left = false;
  };
  for (const type of ['keydown', 'keypress', 'keyup']) win.addEventListener(type, onKey, true);
  win.addEventListener('deactivate', () => { down = left = false; }); // let go in another window

  field.addEventListener('input', () => edits++);
  field.addEventListener('keydown', async event => { // after Firefox itself
    const load = bar._keyDownEnterDeferred;
    if (event.keyCode !== event.DOM_VK_RETURN || event.repeat || !load?.promise) return;
    const before = edits;
    let id;
    try { id = await load.promise; } catch { return; } // Enter did something else
    const browser = win.gBrowser.selectedBrowser;
    // Not if you let go already (Firefox goes to the page then), typed on, or are in another tab by now
    if (!down || bar._keyDownEnterDeferred !== load || !load.loadedContent || edits !== before
        || browser.browserId !== id || win.document.activeElement !== field) return;
    left = true;
    browser.focus();
    field.setSelectionRange(0, 0); // so you see the start of a long address, like Firefox does
  });
}

const WINDOW_READY = 'browser-delayed-startup-finished';

function prepare(win) {
  showCompletions(win);
  leaveOnEnter(win);
}

function start() {
  watchCompletions();
  speedUpW();
  for (const win of Services.wm.getEnumerator('navigator:browser')) {
    if (win.gBrowserInit?.delayedStartupFinished) prepare(win);
  }
  Services.obs.addObserver(prepare, WINDOW_READY);
  lazy.ProvidersManager.getInstanceForSap('urlbar').registerProvider(makeProvider());
  lazy.PlacesUtils.observers.addListener(CHANGES, onChanges);
  readSoon();
}

// Once the first window is up, so it doesn't slow the start down
if (Services.wm.getMostRecentWindow('navigator:browser')?.gBrowserInit?.delayedStartupFinished) start();
else {
  const ready = () => {
    Services.obs.removeObserver(ready, WINDOW_READY);
    start();
  };
  Services.obs.addObserver(ready, WINDOW_READY);
}

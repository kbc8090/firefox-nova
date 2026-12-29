// ==UserScript==
// @name           Address Bar Complete
// @description    Type any word of a page's address or name and press Enter to go there, like in Chrome: "wor" goes to nytimes.com/games/wordle
// ==/UserScript==
//
// For fx-autoconfig. The .sys.mjs ending matters: it makes the loader run this once for all windows.
//
// Firefox only fills in an address that starts with what you typed, so "wor" can never become
// nytimes.com/games/wordle. This also looks at the start of every other word, in the address and in
// the page's name, and makes the best page the first row, so Enter opens it. The search row stays
// right below it.
//
// A page has to earn it. It must be one of these:
//   - a page you picked before after typing the same thing (these always come first)
//   - a bookmark
//   - a page you visited a few times (MIN_VISITS), if the word is in its address or starts its name
// Everything else you type searches like before.
//
// To search anyway: press Backspace or Space first, or go down one row. If you delete a site's
// completion three times in a row, Firefox leaves that site's pages alone for two days (its own rule,
// with browser.urlbar.autoFill.adaptiveHistory.enabled on).
//
// It only reads the bookmarks and history on your PC; nothing is sent anywhere.

const MIN_CHARS = 3;  // letters to type before it starts looking
const MIN_VISITS = 3; // visits a page needs when it's not a bookmark and you never picked it before

const { XPCOMUtils } = ChromeUtils.importESModule('resource://gre/modules/XPCOMUtils.sys.mjs');
const URLBAR = 'moz-src:///browser/components/urlbar/';
const lazy = XPCOMUtils.declareLazy({
  PlacesUtils: 'resource://gre/modules/PlacesUtils.sys.mjs',
  ProvidersManager: `${URLBAR}UrlbarProvidersManager.sys.mjs`,
  SearchService: 'moz-src:///toolkit/components/search/SearchService.sys.mjs',
  UrlbarProvider: `${URLBAR}UrlbarUtils.sys.mjs`,
  UrlbarProviderHeuristicFallback: `${URLBAR}UrlbarProviderHeuristicFallback.sys.mjs`,
  UrlbarResult: 'chrome://browser/content/urlbar/UrlbarResult.mjs',
  UrlbarShared: 'chrome://browser/content/urlbar/UrlbarShared.mjs',
});

// ---- The pages that may be filled in ----

// Bookmarks, pages picked from the address bar before, and pages visited often
const PAGES = `
  SELECT h.url, h.title, h.frecency,
         EXISTS (SELECT 1 FROM moz_bookmarks WHERE fk = h.id) AS bookmarked,
         (SELECT title FROM moz_bookmarks WHERE fk = h.id AND title NOTNULL ORDER BY lastModified DESC LIMIT 1) AS name,
         (SELECT json_group_array(json_array(input, use_count)) FROM moz_inputhistory WHERE place_id = h.id AND input <> '') AS picks
  FROM moz_places h
  WHERE h.id IN (SELECT fk FROM moz_bookmarks WHERE type = 1
                 UNION SELECT place_id FROM moz_inputhistory
                 UNION SELECT id FROM moz_places WHERE visit_count >= :visits AND hidden = 0)
    AND h.url BETWEEN 'http' AND 'httpt'
  ORDER BY h.frecency DESC
  LIMIT 5000`;

// Is it still there, and not switched off by deleting its completion a few times?
const ALLOWED = `
  SELECT 1 FROM moz_places h JOIN moz_origins o ON o.id = h.origin_id
  WHERE h.url_hash = hash(:url) AND h.url = :url
    AND IFNULL(CASE WHEN fixup_url(h.url) = fixup_url(o.host) || '/' THEN o.block_until_ms ELSE o.block_pages_until_ms END, 0) <= :now`;

const CHANGES = ['page-visited', 'page-title-changed', 'page-removed', 'history-cleared',
  'bookmark-added', 'bookmark-removed', 'bookmark-title-changed', 'bookmark-url-changed'];

let pages = null; // a promise for the list, or null when it has to be read (again)

async function query(sql, params) {
  const db = await lazy.PlacesUtils.promiseLargeCacheDBConnection();
  return db.executeCached(sql, params);
}

async function readPages() {
  const rows = await query(PAGES, { visits: MIN_VISITS });
  return rows.map(row => {
    const get = name => row.getResultByName(name);
    const url = get('url');
    return {
      url, ...address(url),
      title: get('name') || get('title') || '',
      names: [get('name'), get('title')].filter(Boolean).map(text => ({ text, plain: plain(text) })),
      bookmarked: !!get('bookmarked'),
      picks: JSON.parse(get('picks')),
      frecency: get('frecency'),
    };
  });
}

function getPages() {
  if (!pages) {
    const mine = pages = readPages();
    mine.catch(error => {
      console.error('Address Bar Complete:', error);
      if (pages === mine) pages = null;
    });
  }
  return pages;
}

// ---- Matching ----

// For comparing: lower case, and "brave shields" finds "brave-shields". Same length as the original.
const plain = text => text.toLowerCase().replace(/[-_+\s]/g, ' ');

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
function wordStart(where, typed, from = 0) {
  let at = where.indexOf(typed, from);
  while (at > 0 && LETTER.test(where[at - 1])) at = where.indexOf(typed, at + 1);
  return at;
}

// Gives the rest of the word you're typing ("dle" for "wor"), or null if the page doesn't match
function match(page, typed) {
  let found = null;
  for (const part of [page.where, ...page.names]) {
    // The site's own name means its front page ("nyt" isn't Wordle), unless you picked another one before
    const from = part === page.where && !page.picked ? page.siteEnd : 0;
    const at = wordStart(part.plain, typed, from);
    if (at < 0) continue;
    // A page that was only visited: a word somewhere in its name isn't enough
    if (at && part !== page.where && !page.bookmarked && !page.picked) continue;
    const rest = part.text.slice(at + typed.length).match(/^[\p{L}\p{N}]*/u)[0];
    found ??= rest;
    if (rest) return rest;
  }
  return found;
}

// How often you picked this page after typing this, or something that starts with it
function picked(page, typed) {
  let most = 0;
  for (const [input, count] of page.picks) if (count > most && plain(input).startsWith(typed)) most = count;
  return most;
}

const isSearch = url => {
  try { return !!lazy.SearchService.parseSubmissionURL(url)?.engine; } catch { return false; }
};

async function best(typed, usable) {
  const found = [];
  for (const page of await getPages()) {
    const times = picked(page, typed);
    const rest = match({ ...page, picked: times }, typed);
    if (rest !== null && usable(page)) found.push({ ...page, picked: times, rest });
  }
  // (the list is in Firefox's own order already, and sorting keeps that among equals)
  found.sort((a, b) => b.picked - a.picked);
  for (const page of found.slice(0, 10)) {
    if (isSearch(page.url)) continue;
    if ((await query(ALLOWED, { url: page.url, now: Date.now() })).length) return page;
  }
  return null;
}

// ---- The address bar's side ----

function makeProvider() {
  const { RESULT_TYPE, RESULT_SOURCE, RESULT_GROUP, PROVIDER_TYPE, HIGHLIGHT } = lazy.UrlbarShared;

  return new class UrlbarProviderWordComplete extends lazy.UrlbarProvider {
    #found = null;

    get type() { return PROVIDER_TYPE.HEURISTIC; }

    getPriority() { return 0; }

    // Looks here already, like Firefox's own autofill, so the rows never have to wait for it
    async isActive(context) {
      const query = this.queryInstance;
      this.#found = null;

      const list = getPages(); // from the first letter on, so it's ready in time
      list.catch(() => {});

      const text = context.searchString;
      if (!context.allowAutofill || context.searchMode || context.restrictToken || context.restrictSource) return false;
      if (text.length < MIN_CHARS || text.length > 100 || text !== text.trim()) return false;
      const typed = plain(text);
      if (!LETTER.test(typed)) return false;
      const history = context.sources.includes(RESULT_SOURCE.HISTORY);
      const bookmarks = context.sources.includes(RESULT_SOURCE.BOOKMARKS);
      if (!history && !bookmarks) return false;
      if (lazy.UrlbarProviderHeuristicFallback.matchUnknownUrl(context)) return false; // you typed an address

      const page = await best(typed, page => (page.bookmarked ? bookmarks || history : history));
      if (!page || query !== this.queryInstance) return false;
      this.#found = { page, query };
      return true;
    }

    async startQuery(context, add) {
      const { page, query } = this.#found ?? {};
      this.#found = null;
      if (!page || query !== this.queryInstance) return;

      const text = context.searchString;
      const isStart = page.shown.toLowerCase().startsWith(text.toLowerCase());
      // (a no-break space, so a normal space typed after the word drops the completion at once)
      const value = text + (isStart ? page.shown.slice(text.length) : `${page.rest}\u00a0– ${page.shown}`);
      add(this, new lazy.UrlbarResult({
        type: RESULT_TYPE.URL,
        source: page.bookmarked ? RESULT_SOURCE.BOOKMARKS : RESULT_SOURCE.HISTORY,
        heuristic: true,
        // Firefox's own completion goes first, except when you picked this page for these letters before
        group: page.picked && !isStart ? RESULT_GROUP.HEURISTIC_BOOKMARK_KEYWORD : RESULT_GROUP.HEURISTIC_HISTORY_URL,
        autofill: {
          type: 'adaptive_url', // Firefox remembers what you typed when you pick one of these
          adaptiveHistoryInput: text.toLowerCase(),
          value,
          selectionStart: text.length,
          selectionEnd: value.length,
          noVisitAction: true,
        },
        payload: {
          url: page.url,
          title: page.title || page.shown,
          icon: lazy.UrlbarShared.getIconForUrl(page.url),
        },
        highlights: { url: HIGHLIGHT.TYPED, title: HIGHLIGHT.TYPED },
      }));

      // Firefox drops its search row when a page is first, so put it back as the second one
      const fallback = lazy.ProvidersManager.getInstanceForSap('urlbar').getProvider('UrlbarProviderHeuristicFallback');
      const search = context.keywordEnabled && await fallback?._engineSearchResult({ queryContext: context, suggestedIndex: 1 });
      if (search && query === this.queryInstance) add(this, search);
    }

    cancelQuery() { this.#found = null; }

    // You went somewhere from the address bar: Firefox has just noted what you typed for it
    onSearchSessionEnd() { pages = null; }
  }();
}

function start() {
  lazy.ProvidersManager.getInstanceForSap('urlbar').registerProvider(makeProvider());
  lazy.PlacesUtils.observers.addListener(CHANGES, () => { pages = null; });
}

// Once the first window is up, so it doesn't slow the start down
if (Services.wm.getMostRecentWindow('navigator:browser')?.gBrowserInit?.delayedStartupFinished) start();
else {
  const topic = 'browser-delayed-startup-finished';
  const ready = () => {
    Services.obs.removeObserver(ready, topic);
    start();
  };
  Services.obs.addObserver(ready, topic);
}

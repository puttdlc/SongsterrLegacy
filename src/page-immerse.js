/*
 * Classic Skin: Immerse mode (runs in the page's MAIN world)
 * ==========================================================
 * Shows a few bars of the tab at a time, zoomed to fill the window, and turns
 * the page as the playback cursor moves on, like a tab tutorial video. On
 * only while <html> has sc-enabled and sc-immerse (the popup's "Immerse").
 *
 * It is Songsterr's own #tablature, pinned to the window and scaled by CSS
 * (base.css immerse), not a copy: the cursor, clicks, loops and note flash
 * keep working, because Songsterr converts clicks from the tab's size on
 * screen. This script decides which bars to show and publishes, on <html>:
 *   data-sc-immersed           set while the view is up
 *   --sc-im-w / -h             the tab's own size: its width is kept while it is
 *                              pinned, and its section (data-sc-im-hold) keeps
 *                              the height, so what follows the tab stays put
 *   --sc-im-x / -y / -s        where it goes and how far it is zoomed
 *   --sc-im-cut-l / -cut-r     what is cut off left and right of the bars
 * and data-sc-im-line on the tab line shown (the other lines are hidden).
 *
 * How many bars (choosePages): Songsterr has already broken the song into
 * lines, so a page never crosses one. Each line is split into whole-bar
 * pages, picking the split with the best trade between two wishes: about
 * IDEAL_BARS bars, and fret numbers about IDEAL_ZOOM times their usual size.
 * Short bars therefore give four or more to a page, dense ones two or three.
 *
 * Reads, from Songsterr's store (as page-flash.js does):
 *   <player>.getCursor() / cursor.position.cursor   playing / paused position
 *   part.current.timestamps, .timeline              position -> bar
 *   part.current.measures[].layouts[]               { line, x, width }
 *   multiPart.view.lineGroups[]                     { width, height }
 *
 * Guarantees:
 *   - Read-only towards Songsterr: no dispatch, no patched functions.
 *   - Anything missing or unexpected leaves (or puts back) the normal page.
 *   - Never in the editor or while printing.
 *   - Off: no per-frame work, only a 4Hz check.
 */
(() => {
  'use strict';

  const root = document.documentElement;
  const IDEAL_BARS = 4;
  const IDEAL_ZOOM = 1.9;       // screen px per tab unit (Songsterr's usual is about 1)
  const MAX_ZOOM = 4;
  const BARS_WEIGHT = 0.35;     // against ZOOM_WEIGHT, see pageCost
  const ZOOM_WEIGHT = 1.5;
  const EDGE = 1.5;             // tab units kept either side of a page (its bar lines)
  const IDLE_MS = 250;
  const GRACE_MS = 1000;        // how long a track switch may leave us without data
  const WHEEL_STEP = 60;
  const WHEEL_REST_MS = 250;
  const VARS = ['--sc-im-w', '--sc-im-h', '--sc-im-x', '--sc-im-y', '--sc-im-s', '--sc-im-cut-l', '--sc-im-cut-r'];
  const NOT_THE_TAB = '#controls, #tablist, #sc-welcome, main[id^="panel-"], [role="dialog"], [class*="_popupsLayer"], input, textarea, select';

  let store = null;
  let stage = null;             // our invisible box: the room left between the docked bars
  let view = null;              // while up: { tab, width, model, page, shown, checkedAt, lostAt }
  let browse = null;            // wheel, while paused: { page, cursor }

  function enabled() {
    return root.classList.contains('sc-enabled') && root.classList.contains('sc-immerse');
  }

  // --- Songsterr's store (see page-flash.js) ---------------------------------
  function findStore() {
    const el = document.getElementById('root');
    if (!el || !el.__k) return null;
    const queue = [el.__k];
    for (let seen = 0; queue.length && seen < 500; seen++) {
      const node = queue.shift();
      if (!node) continue;
      for (const key of ['store', 'context', 'value']) {
        const s = node.props && node.props[key];
        if (s && typeof s.get === 'function' && typeof s.dispatch === 'function') return s;
      }
      if (Array.isArray(node.__k)) {
        for (const child of node.__k) if (child && typeof child === 'object') queue.push(child);
      }
    }
    return null;
  }

  function readState() {
    if (!store) store = findStore();
    if (!store) return null;
    try {
      const state = store.get();
      if (state && state.part) return state;
    } catch (_) { /* stale: look it up again */ }
    store = null;
    return null;
  }

  function playing(state) {
    return !!(state.player && state.player.shouldPlay);
  }

  // Song position in ms. Like Songsterr's own cursor: the player's clock
  // while it plays, the stored position otherwise (it moves on a seek).
  function cursorOf(state) {
    if (playing(state)) {
      try {
        const runtime = state.services && state.services.playerRuntime;
        const player = (runtime && runtime.getPlayer('tab')) || state.player.instance;
        const t = Number(player.getCursor());
        if (Number.isFinite(t)) return t;
      } catch (_) { /* fall back */ }
    }
    const t = Number(state.cursor && state.cursor.position && state.cursor.position.cursor);
    return Number.isFinite(t) ? t : 0;
  }

  // --- Pages -----------------------------------------------------------------
  // The largest zoom at which `width` x `height` tab units fit the stage.
  function fitZoom(width, height, room) {
    return Math.min(MAX_ZOOM, room.width / width, room.height / height);
  }

  // 0 is ideal. Both parts are in doublings, so half as many and twice as
  // many bars (or half and twice the size) count the same.
  function pageCost(bars, zoom) {
    return BARS_WEIGHT * Math.log2(bars / IDEAL_BARS) ** 2 + ZOOM_WEIGHT * Math.log2(zoom / IDEAL_ZOOM) ** 2;
  }

  // Best split of one line's bars into pages. best[i] is the cheapest way to
  // show the first i bars; each page's cost counts once per bar on it, so a
  // poor page can't hide behind a good one.
  function choosePages(line, room) {
    const { bars, height } = line;
    const best = [{ cost: 0, from: 0 }];
    for (let to = 1; to <= bars.length; to++) {
      for (let from = 0; from < to; from++) {
        const n = to - from;
        const width = bars[to - 1].right - bars[from].left + 2 * EDGE;
        const cost = best[from].cost + n * pageCost(n, fitZoom(width, height, room));
        if (!best[to] || cost < best[to].cost) best[to] = { cost, from };
      }
    }
    const pages = [];
    for (let to = bars.length; to > 0; to = best[to].from) {
      const from = best[to].from;
      pages.unshift({ line: line.index, left: bars[from].left, right: bars[to - 1].right, bars: to - from });
    }
    return pages;
  }

  function linesOf(part, groups) {
    const lines = new Map();
    for (const measure of part.measures) {
      for (const layout of measure.layouts || []) {
        const line = layout && layout.line;
        if (!line || !Number.isFinite(line.index) || !(layout.width > 0) || !Number.isFinite(layout.x)) continue;
        if (!lines.has(line.index)) {
          const group = groups[line.index];
          const width = Number(group && group.width) || line.expectedSliceWidth;
          const height = Number(group && group.height) || line.height;
          if (!(width > 0) || !(height > 0)) return [];
          lines.set(line.index, { index: line.index, width, height, bars: [] });
        }
        lines.get(line.index).bars.push({ left: layout.x, right: layout.x + layout.width });
      }
    }
    const sorted = [...lines.values()].sort((a, b) => a.index - b.index);
    for (const line of sorted) {
      line.bars.sort((a, b) => a.left - b.left);
      // The tuning, clef and time signature before the first bar, and the
      // closing bar line, belong to the outer pages.
      line.bars[0].left = Math.min(0, line.bars[0].left);
      line.bars[line.bars.length - 1].right = Math.max(line.width, line.bars[line.bars.length - 1].right);
    }
    return sorted;
  }

  // Everything that depends on the track, its layout and the window size;
  // kept until one of them changes.
  function modelFor(state, room) {
    const multi = state.multiPart && state.multiPart.view;
    const current = state.part.current;
    if (!current) return null;
    const shown = multi && Array.isArray(multi.parts) && multi.parts.find((p) => p && p.partId === current.partId);
    const part = shown || current;
    const groups = (multi && multi.lineGroups) || [];
    const old = view && view.model;
    if (old && old.part === part && old.groups === multi?.lineGroups
      && old.room.width === room.width && old.room.height === room.height) return old;
    if (!Array.isArray(part.measures) || !Array.isArray(part.timestamps) || !part.timestamps.length
      || !part.timeline || typeof part.timeline.get !== 'function') return null;
    const lines = linesOf(part, groups);
    const pages = lines.flatMap((line) => choosePages(line, room));
    if (!pages.length) return null;
    return { part, groups: multi?.lineGroups, room, pages, sizes: new Map(lines.map((l) => [l.index, l])) };
  }

  function pageAt(model, cursor) {
    const ts = model.part.timestamps;
    let lo = 0;
    let hi = ts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (ts[mid] <= cursor) lo = mid;
      else hi = mid - 1;
    }
    const entry = model.part.timeline.get(ts[lo]);
    const beat = entry && entry.beats && entry.beats[0];
    const layout = (entry && entry.measureLayout) || (beat && beat.layout && beat.layout.measureLayout);
    if (!layout || !layout.line) return -1;
    const x = layout.x + layout.width / 2;
    return model.pages.findIndex((p) => p.line === layout.line.index && x >= p.left && x <= p.right);
  }

  // --- The view --------------------------------------------------------------
  function roomLeft() {
    if (!stage) {
      stage = document.createElement('div');
      stage.id = 'sc-immerse-stage';
      stage.setAttribute('aria-hidden', 'true');
    }
    if (!stage.isConnected) document.body.append(stage);
    const r = stage.getBoundingClientRect();
    return { left: r.left, top: r.top, width: r.width, height: r.height };
  }

  function setVar(name, value) {
    if (root.style.getPropertyValue(name) !== value) root.style.setProperty(name, value);
  }

  function groupOf(tab, line) {
    return tab.querySelector(`div[data-line-unit-index="${line}"]`);
  }

  function markLine(tab, group) {
    for (const el of tab.querySelectorAll('[data-sc-im-line]')) if (el !== group) el.removeAttribute('data-sc-im-line');
    if (!group.hasAttribute('data-sc-im-line')) group.setAttribute('data-sc-im-line', '');
  }

  function show(tab, model, index, room) {
    const page = model.pages[index];
    const group = groupOf(tab, page.line);
    const size = model.sizes.get(page.line);
    if (!group || !size) return false;
    // Tab units -> the tab's own px, before zooming.
    const unit = view.width / size.width;
    const top = group.offsetTop + group.clientTop;
    const height = group.clientHeight || size.height * unit;
    const left = (page.left - EDGE) * unit;
    const width = (page.right - page.left + 2 * EDGE) * unit;
    const zoom = Math.min(MAX_ZOOM / unit, room.width / width, room.height / height);
    const key = [index, top, height, zoom, room.left, room.top].map((n) => Math.round(n * 1000)).join();
    markLine(tab, group);
    if (key === view.shown) return true;
    // Slide between pages of one line; a new line appears in place.
    const slide = view.line === page.line && view.model === model;
    if (root.hasAttribute('data-sc-im-slide') !== slide) root.toggleAttribute('data-sc-im-slide', slide);
    setVar('--sc-im-s', String(zoom));
    setVar('--sc-im-x', `${room.left + (room.width - width * zoom) / 2 - left * zoom}px`);
    setVar('--sc-im-y', `${room.top + (room.height - height * zoom) / 2 - top * zoom}px`);
    setVar('--sc-im-cut-l', `${left}px`);
    setVar('--sc-im-cut-r', `${view.width - left - width}px`);
    Object.assign(view, { shown: key, line: page.line });
    return true;
  }

  function enter(tab) {
    const { width, height } = tab.getBoundingClientRect();
    if (!(width > 0) || !tab.parentElement) return false;
    view = { tab, width, height, hold: tab.parentElement, minHeight: tab.style.minHeight, model: null, page: -1, shown: '', line: -1, lostAt: 0 };
    return true;
  }

  function leave() {
    if (!view) return;
    const { tab, line, hold, minHeight } = view;
    const wasUp = root.hasAttribute('data-sc-immersed');
    view = null;
    browse = null;
    root.removeAttribute('data-sc-immersed');
    root.removeAttribute('data-sc-im-slide');
    for (const name of VARS) root.style.removeProperty(name);
    for (const el of document.querySelectorAll('[data-sc-im-line]')) el.removeAttribute('data-sc-im-line');
    hold.removeAttribute('data-sc-im-hold');
    // Songsterr stretches the tab to its section's height when tracks are added
    // or removed: don't leave it stretched to the height we held.
    if (tab.style.minHeight !== minHeight) tab.style.minHeight = '';
    if (stage) stage.remove();
    // The page couldn't scroll meanwhile: go to the line that was showing.
    const group = wasUp && tab.isConnected && line > 0 ? groupOf(tab, line) : null;
    if (group) window.scrollTo(0, Math.max(0, window.scrollY + group.getBoundingClientRect().top - 60));
  }

  // One pass. Returns false when Immerse mode can't be shown right now.
  function update() {
    const tab = document.getElementById('tablature');
    if (!tab || !tab.isConnected) return false;
    const state = readState();
    if (!state || (state.queryContent && state.queryContent.open === 'editor')) return false;
    if (state.multiPart && state.multiPart.view && state.multiPart.view.renderInfo && state.multiPart.view.renderInfo.print) return false;
    if (view && view.tab !== tab) leave();
    if (!view && !enter(tab)) return false;
    const room = roomLeft();
    if (!(room.width > 100) || !(room.height > 60)) return false;
    const model = modelFor(state, room);
    if (!model) return false;
    const cursor = cursorOf(state);
    if (browse && (playing(state) || browse.cursor !== cursor || browse.model !== model)) browse = null;
    const index = browse ? browse.page : pageAt(model, cursor);
    if (index < 0) return false;
    // Pinning changes what offsetTop is measured from, so it comes first.
    setVar('--sc-im-w', `${view.width}px`);
    setVar('--sc-im-h', `${view.height}px`);
    if (!view.hold.hasAttribute('data-sc-im-hold')) view.hold.setAttribute('data-sc-im-hold', '');
    if (!root.hasAttribute('data-sc-immersed')) root.setAttribute('data-sc-immersed', '');
    if (!show(tab, model, index, room)) return false;
    Object.assign(view, { model, page: index, cursor, playing: playing(state) });
    return true;
  }

  function tick() {
    let ok = false;
    if (enabled()) {
      try { ok = update(); } catch (_) { /* treated as not available */ }
    }
    if (ok) {
      view.lostAt = 0;
    } else if (view) {
      // Switching tracks leaves a moment without data: hold the last page
      // for it, unless we were told to stop or the tab itself has gone.
      const now = performance.now();
      const tab = document.getElementById('tablature');
      const editor = tab && tab.getAttribute('data-editor') === 'on';
      const print = tab && tab.getAttribute('data-print') === 'on';
      if (!view.lostAt) view.lostAt = now;
      if (!enabled() || tab !== view.tab || editor || print || now - view.lostAt > GRACE_MS) leave();
    }
    if (view) requestAnimationFrame(tick);
    else setTimeout(tick, IDLE_MS);
  }

  // The pinned tab has nothing to scroll: while paused, the wheel turns pages
  // instead (until the cursor moves or playback starts).
  let wheelSum = 0;
  let wheelAt = 0;
  window.addEventListener('wheel', (event) => {
    if (!view || !view.model || !root.hasAttribute('data-sc-immersed') || event.ctrlKey) return;
    if (event.target instanceof Element && event.target.closest(NOT_THE_TAB)) return;
    event.preventDefault();
    const now = performance.now();
    if (view.playing || now - wheelAt < WHEEL_REST_MS) return;
    const delta = event.deltaY || event.deltaX;
    wheelSum = Math.sign(wheelSum) === Math.sign(delta) ? wheelSum + delta : delta;
    // (deltaMode 1: Firefox counts in lines, three to a notch)
    if (Math.abs(wheelSum) < (event.deltaMode ? 1 : WHEEL_STEP)) return;
    const page = Math.max(0, Math.min(view.model.pages.length - 1, view.page + Math.sign(wheelSum)));
    wheelSum = 0;
    wheelAt = now;
    browse = { page, cursor: view.cursor, model: view.model };
  }, { passive: false });

  tick();
})();

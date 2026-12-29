/*
 * Classic Skin: Immerse mode (runs in the page's MAIN world)
 * ==========================================================
 * Zooms in on the bars being played and hides the rest of the tab, like a tab
 * tutorial video. On only while <html> has sc-enabled and sc-immerse (the
 * popup's "Immerse mode", and its button on the page pressed), in one of two
 * styles:
 *   side scroll (sc-immerse-scroll)   the tab glides past as one long line, the
 *                                     cursor staying near ANCHOR of the way in,
 *                                     so what comes next is always in sight
 *   pages (sc-immerse-pages)          a few whole bars fill the window, and the
 *                                     page turns after them, at once (no motion)
 *
 * It is Songsterr's own #tablature, pinned to the window and scaled by CSS
 * (base.css immerse), not a copy: the cursor, clicks, loops and note flash
 * keep working, because Songsterr converts clicks from the tab's size on
 * screen. This script publishes, on <html>:
 *   data-sc-immersed           "scroll" or "pages" while the view is up
 *   --sc-im-w / -h             the tab's own size: its width is kept while it is
 *                              pinned, and its section (data-sc-im-hold) keeps
 *                              the height, so what follows the tab stays put
 *   --sc-im-s                  how far it is zoomed
 *   --sc-im-x / -y             pages: where it goes (side scroll writes the
 *                              tab's own inline `translate` instead: a variable
 *                              on <html> would restyle the page every frame)
 * and data-sc-im-line on the tab lines shown (the others are hidden), with, in
 * pages, --sc-im-clip: the part of the line that shows (--sc-im-ink: the same
 * for all but the cursor).
 *
 * Side scroll: Songsterr has broken the song into lines, one under the other.
 * The line in view stays as it is; the ones before and after it are drawn
 * beside it, staves level (--sc-im-dx / -dy on each line, applied to what is
 * inside it). In multitrack, lines space their tracks differently: all get the
 * widest spacing (levelTracks), so no track steps up or down between lines. The line's own box doesn't move, so Songsterr still loads the
 * next lines before they are needed. A click on a line drawn beside the
 * current one is moved back to where that line really is before Songsterr
 * reads it (undisplace). The speed is even within a bar and eases from one
 * bar's to the next (pathOf), rather than following every beat's spacing.
 *
 * Pages (choosePages): a page never crosses one of Songsterr's lines. Each
 * line is split into whole-bar pages, picking the split with the best trade
 * between two wishes: about IDEAL_BARS bars, and fret numbers about
 * IDEAL_ZOOM times their usual size. Bars of rest that Songsterr draws as one
 * (joinRests) count as one bar: a page never cuts through them.
 * Right of the page stands a ghost: a faded copy of the bar that plays after
 * it (ghostFor), or as much of its start as fits in GHOST_SHARE of the
 * window (more where a page at PAGE_MAX_ZOOM leaves room). It follows the playing order, so at a repeat it is the bar the
 * music goes back to, even when that bar is also on the page. Lines that are
 * jumped to are copied while Songsterr has them loaded; with no copy to be
 * had there is no ghost, never a wrong one.
 *
 * Reads, from Songsterr's store (as page-flash.js does):
 *   <player>.getCursor() / cursor.position.cursor   playing / paused position
 *   part.current.timestamps, .timeline              position -> bar
 *   multiPart.view.staves[].part, else part.current   the track on screen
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

  // Firefox runs this again in open tabs when the extension updates.
  if (window.__scImmerse) return;
  Object.defineProperty(window, '__scImmerse', { value: true });

  const root = document.documentElement;
  const IDEAL_BARS = 4;
  const IDEAL_ZOOM = 1.9;       // screen px per tab unit (Songsterr's usual is about 1)
  const MAX_ZOOM = 4;           // when weighing up pages (choosePages)
  const PAGE_MAX_ZOOM = 1.7;    // pages: never shown larger, however few bars one has
  const SCROLL_MIN_ZOOM = 1.4;  // side scroll: IDEAL_BARS in sight, within these
  const SCROLL_MAX_ZOOM = 2.2;
  const ANCHOR = 0.25;          // side scroll: how far in from the left the cursor stays
  const GLIDE_MS = 90;
  const JOIN_GAP = 80;          // tab units
  const BARS_WEIGHT = 0.7;      // against ZOOM_WEIGHT, see pageCost
  const ZOOM_WEIGHT = 1.5;
  const EDGE = 1.5;             // tab units kept either side of a page (its bar lines)
  const CURSOR_HALF = 13;       // tab units: half Songsterr's cursor (10.5), and its next step
  const GHOST_SHARE = 0.2;      // pages: most of the window the next bar's ghost may take
  const IDLE_MS = 250;
  const GRACE_MS = 1000;        // how long a track switch may leave us without data
  const WHEEL_STEP = 60;
  const WHEEL_REST_MS = 250;
  const VARS = ['--sc-im-w', '--sc-im-h', '--sc-im-x', '--sc-im-y', '--sc-im-s'];
  const NOT_THE_TAB = '#controls, #tablist, #sc-welcome, main[id^="panel-"], [role="dialog"], [class*="_popupsLayer"], input, textarea, select';

  let store = null;
  let stage = null;             // our invisible box: the room left between the docked bars
  let view = null;              // while up: see enter()
  let ghost = null;             // our copy of the next bar
  let browse = null;            // wheel, while paused: { page or x, cursor, model }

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
        const cost = best[from].cost + n * pageCost(n, fitZoom(width / (1 - GHOST_SHARE), height, room));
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

  function linesOf(part, groups, restsJoined) {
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
          // Top of the line -> this track's first string (tracks above it included).
          const staff = (Number(line.groupOffsetY) || 0) + (Number(line.staffOffset) || 0);
          // The same for every track of the line, top to bottom.
          const all = (group && group.lines) || [];
          const tops = all.map((l) => Number(l.groupOffsetY) || 0);
          const tracks = all.map((l, i) => tops[i] + (Number(l.staffOffset) || 0));
          lines.set(line.index, { index: line.index, width, height, staff, tops, tracks, end: 0, bars: [] });
        }
        lines.get(line.index).bars.push({ left: layout.x, right: layout.x + layout.width, line, measure, layout });
      }
    }
    const sorted = [...lines.values()].sort((a, b) => a.index - b.index);
    for (const line of sorted) {
      line.bars.sort((a, b) => a.left - b.left);
      if (restsJoined) line.bars = joinRests(line.bars);
      // The tuning, clef and time signature before the first bar, and the
      // closing bar line, belong to the outer pages.
      line.bars[0].left = Math.min(0, line.bars[0].left);
      const final = line.bars[line.bars.length - 1];
      line.end = final.right;   // where the next line joins on (side scroll)
      final.right = Math.max(line.width, final.right);
    }
    return sorted;
  }

  // Several bars of rest in a row are drawn as a single one, with one long rest
  // in the middle; each still has a slice of it as its layout. (Not in every
  // view: a lead sheet draws them one by one, see modelFor.)
  // Two bars belong to the same one if Songsterr says so (the layout's
  // multiRest { start, end }; the measure's multiRestGroupStart before Dec
  // 2026). Without either: if both are whole rests without a place of their
  // own for the rest sign, and nothing is written between them.
  function sameRest(a, b) {
    if ('multiRest' in b.layout) {
      const [one, two] = [a.layout.multiRest, b.layout.multiRest];
      return !!one && !!two && one.start === two.start;
    }
    const group = b.measure.multiRestGroupStart;
    if (group !== undefined) return group === a.measure.multiRestGroupStart;
    const joined = (bar) => (bar.measure.rest === true || bar.measure.restType === 'whole') && bar.layout.centerWholeRest === false;
    return joined(a) && joined(b) && b.measure.index === a.measure.index + 1
      && !(a.measure.repeat || a.measure.doubleBarline || a.measure.doubleBarlineMarker)
      && !(b.measure.repeatStart || b.measure.hasSignature || b.layout.measureHeaderEndOffset > 0);
  }

  function joinRests(bars) {
    const joined = [];
    for (const bar of bars) {
      const last = joined[joined.length - 1];
      if (last && sameRest(last, bar)) {
        Object.assign(last, { right: Math.max(last.right, bar.right), measure: bar.measure, layout: bar.layout });
        last.whole = { line: last.line, x: last.whole ? last.whole.x : last.left, width: 0 };
        last.whole.width = last.right - last.whole.x;
      } else {
        joined.push(bar);
      }
    }
    return joined;
  }

  // The bar as drawn: all of a joined rest for any of its bars.
  function drawnBar(model, layout) {
    const line = model.sizes.get(layout.line.index);
    const x = layout.x + layout.width / 2;
    const rest = line && line.bars.find((b) => b.whole && x >= b.whole.x && x <= b.whole.x + b.whole.width);
    return rest ? rest.whole : layout;
  }

  // Songsterr may lay the same track out again in place (e.g. joining its bars of
  // rest a moment after the tab appears): a number that changes when it does.
  function layoutSum(part, restsJoined) {
    let sum = restsJoined ? 1 : 0;
    const add = (n) => { sum = (sum * 31 + (Number.isFinite(n) ? n : -1)) % 1e9; };
    for (const measure of part.measures) {
      add(measure.multiRestGroupStart);
      for (const layout of measure.layouts || []) {
        add(layout && layout.x);
        add(layout && layout.width);
        add(layout && layout.centerWholeRest === false ? 1 : 0);
        add(layout && layout.line && layout.line.index);
      }
    }
    return sum;
  }

  // Everything that depends on the track, its layout and the window size;
  // kept until one of them changes.
  function modelFor(state, room) {
    const multi = state.multiPart && state.multiPart.view;
    const current = state.part.current;
    if (!current) return null;
    // (staves since Dec 2026, parts before)
    const parts = multi && (Array.isArray(multi.staves) ? multi.staves.map((s) => s && s.part) : multi.parts);
    const shown = Array.isArray(parts) && parts.find((p) => p && p.partId === current.partId);
    const part = shown || current;
    const groups = (multi && multi.lineGroups) || [];
    const rendered = multi && multi.renderInfo && multi.renderInfo.renderedState;
    const restsJoined = !(rendered && rendered.collapseMultiRests === false);
    const old = view && view.model;
    const now = performance.now();
    if (old && old.part === part && old.groups === multi?.lineGroups
      && old.room.width === room.width && old.room.height === room.height) {
      if (now - old.checkedAt < IDLE_MS) return old;
      old.checkedAt = now;
      if (Array.isArray(part.measures) && layoutSum(part, restsJoined) === old.sum) return old;
    }
    if (!Array.isArray(part.measures) || !Array.isArray(part.timestamps) || !part.timestamps.length
      || !part.timeline || typeof part.timeline.get !== 'function') return null;
    const lines = linesOf(part, groups, restsJoined);
    const pages = lines.flatMap((line) => choosePages(line, room));
    if (!pages.length) return null;
    const strip = stripOf(part, lines);
    const model = {
      part, groups: multi?.lineGroups, room, pages, strip, sizes: new Map(lines.map((l) => [l.index, l])),
      visits: strip.runs.flat(), copies: new Map(), jumpLines: new Set(),
      sum: layoutSum(part, restsJoined), checkedAt: now
    };
    planGhosts(model);
    return model;
  }

  function pageAt(model, cursor) {
    const ts = model.part.timestamps;
    let lo = 0;
    let hi = ts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (ts[mid] <= cursor + 0.01) lo = mid;   // (rounding between tracks)
      else hi = mid - 1;
    }
    const entry = model.part.timeline.get(ts[lo]);
    const beat = entry && entry.beats && entry.beats[0];
    const layout = (entry && entry.measureLayout) || (beat && beat.layout && beat.layout.measureLayout);
    if (!layout || !layout.line) return -1;
    return pageOf(model.pages, layout);
  }

  function pageOf(pages, layout) {
    const x = layout.x + layout.width / 2;
    return pages.findIndex((p) => p.line === layout.line.index && x >= p.left && x <= p.right);
  }

  // --- The next bar's ghost (pages) ------------------------------------------
  // visits: every bar as played, repeats unrolled. Does visit b play straight
  // on from visit a, on the same page?
  function playsOn(a, b) {
    const gap = b.layout.x - a.layout.x - a.layout.width;
    return a.page === b.page && a.layout !== b.layout && gap > -2 && gap < JOIN_GAP;
  }

  // How much of a bar the ghost may show beside a page, in tab units: its share
  // of the window, or all that a page held at PAGE_MAX_ZOOM leaves free.
  function ghostWidth(page, layout, room) {
    const width = page.right - page.left;
    const spare = room.width / PAGE_MAX_ZOOM - width - 2 * EDGE;
    return Math.min(layout.width, Math.max((width * GHOST_SHARE) / (1 - GHOST_SHARE), spare));
  }

  // The room each page keeps for its ghosts: the widest it will have, so the
  // zoom stays the same from one repeat to the next.
  function planGhosts(model) {
    const { visits, pages } = model;
    for (const v of visits) v.page = pageOf(pages, v.layout);
    for (let i = 0; i + 1 < visits.length; i++) {
      const page = pages[visits[i].page];
      const next = visits[i + 1];
      if (!page || playsOn(visits[i], next)) continue;
      page.ghost = Math.max(page.ghost || 0, ghostWidth(page, drawnBar(model, next.layout), model.room));
      if (next.layout.line.index !== page.line + 1) model.jumpLines.add(next.layout.line.index);
    }
  }

  function visitAt(visits, t) {
    let i = visits.length - 1;
    while (i > 0 && visits[i].t0 > t + 0.01) i--;
    return i;
  }

  // The bar that plays once this page is left (or jumped back in), from the
  // cursor on: follow the bars that play straight on to the first that doesn't.
  function ghostFor(model, index, state, cursor) {
    const { visits } = model;
    let i = browse ? visits.findIndex((v) => v.page === index) : visitAt(visits, cursor);
    if (i < 0) return null;
    // A loop set by the user goes back to its start.
    const loop = (state.cursor && state.cursor.position) || {};
    const looping = !browse && loop.loopEnd > 0 && cursor < loop.loopEnd;
    for (; ; i++) {
      const next = visits[i + 1];
      if (looping && (!next || next.t0 >= loop.loopEnd - 1)) return drawnBar(model, visits[visitAt(visits, loop.loopStart)].layout);
      if (!next) return null;
      if (!playsOn(visits[i], next)) return drawnBar(model, next.layout);
    }
  }

  // A plain copy of a tab line's drawing: no track name (multitrack), ids, data marks, cursor or
  // flashes, so nobody (Songsterr, page-flash.js) takes it for the real one.
  function copyOf(svg) {
    const copy = svg.cloneNode(true);
    for (const el of copy.querySelectorAll('defs, symbol, .sc-flash, [id$="-ptnm"], use[href^="#cursor-playhead"]')) el.remove();
    for (const el of [copy, ...copy.querySelectorAll('*')]) {
      for (const { name } of [...el.attributes]) {
        if (name === 'id' || name === 'role' || name === 'tabindex' || name.startsWith('data-') || name.startsWith('aria-')) el.removeAttribute(name);
      }
    }
    return copy;
  }

  // Multitrack: each line gives its tracks the room they need there, so they
  // stand further apart on some lines than on others. How far each track of a
  // line has to move to stand at `staves` (first strings, from the shown track's).
  function trackShifts(own, staves) {
    const count = own.tracks.length;
    if (count < 2 || !staves || staves.length !== count) return null;
    const shifts = own.tracks.map((y, i) => staves[i] - (y - own.staff));
    return shifts.some((dy) => Math.abs(dy) >= 0.01) ? shifts : null;
  }

  // The track that a height on a line belongs to.
  function trackAt(tops, y) {
    let i = tops.length - 1;
    while (i > 0 && tops[i] > y) i--;
    return i;
  }

  // Moves a line's tracks there, on Songsterr's drawing (side scroll; unlevel
  // undoes it) or our copy. What joins them (the line at the start, a piano's
  // brace and bar lines) is stretched to match.
  function levelTracks(svg, own, staves) {
    const shifts = trackShifts(own, staves);
    const groups = [...svg.children].filter((el) => el.localName === 'g');
    if (!shifts || groups.length < shifts.length) return;
    const place = (el, value) => { if (el.getAttribute('transform') !== value) el.setAttribute('transform', value); };
    shifts.forEach((dy, i) => place(groups[i], `translate(0, ${dy})`));
    for (const el of jointsOf(groups[shifts.length])) {
      const [from, to] = spanOf(el);
      if (!(to > from)) continue;
      const top = from + shifts[trackAt(own.tops, from)];
      const scale = (to + shifts[trackAt(own.tops, to)] - top) / (to - from);
      place(el, `matrix(1 0 0 ${scale} 0 ${top - from * scale})`);
    }
  }

  function jointsOf(group) {
    return group ? group.querySelectorAll(':scope > line, :scope > svg, :scope > g > path') : [];
  }

  function spanOf(el) {
    const number = (name) => Number(el.getAttribute(name));
    if (el.localName === 'line') return [number('y1'), number('y2')];
    if (el.localName === 'svg') return [number('y'), number('y') + number('height')];
    const match = /^M[^,]+,(-?[\d.]+)V(-?[\d.]+)/.exec(el.getAttribute('d') || '');
    return match ? [Number(match[1]), Number(match[2])] : [NaN, NaN];
  }

  function unlevel(line) {
    const svg = line.querySelector(':scope > svg');
    if (!svg || !levelled.delete(svg)) return;
    const groups = [...svg.children].filter((el) => el.localName === 'g');
    for (const el of [...groups, ...jointsOf(groups[groups.length - 1])]) el.removeAttribute('transform');
    for (const el of line.children) el.style.removeProperty('--sc-im-dy');
  }
  const levelled = new WeakSet();

  function lineSvg(tab, line) {
    const group = groupOf(tab, line);
    return group && group.querySelector(':scope > svg');
  }

  // What is written on a line. Songsterr draws another track into the same
  // svg, and tracks with the same rhythm have the same bar geometry.
  function inkOf(svg) {
    return Array.from(svg.querySelectorAll('path[data-notes-measure]'), (p) => p.getAttribute('d')).join();
  }

  // Keep a copy of every line that gets jumped to, for when it is unloaded.
  function keepCopies(tab, model) {
    for (const line of model.jumpLines) {
      const svg = lineSvg(tab, line);
      const ink = svg && inkOf(svg);
      const kept = model.copies.get(line);
      if (svg && !(kept && kept.ink === ink)) model.copies.set(line, { ink, svg: copyOf(svg) });
    }
  }

  // Stands the ghost at `left`, its strings level with the page's (`beside`).
  function showGhost(tab, model, layout, width, left, staffTop, unit, beside) {
    const line = layout && layout.line.index;
    const size = layout && model.sizes.get(line);
    const live = size && lineSvg(tab, line);
    const kept = size && model.copies.get(line);
    const source = live || (kept && kept.svg);
    if (!source) {
      dropGhost();
      return;
    }
    const top = staffTop - size.staff * unit;
    const key = [line, layout.x, width, left, top, unit, beside.index].join();
    if (ghost && ghost.isConnected && ghost.parentNode === tab && view.ghostKey === key && view.ghostSource === source && !(view.checkInk && live && inkOf(live) !== view.ghostInk)) return;
    const copy = copyOf(source);
    levelTracks(copy, size, beside.tracks.map((y) => y - beside.staff));
    copy.setAttribute('viewBox', `${layout.x} 0 ${width} ${size.height}`);
    copy.setAttribute('preserveAspectRatio', 'none');
    if (!ghost) {
      ghost = document.createElement('div');
      ghost.id = 'sc-im-ghost';
      ghost.setAttribute('aria-hidden', 'true');
    }
    Object.assign(ghost.style, { left: `${left}px`, top: `${top}px`, width: `${width * unit}px`, height: `${size.height * unit}px` });
    ghost.toggleAttribute('data-sc-cut', width < layout.width - 1);
    ghost.replaceChildren(copy);
    if (ghost.parentNode !== tab) tab.append(ghost);
    Object.assign(view, { ghostKey: key, ghostSource: source, ghostInk: live ? inkOf(live) : '' });
  }

  function dropGhost() {
    if (ghost) ghost.remove();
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

  function setVar(name, value, el = root) {
    if (el.style.getPropertyValue(name) !== value) el.style.setProperty(name, value);
  }

  function groupOf(tab, line) {
    return tab.querySelector(`div[data-line-unit-index="${line}"]`);
  }

  // Where Songsterr's cursor stands on this line, in tab units (it moves it
  // with a transform attribute, 6 units left of the spot); NaN when hidden.
  function cursorAt(group) {
    const use = group.querySelector('use[href^="#cursor-playhead"]');
    if (!use || use.style.visibility === 'hidden') return NaN;
    const match = /translate\(\s*(-?[\d.]+)/.exec(use.getAttribute('transform') || '');
    return match ? Number(match[1]) + 6 : NaN;
  }

  // What shows of the line: the page's bars and, where the cursor hangs over
  // their edge, the cursor. After the last note it runs on over the ghost, up
  // to the next bar's first note, so it gets a window of its own out there
  // (joined to the page's by a line without height). Sideways only: what
  // stands above and below the line stays whole.
  function clipFor(head, left, right, beside, unit) {
    const from = (head - CURSOR_HALF) * unit;
    const to = (head + CURSOR_HALF) * unit;
    const near = to > left && from < right + beside;
    const l = near ? Math.min(left, from) : left;
    const r = near && from <= right ? Math.max(right, to) : right;
    const T = '-100vh';
    const B = 'calc(100% + 100vh)';
    const box = (a, b) => `${a}px ${T}, ${b}px ${T}, ${b}px ${B}, ${a}px ${B}`;
    if (!near || from <= right) return `polygon(${box(l, r)})`;
    return `polygon(${l}px ${T}, ${box(from, to)}, ${from}px ${T}, ${r}px ${T}, ${r}px ${B}, ${l}px ${B})`;
  }

  // The same page edges for everything on the line but the cursor, in tab
  // units: the cursor's window must not uncover the next bar's real notes.
  function inkClip(l, r) {
    return `polygon(${l}px -9999px, ${r}px -9999px, ${r}px 9999px, ${l}px 9999px)`;
  }

  function showPage(tab, model, index, room, state, cursor, now) {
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
    const next = ghostFor(model, index, state, cursor);
    const shown = next ? ghostWidth(page, next, model.room) : 0;
    const beside = Math.max(page.ghost || 0, shown) * unit;
    const zoom = Math.min(PAGE_MAX_ZOOM / unit, room.width / (width + beside), room.height / height);
    view.checkInk = now - view.measuredAt > IDLE_MS;
    if (view.checkInk) {
      view.measuredAt = now;
      keepCopies(tab, model);
    }
    showGhost(tab, model, next, shown, page.right * unit, top + size.staff * unit, unit, size);
    setVar('--sc-im-clip', clipFor(cursorAt(group), left, left + width, beside, unit), group);
    setVar('--sc-im-ink', inkClip(page.left - EDGE, page.right + EDGE), group);
    const key = [index, top, left, width + beside, height, zoom, room.left, room.top, room.width, room.height].map((n) => Math.round(n * 1000)).join();
    for (const el of tab.querySelectorAll('[data-sc-im-line]')) if (el !== group) unmarkLine(el);
    if (!group.hasAttribute('data-sc-im-line')) group.setAttribute('data-sc-im-line', '');
    // Track names start with the line: further on only their end would show.
    group.toggleAttribute('data-sc-im-mid', page.left > size.bars[0].left);
    if (key === view.shown) return true;
    setVar('--sc-im-s', String(zoom));
    setVar('--sc-im-x', `${room.left + (room.width - (width + beside) * zoom) / 2 - left * zoom}px`);
    setVar('--sc-im-y', `${room.top + (room.height - height * zoom) / 2 - top * zoom}px`);
    Object.assign(view, { shown: key, line: page.line });
    return true;
  }

  function enter(tab) {
    const { width, height } = tab.getBoundingClientRect();
    if (!(width > 0) || !tab.parentElement) return false;
    view = {
      tab, width, height, hold: tab.parentElement, minHeight: tab.style.minHeight,
      style: '', model: null, line: -1, lostAt: 0, room: null, roomAt: 0,
      page: -1, shown: '',                                          // pages
      shift: new Map(), lines: '', measuredAt: 0, move: '', glide: 0   // side scroll
    };
    window.addEventListener('wheel', onWheel, { passive: false });
    return true;
  }

  function leave() {
    if (!view) return;
    window.removeEventListener('wheel', onWheel);
    const { tab, line, hold, minHeight } = view;
    const wasUp = root.hasAttribute('data-sc-immersed');
    view = null;
    browse = null;
    root.removeAttribute('data-sc-immersed');
    for (const name of VARS) root.style.removeProperty(name);
    for (const el of document.querySelectorAll('[data-sc-im-line]')) unmarkLine(el);
    tab.style.removeProperty('translate');
    dropGhost();
    hold.removeAttribute('data-sc-im-hold');
    // Songsterr stretches the tab to its section's height when tracks are added
    // or removed: don't leave it stretched to the height we held.
    if (tab.style.minHeight !== minHeight) tab.style.minHeight = '';
    if (stage) stage.remove();
    // The page couldn't scroll meanwhile: go to the line that was showing.
    const group = wasUp && tab.isConnected && line >= 0 ? groupOf(tab, line) : null;
    if (group) {
      const top = Math.max(0, window.scrollY + group.getBoundingClientRect().top - 60);
      // (the first line: only ever back up to it, so the title above stays in sight)
      window.scrollTo(0, line > 0 ? top : Math.min(window.scrollY, top));
    }
  }

  // --- Side scroll -----------------------------------------------------------
  // The strip: every line's place on one long line, in tab units.
  function stripOf(part, lines) {
    const places = new Map();
    const staves = commonStaves(lines);
    let at = 0;
    let above = 0;
    let below = 0;
    for (const line of lines) {
      const from = line.bars[0].left;
      const to = line.end;
      places.set(line.index, { start: at - from, left: at, right: at + to - from });
      at += to - from;
      const last = line.tracks.length - 1;
      above = Math.max(above, staves ? line.tracks[0] - staves[0] : line.staff);
      below = Math.max(below, staves ? line.height - line.tracks[last] + staves[last] : line.height - line.staff);
    }
    const widths = lines.flatMap((l) => l.bars.map((b) => b.right - b.left)).sort((a, b) => a - b);
    return { places, staves, width: at, above, below, barWidth: widths[widths.length >> 1], runs: pathOf(part, places) };
  }

  // Multitrack: one place for every track, the same all along the strip, with
  // the widest spacing any line has. From the shown track's first string.
  function commonStaves(lines) {
    const { tracks, staff } = lines[0];
    const shown = tracks.findIndex((y) => Math.abs(y - staff) < 0.01);
    if (tracks.length < 2 || shown < 0 || lines.some((l) => l.tracks.length !== tracks.length)) return null;
    const at = [0];
    for (let i = 1; i < tracks.length; i++) at.push(at[i - 1] + Math.max(...lines.map((l) => l.tracks[i] - l.tracks[i - 1])));
    return at.map((y) => y - at[shown]);
  }

  // Where the strip is at any time: one step per bar as played (repeats
  // unrolled), joined into runs of bars that follow on from each other. A
  // repeat or a jump starts a new run.
  function pathOf(part, places) {
    const ts = part.timestamps;
    const runs = [];
    let bar = null;
    let last = null;
    const end = (t) => { if (bar) bar.t1 = t; };
    for (const t of ts) {
      const entry = part.timeline.get(t);
      const beat = entry && entry.beats && entry.beats[0];
      const layout = (entry && entry.measureLayout) || (beat && beat.layout && beat.layout.measureLayout);
      const place = layout && layout.line && places.get(layout.line.index);
      if (!place) continue;
      const tick = beat ? beat.startTick : NaN;
      if (!bar || bar.layout !== layout || tick <= last) {
        end(t);
        const x0 = place.start + layout.x;
        const next = { layout, t0: t, t1: t, x0, x1: x0 + layout.width };
        const run = runs[runs.length - 1];
        // (a line's opening clef or tuning may sit between two bars)
        const gap = bar ? x0 - bar.x1 : NaN;
        if (bar && layout !== bar.layout && gap > -2 && gap < JOIN_GAP) {
          bar.x1 = x0;
          run.push(next);
        } else {
          runs.push([next]);
        }
        bar = next;
      }
      last = tick;
    }
    if (bar) {
      const tail = part.timeline.get(ts[ts.length - 1]);
      end(ts[ts.length - 1] + (Number(tail && tail.duration) || (ts.length > 1 ? ts[ts.length - 1] - ts[ts.length - 2] : 500)));
    }
    return runs.map((run) => run.filter((b) => b.t1 > b.t0)).filter((run) => run.length);
  }

  // Position on the strip at time t: through every bar line on time, with a
  // smooth change of speed between bars (monotone cubic, so never backwards).
  function positionAt(runs, t) {
    let r = 0;
    while (r < runs.length - 1 && runs[r + 1][0].t0 <= t) r++;
    const run = runs[r];
    let lo = 0;
    let hi = run.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (run[mid].t0 <= t) lo = mid;
      else hi = mid - 1;
    }
    const b = run[lo];
    const speed = (bar) => (bar.x1 - bar.x0) / (bar.t1 - bar.t0);
    const own = speed(b);
    const meet = (other) => {
      if (!other) return own;
      const s = speed(other);
      return s + own > 0 ? (2 * s * own) / (s + own) : 0;
    };
    const span = b.t1 - b.t0;
    const u = Math.max(0, Math.min(1, (t - b.t0) / span));
    const m0 = meet(run[lo - 1]) * span;
    const m1 = meet(run[lo + 1]) * span;
    const u2 = u * u;
    const u3 = u2 * u;
    return (2 * u3 - 3 * u2 + 1) * b.x0 + (u3 - 2 * u2 + u) * m0 + (3 * u2 - 2 * u3) * b.x1 + (u3 - u2) * m1;
  }

  function scrollZoom(strip, room) {
    const wanted = room.width / (IDEAL_BARS * strip.barWidth);
    return Math.min(Math.max(SCROLL_MIN_ZOOM, Math.min(SCROLL_MAX_ZOOM, wanted)),
      room.height / (strip.above + strip.below));
  }

  function showScroll(tab, model, cursor, room, now) {
    const { strip, sizes } = model;
    if (!strip.runs.length) return false;
    const zoom = scrollZoom(strip, room);
    const across = room.width / zoom;      // tab units in sight
    const target = browse ? browse.x : positionAt(strip.runs, cursor);
    // Jumps (a repeat, a seek, a click) glide over; far ones land at once.
    if (view.model !== model || view.target === undefined) view.glide = 0;
    else if (!browse && Math.abs(target - view.target) > Math.max(20, across / 25)) {
      const from = view.x - target;
      view.glide = root.classList.contains('sc-no-motion') || Math.abs(from) > across * 1.5 ? 0 : from;
    } else {
      view.glide *= Math.exp(-(now - view.at) / GLIDE_MS);
      if (Math.abs(view.glide) < 0.05) view.glide = 0;
    }
    const x = target + view.glide;
    Object.assign(view, { target, x, at: now });

    // The line under the cursor's place keeps its real position.
    const places = strip.places;
    let base = -1;
    for (const [index, p] of places) if (base < 0 || p.left <= x) base = index;
    const from = x - across * (ANCHOR + 0.1);
    const to = x + across * (1.1 - ANCHOR);
    const shown = new Map();
    for (const [index, p] of places) {
      const group = (index === base || (p.right > from && p.left < to)) && groupOf(tab, index);
      if (group) shown.set(index, group);
    }
    const own = shown.get(base);
    if (!own) return false;
    const unit = view.width / sizes.get(base).width;
    const staffTop = (index, group) => group.offsetTop + group.clientTop + sizes.get(index).staff * unit;
    const lines = [...shown.keys()].join();
    if (lines !== view.lines || base !== view.line || now - view.measuredAt > IDLE_MS || view.model !== model) {
      for (const el of tab.querySelectorAll('[data-sc-im-line]')) {
        if (![...shown.values()].includes(el)) unmarkLine(el);
      }
      view.staffTop = staffTop(base, own);
      view.shift.clear();
      for (const [index, group] of shown) {
        const dx = index === base ? 0 : (places.get(index).start - places.get(base).start) * unit;
        const dy = index === base ? 0 : view.staffTop - staffTop(index, group);
        const size = sizes.get(index);
        const tracks = trackShifts(size, strip.staves);
        view.shift.set(group, { dx, dy, tracks, size, unit });
        const svg = tracks && group.querySelector(':scope > svg');
        if (!svg) {
          unlevel(group);
          continue;
        }
        levelTracks(svg, size, strip.staves);
        levelled.add(svg);
        // Songsterr's buttons on the line (autoswitch) go with their track.
        for (const el of group.children) {
          const at = el === svg ? NaN : parseFloat(el.style.top);
          if (Number.isFinite(at)) setVar('--sc-im-dy', `${dy + tracks[trackAt(size.tops, at)] * unit}px`, el);
        }
      }
      for (const [group, { dx, dy }] of view.shift) {
        group.setAttribute('data-sc-im-line', '');
        for (const [name, value] of [['--sc-im-dx', `${dx}px`], ['--sc-im-dy', `${dy}px`]]) {
          if (group.style.getPropertyValue(name) !== value) group.style.setProperty(name, value);
        }
      }
      Object.assign(view, { lines, line: base, measuredAt: now });
    }
    const scale = zoom / unit;
    view.scale = scale;
    setVar('--sc-im-s', String(scale));
    const height = (strip.above + strip.below) * zoom;
    const left = room.left + room.width * ANCHOR - (x - places.get(base).start) * zoom;
    const top = room.top + (room.height - height) / 2 + strip.above * zoom - view.staffTop * scale;
    const move = `${left.toFixed(2)}px ${top.toFixed(2)}px`;
    if (view.move !== move) {
      tab.style.translate = move;
      view.move = move;
    }
    return true;
  }

  function unmarkLine(el) {
    unlevel(el);
    el.removeAttribute('data-sc-im-line');
    el.removeAttribute('data-sc-im-mid');
    el.style.removeProperty('--sc-im-dx');
    el.style.removeProperty('--sc-im-dy');
    el.style.removeProperty('--sc-im-clip');
    el.style.removeProperty('--sc-im-ink');
  }

  // Songsterr works out which line and beat was hit from the pointer's place
  // on the whole tab. Over a line drawn beside the current one, report the
  // place that line really has.
  function undisplace(event) {
    if (!view || !view.shift.size || !(event.target instanceof Element)) return;
    const group = event.target.closest('div[data-line-unit-index]');
    const shift = group && view.shift.get(group);
    if (!shift || (!shift.dx && !shift.dy && !shift.tracks)) return;
    const dx = shift.dx * view.scale;
    const zoom = view.scale * shift.unit;
    const svg = shift.tracks && group.querySelector(':scope > svg');
    const lineTop = svg ? svg.getBoundingClientRect().top : 0;
    for (const point of event.changedTouches ? [...event.changedTouches, ...event.touches] : [event]) {
      if (moved.has(point)) continue;
      moved.add(point);
      const dy = shift.dy * view.scale + (svg ? trackOff((point.clientY - lineTop) / zoom, shift) * zoom : 0);
      for (const [name, by] of [['clientX', dx], ['pageX', dx], ['x', dx], ['clientY', dy], ['pageY', dy], ['y', dy]]) {
        const value = point[name];
        if (typeof value === 'number') Object.defineProperty(point, name, { value: value - by, configurable: true });
      }
    }
  }
  const moved = new WeakSet();

  // How far off a height on a levelled line is from where Songsterr has it.
  function trackOff(y, { tracks, size: { tops } }) {
    let i = tops.length - 1;
    while (i > 0 && tops[i] + tracks[i] > y) i--;
    // (the room added under a track still belongs to it)
    const end = i + 1 < tops.length ? tops[i + 1] : Infinity;
    return y - Math.min(y - tracks[i], end - 1);
  }
  // The ghost isn't part of the tab: a click on it does nothing.
  for (const type of ['pointerdown', 'mousedown', 'touchstart', 'click', 'dblclick']) {
    window.addEventListener(type, (event) => {
      if (ghost && event.target instanceof Node && ghost.contains(event.target)) event.stopImmediatePropagation();
    }, { capture: true, passive: true });
  }
  for (const type of ['pointerdown', 'pointermove', 'pointerup', 'mousedown', 'mousemove', 'mouseup',
    'click', 'dblclick', 'contextmenu', 'touchstart', 'touchmove', 'touchend']) {
    window.addEventListener(type, (event) => {
      try { undisplace(event); } catch (_) { /* leave the event alone */ }
    }, { capture: true, passive: true });
  }

  // One pass. Returns false when Immerse mode can't be shown right now.
  function update() {
    const tab = document.getElementById('tablature');
    if (!tab || !tab.isConnected) return false;
    const state = readState();
    if (!state || (state.queryContent && state.queryContent.open === 'editor')) return false;
    // Revision comparisons and previews have a #tablature of their own.
    if (state.routeContent && state.routeContent.page && state.routeContent.page !== 'tab') return false;
    if (state.multiPart && state.multiPart.view && state.multiPart.view.renderInfo && state.multiPart.view.renderInfo.print) return false;
    const style = root.classList.contains('sc-immerse-scroll') ? 'scroll' : 'pages';
    if (view && (view.tab !== tab || (view.style && view.style !== style))) leave();
    if (!view && !enter(tab)) return false;
    const now = performance.now();
    if (!view.room || now - view.roomAt > IDLE_MS) Object.assign(view, { room: roomLeft(), roomAt: now });
    const room = view.room;
    if (!(room.width > 100) || !(room.height > 60)) return false;
    const model = modelFor(state, room);
    if (!model) return false;
    const cursor = cursorOf(state);
    if (browse && (playing(state) || browse.cursor !== cursor || browse.model !== model)) browse = null;
    const index = style === 'scroll' ? -1 : browse ? browse.page : pageAt(model, cursor);
    if (style === 'pages' && index < 0) return false;
    // Pinning changes what offsetTop is measured from, so it comes first.
    setVar('--sc-im-w', `${view.width}px`);
    setVar('--sc-im-h', `${view.height}px`);
    if (!view.hold.hasAttribute('data-sc-im-hold')) view.hold.setAttribute('data-sc-im-hold', '');
    if (root.getAttribute('data-sc-immersed') !== style) root.setAttribute('data-sc-immersed', style);
    if (!(style === 'scroll' ? showScroll(tab, model, cursor, room, now) : showPage(tab, model, index, room, state, cursor, now))) return false;
    Object.assign(view, { style, model, page: index, cursor, playing: playing(state) });
    return true;
  }

  let idle = 0;
  function tick() {
    idle = 0;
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
      // (a view that never came up has no page to hold: back to normal at once)
      if (!view.style || !enabled() || tab !== view.tab || editor || print || now - view.lostAt > GRACE_MS) leave();
    }
    if (view) requestAnimationFrame(tick);
    else idle = setTimeout(tick, IDLE_MS);
  }

  // The button on the page was pressed (content.js): look now.
  document.addEventListener('sc-classic:immerse', () => {
    if (!idle) return;
    clearTimeout(idle);
    tick();
  });

  // The pinned tab has nothing to scroll: while paused, the wheel moves along
  // the strip or turns pages instead (until the cursor moves or playback starts).
  // Listened to only while the view is up (enter, leave): a wheel listener that
  // may cancel makes the browser wait for the page on every scroll.
  let wheelSum = 0;
  let wheelAt = 0;

  // Is the pointer over some other box with its own scrolling (a list, a card)?
  function scrollsItself(target) {
    for (let el = target; el instanceof Element && !el.contains(view.tab); el = el.parentElement) {
      if (el.scrollHeight > el.clientHeight && /auto|scroll/.test(getComputedStyle(el).overflowY)) return true;
    }
    return false;
  }

  function onWheel(event) {
    if (!view || !view.model || !root.hasAttribute('data-sc-immersed') || event.ctrlKey) return;
    if (event.target instanceof Element && event.target.closest(NOT_THE_TAB)) return;
    if (scrollsItself(event.target)) return;
    event.preventDefault();
    const now = performance.now();
    if (view.playing) return;
    const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
    if (view.style === 'scroll') {
      const px = event.deltaMode ? delta * 30 : delta;
      const x = Math.max(0, Math.min(view.model.strip.width, (browse ? browse.x : view.x) + px / scrollZoom(view.model.strip, view.room)));
      browse = { x, cursor: view.cursor, model: view.model };
      return;
    }
    if (now - wheelAt < WHEEL_REST_MS) return;
    wheelSum = Math.sign(wheelSum) === Math.sign(delta) ? wheelSum + delta : delta;
    // (deltaMode 1: Firefox counts in lines, three to a notch)
    if (Math.abs(wheelSum) < (event.deltaMode ? 1 : WHEEL_STEP)) return;
    const page = Math.max(0, Math.min(view.model.pages.length - 1, view.page + Math.sign(wheelSum)));
    wheelSum = 0;
    wheelAt = now;
    browse = { page, cursor: view.cursor, model: view.model };
  }

  tick();
})();

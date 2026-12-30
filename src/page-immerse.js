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
 * and on the tab's lines:
 *   data-sc-im-line            on the lines shown (the others are hidden)
 *   --sc-im-clip / -ink        pages: the part of the line that shows (ink: the
 *                              same for all but the cursor)
 *   --sc-im-own                the same edges, on marks drawn with a shift of
 *                              their own (repeat signs, ending brackets)
 *   data-sc-im-out             pages: on the words that belong to another page
 *   data-sc-im-mid             pages: this page doesn't start its line
 *   --sc-im-dx / -dy           side scroll: how far the line is drawn from its
 *                              real place
 *
 * Side scroll: Songsterr has broken the song into lines, one under the other.
 * The line in view stays as it is; the ones before and after it are drawn
 * beside it, staves level (--sc-im-dx / -dy, applied to what is inside the
 * line: its own box doesn't move, so Songsterr still loads the next lines
 * before they are needed). In multitrack, lines space their tracks differently:
 * all get the widest spacing (levelTracks), so no track steps up or down
 * between lines. A click on a line drawn beside the current one is moved back
 * to where that line really is before Songsterr reads it (undisplace). The
 * speed is even within a bar and eases from one bar's to the next (positionAt),
 * rather than following every beat's spacing.
 *
 * Pages (choosePages): a page never crosses one of Songsterr's lines. Each
 * line is split into whole-bar pages, picking the split with the best trade
 * between two wishes: about IDEAL_BARS bars, and fret numbers about
 * IDEAL_ZOOM times their usual size. Bars of rest that Songsterr draws as one
 * (joinRests) count as one bar: a page never cuts through them.
 * Right of the page stands a ghost: a faded copy of the bar that plays after
 * it (ghostFor), or as much of its start as fits (ghostWidth). It follows the
 * playing order, so at a repeat it is the bar the music goes back to, even when
 * that bar is also on the page. Lines that are jumped to are copied while
 * Songsterr has them loaded; with no copy to be had there is no ghost, never a
 * wrong one.
 * Words under the tab don't keep to the bar lines, so they aren't cut there:
 * each shows whole, on the page of the bar it is sung in (fitWords).
 *
 * Reads, from Songsterr's store (as page-flash.js does):
 *   services.playerRuntime.getPlayer('tab').getCursor()   position, playing
 *   cursor.position                                 position, paused; the loop
 *   part.current.timestamps, .timeline              position -> bar
 *   multiPart.view.staves[].part, else part.current   the track on screen
 *   part.current.measures[].layouts[]               { line, x, width, multiRest }
 *   multiPart.view.lineGroups[]                     { width, height, lines }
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
  const SPARE = 0.1;            // side scroll: lines are drawn this share of the window past its sides
  const GLIDE_MS = 90;          // side scroll: a jump's glide is down to a third after this
  const JOIN_GAP = 80;          // tab units: a line's opening clef or tuning may sit between two bars
  const BARS_WEIGHT = 0.7;      // against ZOOM_WEIGHT, see pageCost
  const ZOOM_WEIGHT = 1.5;
  const EDGE = 1.5;             // tab units kept either side of a page (its bar lines)
  const CURSOR_HALF = 13;       // tab units: half Songsterr's cursor (10.5), and its next step
  const GHOST_SHARE = 0.2;      // pages: most of the window the next bar's ghost may take
  const MIN_WIDTH = 100;        // px: with less room than this, the normal page stays
  const MIN_HEIGHT = 60;
  const LEAVE_GAP = 60;         // px left above the line the normal page goes back to
  const IDLE_MS = 250;          // between checks while off, and between measurements while up
  const ROUNDING = 0.01;        // ms: tracks round the same moment differently
  const GRACE_MS = 1000;        // how long a track switch may leave us without data
  const WHEEL_STEP = 60;        // pages: px of wheel that turn a page
  const WHEEL_REST_MS = 250;    // pages: then the wheel does nothing for this long
  const WHEEL_LINE = 30;        // side scroll: px for a wheel line (Firefox counts in lines)
  const VARS = ['--sc-im-w', '--sc-im-h', '--sc-im-x', '--sc-im-y', '--sc-im-s'];
  const LINE_VARS = ['--sc-im-dx', '--sc-im-dy', '--sc-im-clip', '--sc-im-ink'];
  const NOT_THE_TAB = '#controls, #tablist, #sc-welcome, main[id^="panel-"], [role="dialog"], [class*="_popupsLayer"], input, textarea, select';

  let store = null;
  let stage = null;             // our invisible box: the room left between the docked bars
  let view = null;              // while up: see enter()
  let ghost = null;             // our copy of the next bar
  let browse = null;            // wheel, while paused: { page or x, cursor, model }
  const levelled = new WeakSet();   // Songsterr's drawings whose tracks we moved (levelTracks)
  const moved = new WeakSet();      // events and touches already moved back (undisplace)

  function enabled() {
    return root.classList.contains('sc-enabled') && root.classList.contains('sc-immerse');
  }

  function clamp(n, min, max) {
    return Math.max(min, Math.min(max, n));
  }

  // Index of the last entry at or before `limit` in an ascending list (0 when
  // they are all past it).
  function lastUpTo(list, limit, valueOf = (entry) => entry) {
    let lo = 0;
    let hi = list.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (valueOf(list[mid]) > limit) hi = mid - 1;
      else lo = mid;
    }
    return lo;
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
    return !!state.player?.shouldPlay;
  }

  // Song position in ms. Like Songsterr's own cursor: the player's clock
  // while it plays, the stored position otherwise (it moves on a seek).
  function cursorOf(state) {
    if (playing(state)) {
      try {
        const t = Number(state.services.playerRuntime.getPlayer('tab').getCursor());
        if (Number.isFinite(t)) return t;
      } catch (_) { /* fall back */ }
    }
    const t = Number(state.cursor?.position?.cursor);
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
      pages.unshift({ line: line.index, left: bars[from].left, right: bars[to - 1].right });
    }
    return pages;
  }

  // Top of a line -> top of this track's part of it, and -> its first string.
  function trackTop(line) {
    return Number(line.groupOffsetY) || 0;
  }

  function firstString(line) {
    return trackTop(line) + (Number(line.staffOffset) || 0);
  }

  // One of Songsterr's lines, still without bars. `line` is the shown track's
  // part of it, `group` the whole line. Null without a size.
  function lineOf(line, group) {
    const width = Number(group?.width) || line.expectedSliceWidth;
    const height = Number(group?.height) || line.height;
    if (!(width > 0) || !(height > 0)) return null;
    const all = group?.lines || [];   // every track's, top to bottom
    return {
      index: line.index, width, height, staff: firstString(line),
      tops: all.map(trackTop), tracks: all.map(firstString), end: 0, bars: []
    };
  }

  function linesOf(part, groups, restsJoined) {
    const lines = new Map();
    for (const measure of part.measures) {
      for (const layout of measure.layouts || []) {
        const index = layout?.line?.index;
        if (!Number.isFinite(index) || !(layout.width > 0) || !Number.isFinite(layout.x)) continue;
        if (!lines.has(index)) {
          const line = lineOf(layout.line, groups[index]);
          if (!line) return [];
          lines.set(index, line);
        }
        lines.get(index).bars.push({ left: layout.x, right: layout.x + layout.width, measure, layout });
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
  // multiRest { start, end }). Should that go missing: if both are whole rests
  // without a place of their own for the rest sign, and nothing is written
  // between them.
  function sameRest(a, b) {
    if ('multiRest' in b.layout) {
      const [one, two] = [a.layout.multiRest, b.layout.multiRest];
      return !!one && !!two && one.start === two.start;
    }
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
        const x = last.whole ? last.whole.x : last.left;
        const right = Math.max(last.right, bar.right);
        const whole = { line: bar.layout.line, x, width: right - x };   // shaped like a layout
        Object.assign(last, { right, measure: bar.measure, layout: bar.layout, whole });
      } else {
        joined.push(bar);
      }
    }
    return joined;
  }

  // The bar as drawn: all of a joined rest for any of its bars.
  function drawnBar(model, layout) {
    const line = model.sizes.get(layout.line.index);
    const middle = layout.x + layout.width / 2;
    const rest = line && line.bars.find((b) => b.whole && middle >= b.whole.x && middle <= b.whole.x + b.whole.width);
    return rest ? rest.whole : layout;
  }

  // Songsterr may lay the same track out again in place (e.g. joining its bars of
  // rest a moment after the tab appears): a number that changes when it does.
  function layoutSum(part, restsJoined) {
    let sum = restsJoined ? 1 : 0;
    const add = (n) => { sum = (sum * 31 + (Number.isFinite(n) ? n : -1)) % 1e9; };
    for (const measure of part.measures) {
      for (const layout of measure.layouts || []) {
        add(layout?.x);
        add(layout?.width);
        add(layout?.centerWholeRest === false ? 1 : 0);
        add(layout?.multiRest?.start);
        add(layout?.line?.index);
      }
    }
    return sum;
  }

  // The current track as the view on screen has it laid out.
  function shownPart(state) {
    const { current } = state.part;
    const staves = state.multiPart?.view?.staves;
    const staff = Array.isArray(staves) && current && staves.find((s) => s?.part?.partId === current.partId);
    return staff ? staff.part : current;
  }

  // Everything that depends on the track, its layout and the window size;
  // kept until one of them changes.
  function modelFor(state, room) {
    const part = shownPart(state);
    if (!part) return null;
    const lineGroups = state.multiPart?.view?.lineGroups;
    const restsJoined = state.multiPart?.view?.renderInfo?.renderedState?.collapseMultiRests !== false;
    const old = view.model;
    const now = performance.now();
    if (old && old.part === part && old.lineGroups === lineGroups
      && old.room.width === room.width && old.room.height === room.height) {
      if (now - old.checkedAt < IDLE_MS) return old;
      old.checkedAt = now;
      if (Array.isArray(part.measures) && layoutSum(part, restsJoined) === old.sum) return old;
    }
    if (!Array.isArray(part.measures) || !Array.isArray(part.timestamps) || !part.timestamps.length
      || !part.timeline || typeof part.timeline.get !== 'function') return null;
    const lines = linesOf(part, lineGroups || [], restsJoined);
    const pages = lines.flatMap((line) => choosePages(line, room));
    if (!pages.length) return null;
    const strip = stripOf(part, lines);
    const model = {
      part, lineGroups, room, pages, strip, sizes: new Map(lines.map((l) => [l.index, l])),
      visits: strip.runs.flat(), copies: new Map(), jumpLines: new Set(),
      sum: layoutSum(part, restsJoined), checkedAt: now
    };
    planGhosts(model);
    return model;
  }

  // The layout of the bar that is played at `time`, one of part.timestamps.
  function layoutAt(part, time) {
    const entry = part.timeline.get(time);
    return entry?.measureLayout || entry?.beats?.[0]?.layout?.measureLayout;
  }

  function pageAt(model, cursor) {
    const { part, pages } = model;
    const time = part.timestamps[lastUpTo(part.timestamps, cursor + ROUNDING)];
    const layout = layoutAt(part, time);
    return layout?.line ? pageOf(pages, layout) : -1;
  }

  function pageOf(pages, layout) {
    const middle = layout.x + layout.width / 2;
    return pages.findIndex((p) => p.line === layout.line.index && middle >= p.left && middle <= p.right);
  }

  // --- The next bar's ghost (pages) ------------------------------------------
  // Does a bar that starts `gap` tab units after another's end follow on from it?
  // (they may overlap by a hair)
  function followsOn(gap) {
    return gap > -2 && gap < JOIN_GAP;
  }

  // visits: every bar as played, repeats unrolled. Does visit b play straight
  // on from visit a, on the same page?
  function playsOn(a, b) {
    const gap = b.layout.x - a.layout.x - a.layout.width;
    return a.page === b.page && a.layout !== b.layout && followsOn(gap);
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

  function visitAt(visits, time) {
    return lastUpTo(visits, time + ROUNDING, (v) => v.t0);
  }

  // The bar that plays once this page is left (or jumped back in), from the
  // cursor on: follow the bars that play straight on to the first that doesn't.
  function ghostFor(model, index, state, cursor) {
    const { visits } = model;
    let i = browse ? visits.findIndex((v) => v.page === index) : visitAt(visits, cursor);
    if (i < 0) return null;
    const loop = browse ? null : loopOf(state, cursor);
    for (; ; i++) {
      const next = visits[i + 1];
      if (loopsAt(loop, next)) return drawnBar(model, visits[visitAt(visits, loop.start)].layout);
      if (!next) return null;
      if (!playsOn(visits[i], next)) return drawnBar(model, next.layout);
    }
  }

  // The loop set by the user, if the cursor is on its way to the end of it.
  function loopOf(state, cursor) {
    const { loopStart, loopEnd } = state.cursor?.position || {};
    return loopEnd > 0 && cursor < loopEnd ? { start: loopStart, end: loopEnd } : null;
  }

  // Does the loop go back to its start rather than on to this visit?
  function loopsAt(loop, next) {
    return !!loop && (!next || next.t0 >= loop.end - 1);
  }

  // --- Songsterr's cursor, early at a jump -----------------------------------
  // Before a repeat, a jump or a new line, Songsterr's cursor is at the next bar
  // a moment ahead of the beat, to run up to its first note. Go along with it, or
  // it is out of sight until the beat: from then on this returns the time the
  // next bar starts at. (Where the next bar stands right beside this one the
  // cursor just runs on, and the view changes on the beat.)
  function withCursor(tab, model, state, cursor, style) {
    const { visits } = model;
    const i = visitAt(visits, cursor);
    // Just moved here (a seek): Songsterr's cursor may still be where it was.
    const settled = view.model === model && view.visit === i;
    view.visit = i;
    const loop = loopOf(state, cursor);
    const looping = loopsAt(loop, visits[i + 1]);
    const next = looping ? visits[visitAt(visits, loop.start)] : visits[i + 1];
    if (!settled || !next) return cursor;
    const { line } = next.layout;
    const sameLine = line.index === visits[i].layout.line.index;
    if (followsOn(next.x0 - visits[i].x1) && (sameLine || style === 'scroll')) return cursor;
    const group = groupOf(tab, line.index);
    const at = group ? cursorAt(group) : NaN;
    const bar = drawnBar(model, next.layout);
    // The same bar again: its cursor being there says nothing.
    if (bar === drawnBar(model, visits[i].layout)) return cursor;
    if (!(at >= bar.x - EDGE && at <= bar.x + bar.width + EDGE)) return cursor;
    return looping ? loop.start : next.t0;
  }

  // A plain copy of a tab line's drawing: no track name (multitrack), ids, data
  // marks, cursor or flashes, so nobody (Songsterr, page-flash.js) takes it for
  // the real one.
  function copyOf(svg) {
    const copy = svg.cloneNode(true);
    for (const el of copy.querySelectorAll('defs, symbol, .sc-flash, [id$="-ptnm"], use[href^="#cursor-playhead"]')) el.remove();
    for (const el of [copy, ...copy.querySelectorAll('*')]) {
      const bar = isHyphen(el) ? '-' : barOfWord(el);
      for (const { name } of [...el.attributes]) {
        if (name === 'id' || name === 'role' || name === 'tabindex' || name.startsWith('data-') || name.startsWith('aria-')) el.removeAttribute(name);
      }
      if (bar === '-' || bar >= 0) el.setAttribute('data-sc-bar', bar);   // (its id said so)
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

  // Moves a line's tracks by those shifts, on Songsterr's drawing (side scroll;
  // unlevel undoes it) or our copy. What joins them (the line at the start, a piano's
  // brace and bar lines) is stretched to match.
  function levelTracks(svg, own, shifts) {
    const groups = [...svg.children].filter((el) => el.localName === 'g');
    if (!shifts || groups.length < shifts.length) return;
    const place = (el, value) => { if (el.getAttribute('transform') !== value) el.setAttribute('transform', value); };
    shifts.forEach((dy, i) => place(groups[i], `translate(0, ${dy})`));
    for (const el of jointsOf(groups[shifts.length])) {
      const [from, to] = spanOf(el);
      if (!(to > from)) continue;
      const top = from + shifts[lastUpTo(own.tops, from)];
      const bottom = to + shifts[lastUpTo(own.tops, to)];
      const scale = (bottom - top) / (to - from);
      place(el, `matrix(1 0 0 ${scale} 0 ${top - from * scale})`);
    }
  }

  // What joins the tracks, and how far down from where each one reaches.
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
  // Returns whether it was drawn anew.
  function showGhost(tab, model, layout, width, left, staffTop, unit, beside) {
    const line = layout?.line.index;
    const live = layout && lineSvg(tab, line);
    const source = live || (layout && model.copies.get(line)?.svg);
    if (!source) {
      dropGhost();
      return false;
    }
    const size = model.sizes.get(line);
    const top = staffTop - size.staff * unit;
    const key = [line, layout.x, width, left, top, unit, beside.index].join();
    if (ghost && ghost.isConnected && ghost.parentNode === tab && view.ghostKey === key && view.ghostSource === source) {
      const redrawn = view.checkInk && live && inkOf(live) !== view.ghostInk;
      if (!redrawn) return false;
    }
    const copy = copyOf(source);
    levelTracks(copy, size, trackShifts(size, beside.tracks.map((y) => y - beside.staff)));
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
    return true;
  }

  function dropGhost() {
    if (ghost) ghost.remove();
  }

  // --- The view --------------------------------------------------------------
  // Where the stage is: the room for the tab.
  function roomLeft() {
    if (!stage) {
      stage = document.createElement('div');
      stage.id = 'sc-immerse-stage';
      stage.setAttribute('aria-hidden', 'true');
    }
    if (!stage.isConnected) document.body.append(stage);
    return stage.getBoundingClientRect();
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
  // `words`: what else shows, see fitWords.
  function clipFor(head, left, right, beside, unit, words) {
    const from = (head - CURSOR_HALF) * unit;
    const to = (head + CURSOR_HALF) * unit;
    const near = to > left && from < right + beside;
    const l = near ? Math.min(left, from) : left;
    const r = near && from <= right ? Math.max(right, to) : right;
    const T = '-100vh';
    const B = 'calc(100% + 100vh)';
    const box = (a, b) => `${a}px ${T}, ${b}px ${T}, ${b}px ${B}, ${a}px ${B}`;
    if (!near || from <= right) return `polygon(${box(l, r)}${windows(l, T, words)})`;
    return `polygon(${l}px ${T}, ${box(from, to)}, ${from}px ${T}, ${r}px ${T}, ${r}px ${B}, ${l}px ${B}${windows(l, T, words)})`;
  }

  // More windows [left, right, top, bottom] for a clip that starts at its top
  // left corner, each joined to that corner by a line without width.
  function windows(left, top, boxes) {
    return boxes.map(([l, r, t, b]) => `, ${left}px ${top}, ${l}px ${t}px, ${r}px ${t}px, ${r}px ${b}px, ${l}px ${b}px, ${l}px ${t}px, ${left}px ${top}`).join('');
  }

  // The same page edges for everything on the line but the cursor, in tab
  // units: the cursor's window must not uncover the next bar's real notes.
  function inkClip(l, r, words = []) {
    return `polygon(${l}px -9999px, ${r}px -9999px, ${r}px 9999px, ${l}px 9999px${windows(l, '-9999px', words)})`;
  }

  // --- Words under the tab (pages) -------------------------------------------
  // The measure a word is sung in, from Songsterr's id for it (or our copy's note
  // of that); -1 for anything else.
  function barOfWord(el) {
    if (el.localName !== 'text') return -1;
    const match = /^(?:vocal|part)Lyrics-(\d+)-/.exec(el.id);
    return match ? Number(match[1]) : Number(el.getAttribute('data-sc-bar') ?? -1);
  }

  // Between two syllables Songsterr draws the hyphen as a text of its own, right
  // after the first of them.
  function isHyphen(el) {
    return el.localName === 'text' && (el.getAttribute('data-sc-bar') === '-' || /Lyrics-hyphen$/.test(el.getAttribute('data-test-id') || ''));
  }

  // Shows the words sung between `left` and `right` (tab units) of a line and
  // hides its others. Returns the ones that show, blanks aside.
  function sortWords(el, model, line, left, right) {
    const shown = [];
    let out = false;
    for (const text of el.querySelectorAll('text')) {
      const bar = barOfWord(text);
      if (bar >= 0) {
        const layout = model.part.measures[bar]?.layouts?.find((l) => l?.line?.index === line);
        const middle = layout ? layout.x + layout.width / 2 : NaN;
        out = middle < left || middle > right;
      } else if (!text.classList.contains('sc-flash') && !isHyphen(text)) {
        continue;
      }   // (a hyphen or a flash goes with the word before it)
      if (!out && text.textContent.trim() && !text.classList.contains('sc-flash')) shown.push(text);
      text.toggleAttribute('data-sc-im-out', out);
    }
    return shown;
  }

  // Where words stand inside `el`, in its own px before zooming, for those that
  // reach past `left` or `right`.
  function hanging(words, el, left, right) {
    const frame = el.getBoundingClientRect();
    const scale = frame.width / el.offsetWidth;
    if (!(scale > 0)) return [];
    return words.map((word) => {
      const rect = word.getBoundingClientRect();
      const [l, r] = [(rect.left - frame.left) / scale, (rect.right - frame.left) / scale];
      return { word, box: [l - 1, r + 1, (rect.top - frame.top) / scale - 1, (rect.bottom - frame.top) / scale + 1] };
    }).filter(({ box }) => box[0] < left || box[1] > right);
  }

  // A word stands around its note and may reach over the bar line, or be pushed
  // past it by the words before. It isn't cut there: the page shows the words
  // sung in its own bars, whole, and the ghost those of its bar.
  function fitWords(model, group, page, next, shown, unit) {
    const [left, right] = [page.left - EDGE, page.right + EDGE];
    const words = sortWords(group, model, page.line, left, right);
    const over = hanging(words, group, left * unit, right * unit);
    view.words = over.map(({ box }) => box);
    // The same windows in the clip of the part of the drawing the word is in.
    const parts = new Map();
    for (const { word } of over) {
      const part = word.closest('[data-sc-im-line] > svg > g > g > *');
      if (!part) continue;
      const { x, y, width, height } = word.getBBox();
      parts.set(part, [...(parts.get(part) || []), [x - 1, x + width + 1, y - 1, y + height + 1]]);
    }
    for (const el of group.querySelectorAll('[style*="--sc-im-ink"]')) if (!parts.has(el)) el.style.removeProperty('--sc-im-ink');
    for (const [el, boxes] of parts) setVar('--sc-im-ink', inkClip(left, right, boxes), el);

    const svg = next && ghost?.isConnected && ghost.firstElementChild;
    if (!svg) return;
    const theirs = sortWords(ghost, model, next.line.index, next.x, next.x + next.width);
    // After a jump the ghost is another part of the song: no word over a word.
    const taken = words.map((word) => word.getBoundingClientRect());
    let hit = false;
    const free = theirs.filter((word) => {
      const a = word.getBoundingClientRect();
      hit = (hit && isHyphen(word)) || taken.some((b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom);
      if (hit) word.setAttribute('data-sc-im-out', '');
      return !hit;
    });
    const end = shown * unit;
    // (a bar cut short fades out at its end: nothing hangs over that)
    const boxes = hanging(free, ghost, 0, end).map(({ box }) => box)
      .filter((box) => !ghost.hasAttribute('data-sc-cut') || box[1] <= end);
    svg.style.clipPath = boxes.length ? `polygon(0px -100vh, ${end}px -100vh, ${end}px calc(100% + 100vh), 0px calc(100% + 100vh)${windows(0, '-100vh', boxes)})` : '';
  }

  // Repeat signs, ending brackets and the like are drawn around 0 and shifted
  // into place, and a clip is measured before that shift: each gets the page's
  // edges as seen from its own place. Shifted in any other way: not clipped.
  function clipShifted(group, l, r) {
    for (const el of group.querySelectorAll(':scope > svg > g > g > [transform]')) {
      const match = /^\s*translate\(\s*(-?[\d.]+)[^)]*\)\s*$/.exec(el.getAttribute('transform'));
      setVar('--sc-im-own', match ? `${inkClip(l - match[1], r - match[1])} view-box` : 'none', el);
    }
  }

  function unfitWords(line) {
    for (const part of line.querySelectorAll('[style*="--sc-im-ink"]')) part.style.removeProperty('--sc-im-ink');
    for (const word of line.querySelectorAll('[data-sc-im-out]')) word.removeAttribute('data-sc-im-out');
  }

  function showPage(tab, model, index, room, state, cursor, now) {
    const page = model.pages[index];
    const group = groupOf(tab, page.line);
    if (!group) return false;
    const size = model.sizes.get(page.line);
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
    const redrawn = showGhost(tab, model, next, shown, page.right * unit, top + size.staff * unit, unit, size);
    const ink = inkClip(page.left - EDGE, page.right + EDGE);
    // (looked at again now and then: Songsterr may redraw the line)
    const turned = group.style.getPropertyValue('--sc-im-ink') !== ink;
    if (view.checkInk || turned) clipShifted(group, page.left - EDGE, page.right + EDGE);
    setVar('--sc-im-ink', ink, group);
    const key = [index, top, left, width + beside, height, zoom, room.left, room.top, room.width, room.height].map((n) => Math.round(n * 1000)).join();
    for (const el of tab.querySelectorAll('[data-sc-im-line]')) if (el !== group) unmarkLine(el);
    if (!group.hasAttribute('data-sc-im-line')) group.setAttribute('data-sc-im-line', '');
    // Track names start with the line: further on only their end would show.
    group.toggleAttribute('data-sc-im-mid', page.left > size.bars[0].left);
    if (key !== view.shown) {
      setVar('--sc-im-s', String(zoom));
      setVar('--sc-im-x', `${room.left + (room.width - (width + beside) * zoom) / 2 - left * zoom}px`);
      setVar('--sc-im-y', `${room.top + (room.height - height * zoom) / 2 - top * zoom}px`);
      Object.assign(view, { shown: key, line: page.line });
    }
    // (after the zoom: words measured before it stayed at the last page's size)
    if (view.checkInk || turned || redrawn) {
      view.words = [];
      // The tab comes first: without its words' windows it is as good as whole.
      try {
        fitWords(model, group, page, next, shown, unit);
      } catch (_) {   // cut at the bar line, then
        view.words = [];
        unfitWords(group);
      }
    }
    setVar('--sc-im-clip', clipFor(cursorAt(group), left, left + width, beside, unit, view.words), group);
    return true;
  }

  function enter(tab) {
    const { width, height } = tab.getBoundingClientRect();
    if (!(width > 0) || !tab.parentElement) return false;
    view = {
      tab, width, height, hold: tab.parentElement, minHeight: tab.style.minHeight,
      style: '', model: null, visit: -1, line: -1, lostAt: 0, room: null, roomAt: 0,
      page: -1, shown: '', words: [],                                          // pages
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
      const top = Math.max(0, window.scrollY + group.getBoundingClientRect().top - LEAVE_GAP);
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
    const barWidth = widths[widths.length >> 1];   // the median: a long rest or a crowded bar doesn't count
    return { places, staves, width: at, above, below, barWidth, runs: pathOf(part, places) };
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
    const runs = [];
    let bar = null;
    let lastTick = null;
    for (const t of part.timestamps) {
      const layout = layoutAt(part, t);
      const place = layout?.line && places.get(layout.line.index);
      if (!place) continue;
      const beat = part.timeline.get(t).beats?.[0];
      const tick = beat ? beat.startTick : NaN;
      // (back at an earlier beat of the same bar: it is repeated)
      if (!bar || bar.layout !== layout || tick <= lastTick) {
        const x0 = place.start + layout.x;
        const next = { layout, t0: t, t1: t, x0, x1: x0 + layout.width };
        if (bar) bar.t1 = t;
        if (bar && layout !== bar.layout && followsOn(x0 - bar.x1)) {
          bar.x1 = x0;
          runs[runs.length - 1].push(next);
        } else {
          runs.push([next]);
        }
        bar = next;
      }
      lastTick = tick;
    }
    if (bar) bar.t1 = endOf(part);
    return runs.map((run) => run.filter((b) => b.t1 > b.t0)).filter((run) => run.length);
  }

  // When the track's last beat ends.
  function endOf(part) {
    const ts = part.timestamps;
    const last = ts[ts.length - 1];
    // (no length given: as long as the beat before it, or half a second)
    const guess = ts.length > 1 ? last - ts[ts.length - 2] : 500;
    return last + (Number(part.timeline.get(last)?.duration) || guess);
  }

  // Tab units per ms.
  function barSpeed(bar) {
    return (bar.x1 - bar.x0) / (bar.t1 - bar.t0);
  }

  // The speed at the bar line between two bars (their harmonic mean).
  function speedBetween(bar, other) {
    const own = barSpeed(bar);
    if (!other) return own;
    const its = barSpeed(other);
    return its + own > 0 ? (2 * its * own) / (its + own) : 0;
  }

  // Position on the strip at time t: through every bar line on time, with a
  // smooth change of speed between bars (monotone cubic, so never backwards).
  function positionAt(runs, t) {
    const run = runs[lastUpTo(runs, t, (r) => r[0].t0)];
    const i = lastUpTo(run, t, (b) => b.t0);
    const bar = run[i];
    const span = bar.t1 - bar.t0;
    const u = clamp((t - bar.t0) / span, 0, 1);
    const speedIn = speedBetween(bar, run[i - 1]) * span;
    const speedOut = speedBetween(bar, run[i + 1]) * span;
    // The cubic Hermite curve from x0 to x1 with those speeds at its ends.
    const u2 = u * u;
    const u3 = u2 * u;
    return (2 * u3 - 3 * u2 + 1) * bar.x0 + (u3 - 2 * u2 + u) * speedIn + (3 * u2 - 2 * u3) * bar.x1 + (u3 - u2) * speedOut;
  }

  function scrollZoom(strip, room) {
    const wanted = room.width / (IDEAL_BARS * strip.barWidth);
    return Math.min(clamp(wanted, SCROLL_MIN_ZOOM, SCROLL_MAX_ZOOM), room.height / (strip.above + strip.below));
  }

  // Where the strip stands this frame. Jumps (a repeat, a seek, a click) glide
  // over; ones further than 1.5 windows (`across`) land at once. A step too big
  // for one frame of playing is a jump.
  function glideTo(target, across, model, now) {
    if (view.model !== model) {
      view.glide = 0;
    } else if (!browse && Math.abs(target - view.target) > Math.max(20, across / 25)) {
      const from = view.x - target;
      view.glide = root.classList.contains('sc-no-motion') || Math.abs(from) > across * 1.5 ? 0 : from;
    } else {
      view.glide *= Math.exp(-(now - view.at) / GLIDE_MS);
      if (Math.abs(view.glide) < 0.05) view.glide = 0;
    }
    const x = target + view.glide;
    Object.assign(view, { target, x, at: now });
    return x;
  }

  // Draws the lines in `shown` (index -> element) beside line `base`, which
  // stays where it is, all with their tracks level.
  function placeLines(tab, { strip, sizes }, shown, base, unit) {
    const groups = [...shown.values()];
    for (const el of tab.querySelectorAll('[data-sc-im-line]')) if (!groups.includes(el)) unmarkLine(el);
    const staffTop = (index) => {
      const group = shown.get(index);
      return group.offsetTop + group.clientTop + sizes.get(index).staff * unit;
    };
    view.staffTop = staffTop(base);
    view.shift.clear();
    for (const [index, group] of shown) {
      const size = sizes.get(index);
      const dx = (strip.places.get(index).start - strip.places.get(base).start) * unit;
      const dy = view.staffTop - staffTop(index);
      const tracks = trackShifts(size, strip.staves);
      view.shift.set(group, { dx, dy, tracks, size, unit });
      const svg = tracks && group.querySelector(':scope > svg');
      if (!svg) {
        unlevel(group);
        continue;
      }
      levelTracks(svg, size, tracks);
      levelled.add(svg);
      // Songsterr's buttons on the line (autoswitch) go with their track.
      for (const el of group.children) {
        const at = el === svg ? NaN : parseFloat(el.style.top);
        if (Number.isFinite(at)) setVar('--sc-im-dy', `${dy + tracks[lastUpTo(size.tops, at)] * unit}px`, el);
      }
    }
    for (const [group, { dx, dy }] of view.shift) {
      group.setAttribute('data-sc-im-line', '');
      setVar('--sc-im-dx', `${dx}px`, group);
      setVar('--sc-im-dy', `${dy}px`, group);
    }
  }

  function showScroll(tab, model, cursor, room, now) {
    const { strip, sizes } = model;
    if (!strip.runs.length) return false;
    const zoom = scrollZoom(strip, room);
    const across = room.width / zoom;      // tab units in sight
    const target = browse ? browse.x : positionAt(strip.runs, cursor);
    const x = glideTo(target, across, model, now);

    // The line under the cursor's place keeps its real position.
    const { places } = strip;
    let base = -1;
    for (const [index, p] of places) if (base < 0 || p.left <= x) base = index;
    const from = x - across * (ANCHOR + SPARE);
    const to = x + across * (1 + SPARE - ANCHOR);
    const shown = new Map();
    for (const [index, p] of places) {
      const group = (index === base || (p.right > from && p.left < to)) && groupOf(tab, index);
      if (group) shown.set(index, group);
    }
    if (!shown.has(base)) return false;
    const unit = view.width / sizes.get(base).width;
    const lines = [...shown.keys()].join();
    if (lines !== view.lines || base !== view.line || now - view.measuredAt > IDLE_MS || view.model !== model) {
      placeLines(tab, model, shown, base, unit);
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
    for (const name of LINE_VARS) el.style.removeProperty(name);
    for (const mark of el.querySelectorAll('[style*="--sc-im-own"]')) mark.style.removeProperty('--sc-im-own');
    unfitWords(el);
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

  // How far off a height on a levelled line is from where Songsterr has it.
  function trackOff(y, { tracks, size: { tops } }) {
    const i = lastUpTo(tops.map((top, k) => top + tracks[k]), y);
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
    if (!tab) return false;
    const state = readState();
    if (!state || state.queryContent?.open === 'editor') return false;
    // Revision comparisons and previews have a #tablature of their own.
    const page = state.routeContent?.page;
    if (page && page !== 'tab') return false;
    if (state.multiPart?.view?.renderInfo?.print) return false;
    const style = root.classList.contains('sc-immerse-scroll') ? 'scroll' : 'pages';
    if (view && (view.tab !== tab || (view.style && view.style !== style))) leave();
    if (!view && !enter(tab)) return false;
    const now = performance.now();
    if (!view.room || now - view.roomAt > IDLE_MS) Object.assign(view, { room: roomLeft(), roomAt: now });
    const room = view.room;
    if (!(room.width > MIN_WIDTH) || !(room.height > MIN_HEIGHT)) return false;
    const model = modelFor(state, room);
    if (!model) return false;
    const cursor = cursorOf(state);
    if (browse && (playing(state) || browse.cursor !== cursor || browse.model !== model)) browse = null;
    const time = browse ? cursor : withCursor(tab, model, state, cursor, style);
    let index = -1;
    if (style === 'pages') {
      index = browse ? browse.page : pageAt(model, time);
      if (index < 0) return false;
    }
    // Pinning changes what offsetTop is measured from, so it comes first.
    setVar('--sc-im-w', `${view.width}px`);
    setVar('--sc-im-h', `${view.height}px`);
    if (!view.hold.hasAttribute('data-sc-im-hold')) view.hold.setAttribute('data-sc-im-hold', '');
    if (root.getAttribute('data-sc-immersed') !== style) root.setAttribute('data-sc-immersed', style);
    const up = style === 'scroll'
      ? showScroll(tab, model, time, room, now)
      : showPage(tab, model, index, room, state, time, now);
    if (!up) return false;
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
    if (!view.model || event.ctrlKey) return;
    if (event.target instanceof Element && event.target.closest(NOT_THE_TAB)) return;
    if (scrollsItself(event.target)) return;
    event.preventDefault();
    if (view.playing) return;
    const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
    const { model, cursor } = view;
    if (view.style === 'scroll') {
      const { strip } = model;
      const px = event.deltaMode ? delta * WHEEL_LINE : delta;
      const x = (browse ? browse.x : view.x) + px / scrollZoom(strip, view.room);
      browse = { x: clamp(x, 0, strip.width), cursor, model };
      return;
    }
    const now = performance.now();
    if (now - wheelAt < WHEEL_REST_MS) return;
    wheelSum = Math.sign(wheelSum) === Math.sign(delta) ? wheelSum + delta : delta;
    // (deltaMode 1: Firefox counts in lines, three to a notch)
    if (Math.abs(wheelSum) < (event.deltaMode ? 1 : WHEEL_STEP)) return;
    const page = clamp(view.page + Math.sign(wheelSum), 0, model.pages.length - 1);
    wheelSum = 0;
    wheelAt = now;
    browse = { page, cursor, model };
  }

  tick();
})();

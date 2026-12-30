/*
 * Classic Skin: note flash, experimental (runs in the page's MAIN world)
 * ======================================================================
 * While a tab plays (Synth or Orig.), each tab number lights up in the Flash
 * color when its beat is reached and fades back over the note's
 * length. Notes tied to it light up and fade with it, as one long note.
 * On only while <html> has sc-enabled and sc-note-flash (the popup's "Note flash").
 * With sc-flash-lyrics too (its "Lyrics"), the words under the tab light up the
 * same way as they are sung, on any track.
 *
 * Reads, from Songsterr's store (found in its Preact tree, it isn't global):
 *   <player>.getCursor()          song position in ms (the clock the synth
 *                                 and Songsterr's own fretboard follow; with
 *                                 Orig. it is the video time mapped through
 *                                 Songsterr's sync points). <player> is
 *                                 services.playerRuntime.getPlayer('tab')
 *                                 (older builds: player.instance)
 *   part.current.timestamps       one time (ms) per beat start, all voices
 *                                 merged, in play order (repeats unrolled)
 *   part.current.timeline         Map: timestamp -> that onset's layout, whose
 *                                 beats[] (every voice) carry voice, measure,
 *                                 startTick, durationInTicks, notes, layout
 *   multiPart.view.staves[].part  in the multitrack view, every shown track
 *                                 (same shape as part.current, each with its
 *                                 own timestamps and layout); all flash
 *                                 (older builds: multiPart.view.parts)
 * Fret numbers have no element of their own: each measure's are one merged
 * path (path[data-notes-measure = measure index + 1]; other voices' may be in
 * a second one with "o" appended, except in drums and standard notation),
 * in the line's own coordinates: digits centred on beat.layout.absoluteX,
 * strings 12px apart.
 * Lyrics are one <text> per syllable. When each is sung comes with the shown
 * track's own beats, whichever track the words belong to:
 *   beat.lyrics[], .partLyrics[]  { text, offset, measureIndex, beatIndex }: sung
 *                                 `offset` percent into the beat ("___": the one
 *                                 before is held)
 *   text[id="vocalLyrics-<measureIndex>-<beatIndex>-l"]   ("partLyrics-..." for
 *                                 partLyrics), one per entry, in order
 * The flash is a copy of that path (or text), clipped to the played notes and colored
 * by base.css (notes.flash); Songsterr's elements are never changed.
 *
 * Each dependency has a source, a fallback where a safe one exists, and
 * otherwise none (no flash), like selectors.js: when something stops
 * matching, that part goes quiet and Songsterr's page is unaffected.
 *   store        Preact tree under #root                -> none
 *   clock        playerRuntime.getPlayer('tab')         -> player.instance
 *                                                       -> none
 *   clock rate   measured from the clock                -> speed setting -> 1
 *   tracks       multiPart.view.staves[].part (multitrack)
 *                -> multiPart.view.parts -> part.current -> none
 *   beat map     part.timeline (+ timestamps)           -> rebuilt from
 *                part.measures in part.progression order (only if it gives
 *                exactly one beat start per timestamp)  -> none
 *   fret path    [data-part-id=<track>] path[data-notes-measure=<n>(o)],
 *                <n>o and <n> standing in for each other
 *                -> #tablature path[data-notes-measure=<n>(o)] (one track
 *                shown only, so it can't pick another track's) -> none
 *   geometry     beat.layout.absoluteX, line intervalSize -> 12px -> skip
 *   lyrics       as above -> none (the notes go on without them)
 *
 * Guarantees:
 *   - Read-only towards Songsterr: no dispatch, no patched functions.
 *   - Failures stay small: a bad beat is skipped, a track that keeps
 *     failing is dropped (the others go on), and the loop itself never
 *     stops on an error; the store is looked up again when it goes stale.
 *   - Lyrics have their own state, error count and try/catch, and run after the
 *     notes: whatever breaks there, the notes still flash.
 *   - Note lengths are scaled by how fast that clock really runs (measured,
 *     not the speed setting): a recording's tempo isn't the score's.
 *   - Off (or not playing): no per-frame work, only a 4Hz check of the play
 *     state.
 */
(() => {
  'use strict';

  // Firefox runs this again in open tabs when the extension updates.
  if (window.__scNoteFlash) return;
  Object.defineProperty(window, '__scNoteFlash', { value: true });

  const root = document.documentElement;
  const SVG = 'http://www.w3.org/2000/svg';
  const IDLE_MS = 250;           // between two checks of the play state
  const MIN_FADE_MS = 60;        // shorter than this can't be seen
  const MAX_FADE_MS = 60000;
  const LATE_MS = 200;           // song ms a note still shows when playback starts near its end
  const LAST_NOTE_MS = 500;      // song ms, for a last note without a duration
  const JUMP_MS = 150;           // song ms: a step back or ahead this far off is a seek
  const RATE_SAMPLE_MS = 100;    // the clock's rate is measured over at least this long
  const MIN_RATE = 0.1;          // song ms per real ms: slower is a stall,
  const MAX_RATE = 4;            // faster a seek
  const MAX_TRACK_ERRORS = 20;   // per track, before it is left out
  const LYRICS = { lyrics: 'vocal', partLyrics: 'part' };   // a beat's list -> its texts' type
  const HELD = /^_*$/;           // a syllable's text while the one before is held
  const LONGEST_BREATH_MS = 1200;   // song ms: a syllable lasts up to the next one if that is no further off,
  const LONGEST_SYLLABLE_MS = 2000; // else to the end of its beat, and at most this (unless held)
  const MAX_NODES = 500;         // the store sits near the top of the Preact tree

  let store = null;
  const cache = new WeakMap(); // part -> { ok, errors, timestamps, entryAt, part, partId }
  const lastIndex = new Map(); // partId -> last flashed beat index
  const lyricsOf = new WeakMap();   // trackData -> { lines, errors } (see lyricsFor)
  let lastTracks = [];     // the tracks of the previous frame
  let lastStep = null;     // { cursor, at } of the previous frame
  let clock = null;        // { cursor, at, rate }: song ms per real ms, smoothed
  let clipSeq = 0;

  function enabled() {
    return root.classList.contains('sc-enabled') && root.classList.contains('sc-note-flash');
  }

  function lyricsEnabled() {
    return enabled() && root.classList.contains('sc-flash-lyrics');
  }

  function storeIn(props) {
    if (!props) return null;
    for (const key of ['store', 'context', 'value']) {
      const s = props[key];
      if (s && typeof s.get === 'function' && typeof s.dispatch === 'function') return s;
    }
    return null;
  }

  function findStore() {
    const el = document.getElementById('root');
    if (!el || !el.__k) return null;
    const queue = [el.__k];
    for (let seen = 0; queue.length && seen < MAX_NODES; seen++) {
      const node = queue.shift();
      if (!node) continue;
      const found = storeIn(node.props);
      if (found) return found;
      if (Array.isArray(node.__k)) {
        for (const child of node.__k) if (child && typeof child === 'object') queue.push(child);
      }
    }
    return null;
  }

  // Beat map, source: Songsterr's own timeline (timestamp -> onset layout
  // with every voice's beats), in play order.
  function timelineMap(part, ts) {
    const timeline = part.timeline;
    if (!timeline || typeof timeline.get !== 'function') return null;
    const first = timeline.get(ts[0]);
    if (!first || !Array.isArray(first.beats)) return null;
    return (t) => timeline.get(t);
  }

  // Beat map, fallback: rebuilt from the measures in play order, one entry
  // per distinct beat start. Used only if it lines up with the timestamps
  // one to one; anything else would flash the wrong notes.
  function rebuiltMap(part, ts) {
    const measures = part.measures;
    if (!Array.isArray(measures)) return null;
    const order = Array.isArray(part.progression) ? part.progression : measures.map((_, i) => i);
    const entries = [];
    for (const mi of order) {
      const m = measures[mi];
      if (!m || !Array.isArray(m.voices)) return null;
      const byTick = new Map();
      m.voices.forEach((v, voice) => {
        for (const b of (v && v.beats) || []) {
          if (!Number.isFinite(b.startTick)) return;
          if (!byTick.has(b.startTick)) byTick.set(b.startTick, []);
          // The fields flashNotes/endIndex read, without touching Songsterr's beat.
          byTick.get(b.startTick).push(Object.assign(Object.create(b), {
            voice: Number.isFinite(b.voice) ? b.voice : voice,
            measure: b.measure && Number.isFinite(b.measure.index) ? b.measure : { index: mi, ref: m },
          }));
        }
      });
      for (const tick of [...byTick.keys()].sort((a, b) => a - b)) entries.push({ beats: byTick.get(tick) });
    }
    if (entries.length !== ts.length) return null;
    const byTime = new Map(ts.map((t, i) => [t, entries[i]]));
    return (t) => byTime.get(t);
  }

  function trackData(part) {
    const known = cache.get(part);
    if (known) return known.ok ? known : null;
    const data = { ok: false, errors: 0 };
    cache.set(part, data);
    try {
      const ts = part.timestamps;
      if (Array.isArray(ts) && ts.length && ts.every(Number.isFinite)) {
        const entryAt = timelineMap(part, ts) || rebuiltMap(part, ts);
        if (entryAt) Object.assign(data, { ok: true, timestamps: ts, entryAt, part, partId: part.partId });
      }
    } catch (_) { /* none: no flash for this track */ }
    return data.ok ? data : null;
  }

  // The tracks a view shows, once each: Songsterr moved them from view.parts
  // to view.staves[].part (Dec 2026), where a track could have two staves.
  function viewParts(view) {
    const staves = view && view.staves;
    const parts = Array.isArray(staves) && staves.length ? staves.map((s) => s && s.part) : view && view.parts;
    const byId = new Map();
    for (const p of Array.isArray(parts) ? parts : []) if (p && !byId.has(p.partId)) byId.set(p.partId, p);
    return [...byId.values()];
  }

  // Tracks, source: every track of the multitrack view; fallback: the
  // current track (also when none of the multitrack ones is usable).
  function shownTracks(state) {
    let tracks = [];
    try {
      const multi = state.multiPart;
      if (multi && multi.enabled) tracks = viewParts(multi.view).map(trackData).filter(Boolean);
    } catch (_) { tracks = []; }
    if (tracks.length) return tracks;
    const current = state.part && state.part.current;
    const data = current && trackData(current);
    return data ? [data] : [];
  }

  // Last beat starting at or before t (binary search).
  function beatIndexAt(ts, t) {
    let lo = 0;
    let hi = ts.length - 1;
    if (t < ts[0]) return -1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (ts[mid] <= t) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }

  function sameMeasure(a, b) {
    return a === b || (a && b && a.ref !== undefined && a.ref === b.ref);
  }

  // The onset a beat's note ends on: the first later one in the same
  // measure at or past its end, else the next measure played (which can be
  // the same measure again, from its start, when it repeats). Tick lengths
  // can be fractions (triplets), hence the 0.01.
  function endIndex(data, index, beat) {
    const ts = data.timestamps;
    const endTick = beat.startTick + beat.durationInTicks;
    if (!Number.isFinite(endTick)) return index + 1;
    for (let i = index + 1; i < ts.length; i++) {
      const entry = data.entryAt(ts[i]);
      const other = entry && entry.beats && entry.beats[0];
      if (!other || !sameMeasure(other.measure, beat.measure)
        || other.startTick >= endTick - 0.01 || other.startTick <= beat.startTick) return i;
    }
    return ts.length;
  }

  // The beats a note sounds through (its own, then those tied on to it) and
  // the onset it stops on. A continuation has `tie` and sits on the same
  // string and fret, in the same voice's next beat (in play order).
  function tiedRun(data, index, beat, note) {
    const ts = data.timestamps;
    const beats = new Set([beat]);   // (a set: a repeated bar comes by twice)
    let end = endIndex(data, index, beat);
    while (end < ts.length) {
      const entry = data.entryAt(ts[end]);
      const next = ((entry && entry.beats) || []).find((b) => b && (b.voice || 0) === (beat.voice || 0));
      if (!next || next.rest || !(next.notes || []).some((n) => n && n.tie && !n.rest
        && n.string === note.string && n.fret === note.fret)) break;
      beats.add(next);
      end = endIndex(data, end, next);
    }
    return { beats, end };
  }

  // Song time of an onset; past the last one, when that one ends.
  function timeAt(data, i) {
    const ts = data.timestamps;
    if (i < ts.length) return ts[i];
    const lastTs = ts[ts.length - 1];
    const last = data.entryAt(lastTs);
    return lastTs + (last && last.duration > 0 ? last.duration : LAST_NOTE_MS);
  }

  function flash(data, index, cursor, rate, single) {
    const ts = data.timestamps;
    const entry = data.entryAt(ts[index]);
    for (const beat of (entry && entry.beats) || []) {
      try {
        if (!beat || beat.rest) continue;
        // Notes of a chord that end together fade together.
        const byEnd = new Map();   // end -> Map(beat -> the notes' strings there)
        for (const n of beat.notes || []) {
          if (!n || n.rest || n.tie || !Number.isFinite(n.string)) continue;
          const { beats, end } = tiedRun(data, index, beat, n);
          if (!byEnd.has(end)) byEnd.set(end, new Map());
          const lit = byEnd.get(end);
          for (const b of beats) {
            if (!lit.has(b)) lit.set(b, []);
            lit.get(b).push(b === beat ? n : b.notes.find((t) => t && t.tie && t.string === n.string));
          }
        }
        for (const [end, lit] of byEnd) {
          // From the cursor on: playback can start in the middle of a note
          // (which then still shows for LATE_MS, or its whole length).
          const until = timeAt(data, end);
          const songMs = Math.max(until - Math.max(ts[index], cursor), Math.min(LATE_MS, until - ts[index]));
          const ms = Math.max(MIN_FADE_MS, Math.min(MAX_FADE_MS, songMs / rate));
          for (const [b, notes] of lit) flashNotes(data, b, notes, ms, single);
        }
      } catch (_) {
        data.errors++;   // skip this beat only
      }
    }
  }

  // Fret path, source: inside the track's own group; fallback (one track
  // shown): any in #tablature; else none.
  function fretPaths(data, key, single) {
    const scoped = document.querySelectorAll(
      `#tablature [data-part-id="${data.partId}"] path[data-notes-measure="${key}"]`);
    if (scoped.length || !single) return scoped;
    return document.querySelectorAll(`#tablature path[data-notes-measure="${key}"]`);
  }

  // The paths a beat's notes are in. A second voice has its own ("<n>o") in
  // guitar tabs, but shares the main one in drums and standard notation. A bar
  // split over two lines has a path on each: keep the beat's own line.
  function pathsFor(data, beat, line, single) {
    const n = beat.measure.index + 1;
    const keys = beat.voice ? [`${n}o`, `${n}`] : [`${n}`, `${n}o`];
    let paths = fretPaths(data, keys[0], single);
    if (!paths.length) paths = fretPaths(data, keys[1], single);
    if (!line || !Number.isFinite(line.index)) return [...paths];
    return [...paths].filter((path) => {
      const at = path.closest('[data-line]');
      return !at || Number(at.getAttribute('data-line')) === line.index;
    });
  }

  // Where a note is drawn, in the line's coordinates. `gap`: between two strings.
  function noteBox(part, beat, n, x, gap) {
    // Songsterr places notes by staff position where they have one.
    const row = n.notationSpace === 'staff' && Number.isFinite(n.staffPosition) ? n.staffPosition : n.string;
    const y = row * gap - gap / 2;
    if (part.isStdNotationOn || (part.drumMap && part.isDrumStdOn)) {
      // Note heads: 15 wide (whole notes 19), left or right of the stem.
      const head = beat.type === 1 ? 19 : 15;
      const left = x + (Number(beat.stdXShift) || 0) + (n.stemSide === 'left' ? -14.5 : -0.5);
      return { x: left - 1, y, width: head + 2, height: gap };   // 1px to spare on each side
    }
    // Digits are ~7px each; a ghost or tied note's brackets reach ~9px (one
    // digit) or ~12px (two) out from the centre.
    const digits = String(Math.abs(Number(n.fret) || 0)).length;
    const bracketed = n.ghost || n.tie;
    const width = bracketed ? (digits > 1 ? 26 : 20) : 4 + digits * 8;
    return { x: x - width / 2, y, width, height: gap };
  }

  function flashNotes(data, beat, notes, ms, single) {
    if (!beat.layout || !beat.measure) return;
    const x = beat.layout.absoluteX;
    if (!Number.isFinite(x) || !Number.isFinite(beat.measure.index)) return;
    const line = beat.layout.measureLayout && beat.layout.measureLayout.line;
    const gap = (line && Number(line.intervalSize)) || 12;
    for (const path of pathsFor(data, beat, line, single)) {
      const clip = document.createElementNS(SVG, 'clipPath');
      clip.id = `sc-flash-clip-${++clipSeq}`;
      for (const n of notes) {
        const rect = document.createElementNS(SVG, 'rect');
        for (const [name, value] of Object.entries(noteBox(data.part, beat, n, x, gap))) rect.setAttribute(name, value);
        clip.appendChild(rect);
      }
      const copy = path.cloneNode(false);
      copy.removeAttribute('data-notes-measure');
      copy.setAttribute('class', 'sc-flash');
      copy.setAttribute('clip-path', `url(#${clip.id})`);
      path.after(clip);
      fade(clip, copy, ms, () => clip.remove());
    }
  }

  // Lays our copy over what it is a copy of, until it has faded.
  function fade(after, copy, ms, onDone) {
    copy.setAttribute('aria-hidden', 'true');
    copy.style.setProperty('--sc-flash-ms', `${Math.round(ms)}ms`);
    const done = () => {
      copy.remove();
      if (onDone) onDone();
    };
    copy.addEventListener('animationend', done, { once: true });
    setTimeout(done, ms + 500);   // in case no animation ran (style missing)
    after.after(copy);
  }

  // --- Lyrics ----------------------------------------------------------------
  // Every syllable in the order sung, repeats unrolled: { start, end, texts },
  // in song ms, texts being where it is written (then where it is held).
  // The same rules as Songsterr's karaoke view.
  function syllablesOf(data, list) {
    const ts = data.timestamps;
    const syllables = [];
    for (let i = 0; i < ts.length; i++) {
      const entry = data.entryAt(ts[i]);
      for (const beat of (entry && entry.beats) || []) {
        const words = beat && !beat.voice && beat[list];
        if (!Array.isArray(words) || !words.length) continue;
        const beatEnd = timeAt(data, endIndex(data, i, beat));
        words.forEach((word, nth) => {
          if (!word || typeof word.text !== 'string') return;
          const start = ts[i] + (beatEnd - ts[i]) * (Number(word.offset) || 0) / 100;
          const text = { id: `${LYRICS[list]}Lyrics-${word.measureIndex}-${word.beatIndex}-l`, nth, of: words.length };
          if (!HELD.test(word.text.trim())) {
            syllables.push({ start, beatEnd, heldTo: 0, texts: [text] });
          } else if (syllables.length) {
            const held = syllables[syllables.length - 1];
            held.heldTo = beatEnd;
            held.texts.push(text);
          }
        });
      }
    }
    syllables.sort((a, b) => a.start - b.start);
    syllables.forEach((s, i) => {
      const next = syllables[i + 1];
      const own = Math.max(s.heldTo, Math.min(s.beatEnd, s.start + LONGEST_SYLLABLE_MS));
      s.end = next && next.start - Math.max(s.beatEnd, s.heldTo) <= LONGEST_BREATH_MS ? next.start : own;
    });
    return syllables;
  }

  // A track's lyrics, worked out once: one list per line of words under it.
  function lyricsFor(data) {
    let lyrics = lyricsOf.get(data);
    if (!lyrics) {
      lyrics = { lines: [], errors: 0 };
      lyricsOf.set(data, lyrics);   // (first, so a failure isn't tried again)
      lyrics.lines = Object.keys(LYRICS).map((list) => ({ syllables: syllablesOf(data, list), last: null }))
        .filter((line) => line.syllables.length);
    }
    return lyrics;
  }

  function flashSyllable(data, { texts }, ms, single) {
    for (const { id, nth, of } of texts) {
      let drawn = document.querySelectorAll(`#tablature [data-part-id="${data.partId}"] text[id="${id}"]`);
      if (!drawn.length && single) drawn = document.querySelectorAll(`#tablature text[id="${id}"]`);
      // A beat's syllables share an id. Not all there: no telling which is which.
      if (drawn.length % of) continue;
      drawn.forEach((text, i) => {
        if (i % of !== nth || !text.textContent.trim()) return;
        const copy = text.cloneNode(true);
        for (const name of ['id', 'data-test-id', 'data-lyrics-type']) copy.removeAttribute(name);
        copy.classList.add('sc-flash');   // (Songsterr's own class sets the font)
        fade(text, copy, ms);
      });
    }
  }

  // The syllables that started since the last frame.
  function stepLyrics(data, cursor, rate, single) {
    for (const line of lyricsFor(data).lines) {
      const { syllables } = line;
      const index = syllables.length && syllables[0].start <= cursor ? lastStarted(syllables, cursor) : -1;
      const fresh = line.last === null;   // playback just started, or jumped, here
      const from = fresh ? index : line.last + 1;
      line.last = index;
      for (let i = Math.max(0, from); i <= index; i++) {
        const { start, end } = syllables[i];
        // Already over: not this playing's, or missed for long (the window was hidden, say).
        if (end <= cursor - (fresh ? 0 : LATE_MS)) continue;
        const songMs = Math.max(end - Math.max(start, cursor), Math.min(LATE_MS, end - start));
        flashSyllable(data, syllables[i], Math.max(MIN_FADE_MS, Math.min(MAX_FADE_MS, songMs / rate)), single);
      }
    }
  }

  function lastStarted(syllables, t) {
    let lo = 0;
    let hi = syllables.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (syllables[mid].start <= t) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }

  // Never throws, so the notes go on whatever happens here.
  function tryLyrics(tracks, cursor, rate) {
    const on = lyricsEnabled();
    for (const data of tracks) {
      try {
        const lyrics = on ? lyricsFor(data) : lyricsOf.get(data);
        if (!lyrics || lyrics.errors > MAX_TRACK_ERRORS) continue;
        if (on) stepLyrics(data, cursor, rate, tracks.length === 1);
        else for (const line of lyrics.lines) line.last = null;
      } catch (_) {
        const lyrics = lyricsOf.get(data);
        if (lyrics) lyrics.errors++;
      }
    }
  }

  // Playback jumped or stopped: start afresh, with nothing still lit.
  function forget() {
    clearAll();
    lastIndex.clear();
    for (const data of lastTracks) for (const line of lyricsOf.get(data)?.lines || []) line.last = null;
  }

  function clearAll() {
    for (const el of document.querySelectorAll('#tablature .sc-flash, #tablature clipPath[id^="sc-flash-clip-"]')) el.remove();
  }

  function readState() {
    if (!store) store = findStore();
    if (!store) return null;
    try {
      const state = store.get();
      if (state && state.player) return state;
    } catch (_) { /* stale: look it up again */ }
    store = null;
    return null;
  }

  // The audio/video player object (it has getCursor). Songsterr moved it
  // from state.player.instance to services.playerRuntime (Nov 2026).
  function playerInstance(state) {
    try {
      const rt = state.services && state.services.playerRuntime;
      const p = rt && typeof rt.getPlayer === 'function' ? rt.getPlayer('tab') : null;
      if (p && typeof p.getCursor === 'function') return p;
    } catch (_) { /* fall back */ }
    const old = state.player.instance;
    return old && typeof old.getCursor === 'function' ? old : null;
  }

  // The player and the tracks to flash this frame, or null if none should.
  function activePlayer() {
    if (!enabled()) return null;
    const state = readState();
    if (!state || !state.player.shouldPlay) return null;
    const instance = playerInstance(state);
    if (!instance) return null;
    const tracks = shownTracks(state);
    return tracks.length ? { instance, tracks } : null;
  }

  // Song ms per real ms. Starts from the speed setting (else 1), then
  // follows the clock itself (the video's real tempo with Orig.). Jumps
  // (seeks, loops) and stalls (buffering, count-in) are left out (step).
  function clockRate(instance, cursor, now) {
    if (!clock) {
      const percent = Number(instance.speed);
      clock = { cursor, at: now, rate: percent > 0 ? percent / 100 : 1 };
      return clock.rate;
    }
    const dt = now - clock.at;
    if (dt >= RATE_SAMPLE_MS) {
      const measured = (cursor - clock.cursor) / dt;
      // (a third of the way each time, so one uneven sample doesn't show)
      if (measured > MIN_RATE && measured < MAX_RATE) clock.rate += (measured - clock.rate) * 0.3;
      clock.cursor = cursor;
      clock.at = now;
    }
    return clock.rate;
  }

  function step(active) {
    const cursor = Number(active.instance.getCursor());
    if (!Number.isFinite(cursor)) return;
    const now = performance.now();
    // Another track on screen: its notes aren't the ones still fading.
    if (active.tracks.length !== lastTracks.length || active.tracks.some((t, i) => t !== lastTracks[i])) {
      forget();
      lastTracks = active.tracks;
    }
    const last = lastStep;
    lastStep = { cursor, at: now };
    const moved = last ? cursor - last.cursor : 0;
    // A seek or a loop going back: what was still ringing has stopped.
    const jumped = last && (moved < -JUMP_MS || moved > (now - last.at) * MAX_RATE + JUMP_MS);
    if (jumped) forget();
    // The clock stands still during a count-in, before the first note and
    // between loops: a beat is only played once the clock moves on it.
    if (moved === 0 || jumped) {
      clock = clock && { cursor, at: now, rate: clock.rate };
      return;
    }
    const rate = clockRate(active.instance, cursor, now);
    const single = active.tracks.length === 1;
    for (const data of active.tracks) {
      try {
        const index = beatIndexAt(data.timestamps, cursor);
        if (index !== lastIndex.get(data.partId)) {
          lastIndex.set(data.partId, index);
          if (index >= 0) flash(data, index, cursor, rate, single);
        }
      } catch (_) {
        data.errors++;
      }
      if (data.errors > MAX_TRACK_ERRORS) data.ok = false;   // left out from the next frame
    }
    tryLyrics(active.tracks, cursor, rate);
  }

  // Either frame() or idle() is scheduled at any time, never both.
  function frame() {
    let active = null;
    try {
      active = activePlayer();
      if (active) step(active);
    } catch (_) { /* this frame only */ }
    if (active) requestAnimationFrame(frame);
    else {   // paused, stopped or turned off: a long (tied) fade ends too
      forget();
      clock = null;
      lastStep = null;
      lastTracks = [];
      idle();
    }
  }

  function idle() {
    setTimeout(() => {
      let active = null;
      try { active = activePlayer(); } catch (_) { /* try again next tick */ }
      if (active) requestAnimationFrame(frame);
      else idle();
    }, IDLE_MS);
  }

  // Turning the setting off removes any flash still fading.
  new MutationObserver(() => {
    if (!enabled()) clearAll();
    else if (!lyricsEnabled()) for (const el of document.querySelectorAll('#tablature text.sc-flash')) el.remove();
  })
    .observe(root, { attributes: true, attributeFilter: ['class'] });

  idle();
})();

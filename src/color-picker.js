/*
 * Classic Skin: the color picker, laid out like Blender's. A module of its own:
 * the popup loads it (popup.html) and so does the page, for the welcome card
 * (manifest.json, content.js). Looks: src/styles/color-picker.css.
 *
 * A wheel (angle = hue, distance from the middle = saturation) with a
 * brightness bar beside it, and the same color as numbers: RGB, HSL or Hex.
 * The color is kept as HSV with fractions, so black, grey and white don't
 * forget their hue, and typed numbers stay what was typed.
 *
 *   const picker = scColorPicker(host, { label, onPreview, onPick });
 *   picker.set('#2f9e44');  picker.disable(true);  picker.focus();
 *
 * onPreview(hex) runs with every movement, onPick(hex) once it settles: on
 * release, or a moment after the last key. Only onPick should save (Chrome
 * limits how often synced settings may be written).
 */
(() => {
  'use strict';

  const SETTLE_MS = 300;
  const DRAG_PX = 3;            // a press on a number that moves less is a click: type instead
  const MODES = {
    rgb: { name: 'RGB', parts: [['R', 'Red', 255], ['G', 'Green', 255], ['B', 'Blue', 255]] },
    hsl: { name: 'HSL', parts: [['H', 'Hue', 360, '°'], ['S', 'Saturation', 100, '%'], ['L', 'Lightness', 100, '%']] },
    hex: { name: 'Hex', parts: [] }
  };

  const clamp = (n, low, high) => Math.min(high, Math.max(low, n));

  // h 0-360, everything else 0-1.
  function hsvToRgb(h, s, v) {
    const f = (n) => {
      const k = (n + h / 60) % 6;
      return v - v * s * Math.max(0, Math.min(k, 4 - k, 1));
    };
    return [f(5), f(3), f(1)];
  }
  function rgbToHsv(r, g, b) {
    const v = Math.max(r, g, b);
    const c = v - Math.min(r, g, b);
    const h = !c ? 0 : v === r ? ((g - b) / c + 6) % 6 : v === g ? (b - r) / c + 2 : (r - g) / c + 4;
    return [h * 60, v ? c / v : 0, v];
  }
  function hsvToHsl(h, s, v) {
    const l = v * (1 - s / 2);
    const room = Math.min(l, 1 - l);
    return [h, room > 1e-9 ? (v - l) / room : 0, l];
  }
  function hslToHsv(h, s, l) {
    const v = l + s * Math.min(l, 1 - l);
    return [h, v > 0 ? 2 * (1 - l / v) : 0, v];
  }
  const toHex = (rgb) => '#' + rgb.map((n) => Math.round(n * 255).toString(16).padStart(2, '0')).join('');
  const fromHex = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);

  /** "#2f9e44", "2F9E44" or "#3a4" -> "#rrggbb"; '' if it isn't a whole code. */
  function readHex(text) {
    const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text.trim());
    if (!m) return '';
    const code = m[1].length === 3 ? [...m[1]].map((c) => c + c).join('') : m[1];
    return '#' + code.toLowerCase();
  }

  /**
   * A whole color in one go: "47, 158, 68", "rgb(47 158 68)", "hsl(200, 50%, 40%)"
   * or a hex code. Bare numbers are read as `mode`. Null if it isn't one.
   */
  function readColor(text, mode) {
    // ("158" in a number field is a number, not a short code)
    const hex = mode !== 'hex' && /^\d{3}$/.test(text.trim()) ? '' : readHex(text);
    if (hex) return { mode: 'rgb', parts: fromHex(hex).map((n) => n * 255) };
    const m = /^(?:(rgb|hsl)a?\s*)?[([]?((?:\s*[\d.]+(?:%|°|deg)?\s*[,;/]?){3,4})[)\]]?;?$/i.exec(text.trim());
    const parts = m && m[2].match(/\d+(?:\.\d+)?|\.\d+/g);
    if (!parts || !(parts.length === 3 || (m[1] && parts.length === 4))) return null;
    const kind = m[1] ? m[1].toLowerCase() : mode === 'hsl' ? 'hsl' : 'rgb';
    if (kind === 'rgb' && m[2].includes('%')) return null;
    return { mode: kind, parts: parts.slice(0, 3).map((n, i) => clamp(Number(n), 0, MODES[kind].parts[i][2])) };
  }

  function make(tag, className, attrs) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    for (const [k, v] of Object.entries(attrs || {})) el.setAttribute(k, v);
    return el;
  }

  let count = 0;

  globalThis.scColorPicker = (host, { label, onPreview, onPick }) => {
    const id = `sc-cp-${++count}`;
    let h = 0, s = 0, v = 0;
    let slSat = 0;              // HSL's saturation, which white and black don't have
    let mode = 'rgb';
    let off = false;
    let held = 0;               // presses in progress
    let settle = 0;
    let picked = '';            // what was last given to onPick, or set from outside

    const hexNow = () => toHex(hsvToRgb(h, s, v));

    // ---------- Building ----------
    host.classList.add('sc-cp');
    const wheel = make('div', 'sc-cp-wheel', { role: 'slider', 'aria-label': `${label}: hue and saturation`, 'aria-valuemin': 0, 'aria-valuemax': 360 });
    const dot = make('i', 'sc-cp-dot');
    wheel.append(make('i', 'sc-cp-shade'), dot);
    const bar = make('div', 'sc-cp-bar', { role: 'slider', 'aria-orientation': 'vertical', 'aria-label': `${label}: brightness`, 'aria-valuemin': 0, 'aria-valuemax': 100 });
    const notch = make('i', 'sc-cp-notch');
    bar.append(notch);

    const side = make('div', 'sc-cp-side');
    const tabs = make('div', 'sc-cp-tabs', { role: 'radiogroup', 'aria-label': `${label}: show as` });
    const pages = {};
    const fields = [];
    for (const [key, { name, parts }] of Object.entries(MODES)) {
      const tab = make('label');
      const radio = make('input', '', { type: 'radio', name: `${id}-mode`, value: key });
      radio.checked = key === mode;
      radio.addEventListener('change', () => { mode = key; draw(); });
      const text = make('span');
      text.textContent = name;
      tab.append(radio, text);
      tabs.append(tab);

      const page = pages[key] = make('div', 'sc-cp-page');
      parts.forEach(([letter, full, max, unit], i) => {
        const field = make('label', 'sc-cp-num', { title: `${full}. Drag sideways, or click to type or paste (a whole color works too). Hold Shift while dragging for small steps.` });
        const tag = make('span');
        tag.textContent = letter;
        const input = make('input', '', { type: 'number', min: 0, max, step: 1, 'aria-label': `${label}: ${full.toLowerCase()}` });
        field.append(tag, input);
        if (unit) {
          const end = make('span');
          end.textContent = unit;
          field.append(end);
        }
        page.append(field);
        fields.push({ mode: key, i, max, field, input });
      });
    }
    const hexField = make('input', 'sc-cp-text', { type: 'text', maxlength: 7, spellcheck: 'false', autocomplete: 'off', 'aria-label': `${label}: hex code` });
    const sample = make('div', 'sc-cp-sample');
    pages.hex.append(hexField, sample);
    // All three at once, below the three (which stay the main way).
    const whole = make('input', 'sc-cp-text', { type: 'text', spellcheck: 'false', autocomplete: 'off', placeholder: '255, 255, 255', title: 'All three at once, e.g. 255, 255, 255', 'aria-label': `${label}: red, green and blue, separated by commas` });
    pages.rgb.append(whole);
    side.append(tabs, ...Object.values(pages));
    host.append(wheel, bar, side);
    // Its own fields are no settings (popup.js saves whatever changes in the
    // form), and what is typed here is no shortcut of the page's. Tab and
    // Escape are left to whoever opened it.
    for (const type of ['change', 'input', 'keydown', 'keyup', 'keypress', 'paste', 'copy', 'cut']) {
      host.addEventListener(type, (event) => {
        if (event.key !== 'Tab' && event.key !== 'Escape') event.stopPropagation();
      });
    }

    // ---------- Showing ----------
    const numbers = () => {
      if (mode === 'rgb') return hsvToRgb(h, s, v).map((n) => n * 255);
      const [, sat, light] = hsvToHsl(h, s, v);
      return [h, (light < 1e-6 || light > 1 - 1e-6 ? slSat : sat) * 100, light * 100];
    };

    const wholeNow = () => hsvToRgb(h, s, v).map((n) => Math.round(n * 255)).join(', ');

    function draw() {
      const hex = hexNow();
      const angle = h * Math.PI / 180;
      host.style.setProperty('--sc-cp', hex);
      host.style.setProperty('--sc-cp-full', toHex(hsvToRgb(h, s, 1)));
      wheel.style.setProperty('--dark', String((1 - v) * 0.8));   // (never quite black: the hues stay findable)
      dot.style.left = `${50 + 50 * s * Math.sin(angle)}%`;
      dot.style.top = `${50 - 50 * s * Math.cos(angle)}%`;
      notch.style.top = `${(1 - v) * 100}%`;
      wheel.setAttribute('aria-valuenow', Math.round(h));
      wheel.setAttribute('aria-valuetext', `Hue ${Math.round(h)}°, saturation ${Math.round(s * 100)}%`);
      bar.setAttribute('aria-valuenow', Math.round(v * 100));
      bar.setAttribute('aria-valuetext', `${Math.round(v * 100)}%`);
      for (const [key, page] of Object.entries(pages)) page.hidden = key !== mode;
      if (mode !== 'hex') {
        const now = numbers();
        for (const f of fields) {
          if (f.mode !== mode) continue;
          f.field.style.setProperty('--fill', `${now[f.i] / f.max * 100}%`);
          // (not under someone's typing)
          if (f.input !== document.activeElement || f.dragging) f.input.value = Math.round(now[f.i]);
        }
      }
      if (hexField !== document.activeElement) hexField.value = hex;
      if (whole !== document.activeElement) whole.value = wholeNow();
    }

    // ---------- Changing ----------
    function done() {
      clearTimeout(settle);
      settle = 0;
      const hex = hexNow();
      if (hex === picked) return;
      picked = hex;
      onPick(hex);
    }

    function change(next) {
      [h, s, v] = [((next[0] % 360) + 360) % 360, clamp(next[1], 0, 1), clamp(next[2], 0, 1)];
      const [, sat, light] = hsvToHsl(h, s, v);
      if (light > 1e-6 && light < 1 - 1e-6) slSat = sat;
      draw();
      // (first: the preview comes back through set(), which must see it's pending)
      clearTimeout(settle);
      settle = held ? 0 : setTimeout(done, SETTLE_MS);
      onPreview(hexNow());
    }

    // Grey has no hue and black no saturation either: keep the ones there were.
    function changeRgb(rgb) {
      const [nh, ns, nv] = rgbToHsv(...rgb);
      change([ns ? nh : h, nv ? ns : s, nv]);
    }

    function changeNumber(f, n) {
      const now = numbers();
      now[f.i] = clamp(n, 0, f.max);
      if (f.mode === 'rgb') {
        changeRgb(now.map((x, i) => (i === f.i ? x : Math.round(x)) / 255));
        return;
      }
      if (f.i === 1) slSat = now[1] / 100;
      changeHsl(now);
    }

    function changeHsl([hue, sat, light]) {
      const next = hslToHsv(hue, sat / 100, light / 100);
      // 360 is 0 again, but shouldn't jump back to it under the pointer.
      if (hue >= 360) next[0] = 359.999;
      // Black: hslToHsv can't tell its saturation, the wheel's dot stays put.
      if (!next[2]) next[1] = s;
      change(next);
    }

    /** What readColor made of a text. */
    function changeTo(color) {
      if (color.mode === 'hsl') {
        slSat = color.parts[1] / 100;
        changeHsl(color.parts);
      } else changeRgb(color.parts.map((n) => n / 255));
    }

    /** Runs move(event) from the press until the release, then saves. */
    function press(el, start, move) {
      el.addEventListener('pointerdown', (event) => {
        if (off || held || event.button) return;
        const state = start(event);
        if (state === false) return;
        held = 1;
        try { el.setPointerCapture(event.pointerId); } catch (_) { /* gone already */ }
        const onMove = (e) => { if (e.pointerId === event.pointerId) move(e, state); };
        const end = (e) => {
          if (e.pointerId !== event.pointerId) return;
          el.removeEventListener('pointermove', onMove);
          el.removeEventListener('pointerup', end);
          el.removeEventListener('pointercancel', end);
          held = 0;
          if (state && state.end) state.end(e);
          done();
        };
        el.addEventListener('pointermove', onMove);
        el.addEventListener('pointerup', end);
        el.addEventListener('pointercancel', end);
      });
    }

    function toWheel(event) {
      const r = wheel.getBoundingClientRect();
      const x = event.clientX - r.left - r.width / 2;
      const y = event.clientY - r.top - r.height / 2;
      const far = Math.hypot(x, y) / (r.width / 2);
      change([far > 0.01 ? Math.atan2(x, -y) * 180 / Math.PI : h, far, v]);
    }
    press(wheel, (event) => { event.preventDefault(); wheel.focus({ preventScroll: true }); held = 1; toWheel(event); }, toWheel);

    function toBar(event) {
      const r = bar.getBoundingClientRect();
      change([h, s, 1 - (event.clientY - r.top) / r.height]);
    }
    press(bar, (event) => { event.preventDefault(); bar.focus({ preventScroll: true }); held = 1; toBar(event); }, toBar);

    wheel.addEventListener('keydown', (event) => {
      const step = event.shiftKey ? 10 : 2;
      const by = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }[event.key];
      if (!by || off) return;
      event.preventDefault();
      change([h + by[0], s + by[1] / 100, v]);
    });
    bar.addEventListener('keydown', (event) => {
      const step = event.shiftKey ? 0.1 : 0.02;
      const to = {
        ArrowUp: v + step, ArrowRight: v + step, ArrowDown: v - step, ArrowLeft: v - step,
        PageUp: v + 0.1, PageDown: v - 0.1, Home: 0, End: 1
      }[event.key];
      if (to === undefined || off) return;
      event.preventDefault();
      change([h, s, to]);
    });

    for (const f of fields) {
      press(f.field, (event) => {
        if (f.input === document.activeElement) return false;   // typing: the press places the caret
        event.preventDefault();
        const state = { x: event.clientX, n: numbers()[f.i], end: () => {
          if (f.dragging) { f.dragging = false; draw(); return; }
          f.input.focus();
          f.input.select();
        } };
        return state;
      }, (event, state) => {
        if (!f.dragging && Math.abs(event.clientX - state.x) < DRAG_PX) return;
        f.dragging = true;
        // From the last place on, so pressing Shift midway doesn't jump.
        state.n = clamp(state.n + (event.clientX - state.x) / f.field.clientWidth * f.max * (event.shiftKey ? 0.1 : 1), 0, f.max);
        state.x = event.clientX;
        changeNumber(f, f.mode === 'rgb' ? Math.round(state.n) : state.n);
      });
      // (the press above already did what the label's click would)
      f.field.addEventListener('click', (event) => { if (event.target !== f.input) event.preventDefault(); });
      f.input.addEventListener('input', () => {
        if (f.input.value !== '' && Number.isFinite(f.input.valueAsNumber)) changeNumber(f, f.input.valueAsNumber);
      });
      f.input.addEventListener('blur', draw);
    }
    hexField.addEventListener('input', () => {
      const hex = readHex(hexField.value);
      if (hex && hex !== hexNow()) changeRgb(fromHex(hex));
    });
    hexField.addEventListener('blur', draw);
    whole.addEventListener('input', () => {
      const color = readColor(whole.value, 'rgb');
      if (color) changeTo(color);
    });
    whole.addEventListener('blur', draw);
    // A whole color pasted into any field fills in all of them.
    side.addEventListener('paste', (event) => {
      const color = event.clipboardData && readColor(event.clipboardData.getData('text'), mode);
      if (!color) return;                              // e.g. a single number: as usual
      event.preventDefault();
      changeTo(color);
      // (draw leaves the focused field alone)
      const now = mode === 'hex' ? [] : numbers();
      for (const f of fields) if (f.mode === mode) f.input.value = Math.round(now[f.i]);
      if (mode === 'hex') hexField.value = hexNow();
      whole.value = wholeNow();
      event.target.select();
    });
    side.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' || event.target.type === 'radio') return;
      event.preventDefault();
      event.target.blur();
      done();
    });
    // Closing the popup right after a change must not lose it.
    window.addEventListener('pagehide', () => { if (settle || held) done(); });

    for (const el of [wheel, bar]) el.tabIndex = 0;
    draw();

    return {
      set(hex) {
        if (held || settle || !/^#[0-9a-f]{6}$/i.test(hex)) return;   // the user is ahead of it
        picked = hex.toLowerCase();
        if (picked !== hexNow()) {
          const [nh, ns, nv] = rgbToHsv(...fromHex(picked));
          [h, s, v] = [ns ? nh : h, nv ? ns : s, nv];
          slSat = hsvToHsl(h, s, v)[1];
        }
        draw();
      },
      focus() { wheel.focus({ preventScroll: true }); },
      disable(value) {
        off = value;
        host.classList.toggle('sc-cp-off', off);
        for (const el of [wheel, bar]) {
          el.tabIndex = off ? -1 : 0;
          el.setAttribute('aria-disabled', String(off));
        }
      }
    };
  };
})();

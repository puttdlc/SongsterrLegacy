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

  // The textbook conversions. h is 0-360, everything else 0-1.
  function hsvToRgb(h, s, v) {
    // Each channel is v at its own hue and v * (1 - s) opposite it. `offset`
    // turns the wheel, in sixths, so that channel's dip starts at 0.
    const channel = (offset) => {
      const sixth = (offset + h / 60) % 6;
      const dip = Math.max(0, Math.min(sixth, 4 - sixth, 1));
      return v - v * s * dip;
    };
    return [channel(5), channel(3), channel(1)];
  }
  function rgbToHsv(r, g, b) {
    const v = Math.max(r, g, b);
    const chroma = v - Math.min(r, g, b);
    let sixth = 0;                    // hue in sixths of the wheel: red 0, green 2, blue 4
    if (chroma) {
      if (v === r) sixth = ((g - b) / chroma + 6) % 6;
      else if (v === g) sixth = (b - r) / chroma + 2;
      else sixth = (r - g) / chroma + 4;
    }
    return [sixth * 60, v ? chroma / v : 0, v];
  }
  /** HSL has no saturation in black and white (give or take rounding). */
  const isBlackOrWhite = (l) => l <= 1e-6 || l >= 1 - 1e-6;
  function hsvToHsl(h, s, v) {
    const l = v * (1 - s / 2);
    return [h, isBlackOrWhite(l) ? 0 : (v - l) / Math.min(l, 1 - l), l];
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

  // "rgb(" or "hsl(" if it's there, three or four numbers, the closing bracket.
  const NUMBER = String.raw`\s*[\d.]+(?:%|°|deg)?\s*[,;/]?`;   // with its unit and separator
  const COLOR = new RegExp(String.raw`^(?:(rgb|hsl)a?\s*)?[([]?((?:${NUMBER}){3,4})[)\]]?;?$`, 'i');

  /**
   * A whole color in one go: "47, 158, 68", "rgb(47 158 68)", "hsl(200, 50%, 40%)"
   * or a hex code. Bare numbers are read as `mode`. Null if it isn't one.
   */
  function readColor(text, mode) {
    // ("158" in a number field is a number, not a short code)
    const hex = mode !== 'hex' && /^\d{3}$/.test(text.trim()) ? '' : readHex(text);
    if (hex) return { mode: 'rgb', parts: fromHex(hex).map((n) => n * 255) };
    const m = COLOR.exec(text.trim());
    if (!m) return null;
    const [, name, list] = m;
    const numbers = list.match(/\d+(?:\.\d+)?|\.\d+/g) || [];
    // A fourth is the opacity, which only goes with a name; it is left out.
    if (numbers.length !== 3 && !(name && numbers.length === 4)) return null;
    const kind = name ? name.toLowerCase() : mode === 'hsl' ? 'hsl' : 'rgb';
    if (kind === 'rgb' && list.includes('%')) return null;
    const parts = MODES[kind].parts.map(([, , max], i) => clamp(Number(numbers[i]), 0, max));
    return { mode: kind, parts };
  }

  function make(tag, className, attrs = {}) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    return el;
  }
  function makeSpan(text) {
    const span = document.createElement('span');
    span.textContent = text;
    return span;
  }

  let count = 0;

  globalThis.scColorPicker = (host, { label, onPreview, onPick }) => {
    const radioName = `sc-cp-${++count}-mode`;
    let h = 0, s = 0, v = 0;
    let slSat = 0;              // HSL's saturation, which white and black don't have
    let mode = 'rgb';
    let off = false;
    let held = false;           // a press is in progress
    let settle = 0;             // timer: a change is waiting to be picked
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
      const radio = make('input', '', { type: 'radio', name: radioName, value: key });
      radio.checked = key === mode;
      radio.addEventListener('change', () => { mode = key; draw(); });
      tab.append(radio, makeSpan(name));
      tabs.append(tab);

      const page = pages[key] = make('div', 'sc-cp-page');
      parts.forEach(([letter, full, max, unit], i) => {
        const field = make('label', 'sc-cp-num', { title: `${full}. Drag sideways, or click to type or paste (a whole color works too). Hold Shift while dragging for small steps.` });
        const input = make('input', '', { type: 'number', min: 0, max, step: 1, 'aria-label': `${label}: ${full.toLowerCase()}` });
        field.append(makeSpan(letter), input);
        if (unit) field.append(makeSpan(unit));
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
    // The color in the numbers of the mode shown.
    const numbers = () => {
      if (mode === 'rgb') return hsvToRgb(h, s, v).map((n) => n * 255);
      const [, sat, light] = hsvToHsl(h, s, v);
      return [h, (isBlackOrWhite(light) ? slSat : sat) * 100, light * 100];
    };

    // Fills in the fields, except the one being typed in (unless `typedToo`).
    function fillFields(typedToo) {
      const free = (input) => typedToo || input !== document.activeElement;
      if (mode !== 'hex') {
        const now = numbers();
        for (const f of fields) {
          if (f.mode !== mode) continue;
          f.field.style.setProperty('--fill', `${now[f.i] / f.max * 100}%`);
          if (free(f.input) || f.dragging) f.input.value = Math.round(now[f.i]);
        }
      }
      if (free(hexField)) hexField.value = hexNow();
      if (free(whole)) whole.value = hsvToRgb(h, s, v).map((n) => Math.round(n * 255)).join(', ');
    }

    function draw() {
      host.style.setProperty('--sc-cp', hexNow());
      host.style.setProperty('--sc-cp-full', toHex(hsvToRgb(h, s, 1)));
      wheel.style.setProperty('--dark', String((1 - v) * 0.8));   // (never quite black: the hues stay findable)
      // From the middle of the wheel (50%, 50%) towards the hue, 0 being up and
      // turning clockwise, as far out as the color is saturated.
      const angle = h * Math.PI / 180;
      dot.style.left = `${50 + 50 * s * Math.sin(angle)}%`;
      dot.style.top = `${50 - 50 * s * Math.cos(angle)}%`;
      notch.style.top = `${(1 - v) * 100}%`;
      wheel.setAttribute('aria-valuenow', Math.round(h));
      wheel.setAttribute('aria-valuetext', `Hue ${Math.round(h)}°, saturation ${Math.round(s * 100)}%`);
      bar.setAttribute('aria-valuenow', Math.round(v * 100));
      bar.setAttribute('aria-valuetext', `${Math.round(v * 100)}%`);
      for (const [key, page] of Object.entries(pages)) page.hidden = key !== mode;
      fillFields(false);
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

    function change([hue, saturation, value]) {
      h = ((hue % 360) + 360) % 360;   // (twice: % keeps the minus of a negative one)
      s = clamp(saturation, 0, 1);
      v = clamp(value, 0, 1);
      const [, sat, light] = hsvToHsl(h, s, v);
      if (!isBlackOrWhite(light)) slSat = sat;
      draw();
      // (first: the preview comes back through set(), which must see it's pending)
      clearTimeout(settle);
      settle = held ? 0 : setTimeout(done, SETTLE_MS);
      onPreview(hexNow());
    }

    // RGB as HSV. Grey has no hue and black no saturation either: they keep
    // the ones there were.
    function hsvFrom(rgb) {
      const [hue, saturation, value] = rgbToHsv(...rgb);
      return [saturation ? hue : h, value ? saturation : s, value];
    }
    const changeRgb = (rgb) => change(hsvFrom(rgb));

    function changeNumber(f, n) {
      const now = numbers();
      now[f.i] = clamp(n, 0, f.max);
      if (f.mode === 'rgb') {
        // (the other two as they are shown, in whole numbers)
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

    /**
     * Runs start(event) on a press, move(event) until the release, then
     * release() and saves. start can return false to leave the press alone.
     */
    function press(el, start, move, release) {
      el.addEventListener('pointerdown', (event) => {
        if (off || held || event.button) return;
        held = true;            // (first: start may already change the color)
        if (start(event) === false) {
          held = false;
          return;
        }
        try { el.setPointerCapture(event.pointerId); } catch (_) { /* gone already */ }
        const onMove = (e) => { if (e.pointerId === event.pointerId) move(e); };
        const end = (e) => {
          if (e.pointerId !== event.pointerId) return;
          el.removeEventListener('pointermove', onMove);
          el.removeEventListener('pointerup', end);
          el.removeEventListener('pointercancel', end);
          held = false;
          if (release) release();
          done();
        };
        el.addEventListener('pointermove', onMove);
        el.addEventListener('pointerup', end);
        el.addEventListener('pointercancel', end);
      });
    }

    /** A press anywhere on the wheel or the bar moves the color there at once. */
    function pressToMove(el, move) {
      press(el, (event) => {
        event.preventDefault();
        el.focus({ preventScroll: true });
        move(event);
      }, move);
    }

    pressToMove(wheel, (event) => {
      const r = wheel.getBoundingClientRect();
      const x = event.clientX - r.left - r.width / 2;
      const y = event.clientY - r.top - r.height / 2;
      const far = Math.hypot(x, y) / (r.width / 2);
      // (right in the middle there is no direction: keep the hue)
      const hue = far > 0.01 ? Math.atan2(x, -y) * 180 / Math.PI : h;
      change([hue, far, v]);
    });
    pressToMove(bar, (event) => {
      const r = bar.getBoundingClientRect();
      change([h, s, 1 - (event.clientY - r.top) / r.height]);
    });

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
      let lastX = 0;
      let dragged = 0;          // the number so far, with its fraction
      press(f.field, (event) => {
        if (f.input === document.activeElement) return false;   // typing: the press places the caret
        event.preventDefault();
        lastX = event.clientX;
        dragged = numbers()[f.i];
        return true;
      }, (event) => {
        const moved = event.clientX - lastX;
        if (!f.dragging && Math.abs(moved) < DRAG_PX) return;
        f.dragging = true;
        // The field's width is the whole range, a tenth of it with Shift. Counted
        // from the last place on, so pressing Shift midway doesn't jump.
        dragged = clamp(dragged + moved / f.field.clientWidth * f.max * (event.shiftKey ? 0.1 : 1), 0, f.max);
        lastX = event.clientX;
        changeNumber(f, f.mode === 'rgb' ? Math.round(dragged) : dragged);
      }, () => {
        if (f.dragging) {
          f.dragging = false;
          draw();
          return;
        }
        f.input.focus();
        f.input.select();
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
      fillFields(true);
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
          [h, s, v] = hsvFrom(fromHex(picked));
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

/*
 * Classic Skin: popup
 * Reads/writes chrome.storage.sync. Open Songsterr tabs pick up changes via
 * chrome.storage.onChanged in content.js, so nothing is sent to tabs here
 * except the optional "Check selectors" diagnostic.
 */
(() => {
  'use strict';

  const DEFAULTS = {
    enabled: true,
    layout: 'classic',
    navLayout: 'classic',
    classicBar: 'spread',
    accent: 'auto',          // auto = Classic green, Fusion / Legacy blue (see content.js)
    accentCustom: '#2f9e44',
    logo: 'auto',
    theme: 'auto',
    density: 'compact',
    tabLines: 'default',
    showAuthor: true,
    navCollapsed: false,
    paneMinimized: false,
    videoCollapsed: false,
    keepOpen: true,
    animations: true,
    gradients: true,
    noteFlash: false,
    immerse: false,
    immerseView: true,       // the button on the page
    immerseHint: false,      // its one-time explanation is due
    immerseStyle: 'pages',
    flashColor: 'orange',
    flashCustom: '#f76707',
    videoPitch: 0            // semitones, read by src/video-pitch.js
  };
  const PITCH_MAX = 12;
  const YOUTUBE = { origins: ['*://www.youtube.com/*'] };   // optional, asked for by Video pitch
  const ACCENT_COLORS = { blue: '#3a82e4', green: '#2f9e44', red: '#d64545', off: '#8b8f97' };

  const form = document.getElementById('settings');
  document.getElementById('version').textContent = `V${chrome.runtime.getManifest().version}`;
  const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');

  function applyPopupTheme(theme) {
    const resolved = theme === 'auto' ? (darkQuery.matches ? 'dark' : 'light') : theme;
    document.documentElement.dataset.theme = resolved;
  }

  function effectiveAccent(settings) {
    if (settings.accent !== 'auto') return settings.accent;
    return settings.layout === 'classic' ? 'green' : 'blue';
  }

  const pitchButtons = form.querySelectorAll('[data-pitch-step]');
  const pickers = {};        // setting name -> its color picker

  function setSwatch(id, color) {
    document.getElementById(id).style.setProperty('--swatch', color);
  }

  /** Shows a custom color in its input, picker and swatch. Returns it (the default if it isn't a color). */
  function renderCustom(name, value, swatchId) {
    const color = /^#[0-9a-f]{6}$/i.test(value) ? value : DEFAULTS[name];
    form.elements[name].value = color;
    pickers[name].set(color);
    setSwatch(swatchId, color);
    return color;
  }

  function render(settings) {
    // "auto" has no button of its own: show the color it currently means.
    const accent = effectiveAccent(settings);
    for (const [key, value] of Object.entries({ ...settings, accent })) {
      const input = form.querySelector(`input[type="radio"][name="${key}"][value="${value}"]`);
      if (input) input.checked = true;
    }

    const accentCustom = renderCustom('accentCustom', settings.accentCustom, 'custom-swatch');
    const accentColor = accent === 'custom' ? accentCustom : ACCENT_COLORS[accent];
    renderCustom('flashCustom', settings.flashCustom, 'flash-custom-swatch');
    setSwatch('flash-theme-swatch', accentColor);
    document.getElementById('custom-row').hidden = accent !== 'custom';
    document.getElementById('flash-color-row').hidden = !settings.noteFlash;
    document.getElementById('flash-custom-row').hidden = !settings.noteFlash || settings.flashColor !== 'custom';

    const root = document.documentElement;
    root.dataset.accent = accent;
    root.dataset.gradients = String(settings.gradients);
    root.style.setProperty('--sc-accent-base', accentColor);

    const off = !settings.enabled;
    const pitch = settings.videoPitch;
    document.getElementById('pitch-value').textContent = `${pitch > 0 ? '+' : pitch < 0 ? '\u2212' : ''}${Math.abs(pitch)}`;
    for (const btn of pitchButtons) {
      const step = Number(btn.dataset.pitchStep);
      btn.disabled = off || (step ? Math.abs(pitch + step) > PITCH_MAX : !pitch);
    }
    // Settings that don't exist in every layout.
    const unavailable = {
      navCollapsed: settings.navLayout !== 'fusion',
      classicBar: settings.layout !== 'classic',
      keepOpen: settings.layout !== 'fusion',
      paneMinimized: settings.layout !== 'fusion',
      videoCollapsed: settings.layout === 'fusion'
    };
    for (const input of form.querySelectorAll('input:not([name="enabled"])')) {
      input.disabled = off || unavailable[input.name];
    }
    for (const picker of Object.values(pickers)) picker.disable(off);
    // Sub menus show their feature's state while folded.
    for (const state of form.querySelectorAll('.sub-state')) {
      const on = !off && settings[state.dataset.state];
      state.textContent = on ? 'On' : 'Off';
      state.classList.toggle('on', on);
    }
    applyPopupTheme(settings.theme);
  }

  let current = { ...DEFAULTS };

  chrome.storage.sync.get(DEFAULTS).then((stored) => {
    current = stored;
    render(current);
  });

  function save(patch) {
    current = { ...current, ...patch };
    render(current);
    chrome.storage.sync.set(patch);
  }

  form.addEventListener('change', (event) => {
    const input = event.target;
    if (!(input instanceof HTMLInputElement) || !input.name) return;
    const value = typeof DEFAULTS[input.name] === 'boolean' ? input.value === 'true' : input.value;
    const patch = { [input.name]: value };
    // Turning Immerse mode on doesn't zoom in yet: it puts the button on the
    // page, out, and has it explain itself.
    if (input.name === 'immerse' && value) Object.assign(patch, { immerseView: false, immerseHint: true });
    save(patch);
  });

  // While a color is being picked, the Songsterr tabs in view show it too
  // (content.js sc:preview). Nothing is stored by that. Other tabs refuse the
  // connection, which is fine.
  let ports = null;
  function previewOnPage(colors) {
    ports ||= chrome.tabs.query({ active: true }).then((tabs) => {
      const open = new Set();
      for (const { id } of tabs) {
        const port = chrome.tabs.connect(id, { name: 'sc:preview', frameId: 0 });
        port.onDisconnect.addListener(() => {
          void chrome.runtime.lastError;   // (read, or Chrome logs it)
          open.delete(port);
        });
        open.add(port);
      }
      return open;
    }).catch(() => new Set());
    ports.then((open) => {
      for (const port of open) {
        try { port.postMessage(colors); } catch (_) { open.delete(port); /* its tab just closed */ }
      }
    });
  }

  // The color pickers (src/color-picker.js) each work on a hidden input: moving one
  // only shows, settling on a color goes down the form's change path.
  for (const host of form.querySelectorAll('.color-pick')) {
    const name = host.dataset.for;
    const input = form.elements[name];
    pickers[name] = globalThis.scColorPicker(host, {
      label: host.dataset.label,
      onPreview: (hex) => {
        render({ ...current, [name]: hex });
        previewOnPage({ [name]: hex });
      },
      onPick: (hex) => {
        input.value = hex;
        input.dispatchEvent(new Event('change', { bubbles: true }));
      }
    });
  }

  for (const btn of pitchButtons) {
    const step = Number(btn.dataset.pitchStep);
    btn.addEventListener('click', async () => {
      const videoPitch = step ? current.videoPitch + step : 0;
      // Saved first: the browser's question may close the popup. Asks only
      // while access is missing (background.js takes it from there).
      const allowed = videoPitch ? chrome.permissions.request(YOUTUBE) : true;
      save({ videoPitch });
      if (!await allowed) save({ videoPitch: 0 });
    });
  }
  // Said no with the popup closed: the pitch isn't really changed.
  chrome.permissions.contains(YOUTUBE).then((allowed) => {
    if (!allowed) chrome.storage.sync.get({ videoPitch: 0 }).then((stored) => { if (stored.videoPitch) save({ videoPitch: 0 }); });
  });

  // While the accent is "auto", the color it stands for is shown checked, and
  // clicking a checked radio fires no change event. Treat that click as
  // picking the color, so it stays when the layout changes.
  form.addEventListener('click', (event) => {
    const input = event.target;
    if (!(input instanceof HTMLInputElement) || input.name !== 'accent') return;
    if (current.accent !== 'auto' || input.value !== effectiveAccent(current)) return;
    save({ accent: input.value });
  });

  darkQuery.addEventListener('change', () => applyPopupTheme(current.theme));

  // Reflect changes made elsewhere (e.g. the nav collapse tab on the page).
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'sync') return;
    for (const [key, { newValue }] of Object.entries(changes)) {
      if (key in DEFAULTS) current[key] = newValue === undefined ? DEFAULTS[key] : newValue;
    }
    render(current);
  });

  // ---------- Setting info (i) ----------
  // One tip per setting, keyed by the row's input name. The icon goes in the
  // row's legend; the tip is one shared element placed under (or above) it.
  const TIPS = {
    enabled: 'Turns the whole reskin on or off. Off brings back Songsterr’s own look at once, no reload needed.',
    gradients: 'On: buttons and title bars have a soft top-to-bottom shine. Off: they are filled with a flat color. Their bevelled edges stay either way, so buttons still look raised.',
    layout: 'How the player controls are laid out. Fusion: a compact strip docked bottom right. Classic: the older Songsterr player, one full-width bar along the bottom. Legacy: the 2020-era column of icon buttons down the right edge.',
    navLayout: 'Where the site menu (Search, My tabs, Help …) sits. Fusion: docked bottom left, and it can be collapsed. Classic: a bar along the top, each icon above its label. Legacy: the 2020-era sidebar down the left edge.',
    tabLines: 'Thickness of the tab’s string lines and bar lines. Default is Songsterr’s own 1px. Thin is lighter; Thick and Heavy are easier to follow.',
    classicBar: 'Classic controls only. Spread: a label under every icon, buttons spaced equally across the bar. Icons: icons only, packed to the left.',
    accent: 'The accent color of pressed buttons, highlights and the play button. Off: no accent, buttons match the Dark or Light theme. Until you pick one, Classic uses green and the other layouts blue.',
    accentCustom: 'Pick any color for the accent. Its lighter and darker shades are worked out from it.',
    logo: 'Songsterr’s logo on the color theme. Light: always white. Dark: always near-black. Auto: white, or near-black when the color is too pale for white.',
    theme: 'Dark or light controls, menus and panels. Auto follows Songsterr’s own theme setting, so the controls and the tab stay in the same scheme.',
    density: 'Size of the player buttons: Compact is 32px tall, Comfortable 38px.',
    animations: 'On: windows, menus and buttons slide and fade. Off: they open and change instantly. The tab and the playback cursor are not affected.',
    immerse: 'Experimental. Puts a button at the top left of the page that zooms in on the bars being played and hides the rest of the tab, like a tab tutorial video; press it again for the normal tab. A second button beside it goes fullscreen with only the tab: move the mouse to bring the player back for a moment, Esc to leave. Steps aside while the tab editor is open.',
    immerseStyle: 'Pages: a few bars fill the window (about 2 to 4, depending on how dense they are), then the next ones appear; the faded bar on the right is the one that plays next. Side scroll: the tab glides past as one long line, so you can read ahead. While paused, the mouse wheel moves through the tab in both.',
    noteFlash: 'Experimental. While the tab plays (Synth or Orig.), each tab number lights up and fades out over the note’s length. Tied notes light up and fade as one. May stop working with future Songsterr updates.',
    flashColor: 'Color of the note flash. Orange stands out from Songsterr’s blue playback cursor. Theme uses your Color theme.',
    flashCustom: 'Pick any color for the note flash.',
    videoPitch: 'Experimental. Plays the YouTube video (Orig.) higher or lower without changing its speed. The first time, your browser asks for access to youtube.com, because the sound is inside YouTube\u2019s player; it is only used there, on Songsterr. Best within 2 or 3 semitones. It stays set for every song until you reset it, and the tab itself doesn\u2019t change.',
    showAuthor: 'Shows “Last edited by <name>” under the song title. The name opens the tab’s History.',
    navCollapsed: 'Fusion quick menu only. Collapsed tucks the bottom-left menu away. The tab at the bottom left of the page does the same.',
    paneMinimized: 'Fusion controls only. Minimised keeps just the favourite / display mode / editor strip. The chevron at the end of that strip does the same.',
    videoCollapsed: 'Classic and Legacy controls only. On songs with a synced video or audio mix, Collapsed slides that panel out of the way (down in Classic, right in Legacy) and it keeps playing. The tab on the panel’s edge does the same.',
    keepOpen: 'Fusion controls only. Songsterr folds its player panel whenever you click a button in it or press play. On: once you open it, it stays open until you close it with the handle or drag it.'
  };
  const tip = document.getElementById('tip');
  const TIP_GAP = 6;

  function showTip(icon) {
    tip.textContent = icon.dataset.tip;
    tip.hidden = false;
    const r = icon.getBoundingClientRect();
    const below = r.bottom + TIP_GAP;
    const top = below + tip.offsetHeight <= window.innerHeight - TIP_GAP
      ? below : Math.max(TIP_GAP, r.top - TIP_GAP - tip.offsetHeight);
    tip.style.top = `${top}px`;
  }
  function hideTip() {
    tip.hidden = true;
  }

  for (const row of form.querySelectorAll('.row')) {
    const legend = row.querySelector('legend');
    const text = TIPS[row.querySelector('input[name]').name];
    const icon = document.createElement('button');
    icon.type = 'button';
    icon.className = 'info';
    icon.textContent = 'i';
    icon.dataset.tip = text;
    icon.setAttribute('aria-label', `About ${legend.textContent.trim()}: ${text}`);
    icon.setAttribute('aria-describedby', 'tip');
    icon.addEventListener('pointerenter', () => showTip(icon));
    icon.addEventListener('pointerleave', hideTip);
    icon.addEventListener('focus', () => showTip(icon));
    icon.addEventListener('blur', hideTip);
    legend.append(icon);
  }
  window.addEventListener('scroll', hideTip, { passive: true });

  // ---------- "More settings below" ----------
  // The popup is capped in height, so the lower rows scroll out of sight.
  // The pill shows on opening, if there is more to scroll to, and fades out
  // for good once you scroll: it's back the next time the popup opens.
  const moreBelow = document.getElementById('more-below');
  let moreBelowDone = false;
  function dismissMoreBelow() {
    moreBelowDone = true;
    moreBelow.classList.add('gone');
  }
  // (the height still changes while the settings load)
  function syncMoreBelow() {
    if (moreBelowDone) return;
    // (a few px either way are no reason to show it, or to call it scrolled)
    const fits = document.documentElement.scrollHeight - window.innerHeight <= 24;
    if (window.scrollY > 8 || (fits && !moreBelow.hidden)) dismissMoreBelow();
    else moreBelow.hidden = fits;
  }
  moreBelow.addEventListener('click', () => {
    window.scrollBy({ top: Math.round(window.innerHeight * 0.6), behavior: 'smooth' });
  });
  // Unfolding a section later on must not bring it up either.
  for (const type of ['pointerdown', 'keydown']) {
    window.addEventListener(type, () => { if (moreBelow.hidden) moreBelowDone = true; }, { capture: true });
  }
  window.addEventListener('scroll', syncMoreBelow, { passive: true });
  window.addEventListener('resize', syncMoreBelow);
  new ResizeObserver(syncMoreBelow).observe(document.body);
  syncMoreBelow();

  // ---------- Show Welcome Card ----------
  // `welcomed: false` brings the card up in open Songsterr tabs (content.js
  // syncWelcome), or on the next one opened. No setting is touched.
  const welcomeStatus = document.getElementById('welcome-status');
  document.getElementById('welcome').addEventListener('click', async () => {
    if (!current.enabled) {
      welcomeStatus.textContent = 'Turn the skin on first: the card is part of it.';
      return;
    }
    try {
      await chrome.storage.sync.set({ welcomed: false });
      welcomeStatus.textContent = 'Done. The card is on Songsterr until you press \u201cGot it.\u201d';
    } catch (_) {
      welcomeStatus.textContent = 'Couldn\u2019t show the card. Try again.';
    }
  });

  // ---------- Wipe Cache & Settings ----------
  // Two clicks (or a double-click): the first arms the button for a few
  // seconds, the second clears chrome.storage.sync and sets `welcomed: false`,
  // so open Songsterr tabs go back to the defaults (content.js rewrites its
  // settings mirror from them) and show the welcome card again.
  const wipeBtn = document.getElementById('wipe');
  const wipeStatus = document.getElementById('wipe-status');
  const WIPE_LABEL = wipeBtn.textContent;
  const WIPE_IDLE = wipeStatus.textContent;
  const WIPE_ARM_MS = 4000;
  let wipeArmed = 0;

  function disarmWipe(message = WIPE_IDLE) {
    clearTimeout(wipeArmed);
    wipeArmed = 0;
    wipeBtn.classList.remove('armed');
    wipeBtn.textContent = WIPE_LABEL;
    wipeStatus.textContent = message;
  }

  wipeBtn.addEventListener('click', async () => {
    if (!wipeArmed) {
      wipeBtn.classList.add('armed');
      wipeBtn.textContent = 'Click again to confirm';
      wipeStatus.textContent = 'This resets everything. It can\u2019t be undone.';
      wipeArmed = setTimeout(() => disarmWipe(), WIPE_ARM_MS);
      return;
    }
    disarmWipe();
    try {
      await chrome.storage.sync.clear();
      await chrome.storage.sync.set({ welcomed: false });
      current = { ...DEFAULTS };
      render(current);
      disarmWipe('Done. Everything is back to default, and the welcome card is back on Songsterr.');
    } catch (_) {
      disarmWipe('Couldn\u2019t wipe the settings. Try again.');
    }
  });

  // ---------- Diagnostics ----------
  const diagBtn = document.getElementById('diagnose');
  const diagStatus = document.getElementById('diag-status');
  const diagResults = document.getElementById('diag-results');

  function el(tag, attrs = {}, text = '') {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    node.textContent = text;
    return node;
  }

  function showResults(response) {
    const table = el('table');
    const head = el('tr');
    head.append(el('th', {}, 'Selector'), el('th', {}, 'Matches'));
    table.append(head);

    let region = null;
    for (const r of response.results) {
      if (r.region !== region) {
        region = r.region;
        const tr = el('tr', { class: 'region' });
        tr.append(el('td', { colspan: '2' }, `${r.region} (${r.status})`));
        table.append(tr);
      }
      const tr = el('tr', { title: r.sel });
      const cls = r.error ? 'miss' : r.count > 0 ? 'ok' : 'muted';
      tr.append(
        el('td', {}, r.key),
        el('td', { class: `n ${cls}` }, r.error ? 'error' : String(r.count))
      );
      table.append(tr);
    }
    diagResults.replaceChildren(table);
    diagResults.hidden = false;
  }

  diagBtn.addEventListener('click', async () => {
    diagStatus.textContent = 'Checking…';
    diagResults.hidden = true;
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      const response = tab ? await chrome.tabs.sendMessage(tab.id, { type: 'sc:diagnose' }) : null;
      if (!response || !response.ok) throw new Error('no response');
      const found = response.results.filter((r) => r.count > 0).length;
      diagStatus.textContent = `${found}/${response.results.length} found on ${response.path}`;
      showResults(response);
    } catch (_) {
      diagStatus.textContent = 'Open a songsterr.com tab first (reload it if it was open before install).';
    }
  });
})();

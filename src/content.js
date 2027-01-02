/*
 * Classic Skin: content script
 * ==================================
 * All styling is plain CSS (declared in manifest.json) scoped under
 * html.sc-enabled. This script only:
 *   1. puts the right classes on <html> as early as possible,
 *   2. keeps them in sync with chrome.storage.sync (live, no reload),
 *   3. re-adds them if the page ever strips them (SPA safety net),
 *   4. adds a collapse toggle for the bottom nav bar (outside Songsterr's app
 *      root) and one for the floating video panel (beside #controls), a
 *      minimise toggle for the player pane (appended to the favourite /
 *      display-mode / editor strip), and Immerse mode's buttons,
 *   5. shows the tab author as "Last edited by <name>" under the song title,
 *   6. in the Classic layout, feeds the track name to the track selector and
 *      measures the right-hand strip so the bar can make room for it,
 *   7. keeps Songsterr's player panel open once the user opens it (Fusion),
 *   8. answers the popup's "Check selectors" request,
 *   9. has Songsterr re-measure the tab width when our page margins change,
 *  10. adds a search field to Songsterr's tuning list,
 *  11. opens popups beside their button (Classic and Legacy),
 *  12. shows new users the welcome card.
 * It never changes Songsterr's own state, requests or feature logic.
 */
(() => {
  'use strict';

  const DEFAULTS = Object.freeze({
    enabled: true,
    layout: 'classic',      // Controls: minimal (shown as "Legacy") | classic | fusion
    navLayout: 'classic',   // Quick menu: classic (top bar) | fusion (bottom-left dock) | minimal (left sidebar)
    classicBar: 'spread',   // Classic controls: spread (labels, equal spacing) | icons (packed, no labels)
    accent: 'auto',         // auto | blue | green | red | custom | off
    accentCustom: '#2f9e44', // #rrggbb, used when accent = custom
    logo: 'auto',           // Songsterr's logo: light (white) | dark | auto (whichever reads on the color theme) (header.css)
    theme: 'auto',          // dark | light | auto
    density: 'compact',     // compact | comfortable
    tabLines: 'default',    // tab string + bar line weight: thin (0.5px) | default (Songsterr's 1px) | thick (1.5px) | heavy (2px) (base.css notes.lines)
    showAuthor: true,
    navCollapsed: false,
    paneMinimized: false,
    videoCollapsed: false,  // Classic / Legacy: synced-video panel slid off to the right
    keepOpen: true,         // Fusion: undo Songsterr folding the player on its own
    animations: true,       // false = UI transitions and animations cut to an instant (base.css)
    gradients: false,       // false = buttons and title strips filled flat, bevels kept (tokens.css)
    logoGradient: true,     // false = the logo's box filled flat too (header.css); up to 0.7.6 part of `gradients` (see normalize)
    noteFlash: false,       // experimental: tab numbers flash during playback (page-flash.js)
    flashLyrics: true,      // Note flash: the words under the tab too
    immerse: false,         // experimental: a button on the page that zooms in on the bars being played (page-immerse.js)
    immerseView: true,      // that button: pressed = zoomed in, otherwise the normal page (turning Immerse mode on leaves it out)
    immerseHint: false,     // set when Immerse mode is turned on: its button explains itself once
    immerseStyle: 'pages',  // pages (a few bars at a time) | scroll (one long line gliding past)
    flashColor: 'orange',   // orange | pink | theme (the accent) | custom
    flashCustom: '#f76707'  // #rrggbb, used when flashColor = custom
  });
  const VALID = {
    layout: ['fusion', 'classic', 'minimal'],
    navLayout: ['fusion', 'classic', 'minimal'],
    classicBar: ['spread', 'icons'],
    accent: ['auto', 'blue', 'green', 'red', 'custom', 'off'],
    logo: ['light', 'dark', 'auto'],
    theme: ['dark', 'light', 'auto'],
    density: ['compact', 'comfortable'],
    tabLines: ['thin', 'default', 'thick', 'heavy'],
    immerseStyle: ['pages', 'scroll'],
    flashColor: ['orange', 'pink', 'theme', 'custom']
  };
  const BOOLEANS = ['showAuthor', 'navCollapsed', 'paneMinimized', 'videoCollapsed', 'keepOpen', 'animations', 'gradients', 'logoGradient', 'noteFlash', 'flashLyrics', 'immerse', 'immerseView', 'immerseHint'];
  const COLORS = ['accentCustom', 'flashCustom'];
  const HEX_COLOR = /^#[0-9a-f]{6}$/i;
  // Mirror of the last-known settings in the page's localStorage. It is read
  // synchronously at document_start so the right theme paints on the first
  // frame; chrome.storage stays the source of truth.
  const MIRROR_KEY = 'sc-classic:settings';

  const root = document.documentElement;

  // Firefox runs this again in open tabs when the extension updates or
  // reloads. What the previous copy added stays in the page, with nothing
  // behind its buttons any more (a welcome card that can't be closed).
  for (const el of document.querySelectorAll('#sc-nav-toggle, #sc-pane-toggle, #sc-video-toggle, #sc-immerse-toggle, #sc-immerse-full, #sc-immerse-hint, #sc-author, #sc-welcome, #sc-tuning-filter, #sc-tuning-none')) el.remove();

  let settings = { ...DEFAULTS };
  let wanted = [];

  // ---------------------------------------------------------------------------
  // Small helpers. The two setters write only what changed, as they
  // run on every pass and a write can cost a restyle.
  // ---------------------------------------------------------------------------
  function setAttr(el, name, value) {
    if (el.getAttribute(name) !== value) el.setAttribute(name, value);
  }

  /** Inline custom property on `el`; an empty value removes it. */
  function setVar(el, name, value) {
    if (el.style.getPropertyValue(name) === value) return;
    if (value) el.style.setProperty(name, value);
    else el.style.removeProperty(name);
  }

  /** Whether el has a Songsterr class with this stem (SVG's className is no string). */
  function hasStem(el, stem) {
    return String(el.className).includes(stem);
  }

  /** `min` wins when there is no room for both. */
  function clamp(value, min, max) {
    return Math.max(min, Math.min(value, max));
  }

  function make(tag, className, text) {
    const el = document.createElement(tag);
    if (tag === 'button') el.type = 'button';
    if (className) el.className = className;
    if (text) el.textContent = text;
    return el;
  }

  /** Adds an SVG element to `parent` (null for the <svg> itself). */
  function draw(parent, name, attrs, text) {
    const el = document.createElementNS('http://www.w3.org/2000/svg', name);
    for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, value);
    if (text !== undefined) el.textContent = text;
    if (parent) parent.append(el);
    return el;
  }

  /** Small stroked icon; `d` is the path, w/h the viewBox size. */
  function chevron(d, w, h) {
    const svg = draw(null, 'svg', { viewBox: `0 0 ${w} ${h}`, width: w, height: h, 'aria-hidden': 'true' });
    draw(svg, 'path', { d });
    return svg;
  }

  function iconButton(id, icon, onClick) {
    const btn = make('button');
    btn.id = id;
    btn.append(icon);
    btn.addEventListener('click', onClick);
    return btn;
  }

  function labelCollapse(btn, collapsed, showLabel, hideLabel) {
    const label = collapsed ? showLabel : hideLabel;
    btn.setAttribute('aria-expanded', String(!collapsed));
    btn.setAttribute('aria-label', label);
    btn.title = label;
  }

  function normalize(raw) {
    const s = { ...DEFAULTS };
    for (const key of Object.keys(DEFAULTS)) if (raw && raw[key] !== undefined) s[key] = raw[key];
    // Up to 0.7.6 Gradient: Off flattened the logo too: for whoever chose that, it stays flat.
    if (raw && raw.gradients === false && raw.logoGradient === undefined) s.logoGradient = false;
    s.enabled = s.enabled !== false;
    for (const key of BOOLEANS) s[key] = typeof s[key] === 'boolean' ? s[key] : DEFAULTS[key];
    for (const [key, allowed] of Object.entries(VALID)) if (!allowed.includes(s[key])) s[key] = DEFAULTS[key];
    for (const key of COLORS) if (!HEX_COLOR.test(String(s[key]))) s[key] = DEFAULTS[key];
    return s;
  }

  /** "auto" (never picked in the popup) = each layout's own look: Classic
   *  green like the old player, Fusion and Legacy blue. */
  function accentFor(s) {
    if (s.accent !== 'auto') return s.accent;
    return s.layout === 'classic' ? 'green' : 'blue';
  }

  // Custom colors the popup's picker is being dragged over (see the end): shown
  // on the page, never stored. Dropped once a color is saved or the popup closes.
  const preview = {};

  // The custom color is the one value CSS can't hold as a class, so it goes
  // on <html> as an inline custom property (tokens.css derives the rest).
  function syncAccentColor() {
    const value = settings.enabled && accentFor(settings) === 'custom' ? preview.accentCustom || settings.accentCustom : '';
    setVar(root, '--sc-accent-base', value);
  }

  // Note flash color, the same way (base.css notes.flash). "theme" sets
  // nothing, so the flash falls back to the accent.
  const FLASH_COLORS = { orange: '#f76707', pink: '#e64980' };
  function syncFlashColor() {
    let value = '';
    if (settings.enabled && settings.noteFlash) {
      value = settings.flashColor === 'custom' ? preview.flashCustom || settings.flashCustom : FLASH_COLORS[settings.flashColor] || '';
    }
    setVar(root, '--sc-flash-color', value);
  }

  // Songsterr measures the space left above its bottom bar as
  // max(--bottombar-height, window height - top of every [data-bottom-bar])
  // (dropdown list heights, select direction, custom tuning window, the
  // padding under the tab). The Classic and Legacy quick menus move that bar
  // to the top or the left, where its top is 0, so the space came out as 0:
  // Search's tuning list lost its max-height and couldn't scroll. While the
  // bar isn't at the bottom the marker is renamed, and --bottombar-height
  // (set per layout in the CSS) is the only measure left.
  function syncBottomBar() {
    const atBottom = !settings.enabled || settings.navLayout === 'fusion';
    const [from, to] = atBottom ? ['data-sc-bottom-bar', 'data-bottom-bar'] : ['data-bottom-bar', 'data-sc-bottom-bar'];
    for (const el of document.querySelectorAll(`[${from}]`)) {
      el.setAttribute(to, el.getAttribute(from));
      el.removeAttribute(from);
    }
  }

  function classesFor(s) {
    if (!s.enabled) return [];
    const list = ['sc-enabled', `sc-layout-${s.layout}`, `sc-menu-${s.navLayout}`, `sc-accent-${accentFor(s)}`,
      `sc-theme-${s.theme}`, `sc-density-${s.density}`];
    if (s.showAuthor) list.push('sc-show-author');
    if (!s.animations) list.push('sc-no-motion');
    if (!s.gradients) list.push('sc-flat');
    if (!s.logoGradient) list.push('sc-logo-flat');
    if (s.logo !== 'auto') list.push(`sc-logo-${s.logo}`);
    if (s.noteFlash) {
      list.push('sc-note-flash');
      if (s.flashLyrics) list.push('sc-flash-lyrics');
    }
    if (s.immerse) {
      list.push('sc-immerse-button');
      if (s.immerseView) list.push('sc-immerse', `sc-immerse-${s.immerseStyle}`);
      if (s.immerseView && fullView) list.push('sc-immerse-full');
    }
    if (s.tabLines !== 'default') list.push(`sc-tab-lines-${s.tabLines}`);
    // Collapsing only exists for the Fusion quick menu (bottom-left dock).
    if (s.navCollapsed && s.navLayout === 'fusion') list.push('sc-nav-collapsed');
    // Minimising only exists in Fusion; Classic and Legacy are fixed bars.
    // (only once our toggle is in the page, so the pane can't be hidden with no way back)
    if (s.paneMinimized && s.layout === 'fusion' && paneToggle && paneToggle.isConnected) list.push('sc-pane-min');
    // Fusion keeps the video panel inside its pane (minimised with it).
    if (s.videoCollapsed && s.layout !== 'fusion') list.push('sc-video-collapsed');
    if (videoWrap) list.push('sc-video-open');
    if (s.layout === 'classic') list.push(`sc-bar-${s.classicBar}`, ...CLASSIC_LEVELS[classicLevel]);
    return list;
  }

  function syncClasses() {
    for (const c of Array.from(root.classList)) {
      if (c.startsWith('sc-') && !wanted.includes(c)) root.classList.remove(c);
    }
    for (const c of wanted) {
      if (!root.classList.contains(c)) root.classList.add(c);
    }
  }

  // Re-derive the wanted classes after a state that classesFor reads changed.
  function refreshClasses() {
    const next = classesFor(settings);
    if (next.length === wanted.length && next.every((c, i) => c === wanted[i])) return;
    wanted = next;
    syncClasses();
  }

  function apply(raw) {
    const before = settings;
    settings = normalize(raw);
    // Other button sizes: what the Classic bar's compact levels measured is off.
    if (['layout', 'density', 'classicBar'].some((key) => settings[key] !== before[key])) resetClassicFit();
    wanted = classesFor(settings);
    syncClasses();
    syncAccentColor();
    syncFlashColor();
    syncBottomBar();
    updateNavToggle();
    updatePaneToggle();
    updateVideoToggle();
    updateImmerseToggle();
    syncKeepOpen();
    syncWelcome();
    marksDirty = true;   // the skin may have just come on: mark what is already there
    bracketsDirty = true;
    placePopups();
    schedule();
    try {
      localStorage.setItem(MIRROR_KEY, JSON.stringify(settings));
    } catch (_) { /* storage blocked: first paint just uses defaults */ }
  }

  function save(patch) {
    apply({ ...settings, ...patch });
    try {
      chrome.storage.sync.set(patch);
    } catch (_) { /* extension reloaded; the class change still applies here */ }
  }

  // ---------------------------------------------------------------------------
  // Nav collapse toggle (selectors.js: nav.toggle)
  // ---------------------------------------------------------------------------
  const NAV_SELECTOR = '[class*="_bottomBarWide"]';
  let navToggle = null;

  function updateNavToggle() {
    if (navToggle) labelCollapse(navToggle, settings.navCollapsed, 'Show navigation bar', 'Hide navigation bar');
  }

  function syncNavToggle() {
    if (!document.body) return;
    if (!navToggle) {
      navToggle = iconButton('sc-nav-toggle', chevron('M6 1 1.5 6 6 11', 8, 12), () => save({ navCollapsed: !settings.navCollapsed }));
      navToggle.hidden = true;
      updateNavToggle();
    }
    // Lives outside Songsterr's #root so the app's renderer never touches it.
    if (navToggle.parentNode !== document.body) document.body.append(navToggle);
    const nav = document.querySelector(NAV_SELECTOR);
    const navShown = settings.navLayout === 'fusion' && !!nav &&
      nav.getAttribute('data-ready') !== 'false' &&
      getComputedStyle(nav).display !== 'none';
    // Only offer the toggle while the nav bar itself can be shown.
    navToggle.toggleAttribute('hidden', !navShown);
  }

  // ---------------------------------------------------------------------------
  // Player pane minimise toggle (selectors.js: toolbar.minimize)
  // A third collapse level on top of Songsterr's own expand/collapse: the
  // button rows slide away and only the favourite / display-mode / editor
  // strip stays, docked in the corner. The toggle lives at the end of that
  // strip. CSS only hides the pane while this toggle is in the page, so if a
  // Songsterr update removes the strip, the pane can never get stuck hidden.
  // ---------------------------------------------------------------------------
  const TOP_STRIP = '[data-controls-top-panel] > [class*="_controlsTopPanel"]';
  let paneToggle = null;

  function buildPaneToggle() {
    const btn = iconButton('sc-pane-toggle', chevron('M1 1.5 6 6.5 11 1.5', 12, 8), (event) => {
      event.stopPropagation();
      save({ paneMinimized: !settings.paneMinimized });
    });
    btn.setAttribute('aria-controls', 'controls');
    return btn;
  }

  function updatePaneToggle() {
    if (paneToggle) labelCollapse(paneToggle, settings.paneMinimized, 'Show player controls', 'Minimise player controls');
  }

  function syncPaneToggle() {
    const strip = document.querySelector(TOP_STRIP);
    if (!strip || !settings.enabled || settings.layout !== 'fusion') {
      paneToggle?.remove();
      refreshClasses();
      return;
    }
    if (!paneToggle) {
      paneToggle = buildPaneToggle();
      updatePaneToggle();
    }
    if (paneToggle.parentNode !== strip || strip.lastChild !== paneToggle) strip.append(paneToggle);
    refreshClasses();
  }

  // ---------------------------------------------------------------------------
  // Video panel collapse toggle (selectors.js: video.toggle)
  // Classic and Legacy float Songsterr's synced-video / audio-mix panel over
  // the page (classic.video, minimal.video), where it can cover the tab. This
  // tab slides it away and back (Classic: on its top edge, down behind the
  // player bar; Legacy: on its left edge, off to the right); the video keeps
  // playing. The panel's height is published as --sc-video-h for the Classic
  // tab. The tab lives beside #controls (see syncVideoToggle). CSS shows it
  // while the panel is open and only hides the panel while it is in the page
  // (base.css video.toggle), so the two change together and the panel can
  // never get stuck hidden.
  // ---------------------------------------------------------------------------
  // The wrapper in #controls holding an open synced-video / audio-mix panel:
  // a child of #controls other than the handle and the controls card, with a
  // _panel child that isn't _panelHidden. Marked data-sc-video-wrap for CSS
  // (no :has(): see "Marks" below) and published as html.sc-video-open.
  let videoToggle = null;
  let videoWrap = null;

  function findVideoPanel() {
    const controls = document.getElementById('controls');
    if (!controls) return null;
    for (const child of controls.children) {
      if (child.tagName !== 'DIV' || child.id === 'controls-panel-handle' || hasStem(child, '_controlsCard')) continue;
      for (const inner of child.children) {
        if (hasStem(inner, '_panel') && !hasStem(inner, '_panelHidden')) return child;
      }
    }
    return null;
  }

  function syncVideoMarks(panel) {
    const wasOpen = !!videoWrap;
    if (videoWrap && videoWrap !== panel) videoWrap.removeAttribute('data-sc-video-wrap');
    videoWrap = panel;
    if (panel) setAttr(panel, 'data-sc-video-wrap', '');
    if (wasOpen !== !!panel) refreshClasses();
  }

  function updateVideoToggle() {
    if (videoToggle) labelCollapse(videoToggle, settings.videoCollapsed, 'Show video panel', 'Hide video panel');
  }

  function syncVideoToggle() {
    if (!document.body) return;
    if (!videoToggle) {
      videoToggle = iconButton('sc-video-toggle', chevron('M2 1 6.5 6 2 11', 8, 12), () => save({ videoCollapsed: !settings.videoCollapsed }));
      updateVideoToggle();
    }
    // Beside #controls, in Songsterr's #apptab stacking context: from <body>
    // its z-index beat the whole of #apptab, Settings and every other popup
    // included, so the tab floated over them. In here it sits above the bar
    // and below the popups layer (base.css). <body> only while there's no
    // #controls (CSS hides the tab then anyway).
    const controls = document.getElementById('controls');
    const host = (controls && controls.parentElement) || document.body;
    if (videoToggle.parentNode !== host) host.append(videoToggle);
    const panel = settings.enabled && settings.layout !== 'fusion' ? findVideoPanel() : null;
    syncVideoMarks(panel);
    // "Report a problem" opens over the panel, from inside it: no tab then
    // (it sat on the window's title). Never while collapsed: the tab is the
    // only way to get the panel back.
    videoToggle.toggleAttribute('data-sc-covered', !settings.videoCollapsed && !!panel && !!panel.querySelector('[role="dialog"]'));
    // Classic puts the tab on the panel's top edge, so CSS needs its height.
    // Measure the panel itself: the wrapper around it has extra room for the
    // shadow. Not affected while slid away (translate doesn't change layout).
    const inner = panel && panel.querySelector(':scope > [class*="_panel"]');
    const height = inner ? `${Math.ceil(inner.getBoundingClientRect().height)}px` : '';
    setVar(root, '--sc-video-h', height);
  }

  // ---------------------------------------------------------------------------
  // Immerse mode button (selectors.js: immerse.toggle)
  // Top left of the tab page while the popup's Immerse mode is on (base.css
  // immerse.toggle). Pressed: zoomed in. Beside #controls, like the video tab,
  // so popups open over it. Not in the editor, where Immerse mode steps aside.
  // ---------------------------------------------------------------------------
  let immerseToggle = null;

  function buildImmerseToggle() {
    // A viewfinder closing in on a fret number on its strings (thinner).
    const icon = chevron('M1 5.5V1H5.5M14.5 1H19V5.5M19 14.5V19H14.5M5.5 19H1V14.5M8 6H12V14H8M8.8 10H12', 20, 20);
    draw(icon, 'path', { d: 'M4 6H6.4M13.6 6H16M4 10H6.4M13.6 10H16M4 14H6.4M13.6 14H16', 'stroke-width': '1.3' });
    const btn = iconButton('sc-immerse-toggle', icon, (event) => {
      save({ immerseView: !settings.immerseView, ...(settings.immerseHint && { immerseHint: false }) });
      // (don't wait for page-immerse.js's next idle check)
      document.dispatchEvent(new Event('sc-classic:immerse'));
      // After a mouse click, leave the space bar to Songsterr's play / pause.
      if (event.detail) btn.blur();
    });
    return btn;
  }

  function updateImmerseToggle() {
    if (!immerseToggle) return;
    const label = settings.immerseView ? 'Exit Immerse mode' : 'Immerse mode';
    setAttr(immerseToggle, 'aria-pressed', String(settings.immerseView));
    setAttr(immerseToggle, 'aria-label', 'Immerse mode');
    setAttr(immerseToggle, 'title', label);
    if (!settings.enabled || !settings.immerse || !settings.immerseView) leaveFullView();
    syncImmerseHint();
  }

  // Turning Immerse mode on (popup or welcome card) only puts its button on
  // the page, with these words beside it. They start once the welcome card is
  // gone, and end at a press or after a while.
  const HINT_MS = 8000;
  const HINT_FADE_MS = 300;
  let immerseHint = null;
  let hintTimer = 0;

  function syncImmerseHint() {
    const show = settings.enabled && settings.immerse && settings.immerseHint &&
      !!immerseToggle && immerseToggle.isConnected && !document.hidden && !welcomePending;
    if (show === !!hintTimer) {
      if (show && !immerseHint.isConnected) immerseToggle.after(immerseHint);
      return;
    }
    if (show) {
      if (!immerseHint) {
        immerseHint = document.createElement('div');
        immerseHint.id = 'sc-immerse-hint';
        immerseHint.setAttribute('role', 'status');
        immerseHint.textContent = 'Press to enter Immerse mode. Press again to exit.';
      }
      immerseHint.classList.remove('sc-hint-leaving');
      immerseToggle.after(immerseHint);
      immerseToggle.setAttribute('data-sc-hint', '');
      hintTimer = setTimeout(() => save({ immerseHint: false }), HINT_MS);
      return;
    }
    clearTimeout(hintTimer);
    hintTimer = 0;
    immerseToggle.removeAttribute('data-sc-hint');
    immerseHint.classList.add('sc-hint-leaving');
    setTimeout(() => { if (!hintTimer) immerseHint.remove(); }, HINT_FADE_MS);
  }

  function syncImmerseToggle() {
    const tab = settings.enabled && settings.immerse ? document.querySelector('#apptab #tablature') : null;
    const controls = document.getElementById('controls');
    const host = tab && tab.getAttribute('data-editor') !== 'on' && controls ? controls.parentElement : null;
    if (!host) {
      immerseToggle?.remove();
      fullToggle?.remove();
      leaveFullView();
      syncImmerseHint();
      return;
    }
    if (!immerseToggle) {
      immerseToggle = buildImmerseToggle();
      updateImmerseToggle();
    }
    if (immerseToggle.parentNode !== host) host.append(immerseToggle);
    if (document.fullscreenEnabled) {
      if (!fullToggle) fullToggle = buildFullToggle();
      if (fullToggle.parentNode !== host) immerseToggle.after(fullToggle);
    }
    syncImmerseHint();
  }

  // ---------------------------------------------------------------------------
  // Immerse mode's fullscreen button (selectors.js: immerse.full)
  // Beside the button above while zoomed in. The browser goes fullscreen and
  // only the tab is left (base.css immerse.full). Moving the mouse, tapping or
  // a key brings the player back over it, until AWAKE_MS without movement.
  // Esc is the browser's own way out. Not stored: browsers only go fullscreen
  // on a click, so a page can't start that way.
  // ---------------------------------------------------------------------------
  const AWAKE_MS = 2000;
  const TAP_MS = 400;       // a tap's click comes within this of the finger going up
  // Not while one of these is open, or in the middle of typing.
  const IN_USE = '[class*="_popupsLayer"] > *, #default-mixer, main[id^="panel-"], [role="dialog"]:not([class*="_bottomBarWide"] *, [class*="_bottomBarNarrow"] *)';
  const TYPING = 'input:not([type="range"], [type="checkbox"], [type="radio"], [type="button"]), textarea, select, [contenteditable="true"]';
  let fullToggle = null;
  let fullView = false;     // fullscreen, by our button
  let awakeTimer = 0;       // running: the player is showing
  let pointerAt = '';
  let swallowTap = false;
  let tapTimer = 0;

  function buildFullToggle() {
    const btn = iconButton('sc-immerse-full', chevron('', 20, 20), (event) => {   // (labelFullToggle draws the arrows)
      if (event.detail) btn.blur();
      if (fullView) leaveFullView();
      else root.requestFullscreen().then(() => setFullView(true), () => {});
    });
    labelFullToggle(btn);
    return btn;
  }

  function labelFullToggle(btn) {
    setAttr(btn, 'aria-label', fullView ? 'Exit fullscreen' : 'Fullscreen: only the tab');
    setAttr(btn, 'title', fullView ? 'Exit fullscreen (Esc)' : 'Fullscreen: only the tab');
    btn.firstElementChild.firstElementChild.setAttribute('d', fullView
      ? 'M18 8H12V2M12 8 18 2M2 12H8V18M8 12 2 18' : 'M12 2H18V8M18 2 12 8M8 18H2V12M2 18 8 12');
  }

  function setFullView(on) {
    on = on && document.fullscreenElement === root;
    if (on === fullView) return;
    fullView = on;
    swallowTap = false;
    labelFullToggle(fullToggle);
    refreshClasses();
    if (on) wakeFullView();
    else sleepFullView();
  }

  function leaveFullView() {
    if (fullView && document.fullscreenElement === root) document.exitFullscreen().catch(() => {});
  }

  // (the video's own page keeps the mouse's movements over it to itself)
  function fullViewInUse() {
    return !!document.querySelector('#controls iframe:hover') || (document.activeElement && document.activeElement.matches(TYPING)) ||
      [...document.querySelectorAll(IN_USE)].some((el) => el.checkVisibility({ visibilityProperty: true }));
  }

  function wakeFullView() {
    if (!awakeTimer) root.setAttribute('data-sc-awake', '');
    clearTimeout(awakeTimer);
    awakeTimer = setTimeout(() => (fullViewInUse() ? wakeFullView() : sleepFullView()), AWAKE_MS);
  }

  function sleepFullView() {
    clearTimeout(awakeTimer);
    awakeTimer = 0;
    root.removeAttribute('data-sc-awake');
  }

  document.addEventListener('fullscreenchange', () => {
    if (document.fullscreenElement !== root) setFullView(false);
  });
  window.addEventListener('pointermove', (event) => {
    if (!fullView) return;
    // (browsers also report a still mouse when the page moves under it)
    const at = `${event.screenX},${event.screenY}`;
    if (at !== pointerAt) wakeFullView();
    pointerAt = at;
  }, { capture: true, passive: true });
  window.addEventListener('keydown', (event) => {
    if (fullView && !['Escape', 'Shift', 'Control', 'Alt', 'Meta'].includes(event.key)) wakeFullView();
  }, { capture: true, passive: true });
  // The tap that brings the player back does nothing else: it would move
  // playback to the note under the finger.
  window.addEventListener('pointerdown', (event) => {
    if (!fullView) return;
    clearTimeout(tapTimer);
    swallowTap = event.pointerType !== 'mouse' && !awakeTimer;
    wakeFullView();
  }, { capture: true, passive: true });
  for (const type of ['pointerdown', 'pointerup', 'pointercancel', 'touchstart', 'touchend', 'mousedown', 'mouseup', 'click', 'dblclick', 'contextmenu']) {
    window.addEventListener(type, (event) => {
      if (!fullView || !swallowTap || !event.isTrusted) return;
      event.stopImmediatePropagation();
      if (type === 'pointerup' || type === 'pointercancel') {
        clearTimeout(tapTimer);
        tapTimer = setTimeout(() => { swallowTap = false; }, TAP_MS);
      }
    }, { capture: true, passive: true });
  }

  // ---------------------------------------------------------------------------
  // Legacy popups beside the sidebar and the button column
  // (minimal-menu.css minimalMenu.popups, minimal.css minimal.mixer)
  // Help, Inbox and Account (left sidebar) and the track list, transpose and
  // settings windows (right column) open level with their button: each
  // popup's top is published as --sc-pop-<button id> on <html>, pushed up
  // just enough that the popup stays on screen. Runs in the next animation
  // frame after a DOM change (placePopups: before the new popup is painted,
  // and once per frame however many changes came in), not from the 250ms
  // upkeep, so a popup never shows in the wrong place first.
  // The column's other popups (speed, loop, print ...) are aligned in CSS
  // (minimal.anchoredPopups), from Songsterr's own --anchor-bottom. The few
  // with no anchor of their own (Plus speed and pitch panels, concert pitch,
  // download) are levelled with the button they were opened from, like
  // Classic centres them (placeLegacyLevelled, below).
  // ---------------------------------------------------------------------------
  const LEGACY_POPUPS = [
    // [popup selector, button id, which setting must be "minimal"]
    ['#help-menu:not([class*="_detached"])', 'menu-help', 'navLayout'],
    ['#inbox-popup', 'menu-inbox', 'navLayout'],
    ['#profile-popup-desktop', 'menu-account', 'navLayout'],
    ['#default-mixer', 'control-mixer', 'layout'],
    ['[class*="_transposeNotation"]', 'control-transpose', 'layout'],
    ['#settings-popup', 'control-settings', 'layout'],
    ['#metronome-popup', 'c-metronome', 'layout']
  ];
  const POPUP_MARGIN = 8;   // px kept free at the window's edges

  function insetPx(name) {
    return parseFloat(getComputedStyle(root).getPropertyValue(name)) || 0;
  }

  /** The popup's top when level with its button, pushed up to stay on screen. */
  function levelTop(popup, button, highest) {
    const lowest = window.innerHeight - insetPx('--sc-bottom-inset') - POPUP_MARGIN - popup.offsetHeight;
    return `${Math.round(clamp(button.getBoundingClientRect().top, highest, lowest))}px`;
  }

  function placeLegacyPopups() {
    if (!settings.enabled) return;
    for (const [selector, buttonId, key] of LEGACY_POPUPS) {
      if (settings[key] !== 'minimal') continue;
      const popup = document.querySelector(selector);
      const button = popup && document.getElementById(buttonId);
      if (!button) continue;
      // The sidebar spans the window (minus the Classic player bar); the
      // column starts below the Classic menu bar.
      const highest = key === 'layout' ? insetPx('--sc-top-inset') : POPUP_MARGIN;
      setVar(root, `--sc-pop-${buttonId}`, levelTop(popup, button, highest));
    }
  }

  // ---------------------------------------------------------------------------
  // Classic popups over their button (classic.css, classic.popups)
  // Songsterr opens a toolbar button's popup (speed, download, transpose,
  // settings, Plus upsells ...) at the pane's right edge, which in the
  // full-width bar is far from the button, and some (the Plus panels:
  // speed, download ...) reach the screen's bottom edge, over the bar. Every
  // popup is marked data-sc-pop (CSS stands it on the bar), and one that
  // appears within a moment of a click on a bar button is also marked
  // data-sc-anchored and given --sc-pop-x (inline, on that element): centred
  // over the button, kept inside the window. Like the Legacy popups this runs
  // from placePopups, before the popup is painted. Popups opened with a
  // keyboard shortcut keep Songsterr's own placement. An anchored popup
  // remembers its button and is centred again on every pass, so it follows
  // when the window is resized or the bar re-flows while it is open.
  // The Metronome window opens from the "..." tab (#metronome-settings),
  // which classic.metronomeSettings centres over the metronome button.
  // ---------------------------------------------------------------------------
  const ANCHOR_WINDOW_MS = 1500;
  let lastControl = null;
  let lastControlAt = 0;
  const anchors = new WeakMap();   // popup element -> id of the button it opened from

  document.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target : null;
    const button = target && target.closest('#controls :is([id^="control-"]:not([class*="_actions"] > *), #metronome-settings)');
    if (button) {
      lastControl = button;
      lastControlAt = Date.now();
    }
  }, true);

  /** The toolbar button clicked a moment ago, as an id, or ''. */
  function clickedButtonId() {
    const recent = lastControl && lastControl.isConnected && Date.now() - lastControlAt < ANCHOR_WINDOW_MS;
    return recent ? lastControl.id : '';
  }

  /** Songsterr's toolbar popups: in the popups layer, or one wrapper deeper. */
  function toolbarPopups() {
    const layer = document.querySelector(':is(#tab-controls, #chord-controls) [class*="_popupsLayer"]');
    return layer ? layer.querySelectorAll(':scope > *, :scope > * > *') : [];
  }

  /** Visible, pinned to the window, and not a full-screen overlay. */
  function isFloating(el) {
    if (getComputedStyle(el).position !== 'fixed') return false;
    const width = el.offsetWidth;
    return width > 0 && width <= window.innerWidth * 0.9;
  }

  /** The button this popup was opened from, if known and still there. */
  function anchorOf(el) {
    const id = anchors.get(el);
    return id ? document.getElementById(id) : null;
  }

  function placeClassicPopups() {
    if (!settings.enabled || settings.layout !== 'classic') return;
    const clickedId = clickedButtonId();
    for (const el of toolbarPopups()) {
      if (el.id === 'default-mixer') continue;   // mixer: classic.mixer
      if (!el.hasAttribute('data-sc-pop')) {
        if (!isFloating(el)) continue;
        el.setAttribute('data-sc-pop', '');   // sits on the bar (classic.popups)
        if (!clickedId) continue;
        anchors.set(el, clickedId);
        el.setAttribute('data-sc-anchored', '');
      }
      const button = anchorOf(el);
      if (button) anchorOver(el, button);
    }
  }

  // ---------------------------------------------------------------------------
  // Legacy popups level with their button (minimal.css, minimal.levelled)
  // Songsterr pins a few toolbar popups to the bottom edge with no anchor
  // (the Plus speed and pitch shift panels, concert pitch, download), so in
  // the column they opened at the bottom, far from a button near the top.
  // Same scheme as Classic: one that appears within a moment of a click on a
  // column button is marked data-sc-level and given --sc-pop-y (its top,
  // level with the button, pushed up just enough to stay on screen). Popups
  // placed elsewhere are skipped: Songsterr's anchored wrappers
  // (minimal.anchoredPopups) and the ones in LEGACY_POPUPS.
  // ---------------------------------------------------------------------------
  const LEGACY_PLACED = '[class*="_root"], #default-mixer, #settings-popup, #metronome-popup, [class*="_transposeNotation"]';

  function placeLegacyLevelled() {
    if (!settings.enabled || settings.layout !== 'minimal') return;
    const clickedId = clickedButtonId();
    for (const el of toolbarPopups()) {
      if (!el.hasAttribute('data-sc-level')) {
        if (!clickedId || el.closest(LEGACY_PLACED) || !isFloating(el)) continue;
        anchors.set(el, clickedId);
        el.setAttribute('data-sc-level', '');
      }
      const button = anchorOf(el);
      if (button) setVar(el, '--sc-pop-y', levelTop(el, button, insetPx('--sc-top-inset')));
    }
  }

  /** Centred over its button, kept inside the window. */
  function anchorOver(el, button) {
    const width = el.offsetWidth;
    if (!width) return;
    const b = button.getBoundingClientRect();
    const x = clamp(b.left + b.width / 2 - width / 2, POPUP_MARGIN, window.innerWidth - width - POPUP_MARGIN);
    setVar(el, '--sc-pop-x', `${Math.round(x)}px`);
  }

  // ---------------------------------------------------------------------------
  // Marks: data-sc-* attributes standing in for :has() selectors
  // A :has() whose anchor is an ancestor of something that changes often (the
  // lazily loaded lines, tooltips ...) makes Chrome re-style that whole
  // subtree on every such change when the rule has anything but a class or
  // an id after the :has(): measured at ~3.3s vs ~0.9s of style work per
  // scrolling session on a 4x slowed CPU, with the page's own classes being
  // [class*="_x"] fragments. So CSS keys on these marks instead, set here
  // before paint (placePopups). Never use a :has() followed by a combinator
  // and an attribute / tag selector in the stylesheets. One with a plain class
  // or id as the subject (X:has(> .y)) is cheap.
  // Light marks run every pass (a few children); the heavy ones scan the
  // document and only run after a node was added or removed, or a segment
  // item's class changed (marksDirty, set by the observer).
  // ---------------------------------------------------------------------------
  const NAV_NAMES = { mytabs: 'favorites', signin: 'account' };   // the others are marked with their own name
  let marksDirty = true;

  function syncNavMarks() {
    const list = document.getElementById('tablist');
    if (!list) return;
    for (const group of list.children) {
      if (group.tagName !== 'DIV') continue;
      for (const item of group.children) {
        const link = item.querySelector('a[id^="menu-"]');
        const id = link ? link.id.slice('menu-'.length) : '';
        if (id) setAttr(item, 'data-sc-nav', NAV_NAMES[id] || id);
        else item.removeAttribute('data-sc-nav');
      }
    }
    list.toggleAttribute('data-sc-inbox', !!document.getElementById('menu-inbox'));
  }

  // Play button joined with the source toggle / source menu.
  function syncPlayMarks() {
    const item = document.getElementById('item-play-button');
    if (!item) return;
    item.toggleAttribute('data-sc-source', !!item.querySelector('#control-source, [class*="_sourceWrapper"]'));
  }

  // Set `attr` on exactly `wanted` (a Set of elements), clearing it elsewhere.
  function markOnly(attr, wanted) {
    for (const el of document.querySelectorAll(`[${attr}]`)) {
      if (!wanted.has(el)) el.removeAttribute(attr);
    }
    for (const el of wanted) setAttr(el, attr, '');
  }

  function syncHeavyMarks() {
    const profileHead = new Set();
    const profile = new Set();
    for (const info of document.querySelectorAll('[class*="_profileInfo"]')) {
      const head = info.parentElement;
      if (!head || !hasStem(head, '_header')) continue;
      profileHead.add(head);
      if (head.parentElement) profile.add(head.parentElement);
    }
    markOnly('data-sc-profile-head', profileHead);
    markOnly('data-sc-profile', profile);

    const groups = new Set();
    const dividers = new Set();
    for (const item of document.querySelectorAll('[class*="_groupItemActive"]')) {
      const group = item.parentElement;
      if (!group || !hasStem(group, '_group') || !item.closest('main[id^="panel-"], [role="dialog"]')) continue;
      groups.add(group);
      const before = item.previousElementSibling;
      if (before && hasStem(before, '_divider')) dividers.add(before);
    }
    markOnly('data-sc-group-active', groups);
    markOnly('data-sc-div-active', dividers);

    const fretboards = new Set();
    for (const slot of document.querySelectorAll('[class*="_settingsSlot"]')) {
      const panel = slot.parentElement && slot.parentElement.closest('[class*="_panel"]');
      if (panel) fretboards.add(panel);
    }
    markOnly('data-sc-fretboard', fretboards);
  }

  function syncMarks() {
    if (!settings.enabled) return;
    syncNavMarks();
    syncPlayMarks();
    if (marksDirty) {
      marksDirty = false;
      syncHeavyMarks();
    }
  }

  // These read layout, so DOM changes (constant during playback)
  // are coalesced to one pass per frame. Animation frames run before paint.
  // The video panel's height is published here too, so the Classic tab sits
  // on a newly opened panel's edge in its first frame, not 250ms later.
  let placeFrame = 0;
  function placePopups() {
    if (placeFrame) return;
    placeFrame = requestAnimationFrame(() => {
      placeFrame = 0;
      syncMarks();
      placeLegacyPopups();
      placeLegacyLevelled();
      placeClassicPopups();
      syncVideoToggle();
      syncTuningFilter();
      syncBrackets();
    });
  }

  // ---------------------------------------------------------------------------
  // Song lists (selectors.js: panels.songNames): anything in brackets, e.g.
  // "(Revised)", "[Live]" or "(feat. ...)", is painted in the muted text color
  // (menus.css ::highlight(sc-brackets)). Like the tuning filter's matches it
  // leaves Songsterr's text nodes alone.
  // ---------------------------------------------------------------------------
  const SONG_NAMES = 'main[id^="panel-"] :is([data-field="name"], [data-field="artist"], [class*="_selectionName"] span)';
  const BRACKETS = { ')': '(', ']': '[', '\uff09': '\uff08', '\u3011': '\u3010' };   // and the Japanese pairs
  let bracketsDirty = true;   // set by the observer

  // [from, to] of every bracketed part; brackets inside brackets belong to the
  // outer pair, and one without its partner doesn't count.
  function bracketParts(text) {
    const parts = [];
    const open = [];   // where the brackets not closed yet are
    for (let i = 0; i < text.length; i++) {
      if (Object.values(BRACKETS).includes(text[i])) open.push(i);
      const from = BRACKETS[text[i]] ? open.findLastIndex((at) => text[at] === BRACKETS[text[i]]) : -1;
      if (from === -1) continue;
      const [start] = open.splice(from);
      while (parts.length && parts[parts.length - 1][0] > start) parts.pop();
      parts.push([start, i + 1]);
    }
    return parts;
  }

  function syncBrackets() {
    if (!bracketsDirty || !settings.enabled || typeof Highlight !== 'function') return;
    bracketsDirty = false;
    const ranges = [];
    for (const el of document.querySelectorAll(SONG_NAMES)) {
      for (const node of el.childNodes) {
        if (node.nodeType !== Node.TEXT_NODE) continue;
        for (const [from, to] of bracketParts(node.data)) {
          const range = document.createRange();
          range.setStart(node, from);
          range.setEnd(node, to);
          ranges.push(range);
        }
      }
    }
    if (ranges.length) CSS.highlights.set('sc-brackets', new Highlight(...ranges));
    else CSS.highlights.delete('sc-brackets');
  }

  // ---------------------------------------------------------------------------
  // Tuning filter (selectors.js: panels.tunings): a text field on top of
  // Songsterr's tuning list that narrows it down while typing.
  // Songsterr's rows are never rebuilt: rows that don't match get
  // data-sc-hidden, and the matched letters are painted with the CSS Custom
  // Highlight API (menus.css ::highlight(sc-tuning)), which leaves the text
  // nodes alone. The field goes in with the list, before its first paint.
  // ---------------------------------------------------------------------------
  const TUNING_LIST = 'filterByTuningSelect-suggestions';
  let tuningBox = null;
  let tuningNone = null;
  let tuningActive = null;   // row the arrow keys are on
  let tuningSeen = '';       // query + list contents of the last pass

  const TUNING_SIGNS = { '\u266f': '#', '\u266d': 'b', '(': '|' };

  // Letters, digits and # only, so "dadgbe" finds "D A D G B E". A bracket
  // stays as a wall: the name's last letter must not join up with the notes.
  // at[i] = where character i sits in the text.
  function foldTuning(text) {
    let out = '';
    const at = [];
    const starts = new Set();   // positions in `out` that begin a word
    let inWord = false;
    for (let i = 0; i < text.length; i++) {
      const c = TUNING_SIGNS[text[i]] || text[i].toLowerCase()[0];
      const letter = /[\p{L}\p{N}#]/u.test(c);
      if (letter && !inWord) starts.add(out.length);
      inWord = letter;
      if (!letter && c !== '|') continue;
      out += c;
      at.push(i);
    }
    return { out, at, starts };
  }

  // Where `needle` occurs in a folded row, as [from, to] in the row's text.
  function tuningHits(row, needle, wordStart, nameOnly) {
    const hits = [];
    if (!needle) return hits;
    const wall = nameOnly ? row.out.indexOf('|') : -1;
    for (let i = row.out.indexOf(needle); i !== -1; i = row.out.indexOf(needle, i + 1)) {
      if (wall !== -1 && i > wall) break;
      if (!wordStart || row.starts.has(i)) hits.push([row.at[i], row.at[i + needle.length - 1] + 1]);
    }
    return hits;
  }

  // One list of [from, to] per text. The first way of matching that finds
  // anything wins: a word of the name ("c" = the C tunings, not every tuning
  // with a C string), a word or note anywhere, any letters, then every typed
  // word on its own, name first ("standard d"). Songsterr names tunings with
  // sharps, so where the typed letters find nothing, flats are looked up as
  // sharps ("drop db" = Drop C#). Not both at once: the "gb" in "dadgb" is
  // two notes.
  function matchTunings(texts, query) {
    const rows = texts.map(foldTuning);
    const typed = foldTuning(query).out;
    const sharps = { db: 'c#', eb: 'd#', gb: 'f#', ab: 'g#', bb: 'a#' };
    const toSharp = (text) => text.replace(/[degab]b/g, (flat) => sharps[flat]);
    const find = (needle, ...how) => {
      const hits = rows.map((row) => tuningHits(row, needle, ...how));
      const sharp = toSharp(needle);
      if (sharp === needle || hits.some((row) => row.length)) return hits;
      return rows.map((row) => tuningHits(row, sharp, ...how));
    };
    const words = query.split(/\s+/).map((word) => foldTuning(word).out).filter(Boolean);
    const apart = (nameOnly) => {
      const each = words.map((word) => find(word, true, nameOnly));
      return rows.map((row, i) => (each.every((hits) => hits[i].length) ? each.flatMap((hits) => hits[i]) : []));
    };
    const ways = [
      () => find(typed, true, true),
      () => find(typed, true, false),
      () => find(typed, false, false),
      () => apart(true),
      () => apart(false),
    ];
    let found = [];
    for (const way of ways) {
      found = way();
      if (found.some((hits) => hits.length)) break;
    }
    return found;
  }

  function setTuningActive(row) {
    if (tuningActive && tuningActive !== row) tuningActive.removeAttribute('data-sc-active');
    tuningActive = row || null;
    const input = tuningBox.firstElementChild;
    if (!row) return input.removeAttribute('aria-activedescendant');
    row.setAttribute('data-sc-active', '');
    input.setAttribute('aria-activedescendant', row.id);
    row.scrollIntoView({ block: 'nearest' });
  }

  // The field goes away with the list: focus returns to Songsterr's button.
  const focusTuningButton = () => document.getElementById('filterByTuningSelect-button')?.focus({ preventScroll: true });

  function onTuningKey(event) {
    // Escape stays Songsterr's (it closes the list), and so does Tab while no
    // row is marked. Every other key is for the field: Songsterr would jump to
    // a row by its first letter, and its Tab picks the row it has marked.
    if (!event.isComposing && (event.key === 'Escape' || event.key === 'Tab')) {
      const row = event.key === 'Tab' && tuningActive?.isConnected ? tuningActive : null;
      focusTuningButton();   // (Tab then moves on from there)
      if (!row) return;
      event.stopPropagation();
      row.click();
      return;
    }
    event.stopPropagation();
    const list = document.getElementById(TUNING_LIST);
    if (event.isComposing || !list) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const rows = [...list.querySelectorAll('[role="option"]:not([data-sc-hidden])')];
      const from = rows.indexOf(tuningActive || list.querySelector('[role="option"][aria-selected="true"]'));
      const to = from + (event.key === 'ArrowDown' ? 1 : -1);
      setTuningActive(rows[clamp(to, 0, rows.length - 1)]);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (!tuningActive || !tuningActive.isConnected) return;
      tuningActive.click();
      focusTuningButton();
    }
  }

  // A clicked row closes the list too, unless it was one of its own buttons.
  function onTuningClick(event) {
    const list = event.currentTarget;
    setTimeout(() => {
      if (!list.isConnected && document.activeElement === document.body) focusTuningButton();
    });
  }

  function buildTuningFilter() {
    tuningBox = document.createElement('div');
    tuningBox.id = 'sc-tuning-filter';
    const input = document.createElement('input');
    input.type = 'text';
    input.placeholder = 'Find a tuning';
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.setAttribute('role', 'combobox');
    input.setAttribute('aria-label', 'Find a tuning');
    input.setAttribute('aria-expanded', 'true');
    input.setAttribute('aria-controls', TUNING_LIST);
    input.addEventListener('keydown', onTuningKey);
    input.addEventListener('input', syncTuningFilter);
    tuningBox.append(input);
    tuningNone = document.createElement('div');
    tuningNone.id = 'sc-tuning-none';
    tuningNone.setAttribute('role', 'status');
  }

  function closeTuningFilter(list) {
    tuningBox.remove();
    tuningNone.remove();
    if (list) for (const row of list.children) row.removeAttribute('data-sc-hidden');
    setTuningActive(null);
    tuningBox = tuningNone = null;
    tuningSeen = '';
    if (typeof Highlight === 'function') CSS.highlights.delete('sc-tuning');
  }

  /** Hides the rows that don't match and paints the matched letters.
   *  Returns the first matching row. */
  function filterTunings(list, query) {
    const rows = [...list.children];
    // The first row ("Create custom tuning") always stays; it is no tuning.
    const tunings = rows.filter((row) => row.matches('[role="option"]') && !row.querySelector('[class*="_itemAdd"]'));
    const texts = tunings.map((row) => document.createTreeWalker(row, NodeFilter.SHOW_TEXT).nextNode());
    const found = query ? matchTunings(texts.map((text) => text?.data || ''), query) : [];
    const ranges = [];
    let first = null;
    tunings.forEach((row, i) => {
      const hits = found[i] || [];
      row.toggleAttribute('data-sc-hidden', !!query && !hits.length);
      if (hits.length) first = first || row;
      for (const [from, to] of hits) {
        const range = document.createRange();
        range.setStart(texts[i], from);
        range.setEnd(texts[i], to);
        ranges.push(range);
      }
    });
    // A heading goes when nothing under it is left.
    const left = tunings.filter((row) => !row.hasAttribute('data-sc-hidden'));
    rows.forEach((row, i) => {
      if (row.matches('[role="separator"]')) row.toggleAttribute('data-sc-hidden', !rows.slice(i + 1).some((other) => left.includes(other)));
    });
    tuningNone.textContent = query && !first ? 'No tunings found' : '';
    if (typeof Highlight === 'function') CSS.highlights.set('sc-tuning', new Highlight(...ranges));
    return first;
  }

  function syncTuningFilter() {
    const list = document.getElementById(TUNING_LIST);
    if (!list || !settings.enabled) {
      if (tuningBox) closeTuningFilter(list);
      return;
    }
    if (!tuningBox) buildTuningFilter();
    const input = tuningBox.firstElementChild;
    if (tuningBox.nextElementSibling !== list) {
      // A list that was just opened starts unfiltered.
      input.value = '';
      tuningSeen = '';
      list.before(tuningBox);
      list.after(tuningNone);
      list.addEventListener('click', onTuningClick, true);   // (Songsterr stops it at the row)
      // (not on touch screens: the keyboard would cover the list)
      if (!matchMedia('(pointer: coarse)').matches) input.focus({ preventScroll: true });
    }

    const query = input.value.trim();
    const seen = `${query}\n${list.textContent}`;
    if (seen === tuningSeen) return;
    const typed = query !== tuningSeen.split('\n')[0];
    tuningSeen = seen;

    // Rows come and go as they're filtered: keep the width the full list had.
    const box = list.parentElement;
    if (query && !box.style.minWidth) box.style.minWidth = `${box.offsetWidth}px`;

    const first = filterTunings(list, query);
    if (typed) {
      if (query) list.scrollTop = 0;
      setTuningActive(first);
    }
  }

  // ---------------------------------------------------------------------------
  // Author (selectors.js: header.author). Data sources, no requests made:
  //   - <script id="state"> embedded in the first page load (meta.current.author)
  //   - "sc-classic:meta" events from page-meta.js, which reads the site's
  //     in-memory store during in-app navigation.
  // Rendered as our own <div id="sc-author"> appended to #header (after the
  // site's children, so Songsterr's renderer keeps its own nodes in order).
  // The name is a button that opens Songsterr's History list by pressing its
  // own button (profiles are reached from the names in that list).
  // Authors are kept per revision ("r<id>") and, for the current version of
  // a song, per song ("s<id>"). Keyed by song alone, opening an old revision
  // (or a diff) put its author on the current tab until Songsterr happened
  // to download the current version's details again.
  // ---------------------------------------------------------------------------
  const authors = new Map(); // "s<songId>" (current version) | "r<revisionId>" -> name
  let stateRead = false;
  let authorEl = null;

  function rememberAuthor({ songId, revisionId, latest }, author) {
    if (!author) return;
    const name = String(author.name || author.profileName || '').trim().slice(0, 80);
    if (!name) return;
    if (revisionId != null) authors.set(`r${revisionId}`, name);
    if (latest && songId != null) authors.set(`s${songId}`, name);
  }

  function readEmbeddedState() {
    if (stateRead) return;
    const el = document.getElementById('state');
    if (!el) return;
    // While the page is loading, the script may still be half written: try
    // again on the next pass instead of giving up.
    const loading = document.readyState === 'loading';
    try {
      const current = JSON.parse(el.textContent)?.meta?.current;
      stateRead = true;
      // The page was loaded for this URL: the current version unless the URL
      // names a revision.
      if (current) {
        const { songId, revisionId, author } = current;
        rememberAuthor({ songId, revisionId, latest: !pageFromUrl()?.revisionId }, author);
      }
    } catch (_) {
      if (!loading) stateRead = true;   /* malformed or changed format: no author shown */
    }
  }

  document.addEventListener('sc-classic:meta', (event) => {
    try {
      const data = JSON.parse(event.detail);
      rememberAuthor(data, data.author);
      schedule();
    } catch (_) { /* ignore */ }
  });

  function pageFromUrl() {
    // /a/wsa/metallica-enter-sandman-tab-s19, ...-s19t2, ...-sheet-s19,
    // ...-s84335t4/r93259 (a specific revision), ...-s27t0_1 (multitrack)
    const m = location.pathname.match(/-s(\d+)(?:t\d+(?:_\d+)*)?(?:\/r(\d+)(?:t\d+(?:_\d+)*)?)?(?:\/editor)?\/?$/);
    if (!m || /-chords-s\d+/.test(location.pathname)) return null;
    return { songId: m[1], revisionId: m[2] || null };
  }

  function openHistory() {
    const button = document.getElementById('control-revision');
    if (!button) return;
    // The button toggles: leave an open list open.
    const open = button.getAttribute('aria-pressed') === 'true' || document.getElementById('revisions-list');
    if (!open) button.click();
  }

  function buildAuthor() {
    const el = make('div');
    el.id = 'sc-author';
    const name = make('button');
    name.title = 'Show edit history';
    name.addEventListener('click', (event) => {
      event.stopPropagation();   /* not an outside click for the list */
      openHistory();
    });
    el.append('Last edited by ', name);
    return el;
  }

  function syncAuthor() {
    readEmbeddedState();
    const header = document.getElementById('header');
    const page = pageFromUrl();
    const author = page ? authors.get(page.revisionId ? `r${page.revisionId}` : `s${page.songId}`) : undefined;
    if (!header || !author || !settings.enabled || !settings.showAuthor) {
      authorEl?.remove();
      return;
    }
    if (!authorEl) authorEl = buildAuthor();
    const name = authorEl.lastChild;
    if (name.textContent !== author) name.textContent = author;
    // Prefer the header's empty, centred "info" slot under the title; fall back
    // to the end of #header if a future build drops it.
    const slot = header.querySelector(':scope > [class*="_wrap"] > [class*="_info"]') || header;
    if (authorEl.parentNode !== slot || slot.lastChild !== authorEl) slot.append(authorEl);
  }

  // ---------------------------------------------------------------------------
  // Classic layout (classic.css)
  // The track selector shows "<instrument>" over "<track name>", as the old
  // player did. Songsterr's mixer button only carries an icon, so the names
  // are read from the header's print-only line (#header _trackForPrint:
  // instrument, track name), falling back to the page title
  //   "<Song> Tab by <Artist> - <Track name> - <Instrument> | Songsterr ..."
  // (counted from the end, so a " - " in the song name does no harm), and
  // handed to CSS as data attributes on the button.
  // Setting attributes Songsterr's renderer doesn't own leaves its state alone.
  // The favourite / display-mode / editor strip sits over the right end of
  // the bar; its width is published as --sc-classic-strip-w so the button
  // row stops short of it.
  // ---------------------------------------------------------------------------
  // Compact levels for when the buttons don't fit on one row (classic.css,
  // classic.compact). The row's items never shrink, so overflow means the
  // last item's right edge passes the row's content edge (its right padding
  // is reserved for the favourite / display-mode / editor strip). scrollWidth
  // can't be used: overflow into that padding doesn't count. Hysteresis:
  // going back a level needs the row to have room for the width it needed at
  // that level, or fewer buttons (e.g. the editor was closed); otherwise it
  // would flip back and forth.
  const CLASSIC_LEVELS = [
    [],
    ['sc-classic-small'],
    ['sc-classic-small', 'sc-classic-tight'],
    ['sc-classic-small', 'sc-classic-tight', 'sc-classic-tighter']
  ];
  const ROW = '#controls [class*="_controlsCard"] > div';
  let classicLevel = 0;
  const levelNeed = [];   // levelNeed[n] = row width needed at level n (when it overflowed)
  const levelItems = [];  // levelItems[n] = item count at that time

  function resetClassicFit() {
    classicLevel = 0;
    levelNeed.length = 0;
    levelItems.length = 0;
  }

  function fitClassicRow(classic) {
    let level = classicLevel;
    const row = classic ? document.querySelector(ROW) : null;
    if (!row) {
      level = 0;
    } else {
      const items = row.childElementCount;
      const limit = row.getBoundingClientRect().right - parseFloat(getComputedStyle(row).paddingRight);
      const right = Math.max(...[...row.children].map((item) => item.getBoundingClientRect().right));
      const overflow = right > limit + 1;   // (1px: rounding)
      if (overflow && level < CLASSIC_LEVELS.length - 1) {
        levelNeed[level] = row.clientWidth + (right - limit);
        levelItems[level] = items;
        level += 1;
      } else if (!overflow && level > 0) {
        const prev = level - 1;
        if (items < levelItems[prev] || row.clientWidth >= levelNeed[prev]) level = prev;
      }
    }
    if (level === classicLevel) return;
    classicLevel = level;
    refreshClasses();
  }

  function trackFromHeader() {
    const parts = document.querySelectorAll('#header [class*="_trackForPrint"] > [class*="_trackForPrintPart"]');
    if (parts.length < 2) return null;
    const instrument = parts[0].textContent.trim();
    const track = parts[1].textContent.trim();
    return instrument ? { instrument, track } : null;
  }

  function trackFromTitle() {
    const parts = document.title.split(' | ')[0].split(' - ');
    if (parts.length < 3) return null;
    return { instrument: parts[parts.length - 1].trim(), track: parts[parts.length - 2].trim() };
  }

  function syncClassic() {
    const classic = settings.enabled && settings.layout === 'classic';
    syncStripWidth(classic);   // before the fit: the row's room depends on it
    fitClassicRow(classic);
    const mixer = document.getElementById('control-mixer');
    if (!mixer) return;
    if (!classic) {
      mixer.removeAttribute('data-sc-instrument');
      mixer.removeAttribute('data-sc-track');
      return;
    }
    const { instrument, track } = trackFromHeader() || trackFromTitle() || { instrument: 'Tracks', track: '' };
    setAttr(mixer, 'data-sc-instrument', instrument.slice(0, 80));
    setAttr(mixer, 'data-sc-track', track.slice(0, 80));
  }

  function syncStripWidth(classic) {
    const strip = classic ? document.querySelector(TOP_STRIP) : null;
    let width = '';
    if (strip) {
      // From the leftmost thing in the panel: narrow windows get Songsterr's
      // menu button there too, left of the strip.
      const { left, right } = strip.getBoundingClientRect();
      let from = left;
      for (const el of strip.parentElement.children) {
        const box = el.getBoundingClientRect();
        if (box.width > 0 && box.height > 0 && box.left < from) from = box.left;
      }
      width = `${Math.ceil(right - from)}px`;
    }
    setVar(root, '--sc-classic-strip-w', width);
  }

  // ---------------------------------------------------------------------------
  // Keep the player open (Fusion; popup "Stay open").
  // Songsterr folds its player panel back to one row on its own: after any
  // button/link click inside the panel once it was opened by hand, when
  // playback starts, and when Tab/Sheet/Chords changes. Its handle bar loses
  // the _panelHandleBarOpen class the moment that happens (the fold animation
  // only starts on the next frame), so an observer on that class re-opens it
  // by clicking Songsterr's own handle, which is the same
  // toggle the user would click (after a short delay, see reopen()). Folds the
  // user asked for are left alone: a click or touch on the handle, or a drag
  // on the panel (Songsterr lets you drag anywhere on it).
  // The extension never closes the panel and never opens it first; it only
  // keeps it open once the user has opened it.
  // ---------------------------------------------------------------------------
  const HANDLE = '#controls-panel-handle';
  const USER_FOLD_MS = 1000;   // a fold this soon after the user touched the handle/dragged is theirs
  const DRAG_PX = 6;           // less movement than this is a click
  let lastUserFold = 0;
  let dragStart = null;
  let observedBar = null;
  let barObserver = null;
  let barWasOpen = false;

  document.addEventListener('pointerdown', (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    if (target.closest(HANDLE)) lastUserFold = Date.now();
    dragStart = target.closest('#controls') ? event.clientY : null;
  }, true);
  document.addEventListener('pointermove', (event) => {
    if (dragStart !== null && event.buttons && Math.abs(event.clientY - dragStart) > DRAG_PX) lastUserFold = Date.now();
  }, true);
  document.addEventListener('pointerup', () => {
    if (dragStart !== null && Date.now() - lastUserFold < 50) lastUserFold = Date.now();
    dragStart = null;
  }, true);

  function barIsOpen(bar) {
    return hasStem(bar, '_panelHandleBarOpen');
  }

  // Re-open a moment later, not synchronously: on Play, Songsterr folds twice
  // in one go (the click, then its "playback started" effect), and a re-open
  // squeezed in between is folded again before anything is drawn.
  const REOPEN_DELAY_MS = 60;
  let reopenTimer = 0;

  function reopen() {
    reopenTimer = 0;
    const bar = observedBar;
    if (!bar || !bar.isConnected || barIsOpen(bar)) return;
    if (Date.now() - lastUserFold <= USER_FOLD_MS) return;
    const handle = document.querySelector(HANDLE);
    if (handle) handle.click();
  }

  function onBarChange() {
    const open = barIsOpen(observedBar);
    if (barWasOpen && !open && Date.now() - lastUserFold > USER_FOLD_MS && !reopenTimer) {
      reopenTimer = setTimeout(reopen, REOPEN_DELAY_MS);
    }
    barWasOpen = open;
  }

  function syncKeepOpen() {
    const active = settings.enabled && settings.layout === 'fusion' && settings.keepOpen;
    const bar = active ? document.querySelector(`${HANDLE} [class*="_panelHandleBar"]`) : null;
    if (bar === observedBar) return;
    if (barObserver) barObserver.disconnect();
    observedBar = bar;
    if (!bar) return;
    barWasOpen = barIsOpen(bar);
    barObserver = new MutationObserver(onBarChange);
    barObserver.observe(bar, { attributes: true, attributeFilter: ['class'] });
  }

  // ---------------------------------------------------------------------------
  // Tab width (minimal-menu.css minimalMenu.page). Songsterr reads
  // --app-tab-horizontal-margin only when the window resizes, so when ours
  // changes (quick menu switched, the sidebar shown once data-ready) it is
  // made to re-read it: the same resize event its own listener waits for.
  // The first pass sends one too, in case Songsterr measured before our
  // stored settings arrived.
  // ---------------------------------------------------------------------------
  let tabMargin = null;

  function syncTabWidth() {
    const value = getComputedStyle(root).getPropertyValue('--app-tab-horizontal-margin').trim();
    if (value === tabMargin) return;
    tabMargin = value;
    (window.visualViewport || window).dispatchEvent(new Event('resize'));
  }

  // ---------------------------------------------------------------------------
  // Welcome card (selectors.js: welcome.card; base.css welcome), shown to
  // brand-new users only. A new user has nothing in chrome.storage.sync and
  // no settings mirror in this page's localStorage (both exist for anyone
  // who used an earlier version). They get `welcomed: false`, which keeps the
  // card up on every Songsterr page until "Got it." sets it to true. Existing
  // users never get the key, so they never see it. The choices save at once,
  // so the page changes behind the card.
  // ---------------------------------------------------------------------------
  const WELCOME_KEY = 'welcomed';
  // kind: pic = sketch + name + hint, swatch = color + name, feature = a
  // tile with a moving preview (welcomePreview), name, hint and Off / On.
  // choice = swatch or name in one line, under the row it belongs to (`under`)
  // and only while that one is on.
  // The features sit side by side in a section of their own (buildWelcome).
  const WELCOME_ROWS = [
    { key: 'layout', title: 'Controls', kind: 'pic', options: [
      ['fusion', 'Fusion', 'Compact, bottom right'],
      ['classic', 'Classic', 'Full bar along the bottom'],
      ['minimal', 'Legacy', 'Button column on the right']] },
    { key: 'navLayout', title: 'Quick menu', kind: 'pic', options: [
      ['fusion', 'Fusion', 'Docked bottom left'],
      ['classic', 'Classic', 'Bar along the top'],
      ['minimal', 'Legacy', 'Sidebar on the left']] },
    { key: 'theme', title: 'Theme', kind: 'pic', options: [
      ['dark', 'Dark', 'Dark controls'],
      ['light', 'Light', 'Light controls'],
      ['auto', 'Auto', "Follows Songsterr's theme"]] },
    { key: 'accent', title: 'Color theme', kind: 'swatch', options: [
      ['blue', 'Blue'], ['green', 'Green'], ['red', 'Red'], ['off', 'Off']] },
    { key: 'noteFlash', title: 'Note flash', kind: 'feature', hint: 'Notes light up as they play' },
    { key: 'flashColor', title: 'Flash color', kind: 'choice', under: 'noteFlash', options: [
      ['orange', 'Orange'], ['pink', 'Pink'], ['theme', 'Theme']] },   // (custom: only in the popup)
    { key: 'immerse', title: 'Immerse mode', kind: 'feature', hint: 'Zooms in on what you play' },
    { key: 'immerseStyle', title: 'Immerse mode style', kind: 'choice', under: 'immerse', options: [
      ['pages', 'Pages'], ['scroll', 'Side scroll']] }
  ];
  const WELCOME_FADE_MS = 300;
  let welcomePending = false;
  let welcomeEl = null;
  let welcomeFinish = null;   // while fading out: ends the fade (true = keep the card)

  /** What the card shows as chosen ("auto" accent = the color it means). */
  function welcomeCurrent(key) {
    return String(key === 'accent' ? accentFor(settings) : settings[key]);
  }

  // The previews, drawn once and moved by CSS (base.css welcome). Note flash: the
  // playback cursor crosses a line of tab and each note lights up under it.
  // Immerse mode: a whole page with the bars being played framed, and beside
  // it the same bars filling the window; both go on to the next two together.
  const PREVIEW_NOTES = [[2, 5], [1, 7], [0, 8], [1, 7], [2, 5], [3, 3], [2, 5], [1, 8]];   // string, fret
  function welcomePreview(key) {
    const svg = draw(null, 'svg', { class: `sc-wl-preview sc-wl-preview-${key}`, viewBox: '0 0 182 50', 'aria-hidden': 'true' });
    const strings = (parent, x, y, width, gap, bars) => draw(parent, 'path', {
      class: 'sc-wl-strings', d: [0, 1, 2, 3].map((n) => `M${x} ${y + n * gap}h${width}`).join('') + bars.map((at) => `M${at} ${y}v${3 * gap}`).join('')
    });
    const note = (parent, x, y, fret, i) => {
      draw(parent, 'rect', { class: 'sc-wl-gap', x: x - 4.5, y: y - 4, width: 9, height: 8 });
      draw(parent, 'text', { x, y: y + 3.6, style: `--sc-wl-i: ${i}` }, fret);
    };
    if (key === 'noteFlash') {
      strings(svg, 0, 7, 182, 12, [91]);
      PREVIEW_NOTES.forEach(([string, fret], i) => note(svg, 14 + i * 22, 7 + string * 12, fret, i));
      draw(svg, 'rect', { class: 'sc-wl-cursor', x: 6, y: 1, width: 16, height: 48, rx: 8 });
      return svg;
    }
    for (const x of [3, 103]) {
      draw(svg, 'rect', { class: 'sc-wl-window', x, y: 2, width: 76, height: 46, rx: 2 });
      draw(svg, 'path', { class: 'sc-wl-bars', d: `M${x} 4.5h76M${x} 45h76` });
    }
    for (const y of [10, 21, 32]) {
      strings(svg, 7, y, 68, 2.3, [7, 24, 41, 58, 75]);
      PREVIEW_NOTES.forEach(([string], i) => draw(svg, 'rect', { class: 'sc-wl-dot', x: 10 + i * 8.5, y: y + string * 2.3 - 1, width: 2.6, height: 2 }));
    }
    draw(svg, 'rect', { class: 'sc-wl-frame', x: 6, y: 18.6, width: 35, height: 11.7, rx: 1 });
    draw(svg, 'path', { class: 'sc-wl-arrow', d: 'M84 25H97M92.5 20.5 97 25 92.5 29.5' });
    strings(svg, 107, 13, 68, 8, [107, 141, 175]);
    for (const page of [0, 1]) {
      const bars = draw(svg, 'g', { class: `sc-wl-page-${page}` });
      PREVIEW_NOTES.slice(page * 4, page * 4 + 4).forEach(([string, fret], i) => note(bars, 115.6 + i * 17, 13 + string * 8, fret, i));
    }
    draw(svg, 'rect', { class: 'sc-wl-cursor sc-wl-cursor-page', x: 5.5, y: 19.4, width: 3, height: 10, rx: 1.5 });
    draw(svg, 'rect', { class: 'sc-wl-cursor sc-wl-cursor-big', x: 102, y: 9, width: 10, height: 32, rx: 5 });
    return svg;
  }

  function welcomeOption(key, value, text) {
    const btn = make('button', 'sc-wl-option', text);
    btn.setAttribute('role', 'radio');
    btn.dataset.key = key;
    btn.dataset.value = value;
    return btn;
  }

  // Preview, name and hint, with Off / On as in the popup. A click on the
  // rest of the tile switches it too.
  function buildWelcomeFeature({ key, title, hint }) {
    const set = (on) => {
      if (on === settings[key]) return;
      // As in the popup: turning it on only adds the button, and explains it.
      save({ [key]: on, ...(on && key === 'immerse' && { immerseView: false, immerseHint: true }) });
    };
    const options = make('div', 'sc-wl-options');
    options.setAttribute('role', 'radiogroup');
    options.setAttribute('aria-label', `${title}: ${hint}`);
    for (const on of [false, true]) {
      const btn = welcomeOption(key, on, on ? 'On' : 'Off');
      btn.addEventListener('click', () => set(on));
      options.append(btn);
    }
    const group = make('div', 'sc-wl-row sc-wl-kind-feature');
    group.addEventListener('click', (event) => {
      if (!options.contains(event.target)) set(!settings[key]);
    });
    group.append(welcomePreview(key), make('b', '', title), make('small', '', hint), options);
    return group;
  }

  function buildWelcomeRow(row) {
    const group = make('div', `sc-wl-row sc-wl-kind-${row.kind}`);
    group.setAttribute('role', 'radiogroup');
    group.setAttribute('aria-label', row.title);
    const options = make('div', 'sc-wl-options');
    options.style.setProperty('--sc-wl-cols', row.options.length);
    for (const [value, name, hint] of row.options) {
      const btn = welcomeOption(row.key, value);
      if (row.key !== 'immerseStyle') {   // (names only)
        const pic = make('span', `sc-wl-pic sc-wl-pic-${row.key}-${value}`);
        pic.append(make('i'));
        btn.append(pic);
      }
      btn.append(make('b', '', name));
      if (hint) btn.append(make('small', '', hint));
      btn.addEventListener('click', () => save({ [row.key]: value }));
      options.append(btn);
    }
    if (row.kind !== 'choice') group.append(make('div', 'sc-wl-label', row.title));
    group.append(options);
    return group;
  }

  function buildWelcome() {
    const el = make('div');
    el.id = 'sc-welcome';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    el.setAttribute('aria-labelledby', 'sc-welcome-title');
    el.tabIndex = -1;   // takes the focus, so keys don't reach the page behind
    const card = make('div', 'sc-wl-card');
    const title = make('h2', '', 'Welcome to Classic Skin!');
    title.id = 'sc-welcome-title';
    card.append(title, make('p', 'sc-wl-intro', 'Pick the look you like. Each choice applies right away, so try them all.'));

    const extras = make('div', 'sc-wl-section');
    const heading = make('div', 'sc-wl-label', 'Extras for playing along');
    heading.append(make('span', 'sc-wl-tag', 'Experimental'));
    const pair = make('div', 'sc-wl-pair');
    extras.append(heading, pair, make('p', 'sc-wl-note', 'Both may stop working with future Songsterr updates. You can turn them off any time.'));
    for (const row of WELCOME_ROWS) {
      if (row.kind === 'feature') {
        const col = make('div', 'sc-wl-col');
        col.append(buildWelcomeFeature(row));
        pair.append(col);
      } else if (row.under) {
        const group = buildWelcomeRow(row);
        group.dataset.under = row.under;
        pair.lastElementChild.append(group);   // (listed right after its feature)
      } else {
        card.append(buildWelcomeRow(row));
      }
    }

    const done = make('button', 'sc-wl-done', 'Got it.');
    done.addEventListener('click', () => {
      welcomePending = false;
      syncWelcome();
      try {
        chrome.storage.sync.set({ [WELCOME_KEY]: true });
      } catch (_) { /* extension reloaded */ }
    });
    const foot = make('div', 'sc-wl-foot');
    foot.append(done);
    card.append(extras, make('p', 'sc-wl-more', 'More settings: the Classic Skin icon in your browser toolbar, or under the puzzle piece.'), foot);
    el.append(card);
    // The foot stays in view; while there is more under it, it says so
    // (base.css: a fade and an arrow). The extras grow when one is turned on.
    const more = () => el.classList.toggle('sc-wl-below', card.scrollHeight - card.clientHeight - card.scrollTop > 10);   // (less: only a margin)
    card.addEventListener('scroll', more, { passive: true });
    const resized = new ResizeObserver(more);
    resized.observe(card);
    resized.observe(extras);
    el.addEventListener('keydown', onWelcomeKey);
    return el;
  }

  function onWelcomeKey(event) {
    // Keys typed in the card (arrows, space) must not reach Songsterr's
    // shortcuts (seek, play).
    event.stopPropagation();
    if (!(event.target instanceof Element)) return;
    // Arrow keys move the choice within a row, as in any radio group.
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    const row = event.target.closest('.sc-wl-options');
    if (step && row) {
      event.preventDefault();
      const all = [...row.children];
      const next = all[(all.indexOf(event.target.closest('.sc-wl-option')) + step + all.length) % all.length];
      next.focus();
      next.click();
    } else if (event.key === 'Tab') {
      // Tab goes round inside the card.
      const stops = [...welcomeEl.querySelectorAll('button')].filter((btn) => btn.tabIndex === 0 && btn.checkVisibility());
      const first = stops[0];
      const last = stops[stops.length - 1];
      if (event.shiftKey ? event.target === first || event.target === welcomeEl : event.target === last) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    }
  }

  /** Fades the card out (base.css welcome, a transition, so Animation: Off
   *  makes it instant), then removes it. The timer covers a missed
   *  transitionend. */
  function fadeWelcome() {
    if (welcomeFinish) return;
    const el = welcomeEl;
    const finish = (keep) => {
      clearTimeout(timer);
      welcomeFinish = null;
      el.removeEventListener('transitionend', onEnd);
      el.classList.remove('sc-wl-leaving');
      if (!keep) el.remove();
    };
    welcomeFinish = finish;
    const onEnd = (event) => {
      if (event.target === el) finish();
    };
    el.addEventListener('transitionend', onEnd);
    el.classList.add('sc-wl-leaving');
    const timer = setTimeout(finish, WELCOME_FADE_MS + 200);
  }

  function syncWelcome() {
    if (!welcomeEl || !welcomeEl.isConnected) {
      if (!welcomePending || !settings.enabled || !document.body) return;
    } else if (!settings.enabled) {
      welcomeEl.remove();   /* unstyled without sc-enabled: no fade */
      return;
    } else if (!welcomePending) {
      fadeWelcome();
      return;
    } else if (welcomeFinish) {
      welcomeFinish(true);  /* asked for again while fading out: stay */
    }
    if (!welcomeEl) welcomeEl = buildWelcome();
    updateWelcome();
    if (!welcomeEl.isConnected) {
      document.body.append(welcomeEl);
      welcomeEl.focus({ preventScroll: true });
    }
  }

  /** Shows the current settings on the card. */
  function updateWelcome() {
    for (const btn of welcomeEl.querySelectorAll('.sc-wl-option[data-key]')) {
      const on = welcomeCurrent(btn.dataset.key) === btn.dataset.value;
      setAttr(btn, 'aria-checked', String(on));
      btn.tabIndex = on ? 0 : -1;
    }
    for (const row of welcomeEl.querySelectorAll('.sc-wl-options')) {
      // (nothing chosen, e.g. a custom color: the row must stay reachable)
      if (!row.querySelector('[aria-checked="true"]')) row.firstElementChild.tabIndex = 0;
    }
    for (const group of welcomeEl.querySelectorAll('[data-under]')) {
      const opened = group.hidden && settings[group.dataset.under];
      group.hidden = !settings[group.dataset.under];
      if (opened && welcomeEl.isConnected) group.scrollIntoView({ block: 'nearest' });   // not under the foot
    }
    welcomeEl.dataset.flash = settings.flashColor;   // the preview's color
    welcomeEl.style.setProperty('--sc-wl-custom', preview.flashCustom || settings.flashCustom);
  }

  // ---------------------------------------------------------------------------
  // Upkeep, coalesced. Songsterr is a single-page app and re-renders often
  // (the playback cursor animates constantly), so DOM changes only schedule
  // one cheap pass at most every 250ms.
  // ---------------------------------------------------------------------------
  let timer = 0;
  function schedule() {
    if (timer) return;
    timer = setTimeout(() => {
      timer = 0;
      if (wanted.some((c) => !root.classList.contains(c))) syncClasses();
      syncNavToggle();
      syncBottomBar();
      syncPaneToggle();
      syncVideoToggle();
      syncImmerseToggle();
      syncAuthor();
      syncClassic();
      syncKeepOpen();
      syncTabWidth();
      syncWelcome();
    }, 250);
  }

  // 1. First paint: mirrored settings (or defaults), synchronously.
  let mirrored = null;
  try {
    mirrored = JSON.parse(localStorage.getItem(MIRROR_KEY) || 'null');
  } catch (_) { /* ignore */ }
  apply(mirrored);

  // 2. Source of truth + live updates.
  try {
    // (everything stored, without the defaults: normalize tells them apart)
    chrome.storage.sync.get(null).then(apply, () => {});
    // Welcome card: read everything stored, to tell a new user from one who
    // never changed a setting (see syncWelcome).
    chrome.storage.sync.get(null).then((stored) => {
      if (stored[WELCOME_KEY] === false) welcomePending = true;
      else if (!(WELCOME_KEY in stored) && !Object.keys(stored).length && !mirrored) {
        welcomePending = true;
        chrome.storage.sync.set({ [WELCOME_KEY]: false });
      }
      syncWelcome();
    }, () => {});
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'sync') return;
      // true: "Got it." (here or in another tab). false: the popup's
      // "Show Welcome Card" or "Wipe Cache & Settings": it shows again.
      if (changes[WELCOME_KEY]) {
        welcomePending = changes[WELCOME_KEY].newValue === false;
        syncWelcome();
      }
      const next = { ...settings };
      for (const [key, { newValue }] of Object.entries(changes)) {
        delete preview[key];
        if (key in DEFAULTS) next[key] = newValue === undefined ? DEFAULTS[key] : newValue;
      }
      apply(next);
    });
  } catch (_) { /* extension context gone (e.g. reloaded); keep last classes */ }

  // 3. Safety net + upkeep triggers.
  new MutationObserver((records) => {
    // Text written into an existing row (a list that was sorted or searched)
    const texts = records.filter((r) => r.type === 'characterData');
    if (texts.some((r) => r.target.parentElement?.matches(SONG_NAMES))) bracketsDirty = true;
    else if (texts.length === records.length) return;
    for (const r of records) {
      if (r.type === 'characterData') continue;
      // (the notation's lazily loaded lines churn while scrolling and hold nothing we mark)
      if (r.type === 'childList' ? !r.target.closest('#tablature') : hasStem(r.target, '_groupItem')) {
        marksDirty = true;
        bracketsDirty = true;
        break;
      }
    }
    placePopups();
    schedule();
  }).observe(root, {
    attributes: true,
    attributeFilter: ['class', 'data-ready', 'data-plus'],
    childList: true,
    characterData: true,
    subtree: true
  });
  window.addEventListener('popstate', schedule);
  window.addEventListener('resize', () => {
    placePopups();
    schedule();
  });
  document.addEventListener('DOMContentLoaded', schedule);
  document.addEventListener('visibilitychange', schedule);
  schedule();

  // 4. Popup diagnostics.
  try {
    chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
      if (!msg || msg.type !== 'sc:diagnose') return;
      sendResponse({
        ok: true,
        path: location.pathname,
        enabled: settings.enabled,
        results: globalThis.scDiagnose()
      });
    });

    // The popup's color picker, while open: { accentCustom: '#rrggbb' } or
    // { flashCustom: ... } for every movement. At most one restyle per frame.
    chrome.runtime.onConnect.addListener((port) => {
      if (port.name !== 'sc:preview') return;
      let frame = 0;
      const show = () => {
        frame = 0;
        syncAccentColor();
        syncFlashColor();
      };
      port.onMessage.addListener((colors) => {
        for (const key of COLORS) {
          if (HEX_COLOR.test(String(colors && colors[key]))) preview[key] = colors[key];
        }
        if (!frame) frame = requestAnimationFrame(show);
      });
      // Closed: back to what is stored. (a last color may still be on its way there)
      port.onDisconnect.addListener(() => {
        setTimeout(() => {
          delete preview.accentCustom;
          delete preview.flashCustom;
          show();
        }, 500);
      });
    });
  } catch (_) { /* ignore */ }
})();

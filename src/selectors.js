/*
 * Classic Skin: selector map
 * ================================
 * The single reference for every part of songsterr.com this extension styles.
 * The CSS files use these same selectors; each CSS block names its region key
 * (for example "toolbar.buttons"), so when Songsterr ships an update, fix the
 * selector here, then grep the CSS for the region key and fix it there too.
 *
 * How Songsterr names things (as of the 2026-12 build):
 *   - Stable ids:      #controls, #control-play, #c-speed, #header, #tablist ...
 *   - State attrs:     aria-pressed, aria-haspopup, disabled, data-active
 *   - CSS modules:     class="<6-char hash>_<readableStem>", e.g. "_8e144G_button".
 *                      The hash changes when the component changes; the stem
 *                      ("_button", "_textSpeed") is usually stable. We match
 *                      stems with [class*="_stem"] and never use the hash.
 *
 * Tiers (most to least stable): id > aria/role/data > stem > hash.
 * Non-DOM dependency: page-meta.js reads meta.current from the site's store.
 * No selector currently relies on a full hashed class name.
 *
 * Nothing in here hides content. If a selector stops matching, the rules that
 * use it simply stop applying and Songsterr's own styling shows through.
 *
 * Status (shown by the popup's "Check selectors"): "styled" means we have CSS
 * for the region; "planned" regions are listed for reference.
 */
(() => {
  'use strict';

  const SC_SELECTORS = {
    toolbar: {
      status: 'styled',
      pane:      { sel: '#controls', tier: 'id', note: 'Player pane (<aside>). Holds the drag handle, card and button row. Fixed bottom-right on desktop.' },
      card:      { sel: '#controls [class*="_controlsCard"]', tier: 'stem', note: 'Card wrapper. Its ::before draws the 20px-radius floating bubble when the panel floats.' },
      row:       { sel: '#controls div:has(> [id^="c-"])', tier: 'id', note: 'Wrapping flex row that directly contains the c-* item wrappers.' },
      items:     { sel: '#controls [id^="c-"]', tier: 'id', note: 'Item wrappers: c-loop, c-play, c-speed, c-countin, c-metronome, c-solo, c-mute, c-settings, c-print, c-fretboard ...' },
      buttons:   { sel: '#controls button[id^="control-"]', tier: 'id', note: 'Every toolbar button (id = control-<icon>). States: aria-pressed="true", :disabled. The video panel\'s upload button has such an id too (#control-upload-user-audio, Dec 2026) but belongs to menus.videoPane: the CSS leaves out children of its _actions row, with :where() so no rule changes weight.' },
      playGroup: { sel: '#item-play-button', tier: 'id', note: 'Container joining the play button and the audio-source toggle.' },
      play:      { sel: '#control-play', tier: 'id', note: 'Main play/pause button. aria-pressed="true" while playing.' },
      source:    { sel: '#control-source', tier: 'id', note: 'Original/Synth audio-source toggle next to play (only on some songs).' },
      mixer:     { sel: '#control-mixer', tier: 'id', note: 'Opens the track list (mixer). Shows the instrument icon or a track counter.' },
      speedText: { sel: '#control-speed [class*="_textSpeed"]', tier: 'stem', note: 'The "100%" label inside the speed button (was a pill).' },
      metronomeSettings: { sel: '#metronome-settings', tier: 'id', note: 'Small "..." tab that appears above the metronome button when it is on.' },
      handle:    { sel: '#controls-panel-handle', tier: 'id', note: 'Drag handle bar above the row (collapse/expand).' },
      arrangeBar: { sel: '#controls > [data-testid="controls-panel-arrange-bar"]', tier: 'data', note: 'Settings > Rearrange buttons: hint + Reset / Done (#controls-panel-arrange-reset/-done), inside the pane above the card. Floated by classic.css / minimal.css.' },
      arranging: { sel: '#controls [data-arranging]', tier: 'data', note: 'Items while arranging ("movable" / "fixed"); handle = child [data-arrange-id]. While dragging, stem _itemSlotted orders them with --arrange-slot.' },
      topPanel:  { sel: '[data-controls-top-panel]', tier: 'data', note: 'Row above the pane: favourite, display-mode select, editor. Positioned via --controls-top-panel-bottom.' },
      topItems:  { sel: '[data-controls-top-panel] [class*="_controlsTopItem"]', tier: 'stem', note: 'Item slots inside the top row.' },
      favorite:  { sel: '#favorite-toggle', tier: 'id', note: 'Favourite star. Chosen state = class stem _toggleChosen.' },
      displayMode: { sel: '#display-mode-button', tier: 'id', note: 'Tab / Sheet / Chords select (role="combobox").' },
      editor:    { sel: '#control-editor', tier: 'id', note: 'Tab editor toggle (pencil). aria-pressed when on.' },
      minimize:  { sel: '#sc-pane-toggle', tier: 'id', note: 'Ours: minimise toggle appended to the top strip; hides the pane, keeps the strip.' }
    },

    classic: {
      status: 'styled (Classic layout only)',
      bar:      { sel: 'html.sc-layout-classic #controls', tier: 'id', note: 'Pane stretched to a full-width bottom bar (classic.css). Handle hidden, row unwrapped and re-ordered.' },
      track:    { sel: 'html.sc-layout-classic #control-mixer[data-sc-instrument]', tier: 'id', note: 'Track selector. data-sc-instrument / data-sc-track are ours, set by content.js from #header _trackForPrint (fallback: page title "<Song> Tab by <Artist> - <Track> - <Instrument> | ...").' },
      trackSource: { sel: '#header [class*="_trackForPrint"] > [class*="_trackForPrintPart"]', tier: 'stem', note: 'Print-only "<instrument> <track>" line in the header; source of the track selector text.' },
      source:   { sel: 'html.sc-layout-classic #control-source > span', tier: 'id', note: 'Orig. / Synth options, stacked next to play.' },
      strip:    { sel: 'html.sc-layout-classic [data-controls-top-panel] > [class*="_controlsTopPanel"]', tier: 'data', note: 'Favourite / display mode / editor, moved to the right end of the bar. Width published as --sc-classic-strip-w.' }
    },

    minimal: {
      status: 'styled (Legacy layout only)',
      rail:   { sel: 'html.sc-layout-minimal #controls', tier: 'id', note: 'Pane as a full-height column on the right edge (minimal.css): #controls is an empty bottom strip, its card the column. Handle hidden, row turned into a column, play first.' },
      source: { sel: 'html.sc-layout-minimal #control-source > span', tier: 'id', note: 'Orig. / Synth options, stacked under play.' },
      strip:  { sel: 'html.sc-layout-minimal [data-controls-top-panel] > [class*="_controlsTopPanel"]', tier: 'data', note: 'Favourite / display mode / editor, moved to the top left of the page.' }
    },

    minimalMenu: {
      status: 'styled (Legacy quick menu only)',
      bar:    { sel: 'html.sc-menu-minimal [class*="_bottomBarWide"]', tier: 'stem', note: 'Nav bar as a 90px sidebar on the left edge (minimal-menu.css). Items re-ordered by id with `order`.' },
      help:   { sel: '#tablist [class*="_helpMenu"] #menu-help', tier: 'stem', note: 'Help is nested one level deeper than the other items (_helpMenu > div > a).' },
      logo:   { sel: '[class*="_logoContainer"] > #logo', tier: 'id', note: 'Songsterr logo, moved to the top of the sidebar.' }
    },

    classicMenu: {
      status: 'styled (Classic quick menu only)',
      bar:    { sel: 'html.sc-menu-classic [class*="_bottomBarWide"]', tier: 'stem', note: 'Nav bar as a menu bar along the top (classic-menu.css). Items re-ordered by id with `order`.' },
      groups: { sel: '#tablist > [class*="_bottomBar"]', tier: 'stem', note: '_bottomBarLeft / _bottomBarCenter / _bottomBarRight. Songsterr moves items between them, so no rule goes by group.' }
    },

    nav: {
      status: 'styled',
      bar:    { sel: '[class*="_bottomBarWide"]', tier: 'stem', note: 'Fixed bottom nav container (was a floating 30px pill). Site hides it <880px, for data-plus="true", and until data-ready="true".' },
      list:   { sel: '#tablist', tier: 'id', note: 'The <nav> inside the bar (flex row-reverse).' },
      items:  { sel: '#tablist a[id^="menu-"]', tier: 'id', note: 'Entries: menu-search, menu-favorites, menu-newtab, menu-help, menu-signin, menu-plus ... Current page: aria-current="page" and _itemActive (aria-active="true" in older builds).' },
      toggle: { sel: '#sc-nav-toggle', tier: 'id', note: "Ours: collapse tab appended to <body> by content.js." }
    },

    video: {
      status: 'styled (Classic and Legacy layouts)',
      panel:  { sel: '#controls > div:not(#controls-panel-handle, [class*="_controlsCard"]):has(> [class*="_panel"]:not([class*="_panelHidden"]))', tier: 'stem', note: 'Synced-video / audio-mix panel (unclassed wrapper in #controls), floated over the page by classic.css / minimal.css. Only for some songs and users.' },
      toggle: { sel: '#sc-video-toggle', tier: 'id', note: "Ours: collapse tab beside #controls (content.js), shown while the panel is." }
    },

    welcome: {
      status: 'styled',
      card: { sel: '#sc-welcome', tier: 'id', note: "Ours: first-run welcome card appended to <body> by content.js (new users only, until \"Got it.\")." }
    },

    tracklist: {
      status: 'styled',
      dialog:   { sel: '#default-mixer', tier: 'id', note: 'Mixer dialog (role="dialog"), lazy-loaded when the track list opens.' },
      scroller: { sel: '#mixer-items-scroller', tier: 'id', note: 'Scrollable track list.' },
      rows:     { sel: '[id^="mixer-item-"]', tier: 'id', note: 'One row per track; data-active="true" on the current track.' },
      rowLink:  { sel: '[id^="mixer-item-"] a', tier: 'id', note: 'Clickable track name area.' },
      soloMute: { sel: '[id^="mixer-item-"] button[aria-pressed]', tier: 'aria', note: 'Per-track solo/mute buttons (pill-shaped originally).' },
      volume:   { sel: '#mixer-sound-value', tier: 'id', note: 'Master volume row in the mixer header.' }
    },

    header: {
      status: 'planned (author line styled)',
      header:  { sel: '#header', tier: 'id', note: 'Song title header above the tab.' },
      author:  { sel: '#header #sc-author', tier: 'id', note: 'Ours: "Last edited by <name>" button: opens History (#control-revision), appended by content.js into the header\'s empty [class*=_info] slot (or #header).' },
      infoSlot:{ sel: '#header > [class*="_wrap"] > [class*="_info"]', tier: 'stem', note: 'Empty centred slot under the title where the author line goes.' },
      planBadge: { sel: '#tablist [class*="_planBadge"]', tier: 'stem', note: '"plus"/"pro" badge on the account nav item (logged in).' },
      title:   { sel: '#song-ttl', tier: 'id', note: 'Song title text.' },
      artist:  { sel: '#song-artist', tier: 'id', note: 'Artist link.' },
      logo:    { sel: '#logo', tier: 'id', note: 'Songsterr logo link (top-left).' },
      state:   { sel: 'script#state[type="application/json"]', tier: 'id', note: 'Embedded page state; author at meta.current.author. Read-only.' }
    },

    chrome: {
      status: 'styled (color remap, base.css)',
      panels:  { sel: 'main[id^="panel-"]', tier: 'id', note: 'Side panels: panel-search, panel-favorites, panel-help, panel-account ...' },
      dialogs: { sel: '[role="dialog"]', tier: 'aria', note: 'Mixer, settings, speed/feature popups, help popup, inbox.' },
      menus:   { sel: '[role="menu"]', tier: 'aria', note: 'Contents list of the Help panel; the profile menu in older builds.' },
      lists:   { sel: '[role="listbox"]', tier: 'aria', note: 'Dropdown option lists.' }
    },

    panels: {
      status: 'styled',
      main:     { sel: 'main[id^="panel-"][class*="_mainPanel"]', tier: 'id', note: 'Full height down to the nav bar, always centred horizontally.' },
      title:    { sel: 'main[id^="panel-"] h1', tier: 'id', note: '"Search tabs" / "My tabs" heading.' },
      field:    { sel: 'main[id^="panel-"] input[placeholder]', tier: 'id', note: 'Search / filter text field.' },
      tunings:  { sel: '#filterByTuningSelect-suggestions', tier: 'id', note: 'Open tuning filter list (ul of li[role=option]; a li[role=separator] heading). content.js puts #sc-tuning-filter before it.' },
      songNames: { sel: 'main[id^="panel-"] [data-field="name"]', tier: 'data', note: 'Song titles in Search and My tabs. content.js (syncBrackets) paints what is in brackets; the artist has data-field="artist", phone Select rows only _selectionName > span.' },
      rows:     { sel: 'main[id^="panel-"] a[aria-selected]:not([class*="_groupItem"])', tier: 'aria', note: 'Song rows; aria-selected="true" = current song. The 2026-12 build has no such links: its rows are a[data-id][data-active].' },
      segments: { sel: '[class*="_group"]:has(> [class*="_groupItem"])', tier: 'stem', note: 'Segmented groups (Favorites / Contributions / Playlists).' }
    },

    menus: {
      status: 'styled',
      settings: { sel: '#settings-popup', tier: 'id', note: 'Settings dialog, docked bottom-right.' },
      header:   { sel: '[role="dialog"] [class*="_popupHeader"]', tier: 'stem', note: 'Title bars of Mixer / Settings.' },
      inbox:    { sel: '#inbox-popup', tier: 'id', note: 'Inbox popup (logged in).' },
      profile:  { sel: '#profile-popup-desktop', tier: 'id', note: 'Account / Sign out menu of older builds (#profile-popup-mobile on phones). Account now opens #panel-account.' },
      switches: { sel: '[class*="_switchSlider"]', tier: 'stem', note: 'Toggle switches (role="switch" inputs).' },
      popupsLayer: { sel: ':is(#tab-controls, #chord-controls) [class*="_popupsLayer"]', tier: 'stem', note: 'Layer holding the toolbar popovers (speed, metronome, settings).' },
      sidebar:     { sel: '[class*="_sidebar"]', tier: 'stem', note: 'History (revisions) card, fixed top-right; moved below the menu bar / beside the Legacy column.' }
    },

    promos: {
      status: 'planned',
      showroom: { sel: '#showroom', tier: 'id', note: 'Ad/banner slot above the tab. Tone-down only, never hidden.' },
      promo:    { sel: '#promo', tier: 'id', note: 'Contextual promo popup (app store / offers).' }
    },

    // Note flash (page-flash.js, MAIN world, so it keeps its own copies of
    // these). Store data and fallbacks are listed in its header; when a
    // selector here stops matching, flashing goes quiet, nothing else.
    noteFlash: {
      status: 'styled (opt-in, own copies only)',
      fretPaths:  { sel: '#tablature [data-part-id] path[data-notes-measure]', tier: 'data', note: 'Each measure\'s fret numbers as one path; voices > 0 in a second one ("<n>o"). Fallback with one track shown: #tablature path[data-notes-measure]. Never modified, only cloned.' },
      trackGroup: { sel: '#tablature g[data-part-id]', tier: 'data', note: 'One per track and line; picks the right track in the multitrack view (no fallback there).' },
      lyrics:     { sel: '#tablature text[id^="vocalLyrics-"], #tablature text[id^="partLyrics-"]', tier: 'id', note: 'One per syllable, id "<type>Lyrics-<measure>-<beat>-l". Never modified, only cloned; without them only the notes flash.' },
      copies:     { sel: '#tablature .sc-flash', tier: 'id', note: 'Ours: fading copies laid over the original path (clipped) or text (base.css notes.flash).' }
    },

    immerse: {
      status: 'styled (opt-in)',
      tab:   { sel: '#tablature', tier: 'id', note: 'Pinned to the window and scaled (base.css immerse); page-immerse.js picks the bars.' },
      lines: { sel: '#tablature div[data-line-unit-index]', tier: 'data', note: 'One per tab line. All but the ones marked data-sc-im-line are hidden. Its svg is copied for the ghost of the next bar.' },
      toggle: { sel: '#sc-immerse-toggle', tier: 'id', note: 'Ours: on/off button at the top left of the tab page, beside #controls (base.css immerse.toggle).' },
      full: { sel: '#sc-immerse-full', tier: 'id', note: 'Ours: fullscreen button beside it while zoomed in; hides everything but the tab (base.css immerse.full).' },
      hint: { sel: '#sc-immerse-hint', tier: 'id', note: 'Ours: what the button does, shown for a moment after Immerse mode is turned on.' },
      ghost: { sel: '#tablature > #sc-im-ghost', tier: 'id', note: 'Ours: faded copy of the bar that plays after the page (Pages style).' }
    },

    tabLines: {
      status: 'styled (opt-in)',
      strings: { sel: '#tablature path[class*="_strings"]', tier: 'stem', note: 'One path per tab line: the string lines (cut around fret numbers) and the bar lines. Only its stroke-width is changed (base.css notes.lines).' }
    },

    barMenu: {
      status: 'styled',
      dots: { sel: '#tablature [data-tab-control="bar-dots"]', tier: 'data', note: 'Three-dot button at a bar\'s foot (base.css bar.menu).' },
      menu: { sel: '#tablature [class*="_barMenu"]', tier: 'stem', note: 'The small menu it opens: edit, loop ...' }
    },

    editorCursor: {
      status: 'styled',
      square: { sel: '#tablature path[class*="_border0"]', tier: 'stem', note: 'The square on the selected note; 0-3 is the voice, _borderHover0-3 while hovering. Edge and shadow only (base.css editor.cursor).' }
    },

    detectedChords: {
      status: 'styled',
      names: { sel: '#tablature [class*="_aiDetected"]', tier: 'stem', note: 'Detected chord names over the tab, edit mode (base.css tab.header).' }
    },

    // Never styled: listed so nobody adds rules here by accident.
    notation: {
      status: 'off-limits',
      apptab:    { sel: '#apptab', tier: 'id', note: 'Tab page section. Only its background may be adjusted.' },
      tablature: { sel: '#tablature', tier: 'id', note: 'Notation renderer output. Do not style (exceptions: note flash adds its own copies; barMenu; editorCursor; detectedChords; Tab lines sets the strings path stroke-width).' }
    }
  };

  /** Count matches for every mapped selector on the current page. */
  function scDiagnose() {
    const out = [];
    for (const [region, entries] of Object.entries(SC_SELECTORS)) {
      for (const [key, entry] of Object.entries(entries)) {
        if (key === 'status') continue;
        let count = 0;
        let error = null;
        try {
          count = document.querySelectorAll(entry.sel).length;
        } catch (e) {
          error = String(e && e.message || e);
        }
        out.push({ region, key, sel: entry.sel, tier: entry.tier, status: entries.status, count, error });
      }
    }
    return out;
  }

  globalThis.SC_SELECTORS = SC_SELECTORS;
  globalThis.scDiagnose = scDiagnose;
})();

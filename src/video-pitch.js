/*
 * Classic Skin: video pitch (experimental)
 * Runs inside the YouTube player that Songsterr embeds (Orig.), and in no
 * other YouTube player. Only there once access to youtube.com was allowed from
 * the popup (background.js). Plays the video's sound through pitch-worklet.js,
 * `videoPitch` semitones up or down.
 *
 * At 0 nothing is touched. Once a video's sound has been routed through here
 * that can't be undone until the player reloads, so it only happens when the
 * shifter is loaded and running: if anything fails before, YouTube simply
 * plays as always. Going back to 0 connects the sound straight through.
 *
 * <html data-sc-pitch> in the player's frame tells the state, for debugging.
 */
(() => {
  'use strict';

  // The player's address names the page it is embedded in.
  const embedder = new URLSearchParams(location.search).get('origin') || '';
  if (!/^https?:\/\/([^/]+\.)?songsterr\.com$/.test(embedder)) return;
  // Put into open tabs as well as registered for new ones: run once.
  if (globalThis.scVideoPitch) return;
  globalThis.scVideoPitch = true;

  const DEFAULTS = { enabled: true, videoPitch: 0 };
  const MAX = 12;

  let semitones = 0;
  let context = null;
  let shifter = null;
  let loading = null;
  // (already there when access is allowed while a song is playing)
  let video = [...document.querySelectorAll('video')].find((el) => !el.paused) || null;
  const sources = new WeakMap();   // <video> -> its sound (can be taken only once)

  function report(state) {
    document.documentElement.dataset.scPitch = state;
  }

  function load() {
    loading ||= (async () => {
      context = new AudioContext({ latencyHint: 'interactive' });
      await context.audioWorklet.addModule(chrome.runtime.getURL('src/pitch-worklet.js'));
      shifter = new AudioWorkletNode(context, 'sc-pitch-shifter', { outputChannelCount: [2] });
      shifter.connect(context.destination);
      context.addEventListener('statechange', apply);
    })();
    return loading;
  }

  function apply() {
    if (!video) return;
    let source = sources.get(video);
    if (!source) {
      if (!semitones) return;
      if (context.state !== 'running') {
        report('waiting');
        context.resume().catch(() => {});   // (allowed once the page was clicked; comes back through statechange)
        return;
      }
      source = context.createMediaElementSource(video);
      sources.set(video, source);
    }
    // From here the sound depends on the context: keep it awake.
    if (context.state !== 'running') context.resume().catch(() => {});
    shifter.port.postMessage(semitones);
    source.disconnect();
    source.connect(semitones ? shifter : context.destination);
    report(String(semitones));
  }

  async function update() {
    if (!semitones && !loading) return;
    try {
      await load();
      apply();
    } catch (error) {
      report(`failed: ${error}`);
    }
  }

  function setPitch(settings) {
    const value = Math.round(Number(settings.videoPitch)) || 0;
    semitones = settings.enabled ? Math.max(-MAX, Math.min(MAX, value)) : 0;
    update();
  }

  // (media events don't bubble, but they can be caught on the way down)
  document.addEventListener('playing', (event) => {
    if (!(event.target instanceof HTMLVideoElement)) return;
    video = event.target;
    update();
  }, true);

  const readSettings = () => chrome.storage.sync.get(DEFAULTS).then(setPitch);
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'sync' && ('videoPitch' in changes || 'enabled' in changes)) readSettings();
  });
  readSettings();
})();

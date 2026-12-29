/*
 * Classic Skin: background (experimental, for Video pitch only)
 * Access to youtube.com is optional: the popup asks for it the first time
 * someone changes the pitch. Once it is there, this puts video-pitch.js into
 * the YouTube player on Songsterr. Without it, nothing here does anything.
 */
'use strict';

const ACCESS = { origins: ['*://www.youtube.com/*'] };
const FILE = 'src/video-pitch.js';
const SCRIPT = {
  id: 'video-pitch',
  matches: ['*://www.youtube.com/embed/*'],
  js: [FILE],
  allFrames: true,
  runAt: 'document_start'
};

/** The browser forgets registered scripts when the extension updates. */
async function register() {
  if (!await chrome.permissions.contains(ACCESS)) return false;
  const known = await chrome.scripting.getRegisteredContentScripts({ ids: [SCRIPT.id] });
  if (!known.length) await chrome.scripting.registerContentScripts([SCRIPT]);
  return true;
}

/** Players that are already open, so the page needs no reload. */
async function injectOpenTabs() {
  for (const tab of await chrome.tabs.query({ url: '*://*.songsterr.com/*' })) {
    chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, files: [FILE] }).catch(() => {});   // (a tab that is just closing)
  }
}

chrome.runtime.onInstalled.addListener(register);
chrome.permissions.onAdded.addListener(async () => {
  if (await register()) injectOpenTabs();
});
chrome.permissions.onRemoved.addListener(async () => {
  if (!await chrome.permissions.contains(ACCESS)) chrome.storage.sync.set({ videoPitch: 0 });
});

import { detectFromRequest, mergeDetected } from './detect.js';

chrome.devtools.panels.create('Flagsmith', 'icons/16.png', 'panel.html');

// Sniff the inspected page's own Flagsmith SDK calls (needs no extra permissions).
let detected = null;
chrome.devtools.network.onRequestFinished.addListener((entry) => {
  const found = detectFromRequest({
    url: entry.request.url,
    method: entry.request.method,
    headers: entry.request.headers,
    postData: entry.request.postData?.text,
  });
  if (!found) return;
  const next = mergeDetected(detected, found);
  if (JSON.stringify(next) !== JSON.stringify(detected)) {
    detected = next;
    chrome.storage.local.set({ detected });
  }
});

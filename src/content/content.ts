// Content script: relays messages between the page and the background. It holds
// no state and no secrets. The provider itself (inpage.js) is started by the
// browser in the page's own world, see manifest.json.

export {}; // module scope, avoids global collisions with inpage.ts

const CHANNEL_REQ = "solwall#request";
const CHANNEL_RES = "solwall#response";
const CHANNEL_EVT = "solwall#event";

// Page -> background
window.addEventListener("message", (event) => {
  if (event.source !== window || event.origin !== window.location.origin) return;
  const data = event.data;
  if (!data || data.channel !== CHANNEL_REQ || typeof data.id !== "number" || typeof data.method !== "string") return;
  const reply = (payload: unknown) =>
    window.postMessage({ channel: CHANNEL_RES, id: data.id, payload }, window.location.origin);
  try {
    chrome.runtime.sendMessage({ type: "dapp", method: data.method, params: data.params }, (response) => {
      reply(chrome.runtime.lastError ? { ok: false, error: "SOLWALL is not available" } : response);
    });
  } catch {
    // The extension was updated or removed while this page stayed open.
    reply({ ok: false, error: "SOLWALL was updated. Reload this page." });
  }
});

// Background -> page. Sent only to documents that are connected.
chrome.runtime.onMessage.addListener((msg, sender) => {
  if (sender.id === chrome.runtime.id && msg?.solwallEvent) {
    window.postMessage({ channel: CHANNEL_EVT, payload: msg.solwallEvent }, window.location.origin);
  }
});

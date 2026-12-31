// MV3 service worker entry: wires chrome events to the handlers. The rules for
// who may send what live in router.ts.

import { restrictStorage } from "../lib/storage";
import { approvalWindowClosed, handleMessage, lockNow } from "./handlers";
import { refuse, route } from "./router";

const SELF = { id: chrome.runtime.id, origin: new URL(chrome.runtime.getURL("")).origin };

void restrictStorage();

chrome.runtime.onMessage.addListener((raw, sender, sendResponse) => {
  const r = route(raw, sender, SELF);
  if (!r.ok) {
    sendResponse(refuse(r.error));
    return false;
  }
  handleMessage(r.msg, r.ctx).then(sendResponse, () => sendResponse(refuse("Internal error")));
  return true; // keep the channel open for the async response
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === "solwall-autolock") void lockNow();
});

chrome.windows.onRemoved.addListener((windowId) => approvalWindowClosed(windowId));

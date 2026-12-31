// Dev entry: the REAL background handlers behind a chrome shim, then the actual
// popup app. With ?demo the network is replaced by fixtures (see demo.ts).

import "./net";
import { installChromeShim } from "./devShim";
import { handleMessage } from "../background/handlers";
import { startDemo } from "./demo";

const demo = new URLSearchParams(location.search).get("demo");
installChromeShim((msg) => handleMessage(msg as never, { origin: location.origin, trusted: true }), demo !== null);

void (async () => {
  if (demo !== null) await startDemo(demo || "full");
  await import("../popup/main");
})();

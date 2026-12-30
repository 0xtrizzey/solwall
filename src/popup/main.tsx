import { createRoot } from "react-dom/client";
import "@fontsource/ibm-plex-mono/400.css";
import "@fontsource/ibm-plex-mono/500.css";
import "./styles.css";
import { App } from "./App";
import { StoreProvider } from "./store";

// The popup is a fixed 375x600. Setup in a tab and approval windows fill theirs.
if (location.search.includes("tab") || location.hash.startsWith("#/approve/")) document.documentElement.classList.add("window");

createRoot(document.getElementById("root")!).render(
  <StoreProvider>
    <App />
  </StoreProvider>,
);

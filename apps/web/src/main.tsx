import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "virtual:uno.css";
import { initTheme } from "./lib/theme";
import "./styles/typography.css";
import "./styles/tokens.css";
import "./styles.css";
import "./styles/product-typography.css";
import "./styles/product-font";
import "vscrui/dist/_name_.css";

document.documentElement.classList.add("fastui-vscrui");
initTheme();

if ("serviceWorker" in navigator && import.meta.env.PROD) {
  window.addEventListener("load", () => {
    void navigator.serviceWorker.register("/sw.js").then((registration) => {
      if (navigator.onLine) void registration.update().catch(() => undefined);
    }).catch(() => undefined);
  });
}

window.addEventListener("online", () => window.dispatchEvent(new CustomEvent("fastwrite-network", { detail: "online" })));
window.addEventListener("offline", () => window.dispatchEvent(new CustomEvent("fastwrite-network", { detail: "offline" })));

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>
);

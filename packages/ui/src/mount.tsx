import React from "react";
import ReactDOM from "react-dom/client";
import { registerHost } from "@md/shared";
import App from "./App";
import { browserHost } from "./lib/browserHost";
import { applyTypography, loadTypography } from "./lib/typography";
import "./index.css";

/** Mount the shared React UI into a host document's `#root` element. */
export const mountMdApp = (): void => {
  // Browser capabilities for the shared hooks (visibility, reveal, prefs
  // storage) — registered before first render, like the IPC transport.
  registerHost(browserHost);
  // Apply persisted editor typography before the first paint to avoid a
  // visible font/size flash when a note opens.
  applyTypography(loadTypography());

  ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  );
};

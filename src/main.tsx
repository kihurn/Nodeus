import "@fontsource/plus-jakarta-sans/400.css";
import "@fontsource/plus-jakarta-sans/500.css";
import "@fontsource/plus-jakarta-sans/600.css";
import "@fontsource/plus-jakarta-sans/700.css";
import "@fontsource/space-grotesk/600.css";
import "@fontsource/space-grotesk/700.css";
import "@fontsource/jetbrains-mono/400.css";
import "@fontsource/jetbrains-mono/500.css";
import "@fontsource/jetbrains-mono/600.css";
import "./index.css";

import { Component, type ReactNode, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";

/** One broken screen, or a screen file replaced by an update, must not leave a white page. */
class CrashScreen extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div role="alert" className="flex min-h-screen items-center justify-center p-6">
        <div className="max-w-sm space-y-3 rounded-lg border border-[#d7d7db] bg-white p-6 text-center">
          <h1 className="text-base font-semibold">This page stopped working</h1>
          <p className="text-xs text-[#54514b]">Monitoring still runs on the server. Reload to continue.</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="rounded-md bg-[#0e0e10] px-4 py-2 text-xs font-medium text-white hover:bg-[#2a2a2e]"
          >
            Reload
          </button>
        </div>
      </div>
    );
  }
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <CrashScreen>
      <App />
    </CrashScreen>
  </StrictMode>,
);

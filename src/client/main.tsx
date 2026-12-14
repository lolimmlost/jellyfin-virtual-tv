import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { initClientSentry } from "./sentry";

// Starts Sentry only if the server has a DSN. Doesn't hold up the first render.
void initClientSentry();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>
);

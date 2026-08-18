import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "overlayscrollbars/overlayscrollbars.css";
import "./global.scss";
import App from "./App";

// macOS runs with a hidden native title bar (titleBarStyle: hiddenInset), so the header must
// leave room for the traffic lights and act as the window drag region — both scoped to this class.
document.body.classList.toggle("is-mac", navigator.platform.startsWith("Mac"));

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

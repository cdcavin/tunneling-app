import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import UpdateBar from "./components/UpdateBar";
import Crash from "./components/Crash";
import "./styles.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Crash><App /></Crash>
    <UpdateBar />
  </StrictMode>,
);

import { useRegisterSW } from "virtual:pwa-register/react";

/** Keeps the app on the latest deploy: checks when the app opens, when the tab comes back into focus, and every 15 minutes; a new version reloads in. */
export default function UpdateBar() {
  useRegisterSW({
    immediate: true,
    onRegisteredSW(_url, reg) {
      if (!reg) return;
      const check = () => { if (navigator.onLine) void reg.update(); };
      setInterval(check, 15 * 60 * 1000);
      document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") check(); });
    },
  });
  return null;
}

"use client";

import { useEffect } from "react";

export function useWorkspaceViewport() {
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const root = document.documentElement;
    const height = "--workspace-view-height";
    const top = "--workspace-view-top";

    function clear() {
      root.style.removeProperty(height);
      root.style.removeProperty(top);
    }

    function update() {
      if (!viewport) return;
      const focused = document.activeElement;
      const editing = focused instanceof HTMLElement &&
        focused.matches("textarea, input:not([type=radio], [type=checkbox], [type=button], [type=submit])");
      // Android can resize the layout viewport itself. Safari may only resize the visible area.
      if (editing && viewport.scale === 1 && viewport.height > 0 && window.innerHeight - viewport.height > 80) {
        root.style.setProperty(height, `${Math.floor(viewport.height)}px`);
        root.style.setProperty(top, `${Math.max(0, viewport.offsetTop)}px`);
      } else {
        clear();
      }
    }

    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    document.addEventListener("focusin", update);
    document.addEventListener("focusout", update);
    return () => {
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
      document.removeEventListener("focusin", update);
      document.removeEventListener("focusout", update);
      clear();
    };
  }, []);
}

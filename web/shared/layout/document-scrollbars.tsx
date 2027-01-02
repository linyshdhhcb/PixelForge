"use client";

import { OverlayScrollbars } from "overlayscrollbars";
import { useEffect } from "react";

const hideDelayMs = 200;

export function DocumentScrollbars() {
  useEffect(() => {
    const forcedColors = window.matchMedia("(forced-colors: active)");
    const root = document.documentElement;
    const hideTimers = new Map<HTMLElement, number>();
    let scrollbar: ReturnType<typeof OverlayScrollbars> | undefined;
    let updateFrame = 0;
    const documentSize = new ResizeObserver(() => {
      window.cancelAnimationFrame(updateFrame);
      updateFrame = window.requestAnimationFrame(() => scrollbar?.update(true));
    });

    function onScroll(event: Event) {
      if (forcedColors.matches) return;
      const target = event.target === document ? root : event.target;
      if (!(target instanceof HTMLElement)) return;

      const timer = hideTimers.get(target);
      if (timer === undefined) target.dataset.scrollbarActive = "";
      else window.clearTimeout(timer);
      hideTimers.set(target, window.setTimeout(() => {
        delete target.dataset.scrollbarActive;
        hideTimers.delete(target);
      }, hideDelayMs));
    }

    function update() {
      documentSize.disconnect();
      window.cancelAnimationFrame(updateFrame);
      scrollbar?.destroy();
      scrollbar = forcedColors.matches ? undefined : OverlayScrollbars(document.body, {
        update: {
          // Body layout reflects changes in scrollable content without measuring every DOM mutation.
          ignoreMutation: () => true,
          elementEvents: null,
        },
        scrollbars: {
          theme: "pf-scrollbar-theme",
          // The library adds its own idle delay. Use the same clock as nested panels.
          autoHide: "never",
          clickScroll: "instant",
        },
      });
      root.removeAttribute("data-overlayscrollbars-initialize");
      if (scrollbar) documentSize.observe(document.body, { box: "border-box" });
    }

    // Wait for the first layout. Strict Mode may immediately tear this effect
    // down and mount it again, so never measure the document synchronously here.
    const initialFrame = window.requestAnimationFrame(update);
    document.addEventListener("scroll", onScroll, true);
    forcedColors.addEventListener("change", update);
    return () => {
      window.cancelAnimationFrame(initialFrame);
      document.removeEventListener("scroll", onScroll, true);
      forcedColors.removeEventListener("change", update);
      documentSize.disconnect();
      window.cancelAnimationFrame(updateFrame);
      for (const [element, timer] of hideTimers) {
        window.clearTimeout(timer);
        delete element.dataset.scrollbarActive;
      }
      scrollbar?.destroy();
    };
  }, []);

  return null;
}

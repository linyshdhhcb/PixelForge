"use client";

import { OverlayScrollbars } from "overlayscrollbars";
import { useEffect } from "react";

const hideDelayMs = 1000;

export function DocumentScrollbars() {
  useEffect(() => {
    const forcedColors = window.matchMedia("(forced-colors: active)");
    const root = document.documentElement;
    const nativeHideTimers = new Map<HTMLElement, number>();
    let scrollbar: ReturnType<typeof OverlayScrollbars> | undefined;
    let updateFrame = 0;
    const documentSize = new ResizeObserver(() => {
      window.cancelAnimationFrame(updateFrame);
      updateFrame = window.requestAnimationFrame(() => scrollbar?.update(true));
    });

    function onNativeScroll(event: Event) {
      const target = event.target;
      if (!(target instanceof HTMLElement) || !target.matches("textarea, .pf-navigation")) return;

      window.clearTimeout(nativeHideTimers.get(target));
      target.dataset.scrollbarActive = "";
      nativeHideTimers.set(target, window.setTimeout(() => {
        delete target.dataset.scrollbarActive;
        nativeHideTimers.delete(target);
      }, hideDelayMs));
    }

    function update() {
      root.toggleAttribute("data-native-scrollbar-auto-hide", !forcedColors.matches);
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
          autoHide: "scroll",
          autoHideDelay: hideDelayMs,
          clickScroll: "instant",
        },
      });
      if (scrollbar) documentSize.observe(document.body, { box: "border-box" });
    }

    update();
    document.addEventListener("scroll", onNativeScroll, true);
    forcedColors.addEventListener("change", update);
    return () => {
      document.removeEventListener("scroll", onNativeScroll, true);
      forcedColors.removeEventListener("change", update);
      documentSize.disconnect();
      window.cancelAnimationFrame(updateFrame);
      for (const [element, timer] of nativeHideTimers) {
        window.clearTimeout(timer);
        delete element.dataset.scrollbarActive;
      }
      root.removeAttribute("data-native-scrollbar-auto-hide");
      scrollbar?.destroy();
    };
  }, []);

  return null;
}

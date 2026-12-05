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
      scrollbar?.destroy();
      scrollbar = forcedColors.matches ? undefined : OverlayScrollbars(document.body, {
        scrollbars: {
          theme: "pf-scrollbar-theme",
          autoHide: "scroll",
          autoHideDelay: hideDelayMs,
          clickScroll: "instant",
        },
      });
    }

    update();
    document.addEventListener("scroll", onNativeScroll, true);
    forcedColors.addEventListener("change", update);
    return () => {
      document.removeEventListener("scroll", onNativeScroll, true);
      forcedColors.removeEventListener("change", update);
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

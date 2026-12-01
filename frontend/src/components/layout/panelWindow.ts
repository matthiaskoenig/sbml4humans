import { nextTick, onScopeDispose, shallowRef } from "vue";

import { observeTooltipDocument } from "@/directives/tooltip";

const windows = new Set<Window>();
export const panelWindowRevision = shallowRef(0);
/** Keep playback responsive when its original tab is behind a detached panel. */
export function panelAnimationWindow(): Window {
  if (!document.hidden) return window;
  return [...windows].find((view) => !view.closed && !view.document.hidden) ?? window;
}

/** Move the existing view into a same-origin window. Its reactive state and workers stay shared. */
export function usePanelWindow(title: () => string) {
  const target = shallowRef<HTMLElement | null>(null);
  const error = shallowRef("");
  let child: Window | null = null;
  let release: (() => void) | null = null;
  let trigger: HTMLElement | null = null;

  async function restore(close = true): Promise<void> {
    const previous = child;
    child = null;
    if (previous) windows.delete(previous);
    panelWindowRevision.value += 1;
    release?.();
    release = null;
    target.value = null;
    await nextTick();
    if (close && previous && !previous.closed) previous.close();
    trigger?.focus({ preventScroll: true });
    trigger = null;
  }

  async function open(button: HTMLElement): Promise<void> {
    if (child && !child.closed) {
      child.focus();
      return;
    }
    error.value = "";
    const popup = window.open("", "_blank", "popup,width=1100,height=850");
    if (!popup) {
      error.value = "Allow pop-ups for this page to open the panel in another window.";
      return;
    }
    trigger = button;
    child = popup;
    windows.add(popup);
    panelWindowRevision.value += 1;
    popup.opener = null;
    const source = document;
    const destination = popup.document;
    destination.open();
    destination.write("<!doctype html><html><head></head><body></body></html>");
    destination.close();
    destination.title = `${title()} · SBML4Humans`;
    const base = destination.createElement("base");
    base.href = source.baseURI;
    destination.head.append(base);
    const viewport = destination.createElement("meta");
    viewport.name = "viewport";
    viewport.content = "width=device-width, initial-scale=1";
    destination.head.append(viewport);
    const copied = new Map<Element, HTMLStyleElement>();
    function syncStyles(): void {
      const current = new Set(source.head.querySelectorAll('style, link[rel="stylesheet"]'));
      for (const [original, copy] of copied) {
        if (!current.has(original)) {
          copy.remove();
          copied.delete(original);
        }
      }
      for (const original of current) {
        const sheet = (original as HTMLStyleElement | HTMLLinkElement).sheet;
        if (!sheet) continue;
        const text = [...sheet.cssRules].map((rule) => rule.cssText).join("\n");
        const baseUrl = sheet.href || source.baseURI;
        const css = text.replace(
          /url\(\s*(?:"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'|([^)]*))\s*\)/gi,
          (_, double: string | undefined, single: string | undefined, bare: string | undefined) => {
            const url = (double ?? single ?? bare ?? "").trim();
            return url.startsWith("#")
              ? `url(${JSON.stringify(url)})`
              : `url(${JSON.stringify(new URL(url, baseUrl).href)})`;
          },
        );
        let copy = copied.get(original);
        if (!copy) {
          copy = destination.createElement("style");
          destination.head.append(copy);
          copied.set(original, copy);
        }
        if (copy.textContent !== css) copy.textContent = css;
      }
    }
    function syncTheme(): void {
      destination.documentElement.lang = source.documentElement.lang;
      destination.documentElement.className = source.documentElement.className;
      destination.documentElement.style.cssText = source.documentElement.style.cssText;
      destination.documentElement.dataset.theme = source.documentElement.dataset.theme;
    }
    syncTheme();
    destination.body.style.cssText = "margin:0;display:flex;height:100dvh;overflow:hidden";
    const root = destination.createElement("main");
    root.id = "app";
    root.style.cssText = "display:flex;flex:1;min-width:0;min-height:0";
    destination.body.append(root);
    const styles = new MutationObserver(syncStyles);
    const theme = new MutationObserver(syncTheme);
    theme.observe(source.documentElement, { attributes: true });
    const stopTooltip = observeTooltipDocument(destination);
    const closing = () => void restore(false);
    const visibility = () => document.dispatchEvent(new Event("visibilitychange"));
    const escape = (event: KeyboardEvent) => {
      if (
        event.key !== "Escape" ||
        event.defaultPrevented ||
        destination.querySelector(":popover-open, dialog[open]")
      )
        return;
      event.preventDefault();
      void restore();
    };
    popup.addEventListener("pagehide", closing);
    popup.addEventListener("keydown", escape);
    destination.addEventListener("visibilitychange", visibility);
    const closed = window.setInterval(() => {
      if (popup.closed) void restore(false);
    }, 500);
    release = () => {
      styles.disconnect();
      theme.disconnect();
      stopTooltip();
      source.head.removeEventListener("load", syncStyles, true);
      popup.removeEventListener("pagehide", closing);
      popup.removeEventListener("keydown", escape);
      destination.removeEventListener("visibilitychange", visibility);
      clearInterval(closed);
    };
    try {
      // Initialize the child before adopting live content. Loaded CSS is copied without refetching.
      popup.focus();
      await new Promise<void>((resolve) => {
        const timeout = setTimeout(resolve, 100);
        popup.requestAnimationFrame(() => {
          clearTimeout(timeout);
          resolve();
        });
      });
      if (child !== popup || popup.closed) return;
      syncStyles();
      source.head.addEventListener("load", syncStyles, true);
      styles.observe(source.head, { subtree: true, childList: true, characterData: true });
      if (child !== popup || popup.closed) return;
      target.value = root;
      popup.focus();
    } catch {
      if (child !== popup) return;
      await restore();
      error.value = "Panel styles could not be loaded. Try opening the window again.";
    }
  }
  const closeWithParent = () => child?.close();
  window.addEventListener("pagehide", closeWithParent);
  onScopeDispose(() => {
    release?.();
    child?.close();
    if (child) windows.delete(child);
    window.removeEventListener("pagehide", closeWithParent);
  });
  return { target, error, open, restore };
}

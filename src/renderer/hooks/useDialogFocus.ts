import { useEffect, type RefObject } from "react";

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])'
].join(", ");

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (element) =>
      !(element as HTMLButtonElement).disabled &&
      element.getAttribute("aria-hidden") !== "true" &&
      !element.closest('[aria-hidden="true"]')
  );
}

/** 弹窗打开时捕获键盘 Tab 焦点并在关闭时恢复进入前焦点 */
export function useDialogFocus(dialogRef: RefObject<HTMLElement | null>, active = true) {
  useEffect(() => {
    if (!active) return;
    const container = dialogRef.current;
    if (!container) return;

    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;

    if (!container.contains(document.activeElement)) {
      const autoFocusTarget = container.querySelector<HTMLElement>("[autofocus], [data-autofocus]");
      const focusables = getFocusableElements(container);
      const initialTarget = autoFocusTarget ?? focusables[0] ?? container;
      if (initialTarget === container && !container.hasAttribute("tabindex")) {
        container.setAttribute("tabindex", "-1");
      }
      initialTarget.focus({ preventScroll: true });
    }

    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Tab" || !container) return;
      const focusables = getFocusableElements(container);
      if (focusables.length === 0) {
        event.preventDefault();
        if (!container.hasAttribute("tabindex")) container.setAttribute("tabindex", "-1");
        container.focus({ preventScroll: true });
        return;
      }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const current = document.activeElement instanceof HTMLElement ? document.activeElement : null;

      if (event.shiftKey) {
        if (!current || current === first || !container.contains(current)) {
          event.preventDefault();
          last.focus({ preventScroll: true });
        }
      } else if (!current || current === last || !container.contains(current)) {
        event.preventDefault();
        first.focus({ preventScroll: true });
      }
    }

    container.addEventListener("keydown", onKeyDown);
    return () => {
      container.removeEventListener("keydown", onKeyDown);
      if (previousFocus && previousFocus.isConnected && previousFocus !== document.body) {
        const current = document.activeElement;
        if (!current || current === document.body || container.contains(current)) {
          previousFocus.focus({ preventScroll: true });
        }
      }
    };
  }, [dialogRef, active]);
}

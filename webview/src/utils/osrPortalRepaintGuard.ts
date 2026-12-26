import { useEffect } from 'react';
import { forceWebviewRepaint } from './forceWebviewRepaint';

/** Explicit opt-in attribute for layers that must repaint on unmount. */
export const OSR_REPAINT_ON_UNMOUNT_ATTR = 'data-osr-repaint-on-unmount';

/**
 * Class-name tokens that identify a modal scrim / floating layer. A
 * word-boundary match keeps the whole hyphenated token together so e.g.
 * `confirm-dialog-overlay`, `qm-view-overlay`, `context-menu`, or
 * `preview-backdrop` all qualify.
 *
 * Unmount-triggered floating layers are matched precisely: `popover`,
 * `popconfirm`, `selector-dropdown` and `dropdown-menu` are conditionally
 * mounted on click and would otherwise leave a stale OSR framebuffer region.
 * `tooltip` and a bare `menu` are deliberately NOT matched — always-present
 * `:hover` tooltips (`.token-tooltip`, `.copy-tooltip`) and sidebar rows
 * (`.settings-menu-item`) would otherwise trigger high-frequency micro-repaints
 * on ordinary pointer movement.
 */
const OVERLAY_CLASS_RE =
  /\b[\w-]*(?:overlay|dialog|modal|backdrop|context-menu|preview|popover|popconfirm|selector-dropdown|completion-dropdown|dropdown-menu)[\w-]*\b/i;

function hasOverlaySemantics(element: Element): boolean {
  if (element.hasAttribute(OSR_REPAINT_ON_UNMOUNT_ATTR)) return true;
  const role = element.getAttribute('role');
  if (role === 'dialog' || role === 'alertdialog') return true;
  if (element.getAttribute('aria-modal') === 'true') return true;
  const className = element.getAttribute('class');
  return Boolean(className && OVERLAY_CLASS_RE.test(className));
}

/**
 * Returns true when `node` is (or contains) a modal scrim / floating layer
 * whose removal from the DOM can leave a stale JCEF OSR framebuffer region.
 */
export function isOsrOverlayNode(node: Node): boolean {
  if (typeof Element === 'undefined' || !(node instanceof Element)) return false;
  if (hasOverlaySemantics(node)) return true;
  const descendants = node.querySelectorAll('*');
  for (let i = 0; i < descendants.length; i += 1) {
    if (hasOverlaySemantics(descendants[i])) return true;
  }
  return false;
}

/**
 * Watches `document.body` for removed overlay/dialog/modal subtrees and nudges
 * JCEF OSR to drop stale framebuffer regions after the unmount commits.
 * `forceWebviewRepaint` coalesces repeated triggers within the same frame, so
 * every matching removal can safely request a repaint.
 */
export function useOsrPortalRepaintGuard(): void {
  useEffect(() => {
    if (
      typeof document === 'undefined' ||
      !document.body ||
      typeof MutationObserver === 'undefined'
    ) {
      return;
    }

    const observer = new MutationObserver((mutations) => {
      let overlayRemoved = false;
      for (const mutation of mutations) {
        for (let i = 0; i < mutation.removedNodes.length; i += 1) {
          if (isOsrOverlayNode(mutation.removedNodes[i])) {
            overlayRemoved = true;
            break;
          }
        }
        if (overlayRemoved) break;
      }
      if (overlayRemoved) {
        forceWebviewRepaint('overlay-unmount');
      }
    });

    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, []);
}

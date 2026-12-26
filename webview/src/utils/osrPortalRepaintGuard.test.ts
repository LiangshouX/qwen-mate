import { createElement } from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { forceWebviewRepaint } from './forceWebviewRepaint';
import {
  isOsrOverlayNode,
  OSR_REPAINT_ON_UNMOUNT_ATTR,
  useOsrPortalRepaintGuard,
} from './osrPortalRepaintGuard';

vi.mock('./forceWebviewRepaint', () => ({
  forceWebviewRepaint: vi.fn(),
}));

function GuardHarness() {
  useOsrPortalRepaintGuard();
  return null;
}

/** Let the MutationObserver callback run after a DOM removal. */
async function flushMutationObservers(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

describe('osrPortalRepaintGuard', () => {
  beforeEach(() => {
    vi.mocked(forceWebviewRepaint).mockClear();
    document.body.innerHTML = '';
  });

  afterEach(() => {
    cleanup();
    document.body.innerHTML = '';
    vi.mocked(forceWebviewRepaint).mockClear();
  });

  it('repaints after unmounting a role="dialog" layer and its role="alertdialog" sibling', async () => {
    render(createElement(GuardHarness));

    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    document.body.appendChild(dialog);
    dialog.remove();
    await flushMutationObservers();
    expect(forceWebviewRepaint).toHaveBeenCalledWith('overlay-unmount');

    vi.mocked(forceWebviewRepaint).mockClear();

    const alertDialog = document.createElement('div');
    alertDialog.setAttribute('role', 'alertdialog');
    document.body.appendChild(alertDialog);
    alertDialog.remove();
    await flushMutationObservers();
    expect(forceWebviewRepaint).toHaveBeenCalledWith('overlay-unmount');
  });

  it('repaints for aria-modal="true" and explicit data-osr-repaint-on-unmount layers', async () => {
    render(createElement(GuardHarness));

    const modal = document.createElement('section');
    modal.setAttribute('aria-modal', 'true');
    document.body.appendChild(modal);
    modal.remove();
    await flushMutationObservers();
    expect(forceWebviewRepaint).toHaveBeenCalledWith('overlay-unmount');

    vi.mocked(forceWebviewRepaint).mockClear();

    const explicit = document.createElement('div');
    explicit.setAttribute(OSR_REPAINT_ON_UNMOUNT_ATTR, '');
    document.body.appendChild(explicit);
    explicit.remove();
    await flushMutationObservers();
    expect(forceWebviewRepaint).toHaveBeenCalledWith('overlay-unmount');
  });

  it('repaints when a removed subtree contains an overlay-class descendant', async () => {
    render(createElement(GuardHarness));

    const host = document.createElement('div');
    const scrim = document.createElement('div');
    scrim.className = 'confirm-dialog-overlay';
    host.appendChild(scrim);
    const menu = document.createElement('div');
    menu.className = 'context-menu';
    host.appendChild(menu);
    document.body.appendChild(host);

    host.remove();
    await flushMutationObservers();

    expect(forceWebviewRepaint).toHaveBeenCalledWith('overlay-unmount');
  });

  it('does not repaint for ordinary content removals', async () => {
    render(createElement(GuardHarness));

    const row = document.createElement('div');
    row.className = 'message-row';
    row.textContent = 'hello';
    document.body.appendChild(row);
    row.remove();
    await flushMutationObservers();

    expect(forceWebviewRepaint).not.toHaveBeenCalled();
  });

  it.each([
    'selector-dropdown',
    'completion-dropdown',
    'dropdown-menu',
    'status-panel-popover',
    'file-context-confirm-popover',
    'inline-popconfirm',
  ])('repaints after unmounting the floating layer class .%s', async (className) => {
    render(createElement(GuardHarness));

    const layer = document.createElement('div');
    layer.className = className;
    document.body.appendChild(layer);
    layer.remove();
    await flushMutationObservers();

    expect(forceWebviewRepaint).toHaveBeenCalledWith('overlay-unmount');
  });

  it.each([
    'token-tooltip',
    'copy-tooltip',
    'settings-menu-item',
  ])('never repaints when hover tooltip or settings menu class .%s unmounts', async (className) => {
    render(createElement(GuardHarness));

    const node = document.createElement('div');
    node.className = className;
    document.body.appendChild(node);
    node.remove();
    await flushMutationObservers();

    expect(forceWebviewRepaint).not.toHaveBeenCalled();
  });

  it('stops observing after the hook unmounts', async () => {
    const { unmount } = render(createElement(GuardHarness));
    unmount();

    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    document.body.appendChild(dialog);
    dialog.remove();
    await flushMutationObservers();

    expect(forceWebviewRepaint).not.toHaveBeenCalled();
  });

  it('classifies overlay nodes by semantics and class-name token', () => {
    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    expect(isOsrOverlayNode(dialog)).toBe(true);

    const preview = document.createElement('div');
    preview.className = 'qm-preview-backdrop';
    expect(isOsrOverlayNode(preview)).toBe(true);

    const plain = document.createElement('span');
    plain.className = 'message-row';
    expect(isOsrOverlayNode(plain)).toBe(false);

    for (const className of [
      'selector-dropdown',
      'completion-dropdown',
      'dropdown-menu',
      'status-panel-popover',
      'file-context-confirm-popover',
      'inline-popconfirm',
    ]) {
      const floating = document.createElement('div');
      floating.className = className;
      expect(isOsrOverlayNode(floating)).toBe(true);
    }

    for (const className of ['token-tooltip', 'copy-tooltip', 'settings-menu-item']) {
      const hoverOnly = document.createElement('div');
      hoverOnly.className = className;
      expect(isOsrOverlayNode(hoverOnly)).toBe(false);
    }

    const text = document.createTextNode('plain text');
    expect(isOsrOverlayNode(text)).toBe(false);
  });
});

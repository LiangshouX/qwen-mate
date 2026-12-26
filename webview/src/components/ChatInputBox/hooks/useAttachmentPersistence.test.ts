import { renderHook, act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Attachment } from '../types.js';
import { ATTACHMENTS_DRAFT_KEY, useAttachmentPersistence } from './useAttachmentPersistence.js';

function createStorage(): Storage {
  const store: Record<string, string> = {};
  return {
    getItem(key: string) {
      return Object.prototype.hasOwnProperty.call(store, key) ? store[key] : null;
    },
    setItem(key: string, value: string) {
      store[key] = String(value);
    },
    removeItem(key: string) {
      delete store[key];
    },
    clear() {
      for (const key of Object.keys(store)) delete store[key];
    },
    key(index: number) {
      return Object.keys(store)[index] ?? null;
    },
    get length() {
      return Object.keys(store).length;
    },
  };
}

const attachment = (id: string, fileName: string): Attachment => ({
  id,
  fileName,
  mediaType: 'image/png',
  data: `data-${id}`,
});

describe('useAttachmentPersistence tab isolation', () => {
  let tabAStorage: Storage;
  let tabBStorage: Storage;
  let legacyStorage: Storage;

  beforeEach(() => {
    tabAStorage = createStorage();
    tabBStorage = createStorage();
    legacyStorage = createStorage();
    legacyStorage.setItem(ATTACHMENTS_DRAFT_KEY, JSON.stringify([attachment('legacy', 'legacy.png')]));
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      value: legacyStorage,
    });
    Object.defineProperty(window, 'sessionStorage', {
      configurable: true,
      value: tabAStorage,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('stores drafts in sessionStorage and ignores shared localStorage drafts', () => {
    const onRestore = vi.fn();
    const { rerender } = renderHook(
      ({ attachments }) => useAttachmentPersistence({
        attachments,
        isControlled: false,
        onRestore,
      }),
      { initialProps: { attachments: [] as Attachment[] } }
    );

    expect(onRestore).not.toHaveBeenCalled();

    rerender({ attachments: [attachment('a1', 'a1.png')] });

    expect(tabAStorage.getItem(ATTACHMENTS_DRAFT_KEY)).toBe(JSON.stringify([attachment('a1', 'a1.png')]));
    expect(legacyStorage.getItem(ATTACHMENTS_DRAFT_KEY)).toBe(
      JSON.stringify([attachment('legacy', 'legacy.png')])
    );
  });

  it('keeps two tab instances isolated when one saves and the other clears its draft', () => {
    const restoreTabA = vi.fn();
    const tabA = renderHook(
      ({ attachments }) => useAttachmentPersistence({
        attachments,
        isControlled: false,
        onRestore: restoreTabA,
      }),
      { initialProps: { attachments: [] as Attachment[] } }
    );
    tabA.rerender({ attachments: [attachment('a1', 'a1.png')] });
    tabA.unmount();

    // Simulate a second independent JBCefBrowser tab: fresh sessionStorage.
    Object.defineProperty(window, 'sessionStorage', {
      configurable: true,
      value: tabBStorage,
    });

    const restoreTabB = vi.fn();
    const tabB = renderHook(
      ({ attachments }) => useAttachmentPersistence({
        attachments,
        isControlled: false,
        onRestore: restoreTabB,
      }),
      { initialProps: { attachments: [] as Attachment[] } }
    );
    expect(restoreTabB).not.toHaveBeenCalled();

    tabB.rerender({ attachments: [attachment('b1', 'b1.png')] });
    expect(tabBStorage.getItem(ATTACHMENTS_DRAFT_KEY)).toBe(JSON.stringify([attachment('b1', 'b1.png')]));

    act(() => {
      tabB.result.current.clearDraft();
    });
    expect(tabBStorage.getItem(ATTACHMENTS_DRAFT_KEY)).toBeNull();
    expect(tabAStorage.getItem(ATTACHMENTS_DRAFT_KEY)).toBe(JSON.stringify([attachment('a1', 'a1.png')]));
  });

  it('restores a saved draft when the same tab remounts', () => {
    tabAStorage.setItem(ATTACHMENTS_DRAFT_KEY, JSON.stringify([attachment('a1', 'a1.png')]));
    const onRestore = vi.fn();
    renderHook(
      ({ attachments }) => useAttachmentPersistence({
        attachments,
        isControlled: false,
        onRestore,
      }),
      { initialProps: { attachments: [] as Attachment[] } }
    );

    expect(onRestore).toHaveBeenCalledWith([attachment('a1', 'a1.png')]);
  });
});

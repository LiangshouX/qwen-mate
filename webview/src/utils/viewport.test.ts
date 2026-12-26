import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { getAppViewport, getLogicalOffsetTop } from './viewport';

function rect(top: number, left: number, width: number, height: number): DOMRect {
  return {
    top,
    left,
    width,
    height,
    right: left + width,
    bottom: top + height,
    x: left,
    y: top,
    toJSON: () => ({}),
  } as DOMRect;
}

describe('viewport', () => {
  let appEl: HTMLElement;

  beforeEach(() => {
    appEl = document.createElement('div');
    appEl.id = 'app';
    document.body.appendChild(appEl);
  });

  afterEach(() => {
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  const makeEl = (top: number, left = 0) => {
    const el = document.createElement('div');
    vi.spyOn(el, 'getBoundingClientRect').mockReturnValue(rect(top, left, 0, 0));
    return el;
  };

  it('returns the raw delta without applying any #app zoom compensation', () => {
    const node = makeEl(200);
    const container = makeEl(50);
    expect(getLogicalOffsetTop(node, container)).toBe(150);
  });

  it('uses the #app bounding rect as the viewport reference', () => {
    vi.spyOn(appEl, 'getBoundingClientRect').mockReturnValue(rect(0, 0, 800, 1000));
    expect(getAppViewport()).toEqual({ width: 800, height: 1000, top: 0, left: 0 });
  });
});

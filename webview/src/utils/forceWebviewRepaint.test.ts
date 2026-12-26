import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { forceWebviewRepaint } from './forceWebviewRepaint';
import {
  advanceSurfaceDamagePulse,
  beginSurfaceDamagePulse,
  cancelSurfaceDamagePulse,
  finishSurfaceDamagePulse,
} from './surfaceDamagePulse';

const FONT_SCALES = ['0.8', '0.9', '1.0', '1.1', '1.2', '1.4'];

describe('forceWebviewRepaint', () => {
  let rafQueue: FrameRequestCallback[] = [];
  let bridgeMessages: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.useFakeTimers();
    rafQueue = [];
    bridgeMessages = vi.fn();
    window.sendToJava = bridgeMessages;
    document.body.innerHTML = '<div id="app" style="zoom: 1.4"></div>';
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      rafQueue.push(cb);
      return rafQueue.length;
    });
  });

  afterEach(() => {
    cancelSurfaceDamagePulse('strict-attempt');
    delete window.sendToJava;
    document.body.innerHTML = '';
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  /** Drain the queued rAF callbacks (the util uses a double rAF). */
  const flushRaf = () => {
    while (rafQueue.length > 0) {
      const cb = rafQueue.shift()!;
      cb(0);
    }
  };

  it.each(FONT_SCALES)('clears #app zoom and requests native surface invalidation at font scale %s', (scale) => {
    document.documentElement.style.setProperty('--font-scale', scale);
    const app = document.getElementById('app') as HTMLElement;
    expect(app.style.getPropertyValue('zoom')).toBe('1.4');
    const dispatchSpy = vi.spyOn(window, 'dispatchEvent').mockReturnValue(true);

    forceWebviewRepaint(`font-scale-${scale}`);

    // The invalidation is deferred until React finishes its unmount/reflow (double rAF).
    expect(bridgeMessages).not.toHaveBeenCalled();
    expect(dispatchSpy).not.toHaveBeenCalled();

    flushRaf();

    expect(app.style.zoom).toBe('');
    expect(app.style.getPropertyValue('zoom')).toBe('');
    expect(bridgeMessages).toHaveBeenCalledWith(`request_surface_invalidate:font-scale-${scale}`);
    const resizeDispatched = dispatchSpy.mock.calls.some(
      ([evt]) => evt instanceof Event && evt.type === 'resize'
    );
    expect(resizeDispatched).toBe(true);
  });

  it('invokes the completion callback once after repaint instead of when scheduled', () => {
    const onRepaint = vi.fn();
    forceWebviewRepaint('history-render-complete', onRepaint);

    expect(onRepaint).not.toHaveBeenCalled();
    flushRaf();
    expect(onRepaint).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(50);
    expect(onRepaint).toHaveBeenCalledTimes(1);
  });

  it('is a no-op and does not throw when #app is missing', () => {
    document.body.innerHTML = '';
    const dispatchSpy = vi.spyOn(window, 'dispatchEvent');

    expect(() => {
      forceWebviewRepaint();
      flushRaf();
    }).not.toThrow();
    expect(dispatchSpy).not.toHaveBeenCalled();
    expect(bridgeMessages).not.toHaveBeenCalled();
  });

  it('uses a timer fallback when JCEF does not deliver animation frames', () => {
    const app = document.getElementById('app') as HTMLElement;
    const dispatchSpy = vi.spyOn(window, 'dispatchEvent').mockReturnValue(true);

    forceWebviewRepaint('tab-activated');
    vi.advanceTimersByTime(50);

    expect(app.style.zoom).toBe('');
    expect(bridgeMessages).toHaveBeenCalledWith('request_surface_invalidate:tab-activated');
    expect(dispatchSpy).toHaveBeenCalledWith(expect.objectContaining({ type: 'resize' }));
  });

  it('keeps #app zoom cleared across repeated repaints', () => {
    const app = document.getElementById('app') as HTMLElement;

    forceWebviewRepaint('first-activation');
    flushRaf();
    expect(app.style.zoom).toBe('');

    app.style.setProperty('zoom', '1.2');
    forceWebviewRepaint('second-activation');
    flushRaf();
    expect(app.style.zoom).toBe('');
    expect(bridgeMessages).toHaveBeenCalledWith('request_surface_invalidate:first-activation');
    expect(bridgeMessages).toHaveBeenCalledWith('request_surface_invalidate:second-activation');
  });

  it('silently degrades without a Java bridge while still dispatching resize', () => {
    delete window.sendToJava;
    const app = document.getElementById('app') as HTMLElement;
    const dispatchSpy = vi.spyOn(window, 'dispatchEvent').mockReturnValue(true);

    expect(() => {
      forceWebviewRepaint('browser-only');
      flushRaf();
    }).not.toThrow();
    expect(app.style.zoom).toBe('');
    expect(dispatchSpy).toHaveBeenCalledWith(expect.objectContaining({ type: 'resize' }));
  });

  it('coalesces generic repaints until a strict two-frame pulse has finished', async () => {
    const app = document.getElementById('app') as HTMLElement;
    app.style.setProperty('zoom', '1.2');
    const firstCallback = vi.fn();
    const secondCallback = vi.fn();

    expect(beginSurfaceDamagePulse('strict-attempt')).toBe(true);
    bridgeMessages.mockClear();
    forceWebviewRepaint('dialog-close', firstCallback);
    forceWebviewRepaint('tab-activated', secondCallback);
    expect(bridgeMessages).not.toHaveBeenCalled();

    expect(advanceSurfaceDamagePulse('strict-attempt')).toBe(true);
    expect(finishSurfaceDamagePulse('strict-attempt')).toBe(true);
    await Promise.resolve();
    flushRaf();
    vi.advanceTimersByTime(50);

    expect(app.style.zoom).toBe('');
    expect(bridgeMessages).toHaveBeenCalledWith('request_surface_invalidate:dialog-close');
    expect(firstCallback).toHaveBeenCalledTimes(1);
    expect(secondCallback).toHaveBeenCalledTimes(1);
  });

  it('rechecks ownership when a pulse begins after generic repaint scheduling', async () => {
    const app = document.getElementById('app') as HTMLElement;

    forceWebviewRepaint('scheduled-before-pulse');
    expect(beginSurfaceDamagePulse('strict-attempt')).toBe(true);
    flushRaf();
    vi.advanceTimersByTime(50);

    expect(bridgeMessages).not.toHaveBeenCalledWith(
      expect.stringContaining('request_surface_invalidate:scheduled-before-pulse')
    );
    expect(advanceSurfaceDamagePulse('strict-attempt')).toBe(true);
    expect(finishSurfaceDamagePulse('strict-attempt')).toBe(true);
    await Promise.resolve();
    flushRaf();
    vi.advanceTimersByTime(50);

    expect(bridgeMessages).toHaveBeenCalledWith('request_surface_invalidate:scheduled-before-pulse');
    expect(app.style.zoom).toBe('');
  });
});

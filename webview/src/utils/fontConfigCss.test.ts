import { beforeEach, describe, expect, it } from 'vitest';
import {
  applyResolvedFontConfig,
  CODE_FONT_FALLBACK_STACK,
  ensureModernPresetFontConfig,
  FONT_FACE_STYLE_ID_PREFIX,
  MODERN_PRESET_CODE_FONT_URL,
  MODERN_PRESET_UI_FONT_URL,
  resetFontConfigCssForTests,
  UI_FONT_FALLBACK_STACK,
} from './fontConfigCss';

const getStyleElement = (kind: 'ui' | 'code') =>
  document.getElementById(`${FONT_FACE_STYLE_ID_PREFIX}${kind}`) as HTMLStyleElement | null;

beforeEach(() => {
  resetFontConfigCssForTests();
});

describe('fontConfigCss', () => {
  it('injects modernPreset ui woff2 @font-face and the tuned CJK fallback stack', () => {
    applyResolvedFontConfig('ui', {
      mode: 'modernPreset',
      effectiveMode: 'modernPreset',
      fontFamily: 'QwenMate Geist Sans',
      displayName: 'Geist Sans',
      fontUrl: MODERN_PRESET_UI_FONT_URL,
      fontFormat: 'woff2',
    });

    const styleEl = getStyleElement('ui');
    expect(styleEl).toBeTruthy();
    expect(styleEl?.textContent).toContain('@font-face');
    expect(styleEl?.textContent).toContain("font-family: 'QwenMate Geist Sans'");
    expect(styleEl?.textContent).toContain(
      `url("https://qwen-mate-font.local/builtin/Geist-Variable.woff2?v=1.10.0")`,
    );
    expect(styleEl?.textContent).toContain("format('woff2')");
    expect(styleEl?.textContent).toContain('font-weight: 100 900');

    const uiVar = document.documentElement.style.getPropertyValue('--font-ui');
    expect(uiVar).toContain("'QwenMate Geist Sans'");
    expect(uiVar).toContain("'Geist Variable'");
    expect(uiVar).toContain("'HarmonyOS Sans SC'");
    expect(uiVar).toContain("'MiSans'");
    expect(uiVar).toContain("'PingFang SC'");
    expect(uiVar).toContain("'Microsoft YaHei UI'");
    expect(uiVar).toContain('system-ui, sans-serif');
    expect(UI_FONT_FALLBACK_STACK).toContain("'HarmonyOS Sans SC'");
  });

  it('injects modernPreset code woff2 @font-face and the code fallback stack', () => {
    applyResolvedFontConfig('code', {
      mode: 'modernPreset',
      effectiveMode: 'modernPreset',
      fontFamily: 'QwenMate Geist Mono',
      displayName: 'Geist Mono',
      fontUrl: MODERN_PRESET_CODE_FONT_URL,
      fontFormat: 'woff2',
    });

    const styleEl = getStyleElement('code');
    expect(styleEl).toBeTruthy();
    expect(styleEl?.textContent).toContain("font-family: 'QwenMate Geist Mono'");
    expect(styleEl?.textContent).toContain(
      `url("https://qwen-mate-font.local/builtin/GeistMono-Variable.woff2?v=1.10.0")`,
    );
    expect(styleEl?.textContent).toContain("format('woff2')");

    const codeVar = document.documentElement.style.getPropertyValue('--font-code');
    expect(codeVar).toContain("'QwenMate Geist Mono'");
    expect(codeVar).toContain("'Geist Mono Variable'");
    expect(codeVar).toContain("'JetBrains Mono'");
    expect(codeVar).toContain("'Cascadia Code'");
    expect(codeVar).toContain("'Fira Code'");
    expect(codeVar).toContain("'Consolas'");
    expect(codeVar).toContain('monospace');
    expect(CODE_FONT_FALLBACK_STACK).toContain("'JetBrains Mono'");
  });

  it('accepts a JSON string payload and updates the existing style element in place', () => {
    applyResolvedFontConfig(
      'ui',
      JSON.stringify({
        mode: 'customFile',
        fontFamily: 'My UI Font',
        fontUrl: 'https://qwen-mate-font.local/custom/first.woff2',
        fontFormat: 'woff2',
      }),
    );
    const first = getStyleElement('ui');
    expect(first?.textContent).toContain('first.woff2');

    applyResolvedFontConfig('ui', {
      mode: 'customFile',
      fontFamily: 'My UI Font',
      fontUrl: 'https://qwen-mate-font.local/custom/second.ttf',
      fontFormat: 'ttf',
    });

    const updated = getStyleElement('ui');
    expect(updated).toBe(first);
    expect(document.querySelectorAll(`#${FONT_FACE_STYLE_ID_PREFIX}ui`).length).toBe(1);
    expect(updated?.textContent).toContain('second.ttf');
    expect(updated?.textContent).toContain("format('truetype')");
    expect(updated?.textContent).not.toContain('first.woff2');
  });

  it('passes data:font/woff2;base64 URI through to @font-face verbatim (no query string / host rewrite)', () => {
    const dataUri = 'data:font/woff2;base64,d09GMgABAAAAAAQ0AA8AAAAAC0wAAAQdAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
    applyResolvedFontConfig('ui', {
      mode: 'modernPreset',
      effectiveMode: 'modernPreset',
      fontFamily: 'QwenMate Geist Sans',
      fontUrl: dataUri,
      fontFormat: 'woff2',
    });

    const styleEl = getStyleElement('ui');
    expect(styleEl?.textContent).toContain('@font-face');
    expect(styleEl?.textContent).toContain(`url("${dataUri}")`);
    expect(styleEl?.textContent).toContain('format("woff2")');
    expect(styleEl?.textContent).not.toContain('?v=');
    expect(styleEl?.textContent).not.toContain('qwen-mate-font.local');
    expect(styleEl?.textContent).not.toContain('blob:');
  });

  it('keeps the base64 payload byte-identical and derives format from the data: mime when fontFormat is absent', () => {
    const dataUri = 'data:font/woff2;base64,d09GMgABAAAA+CWl/+==';
    applyResolvedFontConfig('code', {
      mode: 'customFile',
      fontFamily: 'Custom Mono',
      fontUrl: dataUri,
    });

    const styleEl = getStyleElement('code');
    expect(styleEl?.textContent).toContain(`url("${dataUri}")`);
    expect(styleEl?.textContent).toContain('format("woff2")');
    expect(styleEl?.textContent).not.toContain('?v=');
  });

  it('clears the @font-face rule when payload has no webfont source but keeps the font stack', () => {
    applyResolvedFontConfig('ui', {
      mode: 'followEditor',
      effectiveMode: 'followEditor',
      fontFamily: 'JetBrains Mono',
    });

    const styleEl = getStyleElement('ui');
    expect(styleEl?.textContent).toBe('');
    const uiVar = document.documentElement.style.getPropertyValue('--font-ui');
    expect(uiVar).toContain("'JetBrains Mono'");
    expect(uiVar).toContain("'PingFang SC'");
  });

  it('ensureModernPresetFontConfig injects both modernPreset faces once', () => {
    ensureModernPresetFontConfig();
    ensureModernPresetFontConfig();

    const ui = getStyleElement('ui');
    const code = getStyleElement('code');
    expect(ui?.textContent).toContain('Geist-Variable.woff2?v=1.10.0');
    expect(ui?.textContent).toContain("format('woff2')");
    expect(code?.textContent).toContain('GeistMono-Variable.woff2?v=1.10.0');
    expect(code?.textContent).toContain("format('woff2')");
    expect(document.querySelectorAll('style[id^="qwenmate-font-face-"]').length).toBe(2);
    expect(document.documentElement.style.getPropertyValue('--font-ui')).toContain('HarmonyOS Sans SC');
  });
});

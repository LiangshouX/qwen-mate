import { beforeEach, describe, expect, it } from 'vitest';
import {
  applyAppearanceColorsToDom,
  computeBubbleContrastTokens,
  computeRelativeLuminance,
  loadAppearanceColorsV2,
  PRECISION_STUDIO_BG_PRESETS,
  PRECISION_STUDIO_BUBBLE_PRESETS,
  saveAppearanceColorsV2,
  STORAGE_KEY_APPEARANCE_COLORS_V2,
  type AppearanceColorsV2,
} from './appearanceColors';

function contrastRatio(first: string, second: string): number {
  const a = computeRelativeLuminance(first);
  const b = computeRelativeLuminance(second);
  const lighter = Math.max(a, b);
  const darker = Math.min(a, b);
  return (lighter + 0.05) / (darker + 0.05);
}

const emptyColors = (): AppearanceColorsV2 => ({
  dark: { chatBg: '', chatBar: '', userBubble: '' },
  light: { chatBg: '', chatBar: '', userBubble: '' },
});

beforeEach(() => {
  localStorage.clear();
  document.documentElement.removeAttribute('style');
});

describe('appearanceColors — WCAG adaptive contrast engine', () => {
  it('computes standard WCAG relative luminance', () => {
    expect(computeRelativeLuminance('#000000')).toBeCloseTo(0, 5);
    expect(computeRelativeLuminance('#ffffff')).toBeCloseTo(1, 5);
    expect(computeRelativeLuminance('#1a7f37')).toBeGreaterThan(0.1);
    expect(computeRelativeLuminance('#1a7f37')).toBeLessThan(0.24);
  });

  it('gives deep green #1a7f37 bright white #F8FAFC text with >= 4.5:1 contrast', () => {
    const tokens = computeBubbleContrastTokens('#1a7f37');
    expect(tokens.text).toBe('#F8FAFC');
    expect(tokens.codeText).toBe('#F8FAFC');
    expect(tokens.codeBg).toMatch(/rgba\(255,\s*255,\s*255/);
    expect(contrastRatio('#1a7f37', tokens.text)).toBeGreaterThanOrEqual(4.5);
  });

  it('gives light indigo #EEF2FF deep slate #0F172A text in the dark theme slot', () => {
    const tokens = computeBubbleContrastTokens('#EEF2FF');
    expect(tokens.text).toBe('#0F172A');
    expect(tokens.codeText).toBe('#0F172A');
    expect(tokens.codeBg).toMatch(/rgba\(15,\s*23,\s*42/);
    expect(contrastRatio('#EEF2FF', tokens.text)).toBeGreaterThanOrEqual(4.5);

    const colors = emptyColors();
    colors.dark.userBubble = '#EEF2FF';
    applyAppearanceColorsToDom(colors, 'dark');
    expect(document.documentElement.style.getPropertyValue('--color-message-user-text')).toBe('#0F172A');
    expect(document.documentElement.style.getPropertyValue('--color-message-user-bg')).toBe('#eef2ff');
  });

  it('gives #1a7f37 bright white text when applied in the light theme slot', () => {
    const colors = emptyColors();
    colors.light.userBubble = '#1a7f37';
    applyAppearanceColorsToDom(colors, 'light');
    expect(document.documentElement.style.getPropertyValue('--color-message-user-text')).toBe('#F8FAFC');
  });
});

describe('appearanceColors — dual-slot storage and legacy migration', () => {
  it('round-trips a saved v2 payload per theme slot', () => {
    const colors: AppearanceColorsV2 = {
      dark: { chatBg: '#0f172a', chatBar: '#1e293b', userBubble: '#312e81' },
      light: { chatBg: '#f8fafc', chatBar: '#e2e8f0', userBubble: '#eef2ff' },
    };
    saveAppearanceColorsV2(colors);
    expect(loadAppearanceColorsV2()).toEqual(colors);
  });

  it('cleanses dirty legacy defaults (#005fb8 / #1e1e1e / #0078d4 ...) to empty strings', () => {
    localStorage.setItem('chatBgColor', '#1e1e1e');
    localStorage.setItem('userMsgColor', '#005fb8');
    localStorage.setItem('chatBarColor', '#0078d4');

    const migrated = loadAppearanceColorsV2();
    expect(migrated).toEqual(emptyColors());
    const persisted = JSON.parse(localStorage.getItem(STORAGE_KEY_APPEARANCE_COLORS_V2) as string);
    expect(persisted.dark.userBubble).toBe('');
    expect(persisted.light.chatBg).toBe('');
  });

  it('cleanses every legacy dirty default token', () => {
    for (const dirty of ['#1e1e1e', '#252526', '#005fb8', '#0078d4', '#ffffff', '#f3f3f3']) {
      localStorage.clear();
      localStorage.setItem('userMsgColor', dirty);
      const migrated = loadAppearanceColorsV2();
      expect(migrated.dark.userBubble).toBe('');
      expect(migrated.light.userBubble).toBe('');
    }
  });

  it('migrates a real legacy custom bubble into both slots once', () => {
    localStorage.setItem('userMsgColor', '#1A7F37');
    const migrated = loadAppearanceColorsV2();
    expect(migrated.dark.userBubble).toBe('#1a7f37');
    expect(migrated.light.userBubble).toBe('#1a7f37');
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY_APPEARANCE_COLORS_V2) as string)).toEqual(migrated);
  });
});

describe('appearanceColors — DOM application and theme brightness guard', () => {
  it('removes every inline --color-message-user-* override when the slot is empty', () => {
    const colors = emptyColors();
    colors.light.userBubble = '#1a7f37';
    applyAppearanceColorsToDom(colors, 'light');
    const root = document.documentElement;
    expect(root.style.getPropertyValue('--color-message-user-bg')).toBe('#1a7f37');

    applyAppearanceColorsToDom(emptyColors(), 'light');
    expect(root.style.getPropertyValue('--color-message-user-bg')).toBe('');
    expect(root.style.getPropertyValue('--color-message-user-text')).toBe('');
    expect(root.style.getPropertyValue('--color-message-user-border')).toBe('');
    expect(root.style.getPropertyValue('--color-message-user-code-bg')).toBe('');
    expect(root.style.getPropertyValue('--color-message-user-code-text')).toBe('');
    expect(root.style.getPropertyValue('--color-message-user-code-border')).toBe('');
    expect(root.style.getPropertyValue('--bg-chat')).toBe('');
  });

  it('rejects a dark chat background in the light theme and a light one in the dark theme', () => {
    const colors = emptyColors();
    colors.light.chatBg = '#13151a';
    colors.light.chatBar = '#13151a';
    applyAppearanceColorsToDom(colors, 'light');
    expect(document.documentElement.style.getPropertyValue('--bg-chat')).toBe('');
    // chatBar is still honored for the active slot
    expect(document.documentElement.style.getPropertyValue('--color-chat-bars-bg')).toBe('#13151a');

    const darkWithLightBg = emptyColors();
    darkWithLightBg.dark.chatBg = '#F8FAFC';
    applyAppearanceColorsToDom(darkWithLightBg, 'dark');
    expect(document.documentElement.style.getPropertyValue('--bg-chat')).toBe('');

    const legal = emptyColors();
    legal.dark.chatBg = '#0f172a';
    legal.light.chatBg = '#f8fafc';
    applyAppearanceColorsToDom(legal, 'dark');
    expect(document.documentElement.style.getPropertyValue('--bg-chat')).toBe('#0f172a');
    applyAppearanceColorsToDom(legal, 'light');
    expect(document.documentElement.style.getPropertyValue('--bg-chat')).toBe('#f8fafc');
  });

  it('ships presets for both slots with the native empty default first', () => {
    expect(PRECISION_STUDIO_BUBBLE_PRESETS.dark[0]).toBe('');
    expect(PRECISION_STUDIO_BUBBLE_PRESETS.light[0]).toBe('');
    expect(PRECISION_STUDIO_BG_PRESETS.dark[0]).toBe('');
    expect(PRECISION_STUDIO_BG_PRESETS.light[0]).toBe('');
    expect(PRECISION_STUDIO_BUBBLE_PRESETS.dark.length).toBeGreaterThan(3);
    expect(PRECISION_STUDIO_BG_PRESETS.light.length).toBeGreaterThan(3);
  });
});

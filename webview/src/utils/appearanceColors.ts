/**
 * R2-D5=A dual-slot (dark / light) appearance colors + WCAG 2.1 adaptive
 * contrast engine shared between the theme bootstrap (`useThemeInit`) and the
 * Wave 2 settings UI (`AppearanceTab` / `ColorSettingSection`).
 *
 * Storage contract (`appearanceColors.v2`):
 *   { dark: { chatBg, chatBar, userBubble }, light: { chatBg, chatBar, userBubble } }
 *
 * An empty string `''` means "no inline override": the DOM property is removed
 * so the Precision Studio native tokens (subtle borders / native bubbles) win.
 */
import { applyChatBarThemeColor } from './chatBarTheme';

export const STORAGE_KEY_APPEARANCE_COLORS_V2 = 'appearanceColors.v2';

export interface ThemeSlotColors {
  chatBg: string;
  chatBar: string;
  userBubble: string;
}

export interface AppearanceColorsV2 {
  dark: ThemeSlotColors;
  light: ThemeSlotColors;
}

export interface BubbleContrastTokens {
  text: string;
  border: string;
  codeBg: string;
  codeText: string;
}

/** Legacy single-slot localStorage keys migrated once into v2. */
const LEGACY_CHAT_BG_KEY = 'chatBgColor';
const LEGACY_USER_MSG_KEY = 'userMsgColor';
const LEGACY_CHAT_BAR_KEY = 'chatBarColor';

/**
 * Legacy preset defaults that used to be written unconditionally by the old
 * single-slot settings UI. They overwrote the Precision Studio native look and
 * broke contrast across theme switches, so migration cleanses them to `''`.
 */
const LEGACY_DIRTY_DEFAULTS = new Set([
  '#1e1e1e',
  '#252526',
  '#005fb8',
  '#0078d4',
  '#ffffff',
  '#f3f3f3',
]);

/** Luminance split used by the WCAG adaptive foreground engine. */
export const BUBBLE_CONTRAST_LUMINANCE_THRESHOLD = 0.24;

export const BUBBLE_LIGHT_FOREGROUND = '#F8FAFC';
export const BUBBLE_DARK_FOREGROUND = '#0F172A';

const HEX_COLOR_PATTERN = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

const USER_BUBBLE_DOM_PROPERTIES = [
  '--color-message-user-bg',
  '--color-message-user-text',
  '--color-message-user-border',
  '--color-message-user-code-bg',
  '--color-message-user-code-text',
  '--color-message-user-code-border',
] as const;

const EMPTY_SLOT: ThemeSlotColors = { chatBg: '', chatBar: '', userBubble: '' };

function createEmptyColors(): AppearanceColorsV2 {
  return {
    dark: { ...EMPTY_SLOT },
    light: { ...EMPTY_SLOT },
  };
}

function getStorage(): Storage | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    return localStorage;
  } catch {
    return null;
  }
}

export function isValidAppearanceHex(value: unknown): value is string {
  return typeof value === 'string' && HEX_COLOR_PATTERN.test(value.trim());
}

function normalizeHex(value: unknown): string {
  return isValidAppearanceHex(value) ? value.trim().toLowerCase() : '';
}

/** Expand #RGB to #RRGGBB so luminance math always sees 6-digit channels. */
function expandHex(hex: string): string {
  const trimmed = hex.trim();
  if (/^#[0-9a-fA-F]{3}$/.test(trimmed)) {
    const r = trimmed[1];
    const g = trimmed[2];
    const b = trimmed[3];
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
  }
  return trimmed.toLowerCase();
}

function hexToRgb(hex: string): [number, number, number] | null {
  if (!isValidAppearanceHex(hex)) return null;
  const expanded = expandHex(hex);
  return [
    Number.parseInt(expanded.slice(1, 3), 16),
    Number.parseInt(expanded.slice(3, 5), 16),
    Number.parseInt(expanded.slice(5, 7), 16),
  ];
}

/**
 * Standard WCAG 2.1 sRGB relative luminance in [0, 1].
 * Invalid hex values return 0 (treated as black) so callers never crash.
 */
export function computeRelativeLuminance(hex: string): number {
  const rgb = hexToRgb(hex);
  if (!rgb) return 0;
  const [r, g, b] = rgb.map((channel) => {
    const normalized = channel / 255;
    return normalized <= 0.04045
      ? normalized / 12.92
      : ((normalized + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * WCAG 2.1 adaptive contrast tokens for a user bubble background.
 * Dark-ish bubbles (L < 0.24) get bright white text; light-ish bubbles
 * (L >= 0.24) get deep slate text, guaranteeing readable contrast on both.
 */
export function computeBubbleContrastTokens(hex: string): BubbleContrastTokens {
  const luminance = computeRelativeLuminance(hex);
  if (luminance < BUBBLE_CONTRAST_LUMINANCE_THRESHOLD) {
    return {
      text: BUBBLE_LIGHT_FOREGROUND,
      border: 'rgba(255, 255, 255, 0.18)',
      codeBg: 'rgba(255, 255, 255, 0.16)',
      codeText: '#F8FAFC',
    };
  }
  return {
    text: BUBBLE_DARK_FOREGROUND,
    border: 'rgba(15, 23, 42, 0.16)',
    codeBg: 'rgba(15, 23, 42, 0.08)',
    codeText: BUBBLE_DARK_FOREGROUND,
  };
}

function cleanseLegacyValue(value: string | null): string {
  if (!isValidAppearanceHex(value)) return '';
  const normalized = value.trim().toLowerCase();
  return LEGACY_DIRTY_DEFAULTS.has(normalized) ? '' : normalized;
}

function readSlot(raw: unknown): ThemeSlotColors {
  if (!raw || typeof raw !== 'object') return { ...EMPTY_SLOT };
  const candidate = raw as Record<string, unknown>;
  return {
    chatBg: normalizeHex(candidate.chatBg),
    chatBar: normalizeHex(candidate.chatBar),
    userBubble: normalizeHex(candidate.userBubble),
  };
}

/**
 * Load the dual-slot appearance colors from localStorage.
 *
 * When no v2 payload exists yet, legacy single-slot keys
 * (`chatBgColor` / `userMsgColor` / `chatBarColor`) are migrated once into
 * both slots; dirty legacy defaults dissolve into `''` so the native
 * Precision Studio look returns.
 */
export function loadAppearanceColorsV2(): AppearanceColorsV2 {
  const storage = getStorage();
  if (!storage) return createEmptyColors();

  const rawV2 = storage.getItem(STORAGE_KEY_APPEARANCE_COLORS_V2);
  if (rawV2) {
    try {
      const parsed = JSON.parse(rawV2) as Partial<AppearanceColorsV2> | null;
      if (parsed && typeof parsed === 'object') {
        return {
          dark: readSlot(parsed.dark),
          light: readSlot(parsed.light),
        };
      }
    } catch {
      // fall through to migration / defaults
    }
  }

  const legacyChatBg = cleanseLegacyValue(storage.getItem(LEGACY_CHAT_BG_KEY));
  const legacyUserBubble = cleanseLegacyValue(storage.getItem(LEGACY_USER_MSG_KEY));
  const legacyChatBar = cleanseLegacyValue(storage.getItem(LEGACY_CHAT_BAR_KEY));

  const migrated: AppearanceColorsV2 = {
    dark: {
      chatBg: legacyChatBg,
      chatBar: legacyChatBar,
      userBubble: legacyUserBubble,
    },
    light: {
      chatBg: legacyChatBg,
      chatBar: legacyChatBar,
      userBubble: legacyUserBubble,
    },
  };

  const hasLegacyValues = [LEGACY_CHAT_BG_KEY, LEGACY_USER_MSG_KEY, LEGACY_CHAT_BAR_KEY]
    .some((key) => storage.getItem(key) !== null);
  if (hasLegacyValues) {
    saveAppearanceColorsV2(migrated);
  }
  return migrated;
}

export function saveAppearanceColorsV2(colors: AppearanceColorsV2): void {
  const storage = getStorage();
  if (!storage) return;
  const sanitized: AppearanceColorsV2 = {
    dark: readSlot(colors?.dark),
    light: readSlot(colors?.light),
  };
  try {
    storage.setItem(STORAGE_KEY_APPEARANCE_COLORS_V2, JSON.stringify(sanitized));
  } catch {
    // Storage may be unavailable / full — ignore and keep runtime defaults.
  }
}

/**
 * Theme brightness guard for the chat background slot: a dark background may
 * never leak into the light theme and vice versa.
 */
export function isChatBgLegalForTheme(hex: string, resolvedTheme: 'dark' | 'light'): boolean {
  if (!isValidAppearanceHex(hex)) return false;
  const luminance = computeRelativeLuminance(hex);
  return resolvedTheme === 'dark'
    ? luminance < BUBBLE_CONTRAST_LUMINANCE_THRESHOLD
    : luminance >= BUBBLE_CONTRAST_LUMINANCE_THRESHOLD;
}

/**
 * Apply the active theme slot to the document root. Empty slots remove inline
 * overrides completely so native CSS tokens take over again.
 */
export function applyAppearanceColorsToDom(
  colors: AppearanceColorsV2,
  resolvedTheme: 'dark' | 'light',
  root: HTMLElement = document.documentElement,
): void {
  if (!root) return;
  const slot = colors?.[resolvedTheme] ?? EMPTY_SLOT;

  // --- User bubble ---
  const userBubble = normalizeHex(slot.userBubble);
  if (userBubble) {
    const tokens = computeBubbleContrastTokens(userBubble);
    root.style.setProperty('--color-message-user-bg', userBubble);
    root.style.setProperty('--color-message-user-text', tokens.text);
    root.style.setProperty('--color-message-user-border', tokens.border);
    root.style.setProperty('--color-message-user-code-bg', tokens.codeBg);
    root.style.setProperty('--color-message-user-code-text', tokens.codeText);
    root.style.setProperty('--color-message-user-code-border', tokens.border);
  } else {
    USER_BUBBLE_DOM_PROPERTIES.forEach((property) => root.style.removeProperty(property));
  }

  // --- Chat background (brightness-guarded per theme) ---
  const chatBg = normalizeHex(slot.chatBg);
  if (chatBg && isChatBgLegalForTheme(chatBg, resolvedTheme)) {
    root.style.setProperty('--bg-chat', chatBg);
  } else {
    root.style.removeProperty('--bg-chat');
  }

  // --- Chat header / status bars (derives readable text/border tokens) ---
  const chatBar = normalizeHex(slot.chatBar);
  applyChatBarThemeColor(chatBar, root);
}

interface PresetPalette {
  dark: string[];
  light: string[];
}

/**
 * Curated bubble presets for both theme slots. The first entry is always `''`
 * (native Precision Studio bubble). Every color is guaranteed to sit on the
 * correct side of the luminance threshold for its theme slot.
 */
export const PRECISION_STUDIO_BUBBLE_PRESETS: PresetPalette = {
  dark: [
    '',
    '#222733',
    '#1E293B',
    '#1E1B4B',
    '#312E81',
    '#14532D',
    '#1A7F37',
    '#134E4A',
    '#3F1D2E',
    '#3B2F63',
  ],
  light: [
    '',
    '#EEF2FF',
    '#E0E7FF',
    '#DBEAFE',
    '#DCFCE7',
    '#FEF3C7',
    '#FCE7F3',
    '#EDE9FE',
    '#FFE4E6',
    '#E0F2FE',
  ],
};

/** Curated chat background presets; first entry is `''` (native default). */
export const PRECISION_STUDIO_BG_PRESETS: PresetPalette = {
  dark: [
    '',
    '#13151A',
    '#0F172A',
    '#111827',
    '#0B1220',
    '#1A1B26',
    '#18181B',
    '#14201C',
  ],
  light: [
    '',
    '#F8FAFC',
    '#FFFFFF',
    '#F1F5F9',
    '#EEF2FF',
    '#FAFAFA',
    '#FEFCE8',
    '#F0FDF4',
  ],
};

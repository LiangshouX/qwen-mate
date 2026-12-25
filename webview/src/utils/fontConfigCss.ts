/**
 * Dynamic @font-face / font-family CSS management for resolved UI and code fonts.
 *
 * Supports the bundled Geist variable fonts (modernPreset, woff2) as well as
 * custom .ttf / .otf / .woff2 files and legacy base64 payloads.
 */

export type ResolvedFontKind = 'ui' | 'code';

export interface ResolvedFontConfigPayload {
  mode?: string;
  effectiveMode?: string;
  customFontPath?: string;
  fontFamily?: string;
  displayName?: string;
  fontSize?: number;
  lineSpacing?: number;
  fallbackFonts?: string[];
  fontUrl?: string;
  fontBase64?: string;
  fontFormat?: string;
  warningCode?: string;
  warning?: string;
  [key: string]: unknown;
}

export const FONT_FACE_STYLE_ID_PREFIX = 'qwenmate-font-face-';

export const UI_FONT_FALLBACK_STACK =
  "'QwenMate Geist Sans', 'Geist Variable', 'HarmonyOS Sans SC', 'MiSans', 'PingFang SC', 'Microsoft YaHei UI', system-ui, sans-serif";

export const CODE_FONT_FALLBACK_STACK =
  "'QwenMate Geist Mono', 'Geist Mono Variable', 'JetBrains Mono', 'Cascadia Code', 'Fira Code', 'Consolas', monospace";

export const MODERN_PRESET_UI_FONT_URL =
  'https://qwen-mate-font.local/builtin/Geist-Variable.woff2?v=1.10.0';

export const MODERN_PRESET_CODE_FONT_URL =
  'https://qwen-mate-font.local/builtin/GeistMono-Variable.woff2?v=1.10.0';

const UI_CJK_FALLBACKS = [
  'HarmonyOS Sans SC',
  'MiSans',
  'PingFang SC',
  'Microsoft YaHei UI',
];

const CODE_FALLBACKS = [
  'JetBrains Mono',
  'Cascadia Code',
  'Fira Code',
  'Consolas',
];

const activeBlobUrls: Record<ResolvedFontKind, string | null> = {
  ui: null,
  code: null,
};

const configuredKinds = new Set<ResolvedFontKind>();

function escapeCssFontName(name: string): string {
  return name.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function escapeCssUrl(url: string): string {
  return url.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n|\r/g, '');
}

function quoteFont(name: string): string {
  return `'${escapeCssFontName(name.trim())}'`;
}

function normalizeFormat(rawFormat?: string, sourceUrl?: string): string {
  const lower = (rawFormat || '').trim().toLowerCase();
  if (lower === 'woff2') return 'woff2';
  if (lower === 'woff') return 'woff';
  if (lower === 'opentype' || lower === 'otf') return 'opentype';
  if (lower === 'truetype' || lower === 'ttf') return 'truetype';
  if (sourceUrl) {
    const clean = sourceUrl.split('?')[0].split('#')[0].toLowerCase();
    if (clean.endsWith('.woff2')) return 'woff2';
    if (clean.endsWith('.woff')) return 'woff';
    if (clean.endsWith('.otf')) return 'opentype';
    if (clean.endsWith('.ttf')) return 'truetype';
  }
  return 'truetype';
}

function mimeTypeForFormat(format: string): string {
  switch (format) {
    case 'woff2':
      return 'font/woff2';
    case 'woff':
      return 'font/woff';
    case 'opentype':
      return 'font/opentype';
    default:
      return 'font/truetype';
  }
}

function createFontBlobUrl(base64: string, format: string): string {
  const binaryString = atob(base64);
  const bytes = new Uint8Array(binaryString.length);
  for (let i = 0; i < binaryString.length; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: mimeTypeForFormat(format) });
  return URL.createObjectURL(blob);
}

function dedupeFonts(names: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of names) {
    const name = raw.trim();
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(name);
  }
  return out;
}

function buildUiFontStack(payload: ResolvedFontConfigPayload, familyName: string): string {
  const fonts: string[] = [familyName];
  const isModernPreset = payload.mode === 'modernPreset'
    || payload.effectiveMode === 'modernPreset'
    || /geist/i.test(familyName);
  if (isModernPreset) {
    fonts.push('Geist Variable');
  }
  if (payload.fallbackFonts?.length) {
    fonts.push(...payload.fallbackFonts);
  }
  fonts.push(...UI_CJK_FALLBACKS);
  const generic = 'system-ui, sans-serif';
  return `${dedupeFonts(fonts).map(quoteFont).join(', ')}, ${generic}`;
}

function buildCodeFontStack(payload: ResolvedFontConfigPayload, familyName: string): string {
  const fonts: string[] = [familyName];
  const isModernPreset = payload.mode === 'modernPreset'
    || payload.effectiveMode === 'modernPreset'
    || /geist\s*mono/i.test(familyName);
  if (isModernPreset) {
    fonts.push('Geist Mono Variable');
  }
  if (payload.fallbackFonts?.length) {
    fonts.push(...payload.fallbackFonts);
  }
  fonts.push(...CODE_FALLBACKS);
  return `${dedupeFonts(fonts).map(quoteFont).join(', ')}, monospace`;
}

function normalizePayload(
  payload: ResolvedFontConfigPayload | string | null | undefined,
): ResolvedFontConfigPayload | null {
  if (!payload) return null;
  if (typeof payload === 'string') {
    try {
      const parsed = JSON.parse(payload) as unknown;
      return parsed && typeof parsed === 'object'
        ? parsed as ResolvedFontConfigPayload
        : null;
    } catch {
      return null;
    }
  }
  return typeof payload === 'object' ? payload : null;
}

/**
 * Apply a resolved font config payload to the document.
 *
 * Always refreshes `--font-ui` / `--font-code` CSS variables and maintains the
 * `<style id="qwenmate-font-face-ui|code">` element when the payload carries a
 * font URL or base64 font payload.
 */
export function applyResolvedFontConfig(
  kind: ResolvedFontKind,
  payloadInput: ResolvedFontConfigPayload | string | null | undefined,
): void {
  if (typeof document === 'undefined') return;
  const payload = normalizePayload(payloadInput);
  if (!payload) return;

  const root = document.documentElement;
  const familyName = (typeof payload.fontFamily === 'string' && payload.fontFamily.trim())
    ? payload.fontFamily.trim()
    : (kind === 'ui' ? 'QwenMate Geist Sans' : 'QwenMate Geist Mono');

  const stack = kind === 'ui'
    ? buildUiFontStack(payload, familyName)
    : buildCodeFontStack(payload, familyName);
  root.style.setProperty(kind === 'ui' ? '--font-ui' : '--font-code', stack);

  const styleId = `${FONT_FACE_STYLE_ID_PREFIX}${kind}`;
  let styleElement = document.getElementById(styleId) as HTMLStyleElement | null;
  if (!styleElement) {
    styleElement = document.createElement('style');
    styleElement.id = styleId;
    document.head.appendChild(styleElement);
  }

  if (activeBlobUrls[kind]) {
    URL.revokeObjectURL(activeBlobUrls[kind] as string);
    activeBlobUrls[kind] = null;
  }

  const hasBase64Source = typeof payload.fontBase64 === 'string' && payload.fontBase64.length > 0;
  const hasUrlSource = typeof payload.fontUrl === 'string' && payload.fontUrl.length > 0;
  if (!hasUrlSource && !hasBase64Source) {
    // No webfont source (e.g. followEditor): rely solely on the CSS family stack.
    styleElement.textContent = '';
    configuredKinds.add(kind);
    return;
  }

  // Data-URI fonts (R2-D1=A `data:font/woff2;base64,...`) are written verbatim:
  // no query strings, no host rewriting, no blob round-trip.
  if (hasUrlSource && typeof payload.fontUrl === 'string' && payload.fontUrl.startsWith('data:')) {
    const dataUri = payload.fontUrl;
    let fallbackFormat = normalizeFormat(payload.fontFormat, undefined);
    if (!payload.fontFormat) {
      const mime = /^data:([^;,]+)/i.exec(dataUri)?.[1]?.toLowerCase() ?? '';
      if (mime.includes('woff2')) fallbackFormat = 'woff2';
      else if (mime.includes('woff')) fallbackFormat = 'woff';
      else if (mime.includes('otf') || mime.includes('opentype')) fallbackFormat = 'opentype';
      else if (mime.includes('ttf') || mime.includes('truetype')) fallbackFormat = 'truetype';
    }
    const declaredFormat = typeof payload.fontFormat === 'string' && payload.fontFormat.trim()
      ? payload.fontFormat.trim()
      : fallbackFormat;
    styleElement.textContent =
      `@font-face { font-family: '${escapeCssFontName(familyName)}'; font-style: normal; font-weight: 100 900;` +
      ` font-display: swap; src: url("${dataUri}") format("${declaredFormat}"); }`;
    configuredKinds.add(kind);
    return;
  }

  const format = normalizeFormat(
    payload.fontFormat,
    hasUrlSource ? payload.fontUrl : payload.customFontPath,
  );
  let fontSourceUrl = hasUrlSource ? payload.fontUrl : undefined;
  if (!fontSourceUrl && hasBase64Source && payload.fontBase64) {
    fontSourceUrl = createFontBlobUrl(payload.fontBase64, format);
    activeBlobUrls[kind] = fontSourceUrl;
  }

  if (!fontSourceUrl) {
    styleElement.textContent = '';
    configuredKinds.add(kind);
    return;
  }

  styleElement.textContent =
    `@font-face { font-family: '${escapeCssFontName(familyName)}'; font-style: normal; font-weight: 100 900;` +
    ` font-display: swap; src: url("${escapeCssUrl(fontSourceUrl)}") format('${format}'); }`;
  configuredKinds.add(kind);
}

/**
 * Inject the bundled modernPreset font faces on first paint if no explicit
 * config has been applied yet (for example before the Java bridge callback).
 */
export function ensureModernPresetFontConfig(): void {
  if (typeof document === 'undefined') return;
  if (!configuredKinds.has('ui')) {
    applyResolvedFontConfig('ui', {
      mode: 'modernPreset',
      effectiveMode: 'modernPreset',
      fontFamily: 'QwenMate Geist Sans',
      displayName: 'Geist Sans',
      fontUrl: MODERN_PRESET_UI_FONT_URL,
      fontFormat: 'woff2',
    });
  }
  if (!configuredKinds.has('code')) {
    applyResolvedFontConfig('code', {
      mode: 'modernPreset',
      effectiveMode: 'modernPreset',
      fontFamily: 'QwenMate Geist Mono',
      displayName: 'Geist Mono',
      fontUrl: MODERN_PRESET_CODE_FONT_URL,
      fontFormat: 'woff2',
    });
  }
}

/** Test-only helper to clear the module's configured flags and DOM styles. */
export function resetFontConfigCssForTests(): void {
  configuredKinds.clear();
  activeBlobUrls.ui = null;
  activeBlobUrls.code = null;
  if (typeof document === 'undefined') return;
  for (const kind of ['ui', 'code'] as const) {
    document.getElementById(`${FONT_FACE_STYLE_ID_PREFIX}${kind}`)?.remove();
  }
  document.documentElement.style.removeProperty('--font-ui');
  document.documentElement.style.removeProperty('--font-code');
}

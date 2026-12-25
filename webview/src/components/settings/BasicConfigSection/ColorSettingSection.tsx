import { useState, useRef, useEffect } from 'react';
import styles from './style.module.less';
import { useTranslation } from 'react-i18next';
import { AppIcon } from '../../common/AppIcon';

function getSwatchStyle(color: string): React.CSSProperties {
  return { backgroundColor: color };
}

interface ColorPreset {
  color: string;
  label: string;
}

interface ColorSettingSectionProps {
  /** Lucide/AppIcon semantic name rendered by the linear AppIcon primitive. */
  icon: string;
  i18nPrefix: string;
  resolvedTheme: 'light' | 'dark';
  darkPresets: ColorPreset[];
  lightPresets: ColorPreset[];
  /** Fallback swatch/picker colors used only for preview when the slot is ''. */
  darkDefault: string;
  lightDefault: string;
  /** Slot value for the active theme; '' means native Precision Studio tokens. */
  color: string;
  onColorChange: (color: string) => void;
}

const ColorSettingSection = ({
  icon,
  i18nPrefix,
  resolvedTheme,
  darkPresets,
  lightPresets,
  darkDefault,
  lightDefault,
  color,
  onColorChange,
}: ColorSettingSectionProps) => {
  const { t } = useTranslation();
  const colorInputRef = useRef<HTMLInputElement>(null);
  const [hexInput, setHexInput] = useState(color || '');

  useEffect(() => {
    setHexInput(color || '');
  }, [color]);

  const defaultColor = resolvedTheme === 'light' ? lightDefault : darkDefault;
  const presets = resolvedTheme === 'light' ? lightPresets : darkPresets;

  // The first preset is always '' — the native Precision Studio look. Clicking
  // it clears the slot so applyAppearanceColorsToDom removes inline overrides.
  const handlePresetClick = (presetColor: string) => {
    onColorChange(presetColor);
  };

  const handleColorInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    onColorChange(e.target.value);
  };

  const handleHexInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const value = e.target.value;
    setHexInput(value);
    if (/^#[0-9a-fA-F]{6}$/.test(value)) {
      onColorChange(value);
    }
  };

  const handleResetColor = () => {
    onColorChange('');
  };

  const isPresetActive = (presetColor: string) => {
    if (!presetColor) return !color;
    return Boolean(color) && color.toLowerCase() === presetColor.toLowerCase();
  };

  return (
    <div className={styles.bgColorSection} data-theme-slot={resolvedTheme}>
      <div className={styles.fieldHeader}>
        <AppIcon name={icon} size={16} />
        <span className={styles.fieldLabel}>{t(`${i18nPrefix}.label`)}</span>
      </div>

      <div className={styles.colorPresets}>
        {presets.map((preset) => {
          const presetLabel = preset.label || preset.color || defaultColor;
          return (
            <div
              key={preset.color || '__default__'}
              className={`${styles.colorSwatch} ${isPresetActive(preset.color) ? styles.active : ''}`}
              onClick={() => handlePresetClick(preset.color)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  handlePresetClick(preset.color);
                }
              }}
              role="button"
              tabIndex={0}
              title={presetLabel}
              aria-label={presetLabel}
            >
              <div
                className={styles.colorSwatchInner}
                style={getSwatchStyle(preset.color || defaultColor)}
              />
            </div>
          );
        })}
      </div>

      <div className={styles.customColorRow}>
        <span className={styles.customColorLabel}>{t(`${i18nPrefix}.custom`)}</span>
        <div
          className={styles.colorPickerWrapper}
          onClick={() => colorInputRef.current?.click()}
        >
          <div
            className={styles.colorPickerPreview}
            style={getSwatchStyle(color || defaultColor)}
          />
          <input
            ref={colorInputRef}
            type="color"
            className={styles.colorPickerInput}
            value={color || defaultColor}
            onChange={handleColorInputChange}
            aria-label={t(`${i18nPrefix}.label`)}
          />
        </div>
        <input
          type="text"
          className={styles.hexInput}
          value={hexInput}
          onChange={handleHexInputChange}
          placeholder="#000000"
          maxLength={7}
          aria-label={`${t(`${i18nPrefix}.label`)} HEX`}
        />
        {color && (
          <button
            className={styles.resetBtn}
            onClick={handleResetColor}
            title={t(`${i18nPrefix}.reset`)}
          >
            <AppIcon name="RotateCcw" size={12} />
            {t(`${i18nPrefix}.reset`)}
          </button>
        )}
      </div>

      <small className={styles.formHint}>
        <AppIcon name="Info" size={13} style={{ marginTop: 2, flexShrink: 0 }} />
        <span>{t(`${i18nPrefix}.hint`)}</span>
      </small>
    </div>
  );
};

export default ColorSettingSection;

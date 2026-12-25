import styles from './style.module.less';
import { AppIcon } from '../../common/AppIcon';

export interface ToggleSettingSectionProps {
  icon: string;
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  enabledLabel: string;
  disabledLabel: string;
  hint: string;
}

// Older callers still pass legacy codicon class names; translate them to the
// linear AppIcon vocabulary so no `.codicon` glyph is rendered in settings.
const LEGACY_ICON_MAP: Record<string, string> = {
  'codicon-comment-discussion': 'MessageSquare',
  'codicon-unmute': 'Volume2',
  'codicon-bell': 'Bell',
  'codicon-sync': 'RefreshCw',
  'codicon-database': 'Database',
  'codicon-file': 'File',
  'codicon-diff': 'FilePenLine',
  'codicon-layout-statusbar': 'Monitor',
  'codicon-sparkle': 'Sparkles',
};

function resolveIconName(icon: string): string {
  if (icon.startsWith('codicon-')) {
    return LEGACY_ICON_MAP[icon] ?? 'Circle';
  }
  return icon;
}

/** Shared layout for the repeated boolean toggle setting sections. */
export function ToggleSettingSection({
  icon,
  label,
  checked,
  onChange,
  enabledLabel,
  disabledLabel,
  hint,
}: ToggleSettingSectionProps) {
  return (
    <div className={styles.streamingSection}>
      <div className={styles.fieldHeader}>
        <AppIcon name={resolveIconName(icon)} size={16} />
        <span className={styles.fieldLabel}>{label}</span>
      </div>
      <label className={styles.toggleWrapper}>
        <input
          type="checkbox"
          className={styles.toggleInput}
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
        />
        <span className={styles.toggleSlider} />
        <span className={styles.toggleLabel}>
          {checked ? enabledLabel : disabledLabel}
        </span>
      </label>
      <small className={styles.formHint}>
        <AppIcon name="Info" size={13} style={{ marginTop: 2, flexShrink: 0 }} />
        <span>{hint}</span>
      </small>
    </div>
  );
}

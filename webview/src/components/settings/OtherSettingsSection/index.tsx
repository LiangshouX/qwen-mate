import styles from './style.module.less';
import { useTranslation } from 'react-i18next';
import { useUIState } from '../../../contexts/UIStateContext';
import { AppIcon } from '../../common/AppIcon';

/** Standard localStorage key written by the chat input history hook. */
export const CHAT_INPUT_HISTORY_STORAGE_KEY = 'chat-input-history';

/** Same-tab event consumed by the input history hook to drop its in-memory copy. */
export const INPUT_HISTORY_CLEARED_EVENT = 'inputHistoryCleared';

/**
 * R2-D6=A: the 350-line manual history/importance CRUD workbench is retired.
 * What remains is the minimal "Smart follow-up suggestions (ghost text)" switch
 * backed by UIStateContext (which persists to localStorage["followupSuggestionEnabled"]
 * and notifies Java via `set_followup_suggestion_enabled`) plus a one-click
 * "clear local input history" action.
 */
const OtherSettingsSection = () => {
  const { t } = useTranslation();
  const { followupSuggestionEnabled, setFollowupSuggestionEnabled, addToast } = useUIState();

  const handleClearInputHistory = () => {
    try {
      localStorage.removeItem(CHAT_INPUT_HISTORY_STORAGE_KEY);
    } catch {
      // Storage may be unavailable — still notify listeners and confirm.
    }
    window.dispatchEvent(new CustomEvent(INPUT_HISTORY_CLEARED_EVENT));
    addToast(t('settings.general.inputHistoryClearedToast'), 'success');
  };

  return (
    <div className={styles.configSection} data-testid="followup-suggestion-section">
      <div className={styles.fieldHeader}>
        <AppIcon name="Sparkles" size={16} />
        <span className={styles.fieldLabel}>{t('settings.general.followupSuggestionLabel')}</span>
      </div>

      <label className={styles.toggleWrapper}>
        <input
          type="checkbox"
          className={styles.toggleInput}
          checked={followupSuggestionEnabled}
          onChange={(e) => setFollowupSuggestionEnabled(e.target.checked)}
          aria-label={t('settings.general.followupSuggestionLabel')}
        />
        <span className={styles.toggleSlider} />
        <span className={styles.toggleLabel}>
          {followupSuggestionEnabled
            ? t('settings.basic.streaming.enabled')
            : t('settings.basic.streaming.disabled')}
        </span>
      </label>

      <small className={styles.formHint}>
        <AppIcon name="Info" size={13} style={{ marginTop: 2, flexShrink: 0 }} />
        <span>{t('settings.general.followupSuggestionDesc')}</span>
      </small>

      <div className={styles.historyActionsRow}>
        <button
          type="button"
          className={styles.clearHistoryBtn}
          onClick={handleClearInputHistory}
        >
          <AppIcon name="Trash2" size={14} />
          <span>{t('settings.general.clearInputHistoryBtn')}</span>
        </button>
      </div>
    </div>
  );
};

export { OtherSettingsSection };
export default OtherSettingsSection;

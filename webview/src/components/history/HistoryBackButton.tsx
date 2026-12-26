import { memo } from 'react';
import type { TFunction } from 'i18next';
import { BackIcon } from '../Icons';

export interface HistoryBackButtonProps {
  onBack: () => void;
  t: TFunction;
}

export const HistoryBackButton = memo(({ onBack, t }: HistoryBackButtonProps) => (
  <button
    type="button"
    className="history-back-button"
    onClick={onBack}
    aria-label={t('common.back')}
    data-tooltip={t('common.back')}
  >
    <BackIcon />
    <span>{t('common.back')}</span>
  </button>
));

HistoryBackButton.displayName = 'HistoryBackButton';

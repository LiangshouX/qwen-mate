import { memo } from 'react';
import type { TFunction } from 'i18next';
import { HistoryActions } from './HistoryActions';
import { HistoryFilters } from './HistoryFilters';
import { HistoryBackButton } from './HistoryBackButton';

export interface HistoryHeaderProps {
  isSelectionMode: boolean;
  selectedCount: number;
  infoBar: string;
  allVisibleSelected: boolean;
  visibleCount: number;
  isDeepSearching: boolean;
  inputValue: string;
  t: TFunction;
  onBack?: () => void;
  onEnterSelectionMode: () => void;
  onExitSelectionMode: () => void;
  onToggleSelectAllVisible: () => void;
  onStartDeleteSelected: () => void;
  onDeepSearch: () => void;
  onInputChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
}

export const HistoryHeader = memo(({
  isSelectionMode,
  selectedCount,
  infoBar,
  allVisibleSelected,
  visibleCount,
  isDeepSearching,
  inputValue,
  t,
  onBack,
  onEnterSelectionMode,
  onExitSelectionMode,
  onToggleSelectAllVisible,
  onStartDeleteSelected,
  onDeepSearch,
  onInputChange,
}: HistoryHeaderProps) => {
  return (
    <div className="history-header">
      <div className="history-header-main">
        <div className="history-header-left">
          {onBack && !isSelectionMode ? (
            <HistoryBackButton onBack={onBack} t={t} />
          ) : null}
          {isSelectionMode ? (
            <div className="history-selection-summary">
              {t('history.selectedSessions', { count: selectedCount })}
            </div>
          ) : (
            <div className="history-info">{infoBar}</div>
          )}
        </div>
        <HistoryActions
          isSelectionMode={isSelectionMode}
          selectedCount={selectedCount}
          visibleCount={visibleCount}
          allVisibleSelected={allVisibleSelected}
          isDeepSearching={isDeepSearching}
          t={t}
          onEnterSelectionMode={onEnterSelectionMode}
          onExitSelectionMode={onExitSelectionMode}
          onToggleSelectAllVisible={onToggleSelectAllVisible}
          onStartDeleteSelected={onStartDeleteSelected}
          onDeepSearch={onDeepSearch}
        />
      </div>
      {!isSelectionMode && (
        <HistoryFilters
          inputValue={inputValue}
          onInputChange={onInputChange}
          t={t}
        />
      )}
    </div>
  );
});

HistoryHeader.displayName = 'HistoryHeader';

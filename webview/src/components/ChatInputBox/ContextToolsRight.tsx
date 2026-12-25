import React, { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { AppIcon } from '../common/AppIcon';

interface ContextToolsRightProps {
  statusPanelExpanded: boolean;
  onToggleStatusPanel?: () => void;
}

/** Right side tools: StatusPanel expand/collapse toggle. */
export const ContextToolsRight: React.FC<ContextToolsRightProps> = memo(({
  statusPanelExpanded,
  onToggleStatusPanel,
}) => {
  const { t } = useTranslation();
  const toggleLabel = statusPanelExpanded ? t('statusPanel.collapse') : t('statusPanel.expand');

  return (
    <div className="context-tools-right">
      {/* StatusPanel expand/collapse toggle - always visible and always responsive */}
      {onToggleStatusPanel && (
        <button
          type="button"
          className={`context-tool-btn status-panel-toggle has-tooltip ${statusPanelExpanded ? 'expanded' : 'collapsed'}`}
          onClick={onToggleStatusPanel}
          data-tooltip={toggleLabel}
          aria-label={toggleLabel}
          aria-expanded={statusPanelExpanded}
        >
          <AppIcon
            name={statusPanelExpanded ? 'ChevronDown' : 'ChevronUp'}
            size={14}
            aria-hidden="true"
          />
        </button>
      )}
    </div>
  );
});

ContextToolsRight.displayName = 'ContextToolsRight';

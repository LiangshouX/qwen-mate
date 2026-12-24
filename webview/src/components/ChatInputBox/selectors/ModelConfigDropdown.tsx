import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ModelInfo, ReasoningEffort } from '../types';
import { ModelConfigSubmenuRow } from './ModelConfigSubmenuRow';
import { ModelSelect } from './ModelSelect';
import { ReasoningSelect } from './ReasoningSelect';
import type { ActiveSubmenu } from './useModelConfigSubmenu';

const DROPDOWN_STYLE: React.CSSProperties = {
  position: 'absolute',
  bottom: '100%',
  marginBottom: '4px',
  zIndex: 10000,
  minWidth: '220px',
  maxWidth: 'calc(100vw - 16px)',
  overflow: 'visible',
};

interface ModelConfigDropdownProps {
  dropdownRef: React.RefObject<HTMLDivElement | null>;
  positionedStyle: React.CSSProperties;
  maxHeight: number | undefined;
  onMouseOverCapture: (event: React.MouseEvent) => void;
  onClose: () => void;
  // Flat model list at the top of the popover.
  selectedModel: string;
  onModelSelect: (modelId: string) => void;
  models: ModelInfo[];
  currentProvider: string;
  loading: boolean;
  error: string | null;
  onRetry?: () => void;
  // Function rows below the model list.
  showDivider: boolean;
  showEffortRow: boolean;
  reasoningEffort: ReasoningEffort;
  onReasoningChange: (effort: ReasoningEffort) => void;
  effortLabel: string;
  // Fly-out submenu state.
  activeSubmenu: ActiveSubmenu;
  effortTriggerRef: React.RefObject<HTMLDivElement | null>;
  scheduleSubmenu: (submenu: ActiveSubmenu) => void;
  openSubmenu: (submenu: ActiveSubmenu) => void;
}

/**
 * The model-settings popover: the flat model list on top, then the function
 * rows (effort) whose choices open fly-out submenus beside them.
 */
export const ModelConfigDropdown = ({
  dropdownRef,
  positionedStyle,
  maxHeight,
  onMouseOverCapture,
  onClose,
  selectedModel,
  onModelSelect,
  models,
  currentProvider,
  loading,
  error,
  onRetry,
  showDivider,
  showEffortRow,
  reasoningEffort,
  onReasoningChange,
  effortLabel,
  activeSubmenu,
  effortTriggerRef,
  scheduleSubmenu,
  openSubmenu,
}: ModelConfigDropdownProps) => {
  const { t } = useTranslation();
  const [effortSubmenuOverlap, setEffortSubmenuOverlap] = useState(0);
  return (
    <div
      ref={dropdownRef}
      className="selector-dropdown model-config-dropdown"
      data-testid="model-config-dropdown"
      style={{ ...DROPDOWN_STYLE, ...positionedStyle, maxHeight, boxSizing: 'border-box' }}
      onMouseOverCapture={onMouseOverCapture}
    >
      {/* The flat list has no hover row of its own; entering it must
          dismiss any open fly-out (effort). It sits at the top so
          model switching — the most frequent action — never crosses the
          submenu rows. */}
      <div
        className="model-config-models"
        onMouseEnter={() => {
          if (activeSubmenu === 'effort' && effortSubmenuOverlap > 0) return;
          scheduleSubmenu('none');
        }}
      >
        <ModelSelect
          value={selectedModel}
          onChange={onModelSelect}
          models={models}
          currentProvider={currentProvider}
          loading={loading}
          error={error}
          onRetry={onRetry}
          inline
          onClose={onClose}
        />
      </div>

      {showDivider && <div className="selector-divider" />}

      <ModelConfigSubmenuRow
        visible={showEffortRow}
        active={activeSubmenu === 'effort'}
        testId="model-config-option-effort"
        label={t('modelConfig.effort', { defaultValue: 'Effort' })}
        valueLabel={effortLabel}
        triggerRef={effortTriggerRef}
        onHover={() => scheduleSubmenu('effort')}
        onOpen={() => openSubmenu('effort')}
      >
        <ReasoningSelect
          value={reasoningEffort}
          onChange={onReasoningChange}
          selectedModel={selectedModel}
          currentProvider={currentProvider}
          embedded
          triggerRef={effortTriggerRef}
          onClose={onClose}
          onSubmenuOverlapChange={setEffortSubmenuOverlap}
        />
      </ModelConfigSubmenuRow>
    </div>
  );
};

import type { TFunction } from 'i18next';
import { AppIcon, type AppIconName } from '../common/AppIcon';
import type { ProcessSummaryState, TurnProcessStats } from './partitionTurnBlocks';

export interface ProcessSummaryBarProps {
  stats: TurnProcessStats;
  expanded: boolean;
  onToggle: () => void;
  t: TFunction;
  /**
   * Four-state summary state (R2-D3=A / R2-D4=A): running / completed /
   * stopped / failed. Defaults to 'completed' for standalone call sites.
   */
  summaryState?: ProcessSummaryState;
}

interface SummaryCategory {
  key: 'thinking' | 'command' | 'edit' | 'readSearch';
  count: number;
  label: string;
}

const SUMMARY_ICON: Record<ProcessSummaryState, AppIconName> = {
  running: 'LoaderCircle',
  completed: 'Sparkles',
  stopped: 'Square',
  failed: 'TriangleAlert',
};

const SUMMARY_TITLE_KEY: Record<ProcessSummaryState, string> = {
  running: 'chat.processSummary.running',
  completed: 'chat.processSummary.completed',
  stopped: 'chat.processSummary.stopped',
  failed: 'chat.processSummary.failed',
};

/**
 * Process pod header / collapsed summary bar for the four-state machine.
 *
 * The locale files store category labels as plain nouns (no `{{count}}`), so
 * each count renders as an explicit `tabular-nums` node next to its label.
 */
export function ProcessSummaryBar({
  stats,
  expanded,
  onToggle,
  t,
  summaryState = 'completed',
}: ProcessSummaryBarProps) {
  const allCategories: SummaryCategory[] = [
    { key: 'thinking', count: stats.thinkingCount, label: t('chat.processSummary.thinkingCount') },
    { key: 'command', count: stats.commandCount, label: t('chat.processSummary.commandCount') },
    { key: 'edit', count: stats.editCount, label: t('chat.processSummary.editCount') },
    { key: 'readSearch', count: stats.readSearchCount, label: t('chat.processSummary.readSearchCount') },
  ];
  const categories = allCategories.filter((category) => category.count > 0);

  const toggleLabel = t(expanded ? 'chat.processSummary.collapse' : 'chat.processSummary.expand');
  const title = t(SUMMARY_TITLE_KEY[summaryState], { count: stats.totalSteps });
  const iconName = SUMMARY_ICON[summaryState];

  return (
    <div
      className="process-summary-bar"
      data-expanded={expanded ? 'true' : 'false'}
      data-summary-state={summaryState}
    >
      <button
        type="button"
        className="process-summary-toggle"
        onClick={onToggle}
        aria-expanded={expanded}
        aria-label={toggleLabel}
        title={toggleLabel}
      >
        <span
          className={`process-summary-icon process-summary-icon--${summaryState}`}
          aria-hidden="true"
        >
          <AppIcon
            name={iconName}
            size={14}
            className={summaryState === 'running' ? 'process-summary-spinner' : undefined}
          />
        </span>
        <span className="process-summary-title">
          {title}
        </span>
        {categories.map((category) => (
          <span
            key={category.key}
            className="process-summary-chip"
            data-category={category.key}
          >
            <span className="process-summary-chip-label">{category.label}</span>{' '}
            <span className="process-summary-chip-count tabular-nums">{category.count}</span>
          </span>
        ))}
        {stats.hasRetry && (
          <span className="process-summary-retry-badge">
            {t('chat.processSummary.retryBadge')}
          </span>
        )}
        <span className="process-summary-chevron" aria-hidden="true">
          <AppIcon name={expanded ? 'ChevronUp' : 'ChevronDown'} size={14} />
        </span>
      </button>
    </div>
  );
}

export default ProcessSummaryBar;

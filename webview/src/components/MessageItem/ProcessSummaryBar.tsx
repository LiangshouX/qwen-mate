import type { TFunction } from 'i18next';
import { AppIcon } from '../common/AppIcon';
import type { TurnProcessStats } from './partitionTurnBlocks';

export interface ProcessSummaryBarProps {
  stats: TurnProcessStats;
  expanded: boolean;
  onToggle: () => void;
  t: TFunction;
}

interface SummaryCategory {
  key: 'thinking' | 'command' | 'edit' | 'readSearch';
  count: number;
  label: string;
}

/**
 * Collapsed intermediate-process summary bar.
 *
 * The locale files store the category labels as plain nouns without a
 * `{{count}}` placeholder, so each count is rendered as an explicit
 * `tabular-nums` node next to its label (P3-W1-01).
 */
export function ProcessSummaryBar({ stats, expanded, onToggle, t }: ProcessSummaryBarProps) {
  const allCategories: SummaryCategory[] = [
    { key: 'thinking', count: stats.thinkingCount, label: t('chat.processSummary.thinkingCount') },
    { key: 'command', count: stats.commandCount, label: t('chat.processSummary.commandCount') },
    { key: 'edit', count: stats.editCount, label: t('chat.processSummary.editCount') },
    { key: 'readSearch', count: stats.readSearchCount, label: t('chat.processSummary.readSearchCount') },
  ];
  const categories = allCategories.filter((category) => category.count > 0);

  const toggleLabel = t(expanded ? 'chat.processSummary.collapse' : 'chat.processSummary.expand');

  return (
    <div className="process-summary-bar" data-expanded={expanded ? 'true' : 'false'}>
      <button
        type="button"
        className="process-summary-toggle"
        onClick={onToggle}
        aria-expanded={expanded}
        aria-label={toggleLabel}
        title={toggleLabel}
      >
        <span className="process-summary-icon" aria-hidden="true">
          <AppIcon name={expanded ? 'UnfoldVertical' : 'FoldVertical'} size={14} />
        </span>
        <span className="process-summary-title">
          {t('chat.processSummary.completed', { count: stats.totalSteps })}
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
      </button>
    </div>
  );
}

export default ProcessSummaryBar;

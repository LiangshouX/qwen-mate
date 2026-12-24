import { useTranslation } from 'react-i18next';
import { AppIcon } from '../common/AppIcon';

interface BashToolHeaderProps {
  expanded: boolean;
  onToggle: () => void;
  description: string;
  isError: boolean;
  isCompleted: boolean;
  isInterrupted?: boolean;
}

export default function BashToolHeader({
  expanded,
  onToggle,
  description,
  isError,
  isCompleted,
  isInterrupted = false,
}: BashToolHeaderProps) {
  const { t } = useTranslation();
  const statusClass = isError ? 'error' : isCompleted ? 'completed' : isInterrupted ? 'interrupted' : 'pending';

  return (
    <div
      className={`task-header bash-tool-header ${expanded ? 'expanded' : ''}`}
      onClick={onToggle}
    >
      <div className="task-title-section">
        <span className="bash-tool-icon tool-timeline-icon">
          <AppIcon name="Terminal" size={14} />
        </span>
        <span className="bash-tool-title">{t('tools.runCommand')}</span>
        <span className="bash-tool-description">{description}</span>
      </div>

      <div
        className={`tool-status-indicator ${statusClass}`}
        title={isInterrupted ? t('tools.status.interrupted') : undefined}
      />
    </div>
  );
}

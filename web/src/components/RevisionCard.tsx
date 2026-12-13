import type { JobStatus as JobState } from '../data/contract';
import { Badge } from './Badge';
import { Button } from './Button';
import { JobStatus } from './JobStatus';
import { versionBadge, type VersionStatus } from './VersionRow';

interface RevisionCardProps {
  version: number;
  title: string;
  /** One line per change, already worded for the creator. */
  changes: string[];
  status: VersionStatus;
  job?: { state: JobState; label: string; progress?: number };
  /** Version to compare against. Omit for the first version. */
  compareWith?: number;
  onCompare?: () => void;
  onApprove?: () => void;
  onRetry?: () => void;
  /** Follows the same job again after a wait without a result. Shown only when given. */
  onResume?: () => void;
  /** Brings this older version back as a new one. Shown only when given. */
  onRestore?: () => void;
}

export function RevisionCard({
  version,
  title,
  changes,
  status,
  job,
  compareWith,
  onCompare,
  onApprove,
  onRetry,
  onResume,
  onRestore,
}: RevisionCardProps) {
  const badge = versionBadge[status];
  const busy = status === 'rendering';
  const showResume = onResume !== undefined;
  const showRestore = onRestore !== undefined;
  const showCompare = compareWith !== undefined && status !== 'failed';
  const showApprove = onApprove && (status === 'draft' || status === 'rendering');
  const showRetry = status === 'failed';

  return (
    <article className="flex flex-col gap-3 rounded-lg border border-border-default bg-bg-raised p-3">
      <header className="flex items-center gap-2">
        <span className="rounded-sm bg-bg-hover px-2 py-1 t-label text-text-primary">v{version}</span>
        <h3 className="min-w-0 flex-1 truncate t-body-strong text-text-primary">{title}</h3>
        <Badge tone={badge.tone}>{badge.label}</Badge>
      </header>
      {changes.length > 0 && (
        <ul className="flex flex-col t-label text-text-secondary">
          {changes.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
      {job && <JobStatus state={job.state} label={job.label} progress={job.progress} />}
      {(showCompare || showApprove || showRetry || showResume || showRestore) && (
        <div className="flex flex-wrap gap-2">
          {showCompare && (
            <Button variant="secondary" className="flex-1" disabled={busy} onClick={onCompare}>
              Compară cu v{compareWith}
            </Button>
          )}
          {showApprove && (
            <Button className="flex-1" disabled={busy} onClick={onApprove}>
              Aprobă v{version}
            </Button>
          )}
          {showRetry && (
            <Button variant="secondary" className="flex-1" onClick={onRetry}>
              Reîncearcă randarea
            </Button>
          )}
          {showResume && (
            <Button variant="secondary" className="flex-1" onClick={onResume}>
              Continuă urmărirea
            </Button>
          )}
          {showRestore && (
            <Button variant="secondary" className="flex-1" onClick={onRestore}>
              Revino la v{version}
            </Button>
          )}
        </div>
      )}
    </article>
  );
}

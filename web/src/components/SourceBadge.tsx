import type { SourceTool } from '../types';
import { SOURCE_META } from '../utils/format';

export function SourceBadge({ source }: { source: SourceTool | null }) {
  if (!source) {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-100 px-2.5 py-0.5 text-xs text-slate-600 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-400">
        待检测
      </span>
    );
  }
  const meta = SOURCE_META[source] ?? SOURCE_META.git;
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${meta.badgeClass}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${meta.dotClass}`} />
      {meta.label}
    </span>
  );
}

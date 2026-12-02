import { Gauge, Play, RefreshCw, Square } from 'lucide-react';
import type { QuotaFloatStatus } from '../types';
import { formatRelativeTime } from '../utils/format';

interface QuotaFloatBannerProps {
  status: QuotaFloatStatus | null;
  busy: boolean;
  onRefresh: () => void;
  onLaunch: () => void;
  onStop: () => void;
}

function pctTone(val: number | null): string {
  if (val === null) return 'text-slate-400';
  if (val <= 20) return 'text-amber-600 dark:text-amber-400';
  return 'text-emerald-600 dark:text-emerald-400';
}

export function QuotaFloatBanner({
  status,
  busy,
  onRefresh,
  onLaunch,
  onStop,
}: QuotaFloatBannerProps) {
  if (!status || (!status.installed && !status.codex && !status.antigravity)) {
    return null;
  }

  const agPrimary = status.antigravity?.groups[0] ?? null;
  const updatedAt = status.codex?.capturedAt || status.antigravity?.capturedAt || null;

  return (
    <div className="mb-6 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white px-5 py-3.5 dark:border-slate-800/80 dark:bg-slate-900/60">
      <div className="flex flex-wrap items-center gap-5">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-sky-50 text-sky-600 dark:bg-sky-500/15 dark:text-sky-400">
            <Gauge className="h-4 w-4" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                QuotaFloat 额度联动
              </span>
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium ${
                  status.running
                    ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300'
                    : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400'
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    status.running ? 'bg-emerald-500' : 'bg-slate-400'
                  }`}
                />
                {status.running ? '运行中' : '未运行'}
              </span>
            </div>
            <div className="text-[11px] text-slate-500">
              {updatedAt ? `最近快照 · ${formatRelativeTime(updatedAt)}` : '独立/联动均可使用'}
            </div>
          </div>
        </div>

        {status.codex && (
          <div className="flex items-center gap-2 rounded-xl border border-slate-200/80 bg-slate-50 px-3 py-1.5 text-xs dark:border-slate-800 dark:bg-slate-950/60">
            <span className="font-medium text-slate-600 dark:text-slate-300">Codex</span>
            <span>
              5h{' '}
              <strong className={pctTone(status.codex.fiveHourRemaining)}>
                {status.codex.fiveHourRemaining ?? '--'}%
              </strong>
            </span>
            <span className="text-slate-300 dark:text-slate-700">|</span>
            <span>
              周{' '}
              <strong className={pctTone(status.codex.weekRemaining)}>
                {status.codex.weekRemaining ?? '--'}%
              </strong>
            </span>
            {status.codex.resetCredits !== null && (
              <>
                <span className="text-slate-300 dark:text-slate-700">|</span>
                <span className="text-slate-500">重置 {status.codex.resetCredits}</span>
              </>
            )}
          </div>
        )}

        {agPrimary && (
          <div className="flex items-center gap-2 rounded-xl border border-slate-200/80 bg-slate-50 px-3 py-1.5 text-xs dark:border-slate-800 dark:bg-slate-950/60">
            <span className="font-medium text-slate-600 dark:text-slate-300">
              Antigravity ({agPrimary.label})
            </span>
            <span>
              5h{' '}
              <strong className={pctTone(agPrimary.fiveHourRemaining)}>
                {agPrimary.fiveHourRemaining ?? '--'}%
              </strong>
            </span>
            <span className="text-slate-300 dark:text-slate-700">|</span>
            <span>
              周{' '}
              <strong className={pctTone(agPrimary.weekRemaining)}>
                {agPrimary.weekRemaining ?? '--'}%
              </strong>
            </span>
          </div>
        )}
      </div>

      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={onRefresh}
          disabled={busy}
          title="刷新额度快照"
          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-600 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} />
          刷新
        </button>

        {status.installed && (
          <button
            type="button"
            onClick={onLaunch}
            disabled={busy}
            className="inline-flex items-center gap-1 rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-50"
          >
            <Play className="h-3 w-3" />
            {status.running ? '唤起浮窗' : '启动 QuotaFloat'}
          </button>
        )}

        {status.running && (
          <button
            type="button"
            onClick={onStop}
            disabled={busy}
            title="关闭 QuotaFloat"
            className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs text-rose-700 hover:bg-rose-100 disabled:opacity-50 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300 dark:hover:bg-rose-500/20"
          >
            <Square className="h-3 w-3" />
            关闭
          </button>
        )}
      </div>
    </div>
  );
}

import { Eye, Gauge, Layers, Minimize2, Power, PowerOff, RefreshCw } from 'lucide-react';
import type { QuotaFloatStatus, SuiteAction, SuiteStatus, SuiteTarget } from '../types';
import { formatRelativeTime } from '../utils/format';

interface QuotaFloatBannerProps {
  quotaStatus: QuotaFloatStatus | null;
  suiteStatus: SuiteStatus | null;
  busy: boolean;
  onRefresh: () => void;
  onControl: (target: SuiteTarget, action: SuiteAction) => void;
}

function pctTone(val: number | null): string {
  if (val === null) return 'text-slate-400';
  if (val <= 20) return 'text-amber-600 dark:text-amber-400';
  return 'text-emerald-600 dark:text-emerald-400';
}

function renderStatePill(running: boolean, visible: boolean) {
  if (!running) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] text-slate-500 dark:bg-slate-800 dark:text-slate-400">
        <span className="h-1.5 w-1.5 rounded-full bg-slate-400" />
        已关闭
      </span>
    );
  }
  if (!visible) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] text-amber-700 dark:bg-amber-500/15 dark:text-amber-300">
        <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
        托盘中
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
      <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
      显示中
    </span>
  );
}

export function QuotaFloatBanner({
  quotaStatus,
  suiteStatus,
  busy,
  onRefresh,
  onControl,
}: QuotaFloatBannerProps) {
  const wfRunning = suiteStatus?.worklogFloating.running ?? false;
  const wfVisible = suiteStatus?.worklogFloating.visible ?? false;
  const qfInstalled = suiteStatus?.quotaFloat.installed ?? quotaStatus?.installed ?? false;
  const qfRunning = suiteStatus?.quotaFloat.running ?? quotaStatus?.running ?? false;
  const qfVisible = suiteStatus?.quotaFloat.visible ?? false;

  const agPrimary = quotaStatus?.antigravity?.groups[0] ?? null;
  const updatedAt = quotaStatus?.codex?.capturedAt || quotaStatus?.antigravity?.capturedAt || null;

  return (
    <div className="mb-6 rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800/80 dark:bg-slate-900/60">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-400">
              <Layers className="h-4 w-4" />
            </div>
            <div>
              <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                统一浮窗管理
              </div>
              <div className="text-[11px] text-slate-500">
                可独立使用，也可一键开关或最小化全部浮窗
              </div>
            </div>
          </div>

          {/* AI Worklog floater control pill */}
          <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs dark:border-slate-800 dark:bg-slate-950/60">
            <span className="font-medium text-slate-700 dark:text-slate-200">AI Worklog</span>
            {renderStatePill(wfRunning, wfVisible)}
            {wfRunning && (
              <button
                type="button"
                disabled={busy}
                onClick={() => onControl('worklog', wfVisible ? 'minimize' : 'restore')}
                title={wfVisible ? '最小化到托盘' : '从托盘恢复显示'}
                className="rounded-md p-1 text-slate-500 hover:bg-slate-200 hover:text-slate-800 dark:hover:bg-slate-800 dark:hover:text-slate-100"
              >
                {wfVisible ? <Minimize2 className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              </button>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={() => onControl('worklog', wfRunning ? 'off' : 'on')}
              title={wfRunning ? '关闭 AI Worklog 浮窗' : '开启 AI Worklog 浮窗'}
              className={`rounded-md p-1 transition ${
                wfRunning
                  ? 'text-emerald-600 hover:bg-rose-50 hover:text-rose-600 dark:text-emerald-400 dark:hover:bg-rose-950/50 dark:hover:text-rose-300'
                  : 'text-slate-400 hover:bg-indigo-50 hover:text-indigo-600 dark:hover:bg-indigo-500/15 dark:hover:text-indigo-300'
              }`}
            >
              {wfRunning ? <Power className="h-3.5 w-3.5" /> : <PowerOff className="h-3.5 w-3.5" />}
            </button>
          </div>

          {/* QuotaFloat floater control pill */}
          {qfInstalled && (
            <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs dark:border-slate-800 dark:bg-slate-950/60">
              <Gauge className="h-3.5 w-3.5 text-sky-500" />
              <span className="font-medium text-slate-700 dark:text-slate-200">QuotaFloat</span>
              {renderStatePill(qfRunning, qfVisible)}
              {qfRunning && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onControl('quotafloat', qfVisible ? 'minimize' : 'restore')}
                  title={qfVisible ? '最小化到托盘' : '从托盘恢复显示'}
                  className="rounded-md p-1 text-slate-500 hover:bg-slate-200 hover:text-slate-800 dark:hover:bg-slate-800 dark:hover:text-slate-100"
                >
                  {qfVisible ? (
                    <Minimize2 className="h-3.5 w-3.5" />
                  ) : (
                    <Eye className="h-3.5 w-3.5" />
                  )}
                </button>
              )}
              <button
                type="button"
                disabled={busy}
                onClick={() => onControl('quotafloat', qfRunning ? 'off' : 'on')}
                title={qfRunning ? '关闭 QuotaFloat' : '开启 QuotaFloat'}
                className={`rounded-md p-1 transition ${
                  qfRunning
                    ? 'text-emerald-600 hover:bg-rose-50 hover:text-rose-600 dark:text-emerald-400 dark:hover:bg-rose-950/50 dark:hover:text-rose-300'
                    : 'text-slate-400 hover:bg-sky-50 hover:text-sky-600 dark:hover:bg-sky-500/15 dark:hover:text-sky-300'
                }`}
              >
                {qfRunning ? <Power className="h-3.5 w-3.5" /> : <PowerOff className="h-3.5 w-3.5" />}
              </button>
            </div>
          )}
        </div>

        {/* Unified master actions */}
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={busy}
            onClick={onRefresh}
            title="刷新状态与额度"
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-600 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} />
            刷新
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={() => onControl(qfInstalled ? 'all' : 'worklog', 'restore')}
            className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
          >
            <Eye className="h-3.5 w-3.5" />
            {qfInstalled ? '全部显示' : '显示浮窗'}
          </button>

          <button
            type="button"
            disabled={busy || (!wfRunning && !qfRunning)}
            onClick={() => onControl(qfInstalled ? 'all' : 'worklog', 'minimize')}
            className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-800 hover:bg-amber-100 disabled:opacity-40 dark:border-amber-500/35 dark:bg-amber-500/10 dark:text-amber-300 dark:hover:bg-amber-500/20"
          >
            <Minimize2 className="h-3.5 w-3.5" />
            {qfInstalled ? '全部最小化' : '最小化到托盘'}
          </button>

          <button
            type="button"
            disabled={busy || (!wfRunning && !qfRunning)}
            onClick={() => onControl(qfInstalled ? 'all' : 'worklog', 'off')}
            className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-100 disabled:opacity-40 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300 dark:hover:bg-rose-500/20"
          >
            <PowerOff className="h-3.5 w-3.5" />
            {qfInstalled ? '全部关闭' : '关闭浮窗'}
          </button>
        </div>
      </div>

      {/* Live Quota summary row when available */}
      {(quotaStatus?.codex || agPrimary) && (
        <div className="mt-3 flex flex-wrap items-center gap-3 border-t border-slate-200/70 pt-2.5 text-xs dark:border-slate-800/70">
          {quotaStatus?.codex && (
            <div className="flex items-center gap-2 text-slate-600 dark:text-slate-300">
              <span className="font-medium">Codex 额度:</span>
              <span>
                5h{' '}
                <strong className={pctTone(quotaStatus.codex.fiveHourRemaining)}>
                  {quotaStatus.codex.fiveHourRemaining ?? '--'}%
                </strong>
              </span>
              <span className="text-slate-300 dark:text-slate-700">|</span>
              <span>
                周{' '}
                <strong className={pctTone(quotaStatus.codex.weekRemaining)}>
                  {quotaStatus.codex.weekRemaining ?? '--'}%
                </strong>
              </span>
              {quotaStatus.codex.resetCredits !== null && (
                <>
                  <span className="text-slate-300 dark:text-slate-700">|</span>
                  <span className="text-slate-500">可用重置 {quotaStatus.codex.resetCredits}</span>
                </>
              )}
            </div>
          )}

          {agPrimary && (
            <div className="flex items-center gap-2 text-slate-600 dark:text-slate-300">
              <span className="font-medium">Antigravity ({agPrimary.label}):</span>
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

          {updatedAt && (
            <span className="ml-auto text-[11px] text-slate-400 dark:text-slate-500">
              额度快照更新于 {formatRelativeTime(updatedAt)}
            </span>
          )}
        </div>
      )}
    </div>
  );
}

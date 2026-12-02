import {
  Clock,
  FolderOpen,
  GitBranch,
  History,
  Pin,
  RefreshCw,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { ProjectRecord } from '../types';
import { formatExactTime, formatRelativeTime } from '../utils/format';
import { SourceBadge } from './SourceBadge';

interface ProjectCardProps {
  project: ProjectRecord;
  refreshing: boolean;
  analyzing: boolean;
  onTogglePin: (project: ProjectRecord) => void;
  onRefresh: (id: string) => void;
  onAnalyze: (id: string) => void;
  onOpenTimeline: (project: ProjectRecord) => void;
  onOpenFolder: (id: string) => void;
  onDelete: (project: ProjectRecord) => void;
}

export function ProjectCard({
  project,
  refreshing,
  analyzing,
  onTogglePin,
  onRefresh,
  onAnalyze,
  onOpenTimeline,
  onOpenFolder,
  onDelete,
}: ProjectCardProps) {
  const filesPreview = project.lastFiles.slice(0, 4);
  const extraFiles = Math.max(0, project.lastFiles.length - filesPreview.length);

  return (
    <div
      onClick={() => onOpenTimeline(project)}
      className={`group relative flex cursor-pointer flex-col justify-between rounded-2xl border p-5 transition-all hover:shadow-lg ${
        project.pinned
          ? 'border-amber-400/70 bg-amber-50/40 hover:border-amber-500 dark:border-amber-500/45 dark:bg-slate-900/85 dark:hover:border-amber-400/70 dark:hover:shadow-amber-950/20'
          : 'border-slate-200 bg-white hover:border-indigo-400 hover:shadow-slate-200/70 dark:border-slate-800/90 dark:bg-slate-900/70 dark:hover:border-indigo-500/50 dark:hover:bg-slate-900 dark:hover:shadow-indigo-950/30'
      }`}
    >
      <div>
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              {project.pinned && (
                <span
                  title="已置顶"
                  className="inline-flex shrink-0 items-center gap-0.5 rounded-md bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 dark:bg-amber-500/20 dark:text-amber-300"
                >
                  <Pin className="h-2.5 w-2.5" />
                  置顶
                </span>
              )}
              <h3 className="truncate text-base font-semibold text-slate-900 dark:text-slate-100">
                {project.name}
              </h3>
              {project.isGitRepo && project.gitBranch && (
                <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                  <GitBranch className="h-3 w-3 text-slate-400" />
                  {project.gitBranch}
                </span>
              )}
            </div>
            <p
              className="mt-1 truncate font-mono text-xs text-slate-500 dark:text-slate-500"
              title={project.path}
            >
              {project.path}
            </p>
          </div>
          <SourceBadge source={project.lastSource} />
        </div>

        <div className="mt-4 rounded-xl border border-slate-200/80 bg-slate-50/80 p-3.5 dark:border-slate-800/80 dark:bg-slate-950/60">
          <div className="mb-1.5 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span className="font-medium text-slate-700 dark:text-slate-300">
              最后一次更新做了什么
            </span>
            <span
              className="inline-flex items-center gap-1"
              title={formatExactTime(project.lastUpdatedAt)}
            >
              <Clock className="h-3 w-3" />
              {formatRelativeTime(project.lastUpdatedAt)}
            </span>
          </div>

          {project.lastTitle || project.lastSummary ? (
            <>
              {project.lastTitle && (
                <div className="text-sm font-medium text-slate-900 line-clamp-1 dark:text-slate-100">
                  {project.lastTitle}
                </div>
              )}
              {project.lastSummary && (
                <p className="mt-1 text-xs leading-relaxed text-slate-600 line-clamp-3 whitespace-pre-line dark:text-slate-400">
                  {project.lastSummary}
                </p>
              )}
            </>
          ) : (
            <p className="text-xs italic text-slate-400 dark:text-slate-500">
              暂未捕获到更新记录。可以点击右下角刷新或直接在该项目中开始工作。
            </p>
          )}
        </div>

        {filesPreview.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {filesPreview.map((f) => (
              <span
                key={`${f.status}-${f.path}`}
                className="inline-flex max-w-[180px] items-center gap-1 truncate rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-[11px] text-slate-700 dark:border-slate-800 dark:bg-slate-950/80 dark:text-slate-300"
                title={`${f.status}: ${f.path}`}
              >
                <span className="text-indigo-600 dark:text-indigo-400">{f.status}</span>
                <span className="truncate">{f.path.split('/').at(-1)}</span>
              </span>
            ))}
            {extraFiles > 0 && (
              <span className="inline-flex items-center rounded-md bg-slate-100 px-2 py-0.5 text-[11px] text-slate-500 dark:bg-slate-800/70 dark:text-slate-400">
                +{extraFiles} 个文件
              </span>
            )}
          </div>
        )}
      </div>

      <div
        className="mt-4 flex items-center justify-between border-t border-slate-200/80 pt-3 dark:border-slate-800/70"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 text-xs text-slate-500">
          <span
            className={`inline-block h-2 w-2 rounded-full ${
              project.watchEnabled ? 'bg-emerald-500 dark:bg-emerald-400' : 'bg-slate-400 dark:bg-slate-600'
            }`}
          />
          <span>{project.watchEnabled ? '实时监听中' : '监听已暂停'}</span>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => onTogglePin(project)}
            title={project.pinned ? '取消置顶' : '置顶该项目'}
            className={`rounded-lg p-1.5 transition ${
              project.pinned
                ? 'bg-amber-100 text-amber-600 hover:bg-amber-200 dark:bg-amber-500/20 dark:text-amber-300 dark:hover:bg-amber-500/30'
                : 'text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-100'
            }`}
          >
            <Pin className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => onAnalyze(project.id)}
            disabled={analyzing}
            title="使用 DeepSeek AI 分析最后一次更新"
            className="rounded-lg p-1.5 text-amber-500 transition hover:bg-amber-50 hover:text-amber-600 disabled:opacity-50 dark:text-amber-400/80 dark:hover:bg-amber-500/10 dark:hover:text-amber-300"
          >
            <Sparkles className={`h-4 w-4 ${analyzing ? 'animate-pulse' : ''}`} />
          </button>
          <button
            type="button"
            onClick={() => onRefresh(project.id)}
            disabled={refreshing}
            title="立即扫描 AI 会话与 Git 改动"
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 disabled:opacity-50 dark:hover:bg-slate-800 dark:hover:text-slate-100"
          >
            <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin text-indigo-500' : ''}`} />
          </button>
          <button
            type="button"
            onClick={() => onOpenFolder(project.id)}
            title="在资源管理器中打开"
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-100"
          >
            <FolderOpen className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => onOpenTimeline(project)}
            title="查看历史时间线"
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-100"
          >
            <History className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => onDelete(project)}
            title="移除监控（不会删除本地项目文件）"
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/60 dark:hover:text-rose-400"
          >
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
}

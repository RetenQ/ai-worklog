import { useEffect, useState } from 'react';
import {
  Check,
  Edit3,
  FileText,
  GitCommit,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import type { ProjectRecord, WorklogEntry } from '../types';
import { formatExactTime, formatRelativeTime } from '../utils/format';
import { SourceBadge } from './SourceBadge';

interface ProjectTimelineDrawerProps {
  project: ProjectRecord | null;
  onClose: () => void;
  onProjectUpdated: (project: ProjectRecord) => void;
}

export function ProjectTimelineDrawer({
  project,
  onClose,
  onProjectUpdated,
}: ProjectTimelineDrawerProps) {
  const [logs, setLogs] = useState<WorklogEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editSummary, setEditSummary] = useState('');

  const [showAddNote, setShowAddNote] = useState(false);
  const [noteTitle, setNoteTitle] = useState('');
  const [noteSummary, setNoteSummary] = useState('');
  const [saving, setSaving] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [analyzeNote, setAnalyzeNote] = useState('');

  const loadLogs = async (projectId: string) => {
    setLoading(true);
    try {
      const res = await api.getProjectLogs(projectId);
      setLogs(res.logs);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (project) {
      void loadLogs(project.id);
    } else {
      setLogs([]);
    }
    setEditingId(null);
    setShowAddNote(false);
  }, [project?.id, project?.lastUpdatedAt]);

  if (!project) return null;

  const handleTogglePin = async () => {
    const res = await api.updateProject(project.id, { pinned: !project.pinned });
    onProjectUpdated(res.project);
  };

  const handleToggleWatch = async () => {
    const res = await api.updateProject(project.id, { watchEnabled: !project.watchEnabled });
    onProjectUpdated(res.project);
  };

  const handleToggleExport = async () => {
    const res = await api.updateProject(project.id, {
      exportWorklogFile: !project.exportWorklogFile,
    });
    onProjectUpdated(res.project);
  };

  const handleRefresh = async () => {
    setLoading(true);
    try {
      const res = await api.refreshProject(project.id);
      onProjectUpdated(res.project);
      await loadLogs(project.id);
    } finally {
      setLoading(false);
    }
  };

  const handleAnalyze = async () => {
    setAnalyzing(true);
    setAnalyzeNote('');
    try {
      const res = await api.analyzeProject(project.id);
      onProjectUpdated(res.project);
      setAnalyzeNote(res.message);
      await loadLogs(project.id);
    } catch (err) {
      setAnalyzeNote((err as Error).message);
    } finally {
      setAnalyzing(false);
    }
  };

  const handleStartEdit = (entry: WorklogEntry) => {
    setEditingId(entry.id);
    setEditTitle(entry.title);
    setEditSummary(entry.summary);
  };

  const handleSaveEdit = async (entryId: string) => {
    setSaving(true);
    try {
      const res = await api.updateLog(entryId, { title: editTitle, summary: editSummary });
      setEditingId(null);
      onProjectUpdated(res.project);
      await loadLogs(project.id);
    } finally {
      setSaving(false);
    }
  };

  const handleAddNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!noteTitle.trim() && !noteSummary.trim()) return;
    setSaving(true);
    try {
      const res = await api.addManualLog(project.id, {
        title: noteTitle.trim() || '手动工作记录',
        summary: noteSummary.trim() || noteTitle.trim(),
      });
      setNoteTitle('');
      setNoteSummary('');
      setShowAddNote(false);
      onProjectUpdated(res.project);
      await loadLogs(project.id);
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteLog = async (entryId: string) => {
    await api.deleteLog(entryId);
    await loadLogs(project.id);
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/50 backdrop-blur-xs">
      <div className="flex h-full w-full max-w-2xl flex-col border-l border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-950">
        <div className="flex items-start justify-between border-b border-slate-200 px-6 py-5 dark:border-slate-800">
          <div className="min-w-0 pr-4">
            <h2 className="truncate text-lg font-semibold text-slate-900 dark:text-slate-100">
              {project.name}
            </h2>
            <p className="mt-1 truncate font-mono text-xs text-slate-500">{project.path}</p>
            <div className="mt-3 flex flex-wrap items-center gap-3 text-xs">
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={project.pinned}
                  onChange={() => void handleTogglePin()}
                  className="rounded border-slate-300 accent-amber-500 dark:border-slate-700 dark:bg-slate-900"
                />
                置顶该项目
              </label>
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={project.watchEnabled}
                  onChange={() => void handleToggleWatch()}
                  className="rounded border-slate-300 accent-indigo-600 dark:border-slate-700 dark:bg-slate-900"
                />
                自动监听文件与会话
              </label>
              <label
                className="inline-flex cursor-pointer items-center gap-1.5 text-slate-700 dark:text-slate-300"
                title="开启后会在项目目录写入 .ai-worklog/latest.json，方便其他 AI 打开项目时直接读取上次进度"
              >
                <input
                  type="checkbox"
                  checked={project.exportWorklogFile}
                  onChange={() => void handleToggleExport()}
                  className="rounded border-slate-300 accent-indigo-600 dark:border-slate-700 dark:bg-slate-900"
                />
                同步写入 .ai-worklog/latest.json
              </label>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleAnalyze()}
              disabled={analyzing}
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-700 hover:bg-amber-100 disabled:opacity-50 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-300 dark:hover:bg-amber-500/20"
            >
              <Sparkles className={`h-3.5 w-3.5 ${analyzing ? 'animate-pulse' : ''}`} />
              {analyzing ? 'AI 分析中...' : 'DeepSeek 分析'}
            </button>
            <button
              type="button"
              onClick={() => setShowAddNote((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <Plus className="h-3.5 w-3.5" />
              手动补充
            </button>
            <button
              type="button"
              onClick={() => void handleRefresh()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              重新扫描
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-100"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-4">
          {analyzeNote && (
            <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-2 text-xs text-amber-800 dark:border-amber-500/30 dark:bg-amber-950/30 dark:text-amber-200">
              {analyzeNote}
            </div>
          )}
          {showAddNote && (
            <form
              onSubmit={(e) => void handleAddNote(e)}
              className="rounded-xl border border-indigo-300 bg-slate-50 p-4 space-y-3 dark:border-indigo-500/40 dark:bg-slate-900/90"
            >
              <div className="text-xs font-medium text-indigo-600 dark:text-indigo-300">
                新增一条手动工作记录
              </div>
              <input
                type="text"
                value={noteTitle}
                onChange={(e) => setNoteTitle(e.target.value)}
                placeholder="简短标题，例如：用网页版 Claude 优化了状态机"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
              <textarea
                rows={3}
                value={noteSummary}
                onChange={(e) => setNoteSummary(e.target.value)}
                placeholder="详细说明本次更新做了什么..."
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowAddNote(false)}
                  className="rounded-lg px-3 py-1.5 text-xs text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500"
                >
                  保存记录
                </button>
              </div>
            </form>
          )}

          {loading && logs.length === 0 ? (
            <div className="py-12 text-center text-sm text-slate-500">正在加载更新时间线...</div>
          ) : logs.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 py-12 text-center text-sm text-slate-500 dark:border-slate-800">
              该项目尚无历史更新记录。点击右上角“重新扫描”或修改文件即可自动生成。
            </div>
          ) : (
            logs.map((entry, idx) => (
              <div
                key={entry.id}
                className={`rounded-xl border p-4 ${
                  idx === 0
                    ? 'border-indigo-300 bg-indigo-50/40 dark:border-indigo-500/40 dark:bg-slate-900/90'
                    : 'border-slate-200 bg-slate-50/60 dark:border-slate-800/80 dark:bg-slate-900/40'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <SourceBadge source={entry.sourceTool} />
                    {idx === 0 && (
                      <span className="rounded-md bg-indigo-100 px-2 py-0.5 text-[11px] font-medium text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-300">
                        最新更新
                      </span>
                    )}
                    {entry.modelName && (
                      <span className="rounded-md bg-slate-200/80 px-2 py-0.5 font-mono text-[11px] text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                        {entry.modelName}
                      </span>
                    )}
                    {entry.isManualEdited && (
                      <span className="text-[11px] text-slate-500">已手动编辑</span>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5">
                    <span className="text-xs text-slate-500 dark:text-slate-400" title={formatExactTime(entry.endedAt)}>
                      {formatRelativeTime(entry.endedAt)} · {formatExactTime(entry.endedAt)}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleStartEdit(entry)}
                      title="编辑标题与摘要"
                      className="rounded p-1 text-slate-400 hover:bg-slate-200 hover:text-slate-700 dark:text-slate-500 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteLog(entry.id)}
                      title="删除这条记录"
                      className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:text-slate-500 dark:hover:bg-rose-950/60 dark:hover:text-rose-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {editingId === entry.id ? (
                  <div className="mt-3 space-y-2">
                    <input
                      type="text"
                      value={editTitle}
                      onChange={(e) => setEditTitle(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                    <textarea
                      rows={3}
                      value={editSummary}
                      onChange={(e) => setEditSummary(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-800 outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
                    />
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        className="rounded-lg px-2.5 py-1 text-xs text-slate-500"
                      >
                        取消
                      </button>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void handleSaveEdit(entry.id)}
                        className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1 text-xs text-white hover:bg-indigo-500"
                      >
                        <Check className="h-3.5 w-3.5" />
                        保存
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="mt-3">
                    <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {entry.title}
                    </h4>
                    <p className="mt-1.5 whitespace-pre-line text-xs leading-relaxed text-slate-700 dark:text-slate-300">
                      {entry.summary}
                    </p>
                  </div>
                )}

                {entry.userPromptSnippet && (
                  <div className="mt-3 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-950/70 dark:text-slate-400">
                    <span className="font-medium text-slate-800 dark:text-slate-300">原始指令：</span>
                    {entry.userPromptSnippet}
                  </div>
                )}

                {(entry.changedFiles.length > 0 || entry.diffStat || entry.gitCommitHash) && (
                  <div className="mt-3 border-t border-slate-200/80 pt-2.5 dark:border-slate-800/70">
                    <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400">
                      {entry.gitCommitHash && (
                        <span className="inline-flex items-center gap-1 font-mono">
                          <GitCommit className="h-3.5 w-3.5 text-slate-400 dark:text-slate-500" />
                          {entry.gitCommitHash.slice(0, 7)}
                        </span>
                      )}
                      {entry.diffStat && <span>{entry.diffStat}</span>}
                    </div>
                    {entry.changedFiles.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {entry.changedFiles.map((f) => (
                          <span
                            key={`${f.status}-${f.path}`}
                            className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-0.5 font-mono text-[11px] text-slate-700 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300"
                          >
                            <FileText className="h-3 w-3 text-slate-400 dark:text-slate-500" />
                            <span className="text-indigo-600 dark:text-indigo-400">{f.status}</span>
                            <span>{f.path}</span>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

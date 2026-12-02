import { useState } from 'react';
import { FolderPlus, FolderSearch, GitBranch, Loader2, X } from 'lucide-react';
import { api } from '../api/client';
import type { ProjectRecord, SubdirCandidate } from '../types';

interface AddProjectModalProps {
  open: boolean;
  onClose: () => void;
  onAdded: (projects: ProjectRecord[]) => void;
}

export function AddProjectModal({ open, onClose, onAdded }: AddProjectModalProps) {
  const [tab, setTab] = useState<'single' | 'batch'>('single');
  const [folderPath, setFolderPath] = useState('');
  const [projectName, setProjectName] = useState('');
  const [exportWorklogFile, setExportWorklogFile] = useState(false);

  const [parentPath, setParentPath] = useState('');
  const [candidates, setCandidates] = useState<SubdirCandidate[]>([]);
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(new Set());

  const [picking, setPicking] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  if (!open) return null;

  const handlePickSingle = async () => {
    setPicking(true);
    setError('');
    try {
      const res = await api.pickFolder();
      if (res.path) {
        setFolderPath(res.path);
        if (!projectName) {
          const base = res.path.split(/[/\\]/).filter(Boolean).at(-1) || '';
          setProjectName(base);
        }
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setPicking(false);
    }
  };

  const handlePickParent = async () => {
    setPicking(true);
    setError('');
    try {
      const res = await api.pickFolder();
      if (res.path) {
        setParentPath(res.path);
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setPicking(false);
    }
  };

  const handleScanSubdirs = async () => {
    setScanning(true);
    setError('');
    try {
      const res = await api.scanSubdirs(parentPath);
      setCandidates(res.subdirs);
      setSelectedPaths(new Set());
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setScanning(false);
    }
  };

  const handleAddSingle = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!folderPath.trim()) {
      setError('请选择或输入项目文件夹路径');
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      const res = await api.addProject({
        path: folderPath.trim(),
        name: projectName.trim() || undefined,
        exportWorklogFile,
      });
      onAdded([res.project]);
      setFolderPath('');
      setProjectName('');
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleBatchAdd = async () => {
    if (selectedPaths.size === 0) return;
    setSubmitting(true);
    setError('');
    const added: ProjectRecord[] = [];
    try {
      for (const p of selectedPaths) {
        try {
          const res = await api.addProject({ path: p, exportWorklogFile });
          added.push(res.project);
        } catch {
          // skip duplicate or inaccessible
        }
      }
      if (added.length > 0) onAdded(added);
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  const toggleCandidate = (p: string) => {
    setSelectedPaths((prev) => {
      const next = new Set(prev);
      if (next.has(p)) next.delete(p);
      else next.add(p);
      return next;
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs">
      <div className="w-full max-w-xl rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-slate-950">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">添加项目文件夹</h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-4 flex gap-2 rounded-xl bg-slate-100 p-1 text-xs dark:bg-slate-900">
          <button
            type="button"
            onClick={() => {
              setTab('single');
              setError('');
            }}
            className={`flex-1 rounded-lg py-2 font-medium transition ${
              tab === 'single'
                ? 'bg-indigo-600 text-white'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            添加单个项目
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('batch');
              setError('');
            }}
            className={`flex-1 rounded-lg py-2 font-medium transition ${
              tab === 'batch'
                ? 'bg-indigo-600 text-white'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            从父目录批量导入
          </button>
        </div>

        {error && (
          <div className="mt-3 rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-500/40 dark:bg-rose-950/50 dark:text-rose-300">
            {error}
          </div>
        )}

        {tab === 'single' ? (
          <form onSubmit={(e) => void handleAddSingle(e)} className="mt-4 space-y-4">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                项目文件夹路径
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={folderPath}
                  onChange={(e) => setFolderPath(e.target.value)}
                  placeholder="例如：C:\Projects\my-app"
                  className="flex-1 rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900 outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
                <button
                  type="button"
                  onClick={() => void handlePickSingle()}
                  disabled={picking}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  <FolderSearch className="h-4 w-4 text-indigo-500 dark:text-indigo-400" />
                  {picking ? '选择中...' : '浏览'}
                </button>
              </div>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                显示名称（可选，默认使用文件夹名）
              </label>
              <input
                type="text"
                value={projectName}
                onChange={(e) => setProjectName(e.target.value)}
                placeholder="自动识别文件夹名称"
                className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-900 outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              />
            </div>

            <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={exportWorklogFile}
                onChange={(e) => setExportWorklogFile(e.target.checked)}
                className="rounded border-slate-300 accent-indigo-600 dark:border-slate-700 dark:bg-slate-900"
              />
              在项目内同步生成 <code className="text-indigo-600 dark:text-indigo-300">.ai-worklog/latest.json</code>（方便其他 AI 读取）
            </label>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl px-4 py-2 text-xs text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
              >
                {submitting ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <FolderPlus className="h-4 w-4" />
                )}
                {submitting ? '添加并扫描中...' : '添加并回溯最近记录'}
              </button>
            </div>
          </form>
        ) : (
          <div className="mt-4 space-y-4">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                父级目录（自动列出子项目文件夹）
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={parentPath}
                  onChange={(e) => setParentPath(e.target.value)}
                  placeholder="例如：C:\Projects"
                  className="flex-1 rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900 outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
                <button
                  type="button"
                  onClick={() => void handlePickParent()}
                  disabled={picking}
                  className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  浏览
                </button>
                <button
                  type="button"
                  onClick={() => void handleScanSubdirs()}
                  disabled={scanning}
                  className="rounded-xl bg-slate-200 px-3 py-2 text-xs font-medium text-slate-800 hover:bg-slate-300 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
                >
                  {scanning ? '扫描中...' : '扫描子目录'}
                </button>
              </div>
            </div>

            {candidates.length > 0 && (
              <div className="max-h-60 space-y-1.5 overflow-y-auto rounded-xl border border-slate-200 bg-slate-50 p-2 dark:border-slate-800 dark:bg-slate-900/50">
                {candidates.map((item) => (
                  <label
                    key={item.path}
                    className={`flex items-center justify-between rounded-lg px-3 py-2 text-xs ${
                      item.alreadyAdded
                        ? 'opacity-50'
                        : 'cursor-pointer hover:bg-slate-200/70 dark:hover:bg-slate-800/70'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <input
                        type="checkbox"
                        disabled={item.alreadyAdded}
                        checked={item.alreadyAdded || selectedPaths.has(item.path)}
                        onChange={() => toggleCandidate(item.path)}
                        className="rounded border-slate-300 accent-indigo-600 dark:border-slate-700 dark:bg-slate-900"
                      />
                      <span className="truncate font-medium text-slate-800 dark:text-slate-200">
                        {item.name}
                      </span>
                      {item.isGitRepo && (
                        <span className="inline-flex items-center gap-0.5 rounded bg-slate-200 px-1.5 py-0.5 text-[10px] text-slate-600 dark:bg-slate-800 dark:text-slate-400">
                          <GitBranch className="h-2.5 w-2.5" />
                          Git
                        </span>
                      )}
                    </div>
                    <span className="text-[11px] text-slate-500">
                      {item.alreadyAdded ? '已添加' : '待导入'}
                    </span>
                  </label>
                ))}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl px-4 py-2 text-xs text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200"
              >
                取消
              </button>
              <button
                type="button"
                disabled={submitting || selectedPaths.size === 0}
                onClick={() => void handleBatchAdd()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
              >
                {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
                导入所选 ({selectedPaths.size})
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

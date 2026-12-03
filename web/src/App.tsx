import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  FolderPlus,
  Moon,
  PictureInPicture2,
  RefreshCw,
  Search,
  Settings2,
  Sun,
} from 'lucide-react';
import { api } from './api/client';
import { AddProjectModal } from './components/AddProjectModal';
import { ProjectCard } from './components/ProjectCard';
import { ProjectTimelineDrawer } from './components/ProjectTimelineDrawer';
import { QuotaFloatBanner } from './components/QuotaFloatBanner';
import { SettingsModal } from './components/SettingsModal';
import type {
  AdapterHealth,
  ProjectRecord,
  QuotaFloatStatus,
  SourceTool,
  SuiteAction,
  SuiteStatus,
  SuiteTarget,
  UiTheme,
} from './types';
import { isToday, SOURCE_META } from './utils/format';

function sortProjects(items: ProjectRecord[]): ProjectRecord[] {
  return [...items].sort((a, b) => {
    const pinDiff = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));
    if (pinDiff !== 0) return pinDiff;
    const timeDiff = (b.lastUpdatedAt || b.createdAt).localeCompare(
      a.lastUpdatedAt || a.createdAt
    );
    if (timeDiff !== 0) return timeDiff;
    return a.name.localeCompare(b.name);
  });
}

function applyDocumentTheme(theme: UiTheme) {
  if (theme === 'dark') {
    document.documentElement.classList.add('dark');
  } else {
    document.documentElement.classList.remove('dark');
  }
  try {
    localStorage.setItem('ai-worklog-theme', theme);
  } catch {
    // ignore storage errors
  }
}

export function App() {
  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [adapters, setAdapters] = useState<AdapterHealth[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshingIds, setRefreshingIds] = useState<Set<string>>(new Set());
  const [analyzingIds, setAnalyzingIds] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState('');
  const [sourceFilter, setSourceFilter] = useState<SourceTool | 'all'>('all');

  const [theme, setTheme] = useState<UiTheme>(() => {
    try {
      return localStorage.getItem('ai-worklog-theme') === 'light' ? 'light' : 'dark';
    } catch {
      return 'dark';
    }
  });

  const [showAddModal, setShowAddModal] = useState(false);
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [floatingRunning, setFloatingRunning] = useState(false);
  const [quotaFloat, setQuotaFloat] = useState<QuotaFloatStatus | null>(null);
  const [suiteStatus, setSuiteStatus] = useState<SuiteStatus | null>(null);
  const [quotaBusy, setQuotaBusy] = useState(false);
  const [, setTimeTick] = useState(0);
  const [activeDrawerProject, setActiveDrawerProject] = useState<ProjectRecord | null>(null);

  useEffect(() => {
    applyDocumentTheme(theme);
  }, [theme]);

  const handleChangeTheme = (nextTheme: UiTheme) => {
    setTheme(nextTheme);
    applyDocumentTheme(nextTheme);
    void api.saveUiSettings(nextTheme);
  };

  const loadAll = async () => {
    setLoading(true);
    try {
      const [projRes, adpRes, suiteRes, uiRes, qfRes] = await Promise.all([
        api.listProjects(),
        api.getAdaptersStatus(),
        api.getSuiteStatus().catch(() => null),
        api.getUiSettings().catch(() => ({ theme: 'dark' as UiTheme })),
        api.getQuotaFloatStatus().catch(() => null),
      ]);
      setProjects(sortProjects(projRes.projects));
      setAdapters(adpRes.adapters);
      if (suiteRes) {
        setSuiteStatus(suiteRes);
        setFloatingRunning(suiteRes.worklogFloating.running);
      }
      setTheme(uiRes.theme);
      setQuotaFloat(qfRes);
    } finally {
      setLoading(false);
    }
  };

  const refreshSuiteAndQuota = async () => {
    setQuotaBusy(true);
    try {
      const [qf, suite] = await Promise.all([
        api.getQuotaFloatStatus(),
        api.getSuiteStatus(),
      ]);
      setQuotaFloat(qf);
      setSuiteStatus(suite);
      setFloatingRunning(suite.worklogFloating.running);
    } finally {
      setQuotaBusy(false);
    }
  };

  const handleSuiteControl = async (target: SuiteTarget, action: SuiteAction) => {
    setQuotaBusy(true);
    try {
      const suite = await api.controlSuite(target, action);
      setSuiteStatus(suite);
      setFloatingRunning(suite.worklogFloating.running);
      const qf = await api.getQuotaFloatStatus().catch(() => null);
      if (qf) setQuotaFloat(qf);
    } finally {
      setQuotaBusy(false);
    }
  };

  const silentSyncDashboard = async () => {
    try {
      const [projRes, suite, qf] = await Promise.all([
        api.listProjects(),
        api.getSuiteStatus().catch(() => null),
        api.getQuotaFloatStatus().catch(() => null),
      ]);
      setProjects(sortProjects(projRes.projects));
      if (suite) {
        setSuiteStatus(suite);
        setFloatingRunning(suite.worklogFloating.running);
      }
      if (qf) setQuotaFloat(qf);
    } catch {
      // ignore transient network errors during background poll
    }
  };

  useEffect(() => {
    void loadAll();

    let openedOnce = false;
    const evtSource = new EventSource('/api/events');
    evtSource.onopen = () => {
      if (openedOnce) {
        void silentSyncDashboard();
      }
      openedOnce = true;
    };

    evtSource.addEventListener('project-updated', (event) => {
      try {
        const payload = JSON.parse((event as MessageEvent).data) as { project?: ProjectRecord };
        if (!payload.project) return;
        const updated = payload.project;
        setProjects((prev) => {
          const exists = prev.some((p) => p.id === updated.id);
          const next = exists
            ? prev.map((p) => (p.id === updated.id ? updated : p))
            : [updated, ...prev];
          return sortProjects(next);
        });
        setActiveDrawerProject((curr) => (curr && curr.id === updated.id ? updated : curr));
      } catch {
        // ignore malformed sse payload
      }
    });

    evtSource.addEventListener('ui-settings-updated', (event) => {
      try {
        const payload = JSON.parse((event as MessageEvent).data) as { theme?: UiTheme };
        if (payload.theme === 'light' || payload.theme === 'dark') {
          setTheme(payload.theme);
        }
      } catch {
        // ignore
      }
    });

    const syncInterval = setInterval(() => {
      void silentSyncDashboard();
    }, 20_000);

    const tickInterval = setInterval(() => {
      setTimeTick((n) => n + 1);
    }, 30_000);

    return () => {
      clearInterval(syncInterval);
      clearInterval(tickInterval);
      evtSource.close();
    };
  }, []);

  const handleTogglePin = async (project: ProjectRecord) => {
    const res = await api.updateProject(project.id, { pinned: !project.pinned });
    setProjects((prev) => sortProjects(prev.map((p) => (p.id === project.id ? res.project : p))));
  };

  const handleRefreshProject = async (id: string) => {
    setRefreshingIds((prev) => new Set(prev).add(id));
    try {
      const res = await api.refreshProject(id);
      setProjects((prev) => sortProjects(prev.map((p) => (p.id === id ? res.project : p))));
    } finally {
      setRefreshingIds((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    }
  };

  const handleAnalyzeProject = async (id: string) => {
    setAnalyzingIds((prev) => new Set(prev).add(id));
    try {
      const res = await api.analyzeProject(id);
      setProjects((prev) => sortProjects(prev.map((p) => (p.id === id ? res.project : p))));
    } finally {
      setAnalyzingIds((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    }
  };

  const handleRefreshAll = async () => {
    const ids = projects.map((p) => p.id);
    setRefreshingIds(new Set(ids));
    try {
      const res = await api.refreshAllProjects();
      setProjects(sortProjects(res.projects));
    } finally {
      setRefreshingIds(new Set());
    }
  };

  const handleDeleteProject = async (project: ProjectRecord) => {
    if (!window.confirm(`确定移除对「${project.name}」的记录监控吗？（不会删除原项目文件夹）`)) {
      return;
    }
    await api.deleteProject(project.id);
    setProjects((prev) => prev.filter((p) => p.id !== project.id));
    if (activeDrawerProject?.id === project.id) {
      setActiveDrawerProject(null);
    }
  };

  const handleProjectsAdded = (added: ProjectRecord[]) => {
    setProjects((prev) => {
      const map = new Map(prev.map((p) => [p.id, p]));
      for (const item of added) map.set(item.id, item);
      return sortProjects(Array.from(map.values()));
    });
  };

  const filteredProjects = useMemo(() => {
    const q = search.trim().toLowerCase();
    return projects.filter((p) => {
      if (sourceFilter !== 'all' && p.lastSource !== sourceFilter) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.path.toLowerCase().includes(q) ||
        (p.lastTitle || '').toLowerCase().includes(q) ||
        (p.lastSummary || '').toLowerCase().includes(q)
      );
    });
  }, [projects, search, sourceFilter]);

  const todayCount = projects.filter((p) => isToday(p.lastUpdatedAt)).length;
  const readyAdapters = adapters.filter((a) => a.available);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 transition-colors dark:bg-slate-950 dark:text-slate-100">
      <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-white/85 backdrop-blur-md dark:border-slate-800/80 dark:bg-slate-950/90">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-indigo-200 bg-indigo-50 text-indigo-600 dark:border-indigo-500/30 dark:bg-indigo-600/20 dark:text-indigo-400">
              <Activity className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100">
                AI Worklog
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                跨 AI 与 IDE 项目最后一次更新记录看板
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => handleChangeTheme(theme === 'dark' ? 'light' : 'dark')}
              title={theme === 'dark' ? '切换到白天浅色配色' : '切换到黑夜深色配色'}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:border-slate-700 dark:hover:bg-slate-800"
            >
              {theme === 'dark' ? (
                <>
                  <Sun className="h-4 w-4 text-amber-400" />
                  <span>白天</span>
                </>
              ) : (
                <>
                  <Moon className="h-4 w-4 text-indigo-600" />
                  <span>黑夜</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                void api
                  .controlFloatingWindow(floatingRunning ? 'close' : 'open')
                  .then((r) => setFloatingRunning(r.running));
              }}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs transition ${
                floatingRunning
                  ? 'border-indigo-300 bg-indigo-50 text-indigo-700 hover:bg-indigo-100 dark:border-indigo-500/50 dark:bg-indigo-500/15 dark:text-indigo-300 dark:hover:bg-indigo-500/25'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:border-slate-700 dark:hover:bg-slate-800'
              }`}
            >
              <PictureInPicture2 className="h-4 w-4" />
              <span>{floatingRunning ? '悬浮窗运行中' : '打开悬浮窗'}</span>
            </button>

            <button
              type="button"
              onClick={() => setShowSettingsModal(true)}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:border-slate-700 dark:hover:bg-slate-800"
            >
              <Settings2 className="h-4 w-4 text-slate-400" />
              <span>设置 · {readyAdapters.length}/{adapters.length} 数据源</span>
            </button>

            {projects.length > 0 && (
              <button
                type="button"
                onClick={() => void handleRefreshAll()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                全部扫描
              </button>
            )}

            <button
              type="button"
              onClick={() => setShowAddModal(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-indigo-500"
            >
              <FolderPlus className="h-4 w-4" />
              添加项目文件夹
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-6 py-6">
        <div className="mb-6 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="rounded-2xl border border-slate-200 bg-white px-5 py-4 dark:border-slate-800/80 dark:bg-slate-900/50">
            <div className="text-xs text-slate-500 dark:text-slate-400">已监控项目</div>
            <div className="mt-1 text-2xl font-bold text-slate-900 dark:text-slate-100">
              {projects.length}
            </div>
          </div>
          <div className="rounded-2xl border border-slate-200 bg-white px-5 py-4 dark:border-slate-800/80 dark:bg-slate-900/50">
            <div className="text-xs text-slate-500 dark:text-slate-400">今日有更新</div>
            <div className="mt-1 text-2xl font-bold text-emerald-600 dark:text-emerald-400">
              {todayCount}
            </div>
          </div>
          <div className="rounded-2xl border border-slate-200 bg-white px-5 py-4 dark:border-slate-800/80 dark:bg-slate-900/50">
            <div className="text-xs text-slate-500 dark:text-slate-400">可用 AI/IDE 解析器</div>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {readyAdapters.length > 0 ? (
                readyAdapters.map((a) => (
                  <span
                    key={a.id}
                    className="rounded-md bg-slate-100 px-2 py-0.5 text-xs text-slate-700 dark:bg-slate-800 dark:text-slate-200"
                  >
                    {a.displayName}
                  </span>
                ))
              ) : (
                <span className="text-xs text-slate-500">仅 Git/文件监听</span>
              )}
            </div>
          </div>
        </div>

        <QuotaFloatBanner
          quotaStatus={quotaFloat}
          suiteStatus={suiteStatus}
          busy={quotaBusy}
          onRefresh={() => void refreshSuiteAndQuota()}
          onControl={(target, action) => void handleSuiteControl(target, action)}
        />

        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <div className="relative flex-1 min-w-[240px] max-w-md">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400 dark:text-slate-500" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜索项目名、路径或最近更新内容..."
              className="w-full rounded-xl border border-slate-200 bg-white py-2 pl-9 pr-3 text-sm text-slate-900 outline-none focus:border-indigo-500 dark:border-slate-800 dark:bg-slate-900/80 dark:text-slate-100"
            />
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <button
              type="button"
              onClick={() => setSourceFilter('all')}
              className={`rounded-lg px-3 py-1.5 transition ${
                sourceFilter === 'all'
                  ? 'bg-indigo-600 text-white'
                  : 'bg-white text-slate-600 border border-slate-200 hover:text-slate-900 dark:border-transparent dark:bg-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              全部
            </button>
            {(['antigravity', 'codex', 'cursor', 'vscode', 'git', 'manual'] as SourceTool[]).map(
              (src) => (
                <button
                  key={src}
                  type="button"
                  onClick={() => setSourceFilter(src)}
                  className={`rounded-lg px-3 py-1.5 transition ${
                    sourceFilter === src
                      ? 'bg-indigo-600 text-white'
                      : 'bg-white text-slate-600 border border-slate-200 hover:text-slate-900 dark:border-transparent dark:bg-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                  }`}
                >
                  {SOURCE_META[src].label}
                </button>
              )
            )}
          </div>
        </div>

        {loading ? (
          <div className="py-20 text-center text-sm text-slate-500">正在加载项目看板...</div>
        ) : filteredProjects.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white/60 py-20 text-center dark:border-slate-800 dark:bg-slate-900/30">
            <p className="text-base font-medium text-slate-700 dark:text-slate-300">
              {projects.length === 0 ? '还没有添加任何项目文件夹' : '没有匹配的筛选结果'}
            </p>
            <p className="mt-1.5 text-xs text-slate-500">
              {projects.length === 0
                ? '点击右上角“添加项目文件夹”，支持单选或从工作区目录批量导入，立即自动回溯最近一次 AI 与 Git 工作记录。'
                : '尝试清空搜索关键词或切换来源过滤条件。'}
            </p>
            {projects.length === 0 && (
              <button
                type="button"
                onClick={() => setShowAddModal(true)}
                className="mt-5 inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500"
              >
                <FolderPlus className="h-4 w-4" />
                立即添加项目
              </button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {filteredProjects.map((project) => (
              <ProjectCard
                key={project.id}
                project={project}
                refreshing={refreshingIds.has(project.id)}
                analyzing={analyzingIds.has(project.id)}
                onTogglePin={(p) => void handleTogglePin(p)}
                onRefresh={(id) => void handleRefreshProject(id)}
                onAnalyze={(id) => void handleAnalyzeProject(id)}
                onOpenTimeline={(p) => setActiveDrawerProject(p)}
                onOpenFolder={(id) => void api.openProjectFolder(id)}
                onDelete={(p) => void handleDeleteProject(p)}
              />
            ))}
          </div>
        )}
      </main>

      <AddProjectModal
        open={showAddModal}
        onClose={() => setShowAddModal(false)}
        onAdded={handleProjectsAdded}
      />

      <SettingsModal
        open={showSettingsModal}
        theme={theme}
        onThemeChange={handleChangeTheme}
        onClose={() => setShowSettingsModal(false)}
        onFloatingChanged={(running) => setFloatingRunning(running)}
      />

      <ProjectTimelineDrawer
        project={activeDrawerProject}
        onClose={() => setActiveDrawerProject(null)}
        onProjectUpdated={(updated) => {
          setProjects((prev) =>
            sortProjects(prev.map((p) => (p.id === updated.id ? updated : p)))
          );
          setActiveDrawerProject(updated);
        }}
      />
    </div>
  );
}

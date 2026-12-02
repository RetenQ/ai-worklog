import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Cpu,
  Gauge,
  Loader2,
  Moon,
  PictureInPicture2,
  Power,
  Sparkles,
  Sun,
  X,
  XCircle,
} from 'lucide-react';
import { api } from '../api/client';
import type { AdapterHealth, AutostartStatus, QuotaFloatStatus, UiTheme } from '../types';

interface SettingsModalProps {
  open: boolean;
  theme: UiTheme;
  onThemeChange: (theme: UiTheme) => void;
  onClose: () => void;
  onFloatingChanged?: (running: boolean) => void;
}

export function SettingsModal({
  open,
  theme,
  onThemeChange,
  onClose,
  onFloatingChanged,
}: SettingsModalProps) {
  const [adapters, setAdapters] = useState<AdapterHealth[]>([]);
  const [enabled, setEnabled] = useState(false);
  const [baseUrl, setBaseUrl] = useState('https://api.deepseek.com');
  const [apiKey, setApiKey] = useState('');
  const [model, setModel] = useState('deepseek-chat');
  const [savedMsg, setSavedMsg] = useState('');
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    message: string;
    latencyMs: number;
  } | null>(null);

  const [autostart, setAutostart] = useState<AutostartStatus>({
    supported: true,
    enabled: false,
    openFloating: true,
    command: null,
  });
  const [floatingRunning, setFloatingRunning] = useState(false);
  const [autostartMsg, setAutostartMsg] = useState('');
  const [quotaFloat, setQuotaFloat] = useState<QuotaFloatStatus | null>(null);
  const [quotaLinkedStart, setQuotaLinkedStart] = useState(false);
  const [quotaExePath, setQuotaExePath] = useState('');
  const [quotaMsg, setQuotaMsg] = useState('');

  useEffect(() => {
    if (!open) return;
    setSavedMsg('');
    setAutostartMsg('');
    setQuotaMsg('');
    setTestResult(null);
    void api.getAdaptersStatus().then((r) => setAdapters(r.adapters));
    void api.getLlmSettings().then((s) => {
      setEnabled(s.enabled);
      setBaseUrl(s.baseUrl);
      setApiKey(s.apiKey);
      setModel(s.model);
    });
    void api.getAutostartSettings().then(setAutostart);
    void api.getFloatingStatus().then((f) => setFloatingRunning(f.running));
    void api
      .getQuotaFloatStatus()
      .then((qf) => {
        setQuotaFloat(qf);
        setQuotaLinkedStart(qf.config.quotaFloatLinkedStart);
        setQuotaExePath(qf.config.quotaFloatExePath);
      })
      .catch(() => {});
  }, [open]);

  if (!open) return null;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await api.saveLlmSettings({ enabled, baseUrl, apiKey, model });
    setApiKey(res.apiKey);
    setSavedMsg('已保存配置');
  };

  const handleApplyDeepSeekPreset = () => {
    setEnabled(true);
    setBaseUrl('https://api.deepseek.com');
    setModel('deepseek-chat');
    setSavedMsg('');
  };

  const handleTest = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await api.testLlmSettings({ baseUrl, apiKey, model });
      setTestResult(res);
    } finally {
      setTesting(false);
    }
  };

  const handleToggleAutostart = async (nextEnabled: boolean, nextOpenFloating: boolean) => {
    const res = await api.saveAutostartSettings({
      enabled: nextEnabled,
      openFloating: nextOpenFloating,
    });
    setAutostart(res);
    setAutostartMsg(
      res.enabled
        ? res.openFloating
          ? '已开启开机自启（含桌面悬浮窗）'
          : '已开启开机后台自启'
        : '已关闭开机自启'
    );
  };

  const handleToggleFloating = async () => {
    const nextAction = floatingRunning ? 'close' : 'open';
    const res = await api.controlFloatingWindow(nextAction);
    setFloatingRunning(res.running);
    onFloatingChanged?.(res.running);
  };

  const handleSaveQuotaFloatLink = async (linked: boolean, exePath: string) => {
    const saved = await api.saveQuotaFloatConfig({
      quotaFloatLinkedStart: linked,
      quotaFloatExePath: exePath,
    });
    setQuotaLinkedStart(saved.quotaFloatLinkedStart);
    setQuotaExePath(saved.quotaFloatExePath);
    const refreshed = await api.getQuotaFloatStatus().catch(() => null);
    if (refreshed) setQuotaFloat(refreshed);
    setQuotaMsg(saved.quotaFloatLinkedStart ? '已开启与 QuotaFloat 联动启动' : '已设为独立运行模式');
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs">
      <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-slate-950">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
            系统设置与数据源状态
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Theme Appearance */}
        <div className="mt-5 flex items-center justify-between rounded-2xl border border-slate-200 bg-slate-50/80 p-4 dark:border-slate-800 dark:bg-slate-900/50">
          <div>
            <div className="text-sm font-medium text-slate-900 dark:text-slate-100">外观配色</div>
            <div className="mt-0.5 text-xs text-slate-500">
              同步切换 Web 看板与桌面悬浮窗的黑夜 / 白天模式
            </div>
          </div>
          <div className="flex rounded-xl border border-slate-200 bg-white p-1 text-xs dark:border-slate-700 dark:bg-slate-950">
            <button
              type="button"
              onClick={() => onThemeChange('dark')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium transition ${
                theme === 'dark'
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
              }`}
            >
              <Moon className="h-3.5 w-3.5" />
              黑夜
            </button>
            <button
              type="button"
              onClick={() => onThemeChange('light')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium transition ${
                theme === 'light'
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
              }`}
            >
              <Sun className="h-3.5 w-3.5" />
              白天
            </button>
          </div>
        </div>

        {/* Floating Window & Windows Autostart */}
        <div className="mt-4 rounded-2xl border border-slate-200 bg-slate-50/80 p-4 dark:border-slate-800 dark:bg-slate-900/50">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-sm font-medium text-slate-900 dark:text-slate-100">
              <Power className="h-4 w-4 text-emerald-500 dark:text-emerald-400" />
              桌面悬浮窗与开机自启
            </div>

            <button
              type="button"
              onClick={() => void handleToggleFloating()}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium transition ${
                floatingRunning
                  ? 'border border-rose-300 bg-rose-50 text-rose-700 hover:bg-rose-100 dark:border-rose-500/40 dark:bg-rose-500/10 dark:text-rose-300 dark:hover:bg-rose-500/20'
                  : 'bg-indigo-600 text-white hover:bg-indigo-500'
              }`}
            >
              <PictureInPicture2 className="h-3.5 w-3.5" />
              {floatingRunning ? '关闭桌面悬浮窗' : '打开桌面悬浮窗'}
            </button>
          </div>

          <div className="mt-3 space-y-2.5 text-xs text-slate-700 dark:text-slate-300">
            <label className="flex cursor-pointer items-center justify-between rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 dark:border-slate-800/80 dark:bg-slate-950/60">
              <div>
                <div className="font-medium text-slate-800 dark:text-slate-200">
                  Windows 开机自动启动
                </div>
                <div className="mt-0.5 text-[11px] text-slate-500">
                  登录后静默在后台运行 AI Worklog 监听服务（写入当前用户启动项）
                </div>
              </div>
              <input
                type="checkbox"
                disabled={!autostart.supported}
                checked={autostart.enabled}
                onChange={(e) =>
                  void handleToggleAutostart(e.target.checked, autostart.openFloating)
                }
                className="h-4 w-4 rounded border-slate-300 accent-indigo-600 dark:border-slate-700 dark:bg-slate-900"
              />
            </label>

            <label className="flex cursor-pointer items-center justify-between rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 dark:border-slate-800/80 dark:bg-slate-950/60">
              <div>
                <div className="font-medium text-slate-800 dark:text-slate-200">
                  开机自启时同时显示桌面悬浮窗
                </div>
                <div className="mt-0.5 text-[11px] text-slate-500">
                  开启后系统登录时自动弹出置顶悬浮窗及系统托盘图标
                </div>
              </div>
              <input
                type="checkbox"
                disabled={!autostart.supported}
                checked={autostart.openFloating}
                onChange={(e) => {
                  const nextOpen = e.target.checked;
                  if (autostart.enabled) {
                    void handleToggleAutostart(true, nextOpen);
                  } else {
                    setAutostart((prev) => ({ ...prev, openFloating: nextOpen }));
                  }
                }}
                className="h-4 w-4 rounded border-slate-300 accent-indigo-600 dark:border-slate-700 dark:bg-slate-900"
              />
            </label>

            {autostartMsg && (
              <div className="text-[11px] text-emerald-600 dark:text-emerald-400">
                {autostartMsg}
              </div>
            )}
          </div>
        </div>

        {/* QuotaFloat Linkage */}
        <div className="mt-4 rounded-2xl border border-slate-200 bg-slate-50/80 p-4 dark:border-slate-800 dark:bg-slate-900/50">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-sm font-medium text-slate-900 dark:text-slate-100">
              <Gauge className="h-4 w-4 text-sky-500 dark:text-sky-400" />
              QuotaFloat 联动管理（独立 / 联动皆可）
            </div>
            <span
              className={`rounded-full px-2.5 py-0.5 text-[11px] ${
                quotaFloat?.installed
                  ? quotaFloat.running
                    ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300'
                    : 'bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300'
                  : 'bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
              }`}
            >
              {quotaFloat?.installed
                ? quotaFloat.running
                  ? '已安装 · 运行中'
                  : '已安装 · 未运行'
                : '未检测到（独立运行模式）'}
            </span>
          </div>

          <div className="mt-3 space-y-2.5 text-xs text-slate-700 dark:text-slate-300">
            <label className="flex cursor-pointer items-center justify-between rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 dark:border-slate-800/80 dark:bg-slate-950/60">
              <div>
                <div className="font-medium text-slate-800 dark:text-slate-200">
                  启动 AI Worklog 时联动启动 QuotaFloat
                </div>
                <div className="mt-0.5 text-[11px] text-slate-500">
                  关闭时两者完全独立启动；开启后随 AI Worklog 启动自动拉起 QuotaFloat
                </div>
              </div>
              <input
                type="checkbox"
                checked={quotaLinkedStart}
                onChange={(e) => void handleSaveQuotaFloatLink(e.target.checked, quotaExePath)}
                className="h-4 w-4 rounded border-slate-300 accent-sky-600 dark:border-slate-700 dark:bg-slate-900"
              />
            </label>

            <div className="flex gap-2">
              <input
                type="text"
                value={quotaExePath}
                onChange={(e) => setQuotaExePath(e.target.value)}
                placeholder={
                  quotaFloat?.exePath || '可选：自定义 QuotaFloat.exe 路径（留空则自动探测）'
                }
                className="flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2 font-mono text-[11px] text-slate-900 outline-none focus:border-sky-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
              <button
                type="button"
                onClick={() => void handleSaveQuotaFloatLink(quotaLinkedStart, quotaExePath)}
                className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                保存路径
              </button>
            </div>

            {quotaMsg && (
              <div className="text-[11px] text-emerald-600 dark:text-emerald-400">{quotaMsg}</div>
            )}
          </div>
        </div>

        <div className="mt-5">
          <div className="mb-2.5 flex items-center gap-2 text-sm font-medium text-slate-800 dark:text-slate-200">
            <Cpu className="h-4 w-4 text-indigo-500 dark:text-indigo-400" />
            本机 AI / IDE 只读适配器检测
          </div>
          <div className="space-y-2">
            {adapters.map((a) => (
              <div
                key={a.id}
                className="flex items-start justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/80 px-4 py-3 dark:border-slate-800 dark:bg-slate-900/60"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-sm font-medium text-slate-900 dark:text-slate-100">
                    {a.available ? (
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500 dark:text-emerald-400" />
                    ) : (
                      <XCircle className="h-4 w-4 shrink-0 text-slate-400 dark:text-slate-500" />
                    )}
                    <span>{a.displayName}</span>
                  </div>
                  <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">{a.details}</p>
                  <p className="mt-0.5 truncate font-mono text-[11px] text-slate-500">
                    {a.dataPath}
                  </p>
                </div>
                <span
                  className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] ${
                    a.available
                      ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300'
                      : 'bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                  }`}
                >
                  {a.available ? '已就绪' : '未检测到'}
                </span>
              </div>
            ))}
          </div>
        </div>

        <form
          onSubmit={(e) => void handleSave(e)}
          className="mt-6 border-t border-slate-200 pt-5 dark:border-slate-800"
        >
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-medium text-slate-800 dark:text-slate-200">
              <Sparkles className="h-4 w-4 text-amber-500 dark:text-amber-400" />
              大模型辅助分析（DeepSeek / OpenAI 兼容）
            </div>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={handleApplyDeepSeekPreset}
                className="rounded-lg border border-indigo-300 bg-indigo-50 px-2.5 py-1 text-[11px] text-indigo-700 hover:bg-indigo-100 dark:border-indigo-500/40 dark:bg-indigo-500/10 dark:text-indigo-300 dark:hover:bg-indigo-500/20"
              >
                填入 DeepSeek 预设
              </button>
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={enabled}
                  onChange={(e) => setEnabled(e.target.checked)}
                  className="rounded border-slate-300 accent-indigo-600 dark:border-slate-700 dark:bg-slate-900"
                />
                启用 AI 分析
              </label>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs text-slate-500 dark:text-slate-400">
                API Base URL
              </label>
              <input
                type="text"
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-xs text-slate-900 outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-500 dark:text-slate-400">
                API Key
              </label>
              <input
                type="password"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder="sk-..."
                className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-xs text-slate-900 outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-500 dark:text-slate-400">
                模型名称
              </label>
              <input
                type="text"
                value={model}
                onChange={(e) => setModel(e.target.value)}
                className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-xs text-slate-900 outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          {testResult && (
            <div
              className={`mt-3 rounded-xl border px-3 py-2 text-xs ${
                testResult.ok
                  ? 'border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-500/40 dark:bg-emerald-950/40 dark:text-emerald-300'
                  : 'border-rose-300 bg-rose-50 text-rose-700 dark:border-rose-500/40 dark:bg-rose-950/40 dark:text-rose-300'
              }`}
            >
              {testResult.message}（耗时 {testResult.latencyMs}ms）
            </div>
          )}

          <div className="mt-4 flex items-center justify-between">
            <span className="text-xs text-emerald-600 dark:text-emerald-400">{savedMsg}</span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={testing}
                onClick={() => void handleTest()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                {testing && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                测试连接
              </button>
              <button
                type="submit"
                className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-medium text-white hover:bg-indigo-500"
              >
                保存设置
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}

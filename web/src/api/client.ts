import type {
  AdapterHealth,
  AutostartStatus,
  FloatingStatus,
  IntegrationSettings,
  LlmSettingsResponse,
  ProjectRecord,
  QuotaFloatStatus,
  SubdirCandidate,
  SuiteAction,
  SuiteStatus,
  SuiteTarget,
  UiSettings,
  UiTheme,
  WorklogEntry,
} from '../types';

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) },
    ...init,
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `请求失败 (${res.status})`);
  }
  return data;
}

export const api = {
  listProjects: () => request<{ projects: ProjectRecord[] }>('/api/projects'),
  addProject: (payload: { path: string; name?: string; exportWorklogFile?: boolean }) =>
    request<{ project: ProjectRecord; latestEntry: WorklogEntry | null }>('/api/projects', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateProject: (
    id: string,
    patch: Partial<{ name: string; pinned: boolean; watchEnabled: boolean; exportWorklogFile: boolean }>
  ) =>
    request<{ project: ProjectRecord }>(`/api/projects/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  deleteProject: (id: string) =>
    request<{ ok: boolean }>(`/api/projects/${id}`, { method: 'DELETE' }),
  refreshProject: (id: string) =>
    request<{ project: ProjectRecord; updated: boolean; latestEntry: WorklogEntry | null }>(
      `/api/projects/${id}/refresh`,
      { method: 'POST' }
    ),
  refreshAllProjects: () =>
    request<{ projects: ProjectRecord[] }>('/api/projects/refresh-all', { method: 'POST' }),
  analyzeProject: (id: string) =>
    request<{
      project: ProjectRecord;
      latestEntry: WorklogEntry | null;
      analyzed: boolean;
      message: string;
    }>(`/api/projects/${id}/analyze`, { method: 'POST' }),
  openProjectFolder: (id: string) =>
    request<{ ok: boolean }>(`/api/projects/${id}/open-folder`, { method: 'POST' }),
  getProjectLogs: (id: string) =>
    request<{ project: ProjectRecord; logs: WorklogEntry[] }>(`/api/projects/${id}/logs`),
  addManualLog: (projectId: string, payload: { title: string; summary: string }) =>
    request<{ entry: WorklogEntry; project: ProjectRecord }>(`/api/projects/${projectId}/logs`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateLog: (logId: string, payload: { title?: string; summary?: string }) =>
    request<{ entry: WorklogEntry; project: ProjectRecord }>(`/api/logs/${logId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deleteLog: (logId: string) =>
    request<{ ok: boolean }>(`/api/logs/${logId}`, { method: 'DELETE' }),
  pickFolder: () => request<{ path: string | null }>('/api/system/pick-folder', { method: 'POST' }),
  scanSubdirs: (parentPath: string) =>
    request<{ parentPath: string; subdirs: SubdirCandidate[] }>('/api/projects/scan-subdirs', {
      method: 'POST',
      body: JSON.stringify({ parentPath }),
    }),
  getAdaptersStatus: () => request<{ adapters: AdapterHealth[] }>('/api/adapters/status'),
  getLlmSettings: () => request<LlmSettingsResponse>('/api/settings/llm'),
  saveLlmSettings: (payload: {
    enabled: boolean;
    baseUrl: string;
    apiKey: string;
    model: string;
  }) =>
    request<LlmSettingsResponse>('/api/settings/llm', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  testLlmSettings: (payload?: { baseUrl?: string; apiKey?: string; model?: string }) =>
    request<{ ok: boolean; message: string; latencyMs: number }>('/api/settings/llm/test', {
      method: 'POST',
      body: JSON.stringify(payload ?? {}),
    }),
  getAutostartSettings: () => request<AutostartStatus>('/api/settings/autostart'),
  saveAutostartSettings: (payload: { enabled: boolean; openFloating?: boolean }) =>
    request<AutostartStatus>('/api/settings/autostart', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  getFloatingStatus: () => request<FloatingStatus>('/api/system/floating'),
  controlFloatingWindow: (action: 'open' | 'close') =>
    request<FloatingStatus>('/api/system/floating', {
      method: 'POST',
      body: JSON.stringify({ action }),
    }),
  getUiSettings: () => request<UiSettings>('/api/settings/ui'),
  saveUiSettings: (theme: UiTheme) =>
    request<UiSettings>('/api/settings/ui', {
      method: 'PUT',
      body: JSON.stringify({ theme }),
    }),
  getQuotaFloatStatus: () => request<QuotaFloatStatus>('/api/integrations/quotafloat'),
  saveQuotaFloatConfig: (payload: Partial<IntegrationSettings>) =>
    request<IntegrationSettings>('/api/integrations/quotafloat/config', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  launchQuotaFloat: () =>
    request<{ ok: boolean; running: boolean; message: string }>(
      '/api/integrations/quotafloat/launch',
      { method: 'POST' }
    ),
  stopQuotaFloat: () =>
    request<{ ok: boolean; running: boolean }>('/api/integrations/quotafloat/stop', {
      method: 'POST',
    }),
  getSuiteStatus: () => request<SuiteStatus>('/api/suite/status'),
  controlSuite: (target: SuiteTarget, action: SuiteAction) =>
    request<SuiteStatus>('/api/suite/control', {
      method: 'POST',
      body: JSON.stringify({ target, action }),
    }),
};

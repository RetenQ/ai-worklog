export type SourceTool =
  | 'codex'
  | 'antigravity'
  | 'cursor'
  | 'vscode'
  | 'claude'
  | 'git'
  | 'manual';

export interface ChangedFile {
  path: string;
  status: 'A' | 'M' | 'D' | 'R' | '?';
}

export interface ProjectRecord {
  id: string;
  name: string;
  path: string;
  canonicalKey: string;
  isGitRepo: boolean;
  gitBranch: string | null;
  lastUpdatedAt: string | null;
  lastTitle: string | null;
  lastSummary: string | null;
  lastSource: SourceTool | null;
  lastFiles: ChangedFile[];
  pinned: boolean;
  watchEnabled: boolean;
  exportWorklogFile: boolean;
  createdAt: string;
}

export interface WorklogEntry {
  id: string;
  projectId: string;
  title: string;
  summary: string;
  sourceTool: SourceTool;
  sourceSessionId: string | null;
  modelName: string | null;
  userPromptSnippet: string | null;
  changedFiles: ChangedFile[];
  gitCommitHash: string | null;
  diffStat: string | null;
  startedAt: string;
  endedAt: string;
  isManualEdited: boolean;
  rawRef: string | null;
}

export interface AdapterHealth {
  id: SourceTool;
  displayName: string;
  available: boolean;
  dataPath: string;
  details: string;
}

export interface SubdirCandidate {
  name: string;
  path: string;
  isGitRepo: boolean;
  alreadyAdded: boolean;
}

export interface LlmSettingsResponse {
  enabled: boolean;
  baseUrl: string;
  apiKey: string;
  hasApiKey: boolean;
  model: string;
}

export interface AutostartStatus {
  supported: boolean;
  enabled: boolean;
  openFloating: boolean;
  command: string | null;
}

export interface FloatingStatus {
  running: boolean;
  pid: number | null;
  started?: boolean;
}

export type UiTheme = 'dark' | 'light';

export interface UiSettings {
  theme: UiTheme;
}

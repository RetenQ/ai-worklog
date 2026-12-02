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

export interface DiscoveredActivity {
  tool: SourceTool;
  sessionId: string;
  projectPath: string;
  matchKind: 'exact' | 'child' | 'parent';
  timestamp: string;
  title?: string;
  userPrompt?: string;
  assistantSummary?: string;
  modelName?: string;
  rawRef?: string;
}

export interface AdapterHealth {
  id: SourceTool;
  displayName: string;
  available: boolean;
  dataPath: string;
  details: string;
}

export interface SessionAdapter {
  readonly id: SourceTool;
  readonly displayName: string;
  getHealth(): Promise<AdapterHealth>;
  scanForProject(projectPath: string, sinceIso?: string): Promise<DiscoveredActivity[]>;
}

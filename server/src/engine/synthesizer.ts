import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  AdapterHealth,
  ChangedFile,
  DiscoveredActivity,
  SessionAdapter,
} from '../adapters/types.js';
import type { ProjectRecord, WorklogEntry, WorklogRepository } from '../db/repository.js';
import {
  getCompactGitDiff,
  inspectProjectGit,
  inspectRecentDirectoryFiles,
  type GitSnapshot,
} from '../watchers/gitInspector.js';
import { summarizeWithLlm } from './llmSummarizer.js';

const MATCH_WEIGHT: Record<DiscoveredActivity['matchKind'], number> = {
  exact: 3,
  child: 2,
  parent: 1,
};

const CORRELATION_WINDOW_MS = 20 * 60 * 1000;
const MERGE_WINDOW_MS = 30 * 60 * 1000;

function mergeChangedFiles(a: ChangedFile[], b: ChangedFile[]): ChangedFile[] {
  const map = new Map<string, ChangedFile>();
  for (const item of [...a, ...b]) {
    if (!item.path) continue;
    map.set(item.path, item);
  }
  return Array.from(map.values()).slice(0, 60);
}

function buildFileSummary(files: ChangedFile[], diffStat: string | null): { title: string; summary: string } {
  if (files.length === 0) {
    return {
      title: '本地工作区检查',
      summary: diffStat ? `工作区存在未提交改动（${diffStat}）` : '工作区已同步扫描，暂无新改动',
    };
  }
  const previewNames = files.slice(0, 3).map((f) => path.basename(f.path)).join('、');
  const suffix = files.length > 3 ? ` 等 ${files.length} 个文件` : `（共 ${files.length} 个文件）`;
  const title = `更新了 ${previewNames}${files.length > 3 ? ` 等 ${files.length} 个文件` : ''}`;
  const statNote = diffStat ? `；变更统计：${diffStat}` : '';
  return {
    title,
    summary: `修改了 ${previewNames}${suffix}${statNote}`,
  };
}

function rankActivities(activities: DiscoveredActivity[]): DiscoveredActivity[] {
  return [...activities].sort((a, b) => {
    const timeDiff = Date.parse(b.timestamp) - Date.parse(a.timestamp);
    // Prefer exact/child match over parent match if timestamps are within 10 minutes
    if (Math.abs(timeDiff) < 10 * 60 * 1000) {
      const weightDiff = MATCH_WEIGHT[b.matchKind] - MATCH_WEIGHT[a.matchKind];
      if (weightDiff !== 0) return weightDiff;
    }
    return timeDiff;
  });
}

/**
 * Correlates filesystem/Git changes with local AI/IDE session logs to maintain
 * accurate "what was done in the last update" records per project.
 */
export class WorklogSynthesizer extends EventEmitter {
  private readonly repo: WorklogRepository;
  private readonly adapters: SessionAdapter[];
  private readonly syncLocks = new Map<string, Promise<unknown>>();

  constructor(repo: WorklogRepository, adapters: SessionAdapter[]) {
    super();
    this.repo = repo;
    this.adapters = adapters;
  }

  private withProjectLock<T>(projectId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.syncLocks.get(projectId) ?? Promise.resolve();
    const next = prev.catch(() => {}).then(fn);
    this.syncLocks.set(projectId, next);
    void next.finally(() => {
      if (this.syncLocks.get(projectId) === next) {
        this.syncLocks.delete(projectId);
      }
    });
    return next;
  }

  async getAdaptersHealth(): Promise<AdapterHealth[]> {
    return Promise.all(this.adapters.map((a) => a.getHealth()));
  }

  async scanAllAdapters(projectPath: string, sinceIso?: string): Promise<DiscoveredActivity[]> {
    const batches = await Promise.all(
      this.adapters.map((adapter) =>
        adapter.scanForProject(projectPath, sinceIso).catch(() => [] as DiscoveredActivity[])
      )
    );
    return rankActivities(batches.flat());
  }

  /**
   * Scan a project's Git state + AI/IDE sessions and record/update worklog entries.
   */
  async syncProject(
    projectId: string,
    options: {
      reason: 'added' | 'watch' | 'manual' | 'poll';
      touchedFiles?: string[];
    }
  ): Promise<{ project: ProjectRecord; updated: boolean; latestEntry: WorklogEntry | null }> {
    return this.withProjectLock(projectId, () => this.syncProjectUnlocked(projectId, options));
  }

  private async syncProjectUnlocked(
    projectId: string,
    options: {
      reason: 'added' | 'watch' | 'manual' | 'poll';
      touchedFiles?: string[];
    }
  ): Promise<{ project: ProjectRecord; updated: boolean; latestEntry: WorklogEntry | null }> {
    const project = this.repo.getProject(projectId);
    if (!project) {
      throw new Error(`Project not found: ${projectId}`);
    }

    const git = await inspectProjectGit(project.path);
    this.repo.updateProjectMeta(project.id, {
      isGitRepo: git.isGitRepo,
      gitBranch: git.branch,
    });

    const touchedAsChanged: ChangedFile[] = (options.touchedFiles ?? []).map((p) => ({
      path: p,
      status: 'M',
    }));
    const currentFiles = mergeChangedFiles(git.dirtyFiles, touchedAsChanged);

    // On initial add or manual full refresh, look back across available sessions
    const lookbackIso =
      options.reason === 'added' || options.reason === 'manual'
        ? undefined
        : project.lastUpdatedAt ?? new Date(Date.now() - 24 * 3600 * 1000).toISOString();

    const activities = await this.scanAllAdapters(project.path, lookbackIso);
    let updated = false;

    if (options.reason === 'added' || options.reason === 'manual') {
      updated = await this.backfillProjectHistory(project, git, activities, currentFiles);
    } else if (options.reason === 'watch') {
      updated = await this.recordWatchBatch(project, git, activities, currentFiles);
    } else if (options.reason === 'poll') {
      updated = await this.recordPolledSessions(project, git, activities, currentFiles);
    }

    const refreshedProject = this.repo.getProject(project.id)!;
    const latestEntry = this.repo.getLatestEntry(project.id);

    if (updated && refreshedProject.exportWorklogFile && latestEntry) {
      await this.exportProjectWorklog(refreshedProject, latestEntry).catch(() => {});
    }

    if (updated) {
      this.emit('project-updated', { project: refreshedProject, latestEntry });
    }

    return { project: refreshedProject, updated, latestEntry };
  }

  private async backfillProjectHistory(
    project: ProjectRecord,
    git: GitSnapshot,
    activities: DiscoveredActivity[],
    currentFiles: ChangedFile[]
  ): Promise<boolean> {
    let changed = false;

    // Strictly use direct (exact or child) AI/IDE matches so parent workspace chats never bleed into subprojects
    const selected = activities.filter((a) => a.matchKind !== 'parent').slice(0, 6);

    for (let i = 0; i < selected.length; i++) {
      const act = selected[i];
      const existing = this.repo.findRecentSessionEntry(project.id, act.tool, act.sessionId);
      if (existing?.isManualEdited) continue;

      const isMostRecent = i === 0;
      const files =
        existing?.changedFiles.length
          ? mergeChangedFiles(existing.changedFiles, isMostRecent ? currentFiles : [])
          : isMostRecent
          ? currentFiles.length > 0
            ? currentFiles
            : git.lastCommit?.files ?? []
          : [];

      let title = act.title || `${act.tool} 会话记录`;
      let summary = act.assistantSummary || act.userPrompt || title;

      if (isMostRecent) {
        const llmResult = await this.maybeRunLlm(
          project,
          act.tool,
          files,
          summary,
          act.userPrompt
        );
        if (llmResult) {
          title = llmResult.title;
          summary = llmResult.summary;
        }
      }

      this.repo.upsertEntry({
        id: existing?.id,
        projectId: project.id,
        title,
        summary,
        sourceTool: act.tool,
        sourceSessionId: act.sessionId,
        modelName: act.modelName ?? existing?.modelName ?? null,
        userPromptSnippet: act.userPrompt ?? existing?.userPromptSnippet ?? null,
        changedFiles: files,
        gitCommitHash: isMostRecent ? git.lastCommit?.hash ?? null : existing?.gitCommitHash ?? null,
        diffStat: isMostRecent ? git.dirtyDiffStat ?? git.lastCommit?.diffStat ?? null : existing?.diffStat ?? null,
        startedAt: existing?.startedAt ?? act.timestamp,
        endedAt: act.timestamp,
        rawRef: act.rawRef ?? existing?.rawRef ?? null,
      });
      changed = true;
    }

    // If no AI session or git commit is newer than latest AI session, record Git commit / dirty changes
    const latestAiTime = selected[0] ? Date.parse(selected[0].timestamp) : 0;
    if (git.lastCommit) {
      const commitMs = Date.parse(git.lastCommit.authorDate);
      if (commitMs > latestAiTime + 120_000 || selected.length === 0) {
        const existingCommit = this.repo.findRecentSessionEntry(
          project.id,
          'git',
          git.lastCommit.hash
        );
        if (!existingCommit) {
          const commitFiles = currentFiles.length > 0 ? currentFiles : git.lastCommit.files;
          let title = git.lastCommit.subject;
          let summary = `Git 提交 (${git.lastCommit.hash.slice(0, 7)}): ${git.lastCommit.subject}${
            git.lastCommit.diffStat ? ` — ${git.lastCommit.diffStat}` : ''
          }`;
          const llmResult = await this.maybeRunLlm(project, 'git', commitFiles, summary);
          if (llmResult) {
            title = llmResult.title;
            summary = llmResult.summary;
          }
          this.repo.upsertEntry({
            projectId: project.id,
            title,
            summary,
            sourceTool: 'git',
            sourceSessionId: git.lastCommit.hash,
            changedFiles: commitFiles,
            gitCommitHash: git.lastCommit.hash,
            diffStat: git.dirtyDiffStat ?? git.lastCommit.diffStat,
            startedAt: git.lastCommit.authorDate,
            endedAt: git.lastCommit.authorDate,
          });
          changed = true;
        }
      }
    } else if (selected.length === 0) {
      let filesToRecord = currentFiles;
      let timestamp = new Date().toISOString();
      if (filesToRecord.length === 0) {
        const fsSnap = await inspectRecentDirectoryFiles(project.path);
        filesToRecord = fsSnap.files;
        if (fsSnap.latestMtimeIso) timestamp = fsSnap.latestMtimeIso;
      }
      if (filesToRecord.length > 0) {
        const fallback = buildFileSummary(filesToRecord, git.dirtyDiffStat);
        const llmResult = await this.maybeRunLlm(project, 'git', filesToRecord, fallback.summary);
        this.repo.upsertEntry({
          projectId: project.id,
          title: llmResult?.title || fallback.title,
          summary: llmResult?.summary || fallback.summary,
          sourceTool: 'git',
          sourceSessionId: null,
          changedFiles: filesToRecord,
          diffStat: git.dirtyDiffStat,
          startedAt: timestamp,
          endedAt: timestamp,
        });
        changed = true;
      }
    }

    return changed;
  }

  private async recordWatchBatch(
    project: ProjectRecord,
    git: GitSnapshot,
    activities: DiscoveredActivity[],
    currentFiles: ChangedFile[]
  ): Promise<boolean> {
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();

    // Find a direct (exact or child) AI/IDE session active within CORRELATION_WINDOW_MS
    const matchedAi =
      activities.find(
        (a) => a.matchKind !== 'parent' && nowMs - Date.parse(a.timestamp) <= CORRELATION_WINDOW_MS
      ) ?? null;

    if (matchedAi) {
      const existing = this.repo.findRecentSessionEntry(
        project.id,
        matchedAi.tool,
        matchedAi.sessionId
      );
      const canMerge =
        existing &&
        !existing.isManualEdited &&
        nowMs - Date.parse(existing.endedAt) <= MERGE_WINDOW_MS;

      const mergedFiles = canMerge
        ? mergeChangedFiles(existing.changedFiles, currentFiles)
        : currentFiles;

      let title = matchedAi.title || `${matchedAi.tool} 工作更新`;
      let summary = matchedAi.assistantSummary || matchedAi.userPrompt || title;

      const llmResult = await this.maybeRunLlm(project, matchedAi.tool, mergedFiles, summary);
      if (llmResult) {
        title = llmResult.title;
        summary = llmResult.summary;
      }

      this.repo.upsertEntry({
        id: canMerge ? existing.id : undefined,
        projectId: project.id,
        title,
        summary,
        sourceTool: matchedAi.tool,
        sourceSessionId: matchedAi.sessionId,
        modelName: matchedAi.modelName ?? existing?.modelName ?? null,
        userPromptSnippet: matchedAi.userPrompt ?? existing?.userPromptSnippet ?? null,
        changedFiles: mergedFiles,
        gitCommitHash: git.lastCommit?.hash ?? null,
        diffStat: git.dirtyDiffStat,
        startedAt: canMerge ? existing.startedAt : nowIso,
        endedAt: nowIso,
        rawRef: matchedAi.rawRef ?? null,
      });
      return true;
    }

    // Fallback: record file/git change directly
    const latest = this.repo.getLatestEntry(project.id);
    const canMergeLocal =
      latest &&
      latest.sourceTool === 'git' &&
      !latest.isManualEdited &&
      nowMs - Date.parse(latest.endedAt) <= 10 * 60 * 1000;

    const mergedFiles = canMergeLocal
      ? mergeChangedFiles(latest.changedFiles, currentFiles)
      : currentFiles;

    const fallback = buildFileSummary(mergedFiles, git.dirtyDiffStat);
    let title = fallback.title;
    let summary = fallback.summary;

    const llmResult = await this.maybeRunLlm(project, 'git', mergedFiles, summary);
    if (llmResult) {
      title = llmResult.title;
      summary = llmResult.summary;
    }

    this.repo.upsertEntry({
      id: canMergeLocal ? latest.id : undefined,
      projectId: project.id,
      title,
      summary,
      sourceTool: 'git',
      sourceSessionId: git.lastCommit?.hash ?? null,
      changedFiles: mergedFiles,
      gitCommitHash: git.lastCommit?.hash ?? null,
      diffStat: git.dirtyDiffStat,
      startedAt: canMergeLocal ? latest.startedAt : nowIso,
      endedAt: nowIso,
    });
    return true;
  }

  private async recordPolledSessions(
    project: ProjectRecord,
    git: GitSnapshot,
    activities: DiscoveredActivity[],
    currentFiles: ChangedFile[]
  ): Promise<boolean> {
    const directMatches = activities.filter((a) => a.matchKind !== 'parent');
    const latestAct = directMatches[0];
    let updated = false;

    if (latestAct) {
      const existing = this.repo.findRecentSessionEntry(
        project.id,
        latestAct.tool,
        latestAct.sessionId
      );
      if (existing) {
        const tsAdvanced = Date.parse(latestAct.timestamp) > Date.parse(existing.endedAt) + 1000;
        const promptChanged =
          Boolean(latestAct.userPrompt) &&
          latestAct.userPrompt !== existing.userPromptSnippet &&
          Date.parse(latestAct.timestamp) >= Date.parse(existing.endedAt) - 60_000;

        if ((tsAdvanced || promptChanged) && !existing.isManualEdited) {
          const mergedFiles = mergeChangedFiles(existing.changedFiles, currentFiles);
          let title = latestAct.title || existing.title;
          let summary = latestAct.assistantSummary || latestAct.userPrompt || existing.summary;
          const llmResult = await this.maybeRunLlm(
            project,
            latestAct.tool,
            mergedFiles,
            summary,
            latestAct.userPrompt
          );
          if (llmResult) {
            title = llmResult.title;
            summary = llmResult.summary;
          }

          this.repo.upsertEntry({
            id: existing.id,
            projectId: project.id,
            title,
            summary,
            sourceTool: latestAct.tool,
            sourceSessionId: latestAct.sessionId,
            modelName: latestAct.modelName ?? existing.modelName,
            userPromptSnippet: latestAct.userPrompt ?? existing.userPromptSnippet,
            changedFiles: mergedFiles,
            gitCommitHash: git.lastCommit?.hash ?? existing.gitCommitHash,
            diffStat: git.dirtyDiffStat ?? existing.diffStat,
            startedAt: existing.startedAt,
            endedAt:
              Date.parse(latestAct.timestamp) > Date.parse(existing.endedAt)
                ? latestAct.timestamp
                : existing.endedAt,
            rawRef: latestAct.rawRef ?? existing.rawRef,
          });
          updated = true;
        }
      } else {
        let title = latestAct.title || `${latestAct.tool} 会话`;
        let summary = latestAct.assistantSummary || latestAct.userPrompt || 'AI 会话更新';
        const llmResult = await this.maybeRunLlm(
          project,
          latestAct.tool,
          currentFiles,
          summary,
          latestAct.userPrompt
        );
        if (llmResult) {
          title = llmResult.title;
          summary = llmResult.summary;
        }

        this.repo.upsertEntry({
          projectId: project.id,
          title,
          summary,
          sourceTool: latestAct.tool,
          sourceSessionId: latestAct.sessionId,
          modelName: latestAct.modelName ?? null,
          userPromptSnippet: latestAct.userPrompt ?? null,
          changedFiles: currentFiles,
          gitCommitHash: git.lastCommit?.hash ?? null,
          diffStat: git.dirtyDiffStat,
          startedAt: latestAct.timestamp,
          endedAt: latestAct.timestamp,
          rawRef: latestAct.rawRef ?? null,
        });
        updated = true;
      }
    }

    // Also catch new Git commits or non-Git file edits that occurred while watcher was inactive
    const lastKnownMs = project.lastUpdatedAt ? Date.parse(project.lastUpdatedAt) : 0;
    if (!updated && git.lastCommit) {
      const commitMs = Date.parse(git.lastCommit.authorDate);
      const existingCommit = this.repo.findRecentSessionEntry(
        project.id,
        'git',
        git.lastCommit.hash
      );
      if (!existingCommit && commitMs > lastKnownMs + 30_000) {
        const commitFiles = currentFiles.length > 0 ? currentFiles : git.lastCommit.files;
        let title = git.lastCommit.subject;
        let summary = `Git 提交 (${git.lastCommit.hash.slice(0, 7)}): ${git.lastCommit.subject}${
          git.lastCommit.diffStat ? ` — ${git.lastCommit.diffStat}` : ''
        }`;
        const llmResult = await this.maybeRunLlm(project, 'git', commitFiles, summary);
        if (llmResult) {
          title = llmResult.title;
          summary = llmResult.summary;
        }
        this.repo.upsertEntry({
          projectId: project.id,
          title,
          summary,
          sourceTool: 'git',
          sourceSessionId: git.lastCommit.hash,
          changedFiles: commitFiles,
          gitCommitHash: git.lastCommit.hash,
          diffStat: git.dirtyDiffStat ?? git.lastCommit.diffStat,
          startedAt: git.lastCommit.authorDate,
          endedAt: git.lastCommit.authorDate,
        });
        updated = true;
      }
    } else if (!updated && !git.isGitRepo) {
      const fsSnap = await inspectRecentDirectoryFiles(project.path);
      if (fsSnap.latestMtimeIso && Date.parse(fsSnap.latestMtimeIso) > lastKnownMs + 5000 && fsSnap.files.length > 0) {
        const fallback = buildFileSummary(fsSnap.files, null);
        const llmResult = await this.maybeRunLlm(project, 'git', fsSnap.files, fallback.summary);
        this.repo.upsertEntry({
          projectId: project.id,
          title: llmResult?.title || fallback.title,
          summary: llmResult?.summary || fallback.summary,
          sourceTool: 'git',
          sourceSessionId: null,
          changedFiles: fsSnap.files,
          startedAt: fsSnap.latestMtimeIso,
          endedAt: fsSnap.latestMtimeIso,
        });
        updated = true;
      }
    }

    return updated;
  }

  /**
   * Explicitly run configured LLM (e.g. DeepSeek) to analyze the latest state/update of a project.
   */
  async analyzeLatestWithLlm(projectId: string): Promise<{
    project: ProjectRecord;
    latestEntry: WorklogEntry | null;
    analyzed: boolean;
    message: string;
  }> {
    const project = this.repo.getProject(projectId);
    if (!project) throw new Error(`Project not found: ${projectId}`);

    const settings = this.repo.getLlmSettings();
    if (!settings.enabled || !settings.apiKey) {
      return {
        project,
        latestEntry: this.repo.getLatestEntry(projectId),
        analyzed: false,
        message: 'LLM 辅助分析未启用或未配置 API Key',
      };
    }

    // Ensure latest git + AI sessions are synced first
    await this.syncProject(projectId, { reason: 'manual' });
    const latest = this.repo.getLatestEntry(projectId);
    const git = await inspectProjectGit(project.path);
    const files = latest?.changedFiles.length
      ? latest.changedFiles
      : git.dirtyFiles.length
      ? git.dirtyFiles
      : git.lastCommit?.files ?? [];

    const diffSnippet = git.isGitRepo ? await getCompactGitDiff(project.path) : '';
    const existingContext = [
      latest?.summary || '',
      git.lastCommit ? `最近提交: ${git.lastCommit.subject}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    const llmResult = await summarizeWithLlm(settings, {
      projectName: project.name,
      sourceTool: latest?.sourceTool || 'git',
      changedFiles: files.map((f) => f.path),
      diffSnippet,
      existingContext,
      userPrompt: latest?.userPromptSnippet ?? undefined,
    });

    if (!llmResult) {
      return {
        project: this.repo.getProject(projectId)!,
        latestEntry: latest,
        analyzed: false,
        message: 'DeepSeek/LLM 请求失败或返回格式异常，请检查设置中的连通性测试',
      };
    }

    const now = new Date().toISOString();
    const saved = this.repo.upsertEntry({
      id: latest?.id,
      projectId: project.id,
      title: llmResult.title,
      summary: llmResult.summary,
      sourceTool: latest?.sourceTool ?? 'git',
      sourceSessionId: latest?.sourceSessionId ?? git.lastCommit?.hash ?? null,
      modelName: latest?.modelName ?? settings.model,
      userPromptSnippet: latest?.userPromptSnippet ?? null,
      changedFiles: files,
      gitCommitHash: latest?.gitCommitHash ?? git.lastCommit?.hash ?? null,
      diffStat: latest?.diffStat ?? git.dirtyDiffStat ?? git.lastCommit?.diffStat ?? null,
      startedAt: latest?.startedAt ?? now,
      endedAt: latest?.endedAt ?? now,
      rawRef: latest?.rawRef ?? null,
    });

    const refreshedProject = this.repo.getProject(project.id)!;
    if (refreshedProject.exportWorklogFile) {
      await this.exportProjectWorklog(refreshedProject, saved).catch(() => {});
    }
    this.emit('project-updated', { project: refreshedProject, latestEntry: saved });

    return {
      project: refreshedProject,
      latestEntry: saved,
      analyzed: true,
      message: '已完成 AI 辅助分析并更新摘要',
    };
  }

  private async maybeRunLlm(
    project: ProjectRecord,
    sourceTool: string,
    files: ChangedFile[],
    existingContext: string,
    userPrompt?: string
  ): Promise<{ title: string; summary: string } | null> {
    const settings = this.repo.getLlmSettings();
    if (!settings.enabled || !settings.apiKey) return null;
    const diffSnippet = project.isGitRepo ? await getCompactGitDiff(project.path) : '';
    return summarizeWithLlm(settings, {
      projectName: project.name,
      sourceTool,
      changedFiles: files.map((f) => f.path),
      diffSnippet,
      existingContext,
      userPrompt,
    });
  }

  private async exportProjectWorklog(project: ProjectRecord, latest: WorklogEntry): Promise<void> {
    const dir = path.join(project.path, '.ai-worklog');
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(
      path.join(dir, 'latest.json'),
      JSON.stringify(
        {
          project: project.name,
          updatedAt: latest.endedAt,
          sourceTool: latest.sourceTool,
          title: latest.title,
          summary: latest.summary,
          changedFiles: latest.changedFiles,
          diffStat: latest.diffStat,
        },
        null,
        2
      ),
      'utf-8'
    );
  }
}

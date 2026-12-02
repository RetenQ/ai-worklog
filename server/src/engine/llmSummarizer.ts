import type { LlmSettings } from '../db/repository.js';

function normalizeChatEndpoint(baseUrl: string): string {
  const trimmed = baseUrl.replace(/\/+$/, '');
  if (trimmed.endsWith('/chat/completions')) return trimmed;
  return `${trimmed}/chat/completions`;
}

function extractJsonObject(raw: string): { title?: string; summary?: string } | null {
  const cleaned = raw.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
  try {
    return JSON.parse(cleaned) as { title?: string; summary?: string };
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1)) as { title?: string; summary?: string };
      } catch {
        return null;
      }
    }
    return null;
  }
}

/**
 * Optional OpenAI-compatible (e.g. DeepSeek) summarizer to refine raw diffs/notes
 * into concise Chinese summaries. Never throws; returns null if disabled or failing.
 */
export async function summarizeWithLlm(
  settings: LlmSettings,
  input: {
    projectName: string;
    sourceTool: string;
    changedFiles: string[];
    diffSnippet?: string;
    existingContext?: string;
    userPrompt?: string;
  }
): Promise<{ title: string; summary: string } | null> {
  if (!settings.enabled || !settings.apiKey || !settings.baseUrl) {
    return null;
  }

  const endpoint = normalizeChatEndpoint(settings.baseUrl);
  const prompt = [
    `项目名称: ${input.projectName}`,
    `来源工具: ${input.sourceTool}`,
    `变更文件: ${input.changedFiles.slice(0, 20).join(', ') || '无'}`,
    input.userPrompt ? `用户原始指令:\n${input.userPrompt}` : '',
    input.existingContext ? `已有会话或提交上下文:\n${input.existingContext}` : '',
    input.diffSnippet ? `代码变更片段:\n${input.diffSnippet}` : '',
    '',
    '请结合以上信息，用简练准确的中文总结“这个项目最后一次更新做了什么”。必须只输出 JSON 对象（不要额外解释），格式为：{"title":"不超过24字的简明标题","summary":"不超过140字的具体更新内容说明"}。',
  ]
    .filter(Boolean)
    .join('\n');

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${settings.apiKey}`,
      },
      body: JSON.stringify({
        model: settings.model || 'deepseek-chat',
        temperature: 0.2,
        max_tokens: 300,
        messages: [
          {
            role: 'system',
            content:
              '你是一个开发工作记录助手。请根据会话记录、变更文件和 Git Diff，精准总结项目最后一次更新做了什么。只返回合法 JSON。',
          },
          { role: 'user', content: prompt },
        ],
      }),
      signal: AbortSignal.timeout(18_000),
    });

    if (!res.ok) return null;
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = data.choices?.[0]?.message?.content?.trim();
    if (!content) return null;

    const parsed = extractJsonObject(content);
    if (parsed?.title && parsed?.summary) {
      return { title: parsed.title.trim(), summary: parsed.summary.trim() };
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Verify connectivity and credentials against the configured OpenAI-compatible endpoint.
 */
export async function testLlmConnection(
  settings: LlmSettings
): Promise<{ ok: boolean; message: string; latencyMs: number }> {
  if (!settings.apiKey || !settings.baseUrl) {
    return { ok: false, message: '请先填写 Base URL 和 API Key', latencyMs: 0 };
  }

  const start = Date.now();
  const endpoint = normalizeChatEndpoint(settings.baseUrl);
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${settings.apiKey}`,
      },
      body: JSON.stringify({
        model: settings.model || 'deepseek-chat',
        max_tokens: 16,
        temperature: 0,
        messages: [{ role: 'user', content: 'Reply with OK.' }],
      }),
      signal: AbortSignal.timeout(15_000),
    });

    const latencyMs = Date.now() - start;
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      return {
        ok: false,
        message: `HTTP ${res.status}: ${errText.slice(0, 180) || res.statusText}`,
        latencyMs,
      };
    }

    const data = (await res.json()) as {
      model?: string;
      choices?: Array<{ message?: { content?: string } }>;
    };
    const reply = data.choices?.[0]?.message?.content?.trim() || 'OK';
    return {
      ok: true,
      message: `连接成功 (${data.model || settings.model}): ${reply}`,
      latencyMs,
    };
  } catch (err) {
    return {
      ok: false,
      message: (err as Error).message || '请求失败',
      latencyMs: Date.now() - start,
    };
  }
}

/**
 * Strip injected XML context blocks or boilerplate headers from AI prompts/responses
 * and normalize whitespace for concise display.
 */
export function cleanPromptText(raw: string, maxLen = 280): string {
  if (!raw) return '';
  let text = raw
    .replace(/<environment_context>[\s\S]*?<\/environment_context>/gi, '')
    .replace(/<codex_apps_client_time_context>[\s\S]*?<\/codex_apps_client_time_context>/gi, '')
    .replace(/<INSTRUCTIONS>[\s\S]*?<\/INSTRUCTIONS>/gi, '')
    .replace(/<permissions instructions>[\s\S]*?<\/permissions instructions>/gi, '')
    .replace(/<collaboration_mode>[\s\S]*?<\/collaboration_mode>/gi, '')
    .replace(/<app-context>[\s\S]*?<\/app-context>/gi, '')
    .replace(/<USER_REQUEST>\s*/gi, '')
    .replace(/\s*<\/USER_REQUEST>/gi, '')
    .replace(/<ADDITIONAL_METADATA>[\s\S]*$/gi, '')
    .replace(/^#\s*Files mentioned by the user:[\s\S]*?(?=\n\n|\r\n\r\n|$)/gim, '')
    .trim();

  // Collapse multiple blank lines / whitespace
  text = text.replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  if (!text) return '';
  if (text.length <= maxLen) return text;
  return `${text.slice(0, maxLen - 1).trimEnd()}…`;
}

/**
 * Extract a concise first-line or summary title from text.
 */
export function deriveTitle(text: string, fallback = '工作更新', maxLen = 68): string {
  const cleaned = cleanPromptText(text, 400)
    .replace(/^#+\s*/gm, '')
    .split('\n')
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  if (!cleaned) return fallback;
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, maxLen - 1).trimEnd()}…`;
}

/**
 * Parse various timestamp formats (ISO string, SQLite space-separated UTC, or epoch ms) into ISO8601.
 */
export function toIsoTimestamp(value: string | number | null | undefined): string | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') {
    const ms = value < 1e12 ? value * 1000 : value;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  const trimmed = String(value).trim();
  if (/^\d+$/.test(trimmed)) {
    return toIsoTimestamp(Number(trimmed));
  }
  const d = new Date(trimmed);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

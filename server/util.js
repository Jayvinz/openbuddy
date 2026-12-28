import crypto from 'node:crypto';

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
  }
}

export function newId(prefix) {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

export function randomHex(bytes = 8) {
  return crypto.randomBytes(bytes).toString('hex');
}

export function nowIso() {
  return new Date().toISOString();
}

/** Turn the first user message into a short, readable session title. */
export function deriveTitle(text, max = 26) {
  const cleaned = String(text || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[#>*`_~\-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '新会话';
  const chars = Array.from(cleaned);
  return chars.length > max ? `${chars.slice(0, max).join('')}…` : cleaned;
}

export function capText(value, max = 4000) {
  const str = String(value ?? '');
  if (str.length <= max) return str;
  return `${str.slice(0, max)}\n…（已截断，原长 ${str.length} 字符）`;
}

export function truncate(value, max = 200) {
  const str = String(value ?? '');
  return str.length > max ? `${str.slice(0, max)}…` : str;
}

export function normalizeUsage(usage) {
  if (!usage || typeof usage !== 'object') return null;
  const inputTokens = Number(usage.inputTokens) || 0;
  const outputTokens = Number(usage.outputTokens) || 0;
  const cacheReadTokens = Number(usage.cacheReadTokens) || 0;
  const cacheWriteTokens = Number(usage.cacheWriteTokens) || 0;
  const totalTokens = Number(usage.totalTokens) || inputTokens + outputTokens + cacheReadTokens + cacheWriteTokens;
  const costUsd = Number(usage.costUsd) || 0;
  return { inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens, totalTokens, costUsd };
}

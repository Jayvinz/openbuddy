import { ompHarness } from './omp.js';
import { claudeHarness } from './claude.js';
import { opencodeHarness } from './opencode.js';
import { codexHarness } from './codex.js';
import { mockHarness } from './mock.js';

/** Order here is the order shown in the UI. Add a new harness by implementing the adapter contract and listing it here. */
const adapters = [ompHarness, claudeHarness, opencodeHarness, codexHarness, mockHarness];
const byId = new Map(adapters.map((a) => [a.id, a]));
const statuses = new Map();
let lastProbeAt = 0;
let inflight = null;

const FALLBACK_ORDER = ['omp', 'opencode', 'claude', 'codex', 'mock'];

export function getAdapter(id) {
  return byId.get(id) || null;
}

export function listAdapters() {
  return adapters;
}

export function getCachedStatus(id) {
  return statuses.get(id) || null;
}

export function publicHarness(adapter) {
  const status = statuses.get(adapter.id);
  return {
    id: adapter.id,
    name: adapter.name,
    command: adapter.command,
    tagline: adapter.tagline,
    description: adapter.description,
    maturity: adapter.maturity,
    accent: adapter.accent,
    builtin: Boolean(adapter.builtin),
    capabilities: adapter.capabilities || {},
    available: status ? status.available : false,
    version: status?.version ?? null,
    path: status?.path ?? null,
    reason: status ? status.reason : '尚未检测',
    checkedAt: status?.checkedAt ?? null,
  };
}

export function listPublicHarnesses() {
  return adapters.map(publicHarness);
}

/**
 * Probe every harness (cached for a short window). Never throws.
 */
export async function probeAll({ force = false, maxAgeMs = 20000 } = {}) {
  if (inflight) return inflight;
  if (!force && statuses.size === adapters.length && Date.now() - lastProbeAt < maxAgeMs) {
    return listPublicHarnesses();
  }
  inflight = (async () => {
    await Promise.all(
      adapters.map(async (adapter) => {
        let status;
        try {
          const res = (await adapter.probe()) || {};
          status = {
            available: Boolean(res.available),
            version: res.version ?? null,
            path: res.path ?? null,
            reason: res.reason ?? null,
            checkedAt: new Date().toISOString(),
          };
        } catch (error) {
          status = {
            available: false,
            version: null,
            path: null,
            reason: `检测失败：${error?.message || String(error)}`,
            checkedAt: new Date().toISOString(),
          };
        }
        statuses.set(adapter.id, status);
      }),
    );
    lastProbeAt = Date.now();
    return listPublicHarnesses();
  })();
  try {
    return await inflight;
  } finally {
    inflight = null;
  }
}

export function pickDefaultHarness(harnesses, preferredId) {
  const available = new Map(harnesses.filter((h) => h.available).map((h) => [h.id, h]));
  if (preferredId && available.has(preferredId)) return preferredId;
  for (const id of FALLBACK_ORDER) {
    if (available.has(id)) return id;
  }
  return harnesses[0]?.id ?? 'mock';
}

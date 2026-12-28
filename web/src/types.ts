export type MessageStatus = 'streaming' | 'done' | 'error' | 'stopped';
export type ToolStatus = 'running' | 'done' | 'error' | 'stopped';

export interface ToolCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
  status: ToolStatus;
  output: string;
  isError?: boolean;
  startedAt?: string;
  endedAt?: string;
}

export interface Usage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  totalTokens: number;
  costUsd: number;
}

export interface Message {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  thinking?: string;
  toolCalls?: ToolCall[];
  status?: MessageStatus;
  harnessId?: string;
  kernelName?: string;
  model?: string | null;
  provider?: string | null;
  usage?: Usage | null;
  durationMs?: number | null;
  error?: string | null;
  createdAt: string;
  completedAt?: string;
}

export interface Project {
  id: string;
  name: string;
  path: string;
  createdAt: string;
  updatedAt: string;
}

export interface Session {
  id: string;
  projectId: string;
  title: string;
  harnessId: string;
  model: string | null;
  handle?: string | null;
  needsContext: boolean;
  createdAt: string;
  updatedAt: string;
  messages: Message[];
}

export interface SessionMeta {
  id: string;
  projectId: string;
  title: string;
  harnessId: string;
  model: string | null;
  needsContext: boolean;
  createdAt: string;
  updatedAt: string;
  messageCount?: number;
}

export interface HarnessCapabilities {
  streaming?: boolean;
  tools?: boolean;
  resume?: boolean;
  thinking?: boolean;
}

export type Maturity = 'verified' | 'beta' | 'demo';

export interface Harness {
  id: string;
  name: string;
  command: string;
  tagline: string;
  description: string;
  maturity: Maturity;
  accent: string;
  builtin: boolean;
  capabilities: HarnessCapabilities;
  available: boolean;
  version: string | null;
  path: string | null;
  reason: string | null;
  checkedAt: string | null;
}

export interface AppInfo {
  name: string;
  version: string;
  workspaceRoot: string;
  dataDir: string;
  homeDir: string;
  platform: string;
}

export interface ActiveRun {
  runId: string;
  startedAt: number;
  messageId?: string;
}

export interface AppState {
  app: AppInfo;
  settings: { defaultHarnessId: string };
  harnesses: Harness[];
  projects: Project[];
  sessions: Session[];
  activeRuns: Record<string, ActiveRun>;
}

export interface Draft {
  projectId: string;
  harnessId: string;
  model: string;
}

export interface ServerEvent {
  type: string;
  ts?: string;
  [key: string]: unknown;
}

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

export interface ProjectFolder {
  path: string;
  primary: boolean;
  displayName: string | null;
}

/** Lifecycle status of a task (docs §3.10); the status filter reads this. */
export type SessionStatus = 'pending' | 'working' | 'planning' | 'completed' | 'failed';

export type GroupSortMode = 'updatedAt' | 'manual';
export type SectionKey = 'pinned' | 'recent' | 'groups';

export interface SidebarSettings {
  groupSortMode: GroupSortMode;
  hideOtherSectionsInRecent: boolean;
  sectionOrder: SectionKey[];
  /**
   * Failure ids the user has already opened (docs §3.12.7). Suppresses the failed flag for those
   * tasks; capped at 500 server-side. Same concept as WorkBuddy's `failedSeenIds`.
   */
  failedSeenIds: string[];
}

export interface Project {
  id: string;
  name: string;
  /** Mirrors the primary folder path; kept so existing workspace APIs need no change. */
  path: string;
  folders: ProjectFolder[];
  pinned: boolean;
  pinOrder: number | null;
  sortOrder: number;
  sourceKind: 'user' | 'seed';
  /** Latest activity across the group's tasks — this is what `updatedAt` sorting compares. */
  lastActivityAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WorktreeInfo {
  /** Grouping anchor: stays at the base repo even after the task is moved. */
  sourceCwd: string;
  worktreePath: string;
  taskBranch: string;
  baseBranch: string;
}

/** Minimal shape of one entry in the mixed pinned list (groups and tasks share one sequence). */
export interface PinnedRef {
  id: string;
  pinned: boolean;
  pinOrder: number | null;
}

export interface Session {
  id: string;
  /** `null` means ungrouped: the task lives in the "recent" section. */
  projectId: string | null;
  title: string;
  status: SessionStatus;
  harnessId: string;
  model: string | null;
  handle?: string | null;
  needsContext: boolean;
  temporary?: boolean;
  cwd?: string | null;
  worktree?: WorktreeInfo | null;
  pinned?: boolean;
  pinOrder?: number | null;
  archivedAt?: string | null;
  /** Set when a turn settles; cleared when the task is opened (docs §3.12.7). */
  unread?: boolean;
  createdAt: string;
  updatedAt: string;
  messages: Message[];
}

export interface SessionMeta {
  id: string;
  projectId: string | null;
  title: string;
  status: SessionStatus;
  harnessId: string;
  model: string | null;
  needsContext: boolean;
  temporary?: boolean;
  cwd?: string | null;
  worktree?: WorktreeInfo | null;
  pinned?: boolean;
  pinOrder?: number | null;
  archivedAt?: string | null;
  unread?: boolean;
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
  settings: { defaultHarnessId: string; sidebar: SidebarSettings } & WorktreeSettings;
  harnesses: Harness[];
  projects: Project[];
  sessions: Session[];
  activeRuns: Record<string, ActiveRun>;
}

export interface WorktreeSettings {
  /** `null` = use the default `~/WorkBuddy/Worktrees`. */
  worktreeRoot: string | null;
  worktreeLimit: number;
}

export interface WorktreeDraft {
  enabled: boolean;
  /** `null` = follow the repo's current branch. */
  baseBranch: string | null;
}

export interface Draft {
  /** `null` = ungrouped draft (recent section). */
  projectId: string | null;
  harnessId: string;
  model: string;
  /** Independent checkout for this task; created at send time, never when the switch flips. */
  worktree: WorktreeDraft;
}

export interface BranchEntry {
  type: 'local' | 'remote';
  name: string;
  ref: string;
  current: boolean;
  /** Already checked out in some worktree (informational only). */
  occupied?: boolean;
}

export interface BranchList {
  branches: BranchEntry[];
  currentBranch: string | null;
}

export interface WorktreeStatus {
  isRepo: boolean;
  hasUncommittedChanges: boolean;
  stagedAdditions: number;
  stagedDeletions: number;
  unstagedAdditions: number;
  unstagedDeletions: number;
}

export interface ServerEvent {
  type: string;
  ts?: string;
  [key: string]: unknown;
}

/* ---------- Right panel (workspace tabs) ---------- */
export type FileKind = 'markdown' | 'image' | 'text' | 'binary' | 'dir';

export interface DirEntry {
  name: string;
  path: string;
  type: 'dir' | 'file';
  kind: FileKind;
  size: number;
  mtimeMs: number;
}

export interface DirListing {
  path: string;
  entries: DirEntry[];
}

export interface ProjectFile {
  path: string;
  name: string;
  kind: 'markdown' | 'image' | 'text' | 'binary';
  size: number;
  mtimeMs: number;
  content: string | null;
  truncated: boolean;
  rawUrl?: string;
}

export interface ChangeFile {
  path: string;
  oldPath: string | null;
  code: 'M' | 'A' | 'D' | 'R' | 'C' | 'U' | 'T';
  raw: string;
  label: string;
  additions: number | null;
  deletions: number | null;
}

export interface ChangeSet {
  isRepo: boolean;
  branch: string | null;
  files: ChangeFile[];
  error: string | null;
}

export interface Artifact {
  path: string;
  name: string;
  kind: Exclude<FileKind, 'dir'>;
  size: number;
  mtimeMs: number;
}

export type PanelTabKind = 'new' | 'browser' | 'folder' | 'changes' | 'file' | 'scratch';

export interface PanelTab {
  id: string;
  kind: PanelTabKind;
  /** Browser URL, folder directory, or file path depending on kind. */
  target?: string;
  /** Backing session for temporary conversations. */
  sessionId?: string;
}

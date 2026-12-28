import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { Store } from './store.js';
import { RunManager } from './runs.js';
import { HttpError, nowIso } from './util.js';
import { getAdapter, pickDefaultHarness, probeAll } from './harnesses/index.js';
import {
  collectArtifacts,
  gitChanges,
  listDirectory,
  readProjectFile,
  statProjectFile,
} from './workspace.js';

const REPO_ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
export const APP_VERSION = '0.1.0';

function normalizeModel(value) {
  const model = String(value ?? '').trim();
  if (model.length > 120) throw new HttpError(400, '模型标识过长（最多 120 字符）');
  return model || null;
}

function asyncRoute(fn) {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

/**
 * Compose the API + static server. Exported separately from the entry point so tests can
 * boot it on an ephemeral port with an isolated data directory.
 */
export async function createOpenBuddyServer({
  port = Number(process.env.PORT || 4826),
  host = process.env.HOST || '127.0.0.1',
  dataDir,
  workspaceRoot = REPO_ROOT,
  staticDir = path.join(REPO_ROOT, 'web', 'dist'),
  autoProbe = true,
} = {}) {
  const resolvedWorkspaceRoot = path.resolve(workspaceRoot);
  const resolvedDataDir = dataDir
    ? path.resolve(dataDir)
    : path.resolve(process.env.OPENBUDDY_DATA_DIR || path.join(resolvedWorkspaceRoot, 'data'));
  fs.mkdirSync(resolvedWorkspaceRoot, { recursive: true });
  fs.mkdirSync(resolvedDataDir, { recursive: true });

  const store = new Store({ dataDir: resolvedDataDir });
  const bus = new EventEmitter();
  bus.setMaxListeners(200);
  // RunManager calls bus.emit(eventName, payload); adapt it to one SSE-friendly channel.
  const runBus = { emit: (type, payload = {}) => bus.emit('event', { type, ...payload, ts: nowIso() }) };
  const runs = new RunManager({ store, bus: runBus });
  const publish = (type, payload = {}) => bus.emit('event', { type, ...payload, ts: nowIso() });

  if (autoProbe) await probeAll({ force: true });

  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));

  // ---------- SSE ----------
  const sseClients = new Set();
  app.get('/api/events', (req, res) => {
    res.status(200);
    res.set({
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.flushHeaders?.();
    res.write('retry: 2000\n\n');
    res.write(`data: ${JSON.stringify({ type: 'hello', ts: nowIso() })}\n\n`);

    const client = { res, ping: null };
    const onEvent = (evt) => {
      try {
        res.write(`data: ${JSON.stringify(evt)}\n\n`);
      } catch {
        /* connection is closing */
      }
    };
    bus.on('event', onEvent);
    client.ping = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        /* ignore */
      }
    }, 15000);
    client.ping.unref?.();
    sseClients.add(client);
    req.on('close', () => {
      clearInterval(client.ping);
      bus.off('event', onEvent);
      sseClients.delete(client);
    });
  });

  // ---------- State ----------
  async function buildState() {
    const harnesses = await probeAll();
    const defaultHarnessId = pickDefaultHarness(harnesses, store.state.settings.defaultHarnessId);
    return {
      app: {
        name: 'OpenBuddy',
        version: APP_VERSION,
        workspaceRoot: resolvedWorkspaceRoot,
        dataDir: resolvedDataDir,
        homeDir: os.homedir(),
        platform: process.platform,
      },
      settings: { defaultHarnessId },
      harnesses,
      projects: store.listProjects(),
      sessions: store.listSessions(),
      activeRuns: runs.activeSummary(),
    };
  }

  app.get('/api/health', (req, res) => {
    res.json({ ok: true, name: 'OpenBuddy', version: APP_VERSION });
  });

  app.get(
    '/api/state',
    asyncRoute(async (req, res) => {
      res.json(await buildState());
    }),
  );

  // ---------- Projects ----------
  function resolveProjectPath(raw) {
    let input = String(raw ?? '').trim();
    if (!input) throw new HttpError(400, '请填写工作目录');
    if (input.length > 1000) throw new HttpError(400, '工作目录路径过长');
    if (input === '~') input = os.homedir();
    else if (input.startsWith('~/') || input.startsWith('~\\')) input = path.join(os.homedir(), input.slice(2));
    return path.resolve(resolvedWorkspaceRoot, input);
  }

  app.post(
    '/api/projects',
    asyncRoute(async (req, res) => {
      const body = req.body || {};
      const resolved = resolveProjectPath(body.path);
      let existed = fs.existsSync(resolved);
      if (existed) {
        const stat = fs.statSync(resolved);
        if (!stat.isDirectory()) throw new HttpError(400, '目标路径不是文件夹，请填写目录路径');
      } else {
        try {
          fs.mkdirSync(resolved, { recursive: true });
        } catch (error) {
          throw new HttpError(400, `无法创建目录：${error.message}`);
        }
      }
      let canonical = resolved;
      try {
        canonical = fs.realpathSync.native(resolved);
      } catch {
        /* keep resolved */
      }
      const project = store.createProject({ name: body.name, projectPath: canonical });
      publish('project:created', { project });
      res.status(201).json({ project, createdDirectory: !existed });
    }),
  );

  app.patch(
    '/api/projects/:id',
    asyncRoute(async (req, res) => {
      const body = req.body || {};
      const project = store.updateProject(req.params.id, { name: body.name });
      publish('project:updated', { project });
      res.json({ project });
    }),
  );

  app.delete(
    '/api/projects/:id',
    asyncRoute(async (req, res) => {
      const project = store.getProject(req.params.id);
      if (!project) throw new HttpError(404, '项目不存在');
      const sessionIds = store.state.sessions.filter((s) => s.projectId === project.id).map((s) => s.id);
      for (const sid of sessionIds) {
        if (runs.isRunning(sid)) {
          try {
            runs.stop(sid);
          } catch {
            /* ignore */
          }
        }
      }
      const removed = store.deleteProject(project.id);
      publish('project:deleted', removed);
      res.json({ ok: true, ...removed });
    }),
  );

  // ---------- Sessions ----------
  app.post(
    '/api/sessions',
    asyncRoute(async (req, res) => {
      const body = req.body || {};
      const project = store.getProject(body.projectId);
      if (!project) throw new HttpError(404, '项目不存在');
      const harnesses = await probeAll();
      const chosen = body.harnessId || pickDefaultHarness(harnesses, store.state.settings.defaultHarnessId);
      const adapter = getAdapter(chosen);
      const pub = harnesses.find((h) => h.id === chosen);
      if (!adapter || !pub) throw new HttpError(400, `未知内核：${chosen}`);
      if (!pub.available) throw new HttpError(409, `内核 ${pub.name} 当前不可用：${pub.reason || '未通过检测'}`);
      const model = normalizeModel(body.model);
      const handle = adapter.createHandle ? adapter.createHandle() : null;
      const session = store.createSession({
        projectId: project.id,
        harnessId: chosen,
        model,
        handle,
        temporary: Boolean(body.temporary),
      });
      publish('session:created', { session });
      res.status(201).json({ session });
    }),
  );

  app.patch(
    '/api/sessions/:id',
    asyncRoute(async (req, res) => {
      const session = store.getSession(req.params.id);
      if (!session) throw new HttpError(404, '会话不存在');
      if (runs.isRunning(session.id)) throw new HttpError(409, '会话正在运行，请先停止后再切换内核或修改设置');
      const body = req.body || {};
      const patch = {};
      let harnessChanged = false;

      if (body.harnessId !== undefined && body.harnessId !== session.harnessId) {
        const harnesses = await probeAll();
        const pub = harnesses.find((h) => h.id === body.harnessId);
        const adapter = getAdapter(body.harnessId);
        if (!pub || !adapter) throw new HttpError(400, `未知内核：${body.harnessId}`);
        if (!pub.available) throw new HttpError(409, `内核 ${pub.name} 当前不可用：${pub.reason || '未通过检测'}`);
        session.harnessId = pub.id;
        session.handle = adapter.createHandle ? adapter.createHandle() : null;
        session.handleConfirmed = false;
        session.needsContext = session.messages.length > 0;
        if (body.model === undefined) session.model = null;
        harnessChanged = true;
      }
      if (body.title !== undefined) patch.title = body.title;
      if (body.model !== undefined) patch.model = normalizeModel(body.model);

      const updated = store.updateSession(session.id, patch);
      publish('session:updated', {
        session: store.sessionMeta(updated),
        harnessChanged,
        contextMigrated: Boolean(updated.needsContext),
      });
      res.json({ session: store.sessionMeta(updated), harnessChanged, contextMigrated: Boolean(updated.needsContext) });
    }),
  );

  app.delete(
    '/api/sessions/:id',
    asyncRoute(async (req, res) => {
      const session = store.getSession(req.params.id);
      if (!session) throw new HttpError(404, '会话不存在');
      if (runs.isRunning(session.id)) {
        try {
          runs.stop(session.id);
        } catch {
          /* ignore */
        }
      }
      const removed = store.deleteSession(session.id);
      publish('session:deleted', removed);
      res.json({ ok: true, ...removed });
    }),
  );

  // ---------- Messages / runs ----------
  app.post(
    '/api/sessions/:id/messages',
    asyncRoute(async (req, res) => {
      const result = runs.start({ sessionId: req.params.id, content: req.body?.content });
      res.status(202).json(result);
    }),
  );

  app.post(
    '/api/sessions/:id/stop',
    asyncRoute(async (req, res) => {
      res.json(runs.stop(req.params.id));
    }),
  );

  // ---------- Harnesses / settings ----------
  app.get(
    '/api/harnesses',
    asyncRoute(async (req, res) => {
      res.json({ harnesses: await probeAll() });
    }),
  );

  app.post(
    '/api/harnesses/probe',
    asyncRoute(async (req, res) => {
      const harnesses = await probeAll({ force: true });
      publish('harnesses:updated', { harnesses });
      res.json({ harnesses });
    }),
  );

  app.patch(
    '/api/settings',
    asyncRoute(async (req, res) => {
      const id = String(req.body?.defaultHarnessId || '');
      const harnesses = await probeAll();
      const pub = harnesses.find((h) => h.id === id);
      if (!pub) throw new HttpError(400, `未知内核：${id}`);
      if (!pub.available) throw new HttpError(409, `内核 ${pub.name} 当前不可用：${pub.reason || '未通过检测'}`);
      store.state.settings.defaultHarnessId = id;
      store.persist();
      const settings = { defaultHarnessId: id };
      publish('settings:updated', { settings });
      res.json({ settings });
    }),
  );

  // ---------- Right panel: project workspace views ----------
  function requireProject(id) {
    const project = store.getProject(id);
    if (!project) throw new HttpError(404, '项目不存在');
    return project;
  }

  function projectRoot(project) {
    if (!project.path || !fs.existsSync(project.path)) {
      throw new HttpError(404, '项目目录不存在或已被移动');
    }
    return project.path;
  }

  // Folder view: one directory level inside the project.
  app.get(
    '/api/projects/:id/tree',
    asyncRoute(async (req, res) => {
      const project = requireProject(req.params.id);
      const listing = listDirectory(projectRoot(project), req.query.path || '');
      res.json(listing);
    }),
  );

  // File preview: text/markdown content or image metadata.
  app.get(
    '/api/projects/:id/file',
    asyncRoute(async (req, res) => {
      const project = requireProject(req.params.id);
      const file = readProjectFile(projectRoot(project), req.query.path);
      if (file.kind === 'image') {
        file.rawUrl = `/api/projects/${encodeURIComponent(project.id)}/raw?path=${encodeURIComponent(file.path)}&v=${file.mtimeMs}`;
      }
      res.setHeader('Cache-Control', 'no-store');
      res.json({ file });
    }),
  );

  // Raw image bytes for the preview tab (raster images + sandboxed SVG).
  app.get(
    '/api/projects/:id/raw',
    asyncRoute(async (req, res) => {
      const project = requireProject(req.params.id);
      const info = statProjectFile(projectRoot(project), req.query.path);
      if (!info.isImage) throw new HttpError(415, '该接口仅用于预览图片文件');
      res.setHeader('Content-Type', info.mime);
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
      fs.createReadStream(info.abs).pipe(res);
    }),
  );

  // Changes view: git status + numstat for the project folder.
  app.get(
    '/api/projects/:id/changes',
    asyncRoute(async (req, res) => {
      const project = requireProject(req.params.id);
      res.json(await gitChanges(projectRoot(project)));
    }),
  );

  // Artifacts for the new-tab page: session tool files + uncommitted workspace files.
  app.get(
    '/api/projects/:id/artifacts',
    asyncRoute(async (req, res) => {
      const project = requireProject(req.params.id);
      const sessionId = typeof req.query.sessionId === 'string' ? req.query.sessionId : '';
      let session = sessionId ? store.getSession(sessionId) : null;
      if (session && session.projectId !== project.id) session = null;
      const artifacts = await collectArtifacts(projectRoot(project), session);
      res.json({ artifacts });
    }),
  );

  // ---------- API 404, static UI, error handler ----------
  app.use('/api', (req, res) => {
    res.status(404).json({ error: '接口不存在' });
  });

  const indexHtml = path.join(staticDir, 'index.html');
  if (fs.existsSync(indexHtml)) {
    app.use(
      express.static(staticDir, {
        index: false,
        setHeaders(res, filePath) {
          if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          }
        },
      }),
    );
    app.get('*', (req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(indexHtml);
    });
  } else {
    app.get('*', (req, res) => {
      res
        .status(503)
        .type('text/plain; charset=utf-8')
        .send('OpenBuddy API 正在运行。前端尚未构建：请运行 `npm run build` 后重启，或使用 `npm run dev` 打开 Vite 开发服务器。');
    });
  }

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (res.headersSent) {
      next(err);
      return;
    }
    let status = Number(err?.status) || 500;
    let message = err?.message || '服务器内部错误';
    if (err?.type === 'entity.parse.failed') {
      status = 400;
      message = '请求体不是有效的 JSON';
    } else if (err?.type === 'entity.too.large') {
      status = 413;
      message = '请求体过大';
    }
    if (status >= 500) console.error('[api] 未处理错误：', err);
    res.status(status).json({ error: message });
  });

  const server = http.createServer(app);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      resolve();
    });
  });
  const address = server.address();
  const actualPort = typeof address === 'object' && address ? address.port : port;
  const displayHost = host === '0.0.0.0' || host === '::' ? 'localhost' : host;
  const url = `http://${displayHost}:${actualPort}`;

  async function close() {
    runs.stopAll();
    for (const client of sseClients) {
      clearInterval(client.ping);
      try {
        client.res.end();
      } catch {
        /* ignore */
      }
    }
    sseClients.clear();
    store.close();
    await new Promise((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections?.();
    });
  }

  return { app, server, url, port: actualPort, host, store, runs, bus, sseClients, close };
}

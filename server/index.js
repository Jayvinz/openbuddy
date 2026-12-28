import { APP_VERSION, createOpenBuddyServer } from './app.js';

const port = Number(process.env.PORT || 4826);
const host = process.env.HOST || '127.0.0.1';

try {
  const instance = await createOpenBuddyServer({ port, host });
  console.log(`\n  OpenBuddy v${APP_VERSION}  →  ${instance.url}`);
  console.log('  本地优先的 Agent 工作台 · 可替换执行内核（omp / Claude Code / opencode / Codex）');
  console.log('  按 Ctrl+C 停止服务\n');

  let closing = false;
  const shutdown = async () => {
    if (closing) return;
    closing = true;
    console.log('\n正在关闭 OpenBuddy…');
    try {
      await instance.close();
    } catch (error) {
      console.error('关闭时出错：', error);
    }
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
} catch (error) {
  if (error?.code === 'EADDRINUSE') {
    console.error(`端口 ${port} 已被占用。请设置环境变量 PORT 使用其他端口，例如：PORT=4830 npm start`);
  } else {
    console.error('OpenBuddy 启动失败：', error);
  }
  process.exit(1);
}

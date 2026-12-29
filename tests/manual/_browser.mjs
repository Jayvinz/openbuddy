/**
 * Shared Chromium launcher for the manual verification scripts.
 *
 * `playwright`'s `chromium.launch()` resolves its own browser build, which is not always the one
 * installed on the machine (Playwright 1.66 expects a newer revision than the one under
 * `%LOCALAPPDATA%\ms-playwright`). Rather than pinning an absolute path in every script:
 *
 * 1. `OPENBUDDY_CHROME` env var wins if set;
 * 2. otherwise try Playwright's own resolution;
 * 3. otherwise scan the ms-playwright directory for the newest `chromium-<rev>` build.
 */
import { chromium } from 'playwright';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

function browserRoots() {
  const roots = [];
  if (process.env.PLAYWRIGHT_BROWSERS_PATH) roots.push(process.env.PLAYWRIGHT_BROWSERS_PATH);
  roots.push(path.join(os.homedir(), 'AppData', 'Local', 'ms-playwright'));
  roots.push(path.join(os.homedir(), 'Library', 'Caches', 'ms-playwright'));
  roots.push(path.join(os.homedir(), '.cache', 'ms-playwright'));
  return roots.filter((root) => fs.existsSync(root));
}

function candidateExecutables() {
  const found = [];
  for (const root of browserRoots()) {
    for (const dir of fs.readdirSync(root)) {
      if (!dir.startsWith('chromium-')) continue;
      // Windows layout: chromium-<rev>/chrome-win64/chrome.exe ; linux/mac layouts differ.
      const guesses = [
        path.join(root, dir, 'chrome-win64', 'chrome.exe'),
        path.join(root, dir, 'chrome-win', 'chrome.exe'),
        path.join(root, dir, 'chrome-linux', 'chrome'),
        path.join(root, dir, 'chrome-mac', 'Chromium.app', 'Contents', 'MacOS', 'Chromium'),
      ];
      for (const guess of guesses) if (fs.existsSync(guess)) found.push({ p: guess, rev: Number(dir.split('-')[1]) || 0 });
    }
  }
  // Newest revision first.
  return found.sort((a, b) => b.rev - a.rev).map((entry) => entry.p);
}

export async function launchChromium() {
  if (process.env.OPENBUDDY_CHROME) {
    return chromium.launch({ executablePath: process.env.OPENBUDDY_CHROME });
  }
  try {
    return await chromium.launch();
  } catch {
    const candidates = candidateExecutables();
    if (candidates.length === 0) {
      throw new Error(
        'No Chromium found. Run `npx playwright install chromium` or set OPENBUDDY_CHROME to a Chrome executable.',
      );
    }
    return chromium.launch({ executablePath: candidates[0] });
  }
}

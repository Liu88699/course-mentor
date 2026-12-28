import fs from 'node:fs';
import { execFileSync, spawn } from 'node:child_process';
import { APP_HOST, APP_PORT, DATA_DIR, DB_PATH, REPO_ROOT, popostProfileArgs, resolveBinaries } from './config.mjs';
import { getDb } from './db.mjs';
import path from 'node:path';

function tryVersion(bin, args) {
  try {
    const isCmd = process.platform === 'win32' && /\.(cmd|bat)$/i.test(bin);
    const out = isCmd
      ? execFileSync('cmd.exe', ['/c', bin, ...args], { encoding: 'utf8', timeout: 8000, stdio: ['ignore', 'pipe', 'pipe'] })
      : execFileSync(bin, args, { encoding: 'utf8', timeout: 8000, stdio: ['ignore', 'pipe', 'pipe'] });
    return out.trim().split(/\r?\n/)[0] || 'ok';
  } catch (err) {
    return null;
  }
}

async function checkMcpHandshake() {
  return new Promise((resolve) => {
    const cli = path.join(REPO_ROOT, 'bin', 'course-mentor.mjs');
    const child = spawn(process.execPath, [cli, 'mcp'], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env }
    });
    let buf = '';
    let stderrBuf = '';
    let initializedSent = false;
    let settled = false;
    const done = (res) => {
      if (settled) return;
      settled = true;
      try { child.kill(); } catch {}
      resolve(res);
    };
    const timer = setTimeout(() => done({ ok: false, detail: `MCP stdio handshake timeout (6s): ${stderrBuf.trim()}` }), 6000);

    child.stdin.on('error', () => {});
    child.stderr.on('data', (chunk) => { stderrBuf += chunk.toString('utf8'); });

    child.stdout.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      const lines = buf.split(/\r?\n/);
      buf = lines.pop() || '';
      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          const msg = JSON.parse(line);
          if (msg.id === 1 && msg.result && !initializedSent) {
            initializedSent = true;
            child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
            child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }) + '\n');
          } else if (msg.id === 2 && msg.result?.tools) {
            clearTimeout(timer);
            done({
              ok: true,
              toolCount: msg.result.tools.length,
              tools: msg.result.tools.map(t => t.name)
            });
          }
        } catch {
          // ignore non-JSON debug line
        }
      }
    });

    child.on('error', (err) => {
      clearTimeout(timer);
      done({ ok: false, detail: err.message });
    });

    const initReq = {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2024-11-05',
        capabilities: {},
        clientInfo: { name: 'course-mentor-doctor', version: '0.1.0' }
      }
    };
    child.stdin.write(JSON.stringify(initReq) + '\n');
  });
}

async function checkAppHealth() {
  const url = `http://${APP_HOST}:${APP_PORT}/api/health`;
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 2000);
    const res = await fetch(url, { signal: ctrl.signal });
    clearTimeout(t);
    if (!res.ok) return { ok: false, running: false, url, status: res.status };
    const data = await res.json();
    return { ok: true, running: true, url, data };
  } catch {
    return { ok: false, running: false, url };
  }
}

export async function runDoctor() {
  const bins = resolveBinaries();
  const checks = [];

  // 1. Node & built-in node:sqlite
  const nodeMajor = Number(process.versions.node.split('.')[0]);
  const nodeMinor = Number(process.versions.node.split('.')[1]);
  const nodeOk = nodeMajor > 22 || (nodeMajor === 22 && nodeMinor >= 5);
  checks.push({
    name: 'Node.js & node:sqlite',
    ok: nodeOk,
    detail: `v${process.versions.node} (native node:sqlite ready)`,
    fix: nodeOk ? null : 'Install Node.js >= 22.5 (recommended Node 24 LTS)'
  });

  // 2. FFmpeg & FFprobe
  const ffVer = bins.ffmpeg ? tryVersion(bins.ffmpeg, ['-version']) : null;
  checks.push({
    name: 'FFmpeg / FFprobe',
    ok: Boolean(bins.ffmpeg && bins.ffprobe && ffVer),
    detail: bins.ffmpeg ? `${ffVer} (${bins.ffmpeg})` : 'Not found in PATH',
    fix: bins.ffmpeg ? null : 'Windows: winget install -e --id Gyan.FFmpeg | macOS: brew install ffmpeg'
  });

  // 3. yt-dlp (unlimited free course video fetcher)
  const ytVer = bins.ytDlp ? tryVersion(bins.ytDlp, ['--version']) : null;
  checks.push({
    name: 'yt-dlp (免费网课原片拉取)',
    ok: Boolean(bins.ytDlp && ytVer),
    detail: bins.ytDlp ? `v${ytVer} (${bins.ytDlp})` : 'Not found in PATH',
    fix: bins.ytDlp ? null : 'Windows: winget install -e --id yt-dlp.yt-dlp | macOS: brew install yt-dlp'
  });

  // 4. Upstream Popost CLI (local shot describe + offline ASR)
  const popVer = bins.popost ? tryVersion(bins.popost, [...popostProfileArgs(), '--version']) : null;
  checks.push({
    name: 'Popost CLI (上游分镜 + 本地离线ASR)',
    ok: Boolean(bins.popost && popVer),
    detail: bins.popost ? `${popVer} (${bins.popost}, 严格白名单模式: 仅调用 local video describe --no-sound-analysis)` : 'Not found in PATH',
    fix: bins.popost ? null : 'npm install -g popost && popost install'
  });

  // 5. SQLite DB & Raw Vault directory
  let dbOk = false;
  let tableCount = 0;
  try {
    const db = getDb();
    const rows = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all();
    tableCount = rows.length;
    dbOk = tableCount >= 10 && fs.existsSync(DB_PATH);
  } catch (err) {
    dbOk = false;
  }
  checks.push({
    name: 'SQLite 知识库 & Raw Vault 目录',
    ok: dbOk,
    detail: dbOk ? `${DB_PATH} (${tableCount} tables ready, dataDir=${DATA_DIR})` : 'Failed to initialize SQLite schema',
    fix: dbOk ? null : 'Ensure write permissions on COURSE_MENTOR_DATA_DIR'
  });

  // 6. MCP Server stdio handshake
  const mcp = await checkMcpHandshake();
  checks.push({
    name: 'MCP Server 协议握手',
    ok: mcp.ok,
    detail: mcp.ok ? `stdio handshake OK (${mcp.toolCount} tools: ${mcp.tools.join(', ')})` : mcp.detail,
    fix: mcp.ok ? null : 'Run `npm install` and verify `node bin/course-mentor.mjs mcp`'
  });

  // 7. Local Learning App server
  const app = await checkAppHealth();
  checks.push({
    name: '本地学习 App 服务',
    ok: true, // Non-fatal if user hasn't started serve yet, reported cleanly
    warning: !app.running,
    detail: app.running ? `Running at http://${APP_HOST}:${APP_PORT}/ (uptime ok)` : `Not currently running (start with: npm run serve -> http://${APP_HOST}:${APP_PORT}/)`,
    fix: app.running ? null : 'Run `npm run serve` in background'
  });

  const failed = checks.filter(c => !c.ok);
  return {
    ok: failed.length === 0,
    passed: checks.filter(c => c.ok && !c.warning).length,
    warnings: checks.filter(c => c.warning).length,
    failed: failed.length,
    checks
  };
}

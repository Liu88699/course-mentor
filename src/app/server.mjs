import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP_HOST, APP_PORT, DATA_DIR, REPO_ROOT, VAULT_DIR } from '../config.mjs';
import { getDb, getFullState, touchSyncVersion, upsertCourse } from '../db.mjs';
import { runDoctor } from '../doctor.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.join(__dirname, 'public');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.mp4': 'video/mp4'
};

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function readBodyJson(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', chunk => {
      raw += chunk.toString('utf8');
      if (raw.length > 5 * 1024 * 1024) {
        reject(new Error('Body too large'));
      }
    });
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function serveStaticFile(res, baseDir, relPath) {
  const safePath = path.resolve(baseDir, relPath);
  if (!safePath.startsWith(path.resolve(baseDir))) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  if (!fs.existsSync(safePath) || !fs.statSync(safePath).isFile()) {
    res.writeHead(404);
    res.end('Not Found');
    return;
  }
  const ext = path.extname(safePath).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': ext === '.html' || ext === '.js' || ext === '.css' ? 'no-cache' : 'public, max-age=3600'
  });
  fs.createReadStream(safePath).pipe(res);
}

function buildMcpConfigSnippet() {
  return {
    mcpServers: {
      'course-mentor': {
        command: 'node',
        args: [path.join(REPO_ROOT, 'bin', 'course-mentor.mjs'), 'mcp'],
        env: {
          COURSE_MENTOR_DATA_DIR: DATA_DIR,
          COURSE_MENTOR_PORT: String(APP_PORT)
        }
      }
    }
  };
}

export function startAppServer(port = APP_PORT, host = APP_HOST) {
  const db = getDb();
  const sseClients = new Set();
  let lastSeenSync = db.prepare("SELECT value FROM meta_state WHERE key = 'last_mcp_sync'").get()?.value || '';

  // Poll SQLite WAL meta_state every 1.2s so pushes from separate MCP stdio processes live-update the App!
  const pollTimer = setInterval(() => {
    try {
      const row = db.prepare("SELECT value FROM meta_state WHERE key = 'last_mcp_sync'").get();
      const val = row?.value || '';
      if (val && val !== lastSeenSync) {
        lastSeenSync = val;
        const latestAct = db.prepare('SELECT * FROM activity_logs ORDER BY created_at DESC LIMIT 1').get();
        const payload = JSON.stringify({ type: 'sync', lastSync: val, activity: latestAct || null });
        for (const client of sseClients) {
          client.write(`event: sync\ndata: ${payload}\n\n`);
        }
      }
    } catch {
      // ignore transient busy reads
    }
  }, 1200);
  pollTimer.unref();

  const server = http.createServer(async (req, res) => {
    const urlObj = new URL(req.url, `http://${host}:${port}`);
    const pathname = decodeURIComponent(urlObj.pathname);

    try {
      // Health check
      if (pathname === '/api/health' && req.method === 'GET') {
        return sendJson(res, 200, {
          ok: true,
          app: 'course-mentor',
          version: '0.1.0',
          port,
          lastSync: lastSeenSync || null
        });
      }

      // Live SSE stream for MCP real-time updates
      if (pathname === '/api/events' && req.method === 'GET') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive'
        });
        res.write(`event: connected\ndata: ${JSON.stringify({ ok: true, lastSync: lastSeenSync })}\n\n`);
        sseClients.add(res);
        req.on('close', () => sseClients.delete(res));
        return;
      }

      // Full state for SPA
      if (pathname === '/api/state' && req.method === 'GET') {
        const state = getFullState(db);
        return sendJson(res, 200, {
          ok: true,
          appUrl: `http://${host}:${port}/`,
          repoRoot: REPO_ROOT,
          mcpConfig: buildMcpConfigSnippet(),
          ...state
        });
      }

      // Live environment doctor
      if (pathname === '/api/doctor' && req.method === 'GET') {
        const report = await runDoctor();
        return sendJson(res, 200, report);
      }

      // Create / update course directly from UI
      if (pathname === '/api/courses' && req.method === 'POST') {
        const body = await readBodyJson(req);
        if (!body.name || !String(body.name).trim()) {
          return sendJson(res, 400, { ok: false, error: '课程名称不能为空' });
        }
        const course = upsertCourse(db, body);
        return sendJson(res, 200, { ok: true, course });
      }

      // Update knowledge point mastery directly from UI
      const kpMatch = pathname.match(/^\/api\/knowledge\/([^/]+)$/);
      if (kpMatch && req.method === 'PATCH') {
        const id = kpMatch[1];
        const body = await readBodyJson(req);
        const existing = db.prepare('SELECT * FROM knowledge_points WHERE id = ?').get(id);
        if (!existing) return sendJson(res, 404, { ok: false, error: 'Not found' });
        const score = Math.max(0, Math.min(100, Math.round(Number(body.mastery_score ?? existing.mastery_score))));
        const status = body.status || (score >= 80 ? 'mastered' : score >= 45 ? 'learning' : score > 0 ? 'weak' : 'unstarted');
        db.prepare('UPDATE knowledge_points SET mastery_score = ?, status = ?, updated_at = ? WHERE id = ?')
          .run(score, status, new Date().toISOString(), id);
        touchSyncVersion(db, 'mastery_adjusted', existing.course_id, `手动调整掌握度：${existing.title}`, `${score}%`);
        return sendJson(res, 200, { ok: true, id, mastery_score: score, status });
      }

      // Serve Raw Vault keyframes & sheets safely
      if (pathname.startsWith('/vault/')) {
        const rel = pathname.slice('/vault/'.length);
        return serveStaticFile(res, VAULT_DIR, rel);
      }

      // Static frontend assets
      if (pathname === '/' || pathname === '/index.html') {
        return serveStaticFile(res, PUBLIC_DIR, 'index.html');
      }
      const cleanRel = pathname.replace(/^\/+/, '');
      const candidate = path.join(PUBLIC_DIR, cleanRel);
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        return serveStaticFile(res, PUBLIC_DIR, cleanRel);
      }
      return serveStaticFile(res, PUBLIC_DIR, 'index.html');
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: err.message });
    }
  });

  server.listen(port, host, () => {
    console.log(`[CourseMentor] Learning App running at http://${host}:${port}/`);
    console.log(`[CourseMentor] Data directory: ${DATA_DIR}`);
  });

  return server;
}

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const REPO_ROOT = path.resolve(__dirname, '..');
export const DATA_DIR = path.resolve(process.env.COURSE_MENTOR_DATA_DIR || path.join(REPO_ROOT, 'data'));
export const DB_PATH = path.join(DATA_DIR, 'course-mentor.sqlite');
export const VAULT_DIR = path.join(DATA_DIR, 'vault');
export const APP_HOST = process.env.COURSE_MENTOR_HOST || '127.0.0.1';
export const APP_PORT = Number(process.env.COURSE_MENTOR_PORT || 4390);
export const POPOST_PROFILE = process.env.COURSE_MENTOR_POPOST_PROFILE || '';

export function popostProfileArgs() {
  return POPOST_PROFILE ? ['--profile', POPOST_PROFILE] : [];
}

export function ensureDataDirs() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(VAULT_DIR, { recursive: true });
}

export function slugify(input, fallback = 'item') {
  const s = String(input || '')
    .trim()
    .replace(/[\\/:*?"<>|\s]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return s ? s.slice(0, 64) : fallback;
}

export function findExecutable(candidates) {
  const isWin = process.platform === 'win32';
  const lookup = isWin ? 'where.exe' : 'which';
  for (const name of candidates) {
    try {
      const out = execFileSync(lookup, [name], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
        .split(/\r?\n/)
        .map(l => l.trim())
        .filter(Boolean);
      if (out.length > 0 && fs.existsSync(out[0])) return out[0];
    } catch {
      // continue
    }
  }
  return null;
}

export function resolveBinaries() {
  const isWin = process.platform === 'win32';
  return {
    node: process.execPath,
    ffmpeg: process.env.FFMPEG_PATH || findExecutable(isWin ? ['ffmpeg.exe', 'ffmpeg'] : ['ffmpeg']),
    ffprobe: process.env.FFPROBE_PATH || findExecutable(isWin ? ['ffprobe.exe', 'ffprobe'] : ['ffprobe']),
    ytDlp: process.env.YTDLP_PATH || findExecutable(isWin ? ['yt-dlp.exe', 'yt-dlp'] : ['yt-dlp']),
    popost: process.env.POPOST_PATH || findExecutable(isWin ? ['popost.cmd', 'popost'] : ['popost'])
  };
}

export function formatTimestamp(sec) {
  const total = Math.max(0, Math.floor(Number(sec) || 0));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = n => String(n).padStart(2, '0');
  return h > 0 ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

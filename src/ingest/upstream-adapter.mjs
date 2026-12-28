import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { VAULT_DIR, formatTimestamp, popostProfileArgs, resolveBinaries, slugify } from '../config.mjs';
import { saveRawVideoVault, upsertCourse, upsertPlaylist } from '../db.mjs';

const CHUNK_SECONDS = 300; // 5-minute fast proxy chunks so 30-90 min lectures never hit upstream limits

function runExec(bin, args, opts = {}) {
  const isCmd = process.platform === 'win32' && /\.(cmd|bat)$/i.test(bin);
  const env = { ...process.env, PYTHONIOENCODING: 'utf-8', ...(opts.env || {}) };
  try {
    if (isCmd) {
      return execFileSync('cmd.exe', ['/c', bin, ...args], {
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
        env,
        ...opts
      });
    }
    return execFileSync(bin, args, {
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      env,
      ...opts
    });
  } catch (err) {
    const detail = (err.stderr || err.stdout || err.message || '').toString().trim().slice(-600);
    throw new Error(`Command failed (${path.basename(bin)}): ${detail}`);
  }
}

function parseEpisodeFromUrl(urlStr, explicitEpisode) {
  if (explicitEpisode && Number(explicitEpisode) >= 1) return Number(explicitEpisode);
  try {
    const u = new URL(urlStr);
    const p = u.searchParams.get('p');
    if (p && Number(p) >= 1) return Number(p);
  } catch {
    // local path
  }
  return 1;
}

function detectPlatform(urlStr) {
  if (!urlStr) return 'local';
  if (/bilibili\.com|b23\.tv/i.test(urlStr)) return 'bilibili';
  if (/douyin\.com/i.test(urlStr)) return 'douyin';
  if (/youtube\.com|youtu\.be/i.test(urlStr)) return 'youtube';
  return /^https?:\/\//i.test(urlStr) ? 'web' : 'local';
}

function ensureBilibiliEpisodeParam(urlStr, episodeIndex) {
  if (!/bilibili\.com\/video\//i.test(urlStr)) return urlStr;
  try {
    const u = new URL(urlStr);
    // Strip noisy tracking params (spm_id_from, vd_source, etc.) and keep canonical episode param
    const clean = new URL(`${u.origin}${u.pathname}`);
    if (episodeIndex && Number(episodeIndex) > 1) {
      clean.searchParams.set('p', String(episodeIndex));
    } else {
      clean.searchParams.set('p', '1');
    }
    return clean.toString();
  } catch {
    return urlStr;
  }
}

export function probePlaylistInfo(urlStr) {
  const bins = resolveBinaries();
  if (!bins.ytDlp) throw new Error('yt-dlp is not installed. Run `npm run doctor` for install instructions.');
  let probeUrl = urlStr;
  if (/bilibili\.com\/video\//i.test(urlStr)) {
    try {
      const u = new URL(urlStr);
      // Strip ?p=N and tracking params so --flat-playlist returns the full multi-P episode count
      probeUrl = `${u.origin}${u.pathname}`;
    } catch {
      // keep original
    }
  }
  const raw = runExec(bins.ytDlp, ['--flat-playlist', '-J', probeUrl], { stdio: ['ignore', 'pipe', 'pipe'] });
  const data = JSON.parse(raw.replace(/^\uFEFF/, ''));
  return {
    id: data.id || '',
    title: data.title || '',
    uploader: data.uploader || data.channel || '',
    totalEpisodes: Array.isArray(data.entries) ? data.entries.length : 1
  };
}

function fetchSingleEpisodeMeta(ytDlp, urlStr, episodeIndex) {
  const targetUrl = ensureBilibiliEpisodeParam(urlStr, episodeIndex);
  const raw = runExec(ytDlp, ['--no-playlist', '-J', targetUrl], { stdio: ['ignore', 'pipe', 'pipe'] });
  return JSON.parse(raw.replace(/^\uFEFF/, ''));
}

/**
 * Parse ONLY Popost's official human-facing markdown outputs (timeline.md + shots/NN.md):
 * - Verbatim speech beats (`timeline.md` ## Beats) in exact seconds
 * - Shot cuts (`timeline.md` ## Shots)
 * - Major slide/board transition timestamps (`shots/NN.md` ## Motion events)
 * ZERO AI rewriting, ZERO fabrication!
 */
/**
 * Strip stray offline ASR control tokens (e.g. "language Chinese asr text") while keeping teacher speech verbatim.
 */
function cleanAsrNoise(text) {
  return String(text || '')
    .replace(/\blanguage\s+\w+\s+asr\s+text\b/gi, '')
    .replace(/\basr\s+text\b/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function parsePopostDescribeChunk(describeDir, offsetSec) {
  const shots = [];
  const slideEvents = [];
  const rawBeats = [];

  const timelinePath = path.join(describeDir, 'timeline.md');
  if (fs.existsSync(timelinePath)) {
    const lines = fs.readFileSync(timelinePath, 'utf8').split(/\r?\n/);
    let section = '';
    for (const line of lines) {
      if (line.startsWith('## ')) {
        section = line.slice(3).trim().toLowerCase();
        continue;
      }
      if (section === 'beats') {
        // Format: `0 0.97-2.27 spoken only "好同学们大家好"`
        const m = line.match(/^\d+\s+(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)\s+.*?"([^"]+)"/);
        const cleaned = m ? cleanAsrNoise(m[3]) : '';
        if (m && cleaned) {
          rawBeats.push({
            start_sec: +(offsetSec + parseFloat(m[1])).toFixed(2),
            end_sec: +(offsetSec + parseFloat(m[2])).toFixed(2),
            text: cleaned
          });
        }
      } else if (section === 'shots') {
        // Format: `#01 0.00-60.00 @0-1800 | ...`
        const m = line.match(/^#(\d+)\s+(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)/);
        if (m) {
          shots.push({
            start_sec: +(offsetSec + parseFloat(m[2])).toFixed(2),
            end_sec: +(offsetSec + parseFloat(m[3])).toFixed(2)
          });
        }
      }
    }
  }

  // Also read high-confidence slide/board appear timestamps from shots/NN.md
  const shotsDir = path.join(describeDir, 'shots');
  if (fs.existsSync(shotsDir)) {
    const mdFiles = fs.readdirSync(shotsDir).filter(f => /^\d+\.md$/.test(f)).sort();
    for (const mf of mdFiles) {
      const text = fs.readFileSync(path.join(shotsDir, mf), 'utf8');
      const lines = text.split(/\r?\n/);
      let inMotion = false;
      for (const line of lines) {
        if (line.startsWith('## Motion events')) { inMotion = true; continue; }
        if (line.startsWith('## ')) { inMotion = false; continue; }
        if (inMotion) {
          // Format: `- @878-879 (29.27s) top ... appear ... [measured 0.95]`
          const m = line.match(/\((\d+(?:\.\d+)?)s\).*?(appear|change).*?\[measured\s+(\d+(?:\.\d+)?)\]/);
          if (m && parseFloat(m[3]) >= 0.85) {
            slideEvents.push(+(offsetSec + parseFloat(m[1]) + 1.5).toFixed(2));
          }
        }
      }
    }
  }

  return { shots, slideEvents, rawBeats };
}

/**
 * Group verbatim ASR beats cleanly into readable ~12-18s verbatim segments
 * WITHOUT altering a single recognized character.
 */
function groupVerbatimBeats(rawBeats) {
  if (rawBeats.length === 0) return [];
  const grouped = [];
  let cur = null;
  let seq = 1;
  for (const b of rawBeats) {
    if (!cur) {
      cur = { seq: seq++, start_sec: b.start_sec, end_sec: b.end_sec, parts: [b.text] };
      continue;
    }
    const gap = b.start_sec - cur.end_sec;
    const dur = b.end_sec - cur.start_sec;
    if (gap > 2.2 || dur >= 16 || cur.parts.join(' ').length >= 85) {
      grouped.push({ seq: cur.seq, start_sec: cur.start_sec, end_sec: cur.end_sec, text: cur.parts.join('，') });
      cur = { seq: seq++, start_sec: b.start_sec, end_sec: b.end_sec, parts: [b.text] };
    } else {
      cur.end_sec = b.end_sec;
      cur.parts.push(b.text);
    }
  }
  if (cur) {
    grouped.push({ seq: cur.seq, start_sec: cur.start_sec, end_sec: cur.end_sec, text: cur.parts.join('，') });
  }
  return grouped;
}

/**
 * Extract crisp full-resolution (1280px wide) PPT/blackboard keyframes directly from source.mp4
 * guided by Popost shot boundaries, high-confidence slide-change events, and uniform lecture coverage.
 */
function extractReadableKeyframes(ffmpeg, videoPath, shots, slideEvents, durationSec, outKfDir, maxKeyframes = 24) {
  fs.mkdirSync(outKfDir, { recursive: true });
  const candidates = [];

  // 1. Add shot midpoints
  for (const sh of shots) {
    const span = Math.max(0, sh.end_sec - sh.start_sec);
    if (span >= 3) {
      candidates.push({ ts: +(sh.start_sec + Math.min(span * 0.55, 25)).toFixed(2), start: sh.start_sec, end: sh.end_sec, kind: 'popost-shot' });
    }
  }

  // 2. Add major slide appearance moments detected by Popost
  const dedupSlides = [];
  for (const t of slideEvents.sort((a, b) => a - b)) {
    if (t > 2 && t < durationSec - 2 && (!dedupSlides.length || t - dedupSlides[dedupSlides.length - 1] >= 25)) {
      dedupSlides.push(t);
      candidates.push({ ts: t, start: Math.max(0, t - 2), end: Math.min(durationSec, t + 45), kind: 'popost-slide-change' });
    }
  }

  // 3. Ensure full-lecture coverage (fill any gap > durationSec / maxKeyframes * 1.4)
  const targetCount = Math.min(maxKeyframes, Math.max(8, Math.round(durationSec / 75)));
  const minGap = Math.max(18, durationSec / (targetCount + 2));

  candidates.sort((a, b) => a.ts - b.ts);
  const merged = [];
  for (const c of candidates) {
    if (!merged.length || c.ts - merged[merged.length - 1].ts >= minGap) {
      merged.push(c);
    }
  }

  // Fill large uncovered spans so long single-whiteboard derivations are well captured
  const filled = [];
  const stepFill = durationSec / targetCount;
  let prev = 0;
  for (const m of merged) {
    while (m.ts - prev > stepFill * 1.65) {
      prev += stepFill;
      filled.push({ ts: +prev.toFixed(2), start: +(prev - stepFill * 0.5).toFixed(2), end: +(prev + stepFill * 0.5).toFixed(2), kind: 'board-checkpoint' });
    }
    filled.push(m);
    prev = m.ts;
  }
  while (durationSec - prev > stepFill * 1.35) {
    prev += stepFill;
    if (prev < durationSec - 2) {
      filled.push({ ts: +prev.toFixed(2), start: +(prev - stepFill * 0.5).toFixed(2), end: Math.min(durationSec, +(prev + stepFill * 0.5).toFixed(2)), kind: 'board-checkpoint' });
    }
  }

  let selected = filled;
  if (selected.length > maxKeyframes) {
    const out = [];
    const stride = selected.length / maxKeyframes;
    for (let i = 0; i < maxKeyframes; i++) {
      out.push(selected[Math.min(selected.length - 1, Math.floor(i * stride))]);
    }
    selected = out;
  }

  // Ensure start & end span boundaries are tidy
  const saved = [];
  selected.forEach((item, idx) => {
    const nn = String(idx + 1).padStart(3, '0');
    const outAbs = path.join(outKfDir, `kf-${nn}.jpg`);
    const ts = Math.max(1, Math.min(Math.max(1, durationSec - 1), item.ts));
    const nextTs = selected[idx + 1] ? selected[idx + 1].ts : durationSec;
    const prevTs = idx === 0 ? 0 : selected[idx - 1].ts;

    runExec(ffmpeg, [
      '-y', '-v', 'error',
      '-ss', ts.toFixed(2),
      '-i', videoPath,
      '-frames:v', '1',
      '-vf', 'scale=1280:-2:flags=lanczos',
      '-q:v', '3',
      outAbs
    ], { stdio: ['ignore', 'pipe', 'pipe'] });

    if (fs.existsSync(outAbs)) {
      saved.push({
        shot_index: idx + 1,
        timestamp_sec: ts,
        start_sec: +(idx === 0 ? 0 : prevTs).toFixed(2),
        end_sec: +nextTs.toFixed(2),
        abs_path: outAbs,
        sheet_abs: '',
        source_kind: item.kind
      });
    }
  });

  return saved;
}

/**
 * Constrained End-to-End Video Ingestion into Layer A (Raw Vault)
 * Strictly preserves ONLY original video keyframes + verbatim speech transcript.
 */
export async function ingestCourseVideo(db, options) {
  const bins = resolveBinaries();
  if (!bins.ffmpeg || !bins.ffprobe) {
    throw new Error('FFmpeg/FFprobe missing. Run `npm run doctor` first.');
  }

  const sourceUrl = options.url || options.file;
  if (!sourceUrl) throw new Error('Must provide either `url` or local `file` path.');

  const platform = detectPlatform(sourceUrl);
  const episodeIndex = parseEpisodeFromUrl(sourceUrl, options.episode);

  let videoTitle = options.title || '';
  let playlistTitle = options.playlist || '';
  let instructor = options.instructor || '';
  let totalEpisodes = 1;
  let videoExternalId = '';
  let durationSec = 0;
  let localVideoPath = '';

  if (platform === 'local') {
    if (!fs.existsSync(sourceUrl)) throw new Error(`Local video file not found: ${sourceUrl}`);
    localVideoPath = path.resolve(sourceUrl);
    videoTitle = videoTitle || path.basename(localVideoPath, path.extname(localVideoPath));
    videoExternalId = slugify(videoTitle, 'local-video') + '-' + crypto.createHash('md5').update(localVideoPath).digest('hex').slice(0, 6);
  } else {
    if (!bins.ytDlp) throw new Error('yt-dlp missing. Run `npm run doctor` for install instructions.');
    try {
      const plInfo = probePlaylistInfo(sourceUrl);
      if (plInfo.title && !playlistTitle) playlistTitle = plInfo.title;
      if (plInfo.uploader && !instructor) instructor = plInfo.uploader;
      totalEpisodes = plInfo.totalEpisodes || 1;
    } catch {
      // single video
    }

    const epMeta = fetchSingleEpisodeMeta(bins.ytDlp, sourceUrl, episodeIndex);
    videoTitle = videoTitle || epMeta.title || `Episode ${episodeIndex}`;
    instructor = instructor || epMeta.uploader || epMeta.channel || '';
    durationSec = Number(epMeta.duration || 0);
    videoExternalId = slugify(epMeta.id || crypto.createHash('md5').update(sourceUrl).digest('hex').slice(0, 10));
    if (!playlistTitle) playlistTitle = epMeta.playlist_title || videoTitle;
  }

  const courseName = options.course || inferCourseName(playlistTitle || videoTitle);
  const existingCourse = db.prepare('SELECT id FROM courses WHERE name = ?').get(courseName);
  const course = upsertCourse(db, existingCourse ? {
    name: courseName,
    category: options.category,
    icon: options.icon,
    color: options.color,
    exam_date: options.exam_date
  } : {
    name: courseName,
    category: options.category || '公共数学',
    icon: options.icon || inferCourseIcon(courseName),
    color: options.color || '#2563EB',
    exam_date: options.exam_date || ''
  });

  const playlist = upsertPlaylist(db, {
    course_id: course.id,
    title: playlistTitle || courseName,
    instructor,
    source_url: sourceUrl,
    platform,
    total_episodes: totalEpisodes
  });

  const videoId = `vid_${slugify(videoExternalId, 'lecture')}`;
  const courseSlug = slugify(course.id, 'course');
  const videoVaultDir = path.join(VAULT_DIR, courseSlug, videoId);
  fs.mkdirSync(videoVaultDir, { recursive: true });

  // 2. Download video via yt-dlp preferring fast H.264 (reuses existing source.mp4!)
  if (platform !== 'local') {
    const dlPath = path.join(videoVaultDir, 'source.mp4');
    if (!fs.existsSync(dlPath) || options.forceDownload) {
      const targetUrl = ensureBilibiliEpisodeParam(sourceUrl, episodeIndex);
      runExec(bins.ytDlp, [
        '--no-playlist',
        '-f', 'bestvideo[height<=720][vcodec^=avc]+bestaudio[ext=m4a]/bestvideo[height<=720][ext=mp4]+bestaudio[ext=m4a]/best[height<=720]/best',
        '--merge-output-format', 'mp4',
        '-o', dlPath,
        targetUrl
      ], { stdio: ['ignore', 'pipe', 'pipe'] });
    }
    localVideoPath = dlPath;
  }

  // Probe exact duration
  const durStr = runExec(bins.ffprobe, [
    '-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', localVideoPath
  ], { stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  durationSec = parseFloat(durStr) || durationSec;

  const effectiveDuration = (options.maxSeconds && Number(options.maxSeconds) > 0)
    ? Math.min(durationSec, Number(options.maxSeconds))
    : durationSec;

  // 3. Strictly Constrained Upstream Call: Chunked Popost local `video describe --no-sound-analysis` (0 credits!)
  const describeRoot = path.join(videoVaultDir, 'popost-raw');
  const tmpProxyDir = path.join(videoVaultDir, '_proxy-chunks');
  let engineUsed = 'ffmpeg-only';
  const allShots = [];
  const allSlideEvents = [];
  const allRawBeats = [];

  if (bins.popost && !options.skipPopost) {
    fs.mkdirSync(describeRoot, { recursive: true });
    fs.mkdirSync(tmpProxyDir, { recursive: true });

    const chunkCount = Math.max(1, Math.ceil(effectiveDuration / CHUNK_SECONDS));
    for (let c = 0; c < chunkCount; c++) {
      const startOffset = c * CHUNK_SECONDS;
      const chunkLen = Math.min(CHUNK_SECONDS, effectiveDuration - startOffset);
      if (chunkLen < 1) continue;

      const chunkTag = `chunk-${String(c + 1).padStart(2, '0')}`;
      const proxyPath = path.join(tmpProxyDir, `${chunkTag}.mp4`);
      const chunkDescDir = path.join(describeRoot, chunkTag);

      // Build lightweight 5fps 640p H.264 proxy for ultra-fast Popost measure + full-quality audio for local ASR!
      runExec(bins.ffmpeg, [
        '-y', '-v', 'error',
        '-ss', startOffset.toFixed(2),
        '-t', chunkLen.toFixed(2),
        '-i', localVideoPath,
        '-r', '5',
        '-vf', 'scale=640:-2',
        '-c:v', 'libx264',
        '-preset', 'ultrafast',
        '-crf', '28',
        '-c:a', 'aac',
        '-b:a', '64k',
        '-ac', '1',
        proxyPath
      ], { stdio: ['ignore', 'pipe', 'pipe'] });

      fs.mkdirSync(chunkDescDir, { recursive: true });
      // HARD WHITELIST: ONLY `video describe --no-sound-analysis` on local proxy chunk (0 credits!)
      runExec(bins.popost, [
        ...popostProfileArgs(),
        'video', 'describe',
        proxyPath,
        '--out', chunkDescDir,
        '--name', `${videoId}_${chunkTag}`,
        '--language', options.language || 'zh',
        '--no-sound-analysis'
      ], { stdio: ['ignore', 'pipe', 'pipe'] });

      const parsed = parsePopostDescribeChunk(chunkDescDir, startOffset);
      allShots.push(...parsed.shots);
      allSlideEvents.push(...parsed.slideEvents);
      allRawBeats.push(...parsed.rawBeats);
    }

    // Clean temporary proxy video chunks to keep Raw Vault compact
    try { fs.rmSync(tmpProxyDir, { recursive: true, force: true }); } catch {}
    engineUsed = `yt-dlp+popost-describe(local-asr,${chunkCount}chunks)`;
  }

  const transcripts = groupVerbatimBeats(allRawBeats);

  // 4. Extract crisp 1280px full-resolution board/PPT keyframes directly from original source.mp4
  const kfDir = path.join(videoVaultDir, 'keyframes');
  const extractedKfs = extractReadableKeyframes(
    bins.ffmpeg,
    localVideoPath,
    allShots,
    allSlideEvents,
    effectiveDuration,
    kfDir,
    options.maxKeyframes || 24
  );

  const toRelVault = (absPath) => {
    if (!absPath) return '';
    return '/vault/' + path.relative(VAULT_DIR, absPath).replace(/\\/g, '/');
  };

  const keyframesForDb = extractedKfs.map(k => ({
    shot_index: k.shot_index,
    timestamp_sec: k.timestamp_sec,
    start_sec: k.start_sec,
    end_sec: k.end_sec,
    image_path: toRelVault(k.abs_path),
    sheet_path: '',
    source_kind: k.source_kind
  }));

  // 5. Write pure human-readable Raw Vault artifacts (ZERO AI rewriting!)
  const rawTranscriptTxt = transcripts.length > 0
    ? transcripts.map(t => `[${formatTimestamp(t.start_sec)} - ${formatTimestamp(t.end_sec)}] ${t.text}`).join('\n')
    : '(未检测到语音逐字稿)';
  fs.writeFileSync(path.join(videoVaultDir, 'raw-transcript.txt'), rawTranscriptTxt + '\n', 'utf8');

  const rawManifest = {
    schema: 'course-mentor-raw-vault-v1',
    purityPolicy: 'STRICT_ORIGINAL_ONLY — Contains strictly unmodified keyframes and verbatim ASR transcript from source video.',
    course: { id: course.id, name: course.name },
    playlist: { id: playlist.id, title: playlist.title, instructor },
    video: {
      id: videoId,
      episode_index: episodeIndex,
      chapter: options.chapter || inferChapterLabel(videoTitle, episodeIndex),
      title: videoTitle,
      source_url: sourceUrl,
      platform,
      duration_sec: +effectiveDuration.toFixed(2),
      full_duration_sec: +durationSec.toFixed(2),
      engine: engineUsed
    },
    keyframes: keyframesForDb,
    transcriptSegments: transcripts.length
  };
  fs.writeFileSync(path.join(videoVaultDir, 'raw-manifest.json'), JSON.stringify(rawManifest, null, 2) + '\n', 'utf8');

  // 6. Save strictly into Layer A SQLite tables
  const savedVideo = saveRawVideoVault(db, {
    video: {
      id: videoId,
      course_id: course.id,
      playlist_id: playlist.id,
      episode_index: episodeIndex,
      chapter: options.chapter || inferChapterLabel(videoTitle, episodeIndex),
      title: videoTitle,
      instructor,
      source_url: sourceUrl,
      platform,
      duration_sec: +effectiveDuration.toFixed(2),
      engine: engineUsed,
      raw_dir: toRelVault(videoVaultDir),
      status: 'ready'
    },
    keyframes: keyframesForDb,
    transcripts
  });

  return {
    ok: true,
    course,
    playlist,
    video: savedVideo,
    stats: {
      durationSec: +effectiveDuration.toFixed(2),
      fullDurationSec: +durationSec.toFixed(2),
      keyframes: keyframesForDb.length,
      rawBeats: allRawBeats.length,
      transcriptSegments: transcripts.length,
      transcriptChars: transcripts.reduce((a, b) => a + b.text.length, 0),
      engine: engineUsed
    },
    vaultDir: videoVaultDir
  };
}

function inferCourseName(title) {
  const m = String(title || '').match(/《([^》]+)》/);
  if (m) return m[1].trim();
  if (/高数|高等数学|微积分/.test(title)) return '高等数学(上)';
  if (/线代|线性代数/.test(title)) return '线性代数';
  if (/概率|数理统计/.test(title)) return '概率论与数理统计';
  if (/数据结构/.test(title)) return '数据结构';
  if (/大物|大学物理/.test(title)) return '大学物理';
  return (title || '未分类课程').slice(0, 24);
}

function inferCourseIcon(name) {
  if (/数学|微积分|线代|概率/.test(name)) return '📐';
  if (/数据|算法|计算机|网络|系统|程序/.test(name)) return '💻';
  if (/物理|力学|电磁/.test(name)) return '⚛️';
  if (/化学|材料/.test(name)) return '🧪';
  if (/英语|外语/.test(name)) return '🌐';
  if (/马原|毛概|史纲|思修/.test(name)) return '📚';
  return '📘';
}

function inferChapterLabel(title, ep) {
  const m = String(title || '').match(/(第[一二三四五六七八九十\d]+[章讲节]|\d+\.\d+[^\s|｜]*)/);
  if (m) return m[1].trim();
  return `第 ${ep} 讲`;
}

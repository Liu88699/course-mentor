import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { DB_PATH, ensureDataDirs } from './config.mjs';

let cachedDb = null;

function nowIso() {
  return new Date().toISOString();
}

export function makeId(prefix = 'id') {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

export function getDb() {
  if (cachedDb) return cachedDb;
  ensureDataDirs();
  const db = new DatabaseSync(DB_PATH);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  initSchema(db);
  cachedDb = db;
  return db;
}

export function initSchema(db) {
  db.exec(`
    -- ========================================================================
    -- LAYER A: Pure Course Organization & Unpolluted Original Raw Vault
    -- ========================================================================
    CREATE TABLE IF NOT EXISTS courses (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      code TEXT DEFAULT '',
      category TEXT DEFAULT '专业必修',
      color TEXT DEFAULT '#2563EB',
      icon TEXT DEFAULT '📘',
      exam_date TEXT DEFAULT '',
      description TEXT DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS playlists (
      id TEXT PRIMARY KEY,
      course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      instructor TEXT DEFAULT '',
      source_url TEXT DEFAULT '',
      platform TEXT DEFAULT 'bilibili',
      total_episodes INTEGER DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS videos (
      id TEXT PRIMARY KEY,
      course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
      playlist_id TEXT REFERENCES playlists(id) ON DELETE SET NULL,
      episode_index INTEGER DEFAULT 1,
      chapter TEXT DEFAULT '未分章',
      title TEXT NOT NULL,
      instructor TEXT DEFAULT '',
      source_url TEXT DEFAULT '',
      platform TEXT DEFAULT 'bilibili',
      duration_sec REAL DEFAULT 0,
      engine TEXT DEFAULT 'yt-dlp+popost-describe',
      raw_dir TEXT DEFAULT '',
      status TEXT DEFAULT 'ready',
      ingested_at TEXT NOT NULL
    );

    -- Strictly original keyframes extracted from the video (PPT / blackboard / shots)
    CREATE TABLE IF NOT EXISTS raw_keyframes (
      id TEXT PRIMARY KEY,
      video_id TEXT NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
      shot_index INTEGER NOT NULL,
      timestamp_sec REAL NOT NULL,
      start_sec REAL DEFAULT 0,
      end_sec REAL DEFAULT 0,
      image_path TEXT NOT NULL,
      sheet_path TEXT DEFAULT '',
      source_kind TEXT DEFAULT 'popost-shot',
      created_at TEXT NOT NULL
    );

    -- Strictly verbatim speech-to-text segments from the video (zero AI rewriting)
    CREATE TABLE IF NOT EXISTS raw_transcripts (
      id TEXT PRIMARY KEY,
      video_id TEXT NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
      seq INTEGER NOT NULL,
      start_sec REAL NOT NULL,
      end_sec REAL NOT NULL,
      text TEXT NOT NULL
    );

    -- ========================================================================
    -- LAYER B: AI-Derived Teaching Layer (Pushed via MCP, Cited to Layer A)
    -- ========================================================================
    CREATE TABLE IF NOT EXISTS video_summaries (
      video_id TEXT PRIMARY KEY REFERENCES videos(id) ON DELETE CASCADE,
      course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
      overview_md TEXT NOT NULL,
      exam_focus_json TEXT DEFAULT '[]',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS lecture_notes (
      id TEXT PRIMARY KEY,
      course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
      video_id TEXT NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
      seq INTEGER NOT NULL,
      start_sec REAL DEFAULT 0,
      end_sec REAL DEFAULT 0,
      topic TEXT NOT NULL,
      content_md TEXT NOT NULL,
      image_path TEXT DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS courseware_pages (
      id TEXT PRIMARY KEY,
      course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
      video_id TEXT REFERENCES videos(id) ON DELETE CASCADE,
      page_index INTEGER NOT NULL,
      section_title TEXT NOT NULL,
      summary_md TEXT NOT NULL,
      key_formulas_json TEXT DEFAULT '[]',
      keyframe_id TEXT DEFAULT '',
      image_path TEXT DEFAULT '',
      start_sec REAL DEFAULT 0,
      end_sec REAL DEFAULT 0,
      is_extension INTEGER DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS knowledge_points (
      id TEXT PRIMARY KEY,
      course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
      video_id TEXT REFERENCES videos(id) ON DELETE SET NULL,
      chapter TEXT NOT NULL,
      title TEXT NOT NULL,
      summary TEXT DEFAULT '',
      exam_weight TEXT DEFAULT 'high_freq', -- must_exam | high_freq | basic
      teacher_quote TEXT DEFAULT '',
      source_timestamp_sec REAL DEFAULT 0,
      mastery_score INTEGER DEFAULT 0,       -- 0..100
      status TEXT DEFAULT 'unstarted',       -- unstarted | weak | learning | mastered
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS quizzes (
      id TEXT PRIMARY KEY,
      course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
      video_id TEXT REFERENCES videos(id) ON DELETE SET NULL,
      knowledge_point_id TEXT REFERENCES knowledge_points(id) ON DELETE SET NULL,
      chapter TEXT DEFAULT '综合',
      difficulty TEXT DEFAULT 'medium',      -- basic | medium | exam
      question_type TEXT DEFAULT 'calculation', -- choice | calculation | proof | short_answer
      prompt_md TEXT NOT NULL,
      options_json TEXT DEFAULT '[]',
      hint_md TEXT DEFAULT '',
      reference_solution_md TEXT NOT NULL,
      source_timestamp_sec REAL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS quiz_attempts (
      id TEXT PRIMARY KEY,
      quiz_id TEXT NOT NULL REFERENCES quizzes(id) ON DELETE CASCADE,
      course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
      student_answer TEXT NOT NULL,
      score REAL NOT NULL,
      max_score REAL DEFAULT 10,
      feedback_md TEXT NOT NULL,
      mistake_tags_json TEXT DEFAULT '[]',
      is_wrong INTEGER DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS study_reports (
      id TEXT PRIMARY KEY,
      course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      period_label TEXT DEFAULT '',
      overall_mastery INTEGER DEFAULT 0,
      summary_md TEXT NOT NULL,
      chapter_breakdown_json TEXT DEFAULT '[]',
      strengths_json TEXT DEFAULT '[]',
      weaknesses_json TEXT DEFAULT '[]',
      next_steps_json TEXT DEFAULT '[]',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS activity_logs (
      id TEXT PRIMARY KEY,
      course_id TEXT DEFAULT '',
      event_type TEXT NOT NULL,
      title TEXT NOT NULL,
      detail TEXT DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS meta_state (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_videos_course ON videos(course_id);
    CREATE INDEX IF NOT EXISTS idx_kf_video ON raw_keyframes(video_id, shot_index);
    CREATE INDEX IF NOT EXISTS idx_tr_video ON raw_transcripts(video_id, seq);
    CREATE INDEX IF NOT EXISTS idx_cw_course_video ON courseware_pages(course_id, video_id, page_index);
    CREATE INDEX IF NOT EXISTS idx_ln_video ON lecture_notes(video_id, seq);
    CREATE INDEX IF NOT EXISTS idx_kp_course ON knowledge_points(course_id, chapter);
    CREATE INDEX IF NOT EXISTS idx_quiz_course ON quizzes(course_id, chapter);
    CREATE INDEX IF NOT EXISTS idx_attempt_quiz ON quiz_attempts(quiz_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_report_course ON study_reports(course_id, created_at);
  `);
}

export function touchSyncVersion(db, eventType, courseId = '', title = '', detail = '') {
  const ts = nowIso();
  db.prepare(`
    INSERT INTO meta_state (key, value, updated_at) VALUES ('last_mcp_sync', ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
  `).run(ts, ts);
  if (title) {
    db.prepare(`
      INSERT INTO activity_logs (id, course_id, event_type, title, detail, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(makeId('act'), courseId || '', eventType, title, detail, ts);
  }
  return ts;
}

export function upsertCourse(db, input) {
  const ts = nowIso();
  const nonEmpty = (v, fallback) => (v !== undefined && v !== null && String(v).trim() !== '' ? v : fallback);
  const existing = db.prepare('SELECT * FROM courses WHERE id = ? OR name = ?').get(input.id || '', input.name);
  if (existing) {
    db.prepare(`
      UPDATE courses
      SET name = ?, code = ?, category = ?, color = ?, icon = ?, exam_date = ?, description = ?, updated_at = ?
      WHERE id = ?
    `).run(
      nonEmpty(input.name, existing.name),
      nonEmpty(input.code, existing.code),
      nonEmpty(input.category, existing.category),
      nonEmpty(input.color, existing.color),
      nonEmpty(input.icon, existing.icon),
      nonEmpty(input.exam_date, existing.exam_date),
      nonEmpty(input.description, existing.description),
      ts,
      existing.id
    );
    touchSyncVersion(db, 'course_updated', existing.id, `更新课程：${nonEmpty(input.name, existing.name)}`, input.exam_date ? `考试日期：${input.exam_date}` : '');
    return db.prepare('SELECT * FROM courses WHERE id = ?').get(existing.id);
  }
  const id = input.id || makeId('crs');
  db.prepare(`
    INSERT INTO courses (id, name, code, category, color, icon, exam_date, description, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    input.name,
    input.code || '',
    input.category || '专业必修',
    input.color || '#2563EB',
    input.icon || '📘',
    input.exam_date || '',
    input.description || '',
    ts,
    ts
  );
  touchSyncVersion(db, 'course_created', id, `创建课程空间：${input.name}`, input.category || '');
  return db.prepare('SELECT * FROM courses WHERE id = ?').get(id);
}

export function upsertPlaylist(db, input) {
  const existing = db.prepare('SELECT * FROM playlists WHERE course_id = ? AND title = ?').get(input.course_id, input.title);
  if (existing) {
    const nextTotal = Math.max(Number(existing.total_episodes) || 1, Number(input.total_episodes) || 1);
    const nextInstructor = input.instructor || existing.instructor;
    if (nextTotal !== existing.total_episodes || nextInstructor !== existing.instructor) {
      db.prepare('UPDATE playlists SET total_episodes = ?, instructor = ? WHERE id = ?').run(
        nextTotal,
        nextInstructor,
        existing.id
      );
    }
    return db.prepare('SELECT * FROM playlists WHERE id = ?').get(existing.id);
  }
  const id = input.id || makeId('pl');
  db.prepare(`
    INSERT INTO playlists (id, course_id, title, instructor, source_url, platform, total_episodes, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    input.course_id,
    input.title,
    input.instructor || '',
    input.source_url || '',
    input.platform || 'bilibili',
    input.total_episodes || 1,
    nowIso()
  );
  return db.prepare('SELECT * FROM playlists WHERE id = ?').get(id);
}

export function saveRawVideoVault(db, { video, keyframes, transcripts }) {
  const ts = nowIso();
  const existing = db.prepare('SELECT * FROM videos WHERE id = ?').get(video.id);
  if (existing) {
    db.prepare(`
      UPDATE videos SET course_id=?, playlist_id=?, episode_index=?, chapter=?, title=?, instructor=?, source_url=?, platform=?, duration_sec=?, engine=?, raw_dir=?, status=?, ingested_at=?
      WHERE id=?
    `).run(
      video.course_id, video.playlist_id || null, video.episode_index || 1, video.chapter || '未分章',
      video.title, video.instructor || '', video.source_url || '', video.platform || 'bilibili',
      video.duration_sec || 0, video.engine || 'yt-dlp+popost-describe', video.raw_dir || '',
      video.status || 'ready', ts, video.id
    );
    db.prepare('DELETE FROM raw_keyframes WHERE video_id = ?').run(video.id);
    db.prepare('DELETE FROM raw_transcripts WHERE video_id = ?').run(video.id);
  } else {
    db.prepare(`
      INSERT INTO videos (id, course_id, playlist_id, episode_index, chapter, title, instructor, source_url, platform, duration_sec, engine, raw_dir, status, ingested_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      video.id, video.course_id, video.playlist_id || null, video.episode_index || 1, video.chapter || '未分章',
      video.title, video.instructor || '', video.source_url || '', video.platform || 'bilibili',
      video.duration_sec || 0, video.engine || 'yt-dlp+popost-describe', video.raw_dir || '',
      video.status || 'ready', ts
    );
  }

  const insKf = db.prepare(`
    INSERT INTO raw_keyframes (id, video_id, shot_index, timestamp_sec, start_sec, end_sec, image_path, sheet_path, source_kind, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const kf of keyframes) {
    insKf.run(
      kf.id || makeId('kf'),
      video.id,
      kf.shot_index,
      kf.timestamp_sec,
      kf.start_sec ?? kf.timestamp_sec,
      kf.end_sec ?? kf.timestamp_sec,
      kf.image_path,
      kf.sheet_path || '',
      kf.source_kind || 'popost-shot',
      ts
    );
  }

  const insTr = db.prepare(`
    INSERT INTO raw_transcripts (id, video_id, seq, start_sec, end_sec, text)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  for (const seg of transcripts) {
    insTr.run(makeId('tr'), video.id, seg.seq, seg.start_sec, seg.end_sec, seg.text);
  }

  touchSyncVersion(
    db,
    'video_ingested',
    video.course_id,
    `已保存老师原版笔记：${video.title}`,
    `整理了 ${keyframes.length} 张老师板书截图 + ${transcripts.length} 段讲课原话（原版内容，未改写）`
  );
  return db.prepare('SELECT * FROM videos WHERE id = ?').get(video.id);
}

export function replaceCourseware(db, { course_id, video_id, overview_md, exam_focus, pages, lecture_notes }) {
  const ts = nowIso();
  if (video_id && overview_md) {
    db.prepare(`
      INSERT INTO video_summaries (video_id, course_id, overview_md, exam_focus_json, updated_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(video_id) DO UPDATE SET overview_md = excluded.overview_md, exam_focus_json = excluded.exam_focus_json, updated_at = excluded.updated_at
    `).run(video_id, course_id, overview_md, JSON.stringify(exam_focus || []), ts);
  }
  if (video_id && Array.isArray(lecture_notes) && lecture_notes.length > 0) {
    db.prepare('DELETE FROM lecture_notes WHERE video_id = ?').run(video_id);
    const insLn = db.prepare(`
      INSERT INTO lecture_notes (id, course_id, video_id, seq, start_sec, end_sec, topic, content_md, image_path, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    lecture_notes.forEach((n, idx) => {
      insLn.run(
        n.id || makeId('ln'),
        course_id,
        video_id,
        n.seq ?? (idx + 1),
        n.start_sec ?? 0,
        n.end_sec ?? 0,
        n.topic,
        n.content_md,
        n.image_path || '',
        ts
      );
    });
  }
  if (video_id && Array.isArray(pages) && pages.length > 0) {
    db.prepare('DELETE FROM courseware_pages WHERE course_id = ? AND video_id = ?').run(course_id, video_id);
  }
  const ins = db.prepare(`
    INSERT INTO courseware_pages (id, course_id, video_id, page_index, section_title, summary_md, key_formulas_json, keyframe_id, image_path, start_sec, end_sec, is_extension, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const inserted = [];
  (pages || []).forEach((p, idx) => {
    const id = p.id || makeId('cw');
    ins.run(
      id,
      course_id,
      video_id || null,
      p.page_index ?? (idx + 1),
      p.section_title,
      p.summary_md,
      JSON.stringify(p.key_formulas || []),
      p.keyframe_id || '',
      p.image_path || '',
      p.start_sec ?? 0,
      p.end_sec ?? 0,
      p.is_extension ? 1 : 0,
      ts,
      ts
    );
    inserted.push(id);
  });
  const noteCount = Array.isArray(lecture_notes) ? lecture_notes.length : 0;
  touchSyncVersion(
    db,
    'courseware_pushed',
    course_id,
    `整理好重点课件（${inserted.length} 页${noteCount ? ` + ${noteCount} 段精校讲义` : ''}）`,
    pages?.[0]?.section_title || ''
  );
  return inserted;
}

export function upsertKnowledgePoints(db, { course_id, video_id, points }) {
  const ts = nowIso();
  const out = [];
  for (const pt of points) {
    const existing = db.prepare('SELECT * FROM knowledge_points WHERE course_id = ? AND chapter = ? AND title = ?')
      .get(course_id, pt.chapter, pt.title);
    const mastery = pt.mastery_score !== undefined ? Math.max(0, Math.min(100, Math.round(pt.mastery_score))) : (existing?.mastery_score ?? 0);
    const status = pt.status || (mastery >= 80 ? 'mastered' : mastery >= 45 ? 'learning' : mastery > 0 ? 'weak' : (existing?.status || 'unstarted'));
    if (existing) {
      db.prepare(`
        UPDATE knowledge_points
        SET video_id = COALESCE(?, video_id), summary = ?, exam_weight = ?, teacher_quote = ?, source_timestamp_sec = ?, mastery_score = ?, status = ?, updated_at = ?
        WHERE id = ?
      `).run(
        video_id || null,
        pt.summary ?? existing.summary,
        pt.exam_weight ?? existing.exam_weight,
        pt.teacher_quote ?? existing.teacher_quote,
        pt.source_timestamp_sec ?? existing.source_timestamp_sec,
        mastery,
        status,
        ts,
        existing.id
      );
      out.push(db.prepare('SELECT * FROM knowledge_points WHERE id = ?').get(existing.id));
    } else {
      const id = pt.id || makeId('kp');
      db.prepare(`
        INSERT INTO knowledge_points (id, course_id, video_id, chapter, title, summary, exam_weight, teacher_quote, source_timestamp_sec, mastery_score, status, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        id,
        course_id,
        video_id || null,
        pt.chapter,
        pt.title,
        pt.summary || '',
        pt.exam_weight || 'high_freq',
        pt.teacher_quote || '',
        pt.source_timestamp_sec ?? 0,
        mastery,
        status,
        ts
      );
      out.push(db.prepare('SELECT * FROM knowledge_points WHERE id = ?').get(id));
    }
  }
  touchSyncVersion(db, 'knowledge_updated', course_id, `更新 ${points.length} 个考点与掌握度`, points.map(p => p.title).slice(0, 3).join('、'));
  return out;
}

export function pushQuizSet(db, { course_id, video_id, quizzes }) {
  const ts = nowIso();
  const ins = db.prepare(`
    INSERT INTO quizzes (id, course_id, video_id, knowledge_point_id, chapter, difficulty, question_type, prompt_md, options_json, hint_md, reference_solution_md, source_timestamp_sec, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const created = [];
  for (const q of quizzes) {
    const id = q.id || makeId('qz');
    ins.run(
      id,
      course_id,
      video_id || null,
      q.knowledge_point_id || null,
      q.chapter || '综合',
      q.difficulty || 'medium',
      q.question_type || 'calculation',
      q.prompt_md,
      JSON.stringify(q.options || []),
      q.hint_md || '',
      q.reference_solution_md,
      q.source_timestamp_sec ?? 0,
      ts
    );
    created.push(db.prepare('SELECT * FROM quizzes WHERE id = ?').get(id));
  }
  touchSyncVersion(db, 'quiz_pushed', course_id, `推送 ${quizzes.length} 道考点练习题`, quizzes[0]?.chapter || '');
  return created;
}

export function submitQuizGrade(db, input) {
  const ts = nowIso();
  const quiz = db.prepare('SELECT * FROM quizzes WHERE id = ?').get(input.quiz_id);
  if (!quiz) throw new Error(`Quiz not found: ${input.quiz_id}`);
  const maxScore = input.max_score ?? 10;
  const isWrong = input.is_wrong !== undefined ? (input.is_wrong ? 1 : 0) : (input.score < maxScore * 0.8 ? 1 : 0);
  const id = makeId('att');
  db.prepare(`
    INSERT INTO quiz_attempts (id, quiz_id, course_id, student_answer, score, max_score, feedback_md, mistake_tags_json, is_wrong, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    quiz.id,
    quiz.course_id,
    input.student_answer,
    input.score,
    maxScore,
    input.feedback_md,
    JSON.stringify(input.mistake_tags || []),
    isWrong,
    ts
  );

  // Optionally update linked knowledge point mastery score
  if (quiz.knowledge_point_id && input.new_mastery_score !== undefined) {
    const m = Math.max(0, Math.min(100, Math.round(input.new_mastery_score)));
    const st = m >= 80 ? 'mastered' : m >= 45 ? 'learning' : 'weak';
    db.prepare('UPDATE knowledge_points SET mastery_score = ?, status = ?, updated_at = ? WHERE id = ?').run(m, st, ts, quiz.knowledge_point_id);
  }

  touchSyncVersion(
    db,
    'quiz_graded',
    quiz.course_id,
    `完成批改打分：${input.score}/${maxScore}`,
    isWrong ? `已收录错题本（${(input.mistake_tags || []).join('、') || '需巩固'}）` : '答对并通过！'
  );
  return db.prepare('SELECT * FROM quiz_attempts WHERE id = ?').get(id);
}

export function pushStudyReport(db, input) {
  const ts = nowIso();
  const id = makeId('rep');
  db.prepare(`
    INSERT INTO study_reports (id, course_id, title, period_label, overall_mastery, summary_md, chapter_breakdown_json, strengths_json, weaknesses_json, next_steps_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    input.course_id,
    input.title,
    input.period_label || new Date().toISOString().slice(0, 10),
    Math.max(0, Math.min(100, Math.round(input.overall_mastery ?? 0))),
    input.summary_md,
    JSON.stringify(input.chapter_breakdown || []),
    JSON.stringify(input.strengths || []),
    JSON.stringify(input.weaknesses || []),
    JSON.stringify(input.next_steps || []),
    ts
  );
  touchSyncVersion(db, 'report_pushed', input.course_id, `生成学习报告：${input.title}`, `综合掌握度 ${Math.round(input.overall_mastery ?? 0)}%`);
  return db.prepare('SELECT * FROM study_reports WHERE id = ?').get(id);
}

export function getFullState(db) {
  const courses = db.prepare('SELECT * FROM courses ORDER BY created_at ASC').all();
  const playlists = db.prepare('SELECT * FROM playlists ORDER BY created_at ASC').all();
  const videos = db.prepare('SELECT * FROM videos ORDER BY episode_index ASC, ingested_at ASC').all();
  const keyframes = db.prepare('SELECT * FROM raw_keyframes ORDER BY video_id, shot_index ASC').all();
  const transcripts = db.prepare('SELECT * FROM raw_transcripts ORDER BY video_id, seq ASC').all();
  const videoSummaries = db.prepare('SELECT * FROM video_summaries').all().map(r => ({
    ...r,
    exam_focus: safeJson(r.exam_focus_json, [])
  }));
  const lectureNotes = db.prepare('SELECT * FROM lecture_notes ORDER BY video_id, seq ASC').all();
  const courseware = db.prepare('SELECT * FROM courseware_pages ORDER BY page_index ASC').all().map(r => ({
    ...r,
    key_formulas: safeJson(r.key_formulas_json, [])
  }));
  const knowledgePoints = db.prepare('SELECT * FROM knowledge_points ORDER BY chapter ASC, source_timestamp_sec ASC').all();
  const quizzes = db.prepare('SELECT * FROM quizzes ORDER BY created_at DESC').all().map(r => ({
    ...r,
    options: safeJson(r.options_json, [])
  }));
  const attempts = db.prepare('SELECT * FROM quiz_attempts ORDER BY created_at DESC').all().map(r => ({
    ...r,
    mistake_tags: safeJson(r.mistake_tags_json, [])
  }));
  const reports = db.prepare('SELECT * FROM study_reports ORDER BY created_at DESC').all().map(r => ({
    ...r,
    chapter_breakdown: safeJson(r.chapter_breakdown_json, []),
    strengths: safeJson(r.strengths_json, []),
    weaknesses: safeJson(r.weaknesses_json, []),
    next_steps: safeJson(r.next_steps_json, [])
  }));
  const activities = db.prepare('SELECT * FROM activity_logs ORDER BY created_at DESC LIMIT 30').all();
  const lastSyncRow = db.prepare("SELECT value FROM meta_state WHERE key = 'last_mcp_sync'").get();

  return {
    lastSync: lastSyncRow?.value || null,
    courses,
    playlists,
    videos,
    keyframes,
    transcripts,
    videoSummaries,
    lectureNotes,
    courseware,
    knowledgePoints,
    quizzes,
    attempts,
    reports,
    activities
  };
}

function safeJson(str, fallback) {
  try {
    return JSON.parse(str);
  } catch {
    return fallback;
  }
}

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { APP_HOST, APP_PORT, VAULT_DIR, formatTimestamp } from '../config.mjs';
import {
  getDb,
  getFullState,
  pushQuizSet,
  pushStudyReport,
  replaceCourseware,
  submitQuizGrade,
  upsertCourse,
  upsertKnowledgePoints
} from '../db.mjs';
import { ingestCourseVideo } from '../ingest/upstream-adapter.mjs';
import { runDoctor } from '../doctor.mjs';
import path from 'node:path';

function okJson(data) {
  return {
    content: [{ type: 'text', text: JSON.stringify(data, null, 2) }]
  };
}

export function createMcpServer() {
  const server = new McpServer({
    name: 'course-mentor',
    version: '0.1.0'
  });

  server.tool(
    'mentor_doctor',
    'Run full local environment & dependency self-check (Node/SQLite, FFmpeg, yt-dlp, Popost CLI, DB, MCP, App).',
    {},
    async () => {
      const report = await runDoctor();
      return okJson({
        ...report,
        appUrl: `http://${APP_HOST}:${APP_PORT}/`,
        welcomeUrl: `http://${APP_HOST}:${APP_PORT}/?welcome=1`,
        nextStepForAgent: report.ok
          ? 'All checks passed! Now greet the student in plain Chinese (no technical jargon), share http://127.0.0.1:4390/?welcome=1 (which opens the 3-step welcome popup), and proactively ask them to paste their first Bilibili/course video link along with course name and optional exam date.'
          : 'Some checks need attention; fix missing dependencies first before onboarding the student.'
      });
    }
  );

  server.tool(
    'upsert_course',
    'Create or update a university course workspace (e.g., 高等数学(上), 线性代数, 数据结构) with exam date and theme color.',
    {
      id: z.string().optional(),
      name: z.string().min(1).describe('Course name, e.g. 高等数学(上)'),
      code: z.string().optional().describe('Optional course code, e.g. MATH101'),
      category: z.string().optional().describe('Subject category, e.g. 公共数学 / 专业必修 / 计算机核心 / 公共政治'),
      color: z.string().optional().describe('Accent hex color, e.g. #2563EB, #0D9488, #7C3AED, #D97706'),
      icon: z.string().optional().describe('Emoji icon, e.g. 📐 💻 ⚛️ 📚'),
      exam_date: z.string().optional().describe('Final exam date YYYY-MM-DD'),
      description: z.string().optional()
    },
    async (args) => {
      const db = getDb();
      const course = upsertCourse(db, args);
      return okJson({ ok: true, course, appUrl: `http://${APP_HOST}:${APP_PORT}/` });
    }
  );

  server.tool(
    'ingest_course_video',
    'Ingest a Bilibili/web/local course video using strictly constrained upstream tools (yt-dlp + Popost local describe --no-sound-analysis) into Layer A Raw Vault (ONLY original slide keyframes + verbatim speech transcript, zero AI fabrication).',
    {
      url: z.string().optional().describe('Course video URL (e.g., Bilibili link)'),
      file: z.string().optional().describe('Local MP4 file path'),
      course: z.string().optional().describe('Target course name'),
      playlist: z.string().optional().describe('Playlist or instructor series name'),
      chapter: z.string().optional().describe('Chapter label, e.g. 第一章 映射与函数'),
      episode: z.number().int().positive().optional().describe('Episode/P number for multi-P Bilibili playlists (default 1)'),
      language: z.string().optional().describe('ASR language code, default zh'),
      max_seconds: z.number().positive().optional().describe('Optional duration cap in seconds for quick testing'),
      max_keyframes: z.number().int().min(4).max(60).optional().describe('Max keyframes to save (default 28)')
    },
    async (args) => {
      const db = getDb();
      const res = await ingestCourseVideo(db, {
        url: args.url,
        file: args.file,
        course: args.course,
        playlist: args.playlist,
        chapter: args.chapter,
        episode: args.episode,
        language: args.language || 'zh',
        maxSeconds: args.max_seconds,
        maxKeyframes: args.max_keyframes
      });
      return okJson({ ...res, appUrl: `http://${APP_HOST}:${APP_PORT}/` });
    }
  );

  server.tool(
    'get_raw_vault',
    'Read the strictly unpolluted Layer A Raw Vault (original keyframes with absolute & web paths + verbatim timestamped transcript) for a given video_id so the AI mentor can study what the lecturer actually taught.',
    {
      video_id: z.string().min(1).describe('Video ID returned by ingest_course_video or get_student_dashboard')
    },
    async ({ video_id }) => {
      const db = getDb();
      const video = db.prepare('SELECT * FROM videos WHERE id = ?').get(video_id);
      if (!video) return okJson({ ok: false, error: `Video not found: ${video_id}` });
      const keyframes = db.prepare('SELECT * FROM raw_keyframes WHERE video_id = ? ORDER BY shot_index ASC').all(video_id).map(k => ({
        ...k,
        time_label: formatTimestamp(k.timestamp_sec),
        abs_file_path: path.join(VAULT_DIR, k.image_path.replace(/^\/vault\//, ''))
      }));
      const transcripts = db.prepare('SELECT * FROM raw_transcripts WHERE video_id = ? ORDER BY seq ASC').all(video_id).map(t => ({
        ...t,
        time_label: `${formatTimestamp(t.start_sec)}-${formatTimestamp(t.end_sec)}`
      }));
      return okJson({
        ok: true,
        purityPolicy: 'LAYER_A_RAW_VAULT_ONLY',
        video,
        keyframes,
        transcriptCount: transcripts.length,
        transcripts
      });
    }
  );

  server.tool(
    'push_courseware',
    'Push AI-summarized lecture overview, slide-anchored courseware pages (binding real board keyframes & KaTeX formulas), AND clean AI-corrected timestamped lecture notes (replacing raw ASR typos for the student) directly to the CourseMentor App.',
    {
      course_id: z.string().min(1),
      video_id: z.string().optional(),
      overview_md: z.string().optional().describe('High-level summary of the whole lecture in clear student-friendly Markdown + KaTeX'),
      exam_focus: z.array(z.string()).optional().describe('Top 3-6 exam highlights / traps emphasized by the lecturer'),
      pages: z.array(z.object({
        page_index: z.number().int().positive().optional(),
        section_title: z.string().min(1),
        summary_md: z.string().min(1).describe('Markdown + optional KaTeX ($...$ or $$...$$) faithful to the lecture'),
        key_formulas: z.array(z.string()).optional().describe('LaTeX formulas taught in this section'),
        keyframe_id: z.string().optional(),
        image_path: z.string().optional().describe('Web vault image path like /vault/.../kf-001.jpg'),
        start_sec: z.number().optional(),
        end_sec: z.number().optional(),
        is_extension: z.boolean().optional().describe('True ONLY if explicitly adding textbook background beyond lecture')
      })).min(1),
      lecture_notes: z.array(z.object({
        seq: z.number().int().positive().optional(),
        start_sec: z.number().optional(),
        end_sec: z.number().optional(),
        topic: z.string().min(1).describe('Short section title for this time range'),
        content_md: z.string().min(1).describe('Clean, homophone-corrected faithful lecture notes based on both blackboard keyframes and speech (zero ASR typos)'),
        image_path: z.string().optional()
      })).optional().describe('Clean timestamped AI-corrected lecture notes shown beneath the blackboard gallery in place of raw noisy ASR')
    },
    async (args) => {
      const db = getDb();
      const ids = replaceCourseware(db, args);
      return okJson({
        ok: true,
        pushedPages: ids.length,
        pushedNotes: args.lecture_notes?.length || 0,
        hasOverview: Boolean(args.overview_md),
        ids,
        appUrl: `http://${APP_HOST}:${APP_PORT}/`
      });
    }
  );

  server.tool(
    'upsert_knowledge_points',
    'Push or update chapter knowledge points, exam weight (must_exam/high_freq/basic), teacher quotes, and student mastery score (0-100).',
    {
      course_id: z.string().min(1),
      video_id: z.string().optional(),
      points: z.array(z.object({
        chapter: z.string().min(1),
        title: z.string().min(1),
        summary: z.string().optional(),
        exam_weight: z.enum(['must_exam', 'high_freq', 'basic']).optional(),
        teacher_quote: z.string().optional().describe('Exact or near-verbatim cue from lecturer indicating exam focus'),
        source_timestamp_sec: z.number().optional(),
        mastery_score: z.number().min(0).max(100).optional(),
        status: z.enum(['unstarted', 'weak', 'learning', 'mastered']).optional()
      })).min(1)
    },
    async (args) => {
      const db = getDb();
      const points = upsertKnowledgePoints(db, args);
      return okJson({ ok: true, count: points.length, points, appUrl: `http://${APP_HOST}:${APP_PORT}/` });
    }
  );

  server.tool(
    'push_quiz_set',
    'Push tiered practice questions grounded in the lecture (basic/medium/exam) to the App quiz bank.',
    {
      course_id: z.string().min(1),
      video_id: z.string().optional(),
      quizzes: z.array(z.object({
        knowledge_point_id: z.string().optional(),
        chapter: z.string().optional(),
        difficulty: z.enum(['basic', 'medium', 'exam']).optional(),
        question_type: z.enum(['choice', 'calculation', 'proof', 'short_answer']).optional(),
        prompt_md: z.string().min(1),
        options: z.array(z.string()).optional(),
        hint_md: z.string().optional().describe('Socratic first hint without giving away full solution'),
        reference_solution_md: z.string().min(1),
        source_timestamp_sec: z.number().optional()
      })).min(1)
    },
    async (args) => {
      const db = getDb();
      const quizzes = pushQuizSet(db, args);
      return okJson({ ok: true, count: quizzes.length, quizzes, appUrl: `http://${APP_HOST}:${APP_PORT}/` });
    }
  );

  server.tool(
    'submit_quiz_grade',
    'Record a graded student submission (text or visually recognized handwritten photo), partial-credit score, step-by-step feedback, mistake tags, and updated knowledge point mastery.',
    {
      quiz_id: z.string().min(1),
      student_answer: z.string().min(1),
      score: z.number().min(0),
      max_score: z.number().positive().optional(),
      feedback_md: z.string().min(1),
      mistake_tags: z.array(z.string()).optional(),
      is_wrong: z.boolean().optional(),
      new_mastery_score: z.number().min(0).max(100).optional()
    },
    async (args) => {
      const db = getDb();
      const attempt = submitQuizGrade(db, args);
      return okJson({ ok: true, attempt, appUrl: `http://${APP_HOST}:${APP_PORT}/` });
    }
  );

  server.tool(
    'push_study_report',
    'Push a visual study progress report (chapter mastery breakdown, strengths, weaknesses, next study plan) directly into the App.',
    {
      course_id: z.string().min(1),
      title: z.string().min(1),
      period_label: z.string().optional(),
      overall_mastery: z.number().min(0).max(100),
      summary_md: z.string().min(1),
      chapter_breakdown: z.array(z.object({
        chapter: z.string(),
        mastery: z.number().min(0).max(100),
        status: z.enum(['unstarted', 'weak', 'learning', 'mastered']).optional(),
        note: z.string().optional()
      })).optional(),
      strengths: z.array(z.string()).optional(),
      weaknesses: z.array(z.string()).optional(),
      next_steps: z.array(z.string()).optional()
    },
    async (args) => {
      const db = getDb();
      const report = pushStudyReport(db, args);
      return okJson({ ok: true, report, appUrl: `http://${APP_HOST}:${APP_PORT}/` });
    }
  );

  server.tool(
    'get_student_dashboard',
    'Retrieve the student learning overview across all courses: playlists, ingested videos, weak/unstarted knowledge points, wrong attempts, and recent reports.',
    {
      course_id: z.string().optional().describe('Optional filter to a single course')
    },
    async ({ course_id }) => {
      const db = getDb();
      const state = getFullState(db);
      const courses = course_id ? state.courses.filter(c => c.id === course_id) : state.courses;
      const courseIds = new Set(courses.map(c => c.id));
      const videos = state.videos.filter(v => courseIds.has(v.course_id));
      const kps = state.knowledgePoints.filter(k => courseIds.has(k.course_id));
      const wrongAttempts = state.attempts.filter(a => courseIds.has(a.course_id) && a.is_wrong);
      const reports = state.reports.filter(r => courseIds.has(r.course_id)).slice(0, 5);
      return okJson({
        ok: true,
        appUrl: `http://${APP_HOST}:${APP_PORT}/`,
        lastSync: state.lastSync,
        courses,
        videos: videos.map(v => ({
          id: v.id,
          course_id: v.course_id,
          chapter: v.chapter,
          episode_index: v.episode_index,
          title: v.title,
          duration_sec: v.duration_sec
        })),
        knowledgePointsSummary: {
          total: kps.length,
          mastered: kps.filter(k => k.status === 'mastered').length,
          learning: kps.filter(k => k.status === 'learning').length,
          weak: kps.filter(k => k.status === 'weak').length,
          unstarted: kps.filter(k => k.status === 'unstarted').length,
          weakList: kps.filter(k => k.status === 'weak' || k.status === 'unstarted').slice(0, 12)
        },
        wrongAttemptsCount: wrongAttempts.length,
        latestReports: reports
      });
    }
  );

  return server;
}

export async function startMcpStdio() {
  const server = createMcpServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

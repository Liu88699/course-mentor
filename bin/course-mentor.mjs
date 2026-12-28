#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { APP_HOST, APP_PORT } from '../src/config.mjs';
import { getDb, upsertCourse, replaceCourseware, upsertKnowledgePoints, pushQuizSet, submitQuizGrade, pushStudyReport } from '../src/db.mjs';
import { runDoctor } from '../src/doctor.mjs';
import { ingestCourseVideo, probePlaylistInfo } from '../src/ingest/upstream-adapter.mjs';
import { startMcpStdio } from '../src/mcp/server.mjs';
import { startAppServer } from '../src/app/server.mjs';

function parseArgs(argv) {
  const cmd = argv[0] || 'help';
  const flags = {};
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const k = a.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) {
        flags[k] = true;
      } else {
        flags[k] = next;
        i++;
      }
    }
  }
  return { cmd, flags };
}

function openInBrowser(url) {
  try {
    if (process.platform === 'win32') {
      spawn('cmd.exe', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref();
    } else if (process.platform === 'darwin') {
      spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
    } else {
      spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
    }
  } catch {
    // Headless or browser unavailable; URL is already printed to stdout
  }
}

async function main() {
  const { cmd, flags } = parseArgs(process.argv.slice(2));

  if (cmd === 'doctor') {
    const res = await runDoctor();
    console.log(JSON.stringify(res, null, 2));
    process.exit(res.ok ? 0 : 1);
  }

  if (cmd === 'mcp') {
    await startMcpStdio();
    return;
  }

  if (cmd === 'serve') {
    const port = Number(flags.port || APP_PORT);
    const host = flags.host || APP_HOST;
    startAppServer(port, host);
    const welcomeUrl = `http://${host}:${port}/?welcome=1`;
    console.log(`[CourseMentor] 首次使用新手引导直达：${welcomeUrl}`);
    if (flags.open) {
      setTimeout(() => openInBrowser(welcomeUrl), 600);
    }
    return;
  }

  if (cmd === 'probe') {
    if (!flags.url) throw new Error('--url is required');
    const info = probePlaylistInfo(flags.url);
    console.log(JSON.stringify(info, null, 2));
    return;
  }

  if (cmd === 'ingest') {
    const db = getDb();
    const res = await ingestCourseVideo(db, {
      url: flags.url,
      file: flags.file,
      course: flags.course,
      playlist: flags.playlist,
      chapter: flags.chapter,
      title: flags.title,
      episode: flags.episode ? Number(flags.episode) : undefined,
      language: flags.language || 'zh',
      maxSeconds: flags['max-seconds'] ? Number(flags['max-seconds']) : undefined,
      maxKeyframes: flags['max-keyframes'] ? Number(flags['max-keyframes']) : undefined,
      skipPopost: Boolean(flags['skip-popost'])
    });
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  if (cmd === 'smoke-test') {
    const db = getDb();
    const c = upsertCourse(db, {
      id: 'crs_smoke_demo',
      name: '【自检演示】数据结构',
      category: '计算机核心',
      icon: '💻',
      color: '#0D9488',
      exam_date: '2027-01-15',
      description: '自动冒烟测试课程（随时可在 App 或数据库中清理）'
    });
    replaceCourseware(db, {
      course_id: c.id,
      pages: [{
        page_index: 1,
        section_title: '栈与队列的核心区别',
        summary_md: '栈遵循 **LIFO（后进先出）**，常用于函数调用栈与括号匹配；队列遵循 **FIFO（先进先出）**，常用于 BFS 层次遍历。',
        key_formulas: ['T_{\\text{push}} = O(1),\\; T_{\\text{pop}} = O(1)']
      }]
    });
    const kps = upsertKnowledgePoints(db, {
      course_id: c.id,
      points: [{
        chapter: '第3章 栈和队列',
        title: '循环队列判满与判空条件',
        summary: '区分队空 front == rear 与队满 (rear + 1) % MaxSize == front',
        exam_weight: 'must_exam',
        teacher_quote: '期末选择题和填空题几乎年年考循环队列元素个数公式！',
        mastery_score: 72,
        status: 'learning'
      }]
    });
    const qz = pushQuizSet(db, {
      course_id: c.id,
      quizzes: [{
        knowledge_point_id: kps[0].id,
        chapter: '第3章 栈和队列',
        difficulty: 'exam',
        question_type: 'calculation',
        prompt_md: '设循环队列数组容量为 $M$，队头指针为 $front$，队尾指针为 $rear$（指向下一个入队位置），写出队列当前元素个数的通用公式。',
        hint_md: '考虑 rear < front 绕回数组头部的情况，如何用取模统一表达？',
        reference_solution_md: '元素个数为 $(rear - front + M) \\bmod M$。'
      }]
    });
    submitQuizGrade(db, {
      quiz_id: qz[0].id,
      student_answer: '(rear - front) % M',
      score: 6,
      max_score: 10,
      feedback_md: '思路接近，但漏了 $+M$！当 $rear < front$ 时 $(rear - front)$ 为负数，在 C/Java 中取模会得到负值，必须写成 $(rear - front + M) \\bmod M$。',
      mistake_tags: ['循环边界漏加M'],
      is_wrong: true,
      new_mastery_score: 68
    });
    pushStudyReport(db, {
      course_id: c.id,
      title: '冒烟测试 · 阶段学习报告',
      overall_mastery: 68,
      summary_md: 'MCP 推送链路、SQLite 存储与报告渲染全流程自检通过。',
      chapter_breakdown: [{ chapter: '第3章 栈和队列', mastery: 68, status: 'learning', note: '循环队列边界取模需再巩固' }],
      strengths: ['基本概念理解清晰'],
      weaknesses: ['循环队列负数取模易漏 +M'],
      next_steps: ['再做 2 道循环队列边界变式题']
    });
    if (flags.cleanup) {
      db.prepare('DELETE FROM courses WHERE id = ?').run('crs_smoke_demo');
      console.log(JSON.stringify({ ok: true, cleaned: true }));
    } else {
      console.log(JSON.stringify({ ok: true, courseId: c.id, note: 'Use --cleanup to remove smoke demo course.' }));
    }
    return;
  }

  console.log(`CourseMentor CLI
Usage:
  node bin/course-mentor.mjs doctor                  Run 7-point environment & MCP self-check
  node bin/course-mentor.mjs serve [--port 4390] [--open]  Start the local Learning App (--open launches welcome guide)
  node bin/course-mentor.mjs mcp                     Start stdio MCP Server for AI Agents
  node bin/course-mentor.mjs probe --url <url>       Inspect Bilibili/web playlist metadata
  node bin/course-mentor.mjs ingest --url <url> [--course ...] [--episode 1] [--chapter ...]
  node bin/course-mentor.mjs smoke-test [--cleanup]  Run end-to-end DB/App pipeline test`);
}

main().catch(err => {
  console.error('[CourseMentor Error]', err.message);
  process.exit(1);
});

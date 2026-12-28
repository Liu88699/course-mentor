(function () {
  "use strict";

  const state = {
    data: null,
    selectedCourseId: null,
    activeTab: "overview",
    showGuide: false,
    cwMode: "ai",
    selectedVideoId: "all",
    cwPageByVideo: {},
    kpFilter: "all",
    quizFilter: "all",
    trSearch: "",
    activeModal: null,
    lastFocused: null,
    sidebarOpen: false,
    lightboxZoomed: false,
    searchTimer: null,
  };

  const $ = (selector, scope = document) => scope.querySelector(selector);
  const $$ = (selector, scope = document) => Array.from(scope.querySelectorAll(selector));

  /* ----------------------------------------------------------------------
     Theme
     ---------------------------------------------------------------------- */
  function initTheme() {
    const saved = localStorage.getItem("cm_theme") || "light";
    applyTheme(saved === "dark" ? "dark" : "light");
  }

  function applyTheme(theme) {
    const next = theme === "dark" ? "dark" : "light";
    document.documentElement.setAttribute("data-theme", next);
    localStorage.setItem("cm_theme", next);
    const icon = $("#theme-icon");
    const label = $("#theme-label");
    if (icon) $("use", icon).setAttribute("href", next === "dark" ? "#i-sun" : "#i-moon");
    if (label) label.textContent = next === "dark" ? "白天" : "黑夜";
    const meta = $('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", next === "dark" ? "#1b1d1b" : "#f3f0e9");
  }

  /* ----------------------------------------------------------------------
     Helpers
     ---------------------------------------------------------------------- */
  function esc(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function icon(name, extra = "") {
    return `<svg class="icon ${extra}" aria-hidden="true"><use href="#i-${name}"></use></svg>`;
  }

  function safeColor(value, fallback = "#4f6f5f") {
    return /^#[0-9a-f]{3,8}$/i.test(String(value || "")) ? value : fallback;
  }

  function fmtTime(sec) {
    const total = Math.max(0, Math.floor(Number(sec) || 0));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    const pad = (n) => String(n).padStart(2, "0");
    return h > 0 ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
  }

  function daysUntil(dateStr) {
    if (!dateStr) return null;
    const target = new Date(`${dateStr}T00:00:00`);
    if (Number.isNaN(target.getTime())) return null;
    return Math.ceil((target.getTime() - Date.now()) / 86400000);
  }

  function formatDate(dateStr) {
    if (!dateStr) return "未设定";
    const date = new Date(dateStr.length === 10 ? `${dateStr}T00:00:00` : dateStr);
    if (Number.isNaN(date.getTime())) return dateStr;
    return new Intl.DateTimeFormat("zh-CN", { month: "long", day: "numeric", weekday: "short" }).format(date);
  }

  function humanizeText(value) {
    return String(value || "")
      .replace(/原生入库：/g, "已保存老师原版笔记：")
      .replace(/原片分镜/g, "老师板书截图")
      .replace(/（零AI污染）/g, "（原版内容，未改写）")
      .replace(/零AI污染/g, "原版内容，未改写")
      .replace(/创建课程空间：/g, "新建科目：")
      .replace(/更新课程：/g, "更新科目：")
      .replace(/Raw Vault/gi, "老师原版板书")
      .replace(/JSON-RPC/gi, "自动同步")
      .replace(/SQLite/gi, "本地笔记")
      .replace(/yt-dlp/gi, "网课读取")
      .replace(/MCP/gi, "AI 同步");
  }

  function renderMarkdownLight(md) {
    if (!md) return "";
    const lines = String(md).split(/\r?\n/);
    let html = "";
    let listType = null;

    const closeList = () => {
      if (listType) {
        html += `</${listType}>`;
        listType = null;
      }
    };

    for (const raw of lines) {
      const line = raw.trim();
      if (!line) {
        closeList();
        continue;
      }

      const heading = line.match(/^(#{1,4})\s+(.+)$/);
      const bullet = line.match(/^[-*•]\s+(.+)$/);
      const numbered = line.match(/^\d+[.)]\s+(.+)$/);
      const formatted = esc(heading ? heading[2] : bullet ? bullet[1] : numbered ? numbered[1] : line)
        .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
        .replace(/`([^`]+)`/g, '<code>$1</code>');

      if (heading) {
        closeList();
        const level = Math.min(4, heading[1].length + 2);
        html += `<h${level}>${formatted}</h${level}>`;
      } else if (bullet || numbered) {
        const nextType = bullet ? "ul" : "ol";
        if (listType !== nextType) {
          closeList();
          html += `<${nextType}>`;
          listType = nextType;
        }
        html += `<li>${formatted}</li>`;
      } else {
        closeList();
        html += `<p>${formatted}</p>`;
      }
    }
    closeList();
    return html;
  }

  function renderMathIn(element) {
    if (!element || typeof window.renderMathInElement !== "function") return;
    try {
      window.renderMathInElement(element, {
        delimiters: [
          { left: "$$", right: "$$", display: true },
          { left: "\\[", right: "\\]", display: true },
          { left: "$", right: "$", display: false },
          { left: "\\(", right: "\\)", display: false },
        ],
        throwOnError: false,
      });
    } catch (_) {
      // Keep the original text readable if a formula cannot be rendered.
    }
  }

  function showToast(message) {
    const toast = $("#toast");
    const text = $("#toast-text");
    if (!toast || !text) return;
    text.textContent = message;
    toast.classList.add("is-visible");
    clearTimeout(showToast.timer);
    showToast.timer = setTimeout(() => toast.classList.remove("is-visible"), 3200);
  }

  async function copyText(text, okMessage = "已复制好，直接粘贴发给你的 AI 助手就行。") {
    try {
      await navigator.clipboard.writeText(text);
      showToast(okMessage);
    } catch (_) {
      const textarea = document.createElement("textarea");
      textarea.value = text;
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand("copy");
      textarea.remove();
      showToast(okMessage);
    }
  }

  function statusMeta(status) {
    if (status === "mastered") return { label: "已掌握", cls: "success", color: "var(--success)" };
    if (status === "learning") return { label: "巩固中", cls: "warning", color: "var(--warning)" };
    if (status === "weak") return { label: "薄弱项", cls: "danger", color: "var(--danger)" };
    return { label: "还没学", cls: "", color: "var(--text-muted)" };
  }

  function weightMeta(weight) {
    if (weight === "must_exam") return { label: "必考重点", cls: "must" };
    if (weight === "high_freq") return { label: "常考", cls: "high" };
    return { label: "基础", cls: "" };
  }

  function courseStats(courseId) {
    const data = state.data;
    const videos = data.videos.filter((video) => video.course_id === courseId);
    const kps = data.knowledgePoints.filter((point) => point.course_id === courseId);
    const cw = data.courseware.filter((page) => page.course_id === courseId);
    const quizzes = data.quizzes.filter((quiz) => quiz.course_id === courseId);
    const attempts = data.attempts.filter((attempt) => attempt.course_id === courseId);
    const reports = data.reports.filter((report) => report.course_id === courseId);
    const avgMastery = kps.length
      ? Math.round(kps.reduce((sum, point) => sum + (Number(point.mastery_score) || 0), 0) / kps.length)
      : Math.round(Number(reports[0]?.overall_mastery) || 0);
    return { videos, kps, cw, quizzes, attempts, reports, avgMastery };
  }

  function activeVideoFor(course) {
    const stats = courseStats(course.id);
    if (state.selectedVideoId === "all") return stats.videos[0] || null;
    return stats.videos.find((video) => video.id === state.selectedVideoId) || stats.videos[0] || null;
  }

  function pagesForVideo(course, video) {
    const stats = courseStats(course.id);
    if (!video) return stats.cw;
    return stats.cw.filter((page) => !page.video_id || page.video_id === video.id);
  }

  function notesForVideo(video) {
    if (!video) return [];
    return (state.data.lectureNotes || []).filter((note) => note.video_id === video.id);
  }

  function keyframesForVideo(video) {
    if (!video) return [];
    return state.data.keyframes.filter((frame) => frame.video_id === video.id);
  }

  function summaryForVideo(video) {
    if (!video) return null;
    return (state.data.videoSummaries || []).find((summary) => summary.video_id === video.id) || null;
  }

  function currentPageIndex(video, pageCount) {
    if (!video || pageCount === 0) return 0;
    const saved = Number(state.cwPageByVideo[video.id] || 0);
    return Math.max(0, Math.min(pageCount - 1, saved));
  }

  function ringMarkup(value) {
    const radius = 54;
    const circumference = 2 * Math.PI * radius;
    const offset = circumference * (1 - Math.max(0, Math.min(100, value)) / 100);
    return `<div class="mastery-ring">
      <svg class="ring-svg" viewBox="0 0 132 132" aria-hidden="true">
        <circle class="ring-track" cx="66" cy="66" r="${radius}"></circle>
        <circle class="ring-value" cx="66" cy="66" r="${radius}" stroke-dasharray="${circumference}" stroke-dashoffset="${offset}"></circle>
      </svg>
      <div class="ring-center"><strong>${value}%</strong><span>总体掌握</span></div>
    </div>`;
  }

  /* ----------------------------------------------------------------------
     Data fetching and live sync
     ---------------------------------------------------------------------- */
  let onboardingAutoChecked = false;

  async function loadState(preserveSelection = true) {
    const response = await fetch("/api/state");
    const json = await response.json();
    state.data = json;

    if (!preserveSelection || !state.selectedCourseId || !json.courses.some((course) => course.id === state.selectedCourseId)) {
      state.selectedCourseId = json.courses[0]?.id || null;
      state.selectedVideoId = "all";
      if (!state.selectedCourseId) state.showGuide = true;
    }

    renderAll();

    if (!onboardingAutoChecked) {
      onboardingAutoChecked = true;
      maybeAutoOpenOnboarding();
    }
  }

  function connectSSE() {
    const events = new EventSource("/api/events");
    const status = $("#mcp-pill");
    const text = $("#mcp-pill-text");

    events.addEventListener("connected", () => {
      status?.classList.remove("is-reconnecting");
      if (text) text.textContent = "已连上 AI 助手";
    });

    events.addEventListener("sync", async (event) => {
      try {
        const message = JSON.parse(event.data);
        await loadState(true);
        if (message.activity?.title) {
          showToast(`AI 刚更新了内容：${humanizeText(message.activity.title)}`);
        }
      } catch (_) {
        // The next sync event will retry the refresh.
      }
    });

    events.onerror = () => {
      status?.classList.add("is-reconnecting");
      if (text) text.textContent = "正在重新连接…";
    };
  }

  /* ----------------------------------------------------------------------
     Sidebar and top bar
     ---------------------------------------------------------------------- */
  function renderSidebar() {
    const list = $("#course-list");
    const courses = state.data?.courses || [];

    if (!courses.length) {
      list.innerHTML = `<div class="sidebar-empty">还没有科目。<br>点右上角加号，或直接把网课链接发给 AI。</div>`;
    } else {
      list.innerHTML = courses.map((course) => {
        const stats = courseStats(course.id);
        const days = daysUntil(course.exam_date);
        const color = safeColor(course.color);
        const active = !state.showGuide && state.selectedCourseId === course.id;
        return `<button class="course-item${active ? " active" : ""}" type="button" data-course="${esc(course.id)}" style="--course-color:${esc(color)}">
          <div class="ci-top">
            <span class="ci-ico" aria-hidden="true">${esc(course.icon || "📘")}</span>
            <span class="ci-info">
              <span class="ci-name">${esc(course.name)}</span>
              <span class="ci-meta"><span>${esc(course.category || "必修")} · ${stats.videos.length} 节课</span><strong>${stats.avgMastery}%</strong></span>
            </span>
          </div>
          <span class="ci-bar"><span class="ci-bar-fill" style="width:${stats.avgMastery}%"></span></span>
          ${days !== null ? `<span class="ci-days">${days >= 0 ? `距期末 ${days} 天` : "本学期已结束"}</span>` : ""}
        </button>`;
      }).join("");
    }

    $("#btn-open-guide")?.classList.toggle("active", state.showGuide);
    list.querySelectorAll(".course-item").forEach((button) => {
      button.addEventListener("click", () => {
        state.selectedCourseId = button.dataset.course;
        state.showGuide = false;
        state.activeTab = "overview";
        state.selectedVideoId = "all";
        state.cwPageByVideo = {};
        closeSidebar();
        renderAll();
      });
    });
  }

  function renderTopbar() {
    document.body.dataset.tab = state.activeTab;
    document.body.dataset.view = state.showGuide || !state.selectedCourseId ? "guide" : "course";
    const tabs = $("#course-tabs");
    const iconElement = $("#active-course-icon");
    const nameElement = $("#active-course-name");
    const metaElement = $("#active-course-meta");

    if (state.showGuide || !state.selectedCourseId) {
      tabs.classList.add("hidden");
      iconElement.textContent = "✦";
      iconElement.style.background = "var(--accent-soft)";
      nameElement.textContent = "教程与提问模板";
      metaElement.textContent = "你给 AI 发什么，软件里就会自动出现什么";
      return;
    }

    tabs.classList.remove("hidden");
    const course = state.data.courses.find((item) => item.id === state.selectedCourseId);
    if (!course) return;
    const stats = courseStats(course.id);
    const days = daysUntil(course.exam_date);
    const color = safeColor(course.color);
    iconElement.textContent = course.icon || "✦";
    iconElement.style.background = `${color}18`;
    nameElement.textContent = course.name;
    metaElement.textContent = [
      course.category || "必修课",
      `${stats.videos.length} 节网课`,
      `${stats.kps.length} 个考点`,
      `总体掌握 ${stats.avgMastery}%`,
      days !== null ? (days >= 0 ? `距期末 ${days} 天` : "已考完") : "",
    ].filter(Boolean).join(" · ");

    $$(".tab-btn").forEach((button) => {
      const active = button.dataset.tab === state.activeTab;
      button.classList.toggle("active", active);
      button.setAttribute("aria-selected", String(active));
    });
  }

  /* ----------------------------------------------------------------------
     Overview
     ---------------------------------------------------------------------- */
  function renderOverview(course) {
    const stats = courseStats(course.id);
    const days = daysUntil(course.exam_date);
    const wrongCount = stats.attempts.filter((attempt) => attempt.is_wrong).length;
    const mustCount = stats.kps.filter((point) => point.exam_weight === "must_exam").length;
    const masteredCount = stats.kps.filter((point) => point.status === "mastered").length;
    const keyframeTotal = state.data.keyframes.filter((frame) => stats.videos.some((video) => video.id === frame.video_id)).length;

    const chapters = new Map();
    stats.kps.forEach((point) => {
      if (!chapters.has(point.chapter)) chapters.set(point.chapter, []);
      chapters.get(point.chapter).push(point);
    });

    const chapterRows = [...chapters.entries()].map(([chapter, points]) => {
      const average = Math.round(points.reduce((sum, point) => sum + (Number(point.mastery_score) || 0), 0) / points.length);
      const status = average >= 80 ? "mastered" : average >= 45 ? "learning" : average > 0 ? "weak" : "unstarted";
      const meta = statusMeta(status);
      const color = status === "mastered" ? "var(--success)" : status === "learning" ? "var(--warning)" : status === "weak" ? "var(--danger)" : "var(--text-faint)";
      return `<div class="chapter-row">
        <div class="chapter-row-head">
          <div class="chapter-name"><span>${esc(chapter)}</span><span class="chapter-state"><i class="status-dot ${meta.cls}"></i>${meta.label}</span></div>
          <span class="chapter-percent">${average}%</span>
        </div>
        <div class="thin-track"><div class="thin-fill" style="width:${average}%;background:${color}"></div></div>
      </div>`;
    }).join("");

    const priority = { must_exam: 0, high_frequency: 1, high_freq: 1, basic: 2 };
    const focusPoints = [...stats.kps]
      .filter((point) => point.status !== "mastered")
      .sort((a, b) => (priority[a.exam_weight] ?? 3) - (priority[b.exam_weight] ?? 3) || (Number(a.mastery_score) || 0) - (Number(b.mastery_score) || 0))
      .slice(0, 3);

    const focusHtml = focusPoints.length
      ? focusPoints.map((point, index) => `<button class="focus-item" type="button" data-focus-kp="${esc(point.id)}">
          <span class="focus-index">${String(index + 1).padStart(2, "0")}</span>
          <span class="focus-copy"><strong>${esc(point.title)}</strong><small>${esc(point.chapter)}</small></span>
          <span class="focus-score">${Number(point.mastery_score) || 0}%</span>
        </button>`).join("")
      : `<div class="muted" style="font-size:11px;line-height:1.8;">目前没有明显短板。可以继续往后学，或者刷一套题保持手感。</div>`;

    const activities = state.data.activities
      .filter((activity) => !activity.course_id || activity.course_id === course.id)
      .slice(0, 7);

    const activityHtml = activities.length
      ? activities.map((activity) => `<div class="activity-item">
          <span class="activity-mark">${icon(activityIcon(activity.event_type))}</span>
          <span class="activity-copy"><strong>${esc(humanizeText(activity.title))}</strong>${activity.detail ? `<small>${esc(humanizeText(activity.detail))}</small>` : ""}</span>
          <span class="activity-time">${esc((activity.created_at || "").slice(5, 16).replace("T", " "))}</span>
        </div>`).join("")
      : `<div class="muted" style="font-size:11px;line-height:1.8;">AI 整理好课件或批改完题目后，记录会自动出现在这里。</div>`;

    const quickPrompt = `帮我看看《${course.name}》现在哪块最薄弱、有哪些错题，挑最容易考的地方一步步教我，然后出 2 道期末题给我练手。`;
    const countdownNumber = days === null ? "—" : days < 0 ? "已结束" : days === 0 ? "今天" : days;
    const countdownUnit = days === null ? "" : days < 0 ? "" : days === 0 ? "考试" : "天";
    const countdownNote = days === null
      ? "添加科目时填写考试日期，这里就会自动开始倒计时。"
      : days < 0
        ? "这学期已经告一段落，可以把错题和讲义留给下一轮复习。"
        : days <= 7
          ? "时间不多，优先补必考薄弱点，再把错题重新做一遍。"
          : "按自己的节奏推进就好。今晚先补最薄弱的那一章。";

    return `<div class="page-head">
      <div><p class="eyebrow">OVERVIEW · 复习总览</p><h2 class="page-title">今天，从哪里开始？</h2><p class="page-subtitle">不用一次学完。先看清距离、稳住已掌握的部分，再挑一块最值得补的。</p></div>
      <div class="page-actions"><button class="button ghost js-copy" data-prompt="${esc(quickPrompt)}">${icon("message")}复制“开始复习”</button></div>
    </div>

    <div class="overview-hero">
      <section class="countdown-card">
        <div>
          <div class="countdown-label">${esc(course.name)} · 期末考试</div>
          <div class="countdown-number">${countdownNumber}${countdownUnit ? `<small>${countdownUnit}</small>` : ""}</div>
          <p class="countdown-note">${countdownNote}</p>
          <div class="countdown-date">${course.exam_date ? formatDate(course.exam_date) : "考试日期还未设定"}</div>
        </div>
        ${ringMarkup(stats.avgMastery)}
      </section>

      <section class="focus-card">
        <div class="focus-head"><h2>今晚先补这三块</h2><span>按“必考 × 薄弱”排序</span></div>
        <div class="focus-list">${focusHtml}</div>
      </section>
    </div>

    <div class="stat-strip">
      <div class="stat"><div class="stat-label">已学网课</div><div class="stat-value">${stats.videos.length}<small>节</small></div></div>
      <div class="stat"><div class="stat-label">老师原版板书</div><div class="stat-value">${keyframeTotal}<small>张</small></div></div>
      <div class="stat"><div class="stat-label">必考重点</div><div class="stat-value">${mustCount}<small>处</small></div></div>
      <div class="stat"><div class="stat-label">错题待消灭</div><div class="stat-value">${wrongCount}<small>题</small></div></div>
    </div>

    <div class="overview-grid">
      <section class="panel">
        <div class="panel-head"><div><h2>每一章掌握到哪里</h2><p>已掌握 ${masteredCount} / ${stats.kps.length} 个核心考点</p></div><button class="text-link" type="button" data-go-tab="knowledge">查看全部考点 ${icon("arrow-right")}</button></div>
        ${chapterRows || `<div class="muted" style="font-size:11px;">导入网课后，章节进度会自动出现在这里。</div>`}
      </section>
      <section class="panel">
        <div class="panel-head"><div><h2>最近更新</h2><p>课件、批改和报告都会自动同步</p></div></div>
        <div class="activity-list">${activityHtml}</div>
      </section>
    </div>`;
  }

  function activityIcon(type) {
    if (/report/i.test(type)) return "chart";
    if (/quiz|attempt/i.test(type)) return "pen";
    if (/course/i.test(type)) return "folder";
    if (/knowledge/i.test(type)) return "target";
    return "book";
  }

  /* ----------------------------------------------------------------------
     Courseware reader
     ---------------------------------------------------------------------- */
  function renderCourseware(course) {
    const stats = courseStats(course.id);
    const playlists = state.data.playlists.filter((playlist) => playlist.course_id === course.id);
    const videos = stats.videos;

    if (!videos.length && !stats.cw.length) {
      const prompt = `帮我学一下这节网课：[粘贴网课链接]，归类到《${course.name}》。先读老师板书和讲课内容，再整理成重点课件、逐段讲义和必考点发到复习软件里。`;
      return `<div class="empty-state">
        <span class="empty-icon">${icon("book")}</span>
        <h3>《${esc(course.name)}》还没有网课内容</h3>
        <p>贴上网课链接发给 AI，它会整理好老师原版板书、重点课件和逐段讲义。</p>
        <div class="empty-actions"><button class="button primary js-open-onboard" type="button">${icon("send")}发网课给 AI</button><button class="button ghost js-copy" data-prompt="${esc(prompt)}" type="button">${icon("copy")}复制模板话术</button></div>
      </div>`;
    }

    const video = activeVideoFor(course);
    const pages = pagesForVideo(course, video);
    const notes = notesForVideo(video);
    const keyframes = keyframesForVideo(video);
    const summary = summaryForVideo(video);
    const pageIndex = currentPageIndex(video, pages.length);
    const activePage = pages[pageIndex] || null;

    const episodeBar = videos.length ? `<div class="episode-bar" aria-label="选择集数">
      ${videos.map((item) => {
        const playlist = playlists.find((entry) => entry.id === item.playlist_id);
        const active = video && item.id === video.id;
        return `<button class="episode-button${active ? " active" : ""}" type="button" data-vid="${esc(item.id)}">
          <span class="episode-num">${String(item.episode_index || 1).padStart(2, "0")}</span>
          <span class="episode-copy"><strong>${esc(item.chapter || item.title)}</strong><small>${esc(playlist?.instructor || item.instructor || "网课")}</small></span>
          <span class="episode-time">${fmtTime(item.duration_sec)}</span>
        </button>`;
      }).join("")}
    </div>` : "";

    const fullExportText = [
      `# ${course.name} · ${video?.chapter || video?.title || "课程讲义"}`,
      summary ? `\n## 本节课核心总结\n${summary.overview_md}\n` : "",
      summary?.exam_focus?.length ? `## 期末必抓重点\n${summary.exam_focus.map((item) => `- ${item}`).join("\n")}\n` : "",
      ...pages.map((page) => `\n## 第 ${page.page_index} 页：${page.section_title}（${fmtTime(page.start_sec)}–${fmtTime(page.end_sec)}）\n${page.summary_md}\n${(page.key_formulas || []).map((formula) => `$$${formula}$$`).join("\n")}`),
    ].filter(Boolean).join("\n");

    const askSummarize = `请结合《${course.name}》第 ${video?.episode_index || 1} 集（${video?.chapter || video?.title || ""}）的老师板书和讲课内容，修正语音识别错别字，重新总结核心总览、分页图文课件和逐段精校讲义，发到复习软件里。`;
    const askNotes = `请结合《${course.name}》第 ${video?.episode_index || 1} 集的老师板书，把整节课按时间段整理成干净、逐段精校讲义，并更新到软件里。`;

    let bodyHtml = "";
    if (state.cwMode === "ai") {
      const summaryCard = summary ? `<section class="summary-card">
        <div class="summary-head">
          <div><div class="summary-label">${icon("sparkles")}AI 核心总结</div><h3 class="summary-title">先看这一页，抓住本节课的骨架</h3></div>
          <div class="summary-actions"><button class="button ghost compact js-copy" type="button" data-prompt="${esc(fullExportText)}">${icon("copy")}复制整份课件</button><button class="button ghost compact js-copy" type="button" data-prompt="${esc(askSummarize)}">${icon("refresh")}让 AI 重总结</button></div>
        </div>
        <div class="summary-body md-body">${renderMarkdownLight(summary.overview_md)}</div>
        ${summary.exam_focus?.length ? `<div class="exam-focus">${summary.exam_focus.map((item) => `<div class="exam-focus-item"><span>${esc(item)}</span></div>`).join("")}</div>` : ""}
      </section>` : "";

      if (!pages.length) {
        bodyHtml = `${summaryCard}<div class="empty-state"><span class="empty-icon">${icon("file")}</span><h3>老师板书已经准备好了</h3><p>再让 AI 对照板书总结一版，公式和专业词会更准确。</p><div class="empty-actions"><button class="button primary js-copy" type="button" data-prompt="${esc(askSummarize)}">${icon("sparkles")}复制话术，让 AI 整理课件</button></div></div>`;
      } else {
        const toc = pages.map((page, index) => `<button class="toc-item${index === pageIndex ? " active" : ""}" type="button" data-cwpage="${index}">
          <span class="toc-number">${String(page.page_index || index + 1).padStart(2, "0")}</span>
          <span class="toc-copy"><strong>${esc(page.section_title)}</strong><small>${fmtTime(page.start_sec)}–${fmtTime(page.end_sec)}</small></span>
        </button>`).join("");

        const board = activePage.image_path
          ? `<button class="board-figure js-zoom" type="button" data-src="${esc(activePage.image_path)}" data-cap="${esc(activePage.section_title)} · ${fmtTime(activePage.start_sec)}–${fmtTime(activePage.end_sec)}">
              <img class="board-image" src="${esc(activePage.image_path)}" alt="${esc(activePage.section_title)}老师原版板书" loading="lazy" />
              <span class="board-overlay"></span>
              <span class="board-badge">${icon("image")}老师原版板书</span>
              <span class="board-time">${fmtTime(activePage.start_sec)} — ${fmtTime(activePage.end_sec)}</span>
              <span class="board-zoom">${icon("zoom")}</span>
            </button>`
          : `<div class="board-figure board-empty"><span>${icon("file")}</span><strong>这一页是文字课件</strong><small>右侧保留了完整重点与公式</small></div>`;

        bodyHtml = `${summaryCard}
          <div class="reader-layout">
            <aside class="reader-toc" aria-label="本集目录">
              <div class="toc-title">${icon("list")}本集目录 · ${pages.length} 页</div>
              <div class="toc-list">${toc}</div>
            </aside>
            <div class="reader-stage">
              <div class="pager-head">
                <button class="pager-button" type="button" data-cwpage="${pageIndex - 1}" ${pageIndex === 0 ? "disabled" : ""}>${icon("chevron-left")}上一页</button>
                <span class="page-indicator">第 ${pageIndex + 1} / ${pages.length} 页</span>
                <button class="pager-button" type="button" data-cwpage="${pageIndex + 1}" ${pageIndex >= pages.length - 1 ? "disabled" : ""}>下一页${icon("chevron-right")}</button>
              </div>
              <article class="slide-reader">
                ${board}
                <div class="notes-pane">
                  <div class="notes-kicker">PAGE ${String(activePage.page_index || pageIndex + 1).padStart(2, "0")} · ${activePage.is_extension ? "课外补充" : "紧扣原课"}</div>
                  <h3 class="notes-title">${esc(activePage.section_title)}</h3>
                  <div class="notes-body md-body">${renderMarkdownLight(activePage.summary_md)}</div>
                  ${activePage.key_formulas?.length ? `<div class="formula-block"><div class="formula-label">${icon("pen")}本页核心公式</div>${activePage.key_formulas.map((formula) => `<div class="formula-item">$$${esc(formula)}$$</div>`).join("")}</div>` : ""}
                </div>
              </article>
              <div class="pager-foot">
                <span class="muted" style="font-size:9px;">点击板书可全屏查看，也可以用键盘 ← → 翻页</span>
                <button class="pager-button" type="button" data-cwpage="${pageIndex >= pages.length - 1 ? 0 : pageIndex + 1}">${pageIndex >= pages.length - 1 ? "回到第一页" : "继续下一页"}${icon("arrow-right")}</button>
              </div>
            </div>
          </div>`;
      }
    } else {
      const query = state.trSearch.trim().toLowerCase();
      const filteredNotes = query
        ? notes.filter((note) => `${note.topic} ${note.content_md}`.toLowerCase().includes(query))
        : notes;

      bodyHtml = `<section class="gallery-section">
        <div class="gallery-head"><div><h2>老师完整板书</h2><p>共 ${keyframes.length} 张，点击任意一张高清查看</p></div><button class="button ghost compact js-copy" type="button" data-prompt="${esc(askNotes)}">${icon("refresh")}让 AI 重整理讲义</button></div>
        ${keyframes.length ? `<div class="board-gallery">${keyframes.map((frame) => `<button class="gallery-item js-zoom" type="button" data-src="${esc(frame.image_path)}" data-cap="第 ${frame.shot_index} 张板书 · ${fmtTime(frame.timestamp_sec)}">
          <img class="gallery-image" src="${esc(frame.image_path)}" alt="第 ${frame.shot_index} 张老师板书" loading="lazy" />
          <span class="gallery-caption"><span>第 ${frame.shot_index} 张板书</span><span>${fmtTime(frame.timestamp_sec)}</span></span>
        </button>`).join("")}</div>` : `<div class="empty-state"><span class="empty-icon">${icon("image")}</span><h3>这一集还没有板书截图</h3><p>可以让 AI 重新整理本节网课，完成后会自动同步。</p></div>`}
      </section>

      <section class="notes-section">
        <div class="gallery-head"><div><h2>逐段精校讲义</h2><p>共 ${notes.length} 节${query ? `，找到 ${filteredNotes.length} 节` : ""}，按时间顺序整理</p></div><div class="search-box">${icon("search")}<input id="tr-search-input" type="search" placeholder="搜本节课知识点…" value="${esc(state.trSearch)}" aria-label="搜索逐段讲义" /></div></div>
        ${!notes.length
          ? `<div class="empty-state"><span class="empty-icon">${icon("file")}</span><h3>还没有生成逐段讲义</h3><p>让 AI 对照老师板书整理一遍，公式和专业词会更准确。</p><div class="empty-actions"><button class="button primary js-copy" type="button" data-prompt="${esc(askNotes)}">${icon("sparkles")}复制话术，整理讲义</button></div></div>`
          : !filteredNotes.length
            ? `<div class="empty-state"><span class="empty-icon">${icon("search")}</span><h3>没有找到相关段落</h3><p>换一个关键词试试，例如“定义域”“奇函数”“夹逼”。</p></div>`
            : `<div class="notes-list">${filteredNotes.map((note) => `<article class="note-row"><div class="note-time">${fmtTime(note.start_sec)}<br>— ${fmtTime(note.end_sec)}</div><div class="note-content"><h3 class="note-title">${esc(note.topic)}</h3><div class="notes-body md-body">${renderMarkdownLight(note.content_md)}</div></div></article>`).join("")}</div>`}
      </section>`;
    }

    return `<div class="reader-page">
      <div class="reader-head">
        <div><p class="eyebrow">COURSEWARE · 课件与板书讲义</p><h2 class="reader-title">${esc(video?.chapter || course.name)}</h2><div class="reader-meta"><span>${icon("clock")}${fmtTime(video?.duration_sec)}</span><span>${icon("user")}${esc(video?.instructor || "网课")}</span><span>${icon("book")}${pages.length} 页重点课件</span><span>${icon("image")}${keyframes.length} 张原版板书</span></div></div>
        <div class="reader-actions"><button class="button ghost js-copy" type="button" data-prompt="${esc(fullExportText)}">${icon("copy")}复制整份课件</button>${video?.source_url ? `<a class="button ghost" href="${esc(video.source_url)}" target="_blank" rel="noreferrer">${icon("external")}打开原网课</a>` : ""}</div>
      </div>
      ${episodeBar}
      <div class="reader-toolbar">
        <div class="reader-mode" aria-label="课件显示方式"><button class="mode-button${state.cwMode === "ai" ? " active" : ""}" type="button" data-cwmode="ai">${icon("book")}重点课件</button><button class="mode-button${state.cwMode === "raw" ? " active" : ""}" type="button" data-cwmode="raw">${icon("image")}完整板书与逐段讲义</button></div>
        <span class="reader-toolbar-note">原版板书高清保留 · 公式自动排版</span>
      </div>
      ${bodyHtml}
    </div>`;
  }

  /* ----------------------------------------------------------------------
     Knowledge points
     ---------------------------------------------------------------------- */
  function renderKnowledge(course) {
    const stats = courseStats(course.id);
    const list = stats.kps.filter((point) => {
      if (state.kpFilter === "must_exam") return point.exam_weight === "must_exam";
      if (state.kpFilter === "weak") return point.status === "weak" || point.status === "unstarted";
      if (state.kpFilter === "mastered") return point.status === "mastered";
      return true;
    });

    const filters = [
      ["all", `全部考点`, stats.kps.length],
      ["must_exam", `必考重点`, stats.kps.filter((point) => point.exam_weight === "must_exam").length],
      ["weak", `薄弱 / 还没学`, stats.kps.filter((point) => point.status === "weak" || point.status === "unstarted").length],
      ["mastered", `已掌握`, stats.kps.filter((point) => point.status === "mastered").length],
    ];

    const filterHtml = `<div class="filter-bar">${filters.map(([key, label, count]) => `<button class="filter-button${state.kpFilter === key ? " active" : ""}" type="button" data-kpfilter="${key}">${label}<span class="count">${count}</span></button>`).join("")}</div>`;

    if (!list.length) {
      return `<div class="page-head"><div><p class="eyebrow">KNOWLEDGE · 考点与掌握度</p><h2 class="page-title">把“好像会了”变成“真的会了”</h2><p class="page-subtitle">掌握度可以自己拖动，也可以让 AI 带学、出题后自动更新。</p></div></div>${filterHtml}<div class="empty-state"><span class="empty-icon">${icon("target")}</span><h3>这个分类下暂时没有考点</h3><p>换一个分类，或者先导入网课让 AI 整理考点。</p></div>`;
    }

    const grouped = new Map();
    list.forEach((point) => {
      if (!grouped.has(point.chapter)) grouped.set(point.chapter, []);
      grouped.get(point.chapter).push(point);
    });

    const groups = [...grouped.entries()].map(([chapter, points]) => `<section class="knowledge-group">
      <h3 class="group-title">${esc(chapter)}<span>${points.length} 个考点</span></h3>
      <div class="kp-grid">${points.map((point) => {
        const weight = weightMeta(point.exam_weight);
        const status = statusMeta(point.status);
        const mastery = Math.max(0, Math.min(100, Number(point.mastery_score) || 0));
        const prompt = `请针对《${course.name} · ${point.chapter}》里的「${point.title}」一步步教我，讲完出 1 道期末难度的题考考我，批改完把最新掌握进度更新到软件里。`;
        return `<article class="kp-card reveal">
          <div class="kp-top"><h4 class="kp-title">${esc(point.title)}</h4><span class="weight-label ${weight.cls}">${weight.label}</span></div>
          <div class="kp-summary md-body">${renderMarkdownLight(point.summary)}</div>
          ${point.teacher_quote ? `<div class="teacher-quote">老师原话：${esc(point.teacher_quote)}${point.source_timestamp_sec ? `<small>视频 ${fmtTime(point.source_timestamp_sec)}</small>` : ""}</div>` : ""}
          <div class="kp-footer">
            <div class="mastery-control"><input class="range-input js-kp-slider" type="range" min="0" max="100" step="1" value="${mastery}" data-kpid="${esc(point.id)}" style="--range:${mastery}%" aria-label="${esc(point.title)}掌握度" /><span class="mastery-value">${mastery}%</span></div>
            <span class="status-label"><i class="status-dot ${status.cls}"></i>${status.label}</span>
            <button class="button ghost compact js-copy" type="button" data-prompt="${esc(prompt)}">${icon("message")}让 AI 教我</button>
          </div>
        </article>`;
      }).join("")}</div>
    </section>`).join("");

    return `<div class="page-head"><div><p class="eyebrow">KNOWLEDGE · 考点与掌握度</p><h2 class="page-title">把“好像会了”变成“真的会了”</h2><p class="page-subtitle">掌握度可以自己拖动，也可以让 AI 带学、出题后自动更新。</p></div></div>${filterHtml}${groups}`;
  }

  /* ----------------------------------------------------------------------
     Quizzes and mistake notebook
     ---------------------------------------------------------------------- */
  function renderQuizzes(course) {
    const stats = courseStats(course.id);
    const attemptsByQuiz = new Map();
    stats.attempts.forEach((attempt) => {
      if (!attemptsByQuiz.has(attempt.quiz_id)) attemptsByQuiz.set(attempt.quiz_id, []);
      attemptsByQuiz.get(attempt.quiz_id).push(attempt);
    });
    attemptsByQuiz.forEach((attempts) => attempts.sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0)));

    const filtered = stats.quizzes.filter((quiz) => {
      const attempts = attemptsByQuiz.get(quiz.id) || [];
      if (state.quizFilter === "wrong") return attempts.some((attempt) => attempt.is_wrong);
      if (state.quizFilter === "todo") return attempts.length === 0;
      return true;
    });

    const wrongCount = stats.quizzes.filter((quiz) => (attemptsByQuiz.get(quiz.id) || []).some((attempt) => attempt.is_wrong)).length;
    const todoCount = stats.quizzes.filter((quiz) => !(attemptsByQuiz.get(quiz.id) || []).length).length;
    const askMore = `按《${course.name}》网课里老师讲过的考点，再给我出 3 道由易到难的期末练习题，直接发到软件的题库里。`;

    const head = `<div class="page-head"><div><p class="eyebrow">PRACTICE · 刷题与错题本</p><h2 class="page-title">做错没关系，弄懂才算数</h2><p class="page-subtitle">先自己想，再展开一步提示。错因和历史批改都会留在这里。</p></div><div class="page-actions"><button class="button primary js-copy" type="button" data-prompt="${esc(askMore)}">${icon("sparkles")}让 AI 再出 3 道题</button></div></div>
      <div class="filter-bar"><button class="filter-button${state.quizFilter === "all" ? " active" : ""}" type="button" data-qfilter="all">全部题目<span class="count">${stats.quizzes.length}</span></button><button class="filter-button${state.quizFilter === "wrong" ? " active" : ""}" type="button" data-qfilter="wrong">错题本<span class="count">${wrongCount}</span></button><button class="filter-button${state.quizFilter === "todo" ? " active" : ""}" type="button" data-qfilter="todo">还没做<span class="count">${todoCount}</span></button></div>`;

    if (!filtered.length) {
      return `${head}<div class="empty-state"><span class="empty-icon">${icon("pen")}</span><h3>这里暂时没有题目</h3><p>复制右上角的话术发给 AI，它会按网课考点给你出题。</p></div>`;
    }

    const cards = filtered.map((quiz, index) => {
      const attempts = attemptsByQuiz.get(quiz.id) || [];
      const latest = attempts[0];
      const difficulty = quiz.difficulty === "exam" ? ["期末压轴", "must"] : quiz.difficulty === "medium" ? ["进阶巩固", "high"] : ["基础夯实", "basic"];
      const type = ({ choice: "选择题", calculation: "计算题", proof: "证明题", short_answer: "简答 / 辨析" })[quiz.question_type] || "练习题";
      const shortPrompt = String(quiz.prompt_md || "").replace(/\s+/g, " ").slice(0, 32);
      const retutor = `我在《${course.name}》里“${shortPrompt}…”这道题没太搞懂，请一步步引导我重做，别直接甩完整答案，做完帮我打分并更新错题本。`;

      return `<article class="quiz-card reveal">
        <div class="quiz-meta"><span class="meta-item">第 ${index + 1} 题 · ${esc(quiz.chapter)}</span><span class="meta-item difficulty ${difficulty[1]}">${difficulty[0]}</span><span class="meta-item">${type}</span>${quiz.source_timestamp_sec ? `<span class="meta-item">${icon("clock")}老师讲到 ${fmtTime(quiz.source_timestamp_sec)}</span>` : ""}${latest ? `<span class="meta-item score ${latest.is_wrong ? "wrong" : "right"}">上次 ${latest.score} / ${latest.max_score} 分</span>` : `<span class="meta-item">还没做</span>`}</div>
        <div class="quiz-prompt md-body">${renderMarkdownLight(quiz.prompt_md)}</div>
        ${quiz.options?.length ? `<div class="options-list">${quiz.options.map((option) => `<div class="option">${esc(option)}</div>`).join("")}</div>` : ""}
        ${quiz.hint_md ? `<details class="disclosure"><summary><span>卡壳了？看一步小提示</span>${icon("chevron-right")}</summary><div class="disclosure-panel md-body">${renderMarkdownLight(quiz.hint_md)}</div></details>` : ""}
        ${quiz.reference_solution_md ? `<details class="disclosure"><summary><span>查看标准答案与得分点</span>${icon("chevron-right")}</summary><div class="disclosure-panel md-body">${renderMarkdownLight(quiz.reference_solution_md)}</div></details>` : ""}
        ${attempts.length ? `<details class="disclosure"><summary><span>历史批改与错因（${attempts.length} 次）</span>${icon("chevron-right")}</summary><div class="disclosure-panel"><div class="attempt-history">${attempts.map((attempt) => `<div class="attempt-item ${attempt.is_wrong ? "wrong" : "right"}">
          <div class="attempt-head"><strong>${attempt.is_wrong ? "这次还需要巩固" : "这次完成得很好"}</strong><span class="score">${attempt.score} / ${attempt.max_score} 分 · ${esc((attempt.created_at || "").slice(5, 16).replace("T", " "))}</span></div>
          <div class="attempt-answer"><b>我的作答：</b>${esc(attempt.student_answer)}</div>
          <div class="md-body">${renderMarkdownLight(attempt.feedback_md)}</div>
          ${attempt.mistake_tags?.length ? `<div class="mistake-tags">${attempt.mistake_tags.map((tag) => `<span class="mistake-tag"># ${esc(tag)}</span>`).join("")}</div>` : ""}
        </div>`).join("")}</div></div></details>` : ""}
        <div class="quiz-actions"><button class="button ghost compact js-copy" type="button" data-prompt="${esc(retutor)}">${icon("message")}发给 AI 带我做 / 批改</button></div>
      </article>`;
    }).join("");

    return `${head}<div class="quiz-list">${cards}</div>`;
  }

  /* ----------------------------------------------------------------------
     Reports
     ---------------------------------------------------------------------- */
  function renderReports(course) {
    const stats = courseStats(course.id);
    const askReport = `结合我《${course.name}》刚学的网课、考点掌握度和做题批改结果，帮我出一份最新的学习报告，直接发到软件里。`;
    const head = `<div class="page-head"><div><p class="eyebrow">REPORT · 学习报告</p><h2 class="page-title">看清楚：哪里稳了，哪里还得补</h2><p class="page-subtitle">报告不是打分，是帮你决定下一步把时间花在哪里。</p></div><div class="page-actions"><button class="button primary js-copy" type="button" data-prompt="${esc(askReport)}">${icon("sparkles")}让 AI 更新报告</button></div></div>`;

    if (!stats.reports.length) {
      return `${head}<div class="empty-state"><span class="empty-icon">${icon("chart")}</span><h3>《${esc(course.name)}》还没有学习报告</h3><p>学完一章或做完一套题后，让 AI 生成一份阶段复盘。</p><div class="empty-actions"><button class="button primary js-copy" type="button" data-prompt="${esc(askReport)}">${icon("copy")}复制“生成学习报告”</button></div></div>`;
    }

    const reports = stats.reports.map((report) => {
      const mastery = Math.max(0, Math.min(100, Number(report.overall_mastery) || 0));
      return `<article class="report-card reveal">
        <div class="report-head"><div><h2>${esc(report.title)}</h2><div class="report-period">${esc(report.period_label || (report.created_at || "").slice(0, 10))}</div></div><div class="report-score"><strong>${mastery}%</strong><span>总体掌握</span></div></div>
        <div class="report-summary md-body">${renderMarkdownLight(report.summary_md)}</div>
        ${report.chapter_breakdown?.length ? `<section class="report-section"><h3>每一章掌握情况</h3>${report.chapter_breakdown.map((chapter) => {
          const value = Math.max(0, Math.min(100, Number(chapter.mastery) || 0));
          const color = value >= 80 ? "var(--success)" : value >= 50 ? "var(--warning)" : "var(--danger)";
          return `<div class="chapter-row"><div class="chapter-row-head"><div class="chapter-name"><span>${esc(chapter.chapter)}</span>${chapter.note ? `<span class="muted" style="font-size:9px;font-weight:400;">— ${esc(chapter.note)}</span>` : ""}</div><span class="chapter-percent" style="color:${color}">${value}%</span></div><div class="thin-track"><div class="thin-fill" style="width:${value}%;background:${color}"></div></div></div>`;
        }).join("")}</section>` : ""}
        <div class="report-columns">
          <section class="report-column success"><h4>${icon("check-circle")}已经稳了的地方</h4><ul>${(report.strengths || []).map((item) => `<li>${esc(item)}</li>`).join("") || "<li>继续积累中</li>"}</ul></section>
          <section class="report-column warning"><h4>${icon("target")}还得重点补的地方</h4><ul>${(report.weaknesses || []).map((item) => `<li>${esc(item)}</li>`).join("") || "<li>目前没有明显短板</li>"}</ul></section>
          <section class="report-column next"><h4>${icon("arrow-right")}接下来先做什么</h4><ul>${(report.next_steps || []).map((item) => `<li>${esc(item)}</li>`).join("") || "<li>继续学下一节网课</li>"}</ul></section>
        </div>
      </article>`;
    }).join("");

    return `${head}<div class="report-list">${reports}</div>`;
  }

  /* ----------------------------------------------------------------------
     Guide and prompt cookbook
     ---------------------------------------------------------------------- */
  function renderGuideView() {
    const connectionConfig = JSON.stringify(state.data?.mcpConfig || {}, null, 2);
    const activeCourse = state.data?.courses?.find((course) => course.id === state.selectedCourseId)?.name || state.data?.courses?.[0]?.name || "高等数学（上）";

    const flows = [
      ["你把网课链接发给 AI", "得到老师原版板书、重点课件、逐段讲义和必考点，自动按科目整理好。"],
      ["你让 AI 挑薄弱点教你", "得到从直觉到公式的一步步讲解，卡壳时先给提示，不直接甩答案。"],
      ["你让 AI 出题并交作答", "得到逐行批改、步骤分和错因，错题自动收进错题本。"],
      ["你学完一章让 AI 更新进度", "得到章节掌握度和阶段报告，一眼看清哪章稳了、哪章还要补。"],
    ];

    const prompts = [
      ["导入网课", "你做：贴网课链接 → 得到：板书 + 精编课件", `帮我看一下这节网课：[粘贴网课链接]，放到《${activeCourse}》里。请对照老师原版板书修正语音错别字，把本节课核心总结、带板书的重点课件、逐段精校讲义和必考点发到复习软件里。`],
      ["一步步带学", "你做：说不会哪章 → 得到：一对一讲解", `帮我看看《${activeCourse}》现在哪块最薄弱，挑最容易考的一个知识点一步步教我。先用通俗的话讲明白，确认我懂了再推公式和讲例题。`],
      ["按考点出题", "你做：要期末练习题 → 得到：分层练习题", `按刚才《${activeCourse}》那节网课老师讲的考点，给我出 3 道由易到难的期末题：1 道概念题、1 道常规计算、1 道压轴题，发到软件的题库里，先别给我答案。`],
      ["手写批改", "你做：发作答照片 → 得到：步骤分 + 错因", `这是我刚写的解题过程（附照片或文字），对应软件里《${activeCourse}》刚出的那道题。帮我逐行批改、按步骤给分、讲清错在哪，并把成绩和错题同步到软件里。`],
      ["阶段报告", "你做：学完一章要复盘 → 得到：学习报告", `我刚学完《${activeCourse}》这一章并做完题了，帮我更新每个考点的掌握进度，再出一份阶段学习报告发到软件里，让我一眼看清哪里稳了、哪里还得补。`],
      ["多科突击", "你做：同时备考好几门 → 得到：复习顺序", `看一下我复习软件里所有科目的掌握情况、考试倒计时和错题本，按“离考试最近 + 必考但还不熟”排个序，给我列一份今晚 2 小时的突击清单。`],
    ];

    return `<div class="guide-hero">
      <div class="guide-kicker">${icon("message")}30 秒看懂怎么用</div>
      <h2 class="guide-title">你只需要跟 AI 说话，<br>笔记和进度会自动出现在这里。</h2>
      <p class="guide-lead">不用自己抄笔记、截板书、算进度。下面四件事，照着做就能得到对应结果。</p>
      <div class="flow-grid">${flows.map(([doText, getText], index) => `<div class="flow-card"><span class="flow-number">${String(index + 1).padStart(2, "0")}</span><div><div class="flow-do">${esc(doText)}</div><div class="flow-get">${esc(getText)}</div></div></div>`).join("")}</div>
      <div class="empty-actions" style="justify-content:flex-start;margin-top:22px;"><button class="button primary js-open-onboard" type="button">${icon("send")}立刻贴一条网课链接</button></div>
    </div>

    <section class="panel" style="margin-bottom:18px;">
      <div class="panel-head"><div><h2>直接照着问 AI</h2><p>每张卡片都写清了“你做什么 → 会得到什么”，点一下就能复制。</p></div></div>
      <div class="prompt-grid">${prompts.map(([label, title, text], index) => `<article class="prompt-card reveal"><div class="prompt-card-head"><span class="prompt-index">${String(index + 1).padStart(2, "0")} · ${esc(label)}</span><button class="button ghost compact js-copy" type="button" data-prompt="${esc(text)}">${icon("copy")}复制这句话</button></div><h3 class="prompt-title">${esc(title)}</h3><div class="prompt-text">${esc(text)}</div></article>`).join("")}</div>
    </section>

    <details class="advanced-config">
      <summary><span>高级连接配置（普通使用无需展开）</span>${icon("settings")}</summary>
      <div class="config-copy"><p>如果你的新 AI 助手还不知道如何连接课导，复制下面的连接信息发给它，并说“帮我连上课导”即可。</p><button class="button ghost compact js-copy" type="button" data-prompt="${esc(connectionConfig)}">${icon("copy")}复制连接信息</button></div>
    </details>`;
  }

  /* ----------------------------------------------------------------------
     Rendering and interactions
     ---------------------------------------------------------------------- */
  let revealObserver = null;
  if ("IntersectionObserver" in window) {
    revealObserver = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add("is-visible");
          revealObserver.unobserve(entry.target);
        }
      });
    }, { threshold: 0.08, rootMargin: "0px 0px -4% 0px" });
  }

  function setupReveals(scope) {
    scope.querySelectorAll(".reveal").forEach((element) => {
      if (revealObserver) revealObserver.observe(element);
      else element.classList.add("is-visible");
    });
  }

  function renderMain() {
    const main = $("#main-content");
    if (!main || !state.data) return;
    const restoreSearch = document.activeElement?.id === "tr-search-input";

    if (state.showGuide || !state.selectedCourseId) {
      main.innerHTML = renderGuideView();
    } else {
      const course = state.data.courses.find((item) => item.id === state.selectedCourseId);
      if (!course) {
        main.innerHTML = renderGuideView();
      } else if (state.activeTab === "courseware") {
        main.innerHTML = renderCourseware(course);
      } else if (state.activeTab === "knowledge") {
        main.innerHTML = renderKnowledge(course);
      } else if (state.activeTab === "quizzes") {
        main.innerHTML = renderQuizzes(course);
      } else if (state.activeTab === "reports") {
        main.innerHTML = renderReports(course);
      } else {
        main.innerHTML = renderOverview(course);
      }
    }

    bindMainInteractions(main);
    renderMathIn(main);
    setupReveals(main);

    if (restoreSearch) {
      const input = $("#tr-search-input");
      if (input) {
        input.focus();
        input.setSelectionRange(input.value.length, input.value.length);
      }
    }
  }

  function bindMainInteractions(main) {
    main.querySelectorAll(".js-copy").forEach((button) => {
      button.addEventListener("click", () => copyText(button.dataset.prompt));
    });

    main.querySelectorAll(".js-open-onboard").forEach((button) => {
      button.addEventListener("click", () => openOnboardingModal("ingest"));
    });

    main.querySelectorAll("[data-go-tab]").forEach((button) => {
      button.addEventListener("click", () => setTab(button.dataset.goTab));
    });

    main.querySelectorAll("[data-cwmode]").forEach((button) => {
      button.addEventListener("click", () => {
        state.cwMode = button.dataset.cwmode;
        renderMain();
      });
    });

    main.querySelectorAll("[data-vid]").forEach((button) => {
      button.addEventListener("click", () => {
        state.selectedVideoId = button.dataset.vid;
        state.trSearch = "";
        renderMain();
      });
    });

    main.querySelectorAll("[data-cwpage]").forEach((button) => {
      button.addEventListener("click", () => {
        const course = state.data.courses.find((item) => item.id === state.selectedCourseId);
        const video = course ? activeVideoFor(course) : null;
        const pageCount = course && video ? pagesForVideo(course, video).length : 0;
        if (!video || !pageCount) return;
        const next = Math.max(0, Math.min(pageCount - 1, Number(button.dataset.cwpage) || 0));
        state.cwPageByVideo[video.id] = next;
        renderMain();
      });
    });

    main.querySelectorAll("[data-kpfilter]").forEach((button) => {
      button.addEventListener("click", () => {
        state.kpFilter = button.dataset.kpfilter;
        renderMain();
      });
    });

    main.querySelectorAll("[data-qfilter]").forEach((button) => {
      button.addEventListener("click", () => {
        state.quizFilter = button.dataset.qfilter;
        renderMain();
      });
    });

    main.querySelectorAll("[data-focus-kp]").forEach((button) => {
      button.addEventListener("click", () => {
        state.kpFilter = "weak";
        setTab("knowledge");
      });
    });

    main.querySelectorAll(".js-zoom").forEach((element) => {
      element.addEventListener("click", () => openLightbox(element.dataset.src, element.dataset.cap || "老师原版板书"));
      element.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          openLightbox(element.dataset.src, element.dataset.cap || "老师原版板书");
        }
      });
    });

    main.querySelectorAll(".js-kp-slider").forEach((slider) => {
      slider.addEventListener("input", () => {
        const value = Number(slider.value);
        slider.style.setProperty("--range", `${value}%`);
        const card = slider.closest(".kp-card");
        const label = card?.querySelector(".mastery-value");
        if (label) label.textContent = `${value}%`;
      });

      slider.addEventListener("change", async () => {
        const id = slider.dataset.kpid;
        const value = Number(slider.value);
        try {
          const response = await fetch(`/api/knowledge/${encodeURIComponent(id)}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ mastery_score: value }),
          });
          if (!response.ok) throw new Error("save failed");
          showToast(`掌握度已调整为 ${value}%`);
          await loadState(true);
        } catch (_) {
          showToast("掌握度暂时没保存成功，请稍后再试。");
        }
      });
    });

    const search = $("#tr-search-input");
    if (search) {
      search.addEventListener("input", (event) => {
        state.trSearch = event.target.value;
        clearTimeout(state.searchTimer);
        state.searchTimer = setTimeout(() => renderMain(), 140);
      });
    }
  }

  function renderAll() {
    if (!state.data) return;
    renderSidebar();
    renderTopbar();
    renderMain();
  }

  function setTab(tab) {
    state.activeTab = tab;
    state.showGuide = false;
    renderAll();
    const main = $("#main-content");
    if (main && window.scrollY > 120) main.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  /* ----------------------------------------------------------------------
     Modal, lightbox and sidebar controls
     ---------------------------------------------------------------------- */
  function updateBackgroundInert() {
    const shell = $(".app-shell");
    if (!shell) return;
    const blocked = Boolean(state.activeModal || $("#lightbox.is-open"));
    if (blocked) shell.setAttribute("inert", "");
    else shell.removeAttribute("inert");
  }

  function openModal(id, focusSelector) {
    const modal = document.getElementById(id);
    if (!modal) return;
    if (state.activeModal && state.activeModal !== modal) closeModal(state.activeModal, false);
    state.lastFocused = document.activeElement;
    state.activeModal = modal;
    modal.classList.add("is-open");
    modal.setAttribute("aria-hidden", "false");
    document.body.classList.add("modal-open");
    updateBackgroundInert();
    setTimeout(() => {
      const target = focusSelector ? modal.querySelector(focusSelector) : modal.querySelector("button, input, textarea, select, summary");
      target?.focus();
    }, 60);
  }

  function closeModal(modal, restoreFocus = true) {
    if (!modal) return;
    modal.classList.remove("is-open");
    modal.setAttribute("aria-hidden", "true");
    if (state.activeModal === modal) state.activeModal = null;
    if (!$(".modal-backdrop.is-open") && !$("#lightbox.is-open")) document.body.classList.remove("modal-open");
    updateBackgroundInert();
    if (restoreFocus && state.lastFocused && document.contains(state.lastFocused)) {
      setTimeout(() => state.lastFocused.focus(), 120);
    }
  }

  function openSidebar() {
    state.sidebarOpen = true;
    $("#sidebar")?.classList.add("is-open");
    $("#sidebar-scrim")?.classList.add("is-open");
    $("#btn-sidebar-toggle")?.setAttribute("aria-expanded", "true");
    document.body.classList.add("sidebar-open");
  }

  function closeSidebar() {
    state.sidebarOpen = false;
    $("#sidebar")?.classList.remove("is-open");
    $("#sidebar-scrim")?.classList.remove("is-open");
    $("#btn-sidebar-toggle")?.setAttribute("aria-expanded", "false");
    document.body.classList.remove("sidebar-open");
  }

  function openLightbox(src, caption) {
    const lightbox = $("#lightbox");
    const image = $("#lightbox-img");
    if (!lightbox || !image) return;
    state.lastFocused = document.activeElement;
    state.lightboxZoomed = false;
    $(".lightbox-card").classList.remove("is-zoomed");
    $("#lightbox-zoom span").textContent = "放大查看";
    image.src = src;
    image.alt = caption || "老师原版板书";
    $("#lightbox-caption").textContent = caption || "老师原版板书";
    lightbox.classList.add("is-open");
    lightbox.setAttribute("aria-hidden", "false");
    document.body.classList.add("modal-open");
    updateBackgroundInert();
    setTimeout(() => $("#lightbox-close")?.focus(), 60);
  }

  function closeLightbox() {
    const lightbox = $("#lightbox");
    if (!lightbox) return;
    lightbox.classList.remove("is-open");
    lightbox.setAttribute("aria-hidden", "true");
    $("#lightbox-img").removeAttribute("src");
    if (!$(".modal-backdrop.is-open")) document.body.classList.remove("modal-open");
    updateBackgroundInert();
    if (state.lastFocused && document.contains(state.lastFocused)) setTimeout(() => state.lastFocused.focus(), 120);
  }

  function trapFocus(event, container) {
    if (event.key !== "Tab" || !container) return;
    const focusable = $$("a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), summary, [tabindex]:not([tabindex='-1'])", container)
      .filter((element) => element.offsetParent !== null);
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  /* ----------------------------------------------------------------------
     Onboarding
     ---------------------------------------------------------------------- */
  const PRESET_SUBJECTS = [
    { name: "高等数学（上）", icon: "📐", category: "公共数学", color: "#4f6f5f" },
    { name: "线性代数", icon: "🔢", category: "公共数学", color: "#5b6f94" },
    { name: "概率论与数理统计", icon: "🎲", category: "公共数学", color: "#8a6f8f" },
    { name: "数据结构", icon: "💻", category: "计算机核心", color: "#4f6f5f" },
    { name: "大学物理", icon: "⚛️", category: "理工专业必修", color: "#a67c52" },
    { name: "中国近现代史纲要", icon: "📚", category: "公共政治 / 英语", color: "#a76358" },
  ];

  function extractCleanVideoInput(raw) {
    const text = String(raw || "").trim();
    if (!text) return { raw: "", url: "", label: "" };
    const match = text.match(/https?:\/\/[^\s"'<>）)]+/i);
    if (match) {
      let url = match[0];
      if (/bilibili\.com|b23\.tv/i.test(url)) {
        try {
          const parsed = new URL(url);
          if (/bilibili\.com\/video\//i.test(url)) {
            const episode = parsed.searchParams.get("p");
            const clean = new URL(`${parsed.origin}${parsed.pathname}`);
            if (episode) clean.searchParams.set("p", episode);
            url = clean.toString();
          }
        } catch (_) {}
        const episodeMatch = url.match(/[?&]p=(\d+)/i);
        return { raw: text, url, label: `已识别${episodeMatch ? `第 ${episodeMatch[1]} 集` : "B 站网课"}链接，分享文案已自动清理。` };
      }
      if (/douyin\.com/i.test(url)) return { raw: text, url, label: "已识别抖音视频链接。" };
      if (/youtube\.com|youtu\.be/i.test(url)) return { raw: text, url, label: "已识别视频链接。" };
      return { raw: text, url, label: "已识别网页视频链接。" };
    }
    if (/\.(mp4|mkv|mov|flv|webm)$/i.test(text) || /^[a-z]:\\/i.test(text) || text.startsWith("/")) {
      return { raw: text, url: text, label: "已识别本地视频文件。" };
    }
    return { raw: text, url: text, label: "没有检测到网址，会按你输入的内容原样生成。" };
  }

  function buildOnboardingPrompt() {
    const courseName = ($("#onboard-course-input")?.value || "").trim() || "高等数学（上）";
    const examDate = ($("#onboard-exam-input")?.value || "").trim();
    const parsed = extractCleanVideoInput($("#onboard-url-input")?.value || "");
    const hint = $("#onboard-url-hint");
    if (hint) {
      hint.textContent = parsed.label || "暂时没有链接也没关系，留空也能生成模板。";
      hint.classList.toggle("detected", Boolean(parsed.label));
    }

    const examPart = examDate ? `，期末考试日期是 ${examDate}` : "";
    const linkPart = parsed.url || "[在这里粘贴网课链接]";
    const prompt = `请帮我学一下这节网课：${linkPart}，归类到《${courseName}》${examPart}。先读老师原版板书和讲课内容，对照板书修正语音错别字，然后把本节课核心总结、带板书的图文课件、逐段精校讲义、期末必考点和 3 道分层练习题全部发到我的复习软件里。`;
    const preview = $("#onboard-prompt-preview");
    if (preview) preview.textContent = prompt;
    return { prompt, courseName, examDate, parsed };
  }

  function renderOnboardingChips(selectedName) {
    const wrap = $("#onboard-course-chips");
    if (!wrap) return;
    const existing = (state.data?.courses || []).map((course) => ({ name: course.name, exam_date: course.exam_date || "", isExisting: true }));
    const seen = new Set(existing.map((course) => course.name));
    const chips = [...existing, ...PRESET_SUBJECTS.filter((preset) => !seen.has(preset.name)).map((preset) => ({ ...preset, exam_date: "", isExisting: false }))].slice(0, 8);
    wrap.innerHTML = chips.map((chip) => `<button class="course-chip${chip.name === selectedName ? " active" : ""}" type="button" data-cname="${esc(chip.name)}" data-cexam="${esc(chip.exam_date || "")}">${esc(chip.name)}${chip.isExisting ? " · 已有" : ""}</button>`).join("");
    wrap.querySelectorAll(".course-chip").forEach((button) => {
      button.addEventListener("click", () => {
        $("#onboard-course-input").value = button.dataset.cname;
        if (button.dataset.cexam) $("#onboard-exam-input").value = button.dataset.cexam;
        renderOnboardingChips(button.dataset.cname);
        buildOnboardingPrompt();
      });
    });
  }

  function openOnboardingModal(mode = "welcome") {
    const modal = $("#modal-onboarding");
    if (!modal) return;
    const hasVideos = (state.data?.videos?.length || 0) > 0;
    $("#onboard-title").textContent = mode === "welcome" || !hasVideos ? "3 步，开始安安静静地期末复习" : "把新网课发给 AI 学习";
    $("#onboard-subtitle").textContent = mode === "welcome" || !hasVideos
      ? "选好科目，贴上网课链接。剩下的整理、排版和同步，交给 AI。"
      : "选好归属科目，粘贴新的一集网课链接，学完后会自动同步到对应科目。";
    $("#onboard-status-text").textContent = "本地运行正常 · 内容会自动同步";

    const activeCourse = (state.data?.courses || []).find((course) => course.id === state.selectedCourseId) || state.data?.courses?.[0];
    const defaultName = activeCourse?.name || "高等数学（上）";
    $("#onboard-course-input").value = defaultName;
    $("#onboard-exam-input").value = activeCourse?.exam_date || "";
    $("#onboard-url-input").value = "";
    $("#onboard-after-copy").classList.remove("is-visible");
    $("#btn-onboard-copy span").textContent = "一键复制，发给 AI";
    $("#onboard-dont-show").checked = localStorage.getItem("cm_onboarded_v1") === "1";

    renderOnboardingChips(defaultName);
    buildOnboardingPrompt();
    openModal("modal-onboarding", "#onboard-course-input");
  }

  function closeOnboardingModal(remember = false) {
    closeModal($("#modal-onboarding"));
    if (remember || $("#onboard-dont-show")?.checked) localStorage.setItem("cm_onboarded_v1", "1");
  }

  function maybeAutoOpenOnboarding() {
    const params = new URLSearchParams(window.location.search);
    const forceWelcome = params.get("welcome") === "1" || params.get("onboarding") === "1";
    const hasDismissed = localStorage.getItem("cm_onboarded_v1") === "1";
    const hasAnyVideo = (state.data?.videos?.length || 0) > 0;
    if (forceWelcome || (!hasDismissed && !hasAnyVideo)) {
      openOnboardingModal("welcome");
      if (forceWelcome && window.history?.replaceState) {
        window.history.replaceState({}, "", window.location.pathname + window.location.hash);
      }
    }
  }

  /* ----------------------------------------------------------------------
     Health check
     ---------------------------------------------------------------------- */
  const FRIENDLY_CHECK_MAP = [
    { match: "Node.js", name: "基础运行环境", okText: "已就绪，可以正常启动软件与保存笔记。" },
    { match: "FFmpeg", name: "高清板书截图工具", okText: "已就绪，可以清晰截出老师板书和公式。" },
    { match: "yt-dlp", name: "网课视频读取工具", okText: "已就绪，可以读取 B 站等多集网课。" },
    { match: "Popost", name: "板书整理与语音转写", okText: "已就绪，可以提取老师原版板书与讲课内容。" },
    { match: "SQLite", name: "本地笔记存储", okText: "已就绪，课件、错题和学习进度都保存在本机。" },
    { match: "MCP", name: "AI 自动同步", okText: "已打通，AI 整理好课件和批改完题目会自动发到这里。" },
    { match: "本地学习", name: "复习软件页面服务", okText: "正在运行，浏览器打开即可随时查看。" },
  ];

  function friendlyCheckInfo(check) {
    const found = FRIENDLY_CHECK_MAP.find((item) => String(check.name || "").includes(item.match));
    if (!found) {
      return {
        name: "功能组件",
        detail: check.ok && !check.warning ? "这项功能已准备好。" : "这项功能还没准备好，可以请 AI 助手帮你检查。",
      };
    }
    return {
      name: found.name,
      detail: check.ok && !check.warning ? found.okText : "这项功能还没准备好，可以请 AI 助手帮你检查。",
    };
  }

  async function openDoctorModal() {
    openModal("modal-doctor");
    const body = $("#doctor-body");
    body.innerHTML = `<div class="muted" style="font-size:11px;padding:12px 0;">正在逐项检查软件功能是否正常…</div>`;
    try {
      const response = await fetch("/api/doctor");
      const report = await response.json();
      const ok = Boolean(report.ok);
      body.innerHTML = `<div class="doctor-summary${ok ? "" : " warning"}">${icon(ok ? "check-circle" : "alert")}<span>${ok ? "全部功能正常，可以放心复习。" : "有几项功能还没准备好。"}（正常 ${report.passed} 项${report.failed ? ` / 待处理 ${report.failed} 项` : ""}）</span></div>
        ${(report.checks || []).map((check) => {
          const info = friendlyCheckInfo(check);
          const warning = !check.ok || check.warning;
          return `<div class="doctor-row"><span class="doctor-icon${warning ? " warning" : ""}">${icon(warning ? "alert" : "check")}</span><span class="doctor-copy"><strong>${esc(info.name)}</strong><span>${esc(info.detail)}</span></span></div>`;
        }).join("")}`;
    } catch (_) {
      body.innerHTML = `<div class="doctor-summary warning">${icon("alert")}<span>暂时没能完成检查，请稍后再试一次。</span></div>`;
    }
  }

  /* ----------------------------------------------------------------------
     Global controls
     ---------------------------------------------------------------------- */
  function bindGlobals() {
    $("#btn-theme-toggle")?.addEventListener("click", () => {
      const current = document.documentElement.getAttribute("data-theme") || "light";
      applyTheme(current === "light" ? "dark" : "light");
    });

    $$(".tab-btn").forEach((button) => {
      button.addEventListener("click", () => setTab(button.dataset.tab));
    });

    const openGuide = () => {
      state.showGuide = true;
      renderAll();
    };
    $("#btn-open-guide")?.addEventListener("click", openGuide);
    $("#btn-topbar-guide")?.addEventListener("click", openGuide);
    $("#brand-home")?.addEventListener("click", (event) => {
      event.preventDefault();
      state.showGuide = false;
      if (!state.selectedCourseId) state.showGuide = true;
      state.activeTab = "overview";
      closeSidebar();
      renderAll();
    });

    $("#btn-sidebar-toggle")?.addEventListener("click", () => state.sidebarOpen ? closeSidebar() : openSidebar());
    $("#sidebar-scrim")?.addEventListener("click", closeSidebar);

    $("#btn-open-onboarding")?.addEventListener("click", () => openOnboardingModal("ingest"));
    $("#modal-onboard-close")?.addEventListener("click", () => closeOnboardingModal(false));
    $("#btn-onboard-skip")?.addEventListener("click", () => closeOnboardingModal(true));
    $("#modal-onboarding")?.addEventListener("click", (event) => {
      if (event.target.id === "modal-onboarding") closeOnboardingModal(false);
    });
    $("#onboard-course-input")?.addEventListener("input", (event) => {
      renderOnboardingChips(event.target.value.trim());
      buildOnboardingPrompt();
    });
    $("#onboard-exam-input")?.addEventListener("change", buildOnboardingPrompt);
    $("#onboard-url-input")?.addEventListener("input", buildOnboardingPrompt);

    $("#btn-onboard-copy")?.addEventListener("click", async () => {
      const { prompt } = buildOnboardingPrompt();
      await copyText(prompt, "已复制好，快去粘贴发给 AI 助手吧。");
      $("#onboard-after-copy")?.classList.add("is-visible");
      $("#btn-onboard-copy span").textContent = "已复制，去发给 AI";
      localStorage.setItem("cm_onboarded_v1", "1");
    });

    $("#btn-onboard-create-course")?.addEventListener("click", async () => {
      const { courseName, examDate } = buildOnboardingPrompt();
      const preset = PRESET_SUBJECTS.find((item) => item.name === courseName);
      try {
        const response = await fetch("/api/courses", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: courseName,
            category: preset?.category || "专业必修",
            icon: preset?.icon || "📘",
            color: preset?.color || "#4f6f5f",
            exam_date: examDate || "",
          }),
        });
        const json = await response.json();
        if (!json.ok) {
          showToast(json.error || "科目暂时没创建成功，请稍后再试。");
          return;
        }
        state.selectedCourseId = json.course.id;
        state.showGuide = false;
        state.activeTab = "overview";
        showToast(`已建好科目：${json.course.name}`);
        await loadState(true);
        renderOnboardingChips(json.course.name);
      } catch (_) {
        showToast("科目暂时没创建成功，请稍后再试。");
      }
    });

    $("#btn-open-doctor")?.addEventListener("click", openDoctorModal);
    $("#btn-rerun-doctor")?.addEventListener("click", openDoctorModal);
    $("#modal-doctor-close")?.addEventListener("click", () => closeModal($("#modal-doctor")));
    $("#modal-doctor")?.addEventListener("click", (event) => {
      if (event.target.id === "modal-doctor") closeModal($("#modal-doctor"));
    });

    $("#lightbox-close")?.addEventListener("click", closeLightbox);
    $("#lightbox")?.addEventListener("click", (event) => {
      if (event.target.classList.contains("lightbox-backdrop") || event.target.id === "lightbox") closeLightbox();
    });
    $("#lightbox-zoom")?.addEventListener("click", () => {
      state.lightboxZoomed = !state.lightboxZoomed;
      $(".lightbox-card").classList.toggle("is-zoomed", state.lightboxZoomed);
      $("#lightbox-zoom span").textContent = state.lightboxZoomed ? "还原大小" : "放大查看";
    });

    const openCourseModal = () => openModal("modal-course", "input[name='name']");
    const closeCourseModal = () => closeModal($("#modal-course"));
    $("#btn-new-course")?.addEventListener("click", openCourseModal);
    $("#modal-course-close")?.addEventListener("click", closeCourseModal);
    $("#btn-cancel-course")?.addEventListener("click", closeCourseModal);
    $("#modal-course")?.addEventListener("click", (event) => {
      if (event.target.id === "modal-course") closeCourseModal();
    });

    $("#form-new-course")?.addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      const payload = Object.fromEntries(new FormData(form).entries());
      try {
        const response = await fetch("/api/courses", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        const json = await response.json();
        if (!json.ok) {
          showToast(json.error || "科目暂时没添加成功，请稍后再试。");
          return;
        }
        closeCourseModal();
        form.reset();
        state.selectedCourseId = json.course.id;
        state.showGuide = false;
        state.activeTab = "overview";
        showToast(`已添加科目：${json.course.name}`);
        await loadState(true);
      } catch (_) {
        showToast("科目暂时没添加成功，请稍后再试。");
      }
    });

    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        if ($("#lightbox.is-open")) closeLightbox();
        else if (state.activeModal) closeModal(state.activeModal);
        else if (state.sidebarOpen) closeSidebar();
        return;
      }

      if (state.activeModal) {
        trapFocus(event, state.activeModal.querySelector(".modal-card"));
      } else if ($("#lightbox.is-open")) {
        trapFocus(event, $(".lightbox-card"));
      } else if (state.sidebarOpen) {
        trapFocus(event, $("#sidebar"));
      } else if (state.activeTab === "courseware" && !state.showGuide) {
        const course = state.data?.courses?.find((item) => item.id === state.selectedCourseId);
        const video = course ? activeVideoFor(course) : null;
        const pageCount = course && video ? pagesForVideo(course, video).length : 0;
        if (!video || !pageCount) return;
        const current = currentPageIndex(video, pageCount);
        if (event.key === "ArrowRight" && current < pageCount - 1) {
          event.preventDefault();
          state.cwPageByVideo[video.id] = current + 1;
          renderMain();
        } else if (event.key === "ArrowLeft" && current > 0) {
          event.preventDefault();
          state.cwPageByVideo[video.id] = current - 1;
          renderMain();
        }
      }
    });

    window.addEventListener("resize", () => {
      if (window.innerWidth > 900 && state.sidebarOpen) closeSidebar();
    }, { passive: true });
  }

  initTheme();
  bindGlobals();
  loadState(false);
  connectSSE();
})();

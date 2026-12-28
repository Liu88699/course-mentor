(function () {
  const state = {
    data: null,
    selectedCourseId: null,
    activeTab: 'overview',
    showGuide: false,
    cwMode: 'ai', // 'ai' | 'raw'
    selectedVideoId: 'all',
    kpFilter: 'all',
    quizFilter: 'all',
    trSearch: ''
  };

  // =========================================================================
  // Theme Handling (Light First Default + Soft Dark Mode)
  // =========================================================================
  function initTheme() {
    const saved = localStorage.getItem('cm_theme') || 'light';
    applyTheme(saved);
  }
  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('cm_theme', theme);
    const icon = document.getElementById('theme-icon');
    const label = document.getElementById('theme-label');
    if (theme === 'dark') {
      icon.textContent = '☀️';
      label.textContent = '白天';
    } else {
      icon.textContent = '🌙';
      label.textContent = '黑夜';
    }
  }

  // =========================================================================
  // Helpers
  // =========================================================================
  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function fmtTime(sec) {
    const t = Math.max(0, Math.floor(Number(sec) || 0));
    const h = Math.floor(t / 3600);
    const m = Math.floor((t % 3600) / 60);
    const s = t % 60;
    const p = n => String(n).padStart(2, '0');
    return h > 0 ? `${p(h)}:${p(m)}:${p(s)}` : `${p(m)}:${p(s)}`;
  }

  function daysUntil(dateStr) {
    if (!dateStr) return null;
    const target = new Date(dateStr + 'T00:00:00');
    if (Number.isNaN(target.getTime())) return null;
    return Math.ceil((target.getTime() - Date.now()) / 86400000);
  }

  function renderMarkdownLight(md) {
    if (!md) return '';
    const lines = String(md).split(/\r?\n/);
    let html = '';
    let inUl = false;
    for (const raw of lines) {
      const line = raw.trim();
      if (!line) {
        if (inUl) { html += '</ul>'; inUl = false; }
        continue;
      }
      const formatted = esc(line)
        .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
        .replace(/`([^`]+)`/g, '<code style="background:var(--code-bg);padding:1px 5px;border-radius:4px;">$1</code>');
      if (/^[-*•]\s+/.test(line)) {
        if (!inUl) { html += '<ul>'; inUl = true; }
        html += `<li>${formatted.replace(/^[-*•]\s+/, '')}</li>`;
      } else {
        if (inUl) { html += '</ul>'; inUl = false; }
        html += `<p>${formatted}</p>`;
      }
    }
    if (inUl) html += '</ul>';
    return html;
  }

  function renderMathIn(el) {
    if (!el || typeof window.renderMathInElement !== 'function') return;
    try {
      window.renderMathInElement(el, {
        delimiters: [
          { left: '$$', right: '$$', display: true },
          { left: '\\[', right: '\\]', display: true },
          { left: '$', right: '$', display: false },
          { left: '\\(', right: '\\)', display: false }
        ],
        throwOnError: false
      });
    } catch {}
  }

  function showToast(msg) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => el.classList.add('hidden'), 3200);
  }

  async function copyText(text, okMsg = '已复制好，直接粘贴发给你的 AI 助手就行！') {
    try {
      await navigator.clipboard.writeText(text);
      showToast(okMsg);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      showToast(okMsg);
    }
  }

  function statusMeta(st) {
    if (st === 'mastered') return { label: '已掌握', cls: 'pill-green', color: 'var(--green)' };
    if (st === 'learning') return { label: '巩固中', cls: 'pill-amber', color: 'var(--amber)' };
    if (st === 'weak') return { label: '薄弱项', cls: 'pill-red', color: 'var(--red)' };
    return { label: '还没学', cls: 'pill-muted', color: 'var(--text-muted)' };
  }

  function weightMeta(w) {
    if (w === 'must_exam') return { label: '🔥 必考', cls: 'pill-red' };
    if (w === 'high_freq') return { label: '⚡ 常考', cls: 'pill-amber' };
    return { label: '📌 基础', cls: 'pill-blue' };
  }

  function courseStats(courseId) {
    const d = state.data;
    const videos = d.videos.filter(v => v.course_id === courseId);
    const kps = d.knowledgePoints.filter(k => k.course_id === courseId);
    const cw = d.courseware.filter(c => c.course_id === courseId);
    const quizzes = d.quizzes.filter(q => q.course_id === courseId);
    const attempts = d.attempts.filter(a => a.course_id === courseId);
    const reports = d.reports.filter(r => r.course_id === courseId);
    const avgMastery = kps.length
      ? Math.round(kps.reduce((sum, k) => sum + (k.mastery_score || 0), 0) / kps.length)
      : (reports[0]?.overall_mastery || 0);
    return { videos, kps, cw, quizzes, attempts, reports, avgMastery };
  }

  // =========================================================================
  // Data Fetching & Live Auto-Refresh
  // =========================================================================
  let onboardingAutoChecked = false;
  async function loadState(preserveSelection = true) {
    const res = await fetch('/api/state');
    const json = await res.json();
    state.data = json;
    if (!preserveSelection || !state.selectedCourseId || !json.courses.some(c => c.id === state.selectedCourseId)) {
      state.selectedCourseId = json.courses[0]?.id || null;
      if (!state.selectedCourseId) state.showGuide = true;
    }
    renderAll();
    if (!onboardingAutoChecked) {
      onboardingAutoChecked = true;
      maybeAutoOpenOnboarding();
    }
  }

  function connectSSE() {
    const es = new EventSource('/api/events');
    es.addEventListener('connected', () => {
      document.getElementById('mcp-pill-text').textContent = '已连上 AI 助手';
    });
    es.addEventListener('sync', async (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        await loadState(true);
        if (msg.activity?.title) {
          showToast(`✨ AI 刚更新了内容：${msg.activity.title}`);
        }
      } catch {}
    });
    es.onerror = () => {
      document.getElementById('mcp-pill-text').textContent = '正在重新连接...';
    };
  }

  // =========================================================================
  // Render Sidebar & Topbar
  // =========================================================================
  function renderSidebar() {
    const list = document.getElementById('course-list');
    const courses = state.data?.courses || [];
    if (courses.length === 0) {
      list.innerHTML = `<div style="padding:14px 8px;font-size:12.5px;color:var(--text-muted);line-height:1.6;">
        还没有科目。<br>点上面「＋ 加科目」，或者直接把网课链接发给 AI，会自动帮你建好！
      </div>`;
    } else {
      list.innerHTML = courses.map(c => {
        const st = courseStats(c.id);
        const days = daysUntil(c.exam_date);
        const isActive = !state.showGuide && state.selectedCourseId === c.id;
        return `<button class="course-item${isActive ? ' active' : ''}" data-course="${esc(c.id)}">
          <div class="ci-top">
            <div class="ci-ico" style="background:${esc(c.color)}18;color:${esc(c.color)};">${esc(c.icon || '📘')}</div>
            <div class="ci-info">
              <div class="ci-name">${esc(c.name)}</div>
              <div class="ci-meta">
                <span>${esc(c.category || '必修')} · ${st.videos.length} 节课</span>
                <span style="font-weight:700;color:${esc(c.color)};">${st.avgMastery}%</span>
              </div>
            </div>
          </div>
          <div class="ci-bar"><div class="ci-bar-fill" style="width:${st.avgMastery}%;background:${esc(c.color)};"></div></div>
          ${days !== null ? `<div style="font-size:10.5px;color:var(--text-muted);margin-top:5px;">距期末 ${days >= 0 ? days + ' 天' : '已结束'}</div>` : ''}
        </button>`;
      }).join('');
    }

    document.getElementById('btn-open-guide').classList.toggle('active', state.showGuide);

    list.querySelectorAll('.course-item').forEach(btn => {
      btn.addEventListener('click', () => {
        state.selectedCourseId = btn.dataset.course;
        state.showGuide = false;
        state.selectedVideoId = 'all';
        renderAll();
      });
    });
  }

  function renderTopbar() {
    const tabs = document.getElementById('course-tabs');
    const iconEl = document.querySelector('.active-icon');
    const nameEl = document.getElementById('active-course-name');
    const metaEl = document.getElementById('active-course-meta');

    if (state.showGuide || !state.selectedCourseId) {
      tabs.classList.add('hidden');
      iconEl.textContent = '📖';
      nameEl.textContent = '使用教程与提问模板';
      metaEl.textContent = '简单明了：你给 AI 发什么，软件里就会自动出现什么';
      return;
    }

    tabs.classList.remove('hidden');
    const course = state.data.courses.find(c => c.id === state.selectedCourseId);
    const st = courseStats(course.id);
    const days = daysUntil(course.exam_date);
    iconEl.textContent = course.icon || '📘';
    iconEl.style.background = `${course.color || '#2563EB'}18`;
    nameEl.textContent = course.name;
    metaEl.textContent = [
      course.category || '必修课',
      `${st.videos.length} 节网课`,
      `${st.kps.length} 个考点`,
      `总体掌握 ${st.avgMastery}%`,
      days !== null ? `距期末 ${days} 天` : ''
    ].filter(Boolean).join(' · ');

    document.querySelectorAll('.tab-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.tab === state.activeTab);
    });
  }

  // =========================================================================
  // Tab 1: Overview & Chapter Mastery
  // =========================================================================
  function renderOverview(course) {
    const st = courseStats(course.id);
    const wrongCount = st.attempts.filter(a => a.is_wrong).length;
    const mustCount = st.kps.filter(k => k.exam_weight === 'must_exam').length;
    const masteredCount = st.kps.filter(k => k.status === 'mastered').length;
    const kfTotal = state.data.keyframes.filter(k => st.videos.some(v => v.id === k.video_id)).length;

    const chapters = new Map();
    for (const kp of st.kps) {
      if (!chapters.has(kp.chapter)) chapters.set(kp.chapter, []);
      chapters.get(kp.chapter).push(kp);
    }

    const chapterRows = chapters.size === 0
      ? `<div class="empty-box">
          <div style="margin-bottom:12px;">这门课还没导入网课。点下面按钮贴上网课链接发给 AI，它学完后会自动把每一章的考点和进度发到这里！</div>
          <button class="btn-primary js-open-onboard">📥 粘贴网课链接，发给 AI 开始学</button>
        </div>`
      : [...chapters.entries()].map(([ch, list]) => {
          const avg = Math.round(list.reduce((a, b) => a + (b.mastery_score || 0), 0) / list.length);
          const barColor = avg >= 80 ? 'var(--green)' : avg >= 45 ? 'var(--amber)' : 'var(--red)';
          const status = avg >= 80 ? 'mastered' : avg >= 45 ? 'learning' : avg > 0 ? 'weak' : 'unstarted';
          const sm = statusMeta(status);
          return `<div class="chapter-bar-row">
            <div class="cbr-top">
              <span>${esc(ch)} <span class="pill ${sm.cls}" style="margin-left:6px;">${sm.label}</span></span>
              <span style="color:${barColor};">${avg}%（${list.filter(x => x.status === 'mastered').length}/${list.length} 个考点已掌握）</span>
            </div>
            <div class="progress-track"><div class="progress-fill" style="width:${avg}%;background:${barColor};"></div></div>
          </div>`;
        }).join('');

    const courseActs = state.data.activities.filter(a => !a.course_id || a.course_id === course.id).slice(0, 8);
    const actHtml = courseActs.length === 0
      ? `<div style="font-size:13px;color:var(--text-muted);">AI 整理好课件或批改完题目后，记录会自动出现在这里。</div>`
      : courseActs.map(a => `<div class="activity-item">
          <div style="flex:1;">
            <div style="font-weight:700;">${esc(humanizeActivity(a.title))}</div>
            ${a.detail ? `<div style="color:var(--text-muted);margin-top:2px;">${esc(humanizeActivity(a.detail))}</div>` : ''}
          </div>
          <div class="act-time">${esc((a.created_at || '').slice(5, 16).replace('T', ' '))}</div>
        </div>`).join('');

    const quickPrompt = `帮我看看《${course.name}》现在哪块最薄弱、有哪些错题，挑最容易考的地方一步步教我，然后出 2 道期末题给我练手。`;

    return `
      <div class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-label">这门课的总体掌握度</div>
          <div class="kpi-val" style="color:${esc(course.color || 'var(--accent)')};">${st.avgMastery}%</div>
          <div class="kpi-sub">已掌握 ${masteredCount} / ${st.kps.length} 个核心考点</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">已学网课与板书</div>
          <div class="kpi-val">${st.videos.length} 节</div>
          <div class="kpi-sub">存了 ${kfTotal} 张老师板书截图 · ${st.cw.length} 页重点课件</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">老师划的必考点</div>
          <div class="kpi-val" style="color:var(--amber);">${mustCount} 处</div>
          <div class="kpi-sub">每条都标了老师在视频第几分钟讲的</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">错题本待消灭</div>
          <div class="kpi-val" style="color:${wrongCount > 0 ? 'var(--red)' : 'var(--green)'};">${wrongCount} 题</div>
          <div class="kpi-sub">题库共 ${st.quizzes.length} 题 · 已批改 ${st.attempts.length} 次</div>
        </div>
      </div>

      <div class="two-col">
        <div class="section-card">
          <div class="section-head">
            <div>
              <h2>📚 每一章的掌握进度</h2>
              <div class="section-desc">你每次让 AI 带学或批改完题目，这里的掌握度都会自动更新</div>
            </div>
            <button class="btn-primary btn-copy-prompt" data-prompt="${esc(quickPrompt)}">💬 复制“开始复习这门课”</button>
          </div>
          ${chapterRows}
        </div>

        <div class="section-card">
          <div class="section-head">
            <div>
              <h2>⚡ 最近更新记录</h2>
              <div class="section-desc">AI 每次帮整理课件、批改打分和写报告，都会显示在这里</div>
            </div>
          </div>
          ${actHtml}
        </div>
      </div>
    `;
  }

  function humanizeActivity(text) {
    return String(text || '')
      .replace(/原生入库：/g, '已保存网课原版笔记：')
      .replace(/原片分镜/g, '老师板书截图')
      .replace(/（零AI污染）/g, '（原版内容，未改写）')
      .replace(/创建课程空间：/g, '新建科目：')
      .replace(/更新课程：/g, '更新科目：');
  }

  // =========================================================================
  // Tab 2: Courseware + Original Lecture Notes
  // =========================================================================
  function renderCourseware(course) {
    const st = courseStats(course.id);
    const playlists = state.data.playlists.filter(p => p.course_id === course.id);
    const videos = st.videos;

    if (videos.length === 0 && st.cw.length === 0) {
      const p = `帮我学一下这节网课：[粘贴B站或网课链接]，归类到《${course.name}》。先把老师板书截图和讲课内容读一遍，帮我总结成干净准确的重点课件、逐段精校讲义和必考点发到复习软件里。`;
      return `<div class="empty-box">
        <h3>《${esc(course.name)}》还没有导入网课</h3>
        <p>点下面按钮贴上你的 B 站 / 抖音网课链接，一键复制发给 AI，它看完后会把重点总结、带板书的课件和精校讲义自动发到这里。</p>
        <div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap;margin-top:14px;">
          <button class="btn-primary js-open-onboard">📥 粘贴网课链接发给 AI</button>
          <button class="btn-ghost btn-copy-prompt" data-prompt="${esc(p)}">📋 直接复制模板话术</button>
        </div>
      </div>`;
    }

    const activeVid = state.selectedVideoId === 'all' ? videos[0] : videos.find(v => v.id === state.selectedVideoId) || videos[0];
    const summaryObj = activeVid ? (state.data.videoSummaries || []).find(s => s.video_id === activeVid.id) : null;
    const notesList = activeVid ? (state.data.lectureNotes || []).filter(n => n.video_id === activeVid.id) : [];

    const videoSelector = videos.length > 0 ? `
      <div class="filter-row">
        <span style="font-size:12px;font-weight:700;color:var(--text-muted);">选择网课：</span>
        ${videos.map(v => {
          const pl = playlists.find(x => x.id === v.playlist_id);
          const isSel = activeVid && activeVid.id === v.id;
          return `<button class="filter-chip${isSel ? ' active' : ''}" data-vid="${esc(v.id)}">
            第 ${v.episode_index || 1} 集 · ${esc(v.chapter || v.title)} (${fmtTime(v.duration_sec)})
            ${pl && pl.instructor ? ` · ${esc(pl.instructor)}` : ''}
          </button>`;
        }).join('')}
      </div>` : '';

    let bodyHtml = '';
    if (state.cwMode === 'ai') {
      const pages = activeVid ? st.cw.filter(p => !p.video_id || p.video_id === activeVid.id) : st.cw;
      const askSummarize = `请结合《${course.name}》这节网课（${activeVid?.chapter || activeVid?.title || ''}）的老师板书截图和讲课内容，修正语音识别错别字，帮我重新总结一份本节课核心总览、分页图文课件和逐段精校讲义发到复习软件里。`;

      const fullExportText = [
        `# ${course.name} · ${activeVid?.chapter || activeVid?.title || ''}`,
        summaryObj ? `\n## 本节课核心总结\n${summaryObj.overview_md}\n` : '',
        summaryObj?.exam_focus?.length ? `## 期末必抓重点\n${summaryObj.exam_focus.map(x => `- ${x}`).join('\n')}\n` : '',
        ...pages.map(p => `\n## 第 ${p.page_index} 页：${p.section_title} (${fmtTime(p.start_sec)}-${fmtTime(p.end_sec)})\n${p.summary_md}\n${(p.key_formulas || []).map(f => `$$${f}$$`).join('\n')}`)
      ].filter(Boolean).join('\n');

      const summaryCard = summaryObj ? `
        <section class="section-card" style="border-left:4px solid var(--accent);background:linear-gradient(135deg,var(--bg-card),var(--accent-soft));">
          <div class="section-head">
            <div>
              <h2>📌 本节课 AI 核心总结</h2>
              <div class="section-desc">结合老师完整板书截图与讲课内容提炼，已修正语音同音错别字，只留干货</div>
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              <button class="btn-ghost btn-copy-prompt" data-prompt="${esc(fullExportText)}">📋 复制整份课件</button>
              <button class="btn-icon-sm btn-copy-prompt" data-prompt="${esc(askSummarize)}">✨ 让 AI 重新总结</button>
            </div>
          </div>
          <div class="md-body">${renderMarkdownLight(summaryObj.overview_md)}</div>
          ${(summaryObj.exam_focus && summaryObj.exam_focus.length) ? `
            <div style="margin-top:12px;display:flex;gap:8px;flex-wrap:wrap;">
              ${summaryObj.exam_focus.map(f => `<span class="pill pill-amber">🔥 ${esc(f)}</span>`).join('')}
            </div>` : ''}
        </section>
      ` : '';

      if (pages.length === 0) {
        bodyHtml = `<div class="empty-box">
          <h3>老师的板书截图已经准备好了</h3>
          <p>语音转文字容易把数学/专业词听错，直接复制下面这句话发给 AI，它会结合板书截图替你总结成干净准确的课件发到这里。</p>
          <button class="btn-primary btn-copy-prompt" data-prompt="${esc(askSummarize)}">✨ 复制话术，让 AI 总结并出课件</button>
        </div>`;
      } else {
        bodyHtml = summaryCard + pages.map(p => `
          <article class="slide-card">
            ${p.image_path ? `
              <div class="slide-media js-zoom" data-src="${esc(p.image_path)}" data-cap="${esc(p.section_title)} · 视频 ${fmtTime(p.start_sec)}-${fmtTime(p.end_sec)}">
                <img src="${esc(p.image_path)}" alt="${esc(p.section_title)}" loading="lazy" />
                <span class="slide-ts-badge">老师原版板书 · ${fmtTime(p.start_sec)} – ${fmtTime(p.end_sec)}</span>
              </div>` : `
              <div class="slide-media" style="background:var(--bg-subtle);padding:32px;text-align:center;color:var(--text-muted);cursor:default;">
                📝 重点文字卡片
              </div>`}
            <div class="slide-body">
              <h3>
                <span class="pill pill-blue">第 ${p.page_index} 页</span>
                <span>${esc(p.section_title)}</span>
                ${p.is_extension ? '<span class="pill pill-violet">课外补充</span>' : '<span class="pill pill-green">紧扣原课</span>'}
              </h3>
              <div class="md-body">${renderMarkdownLight(p.summary_md)}</div>
              ${(p.key_formulas && p.key_formulas.length) ? `
                <div class="formula-box">
                  <div style="font-size:11.5px;font-weight:700;color:var(--accent);margin-bottom:4px;">📐 这一页的核心公式</div>
                  ${p.key_formulas.map(f => `<div class="formula-item">$$${f}$$</div>`).join('')}
                </div>` : ''}
            </div>
          </article>
        `).join('');
      }
    } else {
      const kfs = activeVid ? state.data.keyframes.filter(k => k.video_id === activeVid.id) : [];
      const q = state.trSearch.trim().toLowerCase();
      const filteredNotes = q
        ? notesList.filter(n => (n.topic + ' ' + n.content_md).toLowerCase().includes(q))
        : notesList;
      const askNotes = `请结合《${course.name}》这节网课（${activeVid?.chapter || activeVid?.title || ''}）的 老师板书截图，把整节课按时间段总结成干净、无语音错别字的逐段精校讲义并更新到软件里。`;

      bodyHtml = `
        <div class="purity-banner">
          <span style="font-size:20px;">✨</span>
          <div>
            <strong>真实板书截图 + AI 结合板书纠错总结</strong>：
            原始语音转文字容易把数学和专业名词听错，所以这里只展示<strong>高清原版板书截图</strong>与 <strong>AI 对照板书核对后的干净讲义</strong>，紧扣原课、方便直接背诵复习。
          </div>
        </div>

        <div class="section-card">
          <div class="section-head">
            <div>
              <h2>🖼️ 老师完整板书 / PPT 截图（共 ${kfs.length} 张）</h2>
              <div class="section-desc">点任意一张图片就能高清放大看公式和手写板书</div>
            </div>
          </div>
          <div class="kf-grid">
            ${kfs.map(k => `
              <div class="kf-card js-zoom" data-src="${esc(k.image_path)}" data-cap="第 ${k.shot_index} 张板书 · 视频第 ${fmtTime(k.timestamp_sec)}">
                <img src="${esc(k.image_path)}" alt="第 ${k.shot_index} 张板书" loading="lazy" />
                <div class="kf-meta">
                  <span>第 ${k.shot_index} 张板书</span>
                  <span>⏱ ${fmtTime(k.timestamp_sec)}</span>
                </div>
              </div>
            `).join('')}
          </div>
        </div>

        <div class="section-card">
          <div class="section-head">
            <div>
              <h2>📝 AI 逐段总结讲义（共 ${notesList.length} 节${q ? `，找到 ${filteredNotes.length} 节` : ''}）</h2>
              <div class="section-desc">AI 已结合上方老师板书修正所有同音错别字，保留每段对应时间点，可直接搜关键词</div>
            </div>
            <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
              <input id="tr-search-input" class="search-input" placeholder="🔍 搜本节课知识点关键词..." value="${esc(state.trSearch)}" />
              <button class="btn-icon-sm btn-copy-prompt" data-prompt="${esc(askNotes)}">✨ 让 AI 重新总结讲义</button>
            </div>
          </div>
          ${notesList.length === 0
            ? `<div class="empty-box">
                <p>还没有生成本节课的 AI 精校讲义。</p>
                <button class="btn-primary btn-copy-prompt" data-prompt="${esc(askNotes)}">📋 复制话术，让 AI 结合板书总结讲义</button>
              </div>`
            : (filteredNotes.length === 0
              ? `<div style="padding:20px;text-align:center;color:var(--text-muted);">没找到包含“${esc(state.trSearch)}”的讲义段落</div>`
              : `<div class="transcript-list" style="max-height:none;">
                  ${filteredNotes.map(n => `<div class="tr-row" style="grid-template-columns:110px 1fr;padding:12px 16px;">
                    <div class="tr-time">${fmtTime(n.start_sec)} – ${fmtTime(n.end_sec)}</div>
                    <div>
                      <div style="font-weight:800;font-size:14px;color:var(--text-main);margin-bottom:4px;">${esc(n.topic)}</div>
                      <div class="md-body" style="font-size:13.5px;">${renderMarkdownLight(n.content_md)}</div>
                    </div>
                  </div>`).join('')}
                </div>`)}
        </div>
      `;
    }

    return `
      <div class="section-card" style="padding:14px 18px;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;">
          <div class="seg-switch">
            <button class="seg-btn${state.cwMode === 'ai' ? ' active' : ''}" data-cwmode="ai">✨ AI 重点课件与总结（${st.cw.length} 页）</button>
            <button class="seg-btn${state.cwMode === 'raw' ? ' active' : ''}" data-cwmode="raw">🖼️ 完整板书与逐段讲义（${notesList.length} 节）</button>
          </div>
          ${activeVid?.source_url ? `<a href="${esc(activeVid.source_url)}" target="_blank" rel="noreferrer" class="btn-ghost" style="text-decoration:none;">🔗 打开原网课视频</a>` : ''}
        </div>
        ${videoSelector ? `<div style="margin-top:12px;">${videoSelector}</div>` : ''}
      </div>
      ${bodyHtml}
    `;
  }

  // =========================================================================
  // Tab 3: Knowledge Points & Mastery
  // =========================================================================
  function renderKnowledge(course) {
    const st = courseStats(course.id);
    const list = st.kps.filter(k => {
      if (state.kpFilter === 'must_exam') return k.exam_weight === 'must_exam';
      if (state.kpFilter === 'weak') return k.status === 'weak' || k.status === 'unstarted';
      if (state.kpFilter === 'mastered') return k.status === 'mastered';
      return true;
    });

    const filters = `
      <div class="filter-row">
        ${[
          ['all', `全部考点 (${st.kps.length})`],
          ['must_exam', `🔥 必考重点 (${st.kps.filter(x => x.exam_weight === 'must_exam').length})`],
          ['weak', `⚠️ 薄弱/还没学 (${st.kps.filter(x => x.status === 'weak' || x.status === 'unstarted').length})`],
          ['mastered', `✅ 已掌握 (${st.kps.filter(x => x.status === 'mastered').length})`]
        ].map(([k, lbl]) => `<button class="filter-chip${state.kpFilter === k ? ' active' : ''}" data-kpfilter="${k}">${lbl}</button>`).join('')}
      </div>
    `;

    if (list.length === 0) {
      return filters + `<div class="empty-box">这个分类下暂时没有考点。</div>`;
    }

    const grouped = new Map();
    for (const kp of list) {
      if (!grouped.has(kp.chapter)) grouped.set(kp.chapter, []);
      grouped.get(kp.chapter).push(kp);
    }

    return filters + [...grouped.entries()].map(([ch, pts]) => `
      <div class="section-card">
        <div class="section-head">
          <h2>📌 ${esc(ch)}（${pts.length} 个考点）</h2>
        </div>
        <div class="kp-grid">
          ${pts.map(kp => {
            const wm = weightMeta(kp.exam_weight);
            const sm = statusMeta(kp.status);
            const askPrompt = `请针对《${course.name} · ${kp.chapter}》里的「${kp.title}」一步步教我一遍，讲完出 1 道期末难度的题考考我，批改完把最新的掌握进度更新到软件里。`;
            return `<div class="kp-card">
              <div class="kp-head">
                <div class="kp-title">${esc(kp.title)}</div>
                <span class="pill ${wm.cls}">${wm.label}</span>
              </div>
              <div class="md-body" style="font-size:13px;">${renderMarkdownLight(kp.summary)}</div>
              ${kp.teacher_quote ? `<div class="teacher-quote">🎙️ <b>老师原话：</b>${esc(kp.teacher_quote)} ${kp.source_timestamp_sec ? `<span style="opacity:0.7;">(视频 ${fmtTime(kp.source_timestamp_sec)})</span>` : ''}</div>` : ''}
              <div class="kp-controls">
                <div style="display:flex;align-items:center;gap:8px;flex:1;">
                  <span class="pill ${sm.cls}">${sm.label} ${kp.mastery_score}%</span>
                  <input type="range" min="0" max="100" step="1" value="${kp.mastery_score}" class="js-kp-slider" data-kpid="${esc(kp.id)}" style="width:92px;" title="自己拖动调整熟练度" />
                </div>
                <button class="btn-icon-sm btn-copy-prompt" data-prompt="${esc(askPrompt)}">💬 让 AI 教我并考我</button>
              </div>
            </div>`;
          }).join('')}
        </div>
      </div>
    `).join('');
  }

  // =========================================================================
  // Tab 4: Quizzes & Mistake Notebook
  // =========================================================================
  function renderQuizzes(course) {
    const st = courseStats(course.id);
    const attemptsByQuiz = new Map();
    for (const a of st.attempts) {
      if (!attemptsByQuiz.has(a.quiz_id)) attemptsByQuiz.set(a.quiz_id, []);
      attemptsByQuiz.get(a.quiz_id).push(a);
    }

    const filtered = st.quizzes.filter(q => {
      const atts = attemptsByQuiz.get(q.id) || [];
      if (state.quizFilter === 'wrong') return atts.some(a => a.is_wrong);
      if (state.quizFilter === 'todo') return atts.length === 0;
      return true;
    });

    const diffLabel = d => d === 'exam' ? ['期末压轴', 'pill-red'] : d === 'medium' ? ['进阶巩固', 'pill-amber'] : ['基础夯实', 'pill-blue'];
    const typeLabel = t => ({ choice: '选择题', calculation: '计算题', proof: '证明题', short_answer: '简答/辨析' }[t] || '练习题');

    const headBar = `
      <div class="filter-row" style="justify-content:space-between;">
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          ${[
            ['all', `全部题目 (${st.quizzes.length})`],
            ['wrong', `📕 错题本 (${st.quizzes.filter(q => (attemptsByQuiz.get(q.id) || []).some(a => a.is_wrong)).length})`],
            ['todo', `📝 还没做 (${st.quizzes.filter(q => !(attemptsByQuiz.get(q.id) || []).length).length})`]
          ].map(([k, lbl]) => `<button class="filter-chip${state.quizFilter === k ? ' active' : ''}" data-qfilter="${k}">${lbl}</button>`).join('')}
        </div>
        <button class="btn-primary btn-copy-prompt" data-prompt="${esc(`按《${course.name}》网课里老师讲过的考点，再给我出 3 道由易到难的期末练习题，直接发到软件的题库里。`)}">✨ 让 AI 再出 3 道题</button>
      </div>
    `;

    if (filtered.length === 0) {
      return headBar + `<div class="empty-box">这里暂时没有题目。点右上角复制话术发给 AI，马上按网课考点给你出题！</div>`;
    }

    return headBar + filtered.map((q, idx) => {
      const [dl, dc] = diffLabel(q.difficulty);
      const atts = attemptsByQuiz.get(q.id) || [];
      const latest = atts[0];
      const shortPrompt = String(q.prompt_md || '').replace(/\s+/g, ' ').slice(0, 32);
      const askRetutor = `我在《${course.name}》里“${shortPrompt}...”这道题没太搞懂，请一步步引导我重做一遍，别直接甩完整答案，做完帮我打分并更新错题本。`;
      return `<article class="quiz-card">
        <div class="quiz-meta">
          <span class="pill pill-muted">第 ${idx + 1} 题 · ${esc(q.chapter)}</span>
          <span class="pill ${dc}">${dl}</span>
          <span class="pill pill-violet">${typeLabel(q.question_type)}</span>
          ${q.source_timestamp_sec ? `<span class="pill pill-muted">⏱ 老师讲到 ${fmtTime(q.source_timestamp_sec)}</span>` : ''}
          ${latest ? `<span class="pill ${latest.is_wrong ? 'pill-red' : 'pill-green'}">上次得分 ${latest.score}/${latest.max_score}</span>` : '<span class="pill pill-muted">还没做</span>'}
        </div>

        <div class="md-body" style="font-size:14.5px;color:var(--text-main);">${renderMarkdownLight(q.prompt_md)}</div>

        ${(q.options && q.options.length) ? `<div style="margin:10px 0;display:flex;flex-direction:column;gap:6px;">
          ${q.options.map(opt => `<div style="padding:8px 12px;border:1px solid var(--border);border-radius:8px;font-size:13.5px;background:var(--bg-subtle);">${esc(opt)}</div>`).join('')}
        </div>` : ''}

        ${q.hint_md ? `<details class="quiz-details"><summary>💡 卡壳了？点这里看一步小提示</summary><div class="md-body" style="margin-top:6px;">${renderMarkdownLight(q.hint_md)}</div></details>` : ''}
        <details class="quiz-details"><summary>📖 点这里看标准答案和得分点</summary><div class="md-body" style="margin-top:6px;">${renderMarkdownLight(q.reference_solution_md)}</div></details>

        ${latest ? `
          <div class="attempt-box ${latest.is_wrong ? 'wrong' : 'right'}">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;flex-wrap:wrap;gap:6px;">
              <strong>🧾 AI 批改打分：${latest.score} / ${latest.max_score} 分</strong>
              <div style="display:flex;gap:5px;flex-wrap:wrap;">
                ${(latest.mistake_tags || []).map(tag => `<span class="pill pill-red"># ${esc(tag)}</span>`).join('')}
              </div>
            </div>
            <div style="font-size:12.5px;margin-bottom:6px;"><b>我的作答：</b>${esc(latest.student_answer)}</div>
            <div class="md-body" style="font-size:13px;">${renderMarkdownLight(latest.feedback_md)}</div>
          </div>` : ''}

        <div style="margin-top:12px;display:flex;justify-content:flex-end;">
          <button class="btn-ghost btn-copy-prompt" data-prompt="${esc(askRetutor)}">💬 发给 AI 带我做 / 批改</button>
        </div>
      </article>`;
    }).join('');
  }

  // =========================================================================
  // Tab 5: Study Reports
  // =========================================================================
  function renderReports(course) {
    const st = courseStats(course.id);
    const askRep = `结合我《${course.name}》刚学的网课、考点掌握度和做题批改结果，帮我出一份最新的学习报告，直接发到软件里。`;

    if (st.reports.length === 0) {
      return `<div class="empty-box">
        <h3>《${esc(course.name)}》还没有生成学习报告</h3>
        <p>每学完一章或做完一套题，跟 AI 说一声“帮我出学习报告”，这里就能直观看到你的掌握情况。</p>
        <button class="btn-primary btn-copy-prompt" data-prompt="${esc(askRep)}">📋 复制“生成学习报告”</button>
      </div>`;
    }

    return `
      <div style="display:flex;justify-content:flex-end;margin-bottom:14px;">
        <button class="btn-primary btn-copy-prompt" data-prompt="${esc(askRep)}">✨ 让 AI 更新一份新报告</button>
      </div>
      ${st.reports.map(r => `
        <section class="report-card">
          <div class="section-head">
            <div>
              <h2>📈 ${esc(r.title)}</h2>
              <div class="section-desc">时间：${esc(r.period_label || (r.created_at || '').slice(0, 10))}</div>
            </div>
            <span class="pill ${r.overall_mastery >= 80 ? 'pill-green' : r.overall_mastery >= 50 ? 'pill-amber' : 'pill-red'}" style="font-size:14px;padding:6px 14px;">
              总体掌握度 ${r.overall_mastery}%
            </span>
          </div>
          <div class="md-body">${renderMarkdownLight(r.summary_md)}</div>

          ${(r.chapter_breakdown && r.chapter_breakdown.length) ? `
            <div style="margin-top:16px;">
              <div style="font-size:13px;font-weight:800;margin-bottom:8px;">每一章掌握情况</div>
              ${r.chapter_breakdown.map(cb => {
                const c = cb.mastery >= 80 ? 'var(--green)' : cb.mastery >= 50 ? 'var(--amber)' : 'var(--red)';
                return `<div class="chapter-bar-row">
                  <div class="cbr-top">
                    <span>${esc(cb.chapter)} ${cb.note ? `<span style="font-weight:500;font-size:12px;color:var(--text-muted);">— ${esc(cb.note)}</span>` : ''}</span>
                    <span style="color:${c};">${cb.mastery}%</span>
                  </div>
                  <div class="progress-track"><div class="progress-fill" style="width:${cb.mastery}%;background:${c};"></div></div>
                </div>`;
              }).join('')}
            </div>` : ''}

          <div class="report-cols">
            <div class="report-col">
              <h4 style="color:var(--green);">✅ 已经稳了的地方</h4>
              <ul>${(r.strengths || []).map(x => `<li>${esc(x)}</li>`).join('') || '<li>继续加油积累中</li>'}</ul>
            </div>
            <div class="report-col">
              <h4 style="color:var(--red);">⚠️ 还得重点补的地方</h4>
              <ul>${(r.weaknesses || []).map(x => `<li>${esc(x)}</li>`).join('') || '<li>目前没有明显短板</li>'}</ul>
            </div>
            <div class="report-col">
              <h4 style="color:var(--accent);">🚀 接下来先做什么</h4>
              <ul>${(r.next_steps || []).map(x => `<li>${esc(x)}</li>`).join('') || '<li>继续刷下一节网课</li>'}</ul>
            </div>
          </div>
        </section>
      `).join('')}
    `;
  }

  // =========================================================================
  // Plain-Language Onboarding & "What I Do -> What I Get" Guide
  // =========================================================================
  function renderGuideView() {
    const mcpJson = JSON.stringify(state.data?.mcpConfig || {}, null, 2);
    const activeCourse = state.data?.courses?.[0]?.name || '高等数学(上)';

    const flows = [
      {
        num: '1',
        doTitle: '你把网课链接发给 AI',
        getDesc: '你会得到：高清老师原版板书截图 + AI 对照板书纠错后总结的重点课件、逐段精校讲义和必考点，自动按科目分好类出现在软件里。'
      },
      {
        num: '2',
        doTitle: '你让 AI 挑薄弱点教你',
        getDesc: '你会得到：AI 按这节网课真正要考的内容一步步带你学，先讲人话直觉再推公式，卡壳时先给提示不直接甩答案。'
      },
      {
        num: '3',
        doTitle: '你让 AI 出题，并打字或拍手写照交卷',
        getDesc: '你会得到：AI 逐行批改、按步骤打分、指出错在哪一步，并自动把错题和解析收进软件的「错题本」。'
      },
      {
        num: '4',
        doTitle: '你学完一章让 AI 更新进度和报告',
        getDesc: '你会得到：软件里自动刷新每一章的掌握进度条和学习报告，一眼看清哪章稳了、哪章今晚必须补。'
      }
    ];

    const prompts = [
      {
        badge: '① 导入网课',
        cls: 'pill-blue',
        title: '你做：贴网课链接 → 得到：高清板书 + AI 精编课件与讲义',
        text: `帮我看一下这节网课：[粘贴B站或网课链接，多集可写第几集]，放到《${activeCourse}》里。请对照老师原版板书截图修正语音错别字，把本节课核心总结、带板书的重点课件、逐段精校讲义和必考点发到软件里。`
      },
      {
        badge: '② 一步步带学',
        cls: 'pill-green',
        title: '你做：说不会哪章 → 得到：循序渐进一对一讲解',
        text: `帮我看看《${activeCourse}》现在哪块最薄弱，挑最容易考的一个知识点一步步教我。先用通俗的话讲明白，确认我懂了再推公式和讲例题。`
      },
      {
        badge: '③ 按考点出题',
        cls: 'pill-amber',
        title: '你做：要期末练习题 → 得到：紧扣网课考点的分层题',
        text: `按刚才《${activeCourse}》那节网课老师讲的考点，给我出 3 道由易到难的期末题（1道概念题 + 1道常规计算 + 1道压轴题），发到软件的题库里，先别给我答案。`
      },
      {
        badge: '④ 拍手写题批改',
        cls: 'pill-violet',
        title: '你做：发手写草稿照片 → 得到：分步打分 + 自动收错题',
        text: `这是我刚写的解题过程（附照片/答案），对应软件里《${activeCourse}》刚出的那道题。帮我逐行批改、按 10 分制给步骤分、讲清错在哪，并把成绩和错题同步到软件里。`
      },
      {
        badge: '⑤ 出学习报告',
        cls: 'pill-green',
        title: '你做：学完一章要复盘 → 得到：章节掌握度与学习报告',
        text: `我刚学完《${activeCourse}》这一章并做完题了，帮我更新一下每个考点的掌握进度，再出一份阶段学习报告发到软件里，让我一眼看清哪里稳了、哪里还得补。`
      },
      {
        badge: '⑥ 多科考前突击',
        cls: 'pill-red',
        title: '你做：同时备考好几门 → 得到：今晚最省时间的复习顺序',
        text: `看一下我复习软件里所有科目的掌握情况、考试倒计时和错题本，按“离考试最近 + 必考但还不熟”排个序，给我列一份今晚 2 小时的突击清单。`
      }
    ];

    return `
      <div class="guide-hero">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:8px;">
          <span class="pill pill-blue">30 秒看懂怎么用</span>
          <button class="btn-primary js-open-onboard">📥 立刻贴一条网课链接发给 AI</button>
        </div>
        <h2>你只需要在聊天窗口跟 AI 说话，笔记和进度会自动出现在这里</h2>
        <p style="margin:0;color:var(--text-secondary);font-size:14px;line-height:1.65;">
          不用自己手动抄笔记、截 PPT、算进度。下面 4 件事，照着做就能立刻得到对应结果：
        </p>

        <div class="steps-3" style="grid-template-columns:repeat(2,minmax(0,1fr));">
          ${flows.map(f => `
            <div class="step-box">
              <div style="display:flex;align-items:center;gap:8px;margin-bottom:6px;">
                <span class="step-num" style="margin:0;">${f.num}</span>
                <div style="font-weight:800;font-size:14.5px;">${esc(f.doTitle)}</div>
              </div>
              <div style="font-size:13px;color:var(--text-secondary);line-height:1.6;">${esc(f.getDesc)}</div>
            </div>
          `).join('')}
        </div>
      </div>

      <div class="section-card">
        <div class="section-head">
          <div>
            <h2>💬 直接照着问 AI（点一下复制，发出去就行）</h2>
            <div class="section-desc">每张卡片都写清了“你做什么 → 会得到什么”，点「复制这句话」直接发给 AI 助手</div>
          </div>
        </div>
        <div class="prompt-grid">
          ${prompts.map(p => `
            <div class="prompt-card">
              <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
                <span class="pill ${p.cls}">${p.badge}</span>
                <button class="btn-icon-sm btn-copy-prompt" data-prompt="${esc(p.text)}">📋 复制这句话</button>
              </div>
              <div style="font-weight:800;font-size:13.5px;">${esc(p.title)}</div>
              <div class="prompt-text">${esc(p.text)}</div>
            </div>
          `).join('')}
        </div>
      </div>

      <div class="section-card">
        <details>
          <summary style="cursor:pointer;font-weight:700;font-size:14px;color:var(--text-secondary);">
            ⚙️ 换了新的 AI 聊天软件？点这里展开「自动同步连接配置」（普通使用无需理会）
          </summary>
          <div style="margin-top:12px;">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
              <span style="font-size:12.5px;color:var(--text-muted);">直接把下面这段配置发给你的新 AI 助手，说“帮我连上这个本地复习软件”即可：</span>
              <button class="btn-primary btn-copy-prompt" data-prompt="${esc(mcpJson)}">📋 复制连接配置</button>
            </div>
            <pre class="code-block">${esc(mcpJson)}</pre>
          </div>
        </details>
      </div>
    `;
  }

  // =========================================================================
  // Master Render & Event Delegation
  // =========================================================================
  function renderMain() {
    const main = document.getElementById('main-content');
    if (state.showGuide || !state.selectedCourseId) {
      main.innerHTML = renderGuideView();
    } else {
      const course = state.data.courses.find(c => c.id === state.selectedCourseId);
      if (!course) {
        main.innerHTML = renderGuideView();
      } else if (state.activeTab === 'overview') {
        main.innerHTML = renderOverview(course);
      } else if (state.activeTab === 'courseware') {
        main.innerHTML = renderCourseware(course);
      } else if (state.activeTab === 'knowledge') {
        main.innerHTML = renderKnowledge(course);
      } else if (state.activeTab === 'quizzes') {
        main.innerHTML = renderQuizzes(course);
      } else if (state.activeTab === 'reports') {
        main.innerHTML = renderReports(course);
      }
    }

    bindMainInteractions(main);
    renderMathIn(main);
  }

  function bindMainInteractions(main) {
    main.querySelectorAll('.btn-copy-prompt').forEach(btn => {
      btn.addEventListener('click', () => copyText(btn.dataset.prompt));
    });

    main.querySelectorAll('.js-open-onboard').forEach(btn => {
      btn.addEventListener('click', () => openOnboardingModal('ingest'));
    });

    main.querySelectorAll('[data-cwmode]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.cwMode = btn.dataset.cwmode;
        renderMain();
      });
    });

    main.querySelectorAll('[data-vid]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.selectedVideoId = btn.dataset.vid;
        renderMain();
      });
    });

    main.querySelectorAll('[data-kpfilter]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.kpFilter = btn.dataset.kpfilter;
        renderMain();
      });
    });

    main.querySelectorAll('[data-qfilter]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.quizFilter = btn.dataset.qfilter;
        renderMain();
      });
    });

    const trInput = main.querySelector('#tr-search-input');
    if (trInput) {
      trInput.addEventListener('input', (e) => {
        state.trSearch = e.target.value;
        renderMain();
        const next = document.getElementById('tr-search-input');
        if (next) {
          next.focus();
          next.setSelectionRange(next.value.length, next.value.length);
        }
      });
    }

    main.querySelectorAll('.js-zoom').forEach(el => {
      el.addEventListener('click', () => {
        document.getElementById('lightbox-img').src = el.dataset.src;
        document.getElementById('lightbox-caption').textContent = el.dataset.cap || '老师板书截图';
        document.getElementById('lightbox').classList.remove('hidden');
      });
    });

    main.querySelectorAll('.js-kp-slider').forEach(slider => {
      slider.addEventListener('change', async () => {
        const id = slider.dataset.kpid;
        const val = Number(slider.value);
        await fetch(`/api/knowledge/${encodeURIComponent(id)}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mastery_score: val })
        });
        showToast(`已把熟练度调为 ${val}%`);
        await loadState(true);
      });
    });
  }

  function renderAll() {
    if (!state.data) return;
    renderSidebar();
    renderTopbar();
    renderMain();
  }

  // =========================================================================
  // Post-Deployment Welcome & Quick Video-Send Modal
  // =========================================================================
  const PRESET_SUBJECTS = [
    { name: '高等数学(上)', icon: '📐', category: '公共数学', color: '#2563EB' },
    { name: '线性代数', icon: '🔢', category: '公共数学', color: '#0D9488' },
    { name: '概率论与数理统计', icon: '🎲', category: '公共数学', color: '#7C3AED' },
    { name: '数据结构', icon: '💻', category: '计算机核心', color: '#2563EB' },
    { name: '大学物理', icon: '⚛️', category: '理工专业必修', color: '#D97706' },
    { name: '中国近现代史纲要', icon: '🏛️', category: '公共政治/英语', color: '#E11D48' }
  ];

  function extractCleanVideoInput(raw) {
    const text = String(raw || '').trim();
    if (!text) return { raw: '', url: '', label: '' };
    const urlMatch = text.match(/https?:\/\/[^\s"'<>）)]+/i);
    if (urlMatch) {
      let url = urlMatch[0];
      if (/bilibili\.com|b23\.tv/i.test(url)) {
        try {
          const u = new URL(url);
          if (/bilibili\.com\/video\//i.test(url)) {
            const p = u.searchParams.get('p');
            const clean = new URL(`${u.origin}${u.pathname}`);
            if (p) clean.searchParams.set('p', p);
            url = clean.toString();
          }
        } catch {}
        const pMatch = url.match(/[?&]p=(\d+)/i);
        const ep = pMatch ? `第 ${pMatch[1]} 集` : 'B 站网课';
        return { raw: text, url, label: `✅ 已自动识别 ${ep} 链接（杂乱分享文案与追踪参数已自动清洗）` };
      }
      if (/douyin\.com/i.test(url)) {
        return { raw: text, url, label: '✅ 已自动识别抖音视频链接' };
      }
      if (/youtube\.com|youtu\.be/i.test(url)) {
        return { raw: text, url, label: '✅ 已自动识别 YouTube 视频链接' };
      }
      return { raw: text, url, label: '✅ 已识别网页视频链接' };
    }
    if (/\.(mp4|mkv|mov|flv|webm)$/i.test(text) || /^[a-z]:\\/i.test(text) || text.startsWith('/')) {
      return { raw: text, url: text, label: '✅ 已识别本地视频文件路径' };
    }
    return { raw: text, url: text, label: '💡 没检测到网址，将按你输入的文字原样发给 AI' };
  }

  function buildOnboardingPrompt() {
    const courseName = (document.getElementById('onboard-course-input')?.value || '').trim() || '高等数学(上)';
    const examDate = (document.getElementById('onboard-exam-input')?.value || '').trim();
    const rawUrl = document.getElementById('onboard-url-input')?.value || '';
    const parsed = extractCleanVideoInput(rawUrl);

    const hintEl = document.getElementById('onboard-url-hint');
    if (hintEl) {
      if (parsed.label) {
        hintEl.textContent = parsed.label;
        hintEl.classList.toggle('detected', parsed.label.startsWith('✅'));
      } else {
        hintEl.textContent = '💡 暂时手头没链接也没关系，留空一样可以生成现成模板，等发给 AI 时再贴链接。';
        hintEl.classList.remove('detected');
      }
    }

    const examPart = examDate ? `，期末考试日期是 ${examDate}` : '';
    const linkPart = parsed.url ? parsed.url : '[在这里粘贴你的 B 站 / 抖音网课链接]';
    const prompt = `请帮我学一下这节网课：${linkPart} ，归类到《${courseName}》${examPart}。先把老师原版板书截图和讲课内容读一遍，对照板书修正语音错别字，然后把本节课 AI 核心总结、带板书的图文课件、逐段精校讲义、期末必考点和 3 道分层练习题全部发到我的复习软件里！`;

    const previewEl = document.getElementById('onboard-prompt-preview');
    if (previewEl) previewEl.textContent = prompt;
    return { prompt, courseName, examDate, parsed };
  }

  function renderOnboardingChips(selectedName) {
    const wrap = document.getElementById('onboard-course-chips');
    if (!wrap) return;
    const existing = (state.data?.courses || []).map(c => ({
      name: c.name,
      icon: c.icon || '📘',
      exam_date: c.exam_date || '',
      isExisting: true
    }));
    const seen = new Set(existing.map(x => x.name));
    const chips = [
      ...existing,
      ...PRESET_SUBJECTS.filter(p => !seen.has(p.name)).map(p => ({ ...p, exam_date: '', isExisting: false }))
    ].slice(0, 8);

    wrap.innerHTML = chips.map(ch => `
      <button type="button" class="onboard-chip${ch.name === selectedName ? ' active' : ''}" data-cname="${esc(ch.name)}" data-cexam="${esc(ch.exam_date || '')}">
        ${esc(ch.icon)} ${esc(ch.name)}${ch.isExisting ? ' · 已有' : ''}
      </button>
    `).join('');

    wrap.querySelectorAll('.onboard-chip').forEach(btn => {
      btn.addEventListener('click', () => {
        document.getElementById('onboard-course-input').value = btn.dataset.cname;
        if (btn.dataset.cexam) {
          document.getElementById('onboard-exam-input').value = btn.dataset.cexam;
        }
        renderOnboardingChips(btn.dataset.cname);
        buildOnboardingPrompt();
      });
    });
  }

  function openOnboardingModal(mode = 'welcome') {
    const modal = document.getElementById('modal-onboarding');
    if (!modal) return;
    const hasVideos = (state.data?.videos?.length || 0) > 0;
    const titleEl = document.getElementById('onboard-title');
    const subEl = document.getElementById('onboard-subtitle');
    const afterEl = document.getElementById('onboard-after-copy');
    const copyBtn = document.getElementById('btn-onboard-copy');
    const dontShow = document.getElementById('onboard-dont-show');

    if (mode === 'welcome' || !hasVideos) {
      titleEl.textContent = '🎉 软件已装好，3 步开始期末复习！';
      subEl.textContent = '不用懂任何代码：选好科目、贴上 B 站或抖音网课链接，一键复制发给你的 AI 助手，它看完课会自动把原版板书、图文课件、必考点和练习题推回这里。';
    } else {
      titleEl.textContent = '📥 把新网课发给 AI 学习';
      subEl.textContent = '选好归属科目、粘贴新的一集网课链接，一键复制发给 AI 助手，学完后会自动同步到对应科目里。';
    }

    const activeCourse = (state.data?.courses || []).find(c => c.id === state.selectedCourseId) || state.data?.courses?.[0];
    const defaultName = activeCourse?.name || '高等数学(上)';
    document.getElementById('onboard-course-input').value = defaultName;
    document.getElementById('onboard-exam-input').value = activeCourse?.exam_date || '';
    document.getElementById('onboard-url-input').value = '';
    if (afterEl) afterEl.classList.add('hidden');
    if (copyBtn) copyBtn.textContent = '📋 一键复制，发给 AI 开始学';
    if (dontShow) dontShow.checked = localStorage.getItem('cm_onboarded_v1') === '1';

    renderOnboardingChips(defaultName);
    buildOnboardingPrompt();
    modal.classList.remove('hidden');
  }

  function closeOnboardingModal(remember = false) {
    const modal = document.getElementById('modal-onboarding');
    if (modal) modal.classList.add('hidden');
    const dontShow = document.getElementById('onboard-dont-show');
    if (remember || dontShow?.checked) {
      localStorage.setItem('cm_onboarded_v1', '1');
    }
  }

  function maybeAutoOpenOnboarding() {
    const params = new URLSearchParams(window.location.search);
    const forceWelcome = params.get('welcome') === '1' || params.get('onboarding') === '1';
    const hasDismissed = localStorage.getItem('cm_onboarded_v1') === '1';
    const hasAnyVideo = (state.data?.videos?.length || 0) > 0;
    if (forceWelcome || (!hasDismissed && !hasAnyVideo)) {
      openOnboardingModal('welcome');
      if (forceWelcome && window.history?.replaceState) {
        const cleanUrl = window.location.pathname + window.location.hash;
        window.history.replaceState({}, '', cleanUrl);
      }
    }
  }

  // =========================================================================
  // Plain-Language Health Check Modal
  // =========================================================================
  const FRIENDLY_CHECK_MAP = [
    { match: 'Node.js', name: '基础运行环境', okText: '已就绪，可以正常启动软件与保存笔记' },
    { match: 'FFmpeg', name: '高清板书截图工具', okText: '已就绪，可以从网课里清晰截出老师板书和公式' },
    { match: 'yt-dlp', name: '网课视频免费下载工具', okText: '已就绪，支持免费读取 B站等多集网课' },
    { match: 'Popost', name: '板书分镜与语音转文字引擎', okText: '已就绪，纯本地免费提取老师原版板书与讲课原话' },
    { match: 'SQLite', name: '本地笔记本存储', okText: '已就绪，你的课件、错题和学习进度都稳妥存在本机' },
    { match: 'MCP', name: 'AI 自动同步通道', okText: '已打通，AI 整理好课件和批改完题目会自动发到这里' },
    { match: '本地学习', name: '复习软件页面服务', okText: '正在运行中，浏览器打开即可随时查看' }
  ];

  function friendlyCheckInfo(c) {
    const found = FRIENDLY_CHECK_MAP.find(m => String(c.name || '').includes(m.match));
    if (!found) return { name: c.name, detail: c.detail };
    return {
      name: found.name,
      detail: c.ok && !c.warning ? found.okText : (c.fix ? `还没准备好，可以告诉 AI 助手帮你安装：${c.fix}` : c.detail)
    };
  }

  async function openDoctorModal() {
    const modal = document.getElementById('modal-doctor');
    const body = document.getElementById('doctor-body');
    modal.classList.remove('hidden');
    body.innerHTML = '<div style="padding:16px;color:var(--text-muted);">正在逐项检查软件功能是否正常...</div>';
    try {
      const res = await fetch('/api/doctor');
      const rep = await res.json();
      body.innerHTML = `
        <div style="margin-bottom:12px;">
          <span class="pill ${rep.ok ? 'pill-green' : 'pill-red'}" style="font-size:13px;padding:5px 12px;">
            ${rep.ok ? '✅ 全部功能正常，可以放心复习！' : '⚠️ 有几项功能还没装好'}（正常 ${rep.passed} 项${rep.failed ? ` / 缺失 ${rep.failed} 项` : ''}）
          </span>
        </div>
        ${(rep.checks || []).map(c => {
          const info = friendlyCheckInfo(c);
          return `<div class="doctor-row">
            <div style="font-size:16px;">${!c.ok ? '❌' : (c.warning ? '⚠️' : '✅')}</div>
            <div style="flex:1;min-width:0;">
              <div style="font-weight:700;font-size:13.5px;">${esc(info.name)}</div>
              <div style="font-size:12.5px;color:var(--text-secondary);margin-top:2px;">${esc(info.detail)}</div>
            </div>
          </div>`;
        }).join('')}
      `;
    } catch (err) {
      body.innerHTML = `<div style="color:var(--red);">检查失败：${esc(err.message)}</div>`;
    }
  }

  // =========================================================================
  // Wire Global Controls
  // =========================================================================
  function bindGlobals() {
    document.getElementById('btn-theme-toggle').addEventListener('click', () => {
      const cur = document.documentElement.getAttribute('data-theme') || 'light';
      applyTheme(cur === 'light' ? 'dark' : 'light');
    });

    document.querySelectorAll('.tab-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        state.activeTab = btn.dataset.tab;
        state.showGuide = false;
        renderAll();
      });
    });

    const openGuide = () => {
      state.showGuide = true;
      renderAll();
    };
    document.getElementById('btn-open-guide').addEventListener('click', openGuide);
    document.getElementById('btn-topbar-guide').addEventListener('click', openGuide);

    // Post-deployment welcome / quick video-send modal controls
    document.getElementById('btn-open-onboarding')?.addEventListener('click', () => openOnboardingModal('ingest'));
    document.getElementById('modal-onboard-close')?.addEventListener('click', () => closeOnboardingModal(false));
    document.getElementById('btn-onboard-skip')?.addEventListener('click', () => closeOnboardingModal(true));
    document.getElementById('modal-onboarding')?.addEventListener('click', (e) => {
      if (e.target.id === 'modal-onboarding') closeOnboardingModal(false);
    });
    document.getElementById('onboard-course-input')?.addEventListener('input', (e) => {
      renderOnboardingChips(e.target.value.trim());
      buildOnboardingPrompt();
    });
    document.getElementById('onboard-exam-input')?.addEventListener('change', buildOnboardingPrompt);
    document.getElementById('onboard-url-input')?.addEventListener('input', buildOnboardingPrompt);
    document.getElementById('btn-onboard-copy')?.addEventListener('click', async () => {
      const { prompt } = buildOnboardingPrompt();
      await copyText(prompt, '✅ 已复制！快去粘贴发给你的 AI 助手吧');
      const afterEl = document.getElementById('onboard-after-copy');
      const copyBtn = document.getElementById('btn-onboard-copy');
      if (afterEl) afterEl.classList.remove('hidden');
      if (copyBtn) copyBtn.textContent = '✅ 已复制！再去发给 AI';
      localStorage.setItem('cm_onboarded_v1', '1');
    });
    document.getElementById('btn-onboard-create-course')?.addEventListener('click', async () => {
      const { courseName, examDate } = buildOnboardingPrompt();
      const preset = PRESET_SUBJECTS.find(p => p.name === courseName);
      const res = await fetch('/api/courses', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: courseName,
          category: preset?.category || '专业必修',
          icon: preset?.icon || '📘',
          color: preset?.color || '#2563EB',
          exam_date: examDate || ''
        })
      });
      const json = await res.json();
      if (json.ok) {
        state.selectedCourseId = json.course.id;
        state.showGuide = false;
        showToast(`✅ 已在左侧建好科目：${json.course.name}`);
        await loadState(true);
        renderOnboardingChips(json.course.name);
      } else {
        showToast(`❌ ${json.error || '创建失败'}`);
      }
    });

    document.getElementById('btn-open-doctor').addEventListener('click', openDoctorModal);
    document.getElementById('btn-rerun-doctor').addEventListener('click', openDoctorModal);
    document.getElementById('modal-doctor-close').addEventListener('click', () => {
      document.getElementById('modal-doctor').classList.add('hidden');
    });

    document.getElementById('lightbox-close').addEventListener('click', () => {
      document.getElementById('lightbox').classList.add('hidden');
    });
    document.getElementById('lightbox').addEventListener('click', (e) => {
      if (e.target.id === 'lightbox') document.getElementById('lightbox').classList.add('hidden');
    });

    const openCourseModal = () => document.getElementById('modal-course').classList.remove('hidden');
    const closeCourseModal = () => document.getElementById('modal-course').classList.add('hidden');
    document.getElementById('btn-new-course').addEventListener('click', openCourseModal);
    document.getElementById('modal-course-close').addEventListener('click', closeCourseModal);
    document.getElementById('btn-cancel-course').addEventListener('click', closeCourseModal);

    document.getElementById('form-new-course').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const body = Object.fromEntries(fd.entries());
      const res = await fetch('/api/courses', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      const json = await res.json();
      if (json.ok) {
        closeCourseModal();
        e.target.reset();
        state.selectedCourseId = json.course.id;
        state.showGuide = false;
        state.activeTab = 'overview';
        showToast(`✅ 已添加科目：${json.course.name}`);
        await loadState(true);
      } else {
        showToast(`❌ ${json.error || '添加失败'}`);
      }
    });
  }

  initTheme();
  bindGlobals();
  loadState(false);
  connectSSE();
})();

# Agent 本地部署手册（DEPLOY_FOR_AGENT.md）

如果你是 AI Agent（Antigravity / Claude Code / Cursor / Codex / Muse 等），用户让你部署 **CourseMentor**，请严格按以下 6 步执行，**不要跳过任何自检项**。

---

## Step 1：检查基础运行时

1. 需要 **Node.js >= 22.5**（推荐 Node 24 LTS，自带原生 `node:sqlite`，无需 C++ 编译环境）。
2. 在本仓库根目录执行依赖安装：
   ```bash
   npm install
   ```

## Step 2：按需拉取上游解析工具（不打包进本仓库）

CourseMentor 主仓库保持轻量，音视频获取、分镜抽帧与本地离线语音识别直接复用成熟上游项目：

1. **FFmpeg / FFprobe**（音视频切帧与音频提取）：
   - Windows: `winget install -e --id Gyan.FFmpeg`
   - macOS: `brew install ffmpeg`
   - Linux: `sudo apt install -y ffmpeg`
2. **yt-dlp**（免费无限拉取 B站/网课原视频与合集元信息，不消耗付费额度）：
   - Windows: `winget install -e --id yt-dlp.yt-dlp`
   - macOS: `brew install yt-dlp`
   - Linux: `pipx install yt-dlp` 或 `brew install yt-dlp`
3. **Popost CLI（上游分镜 + 本地离线中文语音识别引擎）**：
   - 上游仓库：https://github.com/PopostAI/popost（Popost License / Apache 2.0 + 附加条款，© 2026 CLIPCAT AI LTD，详见 [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md)）
   - 安装官方 CLI：`npm install -g popost && popost install`
   - 说明：CourseMentor **仅调用** `popost video describe <local_video> --out <dir> --language zh --no-sound-analysis` 的**纯本地零积分**分镜切分与本地离线 ASR 能力（若使用 Antigravity 可选设环境变量 `COURSE_MENTOR_POPOST_PROFILE=antigravity`）。
   - **严格禁令**：绝不要在网课学习流程中调用 `popost link parse`（会消耗链接解析次数）、`popost video render`、`popost video generate` 等视频二创/付费生成命令！

## Step 3：注册 MCP Server

将本仓库的 MCP 服务接入用户的 AI 客户端（以 stdio 方式运行 `node <repo>/bin/course-mentor.mjs mcp`）：

```json
{
  "mcpServers": {
    "course-mentor": {
      "command": "node",
      "args": ["<绝对路径>/course-mentor/bin/course-mentor.mjs", "mcp"],
      "env": {
        "COURSE_MENTOR_DATA_DIR": "<绝对路径>/course-mentor/data",
        "COURSE_MENTOR_PORT": "4390"
      }
    }
  }
}
```

## Step 4：启动本地学习 App（后台常驻）

```bash
npm run serve
```

如需启动时顺便为用户自动弹出系统浏览器并打开「3 步新手欢迎弹窗」，可使用：

```bash
node bin/course-mentor.mjs serve --open
```

默认监听 `http://127.0.0.1:4390`（首次引导弹窗直达链接：`http://127.0.0.1:4390/?welcome=1`，端口可通过 `COURSE_MENTOR_PORT` 修改）。

## Step 5：执行全项自检（必须全绿或明确报告缺失项）

```bash
npm run doctor
```

`doctor` 会自动校验以下 7 项，绝不漏项：
1. Node.js 版本与 `node:sqlite` 原生可用性
2. FFmpeg / FFprobe 可执行路径
3. `yt-dlp` 可执行路径（支持 B站/多P免费拉取）
4. 上游 `popost` CLI 版本及本地 `video describe` 可用性（若缺本地 ASR 会给出明确安装提示）
5. 本地数据目录与 SQLite 14 张核心表初始化正常
6. MCP Server 协议握手（`initialize` + `tools/list` 返回全部 10 个工具）
7. 本地学习 App HTTP 接口 `/api/health` 与 `/api/state` 正常响应

## Step 6：端到端冒烟验证并还原干净空库

运行一次端到端冒烟测试，确认通过后立刻清理演示数据，确保用户打开软件时是干干净净的状态（会自动弹出新手欢迎弹窗）：
```bash
npm run smoke-test
node bin/course-mentor.mjs smoke-test --cleanup
```

## Step 7：部署完成后的「首轮主动对话引导」（必做，绝不冷场！）

⚠️ **重要原则**：部署完成后，**不要只回复一句“部署好了”或甩一堆技术日志就结束！** 请立刻做到以下 3 件事：

1. **打开/给出首次欢迎页链接**：启动时使用 `--open` 或直接在回复中给用户点击 `http://127.0.0.1:4390/?welcome=1`（打开后软件会自动弹出「🎉 软件已装好，3 步开始期末复习！」引导弹窗）。
2. **全程用大白话跟学生沟通**：面向学生汇报时，不要提及 `MCP`、`SQLite`、`stdio`、`Raw Vault`、`yt-dlp` 等技术名词。
3. **主动伸手向用户要第一个网课链接**（直接按下面模板或结合语气回复用户）：

> 🎉 你的期末复习软件**「课导」**已经在本机装好、全部自检通过啦！
>
> 1. **打开软件界面**：点击 http://127.0.0.1:4390/?welcome=1 （打开会自动弹出「3 步上手引导」，以后随时也可以点右上角 **「📥 发网课给 AI」**）
> 2. **现在就能开始复习第一门课**——直接把你正在刷的 **第一条网课链接**（比如 B 站 / 抖音链接，或者本地视频）发给我，顺便告诉我：
>    - 这是哪门课？（比如《高等数学(上)》《线性代数》《数据结构》）
>    - 大概哪天期末考？（可选，填了软件会自动倒计时）
>
> 收到链接后，我会先替你把整节网课的**高清原版板书**和老师讲的内容学透，对照板书修掉语音错别字，直接把 **AI 核心总结 + 带板书的图文课件 + 逐段精校讲义 + 期末必考点 + 3 道分层练习题** 推到你的软件里！
>
> *(如果手头暂时没链接，也可以直接告诉我你要考哪几门课，我先帮你把科目和倒计时建好；另外笔记和板书只存你本地电脑，AI 总结与解题请结合教材和老师板书核对。)*

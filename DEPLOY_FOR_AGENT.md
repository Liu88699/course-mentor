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

默认监听 `http://127.0.0.1:4390`（可通过 `COURSE_MENTOR_PORT` 修改）。

## Step 5：执行全项自检（必须全绿或明确报告缺失项）

```bash
npm run doctor
```

`doctor` 会自动校验以下 7 项，绝不漏项：
1. Node.js 版本与 `node:sqlite` 原生可用性
2. FFmpeg / FFprobe 可执行路径
3. `yt-dlp` 可执行路径（支持 B站/多P免费拉取）
4. 上游 `popost` CLI 版本及本地 `video describe` 可用性（若缺本地 ASR 会给出明确安装提示）
5. 本地数据目录与 SQLite 10 张核心表初始化正常
6. MCP Server 协议握手（`initialize` + `tools/list` 返回全部 10 个工具）
7. 本地学习 App HTTP 接口 `/api/health` 与 `/api/state` 正常响应

## Step 6：端到端冒烟验证

运行一次端到端测试（不会污染用户正式课程，可一键清理）：
```bash
npm run smoke-test
```

确认通过后，把 **App 访问地址 (`http://127.0.0.1:4390`)** 和 **自检结果** 告诉用户，并引导用户打开 App 里的「新手引导与话术指南」开始丢网课链接。

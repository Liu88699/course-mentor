# 课导（CourseMentor）— 大学生期末复习 AI 导师

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Node.js >= 22.5](https://img.shields.io/badge/Node.js-%3E%3D22.5-green.svg)](https://nodejs.org/)

> **AI 很会讲题，但不知道你们这门课到底考什么；网课老师知道考什么，但没法一对一教你。**
> **「课导」让你的 AI 先替你完整学一遍期末网课，把老师原版板书和讲课原话存好，再按考法一步步教你、出题、拍手写照批改打分，并自动把课件和各章掌握度发到清爽的本地复习软件里。**

---

## 你做什么 → 你会得到什么

| 你做什么 | 你会得到什么 |
| :--- | :--- |
| **1. 把本仓库链接发给你的 AI 助手** | AI 自动在你的电脑上把软件和所需工具全部装好并检查通过，打开浏览器就能用。 |
| **2. 把 B站 / 抖音网课链接发给 AI** | 软件里自动出现：**高清老师板书截图 + AI 对照板书纠错总结的重点课件、逐段精校讲义和必考点**，按科目分好类，告别生硬语音转译错别字。 |
| **3. 跟 AI 说“挑我不会的地方教我”** | AI 紧扣网课考点一步步带你理解，不会一次甩一堆专业黑话把你讲晕。 |
| **4. 让 AI 出题，做完打字或拍手写照发给 AI** | AI 逐行批改、按步骤打分、讲清错在哪一步，并自动把错题存进软件的「错题本」。 |
| **5. 学完一章让 AI 更新进度** | 软件里立刻刷新每一章的掌握进度条和学习报告，一眼看清哪章稳了、哪章今晚最该补。 |

---

## 一句话让 AI 帮你装好（推荐）

直接把下面这句话发给你的本地 AI 助手（Antigravity / Claude Code / Cursor / Codex 等），无需懂代码：

> 请帮我把 `https://github.com/Liu88699/course-mentor` 部署到我电脑本地，先阅读里面的 `DEPLOY_FOR_AGENT.md` 和 `SKILL.md`，把依赖的上游工具准备好并跑通全项自检，最后启动复习软件并把打开链接发给我。

## 软件界面特点

- **清爽不压抑**：默认暖纸白日间模式，一键切换护眼黑夜模式，告别“黑不溜秋”，原生支持数学公式渲染。
- **多门课、多网课清清楚楚**：高数、线代、数据结构、大物、专业课各自独立建栏，带期末倒计时与各章掌握进度条。
- **原版内容绝不污染**：老师原版板书截图与逐字原话单独保存，不掺杂 AI 杜撰，随时可检索核对原文。
- **打开就会用**：软件内置「使用教程与提问模板」，全是人话，点一下就能复制现成的问法发给 AI。

---

## 致谢与引用的上游开源项目（Credits & Upstream Projects）

本项目遵循极简仓库原则，**不打包、不复制任何上游项目的源代码或二进制文件**；本地部署时由用户（或其 AI 助手）自行从官方渠道安装调用。向以下优秀的上游项目与开源社区致谢：

| 上游项目 | 开源协议 | 在本项目中的用途 |
| :--- | :--- | :--- |
| **[Popost](https://github.com/PopostAI/popost)** ([popost.ai](https://popost.ai))<br>© 2026 CLIPCAT AI LTD | Popost License<br>（Apache 2.0 + 附加条款） | 用户自行安装外部 CLI，本项目仅受约束地调用其本地 `video describe --no-sound-analysis` 完成分镜/板书切分与本地离线语音转写（0 积分、不做视频二创）。详见 [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md)。 |
| **[yt-dlp](https://github.com/yt-dlp/yt-dlp)** | The Unlicense | 用户自行安装外部 CLI，用于免费获取 B站等公开网课元数据与原视频。 |
| **[FFmpeg](https://ffmpeg.org/)** | LGPL / GPL | 用户自行安装外部 CLI，用于无损提取高清板书/PPT 关键帧与长视频分段代理。 |
| **[@modelcontextprotocol/sdk](https://github.com/modelcontextprotocol/typescript-sdk)** & **[Zod](https://github.com/colinhacks/zod)** | MIT | 本地 MCP 服务端通信与参数校验。 |
| **[KaTeX](https://katex.org/)** | MIT | 复习界面中的 LaTeX 数学公式高速渲染。 |

完整声明与协议细则请阅读 [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md)。

---

## 版权与使用须知

- 本软件提取的所有网课视频、板书截图与逐字稿**仅保存在你的本地电脑 `data/` 目录中**（已被 `.gitignore` 忽略，不会上传）。
- 请仅将本项目用于**个人期末复习与学习研究**，尊重网课创作者与院校的知识产权，严禁二次传播受版权保护的课程视频。
- 如需基于上游工具提供对外托管服务或商业产品，请务必遵守各上游项目的独立许可协议（详见 [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md)）。

## 开源协议

本项目自身代码采用 [MIT License](./LICENSE) 开源。

*给 AI 助手 / 开发者的部署清单与技术说明见：[DEPLOY_FOR_AGENT.md](./DEPLOY_FOR_AGENT.md) 与 [SKILL.md](./SKILL.md)。*

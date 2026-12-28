# Third-Party Notices & Upstream Attributions

**CourseMentor（课导）** is an independent open-source project licensed under the [MIT License](./LICENSE).

CourseMentor keeps its repository lightweight and **does not bundle, copy, or redistribute** the source code or binaries of external media tools. Instead, users (or their local AI assistants) install those upstream tools separately on their own computers. All upstream projects remain the property of their respective authors and are governed by their own licenses:

---

## 1. External CLI Tools (Installed Separately by User)

### Popost (`PopostAI/popost`)
- **Project**: https://github.com/PopostAI/popost | https://popost.ai
- **Copyright**: Copyright © 2026 CLIPCAT AI LTD
- **License**: Popost License (Apache License 2.0 with additional non-SaaS / non-commercial-resale terms — see https://github.com/PopostAI/popost/blob/main/LICENSE)
- **How CourseMentor uses it**: Installed separately via `npm install -g popost && popost install`. CourseMentor's adapter (`src/ingest/upstream-adapter.mjs`) invokes only the local `popost video describe --no-sound-analysis` command on the user's own computer to detect lecture slide/shot boundaries and run local offline speech-to-text transcription. CourseMentor is an independent personal local tool and is not affiliated with or endorsed by CLIPCAT AI LTD. If you deploy a hosted multi-user service or commercial product using Popost, you must comply with the Popost License and obtain a commercial license from CLIPCAT AI LTD (or replace the external adapter).

### yt-dlp (`yt-dlp/yt-dlp`)
- **Project**: https://github.com/yt-dlp/yt-dlp
- **License**: The Unlicense (Public Domain)
- **How CourseMentor uses it**: Installed separately by the user to fetch video metadata and download user-provided public lecture videos locally for personal study.

### FFmpeg / FFprobe
- **Project**: https://ffmpeg.org/
- **License**: GNU LGPL v2.1+ / GNU GPL v2+ (depending on user's local build)
- **How CourseMentor uses it**: Installed separately by the user and invoked externally to extract crisp full-resolution blackboard/PPT keyframes and lightweight analysis chunks.

---

## 2. Direct npm & Frontend Dependencies

### Model Context Protocol TypeScript SDK (`@modelcontextprotocol/sdk`)
- **Project**: https://github.com/modelcontextprotocol/typescript-sdk
- **License**: MIT License
- **Usage**: Powers the local stdio MCP Server (`src/mcp/server.mjs`) that connects CourseMentor to the user's local AI assistant.

### Zod (`zod`)
- **Project**: https://github.com/colinhacks/zod
- **License**: MIT License
- **Usage**: Runtime schema validation for MCP tool inputs.

### KaTeX (`katex`)
- **Project**: https://katex.org/ | https://github.com/KaTeX/KaTeX
- **License**: MIT License
- **Usage**: Renders LaTeX mathematical formulas inside the local study web UI (loaded via jsDelivr CDN in `src/app/public/index.html`).

---

## 3. Course Material Copyright & Fair-Use Notice

CourseMentor stores downloaded lecture videos, board keyframes, and transcripts **strictly locally** inside `data/` (excluded via `.gitignore`). Users are responsible for ensuring they have the right to access any course video they process, using extracted notes strictly for personal study and exam review, and never redistributing copyrighted lecture videos or paid course materials.

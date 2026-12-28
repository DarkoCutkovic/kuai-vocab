---
title: Kuai Vocab
emoji: 🃏
colorFrom: blue
colorTo: green
sdk: docker
app_port: 7860
pinned: false
---

# Kuai Vocab — HSK Study Studio

A full-stack Chinese learning studio combining an **Anki `.apkg` card builder**, **AI Conversation Mode** with voice & hover-to-Anki, an interactive **Learn China** catalogue (with self-graded 2× mastery practice), **HSK Grammar & Mindmap** workspaces, **FSRS Practice Mode**, and a **multiplayer China trivia & geography game**.

---

## Features

### 1. Anki Card Builder
- Enter Chinese or English words (with optional example sentences), queue multiple cards, inspect/edit fields, and export ready-to-import **`.apkg` decks** (targeting `Chinese::02_Daily Learned Words` by default).
- Automatic **CC-CEDICT** lookup (compact SQLite index), Pinyin (marked + numbered), Simplified/Traditional, example sentence bolding & cloze variants, **neural Mandarin audio** (Edge-TTS), and photo search.
- Deferred card queue from **Conversation Mode** and **Learn China** hover glosses — words queue silently with an origin badge until you open the Card Creator.
- Includes a quick link to download the full **HSK 3.0** deck on AnkiWeb.

### 2. Conversation Mode
- Real-time bilingual AI chat partner streamed over **SSE** (`/api/conversation/turn/stream`) with aligned Chinese / English split bubbles and instant local **jieba + CC-CEDICT** hover glosses.
- **Voice input** (Web Speech API) and per-block **Mandarin TTS** playback with deduplicated Blob URL caching and background prefetch.
- **Auto-Correct** toggle with clock-only edit history, plus **+ Create Card** on any hovered Chinese word.
- Synced **Conversation Archive** for saving, browsing, and resuming past chats.

### 3. Learn China *(Beta)*
An interactive catalogue where every topic supports clean **Anki `.apkg` exports** and inline AI chat boxes (press `Tab` to autofill starter prompts):
- **Provinces of China** — Interactive map of all 34 provincial divisions across China's 7 official geographic regions, with capitals, highlights, dedicated province guide pages, and **2× self-graded practice** (`Name → Location` / `Map → Name`).
- **100 Biggest Cities** — Pin map and searchable directory of 103 major cities with region filters, full city profiles, and **2× self-graded practice** (`Name → Location` / `Map → Name`).
- **Beijing Subway Lines** — Large zoomable/pannable map of 16 lines (`1号线 / 八通线` through Daxing Airport Express). Click any line to inspect start/end stations, ordered stops on a colored metro rail, and clickable station transfer intersections, plus **2× self-graded practice** (`Line → Details` / `Stop → Lines` / `Line Name → Map`).
- **Chinese History Timeline** — Smooth scrollable/draggable timeline across 4,000+ years, toggleable between **Eras** and **Dynasties**, with zoom-in for detailed milestones.
- **Everyday Chengyu** — 32 high-frequency 4-character idioms with character breakdowns, origins, hoverable examples, and Mandarin audio.
- **Chinese Holidays Calendar** — Interactive **2026 / 2027** 12-month calendar covering 17 traditional lunar festivals and public holidays, with multi-day holiday spans, customs, hoverable festive foods, and greetings.
- **Chinese Restaurant Menus** — 5 regional cuisine menus (46 dishes) with **Hide English** reading practice, audio pronunciation, ordering phrases, and hover-to-Anki.

### 4. Grammar, Mindmaps & Practice Mode
- **Grammar Explorer & Custom Mindmap** — Browse and search HSK grammar points, add custom nodes, discover related topics with AI, and organize your personal learning graph.
- **Practice Mode (FSRS)** — Spaced-repetition review workspace with a deck cards inspector overlay (inspect, remove, or reset card progress), pre-text 4-button FSRS rating, and AI answer evaluation/follow-up.

### 5. Multiplayer China Game
Real-time WebSocket rooms with live voice chat, hidden scores until round reveal, emotes, invite links, and multiplayer/category statistics:
- **Map & Geography:** Provinces, Cities, Beijing Map, Beijing Subway, Pin the Dish
- **Trivia & Challenges:** History, Culture, Politics, Pop Culture, Vocab, Higher or Lower, Estimating, Rank It!, Double or Nothing, Real or BS?

### 6. Accounts & Cloud Sync
- Optional **Supabase** sign-in for syncing progress, conversation archive, and multiplayer/category statistics across devices.
- **BYOK (Bring Your Own Key)** AI settings modal supporting OpenAI-compatible providers.

---

## Tech Stack
- **Frontend:** React, TypeScript, Vite, Framer Motion (`motion/react`), Lucide Icons
- **Backend:** FastAPI, Uvicorn, SQLite (`CC-CEDICT` & grammar DB), `jieba`, `genanki`, `edge-tts`, WebSockets
- **Cloud / Auth:** Supabase (optional sync & stats)
- **Deployment:** Multi-stage **Docker** image deployed to **Hugging Face Spaces** via GitHub Actions (`.github/workflows/sync-hf-space.yml`)

---

## Local Run

```bash
./start.sh
```

Or run the single-server production build:

```bash
cd frontend && npm install && npm run build
cd ../backend && .venv/bin/uvicorn main:app --host 127.0.0.1 --port 8000
```

## Docker Build

```bash
docker build -t kuai-vocab .
docker run -p 10000:10000 kuai-vocab
```

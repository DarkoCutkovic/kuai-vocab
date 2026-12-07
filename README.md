---
title: Kuai Vocab
emoji: 🃏
colorFrom: blue
colorTo: green
sdk: docker
app_port: 7860
pinned: false
---

# Kuai Vocab — Daily Chinese Anki Builder

Enter any Chinese or English word (plus an optional example sentence), queue multiple words, preview and tweak each card, and export a ready-to-import Anki `.apkg` deck targeting `Chinese::02_Daily Learned Words` in the 19-field `HSK` note format (with Pinyin, Traditional/Simplified, Part of speech, bolded & cloze example sentences, Mandarin neural audio, and photos). That is still my deck layout, I should probably change the default name in an upcoming fix

## Local Run

```bash
./start.sh
```

Or run the single-server production build:

```bash
cd frontend && npm install && npm run build
cd ../backend && .venv/bin/uvicorn main:app --host 127.0.0.1 --port 8000
```

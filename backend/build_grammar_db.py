"""
Compile enriched HSK 2025 grammar chunks + official grammar.tsv into backend/data/grammar.sqlite.
"""

import csv
import glob
import json
import os
import sqlite3
from typing import Any, Dict, List

from cedict import cedict
from services import chinese_sentence_pinyin

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
RAW_TSV = os.path.join(BASE_DIR, "data", "hsk_raw", "grammar.tsv")
ENRICHED_GLOB = os.path.join(BASE_DIR, "data", "hsk_raw", "enriched", "chunk_*.json")
DB_PATH = os.path.join(BASE_DIR, "data", "grammar.sqlite")

HSK_ORDER = {
    "HSK1": 1,
    "HSK2": 2,
    "HSK3": 3,
    "HSK4": 4,
    "HSK5": 5,
    "HSK6": 6,
    "HSK7-9": 7,
}

CLUSTERS = [
    (
        "verbs-aspect",
        "Verbs, Aspect & Complements",
        "Modal verbs, separable verbs, 了/着/过 aspect, and result/directional/potential complements.",
        "#0071e3",
        1,
    ),
    (
        "sentence-patterns",
        "Sentence Patterns & Structures",
        "Core sentence frames: 把, 被, 是…的, comparisons, existential sentences, and questions.",
        "#5856d6",
        2,
    ),
    (
        "connectors-clauses",
        "Connectors & Complex Clauses",
        "Conjunctions, cause-effect, concession, conditionals, and multi-clause discourse links.",
        "#0d9488",
        3,
    ),
    (
        "fixed-patterns",
        "Fixed Patterns & Frames",
        "High-utility paired frames like 越…越…, 一边…一边…, 除了…以外…, and idiomatic templates.",
        "#d97706",
        4,
    ),
    (
        "adverbs-particles",
        "Adverbs & Particles",
        "Degree, time, frequency, and attitude adverbs plus structural & modal particles (的/地/得/吗/呢/吧).",
        "#db2777",
        5,
    ),
    (
        "prepositions-time",
        "Prepositions, Space & Time",
        "Prepositions (在/从/给/对/关于), spatial localizers, and time/place adverbial order.",
        "#1d7f46",
        6,
    ),
    (
        "nouns-measures",
        "Nouns, Pronouns & Measures",
        "Personal/interrogative/demonstrative pronouns, classifiers, numbers, and approximations.",
        "#0284c7",
        7,
    ),
    (
        "word-building",
        "Word Building & Phrases",
        "Prefixes, suffixes, phrase structure types, and core sentence constituent roles.",
        "#7c3aed",
        8,
    ),
]

VALID_CLUSTER_IDS = {c[0] for c in CLUSTERS}


def build_database() -> None:
    cedict.load()

    with open(RAW_TSV, encoding="utf-8") as f:
        raw_rows = list(csv.DictReader(f, delimiter="\t"))

    enriched_by_id: Dict[int, Dict[str, Any]] = {}
    for path in sorted(glob.glob(ENRICHED_GLOB)):
        with open(path, encoding="utf-8") as f:
            items = json.load(f)
        for item in items:
            enriched_by_id[int(item["id"])] = item

    missing = [i for i in range(1, len(raw_rows) + 1) if i not in enriched_by_id]
    if missing:
        raise RuntimeError(f"Missing enriched entries for IDs: {missing[:20]} (total {len(missing)})")

    tmp_db = DB_PATH + ".tmp"
    if os.path.exists(tmp_db):
        os.remove(tmp_db)

    conn = sqlite3.connect(tmp_db)
    cur = conn.cursor()
    cur.executescript(
        """
        CREATE TABLE grammar_clusters (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            description TEXT NOT NULL,
            color TEXT NOT NULL,
            sort_order INTEGER NOT NULL
        );

        CREATE TABLE grammar_points (
            id INTEGER PRIMARY KEY,
            hsk_level TEXT NOT NULL,
            hsk_order INTEGER NOT NULL,
            pattern TEXT NOT NULL,
            short_title TEXT NOT NULL,
            cluster_id TEXT NOT NULL,
            subcategory TEXT NOT NULL,
            importance INTEGER NOT NULL,
            when_to_use TEXT NOT NULL,
            how_to_use TEXT NOT NULL,
            raw_grammar_type TEXT,
            raw_category_type TEXT,
            raw_grammar_detail TEXT,
            examples_json TEXT NOT NULL,
            FOREIGN KEY (cluster_id) REFERENCES grammar_clusters(id)
        );

        CREATE INDEX idx_gp_level ON grammar_points(hsk_order, hsk_level);
        CREATE INDEX idx_gp_cluster ON grammar_points(cluster_id);
        CREATE INDEX idx_gp_importance ON grammar_points(importance);
        """
    )

    cur.executemany(
        "INSERT INTO grammar_clusters (id, name, description, color, sort_order) VALUES (?, ?, ?, ?, ?)",
        CLUSTERS,
    )

    rows_to_insert: List[tuple] = []
    for idx, raw in enumerate(raw_rows, start=1):
        enr = enriched_by_id[idx]
        level = raw["examLevelId"].strip()
        hsk_order = HSK_ORDER.get(level, 99)
        cluster_id = str(enr.get("cluster_id") or "").strip()
        if cluster_id not in VALID_CLUSTER_IDS:
            cluster_id = "fixed-patterns"
        importance = int(enr.get("importance") or 2)
        importance = max(1, min(3, importance))

        examples_out = []
        for ex in enr.get("examples") or []:
            zh = str(ex.get("zh") or "").strip()
            en = str(ex.get("en") or "").strip()
            if not zh:
                continue
            py_marked, _ = chinese_sentence_pinyin(zh)
            examples_out.append({"zh": zh, "pinyin": py_marked, "en": en})

        if len(examples_out) < 3:
            raise RuntimeError(f"Grammar point id={idx} ({raw['content']}) has only {len(examples_out)} examples")

        rows_to_insert.append(
            (
                idx,
                level,
                hsk_order,
                raw["content"].strip(),
                str(enr.get("short_title") or raw["content"]).strip(),
                cluster_id,
                str(enr.get("subcategory") or raw["categoryType"] or "General").strip(),
                importance,
                str(enr.get("when_to_use") or "").strip(),
                str(enr.get("how_to_use") or "").strip(),
                raw["grammarType"].strip(),
                raw["categoryType"].strip(),
                raw["grammarDetail"].strip(),
                json.dumps(examples_out, ensure_ascii=False),
            )
        )

    cur.executemany(
        """
        INSERT INTO grammar_points (
            id, hsk_level, hsk_order, pattern, short_title, cluster_id,
            subcategory, importance, when_to_use, how_to_use,
            raw_grammar_type, raw_category_type, raw_grammar_detail, examples_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        rows_to_insert,
    )

    conn.commit()
    conn.close()
    os.replace(tmp_db, DB_PATH)
    print(f"Built {DB_PATH} successfully with {len(rows_to_insert)} grammar points across {len(CLUSTERS)} clusters.")


if __name__ == "__main__":
    build_database()

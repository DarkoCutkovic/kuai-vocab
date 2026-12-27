import gzip
import os
import re
import sqlite3
import threading
import urllib.request
from typing import List, Optional

DATA_DIR = os.path.join(os.path.dirname(__file__), "data")
DATA_PATH = os.path.join(DATA_DIR, "cedict_ts.u8.gz")
DB_PATH = os.path.join(DATA_DIR, "cedict.sqlite")
CEDICT_URL = "https://www.mdbg.net/chinese/export/cedict/cedict_1_0_ts_utf-8_mdbg.txt.gz"

TONE_MARKS = {
    "a": "āáǎàa",
    "e": "ēéěèe",
    "i": "īíǐìi",
    "o": "ōóǒòo",
    "u": "ūúǔùu",
    "ü": "ǖǘǚǜü",
}

CEDICT_LINE_RE = re.compile(r"^(\S+)\s+(\S+)\s+\[([^\]]+)\]\s+/(.+)/$")


def syllable_num_to_mark(syllable: str) -> str:
    """Convert a single numbered pinyin syllable like 'ni3' or 'lu:4' to 'nǐ' or 'lǜ'."""
    if not syllable:
        return syllable
    s = syllable.replace("u:", "ü").replace("U:", "Ü").replace("v", "ü").replace("V", "Ü")
    if s[-1] not in "12345":
        return s
    tone = int(s[-1])
    base = s[:-1]
    if tone == 5:
        return base

    idx = tone - 1
    lower = base.lower()

    def apply_at(pos: int) -> str:
        ch = base[pos]
        lo = ch.lower()
        if lo not in TONE_MARKS:
            return base
        marked = TONE_MARKS[lo][idx]
        if ch.isupper():
            marked = marked.upper()
        return base[:pos] + marked + base[pos + 1 :]

    for v in ("a", "e"):
        pos = lower.find(v)
        if pos != -1:
            return apply_at(pos)
    pos = lower.find("ou")
    if pos != -1:
        return apply_at(pos)
    for pos in range(len(lower) - 1, -1, -1):
        if lower[pos] in "iouvü":
            return apply_at(pos)
    return base


def pinyin_num_to_marked(pinyin_num: str, join_word: bool = True) -> str:
    """Convert space-separated numbered pinyin like 'ka1 fei1' to 'kāfēi'."""
    parts = pinyin_num.strip().split()
    converted = [syllable_num_to_mark(p) for p in parts]
    if not join_word:
        return " ".join(converted)
    out = ""
    for i, syl in enumerate(converted):
        if i > 0 and syl and syl[0].lower() in "aeoāáǎàēéěèōóǒò":
            out += "'" + syl
        else:
            out += syl
    return out


def pinyin_num_compact(pinyin_num: str) -> str:
    """Format numbered pinyin like HSK deck: 'peng2you' / 'wo3' / 'ka1fei1'."""
    parts = pinyin_num.strip().split()
    cleaned = [p.replace("u:", "v").replace("U:", "V") for p in parts]
    return "".join(cleaned)


def clean_cedict_definitions(raw_defs: List[str]) -> str:
    """Filter classifiers and noisy cross-references to produce concise HSK-style meaning."""
    good: List[str] = []
    fallback: List[str] = []
    for d in raw_defs:
        d = d.strip()
        if not d:
            continue
        if (
            d.startswith("CL:")
            or d.startswith("surname ")
            or d.startswith("old variant of")
            or d.startswith("(slang)")
            or d.startswith("(Internet slang)")
            or d.startswith("(Tw)")
        ):
            continue
        if d.startswith("variant of ") or d.startswith("see ") or d.startswith("abbr. for "):
            fallback.append(d)
            continue
        d_clean = re.sub(r"\s*\(CL:[^)]+\)", "", d)
        d_clean = re.sub(r"\s*\[[^\]]+\]", "", d_clean)
        d_clean = re.sub(
            r"^\((?:loanword|coll\.|fig\.|lit\.|archaic|dialect|Taiwan|PRC)\)\s*",
            "",
            d_clean,
            flags=re.IGNORECASE,
        )
        d_clean = re.sub(r"\s+", " ", d_clean).strip(" ;,")
        if d_clean and d_clean not in good:
            good.append(d_clean)
    chosen = good[:2] if good else fallback[:2]
    return "; ".join(chosen)


class CedictIndex:
    """SQLite-backed CC-CEDICT index: <10 MB RAM, instant startup, sub-ms lookups."""

    def __init__(self, gz_path: str = DATA_PATH, db_path: str = DB_PATH):
        self.gz_path = gz_path
        self.db_path = db_path
        self._conn: Optional[sqlite3.Connection] = None
        self._lock = threading.RLock()
        self._gloss_cache: dict = {}
        self._zh_cache: dict = {}

    def _ensure_db(self) -> None:
        if os.path.isfile(self.db_path) and os.path.getsize(self.db_path) > 100_000:
            return
        os.makedirs(os.path.dirname(self.db_path), exist_ok=True)
        if not os.path.isfile(self.gz_path):
            req = urllib.request.Request(CEDICT_URL, headers={"User-Agent": "Mozilla/5.0"})
            with urllib.request.urlopen(req, timeout=25) as resp, open(self.gz_path, "wb") as out:
                out.write(resp.read())

        tmp_db = self.db_path + ".tmp"
        if os.path.exists(tmp_db):
            os.remove(tmp_db)
        conn = sqlite3.connect(tmp_db)
        cur = conn.cursor()
        cur.executescript(
            """
            PRAGMA synchronous = OFF;
            PRAGMA journal_mode = MEMORY;
            CREATE TABLE entries (
                id INTEGER PRIMARY KEY,
                simp TEXT NOT NULL,
                trad TEXT NOT NULL,
                py_raw TEXT NOT NULL,
                py_lower TEXT NOT NULL,
                py_marked TEXT NOT NULL,
                py_num TEXT NOT NULL,
                meaning TEXT NOT NULL,
                is_surname INTEGER NOT NULL
            );
            CREATE TABLE eng_index (
                term TEXT NOT NULL,
                score INTEGER NOT NULL,
                entry_id INTEGER NOT NULL
            );
            """
        )

        entry_rows = []
        eng_rows = []
        eid = 0
        with gzip.open(self.gz_path, "rt", encoding="utf-8") as f:
            for line in f:
                if not line or line.startswith("#"):
                    continue
                m = CEDICT_LINE_RE.match(line.strip())
                if not m:
                    continue
                trad, simp, py_num, defs_str = m.groups()
                raw_defs = [d.strip() for d in defs_str.split("/") if d.strip()]
                is_surname = 1 if all(d.lower().startswith("surname ") for d in raw_defs) else 0
                meaning = clean_cedict_definitions(raw_defs)
                eid += 1
                entry_rows.append(
                    (
                        eid,
                        simp,
                        trad,
                        py_num,
                        py_num.lower().strip(),
                        pinyin_num_to_marked(py_num, join_word=True),
                        pinyin_num_compact(py_num),
                        meaning,
                        is_surname,
                    )
                )
                if not is_surname:
                    for rank, d in enumerate(raw_defs):
                        if d.startswith(("CL:", "variant of ", "old variant of ", "see ", "surname ")):
                            continue
                        base = re.sub(r"\([^)]*\)", "", d).strip().lower()
                        base = re.sub(r"\s+", " ", base)
                        if not base:
                            continue
                        score = rank * 10 + (0 if 1 <= len(simp) <= 2 else len(simp) * 3)
                        eng_rows.append((base, score, eid))
                        if base.startswith("to ") and len(base) > 3:
                            eng_rows.append((base[3:], score + 2, eid))

        cur.executemany(
            "INSERT INTO entries VALUES (?,?,?,?,?,?,?,?,?)", entry_rows
        )
        cur.executemany("INSERT INTO eng_index VALUES (?,?,?)", eng_rows)
        cur.executescript(
            """
            CREATE INDEX idx_entries_simp ON entries(simp);
            CREATE INDEX idx_entries_trad ON entries(trad);
            CREATE INDEX idx_entries_py ON entries(py_lower);
            CREATE INDEX idx_eng_term ON eng_index(term);
            """
        )
        conn.commit()
        conn.close()
        os.replace(tmp_db, self.db_path)

    def load(self) -> None:
        if self._conn is not None:
            return
        with self._lock:
            if self._conn is not None:
                return
            self._ensure_db()
            self._conn = sqlite3.connect(self.db_path, check_same_thread=False)
            self._conn.row_factory = sqlite3.Row

    def lookup_gloss(self, text: str) -> Optional[tuple[str, str]]:
        """Fast cached lookup returning only (pinyin_marked, meaning) for hover glosses."""
        if not text:
            return None
        cached = self._gloss_cache.get(text, ...)
        if cached is not ...:
            return cached
        with self._lock:
            cached = self._gloss_cache.get(text, ...)
            if cached is not ...:
                return cached
            self.load()
            assert self._conn is not None
            cur = self._conn.cursor()
            rows = cur.execute(
                "SELECT py_raw, py_marked, meaning, is_surname FROM entries WHERE simp = ?",
                (text,),
            ).fetchall()
            if not rows:
                rows = cur.execute(
                    "SELECT py_raw, py_marked, meaning, is_surname FROM entries WHERE trad = ?",
                    (text,),
                ).fetchall()
            result: Optional[tuple[str, str]] = None
            if rows:
                best = min(
                    rows,
                    key=lambda r: (
                        r["is_surname"],
                        1 if not r["meaning"] else 0,
                        1 if r["py_raw"][0].isupper() else 0,
                    ),
                )
                result = (best["py_marked"], best["meaning"])
            if len(self._gloss_cache) >= 16384:
                self._gloss_cache.clear()
            self._gloss_cache[text] = result
            return result

    def lookup_chinese(self, text: str) -> Optional[dict]:
        if not text:
            return None
        cached = self._zh_cache.get(text, ...)
        if cached is not ...:
            return cached
        with self._lock:
            cached = self._zh_cache.get(text, ...)
            if cached is not ...:
                return cached
            self.load()
            assert self._conn is not None
            cur = self._conn.cursor()
            rows = cur.execute(
                "SELECT * FROM entries WHERE simp = ?", (text,)
            ).fetchall()
            if not rows:
                rows = cur.execute(
                    "SELECT * FROM entries WHERE trad = ?", (text,)
                ).fetchall()
            if not rows:
                if len(self._zh_cache) >= 8192:
                    self._zh_cache.clear()
                self._zh_cache[text] = None
                return None

            ranked = sorted(
                rows,
                key=lambda r: (
                    r["is_surname"],
                    1 if not r["meaning"] else 0,
                    1 if r["py_raw"][0].isupper() else 0,
                ),
            )
            best = ranked[0]

            readings = []
            for r in ranked:
                if r["py_marked"] not in readings and not r["is_surname"]:
                    readings.append(r["py_marked"])
            homographs = ", ".join(readings[1:4]) if len(readings) > 1 else ""

            same_py_rows = cur.execute(
                "SELECT DISTINCT simp FROM entries WHERE py_lower = ? AND is_surname = 0 AND simp != ? AND length(simp) = ? LIMIT 3",
                (best["py_lower"], best["simplified"] if "simplified" in best.keys() else best["simp"], len(best["simp"])),
            ).fetchall()
            homophones = [r["simp"] for r in same_py_rows]

            out = {
                "simplified": best["simp"],
                "traditional": best["trad"],
                "pinyin_marked": best["py_marked"],
                "pinyin_num": best["py_num"],
                "pinyin_num_raw": best["py_raw"],
                "meaning": best["meaning"],
                "homophone": "，".join(homophones),
                "homograph": homographs,
            }
            if len(self._zh_cache) >= 8192:
                self._zh_cache.clear()
            self._zh_cache[text] = out
            return out

    def lookup_english(self, query: str) -> List[dict]:
        with self._lock:
            self.load()
            assert self._conn is not None
            q = re.sub(r"\s+", " ", query.strip().lower())
            cur = self._conn.cursor()
            rows = cur.execute(
                """
                SELECT e.* FROM eng_index i
                JOIN entries e ON e.id = i.entry_id
                WHERE i.term = ?
                ORDER BY i.score ASC
                LIMIT 15
                """,
                (q,),
            ).fetchall()
            if not rows and q.startswith("to "):
                rows = cur.execute(
                    """
                    SELECT e.* FROM eng_index i
                    JOIN entries e ON e.id = i.entry_id
                    WHERE i.term = ?
                    ORDER BY i.score ASC
                    LIMIT 15
                    """,
                    (q[3:],),
                ).fetchall()
            seen = set()
            results = []
            for r in rows:
                if r["simp"] not in seen:
                    seen.add(r["simp"])
                    results.append(
                        {
                            "simplified": r["simp"],
                            "traditional": r["trad"],
                            "pinyin_marked": r["py_marked"],
                            "pinyin_num": r["py_num"],
                            "meaning": r["meaning"],
                        }
                    )
                if len(results) >= 5:
                    break
            return results


cedict = CedictIndex()

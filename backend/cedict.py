import gzip
import os
import re
import urllib.request
from collections import defaultdict
from typing import Dict, List, Optional, Tuple

DATA_PATH = os.path.join(os.path.dirname(__file__), "data", "cedict_ts.u8.gz")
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

    # Standard pinyin tone placement rules:
    # 1. 'a' or 'e' always takes the tone mark
    for v in ("a", "e"):
        pos = lower.find(v)
        if pos != -1:
            return apply_at(pos)
    # 2. 'ou' -> 'o' takes the mark
    pos = lower.find("ou")
    if pos != -1:
        return apply_at(pos)
    # 3. Otherwise the last vowel takes the mark
    for pos in range(len(lower) - 1, -1, -1):
        if lower[pos] in "iouvü":
            return apply_at(pos)
    return base


def pinyin_num_to_marked(pinyin_num: str, join_word: bool = True) -> str:
    """Convert space-separated numbered pinyin like 'ka1 fei1' to 'kāfēi' (or spaced)."""
    parts = pinyin_num.strip().split()
    converted = [syllable_num_to_mark(p) for p in parts]
    if not join_word:
        return " ".join(converted)
    # Join syllables smoothly; add apostrophe before a/e/o when not first syllable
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
        # Remove inline classifier notes like (CL:杯), bracketed pinyin, and (loanword)
        d_clean = re.sub(r"\s*\(CL:[^)]+\)", "", d)
        d_clean = re.sub(r"\s*\[[^\]]+\]", "", d_clean)
        d_clean = re.sub(r"^\((?:loanword|coll\.|fig\.|lit\.|archaic|dialect|Taiwan|PRC)\)\s*", "", d_clean, flags=re.IGNORECASE)
        d_clean = re.sub(r"\s+", " ", d_clean).strip(" ;,")
        if d_clean and d_clean not in good:
            good.append(d_clean)
    chosen = good[:2] if good else fallback[:2]
    return "; ".join(chosen)


class CedictIndex:
    def __init__(self, path: str = DATA_PATH):
        self.path = path
        self.by_simplified: Dict[str, List[dict]] = defaultdict(list)
        self.by_traditional: Dict[str, List[dict]] = defaultdict(list)
        self.by_pinyin_exact: Dict[str, List[str]] = defaultdict(list)
        self.by_english_exact: Dict[str, List[Tuple[int, dict]]] = defaultdict(list)
        self._loaded = False

    def load(self) -> None:
        if self._loaded:
            return
        if not os.path.exists(self.path):
            try:
                os.makedirs(os.path.dirname(self.path), exist_ok=True)
                req = urllib.request.Request(CEDICT_URL, headers={"User-Agent": "Mozilla/5.0"})
                with urllib.request.urlopen(req, timeout=20) as resp, open(self.path, "wb") as out:
                    out.write(resp.read())
            except Exception:
                return
        if not os.path.exists(self.path):
            return
        with gzip.open(self.path, "rt", encoding="utf-8") as f:
            for line in f:
                if not line or line.startswith("#"):
                    continue
                m = CEDICT_LINE_RE.match(line.strip())
                if not m:
                    continue
                trad, simp, py_num, defs_str = m.groups()
                raw_defs = [d.strip() for d in defs_str.split("/") if d.strip()]
                # Skip pure surname-only entries when ranking primary meanings
                is_surname = all(d.lower().startswith("surname ") for d in raw_defs)
                entry = {
                    "traditional": trad,
                    "simplified": simp,
                    "pinyin_num_raw": py_num,
                    "pinyin_marked": pinyin_num_to_marked(py_num, join_word=True),
                    "pinyin_num": pinyin_num_compact(py_num),
                    "raw_defs": raw_defs,
                    "meaning": clean_cedict_definitions(raw_defs),
                    "is_surname": is_surname,
                }
                self.by_simplified[simp].append(entry)
                if trad != simp:
                    self.by_traditional[trad].append(entry)

                py_key = py_num.lower().strip()
                if not is_surname and simp not in self.by_pinyin_exact[py_key]:
                    self.by_pinyin_exact[py_key].append(simp)

                if not is_surname:
                    for rank, d in enumerate(raw_defs):
                        if d.startswith(("CL:", "variant of ", "old variant of ", "see ", "surname ")):
                            continue
                        # Normalize simple English headwords like "to eat", "coffee", "happy (adj)"
                        base = re.sub(r"\([^)]*\)", "", d).strip().lower()
                        base = re.sub(r"\s+", " ", base)
                        if not base:
                            continue
                        # Score: shorter chinese words (1-3 chars) & earlier definition rank win
                        score = rank * 10 + (0 if 1 <= len(simp) <= 2 else len(simp) * 3)
                        if len(self.by_english_exact[base]) < 15:
                            self.by_english_exact[base].append((score, entry))
                        # Also index without leading "to " for verbs
                        if base.startswith("to ") and len(base) > 3:
                            verb_base = base[3:]
                            if len(self.by_english_exact[verb_base]) < 15:
                                self.by_english_exact[verb_base].append((score + 2, entry))
        self._loaded = True

    def lookup_chinese(self, text: str) -> Optional[dict]:
        self.load()
        entries = self.by_simplified.get(text) or self.by_traditional.get(text)
        if not entries:
            return None
        # Prefer non-surname, non-capitalized-proper-noun entries with real meanings
        ranked = sorted(
            entries,
            key=lambda e: (
                1 if e["is_surname"] else 0,
                1 if not e["meaning"] else 0,
                1 if e["pinyin_num_raw"][0].isupper() else 0,
            ),
        )
        best = ranked[0]
        # Collect alternate readings (homographs)
        readings = []
        for e in ranked:
            if e["pinyin_marked"] not in readings and not e["is_surname"]:
                readings.append(e["pinyin_marked"])
        homographs = ", ".join(readings[1:4]) if len(readings) > 1 else ""

        # Collect homophones (other words with exact same pinyin & same char length)
        py_key = best["pinyin_num_raw"].lower().strip()
        same_py = self.by_pinyin_exact.get(py_key, [])
        homophones = [
            w for w in same_py if w != best["simplified"] and len(w) == len(best["simplified"])
        ][:3]

        return {
            "simplified": best["simplified"],
            "traditional": best["traditional"],
            "pinyin_marked": best["pinyin_marked"],
            "pinyin_num": best["pinyin_num"],
            "pinyin_num_raw": best["pinyin_num_raw"],
            "meaning": best["meaning"],
            "homophone": "，".join(homophones),
            "homograph": homographs,
            "all_entries": ranked,
        }

    def lookup_english(self, query: str) -> List[dict]:
        self.load()
        q = re.sub(r"\s+", " ", query.strip().lower())
        candidates = list(self.by_english_exact.get(q, []))
        if not candidates and q.startswith("to "):
            candidates = list(self.by_english_exact.get(q[3:], []))
        candidates.sort(key=lambda x: x[0])
        seen = set()
        results = []
        for _, entry in candidates:
            if entry["simplified"] not in seen:
                seen.add(entry["simplified"])
                results.append(entry)
        return results[:5]


cedict = CedictIndex()

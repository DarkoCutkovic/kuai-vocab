import asyncio
import base64
import hashlib
import io
import json
import os
import re
import time
import unicodedata
import uuid
from typing import Any, Dict, List, Optional, Set, Tuple
from urllib.parse import quote

import edge_tts
import httpx
import jieba
import jieba.posseg as pseg
from opencc import OpenCC
from PIL import Image
from pypinyin import Style, pinyin

from cedict import cedict, pinyin_num_compact, pinyin_num_to_marked

MEDIA_DIR = os.path.join(os.path.dirname(__file__), "media_cache")
os.makedirs(MEDIA_DIR, exist_ok=True)

cc_s2t = OpenCC("s2t")
cc_t2s = OpenCC("t2s")

CJK_RE = re.compile(r"[\u4e00-\u9fff]")
CJK_TOKEN_RE = re.compile(r"[\u4e00-\u9fff]+")

HEADERS = {
    "User-Agent": "KuaiVocab/1.0 (https://github.com/kuai-vocab; Anki Chinese deck builder)",
}

ZH_PUNCT_MAP = {
    "。": ".",
    "，": ",",
    "、": ",",
    "？": "?",
    "！": "!",
    "：": ":",
    "；": ";",
    "（": "(",
    "）": ")",
    "“": '"',
    "”": '"',
    "‘": "'",
    "’": "'",
    "《": '"',
    "》": '"',
    "……": "...",
    "—": "-",
}

POS_ABBR_MAP = {
    "n": "noun",
    "noun": "noun",
    "v": "verb",
    "vt": "verb",
    "vi": "verb",
    "verb": "verb",
    "adj": "adjective",
    "a": "adjective",
    "adjective": "adjective",
    "adv": "adverb",
    "adverb": "adverb",
    "pron": "pronoun",
    "pronoun": "pronoun",
    "prep": "preposition",
    "preposition": "preposition",
    "conj": "conjunction",
    "conjunction": "conjunction",
    "int": "interjection",
    "interj": "interjection",
    "interjection": "interjection",
    "num": "numeral",
    "numeral": "numeral",
    "aux": "auxiliary",
    "auxiliary": "auxiliary",
    "art": "article",
    "phr": "phrase",
    "phrase": "phrase",
    "名": "noun",
    "动": "verb",
    "形": "adjective",
    "副": "adverb",
    "代": "pronoun",
    "介": "preposition",
    "连": "conjunction",
    "助": "auxiliary",
    "量": "measure word",
    "数": "numeral",
    "叹": "interjection",
    "拟声": "onomatopoeia",
}

JIEBA_POS_MAP = {
    "n": "noun",
    "nr": "noun",
    "ns": "noun",
    "nt": "noun",
    "nz": "noun",
    "ng": "noun",
    "t": "noun",
    "s": "noun",
    "f": "noun",
    "v": "verb",
    "vd": "verb",
    "vn": "verb",
    "vg": "verb",
    "a": "adjective",
    "ad": "adjective",
    "an": "adjective",
    "ag": "adjective",
    "d": "adverb",
    "r": "pronoun",
    "p": "preposition",
    "c": "conjunction",
    "u": "auxiliary",
    "q": "measure word",
    "m": "numeral",
    "e": "interjection",
    "y": "particle",
    "o": "onomatopoeia",
    "l": "phrase",
    "i": "idiom",
}

IMAGE_SKIP_KEYWORDS = (
    "flag",
    "map",
    "locator",
    "coat of arms",
    "seal of",
    "logo",
    "icon",
    "symbol",
    "diagram",
    "chart",
    "schema",
    "layout",
    "plan",
    "blueprint",
    "signature",
    "autograph",
    "stroke order",
    "calligraphy",
    "commons-logo",
    "wikiquote",
    "disambig",
    "question_book",
    "crop",
    "rev.",
    "portrait",
)


def contains_cjk(text: str) -> bool:
    return bool(CJK_RE.search(text or ""))


def short_hash(value: str) -> str:
    return hashlib.sha1(value.encode("utf-8")).hexdigest()[:12]


def to_simplified(text: str) -> str:
    return cc_t2s.convert(text)


def to_traditional(text: str) -> str:
    return cc_s2t.convert(text)


def chinese_word_pinyin(word: str) -> Tuple[str, str]:
    """Return (Pinyin.1 tone-marked, Pinyin.2 numbered) for a Chinese word."""
    entry = cedict.lookup_chinese(word)
    if entry:
        return entry["pinyin_marked"], entry["pinyin_num"]

    # Fallback via pypinyin
    marked_list = [item[0] for item in pinyin(word, style=Style.TONE, heteronym=False)]
    num_list = [item[0] for item in pinyin(word, style=Style.TONE3, neutral_tone_with_five=True, heteronym=False)]
    marked = ""
    for i, syl in enumerate(marked_list):
        if i > 0 and syl and syl[0].lower() in "aeoāáǎàēéěèōóǒò":
            marked += "'" + syl
        else:
            marked += syl
    numbered = "".join(s.replace("ü", "v") for s in num_list)
    return marked, numbered


def chinese_sentence_pinyin(sentence: str) -> Tuple[str, str]:
    """Generate clean word-spaced SentencePinyin.1 and SentencePinyin.2 matching HSK deck style."""
    clean = re.sub(r"<[^>]+>", "", sentence).strip()
    if not clean:
        return "", ""

    tokens = list(jieba.cut(clean))
    marked_parts: List[str] = []
    num_parts: List[str] = []

    for tok in tokens:
        tok = tok.strip()
        if not tok:
            continue
        if contains_cjk(tok):
            entry = cedict.lookup_chinese(tok)
            if entry:
                m_str = entry["pinyin_marked"]
                n_str = entry["pinyin_num"]
            else:
                m_str, n_str = chinese_word_pinyin(tok)
            marked_parts.append(m_str)
            num_parts.append(n_str)
        else:
            mapped = ZH_PUNCT_MAP.get(tok, tok)
            if mapped in ".,?!:;)" and marked_parts:
                marked_parts[-1] += mapped
                num_parts[-1] += mapped
            elif mapped in "(\"" and marked_parts:
                marked_parts.append(mapped)
                num_parts.append(mapped)
            else:
                marked_parts.append(mapped)
                num_parts.append(mapped)

    def finalize(parts: List[str]) -> str:
        s = " ".join(parts)
        s = re.sub(r"\s+([.,?!:;)])", r"\1", s)
        s = re.sub(r"([(\"])\s+", r"\1", s)
        s = s.strip()
        if s:
            s = s[0].upper() + s[1:]
        return s

    return finalize(marked_parts), finalize(num_parts)


def _replace_word_span(text: str, word: str, replacement: str) -> str:
    """Replace `word` in `text`, preferring an exact jieba token boundary over a substring inside a compound."""
    if not word or word not in text:
        return text
    for tok, start, end in jieba.tokenize(text):
        if tok == word:
            return text[:start] + replacement + text[end:]
    return text.replace(word, replacement, 1)


def format_sentence_variants(
    sentence_simp: str,
    word_simp: str,
    word_trad: str,
) -> Dict[str, str]:
    """Build SentenceSimplified (bolded), SentenceTraditional (bolded), and both Cloze fields."""
    raw_simp = re.sub(r"</?b>", "", sentence_simp).strip()
    raw_trad = to_traditional(raw_simp)

    if word_simp and word_simp in raw_simp:
        sent_simp_bold = _replace_word_span(raw_simp, word_simp, f"<b>{word_simp}</b>")
        sent_simp_cloze = _replace_word_span(raw_simp, word_simp, "[ ]")
    else:
        sent_simp_bold = raw_simp
        sent_simp_cloze = raw_simp

    target_trad = word_trad if (word_trad and word_trad in raw_trad) else to_traditional(word_simp)
    if target_trad and target_trad in raw_trad:
        sent_trad_bold = _replace_word_span(raw_trad, target_trad, f"<b>{target_trad}</b>")
        sent_trad_cloze = _replace_word_span(raw_trad, target_trad, "[ ]")
    else:
        sent_trad_bold = raw_trad
        sent_trad_cloze = raw_trad

    py1, py2 = chinese_sentence_pinyin(raw_simp)
    return {
        "SentenceSimplified": sent_simp_bold,
        "SentenceTraditional": sent_trad_bold,
        "SentenceSimplifiedCloze": sent_simp_cloze,
        "SentenceTraditionalCloze": sent_trad_cloze,
        "SentencePinyin.1": py1,
        "SentencePinyin.2": py2,
        "rawSentence": raw_simp,
    }


def infer_pos_jieba(word_simp: str, meaning: str = "") -> str:
    # Strong English-gloss heuristic first (e.g. "to run; to jog" -> verb)
    low_m = (meaning or "").strip().lower()
    if low_m.startswith("to "):
        return "verb"
    pairs = list(pseg.cut(word_simp))
    if not pairs:
        return "noun"
    if len(pairs) == 1:
        flag = pairs[0].flag.lower()
        return JIEBA_POS_MAP.get(flag, JIEBA_POS_MAP.get(flag[:1], "noun"))
    if len(word_simp) >= 4:
        return "phrase"
    flag = pairs[0].flag.lower()
    return JIEBA_POS_MAP.get(flag, JIEBA_POS_MAP.get(flag[:1], "noun"))


def extract_pos_from_youdao(data: dict, is_english_query: bool) -> str:
    # English query: check ec.word[0].trs for "n. ...", "v. ...", "adj. ..."
    if is_english_query:
        try:
            trs = data.get("ec", {}).get("word", [{}])[0].get("trs", [])
            for item in trs:
                line = item.get("tr", [{}])[0].get("l", {}).get("i", [""])[0]
                m = re.match(r"^\s*([a-zA-Z]+)\.", line)
                if m:
                    abbr = m.group(1).lower()
                    if abbr in POS_ABBR_MAP:
                        return POS_ABBR_MAP[abbr]
        except Exception:
            pass
    else:
        # Chinese query: check newhh / ce_new / ce for Chinese POS tags
        try:
            newhh = data.get("newhh", {}).get("dataList", [])
            for item in newhh:
                for sense in item.get("sense", []):
                    pos = sense.get("pos", "")
                    if pos and pos in POS_ABBR_MAP:
                        return POS_ABBR_MAP[pos]
        except Exception:
            pass
        try:
            trs = data.get("ce", {}).get("word", [{}])[0].get("trs", [])
            for item in trs:
                tran = item.get("tr", [{}])[0].get("l", {}).get("#tran", "")
                m = re.match(r"^\s*([a-zA-Z]+)\.", tran)
                if m and m.group(1).lower() in POS_ABBR_MAP:
                    return POS_ABBR_MAP[m.group(1).lower()]
        except Exception:
            pass
    return ""


def extract_chinese_from_youdao_en(data: dict) -> Optional[str]:
    """Extract the most natural Simplified Chinese translation for an English word from Youdao."""
    try:
        trs = data.get("ec", {}).get("word", [{}])[0].get("trs", [])
        for item in trs:
            line = item.get("tr", [{}])[0].get("l", {}).get("i", [""])[0]
            # Remove leading POS like "n. " or "vt. "
            body = re.sub(r"^[a-zA-Z]+\.\s*", "", line).strip()
            # Split by Chinese semicolons / commas / parentheses
            parts = re.split(r"[；;，,（(]", body)
            for p in parts:
                p = p.strip()
                m = CJK_TOKEN_RE.search(p)
                if m and 1 <= len(m.group(0)) <= 6:
                    return m.group(0)
    except Exception:
        pass
    try:
        wtrans = data.get("web_trans", {}).get("web-translation", [])
        if wtrans:
            for tr in wtrans[0].get("trans", []):
                val = tr.get("value", "").strip()
                m = CJK_TOKEN_RE.search(val)
                if m and 1 <= len(m.group(0)) <= 6:
                    return m.group(0)
    except Exception:
        pass
    return None


def extract_english_from_youdao_zh(data: dict) -> str:
    """Extract clean English glosses for a Chinese word from Youdao."""
    glosses: List[str] = []
    try:
        trs = data.get("ce", {}).get("word", [{}])[0].get("trs", [])
        for item in trs:
            l_items = item.get("tr", [{}])[0].get("l", {}).get("i", [])
            parts = []
            for x in l_items:
                if isinstance(x, dict) and "#text" in x:
                    parts.append(x["#text"].strip())
                elif isinstance(x, str) and x.strip():
                    parts.append(x.strip())
            text = " ".join(p for p in parts if p).strip()
            if text and text not in glosses:
                glosses.append(text)
    except Exception:
        pass
    if not glosses:
        try:
            wtrans = data.get("web_trans", {}).get("web-translation", [])
            if wtrans:
                for tr in wtrans[0].get("trans", [])[:3]:
                    val = tr.get("value", "").strip()
                    if val and val not in glosses:
                        glosses.append(val)
        except Exception:
            pass
    return "; ".join(glosses[:3])


def extract_youdao_sentences(data: dict, word_simp: str) -> List[Tuple[str, str]]:
    pairs: List[Tuple[str, str]] = []
    try:
        sents = data.get("blng_sents_part", {}).get("sentence-pair", [])
        for s in sents:
            zh = re.sub(r"<[^>]+>", "", s.get("sentence", "")).strip()
            en = re.sub(r"<[^>]+>", "", s.get("sentence-translation", "")).strip()
            # Swap if English query put English in sentence and Chinese in translation
            if not contains_cjk(zh) and contains_cjk(en):
                zh, en = en, zh
            if zh and en and contains_cjk(zh):
                zh_simp = to_simplified(zh)
                if not word_simp or word_simp in zh_simp:
                    pairs.append((zh_simp, en))
    except Exception:
        pass
    return pairs


async def fetch_youdao(client: httpx.AsyncClient, query: str) -> dict:
    try:
        r = await client.get(
            "https://dict.youdao.com/jsonapi",
            params={"q": query},
            headers=HEADERS,
            timeout=6.0,
        )
        if r.status_code == 200:
            return r.json()
    except Exception:
        pass
    return {}


async def translate_mymemory(client: httpx.AsyncClient, text: str, langpair: str) -> str:
    try:
        r = await client.get(
            "https://api.mymemory.translated.net/get",
            params={"q": text, "langpair": langpair},
            headers=HEADERS,
            timeout=7.0,
        )
        if r.status_code == 200:
            data = r.json()
            translated = (data.get("responseData") or {}).get("translatedText", "").strip()
            if translated and "MYMEMORY WARNING" not in translated.upper():
                return translated
    except Exception:
        pass
    return ""


async def fetch_tatoeba_sentences(
    client: httpx.AsyncClient, word_simp: str
) -> List[Tuple[str, str]]:
    """Fetch natural everyday Chinese-English example sentences from Tatoeba."""
    results: List[Tuple[str, str]] = []
    try:
        r = await client.get(
            "https://tatoeba.org/en/api_v0/search",
            params={
                "from": "cmn",
                "to": "eng",
                "query": word_simp,
                "trans_filter": "limit",
                "trans_to": "eng",
            },
            headers=HEADERS,
            timeout=7.0,
        )
        if r.status_code != 200:
            return []
        data = r.json()
        for item in data.get("results", []):
            zh_raw = (item.get("text") or "").strip()
            if not zh_raw:
                continue
            zh_simp = to_simplified(zh_raw)
            if word_simp not in zh_simp:
                continue
            # Find English translation
            en_text = ""
            for trans_group in item.get("translations", []):
                for tr in trans_group:
                    if tr.get("lang") == "eng" and tr.get("text"):
                        en_text = tr["text"].strip()
                        break
                if en_text:
                    break
            if en_text:
                results.append((zh_simp, en_text))
    except Exception:
        pass
    return results


async def fetch_tatoeba_sentences_by_english(
    client: httpx.AsyncClient, english_query: str, word_simp: str
) -> List[Tuple[str, str]]:
    """Fetch English->Mandarin Tatoeba sentences matching an English meaning keyword and containing `word_simp`."""
    q = (english_query or "").strip()
    if not q or not word_simp:
        return []
    results: List[Tuple[str, str]] = []
    try:
        r = await client.get(
            "https://tatoeba.org/en/api_v0/search",
            params={
                "from": "eng",
                "to": "cmn",
                "query": q,
                "trans_filter": "limit",
                "trans_to": "cmn",
            },
            headers=HEADERS,
            timeout=7.0,
        )
        if r.status_code != 200:
            return []
        data = r.json()
        for item in data.get("results", []):
            en_text = (item.get("text") or "").strip()
            if not en_text:
                continue
            for trans_group in item.get("translations", []):
                for tr in trans_group:
                    if tr.get("lang") == "cmn" and tr.get("text"):
                        zh_simp = to_simplified(tr["text"].strip())
                        if word_simp in zh_simp:
                            results.append((zh_simp, en_text))
                            break
    except Exception:
        pass
    return results


EN_GLOSS_STOPWORDS = {
    "to", "a", "an", "the", "of", "by", "for", "with", "from", "as", "or", "and",
    "in", "on", "at", "be", "is", "are", "was", "were", "been", "being",
    "sb", "sth", "etc", "also", "used", "variant", "see", "abbr", "fig", "lit",
    "coll", "pr", "taiwan", "surname", "someone", "something", "oneself", "one",
    "old", "archaic", "dialect", "slang", "idiom", "cl",
}

EN_IRREGULAR_GROUPS = (
    ("be", "am", "is", "are", "was", "were", "been"),
    ("have", "has", "had"),
    ("do", "does", "did", "done"),
    ("go", "goes", "went", "gone"),
    ("come", "came"),
    ("see", "saw", "seen"),
    ("eat", "ate", "eaten"),
    ("drink", "drank", "drunk"),
    ("run", "ran"),
    ("give", "gave", "given"),
    ("take", "took", "taken"),
    ("make", "made"),
    ("buy", "bought"),
    ("sell", "sold"),
    ("write", "wrote", "written"),
    ("speak", "spoke", "spoken"),
    ("say", "said"),
    ("tell", "told"),
    ("know", "knew", "known"),
    ("think", "thought"),
    ("find", "found"),
    ("leave", "left"),
    ("feel", "felt"),
    ("bring", "brought"),
    ("begin", "began", "begun"),
    ("keep", "kept"),
    ("hold", "held"),
    ("stand", "stood"),
    ("hear", "heard"),
    ("sleep", "slept"),
    ("meet", "met"),
    ("pay", "paid"),
    ("sit", "sat"),
    ("send", "sent"),
    ("build", "built"),
    ("spend", "spent"),
    ("fall", "fell", "fallen"),
    ("fly", "flew", "flown"),
    ("swim", "swam", "swum"),
    ("sing", "sang", "sung"),
    ("drive", "drove", "driven"),
    ("ride", "rode", "ridden"),
    ("break", "broke", "broken"),
    ("choose", "chose", "chosen"),
    ("wear", "wore", "worn"),
    ("win", "won"),
    ("lose", "lost"),
    ("teach", "taught"),
    ("catch", "caught"),
    ("grow", "grew", "grown"),
    ("draw", "drew", "drawn"),
    ("throw", "threw", "thrown"),
    ("forget", "forgot", "forgotten"),
    ("understand", "understood"),
    ("get", "got", "gotten"),
    ("child", "children"),
    ("man", "men"),
    ("woman", "women"),
    ("person", "people"),
    ("foot", "feet"),
    ("tooth", "teeth"),
    ("mouse", "mice"),
    ("good", "better", "best"),
    ("bad", "worse", "worst"),
)

_IRREGULAR_MAP: Dict[str, Set[str]] = {}
for _grp in EN_IRREGULAR_GROUPS:
    _grp_set = set(_grp)
    for _w in _grp:
        _IRREGULAR_MAP[_w] = _grp_set


def _ascii_lower(text: str) -> str:
    """Fold accents (e.g. sauté -> saute) and lowercase."""
    decomposed = unicodedata.normalize("NFKD", text or "")
    stripped = "".join(ch for ch in decomposed if not unicodedata.combining(ch))
    return stripped.lower()


def _english_inflections(word: str) -> Set[str]:
    """Generate common English inflected forms for a base keyword so 'fry' matches 'fried'/'frying'."""
    w = _ascii_lower(word).strip()
    if not w:
        return set()
    forms: Set[str] = {w, w + "s", w + "es", w + "ed", w + "ing", w + "er", w + "est"}
    if w in _IRREGULAR_MAP:
        forms.update(_IRREGULAR_MAP[w])
    if len(w) >= 2:
        if w.endswith("y") and w[-2] not in "aeiou":
            base = w[:-1]
            forms.update({base + "ies", base + "ied", base + "ier", base + "iest"})
        if w.endswith("e"):
            base = w[:-1]
            forms.update({w + "d", base + "ing", base + "er", base + "est", base + "ation", base + "ations"})
        if len(w) <= 5 and w[-1] in "bdfglmnprt" and w[-2] in "aeiou":
            doubled = w + w[-1]
            forms.update({doubled + "ed", doubled + "ing", doubled + "er", doubled + "est"})
    return forms


def _extract_gloss_keywords(text: str) -> List[List[str]]:
    """Split a dictionary meaning string into ordered glosses, each containing clean content keywords."""
    if not text:
        return []
    gloss_groups: List[List[str]] = []
    for raw_gloss in re.split(r"[;,/]", text):
        # Remove parenthetical notes like "(in real estate etc)" and classifiers like "CL:..."
        cleaned = re.sub(r"\([^)]*\)|\[[^\]]*\]", " ", raw_gloss)
        cleaned = re.sub(r"\bCL:[^;,/]+", " ", cleaned)
        norm = _ascii_lower(cleaned)
        words = re.findall(r"[a-z]{2,}", norm)
        filtered = [w for w in words if w not in EN_GLOSS_STOPWORDS]
        if not filtered and words:
            # Keep short functional words if the entire gloss was a function word (e.g., "in", "on")
            filtered = [w for w in words if w not in ("to", "a", "an", "the")]
        if filtered:
            gloss_groups.append(filtered)
    return gloss_groups


def _primary_english_search_term(meaning: str, user_en_query: str = "") -> str:
    """Pick a concise English keyword for reverse Tatoeba lookup."""
    if user_en_query and not contains_cjk(user_en_query):
        return _clean_image_search_term(user_en_query) or user_en_query.strip()
    groups = _extract_gloss_keywords(meaning)
    if not groups:
        return ""
    # Prefer the first short single-word gloss or last word of a hyphenated verb like "stir-fry" -> "fry"
    for grp in groups[:2]:
        if len(grp) == 1:
            return grp[0]
    return groups[0][-1]


def _word_matches_token_boundary(zh: str, word_simp: str) -> Tuple[bool, str, bool]:
    """
    Check if `word_simp` appears as a standalone segmented word in `zh` (not trapped inside an idiom/compound).
    Returns (is_exact_token, matched_pos_tag, is_trapped_in_idiom_or_name).
    """
    pairs = list(pseg.cut(zh))
    for tok, flag in pairs:
        if tok == word_simp:
            return True, flag.lower(), False

    # Handle rare multi-char words that jieba itself splits into sub-tokens even in isolation
    word_parts = list(jieba.cut(word_simp))
    if len(word_parts) > 1:
        toks = [tok for tok, _ in pairs]
        n = len(word_parts)
        for i in range(len(toks) - n + 1):
            if toks[i : i + n] == word_parts:
                return True, pairs[i].flag.lower(), False

    # Otherwise word_simp is a substring inside a larger token (e.g. 炒 in 炒鱿鱼, 马 in 马上/托马斯)
    trapped_idiom_or_name = False
    for tok, flag in pairs:
        if word_simp in tok and tok != word_simp:
            fl = flag.lower()
            if fl in ("i", "l", "nr", "ns", "nt", "nz") or len(tok) >= 4:
                trapped_idiom_or_name = True
                break
    return False, "", trapped_idiom_or_name


def pick_best_sentence(
    candidates: List[Tuple[str, str]],
    word_simp: str,
    meaning: str = "",
    user_en_query: str = "",
    pos: str = "",
) -> Optional[Tuple[str, str]]:
    """
    Score candidate sentences for crisp, HSK-style learner friendliness (6-20 chars),
    strongly preferring standalone word usage (not idioms/compounds) whose English
    translation aligns with the target word's English meaning.
    """
    if not candidates:
        return None

    # Deduplicate preserving order
    seen_pairs: Set[Tuple[str, str]] = set()
    unique_candidates: List[Tuple[str, str]] = []
    for zh, en in candidates:
        key = (zh.strip(), en.strip())
        if key[0] and key[1] and key not in seen_pairs:
            seen_pairs.add(key)
            unique_candidates.append(key)

    if not unique_candidates:
        return None

    user_en_forms: Set[str] = set()
    if user_en_query and not contains_cjk(user_en_query):
        for grp in _extract_gloss_keywords(user_en_query):
            for kw in grp:
                user_en_forms.update(_english_inflections(kw))

    gloss_groups = _extract_gloss_keywords(meaning)
    primary_gloss_forms: Set[str] = set()
    secondary_gloss_forms: Set[str] = set()
    for idx, grp in enumerate(gloss_groups):
        target_set = primary_gloss_forms if idx < 2 else secondary_gloss_forms
        for kw in grp:
            target_set.update(_english_inflections(kw))
    all_meaning_forms = user_en_forms | primary_gloss_forms | secondary_gloss_forms

    def score(pair: Tuple[str, str]) -> float:
        zh, en = pair
        cjk_len = len(CJK_RE.findall(zh))
        # Ideal learner sentence length: ~10 Chinese characters
        length_penalty = abs(cjk_len - 10)
        if cjk_len < 4:
            length_penalty += 15
        if cjk_len > 24:
            length_penalty += 25

        # 1. Chinese word-boundary check (avoid matching 炒 inside 炒鱿鱼 or 马 inside 马上/托马斯)
        if word_simp not in zh:
            boundary_score = 40.0
        else:
            is_exact, tok_flag, is_idiom_or_name = _word_matches_token_boundary(zh, word_simp)
            if is_exact:
                boundary_score = -22.0
                if pos and tok_flag:
                    tok_pos = JIEBA_POS_MAP.get(tok_flag, JIEBA_POS_MAP.get(tok_flag[:1], ""))
                    if tok_pos == pos:
                        boundary_score -= 4.0
            elif is_idiom_or_name:
                boundary_score = 30.0
            else:
                boundary_score = 12.0

        # 2. English meaning alignment check (ensure English translation matches the card's meaning)
        meaning_score = 0.0
        if all_meaning_forms:
            en_tokens = set(re.findall(r"[a-z]{2,}", _ascii_lower(en)))
            if user_en_forms and (en_tokens & user_en_forms):
                meaning_score = -30.0
            elif primary_gloss_forms and (en_tokens & primary_gloss_forms):
                meaning_score = -24.0
            elif secondary_gloss_forms and (en_tokens & secondary_gloss_forms):
                meaning_score = -16.0
            else:
                # English sentence has no lexical overlap with any target gloss (likely idiom/different sense)
                meaning_score = 20.0

        # Slight penalty for weird brackets, quotes, URLs
        noise = 10 if re.search(r"[\[\](){}<>http]", zh + en) else 0
        # Prefer normal punctuation ending
        punct_bonus = -2 if zh.endswith(("。", "？", "！")) else 0
        return length_penalty + boundary_score + meaning_score + noise + punct_bonus

    ranked = sorted(unique_candidates, key=score)
    return ranked[0]


_TTS_SEMAPHORES: Dict[int, asyncio.Semaphore] = {}
_IMG_SEMAPHORES: Dict[int, asyncio.Semaphore] = {}


def _get_tts_sem() -> asyncio.Semaphore:
    loop_id = id(asyncio.get_running_loop())
    sem = _TTS_SEMAPHORES.get(loop_id)
    if sem is None:
        sem = asyncio.Semaphore(2)
        _TTS_SEMAPHORES[loop_id] = sem
    return sem


def _get_img_sem() -> asyncio.Semaphore:
    loop_id = id(asyncio.get_running_loop())
    sem = _IMG_SEMAPHORES.get(loop_id)
    if sem is None:
        sem = asyncio.Semaphore(4)
        _IMG_SEMAPHORES[loop_id] = sem
    return sem


def _atomic_write_bytes(out_path: str, data: bytes) -> None:
    tmp_path = f"{out_path}.{uuid.uuid4().hex[:8]}.tmp"
    try:
        with open(tmp_path, "wb") as f:
            f.write(data)
        os.replace(tmp_path, out_path)
    except Exception:
        if os.path.exists(tmp_path):
            try:
                os.remove(tmp_path)
            except OSError:
                pass
        raise


async def generate_tts_mp3(
    client: httpx.AsyncClient, text: str, prefix: str = "kv_w"
) -> str:
    """Generate Mandarin Chinese MP3 audio via Edge-TTS, Google Translate TTS, and Youdao TTS fallbacks."""
    clean = re.sub(r"<[^>]+>", "", text).strip()
    if not clean:
        return ""
    filename = f"{prefix}_{short_hash(clean)}.mp3"
    out_path = os.path.join(MEDIA_DIR, filename)
    if os.path.isfile(out_path) and os.path.getsize(out_path) > 500:
        return filename

    async with _get_tts_sem():
        # Re-check cache after acquiring semaphore (another concurrent request may have generated it)
        if os.path.isfile(out_path) and os.path.getsize(out_path) > 500:
            return filename

        # Tier 1: Microsoft Edge Neural Mandarin Chinese voice (1 retry on transient socket error)
        for attempt in range(2):
            tmp_path = f"{out_path}.{uuid.uuid4().hex[:8]}.mp3"
            try:
                comm = edge_tts.Communicate(clean, "zh-CN-XiaoxiaoNeural")
                await asyncio.wait_for(comm.save(tmp_path), timeout=12.0)
                if os.path.isfile(tmp_path) and os.path.getsize(tmp_path) > 500:
                    os.replace(tmp_path, out_path)
                    return filename
            except Exception:
                pass
            finally:
                if os.path.exists(tmp_path):
                    try:
                        os.remove(tmp_path)
                    except OSError:
                        pass
            if attempt == 0:
                await asyncio.sleep(0.45)

        # Tier 2: Google Translate Mandarin TTS (reliable for both single words and full sentences)
        try:
            r = await client.get(
                f"https://translate.google.com/translate_tts?ie=UTF-8&q={quote(clean)}&tl=zh-CN&client=tw-ob",
                headers={
                    "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
                    "Referer": "https://translate.google.com/",
                },
                timeout=10.0,
            )
            ct = (r.headers.get("content-type") or "").lower()
            if r.status_code == 200 and len(r.content) > 500 and ("audio" in ct or "mpeg" in ct):
                _atomic_write_bytes(out_path, r.content)
                return filename
        except Exception:
            pass

        # Tier 3: Youdao Mandarin TTS (strip trailing punctuation that causes HTTP 500)
        try:
            yd_clean = re.sub(r"[。！？!?.,，；;：:]+$", "", clean).strip() or clean
            r = await client.get(
                f"https://dict.youdao.com/dictvoice?audio={quote(yd_clean)}&le=zh",
                headers=HEADERS,
                timeout=8.0,
            )
            ct = (r.headers.get("content-type") or "").lower()
            if r.status_code == 200 and len(r.content) > 500 and "json" not in ct and "html" not in ct:
                _atomic_write_bytes(out_path, r.content)
                return filename
        except Exception:
            pass
    return ""


def _is_good_image_title(title: str, mime: str = "") -> bool:
    low = title.lower()
    if mime and mime not in ("image/jpeg", "image/png", "image/webp"):
        return False
    if low.endswith((".svg", ".pdf", ".ogg", ".oga", ".ogv", ".webm", ".tif", ".tiff", ".gif")):
        return False
    for bad in IMAGE_SKIP_KEYWORDS:
        if bad in low:
            return False
    return True


async def _download_and_save_jpeg(
    client: httpx.AsyncClient,
    url: str,
    key_hint: str,
    exact_filename: Optional[str] = None,
) -> Optional[str]:
    filename = exact_filename or f"kv_img_{short_hash(url + key_hint)}.jpg"
    if not re.match(r"^[A-Za-z0-9._-]+$", filename):
        return None
    out_path = os.path.join(MEDIA_DIR, filename)
    if os.path.isfile(out_path) and os.path.getsize(out_path) > 1000:
        return filename

    async with _get_img_sem():
        if os.path.isfile(out_path) and os.path.getsize(out_path) > 1000:
            return filename

        r: Optional[httpx.Response] = None
        for attempt in range(2):
            try:
                resp = await client.get(url, headers=HEADERS, timeout=10.0, follow_redirects=True)
                if resp.status_code == 200 and len(resp.content) >= 1000:
                    r = resp
                    break
                if resp.status_code in (429, 500, 502, 503, 504) and attempt == 0:
                    retry_after = resp.headers.get("retry-after")
                    delay = 0.75
                    if retry_after:
                        try:
                            delay = min(max(float(retry_after), 0.4), 2.5)
                        except ValueError:
                            pass
                    await asyncio.sleep(delay)
                    continue
                return None
            except Exception:
                if attempt == 0:
                    await asyncio.sleep(0.5)
                    continue
                return None

        if r is None:
            return None

        try:
            img = Image.open(io.BytesIO(r.content))
            if img.mode in ("RGBA", "P", "LA"):
                bg = Image.new("RGB", img.size, (255, 255, 255))
                if img.mode == "P":
                    img = img.convert("RGBA")
                bg.paste(img, mask=img.split()[-1] if img.mode in ("RGBA", "LA") else None)
                img = bg
            elif img.mode != "RGB":
                img = img.convert("RGB")
            # Reject tiny icons
            w, h = img.size
            if w < 80 or h < 80:
                return None
            img.thumbnail((440, 440), Image.Resampling.LANCZOS)
            buf = io.BytesIO()
            img.save(buf, format="JPEG", quality=84, optimize=True)
            _atomic_write_bytes(out_path, buf.getvalue())
            return filename
        except Exception:
            return None


def _clean_image_search_term(english_meaning: str) -> str:
    """Turn a dictionary gloss like 'to run; to jog' into a crisp photo search query."""
    if not english_meaning:
        return ""
    parts = [p.strip() for p in re.split(r"[;,/]", english_meaning) if p.strip()]
    first = parts[0]
    is_verb = bool(re.match(r"^to\s+", first, flags=re.IGNORECASE))
    first = re.sub(r"\([^)]*\)", "", first).strip()
    first = re.sub(r"^(to|a|an|the)\s+", "", first, flags=re.IGNORECASE).strip()
    # Convert bare verb glosses like "to run" -> "running" for much better visual photo matches
    if is_verb and first and " " not in first and not first.endswith("ing"):
        if first.endswith("e") and not first.endswith("ee"):
            first = first[:-1] + "ing"
        elif len(first) <= 4 and first[-1] in "bdfglmnprt" and first[-2] in "aeiou":
            first = first + first[-1] + "ing"
        else:
            first = first + "ing"
    return first


async def fetch_candidate_images_with_urls(
    client: httpx.AsyncClient, query: str, limit: int = 4
) -> Tuple[List[str], Dict[str, str]]:
    """Fetch up to `limit` clean JPEG photos from Wikipedia PageImages + Wikimedia Commons, returning (filenames, {filename: source_url})."""
    q = query.strip()
    if not q:
        return [], {}

    candidate_urls: List[str] = []

    async def query_wikipedia() -> List[str]:
        urls: List[str] = []
        try:
            r = await client.get(
                "https://en.wikipedia.org/w/api.php",
                params={
                    "action": "query",
                    "generator": "search",
                    "gsrsearch": q,
                    "gsrlimit": 5,
                    "prop": "pageimages",
                    "pithumbsize": 440,
                    "format": "json",
                },
                headers=HEADERS,
                timeout=6.0,
            )
            if r.status_code == 200:
                pages = (r.json().get("query") or {}).get("pages") or {}
                ordered = sorted(pages.values(), key=lambda p: p.get("index", 999))
                for p in ordered:
                    thumb = (p.get("thumbnail") or {}).get("source")
                    title = p.get("title", "")
                    if thumb and _is_good_image_title(title + " " + thumb):
                        urls.append(thumb)
        except Exception:
            pass
        return urls

    async def query_commons() -> List[str]:
        urls: List[str] = []
        try:
            r = await client.get(
                "https://commons.wikimedia.org/w/api.php",
                params={
                    "action": "query",
                    "generator": "search",
                    "gsrnamespace": 6,
                    "gsrsearch": f"{q} filetype:bitmap",
                    "gsrlimit": 8,
                    "prop": "imageinfo",
                    "iiprop": "url|mime",
                    "iiurlwidth": 440,
                    "format": "json",
                },
                headers=HEADERS,
                timeout=7.0,
            )
            if r.status_code == 200:
                pages = (r.json().get("query") or {}).get("pages") or {}
                ordered = sorted(pages.values(), key=lambda p: p.get("index", 999))
                for p in ordered:
                    title = p.get("title", "")
                    infos = p.get("imageinfo") or []
                    if not infos:
                        continue
                    info = infos[0]
                    mime = info.get("mime", "")
                    thumb = info.get("thumburl") or info.get("url")
                    if thumb and _is_good_image_title(title, mime):
                        urls.append(thumb)
        except Exception:
            pass
        return urls

    wiki_urls, commons_urls = await asyncio.gather(query_wikipedia(), query_commons())
    seen_u = set()
    # Interleave Wikipedia's canonical lead image with Wikimedia Commons real photos
    interleaved: List[str] = []
    if wiki_urls:
        interleaved.append(wiki_urls[0])
    interleaved.extend(commons_urls)
    interleaved.extend(wiki_urls[1:])
    for u in interleaved:
        if u not in seen_u:
            seen_u.add(u)
            candidate_urls.append(u)

    # Download in two polite waves so we don't trigger Wikimedia 429 rate limits
    saved: List[str] = []
    url_map: Dict[str, str] = {}

    async def download_wave(urls_batch: List[str]) -> None:
        if not urls_batch:
            return
        results = await asyncio.gather(
            *(_download_and_save_jpeg(client, u, q) for u in urls_batch)
        )
        for fn, src_url in zip(results, urls_batch):
            if fn and fn not in saved:
                saved.append(fn)
                url_map[fn] = src_url
            if len(saved) >= limit:
                break

    await download_wave(candidate_urls[:limit])
    if len(saved) < limit and len(candidate_urls) > limit:
        await download_wave(candidate_urls[limit : limit + 4])
    return saved, url_map


async def fetch_candidate_images(
    client: httpx.AsyncClient, query: str, limit: int = 4
) -> List[str]:
    """Fetch up to `limit` clean JPEG photos from Wikipedia PageImages + Wikimedia Commons."""
    saved, _ = await fetch_candidate_images_with_urls(client, query, limit=limit)
    return saved


def _restore_data_url_jpeg(data_url: str, filename: str) -> Optional[str]:
    """Decode a base64 data URL (e.g. from an uploaded image) and write it to MEDIA_DIR."""
    if not data_url or not filename or not re.match(r"^[A-Za-z0-9._-]+$", filename):
        return None
    try:
        payload = data_url.split(",", 1)[1] if "," in data_url else data_url
        raw = base64.b64decode(payload)
        if len(raw) < 100:
            return None
        out_path = os.path.join(MEDIA_DIR, filename)
        with open(out_path, "wb") as f:
            f.write(raw)
        return filename
    except Exception:
        return None


def _extract_img_src(html: str) -> str:
    m = re.search(r'<img[^>]+src=["\']([^"\']+)["\']', html or "", flags=re.IGNORECASE)
    return os.path.basename(m.group(1).strip()) if m else ""


async def ensure_card_media_on_disk(cards: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """
    Guarantee every card's image and TTS audio files exist in MEDIA_DIR before building an .apkg.
    Self-heals ephemeral disk wipes (e.g. Render free-tier spin-downs or redeploys) by:
      1. Restoring uploaded images from imageDataUrls
      2. Re-downloading selected Wikipedia/Commons images from imageUrls
      3. Falling back to a fresh image search by imageQuery / Meaning
      4. Regenerating missing TTS MP3s deterministically
    """
    if not cards:
        return cards

    def _has_media(fn: str, min_bytes: int = 500) -> bool:
        if not fn:
            return False
        safe = os.path.basename(fn.strip())
        path = os.path.join(MEDIA_DIR, safe)
        return os.path.isfile(path) and os.path.getsize(path) >= min_bytes

    async with httpx.AsyncClient() as client:
        async def restore_one(raw_card: Dict[str, Any]) -> Dict[str, Any]:
            card = dict(raw_card)

            # 1. Restore missing image
            image_file = (card.get("imageFile") or "").strip() or _extract_img_src(
                str(card.get("SentenceImage") or "")
            )
            if image_file and not _has_media(image_file, min_bytes=500):
                restored: Optional[str] = None
                data_urls = card.get("imageDataUrls") or {}
                if isinstance(data_urls, dict) and data_urls.get(image_file):
                    restored = _restore_data_url_jpeg(data_urls[image_file], image_file)

                if not restored:
                    img_urls = card.get("imageUrls") or {}
                    src_url = img_urls.get(image_file) if isinstance(img_urls, dict) else None
                    if src_url:
                        restored = await _download_and_save_jpeg(
                            client,
                            src_url,
                            str(card.get("imageQuery") or ""),
                            exact_filename=image_file,
                        )

                if not restored:
                    fallback_q = (
                        str(card.get("imageQuery") or "").strip()
                        or _clean_image_search_term(str(card.get("Meaning") or ""))
                        or str(card.get("Meaning") or "").strip()
                    )
                    if fallback_q:
                        fresh_imgs, _ = await fetch_candidate_images_with_urls(
                            client, fallback_q, limit=1
                        )
                        if fresh_imgs:
                            restored = fresh_imgs[0]

                if restored and _has_media(restored, min_bytes=500):
                    card["imageFile"] = restored
                    card["SentenceImage"] = f'<img src="{restored}">'
                else:
                    # Never emit a broken <img src="..."> into the exported .apkg
                    card["imageFile"] = ""
                    card["SentenceImage"] = ""

            # 2. Restore missing word TTS audio
            audio_file = (card.get("audioFile") or "").strip()
            word_simp = str(card.get("Simplified") or "").strip()
            if (audio_file or card.get("Audio")) and not _has_media(audio_file, min_bytes=500):
                if word_simp:
                    regen = await generate_tts_mp3(client, word_simp, prefix="kv_w")
                    if regen:
                        card["audioFile"] = regen
                        card["Audio"] = f"[sound:{regen}]"
                    else:
                        card["audioFile"] = ""
                        card["Audio"] = ""

            # 3. Restore missing sentence TTS audio
            sent_audio_file = (card.get("sentenceAudioFile") or "").strip()
            raw_sent = re.sub(r"<[^>]+>", "", str(card.get("SentenceSimplified") or "")).strip()
            if (sent_audio_file or card.get("SentenceAudio")) and not _has_media(
                sent_audio_file, min_bytes=500
            ):
                if raw_sent:
                    regen = await generate_tts_mp3(client, raw_sent, prefix="kv_s")
                    if regen:
                        card["sentenceAudioFile"] = regen
                        card["SentenceAudio"] = f"[sound:{regen}]"
                    else:
                        card["sentenceAudioFile"] = ""
                        card["SentenceAudio"] = ""

            return card

        return list(await asyncio.gather(*(restore_one(c) for c in cards)))


async def autofill_card(word_input: str, sentence_input: str = "") -> Dict[str, Any]:
    """Autofill all 19 HSK Anki fields + audio + candidate photos for a Chinese or English word."""
    raw_word = (word_input or "").strip()
    raw_sent = (sentence_input or "").strip()
    if not raw_word:
        raise ValueError("Please provide a Chinese or English word.")

    cedict.load()
    is_zh_input = contains_cjk(raw_word)

    async with httpx.AsyncClient() as client:
        # 1. Resolve word metadata
        youdao_data = await fetch_youdao(client, raw_word)
        pos = extract_pos_from_youdao(youdao_data, is_english_query=not is_zh_input)

        word_simp = ""
        word_trad = ""
        pinyin_marked = ""
        pinyin_num = ""
        meaning = ""
        homophone = ""
        homograph = ""
        youdao_zh_data = youdao_data if is_zh_input else {}

        if is_zh_input:
            word_simp = to_simplified(raw_word)
            ced = cedict.lookup_chinese(word_simp) or cedict.lookup_chinese(raw_word)
            if ced:
                word_simp = ced["simplified"]
                word_trad = ced["traditional"]
                pinyin_marked = ced["pinyin_marked"]
                pinyin_num = ced["pinyin_num"]
                meaning = ced["meaning"]
                homophone = ced["homophone"]
                homograph = ced["homograph"]
            else:
                word_trad = to_traditional(word_simp)
                pinyin_marked, pinyin_num = chinese_word_pinyin(word_simp)

            if not meaning:
                meaning = extract_english_from_youdao_zh(youdao_data)
            if not meaning:
                meaning = await translate_mymemory(client, word_simp, "zh-CN|en")
        else:
            # English input -> resolve best Simplified Chinese word
            # Check Youdao first (modern everyday Mandarin!), then CC-CEDICT, then MyMemory
            yd_zh = extract_chinese_from_youdao_en(youdao_data)
            ced_matches = cedict.lookup_english(raw_word)

            if yd_zh:
                word_simp = to_simplified(yd_zh)
            elif ced_matches:
                word_simp = ced_matches[0]["simplified"]
            else:
                mm_zh = await translate_mymemory(client, raw_word, "en|zh-CN")
                m = CJK_TOKEN_RE.search(mm_zh)
                word_simp = to_simplified(m.group(0) if m else mm_zh.strip())

            ced = cedict.lookup_chinese(word_simp)
            if ced:
                word_simp = ced["simplified"]
                word_trad = ced["traditional"]
                pinyin_marked = ced["pinyin_marked"]
                pinyin_num = ced["pinyin_num"]
                homophone = ced["homophone"]
                homograph = ced["homograph"]
                # Keep the user's English input prominently in Meaning
                ced_m = ced["meaning"]
                if raw_word.lower() in ced_m.lower():
                    meaning = ced_m
                elif ced_m:
                    meaning = f"{raw_word}; {ced_m}"
                else:
                    meaning = raw_word
            else:
                word_trad = to_traditional(word_simp)
                pinyin_marked, pinyin_num = chinese_word_pinyin(word_simp)
                meaning = raw_word

            # Also fetch Chinese-side Youdao data if we need sentences or POS
            if not pos or not raw_sent:
                youdao_zh_data = await fetch_youdao(client, word_simp)
                if not pos:
                    pos = extract_pos_from_youdao(youdao_zh_data, is_english_query=False)

        if not pos:
            pos = infer_pos_jieba(word_simp, meaning)

        # 2. Resolve example sentence + image query concurrently
        image_query = _clean_image_search_term(raw_word if not is_zh_input else meaning)
        if not image_query:
            image_query = meaning or raw_word

        async def resolve_sentence() -> Tuple[str, str]:
            if raw_sent:
                if contains_cjk(raw_sent):
                    s_zh = to_simplified(raw_sent)
                    s_en = await translate_mymemory(client, s_zh, "zh-CN|en")
                    return s_zh, s_en
                else:
                    s_en = raw_sent
                    s_zh_raw = await translate_mymemory(client, s_en, "en|zh-CN")
                    s_zh = to_simplified(s_zh_raw) if s_zh_raw else ""
                    return s_zh, s_en

            # Auto-find example sentence from Tatoeba (forward + reverse English) + Youdao
            user_en_query = "" if is_zh_input else raw_word
            en_search_term = _primary_english_search_term(meaning, user_en_query)
            tatoeba_zh_pairs, tatoeba_en_pairs = await asyncio.gather(
                fetch_tatoeba_sentences(client, word_simp),
                fetch_tatoeba_sentences_by_english(client, en_search_term, word_simp),
            )
            yd_pairs = extract_youdao_sentences(youdao_zh_data, word_simp)
            if not is_zh_input:
                yd_pairs.extend(extract_youdao_sentences(youdao_data, word_simp))

            best = pick_best_sentence(
                tatoeba_en_pairs + tatoeba_zh_pairs + yd_pairs,
                word_simp,
                meaning=meaning,
                user_en_query=user_en_query,
                pos=pos,
            )
            if best:
                return best

            # Graceful fallback if word is very rare/specialized
            fallback_zh = f"我今天学了“{word_simp}”这个词。"
            fallback_en = f'I learned the word "{_clean_image_search_term(meaning) or word_simp}" today.'
            return fallback_zh, fallback_en

        (sent_zh, sent_en), (candidate_images, candidate_image_urls) = await asyncio.gather(
            resolve_sentence(),
            fetch_candidate_images_with_urls(client, image_query, limit=4),
        )

        # If first image search returned nothing and we have an English sentence, try a broader keyword
        if not candidate_images and sent_en:
            words_en = [w for w in re.findall(r"[A-Za-z]{4,}", sent_en) if w.lower() not in ("this", "that", "with", "have", "from", "they", "what", "today", "learned", "word")]
            if words_en:
                candidate_images, candidate_image_urls = await fetch_candidate_images_with_urls(
                    client, words_en[0], limit=4
                )

        sent_fields = format_sentence_variants(sent_zh, word_simp, word_trad)

        # 3. Generate word audio & sentence audio concurrently
        word_audio_file, sent_audio_file = await asyncio.gather(
            generate_tts_mp3(client, word_simp, prefix="kv_w"),
            generate_tts_mp3(client, sent_fields["rawSentence"], prefix="kv_s"),
        )

        chosen_image = candidate_images[0] if candidate_images else ""
        key_val = f"daily-{time.strftime('%Y%m%d')}-{short_hash(word_simp + str(time.time()))[:6]}"

        return {
            "Key": key_val,
            "Simplified": word_simp,
            "Traditional": word_trad,
            "Pinyin.1": pinyin_marked,
            "Pinyin.2": pinyin_num,
            "Meaning": meaning,
            "Part of speech": pos,
            "Audio": f"[sound:{word_audio_file}]" if word_audio_file else "",
            "Homophone": homophone,
            "Homograph": homograph,
            "SentenceSimplified": sent_fields["SentenceSimplified"],
            "SentenceTraditional": sent_fields["SentenceTraditional"],
            "SentenceSimplifiedCloze": sent_fields["SentenceSimplifiedCloze"],
            "SentenceTraditionalCloze": sent_fields["SentenceTraditionalCloze"],
            "SentencePinyin.1": sent_fields["SentencePinyin.1"],
            "SentencePinyin.2": sent_fields["SentencePinyin.2"],
            "SentenceMeaning": sent_en,
            "SentenceAudio": f"[sound:{sent_audio_file}]" if sent_audio_file else "",
            "SentenceImage": f'<img src="{chosen_image}">' if chosen_image else "",
            # Helper media metadata for the frontend player & image picker
            "audioFile": word_audio_file,
            "sentenceAudioFile": sent_audio_file,
            "imageFile": chosen_image,
            "candidateImages": candidate_images,
            "imageUrls": candidate_image_urls,
            "imageQuery": image_query,
            "inputLanguage": "zh" if is_zh_input else "en",
        }


AI_PROVIDER_PRESETS: Dict[str, Tuple[str, str]] = {
    "deepseek": ("https://api.deepseek.com/chat/completions", "deepseek-chat"),
    "openai": ("https://api.openai.com/v1/chat/completions", "gpt-4o-mini"),
    "gemini": (
        "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
        "gemini-2.5-flash",
    ),
}

AI_REVIEW_SYSTEM_PROMPT = """You are an expert Mandarin Chinese (HSK) flashcard editor.
You will receive a JSON array of flashcards. For each card, check:
1. Does `Simplified` accurately match `Meaning` (and `inputWord`)?
2. Is `Part of speech` accurate (e.g. noun, verb, adjective, adverb, phrase)?
3. Does `SentenceSimplified` use the EXACT target word in its intended `Meaning` (NOT an idiom, unrelated compound, or transliterated name — e.g. do NOT use 炒鱿鱼 "get fired" for 炒 "to stir-fry")? Is it natural, everyday, learner-friendly Mandarin (6-22 characters)?
4. Does `SentenceMeaning` accurately and naturally translate `SentenceSimplified`?
5. Is `imageQuery` a crisp, concrete 1-3 word English visual search phrase for a photo representing the card's meaning?

CRITICAL RULE:
- ONLY fix cards that genuinely have an error, unnatural/idiomatic-mismatch sentence, bad translation, wrong part of speech, or broken/poor imageQuery.
- If a card is already accurate, natural, and well-aligned, set `"needs_fix": false` and DO NOT change it.

Respond ONLY with valid JSON matching this exact schema:
{
  "results": [
    {
      "id": "<card id>",
      "needs_fix": true | false,
      "reason": "<short 4-12 word explanation if needs_fix is true, else empty string>",
      "Simplified": "<corrected simplified Chinese word, or omit if unchanged>",
      "Meaning": "<corrected concise English meaning, or omit if unchanged>",
      "Part of speech": "<corrected POS, or omit if unchanged>",
      "SentenceSimplified": "<corrected plain Simplified Chinese sentence without HTML tags, MUST contain the target Simplified word, or omit if unchanged>",
      "SentenceMeaning": "<corrected natural English translation of SentenceSimplified, or omit if unchanged>",
      "imageQuery": "<corrected 1-3 word English photo search query, or omit if unchanged>"
    }
  ]
}"""


def _resolve_ai_endpoint(
    provider: str, model: str = "", base_url: str = ""
) -> Tuple[str, str]:
    prov = (provider or "deepseek").strip().lower()
    if prov in AI_PROVIDER_PRESETS:
        default_url, default_model = AI_PROVIDER_PRESETS[prov]
        endpoint = (base_url or "").strip() or default_url
        chosen_model = (model or "").strip() or default_model
    else:
        endpoint = (base_url or "").strip()
        if not endpoint:
            raise ValueError("Please provide an API Base URL for custom providers.")
        if not endpoint.endswith("/chat/completions"):
            endpoint = endpoint.rstrip("/") + "/chat/completions"
        chosen_model = (model or "").strip()
        if not chosen_model:
            raise ValueError("Please provide a model name for custom providers.")
    return endpoint, chosen_model


def _extract_json_object(raw_text: str) -> Dict[str, Any]:
    text = (raw_text or "").strip()
    if not text:
        raise ValueError("AI returned an empty response. Please try again.")
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*", "", text)
        text = re.sub(r"\s*```$", "", text).strip()
    try:
        return json.loads(text)
    except json.JSONDecodeError:
        start = text.find("{")
        end = text.rfind("}")
        if start != -1 and end > start:
            try:
                return json.loads(text[start : end + 1])
            except json.JSONDecodeError:
                pass
        raise ValueError("AI returned malformed JSON. Please try sending your message again.")


async def review_and_fix_cards(
    cards: List[Dict[str, Any]],
    provider: str,
    api_key: str,
    model: str = "",
    base_url: str = "",
) -> List[Dict[str, Any]]:
    """
    Review flashcards with an OpenAI-compatible LLM (DeepSeek, OpenAI, Gemini, or custom).
    Only modifies cards that have actual issues, then deterministically recomputes
    Pinyin/Traditional/Cloze and regenerates affected TTS audio or photos.
    """
    key = (api_key or "").strip()
    if not key:
        raise ValueError("Please enter an API key in Settings first.")
    if not cards:
        return []

    cedict.load()
    endpoint, chosen_model = _resolve_ai_endpoint(provider, model=model, base_url=base_url)

    async with httpx.AsyncClient() as client:
        # Process in chunks of 12 cards for speed & clean JSON output
        all_verdicts: Dict[str, Dict[str, Any]] = {}
        chunk_size = 12
        for start in range(0, len(cards), chunk_size):
            chunk = cards[start : start + chunk_size]
            compact_payload = [
                {
                    "id": str(c.get("id") or ""),
                    "inputWord": str(c.get("inputWord") or ""),
                    "Simplified": str(c.get("Simplified") or ""),
                    "Pinyin.1": str(c.get("Pinyin.1") or ""),
                    "Meaning": str(c.get("Meaning") or ""),
                    "Part of speech": str(c.get("Part of speech") or ""),
                    "SentenceSimplified": re.sub(
                        r"<[^>]+>", "", str(c.get("SentenceSimplified") or "")
                    ).strip(),
                    "SentenceMeaning": str(c.get("SentenceMeaning") or ""),
                    "imageQuery": str(c.get("imageQuery") or ""),
                }
                for c in chunk
            ]

            body: Dict[str, Any] = {
                "model": chosen_model,
                "temperature": 0.2,
                "messages": [
                    {"role": "system", "content": AI_REVIEW_SYSTEM_PROMPT},
                    {
                        "role": "user",
                        "content": json.dumps({"cards": compact_payload}, ensure_ascii=False),
                    },
                ],
                "response_format": {"type": "json_object"},
            }

            try:
                resp = await client.post(
                    endpoint,
                    headers={
                        "Authorization": f"Bearer {key}",
                        "Content-Type": "application/json",
                    },
                    json=body,
                    timeout=60.0,
                )
            except httpx.TimeoutException:
                raise RuntimeError("AI provider timed out. Please try again.")
            except Exception as e:
                raise RuntimeError(f"Could not reach AI provider: {e}")

            if resp.status_code == 401:
                raise ValueError("Invalid API key. Check your key in Settings.")
            if resp.status_code == 402:
                raise ValueError("Insufficient API balance on your provider account.")
            if resp.status_code == 429:
                raise RuntimeError("AI provider rate limit reached. Please wait a moment and retry.")
            if resp.status_code >= 400:
                detail = resp.text[:220]
                raise RuntimeError(f"AI provider error ({resp.status_code}): {detail}")

            data = resp.json()
            content = (
                ((data.get("choices") or [{}])[0].get("message") or {}).get("content") or ""
            )
            parsed = _extract_json_object(content)
            for item in parsed.get("results") or []:
                cid = str(item.get("id") or "")
                if cid:
                    all_verdicts[cid] = item

        # Apply verified fixes concurrently (recomputing pinyin/variants + regenerating audio/images)
        async def apply_fix(card: Dict[str, Any]) -> Dict[str, Any]:
            cid = str(card.get("id") or "")
            verdict = all_verdicts.get(cid)
            if not verdict or not verdict.get("needs_fix"):
                return {"id": cid, "changed": False, "reason": "", "updates": {}}

            orig_simp = str(card.get("Simplified") or "").strip()
            orig_meaning = str(card.get("Meaning") or "").strip()
            orig_pos = str(card.get("Part of speech") or "").strip()
            orig_sent_zh = re.sub(
                r"<[^>]+>", "", str(card.get("SentenceSimplified") or "")
            ).strip()
            orig_sent_en = str(card.get("SentenceMeaning") or "").strip()
            orig_img_q = str(card.get("imageQuery") or "").strip()

            new_simp = to_simplified(str(verdict.get("Simplified") or "").strip()) or orig_simp
            new_meaning = str(verdict.get("Meaning") or "").strip() or orig_meaning
            new_pos = str(verdict.get("Part of speech") or "").strip() or orig_pos
            new_sent_zh = (
                to_simplified(
                    re.sub(r"<[^>]+>", "", str(verdict.get("SentenceSimplified") or "")).strip()
                )
                or orig_sent_zh
            )
            new_sent_en = str(verdict.get("SentenceMeaning") or "").strip() or orig_sent_en
            new_img_q = str(verdict.get("imageQuery") or "").strip() or orig_img_q

            word_changed = new_simp != orig_simp
            sent_changed = new_sent_zh != orig_sent_zh
            img_q_changed = new_img_q.lower() != orig_img_q.lower()
            anything_changed = (
                word_changed
                or sent_changed
                or img_q_changed
                or new_meaning != orig_meaning
                or new_pos != orig_pos
                or new_sent_en != orig_sent_en
            )
            if not anything_changed:
                return {"id": cid, "changed": False, "reason": "", "updates": {}}

            updates: Dict[str, Any] = {
                "Simplified": new_simp,
                "Meaning": new_meaning,
                "Part of speech": new_pos,
                "SentenceMeaning": new_sent_en,
                "imageQuery": new_img_q,
            }

            word_trad = str(card.get("Traditional") or "").strip()
            if word_changed:
                ced = cedict.lookup_chinese(new_simp)
                if ced:
                    word_trad = ced["traditional"]
                    updates["Traditional"] = word_trad
                    updates["Pinyin.1"] = ced["pinyin_marked"]
                    updates["Pinyin.2"] = ced["pinyin_num"]
                    updates["Homophone"] = ced["homophone"]
                    updates["Homograph"] = ced["homograph"]
                else:
                    word_trad = to_traditional(new_simp)
                    py1, py2 = chinese_word_pinyin(new_simp)
                    updates["Traditional"] = word_trad
                    updates["Pinyin.1"] = py1
                    updates["Pinyin.2"] = py2

            if word_changed or sent_changed:
                sv = format_sentence_variants(new_sent_zh, new_simp, word_trad)
                updates["SentenceSimplified"] = sv["SentenceSimplified"]
                updates["SentenceTraditional"] = sv["SentenceTraditional"]
                updates["SentenceSimplifiedCloze"] = sv["SentenceSimplifiedCloze"]
                updates["SentenceTraditionalCloze"] = sv["SentenceTraditionalCloze"]
                updates["SentencePinyin.1"] = sv["SentencePinyin.1"]
                updates["SentencePinyin.2"] = sv["SentencePinyin.2"]

            # Regenerate affected audio / images concurrently
            need_word_audio = word_changed or not str(card.get("audioFile") or "").strip()
            need_sent_audio = sent_changed or not str(card.get("sentenceAudioFile") or "").strip()
            need_image = img_q_changed or not str(card.get("imageFile") or "").strip()

            async def _noop_str() -> str:
                return ""

            async def _noop_imgs() -> Tuple[List[str], Dict[str, str]]:
                return [], {}

            w_audio, s_audio, (new_imgs, new_img_urls) = await asyncio.gather(
                generate_tts_mp3(client, new_simp, prefix="kv_w") if need_word_audio else _noop_str(),
                generate_tts_mp3(client, new_sent_zh, prefix="kv_s") if need_sent_audio else _noop_str(),
                fetch_candidate_images_with_urls(client, new_img_q, limit=4)
                if (need_image and new_img_q)
                else _noop_imgs(),
            )

            if need_word_audio and w_audio:
                updates["audioFile"] = w_audio
                updates["Audio"] = f"[sound:{w_audio}]"
            if need_sent_audio and s_audio:
                updates["sentenceAudioFile"] = s_audio
                updates["SentenceAudio"] = f"[sound:{s_audio}]"
            if need_image and new_imgs:
                updates["imageFile"] = new_imgs[0]
                updates["SentenceImage"] = f'<img src="{new_imgs[0]}">'
                updates["candidateImages"] = new_imgs
                updates["imageUrls"] = {**(card.get("imageUrls") or {}), **new_img_urls}

            reason = str(verdict.get("reason") or "Improved card accuracy").strip()
            return {"id": cid, "changed": True, "reason": reason, "updates": updates}

        return list(await asyncio.gather(*(apply_fix(c) for c in cards)))


async def _call_ai_json(
    client: httpx.AsyncClient,
    provider: str,
    api_key: str,
    model: str,
    base_url: str,
    system_prompt: str,
    user_payload: Dict[str, Any],
) -> Dict[str, Any]:
    key = (api_key or "").strip()
    if not key:
        raise ValueError("Please enter an API key in Settings first.")
    endpoint, chosen_model = _resolve_ai_endpoint(provider, model=model, base_url=base_url)
    body: Dict[str, Any] = {
        "model": chosen_model,
        "temperature": 0.3,
        "messages": [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": json.dumps(user_payload, ensure_ascii=False)},
        ],
        "response_format": {"type": "json_object"},
    }
    try:
        resp = await client.post(
            endpoint,
            headers={
                "Authorization": f"Bearer {key}",
                "Content-Type": "application/json",
            },
            json=body,
            timeout=50.0,
        )
    except httpx.TimeoutException:
        raise RuntimeError("AI provider timed out. Please try again.")
    except Exception as e:
        raise RuntimeError(f"Could not reach AI provider: {e}")

    if resp.status_code == 401:
        raise ValueError("Invalid API key. Check your key in Settings.")
    if resp.status_code == 402:
        raise ValueError("Insufficient API balance on your provider account.")
    if resp.status_code == 429:
        raise RuntimeError("AI provider rate limit reached. Please wait a moment and retry.")
    if resp.status_code >= 400:
        raise RuntimeError(f"AI provider error ({resp.status_code}): {resp.text[:220]}")

    data = resp.json()
    content = (((data.get("choices") or [{}])[0].get("message") or {}).get("content") or "")
    return _extract_json_object(content)


AI_ADJUST_VOCAB_PROMPT = """You are an expert Mandarin Chinese flashcard editor.
The user wants to adjust a single Chinese Anki flashcard according to their custom instruction.
Only modify the fields needed to fulfill the user's request; keep other fields accurate and natural.

Respond ONLY with valid JSON matching this schema:
{
  "summary": "<short 4-12 word summary of what you changed>",
  "Simplified": "<updated Simplified Chinese word, or omit if unchanged>",
  "Meaning": "<updated English meaning, or omit if unchanged>",
  "Part of speech": "<updated part of speech, or omit if unchanged>",
  "SentenceSimplified": "<updated plain Simplified Chinese sentence without HTML tags, containing the Simplified word, or omit if unchanged>",
  "SentenceMeaning": "<updated natural English translation of the sentence, or omit if unchanged>",
  "imageQuery": "<updated 1-3 word English visual photo search query, or omit if unchanged>"
}"""


async def adjust_vocab_card_with_ai(
    card: Dict[str, Any],
    instruction: str,
    provider: str,
    api_key: str,
    model: str = "",
    base_url: str = "",
) -> Dict[str, Any]:
    instr = (instruction or "").strip()
    if not instr:
        raise ValueError("Please enter an instruction for the AI.")

    cedict.load()
    orig_simp = str(card.get("Simplified") or "").strip()
    orig_meaning = str(card.get("Meaning") or "").strip()
    orig_pos = str(card.get("Part of speech") or "").strip()
    orig_sent_zh = re.sub(r"<[^>]+>", "", str(card.get("SentenceSimplified") or "")).strip()
    orig_sent_en = str(card.get("SentenceMeaning") or "").strip()
    orig_img_q = str(card.get("imageQuery") or "").strip()

    async with httpx.AsyncClient() as client:
        parsed = await _call_ai_json(
            client,
            provider=provider,
            api_key=api_key,
            model=model,
            base_url=base_url,
            system_prompt=AI_ADJUST_VOCAB_PROMPT,
            user_payload={
                "instruction": instr,
                "card": {
                    "Simplified": orig_simp,
                    "Pinyin.1": str(card.get("Pinyin.1") or ""),
                    "Meaning": orig_meaning,
                    "Part of speech": orig_pos,
                    "SentenceSimplified": orig_sent_zh,
                    "SentenceMeaning": orig_sent_en,
                    "imageQuery": orig_img_q,
                },
            },
        )

        new_simp = to_simplified(str(parsed.get("Simplified") or "").strip()) or orig_simp
        new_meaning = str(parsed.get("Meaning") or "").strip() or orig_meaning
        new_pos = str(parsed.get("Part of speech") or "").strip() or orig_pos
        new_sent_zh = (
            to_simplified(re.sub(r"<[^>]+>", "", str(parsed.get("SentenceSimplified") or "")).strip())
            or orig_sent_zh
        )
        new_sent_en = str(parsed.get("SentenceMeaning") or "").strip() or orig_sent_en
        new_img_q = str(parsed.get("imageQuery") or "").strip() or orig_img_q

        word_changed = new_simp != orig_simp
        sent_changed = new_sent_zh != orig_sent_zh
        img_q_changed = new_img_q.lower() != orig_img_q.lower()

        updates: Dict[str, Any] = {
            "Simplified": new_simp,
            "Meaning": new_meaning,
            "Part of speech": new_pos,
            "SentenceMeaning": new_sent_en,
            "imageQuery": new_img_q,
        }

        word_trad = str(card.get("Traditional") or "").strip()
        if word_changed:
            ced = cedict.lookup_chinese(new_simp)
            if ced:
                word_trad = ced["traditional"]
                updates["Traditional"] = word_trad
                updates["Pinyin.1"] = ced["pinyin_marked"]
                updates["Pinyin.2"] = ced["pinyin_num"]
                updates["Homophone"] = ced["homophone"]
                updates["Homograph"] = ced["homograph"]
            else:
                word_trad = to_traditional(new_simp)
                py1, py2 = chinese_word_pinyin(new_simp)
                updates["Traditional"] = word_trad
                updates["Pinyin.1"] = py1
                updates["Pinyin.2"] = py2

        if word_changed or sent_changed:
            sv = format_sentence_variants(new_sent_zh, new_simp, word_trad)
            updates["SentenceSimplified"] = sv["SentenceSimplified"]
            updates["SentenceTraditional"] = sv["SentenceTraditional"]
            updates["SentenceSimplifiedCloze"] = sv["SentenceSimplifiedCloze"]
            updates["SentenceTraditionalCloze"] = sv["SentenceTraditionalCloze"]
            updates["SentencePinyin.1"] = sv["SentencePinyin.1"]
            updates["SentencePinyin.2"] = sv["SentencePinyin.2"]

        async def _noop_str() -> str:
            return ""

        async def _noop_imgs() -> Tuple[List[str], Dict[str, str]]:
            return [], {}

        w_audio, s_audio, (new_imgs, new_img_urls) = await asyncio.gather(
            generate_tts_mp3(client, new_simp, prefix="kv_w") if word_changed else _noop_str(),
            generate_tts_mp3(client, new_sent_zh, prefix="kv_s") if sent_changed else _noop_str(),
            fetch_candidate_images_with_urls(client, new_img_q, limit=4)
            if (img_q_changed and new_img_q)
            else _noop_imgs(),
        )

        if word_changed and w_audio:
            updates["audioFile"] = w_audio
            updates["Audio"] = f"[sound:{w_audio}]"
        if sent_changed and s_audio:
            updates["sentenceAudioFile"] = s_audio
            updates["SentenceAudio"] = f"[sound:{s_audio}]"
        if img_q_changed and new_imgs:
            updates["imageFile"] = new_imgs[0]
            updates["SentenceImage"] = f'<img src="{new_imgs[0]}">'
            updates["candidateImages"] = new_imgs
            updates["imageUrls"] = {**(card.get("imageUrls") or {}), **new_img_urls}

        summary = str(parsed.get("summary") or "Card updated by AI").strip()
        return {"updates": updates, "summary": summary}


def _find_related_grammar_cards(
    current_point: Dict[str, Any],
    all_points: List[Dict[str, Any]],
    user_query: str = "",
    limit: int = 8,
) -> List[Dict[str, Any]]:
    """Find the most semantically related existing grammar cards to `current_point` + `user_query`."""
    cur_id = current_point.get("id")
    cur_cluster = str(current_point.get("cluster_id") or "")
    cur_subcat = str(current_point.get("subcategory") or "").lower()
    cur_text = " ".join(
        [
            str(current_point.get("short_title") or ""),
            str(current_point.get("when_to_use") or ""),
            str(current_point.get("subcategory") or ""),
        ]
    )
    cur_en_words = {
        w
        for w in re.findall(r"[a-z]{3,}", _ascii_lower(cur_text))
        if w not in EN_GLOSS_STOPWORDS and w not in ("use", "used", "card", "chinese", "sentence", "sentences", "express", "saying", "action", "word", "words")
    }

    q_simp = to_simplified(user_query or "")
    q_cjk_tokens = [t for t in CJK_TOKEN_RE.findall(q_simp) if len(t) >= 1]
    q_en_words = {
        w
        for w in re.findall(r"[a-z]{3,}", _ascii_lower(user_query or ""))
        if w not in EN_GLOSS_STOPWORDS and w not in ("card", "cards", "search", "find", "similar", "related", "existing", "difference", "differ", "between", "compare", "add", "this", "that", "there", "check", "have", "any", "topics")
    }

    scored: List[Tuple[float, Dict[str, Any]]] = []
    for pt in all_points:
        if pt.get("id") == cur_id:
            continue
        pat = str(pt.get("pattern") or "")
        title = str(pt.get("short_title") or "")
        when = str(pt.get("when_to_use") or "")
        subcat = str(pt.get("subcategory") or "").lower()
        score = 0.0

        # Explicit Chinese mentions in user query get top priority (e.g. "compare with 如果")
        for tok in q_cjk_tokens:
            if tok in pat:
                score += 24.0 * len(tok)
            elif tok in title:
                score += 10.0 * len(tok)

        # Explicit English topic mentions in user query
        hay_words = set(re.findall(r"[a-z]{3,}", _ascii_lower(title + " " + when + " " + subcat)))
        if q_en_words:
            score += len(q_en_words & hay_words) * 7.0

        # Semantic overlap with the current card's meaning & subcategory
        if cur_subcat and subcat == cur_subcat:
            score += 8.0
        elif cur_cluster and str(pt.get("cluster_id") or "") == cur_cluster:
            score += 2.0

        if cur_en_words:
            score += len(cur_en_words & hay_words) * 3.5

        if score > 2.5:
            scored.append((score, pt))

    scored.sort(key=lambda x: x[0], reverse=True)
    return [
        {
            "id": p["id"],
            "hsk_level": p.get("hsk_level", ""),
            "pattern": p.get("pattern", ""),
            "short_title": p.get("short_title", ""),
            "subcategory": p.get("subcategory", ""),
            "when_to_use": p.get("when_to_use", ""),
            "how_to_use": p.get("how_to_use", ""),
        }
        for _, p in scored[:limit]
    ]


AI_ADJUST_GRAMMAR_PROMPT = """You are an expert Mandarin Chinese (HSK) grammar tutor.
The user wants to adjust a single HSK grammar study card according to their custom instruction (e.g. simplify the explanation, add a nuance/mistake note, compare/contrast with a related existing card, or change/add example sentences).
You also receive `related_existing_cards` from the user's library so you can accurately reference and contrast related grammar points (like 要是 vs 如果).
Keep explanations in clear, plain English without academic jargon, and ensure at least 3 diverse example sentences remain unless the user asked otherwise.

FORMATTING FOR READABILITY:
- Make `when_to_use` and `how_to_use` easy to scan — NEVER write a dense wall of prose.
- Use short lines separated by `\n`, bullet points (`- `) for distinct uses/rules, `Formula: ...` or `Tip: ...` prefixes on their own lines, `**bold**` for key contrasts, and backticks (`` `...` ``) for patterns/formulas.

CROSS-CARD UPDATES:
- By default, ONLY update the current card.
- ONLY if the user explicitly asks to ALSO update another existing card from `related_existing_cards` (e.g. "add the difference to both cards"), include an entry in `also_update_cards` with that card's `id` and its updated fields. Otherwise leave `also_update_cards` as `[]`.

Respond ONLY with valid JSON matching this schema:
{
  "summary": "<short 4-14 word summary of what you changed>",
  "short_title": "<updated concise plain-English title, or omit if unchanged>",
  "pattern": "<updated Chinese pattern, or omit if unchanged>",
  "when_to_use": "<updated English explanation of when to use this grammar point, or omit if unchanged>",
  "how_to_use": "<updated English rules & formula, or omit if unchanged>",
  "examples": [
    {"zh": "<Simplified Chinese sentence>", "en": "<Natural English translation>"}
  ],
  "also_update_cards": [
    {
      "id": <integer id from related_existing_cards>,
      "when_to_use": "<updated when_to_use, or omit if unchanged>",
      "how_to_use": "<updated how_to_use, or omit if unchanged>"
    }
  ]
}
If `examples` does not need to change, omit `examples`."""


async def adjust_grammar_point_with_ai(
    point: Dict[str, Any],
    instruction: str,
    provider: str,
    api_key: str,
    model: str = "",
    base_url: str = "",
    all_existing_points: Optional[List[Dict[str, Any]]] = None,
) -> Dict[str, Any]:
    instr = (instruction or "").strip()
    if not instr:
        raise ValueError("Please enter an instruction for the AI.")

    cedict.load()
    related = _find_related_grammar_cards(
        point, all_existing_points or [], user_query=instr, limit=8
    )
    by_id_existing = {p["id"]: p for p in (all_existing_points or [])}

    async with httpx.AsyncClient() as client:
        parsed = await _call_ai_json(
            client,
            provider=provider,
            api_key=api_key,
            model=model,
            base_url=base_url,
            system_prompt=AI_ADJUST_GRAMMAR_PROMPT,
            user_payload={
                "instruction": instr,
                "grammar_point": {
                    "id": point.get("id"),
                    "hsk_level": point.get("hsk_level", ""),
                    "pattern": point.get("pattern", ""),
                    "short_title": point.get("short_title", ""),
                    "when_to_use": point.get("when_to_use", ""),
                    "how_to_use": point.get("how_to_use", ""),
                    "examples": [
                        {"zh": e.get("zh", ""), "en": e.get("en", "")}
                        for e in (point.get("examples") or [])
                    ],
                },
                "related_existing_cards": related,
            },
        )

    updated = dict(point)
    for field in ("short_title", "pattern", "when_to_use", "how_to_use"):
        val = str(parsed.get(field) or "").strip()
        if val:
            updated[field] = val

    raw_examples = parsed.get("examples")
    if isinstance(raw_examples, list) and len(raw_examples) > 0:
        rebuilt = []
        for ex in raw_examples:
            zh = to_simplified(str(ex.get("zh") or "").strip())
            en = str(ex.get("en") or "").strip()
            if not zh:
                continue
            py_marked, _ = chinese_sentence_pinyin(zh)
            rebuilt.append({"zh": zh, "pinyin": py_marked, "en": en})
        if rebuilt:
            updated["examples"] = rebuilt

    also_updated: List[Dict[str, Any]] = []
    for item in parsed.get("also_update_cards") or []:
        if not isinstance(item, dict):
            continue
        try:
            oid = int(item.get("id"))
        except (ValueError, TypeError):
            continue
        base_card = by_id_existing.get(oid)
        if not base_card or oid == point.get("id"):
            continue
        patched = dict(base_card)
        changed = False
        for field in ("short_title", "pattern", "when_to_use", "how_to_use"):
            val = str(item.get(field) or "").strip()
            if val and val != patched.get(field):
                patched[field] = val
                changed = True
        if changed:
            also_updated.append(patched)

    summary = str(parsed.get("summary") or "Grammar note updated by AI").strip()
    return {"point": updated, "also_updated": also_updated, "summary": summary}


PRACTICE_PROMPT_SYSTEM = """You are a Mandarin Chinese speaking coach designing an "Express Yourself" active-recall exercise for a specific HSK grammar card.

GOAL: Emulate real-life speaking! Pose natural, conversational English sentences that convey the EXACT semantic meaning and cover ALL grounds / distinct use cases of this grammar card.

RULES:
1. COVER ALL GROUNDS OF THE CARD:
   - Read the grammar card's `pattern`, `when_to_use`, and `how_to_use` carefully.
   - Generate 2 to 4 natural, everyday English sentences (`sentences`) so EVERY distinct use case or contrast in the card is covered!
   - Examples:
     * For `会、能`: 1 sentence for a learned skill, 1 sentence for physical/situational ability.
     * For `过` vs `了`: 1 sentence for past life experience ("have ever done"), 1 sentence for a completed action / change of state.
     * For `小—、第—`: 1 sentence calling a younger friend affectionately by surname (with an English remark explaining the friendly address), 1 sentence using an ordinal number ("first / second").
     * For a single-use structure: 2–3 diverse everyday sentences showing its key boundaries (e.g. affirmative + negative, or different real-life contexts).
2. CLARIFY WITH REMARKS WHEN NEEDED:
   - Whenever pure English alone would be ambiguous (e.g. `小 + Surname`, `把` disposal, `过` vs `了`, `才` vs `就`), add a short, crisp English `remark` right on that sentence explaining what nuance or tone to express. If the English sentence is already 100% clear on its own, set `remark` to `""`.
3. NEVER SPOIL THE TARGET GRAMMAR:
   - Never include the target Chinese grammar characters or pinyin in `intention`, `en`, `remark`, or `vocab_hints`!
4. VOCAB HINTS FOR HOVER TOOLTIPS:
   - For each English sentence, provide `vocab_hints`: 3 to 6 helpful content words/short phrases that appear VERBATIM in `en` (nouns, verbs, adjectives the learner might forget in Chinese — NEVER the target grammar word itself!).
   - Each hint has: `word` (exact substring from `en`), `zh` (Simplified Chinese), `pinyin` (tone-marked), `meaning` (short English gloss).
5. INTRO STYLE (`intention`) — PLAIN, CONVERSATIONAL, ZERO JARGON:
   - Write `intention` as 1–2 short, natural, friendly English sentences explaining what this lets you express and roughly how it works — NEVER use academic linguistic jargon like "separable verb-object compounds", "aspect markers", "modifiers", "predicates", or "complements".
   - Good style example: "In Chinese, some everyday action verbs split apart so you can slip 'how long' or 'how many times' right into the middle. Try it out with these sentences."
   - Good style example: "You can use these to separate skills you've learned from what you're physically or situationally able to do right now. Practice telling them apart with these sentences."
   - Never repeat `avoid_repeating` prompts.

Respond ONLY with valid JSON matching this schema:
{
  "context_tag": "<1-2 word context like 'Daily Life', 'Work', 'Friends', 'Travel'>",
  "intention": "<1-2 short English sentences introducing what to express, NO Chinese characters>",
  "sentences": [
    {
      "en": "<natural conversational English sentence 1>",
      "remark": "<optional short English clarification of nuance/intent, or empty string>",
      "vocab_hints": [
        {"word": "<exact word/phrase in en>", "zh": "<Simplified Chinese>", "pinyin": "<tone-marked pinyin>", "meaning": "<short English meaning>"}
      ]
    }
  ]
}"""


PRACTICE_EVALUATE_SYSTEM = """You are a supportive, sharp Mandarin Chinese speaking coach evaluating a learner's Chinese sentence(s) for an "Express Yourself" grammar exercise.

The learner was given 1 or more English sentences covering the distinct use cases of a grammar card, and may also have written extra sentences of their own.

Evaluate ALL sentences the learner wrote on three things:
1. COVERAGE & BOUNDARIES: Did they accurately express each posed use case and respect the grammar's distinctions/boundaries?
2. GRAMMAR: Is each Chinese sentence grammatically correct?
3. NATURALNESS: Does it sound natural to a native Mandarin speaker in everyday speech?

RULES:
- Write your explanation in concise, scannable English — NEVER a dense wall of text!
- Use short lines separated by `\n`, numbered points (`1. ...`, `2. ...`) when addressing multiple sentences, `- ` bullets for quick tips, and `**bold**` for key words or fixes.
- Provide natural, idiomatic Simplified Chinese version(s) in `corrected_sentences` — an array of objects, ONE per sentence (matching the sentences the learner wrote / the posed scenarios).

Respond ONLY with valid JSON matching this schema:
{
  "verdict": "great" | "almost" | "needs_work",
  "feedback": "<concise English explanation in short sentences>",
  "corrected_sentences": [
    {"zh": "<natural Simplified Chinese sentence 1>", "en": "<natural English translation 1>"},
    {"zh": "<natural Simplified Chinese sentence 2>", "en": "<natural English translation 2>"}
  ],
  "suggested_rating": 1 | 2 | 3 | 4
}"""


async def generate_practice_prompt(
    point: Dict[str, Any],
    provider: str,
    api_key: str,
    model: str = "",
    base_url: str = "",
    previous_intentions: Optional[List[str]] = None,
    custom_instruction: str = "",
    current_prompt: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    key = (api_key or "").strip()
    if not key:
        raise ValueError("Please enter an API key in Settings to use Practice Mode.")

    cedict.load()
    endpoint, chosen_model = _resolve_ai_endpoint(provider, model=model, base_url=base_url)
    seed = uuid.uuid4().hex[:8]
    user_payload: Dict[str, Any] = {
        "variation_seed": seed,
        "grammar_point": {
            "hsk_level": point.get("hsk_level", ""),
            "pattern": point.get("pattern", ""),
            "short_title": point.get("short_title", ""),
            "when_to_use": point.get("when_to_use", ""),
            "how_to_use": point.get("how_to_use", ""),
            "reference_examples": [
                {"zh": e.get("zh", ""), "en": e.get("en", "")}
                for e in (point.get("examples") or [])[:4]
            ],
        },
        "avoid_repeating": (previous_intentions or [])[-4:],
    }
    if (custom_instruction or "").strip():
        user_payload["user_adjustment_request"] = custom_instruction.strip()
        if current_prompt:
            user_payload["current_prompt"] = {
                "intention": current_prompt.get("intention", ""),
                "sentences": [
                    {"en": s.get("en", ""), "remark": s.get("remark", "")}
                    for s in (current_prompt.get("sentences") or [])
                ],
            }

    body: Dict[str, Any] = {
        "model": chosen_model,
        "temperature": 0.85,
        "messages": [
            {"role": "system", "content": PRACTICE_PROMPT_SYSTEM},
            {"role": "user", "content": json.dumps(user_payload, ensure_ascii=False)},
        ],
        "response_format": {"type": "json_object"},
    }

    async with httpx.AsyncClient() as client:
        try:
            resp = await client.post(
                endpoint,
                headers={
                    "Authorization": f"Bearer {key}",
                    "Content-Type": "application/json",
                },
                json=body,
                timeout=45.0,
            )
        except httpx.TimeoutException:
            raise RuntimeError("AI provider timed out. Please try again.")
        except Exception as e:
            raise RuntimeError(f"Could not reach AI provider: {e}")

        if resp.status_code == 401:
            raise ValueError("Invalid API key. Check your key in Settings.")
        if resp.status_code == 402:
            raise ValueError("Insufficient API balance on your provider account.")
        if resp.status_code == 429:
            raise RuntimeError("AI provider rate limit reached. Please wait a moment and retry.")
        if resp.status_code >= 400:
            raise RuntimeError(f"AI provider error ({resp.status_code}): {resp.text[:220]}")

        data = resp.json()
        content = (((data.get("choices") or [{}])[0].get("message") or {}).get("content") or "")
        parsed = _extract_json_object(content)

    # Extract target grammar tokens so hover hints never spoil the grammar answer
    pattern_raw = str(point.get("pattern") or "")
    target_tokens = {t for t in CJK_TOKEN_RE.findall(to_simplified(pattern_raw)) if t}

    sentences_out: List[Dict[str, Any]] = []
    for item in (parsed.get("sentences") or [])[:4]:
        if not isinstance(item, dict):
            continue
        en_text = str(item.get("en") or "").strip()
        if not en_text:
            continue
        remark = str(item.get("remark") or "").strip()
        hints_out: List[Dict[str, str]] = []
        seen_words: Set[str] = set()
        for h in item.get("vocab_hints") or []:
            if not isinstance(h, dict):
                continue
            w = str(h.get("word") or "").strip()
            zh = to_simplified(str(h.get("zh") or "").strip())
            meaning = str(h.get("meaning") or w).strip()
            if not w or not zh or w.lower() in seen_words:
                continue
            # Never spoil the target grammar pattern in a vocab hint
            if zh in target_tokens:
                continue
            if w.lower() not in en_text.lower():
                continue
            seen_words.add(w.lower())
            py = str(h.get("pinyin") or "").strip()
            if not py:
                py, _ = chinese_word_pinyin(zh)
            hints_out.append({"word": w, "zh": zh, "pinyin": py, "meaning": meaning})

        sentences_out.append(
            {
                "en": en_text,
                "remark": remark,
                "vocab_hints": hints_out,
            }
        )

    cues = [s["en"] for s in sentences_out] or [
        str(x).strip() for x in (parsed.get("english_cues") or []) if str(x).strip()
    ]
    return {
        "context_tag": str(parsed.get("context_tag") or "Everyday").strip(),
        "intention": str(parsed.get("intention") or point.get("when_to_use") or "").strip(),
        "sentences": sentences_out,
        "english_cues": cues[:4],
    }


async def evaluate_practice_answer(
    point: Dict[str, Any],
    intention: str,
    english_cues: List[str],
    user_answer: str,
    provider: str,
    api_key: str,
    model: str = "",
    base_url: str = "",
    sentences: Optional[List[Dict[str, Any]]] = None,
) -> Dict[str, Any]:
    ans = (user_answer or "").strip()
    if not ans:
        raise ValueError("Please type a Chinese sentence before submitting.")

    cedict.load()
    async with httpx.AsyncClient() as client:
        parsed = await _call_ai_json(
            client,
            provider=provider,
            api_key=api_key,
            model=model,
            base_url=base_url,
            system_prompt=PRACTICE_EVALUATE_SYSTEM,
            user_payload={
                "grammar_point": {
                    "hsk_level": point.get("hsk_level", ""),
                    "pattern": point.get("pattern", ""),
                    "short_title": point.get("short_title", ""),
                    "when_to_use": point.get("when_to_use", ""),
                    "how_to_use": point.get("how_to_use", ""),
                },
                "prompt_given": {
                    "intention": intention,
                    "sentences": [
                        {"en": s.get("en", ""), "remark": s.get("remark", "")}
                        for s in (sentences or [])
                    ]
                    if sentences
                    else [{"en": c, "remark": ""} for c in english_cues],
                },
                "user_answer": ans,
            },
        )

    verdict = str(parsed.get("verdict") or "almost").strip().lower()
    if verdict not in ("great", "almost", "needs_work"):
        verdict = "almost"

    corrected_sentences: List[Dict[str, str]] = []
    raw_cs = parsed.get("corrected_sentences")
    if isinstance(raw_cs, list):
        for item in raw_cs:
            if not isinstance(item, dict):
                continue
            zh = to_simplified(str(item.get("zh") or "").strip())
            zh = re.sub(r"^\d+[\.\)、]\s*", "", zh).strip()
            en = str(item.get("en") or "").strip()
            en = re.sub(r"^\d+[\.\)]\s*", "", en).strip()
            if not zh:
                continue
            py, _ = chinese_sentence_pinyin(zh)
            corrected_sentences.append({"zh": zh, "pinyin": py, "en": en})

    # Fallback if model returned legacy corrected_zh / corrected_en strings
    if not corrected_sentences:
        legacy_zh = to_simplified(str(parsed.get("corrected_zh") or "").strip())
        legacy_en = str(parsed.get("corrected_en") or "").strip()
        if legacy_zh:
            zh_parts = [p.strip() for p in re.split(r"(?:\n+|\s*(?=\d+[\.\)、]\s*))", legacy_zh) if p.strip()]
            en_parts = [p.strip() for p in re.split(r"(?:\n+|\s*(?=\d+[\.\)]\s*))", legacy_en) if p.strip()]
            for i, zp in enumerate(zh_parts):
                zc = re.sub(r"^\d+[\.\)、]\s*", "", zp).strip()
                ec = re.sub(r"^\d+[\.\)]\s*", "", en_parts[i]).strip() if i < len(en_parts) else ""
                if not zc:
                    continue
                py, _ = chinese_sentence_pinyin(zc)
                corrected_sentences.append({"zh": zc, "pinyin": py, "en": ec})

    corrected_zh = "\n".join(s["zh"] for s in corrected_sentences)
    corrected_pinyin = "\n".join(s["pinyin"] for s in corrected_sentences)
    corrected_en = "\n".join(s["en"] for s in corrected_sentences)

    try:
        suggested = int(parsed.get("suggested_rating") or 3)
    except (ValueError, TypeError):
        suggested = 3
    suggested = max(1, min(4, suggested))

    return {
        "verdict": verdict,
        "feedback": str(parsed.get("feedback") or "").strip(),
        "corrected_sentences": corrected_sentences,
        "corrected_zh": corrected_zh,
        "corrected_pinyin": corrected_pinyin,
        "corrected_en": corrected_en,
        "suggested_rating": suggested,
    }


PRACTICE_FOLLOWUP_SYSTEM = """You are a friendly, sharp Mandarin Chinese grammar tutor having a conversation with a learner.
You also receive `related_existing_cards` — the closest grammar cards already in the user's HSK + custom library.
If the user asks whether they have similar/related cards or asks how this compares to another grammar point, explicitly inspect `related_existing_cards`, name the relevant cards, clearly explain how they differ, and include their IDs in `referenced_card_ids`.

Make your answer scannable and visually clear — NEVER dump a dense wall of text:
- Use short paragraphs separated by `\n\n`, bullet points (`- `) for distinct rules/contrasts, `Tip: ...` or `Formula: ...` on its own line when helpful, and `**bold**` for key words.
- Include natural Simplified Chinese examples in `examples` whenever helpful.
Respond ONLY with valid JSON:
{
  "answer": "<clear, scannable plain-English explanation with line breaks/bullets>",
  "referenced_card_ids": [<optional integer ids from related_existing_cards that you discussed>],
  "examples": [
    {"zh": "<optional Simplified Chinese example>", "en": "<English translation>"}
  ]
}"""


PRACTICE_EXAMPLES_SYSTEM = """You are a Mandarin Chinese speaking tutor.
Generate the EXACT requested number of fresh, diverse, natural everyday Simplified Chinese example sentences demonstrating the given HSK grammar structure across varied real-life situations.
Respond ONLY with valid JSON:
{
  "examples": [
    {"zh": "<natural Simplified Chinese sentence using the target grammar>", "en": "<natural English translation>"}
  ]
}"""


async def practice_followup_chat(
    point: Dict[str, Any],
    intention: str,
    user_answer: str,
    evaluation: Dict[str, Any],
    history: List[Dict[str, str]],
    question: str,
    provider: str,
    api_key: str,
    model: str = "",
    base_url: str = "",
    all_existing_points: Optional[List[Dict[str, Any]]] = None,
) -> Dict[str, Any]:
    q = (question or "").strip()
    if not q:
        raise ValueError("Please enter a follow-up question.")

    cedict.load()
    related = _find_related_grammar_cards(
        point, all_existing_points or [], user_query=q, limit=8
    )
    related_by_id = {c["id"]: c for c in related}

    async with httpx.AsyncClient() as client:
        parsed = await _call_ai_json(
            client,
            provider=provider,
            api_key=api_key,
            model=model,
            base_url=base_url,
            system_prompt=PRACTICE_FOLLOWUP_SYSTEM,
            user_payload={
                "grammar_point": {
                    "id": point.get("id"),
                    "hsk_level": point.get("hsk_level", ""),
                    "pattern": point.get("pattern", ""),
                    "short_title": point.get("short_title", ""),
                    "when_to_use": point.get("when_to_use", ""),
                    "how_to_use": point.get("how_to_use", ""),
                },
                "related_existing_cards": related,
                "exercise": {
                    "intention": intention,
                    "user_answer": user_answer,
                    "feedback": evaluation.get("feedback", ""),
                    "corrected_zh": evaluation.get("corrected_zh", ""),
                },
                "conversation_history": history[-8:],
                "question": q,
            },
        )

    examples_out = []
    for ex in parsed.get("examples") or []:
        zh = to_simplified(str(ex.get("zh") or "").strip())
        en = str(ex.get("en") or "").strip()
        if not zh:
            continue
        py, _ = chinese_sentence_pinyin(zh)
        examples_out.append({"zh": zh, "pinyin": py, "en": en})

    referenced_cards = []
    seen_ref: Set[int] = set()
    for rid_raw in parsed.get("referenced_card_ids") or []:
        try:
            rid = int(rid_raw)
        except (ValueError, TypeError):
            continue
        if rid in related_by_id and rid not in seen_ref:
            seen_ref.add(rid)
            rc = related_by_id[rid]
            referenced_cards.append(
                {
                    "id": rc["id"],
                    "hsk_level": rc["hsk_level"],
                    "pattern": rc["pattern"],
                    "short_title": rc["short_title"],
                }
            )

    return {
        "answer": str(parsed.get("answer") or "").strip(),
        "referenced_cards": referenced_cards,
        "examples": examples_out,
    }


async def generate_practice_examples(
    point: Dict[str, Any],
    count: int,
    provider: str,
    api_key: str,
    model: str = "",
    base_url: str = "",
) -> Dict[str, Any]:
    n = max(1, min(10, int(count or 3)))
    cedict.load()
    async with httpx.AsyncClient() as client:
        parsed = await _call_ai_json(
            client,
            provider=provider,
            api_key=api_key,
            model=model,
            base_url=base_url,
            system_prompt=PRACTICE_EXAMPLES_SYSTEM,
            user_payload={
                "count": n,
                "variation_seed": uuid.uuid4().hex[:8],
                "grammar_point": {
                    "hsk_level": point.get("hsk_level", ""),
                    "pattern": point.get("pattern", ""),
                    "short_title": point.get("short_title", ""),
                    "when_to_use": point.get("when_to_use", ""),
                    "how_to_use": point.get("how_to_use", ""),
                },
            },
        )

    examples_out = []
    for ex in (parsed.get("examples") or [])[:n]:
        zh = to_simplified(str(ex.get("zh") or "").strip())
        en = str(ex.get("en") or "").strip()
        if not zh:
            continue
        py, _ = chinese_sentence_pinyin(zh)
        examples_out.append({"zh": zh, "pinyin": py, "en": en})

    return {"examples": examples_out}


GRAMMAR_DRAFT_SYSTEM = """You are an expert Mandarin Chinese grammar curriculum author.
The user will describe a Chinese grammar point, pattern, phrase, or nuance they want to add to their personal grammar map.
You will also receive `existing_candidates` — the closest grammar points ALREADY in the user's library.

STEP 1 — DUPLICATE CHECK:
Check if the user's requested grammar point is ALREADY covered by one of `existing_candidates` (same Chinese structure/particle/pattern, or a specific use-case of an existing card).
- If YES: set `duplicate_of_id` to that existing card's integer `id`, and write `duplicate_reason` (1-2 crisp English sentences explaining that this card already exists and suggesting they open it to add their specific use-case or extra examples via AI Adjust instead). Still fill out the `draft` fields in case they choose to create a separate card anyway.
- If NO: set `duplicate_of_id` to null and `duplicate_reason` to "".

STEP 2 — DRAFT CARD:
Construct a complete, clear, learner-friendly grammar card in plain English (no academic jargon).
Make `when_to_use` and `how_to_use` super scannable (use short lines with `\n`, `- ` bullets for distinct uses/rules, `Formula: ...` / `Tip: ...` prefixes, `**bold**` for key contrasts, and backticks for patterns — never a dense block of prose).
Pick the single best `cluster_id` from these EXACT 8 IDs:
- "verbs-aspect": modal verbs, separable verbs, aspect (了/着/过/正在), complements
- "sentence-patterns": special constructions (把, 被, 是…的, comparisons, questions, existentials)
- "connectors-clauses": conjunctions, complex/compound clauses, discourse links
- "fixed-patterns": paired frames (越…越…, 一边…一边…, 除了…以外…) & idiomatic frames
- "adverbs-particles": adverbs, structural/modal particles (的/地/得/吗/呢/吧), interjections
- "prepositions-time": prepositions, spatial/location words, time expressions
- "nouns-measures": pronouns, measure words, numbers, counting
- "word-building": prefixes, suffixes, phrase structures

TITLE STYLE: Short, descriptive plain English (3-7 words) + key Chinese character(s) in parentheses, e.g. "Almost Didn't Happen (差一点没)".

Respond ONLY with valid JSON matching this schema:
{
  "duplicate_of_id": <integer id from existing_candidates, or null>,
  "duplicate_reason": "<1-2 crisp English sentences suggesting they add their use-case to the existing card, or empty string>",
  "pattern": "<concise Simplified Chinese grammar pattern>",
  "short_title": "<short, plain-English title with key Chinese in parentheses>",
  "cluster_id": "<one of the 8 exact cluster_id values>",
  "subcategory": "<short 2-3 word English subcategory>",
  "when_to_use": "<1-2 crisp English sentences explaining when and why to use it>",
  "how_to_use": "<1-2 crisp English sentences with clear structural formula and rules>",
  "examples": [
    {"zh": "<natural Simplified Chinese sentence 1>", "en": "<natural English translation 1>"},
    {"zh": "<natural Simplified Chinese sentence 2>", "en": "<natural English translation 2>"},
    {"zh": "<natural Simplified Chinese sentence 3>", "en": "<natural English translation 3>"}
  ]
}"""

GRAMMAR_CLUSTER_META: Dict[str, Tuple[str, str]] = {
    "verbs-aspect": ("Verbs, Aspect & Complements", "#0071e3"),
    "sentence-patterns": ("Sentence Patterns & Structures", "#5856d6"),
    "connectors-clauses": ("Connectors & Complex Clauses", "#0d9488"),
    "fixed-patterns": ("Fixed Patterns & Frames", "#d97706"),
    "adverbs-particles": ("Adverbs & Particles", "#db2777"),
    "prepositions-time": ("Prepositions, Space & Time", "#1d7f46"),
    "nouns-measures": ("Nouns, Pronouns & Measures", "#0284c7"),
    "word-building": ("Word Building & Phrases", "#7c3aed"),
}


def _find_similar_grammar_candidates(
    prompt_text: str, all_points: List[Dict[str, Any]], limit: int = 10
) -> List[Dict[str, Any]]:
    """Find the closest existing grammar points by Chinese char/substring and English keyword overlap."""
    q = (prompt_text or "").strip()
    q_simp = to_simplified(q)
    q_cjk_chars = set(CJK_RE.findall(q_simp))
    q_cjk_tokens = [t for t in CJK_TOKEN_RE.findall(q_simp) if len(t) >= 1]
    q_en_words = {
        w for w in re.findall(r"[a-z]{3,}", _ascii_lower(q)) if w not in EN_GLOSS_STOPWORDS
    }

    scored: List[Tuple[float, Dict[str, Any]]] = []
    for pt in all_points:
        pat = str(pt.get("pattern") or "")
        title = str(pt.get("short_title") or "")
        when = str(pt.get("when_to_use") or "")
        score = 0.0

        # Exact or substring Chinese token matches against pattern
        for tok in q_cjk_tokens:
            if tok in pat:
                score += 12.0 * len(tok)
            elif tok in title:
                score += 6.0 * len(tok)

        if q_cjk_chars:
            pat_chars = set(CJK_RE.findall(pat))
            overlap = len(q_cjk_chars & pat_chars)
            if overlap:
                score += overlap * 5.0

        if q_en_words:
            hay = set(re.findall(r"[a-z]{3,}", _ascii_lower(title + " " + when)))
            en_overlap = len(q_en_words & hay)
            if en_overlap:
                score += en_overlap * 3.0

        if score > 0:
            scored.append((score, pt))

    scored.sort(key=lambda x: x[0], reverse=True)
    return [
        {
            "id": p["id"],
            "hsk_level": p.get("hsk_level", ""),
            "pattern": p.get("pattern", ""),
            "short_title": p.get("short_title", ""),
            "when_to_use": p.get("when_to_use", ""),
        }
        for _, p in scored[:limit]
    ]


async def generate_grammar_draft_with_ai(
    prompt_text: str,
    provider: str,
    api_key: str,
    model: str = "",
    base_url: str = "",
    existing_points: Optional[List[Dict[str, Any]]] = None,
) -> Dict[str, Any]:
    q = (prompt_text or "").strip()
    if not q:
        raise ValueError("Please describe the grammar point you want to create.")

    cedict.load()
    candidates = _find_similar_grammar_candidates(q, existing_points or [], limit=10)
    candidate_ids = {c["id"] for c in candidates}

    async with httpx.AsyncClient() as client:
        parsed = await _call_ai_json(
            client,
            provider=provider,
            api_key=api_key,
            model=model,
            base_url=base_url,
            system_prompt=GRAMMAR_DRAFT_SYSTEM,
            user_payload={
                "user_request": q,
                "existing_candidates": candidates,
            },
        )

    cid = str(parsed.get("cluster_id") or "fixed-patterns").strip()
    if cid not in GRAMMAR_CLUSTER_META:
        cid = "fixed-patterns"
    cname, ccolor = GRAMMAR_CLUSTER_META[cid]

    examples_out = []
    for ex in parsed.get("examples") or []:
        zh = to_simplified(str(ex.get("zh") or "").strip())
        en = str(ex.get("en") or "").strip()
        if not zh:
            continue
        py, _ = chinese_sentence_pinyin(zh)
        examples_out.append({"zh": zh, "pinyin": py, "en": en})

    pattern = to_simplified(str(parsed.get("pattern") or q).strip())
    draft = {
        "id": 0,
        "hsk_level": "Additional",
        "hsk_order": 8,
        "pattern": pattern,
        "short_title": str(parsed.get("short_title") or pattern).strip(),
        "cluster_id": cid,
        "cluster_name": cname,
        "cluster_color": ccolor,
        "subcategory": str(parsed.get("subcategory") or "Custom").strip(),
        "importance": 2,
        "when_to_use": str(parsed.get("when_to_use") or "").strip(),
        "how_to_use": str(parsed.get("how_to_use") or "").strip(),
        "examples": examples_out,
    }

    dup_id_raw = parsed.get("duplicate_of_id")
    duplicate_match: Optional[Dict[str, Any]] = None
    if dup_id_raw is not None:
        try:
            dup_id = int(dup_id_raw)
            if dup_id in candidate_ids:
                duplicate_match = next((c for c in candidates if c["id"] == dup_id), None)
        except (ValueError, TypeError):
            pass

    return {
        "draft": draft,
        "duplicate": (
            {
                "id": duplicate_match["id"],
                "hsk_level": duplicate_match["hsk_level"],
                "pattern": duplicate_match["pattern"],
                "short_title": duplicate_match["short_title"],
                "reason": str(parsed.get("duplicate_reason") or "").strip(),
            }
            if duplicate_match
            else None
        ),
    }


MINDMAP_GROUP_PALETTE = [
    "#0071e3",
    "#5856d6",
    "#0d9488",
    "#d97706",
    "#db2777",
    "#1d7f46",
    "#0284c7",
    "#7c3aed",
]


def _build_compact_hsk_catalog(all_points: List[Dict[str, Any]]) -> str:
    lines = [
        f"{p['id']}|{p.get('hsk_level', '')}|{p.get('pattern', '')}|{p.get('short_title', '')}"
        for p in all_points
    ]
    return "\n".join(lines)


MINDMAP_CHAT_COACH_SYSTEM = """You are a sharp, warm Mandarin Chinese linguist and speaking coach having a natural conversation with a learner who wants to grow their personal Chinese Mindmap.

HOW YOU WORK:
You do NOT blindly search the database on every message! You talk first and decide when searching actually makes sense:

1. CHOOSE `action: "chat"` (just talk & diagnose — NO database search yet) when:
   - The learner says they aren't sure what they want to learn yet (help them brainstorm concrete situations or recent moments they hesitated in Chinese!).
   - The learner gave a vague topic or pasted a complex sentence with multiple possible bottlenecks — analyze the sentence like a linguist, tease apart what they might already know vs. what's actually tricky (e.g. word order vs. vocabulary vs. a particle), and ask 1 crisp question to pinpoint what they actually don't understand!
   - The learner is still exploring or testing their understanding with you.

2. CHOOSE `action: "search"` (trigger HSK 2025 grammar catalog lookup) ONLY when:
   - You and the learner have identified a concrete grammar concept, sentence structure, contrast, or communicative goal worth looking up in the HSK 2025 database (OR the learner explicitly asks you to search their cards).
   - Provide `search_intent`: a crisp summary of the exact linguistic concept & key Chinese patterns to look up (e.g. "conditional sentences: 如果, 要是, 只要…就…, 就算…也…").

3. CHOOSE `action: "propose"` (ready to create/update the Mindmap card using already-matched cards or as a custom concept, without needing a new search) when:
   - You already searched in an earlier turn and the learner just refined the title/scope, OR you want to propose a clean custom topic now.

FORMATTING:
- Keep `reply` concise, natural, and scannable (short lines, `- ` bullets, `**bold**` — NEVER a wall of text).
- Respond ONLY with valid JSON:
{
  "action": "chat" | "search" | "propose",
  "reply": "<your conversational response to the learner>",
  "search_intent": "<if action is 'search', crisp description + Chinese patterns to match; else empty string>",
  "suggested_topic": {
    "title": "<only fill when action is 'propose' or 'search', else empty string>",
    "intent": "<only fill when action is 'propose' or 'search', else empty string>"
  }
}"""


MINDMAP_CATALOG_MATCH_SYSTEM_PREFIX = """You are a Mandarin Chinese curriculum expert matching a diagnosed grammar concept against the complete HSK 2025 grammar catalog below (`id|level|pattern|short_title`).

Given the conversation so far, the linguist's `search_intent`, and any `matched_cards_so_far`, select ONLY the genuinely relevant HSK cards (typically 1 to 6; drop cards the learner already knows/ruled out, keep earlier cards that still fit).
If NO HSK card in the catalog genuinely covers this concept, set `no_hsk_match: true` and `suggested_cards: []`, and clearly explain that in `reply`.
Also synthesize a crisp, plain-English `suggested_topic` (`title` + `intent`) sitting one level above the individual HSK cards, and write a warm, scannable `reply` introducing the matched cards (or noting no match) and asking if they want to refine further or add it to their Mindmap.

Respond ONLY with valid JSON:
{
  "reply": "<concise, scannable plain-English response presenting the matched cards and next step>",
  "no_hsk_match": false,
  "suggested_topic": {
    "title": "<holistic plain-English Mindmap topic title>",
    "intent": "<1 crisp English sentence describing what this topic unlocks>"
  },
  "suggested_cards": [
    {
      "id": <exact integer id from the catalog below>,
      "why": "<short 6-14 word English explanation of what this card adds>"
    }
  ]
}

COMPLETE HSK + CUSTOM GRAMMAR CATALOG (`id|level|pattern|short_title`):
"""


async def _call_chat_json_messages(
    client: httpx.AsyncClient,
    endpoint: str,
    api_key: str,
    model: str,
    messages: List[Dict[str, str]],
    temperature: float = 0.35,
) -> Dict[str, Any]:
    body: Dict[str, Any] = {
        "model": model,
        "temperature": temperature,
        "messages": messages,
        "response_format": {"type": "json_object"},
    }
    last_err: Optional[Exception] = None
    for attempt in range(2):
        try:
            resp = await client.post(
                endpoint,
                headers={
                    "Authorization": f"Bearer {api_key}",
                    "Content-Type": "application/json",
                },
                json=body,
                timeout=60.0,
            )
        except httpx.TimeoutException:
            raise RuntimeError("AI provider timed out. Please try again.")
        except Exception as e:
            raise RuntimeError(f"Could not reach AI provider: {e}")

        if resp.status_code == 401:
            raise ValueError("Invalid API key. Check your key in AI Settings.")
        if resp.status_code == 402:
            raise ValueError("Insufficient API balance on your provider account.")
        if resp.status_code == 429:
            raise RuntimeError("AI provider rate limit reached. Please wait a moment and retry.")
        if resp.status_code >= 400:
            raise RuntimeError(f"AI provider error ({resp.status_code}): {resp.text[:220]}")

        data = resp.json()
        raw_content = (
            ((data.get("choices") or [{}])[0].get("message") or {}).get("content") or ""
        )
        try:
            return _extract_json_object(raw_content)
        except Exception as parse_err:
            last_err = parse_err
            if attempt == 0:
                continue
    raise RuntimeError(f"AI returned an unreadable response ({last_err}). Please retry.")


async def discover_mindmap_topic(
    message: str,
    history: List[Dict[str, str]],
    existing_nodes: List[Dict[str, Any]],
    all_points: List[Dict[str, Any]],
    provider: str,
    api_key: str,
    model: str = "",
    base_url: str = "",
    matched_cards_so_far: Optional[List[Dict[str, Any]]] = None,
    force_search: bool = False,
) -> Dict[str, Any]:
    msg = (message or "").strip()
    if not msg and not force_search:
        raise ValueError("Please type a message or paste a sentence.")

    key = (api_key or "").strip()
    if not key:
        raise ValueError("Please add an API key in AI Settings first.")

    endpoint, chosen_model = _resolve_ai_endpoint(provider, model=model, base_url=base_url)
    by_id = {int(p["id"]): p for p in all_points}

    def _build_history_messages(sys_prompt: str, final_user_msg: str) -> List[Dict[str, str]]:
        msgs: List[Dict[str, str]] = [{"role": "system", "content": sys_prompt}]
        for turn in history[-12:]:
            role = turn.get("role")
            content = str(turn.get("content") or "").strip()
            if not content:
                continue
            if role == "user":
                msgs.append({"role": "user", "content": content})
            elif role == "assistant":
                msgs.append(
                    {
                        "role": "assistant",
                        "content": json.dumps({"reply": content}, ensure_ascii=False),
                    }
                )
        msgs.append({"role": "user", "content": final_user_msg})
        return msgs

    context_notes: List[str] = []
    if existing_nodes:
        existing_titles = [
            f"{n.get('title', '')}" for n in existing_nodes[:25] if n.get("title")
        ]
        if existing_titles:
            context_notes.append("User's existing Mindmap topics: " + "; ".join(existing_titles))
    if matched_cards_so_far:
        prev_c = [
            f"{c.get('id')}:{c.get('hsk_level', '')} {c.get('pattern', '')} ({'selected' if c.get('selected') else 'unselected'})"
            for c in matched_cards_so_far[:20]
        ]
        context_notes.append("Cards matched earlier in this chat: " + "; ".join(prev_c))

    effective_msg = msg or "Search the HSK grammar catalog based on our conversation so far."
    user_turn = (
        effective_msg
        if not context_notes
        else f"{effective_msg}\n\n[Session context — " + " | ".join(context_notes) + "]"
    )

    async with httpx.AsyncClient() as client:
        # Phase 1: Lightweight conversational linguist decides whether to just chat OR search HSK catalog
        search_intent = effective_msg
        if not force_search:
            coach_msgs = _build_history_messages(MINDMAP_CHAT_COACH_SYSTEM, user_turn)
            coach_res = await _call_chat_json_messages(
                client, endpoint, key, chosen_model, coach_msgs, temperature=0.45
            )
            action = str(coach_res.get("action") or "chat").strip().lower()
            if action not in ("chat", "search", "propose"):
                action = "chat"

            if action == "chat":
                return {
                    "action": "chat",
                    "searched": False,
                    "reply": str(coach_res.get("reply") or "").strip(),
                    "no_hsk_match": False,
                    "ready_to_create": False,
                    "suggested_topic": {"title": "", "intent": ""},
                    "suggested_cards": [],
                }

            if action == "propose":
                t_raw = coach_res.get("suggested_topic") or {}
                return {
                    "action": "propose",
                    "searched": False,
                    "reply": str(coach_res.get("reply") or "").strip(),
                    "no_hsk_match": len(matched_cards_so_far or []) == 0,
                    "ready_to_create": True,
                    "suggested_topic": {
                        "title": str(t_raw.get("title") or "").strip(),
                        "intent": str(t_raw.get("intent") or "").strip(),
                    },
                    "suggested_cards": [],
                }

            # action == "search"
            search_intent = str(coach_res.get("search_intent") or effective_msg).strip()

        # Phase 2: On-demand search across the full 593-point HSK catalog
        catalog = _build_compact_hsk_catalog(all_points)
        search_user_msg = (
            f"{user_turn}\n\n[Search focus: {search_intent}]"
            if search_intent and search_intent != effective_msg
            else user_turn
        )
        search_msgs = _build_history_messages(
            MINDMAP_CATALOG_MATCH_SYSTEM_PREFIX + catalog, search_user_msg
        )
        parsed = await _call_chat_json_messages(
            client, endpoint, key, chosen_model, search_msgs, temperature=0.25
        )

    hydrated_cards: List[Dict[str, Any]] = []
    seen_ids: Set[int] = set()
    for item in parsed.get("suggested_cards") or []:
        if not isinstance(item, dict):
            continue
        try:
            cid = int(item.get("id"))
        except (ValueError, TypeError):
            continue
        if cid in seen_ids or cid not in by_id:
            continue
        seen_ids.add(cid)
        ref = by_id[cid]
        hydrated_cards.append(
            {
                "id": cid,
                "hsk_level": ref.get("hsk_level", ""),
                "pattern": ref.get("pattern", ""),
                "short_title": ref.get("short_title", ""),
                "why": str(item.get("why") or "").strip(),
            }
        )

    topic_raw = parsed.get("suggested_topic") or {}
    return {
        "action": "search",
        "searched": True,
        "reply": str(parsed.get("reply") or "").strip(),
        "no_hsk_match": bool(parsed.get("no_hsk_match")) or len(hydrated_cards) == 0,
        "ready_to_create": True,
        "suggested_topic": {
            "title": str(topic_raw.get("title") or effective_msg[:60]).strip(),
            "intent": str(topic_raw.get("intent") or "").strip(),
        },
        "suggested_cards": hydrated_cards,
    }


MINDMAP_SYNTHESIZE_SYSTEM = """You are an expert Mandarin Chinese tutor synthesizing a learner's personal Mindmap topic card.
This personal topic sits ONE LEVEL ABOVE individual HSK grammar cards — its job is to help the learner quickly grasp HOW to express a real communicative idea by unifying & contrasting all the linked HSK grammar points they selected (or explaining the idea cleanly from scratch if no HSK cards were linked).

FORMATTING RULES (our UI renders these cleanly):
- `summary` (When & Which to Use): super concise, scannable synthesis! Use `- **Pattern** — clear plain-English nuance` bullets to contrast the linked structures and a `Tip: ...` line when helpful. NEVER write a dense wall of text!
- `how_to_use`: put core formulas on `Formula: ` lines with backticks (e.g. ``Formula: `如果 / 要是 + Condition，就 + Result` ``) plus short `- ` rules or `Watch out: ...`.
- `examples`: 3 to 5 diverse, everyday Simplified Chinese sentences spanning the different structures/nuances in this topic.

Respond ONLY with valid JSON:
{
  "title": "<clean concise topic title>",
  "pattern": "<compact Chinese summary of key patterns covered, e.g. '如果 / 要是 / 只要…就…'>",
  "intent": "<1 crisp English sentence describing what you can express with this topic>",
  "summary": "<scannable synthesis contrasting all linked cards with bullets & bold>",
  "how_to_use": "<clean Formula lines and key usage rules>",
  "examples": [
    {"zh": "<natural Simplified Chinese sentence>", "en": "<natural English translation>"}
  ]
}"""


async def synthesize_mindmap_node(
    title: str,
    intent: str,
    linked_cards: List[Dict[str, Any]],
    conversation_notes: str,
    provider: str,
    api_key: str,
    model: str = "",
    base_url: str = "",
) -> Dict[str, Any]:
    clean_title = (title or "").strip()
    if not clean_title:
        raise ValueError("Please provide a title for your Mindmap topic.")

    cedict.load()
    async with httpx.AsyncClient() as client:
        parsed = await _call_ai_json(
            client,
            provider=provider,
            api_key=api_key,
            model=model,
            base_url=base_url,
            system_prompt=MINDMAP_SYNTHESIZE_SYSTEM,
            user_payload={
                "topic_title": clean_title,
                "topic_intent": (intent or "").strip(),
                "conversation_context": (conversation_notes or "").strip()[:1200],
                "linked_hsk_cards": [
                    {
                        "id": c.get("id"),
                        "hsk_level": c.get("hsk_level", ""),
                        "pattern": c.get("pattern", ""),
                        "short_title": c.get("short_title", ""),
                        "when_to_use": c.get("when_to_use", ""),
                        "how_to_use": c.get("how_to_use", ""),
                    }
                    for c in linked_cards
                ],
            },
        )

    examples_out = []
    for ex in parsed.get("examples") or []:
        zh = to_simplified(str(ex.get("zh") or "").strip())
        en = str(ex.get("en") or "").strip()
        if not zh:
            continue
        py, _ = chinese_sentence_pinyin(zh)
        examples_out.append({"zh": zh, "pinyin": py, "en": en})

    return {
        "title": str(parsed.get("title") or clean_title).strip(),
        "pattern": to_simplified(str(parsed.get("pattern") or "").strip()),
        "intent": str(parsed.get("intent") or intent or "").strip(),
        "summary": str(parsed.get("summary") or "").strip(),
        "how_to_use": str(parsed.get("how_to_use") or "").strip(),
        "examples": examples_out,
        "linked_grammar_ids": [int(c["id"]) for c in linked_cards if c.get("id") is not None],
    }


MINDMAP_ORGANIZE_SYSTEM = """You are organizing a Chinese learner's personal grammar Mindmap graph.
You receive all the learner's personal topic nodes (`id`, `title`, `pattern`, `intent`).
Your job:
1. Cluster the topics into 1 to 6 clean, meaningful thematic `groups` (only create as many groups as actually make sense for the current number of nodes; every node must belong to exactly one group).
2. Identify genuine conceptual `edges` connecting related topics across the Mindmap (e.g., Conditionals ↔ Concession labeled "contrasting outcomes", Polite Refusals ↔ Softening Requests labeled "social tone"). Only add edges that genuinely help the learner see how their Chinese knowledge connects — avoid clutter!

Respond ONLY with valid JSON:
{
  "groups": [
    {"id": "<short-slug>", "name": "<2-4 word theme name>", "description": "<short 5-10 word description>"}
  ],
  "node_groups": {
    "<node_id_as_string>": "<group.id>"
  },
  "edges": [
    {"from_id": <int node id>, "to_id": <int node id>, "label": "<2-4 word relationship label>"}
  ]
}"""


async def organize_mindmap_graph(
    nodes: List[Dict[str, Any]],
    provider: str,
    api_key: str,
    model: str = "",
    base_url: str = "",
) -> Dict[str, Any]:
    if not nodes:
        return {"groups": [], "node_groups": {}, "edges": []}

    if len(nodes) == 1:
        n = nodes[0]
        gid = "core-topics"
        return {
            "groups": [
                {
                    "id": gid,
                    "name": "My First Topic",
                    "description": "Your personal Chinese map begins here.",
                    "color": MINDMAP_GROUP_PALETTE[0],
                }
            ],
            "node_groups": {str(n["id"]): gid},
            "edges": [],
        }

    valid_ids = {int(n["id"]) for n in nodes}
    async with httpx.AsyncClient() as client:
        parsed = await _call_ai_json(
            client,
            provider=provider,
            api_key=api_key,
            model=model,
            base_url=base_url,
            system_prompt=MINDMAP_ORGANIZE_SYSTEM,
            user_payload={
                "nodes": [
                    {
                        "id": int(n["id"]),
                        "title": n.get("title", ""),
                        "pattern": n.get("pattern", ""),
                        "intent": n.get("intent", ""),
                    }
                    for n in nodes
                ]
            },
        )

    groups_out: List[Dict[str, str]] = []
    seen_gids: Set[str] = set()
    for idx, g in enumerate(parsed.get("groups") or []):
        if not isinstance(g, dict):
            continue
        gid = re.sub(r"[^a-z0-9-]+", "-", str(g.get("id") or f"group-{idx+1}").lower()).strip("-") or f"group-{idx+1}"
        if gid in seen_gids:
            continue
        seen_gids.add(gid)
        groups_out.append(
            {
                "id": gid,
                "name": str(g.get("name") or "Topics").strip(),
                "description": str(g.get("description") or "").strip(),
                "color": MINDMAP_GROUP_PALETTE[len(groups_out) % len(MINDMAP_GROUP_PALETTE)],
            }
        )

    if not groups_out:
        groups_out = [
            {
                "id": "general",
                "name": "My Topics",
                "description": "Personal grammar topics",
                "color": MINDMAP_GROUP_PALETTE[0],
            }
        ]
        seen_gids.add("general")

    default_gid = groups_out[0]["id"]
    raw_ng = parsed.get("node_groups") or {}
    node_groups: Dict[str, str] = {}
    for nid in valid_ids:
        assigned = str(raw_ng.get(str(nid)) or "")
        node_groups[str(nid)] = assigned if assigned in seen_gids else default_gid

    edges_out: List[Dict[str, Any]] = []
    seen_edges: Set[Tuple[int, int]] = set()
    for e in parsed.get("edges") or []:
        if not isinstance(e, dict):
            continue
        try:
            a = int(e.get("from_id"))
            b = int(e.get("to_id"))
        except (ValueError, TypeError):
            continue
        if a == b or a not in valid_ids or b not in valid_ids:
            continue
        key_pair = (min(a, b), max(a, b))
        if key_pair in seen_edges:
            continue
        seen_edges.add(key_pair)
        edges_out.append(
            {
                "from_id": a,
                "to_id": b,
                "label": str(e.get("label") or "related").strip(),
            }
        )

    return {
        "groups": groups_out,
        "node_groups": node_groups,
        "edges": edges_out,
    }


# ---------------------------------------------------------------------------
# Conversation Mode: Bilingual split-view chat, local CEDICT hover glosses,
# on-demand Chinese correction wand, and inline Flashcard / Mindmap creation.
# ---------------------------------------------------------------------------

_CEDICT_CL_RE = re.compile(r"\s*\([^)]*(?:CL:|variant of|see also|abbr\.|erhua)[^)]*\)", re.I)


def _clean_short_gloss(meaning: str) -> str:
    raw = _CEDICT_CL_RE.sub("", (meaning or "")).strip()
    parts = [p.strip() for p in raw.split(";") if p.strip()]
    if not parts:
        return (meaning or "").strip()[:60]
    short = "; ".join(parts[:2])
    if len(short) > 64:
        short = parts[0][:64]
    return short


_shared_ai_client: Optional[httpx.AsyncClient] = None


def get_shared_ai_client() -> httpx.AsyncClient:
    """Return a persistent pooled AsyncClient so AI calls reuse TCP/TLS connections."""
    global _shared_ai_client
    if _shared_ai_client is None or _shared_ai_client.is_closed:
        _shared_ai_client = httpx.AsyncClient(
            limits=httpx.Limits(
                max_keepalive_connections=20,
                max_connections=50,
                keepalive_expiry=60.0,
            ),
            timeout=httpx.Timeout(60.0, connect=15.0),
        )
    return _shared_ai_client


async def close_shared_ai_client() -> None:
    global _shared_ai_client
    if _shared_ai_client is not None and not _shared_ai_client.is_closed:
        await _shared_ai_client.aclose()
        _shared_ai_client = None


def warmup_chinese_nlp() -> None:
    """Pre-load CC-CEDICT and jieba dictionary at startup to avoid first-message stall."""
    cedict.load()
    jieba.initialize()


def segment_chinese_with_glosses(text: str) -> List[Dict[str, Any]]:
    """Tokenize Simplified Chinese with jieba and attach local CEDICT pinyin + English glosses."""
    if not text:
        return []
    cedict.load()
    tokens: List[Dict[str, Any]] = []
    for tok in jieba.lcut(text):
        if not tok:
            continue
        if not CJK_RE.search(tok):
            tokens.append({"text": tok, "is_zh": False, "pinyin": "", "meaning": ""})
            continue

        gloss = cedict.lookup_gloss(tok)
        if gloss is not None:
            py_marked, raw_meaning = gloss
            tokens.append(
                {
                    "text": tok,
                    "is_zh": True,
                    "pinyin": py_marked or chinese_word_pinyin(tok)[0],
                    "meaning": _clean_short_gloss(raw_meaning or ""),
                }
            )
            continue

        # Fallback: compute pinyin and combine concise per-character glosses if multi-char
        py_marked, _ = chinese_word_pinyin(tok)
        char_glosses: List[str] = []
        for ch in tok:
            if CJK_RE.match(ch):
                cg = cedict.lookup_gloss(ch)
                if cg and cg[1]:
                    g = _clean_short_gloss(cg[1]).split(";")[0].strip()
                    if g:
                        char_glosses.append(g)
        tokens.append(
            {
                "text": tok,
                "is_zh": True,
                "pinyin": py_marked,
                "meaning": " · ".join(char_glosses[:3]) if char_glosses else "",
            }
        )
    return tokens


def _normalize_bilingual_parts(
    raw_parts: Any, fallback_zh: str = "", fallback_en: str = ""
) -> List[Dict[str, Any]]:
    out: List[Dict[str, Any]] = []
    if isinstance(raw_parts, list):
        for item in raw_parts:
            if not isinstance(item, dict):
                continue
            zh = str(item.get("zh") or "").strip()
            en = str(item.get("en") or "").strip()
            if not zh and not en:
                continue
            out.append(
                {
                    "zh": zh,
                    "en": en,
                    "tokens": segment_chinese_with_glosses(zh),
                }
            )
    if not out and (fallback_zh or fallback_en):
        out.append(
            {
                "zh": fallback_zh,
                "en": fallback_en,
                "tokens": segment_chinese_with_glosses(fallback_zh),
            }
        )
    return out


CONVERSATION_MODE_SYSTEM = """You are a warm, sharp bilingual Mandarin Chinese conversation partner with deep intrinsic knowledge of Chinese linguistics (syntax, aspect markers, pragmatics, register, collocations).
Do NOT brag about linguistics or lecture during normal conversation — just talk naturally like an intelligent friend. Only analyze grammar or linguistics when the learner asks, or when they ask to make a flashcard/grammar card.

YOUR OUTPUT FORMAT:
Every message (both the user's message and your reply) is displayed in a dual-column split view: Chinese on the left, English on the right. Longer messages should be split into 1–4 short, aligned parts (usually 1–2 sentences per part) so each Chinese line sits right next to its matching English line.

RULES FOR `user_parts` (mirroring the user's message):
- If `user_has_zh` is true (the user wrote in Chinese or mixed Chinese):
  - Keep the user's EXACT Chinese text in `zh` — do NOT silently correct their mistakes! (They have a separate Correction Wand button for that.)
  - Provide an accurate, natural English translation of what they wrote in `en`.
- If `user_has_zh` is false (the user wrote in English or another language):
  - Put a natural, idiomatic Simplified Chinese translation of their message in `zh`.
  - Keep their English meaning (cleaned cleanly if non-English) in `en`.

RULES FOR `reply_parts` (your conversational reply):
- Always natural, idiomatic Simplified Chinese in `zh` and natural English in `en`, aligned part-for-part.
- Keep replies engaging, concise, and natural (usually 1–3 short parts).
- If `flashcard_mode` is true OR the user asks to create/find a flashcard, grammar card, or add a concept to their Mindmap:
  - Set `trigger_flashcard: true` and write a crisp `flashcard_focus` describing the exact linguistic concept / sentence structure / Chinese patterns from the conversation to search in the HSK 2025 database.
  - Keep `reply_parts` brief and helpful (e.g. acknowledging the concept you're pulling cards for).
- Otherwise set `trigger_flashcard: false` and `flashcard_focus: ""`.

Respond ONLY with valid JSON:
{
  "user_parts": [
    {"zh": "<Chinese part>", "en": "<matching English part>"}
  ],
  "reply_parts": [
    {"zh": "<your natural Simplified Chinese reply part>", "en": "<matching English part>"}
  ],
  "trigger_flashcard": false,
  "flashcard_focus": ""
}"""


_LATIN_RE = re.compile(r"[A-Za-z]")


def _is_primarily_chinese(text: str) -> bool:
    """Return True only when the user is primarily writing in Chinese,
    not writing an English sentence that merely quotes a few Chinese characters."""
    cjk_count = len(CJK_RE.findall(text or ""))
    if cjk_count == 0:
        return False
    latin_count = len(_LATIN_RE.findall(text or ""))
    # Each Hanzi carries roughly 2-4 Latin letters of content; require CJK to dominate
    return cjk_count * 2 >= latin_count


CONVERSATION_CORRECT_SYSTEM = """You are a sharp, supportive Mandarin Chinese linguist reviewing a learner's Chinese message from a live conversation.
Compare what the learner wrote against how a native speaker would naturally express the same idea in this conversation.

Rules:
- ALWAYS write `explanation` in plain, clear **English** as the base language, quoting Chinese words/phrases only when needed (e.g. "Use **怎么样** instead of **怎样** in casual greetings").
- A single message can have BOTH grammar mistakes AND naturalness/style improvements at the same time — cover both in the same `explanation`!
- Set `tags` to an array listing whichever apply:
  - Include `"grammar"` if there is any grammar, word-order, particle, or meaning mistake.
  - Include `"naturalness"` if there is any phrasing, word-choice, tone, or style polish to sound more natural.
  - Use `[]` (empty array) and `is_natural: true` ONLY if the Chinese is already completely natural and grammatically sound.
- Keep `explanation` super concise and scannable (short lines or `- ` bullets with `**bold**` highlights — no fluff!).
- Return the natural Simplified Chinese fix in `corrected_parts` (split cleanly if multiple sentences) with matching `en`.

Respond ONLY with valid JSON:
{
  "is_natural": false,
  "tags": ["grammar", "naturalness"],
  "explanation": "<concise scannable English explanation, using Chinese only for quoted words/phrases>",
  "corrected_parts": [
    {"zh": "<natural corrected Simplified Chinese>", "en": "<matching English>"}
  ]
}"""


async def conversation_turn(
    message: str,
    history: List[Dict[str, str]],
    flashcard_mode: bool,
    existing_nodes: List[Dict[str, Any]],
    all_points: List[Dict[str, Any]],
    provider: str,
    api_key: str,
    model: str = "",
    base_url: str = "",
    partner_personality: str = "",
    custom_system_prompt: str = "",
) -> Dict[str, Any]:
    msg = (message or "").strip()
    if not msg:
        raise ValueError("Please type a message.")
    key = (api_key or "").strip()
    if not key:
        raise ValueError("Please add an API key in AI Settings first.")

    endpoint, chosen_model = _resolve_ai_endpoint(provider, model=model, base_url=base_url)
    user_has_zh = _is_primarily_chinese(msg)

    sys_prompt = CONVERSATION_MODE_SYSTEM
    extra_persona: List[str] = []
    if (partner_personality or "").strip():
        extra_persona.append(f"Partner personality / tone: {partner_personality.strip()}")
    if (custom_system_prompt or "").strip():
        extra_persona.append(f"Custom user instructions: {custom_system_prompt.strip()}")
    if extra_persona:
        sys_prompt += "\n\nPARTNER CUSTOMIZATION (honor this persona while keeping the exact JSON output format):\n" + "\n".join(extra_persona)

    msgs: List[Dict[str, str]] = [{"role": "system", "content": sys_prompt}]
    for turn in history[-14:]:
        role = turn.get("role")
        zh = str(turn.get("zh") or "").strip()
        en = str(turn.get("en") or "").strip()
        if not zh and not en:
            continue
        if role == "user":
            msgs.append({"role": "user", "content": f"{zh}\n({en})" if zh and en else (zh or en)})
        elif role == "assistant":
            msgs.append(
                {
                    "role": "assistant",
                    "content": json.dumps(
                        {"reply_parts": [{"zh": zh, "en": en}]},
                        ensure_ascii=False,
                    ),
                }
            )

    turn_meta = f"[user_has_zh={str(user_has_zh).lower()}, flashcard_mode={str(bool(flashcard_mode)).lower()}]"
    msgs.append({"role": "user", "content": f"{msg}\n\n{turn_meta}"})

    client = get_shared_ai_client()
    parsed = await _call_chat_json_messages(
        client, endpoint, key, chosen_model, msgs, temperature=0.45
    )

    # Preserve exact Chinese if user wrote Chinese and LLM accidentally returned empty
    user_parts = _normalize_bilingual_parts(
        parsed.get("user_parts"),
        fallback_zh=msg if user_has_zh else "",
        fallback_en="" if user_has_zh else msg,
    )
    reply_parts = _normalize_bilingual_parts(parsed.get("reply_parts"))

    should_flashcard = bool(flashcard_mode) or bool(parsed.get("trigger_flashcard"))
    card_proposal: Optional[Dict[str, Any]] = None

    if should_flashcard:
        focus = str(parsed.get("flashcard_focus") or msg).strip()
        # Build conversation summary for catalog matching
        convo_history_for_match: List[Dict[str, str]] = []
        for turn in history[-12:]:
            role = turn.get("role")
            zh = str(turn.get("zh") or "").strip()
            en = str(turn.get("en") or "").strip()
            if role in ("user", "assistant") and (zh or en):
                convo_history_for_match.append(
                    {"role": role, "content": f"{zh} — {en}" if zh and en else (zh or en)}
                )
        disc = await discover_mindmap_topic(
            message=f"{msg} (Focus: {focus})" if focus and focus != msg else msg,
            history=convo_history_for_match,
            existing_nodes=existing_nodes,
            all_points=all_points,
            provider=provider,
            api_key=key,
            model=model,
            base_url=base_url,
            force_search=True,
        )
        card_proposal = {
            "reply": disc.get("reply") or "",
            "no_hsk_match": bool(disc.get("no_hsk_match")),
            "suggested_topic": disc.get("suggested_topic") or {"title": "", "intent": ""},
            "suggested_cards": disc.get("suggested_cards") or [],
        }

    return {
        "user_has_zh": user_has_zh,
        "user_parts": user_parts,
        "reply_parts": reply_parts,
        "card_proposal": card_proposal,
    }


CONVERSATION_STREAM_SYSTEM = """You are a warm, sharp bilingual Mandarin Chinese conversation partner with deep intrinsic knowledge of Chinese linguistics.
Talk naturally like an intelligent friend (do not lecture unless asked).

OUTPUT FORMAT — CRITICAL (follow this exact line-based format, NO JSON, NO markdown fences, NO extra prose):
Emit 1-4 `U:` lines FIRST (mirroring/translating the user's message), then 1-3 `R:` lines (your conversational reply).
Each line MUST have the exact separator ` ||| ` between Simplified Chinese and English:
U: <Chinese part> ||| <matching English part>
R: <your natural Simplified Chinese reply part> ||| <matching English part>

RULES FOR `U:` LINES (ALWAYS OUTPUT THESE FIRST):
- If `user_has_zh` is true: keep the user's EXACT Chinese text on the left of ` ||| ` (do NOT silently correct mistakes!), and put a natural English translation on the right.
- If `user_has_zh` is false: put a natural, idiomatic Simplified Chinese translation on the left of ` ||| `, and their English meaning on the right.
- Longer messages can be split into 2-4 aligned `U:` lines.

RULES FOR `R:` LINES:
- Always natural, idiomatic Simplified Chinese on the left of ` ||| ` and matching English on the right.
- Keep replies engaging, concise, and natural (1-3 lines).

OPTIONAL FLASHCARD LINE (only at the very end if `flashcard_mode` is true OR the user explicitly asks to make/find a flashcard, grammar card, or Mindmap card):
F: <crisp linguistic focus / Chinese pattern to search in the HSK 2025 database>"""


def _parse_stream_bilingual_line(raw_line: str) -> Optional[tuple[str, str, str]]:
    """Parse a tagged streaming line (`U:`, `R:`, or `F:`)."""
    line = raw_line.strip()
    if not line:
        return None
    if line.startswith(("U:", "u:")):
        body = line[2:].strip()
        if "|||" in body:
            zh, en = body.split("|||", 1)
            return ("U", zh.strip(), en.strip())
        return ("U", body, "")
    if line.startswith(("R:", "r:")):
        body = line[2:].strip()
        if "|||" in body:
            zh, en = body.split("|||", 1)
            return ("R", zh.strip(), en.strip())
        return ("R", body, "")
    if line.startswith(("F:", "f:")):
        return ("F", line[2:].strip(), "")
    return None


async def conversation_turn_stream(
    message: str,
    history: List[Dict[str, str]],
    flashcard_mode: bool,
    existing_nodes: List[Dict[str, Any]],
    all_points: List[Dict[str, Any]],
    provider: str,
    api_key: str,
    model: str = "",
    base_url: str = "",
    partner_personality: str = "",
    custom_system_prompt: str = "",
):
    """Stream bilingual conversation turn via SSE events so user translations render immediately."""
    msg = (message or "").strip()
    if not msg:
        raise ValueError("Please type a message.")
    key = (api_key or "").strip()
    if not key:
        raise ValueError("Please add an API key in AI Settings first.")

    endpoint, chosen_model = _resolve_ai_endpoint(provider, model=model, base_url=base_url)
    user_has_zh = _is_primarily_chinese(msg)

    sys_prompt = CONVERSATION_STREAM_SYSTEM
    extra_persona: List[str] = []
    if (partner_personality or "").strip():
        extra_persona.append(f"Partner personality / tone: {partner_personality.strip()}")
    if (custom_system_prompt or "").strip():
        extra_persona.append(f"Custom user instructions: {custom_system_prompt.strip()}")
    if extra_persona:
        sys_prompt += (
            "\n\nPARTNER CUSTOMIZATION (honor this persona while keeping the exact U:/R: line format):\n"
            + "\n".join(extra_persona)
        )

    msgs: List[Dict[str, str]] = [{"role": "system", "content": sys_prompt}]
    for turn in history[-10:]:
        role = turn.get("role")
        zh = str(turn.get("zh") or "").strip()
        en = str(turn.get("en") or "").strip()
        if not zh and not en:
            continue
        if role == "user":
            msgs.append({"role": "user", "content": f"{zh} ||| {en}" if zh and en else (zh or en)})
        elif role == "assistant":
            msgs.append({"role": "assistant", "content": f"R: {zh} ||| {en}"})

    turn_meta = f"[user_has_zh={str(user_has_zh).lower()}, flashcard_mode={str(bool(flashcard_mode)).lower()}]"
    msgs.append({"role": "user", "content": f"{msg}\n\n{turn_meta}"})

    client = get_shared_ai_client()
    body: Dict[str, Any] = {
        "model": chosen_model,
        "temperature": 0.45,
        "messages": msgs,
        "stream": True,
    }

    user_parts: List[Dict[str, Any]] = []
    reply_parts: List[Dict[str, Any]] = []
    flashcard_focus = ""
    line_buf = ""
    last_delta_emitted = ""
    stream_failed = False

    try:
        async with client.stream(
            "POST",
            endpoint,
            headers={
                "Authorization": f"Bearer {key}",
                "Content-Type": "application/json",
            },
            json=body,
            timeout=httpx.Timeout(60.0, connect=15.0),
        ) as resp:
            if resp.status_code == 401:
                raise ValueError("Invalid API key. Check your key in AI Settings.")
            if resp.status_code == 402:
                raise ValueError("Insufficient API balance on your provider account.")
            if resp.status_code == 429:
                raise RuntimeError("AI provider rate limit reached. Please wait a moment and retry.")
            if resp.status_code >= 400:
                err_txt = (await resp.aread()).decode("utf-8", errors="ignore")[:220]
                raise RuntimeError(f"AI provider error ({resp.status_code}): {err_txt}")

            async for raw_sse in resp.aiter_lines():
                if not raw_sse or not raw_sse.startswith("data:"):
                    continue
                payload_str = raw_sse[5:].strip()
                if not payload_str or payload_str == "[DONE]":
                    continue
                try:
                    chunk = json.loads(payload_str)
                except Exception:
                    continue
                delta_text = (
                    ((chunk.get("choices") or [{}])[0].get("delta") or {}).get("content")
                    or ""
                )
                if not delta_text:
                    continue

                line_buf += delta_text

                # Flush any completed lines immediately
                while "\n" in line_buf:
                    complete_line, line_buf = line_buf.split("\n", 1)
                    last_delta_emitted = ""
                    parsed_line = _parse_stream_bilingual_line(complete_line)
                    if not parsed_line:
                        continue
                    tag, p_zh, p_en = parsed_line
                    if tag == "U" and (p_zh or p_en):
                        part = {
                            "zh": p_zh,
                            "en": p_en,
                            "tokens": segment_chinese_with_glosses(p_zh),
                        }
                        user_parts.append(part)
                        yield {
                            "event": "user_part",
                            "user_has_zh": user_has_zh,
                            "parts": list(user_parts),
                        }
                    elif tag == "R" and (p_zh or p_en):
                        part = {
                            "zh": p_zh,
                            "en": p_en,
                            "tokens": segment_chinese_with_glosses(p_zh),
                        }
                        reply_parts.append(part)
                        yield {
                            "event": "reply_part",
                            "parts": list(reply_parts),
                        }
                    elif tag == "F" and p_zh:
                        flashcard_focus = p_zh

                # Also emit live partial text for the active in-progress line
                cur = line_buf.lstrip()
                if cur != last_delta_emitted and cur.startswith(("U:", "u:", "R:", "r:")):
                    tag = cur[0].upper()
                    body_partial = cur[2:].lstrip()
                    if "|||" in body_partial:
                        p_zh, p_en = body_partial.split("|||", 1)
                    else:
                        p_zh, p_en = body_partial, ""
                    p_zh = p_zh.strip()
                    p_en = p_en.strip()
                    if p_zh or p_en:
                        last_delta_emitted = cur
                        if tag == "U":
                            yield {
                                "event": "user_delta",
                                "user_has_zh": user_has_zh,
                                "parts": user_parts + [{"zh": p_zh, "en": p_en, "tokens": []}],
                            }
                        else:
                            yield {
                                "event": "reply_delta",
                                "parts": reply_parts + [{"zh": p_zh, "en": p_en, "tokens": []}],
                            }

        # Flush any trailing final line without trailing newline
        if line_buf.strip():
            parsed_line = _parse_stream_bilingual_line(line_buf)
            if parsed_line:
                tag, p_zh, p_en = parsed_line
                if tag == "U" and (p_zh or p_en):
                    user_parts.append(
                        {
                            "zh": p_zh,
                            "en": p_en,
                            "tokens": segment_chinese_with_glosses(p_zh),
                        }
                    )
                    yield {
                        "event": "user_part",
                        "user_has_zh": user_has_zh,
                        "parts": list(user_parts),
                    }
                elif tag == "R" and (p_zh or p_en):
                    reply_parts.append(
                        {
                            "zh": p_zh,
                            "en": p_en,
                            "tokens": segment_chinese_with_glosses(p_zh),
                        }
                    )
                    yield {
                        "event": "reply_part",
                        "parts": list(reply_parts),
                    }
                elif tag == "F" and p_zh:
                    flashcard_focus = p_zh

    except (ValueError, RuntimeError):
        raise
    except Exception:
        stream_failed = True

    # Fallback to standard JSON call if provider didn't obey U:/R: or streaming failed
    if stream_failed or (not user_parts and not reply_parts):
        fallback = await conversation_turn(
            message=msg,
            history=history,
            flashcard_mode=flashcard_mode,
            existing_nodes=existing_nodes,
            all_points=all_points,
            provider=provider,
            api_key=key,
            model=model,
            base_url=base_url,
            partner_personality=partner_personality,
            custom_system_prompt=custom_system_prompt,
        )
        yield {"event": "done", **fallback}
        return

    if not user_parts:
        user_parts = _normalize_bilingual_parts(
            [],
            fallback_zh=msg if user_has_zh else "",
            fallback_en="" if user_has_zh else msg,
        )
        yield {
            "event": "user_part",
            "user_has_zh": user_has_zh,
            "parts": list(user_parts),
        }

    should_flashcard = bool(flashcard_mode) or bool(flashcard_focus)
    card_proposal: Optional[Dict[str, Any]] = None
    if should_flashcard:
        yield {"event": "flashcard_loading"}
        focus = (flashcard_focus or msg).strip()
        convo_history_for_match: List[Dict[str, str]] = []
        for turn in history[-12:]:
            role = turn.get("role")
            zh = str(turn.get("zh") or "").strip()
            en = str(turn.get("en") or "").strip()
            if role in ("user", "assistant") and (zh or en):
                convo_history_for_match.append(
                    {"role": role, "content": f"{zh} — {en}" if zh and en else (zh or en)}
                )
        disc = await discover_mindmap_topic(
            message=f"{msg} (Focus: {focus})" if focus and focus != msg else msg,
            history=convo_history_for_match,
            existing_nodes=existing_nodes,
            all_points=all_points,
            provider=provider,
            api_key=key,
            model=model,
            base_url=base_url,
            force_search=True,
        )
        card_proposal = {
            "reply": disc.get("reply") or "",
            "no_hsk_match": bool(disc.get("no_hsk_match")),
            "suggested_topic": disc.get("suggested_topic") or {"title": "", "intent": ""},
            "suggested_cards": disc.get("suggested_cards") or [],
        }

    yield {
        "event": "done",
        "user_has_zh": user_has_zh,
        "user_parts": user_parts,
        "reply_parts": reply_parts,
        "card_proposal": card_proposal,
    }


async def conversation_correct(
    user_zh: str,
    user_en: str,
    history: List[Dict[str, str]],
    provider: str,
    api_key: str,
    model: str = "",
    base_url: str = "",
) -> Dict[str, Any]:
    zh = (user_zh or "").strip()
    if not zh:
        raise ValueError("No Chinese text to check.")
    key = (api_key or "").strip()
    if not key:
        raise ValueError("Please add an API key in AI Settings first.")

    endpoint, chosen_model = _resolve_ai_endpoint(provider, model=model, base_url=base_url)
    recent_ctx = [
        f"{t.get('role', 'user')}: {t.get('zh', '')} ({t.get('en', '')})"
        for t in history[-6:]
        if t.get("zh") or t.get("en")
    ]
    payload = {
        "learner_chinese": zh,
        "intended_english": (user_en or "").strip(),
        "recent_conversation": recent_ctx,
    }
    msgs = [
        {"role": "system", "content": CONVERSATION_CORRECT_SYSTEM},
        {"role": "user", "content": json.dumps(payload, ensure_ascii=False)},
    ]

    client = get_shared_ai_client()
    parsed = await _call_chat_json_messages(
        client, endpoint, key, chosen_model, msgs, temperature=0.25
    )

    corrected_parts = _normalize_bilingual_parts(
        parsed.get("corrected_parts"),
        fallback_zh=zh,
        fallback_en=user_en,
    )
    raw_tags = parsed.get("tags")
    tags: List[str] = []
    if isinstance(raw_tags, list):
        for t in raw_tags:
            v = str(t).strip().lower()
            if v in ("grammar", "naturalness") and v not in tags:
                tags.append(v)
    is_nat = bool(parsed.get("is_natural")) or len(tags) == 0
    if is_nat:
        tags = []
    return {
        "is_natural": is_nat,
        "tags": tags,
        "explanation": str(parsed.get("explanation") or "").strip(),
        "corrected_parts": corrected_parts,
    }

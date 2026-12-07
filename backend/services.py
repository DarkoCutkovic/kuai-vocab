import asyncio
import hashlib
import io
import os
import re
import time
from typing import Any, Dict, List, Optional, Tuple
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


def format_sentence_variants(
    sentence_simp: str,
    word_simp: str,
    word_trad: str,
) -> Dict[str, str]:
    """Build SentenceSimplified (bolded), SentenceTraditional (bolded), and both Cloze fields."""
    raw_simp = re.sub(r"</?b>", "", sentence_simp).strip()
    raw_trad = to_traditional(raw_simp)

    if word_simp and word_simp in raw_simp:
        sent_simp_bold = raw_simp.replace(word_simp, f"<b>{word_simp}</b>", 1)
        sent_simp_cloze = raw_simp.replace(word_simp, "[ ]", 1)
    else:
        sent_simp_bold = raw_simp
        sent_simp_cloze = raw_simp

    target_trad = word_trad if (word_trad and word_trad in raw_trad) else to_traditional(word_simp)
    if target_trad and target_trad in raw_trad:
        sent_trad_bold = raw_trad.replace(target_trad, f"<b>{target_trad}</b>", 1)
        sent_trad_cloze = raw_trad.replace(target_trad, "[ ]", 1)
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


def pick_best_sentence(
    candidates: List[Tuple[str, str]], word_simp: str
) -> Optional[Tuple[str, str]]:
    """Score candidate sentences for crisp, HSK-style learner friendliness (6-20 chars)."""
    if not candidates:
        return None

    def score(pair: Tuple[str, str]) -> float:
        zh, en = pair
        cjk_len = len(CJK_RE.findall(zh))
        # Ideal learner sentence length: ~10 Chinese characters
        length_penalty = abs(cjk_len - 10)
        if cjk_len < 4:
            length_penalty += 15
        if cjk_len > 24:
            length_penalty += 25
        # Prefer sentences containing the exact word cleanly
        word_bonus = -10 if word_simp in zh else 20
        # Slight penalty for weird brackets, quotes, URLs, numbers
        noise = 10 if re.search(r"[\[\](){}<>http]", zh + en) else 0
        # Prefer normal punctuation ending
        punct_bonus = -2 if zh.endswith(("。", "？", "！")) else 0
        return length_penalty + word_bonus + noise + punct_bonus

    ranked = sorted(candidates, key=score)
    return ranked[0]


async def generate_tts_mp3(
    client: httpx.AsyncClient, text: str, prefix: str = "kv_w"
) -> str:
    """Generate Mandarin Chinese MP3 audio via Edge-TTS with Youdao TTS fallback."""
    clean = re.sub(r"<[^>]+>", "", text).strip()
    if not clean:
        return ""
    filename = f"{prefix}_{short_hash(clean)}.mp3"
    out_path = os.path.join(MEDIA_DIR, filename)
    if os.path.isfile(out_path) and os.path.getsize(out_path) > 500:
        return filename

    # Primary: Microsoft Edge Neural Mandarin Chinese voice
    try:
        comm = edge_tts.Communicate(clean, "zh-CN-XiaoxiaoNeural")
        await asyncio.wait_for(comm.save(out_path), timeout=12.0)
        if os.path.isfile(out_path) and os.path.getsize(out_path) > 500:
            return filename
    except Exception:
        if os.path.exists(out_path):
            try:
                os.remove(out_path)
            except OSError:
                pass

    # Fallback: Youdao Mandarin TTS
    try:
        r = await client.get(
            f"https://dict.youdao.com/dictvoice?audio={quote(clean)}&le=zh",
            headers=HEADERS,
            timeout=8.0,
        )
        if r.status_code == 200 and len(r.content) > 500:
            with open(out_path, "wb") as f:
                f.write(r.content)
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
    client: httpx.AsyncClient, url: str, key_hint: str
) -> Optional[str]:
    filename = f"kv_img_{short_hash(url + key_hint)}.jpg"
    out_path = os.path.join(MEDIA_DIR, filename)
    if os.path.isfile(out_path) and os.path.getsize(out_path) > 1000:
        return filename
    try:
        r = await client.get(url, headers=HEADERS, timeout=8.0, follow_redirects=True)
        if r.status_code != 200 or len(r.content) < 1000:
            return None
        img = Image.open(io.BytesIO(r.content))
        if img.mode in ("RGBA", "P", "LA"):
            bg = Image.new("RGB", img.size, (255, 255, 255))
            if img.mode == "P":
                img = img.convert("RGBA")
            bg.paste(img, mask=img.split()[-1] if img.mode in ("RGBA", "LA") else None)
            img = bg
        elif img.mode != "RGB":
            img = img.convert("RGB")
        # Reject tiny icons or ultra-weird aspect ratios
        w, h = img.size
        if w < 80 or h < 80:
            return None
        img.thumbnail((440, 440), Image.Resampling.LANCZOS)
        img.save(out_path, format="JPEG", quality=84, optimize=True)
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


async def fetch_candidate_images(
    client: httpx.AsyncClient, query: str, limit: int = 4
) -> List[str]:
    """Fetch up to `limit` clean JPEG photos from Wikipedia PageImages + Wikimedia Commons."""
    q = query.strip()
    if not q:
        return []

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

    # Download concurrently until we have `limit` valid JPEGs
    tasks = [
        _download_and_save_jpeg(client, u, q)
        for u in candidate_urls[: limit + 3]
    ]
    results = await asyncio.gather(*tasks)
    saved: List[str] = []
    for fn in results:
        if fn and fn not in saved:
            saved.append(fn)
        if len(saved) >= limit:
            break
    return saved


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

            # Auto-find example sentence from Tatoeba + Youdao
            tatoeba_pairs = await fetch_tatoeba_sentences(client, word_simp)
            yd_pairs = extract_youdao_sentences(youdao_zh_data, word_simp)
            if not is_zh_input:
                yd_pairs.extend(extract_youdao_sentences(youdao_data, word_simp))

            best = pick_best_sentence(tatoeba_pairs + yd_pairs, word_simp)
            if best:
                return best

            # Graceful fallback if word is very rare/specialized
            fallback_zh = f"我今天学了“{word_simp}”这个词。"
            fallback_en = f'I learned the word "{_clean_image_search_term(meaning) or word_simp}" today.'
            return fallback_zh, fallback_en

        (sent_zh, sent_en), candidate_images = await asyncio.gather(
            resolve_sentence(),
            fetch_candidate_images(client, image_query, limit=4),
        )

        # If first image search returned nothing and we have an English sentence, try a broader keyword
        if not candidate_images and sent_en:
            words_en = [w for w in re.findall(r"[A-Za-z]{4,}", sent_en) if w.lower() not in ("this", "that", "with", "have", "from", "they", "what", "today", "learned", "word")]
            if words_en:
                candidate_images = await fetch_candidate_images(client, words_en[0], limit=4)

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
            "imageQuery": image_query,
            "inputLanguage": "zh" if is_zh_input else "en",
        }

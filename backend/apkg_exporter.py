import hashlib
import os
import re
import tempfile
import time
from typing import Any, Dict, List, Literal

import genanki

# Exact Note Type ID, name, fields, templates, and CSS extracted from the user's
# reference deck: Chinese__01_HSK3.0 Vocabulary_ English -_ Chinese__HSK 1.apkg
HSK_MODEL_ID = 1393816261464
HSK_MODEL_NAME = "HSK"

# Dedicated Note Type IDs for Chinese -> English and Bidirectional so importing
# them never overwrites or conflicts with the user's existing HSK note type.
HSK_ZH_EN_MODEL_ID = 1393816261465
HSK_ZH_EN_MODEL_NAME = "HSK (Chinese -> English)"

HSK_BOTH_MODEL_ID = 1393816261466
HSK_BOTH_MODEL_NAME = "HSK (Bidirectional)"

DAILY_DECK_ID = 1796375682902
DAILY_DECK_NAME = "Chinese::02_Daily Learned Words"

CardDirection = Literal["en-to-zh", "zh-to-en", "both"]

HSK_FIELD_NAMES = [
    "Key",
    "Simplified",
    "Traditional",
    "Pinyin.1",
    "Pinyin.2",
    "Meaning",
    "Part of speech",
    "Audio",
    "Homophone",
    "Homograph",
    "SentenceSimplified",
    "SentenceTraditional",
    "SentenceSimplifiedCloze",
    "SentenceTraditionalCloze",
    "SentencePinyin.1",
    "SentencePinyin.2",
    "SentenceMeaning",
    "SentenceAudio",
    "SentenceImage",
]

HSK_CSS = (
    ".card {font-family: arial; font-size: 10px; text-align: left; #222222;  background-color: #fdf6e3;}\n"
    ".hanzi {font-family: Kaiti;  font-size: 78px;}\n"
    ".sentence{font-family: SimSun; font-size:24px; text-align:left}\n"
    ".pinyin {font-family: Gentium Plus; font-size: 22px; color: #005500;}\n"
    ".pinyinSen {font-family: Gentium Plus; font-size: 20px; color: #005500; text-align:left}\n"
    ".english{font-family: Georgia; font-size: 16px;}\n"
    ".meaningSent{font-family: Georgia; font-size: 16px;  text-align:left}\n"
    ".description{font-family: Georgia; font-size: 16px; color: #575757;}\n"
)

# Template 1: English -> Chinese (exact template from reference deck)
HSK_EN_ZH_QFMT = (
    "<div class=pinyin>{{Meaning}}</div>\n"
    "<div class=description>{{Part of speech}}</div>\n\n"
)

HSK_EN_ZH_AFMT = (
    "\n<div class=pinyin>{{Meaning}}</div>\n"
    "<div class=description>{{Part of speech}}</div>\n"
    "<hr>\n\n"
    "<div class=pinyin>{{Pinyin.1}}</div>\n\n"
    '<div class="hanzi" style="font-family: \'Noto Sans SC\', sans-serif;">\n'
    "  {{Simplified}}\n"
    "</div>\n\n"
    "<hr>\n\n"
    '<div class="sentence" style="font-family: \'Noto Sans SC\', sans-serif;">\n'
    "  {{SentenceSimplified}}\n"
    "</div>\n\n"
    "<div class=pinyinSen>{{SentencePinyin.1}}</div>\n"
    "<div class=meaningSent>{{SentenceMeaning}}</div>\n\n"
    "{{Audio}} {{SentenceAudio}}\n"
    "<br>\n"
    "{{SentenceImage}}\n"
)

# Template 2: Chinese -> English (mirrors the same warm HSK typography & layout)
HSK_ZH_EN_QFMT = (
    '<div class="hanzi" style="font-family: \'Noto Sans SC\', sans-serif;">\n'
    "  {{Simplified}}\n"
    "</div>\n"
    "<div class=description>{{Part of speech}}</div>\n\n"
)

HSK_ZH_EN_AFMT = (
    '\n<div class="hanzi" style="font-family: \'Noto Sans SC\', sans-serif;">\n'
    "  {{Simplified}}\n"
    "</div>\n"
    "<div class=pinyin>{{Pinyin.1}}</div>\n"
    "<hr>\n\n"
    "<div class=pinyin>{{Meaning}}</div>\n"
    "<div class=description>{{Part of speech}}</div>\n\n"
    "<hr>\n\n"
    '<div class="sentence" style="font-family: \'Noto Sans SC\', sans-serif;">\n'
    "  {{SentenceSimplified}}\n"
    "</div>\n\n"
    "<div class=pinyinSen>{{SentencePinyin.1}}</div>\n"
    "<div class=meaningSent>{{SentenceMeaning}}</div>\n\n"
    "{{Audio}} {{SentenceAudio}}\n"
    "<br>\n"
    "{{SentenceImage}}\n"
)

TMPL_EN_TO_ZH = {
    "name": "Englisch Word -> Chinese Pinyin + Simplified",
    "qfmt": HSK_EN_ZH_QFMT,
    "afmt": HSK_EN_ZH_AFMT,
}

TMPL_ZH_TO_EN = {
    "name": "Chinese Simplified -> English Meaning",
    "qfmt": HSK_ZH_EN_QFMT,
    "afmt": HSK_ZH_EN_AFMT,
}


class DailyNote(genanki.Note):
    def __init__(self, *args, direction_scope: str = "en-to-zh", **kwargs):
        self._direction_scope = direction_scope
        super().__init__(*args, **kwargs)

    @property
    def guid(self):
        return genanki.guid_for(
            "kuai-vocab-daily",
            self._direction_scope,
            self.fields[0],
            self.fields[1],
        )


def create_hsk_model(direction: CardDirection = "en-to-zh") -> genanki.Model:
    fields = [{"name": name} for name in HSK_FIELD_NAMES]
    if direction == "zh-to-en":
        return genanki.Model(
            HSK_ZH_EN_MODEL_ID,
            HSK_ZH_EN_MODEL_NAME,
            fields=fields,
            templates=[TMPL_ZH_TO_EN],
            css=HSK_CSS,
        )
    if direction == "both":
        return genanki.Model(
            HSK_BOTH_MODEL_ID,
            HSK_BOTH_MODEL_NAME,
            fields=fields,
            templates=[TMPL_EN_TO_ZH, TMPL_ZH_TO_EN],
            css=HSK_CSS,
        )
    return genanki.Model(
        HSK_MODEL_ID,
        HSK_MODEL_NAME,
        fields=fields,
        templates=[TMPL_EN_TO_ZH],
        css=HSK_CSS,
    )


def deck_id_for_name(deck_name: str) -> int:
    clean = (deck_name or "").strip()
    if not clean or clean == DAILY_DECK_NAME:
        return DAILY_DECK_ID
    digest = hashlib.sha1(f"kuai-vocab-deck:{clean}".encode("utf-8")).hexdigest()
    return 1796000000000 + (int(digest[:10], 16) % 900000000)


def build_apkg(
    cards: List[Dict[str, Any]],
    media_dir: str,
    deck_name: str = DAILY_DECK_NAME,
    direction: CardDirection = "en-to-zh",
) -> bytes:
    """Build a valid .apkg matching the HSK note type, deck hierarchy, and chosen card direction."""
    resolved_deck = (deck_name or "").strip() or DAILY_DECK_NAME
    resolved_dir: CardDirection = (
        direction if direction in ("en-to-zh", "zh-to-en", "both") else "en-to-zh"
    )
    model = create_hsk_model(resolved_dir)
    deck = genanki.Deck(deck_id_for_name(resolved_deck), resolved_deck)
    media_files: List[str] = []
    seen_media = set()

    def register_media(filename: str) -> bool:
        if not filename:
            return False
        safe_name = os.path.basename(filename)
        full_path = os.path.join(media_dir, safe_name)
        if os.path.isfile(full_path) and os.path.getsize(full_path) > 0:
            if full_path not in seen_media:
                seen_media.add(full_path)
                media_files.append(full_path)
            return True
        return False

    stamp = time.strftime("%Y%m%d")
    for idx, card in enumerate(cards, start=1):
        key_val = str(card.get("Key") or f"daily-{stamp}-{idx:03d}")
        audio_file = (card.get("audioFile") or "").strip()
        sent_audio_file = (card.get("sentenceAudioFile") or "").strip()
        image_file = (card.get("imageFile") or "").strip()
        raw_img_field = str(card.get("SentenceImage") or "")
        if not image_file and raw_img_field:
            m_src = re.search(r'<img[^>]+src=["\']([^"\']+)["\']', raw_img_field, flags=re.IGNORECASE)
            if m_src:
                image_file = os.path.basename(m_src.group(1).strip())

        has_audio = register_media(audio_file)
        has_sent_audio = register_media(sent_audio_file)
        has_image = register_media(image_file)

        audio_field = (
            (card.get("Audio") or f"[sound:{audio_file}]") if has_audio else ""
        )
        sent_audio_field = (
            (card.get("SentenceAudio") or f"[sound:{sent_audio_file}]") if has_sent_audio else ""
        )
        image_field = (
            (raw_img_field or f'<img src="{image_file}">') if has_image else ""
        )

        field_map = {
            "Key": key_val,
            "Simplified": str(card.get("Simplified") or ""),
            "Traditional": str(card.get("Traditional") or ""),
            "Pinyin.1": str(card.get("Pinyin.1") or ""),
            "Pinyin.2": str(card.get("Pinyin.2") or ""),
            "Meaning": str(card.get("Meaning") or ""),
            "Part of speech": str(card.get("Part of speech") or ""),
            "Audio": str(audio_field),
            "Homophone": str(card.get("Homophone") or ""),
            "Homograph": str(card.get("Homograph") or ""),
            "SentenceSimplified": str(card.get("SentenceSimplified") or ""),
            "SentenceTraditional": str(card.get("SentenceTraditional") or ""),
            "SentenceSimplifiedCloze": str(card.get("SentenceSimplifiedCloze") or ""),
            "SentenceTraditionalCloze": str(card.get("SentenceTraditionalCloze") or ""),
            "SentencePinyin.1": str(card.get("SentencePinyin.1") or ""),
            "SentencePinyin.2": str(card.get("SentencePinyin.2") or ""),
            "SentenceMeaning": str(card.get("SentenceMeaning") or ""),
            "SentenceAudio": str(sent_audio_field),
            "SentenceImage": str(image_field),
        }

        fields = [field_map[name] for name in HSK_FIELD_NAMES]
        note = DailyNote(
            model=model,
            fields=fields,
            tags=["DailyLearned"],
            direction_scope=resolved_dir,
        )
        deck.add_note(note)

    pkg = genanki.Package(deck)
    pkg.media_files = media_files

    with tempfile.NamedTemporaryFile(suffix=".apkg", delete=False) as tmp:
        out_path = tmp.name

    try:
        pkg.write_to_file(out_path)
        with open(out_path, "rb") as f:
            return f.read()
    finally:
        if os.path.exists(out_path):
            os.remove(out_path)

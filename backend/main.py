import base64
import io
import json
import os
import re
import time
from typing import Any, Dict, List, Optional

import httpx
from fastapi import FastAPI, File, HTTPException, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from PIL import Image
from pydantic import BaseModel

from apkg_exporter import CardDirection, DAILY_DECK_NAME, build_apkg
from cedict import cedict
from geo_game import (
    advance_game_round,
    create_game_session,
    get_game_session,
    join_game_session,
    kick_game_player,
    leave_game_session,
    list_active_game_sessions,
    restart_game_session,
    room_hub,
    start_game_session,
    submit_game_guess,
)
from grammar_db import get_grammar_point, get_grammar_summary, query_grammar_points
from learn import (
    build_learn_apkg,
    get_learn_chengyu,
    get_learn_cities,
    get_learn_history,
    get_learn_holidays,
    get_learn_menus,
    get_learn_provinces,
    get_learn_subway,
)
from services import (
    MEDIA_DIR,
    adjust_grammar_point_with_ai,
    adjust_vocab_card_with_ai,
    autofill_card,
    close_shared_ai_client,
    conversation_correct,
    conversation_turn,
    conversation_turn_stream,
    discover_mindmap_topic,
    ensure_card_media_on_disk,
    evaluate_practice_answer,
    fetch_candidate_images_with_urls,
    format_sentence_variants,
    generate_grammar_draft_with_ai,
    generate_practice_examples,
    generate_practice_prompt,
    generate_tts_mp3,
    get_shared_ai_client,
    organize_mindmap_graph,
    practice_followup_chat,
    review_and_fix_cards,
    segment_chinese_with_glosses,
    short_hash,
    synthesize_mindmap_node,
    warmup_chinese_nlp,
)

app = FastAPI(title="Kuai Vocab — Anki Chinese Deck Builder")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


CACHE_MAX_AGE_SECONDS = 3 * 60 * 60  # 3 hours
_last_cache_sweep = 0.0


def sweep_media_cache(force: bool = False) -> None:
    """Keep ephemeral hosting disk usage bounded by removing stale cached media."""
    global _last_cache_sweep
    now = time.time()
    if not force and (now - _last_cache_sweep) < 900:
        return
    _last_cache_sweep = now
    try:
        for name in os.listdir(MEDIA_DIR):
            path = os.path.join(MEDIA_DIR, name)
            if os.path.isfile(path) and (now - os.path.getmtime(path)) > CACHE_MAX_AGE_SECONDS:
                try:
                    os.remove(path)
                except OSError:
                    pass
    except OSError:
        pass


@app.on_event("startup")
def startup_load_dictionary():
    sweep_media_cache(force=True)
    warmup_chinese_nlp()


@app.on_event("shutdown")
async def shutdown_http_clients():
    await close_shared_ai_client()


class AutofillRequest(BaseModel):
    word: str
    example_sentence: Optional[str] = ""


class RegenerateAudioRequest(BaseModel):
    text: str
    kind: str = "word"  # "word" | "sentence"


class RecomputeSentenceRequest(BaseModel):
    sentence_simplified: str
    word_simplified: str
    word_traditional: str = ""


class SearchImagesRequest(BaseModel):
    query: str
    limit: int = 6


class ExportRequest(BaseModel):
    deck_name: str = DAILY_DECK_NAME
    direction: CardDirection = "en-to-zh"
    cards: List[Dict[str, Any]]


class AiReviewRequest(BaseModel):
    provider: str = "deepseek"
    api_key: str
    model: str = ""
    base_url: str = ""
    cards: List[Dict[str, Any]]


class AiAdjustCardRequest(BaseModel):
    provider: str = "deepseek"
    api_key: str
    model: str = ""
    base_url: str = ""
    instruction: str
    card: Dict[str, Any]


class AiAdjustGrammarRequest(BaseModel):
    provider: str = "deepseek"
    api_key: str
    model: str = ""
    base_url: str = ""
    instruction: str
    point: Dict[str, Any]
    custom_points: List[Dict[str, Any]] = []


class PracticePromptRequest(BaseModel):
    provider: str = "deepseek"
    api_key: str
    model: str = ""
    base_url: str = ""
    point: Dict[str, Any]
    previous_intentions: List[str] = []
    custom_instruction: str = ""
    current_prompt: Optional[Dict[str, Any]] = None


class PracticeEvaluateRequest(BaseModel):
    provider: str = "deepseek"
    api_key: str
    model: str = ""
    base_url: str = ""
    point: Dict[str, Any]
    intention: str = ""
    english_cues: List[str] = []
    sentences: List[Dict[str, Any]] = []
    user_answer: str


class PracticeFollowupRequest(BaseModel):
    provider: str = "deepseek"
    api_key: str
    model: str = ""
    base_url: str = ""
    point: Dict[str, Any]
    intention: str = ""
    user_answer: str = ""
    evaluation: Dict[str, Any] = {}
    history: List[Dict[str, str]] = []
    question: str
    custom_points: List[Dict[str, Any]] = []


class PracticeExamplesRequest(BaseModel):
    provider: str = "deepseek"
    api_key: str
    model: str = ""
    base_url: str = ""
    point: Dict[str, Any]
    count: int = 3


class GrammarDraftRequest(BaseModel):
    provider: str = "deepseek"
    api_key: str
    model: str = ""
    base_url: str = ""
    prompt: str
    custom_points: List[Dict[str, Any]] = []


class MindmapDiscoverRequest(BaseModel):
    provider: str = "deepseek"
    api_key: str
    model: str = ""
    base_url: str = ""
    message: str = ""
    history: List[Dict[str, str]] = []
    existing_nodes: List[Dict[str, Any]] = []
    matched_cards_so_far: List[Dict[str, Any]] = []
    custom_points: List[Dict[str, Any]] = []
    force_search: bool = False


class MindmapSynthesizeRequest(BaseModel):
    provider: str = "deepseek"
    api_key: str
    model: str = ""
    base_url: str = ""
    title: str
    intent: str = ""
    linked_ids: List[int] = []
    conversation_notes: str = ""
    custom_points: List[Dict[str, Any]] = []


class MindmapOrganizeRequest(BaseModel):
    provider: str = "deepseek"
    api_key: str
    model: str = ""
    base_url: str = ""
    nodes: List[Dict[str, Any]] = []


class ConversationTurnRequest(BaseModel):
    provider: str = "deepseek"
    api_key: str
    model: str = ""
    base_url: str = ""
    message: str
    history: List[Dict[str, str]] = []
    flashcard_mode: bool = False
    existing_nodes: List[Dict[str, Any]] = []
    custom_points: List[Dict[str, Any]] = []
    partner_personality: str = ""
    custom_system_prompt: str = ""


class ConversationCorrectRequest(BaseModel):
    provider: str = "deepseek"
    api_key: str
    model: str = ""
    base_url: str = ""
    user_zh: str
    user_en: str = ""
    history: List[Dict[str, str]] = []


class GameCreateRequest(BaseModel):
    host_name: str = "Player 1"
    rounds: int = 10
    categories: List[str] = ["provinces", "cities", "history", "culture"]
    category_weights: Dict[str, int] = {}
    timer_seconds: int = 0
    vocab_max_hsk: int = 4
    provider: str = "deepseek"
    api_key: str = ""
    model: str = ""
    base_url: str = ""


class GameJoinRequest(BaseModel):
    player_name: str = "Player"


class GamePlayerActionRequest(BaseModel):
    player_id: str


class GameGuessRequest(BaseModel):
    player_id: str
    lat: Optional[float] = None
    lng: Optional[float] = None
    choice_index: Optional[int] = None
    text_answer: Optional[str] = None
    line_id: Optional[str] = None
    estimate_value: Optional[float] = None
    order: Optional[List[str]] = None
    wager: Optional[int] = None


class GameRestartRequest(BaseModel):
    player_id: str
    rounds: Optional[int] = None
    categories: Optional[List[str]] = None
    timer_seconds: Optional[int] = None
    vocab_max_hsk: Optional[int] = None


class GameChatRequest(BaseModel):
    player_id: str
    text: str
    target_ids: List[str] = []


class GameEmoteRequest(BaseModel):
    player_id: str
    emote_id: str
    target_ids: List[str] = []


@app.get("/api/health")
def health():
    return {"status": "ok", "deck": DAILY_DECK_NAME}


@app.get("/api/config")
def api_public_config():
    raw_url = (os.environ.get("SUPABASE_URL") or "").strip().rstrip("/")
    for suffix in ("/rest/v1", "/auth/v1"):
        if raw_url.endswith(suffix):
            raw_url = raw_url[: -len(suffix)]
    anon_key = (os.environ.get("SUPABASE_ANON_KEY") or "").strip()
    return {
        "supabase_url": raw_url,
        "supabase_anon_key": anon_key,
    }


@app.get("/api/grammar/summary")
def api_grammar_summary():
    try:
        return get_grammar_summary()
    except FileNotFoundError as e:
        raise HTTPException(status_code=503, detail=str(e))


@app.get("/api/grammar/points")
def api_grammar_points(
    level: Optional[str] = None,
    cluster: Optional[str] = None,
    importance: Optional[int] = None,
    q: Optional[str] = None,
):
    try:
        items = query_grammar_points(
            level=level, cluster=cluster, importance=importance, q=q
        )
        return {"items": items, "total": len(items)}
    except FileNotFoundError as e:
        raise HTTPException(status_code=503, detail=str(e))


@app.get("/api/grammar/points/{point_id}")
def api_grammar_point_detail(point_id: int):
    try:
        item = get_grammar_point(point_id)
        if not item:
            raise HTTPException(status_code=404, detail="Grammar point not found.")
        return item
    except FileNotFoundError as e:
        raise HTTPException(status_code=503, detail=str(e))


@app.post("/api/autofill")
async def api_autofill(req: AutofillRequest):
    sweep_media_cache()
    try:
        card = await autofill_card(req.word, req.example_sentence or "")
        return card
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Autofill failed: {e}")


@app.post("/api/regenerate-audio")
async def api_regenerate_audio(req: RegenerateAudioRequest):
    prefix = "kv_w" if req.kind == "word" else "kv_s"
    filename = await generate_tts_mp3(get_shared_ai_client(), req.text, prefix=prefix)
    if not filename:
        raise HTTPException(status_code=500, detail="Could not generate audio.")
    return {
        "filename": filename,
        "field": f"[sound:{filename}]",
    }


@app.post("/api/audio/speak")
async def api_audio_speak(req: RegenerateAudioRequest):
    """Single-request direct MP3 endpoint (eliminates the extra JSON -> GET round-trip)."""
    prefix = "kv_w" if req.kind == "word" else "kv_s"
    filename = await generate_tts_mp3(get_shared_ai_client(), req.text, prefix=prefix)
    if not filename:
        raise HTTPException(status_code=500, detail="Could not generate audio.")
    full_path = os.path.join(MEDIA_DIR, filename)
    if not os.path.isfile(full_path):
        raise HTTPException(status_code=404, detail="Audio file not found.")
    return FileResponse(
        full_path,
        media_type="audio/mpeg",
        headers={"Cache-Control": "public, max-age=604800"},
    )


@app.post("/api/recompute-sentence")
def api_recompute_sentence(req: RecomputeSentenceRequest):
    return format_sentence_variants(
        req.sentence_simplified,
        req.word_simplified,
        req.word_traditional,
    )


@app.post("/api/search-images")
async def api_search_images(req: SearchImagesRequest):
    async with httpx.AsyncClient() as client:
        images, image_urls = await fetch_candidate_images_with_urls(
            client, req.query, limit=max(1, min(req.limit, 8))
        )
    return {"images": images, "imageUrls": image_urls}


@app.post("/api/upload-image")
async def api_upload_image(file: UploadFile = File(...)):
    raw = await file.read()
    if len(raw) > 10 * 1024 * 1024:
        raise HTTPException(status_code=400, detail="Image too large (max 10 MB).")
    try:
        img = Image.open(io.BytesIO(raw))
        if img.mode in ("RGBA", "P", "LA"):
            bg = Image.new("RGB", img.size, (255, 255, 255))
            if img.mode == "P":
                img = img.convert("RGBA")
            bg.paste(img, mask=img.split()[-1] if img.mode in ("RGBA", "LA") else None)
            img = bg
        elif img.mode != "RGB":
            img = img.convert("RGB")
        img.thumbnail((440, 440), Image.Resampling.LANCZOS)
        filename = f"kv_up_{short_hash(str(len(raw)) + (file.filename or '') + repr(raw[:64]))}.jpg"
        out_path = os.path.join(MEDIA_DIR, filename)
        img.save(out_path, format="JPEG", quality=85, optimize=True)
        with open(out_path, "rb") as f:
            data_url = "data:image/jpeg;base64," + base64.b64encode(f.read()).decode("ascii")
        return {
            "filename": filename,
            "field": f'<img src="{filename}">',
            "dataUrl": data_url,
        }
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Invalid image file: {e}")


@app.get("/api/media/{filename}")
def api_get_media(filename: str):
    if not re.match(r"^[A-Za-z0-9._-]+$", filename):
        raise HTTPException(status_code=400, detail="Invalid filename.")
    path = os.path.join(MEDIA_DIR, filename)
    if not os.path.isfile(path):
        raise HTTPException(status_code=404, detail="Media file not found.")
    media_type = "audio/mpeg" if filename.endswith(".mp3") else "image/jpeg"
    return FileResponse(path, media_type=media_type)


@app.post("/api/ai-review")
async def api_ai_review(req: AiReviewRequest):
    if not req.cards:
        raise HTTPException(status_code=400, detail="Add at least one ready card before reviewing.")
    try:
        results = await review_and_fix_cards(
            req.cards,
            provider=req.provider,
            api_key=req.api_key,
            model=req.model,
            base_url=req.base_url,
        )
        return {"results": results}
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except RuntimeError as e:
        raise HTTPException(status_code=502, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"AI review failed: {e}")


@app.post("/api/ai-adjust-card")
async def api_ai_adjust_card(req: AiAdjustCardRequest):
    try:
        return await adjust_vocab_card_with_ai(
            req.card,
            instruction=req.instruction,
            provider=req.provider,
            api_key=req.api_key,
            model=req.model,
            base_url=req.base_url,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except RuntimeError as e:
        raise HTTPException(status_code=502, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"AI adjust failed: {e}")


@app.post("/api/ai-adjust-grammar")
async def api_ai_adjust_grammar(req: AiAdjustGrammarRequest):
    try:
        all_existing = list(req.custom_points or []) + query_grammar_points()
        return await adjust_grammar_point_with_ai(
            req.point,
            instruction=req.instruction,
            provider=req.provider,
            api_key=req.api_key,
            model=req.model,
            base_url=req.base_url,
            all_existing_points=all_existing,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except RuntimeError as e:
        raise HTTPException(status_code=502, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"AI adjust failed: {e}")


@app.post("/api/practice/generate-prompt")
async def api_practice_generate_prompt(req: PracticePromptRequest):
    try:
        return await generate_practice_prompt(
            req.point,
            provider=req.provider,
            api_key=req.api_key,
            model=req.model,
            base_url=req.base_url,
            previous_intentions=req.previous_intentions,
            custom_instruction=req.custom_instruction,
            current_prompt=req.current_prompt,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except RuntimeError as e:
        raise HTTPException(status_code=502, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Could not generate practice prompt: {e}")


@app.post("/api/practice/evaluate")
async def api_practice_evaluate(req: PracticeEvaluateRequest):
    try:
        return await evaluate_practice_answer(
            req.point,
            intention=req.intention,
            english_cues=req.english_cues,
            sentences=req.sentences,
            user_answer=req.user_answer,
            provider=req.provider,
            api_key=req.api_key,
            model=req.model,
            base_url=req.base_url,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except RuntimeError as e:
        raise HTTPException(status_code=502, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Could not evaluate answer: {e}")


@app.post("/api/practice/followup")
async def api_practice_followup(req: PracticeFollowupRequest):
    try:
        all_existing = list(req.custom_points or []) + query_grammar_points()
        return await practice_followup_chat(
            req.point,
            intention=req.intention,
            user_answer=req.user_answer,
            evaluation=req.evaluation,
            history=req.history,
            question=req.question,
            provider=req.provider,
            api_key=req.api_key,
            model=req.model,
            base_url=req.base_url,
            all_existing_points=all_existing,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except RuntimeError as e:
        raise HTTPException(status_code=502, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Follow-up failed: {e}")


@app.post("/api/practice/examples")
async def api_practice_examples(req: PracticeExamplesRequest):
    try:
        return await generate_practice_examples(
            req.point,
            count=req.count,
            provider=req.provider,
            api_key=req.api_key,
            model=req.model,
            base_url=req.base_url,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except RuntimeError as e:
        raise HTTPException(status_code=502, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Could not generate examples: {e}")


@app.post("/api/grammar/generate-draft")
async def api_grammar_generate_draft(req: GrammarDraftRequest):
    try:
        db_points = query_grammar_points()
        all_existing = list(req.custom_points or []) + db_points
        return await generate_grammar_draft_with_ai(
            req.prompt,
            provider=req.provider,
            api_key=req.api_key,
            model=req.model,
            base_url=req.base_url,
            existing_points=all_existing,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except RuntimeError as e:
        raise HTTPException(status_code=502, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Could not generate grammar draft: {e}")


@app.post("/api/mindmap/discover")
async def api_mindmap_discover(req: MindmapDiscoverRequest):
    try:
        all_points = list(req.custom_points or []) + query_grammar_points()
        return await discover_mindmap_topic(
            message=req.message,
            history=req.history,
            existing_nodes=req.existing_nodes,
            all_points=all_points,
            provider=req.provider,
            api_key=req.api_key,
            model=req.model,
            base_url=req.base_url,
            matched_cards_so_far=req.matched_cards_so_far,
            force_search=req.force_search,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except RuntimeError as e:
        raise HTTPException(status_code=502, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Mindmap discovery failed: {e}")


@app.post("/api/mindmap/synthesize")
async def api_mindmap_synthesize(req: MindmapSynthesizeRequest):
    try:
        all_points = list(req.custom_points or []) + query_grammar_points()
        by_id = {int(p["id"]): p for p in all_points}
        linked = [by_id[i] for i in req.linked_ids if i in by_id]
        return await synthesize_mindmap_node(
            title=req.title,
            intent=req.intent,
            linked_cards=linked,
            conversation_notes=req.conversation_notes,
            provider=req.provider,
            api_key=req.api_key,
            model=req.model,
            base_url=req.base_url,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except RuntimeError as e:
        raise HTTPException(status_code=502, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Mindmap synthesis failed: {e}")


@app.post("/api/mindmap/organize")
async def api_mindmap_organize(req: MindmapOrganizeRequest):
    try:
        return await organize_mindmap_graph(
            nodes=req.nodes,
            provider=req.provider,
            api_key=req.api_key,
            model=req.model,
            base_url=req.base_url,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except RuntimeError as e:
        raise HTTPException(status_code=502, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Mindmap organize failed: {e}")


class GlossChineseRequest(BaseModel):
    text: str


class LearnExportRequest(BaseModel):
    category: str
    item_ids: Optional[List[str]] = None


@app.get("/api/learn/provinces")
def api_learn_provinces():
    return {"items": get_learn_provinces()}


@app.get("/api/learn/cities")
def api_learn_cities():
    return {"items": get_learn_cities()}


@app.get("/api/learn/history")
def api_learn_history():
    return {"items": get_learn_history()}


@app.get("/api/learn/chengyu")
def api_learn_chengyu():
    return {"items": get_learn_chengyu()}


@app.get("/api/learn/holidays")
def api_learn_holidays():
    return {"items": get_learn_holidays()}


@app.get("/api/learn/menus")
def api_learn_menus():
    return {"items": get_learn_menus()}


@app.get("/api/learn/subway")
def api_learn_subway():
    return {"items": get_learn_subway()}


@app.post("/api/learn/export")
def api_learn_export(req: LearnExportRequest):
    cat = (req.category or "").strip().lower()
    if cat not in ("provinces", "cities", "history", "chengyu", "holidays", "menus", "subway"):
        raise HTTPException(status_code=400, detail="Invalid learn category.")
    try:
        apkg_bytes = build_learn_apkg(cat, item_ids=req.item_ids)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Learn export failed: {e}")
    return Response(
        content=apkg_bytes,
        media_type="application/octet-stream",
        headers={
            "Content-Disposition": f'attachment; filename="kuai_learn_{cat}.apkg"',
            "Cache-Control": "no-store",
        },
    )


@app.post("/api/chinese/gloss")
def api_chinese_gloss(req: GlossChineseRequest):
    return {"tokens": segment_chinese_with_glosses((req.text or "")[:1000])}


@app.post("/api/conversation/turn/stream")
async def api_conversation_turn_stream(req: ConversationTurnRequest):
    all_points = list(req.custom_points or []) + query_grammar_points()

    async def event_generator():
        try:
            async for ev in conversation_turn_stream(
                message=req.message,
                history=req.history,
                flashcard_mode=req.flashcard_mode,
                existing_nodes=req.existing_nodes,
                all_points=all_points,
                provider=req.provider,
                api_key=req.api_key,
                model=req.model,
                base_url=req.base_url,
                partner_personality=req.partner_personality,
                custom_system_prompt=req.custom_system_prompt,
            ):
                yield f"data: {json.dumps(ev, ensure_ascii=False)}\n\n"
        except ValueError as e:
            yield f"data: {json.dumps({'event': 'error', 'detail': str(e)}, ensure_ascii=False)}\n\n"
        except RuntimeError as e:
            yield f"data: {json.dumps({'event': 'error', 'detail': str(e)}, ensure_ascii=False)}\n\n"
        except Exception as e:
            yield f"data: {json.dumps({'event': 'error', 'detail': f'Conversation failed: {e}'}, ensure_ascii=False)}\n\n"

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@app.post("/api/conversation/turn")
async def api_conversation_turn(req: ConversationTurnRequest):
    try:
        all_points = list(req.custom_points or []) + query_grammar_points()
        return await conversation_turn(
            message=req.message,
            history=req.history,
            flashcard_mode=req.flashcard_mode,
            existing_nodes=req.existing_nodes,
            all_points=all_points,
            provider=req.provider,
            api_key=req.api_key,
            model=req.model,
            base_url=req.base_url,
            partner_personality=req.partner_personality,
            custom_system_prompt=req.custom_system_prompt,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except RuntimeError as e:
        raise HTTPException(status_code=502, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Conversation failed: {e}")


@app.post("/api/conversation/correct")
async def api_conversation_correct(req: ConversationCorrectRequest):
    try:
        return await conversation_correct(
            user_zh=req.user_zh,
            user_en=req.user_en,
            history=req.history,
            provider=req.provider,
            api_key=req.api_key,
            model=req.model,
            base_url=req.base_url,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except RuntimeError as e:
        raise HTTPException(status_code=502, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Correction failed: {e}")


@app.post("/api/game/sessions")
def api_game_create(req: GameCreateRequest):
    try:
        return create_game_session(
            host_name=req.host_name,
            rounds=req.rounds,
            categories=req.categories,
            timer_seconds=req.timer_seconds,
            vocab_max_hsk=req.vocab_max_hsk,
            category_weights=req.category_weights,
            ai_config={
                "provider": req.provider,
                "api_key": req.api_key,
                "model": req.model,
                "base_url": req.base_url,
            },
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


class GameKickRequest(BaseModel):
    player_id: str
    target_player_id: str


@app.get("/api/game/sessions")
def api_game_list():
    return {"sessions": list_active_game_sessions()}


@app.post("/api/game/sessions/{code}/join")
def api_game_join(code: str, req: GameJoinRequest):
    try:
        return join_game_session(code=code, player_name=req.player_name)
    except ValueError as e:
        raise HTTPException(status_code=404, detail=str(e))


@app.get("/api/game/sessions/{code}")
def api_game_get(code: str, player_id: Optional[str] = None):
    try:
        return get_game_session(code=code, viewer_id=player_id)
    except ValueError as e:
        raise HTTPException(status_code=404, detail=str(e))


@app.post("/api/game/sessions/{code}/start")
def api_game_start(code: str, req: GamePlayerActionRequest):
    try:
        return start_game_session(code=code, player_id=req.player_id)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.post("/api/game/sessions/{code}/guess")
async def api_game_guess(code: str, req: GameGuessRequest):
    try:
        return await submit_game_guess(
            code=code,
            player_id=req.player_id,
            lat=req.lat,
            lng=req.lng,
            choice_index=req.choice_index,
            text_answer=req.text_answer,
            line_id=req.line_id,
            estimate_value=req.estimate_value,
            order=req.order,
            wager=req.wager,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.post("/api/game/sessions/{code}/next")
def api_game_next(code: str, req: GamePlayerActionRequest):
    try:
        return advance_game_round(code=code, player_id=req.player_id)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.post("/api/game/sessions/{code}/restart")
def api_game_restart(code: str, req: GameRestartRequest):
    try:
        return restart_game_session(
            code=code,
            player_id=req.player_id,
            rounds=req.rounds,
            categories=req.categories,
            timer_seconds=req.timer_seconds,
            vocab_max_hsk=req.vocab_max_hsk,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.post("/api/game/sessions/{code}/chat")
async def api_game_chat(code: str, req: GameChatRequest):
    try:
        return await room_hub.post_chat(
            code=code,
            player_id=req.player_id,
            text=req.text,
            target_ids=req.target_ids,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.post("/api/game/sessions/{code}/emote")
async def api_game_emote(code: str, req: GameEmoteRequest):
    try:
        return await room_hub.post_emote(
            code=code,
            player_id=req.player_id,
            emote_id=req.emote_id,
            target_ids=req.target_ids,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.post("/api/game/sessions/{code}/leave")
def api_game_leave(code: str, req: GamePlayerActionRequest):
    return leave_game_session(code=code, player_id=req.player_id)


@app.post("/api/game/sessions/{code}/kick")
def api_game_kick(code: str, req: GameKickRequest):
    try:
        return kick_game_player(
            code=code,
            host_id=req.player_id,
            target_player_id=req.target_player_id,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.post("/api/game/sessions/{code}/earthquake")
async def api_game_earthquake(code: str, req: GamePlayerActionRequest):
    try:
        return await room_hub.trigger_earthquake(
            code=code,
            player_id=req.player_id,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.websocket("/ws/game/{code}/{player_id}")
async def ws_game_room(websocket: WebSocket, code: str, player_id: str):
    await room_hub.connect(code, player_id, websocket)
    try:
        while True:
            data = await websocket.receive_json()
            if isinstance(data, dict):
                await room_hub.handle_message(code, player_id, data)
    except WebSocketDisconnect:
        await room_hub.disconnect(code, player_id)
    except Exception:
        await room_hub.disconnect(code, player_id)


@app.post("/api/export")
async def api_export(req: ExportRequest):
    if not req.cards:
        raise HTTPException(status_code=400, detail="Add at least one card before exporting.")
    restored_cards = await ensure_card_media_on_disk(req.cards)
    apkg_bytes = build_apkg(
        restored_cards,
        MEDIA_DIR,
        deck_name=req.deck_name or DAILY_DECK_NAME,
        direction=req.direction,
    )
    safe_deck = re.sub(r"[^A-Za-z0-9_-]+", "_", req.deck_name or DAILY_DECK_NAME).strip("_")
    filename = f"{safe_deck}.apkg"
    return Response(
        content=apkg_bytes,
        media_type="application/octet-stream",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
        },
    )


FRONTEND_DIST = os.path.abspath(
    os.path.join(os.path.dirname(__file__), "..", "frontend", "dist")
)
if os.path.isdir(FRONTEND_DIST):
    assets_dir = os.path.join(FRONTEND_DIST, "assets")
    if os.path.isdir(assets_dir):
        app.mount("/assets", StaticFiles(directory=assets_dir), name="assets")

    @app.get("/{full_path:path}")
    def serve_spa(full_path: str):
        candidate = os.path.join(FRONTEND_DIST, full_path)
        if full_path and os.path.isfile(candidate):
            return FileResponse(candidate)
        return FileResponse(os.path.join(FRONTEND_DIST, "index.html"))

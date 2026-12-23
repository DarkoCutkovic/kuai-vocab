#!/usr/bin/env python3
"""
Curate and verify embeddable YouTube 4K walking-tour videos for Chinese cities
used in the China Geo Game's Street Video mode.

Usage:
    python3 backend/scripts/fetch_geo_youtube.py

Outputs:
    backend/data/geo_youtube_videos.json
"""

import concurrent.futures
import json
import os
import subprocess
import sys
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any, Dict, List, Optional

ROOT = Path(__file__).resolve().parent.parent
OUTPUT_PATH = ROOT / "data" / "geo_youtube_videos.json"

# Target cities (matching CITIES & major municipalities in geo_game.py)
TARGET_LOCATIONS: List[Dict[str, Any]] = [
    {"id": "yv_bj", "zh": "北京", "pinyin": "Běijīng", "en": "Beijing", "province": "Beijing", "lat": 39.9042, "lng": 116.4074, "fact": "China's capital, home to the Forbidden City, hutongs, and Tiananmen Square."},
    {"id": "yv_sh", "zh": "上海", "pinyin": "Shànghǎi", "en": "Shanghai", "province": "Shanghai", "lat": 31.2304, "lng": 121.4737, "fact": "Global financial hub at the mouth of the Yangtze River, famous for the Bund and Pudong skyline."},
    {"id": "yv_cq", "zh": "重庆", "pinyin": "Chóngqìng", "en": "Chongqing", "province": "Chongqing", "lat": 29.5630, "lng": 106.5516, "fact": "Mountainous 8D cyberpunk metropolis famous for spicy hotpot and steep monorails."},
    {"id": "yv_cd", "zh": "成都", "pinyin": "Chéngdū", "en": "Chengdu", "province": "Sichuan", "lat": 30.5728, "lng": 104.0668, "fact": "Laid-back tea-house capital of Sichuan and home to the Giant Panda Base."},
    {"id": "yv_xa", "zh": "西安", "pinyin": "Xī'ān", "en": "Xi'an", "province": "Shaanxi", "lat": 34.3416, "lng": 108.9398, "fact": "Ancient Tang Dynasty capital with the City Wall and Terracotta Warriors."},
    {"id": "yv_hz", "zh": "杭州", "pinyin": "Hángzhōu", "en": "Hangzhou", "province": "Zhejiang", "lat": 30.2741, "lng": 120.1551, "fact": "Scenic West Lake city and major Chinese tech hub."},
    {"id": "yv_nj", "zh": "南京", "pinyin": "Nánjīng", "en": "Nanjing", "province": "Jiangsu", "lat": 32.0603, "lng": 118.7969, "fact": "Historic capital of six dynasties along the Yangtze River."},
    {"id": "yv_wh", "zh": "武汉", "pinyin": "Wǔhàn", "en": "Wuhan", "province": "Hubei", "lat": 30.5928, "lng": 114.3055, "fact": "Central China crossroads famous for Yellow Crane Tower and hot dry noodles."},
    {"id": "yv_gz", "zh": "广州", "pinyin": "Guǎngzhōu", "en": "Guangzhou", "province": "Guangdong", "lat": 23.1291, "lng": 113.2644, "fact": "Canton Tower skyline and historic heart of Cantonese food."},
    {"id": "yv_sz", "zh": "深圳", "pinyin": "Shēnzhèn", "en": "Shenzhen", "province": "Guangdong", "lat": 22.5431, "lng": 114.0579, "fact": "China's Silicon Valley right across the border from Hong Kong."},
    {"id": "yv_su", "zh": "苏州", "pinyin": "Sūzhōu", "en": "Suzhou", "province": "Jiangsu", "lat": 31.2989, "lng": 120.5853, "fact": "Venice of the East, renowned for canals, silk, and classical gardens."},
    {"id": "yv_qd", "zh": "青岛", "pinyin": "Qīngdǎo", "en": "Qingdao", "province": "Shandong", "lat": 36.0671, "lng": 120.3826, "fact": "Coastal city famous for Tsingtao Beer and red-roofed European-style architecture."},
    {"id": "yv_dl", "zh": "大连", "pinyin": "Dàlián", "en": "Dalian", "province": "Liaoning", "lat": 38.9140, "lng": 121.6147, "fact": "Peninsula port city on the Yellow Sea known for seafood and historic trams."},
    {"id": "yv_hrb", "zh": "哈尔滨", "pinyin": "Hā'ěrbīn", "en": "Harbin", "province": "Heilongjiang", "lat": 45.8038, "lng": 126.5349, "fact": "Ice City famous for its winter snow sculptures and Russian-style architecture."},
    {"id": "yv_sy", "zh": "沈阳", "pinyin": "Shěnyáng", "en": "Shenyang", "province": "Liaoning", "lat": 41.8057, "lng": 123.4315, "fact": "Early Qing Dynasty capital and Northeast China's largest city."},
    {"id": "yv_km", "zh": "昆明", "pinyin": "Kūnmíng", "en": "Kunming", "province": "Yunnan", "lat": 25.0389, "lng": 102.7183, "fact": "The Spring City, blessed with mild weather year-round."},
    {"id": "yv_xm", "zh": "厦门", "pinyin": "Xiàmén", "en": "Xiamen", "province": "Fujian", "lat": 24.4798, "lng": 118.0894, "fact": "Breezy coastal city famous for car-free Gulangyu Island."},
    {"id": "yv_cs", "zh": "长沙", "pinyin": "Chángshā", "en": "Changsha", "province": "Hunan", "lat": 28.2282, "lng": 112.9388, "fact": "Lively Xiang River city famous for neon night streets and fiery Hunan cuisine."},
    {"id": "yv_tj", "zh": "天津", "pinyin": "Tiānjīn", "en": "Tianjin", "province": "Tianjin", "lat": 39.0842, "lng": 117.2009, "fact": "Major northern port municipality with European concessions and the Tianjin Eye."},
    {"id": "yv_gl", "zh": "桂林", "pinyin": "Guìlín", "en": "Guilin", "province": "Guangxi", "lat": 25.2736, "lng": 110.2900, "fact": "Iconic limestone karst peaks featured on the 20 RMB banknote."},
    {"id": "yv_lj", "zh": "丽江", "pinyin": "Lìjiāng", "en": "Lijiang", "province": "Yunnan", "lat": 26.8721, "lng": 100.2299, "fact": "UNESCO cobblestone Old Town under Jade Dragon Snow Mountain."},
    {"id": "yv_dali", "zh": "大理", "pinyin": "Dàlǐ", "en": "Dali", "province": "Yunnan", "lat": 25.6065, "lng": 100.2676, "fact": "Artistic lakeside town tucked between Erhai Lake and Cangshan peaks."},
    {"id": "yv_lz", "zh": "兰州", "pinyin": "Lánzhōu", "en": "Lanzhou", "province": "Gansu", "lat": 36.0611, "lng": 103.8343, "fact": "Yellow River valley city world-famous for hand-pulled beef noodles."},
    {"id": "yv_ur", "zh": "乌鲁木齐", "pinyin": "Wūlǔmùqí", "en": "Urumqi", "province": "Xinjiang", "lat": 43.8256, "lng": 87.6168, "fact": "Major city farthest from any ocean on Earth, beneath the Tianshan range."},
    {"id": "yv_ls", "zh": "拉萨", "pinyin": "Lāsà", "en": "Lhasa", "province": "Tibet", "lat": 29.6500, "lng": 91.1000, "fact": "High-altitude City of Sunlight at 3,650 m, home to the Potala Palace."},
    {"id": "yv_sanya", "zh": "三亚", "pinyin": "Sānyà", "en": "Sanya", "province": "Hainan", "lat": 18.2528, "lng": 109.5119, "fact": "Southernmost tropical beach resort city in China."},
    {"id": "yv_hk", "zh": "香港", "pinyin": "Xiānggǎng", "en": "Hong Kong", "province": "Hong Kong", "lat": 22.3193, "lng": 114.1694, "fact": "Iconic Victoria Harbour skyline, double-decker trams, and dim sum capital."},
    {"id": "yv_mo", "zh": "澳门", "pinyin": "Àomén", "en": "Macau", "province": "Macau", "lat": 22.1987, "lng": 113.5439, "fact": "Blend of Cantonese and Portuguese heritage across the Pearl River estuary."},
    {"id": "yv_tw", "zh": "台北", "pinyin": "Táiběi", "en": "Taipei", "province": "Taiwan", "lat": 25.0330, "lng": 121.5654, "fact": "Bustling night markets, Taipei 101, and scooters weaving through tree-lined boulevards."},
    {"id": "yv_ks", "zh": "喀什", "pinyin": "Kāshí", "en": "Kashgar", "province": "Xinjiang", "lat": 39.4677, "lng": 75.9938, "fact": "Historic westernmost Silk Road bazaar city near the Pamir Mountains."},
    {"id": "yv_zjj", "zh": "张家界", "pinyin": "Zhāngjiājiè", "en": "Zhangjiajie", "province": "Hunan", "lat": 29.1171, "lng": 110.4792, "fact": "Towering quartz-sandstone pillars that inspired Avatar's floating peaks."},
    {"id": "yv_zz", "zh": "郑州", "pinyin": "Zhèngzhōu", "en": "Zhengzhou", "province": "Henan", "lat": 34.7466, "lng": 113.6254, "fact": "Major railway hub in the Central Plains near the Yellow River."},
    {"id": "yv_jn", "zh": "济南", "pinyin": "Jǐnán", "en": "Jinan", "province": "Shandong", "lat": 36.6512, "lng": 117.1201, "fact": "City of Springs, dotted with natural artesian pools."},
    {"id": "yv_gy", "zh": "贵阳", "pinyin": "Guìyáng", "en": "Guiyang", "province": "Guizhou", "lat": 26.6470, "lng": 106.6302, "fact": "Cool mountain capital of Guizhou known for karst hills and sour-soup fish."},
    {"id": "yv_nn", "zh": "南宁", "pinyin": "Nánníng", "en": "Nanning", "province": "Guangxi", "lat": 22.8170, "lng": 108.3665, "fact": "Green City of southern China and gateway to ASEAN."},
]


def is_embeddable(video_id: str) -> bool:
    url = f"https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v={urllib.parse.quote(video_id)}&format=json"
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    try:
        with urllib.request.urlopen(req, timeout=8) as resp:
            return resp.status == 200
    except Exception:
        return False


def fetch_for_location(loc: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    query = f"ytsearch5:4K walking tour {loc['en']} China"
    cmd = [
        "yt-dlp",
        "--flat-playlist",
        "--dump-json",
        "--no-warnings",
        query,
    ]
    try:
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=25)
        if proc.returncode != 0:
            return None
        candidates = []
        for line in proc.stdout.strip().splitlines():
            if not line.strip():
                continue
            try:
                info = json.loads(line)
            except json.JSONDecodeError:
                continue
            vid = info.get("id")
            duration = info.get("duration") or 0
            title = info.get("title") or ""
            # Prefer walking tours between 4 min and 90 min (skip Shorts & 10-hour livestreams)
            if not vid or len(vid) != 11:
                continue
            if duration < 240 or duration > 5400:
                continue
            candidates.append((vid, duration, title))

        for vid, duration, title in candidates:
            if is_embeddable(vid):
                # Start ~20% into the video (clamped to 60..240s) to skip intro/title cards
                start_sec = max(60, min(240, int(duration * 0.2)))
                if start_sec + 45 >= duration:
                    start_sec = max(15, int(duration * 0.1))
                entry = dict(loc)
                entry["youtube_id"] = vid
                entry["start_sec"] = start_sec
                entry["duration_sec"] = int(duration)
                entry["source_title"] = title
                print(f"  [OK] {loc['en']:12s} -> {vid} (start {start_sec}s, {int(duration)}s) | {title[:60]}")
                return entry
    except Exception as exc:
        print(f"  [ERR] {loc['en']}: {exc}", file=sys.stderr)
    print(f"  [MISS] {loc['en']}")
    return None


def main() -> None:
    print(f"Curating YouTube walking-tour videos for {len(TARGET_LOCATIONS)} cities...")
    results: List[Dict[str, Any]] = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
        for res in pool.map(fetch_for_location, TARGET_LOCATIONS):
            if res:
                results.append(res)

    OUTPUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    with open(OUTPUT_PATH, "w", encoding="utf-8") as f:
        json.dump(results, f, ensure_ascii=False, indent=2)
    print(f"\nSaved {len(results)}/{len(TARGET_LOCATIONS)} verified videos to {OUTPUT_PATH}")


if __name__ == "__main__":
    main()

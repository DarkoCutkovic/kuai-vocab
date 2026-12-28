import hashlib
import json
import math
import os
import tempfile
import threading
from typing import Any, Dict, List, Optional

import genanki

from geo_game import CITIES, PROVINCES, _PROVINCE_MAP_NAME
from services import segment_chinese_with_glosses

DATA_DIR = os.path.join(os.path.dirname(__file__), "data")
HISTORY_PATH = os.path.join(DATA_DIR, "learn_history.json")
CHENGYU_PATH = os.path.join(DATA_DIR, "learn_chengyu.json")
HOLIDAYS_PATH = os.path.join(DATA_DIR, "learn_holidays.json")
MENUS_PATH = os.path.join(DATA_DIR, "learn_menus.json")
SUBWAY_PATH = os.path.join(DATA_DIR, "learn_subway.json")
BEIJING_SUBWAY_MAP_PATH = os.path.normpath(
    os.path.join(os.path.dirname(__file__), "..", "frontend", "src", "data", "beijingSubway.json")
)
CHINA_MAP_PATH = os.path.normpath(
    os.path.join(os.path.dirname(__file__), "..", "frontend", "src", "data", "chinaMap.json")
)

# Dedicated stable Anki model IDs (never collide with HSK vocab note types)
LEARN_PROVINCE_MODEL_ID = 1393816262001
LEARN_CITY_MODEL_ID = 1393816262002
LEARN_HISTORY_MODEL_ID = 1393816262003
LEARN_CHENGYU_MODEL_ID = 1393816262004
LEARN_HOLIDAY_MODEL_ID = 1393816262005
LEARN_MENU_MODEL_ID = 1393816262006
LEARN_SUBWAY_MODEL_ID = 1393816262007

LEARN_PROVINCE_DECK_ID = 1796500001001
LEARN_CITY_DECK_ID = 1796500001002
LEARN_HISTORY_DECK_ID = 1796500001003
LEARN_CHENGYU_DECK_ID = 1796500001004
LEARN_HOLIDAY_DECK_ID = 1796500001005
LEARN_MENU_DECK_ID = 1796500001006
LEARN_SUBWAY_DECK_ID = 1796500001007

# Complete metadata for all 34 provincial-level administrative divisions in China
_PROVINCE_META: Dict[str, Dict[str, Any]] = {
    "p_bj": {
        "abbr": "京",
        "admin_type": "Municipality",
        "capital_zh": "北京",
        "capital_pinyin": "Běijīng",
        "capital_en": "Beijing",
        "highlights": [
            "China's capital and center of politics, education, and culture for over 700 years.",
            "Home to the Forbidden City, Temple of Heaven, Summer Palace, and Badaling Great Wall.",
            "Famous for Peking duck (北京烤鸭), zhajiangmian noodles, and historic hutong alleys.",
        ],
    },
    "p_sh": {
        "abbr": "沪",
        "admin_type": "Municipality",
        "capital_zh": "上海",
        "capital_pinyin": "Shànghǎi",
        "capital_en": "Shanghai",
        "highlights": [
            "Global financial and shipping hub sitting where the Yangtze River meets the East China Sea.",
            "Iconic skyline contrasting The Bund's historic architecture with Pudong's Lujiazui towers.",
            "Known for xiaolongbao soup dumplings, Yu Garden, and lilong lane-house culture.",
        ],
    },
    "p_tj": {
        "abbr": "津",
        "admin_type": "Municipality",
        "capital_zh": "天津",
        "capital_pinyin": "Tiānjīn",
        "capital_en": "Tianjin",
        "highlights": [
            "Major northern port municipality just 30 minutes from Beijing by high-speed rail.",
            "Renowned for the Hai River skyline, Five Great Avenues, and Tianjin Eye Ferris wheel.",
            "Birthplace of Xiangsheng comedy and famous for Goubuli steamed buns and jianbing.",
        ],
    },
    "p_cq": {
        "abbr": "渝",
        "admin_type": "Municipality",
        "capital_zh": "重庆",
        "capital_pinyin": "Chóngqìng",
        "capital_en": "Chongqing",
        "highlights": [
            "Dramatic 'Mountain City' where the Yangtze and Jialing rivers meet.",
            "World-famous for fiery mala hotpot, Hongya Cave, and Liziba's rail-through-a-building line.",
            "Gateway to Yangtze River cruises and the UNESCO-listed Dazu Rock Carvings.",
        ],
    },
    "p_gd": {
        "abbr": "粤",
        "admin_type": "Province",
        "capital_zh": "广州",
        "capital_pinyin": "Guǎngzhōu",
        "capital_en": "Guangzhou",
        "highlights": [
            "China's most populous province and economic powerhouse along the Pearl River Delta.",
            "Includes Guangzhou, tech hub Shenzhen, and centuries-old Cantonese culture.",
            "Birthplace of dim sum (早茶), Cantonese opera, and Lingnan garden architecture.",
        ],
    },
    "p_js": {
        "abbr": "苏",
        "admin_type": "Province",
        "capital_zh": "南京",
        "capital_pinyin": "Nánjīng",
        "capital_en": "Nanjing",
        "highlights": [
            "Fertile eastern coastal province criss-crossed by the Yangtze River and Grand Canal.",
            "Famed for Suzhou's classical UNESCO gardens, silk, and ancient capital Nanjing.",
            "Known for delicate Huaiyang cuisine, salted duck, and Taihu Lake scenery.",
        ],
    },
    "p_zj": {
        "abbr": "浙",
        "admin_type": "Province",
        "capital_zh": "杭州",
        "capital_pinyin": "Hángzhōu",
        "capital_en": "Hangzhou",
        "highlights": [
            "Prosperous coastal province praised since antiquity as 'Paradise on Earth' alongside Suzhou.",
            "Home to Hangzhou's West Lake, Longjing tea plantations, and Ningbo-Zhoushan mega-port.",
            "Celebrated for water towns like Wuzhen and vibrant private e-commerce innovation.",
        ],
    },
    "p_sd": {
        "abbr": "鲁",
        "admin_type": "Province",
        "capital_zh": "济南",
        "capital_pinyin": "Jǐnán",
        "capital_en": "Jinan",
        "highlights": [
            "Birthplace of Confucius (Qufu) and sacred Mount Tai (泰山).",
            "Boasts a long Yellow Sea coastline including Tsingtao-famous Qingdao and Yantai.",
            "Home to Lu cuisine (鲁菜), one of China's foundational Eight Culinary Traditions.",
        ],
    },
    "p_sc": {
        "abbr": "川",
        "admin_type": "Province",
        "capital_zh": "成都",
        "capital_pinyin": "Chéngdū",
        "capital_en": "Chengdu",
        "highlights": [
            "Southwestern basin surrounded by high peaks, famed as the 'Land of Abundance' (天府之国).",
            "Sanctuary of giant pandas, Jiuzhaigou alpine lakes, and the ancient Dujiangyan system.",
            "Beloved for Sichuan peppercorn mala cuisine, mahjong tea houses, and relaxed pace.",
        ],
    },
    "p_hb": {
        "abbr": "鄂",
        "admin_type": "Province",
        "capital_zh": "武汉",
        "capital_pinyin": "Wǔhàn",
        "capital_en": "Wuhan",
        "highlights": [
            "Central transport crossroads ('Thoroughfare to Nine Provinces') bisected by the Yangtze River.",
            "Home to Wuhan's Yellow Crane Tower, the Three Gorges Dam, and Wudang Mountains.",
            "Famous for Wuhan's morning hot dry noodles (热干面) and springtime cherry blossoms.",
        ],
    },
    "p_hn": {
        "abbr": "湘",
        "admin_type": "Province",
        "capital_zh": "长沙",
        "capital_pinyin": "Chángshā",
        "capital_en": "Changsha",
        "highlights": [
            "Lush southern province named for lying south of Dongting Lake.",
            "Home to Zhangjiajie's towering sandstone pillars and the ancient river town Fenghuang.",
            "Known for bold, spicy Xiang cuisine and Changsha's energetic late-night food scene.",
        ],
    },
    "p_ha": {
        "abbr": "豫",
        "admin_type": "Province",
        "capital_zh": "郑州",
        "capital_pinyin": "Zhèngzhōu",
        "capital_en": "Zhengzhou",
        "highlights": [
            "Heartland of the Central Plains (中原), cradle of multiple early Chinese dynasties.",
            "Home to Luoyang's Longmen Grottoes, Kaifeng's Song heritage, and the Shaolin Temple.",
            "Famed for oracle bone ruins in Anyang and savory Henan hui noodles (烩面).",
        ],
    },
    "p_he": {
        "abbr": "冀",
        "admin_type": "Province",
        "capital_zh": "石家庄",
        "capital_pinyin": "Shíjiāzhuāng",
        "capital_en": "Shijiazhuang",
        "highlights": [
            "Completely surrounds Beijing and Tianjin, spanning Bohai coast to northern grasslands.",
            "Home to the Chengde Mountain Resort, Shanhaiguan Great Wall pass, and Baiyangdian Lake.",
            "Key industrial, agricultural, and Winter Olympics corridor (Zhangjiakou).",
        ],
    },
    "p_fj": {
        "abbr": "闽",
        "admin_type": "Province",
        "capital_zh": "福州",
        "capital_pinyin": "Fúzhōu",
        "capital_en": "Fuzhou",
        "highlights": [
            "Mountainous southeastern coast facing the Taiwan Strait with deep maritime heritage.",
            "Home to Wuyi Mountain oolong tea, Hakka circular Tulou buildings, and Xiamen's Gulangyu Island.",
            "Birthplace of Min cuisine, including Buddha Jumps Over the Wall (佛跳墙).",
        ],
    },
    "p_ah": {
        "abbr": "皖",
        "admin_type": "Province",
        "capital_zh": "合肥",
        "capital_pinyin": "Héféi",
        "capital_en": "Hefei",
        "highlights": [
            "Eastern inland province spanning both the Huai and Yangtze rivers.",
            "World-famous for misty granite peaks at Huangshan (Yellow Mountain) and Huizhou villages.",
            "Capital Hefei is a growing hub for physics, EV manufacturing, and scientific research.",
        ],
    },
    "p_sn": {
        "abbr": "陕",
        "admin_type": "Province",
        "capital_zh": "西安",
        "capital_pinyin": "Xī'ān",
        "capital_en": "Xi'an",
        "highlights": [
            "Historic northwestern gateway and eastern starting point of the ancient Silk Road.",
            "Home to the Terracotta Army, Giant Wild Goose Pagoda, and steep Mount Hua.",
            "Famous for roujiamo flatbread burgers, biangbiang noodles, and rich Qin–Tang heritage.",
        ],
    },
    "p_ln": {
        "abbr": "辽",
        "admin_type": "Province",
        "capital_zh": "沈阳",
        "capital_pinyin": "Shěnyáng",
        "capital_en": "Shenyang",
        "highlights": [
            "Southernmost and most coastal province of Northeast China (Dongbei).",
            "Features Shenyang's Imperial Palace and Dalian's scenic Yellow Sea peninsula.",
            "Historic center of heavy industry, shipbuilding, and hearty northeastern cuisine.",
        ],
    },
    "p_jx": {
        "abbr": "赣",
        "admin_type": "Province",
        "capital_zh": "南昌",
        "capital_pinyin": "Nánchāng",
        "capital_en": "Nanchang",
        "highlights": [
            "Verdant southeastern province surrounding China's largest freshwater lake, Poyang Lake.",
            "Home to Jingdezhen, China's 'Porcelain Capital' for over a thousand years.",
            "Renowned for poetic Mount Lu (庐山) and Tengwang Pavilion in Nanchang.",
        ],
    },
    "p_yn": {
        "abbr": "云",
        "admin_type": "Province",
        "capital_zh": "昆明",
        "capital_pinyin": "Kūnmíng",
        "capital_en": "Kunming",
        "highlights": [
            "China's most ethnically diverse province, from tropical Xishuangbanna to snowy Himalayan foothills.",
            "Home to Lijiang Ancient Town, Dali's Erhai Lake, Stone Forest, and Tiger Leaping Gorge.",
            "Birthplace of Pu'er tea and crossing-the-bridge rice noodles (过桥米线).",
        ],
    },
    "p_gx": {
        "abbr": "桂",
        "admin_type": "Autonomous Region",
        "capital_zh": "南宁",
        "capital_pinyin": "Nánníng",
        "capital_en": "Nanning",
        "highlights": [
            "Zhuang Autonomous Region bordering Vietnam and the Beibu Gulf.",
            "Iconic karst peaks along the Li River in Guilin and Yangshuo (featured on the 20 RMB note).",
            "Famous for Guilin rice noodles, Longji rice terraces, and Detian Waterfall.",
        ],
    },
    "p_sx": {
        "abbr": "晋",
        "admin_type": "Province",
        "capital_zh": "太原",
        "capital_pinyin": "Tàiyuán",
        "capital_en": "Taiyuan",
        "highlights": [
            "Loess Plateau province west of the Taihang Mountains with deep ancient architecture.",
            "Home to Pingyao Ancient City, Datong's Yungang Grottoes, and Hanging Temple.",
            "Celebrated across China for aged black vinegar and dozens of knife-cut noodle styles.",
        ],
    },
    "p_gz": {
        "abbr": "贵",
        "admin_type": "Province",
        "capital_zh": "贵阳",
        "capital_pinyin": "Guìyáng",
        "capital_en": "Guiyang",
        "highlights": [
            "Mountainous karst province celebrated for cool summers, deep gorges, and mega-bridges.",
            "Home to Huangguoshu Waterfall, Miao villages, and the giant FAST radio telescope.",
            "Famous for sour fish soup (酸汤鱼) and Moutai baijiu.",
        ],
    },
    "p_hl": {
        "abbr": "黑",
        "admin_type": "Province",
        "capital_zh": "哈尔滨",
        "capital_pinyin": "Hā'ěrbīn",
        "capital_en": "Harbin",
        "highlights": [
            "China's northernmost and easternmost province, named after the Heilong (Amur) River.",
            "Famous worldwide for the dazzling Harbin International Ice and Snow Festival.",
            "Vital granary producing rice and soybeans across the fertile Northeast Plain.",
        ],
    },
    "p_jl": {
        "abbr": "吉",
        "admin_type": "Province",
        "capital_zh": "长春",
        "capital_pinyin": "Chángchūn",
        "capital_en": "Changchun",
        "highlights": [
            "Middle province of Dongbei stretching between the Songnen Plain and Changbai Mountains.",
            "Home to volcanic Heaven Lake (天池) and winter rime frost scenery in Jilin City.",
            "Capital Changchun is a pioneering center of China's automotive and film industries.",
        ],
    },
    "p_gs": {
        "abbr": "甘",
        "admin_type": "Province",
        "capital_zh": "兰州",
        "capital_pinyin": "Lánzhōu",
        "capital_en": "Lanzhou",
        "highlights": [
            "Narrow northwestern corridor tracing the historic Silk Road for over 1,000 kilometers.",
            "Home to Dunhuang's Mogao Caves, Zhangye's rainbow Danxia hills, and Jiayuguan.",
            "Famous nationwide for clear-broth Lanzhou beef noodles (兰州拉面).",
        ],
    },
    "p_nm": {
        "abbr": "蒙",
        "admin_type": "Autonomous Region",
        "capital_zh": "呼和浩特",
        "capital_pinyin": "Hūhéhàotè",
        "capital_en": "Hohhot",
        "highlights": [
            "Vast northern region stretching over 2,400 km across grasslands, deserts, and pine forests.",
            "Known for the Hulunbuir Grasslands, nomadic horseback culture, and Naadam festivals.",
            "China's leading producer of dairy products, wind energy, and cashmere.",
        ],
    },
    "p_xj": {
        "abbr": "新",
        "admin_type": "Autonomous Region",
        "capital_zh": "乌鲁木齐",
        "capital_pinyin": "Wūlǔmùqí",
        "capital_en": "Urumqi",
        "highlights": [
            "China's largest provincial-level region, crossing the Tianshan Mountains and Silk Road oases.",
            "Famed for Kanas Lake, Sayram Lake, Turpan grapes, and vibrant bazaars in Kashgar.",
            "Known for naan bread, hand-pulled laghman noodles, Hami melons, and rich musical traditions.",
        ],
    },
    "p_xz": {
        "abbr": "藏",
        "admin_type": "Autonomous Region",
        "capital_zh": "拉萨",
        "capital_pinyin": "Lāsà",
        "capital_en": "Lhasa",
        "highlights": [
            "Located on the 'Roof of the World,' averaging over 4,000 meters above sea level.",
            "Home to the UNESCO-listed Potala Palace, Jokhang Temple, and Namtso Lake.",
            "Source region of major Asian rivers and famed for Tibetan butter tea and highland hospitality.",
        ],
    },
    "p_qh": {
        "abbr": "青",
        "admin_type": "Province",
        "capital_zh": "西宁",
        "capital_pinyin": "Xīníng",
        "capital_en": "Xining",
        "highlights": [
            "High-altitude northeastern edge of the Tibetan Plateau, home to Sanjiangyuan headwaters.",
            "Named after Qinghai Lake, China's largest inland saltwater lake, framed by canola blossoms.",
            "Known for Chaka Salt Lake's mirror reflections and rich multi-ethnic culinary blends.",
        ],
    },
    "p_nx": {
        "abbr": "宁",
        "admin_type": "Autonomous Region",
        "capital_zh": "银川",
        "capital_pinyin": "Yínchuān",
        "capital_en": "Yinchuan",
        "highlights": [
            "Compact northwestern oasis nourished by the Yellow River beside the Helan Mountains.",
            "China's renowned home of goji berries (枸杞) and acclaimed Helan Mountain vineyards.",
            "Features Shapotou desert dunes and ancient Western Xia imperial tombs.",
        ],
    },
    "p_hi": {
        "abbr": "琼",
        "admin_type": "Province",
        "capital_zh": "海口",
        "capital_pinyin": "Hǎikǒu",
        "capital_en": "Haikou",
        "highlights": [
            "China's southernmost tropical island province in the South China Sea.",
            "Popular winter getaway centered on Sanya's palm-lined beaches, rainforests, and reefs.",
            "Home to the Wenchang Spacecraft Launch Site and growing Free Trade Port.",
        ],
    },
    "p_tw": {
        "abbr": "台",
        "admin_type": "Province",
        "capital_zh": "台北",
        "capital_pinyin": "Táiběi",
        "capital_en": "Taipei",
        "highlights": [
            "Subtropical island province separated from Fujian by the Taiwan Strait.",
            "Known for dramatic central mountain ranges, Sun Moon Lake, and bustling night markets.",
            "Famous for pearl milk tea, pineapple cakes, and rich maritime heritage.",
        ],
    },
    "p_hk": {
        "abbr": "港",
        "admin_type": "Special Administrative Region",
        "capital_zh": "香港",
        "capital_pinyin": "Xiānggǎng",
        "capital_en": "Hong Kong",
        "highlights": [
            "Vibrant international financial, trade, and aviation hub on the Pearl River Estuary.",
            "Iconic Victoria Harbour skyline, Victoria Peak tram, and forested coastal hiking trails.",
            "Celebrated for Cantonese dim sum, classic cinema, and efficient public transit.",
        ],
    },
    "p_mo": {
        "abbr": "澳",
        "admin_type": "Special Administrative Region",
        "capital_zh": "澳门",
        "capital_pinyin": "Àomén",
        "capital_en": "Macau",
        "highlights": [
            "Compact coastal SAR blending Lingnan Chinese traditions with historic European architecture.",
            "UNESCO-listed Historic Centre featuring the Ruins of St. Paul's and Senado Square.",
            "Known for Macanese egg tarts, culinary heritage, and the Hong Kong–Zhuhai–Macau Bridge.",
        ],
    },
}

_HISTORY_CACHE: Optional[List[Dict[str, Any]]] = None
_CHENGYU_CACHE: Optional[List[Dict[str, Any]]] = None
_HOLIDAYS_CACHE: Optional[List[Dict[str, Any]]] = None
_MENUS_CACHE: Optional[List[Dict[str, Any]]] = None
_SUBWAY_CACHE: Optional[List[Dict[str, Any]]] = None
_SVG_CACHE: Optional[Dict[str, Any]] = None
_SUBWAY_SVG_CACHE: Optional[List[Dict[str, str]]] = None


# Official 7 Geographical Regions of China (中国七大地理分区)
OFFICIAL_REGION_ORDER = (
    "North China",
    "Northeast China",
    "East China",
    "Central China",
    "South China",
    "Southwest China",
    "Northwest China",
)

_REGION_ZH_MAP: Dict[str, str] = {
    "North China": "华北",
    "Northeast China": "东北",
    "East China": "华东",
    "Central China": "华中",
    "South China": "华南",
    "Southwest China": "西南",
    "Northwest China": "西北",
}

_REGION_NORMALIZE: Dict[str, str] = {
    "north china": "North China",
    "northeast": "Northeast China",
    "northeast china": "Northeast China",
    "east": "East China",
    "east china": "East China",
    "central china": "Central China",
    "south china": "South China",
    "southwest": "Southwest China",
    "southwest china": "Southwest China",
    "northwest": "Northwest China",
    "northwest china": "Northwest China",
}


def _normalize_official_region(raw: str) -> str:
    return _REGION_NORMALIZE.get((raw or "").strip().lower(), raw or "East China")


_PROVINCE_EXTRAS: Dict[str, Dict[str, List[str]]] = {
    "p_bj": {"landmarks": ["Forbidden City", "Temple of Heaven", "Summer Palace", "Badaling Great Wall"], "cuisine": ["Peking Duck (北京烤鸭)", "Zhajiangmian (炸酱面)", "Jianbing"]},
    "p_sh": {"landmarks": ["The Bund", "Lujiazui Skyline", "Yu Garden", "Former French Concession"], "cuisine": ["Xiaolongbao (小笼包)", "Shengjianbao (生煎包)", "Braised Pork Belly (红烧肉)"]},
    "p_tj": {"landmarks": ["Five Great Avenues", "Tianjin Eye", "Ancient Culture Street"], "cuisine": ["Goubuli Baozi", "Jianbing Guozi (煎饼果子)", "Mahua Twists"]},
    "p_cq": {"landmarks": ["Hongya Cave", "Liziba Station", "Dazu Rock Carvings", "Wulong Karst"], "cuisine": ["Chongqing Hotpot (重庆火锅)", "Xiaomian Noodles (重庆小面)", "Laziji Spicy Chicken"]},
    "p_gd": {"landmarks": ["Canton Tower", "Shenzhen Bay", "Kaiping Diaolou", "Danxia Mountain"], "cuisine": ["Dim Sum (早茶点心)", "Roast Goose (烧鹅)", "Wonton Noodles"]},
    "p_js": {"landmarks": ["Classical Gardens of Suzhou", "Nanjing City Wall", "Taihu Lake", "Slender West Lake"], "cuisine": ["Nanjing Salted Duck", "Soup Dumplings", "Squirrel-Shaped Mandarin Fish"]},
    "p_zj": {"landmarks": ["West Lake (Hangzhou)", "Wuzhen Water Town", "Putuo Island", "Longjing Tea Fields"], "cuisine": ["Dongpo Pork (东坡肉)", "West Lake Vinegar Fish", "Longjing Shrimp"]},
    "p_sd": {"landmarks": ["Mount Tai (泰山)", "Temple of Confucius (Qufu)", "Qingdao Badaguan"], "cuisine": ["Braised Sea Cucumber", "Dezhou Braised Chicken", "Qingdao Seafood"]},
    "p_sc": {"landmarks": ["Chengdu Panda Base", "Jiuzhaigou Valley", "Leshan Giant Buddha", "Dujiangyan"], "cuisine": ["Mapo Tofu (麻婆豆腐)", "Kung Pao Chicken", "Sichuan Hotpot"]},
    "p_hb": {"landmarks": ["Yellow Crane Tower", "Three Gorges Dam", "Wudang Mountains", "East Lake"], "cuisine": ["Hot Dry Noodles (热干面)", "Steamed Wuchang Fish", "Lotus Root Pork Rib Soup"]},
    "p_hn": {"landmarks": ["Zhangjiajie Forest Park", "Fenghuang Ancient Town", "Yuelu Academy"], "cuisine": ["Chopped Chili Fish Head", "Stinky Tofu (臭豆腐)", "Stir-Fried Pork with Chili"]},
    "p_ha": {"landmarks": ["Shaolin Temple", "Longmen Grottoes", "Yin Ruins (Anyang)", "Kaifeng"], "cuisine": ["Henan Hui Noodles (烩面)", "Spicy Pepper Soup (胡辣汤)", "Peony Banquet"]},
    "p_he": {"landmarks": ["Chengde Mountain Resort", "Shanhaiguan Pass", "Baiyangdian Lake"], "cuisine": ["Donkey Burger (驴肉火烧)", "Zhengding Shaomai", "Chestnuts of Qianxi"]},
    "p_fj": {"landmarks": ["Gulangyu Island (Xiamen)", "Wuyi Mountains", "Fujian Tulou", "Quanzhou Old Town"], "cuisine": ["Buddha Jumps Over the Wall", "Shaxian Snacks", "Wuyi Oolong Tea"]},
    "p_ah": {"landmarks": ["Huangshan (Yellow Mountain)", "Hongcun Village", "Jiuhua Mountain"], "cuisine": ["Stinky Mandarin Fish (臭鳜鱼)", "Huizhou Mao Tofu", "Huangshan Shaobing"]},
    "p_sn": {"landmarks": ["Terracotta Army", "Xi'an City Wall", "Giant Wild Goose Pagoda", "Mount Hua"], "cuisine": ["Roujiamo (肉夹馍)", "Biangbiang Noodles", "Yangrou Paomo"]},
    "p_ln": {"landmarks": ["Shenyang Imperial Palace", "Dalian Binhai Road", "Benxi Water Caves"], "cuisine": ["Guobaorou (锅包肉)", "Shenyang Chicken Frame", "Dalian Seafood"]},
    "p_jx": {"landmarks": ["Jingdezhen Ceramic Heritage", "Mount Lu (庐山)", "Poyang Lake", "Tengwang Pavilion"], "cuisine": ["Nanchang Mixed Noodles", "Tile-Pot Soup (瓦罐汤)", "Gannan Navel Oranges"]},
    "p_yn": {"landmarks": ["Lijiang Old Town", "Dali Erhai Lake", "Stone Forest", "Tiger Leaping Gorge"], "cuisine": ["Crossing-the-Bridge Noodles", "Pu'er Tea", "Steam-Pot Chicken (汽锅鸡)"]},
    "p_gx": {"landmarks": ["Li River Karst Peaks", "Yangshuo", "Longji Rice Terraces", "Detian Waterfall"], "cuisine": ["Guilin Rice Noodles (桂林米粉)", "Luosifen (螺蛳粉)", "Beer Fish"]},
    "p_sx": {"landmarks": ["Pingyao Ancient City", "Yungang Grottoes", "Hanging Temple", "Mount Wutai"], "cuisine": ["Knife-Cut Noodles (刀削面)", "Shanxi Aged Vinegar", "Pingyao Beef"]},
    "p_gz": {"landmarks": ["Huangguoshu Waterfall", "Xijiang Miao Village", "FAST Radio Telescope"], "cuisine": ["Sour Fish Soup (酸汤鱼)", "Siwawa Crepes", "Moutai Baijiu"]},
    "p_hl": {"landmarks": ["Harbin Ice & Snow World", "Saint Sophia Cathedral", "Five Great Lakes (Wudalianchi)"], "cuisine": ["Guobaorou", "Harbin Red Sausage", "Iron-Pot Stew (铁锅炖)"]},
    "p_jl": {"landmarks": ["Changbai Mountain Heaven Lake", "Jilin Rime Island", "Changchun Film Studio"], "cuisine": ["Yanbian Cold Noodles", "Korean-Chinese BBQ", "Ginseng Chicken Soup"]},
    "p_gs": {"landmarks": ["Dunhuang Mogao Caves", "Zhangye Rainbow Danxia", "Jiayuguan Fort"], "cuisine": ["Lanzhou Beef Noodles (兰州拉面)", "Niangpi Cold Noodles", "Roast Lamb"]},
    "p_nm": {"landmarks": ["Hulunbuir Grasslands", "Xiangshawan Desert", "Ordos Prairie"], "cuisine": ["Roast Whole Lamb", "Shaomai", "Salty Milk Tea (咸奶茶)"]},
    "p_xj": {"landmarks": ["Kanas Lake", "Sayram Lake", "Kashgar Old City", "Turpan Flaming Mountains"], "cuisine": ["Big Plate Chicken (大盘鸡)", "Laghman Noodles", "Lamb Skewers & Naan"]},
    "p_xz": {"landmarks": ["Potala Palace", "Jokhang Temple", "Namtso Lake", "Mount Everest North Base"], "cuisine": ["Tibetan Butter Tea", "Tsampa", "Yak Hotpot"]},
    "p_qh": {"landmarks": ["Qinghai Lake", "Chaka Salt Lake", "Kumbum Monastery"], "cuisine": ["Qinghai Yogurt", "Hand-Grabbed Lamb (手抓羊肉)", "Niangpi"]},
    "p_nx": {"landmarks": ["Shapotou Dunes", "Helan Mountain Rock Art", "Western Xia Tombs"], "cuisine": ["Ningxia Hand-Grabbed Lamb", "Goji Berry Dishes", "Helan Mountain Wine"]},
    "p_hi": {"landmarks": ["Sanya Yalong Bay", "Wuzhizhou Island", "Wenchang Space Launch Site"], "cuisine": ["Hainanese Chicken Rice", "Wenchang Chicken", "Qingbuliang Dessert"]},
    "p_tw": {"landmarks": ["Alishan", "Sun Moon Lake", "Taroko Gorge", "Taipei Night Markets"], "cuisine": ["Beef Noodle Soup", "Bubble Milk Tea", "Oyster Omelette"]},
    "p_hk": {"landmarks": ["Victoria Harbour", "Victoria Peak", "Lantau Big Buddha"], "cuisine": ["Dim Sum (点心)", "Char Siu BBQ Pork", "Hong Kong Milk Tea"]},
    "p_mo": {"landmarks": ["Ruins of St. Paul's", "Senado Square", "Taipa Village"], "cuisine": ["Macanese Egg Tarts", "Pork Chop Bun", "Almond Cookies"]},
}


def get_learn_provinces() -> List[Dict[str, Any]]:
    cities_by_prov: Dict[str, List[Dict[str, Any]]] = {}
    for c in CITIES:
        pe = str(c.get("province") or "").lower()
        cities_by_prov.setdefault(pe, []).append(
            {
                "id": c["id"],
                "zh": c["zh"],
                "pinyin": c["pinyin"],
                "en": c["en"],
                "fact": c.get("fact", ""),
            }
        )

    out: List[Dict[str, Any]] = []
    for p in PROVINCES:
        pid = p["id"]
        meta = _PROVINCE_META.get(pid, {})
        extras = _PROVINCE_EXTRAS.get(pid, {})
        official_region = _normalize_official_region(p.get("region", ""))
        prov_en_low = p["en"].lower()
        matched_cities = list(cities_by_prov.get(prov_en_low, []))
        if not matched_cities:
            for k, clist in cities_by_prov.items():
                if k and (k in prov_en_low or prov_en_low in k):
                    matched_cities.extend(clist)
        highlights = meta.get("highlights", [p.get("fact", "")])
        overview = (
            f"{p['en']} ({p['zh']}) is a {meta.get('admin_type', 'Province').lower()} "
            f"in {official_region} ({_REGION_ZH_MAP.get(official_region, '')}). "
            f"{p.get('fact', '')}"
        ).strip()
        out.append(
            {
                "id": pid,
                "zh": p["zh"],
                "pinyin": p["pinyin"],
                "en": p["en"],
                "lat": p["lat"],
                "lng": p["lng"],
                "region": official_region,
                "region_zh": _REGION_ZH_MAP.get(official_region, ""),
                "fact": p.get("fact", ""),
                "overview": overview,
                "map_name": _PROVINCE_MAP_NAME.get(pid, ""),
                "abbr": meta.get("abbr", ""),
                "admin_type": meta.get("admin_type", "Province"),
                "capital_zh": meta.get("capital_zh", p["zh"]),
                "capital_pinyin": meta.get("capital_pinyin", p["pinyin"]),
                "capital_en": meta.get("capital_en", p["en"]),
                "highlights": highlights,
                "landmarks": extras.get("landmarks", []),
                "cuisine": extras.get("cuisine", []),
                "major_cities": matched_cities,
            }
        )
    return out


def get_learn_cities() -> List[Dict[str, Any]]:
    prov_by_en = {p["en"].lower(): p for p in PROVINCES}
    out: List[Dict[str, Any]] = []
    for c in CITIES:
        prov_en = str(c.get("province") or "")
        matched_prov = prov_by_en.get(prov_en.lower())
        if not matched_prov and prov_en:
            for k, pv in prov_by_en.items():
                if prov_en.lower() in k or k in prov_en.lower():
                    matched_prov = pv
                    break
        official_region = (
            _normalize_official_region(matched_prov.get("region", ""))
            if matched_prov
            else "East China"
        )
        pmeta = _PROVINCE_META.get(matched_prov["id"], {}) if matched_prov else {}
        is_capital = bool(
            pmeta and c["en"].lower() == str(pmeta.get("capital_en") or "").lower()
        )
        out.append(
            {
                "id": c["id"],
                "zh": c["zh"],
                "pinyin": c["pinyin"],
                "en": c["en"],
                "province": matched_prov["en"] if matched_prov else prov_en,
                "province_zh": matched_prov["zh"] if matched_prov else "",
                "province_id": matched_prov["id"] if matched_prov else "",
                "region": official_region,
                "region_zh": _REGION_ZH_MAP.get(official_region, ""),
                "capital_of_province": is_capital,
                "lat": c["lat"],
                "lng": c["lng"],
                "fact": c.get("fact", ""),
            }
        )
    return out


def get_learn_history() -> List[Dict[str, Any]]:
    global _HISTORY_CACHE
    if _HISTORY_CACHE is not None:
        return _HISTORY_CACHE
    with open(HISTORY_PATH, "r", encoding="utf-8") as f:
        items = json.load(f)
    items.sort(
        key=lambda x: (
            x.get("year_sort", 0),
            0 if x.get("level") == "major" else 1,
            x.get("title", ""),
        )
    )
    _HISTORY_CACHE = items
    return _HISTORY_CACHE


_LEARN_LOCK = threading.Lock()


def get_learn_chengyu() -> List[Dict[str, Any]]:
    global _CHENGYU_CACHE
    if _CHENGYU_CACHE is not None:
        return _CHENGYU_CACHE
    with _LEARN_LOCK:
        if _CHENGYU_CACHE is not None:
            return _CHENGYU_CACHE
        with open(CHENGYU_PATH, "r", encoding="utf-8") as f:
            raw = json.load(f)
        out: List[Dict[str, Any]] = []
        for item in raw:
            enriched = dict(item)
            enriched["zh_tokens"] = segment_chinese_with_glosses(item.get("zh", ""))
            enriched["example_tokens"] = segment_chinese_with_glosses(
                item.get("example_zh", "")
            )
            out.append(enriched)
        _CHENGYU_CACHE = out
        return _CHENGYU_CACHE


def get_learn_holidays() -> List[Dict[str, Any]]:
    global _HOLIDAYS_CACHE
    if _HOLIDAYS_CACHE is not None:
        return _HOLIDAYS_CACHE
    with _LEARN_LOCK:
        if _HOLIDAYS_CACHE is not None:
            return _HOLIDAYS_CACHE
        with open(HOLIDAYS_PATH, "r", encoding="utf-8") as f:
            raw = json.load(f)
        raw.sort(key=lambda x: x.get("month_order", 0))
        out: List[Dict[str, Any]] = []
        for item in raw:
            enriched = dict(item)
            enriched["zh_tokens"] = segment_chinese_with_glosses(item.get("zh", ""))
            enriched["greeting_tokens"] = segment_chinese_with_glosses(
                item.get("greeting_zh", "")
            )
            foods = []
            for fd in item.get("foods") or []:
                fcopy = dict(fd)
                fcopy["tokens"] = segment_chinese_with_glosses(fd.get("zh", ""))
                foods.append(fcopy)
            enriched["foods"] = foods
            out.append(enriched)
        _HOLIDAYS_CACHE = out
        return _HOLIDAYS_CACHE


def get_learn_menus() -> List[Dict[str, Any]]:
    global _MENUS_CACHE
    if _MENUS_CACHE is not None:
        return _MENUS_CACHE
    with _LEARN_LOCK:
        if _MENUS_CACHE is not None:
            return _MENUS_CACHE
        with open(MENUS_PATH, "r", encoding="utf-8") as f:
            raw = json.load(f)
        out: List[Dict[str, Any]] = []
        for menu in raw:
            mcopy = dict(menu)
            mcopy["name_tokens"] = segment_chinese_with_glosses(menu.get("name_zh", ""))
            sections = []
            for sec in menu.get("sections") or []:
                scopy = dict(sec)
                scopy["title_tokens"] = segment_chinese_with_glosses(sec.get("title_zh", ""))
                dishes = []
                for d in sec.get("dishes") or []:
                    dcopy = dict(d)
                    dcopy["zh_tokens"] = segment_chinese_with_glosses(d.get("zh", ""))
                    dishes.append(dcopy)
                scopy["dishes"] = dishes
                sections.append(scopy)
            mcopy["sections"] = sections
            phrases = []
            for ph in menu.get("ordering_phrases") or []:
                pcopy = dict(ph)
                pcopy["zh_tokens"] = segment_chinese_with_glosses(ph.get("zh", ""))
                phrases.append(pcopy)
            mcopy["ordering_phrases"] = phrases
            out.append(mcopy)
        _MENUS_CACHE = out
        return _MENUS_CACHE


def get_learn_subway() -> List[Dict[str, Any]]:
    global _SUBWAY_CACHE
    if _SUBWAY_CACHE is not None:
        return _SUBWAY_CACHE
    with _LEARN_LOCK:
        if _SUBWAY_CACHE is not None:
            return _SUBWAY_CACHE
        with open(SUBWAY_PATH, "r", encoding="utf-8") as f:
            raw = json.load(f)

        # Build lookup of station zh -> list of lines containing it
        station_lines: Dict[str, List[Dict[str, str]]] = {}
        for ln in raw:
            entry = {
                "line_id": ln["id"],
                "name": ln["name"],
                "zh": ln["zh"],
                "color": ln["color"],
            }
            seen_on_line = set()
            for st in ln.get("stations") or []:
                zh = st.get("zh", "")
                if not zh or zh in seen_on_line:
                    continue
                seen_on_line.add(zh)
                station_lines.setdefault(zh, []).append(entry)

        out: List[Dict[str, Any]] = []
        for ln in raw:
            stations_raw = ln.get("stations") or []
            if not stations_raw:
                continue
            enriched_stations: List[Dict[str, Any]] = []
            interchange_count = 0
            for st in stations_raw:
                zh = st.get("zh", "")
                intersections = [
                    e for e in station_lines.get(zh, []) if e["line_id"] != ln["id"]
                ]
                if intersections:
                    interchange_count += 1
                enriched_stations.append(
                    {
                        "zh": zh,
                        "pinyin": st.get("pinyin", ""),
                        "en": st.get("en", ""),
                        "intersections": intersections,
                        "zh_tokens": segment_chinese_with_glosses(zh),
                    }
                )
            start_raw = stations_raw[0]
            end_raw = stations_raw[0] if ln.get("is_loop") else stations_raw[-1]
            out.append(
                {
                    "id": ln["id"],
                    "name": ln["name"],
                    "zh": ln["zh"],
                    "color": ln["color"],
                    "is_loop": bool(ln.get("is_loop")),
                    "fact": ln.get("fact", ""),
                    "start_station": {
                        "zh": start_raw.get("zh", ""),
                        "pinyin": start_raw.get("pinyin", ""),
                        "en": start_raw.get("en", ""),
                    },
                    "end_station": {
                        "zh": end_raw.get("zh", ""),
                        "pinyin": end_raw.get("pinyin", ""),
                        "en": end_raw.get("en", ""),
                    },
                    "station_count": len(enriched_stations),
                    "interchange_count": interchange_count,
                    "stations": enriched_stations,
                }
            )
        _SUBWAY_CACHE = out
        return _SUBWAY_CACHE


# ---------------------------------------------------------------------------
# Compact Inline SVG Map Rendering for Anki Cards
# ---------------------------------------------------------------------------

_SVG_W = 440
_SVG_H = 340
_SVG_PAD = 14
_LNG_MIN, _LNG_MAX = 72.5, 136.0
_LAT_MIN, _LAT_MAX = 17.5, 54.0


def _project_svg(lat: float, lng: float) -> tuple[float, float]:
    usable_w = _SVG_W - _SVG_PAD * 2
    usable_h = _SVG_H - _SVG_PAD * 2
    x = _SVG_PAD + ((lng - _LNG_MIN) / (_LNG_MAX - _LNG_MIN)) * usable_w
    y = _SVG_PAD + ((_LAT_MAX - lat) / (_LAT_MAX - _LAT_MIN)) * usable_h
    return (round(x, 1), round(y, 1))


def _load_svg_features() -> Dict[str, Any]:
    global _SVG_CACHE
    if _SVG_CACHE is not None:
        return _SVG_CACHE
    with open(CHINA_MAP_PATH, "r", encoding="utf-8") as f:
        raw = json.load(f)
    paths: List[Dict[str, str]] = []
    for feat in raw.get("features", []):
        name = feat.get("name", "")
        segs: List[str] = []
        for poly in feat.get("polygons", []):
            if not poly:
                continue
            ring = poly
            # Keep compact vertex count so .apkg cards render fast everywhere
            step = 1 if len(ring) <= 35 else (2 if len(ring) <= 120 else 3)
            sampled = ring[::step]
            if len(sampled) < 3:
                sampled = ring
            coords = []
            for pt in sampled:
                px, py = _project_svg(pt[1], pt[0])
                coords.append(f"{px:g},{py:g}")
            segs.append(f"M{'L'.join(coords)}Z")
        paths.append({"name": name, "d": "".join(segs)})
    _SVG_CACHE = {"paths": paths}
    return _SVG_CACHE


def _render_province_svg(target_map_name: str, show_dot: Optional[tuple[float, float]] = None) -> str:
    data = _load_svg_features()
    bg_paths = []
    fg_paths = []
    for feat in data["paths"]:
        if feat["name"] == target_map_name:
            fg_paths.append(
                f'<path d="{feat["d"]}" class="map-target" />'
            )
        else:
            bg_paths.append(
                f'<path d="{feat["d"]}" class="map-land" />'
            )
    dot_svg = ""
    if show_dot is not None:
        cx, cy = _project_svg(show_dot[0], show_dot[1])
        dot_svg = (
            f'<circle cx="{cx:g}" cy="{cy:g}" r="11" class="map-halo" />'
            f'<circle cx="{cx:g}" cy="{cy:g}" r="5" class="map-pin" />'
        )
    return (
        f'<svg class="china-svg" viewBox="0 0 {_SVG_W} {_SVG_H}" '
        f'xmlns="http://www.w3.org/2000/svg">'
        f'{"".join(bg_paths)}{"".join(fg_paths)}{dot_svg}</svg>'
    )


def _render_city_svg(lat: float, lng: float, prov_map_name: str = "") -> str:
    data = _load_svg_features()
    bg_paths = []
    hl_paths = []
    for feat in data["paths"]:
        if prov_map_name and feat["name"] == prov_map_name:
            hl_paths.append(f'<path d="{feat["d"]}" class="map-land-soft" />')
        else:
            bg_paths.append(f'<path d="{feat["d"]}" class="map-land" />')
    cx, cy = _project_svg(lat, lng)
    pin_svg = (
        f'<circle cx="{cx:g}" cy="{cy:g}" r="12" class="map-halo" />'
        f'<circle cx="{cx:g}" cy="{cy:g}" r="5.5" class="map-pin" />'
    )
    return (
        f'<svg class="china-svg" viewBox="0 0 {_SVG_W} {_SVG_H}" '
        f'xmlns="http://www.w3.org/2000/svg">'
        f'{"".join(bg_paths)}{"".join(hl_paths)}{pin_svg}</svg>'
    )


def _merc_y(lat: float) -> float:
    rad = math.radians(lat)
    return math.log(math.tan(math.pi / 4.0 + rad / 2.0))


def _load_subway_svg_lines() -> List[Dict[str, str]]:
    global _SUBWAY_SVG_CACHE
    if _SUBWAY_SVG_CACHE is not None:
        return _SUBWAY_SVG_CACHE
    with open(BEIJING_SUBWAY_MAP_PATH, "r", encoding="utf-8") as f:
        raw = json.load(f)
    lng_min, lng_max = 115.87, 116.97
    lat_min, lat_max = 39.50, 40.14
    m_min = _merc_y(lat_min)
    m_max = _merc_y(lat_max)
    usable_w = _SVG_W - _SVG_PAD * 2
    usable_h = _SVG_H - _SVG_PAD * 2
    lines: List[Dict[str, str]] = []
    for ln in raw.get("lines") or []:
        pts = ln.get("points") or []
        if len(pts) < 2:
            continue
        coords = []
        for lng, lat in pts:
            x = _SVG_PAD + ((lng - lng_min) / (lng_max - lng_min)) * usable_w
            y_norm = (m_max - _merc_y(lat)) / (m_max - m_min)
            y = _SVG_PAD + y_norm * usable_h
            coords.append(f"{x:.1f},{y:.1f}")
        lines.append(
            {
                "id": ln["id"],
                "color": ln.get("color", "#0071e3"),
                "d": f"M{'L'.join(coords)}",
            }
        )
    _SUBWAY_SVG_CACHE = lines
    return _SUBWAY_SVG_CACHE


def _render_subway_svg(target_line_id: str) -> str:
    lines = _load_subway_svg_lines()
    bg_paths = []
    fg_paths = []
    for ln in lines:
        if ln["id"] == target_line_id:
            fg_paths.append(
                f'<path d="{ln["d"]}" fill="none" stroke="#ffffff" stroke-width="7.8" '
                f'stroke-linecap="round" stroke-linejoin="round" />'
                f'<path d="{ln["d"]}" fill="none" stroke="{ln["color"]}" stroke-width="4.5" '
                f'stroke-linecap="round" stroke-linejoin="round" />'
            )
        else:
            bg_paths.append(
                f'<path d="{ln["d"]}" fill="none" stroke="#9ca3af" stroke-width="2.2" '
                f'stroke-linecap="round" stroke-linejoin="round" stroke-opacity="0.45" />'
            )
    return (
        f'<svg class="china-svg" viewBox="0 0 {_SVG_W} {_SVG_H}" '
        f'xmlns="http://www.w3.org/2000/svg">'
        f'<rect x="0" y="0" width="{_SVG_W}" height="{_SVG_H}" rx="12" fill="rgba(128,128,140,0.08)" />'
        f'{"".join(bg_paths)}{"".join(fg_paths)}</svg>'
    )


# ---------------------------------------------------------------------------
# Anki Deck Generation (.apkg)
# ---------------------------------------------------------------------------

_LEARN_CSS = """
.card {
  font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", "Noto Sans SC", sans-serif;
  background: #f5f5f7;
  color: #1d1d1f;
  text-align: center;
  padding: 20px 14px;
  line-height: 1.5;
}
.nightMode.card {
  background: #141416;
  color: #f5f5f7;
}
.wrap {
  max-width: 500px;
  margin: 0 auto;
  background: #ffffff;
  border: 1px solid rgba(0, 0, 0, 0.08);
  border-radius: 18px;
  padding: 20px 18px;
  box-shadow: 0 4px 18px rgba(0, 0, 0, 0.06);
}
.nightMode .wrap {
  background: #1e1e22;
  border-color: rgba(255, 255, 255, 0.1);
  box-shadow: none;
}
.kicker {
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: #0071e3;
  margin-bottom: 8px;
}
.prompt {
  font-size: 14px;
  color: #6e6e73;
  margin-top: 10px;
}
.nightMode .prompt { color: #a1a1a6; }
.china-svg {
  width: 100%;
  max-width: 440px;
  height: auto;
  display: block;
  margin: 4px auto;
}
.map-land {
  fill: #e5e7eb;
  stroke: #ffffff;
  stroke-width: 0.9;
}
.nightMode .map-land {
  fill: #2f3138;
  stroke: #1e1e22;
}
.map-land-soft {
  fill: rgba(0, 113, 227, 0.18);
  stroke: rgba(0, 113, 227, 0.55);
  stroke-width: 1;
}
.map-target {
  fill: #0071e3;
  stroke: #ffffff;
  stroke-width: 1.2;
}
.nightMode .map-target {
  fill: #2997ff;
  stroke: #1e1e22;
}
.map-halo {
  fill: rgba(255, 59, 48, 0.24);
  stroke: rgba(255, 59, 48, 0.5);
  stroke-width: 1;
}
.map-pin {
  fill: #ff3b30;
  stroke: #ffffff;
  stroke-width: 1.6;
}
.zh {
  font-size: 38px;
  font-weight: 700;
  line-height: 1.15;
  margin: 6px 0 2px;
}
.py {
  font-size: 16px;
  color: #0071e3;
  font-weight: 600;
}
.en {
  font-size: 20px;
  font-weight: 650;
  letter-spacing: -0.015em;
  margin-top: 2px;
}
.title-lg {
  font-size: 22px;
  font-weight: 700;
  letter-spacing: -0.02em;
  line-height: 1.25;
  margin: 6px 0;
}
.year-lg {
  font-size: 30px;
  font-weight: 760;
  color: #0071e3;
  letter-spacing: -0.02em;
  margin: 4px 0;
}
.pill-row {
  display: flex;
  justify-content: center;
  flex-wrap: wrap;
  gap: 6px;
  margin: 10px 0;
}
.pill {
  display: inline-block;
  font-size: 12px;
  font-weight: 600;
  padding: 3px 10px;
  border-radius: 999px;
  background: #f2f2f7;
  color: #3a3a3c;
}
.nightMode .pill {
  background: #2c2c32;
  color: #e5e5ea;
}
.divider {
  border: 0;
  border-top: 1px solid rgba(0, 0, 0, 0.08);
  margin: 14px 0;
}
.nightMode .divider {
  border-top-color: rgba(255, 255, 255, 0.1);
}
.meta-grid {
  text-align: left;
  font-size: 14px;
  margin-top: 8px;
}
.meta-grid div {
  margin-bottom: 5px;
}
.meta-label {
  font-weight: 700;
  color: #6e6e73;
}
.nightMode .meta-label { color: #a1a1a6; }
.facts {
  text-align: left;
  font-size: 13.5px;
  margin: 10px 0 0;
  padding-left: 18px;
}
.facts li { margin-bottom: 4px; }
.sig {
  text-align: left;
  margin-top: 12px;
  padding: 10px 12px;
  border-radius: 12px;
  background: rgba(0, 113, 227, 0.08);
  font-size: 13.5px;
}
"""


class _LearnNote(genanki.Note):
    def __init__(self, *args, scope: str = "learn", **kwargs):
        self._scope = scope
        super().__init__(*args, **kwargs)

    @property
    def guid(self):
        return genanki.guid_for("kuai-learn", self._scope, self.fields[0])


def _province_model() -> genanki.Model:
    return genanki.Model(
        LEARN_PROVINCE_MODEL_ID,
        "Kuai Learn — China Province",
        fields=[
            {"name": "Key"},
            {"name": "MapFront"},
            {"name": "Zh"},
            {"name": "Pinyin"},
            {"name": "En"},
            {"name": "Abbr"},
            {"name": "Capital"},
            {"name": "Region"},
            {"name": "AdminType"},
            {"name": "Facts"},
        ],
        templates=[
            {
                "name": "Map -> Province Info",
                "qfmt": (
                    '<div class="wrap">'
                    '<div class="kicker">China Provinces</div>'
                    "{{MapFront}}"
                    '<div class="prompt">Which province / region is highlighted?</div>'
                    "</div>"
                ),
                "afmt": (
                    '<div class="wrap">'
                    '<div class="kicker">{{AdminType}} · {{Region}}</div>'
                    "{{MapFront}}"
                    '<div class="zh">{{Zh}}</div>'
                    '<div class="py">{{Pinyin}}</div>'
                    '<div class="en">{{En}}</div>'
                    '<div class="pill-row">'
                    '<span class="pill">Abbr: {{Abbr}}</span>'
                    '<span class="pill">Capital: {{Capital}}</span>'
                    "</div>"
                    '<hr class="divider">'
                    "{{Facts}}"
                    "</div>"
                ),
            },
            {
                "name": "Name -> Location & Capital",
                "qfmt": (
                    '<div class="wrap">'
                    '<div class="kicker">China Provinces · Recall</div>'
                    '<div class="zh">{{Zh}}</div>'
                    '<div class="py">{{Pinyin}}</div>'
                    '<div class="en">{{En}}</div>'
                    '<div class="prompt">Where is it on the map, and what is its capital?</div>'
                    "</div>"
                ),
                "afmt": (
                    '<div class="wrap">'
                    '<div class="kicker">{{AdminType}} · {{Region}}</div>'
                    "{{MapFront}}"
                    '<div class="zh">{{Zh}}</div>'
                    '<div class="py">{{Pinyin}}</div>'
                    '<div class="en">{{En}}</div>'
                    '<div class="pill-row">'
                    '<span class="pill">Abbr: {{Abbr}}</span>'
                    '<span class="pill">Capital: {{Capital}}</span>'
                    "</div>"
                    '<hr class="divider">'
                    "{{Facts}}"
                    "</div>"
                ),
            },
        ],
        css=_LEARN_CSS,
    )


def _city_model() -> genanki.Model:
    return genanki.Model(
        LEARN_CITY_MODEL_ID,
        "Kuai Learn — China City",
        fields=[
            {"name": "Key"},
            {"name": "MapFront"},
            {"name": "Zh"},
            {"name": "Pinyin"},
            {"name": "En"},
            {"name": "Province"},
            {"name": "Region"},
            {"name": "Fact"},
        ],
        templates=[
            {
                "name": "Pin -> City Name",
                "qfmt": (
                    '<div class="wrap">'
                    '<div class="kicker">China 100 Biggest Cities</div>'
                    "{{MapFront}}"
                    '<div class="prompt">Which major Chinese city is pinned?</div>'
                    "</div>"
                ),
                "afmt": (
                    '<div class="wrap">'
                    '<div class="kicker">{{Province}} · {{Region}}</div>'
                    "{{MapFront}}"
                    '<div class="zh">{{Zh}}</div>'
                    '<div class="py">{{Pinyin}}</div>'
                    '<div class="en">{{En}}</div>'
                    '<hr class="divider">'
                    '<div class="meta-grid">{{Fact}}</div>'
                    "</div>"
                ),
            }
        ],
        css=_LEARN_CSS,
    )


def _history_model() -> genanki.Model:
    return genanki.Model(
        LEARN_HISTORY_MODEL_ID,
        "Kuai Learn — Chinese History",
        fields=[
            {"name": "Key"},
            {"name": "Era"},
            {"name": "Year"},
            {"name": "Dynasty"},
            {"name": "Title"},
            {"name": "Zh"},
            {"name": "Pinyin"},
            {"name": "Summary"},
            {"name": "Figures"},
            {"name": "Significance"},
        ],
        templates=[
            {
                "name": "Event -> Date & Significance",
                "qfmt": (
                    '<div class="wrap">'
                    '<div class="kicker">{{Era}}</div>'
                    '<div class="title-lg">{{Title}}</div>'
                    '<div class="zh" style="font-size:28px;">{{Zh}}</div>'
                    '<div class="prompt">When did this happen, and why is it significant?</div>'
                    "</div>"
                ),
                "afmt": (
                    '<div class="wrap">'
                    '<div class="kicker">{{Era}} · {{Dynasty}}</div>'
                    '<div class="year-lg">{{Year}}</div>'
                    '<div class="title-lg">{{Title}}</div>'
                    '<div class="py">{{Zh}} · {{Pinyin}}</div>'
                    '<hr class="divider">'
                    '<div class="meta-grid"><div>{{Summary}}</div>'
                    '<div><span class="meta-label">Key Figures: </span>{{Figures}}</div></div>'
                    '<div class="sig"><strong>Why it matters:</strong> {{Significance}}</div>'
                    "</div>"
                ),
            }
        ],
        css=_LEARN_CSS,
    )


def _chengyu_model() -> genanki.Model:
    return genanki.Model(
        LEARN_CHENGYU_MODEL_ID,
        "Kuai Learn — Everyday Chengyu",
        fields=[
            {"name": "Key"},
            {"name": "Theme"},
            {"name": "Zh"},
            {"name": "Pinyin"},
            {"name": "Literal"},
            {"name": "Meaning"},
            {"name": "Breakdown"},
            {"name": "Origin"},
            {"name": "ExampleZh"},
            {"name": "ExamplePy"},
            {"name": "ExampleEn"},
        ],
        templates=[
            {
                "name": "Chengyu -> Meaning & Usage",
                "qfmt": (
                    '<div class="wrap">'
                    '<div class="kicker">Everyday Chengyu · {{Theme}}</div>'
                    '<div class="zh">{{Zh}}</div>'
                    '<div class="prompt">What does this idiom mean, and how is it used?</div>'
                    "</div>"
                ),
                "afmt": (
                    '<div class="wrap">'
                    '<div class="kicker">{{Theme}}</div>'
                    '<div class="zh">{{Zh}}</div>'
                    '<div class="py">{{Pinyin}}</div>'
                    '<div class="en">{{Meaning}}</div>'
                    '<div class="pill-row"><span class="pill">Literally: {{Literal}}</span></div>'
                    '<hr class="divider">'
                    '<div class="meta-grid"><div><span class="meta-label">Breakdown: </span>{{Breakdown}}</div>'
                    '<div><span class="meta-label">Origin: </span>{{Origin}}</div></div>'
                    '<div class="sig"><strong>{{ExampleZh}}</strong><br>{{ExamplePy}}<br>{{ExampleEn}}</div>'
                    "</div>"
                ),
            }
        ],
        css=_LEARN_CSS,
    )


def _holiday_model() -> genanki.Model:
    return genanki.Model(
        LEARN_HOLIDAY_MODEL_ID,
        "Kuai Learn — Chinese Holidays",
        fields=[
            {"name": "Key"},
            {"name": "Kind"},
            {"name": "DateLabel"},
            {"name": "DaysOff"},
            {"name": "Zh"},
            {"name": "Pinyin"},
            {"name": "En"},
            {"name": "Summary"},
            {"name": "Foods"},
            {"name": "Greeting"},
        ],
        templates=[
            {
                "name": "Holiday -> Date, Foods & Greeting",
                "qfmt": (
                    '<div class="wrap">'
                    '<div class="kicker">Chinese Holidays · {{Kind}}</div>'
                    '<div class="zh">{{Zh}}</div>'
                    '<div class="py">{{Pinyin}}</div>'
                    '<div class="prompt">Which holiday is this, when is it, and how is it celebrated?</div>'
                    "</div>"
                ),
                "afmt": (
                    '<div class="wrap">'
                    '<div class="kicker">{{Kind}} · {{DaysOff}}</div>'
                    '<div class="zh">{{Zh}}</div>'
                    '<div class="py">{{Pinyin}}</div>'
                    '<div class="en">{{En}}</div>'
                    '<div class="pill-row"><span class="pill">{{DateLabel}}</span></div>'
                    '<hr class="divider">'
                    '<div class="meta-grid"><div>{{Summary}}</div>'
                    '<div><span class="meta-label">Traditional Foods: </span>{{Foods}}</div></div>'
                    '<div class="sig"><strong>Greeting:</strong> {{Greeting}}</div>'
                    "</div>"
                ),
            }
        ],
        css=_LEARN_CSS,
    )


def _menu_model() -> genanki.Model:
    return genanki.Model(
        LEARN_MENU_MODEL_ID,
        "Kuai Learn — Chinese Menu Dish",
        fields=[
            {"name": "Key"},
            {"name": "Restaurant"},
            {"name": "Section"},
            {"name": "Zh"},
            {"name": "Pinyin"},
            {"name": "En"},
            {"name": "Desc"},
            {"name": "Price"},
            {"name": "Tags"},
        ],
        templates=[
            {
                "name": "Menu Chinese -> Dish Meaning",
                "qfmt": (
                    '<div class="wrap">'
                    '<div class="kicker">{{Restaurant}} · {{Section}}</div>'
                    '<div class="zh">{{Zh}}</div>'
                    '<div class="prompt">What dish is this on a Chinese menu?</div>'
                    "</div>"
                ),
                "afmt": (
                    '<div class="wrap">'
                    '<div class="kicker">{{Restaurant}} · {{Section}}</div>'
                    '<div class="zh">{{Zh}}</div>'
                    '<div class="py">{{Pinyin}}</div>'
                    '<div class="en">{{En}}</div>'
                    '<div class="pill-row"><span class="pill">{{Price}}</span><span class="pill">{{Tags}}</span></div>'
                    '<hr class="divider">'
                    '<div class="meta-grid">{{Desc}}</div>'
                    "</div>"
                ),
            }
        ],
        css=_LEARN_CSS,
    )


def _subway_model() -> genanki.Model:
    return genanki.Model(
        LEARN_SUBWAY_MODEL_ID,
        "Kuai Learn — Beijing Subway Line",
        fields=[
            {"name": "Key"},
            {"name": "NameEn"},
            {"name": "Zh"},
            {"name": "Color"},
            {"name": "RouteType"},
            {"name": "Endpoints"},
            {"name": "Fact"},
            {"name": "Interchanges"},
            {"name": "MapSvg"},
        ],
        templates=[
            {
                "name": "Map -> Subway Line & Stops",
                "qfmt": (
                    '<div class="wrap">'
                    '<div class="kicker">Beijing Subway · Identify Line</div>'
                    '{{MapSvg}}'
                    '<div class="prompt">Which line is highlighted? Name its endpoints &amp; key transfers.</div>'
                    "</div>"
                ),
                "afmt": (
                    '<div class="wrap">'
                    '<div class="kicker">Beijing Subway · {{RouteType}}</div>'
                    '{{MapSvg}}'
                    '<div class="zh" style="color:{{Color}}">{{Zh}}</div>'
                    '<div class="en">{{NameEn}}</div>'
                    '<div class="pill-row"><span class="pill">{{Endpoints}}</span></div>'
                    '<hr class="divider">'
                    '<div class="meta-grid"><div>{{Fact}}</div>'
                    '<div><span class="meta-label">Key Transfers: </span>{{Interchanges}}</div></div>'
                    "</div>"
                ),
            },
            {
                "name": "Subway Line Name -> Route & Map",
                "qfmt": (
                    '<div class="wrap">'
                    '<div class="kicker">Beijing Subway · {{RouteType}}</div>'
                    '<div class="zh" style="color:{{Color}}">{{Zh}}</div>'
                    '<div class="en">{{NameEn}}</div>'
                    '<div class="prompt">Where does this line run, and where does it start &amp; end?</div>'
                    "</div>"
                ),
                "afmt": (
                    '<div class="wrap">'
                    '<div class="kicker">Beijing Subway · {{RouteType}}</div>'
                    '{{MapSvg}}'
                    '<div class="zh" style="color:{{Color}}">{{Zh}}</div>'
                    '<div class="en">{{NameEn}}</div>'
                    '<div class="pill-row"><span class="pill">{{Endpoints}}</span></div>'
                    '<hr class="divider">'
                    '<div class="meta-grid"><div>{{Fact}}</div>'
                    '<div><span class="meta-label">Key Transfers: </span>{{Interchanges}}</div></div>'
                    "</div>"
                ),
            },
        ],
        css=_LEARN_CSS,
    )


def _deck_id_for_learn(name: str, fallback: int) -> int:
    digest = hashlib.sha1(f"kuai-learn-deck:{name}".encode("utf-8")).hexdigest()
    return fallback + (int(digest[:6], 16) % 10000)


def build_learn_apkg(category: str, item_ids: Optional[List[str]] = None) -> bytes:
    cat = (category or "").strip().lower()
    filter_set = set(item_ids) if item_ids else None

    if cat == "provinces":
        model = _province_model()
        deck_name = "Kuai Learn::China Provinces"
        deck = genanki.Deck(_deck_id_for_learn(deck_name, LEARN_PROVINCE_DECK_ID), deck_name)
        provinces = get_learn_provinces()
        if filter_set is not None:
            provinces = [p for p in provinces if p["id"] in filter_set]
        for p in provinces:
            cap_label = f"{p['capital_en']} ({p['capital_zh']} · {p['capital_pinyin']})"
            facts_html = (
                '<ul class="facts">'
                + "".join(f"<li>{h}</li>" for h in p["highlights"])
                + "</ul>"
            )
            map_svg = _render_province_svg(p["map_name"])
            note = _LearnNote(
                model=model,
                scope="province",
                fields=[
                    p["id"],
                    map_svg,
                    p["zh"],
                    p["pinyin"],
                    p["en"],
                    p["abbr"],
                    cap_label,
                    p["region"],
                    p["admin_type"],
                    facts_html,
                ],
                tags=["kuai_learn", "china_provinces"],
            )
            deck.add_note(note)
    elif cat == "cities":
        model = _city_model()
        deck_name = "Kuai Learn::China 100 Biggest Cities"
        deck = genanki.Deck(_deck_id_for_learn(deck_name, LEARN_CITY_DECK_ID), deck_name)
        cities = get_learn_cities()
        if filter_set is not None:
            cities = [c for c in cities if c["id"] in filter_set]
        prov_map = {p["id"]: p["map_name"] for p in get_learn_provinces()}
        for c in cities:
            pm = prov_map.get(c["province_id"], "")
            map_svg = _render_city_svg(c["lat"], c["lng"], prov_map_name=pm)
            note = _LearnNote(
                model=model,
                scope="city",
                fields=[
                    c["id"],
                    map_svg,
                    c["zh"],
                    c["pinyin"],
                    c["en"],
                    c["province"],
                    c["region"] or "China",
                    c["fact"],
                ],
                tags=["kuai_learn", "china_cities"],
            )
            deck.add_note(note)
    elif cat == "history":
        model = _history_model()
        deck_name = "Kuai Learn::Chinese History Timeline"
        deck = genanki.Deck(_deck_id_for_learn(deck_name, LEARN_HISTORY_DECK_ID), deck_name)
        events = get_learn_history()
        if filter_set is not None:
            events = [e for e in events if e["id"] in filter_set]
        for ev in events:
            note = _LearnNote(
                model=model,
                scope="history",
                fields=[
                    ev["id"],
                    ev["era"],
                    ev["year_label"],
                    ev["dynasty"],
                    ev["title"],
                    ev["zh"],
                    ev["pinyin"],
                    ev["summary"],
                    ", ".join(ev.get("key_figures") or []),
                    ev["significance"],
                ],
                tags=["kuai_learn", "chinese_history"],
            )
            deck.add_note(note)
    elif cat == "chengyu":
        model = _chengyu_model()
        deck_name = "Kuai Learn::Everyday Chengyu"
        deck = genanki.Deck(_deck_id_for_learn(deck_name, LEARN_CHENGYU_DECK_ID), deck_name)
        items = get_learn_chengyu()
        if filter_set is not None:
            items = [x for x in items if x["id"] in filter_set]
        for cy in items:
            breakdown = " · ".join(
                f"{c['ch']} ({c['py']}: {c['gloss']})" for c in (cy.get("chars") or [])
            )
            note = _LearnNote(
                model=model,
                scope="chengyu",
                fields=[
                    cy["id"],
                    cy.get("theme", "Chengyu"),
                    cy["zh"],
                    cy["pinyin"],
                    cy.get("literal", ""),
                    cy["meaning"],
                    breakdown,
                    cy.get("origin", ""),
                    cy.get("example_zh", ""),
                    cy.get("example_pinyin", ""),
                    cy.get("example_en", ""),
                ],
                tags=["kuai_learn", "chengyu"],
            )
            deck.add_note(note)
    elif cat == "holidays":
        model = _holiday_model()
        deck_name = "Kuai Learn::Chinese Holidays & Festivals"
        deck = genanki.Deck(_deck_id_for_learn(deck_name, LEARN_HOLIDAY_DECK_ID), deck_name)
        items = get_learn_holidays()
        if filter_set is not None:
            items = [x for x in items if x["id"] in filter_set]
        for h in items:
            foods_str = ", ".join(
                f"{fd['zh']} ({fd['en']})" for fd in (h.get("foods") or [])
            )
            greeting_str = f"{h.get('greeting_zh', '')} ({h.get('greeting_pinyin', '')}) — {h.get('greeting_en', '')}"
            note = _LearnNote(
                model=model,
                scope="holiday",
                fields=[
                    h["id"],
                    h.get("kind", "Festival"),
                    h.get("date_label", ""),
                    h.get("days_off", ""),
                    h["zh"],
                    h["pinyin"],
                    h["en"],
                    h.get("summary", ""),
                    foods_str,
                    greeting_str,
                ],
                tags=["kuai_learn", "chinese_holidays"],
            )
            deck.add_note(note)
    elif cat == "menus":
        model = _menu_model()
        deck_name = "Kuai Learn::Chinese Restaurant Menus"
        deck = genanki.Deck(_deck_id_for_learn(deck_name, LEARN_MENU_DECK_ID), deck_name)
        menus = get_learn_menus()
        if filter_set is not None:
            menus = [m for m in menus if m["id"] in filter_set]
        for m in menus:
            for sec in m.get("sections") or []:
                for d in sec.get("dishes") or []:
                    note = _LearnNote(
                        model=model,
                        scope="menu_dish",
                        fields=[
                            f"{m['id']}_{d['zh']}",
                            m["name_en"],
                            f"{sec['title_en']} ({sec['title_zh']})",
                            d["zh"],
                            d["pinyin"],
                            d["en"],
                            d.get("desc", ""),
                            d.get("price", ""),
                            " · ".join(d.get("tags") or []),
                        ],
                        tags=["kuai_learn", "chinese_menu"],
                    )
                    deck.add_note(note)
    elif cat == "subway":
        model = _subway_model()
        deck_name = "Kuai Learn::Beijing Subway Lines"
        deck = genanki.Deck(_deck_id_for_learn(deck_name, LEARN_SUBWAY_DECK_ID), deck_name)
        items = get_learn_subway()
        if filter_set is not None:
            items = [x for x in items if x["id"] in filter_set]
        for ln in items:
            s_st = ln["start_station"]
            e_st = ln["end_station"]
            if ln.get("is_loop"):
                endpoints = f"Loop · Hub: {s_st['zh']} ({s_st['en']})"
                route_type = "Loop Line"
            else:
                endpoints = f"{s_st['zh']} ({s_st['en']}) ↔ {e_st['zh']} ({e_st['en']})"
                route_type = f"{ln['station_count']} Stations"
            xfers = [st for st in ln.get("stations") or [] if st.get("intersections")]
            xfers_str = ", ".join(
                f"{st['zh']} ({'/'.join(x['zh'] for x in st['intersections'])})"
                for st in xfers[:10]
            ) or "Direct route"
            note = _LearnNote(
                model=model,
                scope="subway",
                fields=[
                    ln["id"],
                    ln["name"],
                    ln["zh"],
                    ln["color"],
                    route_type,
                    endpoints,
                    ln.get("fact", ""),
                    xfers_str,
                    _render_subway_svg(ln["id"]),
                ],
                tags=["kuai_learn", "beijing_subway"],
            )
            deck.add_note(note)
    else:
        raise ValueError(f"Unknown learn category: {category}")

    if not deck.notes:
        raise ValueError("No items matched for export.")

    with tempfile.NamedTemporaryFile(suffix=".apkg", delete=False) as tmp:
        tmp_path = tmp.name
    try:
        genanki.Package(deck).write_to_file(tmp_path)
        with open(tmp_path, "rb") as f:
            return f.read()
    finally:
        if os.path.exists(tmp_path):
            try:
                os.remove(tmp_path)
            except OSError:
                pass

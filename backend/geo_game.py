"""
Multiplayer China Geography & Trivia Game engine (Cities, Provinces & Chinese History/Culture).
Supports:
- Shareable room links across devices (up to 16 players or solo)
- Configurable round counts (5..30), location mode, optional per-round timer, and toggleable trivia rounds
- Accurate province border-distance scoring (inside province = full 5,000 pts; outside = distance to closest border)
- Haversine distance scoring for cities
- Single-choice Chinese history & culture trivia rounds
- Live round reveals and end-of-game evaluation
"""

import json
import math
import os
import random
import time
import uuid
from typing import Any, Dict, List, Optional, Tuple

import httpx
from cedict import cedict
from services import CJK_RE, _call_ai_json, to_simplified

PLAYER_COLORS = [
    "#0071e3",  # Apple Blue
    "#ff375f",  # Pink / Red
    "#30d158",  # Green
    "#ff9f0a",  # Orange
    "#bf5af2",  # Purple
    "#64d2ff",  # Cyan
    "#ffd60a",  # Yellow
    "#ff6961",  # Coral
]

# 34 Provincial-level divisions (center coordinates + map_prefix matching chinaMap.json)
PROVINCES: List[Dict[str, Any]] = [
    {"id": "p_bj", "type": "province", "zh": "北京", "pinyin": "Běijīng", "en": "Beijing", "lat": 39.9042, "lng": 116.4074, "region": "North China", "fact": "China's capital, home to the Forbidden City and Great Wall."},
    {"id": "p_sh", "type": "province", "zh": "上海", "pinyin": "Shànghǎi", "en": "Shanghai", "lat": 31.2304, "lng": 121.4737, "region": "East China", "fact": "Global financial hub at the mouth of the Yangtze River."},
    {"id": "p_tj", "type": "province", "zh": "天津", "pinyin": "Tiānjīn", "en": "Tianjin", "lat": 39.0842, "lng": 117.2009, "region": "North China", "fact": "Major northern port municipality bordering Beijing."},
    {"id": "p_cq", "type": "province", "zh": "重庆", "pinyin": "Chóngqìng", "en": "Chongqing", "lat": 29.5630, "lng": 106.5516, "region": "Southwest", "fact": "Mountainous metropolis famous for spicy hotpot and steep monorails."},
    {"id": "p_gd", "type": "province", "zh": "广东", "pinyin": "Guǎngdōng", "en": "Guangdong", "lat": 23.3790, "lng": 113.7633, "region": "South China", "fact": "Birthplace of Cantonese cuisine and the Pearl River Delta."},
    {"id": "p_js", "type": "province", "zh": "江苏", "pinyin": "Jiāngsū", "en": "Jiangsu", "lat": 32.9711, "lng": 119.4550, "region": "East China", "fact": "Known for classical Suzhou gardens and ancient Nanjing."},
    {"id": "p_zj", "type": "province", "zh": "浙江", "pinyin": "Zhèjiāng", "en": "Zhejiang", "lat": 29.1832, "lng": 120.0934, "region": "East China", "fact": "Home to Hangzhou's West Lake and Longjing tea."},
    {"id": "p_sd", "type": "province", "zh": "山东", "pinyin": "Shāndōng", "en": "Shandong", "lat": 36.3427, "lng": 118.1498, "region": "East China", "fact": "Birthplace of Confucius and Mount Tai."},
    {"id": "p_sc", "type": "province", "zh": "四川", "pinyin": "Sìchuān", "en": "Sichuan", "lat": 30.6171, "lng": 102.7103, "region": "Southwest", "fact": "Land of giant pandas, Jiuzhaigou, and mala spice."},
    {"id": "p_hb", "type": "province", "zh": "湖北", "pinyin": "Húběi", "en": "Hubei", "lat": 30.9756, "lng": 112.2707, "region": "Central China", "fact": "Home to Wuhan and the Three Gorges Dam."},
    {"id": "p_hn", "type": "province", "zh": "湖南", "pinyin": "Húnán", "en": "Hunan", "lat": 27.6104, "lng": 111.7088, "region": "Central China", "fact": "Famous for Zhangjiajie sandstone pillars and fiery Xiang cuisine."},
    {"id": "p_ha", "type": "province", "zh": "河南", "pinyin": "Hénán", "en": "Henan", "lat": 33.8820, "lng": 113.6140, "region": "Central China", "fact": "Cradle of Chinese civilization, home to Shaolin Temple."},
    {"id": "p_he", "type": "province", "zh": "河北", "pinyin": "Héběi", "en": "Hebei", "lat": 38.0428, "lng": 115.4646, "region": "North China", "fact": "Surrounds Beijing and Tianjin, spanning coast to grassland."},
    {"id": "p_fj", "type": "province", "zh": "福建", "pinyin": "Fújiàn", "en": "Fujian", "lat": 26.0789, "lng": 117.9874, "region": "East China", "fact": "Coastal province known for oolong tea and round Tulou houses."},
    {"id": "p_ah", "type": "province", "zh": "安徽", "pinyin": "Ānhuī", "en": "Anhui", "lat": 31.8257, "lng": 117.2264, "region": "East China", "fact": "Home to the misty peaks of Huangshan (Yellow Mountain)."},
    {"id": "p_sn", "type": "province", "zh": "陕西", "pinyin": "Shǎnxī", "en": "Shaanxi", "lat": 35.1917, "lng": 108.8701, "region": "Northwest", "fact": "Starting point of the Silk Road and home to the Terracotta Army."},
    {"id": "p_ln", "type": "province", "zh": "辽宁", "pinyin": "Liáoníng", "en": "Liaoning", "lat": 41.2956, "lng": 122.6085, "region": "Northeast", "fact": "Southernmost province of Dongbei, home to Shenyang and Dalian."},
    {"id": "p_jx", "type": "province", "zh": "江西", "pinyin": "Jiāngxī", "en": "Jiangxi", "lat": 27.6140, "lng": 115.7221, "region": "East China", "fact": "Famous for Jingdezhen porcelain and Mount Lu."},
    {"id": "p_yn", "type": "province", "zh": "云南", "pinyin": "Yúnnán", "en": "Yunnan", "lat": 24.9750, "lng": 101.4870, "region": "Southwest", "fact": "China's most ethnically diverse province, famous for Pu'er tea."},
    {"id": "p_gx", "type": "province", "zh": "广西", "pinyin": "Guǎngxī", "en": "Guangxi", "lat": 23.8298, "lng": 108.7881, "region": "South China", "fact": "Renowned for Guilin's dramatic karst mountains and Li River."},
    {"id": "p_sx", "type": "province", "zh": "山西", "pinyin": "Shānxī", "en": "Shanxi", "lat": 37.5777, "lng": 112.2922, "region": "North China", "fact": "Known for Pingyao Ancient City, Yungang Grottoes, and noodles."},
    {"id": "p_gz", "type": "province", "zh": "贵州", "pinyin": "Guìzhōu", "en": "Guizhou", "lat": 26.8154, "lng": 106.8748, "region": "Southwest", "fact": "Mountainous karst region famous for Moutai baijiu and waterfalls."},
    {"id": "p_hl", "type": "province", "zh": "黑龙江", "pinyin": "Hēilóngjiāng", "en": "Heilongjiang", "lat": 47.8620, "lng": 127.7615, "region": "Northeast", "fact": "China's northernmost province, famous for Harbin's Ice Festival."},
    {"id": "p_jl", "type": "province", "zh": "吉林", "pinyin": "Jílín", "en": "Jilin", "lat": 43.6661, "lng": 126.1923, "region": "Northeast", "fact": "Home to Changbai Mountain and Heaven Lake."},
    {"id": "p_gs", "type": "province", "zh": "甘肃", "pinyin": "Gānsù", "en": "Gansu", "lat": 37.8260, "lng": 100.9317, "region": "Northwest", "fact": "Hexi Corridor along the Silk Road, home to Dunhuang Mogao Caves."},
    {"id": "p_nm", "type": "province", "zh": "内蒙古", "pinyin": "Nèi Měnggǔ", "en": "Inner Mongolia", "lat": 43.3782, "lng": 113.9448, "region": "North China", "fact": "Vast grasslands and deserts stretching across northern China."},
    {"id": "p_xj", "type": "province", "zh": "新疆", "pinyin": "Xīnjiāng", "en": "Xinjiang", "lat": 41.1129, "lng": 85.2401, "region": "Northwest", "fact": "China's largest region, famed for Tianshan peaks and Silk Road oases."},
    {"id": "p_xz", "type": "province", "zh": "西藏", "pinyin": "Xīzàng", "en": "Tibet (Xizang)", "lat": 31.4922, "lng": 88.4469, "region": "Southwest", "fact": "Roof of the world on the Tibetan Plateau, home to the Potala Palace."},
    {"id": "p_qh", "type": "province", "zh": "青海", "pinyin": "Qīnghǎi", "en": "Qinghai", "lat": 35.7452, "lng": 95.9956, "region": "Northwest", "fact": "Source of the Yangtze and Yellow Rivers, named after Qinghai Lake."},
    {"id": "p_nx", "type": "province", "zh": "宁夏", "pinyin": "Níngxià", "en": "Ningxia", "lat": 37.2692, "lng": 106.1655, "region": "Northwest", "fact": "Yellow River oasis famous for goji berries and Helan Mountain wine."},
    {"id": "p_hi", "type": "province", "zh": "海南", "pinyin": "Hǎinán", "en": "Hainan", "lat": 19.1959, "lng": 109.7453, "region": "South China", "fact": "Tropical island province known as China's Hawaii."},
    {"id": "p_tw", "type": "province", "zh": "台湾", "pinyin": "Táiwān", "en": "Taiwan", "lat": 23.6978, "lng": 120.9605, "region": "East", "fact": "Mountainous island famous for night markets, Alishan, and bubble tea."},
    {"id": "p_hk", "type": "province", "zh": "香港", "pinyin": "Xiānggǎng", "en": "Hong Kong", "lat": 22.3193, "lng": 114.1694, "region": "South China", "fact": "Iconic Victoria Harbour skyline and dim sum capital."},
    {"id": "p_mo", "type": "province", "zh": "澳门", "pinyin": "Àomén", "en": "Macau", "lat": 22.1987, "lng": 113.5439, "region": "South China", "fact": "Blend of Cantonese and Portuguese heritage across the Pearl River estuary."},
]

# 56 Major & Cultural Chinese Cities
CITIES: List[Dict[str, Any]] = [
    {"id": "c_cd", "type": "city", "zh": "成都", "pinyin": "Chéngdū", "en": "Chengdu", "province": "Sichuan", "lat": 30.5728, "lng": 104.0668, "fact": "Laid-back tea-house capital and home to the Panda Base."},
    {"id": "c_xa", "type": "city", "zh": "西安", "pinyin": "Xī'ān", "en": "Xi'an", "province": "Shaanxi", "lat": 34.3416, "lng": 108.9398, "fact": "Ancient Tang Dynasty capital with the Terracotta Warriors."},
    {"id": "c_hz", "type": "city", "zh": "杭州", "pinyin": "Hángzhōu", "en": "Hangzhou", "province": "Zhejiang", "lat": 30.2741, "lng": 120.1551, "fact": "Scenic West Lake city and major Chinese tech hub."},
    {"id": "c_nj", "type": "city", "zh": "南京", "pinyin": "Nánjīng", "en": "Nanjing", "province": "Jiangsu", "lat": 32.0603, "lng": 118.7969, "fact": "Historic capital of six dynasties along the Yangtze River."},
    {"id": "c_wh", "type": "city", "zh": "武汉", "pinyin": "Wǔhàn", "en": "Wuhan", "province": "Hubei", "lat": 30.5928, "lng": 114.3055, "fact": "Central China crossroads famous for Yellow Crane Tower and hot dry noodles."},
    {"id": "c_gz", "type": "city", "zh": "广州", "pinyin": "Guǎngzhōu", "en": "Guangzhou", "province": "Guangdong", "lat": 23.1291, "lng": 113.2644, "fact": "Canton Tower skyline and historic heart of Cantonese food."},
    {"id": "c_sz", "type": "city", "zh": "深圳", "pinyin": "Shēnzhèn", "en": "Shenzhen", "province": "Guangdong", "lat": 22.5431, "lng": 114.0579, "fact": "China's Silicon Valley right across the border from Hong Kong."},
    {"id": "c_su", "type": "city", "zh": "苏州", "pinyin": "Sūzhōu", "en": "Suzhou", "province": "Jiangsu", "lat": 31.2989, "lng": 120.5853, "fact": "Venice of the East, renowned for canals, silk, and gardens."},
    {"id": "c_qd", "type": "city", "zh": "青岛", "pinyin": "Qīngdǎo", "en": "Qingdao", "province": "Shandong", "lat": 36.0671, "lng": 120.3826, "fact": "Coastal city famous for Tsingtao Beer and red-roofed architecture."},
    {"id": "c_dl", "type": "city", "zh": "大连", "pinyin": "Dàlián", "en": "Dalian", "province": "Liaoning", "lat": 38.9140, "lng": 121.6147, "fact": "Peninsula port city on the Yellow Sea known for seafood and trams."},
    {"id": "c_hrb", "type": "city", "zh": "哈尔滨", "pinyin": "Hā'ěrbīn", "en": "Harbin", "province": "Heilongjiang", "lat": 45.8038, "lng": 126.5349, "fact": "Ice City famous for its giant winter snow sculptures and Russian churches."},
    {"id": "c_sy", "type": "city", "zh": "沈阳", "pinyin": "Shěnyáng", "en": "Shenyang", "province": "Liaoning", "lat": 41.8057, "lng": 123.4315, "fact": "Early Qing Dynasty capital and Northeast China's largest city."},
    {"id": "c_km", "type": "city", "zh": "昆明", "pinyin": "Kūnmíng", "en": "Kunming", "province": "Yunnan", "lat": 25.0389, "lng": 102.7183, "fact": "The Spring City, blessed with mild weather year-round."},
    {"id": "c_xm", "type": "city", "zh": "厦门", "pinyin": "Xiàmén", "en": "Xiamen", "province": "Fujian", "lat": 24.4798, "lng": 118.0894, "fact": "Breezy coastal city famous for car-free Gulangyu Island."},
    {"id": "c_cs", "type": "city", "zh": "长沙", "pinyin": "Chángshā", "en": "Changsha", "province": "Hunan", "lat": 28.2282, "lng": 112.9388, "fact": "Lively Xiang River city famous for stinky tofu and late-night eats."},
    {"id": "c_zz", "type": "city", "zh": "郑州", "pinyin": "Zhèngzhōu", "en": "Zhengzhou", "province": "Henan", "lat": 34.7466, "lng": 113.6254, "fact": "Major railway hub in the Central Plains near the Yellow River."},
    {"id": "c_jn", "type": "city", "zh": "济南", "pinyin": "Jǐnán", "en": "Jinan", "province": "Shandong", "lat": 36.6512, "lng": 117.1201, "fact": "City of Springs, dotted with natural artesian pools."},
    {"id": "c_fz", "type": "city", "zh": "福州", "pinyin": "Fúzhōu", "en": "Fuzhou", "province": "Fujian", "lat": 26.0745, "lng": 119.2965, "fact": "Banyan-tree capital of Fujian along the Min River."},
    {"id": "c_hf", "type": "city", "zh": "合肥", "pinyin": "Héféi", "en": "Hefei", "province": "Anhui", "lat": 31.8206, "lng": 117.2272, "fact": "Fast-growing science and research capital of Anhui."},
    {"id": "c_nc", "type": "city", "zh": "南昌", "pinyin": "Nánchāng", "en": "Nanchang", "province": "Jiangxi", "lat": 28.6829, "lng": 115.8582, "fact": "Home to the historic Tengwang Pavilion overlooking the Gan River."},
    {"id": "c_gy", "type": "city", "zh": "贵阳", "pinyin": "Guìyáng", "en": "Guiyang", "province": "Guizhou", "lat": 26.6470, "lng": 106.6302, "fact": "Cool mountain capital known as China's big-data valley."},
    {"id": "c_nn", "type": "city", "zh": "南宁", "pinyin": "Nánníng", "en": "Nanning", "province": "Guangxi", "lat": 22.8170, "lng": 108.3665, "fact": "Green City of southern China and gateway to ASEAN."},
    {"id": "c_lz", "type": "city", "zh": "兰州", "pinyin": "Lánzhōu", "en": "Lanzhou", "province": "Gansu", "lat": 36.0611, "lng": 103.8343, "fact": "Yellow River valley city world-famous for hand-pulled beef noodles."},
    {"id": "c_ur", "type": "city", "zh": "乌鲁木齐", "pinyin": "Wūlǔmùqí", "en": "Urumqi", "province": "Xinjiang", "lat": 43.8256, "lng": 87.6168, "fact": "Major city farthest from any ocean on Earth, beneath the Tianshan range."},
    {"id": "c_ls", "type": "city", "zh": "拉萨", "pinyin": "Lāsà", "en": "Lhasa", "province": "Tibet", "lat": 29.6500, "lng": 91.1000, "fact": "High-altitude City of Sunlight at 3,650 m, home to the Potala Palace."},
    {"id": "c_xn", "type": "city", "zh": "西宁", "pinyin": "Xīníng", "en": "Xining", "province": "Qinghai", "lat": 36.6171, "lng": 101.7782, "fact": "Gateway to the Tibetan Plateau and Qinghai Lake."},
    {"id": "c_yc", "type": "city", "zh": "银川", "pinyin": "Yínchuān", "en": "Yinchuan", "province": "Ningxia", "lat": 38.4872, "lng": 106.2309, "fact": "Ancient Western Xia capital nestled between desert and Yellow River."},
    {"id": "c_hh", "type": "city", "zh": "呼和浩特", "pinyin": "Hūhéhàotè", "en": "Hohhot", "province": "Inner Mongolia", "lat": 40.8424, "lng": 111.7490, "fact": "Blue City of Inner Mongolia, famous for dairy and grassland culture."},
    {"id": "c_hk", "type": "city", "zh": "海口", "pinyin": "Hǎikǒu", "en": "Haikou", "province": "Hainan", "lat": 20.0440, "lng": 110.1999, "fact": "Coconut-lined port capital on Hainan's northern coast."},
    {"id": "c_sanya", "type": "city", "zh": "三亚", "pinyin": "Sānyà", "en": "Sanya", "province": "Hainan", "lat": 18.2528, "lng": 109.5119, "fact": "Southernmost tropical beach resort city in China."},
    {"id": "c_gl", "type": "city", "zh": "桂林", "pinyin": "Guìlín", "en": "Guilin", "province": "Guangxi", "lat": 25.2736, "lng": 110.2900, "fact": "Iconic limestone karst peaks featured on the 20 RMB banknote."},
    {"id": "c_lj", "type": "city", "zh": "丽江", "pinyin": "Lìjiāng", "en": "Lijiang", "province": "Yunnan", "lat": 26.8721, "lng": 100.2299, "fact": "UNESCO cobble-stone Old Town under Jade Dragon Snow Mountain."},
    {"id": "c_dali", "type": "city", "zh": "大理", "pinyin": "Dàlǐ", "en": "Dali", "province": "Yunnan", "lat": 25.6065, "lng": 100.2676, "fact": "Artistic lakeside town tucked between Erhai Lake and Cangshan peaks."},
    {"id": "c_ly", "type": "city", "zh": "洛阳", "pinyin": "Luòyáng", "en": "Luoyang", "province": "Henan", "lat": 34.6197, "lng": 112.4540, "fact": "Ancient capital famous for Longmen Grottoes and spring peonies."},
    {"id": "c_nb", "type": "city", "zh": "宁波", "pinyin": "Níngbō", "en": "Ningbo", "province": "Zhejiang", "lat": 29.8683, "lng": 121.5440, "fact": "One of the world's busiest seaports across Hangzhou Bay from Shanghai."},
    {"id": "c_wz", "type": "city", "zh": "温州", "pinyin": "Wēnzhōu", "en": "Wenzhou", "province": "Zhejiang", "lat": 27.9943, "lng": 120.6994, "fact": "Entrepreneurial coastal city with a famously distinct dialect."},
    {"id": "c_zh", "type": "city", "zh": "珠海", "pinyin": "Zhūhǎi", "en": "Zhuhai", "province": "Guangdong", "lat": 22.2710, "lng": 113.5767, "fact": "Seaside resort city bordering Macau, linked to Hong Kong by bridge."},
    {"id": "c_fs", "type": "city", "zh": "佛山", "pinyin": "Fóshān", "en": "Foshan", "province": "Guangdong", "lat": 23.0215, "lng": 113.1214, "fact": "Birthplace of Wing Chun kung fu and Bruce Lee's ancestral home."},
    {"id": "c_wx", "type": "city", "zh": "无锡", "pinyin": "Wúxī", "en": "Wuxi", "province": "Jiangsu", "lat": 31.4912, "lng": 120.3119, "fact": "Taihu Lake city known for sweet spare ribs and Grand Canal heritage."},
    {"id": "c_cc", "type": "city", "zh": "长春", "pinyin": "Chángchūn", "en": "Changchun", "province": "Jilin", "lat": 43.8171, "lng": 125.3235, "fact": "Cradle of China's automotive and film industries."},
    {"id": "c_ty", "type": "city", "zh": "太原", "pinyin": "Tàiyuán", "en": "Taiyuan", "province": "Shanxi", "lat": 37.8706, "lng": 112.5489, "fact": "2,500-year-old Fen River city famed for aged vinegar and noodles."},
    {"id": "c_sjz", "type": "city", "zh": "石家庄", "pinyin": "Shíjiāzhuāng", "en": "Shijiazhuang", "province": "Hebei", "lat": 38.0428, "lng": 114.5149, "fact": "Capital of Hebei at the foot of the Taihang Mountains."},
    {"id": "c_qz", "type": "city", "zh": "泉州", "pinyin": "Quánzhōu", "en": "Quanzhou", "province": "Fujian", "lat": 24.8741, "lng": 118.6757, "fact": "UNESCO Maritime Silk Road port visited by Marco Polo."},
    {"id": "c_dh", "type": "city", "zh": "敦煌", "pinyin": "Dūnhuáng", "en": "Dunhuang", "province": "Gansu", "lat": 40.1421, "lng": 94.6620, "fact": "Desert oasis with Crescent Lake and the ancient Mogao Buddhist caves."},
    {"id": "c_ks", "type": "city", "zh": "喀什", "pinyin": "Kāshí", "en": "Kashgar", "province": "Xinjiang", "lat": 39.4677, "lng": 75.9938, "fact": "Historic westernmost Silk Road bazaar city near the Pamir Mountains."},
    {"id": "c_zjj", "type": "city", "zh": "张家界", "pinyin": "Zhāngjiājiè", "en": "Zhangjiajie", "province": "Hunan", "lat": 29.1171, "lng": 110.4792, "fact": "Towering quartz-sandstone pillars that inspired Avatar's floating peaks."},
    {"id": "c_hs", "type": "city", "zh": "黄山", "pinyin": "Huángshān", "en": "Huangshan", "province": "Anhui", "lat": 29.7147, "lng": 118.3375, "fact": "Gateway city to the iconic pine-crowned Yellow Mountains."},
    {"id": "c_tp", "type": "city", "zh": "台北", "pinyin": "Táiběi", "en": "Taipei", "province": "Taiwan", "lat": 25.0330, "lng": 121.5654, "fact": "Bustling metropolis known for Taipei 101 and night markets."},
    {"id": "c_dg", "type": "city", "zh": "东莞", "pinyin": "Dōngguǎn", "en": "Dongguan", "province": "Guangdong", "lat": 23.0207, "lng": 113.7518, "fact": "Manufacturing powerhouse between Guangzhou and Shenzhen."},
    {"id": "c_yt", "type": "city", "zh": "烟台", "pinyin": "Yāntái", "en": "Yantai", "province": "Shandong", "lat": 37.4638, "lng": 121.4479, "fact": "Coastal wine-making city on the Shandong Peninsula."},
    {"id": "c_kf", "type": "city", "zh": "开封", "pinyin": "Kāifēng", "en": "Kaifeng", "province": "Henan", "lat": 34.7972, "lng": 114.3076, "fact": "Song Dynasty capital famous for soup dumplings and night markets."},
    {"id": "c_yz", "type": "city", "zh": "扬州", "pinyin": "Yángzhōu", "en": "Yangzhou", "province": "Jiangsu", "lat": 32.3942, "lng": 119.4129, "fact": "Grand Canal city famous for Yangzhou fried rice and Slender West Lake."},
    {"id": "c_sx", "type": "city", "zh": "绍兴", "pinyin": "Shàoxīng", "en": "Shaoxing", "province": "Zhejiang", "lat": 30.0303, "lng": 120.5802, "fact": "Canal town famous for yellow rice wine and writer Lu Xun."},
    {"id": "c_jdz", "type": "city", "zh": "景德镇", "pinyin": "Jǐngdézhèn", "en": "Jingdezhen", "province": "Jiangxi", "lat": 29.2688, "lng": 117.1784, "fact": "Porcelain Capital of the world for over a thousand years."},
    {"id": "c_bj", "type": "city", "zh": "北京", "pinyin": "Běijīng", "en": "Beijing", "province": "Beijing", "lat": 39.9042, "lng": 116.4074, "fact": "Imperial capital of the Forbidden City, hutongs, and roast duck."},
    {"id": "c_sh", "type": "city", "zh": "上海", "pinyin": "Shànghǎi", "en": "Shanghai", "province": "Shanghai", "lat": 31.2304, "lng": 121.4737, "fact": "The Bund, Pudong skyline, and xiaolongbao soup dumplings."},
    {"id": "c_tj", "type": "city", "zh": "天津", "pinyin": "Tiānjīn", "en": "Tianjin", "province": "Tianjin", "lat": 39.0842, "lng": 117.2009, "fact": "Northern coastal metropolis famous for European concessions and Goubuli baozi."},
    {"id": "c_cq", "type": "city", "zh": "重庆", "pinyin": "Chóngqìng", "en": "Chongqing", "province": "Chongqing", "lat": 29.5630, "lng": 106.5516, "fact": "Sprawling mountain megacity at the confluence of the Yangtze and Jialing rivers."},
    {"id": "c_ts", "type": "city", "zh": "唐山", "pinyin": "Tángshān", "en": "Tangshan", "province": "Hebei", "lat": 39.6309, "lng": 118.1802, "fact": "Major industrial and port city east of Beijing on the Bohai Sea."},
    {"id": "c_bd", "type": "city", "zh": "保定", "pinyin": "Bǎodìng", "en": "Baoding", "province": "Hebei", "lat": 38.8738, "lng": 115.4648, "fact": "Historic Hebei city south of Beijing known for donkey burgers and Baoding balls."},
    {"id": "c_hd", "type": "city", "zh": "邯郸", "pinyin": "Hándān", "en": "Handan", "province": "Hebei", "lat": 36.6256, "lng": 114.5391, "fact": "Ancient capital of the State of Zhao, birthplace of hundreds of Chinese idioms."},
    {"id": "c_lf", "type": "city", "zh": "廊坊", "pinyin": "Lángfāng", "en": "Langfang", "province": "Hebei", "lat": 39.5380, "lng": 116.6838, "fact": "Fast-growing commuter and tech corridor between Beijing and Tianjin."},
    {"id": "c_wf", "type": "city", "zh": "潍坊", "pinyin": "Wéifāng", "en": "Weifang", "province": "Shandong", "lat": 36.7069, "lng": 119.1619, "fact": "Kite Capital of the World, hosting an international kite festival every spring."},
    {"id": "c_lyi", "type": "city", "zh": "临沂", "pinyin": "Línyí", "en": "Linyi", "province": "Shandong", "lat": 35.1047, "lng": 118.3564, "fact": "Shandong's most populous prefecture and a massive wholesale logistics hub."},
    {"id": "c_zb", "type": "city", "zh": "淄博", "pinyin": "Zībó", "en": "Zibo", "province": "Shandong", "lat": 36.8135, "lng": 118.0550, "fact": "Ancient Qi capital that went viral nationwide for its charcoal street BBQ."},
    {"id": "c_jng", "type": "city", "zh": "济宁", "pinyin": "Jǐníng", "en": "Jining", "province": "Shandong", "lat": 35.4149, "lng": 116.5871, "fact": "Grand Canal hub encompassing Qufu, the birthplace of Confucius."},
    {"id": "c_whi", "type": "city", "zh": "威海", "pinyin": "Wēihǎi", "en": "Weihai", "province": "Shandong", "lat": 37.5131, "lng": 122.1204, "fact": "Clean coastal city at the eastern tip of the Shandong Peninsula."},
    {"id": "c_xz", "type": "city", "zh": "徐州", "pinyin": "Xúzhōu", "en": "Xuzhou", "province": "Jiangsu", "lat": 34.2058, "lng": 117.2841, "fact": "Strategic railway crossroads and ancestral home of the Han Dynasty founder."},
    {"id": "c_cz", "type": "city", "zh": "常州", "pinyin": "Chángzhōu", "en": "Changzhou", "province": "Jiangsu", "lat": 31.8112, "lng": 119.9741, "fact": "Yangtze Delta manufacturing hub between Nanjing and Shanghai."},
    {"id": "c_nt", "type": "city", "zh": "南通", "pinyin": "Nántōng", "en": "Nantong", "province": "Jiangsu", "lat": 31.9802, "lng": 120.8943, "fact": "River-and-sea port directly across the Yangtze from Shanghai."},
    {"id": "c_ych", "type": "city", "zh": "盐城", "pinyin": "Yánchéng", "en": "Yancheng", "province": "Jiangsu", "lat": 33.3474, "lng": 120.1636, "fact": "Coastal wetland city famed for red-crowned cranes and historic salt flats."},
    {"id": "c_jx", "type": "city", "zh": "嘉兴", "pinyin": "Jiāxīng", "en": "Jiaxing", "province": "Zhejiang", "lat": 30.7461, "lng": 120.7555, "fact": "Canal-town city between Shanghai and Hangzhou, home to Wuzhen."},
    {"id": "c_tz", "type": "city", "zh": "台州", "pinyin": "Tāizhōu", "en": "Taizhou", "province": "Zhejiang", "lat": 28.6564, "lng": 121.4208, "fact": "Coastal Zhejiang city known for private industry and Tiantai Mountain."},
    {"id": "c_jh", "type": "city", "zh": "金华", "pinyin": "Jīnhuá", "en": "Jinhua", "province": "Zhejiang", "lat": 29.0791, "lng": 119.6474, "fact": "Famous for dry-cured Jinhua ham and Yiwu's global small-commodities market."},
    {"id": "c_hzh", "type": "city", "zh": "湖州", "pinyin": "Húzhōu", "en": "Huzhou", "province": "Zhejiang", "lat": 30.8943, "lng": 120.0868, "fact": "Southern shore of Taihu Lake, historic center of silk and calligraphy brushes."},
    {"id": "c_zzh", "type": "city", "zh": "漳州", "pinyin": "Zhāngzhōu", "en": "Zhangzhou", "province": "Fujian", "lat": 24.5130, "lng": 117.6471, "fact": "Southern Fujian coastal city known for daffodils, tea, and Tulou earth buildings."},
    {"id": "c_pt", "type": "city", "zh": "莆田", "pinyin": "Pútián", "en": "Putian", "province": "Fujian", "lat": 25.4541, "lng": 119.0078, "fact": "Coastal Fujian city, ancestral home of sea-goddess Mazu."},
    {"id": "c_whu", "type": "city", "zh": "芜湖", "pinyin": "Wúhú", "en": "Wuhu", "province": "Anhui", "lat": 31.3529, "lng": 118.4331, "fact": "Major Yangtze port city in Anhui, home to automaker Chery."},
    {"id": "c_gzh", "type": "city", "zh": "赣州", "pinyin": "Gànzhōu", "en": "Ganzhou", "province": "Jiangxi", "lat": 25.8318, "lng": 114.9336, "fact": "Southern Jiangxi city famed for Song Dynasty walls and navel oranges."},
    {"id": "c_jj", "type": "city", "zh": "九江", "pinyin": "Jiǔjiāng", "en": "Jiujiang", "province": "Jiangxi", "lat": 29.7051, "lng": 116.0019, "fact": "Yangtze port beside Poyang Lake and the misty peaks of Mount Lu."},
    {"id": "c_ycg", "type": "city", "zh": "宜昌", "pinyin": "Yíchāng", "en": "Yichang", "province": "Hubei", "lat": 30.6919, "lng": 111.2865, "fact": "Gateway to the Three Gorges Dam along the Yangtze River."},
    {"id": "c_xy", "type": "city", "zh": "襄阳", "pinyin": "Xiāngyáng", "en": "Xiangyang", "province": "Hubei", "lat": 32.0089, "lng": 112.1224, "fact": "Storied Han River fortress city famous from Romance of the Three Kingdoms."},
    {"id": "c_zhz", "type": "city", "zh": "株洲", "pinyin": "Zhūzhōu", "en": "Zhuzhou", "province": "Hunan", "lat": 27.8274, "lng": 113.1338, "fact": "China's electric locomotive manufacturing hub south of Changsha."},
    {"id": "c_hy", "type": "city", "zh": "衡阳", "pinyin": "Héngyáng", "en": "Hengyang", "province": "Hunan", "lat": 26.8938, "lng": 112.5719, "fact": "Southern Hunan rail hub at the foot of sacred Mount Heng."},
    {"id": "c_yy", "type": "city", "zh": "岳阳", "pinyin": "Yuèyáng", "en": "Yueyang", "province": "Hunan", "lat": 29.3571, "lng": 113.1289, "fact": "Dongting Lake city famed for the poetic Yueyang Tower."},
    {"id": "c_ny", "type": "city", "zh": "南阳", "pinyin": "Nányáng", "en": "Nanyang", "province": "Henan", "lat": 32.9907, "lng": 112.5283, "fact": "Populous Henan basin city where Zhuge Liang lived before joining Liu Bei."},
    {"id": "c_xx", "type": "city", "zh": "新乡", "pinyin": "Xīnxiāng", "en": "Xinxiang", "province": "Henan", "lat": 35.3030, "lng": 113.9268, "fact": "Northern Henan industrial city near the Taihang Mountains."},
    {"id": "c_ay", "type": "city", "zh": "安阳", "pinyin": "Ānyáng", "en": "Anyang", "province": "Henan", "lat": 36.0976, "lng": 114.3928, "fact": "Site of Yin Xu, the Shang Dynasty capital where oracle bones were unearthed."},
    {"id": "c_my", "type": "city", "zh": "绵阳", "pinyin": "Miányáng", "en": "Mianyang", "province": "Sichuan", "lat": 31.4675, "lng": 104.6791, "fact": "Sichuan's second-largest city and China's official Science and Technology City."},
    {"id": "c_yb", "type": "city", "zh": "宜宾", "pinyin": "Yíbīn", "en": "Yibin", "province": "Sichuan", "lat": 28.7518, "lng": 104.6434, "fact": "First City on the Yangtze, home to Wuliangye baijiu and Shunan Bamboo Sea."},
    {"id": "c_zy", "type": "city", "zh": "遵义", "pinyin": "Zūnyì", "en": "Zunyi", "province": "Guizhou", "lat": 27.7257, "lng": 106.9274, "fact": "Historic Long March city and home region of famous Moutai liquor."},
    {"id": "c_lzh", "type": "city", "zh": "柳州", "pinyin": "Liǔzhōu", "en": "Liuzhou", "province": "Guangxi", "lat": 24.3264, "lng": 109.4281, "fact": "Industrial river city world-famous for pungent luosifen snail rice noodles."},
    {"id": "c_st", "type": "city", "zh": "汕头", "pinyin": "Shàntóu", "en": "Shantou", "province": "Guangdong", "lat": 23.3541, "lng": 116.6819, "fact": "Teochew coastal port and one of China's original Special Economic Zones."},
    {"id": "c_huiz", "type": "city", "zh": "惠州", "pinyin": "Huìzhōu", "en": "Huizhou", "province": "Guangdong", "lat": 23.1118, "lng": 114.4162, "fact": "Greater Bay Area city east of Shenzhen known for its own West Lake."},
    {"id": "c_zs", "type": "city", "zh": "中山", "pinyin": "Zhōngshān", "en": "Zhongshan", "province": "Guangdong", "lat": 22.5176, "lng": 113.3928, "fact": "Pearl River Delta city named after Sun Yat-sen, born here in 1866."},
    {"id": "c_jm", "type": "city", "zh": "江门", "pinyin": "Jiāngmén", "en": "Jiangmen", "province": "Guangdong", "lat": 22.5787, "lng": 113.0819, "fact": "Ancestral hometown of millions of overseas Chinese, famed for Kaiping Diaolou."},
    {"id": "c_zj", "type": "city", "zh": "湛江", "pinyin": "Zhànjiāng", "en": "Zhanjiang", "province": "Guangdong", "lat": 21.2707, "lng": 110.3594, "fact": "Deep-water port on the Leizhou Peninsula famous for grilled oysters."},
    {"id": "c_bt", "type": "city", "zh": "包头", "pinyin": "Bāotóu", "en": "Baotou", "province": "Inner Mongolia", "lat": 40.6574, "lng": 109.8403, "fact": "Inner Mongolia's largest industrial city, known as the Rare Earth Capital."},
    {"id": "c_as", "type": "city", "zh": "鞍山", "pinyin": "Ānshān", "en": "Anshan", "province": "Liaoning", "lat": 41.1086, "lng": 122.9946, "fact": "China's historic Steel Capital and home to the Jade Buddha Palace."},
    {"id": "c_dq", "type": "city", "zh": "大庆", "pinyin": "Dàqìng", "en": "Daqing", "province": "Heilongjiang", "lat": 46.5893, "lng": 125.1038, "fact": "Northeastern oil-field city dotted with over a hundred prairie lakes."},
    {"id": "c_hkcity", "type": "city", "zh": "香港", "pinyin": "Xiānggǎng", "en": "Hong Kong", "province": "Hong Kong", "lat": 22.3193, "lng": 114.1694, "fact": "Global harbor metropolis famous for Victoria Peak, trams, and dim sum."},
    {"id": "c_kh", "type": "city", "zh": "高雄", "pinyin": "Gāoxióng", "en": "Kaohsiung", "province": "Taiwan", "lat": 22.6273, "lng": 120.3014, "fact": "Southern Taiwan's sunny harbor metropolis known for Lotus Pond and seafood."},
    {"id": "c_tc", "type": "city", "zh": "台中", "pinyin": "Táizhōng", "en": "Taichung", "province": "Taiwan", "lat": 24.1477, "lng": 120.6736, "fact": "Central Taiwan cultural hub, birthplace of bubble tea and Fengjia Night Market."},
]

ALL_LOCATIONS = PROVINCES + CITIES

# History & Dynasties Single-Choice Questions
HISTORY_QUESTIONS: List[Dict[str, Any]] = [
    {"id": "t_01", "type": "trivia", "category": "History", "question": "Which dynasty unified China for the first time and built the Terracotta Army (兵马俑)?", "options": ["Qin Dynasty (秦朝)", "Han Dynasty (汉朝)", "Tang Dynasty (唐朝)", "Ming Dynasty (明朝)"], "correct_index": 0, "fact": "Emperor Qin Shi Huang unified China in 221 BCE and standardized currency, weights, and script."},
    {"id": "t_02", "type": "trivia", "category": "History", "question": "Which dynasty is widely regarded as the golden age of Chinese poetry (Li Bai & Du Fu)?", "options": ["Song Dynasty (宋朝)", "Tang Dynasty (唐朝)", "Qing Dynasty (清朝)", "Zhou Dynasty (周朝)"], "correct_index": 1, "fact": "The Tang Dynasty (618–907 CE) produced over 48,000 surviving poems from Chang'an's cosmopolitan era."},
    {"id": "t_03", "type": "trivia", "category": "History", "question": "During which dynasty was the Forbidden City (故宫) in Beijing originally built?", "options": ["Yuan Dynasty (元朝)", "Qing Dynasty (清朝)", "Ming Dynasty (明朝)", "Song Dynasty (宋朝)"], "correct_index": 2, "fact": "Built from 1406 to 1420 under the Ming Yongle Emperor, it housed 24 emperors across the Ming and Qing dynasties."},
    {"id": "t_04", "type": "trivia", "category": "History", "question": "Who led the famous Ming Dynasty treasure fleets (七下西洋) across the Indian Ocean?", "options": ["Marco Polo", "Zheng He (郑和)", "Kublai Khan (忽必烈)", "Zhang Qian (张骞)"], "correct_index": 1, "fact": "Between 1405 and 1433, Admiral Zheng He sailed seven voyages reaching Southeast Asia, India, Arabia, and East Africa."},
    {"id": "t_07", "type": "trivia", "category": "History", "question": "Which was the final imperial dynasty of China, ending in 1912?", "options": ["Ming Dynasty (明朝)", "Yuan Dynasty (元朝)", "Qing Dynasty (清朝)", "Han Dynasty (汉朝)"], "correct_index": 2, "fact": "Founded by the Manchu Aisin Gioro clan in 1644, the Qing Dynasty ended after the 1911 Xinhai Revolution."},
    {"id": "t_09", "type": "trivia", "category": "History", "question": "Which dynasty opened the Silk Road (丝绸之路) via envoy Zhang Qian's western expeditions?", "options": ["Shang Dynasty (商朝)", "Han Dynasty (汉朝)", "Sui Dynasty (隋朝)", "Yuan Dynasty (元朝)"], "correct_index": 1, "fact": "Under Emperor Wu of Han (汉武帝), Zhang Qian's journeys in the 2nd century BCE linked China to Central Asia and Rome."},
    {"id": "t_11", "type": "trivia", "category": "History", "question": "Oracle bone script (甲骨文), the earliest known Chinese writing, dates back to which dynasty?", "options": ["Shang Dynasty (商朝)", "Qin Dynasty (秦朝)", "Han Dynasty (汉朝)", "Tang Dynasty (唐朝)"], "correct_index": 0, "fact": "Over 3,200 years ago, Shang diviners carved characters onto ox shoulder blades and turtle plastrons in Anyang."},
    {"id": "t_12", "type": "trivia", "category": "History", "question": "The Grand Canal (京杭大运河), connecting Beijing and Hangzhou, was first unified during which dynasty?", "options": ["Sui Dynasty (隋朝)", "Qing Dynasty (清朝)", "Song Dynasty (宋朝)", "Han Dynasty (汉朝)"], "correct_index": 0, "fact": "Despite lasting only 37 years (581–618 CE), the Sui Dynasty linked northern and southern China via the Grand Canal."},
    {"id": "t_14", "type": "trivia", "category": "History", "question": "Who was the only female emperor to rule China in her own right?", "options": ["Empress Dowager Cixi (慈禧太后)", "Wu Zetian (武则天)", "Princess Wencheng (文成公主)", "Empress Lü (吕后)"], "correct_index": 1, "fact": "Wu Zetian reigned from 690 to 705 CE, establishing her own Zhou Dynasty during the Tang era."},
    {"id": "t_16", "type": "trivia", "category": "History", "question": "Which dynasty first introduced government-issued paper money (交子, jiaozi)?", "options": ["Tang Dynasty (唐朝)", "Song Dynasty (宋朝)", "Ming Dynasty (明朝)", "Qing Dynasty (清朝)"], "correct_index": 1, "fact": "Jiaozi originated in Chengdu during the Northern Song Dynasty in the 11th century — the world's first paper currency."},
    {"id": "t_19", "type": "trivia", "category": "History", "question": "Which dynasty was founded by Kublai Khan (忽必烈) and visited by Marco Polo?", "options": ["Song Dynasty (宋朝)", "Yuan Dynasty (元朝)", "Ming Dynasty (明朝)", "Jin Dynasty (金朝)"], "correct_index": 1, "fact": "The Mongol-led Yuan Dynasty (1271–1368) established its capital Dadu at modern-day Beijing."},
    {"id": "t_20", "type": "trivia", "category": "History", "question": "Which ancient military strategist wrote 'The Art of War' (孙子兵法)?", "options": ["Zhuge Liang (诸葛亮)", "Sun Tzu (孙子)", "Laozi (老子)", "Han Feizi (韩非子)"], "correct_index": 1, "fact": "Sun Tzu composed The Art of War during the Spring and Autumn period around the 5th century BCE."},
    {"id": "t_24", "type": "trivia", "category": "History", "question": "Most of the stone Great Wall (万里长城) standing near Beijing today was built during which dynasty?", "options": ["Qin Dynasty (秦朝)", "Han Dynasty (汉朝)", "Ming Dynasty (明朝)", "Qing Dynasty (清朝)"], "correct_index": 2, "fact": "While earlier walls were rammed earth, the brick-and-stone watchtowers at Badaling and Mutianyu are Ming Dynasty works."},
    {"id": "t_29", "type": "trivia", "category": "History", "question": "Which ancient city served as the capital for 13 dynasties under the old name Chang'an (长安)?", "options": ["Nanjing (南京)", "Luoyang (洛阳)", "Xi'an (西安)", "Kaifeng (开封)"], "correct_index": 2, "fact": "Chang'an (modern Xi'an) was the eastern terminus of the Silk Road and one of the largest cities in the ancient world."},
]

# Culture, Philosophy, Food, Geography & Language Single-Choice Questions
CULTURE_QUESTIONS: List[Dict[str, Any]] = [
    {"id": "t_05", "type": "trivia", "category": "Culture", "question": "Which of the following is NOT one of China's Four Great Inventions (四大发明)?", "options": ["Papermaking (造纸术)", "Compass (指南针)", "Porcelain (瓷器)", "Gunpowder (火药)"], "correct_index": 2, "fact": "The Four Great Inventions are papermaking, printing (印刷术), gunpowder, and the compass — though porcelain is iconic too!"},
    {"id": "t_06", "type": "trivia", "category": "Culture", "question": "Which river is the longest in China and in all of Asia?", "options": ["Yellow River (黄河)", "Yangtze River (长江)", "Pearl River (珠江)", "Mekong River (澜沧江)"], "correct_index": 1, "fact": "The Yangtze (长江) stretches about 6,300 km from the Tibetan Plateau to Shanghai."},
    {"id": "t_08", "type": "trivia", "category": "Culture", "question": "Confucius (孔子) was born in the ancient State of Lu, located in which modern province?", "options": ["Henan (河南)", "Shandong (山东)", "Shaanxi (陕西)", "Jiangsu (江苏)"], "correct_index": 1, "fact": "Confucius was born in Qufu (曲阜), Shandong Province, in 551 BCE."},
    {"id": "t_10", "type": "trivia", "category": "Culture", "question": "What traditional food is eaten during the Dragon Boat Festival (端午节)?", "options": ["Mooncakes (月饼)", "Tangyuan (汤圆)", "Zongzi (粽子)", "Dumplings (饺子)"], "correct_index": 2, "fact": "Zongzi are sticky rice pyramids wrapped in bamboo leaves, honoring the poet Qu Yuan (屈原)."},
    {"id": "t_13", "type": "trivia", "category": "Culture", "question": "Which of China's Four Great Classical Novels (四大名著) stars the Monkey King Sun Wukong?", "options": ["Romance of the Three Kingdoms (三国演义)", "Journey to the West (西游记)", "Water Margin (水浒传)", "Dream of the Red Chamber (红楼梦)"], "correct_index": 1, "fact": "Written by Wu Cheng'en in the Ming Dynasty, Journey to the West fictionalizes monk Xuanzang's pilgrimage to India."},
    {"id": "t_15", "type": "trivia", "category": "Culture", "question": "Which Chinese province or autonomous region is the largest by land area?", "options": ["Tibet (西藏)", "Inner Mongolia (内蒙古)", "Xinjiang (新疆)", "Sichuan (四川)"], "correct_index": 2, "fact": "Xinjiang covers about 1.66 million sq km — roughly one-sixth of China's entire landmass."},
    {"id": "t_17", "type": "trivia", "category": "Culture", "question": "In traditional Chinese culture, why is the number 8 (八) considered especially lucky?", "options": ["It sounds like 'wealth/prosper' (发)", "There are 8 zodiac animals", "It represents the 8 directions", "It is the emperor's birth number"], "correct_index": 0, "fact": "In Cantonese and Mandarin, 八 (bā) sounds similar to 发 (fā, as in 发财, to prosper)."},
    {"id": "t_18", "type": "trivia", "category": "Culture", "question": "The famous karst river scenery on the back of China's 20 RMB note is located in which city?", "options": ["Hangzhou (杭州)", "Guilin (桂林)", "Lijiang (丽江)", "Chengdu (成都)"], "correct_index": 1, "fact": "The 20 RMB note depicts the Li River (漓江) near Yangshuo in Guilin, Guangxi."},
    {"id": "t_21", "type": "trivia", "category": "Culture", "question": "How many official time zones does all of mainland China use?", "options": ["1 (Beijing Time)", "2", "4", "5"], "correct_index": 0, "fact": "Despite spanning five geographical time zones, all of China officially runs on UTC+8 (Beijing Time)."},
    {"id": "t_22", "type": "trivia", "category": "Culture", "question": "What does the Chinese name for China, 中国 (Zhōngguó), literally mean?", "options": ["Great Land", "Middle Kingdom", "Eastern Empire", "Dragon Nation"], "correct_index": 1, "fact": "中 means middle/center and 国 means country/kingdom, originally referring to the Central Plains states."},
    {"id": "t_23", "type": "trivia", "category": "Culture", "question": "Which Chinese city is historically known as the 'Porcelain Capital' (瓷都)?", "options": ["Suzhou (苏州)", "Jingdezhen (景德镇)", "Luoyang (洛阳)", "Quanzhou (泉州)"], "correct_index": 1, "fact": "Jingdezhen in Jiangxi supplied imperial blue-and-white porcelain kilns for the Song, Yuan, Ming, and Qing courts."},
    {"id": "t_25", "type": "trivia", "category": "Culture", "question": "Which festival marks the 15th and final day of Chinese New Year celebrations?", "options": ["Mid-Autumn Festival (中秋节)", "Lantern Festival (元宵节)", "Qingming Festival (清明节)", "Double Ninth Festival (重阳节)"], "correct_index": 1, "fact": "On the Lantern Festival, families eat sweet glutinous rice balls (汤圆/元宵) and solve riddles on glowing lanterns."},
    {"id": "t_26", "type": "trivia", "category": "Culture", "question": "Which mountain range forms the natural divide between northern and southern China?", "options": ["Tianshan Mountains (天山)", "Qinling Mountains (秦岭)", "Changbai Mountains (长白山)", "Wuyi Mountains (武夷山)"], "correct_index": 1, "fact": "The Qinling–Huaihe Line (秦岭—淮河线) divides China's wheat-eating north from its rice-eating south."},
    {"id": "t_27", "type": "trivia", "category": "Culture", "question": "Who is traditionally credited as the founder of Daoism (道家) and author of the Dao De Jing (道德经)?", "options": ["Mencius (孟子)", "Laozi (老子)", "Zhuangzi (庄子)", "Mozi (墨子)"], "correct_index": 1, "fact": "Laozi's Dao De Jing teaches harmony with the Dao (道) and effortless action (无为, wúwéi)."},
    {"id": "t_28", "type": "trivia", "category": "Culture", "question": "Which of China's Eight Great Cuisines (八大菜系) is famous for 'mala' (麻辣) numbing-spicy flavor?", "options": ["Cantonese (粤菜)", "Sichuan (川菜)", "Shandong (鲁菜)", "Jiangsu (苏菜)"], "correct_index": 1, "fact": "Sichuan cuisine combines chili peppers with Sichuan peppercorns (花椒) for its signature tingling sensation."},
    {"id": "t_30", "type": "trivia", "category": "Culture", "question": "How many tones (not counting the neutral tone) does Standard Mandarin (普通话) have?", "options": ["3", "4", "6", "9"], "correct_index": 1, "fact": "Standard Mandarin has 4 main tones (high flat, rising, dipping, falling) plus an unstressed neutral tone."},
]

TRIVIA_QUESTIONS = HISTORY_QUESTIONS + CULTURE_QUESTIONS

# HSK 1-6 English -> Hanzi Vocab Challenge Prompts (Hit or Miss, LLM-evaluated for synonyms)
VOCAB_QUESTIONS: List[Dict[str, Any]] = [
    # HSK 1
    {"id": "v1_01", "type": "vocab", "hsk_level": 1, "en": "weather", "canonical_zh": "天气", "pinyin": "tiānqì", "accepted_zh": ["天气"]},
    {"id": "v1_02", "type": "vocab", "hsk_level": 1, "en": "hospital", "canonical_zh": "医院", "pinyin": "yīyuàn", "accepted_zh": ["医院"]},
    {"id": "v1_03", "type": "vocab", "hsk_level": 1, "en": "airplane", "canonical_zh": "飞机", "pinyin": "fēijī", "accepted_zh": ["飞机"]},
    {"id": "v1_04", "type": "vocab", "hsk_level": 1, "en": "happy / glad", "canonical_zh": "高兴", "pinyin": "gāoxìng", "accepted_zh": ["高兴", "开心", "快乐"]},
    {"id": "v1_05", "type": "vocab", "hsk_level": 1, "en": "restaurant", "canonical_zh": "饭店", "pinyin": "fàndiàn", "accepted_zh": ["饭店", "餐厅", "餐馆", "饭馆"]},
    {"id": "v1_06", "type": "vocab", "hsk_level": 1, "en": "friend", "canonical_zh": "朋友", "pinyin": "péngyou", "accepted_zh": ["朋友"]},
    {"id": "v1_07", "type": "vocab", "hsk_level": 1, "en": "computer", "canonical_zh": "电脑", "pinyin": "diànnǎo", "accepted_zh": ["电脑", "计算机"]},
    {"id": "v1_08", "type": "vocab", "hsk_level": 1, "en": "tomorrow", "canonical_zh": "明天", "pinyin": "míngtiān", "accepted_zh": ["明天"]},
    {"id": "v1_09", "type": "vocab", "hsk_level": 1, "en": "movie / film", "canonical_zh": "电影", "pinyin": "diànyǐng", "accepted_zh": ["电影"]},
    {"id": "v1_10", "type": "vocab", "hsk_level": 1, "en": "to sleep", "canonical_zh": "睡觉", "pinyin": "shuìjiào", "accepted_zh": ["睡觉", "睡"]},
    {"id": "v1_11", "type": "vocab", "hsk_level": 1, "en": "water", "canonical_zh": "水", "pinyin": "shuǐ", "accepted_zh": ["水", "开水"]},
    {"id": "v1_12", "type": "vocab", "hsk_level": 1, "en": "clothes", "canonical_zh": "衣服", "pinyin": "yīfu", "accepted_zh": ["衣服", "服装"]},
    # HSK 2
    {"id": "v2_01", "type": "vocab", "hsk_level": 2, "en": "airport", "canonical_zh": "机场", "pinyin": "jīchǎng", "accepted_zh": ["机场", "飞机场"]},
    {"id": "v2_02", "type": "vocab", "hsk_level": 2, "en": "to prepare / get ready", "canonical_zh": "准备", "pinyin": "zhǔnbèi", "accepted_zh": ["准备", "预备"]},
    {"id": "v2_03", "type": "vocab", "hsk_level": 2, "en": "to rest / take a break", "canonical_zh": "休息", "pinyin": "xiūxi", "accepted_zh": ["休息"]},
    {"id": "v2_04", "type": "vocab", "hsk_level": 2, "en": "cheap / inexpensive", "canonical_zh": "便宜", "pinyin": "piányi", "accepted_zh": ["便宜"]},
    {"id": "v2_05", "type": "vocab", "hsk_level": 2, "en": "to travel", "canonical_zh": "旅游", "pinyin": "lǚyóu", "accepted_zh": ["旅游", "旅行"]},
    {"id": "v2_06", "type": "vocab", "hsk_level": 2, "en": "question / problem", "canonical_zh": "问题", "pinyin": "wèntí", "accepted_zh": ["问题"]},
    {"id": "v2_07", "type": "vocab", "hsk_level": 2, "en": "to introduce", "canonical_zh": "介绍", "pinyin": "jièshào", "accepted_zh": ["介绍"]},
    {"id": "v2_08", "type": "vocab", "hsk_level": 2, "en": "company / firm", "canonical_zh": "公司", "pinyin": "gōngsī", "accepted_zh": ["公司", "企业"]},
    {"id": "v2_09", "type": "vocab", "hsk_level": 2, "en": "to exercise / run", "canonical_zh": "跑步", "pinyin": "pǎobù", "accepted_zh": ["跑步", "运动", "锻炼"]},
    {"id": "v2_10", "type": "vocab", "hsk_level": 2, "en": "possible / maybe", "canonical_zh": "可能", "pinyin": "kěnéng", "accepted_zh": ["可能", "也许", "大概"]},
    # HSK 3
    {"id": "v3_01", "type": "vocab", "hsk_level": 3, "en": "convenient", "canonical_zh": "方便", "pinyin": "fāngbiàn", "accepted_zh": ["方便", "便利"]},
    {"id": "v3_02", "type": "vocab", "hsk_level": 3, "en": "habit / used to", "canonical_zh": "习惯", "pinyin": "xíguàn", "accepted_zh": ["习惯"]},
    {"id": "v3_03", "type": "vocab", "hsk_level": 3, "en": "enthusiastic / warm", "canonical_zh": "热情", "pinyin": "rèqíng", "accepted_zh": ["热情", "热心"]},
    {"id": "v3_04", "type": "vocab", "hsk_level": 3, "en": "opportunity / chance", "canonical_zh": "机会", "pinyin": "jīhuì", "accepted_zh": ["机会", "机遇"]},
    {"id": "v3_05", "type": "vocab", "hsk_level": 3, "en": "to decide", "canonical_zh": "决定", "pinyin": "juédìng", "accepted_zh": ["决定"]},
    {"id": "v3_06", "type": "vocab", "hsk_level": 3, "en": "to worry / anxious", "canonical_zh": "担心", "pinyin": "dānxīn", "accepted_zh": ["担心", "担忧", "着急"]},
    {"id": "v3_07", "type": "vocab", "hsk_level": 3, "en": "environment", "canonical_zh": "环境", "pinyin": "huánjìng", "accepted_zh": ["环境"]},
    {"id": "v3_08", "type": "vocab", "hsk_level": 3, "en": "to understand / know well", "canonical_zh": "了解", "pinyin": "liǎojiě", "accepted_zh": ["了解", "理解", "明白", "懂"]},
    {"id": "v3_09", "type": "vocab", "hsk_level": 3, "en": "homesick", "canonical_zh": "想家", "pinyin": "xiǎngjiā", "accepted_zh": ["想家", "思乡"]},
    {"id": "v3_10", "type": "vocab", "hsk_level": 3, "en": "healthy", "canonical_zh": "健康", "pinyin": "jiànkāng", "accepted_zh": ["健康"]},
    # HSK 4
    {"id": "v4_01", "type": "vocab", "hsk_level": 4, "en": "to regret", "canonical_zh": "后悔", "pinyin": "hòuhuǐ", "accepted_zh": ["后悔", "遗憾", "懊悔"]},
    {"id": "v4_02", "type": "vocab", "hsk_level": 4, "en": "disappointed", "canonical_zh": "失望", "pinyin": "shīwàng", "accepted_zh": ["失望", "沮丧"]},
    {"id": "v4_03", "type": "vocab", "hsk_level": 4, "en": "patience / patient", "canonical_zh": "耐心", "pinyin": "nàixīn", "accepted_zh": ["耐心", "有耐心"]},
    {"id": "v4_04", "type": "vocab", "hsk_level": 4, "en": "to apologize", "canonical_zh": "道歉", "pinyin": "dàoqiàn", "accepted_zh": ["道歉", "赔礼", "赔不是"]},
    {"id": "v4_05", "type": "vocab", "hsk_level": 4, "en": "fluent", "canonical_zh": "流利", "pinyin": "liúlì", "accepted_zh": ["流利", "流畅", "地道"]},
    {"id": "v4_06", "type": "vocab", "hsk_level": 4, "en": "pressure / stress", "canonical_zh": "压力", "pinyin": "yālì", "accepted_zh": ["压力", "紧张"]},
    {"id": "v4_07", "type": "vocab", "hsk_level": 4, "en": "strict", "canonical_zh": "严格", "pinyin": "yángé", "accepted_zh": ["严格", "严厉"]},
    {"id": "v4_08", "type": "vocab", "hsk_level": 4, "en": "honest", "canonical_zh": "诚实", "pinyin": "chéngshí", "accepted_zh": ["诚实", "老实", "坦诚"]},
    {"id": "v4_09", "type": "vocab", "hsk_level": 4, "en": "polite", "canonical_zh": "礼貌", "pinyin": "lǐmào", "accepted_zh": ["礼貌", "有礼貌", "客气"]},
    {"id": "v4_10", "type": "vocab", "hsk_level": 4, "en": "responsible", "canonical_zh": "负责", "pinyin": "fùzé", "accepted_zh": ["负责", "负责任", "有责任感"]},
    {"id": "v4_11", "type": "vocab", "hsk_level": 4, "en": "schedule / arrangement", "canonical_zh": "安排", "pinyin": "ānpái", "accepted_zh": ["安排", "日程", "计划"]},
    {"id": "v4_12", "type": "vocab", "hsk_level": 4, "en": "to remind", "canonical_zh": "提醒", "pinyin": "tíxǐng", "accepted_zh": ["提醒", "提示"]},
    {"id": "v4_13", "type": "vocab", "hsk_level": 4, "en": "traffic jam", "canonical_zh": "堵车", "pinyin": "dǔchē", "accepted_zh": ["堵车", "塞车", "交通堵塞"]},
    {"id": "v4_14", "type": "vocab", "hsk_level": 4, "en": "nervous / anxious", "canonical_zh": "紧张", "pinyin": "jǐnzhāng", "accepted_zh": ["紧张", "焦虑", "不安"]},
    # HSK 5
    {"id": "v5_01", "type": "vocab", "hsk_level": 5, "en": "to hesitate", "canonical_zh": "犹豫", "pinyin": "yóuyù", "accepted_zh": ["犹豫", "迟疑"]},
    {"id": "v5_02", "type": "vocab", "hsk_level": 5, "en": "to exaggerate", "canonical_zh": "夸张", "pinyin": "kuāzhāng", "accepted_zh": ["夸张", "夸大"]},
    {"id": "v5_03", "type": "vocab", "hsk_level": 5, "en": "to recommend", "canonical_zh": "推荐", "pinyin": "tuījiàn", "accepted_zh": ["推荐", "介绍"]},
    {"id": "v5_04", "type": "vocab", "hsk_level": 5, "en": "atmosphere / vibe", "canonical_zh": "气氛", "pinyin": "qìfēn", "accepted_zh": ["气氛", "氛围"]},
    {"id": "v5_05", "type": "vocab", "hsk_level": 5, "en": "to complain", "canonical_zh": "抱怨", "pinyin": "bàoyuàn", "accepted_zh": ["抱怨", "吐槽", "埋怨"]},
    {"id": "v5_06", "type": "vocab", "hsk_level": 5, "en": "to persuade / convince", "canonical_zh": "说服", "pinyin": "shuōfú", "accepted_zh": ["说服", "劝服", "劝说"]},
    {"id": "v5_07", "type": "vocab", "hsk_level": 5, "en": "grateful / thankful", "canonical_zh": "感激", "pinyin": "gǎnjī", "accepted_zh": ["感激", "感谢", "感恩"]},
    {"id": "v5_08", "type": "vocab", "hsk_level": 5, "en": "curious", "canonical_zh": "好奇", "pinyin": "hàoqí", "accepted_zh": ["好奇", "好奇心"]},
    {"id": "v5_09", "type": "vocab", "hsk_level": 5, "en": "to cancel", "canonical_zh": "取消", "pinyin": "qǔxiāo", "accepted_zh": ["取消", "作废"]},
    {"id": "v5_10", "type": "vocab", "hsk_level": 5, "en": "optimistic", "canonical_zh": "乐观", "pinyin": "lèguān", "accepted_zh": ["乐观", "积极"]},
    {"id": "v5_11", "type": "vocab", "hsk_level": 5, "en": "secret", "canonical_zh": "秘密", "pinyin": "mìmì", "accepted_zh": ["秘密", "机密"]},
    {"id": "v5_12", "type": "vocab", "hsk_level": 5, "en": "independent", "canonical_zh": "独立", "pinyin": "dúlì", "accepted_zh": ["独立", "自主"]},
    {"id": "v5_13", "type": "vocab", "hsk_level": 5, "en": "proud", "canonical_zh": "骄傲", "pinyin": "jiāo'ào", "accepted_zh": ["骄傲", "自豪"]},
    {"id": "v5_14", "type": "vocab", "hsk_level": 5, "en": "confident", "canonical_zh": "自信", "pinyin": "zìxìn", "accepted_zh": ["自信", "有自信", "有信心"]},
    # HSK 6
    {"id": "v6_01", "type": "vocab", "hsk_level": 6, "en": "awkward / embarrassed", "canonical_zh": "尴尬", "pinyin": "gāngà", "accepted_zh": ["尴尬", "不好意思", "难堪"]},
    {"id": "v6_02", "type": "vocab", "hsk_level": 6, "en": "reliable / trustworthy", "canonical_zh": "靠谱", "pinyin": "kàopǔ", "accepted_zh": ["靠谱", "可靠", "值得信赖", "靠得住"]},
    {"id": "v6_03", "type": "vocab", "hsk_level": 6, "en": "coincidence", "canonical_zh": "巧合", "pinyin": "qiǎohé", "accepted_zh": ["巧合", "碰巧", "凑巧", "真巧"]},
    {"id": "v6_04", "type": "vocab", "hsk_level": 6, "en": "stubborn", "canonical_zh": "固执", "pinyin": "gùzhí", "accepted_zh": ["固执", "倔强", "执拗", "死板"]},
    {"id": "v6_05", "type": "vocab", "hsk_level": 6, "en": "jealous / envious", "canonical_zh": "嫉妒", "pinyin": "jídù", "accepted_zh": ["嫉妒", "羡慕", "吃醋", "妒忌"]},
    {"id": "v6_06", "type": "vocab", "hsk_level": 6, "en": "efficient", "canonical_zh": "高效", "pinyin": "gāoxiào", "accepted_zh": ["高效", "有效率", "效率高"]},
    {"id": "v6_07", "type": "vocab", "hsk_level": 6, "en": "exhausted", "canonical_zh": "精疲力竭", "pinyin": "jīngpílìjié", "accepted_zh": ["精疲力竭", "累坏了", "筋疲力尽", "疲惫", "累死了"]},
    {"id": "v6_08", "type": "vocab", "hsk_level": 6, "en": "compromise", "canonical_zh": "妥协", "pinyin": "tuǒxié", "accepted_zh": ["妥协", "让步"]},
    {"id": "v6_09", "type": "vocab", "hsk_level": 6, "en": "prejudice / bias", "canonical_zh": "偏见", "pinyin": "piānjiàn", "accepted_zh": ["偏见", "成见"]},
    {"id": "v6_10", "type": "vocab", "hsk_level": 6, "en": "paradox / contradiction", "canonical_zh": "矛盾", "pinyin": "máodùn", "accepted_zh": ["矛盾"]},
]

def _load_game_vocab() -> List[Dict[str, Any]]:
    vocab_path = os.path.abspath(
        os.path.join(os.path.dirname(__file__), "data", "game_vocab.json")
    )
    if os.path.isfile(vocab_path):
        try:
            with open(vocab_path, "r", encoding="utf-8") as fp:
                loaded = json.load(fp)
            if isinstance(loaded, list) and len(loaded) >= 70:
                return loaded
        except Exception:
            pass
    return VOCAB_QUESTIONS


def _load_trivia_bank(filename: str, fallback: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    path = os.path.abspath(os.path.join(os.path.dirname(__file__), "data", filename))
    if os.path.isfile(path):
        try:
            with open(path, "r", encoding="utf-8") as fp:
                loaded = json.load(fp)
            if isinstance(loaded, list) and len(loaded) >= 10:
                return loaded
        except Exception:
            pass
    return fallback


# 16 Beijing Districts (scored by inside-district = 5000 pts, else distance to closest district border)
BEIJING_DISTRICTS: List[Dict[str, Any]] = [
    {"id": "bj_dc", "type": "beijing_district", "zh": "东城区", "pinyin": "Dōngchéng Qū", "en": "Dongcheng District", "lat": 39.9289, "lng": 116.4163, "fact": "Historic eastern heart of old Beijing, home to the Forbidden City, Wangfujing, and Lama Temple."},
    {"id": "bj_xc", "type": "beijing_district", "zh": "西城区", "pinyin": "Xīchéng Qū", "en": "Xicheng District", "lat": 39.9123, "lng": 116.3659, "fact": "Western old city core featuring Beihai Park, Shichahai, Xidan, and Financial Street."},
    {"id": "bj_cy", "type": "beijing_district", "zh": "朝阳区", "pinyin": "Cháoyáng Qū", "en": "Chaoyang District", "lat": 39.9215, "lng": 116.4864, "fact": "Beijing's cosmopolitan business & nightlife hub with Guomao CBD, Sanlitun, 798, and Bird's Nest."},
    {"id": "bj_hd", "type": "beijing_district", "zh": "海淀区", "pinyin": "Hǎidiàn Qū", "en": "Haidian District", "lat": 39.9599, "lng": 116.2981, "fact": "China's university & tech capital — home to Peking University, Tsinghua, Zhongguancun, and Summer Palace."},
    {"id": "bj_ft", "type": "beijing_district", "zh": "丰台区", "pinyin": "Fēngtái Qū", "en": "Fengtai District", "lat": 39.8585, "lng": 116.2863, "fact": "Southwestern urban district home to Beijing South & Fengtai railway stations and Lugou Bridge."},
    {"id": "bj_sjs", "type": "beijing_district", "zh": "石景山区", "pinyin": "Shíjǐngshān Qū", "en": "Shijingshan District", "lat": 39.9056, "lng": 116.2229, "fact": "Western urban district famed for Shougang Park's Olympic Big Air ramp and Badachu temples."},
    {"id": "bj_tz", "type": "beijing_district", "zh": "通州区", "pinyin": "Tōngzhōu Qū", "en": "Tongzhou District", "lat": 39.9099, "lng": 116.6564, "fact": "Beijing's eastern sub-center at the northern terminus of the Grand Canal, home to Universal Resort."},
    {"id": "bj_sy", "type": "beijing_district", "zh": "顺义区", "pinyin": "Shùnyì Qū", "en": "Shunyi District", "lat": 40.1301, "lng": 116.6542, "fact": "Northeastern suburban district surrounding Beijing Capital International Airport."},
    {"id": "bj_cp", "type": "beijing_district", "zh": "昌平区", "pinyin": "Chāngpíng Qū", "en": "Changping District", "lat": 40.2207, "lng": 116.2312, "fact": "Northern district famous for the Ming Tombs, Juyongguan Pass, and sprawling northern suburbs."},
    {"id": "bj_dx", "type": "beijing_district", "zh": "大兴区", "pinyin": "Dàxīng Qū", "en": "Daxing District", "lat": 39.7269, "lng": 116.3414, "fact": "Southern district home to the starfish-shaped Beijing Daxing International Airport."},
    {"id": "bj_mtg", "type": "beijing_district", "zh": "门头沟区", "pinyin": "Méntóugōu Qū", "en": "Mentougou District", "lat": 39.9404, "lng": 116.1014, "fact": "Mountainous western district known for ancient Tanzhe and Jietai Buddhist temples."},
    {"id": "bj_fs", "type": "beijing_district", "zh": "房山区", "pinyin": "Fángshān Qū", "en": "Fangshan District", "lat": 39.7477, "lng": 116.1426, "fact": "Southwestern district famous for the Zhoukoudian Peking Man UNESCO site and Shidu gorges."},
    {"id": "bj_hr", "type": "beijing_district", "zh": "怀柔区", "pinyin": "Huáiróu Qū", "en": "Huairou District", "lat": 40.3160, "lng": 116.6319, "fact": "Scenic northern mountain district home to the Mutianyu Great Wall and Yanqi Lake."},
    {"id": "bj_pg", "type": "beijing_district", "zh": "平谷区", "pinyin": "Pínggǔ Qū", "en": "Pinggu District", "lat": 40.1406, "lng": 117.1213, "fact": "Easternmost district celebrated for giant peaches, Jinhai Lake, and Shilin Gorge."},
    {"id": "bj_my", "type": "beijing_district", "zh": "密云区", "pinyin": "Mìyún Qū", "en": "Miyun District", "lat": 40.3768, "lng": 116.8430, "fact": "Northeastern district containing Miyun Reservoir, Gubei Water Town, and Simatai Great Wall."},
    {"id": "bj_yq", "type": "beijing_district", "zh": "延庆区", "pinyin": "Yánqìng Qū", "en": "Yanqing District", "lat": 40.4567, "lng": 115.9749, "fact": "Northwestern mountain district home to Badaling Great Wall and 2022 Winter Olympic alpine venues."},
]

# 30 Iconic Beijing Landmarks (scored by Beijing-scale Haversine distance)
BEIJING_LANDMARKS: List[Dict[str, Any]] = [
    {"id": "bl_gg", "type": "beijing_site", "zh": "故宫", "pinyin": "Gùgōng", "en": "Forbidden City", "lat": 39.9163, "lng": 116.3972, "fact": "Imperial palace complex at the exact center of Beijing, built in 1420."},
    {"id": "bl_tam", "type": "beijing_site", "zh": "天安门广场", "pinyin": "Tiān'ānmén Guǎngchǎng", "en": "Tiananmen Square", "lat": 39.9055, "lng": 116.3976, "fact": "Vast ceremonial plaza directly south of the Forbidden City."},
    {"id": "bl_tt", "type": "beijing_site", "zh": "天坛", "pinyin": "Tiāntán", "en": "Temple of Heaven", "lat": 39.8822, "lng": 116.4066, "fact": "Iconic circular Hall of Prayer for Good Harvests in southern Dongcheng."},
    {"id": "bl_yhy", "type": "beijing_site", "zh": "颐和园", "pinyin": "Yíhéyuán", "en": "Summer Palace", "lat": 39.9999, "lng": 116.2755, "fact": "Vast Qing imperial garden built around Kunming Lake in northwestern Haidian."},
    {"id": "bl_ymy", "type": "beijing_site", "zh": "圆明园", "pinyin": "Yuánmíngyuán", "en": "Old Summer Palace", "lat": 40.0081, "lng": 116.2983, "fact": "Historic imperial gardens directly north of Peking and Tsinghua universities."},
    {"id": "bl_nc", "type": "beijing_site", "zh": "鸟巢", "pinyin": "Niǎocháo", "en": "Bird's Nest Stadium", "lat": 39.9929, "lng": 116.3965, "fact": "Beijing National Stadium on the northern Central Axis built for the 2008 Olympics."},
    {"id": "bl_slt", "type": "beijing_site", "zh": "三里屯", "pinyin": "Sānlǐtún", "en": "Sanlitun", "lat": 39.9337, "lng": 116.4545, "fact": "Lively Chaoyang nightlife, embassy, and shopping district between 2nd and 3rd Ring."},
    {"id": "bl_wfj", "type": "beijing_site", "zh": "王府井", "pinyin": "Wángfǔjǐng", "en": "Wangfujing", "lat": 39.9140, "lng": 116.4109, "fact": "Beijing's most famous pedestrian shopping street just east of the Forbidden City."},
    {"id": "bl_nlgx", "type": "beijing_site", "zh": "南锣鼓巷", "pinyin": "Nánluógǔxiàng", "en": "Nanluoguxiang", "lat": 39.9373, "lng": 116.4032, "fact": "800-year-old hutong alleyway in Dongcheng packed with cafes and boutiques."},
    {"id": "bl_hh", "type": "beijing_site", "zh": "后海", "pinyin": "Hòuhǎi", "en": "Houhai Lake", "lat": 39.9403, "lng": 116.3863, "fact": "Scenic Shichahai lake lined with willow trees, hutongs, and live-music bars."},
    {"id": "bl_yhg", "type": "beijing_site", "zh": "雍和宫", "pinyin": "Yōnghégōng", "en": "Lama Temple", "lat": 39.9472, "lng": 116.4173, "fact": "Beijing's largest Tibetan Buddhist monastery near the northeast 2nd Ring Road."},
    {"id": "bl_798", "type": "beijing_site", "zh": "798艺术区", "pinyin": "798 Yìshùqū", "en": "798 Art District", "lat": 39.9841, "lng": 116.4952, "fact": "Bauhaus-style former electronics factory complex transformed into contemporary galleries."},
    {"id": "bl_bd", "type": "beijing_site", "zh": "北京大学", "pinyin": "Běijīng Dàxué", "en": "Peking University", "lat": 39.9929, "lng": 116.3059, "fact": "China's premier humanities & sciences university with iconic Weiming Lake in Haidian."},
    {"id": "bl_qh", "type": "beijing_site", "zh": "清华大学", "pinyin": "Qīnghuá Dàxué", "en": "Tsinghua University", "lat": 40.0005, "lng": 116.3267, "fact": "Top engineering & research university situated right next to Peking University."},
    {"id": "bl_zgc", "type": "beijing_site", "zh": "中关村", "pinyin": "Zhōngguāncūn", "en": "Zhongguancun", "lat": 39.9760, "lng": 116.3164, "fact": "China's original Silicon Valley tech hub in the heart of Haidian District."},
    {"id": "bl_cctv", "type": "beijing_site", "zh": "央视大楼", "pinyin": "Yāngshì Dàlóu", "en": "CCTV Headquarters", "lat": 39.9145, "lng": 116.4638, "fact": "Rem Koolhaas's gravity-defying skyscraper nicknamed 'Big Pants' (大裤衩) in Guomao CBD."},
    {"id": "bl_gm", "type": "beijing_site", "zh": "国贸 CBD", "pinyin": "Guómào", "en": "Guomao CBD", "lat": 39.9087, "lng": 116.4614, "fact": "Beijing's main financial skyline at the intersection of Chang'an Ave and East 3rd Ring."},
    {"id": "bl_bjn", "type": "beijing_site", "zh": "北京南站", "pinyin": "Běijīng Nánzhàn", "en": "Beijing South Railway Station", "lat": 39.8651, "lng": 116.3789, "fact": "High-speed rail hub for the Beijing-Shanghai and Beijing-Tianjin bullet trains."},
    {"id": "bl_pek", "type": "beijing_site", "zh": "首都国际机场", "pinyin": "Shǒudū Guójì Jīchǎng", "en": "Beijing Capital Airport (PEK)", "lat": 40.0799, "lng": 116.6031, "fact": "Major international airport northeast of central Beijing in Shunyi."},
    {"id": "bl_pkx", "type": "beijing_site", "zh": "大兴国际机场", "pinyin": "Dàxīng Guójì Jīchǎng", "en": "Beijing Daxing Airport (PKX)", "lat": 39.5098, "lng": 116.4105, "fact": "Zaha Hadid's futuristic starfish mega-airport at Beijing's southern edge."},
    {"id": "bl_ubr", "type": "beijing_site", "zh": "北京环球度假区", "pinyin": "Huánqiú Dùjiàqū", "en": "Universal Beijing Resort", "lat": 39.8528, "lng": 116.6820, "fact": "Massive Universal Studios theme park in Tongzhou, reached by Line 1 & Line 7."},
    {"id": "bl_xs", "type": "beijing_site", "zh": "香山", "pinyin": "Xiāngshān", "en": "Fragrant Hills", "lat": 39.9912, "lng": 116.1887, "fact": "Beloved Western Hills park famous for fiery red autumn smoke-tree foliage."},
    {"id": "bl_bdl", "type": "beijing_site", "zh": "八达岭长城", "pinyin": "Bādálǐng Chángchéng", "en": "Badaling Great Wall", "lat": 40.3598, "lng": 116.0169, "fact": "Most visited section of the Ming Great Wall in northwestern Yanqing District."},
    {"id": "bl_mty", "type": "beijing_site", "zh": "慕田峪长城", "pinyin": "Mùtiányù Chángchéng", "en": "Mutianyu Great Wall", "lat": 40.4319, "lng": 116.5604, "fact": "Scenic wooded section of the Great Wall in Huairou famous for its toboggan ride."},
    {"id": "bl_m13", "type": "beijing_site", "zh": "明十三陵", "pinyin": "Míng Shísānlíng", "en": "Ming Tombs", "lat": 40.2542, "lng": 116.2241, "fact": "Imperial burial valley of 13 Ming Dynasty emperors in Changping."},
    {"id": "bl_bh", "type": "beijing_site", "zh": "北海公园", "pinyin": "Běihǎi Gōngyuán", "en": "Beihai Park", "lat": 39.9255, "lng": 116.3895, "fact": "1,000-year-old imperial lake park crowned by the White Dagoba just northwest of the Forbidden City."},
    {"id": "bl_js", "type": "beijing_site", "zh": "景山公园", "pinyin": "Jǐngshān Gōngyuán", "en": "Jingshan Park", "lat": 39.9256, "lng": 116.3968, "fact": "Man-made hill directly north of the Forbidden City offering Beijing's best panoramic sunset view."},
    {"id": "bl_wdk", "type": "beijing_site", "zh": "五道口", "pinyin": "Wǔdàokǒu", "en": "Wudaokou", "lat": 39.9927, "lng": 116.3379, "fact": "Famous student nightlife and coffee hub nicknamed 'Center of the Universe' near Tsinghua."},
    {"id": "bl_pjy", "type": "beijing_site", "zh": "潘家园", "pinyin": "Pānjiāyuán", "en": "Panjiayuan Antique Market", "lat": 39.8780, "lng": 116.4608, "fact": "Beijing's legendary weekend flea & antique market in southeast Chaoyang."},
    {"id": "bl_bjx", "type": "beijing_site", "zh": "北京西站", "pinyin": "Běijīng Xīzhàn", "en": "Beijing West Railway Station", "lat": 39.8949, "lng": 116.3220, "fact": "Massive train station serving western and central China, on Line 7 & Line 9."},
]

# 16 Beijing Subway Lines (loaded from frontend/src/data/beijingSubway.json for single source of truth)
def _load_beijing_subway_lines() -> List[Dict[str, Any]]:
    path = os.path.abspath(
        os.path.join(os.path.dirname(__file__), "..", "frontend", "src", "data", "beijingSubway.json")
    )
    if os.path.isfile(path):
        try:
            with open(path, "r", encoding="utf-8") as fp:
                raw = json.load(fp)
            lines = raw.get("lines") or []
            return [
                {
                    "id": ln["id"],
                    "type": "beijing_subway",
                    "name": ln["name"],
                    "zh": ln["zh"],
                    "color": ln["color"],
                    "fact": ln.get("fact", ""),
                }
                for ln in lines
            ]
        except Exception:
            pass
    return []


BEIJING_SUBWAY_LINES: List[Dict[str, Any]] = _load_beijing_subway_lines()

GAME_VOCAB_POOL: List[Dict[str, Any]] = _load_game_vocab()


def _load_higher_lower_data() -> Dict[str, Any]:
    data_path = os.path.join(os.path.dirname(__file__), "data", "higher_lower.json")
    if os.path.exists(data_path):
        try:
            with open(data_path, "r", encoding="utf-8") as f:
                data = json.load(f)
            if isinstance(data, dict):
                return data
        except Exception:
            pass
    return {"pools": [], "special_pairs": []}


def _load_estimating_bank() -> List[Dict[str, Any]]:
    data_path = os.path.join(os.path.dirname(__file__), "data", "estimating.json")
    if os.path.exists(data_path):
        try:
            with open(data_path, "r", encoding="utf-8") as f:
                data = json.load(f)
            if isinstance(data, list) and data:
                return data
        except Exception:
            pass
    return []


def _load_rank_it_bank() -> List[Dict[str, Any]]:
    data_path = os.path.join(os.path.dirname(__file__), "data", "rank_it.json")
    if os.path.exists(data_path):
        try:
            with open(data_path, "r", encoding="utf-8") as f:
                data = json.load(f)
            if isinstance(data, list) and data:
                return data
        except Exception:
            pass
    return []


def _load_pin_the_dish_bank() -> List[Dict[str, Any]]:
    data_path = os.path.join(os.path.dirname(__file__), "data", "pin_the_dish.json")
    if os.path.exists(data_path):
        try:
            with open(data_path, "r", encoding="utf-8") as f:
                data = json.load(f)
            if isinstance(data, list) and data:
                return data
        except Exception:
            pass
    return []


def _load_real_or_bs_bank() -> List[Dict[str, Any]]:
    data_path = os.path.join(os.path.dirname(__file__), "data", "real_or_bs.json")
    if os.path.exists(data_path):
        try:
            with open(data_path, "r", encoding="utf-8") as f:
                data = json.load(f)
            if isinstance(data, list) and data:
                return data
        except Exception:
            pass
    return []


def _generate_real_or_bs_pool() -> List[Dict[str, Any]]:
    """Group Real or BS statements into 4-step survival gauntlet rounds."""
    bank = list(_load_real_or_bs_bank())
    if len(bank) < 4:
        return []
    random.shuffle(bank)
    rounds_out: List[Dict[str, Any]] = []
    for i in range(0, len(bank) - 3, 4):
        chunk = bank[i : i + 4]
        rounds_out.append(
            {
                "id": f"rbs_r_{uuid.uuid4().hex[:8]}",
                "type": "real_or_bs",
                "statements": chunk,
            }
        )
    random.shuffle(rounds_out)
    return rounds_out


def _generate_double_or_nothing_pool() -> List[Dict[str, Any]]:
    """Build a shuffled wager pool from all 4 balanced trivia banks."""
    combined: List[Dict[str, Any]] = []
    for fname, fb in (
        ("trivia_history.json", HISTORY_QUESTIONS),
        ("trivia_culture.json", CULTURE_QUESTIONS),
        ("trivia_politics.json", []),
        ("trivia_pop_culture.json", []),
    ):
        for q in _load_trivia_bank(fname, fb):
            item = dict(q)
            item["id"] = f"don_{q['id']}"
            item["type"] = "double_or_nothing"
            combined.append(item)
    random.shuffle(combined)
    return combined


HIGHER_LOWER_DATA: Dict[str, Any] = _load_higher_lower_data()


def _generate_higher_lower_pool() -> List[Dict[str, Any]]:
    """Build connected 5-item (4-step) Higher-or-Lower gauntlet chains from each metric pool."""
    rounds_out: List[Dict[str, Any]] = []
    pools = list(HIGHER_LOWER_DATA.get("pools") or [])
    if not pools:
        return rounds_out

    for pool in pools:
        items = list(pool.get("items") or [])
        if len(items) < 5:
            continue
        pool_id = pool.get("id", "")
        # Build up to 4 distinct 5-item chains per pool
        for _ in range(4):
            shuffled = list(items)
            random.shuffle(shuffled)
            chain: List[Dict[str, Any]] = [shuffled[0]]
            used_names = {shuffled[0]["name"]}
            for _step in range(4):
                prev = chain[-1]
                pv = float(prev["value"])
                # Prefer close, interesting next items not yet used in this chain
                good = []
                fallback = []
                for cand in shuffled:
                    if cand["name"] in used_names:
                        continue
                    cv = float(cand["value"])
                    if cv == pv:
                        continue
                    fallback.append(cand)
                    if pool_id == "history_years":
                        if abs(cv - pv) <= 450:
                            good.append(cand)
                    else:
                        hi, lo = max(cv, pv), min(cv, pv)
                        if lo > 0 and (hi / lo) <= 4.5:
                            good.append(cand)
                nxt = random.choice(good) if good else (random.choice(fallback) if fallback else None)
                if nxt is None:
                    break
                chain.append(nxt)
                used_names.add(nxt["name"])
            if len(chain) == 5:
                rounds_out.append(
                    {
                        "id": f"hl_{uuid.uuid4().hex[:8]}",
                        "type": "higher_lower",
                        "category": pool.get("category", "Higher or Lower"),
                        "emoji": pool.get("emoji", "⚖️"),
                        "metric": pool.get("metric", ""),
                        "higher_label": pool.get("higher_label", "Higher"),
                        "lower_label": pool.get("lower_label", "Lower"),
                        "chain": [
                            {
                                "name": it["name"],
                                "zh": it.get("zh", ""),
                                "value": it["value"],
                                "display": it["display"],
                                "fact": it.get("fact", ""),
                            }
                            for it in chain
                        ],
                    }
                )

    random.shuffle(rounds_out)
    return rounds_out


VALID_CATEGORIES = (
    "provinces",
    "cities",
    "beijing_map",
    "beijing_subway",
    "pin_the_dish",
    "history",
    "culture",
    "politics",
    "pop_culture",
    "vocab",
    "higher_lower",
    "estimating",
    "rank_it",
    "double_or_nothing",
    "real_or_bs",
)

VOCAB_EVAL_SYSTEM = """You are a fair, accurate Mandarin Chinese vocabulary judge for a fast-paced party game.
The player was shown an English word/phrase and typed a Chinese (Hanzi) answer.
Judge whether their Chinese answer is a genuinely valid, natural Chinese equivalent of the English prompt (accept legitimate synonyms, colloquial equivalents, and Traditional/Simplified variants — reject pinyin-only answers, wrong meanings, or gibberish).

Respond ONLY with valid JSON:
{
  "is_hit": true,
  "note": "<very short 4-10 word English verdict, e.g. 'Valid colloquial synonym!' or 'Means X instead of Y'>"
}"""


# ---------------------------------------------------------------------------
# Province Polygon Loader & Exact Border-Distance Geometry
# ---------------------------------------------------------------------------

_PROVINCE_POLYGONS: Dict[str, List[List[List[float]]]] = {}
_PROVINCE_MAP_NAME: Dict[str, str] = {}
_BEIJING_DISTRICT_POLYGONS: Dict[str, List[List[List[float]]]] = {}
_BEIJING_DISTRICT_MAP_NAME: Dict[str, str] = {}


def _load_province_polygons() -> None:
    if not _PROVINCE_POLYGONS:
        map_path = os.path.abspath(
            os.path.join(os.path.dirname(__file__), "..", "frontend", "src", "data", "chinaMap.json")
        )
        if os.path.isfile(map_path):
            with open(map_path, "r", encoding="utf-8") as fp:
                raw = json.load(fp)
            features = raw.get("features") or []
            for prov in PROVINCES:
                zh = prov["zh"]
                for feat in features:
                    fname = str(feat.get("name") or "")
                    if fname.startswith(zh):
                        _PROVINCE_POLYGONS[prov["id"]] = feat.get("polygons") or []
                        _PROVINCE_MAP_NAME[prov["id"]] = fname
                        break

    if not _BEIJING_DISTRICT_POLYGONS:
        bj_path = os.path.abspath(
            os.path.join(os.path.dirname(__file__), "..", "frontend", "src", "data", "beijingMap.json")
        )
        if os.path.isfile(bj_path):
            with open(bj_path, "r", encoding="utf-8") as fp:
                raw = json.load(fp)
            features = raw.get("features") or []
            for dist in BEIJING_DISTRICTS:
                zh = dist["zh"]
                for feat in features:
                    fname = str(feat.get("name") or "")
                    if fname == zh or fname.startswith(zh[:2]):
                        _BEIJING_DISTRICT_POLYGONS[dist["id"]] = feat.get("polygons") or []
                        _BEIJING_DISTRICT_MAP_NAME[dist["id"]] = fname
                        break


_load_province_polygons()


def haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return r * 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a))


def _point_in_ring(lng: float, lat: float, ring: List[List[float]]) -> bool:
    """Ray-casting point-in-polygon test in (lng, lat) coordinates."""
    inside = False
    n = len(ring)
    if n < 3:
        return False
    j = n - 1
    for i in range(n):
        xi, yi = ring[i][0], ring[i][1]
        xj, yj = ring[j][0], ring[j][1]
        intersects = ((yi > lat) != (yj > lat)) and (
            lng < (xj - xi) * (lat - yi) / ((yj - yi) or 1e-12) + xi
        )
        if intersects:
            inside = not inside
        j = i
    return inside


def _point_to_segment_km(
    lat: float, lng: float, a_lng: float, a_lat: float, b_lng: float, b_lat: float
) -> float:
    """Closest great-circle distance (km) from (lat, lng) to edge A-B via local equirectangular projection."""
    cos_lat = math.cos(math.radians(lat))
    ax, ay = (a_lng - lng) * cos_lat, a_lat - lat
    bx, by = (b_lng - lng) * cos_lat, b_lat - lat
    dx, dy = bx - ax, by - ay
    seg_len_sq = dx * dx + dy * dy
    if seg_len_sq <= 1e-12:
        t = 0.0
    else:
        t = max(0.0, min(1.0, -(ax * dx + ay * dy) / seg_len_sq))
    closest_lng = a_lng + t * (b_lng - a_lng)
    closest_lat = a_lat + t * (b_lat - a_lat)
    return haversine_km(lat, lng, closest_lat, closest_lng)


def province_border_distance_km(
    lat: float,
    lng: float,
    region_id: str,
    fallback_lat: float,
    fallback_lng: float,
    is_beijing: bool = False,
) -> Tuple[float, bool]:
    """Return (distance_km_to_border, is_inside_region) for either a China province or Beijing district."""
    _load_province_polygons()
    polys = (
        _BEIJING_DISTRICT_POLYGONS.get(region_id)
        if is_beijing
        else _PROVINCE_POLYGONS.get(region_id)
    )
    if not polys:
        d = haversine_km(lat, lng, fallback_lat, fallback_lng)
        thresh = 3.0 if is_beijing else 60.0
        return (0.0, True) if d <= thresh else (d, False)

    for ring in polys:
        if _point_in_ring(lng, lat, ring):
            return (0.0, True)

    min_km = float("inf")
    for ring in polys:
        n = len(ring)
        for i in range(n):
            p1 = ring[i]
            p2 = ring[(i + 1) % n]
            d = _point_to_segment_km(lat, lng, p1[0], p1[1], p2[0], p2[1])
            if d < min_km:
                min_km = d
    return (min_km if math.isfinite(min_km) else haversine_km(lat, lng, fallback_lat, fallback_lng), False)


def _find_containing_region(
    lat: float, lng: float, is_beijing: bool = False
) -> Optional[Dict[str, str]]:
    """Return {zh, en} of the China province or Beijing district containing (lat, lng), if any."""
    _load_province_polygons()
    if is_beijing:
        for d in BEIJING_DISTRICTS:
            for ring in _BEIJING_DISTRICT_POLYGONS.get(d["id"]) or []:
                if _point_in_ring(lng, lat, ring):
                    return {"zh": d["zh"], "en": d["en"]}
        return None
    for p in PROVINCES:
        for ring in _PROVINCE_POLYGONS.get(p["id"]) or []:
            if _point_in_ring(lng, lat, ring):
                return {"zh": p["zh"], "en": p["en"]}
    return None


def compute_map_score(distance_km: float, loc_type: str, inside_province: bool = False) -> int:
    """GeoGuessr-style smooth exponential score (0..5000 pts) tuned to China or Beijing scale."""
    if loc_type == "beijing_district":
        if inside_province:
            return 5000
        raw = 5000.0 * math.exp(-distance_km / 18.0)
        return max(0, min(4999, int(round(raw))))
    elif loc_type == "beijing_site":
        if distance_km <= 1.2:
            return 5000
        raw = 5000.0 * math.exp(-(distance_km - 1.2) / 11.0)
    elif loc_type == "province":
        if inside_province:
            return 5000
        raw = 5000.0 * math.exp(-distance_km / 450.0)
        return max(0, min(4999, int(round(raw))))
    else:
        if distance_km <= 25.0:
            return 5000
        raw = 5000.0 * math.exp(-(distance_km - 25.0) / 420.0)
    return max(0, min(5000, int(round(raw))))


def compute_estimating_score(
    guess: float, answer: float, min_val: float, max_val: float, step: float
) -> int:
    """Smooth exponential slider score (0..5000 pts) — closer to exact answer yields more points."""
    span = max(1e-9, float(max_val) - float(min_val))
    diff = abs(float(guess) - float(answer))
    if diff <= max(float(step) * 0.5, span * 0.004):
        return 5000
    err = diff / span
    raw = 5000.0 * math.exp(-err * 5.2)
    return max(0, min(4999, int(round(raw))))


# ---------------------------------------------------------------------------
# Multiplayer Session Store & Lifecycle
# ---------------------------------------------------------------------------

_SESSIONS: Dict[str, Dict[str, Any]] = {}
SESSION_TTL_SECONDS = 6 * 3600


def _sweep_old_sessions() -> None:
    now = time.time()
    stale = [
        code
        for code, sess in _SESSIONS.items()
        if now - sess.get("updated_at", 0) > SESSION_TTL_SECONDS
    ]
    for code in stale:
        _SESSIONS.pop(code, None)


def _generate_room_code() -> str:
    alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
    for _ in range(30):
        code = "".join(random.choices(alphabet, k=6))
        if code not in _SESSIONS:
            return code
    return uuid.uuid4().hex[:6].upper()


def _normalize_categories(categories: Optional[List[str]]) -> List[str]:
    if not categories:
        return ["provinces", "cities", "history", "culture"]
    clean = [c for c in categories if c in VALID_CATEGORIES]
    # Preserve canonical order & deduplicate
    out = [c for c in VALID_CATEGORIES if c in set(clean)]
    return out or ["provinces", "cities"]


def _pick_rounds(
    count: int, categories: List[str], vocab_max_hsk: int = 4
) -> List[Dict[str, Any]]:
    cats = _normalize_categories(categories)
    max_hsk = max(1, min(6, int(vocab_max_hsk or 4)))
    pools: Dict[str, List[Dict[str, Any]]] = {}
    if "provinces" in cats:
        p = list(PROVINCES)
        random.shuffle(p)
        pools["provinces"] = p
    if "cities" in cats:
        c = list(CITIES)
        random.shuffle(c)
        pools["cities"] = c
    if "beijing_map" in cats:
        bj = list(BEIJING_DISTRICTS) + list(BEIJING_LANDMARKS)
        random.shuffle(bj)
        pools["beijing_map"] = bj
    if "beijing_subway" in cats:
        sub = list(BEIJING_SUBWAY_LINES)
        random.shuffle(sub)
        pools["beijing_subway"] = sub
    if "history" in cats:
        h = list(_load_trivia_bank("trivia_history.json", HISTORY_QUESTIONS))
        random.shuffle(h)
        pools["history"] = h
    if "culture" in cats:
        cu = list(_load_trivia_bank("trivia_culture.json", CULTURE_QUESTIONS))
        random.shuffle(cu)
        pools["culture"] = cu
    if "politics" in cats:
        pol = list(_load_trivia_bank("trivia_politics.json", []))
        if pol:
            random.shuffle(pol)
            pools["politics"] = pol
    if "pop_culture" in cats:
        pop = list(_load_trivia_bank("trivia_pop_culture.json", []))
        if pop:
            random.shuffle(pop)
            pools["pop_culture"] = pop
    if "vocab" in cats:
        v = [q for q in GAME_VOCAB_POOL if int(q.get("hsk_level", 4)) <= max_hsk]
        random.shuffle(v)
        pools["vocab"] = v
    if "higher_lower" in cats:
        hl = _generate_higher_lower_pool()
        if hl:
            pools["higher_lower"] = hl
    if "estimating" in cats:
        est = list(_load_estimating_bank())
        if est:
            random.shuffle(est)
            pools["estimating"] = est
    if "pin_the_dish" in cats:
        dishes = list(_load_pin_the_dish_bank())
        if dishes:
            random.shuffle(dishes)
            pools["pin_the_dish"] = dishes
    if "rank_it" in cats:
        rk_raw = list(_load_rank_it_bank())
        if rk_raw:
            random.shuffle(rk_raw)
            rk_prepped = []
            for q in rk_raw:
                item = dict(q)
                ids = [it["id"] for it in item["items"]]
                shuffled = list(ids)
                # Ensure starting order is NOT already the exact correct order
                for _ in range(12):
                    random.shuffle(shuffled)
                    if shuffled != ids:
                        break
                item["shuffled_ids"] = shuffled
                rk_prepped.append(item)
            pools["rank_it"] = rk_prepped
    if "double_or_nothing" in cats:
        don = _generate_double_or_nothing_pool()
        if don:
            pools["double_or_nothing"] = don
    if "real_or_bs" in cats:
        rbs = _generate_real_or_bs_pool()
        if rbs:
            pools["real_or_bs"] = rbs

    total_available = sum(len(v) for v in pools.values())
    target = max(3, min(count, total_available))

    # Round-robin across selected categories for balanced variety, skipping duplicate zh names
    picked: List[Dict[str, Any]] = []
    seen_map_zh = set()
    active_keys = list(pools.keys())
    random.shuffle(active_keys)

    while len(picked) < target and active_keys:
        next_keys: List[str] = []
        for k in active_keys:
            if len(picked) >= target:
                break
            pool = pools[k]
            chosen = None
            while pool:
                cand = pool.pop()
                if cand["type"] in ("province", "city") and cand["zh"] in seen_map_zh:
                    continue
                chosen = cand
                break
            if chosen is not None:
                if chosen["type"] in ("province", "city"):
                    seen_map_zh.add(chosen["zh"])
                picked.append(chosen)
            if pool:
                next_keys.append(k)
        active_keys = next_keys

    random.shuffle(picked)
    return picked


async def _evaluate_vocab_answer(
    item: Dict[str, Any],
    raw_answer: str,
    ai_config: Optional[Dict[str, str]] = None,
) -> Tuple[bool, str]:
    """Hit-or-miss evaluation for EN -> Hanzi vocab rounds (LLM-backed with fast exact & CEDICT fallback)."""
    ans = (raw_answer or "").strip()
    if not ans or not CJK_RE.search(ans):
        return False, "Answer must be in Chinese characters (Hanzi)."

    simp = to_simplified(ans).replace(" ", "")
    accepted = [to_simplified(x) for x in (item.get("accepted_zh") or [])]
    if simp in accepted:
        return True, "Spot on!"

    # LLM evaluation when room has an AI API key
    cfg = ai_config or {}
    api_key = (cfg.get("api_key") or "").strip()
    if api_key:
        try:
            async with httpx.AsyncClient() as client:
                res = await _call_ai_json(
                    client,
                    provider=cfg.get("provider") or "deepseek",
                    api_key=api_key,
                    model=cfg.get("model") or "",
                    base_url=cfg.get("base_url") or "",
                    system_prompt=VOCAB_EVAL_SYSTEM,
                    user_payload={
                        "english_prompt": item["en"],
                        "canonical_examples": item.get("accepted_zh") or [],
                        "player_hanzi": simp,
                    },
                )
            is_hit = bool(res.get("is_hit"))
            note = str(res.get("note") or ("Valid match!" if is_hit else "Doesn't match meaning.")).strip()
            return is_hit, note
        except Exception:
            pass

    # Local CC-CEDICT fallback if no AI key is configured
    cedict.load()
    entry = cedict.lookup_chinese(simp)
    if entry and entry.get("meaning"):
        meaning_low = entry["meaning"].lower()
        en_words = [
            w.strip().lower()
            for w in item["en"].replace("/", " ").split()
            if len(w.strip()) >= 3 and w.strip().lower() not in ("the", "and", "for")
        ]
        if any(w in meaning_low for w in en_words):
            return True, "Valid Chinese equivalent!"
    return False, f"Expected something like {item['canonical_zh']}."


def _active_players(sess: Dict[str, Any]) -> List[Dict[str, Any]]:
    return [p for p in sess["players"] if not p.get("left")]


def _evaluate_performance_roast(
    sess: Dict[str, Any],
    r_idx: int,
    active_players: List[Dict[str, Any]],
    guesses_map: Dict[str, Dict[str, Any]],
) -> None:
    """Update per-player wrong_streak and (at most once every 4 rounds) emit a subtle roast."""
    item = sess["rounds"][r_idx]
    itype = item["type"]

    def _is_wrong(g: Optional[Dict[str, Any]]) -> bool:
        if not g:
            return True
        if itype in ("trivia", "vocab", "beijing_subway", "double_or_nothing"):
            return not bool(g.get("is_correct"))
        if itype in ("higher_lower", "real_or_bs"):
            return int(g.get("hl_streak", 0)) == 0
        if itype == "rank_it":
            return int(g.get("correct_slots", 0)) == 0
        if itype in ("province", "beijing_district", "pin_the_dish"):
            return (not bool(g.get("inside_province"))) and int(g.get("points", 0)) < 1500
        return int(g.get("points", 0)) < 1500

    for p in active_players:
        if _is_wrong(guesses_map.get(p["id"])):
            p["wrong_streak"] = int(p.get("wrong_streak", 0)) + 1
        else:
            p["wrong_streak"] = 0

    # Strict cooldown: max once every 4 rounds, never collide with 5x glitch party
    last_roast = int(sess.get("last_roast_round", -999))
    if (r_idx - last_roast) < 4 or len(active_players) < 1:
        return
    if r_idx in (sess.get("glitch_events") or {}):
        return

    roast: Optional[Dict[str, Any]] = None
    by_id = {p["id"]: p for p in active_players}

    # 1. Map disaster: way further away than everybody else
    if itype in ("city", "province", "beijing_district", "beijing_site", "pin_the_dish"):
        dist_rows = [
            (float(guesses_map[p["id"]]["distance_km"]), p)
            for p in active_players
            if p["id"] in guesses_map and "distance_km" in guesses_map[p["id"]]
        ]
        if len(dist_rows) >= 2:
            dist_rows.sort(key=lambda x: -x[0])
            worst_d, worst_p = dist_rows[0]
            second_d, _ = dist_rows[1]
            min_abs = 20.0 if itype in ("beijing_district", "beijing_site") else 350.0
            if worst_d >= min_abs and second_d > 0 and (worst_d / second_d) >= 2.2:
                mult = round(worst_d / second_d, 1)
                m_str = f"{int(mult)}" if mult == int(mult) else f"{mult:.1f}"
                roast = {
                    "id": f"roast_{r_idx}_{uuid.uuid4().hex[:6]}",
                    "player_id": worst_p["id"],
                    "emoji": "🧭",
                    "tag": f"{m_str}× further",
                    "text": random.choice([
                        f"{worst_p['name']} was {m_str}× further away than anybody else ({round(worst_d)} km off).",
                        f"Different map? {worst_p['name']} landed {m_str}× further off than everyone else.",
                        f"Someone check {worst_p['name']}'s compass — {m_str}× further away than the room.",
                    ]),
                }
            elif worst_d >= min_abs and second_d == 0:
                roast = {
                    "id": f"roast_{r_idx}_{uuid.uuid4().hex[:6]}",
                    "player_id": worst_p["id"],
                    "emoji": "📍",
                    "tag": f"{round(worst_d)} km off",
                    "text": f"Everyone else landed inside — {worst_p['name']} was {round(worst_d)} km away.",
                }
        elif len(dist_rows) == 1:
            worst_d, worst_p = dist_rows[0]
            solo_min = 35.0 if itype in ("beijing_district", "beijing_site") else 1200.0
            if worst_d >= solo_min:
                roast = {
                    "id": f"roast_{r_idx}_{uuid.uuid4().hex[:6]}",
                    "player_id": worst_p["id"],
                    "emoji": "🧭",
                    "tag": f"{round(worst_d)} km off",
                    "text": random.choice([
                        f"Different map? {worst_p['name']} landed {round(worst_d)} km off the mark.",
                        f"Someone check {worst_p['name']}'s compass — {round(worst_d)} km away!",
                    ]),
                }

    # 2. Cold streak (3+ wrong/low rounds in a row)
    if roast is None:
        cold = [p for p in active_players if int(p.get("wrong_streak", 0)) >= 3]
        if cold:
            cold.sort(key=lambda p: -int(p.get("wrong_streak", 0)))
            target = cold[0]
            st = int(target["wrong_streak"])
            roast = {
                "id": f"roast_{r_idx}_{uuid.uuid4().hex[:6]}",
                "player_id": target["id"],
                "emoji": "🥶",
                "tag": f"🥶 ×{st}",
                "text": random.choice([
                    f"{target['name']} is on a {st}-round cold streak. Someone send help.",
                    f"{st} misses in a row for {target['name']}. Statistical anomaly.",
                    f"Is {target['name']} playing with their eyes closed? {st} misses straight.",
                ]),
            }

    # 3. Lone miss (only 1 player got it wrong while everyone else nailed it)
    if roast is None and itype in ("trivia", "vocab", "beijing_subway", "province", "beijing_district"):
        wrong_players = [p for p in active_players if _is_wrong(guesses_map.get(p["id"]))]
        if len(wrong_players) == 1 and len(active_players) >= 2 and random.random() < 0.78:
            target = wrong_players[0]
            roast = {
                "id": f"roast_{r_idx}_{uuid.uuid4().hex[:6]}",
                "player_id": target["id"],
                "emoji": "👀",
                "tag": "lone miss",
                "text": random.choice([
                    f"Literally everyone got that right except {target['name']}.",
                    f"{target['name']} was the only person in the room who missed that.",
                    f"Unanimous… except for {target['name']}.",
                ]),
            }

    # 4. Estimating way further off than everyone else
    if roast is None and itype == "estimating":
        est_rows = [
            (float(guesses_map[p["id"]].get("diff", 0)), int(guesses_map[p["id"]].get("points", 0)), p)
            for p in active_players
            if p["id"] in guesses_map and "estimate_value" in guesses_map[p["id"]]
        ]
        if len(est_rows) >= 2:
            est_rows.sort(key=lambda x: -x[0])
            w_diff, w_pts, w_p = est_rows[0]
            s_diff, _, _ = est_rows[1]
            if w_pts < 1400 and s_diff > 0 and (w_diff / s_diff) >= 2.8:
                mult = round(w_diff / s_diff, 1)
                m_str = f"{int(mult)}" if mult == int(mult) else f"{mult:.1f}"
                roast = {
                    "id": f"roast_{r_idx}_{uuid.uuid4().hex[:6]}",
                    "player_id": w_p["id"],
                    "emoji": "📏",
                    "tag": f"{m_str}× off",
                    "text": f"{w_p['name']}'s estimate was {m_str}× further off than anybody else.",
                }

    # 5. Higher or Lower instant Q1 wipeout while someone else crushed it
    if roast is None and itype == "higher_lower":
        wiped = [
            p for p in active_players
            if p["id"] in guesses_map and int(guesses_map[p["id"]].get("hl_streak", 0)) == 0
        ]
        crushed = [
            p for p in active_players
            if p["id"] in guesses_map and int(guesses_map[p["id"]].get("hl_streak", 0)) >= 3
        ]
        if len(wiped) == 1 and (crushed or len(active_players) == 1) and random.random() < 0.78:
            target = wiped[0]
            roast = {
                "id": f"roast_{r_idx}_{uuid.uuid4().hex[:6]}",
                "player_id": target["id"],
                "emoji": "💀",
                "tag": "out on Q1",
                "text": f"{target['name']} didn't even survive Question 1 of Higher or Lower.",
            }

    if roast is not None:
        sess["last_roast_round"] = r_idx
        sess.setdefault("roast_events", {})[r_idx] = roast


def _enter_reveal_phase(sess: Dict[str, Any]) -> None:
    """Transition current round to reveal, update streaks/roasts, and evaluate secret comeback glitch once."""
    if sess["phase"] == "reveal":
        return
    sess["phase"] = "reveal"
    r_idx = sess["current_round"]
    checked = sess.setdefault("glitch_checked_rounds", set())
    if r_idx in checked:
        return
    checked.add(r_idx)

    guesses_map = sess["guesses"].get(r_idx, {})
    active_players = _active_players(sess)
    for p in active_players:
        if p["id"] in guesses_map:
            p["missed_streak"] = 0
        else:
            p["missed_streak"] = int(p.get("missed_streak", 0)) + 1

    # Evaluate secret comeback glitch first, then rare performance roasts (never both on same round)
    _evaluate_comeback_glitch(sess, r_idx, active_players, guesses_map)
    _evaluate_performance_roast(sess, r_idx, active_players, guesses_map)


def _evaluate_comeback_glitch(
    sess: Dict[str, Any],
    r_idx: int,
    active_players: List[Dict[str, Any]],
    guesses_map: Dict[str, Dict[str, Any]],
) -> None:
    total_rounds = len(sess["rounds"])
    rounds_remaining = total_rounds - r_idx  # inclusive of current round
    if rounds_remaining > 5 or len(active_players) < 2:
        return

    darko = next(
        (p for p in active_players if (p.get("name") or "").strip() == "darkoCity"),
        None,
    )
    if not darko:
        return

    d_guess = guesses_map.get(darko["id"])
    if not d_guess:
        return

    # Check if darkoCity was strictly losing BEFORE this round's points were added
    def _score_before_round(p: Dict[str, Any]) -> int:
        g = guesses_map.get(p["id"])
        return int(p["score"]) - (int(g["points"]) if g else 0)

    darko_prev = _score_before_round(darko)
    other_max_prev = max(
        (_score_before_round(p) for p in sess["players"] if p["id"] != darko["id"]),
        default=darko_prev,
    )
    if darko_prev >= other_max_prev:
        return

    item = sess["rounds"][r_idx]
    itype = item["type"]

    def _is_round_correct(g: Optional[Dict[str, Any]]) -> bool:
        if not g:
            return False
        if itype in ("trivia", "vocab", "beijing_subway", "higher_lower", "rank_it", "double_or_nothing", "real_or_bs"):
            return bool(g.get("is_correct"))
        if itype in ("province", "beijing_district", "pin_the_dish"):
            return bool(g.get("inside_province"))
        # City / Beijing landmark / Estimating: pinpoint hit
        return int(g.get("points", 0)) >= 4500

    if not _is_round_correct(d_guess):
        return
    # ONLY darkoCity got it right (none of the other players got it right)
    if any(
        _is_round_correct(guesses_map.get(p["id"]))
        for p in sess["players"]
        if p["id"] != darko["id"]
    ):
        return

    base_pts = int(d_guess["points"])
    if base_pts <= 0:
        return
    boosted_pts = base_pts * 5
    bonus = boosted_pts - base_pts
    d_guess["points"] = boosted_pts
    d_guess["glitch_5x"] = True
    darko["score"] += bonus
    sess.setdefault("glitch_events", {})[r_idx] = {
        "player_id": darko["id"],
        "player_name": darko["name"],
        "base_points": base_pts,
        "boosted_points": boosted_pts,
        "multiplier": 5,
    }


def _is_player_done_round(item: Optional[Dict[str, Any]], guess: Optional[Dict[str, Any]]) -> bool:
    if not guess:
        return False
    if item and item.get("type") in ("higher_lower", "real_or_bs"):
        return bool(guess.get("hl_done"))
    if item and item.get("type") == "double_or_nothing":
        return bool(guess.get("done"))
    return True


def _check_timer_expiry(sess: Dict[str, Any]) -> None:
    """Auto-reveal the current round if the per-round timer (or gauntlet safety deadline) has expired."""
    if sess["phase"] != "playing":
        return
    r_idx = sess.get("current_round", 0)
    rounds = sess.get("rounds") or []
    cur_item = rounds[r_idx] if 0 <= r_idx < len(rounds) else None
    is_gauntlet = bool(cur_item and cur_item.get("type") in ("higher_lower", "real_or_bs"))
    timer_sec = int(sess.get("timer_seconds") or 0)
    deadline = sess.get("round_deadline")
    if (timer_sec > 0 or is_gauntlet) and deadline and time.time() >= deadline:
        _enter_reveal_phase(sess)
        sess["updated_at"] = time.time()


def _start_round_timer(sess: Dict[str, Any]) -> None:
    r_idx = sess.get("current_round", 0)
    rounds = sess.get("rounds") or []
    cur_item = rounds[r_idx] if 0 <= r_idx < len(rounds) else None
    if cur_item and cur_item.get("type") in ("higher_lower", "real_or_bs"):
        # Gauntlet modes have their own 4 × 10s per-question countdown bar regardless of room timer
        sess["round_deadline"] = time.time() + 52
        return
    timer_sec = int(sess.get("timer_seconds") or 0)
    if timer_sec > 0:
        sess["round_deadline"] = time.time() + timer_sec
    else:
        sess["round_deadline"] = None


def _serialize_session(sess: Dict[str, Any], viewer_id: Optional[str] = None) -> Dict[str, Any]:
    _check_timer_expiry(sess)
    phase = sess["phase"]
    round_idx = sess["current_round"]
    rounds = sess["rounds"]
    total_rounds = len(rounds)
    cur_round_item = rounds[round_idx] if 0 <= round_idx < total_rounds else None
    is_hl_round = bool(cur_round_item and cur_round_item.get("type") in ("higher_lower", "real_or_bs"))
    timer_sec = int(sess.get("timer_seconds") or 0)
    seconds_remaining: Optional[int] = None
    if phase == "playing" and not is_hl_round and timer_sec > 0 and sess.get("round_deadline"):
        seconds_remaining = max(0, int(math.ceil(sess["round_deadline"] - time.time())))

    players_list = []
    kick_suggestions = []
    for p in _active_players(sess):
        pid = p["id"]
        cur_guess = (
            sess["guesses"].get(round_idx, {}).get(pid)
            if 0 <= round_idx < total_rounds
            else None
        )
        missed = int(p.get("missed_streak", 0))
        players_list.append(
            {
                "id": pid,
                "name": p["name"],
                "color": p["color"],
                "is_host": pid == sess["host_id"],
                "score": p["score"],
                "has_guessed": _is_player_done_round(cur_round_item, cur_guess),
                "missed_streak": missed,
            }
        )
        if pid != sess["host_id"] and missed >= 2:
            kick_suggestions.append(
                {
                    "id": pid,
                    "name": p["name"],
                    "color": p["color"],
                    "missed_streak": missed,
                }
            )
    players_list.sort(key=lambda x: (-x["score"], x["name"].lower()))
    viewer_obj = (
        next((p for p in sess["players"] if p["id"] == viewer_id), None)
        if viewer_id
        else None
    )
    you_were_kicked = bool(viewer_obj and viewer_obj.get("kicked"))

    current_prompt = None
    round_results = None
    if phase in ("playing", "reveal") and 0 <= round_idx < total_rounds:
        item = rounds[round_idx]
        if item["type"] == "trivia":
            current_prompt = {
                "round_number": round_idx + 1,
                "total_rounds": total_rounds,
                "id": item["id"],
                "type": "trivia",
                "category": item.get("category", "China Trivia"),
                "question": item["question"],
                "options": item["options"],
            }
            if phase == "reveal":
                guesses_map = sess["guesses"].get(round_idx, {})
                player_guesses = []
                for p in sess["players"]:
                    g = guesses_map.get(p["id"])
                    if g:
                        player_guesses.append(
                            {
                                "player_id": p["id"],
                                "name": p["name"],
                                "color": p["color"],
                                "choice_index": g.get("choice_index"),
                                "is_correct": bool(g.get("is_correct")),
                                "points": g["points"],
                            }
                        )
                player_guesses.sort(key=lambda x: (-x["points"], x["name"].lower()))
                round_results = {
                    "type": "trivia",
                    "correct_index": item["correct_index"],
                    "fact": item.get("fact", ""),
                    "guesses": player_guesses,
                }
        elif item["type"] == "vocab":
            current_prompt = {
                "round_number": round_idx + 1,
                "total_rounds": total_rounds,
                "id": item["id"],
                "type": "vocab",
                "en": item["en"],
                "hsk_level": item.get("hsk_level", 4),
            }
            if phase == "reveal":
                guesses_map = sess["guesses"].get(round_idx, {})
                player_guesses = []
                for p in sess["players"]:
                    g = guesses_map.get(p["id"])
                    if g:
                        player_guesses.append(
                            {
                                "player_id": p["id"],
                                "name": p["name"],
                                "color": p["color"],
                                "text_answer": g.get("text_answer", ""),
                                "is_correct": bool(g.get("is_correct")),
                                "note": g.get("note", ""),
                                "points": g["points"],
                            }
                        )
                player_guesses.sort(key=lambda x: (-x["points"], x["name"].lower()))
                round_results = {
                    "type": "vocab",
                    "vocab_answer": {
                        "canonical_zh": item["canonical_zh"],
                        "pinyin": item["pinyin"],
                        "accepted_zh": item.get("accepted_zh") or [],
                        "en": item["en"],
                    },
                    "guesses": player_guesses,
                }
        elif item["type"] == "higher_lower":
            chain = item["chain"]
            guesses_map = sess["guesses"].get(round_idx, {})
            viewer_g = guesses_map.get(viewer_id) if viewer_id else None
            hl_step = int(viewer_g.get("hl_step", 0)) if viewer_g else 0
            hl_streak = int(viewer_g.get("hl_streak", 0)) if viewer_g else 0
            hl_done = bool(viewer_g and viewer_g.get("hl_done"))
            hl_failed_step = viewer_g.get("hl_failed_step") if viewer_g else None
            hl_timed_out = bool(viewer_g and viewer_g.get("hl_timed_out"))
            hl_last_reveal = viewer_g.get("hl_last_reveal") if viewer_g else None
            active_idx = min(hl_step, len(chain) - 2)
            left_item = chain[active_idx]
            right_item = chain[active_idx + 1]
            right_payload: Dict[str, Any] = {
                "name": right_item["name"],
                "zh": right_item.get("zh", ""),
            }
            if hl_done or phase == "reveal":
                right_payload["value"] = right_item["value"]
                right_payload["display"] = right_item["display"]

            current_prompt = {
                "round_number": round_idx + 1,
                "total_rounds": total_rounds,
                "id": item["id"],
                "type": "higher_lower",
                "category": item.get("category", "Higher or Lower"),
                "emoji": item.get("emoji", "⚖️"),
                "metric": item.get("metric", ""),
                "higher_label": item.get("higher_label", "Higher"),
                "lower_label": item.get("lower_label", "Lower"),
                "hl_step": hl_step,
                "hl_total_steps": 4,
                "hl_step_seconds": 10,
                "hl_streak": hl_streak,
                "hl_done": hl_done,
                "hl_failed_step": hl_failed_step,
                "hl_timed_out": hl_timed_out,
                "hl_last_reveal": hl_last_reveal,
                "left": {
                    "name": left_item["name"],
                    "zh": left_item.get("zh", ""),
                    "value": left_item["value"],
                    "display": left_item["display"],
                },
                "right": right_payload,
            }
            if phase == "reveal":
                player_guesses = []
                for p in sess["players"]:
                    g = guesses_map.get(p["id"])
                    if g:
                        player_guesses.append(
                            {
                                "player_id": p["id"],
                                "name": p["name"],
                                "color": p["color"],
                                "hl_streak": int(g.get("hl_streak", 0)),
                                "is_correct": bool(g.get("is_correct")),
                                "points": g["points"],
                            }
                        )
                player_guesses.sort(key=lambda x: (-x["points"], x["name"].lower()))
                round_results = {
                    "type": "higher_lower",
                    "chain": [
                        {
                            "name": it["name"],
                            "zh": it.get("zh", ""),
                            "value": it["value"],
                            "display": it["display"],
                            "fact": it.get("fact", ""),
                        }
                        for it in chain
                    ],
                    "guesses": player_guesses,
                }
        elif item["type"] == "estimating":
            current_prompt = {
                "round_number": round_idx + 1,
                "total_rounds": total_rounds,
                "id": item["id"],
                "type": "estimating",
                "category": item.get("category", "Estimating"),
                "question": item["question"],
                "min": item["min"],
                "max": item["max"],
                "step": item["step"],
                "unit": item.get("unit", ""),
            }
            if phase == "reveal":
                guesses_map = sess["guesses"].get(round_idx, {})
                player_guesses = []
                for p in sess["players"]:
                    g = guesses_map.get(p["id"])
                    if g and "estimate_value" in g:
                        player_guesses.append(
                            {
                                "player_id": p["id"],
                                "name": p["name"],
                                "color": p["color"],
                                "estimate_value": g["estimate_value"],
                                "diff": g.get("diff", 0),
                                "points": g["points"],
                            }
                        )
                player_guesses.sort(key=lambda x: (-x["points"], x.get("diff", 0)))
                round_results = {
                    "type": "estimating",
                    "answer": item["answer"],
                    "min": item["min"],
                    "max": item["max"],
                    "unit": item.get("unit", ""),
                    "fact": item.get("fact", ""),
                    "guesses": player_guesses,
                }
        elif item["type"] == "rank_it":
            by_oid = {it["id"]: it for it in item["items"]}
            shuf_ids = item.get("shuffled_ids") or [it["id"] for it in item["items"]]
            current_prompt = {
                "round_number": round_idx + 1,
                "total_rounds": total_rounds,
                "id": item["id"],
                "type": "rank_it",
                "category": item.get("category", "Rank It!"),
                "prompt": item["prompt"],
                "top_label": item.get("top_label", "First"),
                "bottom_label": item.get("bottom_label", "Last"),
                "items": [
                    {
                        "id": by_oid[oid]["id"],
                        "name": by_oid[oid]["name"],
                        "zh": by_oid[oid].get("zh", ""),
                    }
                    for oid in shuf_ids
                    if oid in by_oid
                ],
            }
            if phase == "reveal":
                guesses_map = sess["guesses"].get(round_idx, {})
                player_guesses = []
                for p in sess["players"]:
                    g = guesses_map.get(p["id"])
                    if g and "order" in g:
                        player_guesses.append(
                            {
                                "player_id": p["id"],
                                "name": p["name"],
                                "color": p["color"],
                                "order": g["order"],
                                "correct_slots": int(g.get("correct_slots", 0)),
                                "is_correct": bool(g.get("is_correct")),
                                "points": g["points"],
                            }
                        )
                player_guesses.sort(key=lambda x: (-x["points"], x["name"].lower()))
                round_results = {
                    "type": "rank_it",
                    "correct_items": item["items"],
                    "fact": item.get("fact", ""),
                    "guesses": player_guesses,
                }
        elif item["type"] == "double_or_nothing":
            guesses_map = sess["guesses"].get(round_idx, {})
            viewer_g = guesses_map.get(viewer_id) if viewer_id else None
            wager_locked = bool(viewer_g and viewer_g.get("wager") is not None)
            current_prompt = {
                "round_number": round_idx + 1,
                "total_rounds": total_rounds,
                "id": item["id"],
                "type": "double_or_nothing",
                "category": item.get("category", "China Trivia"),
                "wager_locked": wager_locked,
                "my_wager": int(viewer_g["wager"]) if wager_locked else None,
                "min_wager": 500,
                "max_wager": 5000,
                "wager_step": 500,
            }
            if wager_locked or phase == "reveal":
                current_prompt["question"] = item["question"]
                current_prompt["options"] = item["options"]
            if phase == "reveal":
                player_guesses = []
                for p in sess["players"]:
                    g = guesses_map.get(p["id"])
                    if g and g.get("done"):
                        player_guesses.append(
                            {
                                "player_id": p["id"],
                                "name": p["name"],
                                "color": p["color"],
                                "wager": int(g.get("wager", 0)),
                                "choice_index": g.get("choice_index"),
                                "is_correct": bool(g.get("is_correct")),
                                "points": g["points"],
                            }
                        )
                player_guesses.sort(key=lambda x: (-x["points"], x["name"].lower()))
                round_results = {
                    "type": "double_or_nothing",
                    "correct_index": item["correct_index"],
                    "question": item["question"],
                    "options": item["options"],
                    "fact": item.get("fact", ""),
                    "guesses": player_guesses,
                }
        elif item["type"] == "real_or_bs":
            stmts = item["statements"]
            guesses_map = sess["guesses"].get(round_idx, {})
            viewer_g = guesses_map.get(viewer_id) if viewer_id else None
            hl_step = int(viewer_g.get("hl_step", 0)) if viewer_g else 0
            hl_streak = int(viewer_g.get("hl_streak", 0)) if viewer_g else 0
            hl_done = bool(viewer_g and viewer_g.get("hl_done"))
            hl_failed_step = viewer_g.get("hl_failed_step") if viewer_g else None
            hl_timed_out = bool(viewer_g and viewer_g.get("hl_timed_out"))
            hl_last_reveal = viewer_g.get("hl_last_reveal") if viewer_g else None
            active_idx = min(hl_step, len(stmts) - 1)
            cur_stmt = stmts[active_idx]
            current_prompt = {
                "round_number": round_idx + 1,
                "total_rounds": total_rounds,
                "id": item["id"],
                "type": "real_or_bs",
                "category": cur_stmt.get("category", "Real or BS?"),
                "statement": cur_stmt["statement"],
                "hl_step": hl_step,
                "hl_total_steps": 4,
                "hl_step_seconds": 10,
                "hl_streak": hl_streak,
                "hl_done": hl_done,
                "hl_failed_step": hl_failed_step,
                "hl_timed_out": hl_timed_out,
                "hl_last_reveal": hl_last_reveal,
            }
            if phase == "reveal":
                player_guesses = []
                for p in sess["players"]:
                    g = guesses_map.get(p["id"])
                    if g:
                        player_guesses.append(
                            {
                                "player_id": p["id"],
                                "name": p["name"],
                                "color": p["color"],
                                "hl_streak": int(g.get("hl_streak", 0)),
                                "is_correct": bool(g.get("is_correct")),
                                "points": g["points"],
                            }
                        )
                player_guesses.sort(key=lambda x: (-x["points"], x["name"].lower()))
                round_results = {
                    "type": "real_or_bs",
                    "statements": [
                        {
                            "statement": s["statement"],
                            "is_real": bool(s["is_real"]),
                            "category": s.get("category", ""),
                            "fact": s.get("fact", ""),
                        }
                        for s in stmts
                    ],
                    "guesses": player_guesses,
                }
        elif item["type"] == "beijing_subway":
            current_prompt = {
                "round_number": round_idx + 1,
                "total_rounds": total_rounds,
                "id": item["id"],
                "type": "beijing_subway",
                "name": item["name"],
                "zh": item["zh"],
            }
            if phase == "reveal":
                guesses_map = sess["guesses"].get(round_idx, {})
                player_guesses = []
                for p in sess["players"]:
                    g = guesses_map.get(p["id"])
                    if g:
                        player_guesses.append(
                            {
                                "player_id": p["id"],
                                "name": p["name"],
                                "color": p["color"],
                                "line_id": g.get("line_id", ""),
                                "is_correct": bool(g.get("is_correct")),
                                "points": g["points"],
                            }
                        )
                player_guesses.sort(key=lambda x: (-x["points"], x["name"].lower()))
                round_results = {
                    "type": "beijing_subway",
                    "subway_target": {
                        "id": item["id"],
                        "name": item["name"],
                        "zh": item["zh"],
                        "color": item["color"],
                        "fact": item.get("fact", ""),
                    },
                    "guesses": player_guesses,
                }
        else:
            current_prompt = {
                "round_number": round_idx + 1,
                "total_rounds": total_rounds,
                "id": item["id"],
                "type": item["type"],
                "zh": item["zh"],
                "pinyin": item["pinyin"],
                "en": item["en"],
                "region": "" if item["type"] == "pin_the_dish" else (item.get("region") or item.get("province") or ""),
            }
            if phase == "reveal":
                guesses_map = sess["guesses"].get(round_idx, {})
                player_guesses = []
                for p in sess["players"]:
                    g = guesses_map.get(p["id"])
                    if g:
                        player_guesses.append(
                            {
                                "player_id": p["id"],
                                "name": p["name"],
                                "color": p["color"],
                                "lat": g["lat"],
                                "lng": g["lng"],
                                "distance_km": g["distance_km"],
                                "inside_province": bool(g.get("inside_province")),
                                "picked_region": g.get("picked_region"),
                                "points": g["points"],
                            }
                        )
                player_guesses.sort(key=lambda x: (-x["points"], x["distance_km"]))
                region_lookup_id = (
                    item["province_id"] if item["type"] == "pin_the_dish" else item["id"]
                )
                map_name = (
                    _BEIJING_DISTRICT_MAP_NAME.get(region_lookup_id, "")
                    if item["type"] == "beijing_district"
                    else _PROVINCE_MAP_NAME.get(region_lookup_id, "")
                )
                round_results = {
                    "type": item["type"],
                    "target": {
                        "lat": item["lat"],
                        "lng": item["lng"],
                        "zh": item["zh"],
                        "pinyin": item["pinyin"],
                        "en": item["en"],
                        "type": item["type"],
                        "region": item.get("region") or item.get("province") or "",
                        "fact": item.get("fact", ""),
                        "map_name": map_name,
                    },
                    "guesses": player_guesses,
                }

    # Attach secret comeback glitch & rare performance roast to round_results if triggered
    if round_results is not None:
        ge = (sess.get("glitch_events") or {}).get(round_idx)
        if ge:
            round_results["glitch_event"] = ge
            for g in round_results.get("guesses") or []:
                if g.get("player_id") == ge["player_id"]:
                    g["glitch_5x"] = True
        roast = (sess.get("roast_events") or {}).get(round_idx)
        if roast:
            round_results["roast"] = roast
            for g in round_results.get("guesses") or []:
                if g.get("player_id") == roast["player_id"]:
                    g["roast_tag"] = roast.get("tag", "")

    my_guess = None
    if viewer_id and phase == "playing" and 0 <= round_idx < total_rounds:
        g = sess["guesses"].get(round_idx, {}).get(viewer_id)
        if g:
            if "hl_done" in g:
                my_guess = {
                    "hl_step": g.get("hl_step", 0),
                    "hl_streak": g.get("hl_streak", 0),
                    "hl_done": bool(g.get("hl_done")),
                }
            elif "wager" in g:
                my_guess = {
                    "wager": g["wager"],
                    "choice_index": g.get("choice_index"),
                    "done": bool(g.get("done")),
                }
            elif "order" in g:
                my_guess = {"order": g["order"]}
            elif "estimate_value" in g:
                my_guess = {"estimate_value": g["estimate_value"]}
            elif "choice_index" in g:
                my_guess = {"choice_index": g["choice_index"]}
            elif "text_answer" in g:
                my_guess = {"text_answer": g["text_answer"]}
            elif "line_id" in g:
                my_guess = {"line_id": g["line_id"]}
            else:
                my_guess = {"lat": g["lat"], "lng": g["lng"]}

    final_summary = None
    if phase == "finished":
        max_possible = total_rounds * 5000
        player_stats = []
        for p in sess["players"]:
            pid = p["id"]
            dists = []
            trivia_correct = 0
            trivia_total = 0
            vocab_correct = 0
            vocab_total = 0
            best_round = None
            for r_i in range(total_rounds):
                item = rounds[r_i]
                g = sess["guesses"].get(r_i, {}).get(pid)
                if item["type"] == "trivia":
                    trivia_total += 1
                    if g and g.get("is_correct"):
                        trivia_correct += 1
                elif item["type"] == "vocab":
                    vocab_total += 1
                    if g and g.get("is_correct"):
                        vocab_correct += 1
                elif g and "distance_km" in g:
                    dists.append(g["distance_km"])
                    if best_round is None or g["distance_km"] < best_round["distance_km"]:
                        best_round = {
                            "zh": item["zh"],
                            "en": item["en"],
                            "distance_km": g["distance_km"],
                            "points": g["points"],
                        }
            avg_km = round(sum(dists) / len(dists), 1) if dists else 0.0
            pct = round((p["score"] / max_possible) * 100) if max_possible > 0 else 0
            player_stats.append(
                {
                    "id": pid,
                    "name": p["name"],
                    "color": p["color"],
                    "score": p["score"],
                    "accuracy_pct": pct,
                    "avg_distance_km": avg_km,
                    "trivia_correct": trivia_correct,
                    "trivia_total": trivia_total,
                    "vocab_correct": vocab_correct,
                    "vocab_total": vocab_total,
                    "best_round": best_round,
                }
            )
        player_stats.sort(key=lambda x: (-x["score"], x["avg_distance_km"]))
        final_summary = {
            "max_possible_score": max_possible,
            "total_rounds": total_rounds,
            "standings": player_stats,
        }

    # Filter room chat & recent emotes for this viewer
    visible_chat = []
    for m in (sess.get("chat_log") or [])[-80:]:
        if not m.get("is_private") or viewer_id == m.get("from_id") or (
            viewer_id and viewer_id in (m.get("target_ids") or [])
        ):
            visible_chat.append(m)

    now_ms = int(time.time() * 1000)
    visible_emotes = []
    for em in (sess.get("emote_log") or [])[-20:]:
        # Only recent emotes (last 8s) and NEVER to the sender's own screen
        if now_ms - em.get("ts", 0) > 8000:
            continue
        if viewer_id and viewer_id == em.get("from_id"):
            continue
        if not em.get("is_private") or (
            viewer_id and viewer_id in (em.get("target_ids") or [])
        ):
            visible_emotes.append(em)

    recent_quakes = [
        eq
        for eq in (sess.get("earthquake_log") or [])[-10:]
        if now_ms - eq.get("ts", 0) <= 10000
    ]

    return {
        "code": sess["code"],
        "phase": phase,
        "categories": list(sess.get("categories") or []),
        "vocab_max_hsk": int(sess.get("vocab_max_hsk") or 4),
        "timer_seconds": timer_sec,
        "seconds_remaining": seconds_remaining,
        "total_rounds": total_rounds,
        "current_round": round_idx + 1 if phase in ("playing", "reveal") else 0,
        "host_id": sess["host_id"],
        "players": players_list,
        "kick_suggestions": kick_suggestions,
        "you_were_kicked": you_were_kicked,
        "current_prompt": current_prompt,
        "my_guess": my_guess,
        "round_results": round_results,
        "final_summary": final_summary,
        "chat_messages": visible_chat,
        "recent_emotes": visible_emotes,
        "recent_earthquakes": recent_quakes,
    }


def create_game_session(
    host_name: str,
    rounds: int = 10,
    categories: Optional[List[str]] = None,
    timer_seconds: int = 0,
    vocab_max_hsk: int = 4,
    ai_config: Optional[Dict[str, str]] = None,
) -> Dict[str, Any]:
    _sweep_old_sessions()
    clean_name = (host_name or "").strip()[:24] or "Player 1"
    clean_cats = _normalize_categories(categories)
    clean_rounds = max(3, min(30, int(rounds or 10)))
    clean_timer = max(0, min(300, int(timer_seconds or 0)))
    clean_hsk = max(1, min(6, int(vocab_max_hsk or 4)))

    code = _generate_room_code()
    host_id = uuid.uuid4().hex[:10]
    picked = _pick_rounds(clean_rounds, clean_cats, vocab_max_hsk=clean_hsk)
    now = time.time()

    sess = {
        "code": code,
        "host_id": host_id,
        "categories": clean_cats,
        "vocab_max_hsk": clean_hsk,
        "timer_seconds": clean_timer,
        "ai_config": ai_config or {},
        "round_deadline": None,
        "requested_rounds": clean_rounds,
        "rounds": picked,
        "phase": "lobby",
        "current_round": 0,
        "players": [
            {
                "id": host_id,
                "name": clean_name,
                "color": PLAYER_COLORS[0],
                "score": 0,
                "left": False,
                "kicked": False,
                "missed_streak": 0,
            }
        ],
        "guesses": {},
        "chat_log": [],
        "emote_log": [],
        "earthquake_log": [],
        "created_at": now,
        "updated_at": now,
    }
    _SESSIONS[code] = sess
    return {
        "code": code,
        "player_id": host_id,
        "state": _serialize_session(sess, viewer_id=host_id),
    }


def join_game_session(code: str, player_name: str) -> Dict[str, Any]:
    _sweep_old_sessions()
    room_code = (code or "").strip().upper()
    sess = _SESSIONS.get(room_code)
    if not sess:
        raise ValueError("Game session not found. Check the link or create a new game.")

    active = _active_players(sess)
    clean_name = (player_name or "").strip()[:24] or f"Player {len(active) + 1}"
    norm_name = clean_name.lower()

    # If a player with the same name previously left (or disconnected), reclaim their score & slot!
    connected_ids = set(room_hub.connections.get(room_code, {}).keys())
    reclaimable = next(
        (
            p
            for p in sess["players"]
            if (p.get("name") or "").strip().lower() == norm_name
            and (p.get("left") or p["id"] not in connected_ids)
        ),
        None,
    )
    if reclaimable is not None:
        reclaimable["left"] = False
        reclaimable["kicked"] = False
        reclaimable["missed_streak"] = 0
        if not any(p["id"] == sess["host_id"] and not p.get("left") for p in sess["players"]):
            sess["host_id"] = reclaimable["id"]
        sess["updated_at"] = time.time()
        return {
            "code": room_code,
            "player_id": reclaimable["id"],
            "rejoined": True,
            "state": _serialize_session(sess, viewer_id=reclaimable["id"]),
        }

    if len(active) >= 16:
        raise ValueError("This game room is full (max 16 players).")

    player_id = uuid.uuid4().hex[:10]
    color = PLAYER_COLORS[len(sess["players"]) % len(PLAYER_COLORS)]
    sess["players"].append(
        {
            "id": player_id,
            "name": clean_name,
            "color": color,
            "score": 0,
            "left": False,
            "kicked": False,
            "missed_streak": 0,
        }
    )
    sess["updated_at"] = time.time()
    return {
        "code": room_code,
        "player_id": player_id,
        "rejoined": False,
        "state": _serialize_session(sess, viewer_id=player_id),
    }


def list_active_game_sessions() -> List[Dict[str, Any]]:
    _sweep_old_sessions()
    items: List[Dict[str, Any]] = []
    for sess in _SESSIONS.values():
        _check_timer_expiry(sess)
        if sess["phase"] not in ("lobby", "playing", "reveal"):
            continue
        active = _active_players(sess)
        if not active:
            continue
        host = next((p for p in sess["players"] if p["id"] == sess["host_id"]), None)
        items.append(
            {
                "code": sess["code"],
                "host_name": host["name"] if host else active[0]["name"],
                "phase": sess["phase"],
                "player_count": len(active),
                "player_names": [p["name"] for p in active[:5]],
                "current_round": sess["current_round"] + 1
                if sess["phase"] in ("playing", "reveal")
                else 0,
                "total_rounds": len(sess["rounds"]),
                "categories": list(sess.get("categories") or []),
                "updated_at": int(sess["updated_at"] * 1000),
            }
        )
    items.sort(key=lambda x: -x["updated_at"])
    return items


def leave_game_session(code: str, player_id: str) -> Dict[str, Any]:
    room_code = (code or "").strip().upper()
    sess = _SESSIONS.get(room_code)
    if not sess:
        return {"ok": True}
    player = next((p for p in sess["players"] if p["id"] == player_id), None)
    if not player:
        return {"ok": True}
    player["left"] = True
    player["missed_streak"] = 0

    remaining = _active_players(sess)
    if sess["host_id"] == player_id and remaining:
        sess["host_id"] = remaining[0]["id"]

    if sess["phase"] == "playing" and remaining:
        r_idx = sess["current_round"]
        cur_item = sess["rounds"][r_idx] if 0 <= r_idx < len(sess["rounds"]) else None
        round_guesses = sess["guesses"].get(r_idx, {})
        if all(_is_player_done_round(cur_item, round_guesses.get(p["id"])) for p in remaining):
            _enter_reveal_phase(sess)

    sess["updated_at"] = time.time()
    return {"ok": True}


def kick_game_player(code: str, host_id: str, target_player_id: str) -> Dict[str, Any]:
    room_code = (code or "").strip().upper()
    sess = _SESSIONS.get(room_code)
    if not sess:
        raise ValueError("Game session not found.")
    if sess["host_id"] != host_id:
        raise ValueError("Only the host can kick players.")
    if target_player_id == host_id:
        raise ValueError("You cannot kick yourself.")
    target = next((p for p in sess["players"] if p["id"] == target_player_id), None)
    if not target:
        raise ValueError("Player not found in this room.")

    target["left"] = True
    target["kicked"] = True
    target["missed_streak"] = 0

    remaining = _active_players(sess)
    if sess["phase"] == "playing" and remaining:
        r_idx = sess["current_round"]
        cur_item = sess["rounds"][r_idx] if 0 <= r_idx < len(sess["rounds"]) else None
        round_guesses = sess["guesses"].get(r_idx, {})
        if all(_is_player_done_round(cur_item, round_guesses.get(p["id"])) for p in remaining):
            _enter_reveal_phase(sess)

    sess["updated_at"] = time.time()
    return _serialize_session(sess, viewer_id=host_id)


def get_game_session(code: str, viewer_id: Optional[str] = None) -> Dict[str, Any]:
    room_code = (code or "").strip().upper()
    sess = _SESSIONS.get(room_code)
    if not sess:
        raise ValueError("Game session not found or has expired.")
    return _serialize_session(sess, viewer_id=viewer_id)


def start_game_session(code: str, player_id: str) -> Dict[str, Any]:
    room_code = (code or "").strip().upper()
    sess = _SESSIONS.get(room_code)
    if not sess:
        raise ValueError("Game session not found.")
    if sess["host_id"] != player_id:
        raise ValueError("Only the host can start the game.")
    sess["phase"] = "playing"
    sess["current_round"] = 0
    sess["guesses"] = {}
    sess["glitch_checked_rounds"] = set()
    sess["glitch_events"] = {}
    sess["roast_events"] = {}
    sess["last_roast_round"] = -999
    for p in sess["players"]:
        p["score"] = 0
        p["missed_streak"] = 0
        p["wrong_streak"] = 0
    _start_round_timer(sess)
    sess["updated_at"] = time.time()
    return _serialize_session(sess, viewer_id=player_id)



async def submit_game_guess(
    code: str,
    player_id: str,
    lat: Optional[float] = None,
    lng: Optional[float] = None,
    choice_index: Optional[int] = None,
    text_answer: Optional[str] = None,
    line_id: Optional[str] = None,
    estimate_value: Optional[float] = None,
    order: Optional[List[str]] = None,
    wager: Optional[int] = None,
) -> Dict[str, Any]:
    room_code = (code or "").strip().upper()
    sess = _SESSIONS.get(room_code)
    if not sess:
        raise ValueError("Game session not found.")
    _check_timer_expiry(sess)
    if sess["phase"] != "playing":
        return _serialize_session(sess, viewer_id=player_id)

    player = next((p for p in sess["players"] if p["id"] == player_id), None)
    if not player:
        raise ValueError("You are not a player in this session.")

    r_idx = sess["current_round"]
    item = sess["rounds"][r_idx]
    round_guesses = sess["guesses"].setdefault(r_idx, {})

    if item["type"] == "higher_lower":
        g = round_guesses.get(player_id)
        if g is None:
            g = {
                "hl_step": 0,
                "hl_streak": 0,
                "hl_done": False,
                "hl_failed_step": None,
                "hl_timed_out": False,
                "hl_last_reveal": None,
                "points": 0,
                "is_correct": False,
            }
            round_guesses[player_id] = g
        if not g["hl_done"]:
            if choice_index is None or int(choice_index) not in (-1, 0, 1):
                raise ValueError("Please choose Higher or Lower.")
            ci = int(choice_index)
            step = int(g["hl_step"])
            chain = item["chain"]
            left_item = chain[step]
            right_item = chain[step + 1]
            expected = 1 if float(right_item["value"]) > float(left_item["value"]) else 0
            if ci == expected:
                g["hl_streak"] += 1
                g["hl_step"] += 1
                g["points"] += 1250
                player["score"] += 1250
                g["hl_last_reveal"] = {
                    "step": step,
                    "left_name": left_item["name"],
                    "left_display": left_item["display"],
                    "right_name": right_item["name"],
                    "right_display": right_item["display"],
                    "correct": True,
                    "timed_out": False,
                    "fact": right_item.get("fact", ""),
                }
                if g["hl_step"] >= 4:
                    g["hl_done"] = True
                    g["is_correct"] = True
            else:
                g["hl_done"] = True
                g["hl_failed_step"] = step
                g["hl_timed_out"] = ci == -1
                g["hl_last_reveal"] = {
                    "step": step,
                    "left_name": left_item["name"],
                    "left_display": left_item["display"],
                    "right_name": right_item["name"],
                    "right_display": right_item["display"],
                    "correct": False,
                    "timed_out": ci == -1,
                    "fact": right_item.get("fact", ""),
                }
    elif item["type"] == "real_or_bs":
        g = round_guesses.get(player_id)
        if g is None:
            g = {
                "hl_step": 0,
                "hl_streak": 0,
                "hl_done": False,
                "hl_failed_step": None,
                "hl_timed_out": False,
                "hl_last_reveal": None,
                "points": 0,
                "is_correct": False,
            }
            round_guesses[player_id] = g
        if not g["hl_done"]:
            if choice_index is None or int(choice_index) not in (-1, 0, 1):
                raise ValueError("Please choose Real or BS.")
            ci = int(choice_index)  # 1 = Real, 0 = BS, -1 = Timeout
            step = int(g["hl_step"])
            cur_s = item["statements"][step]
            expected = 1 if bool(cur_s["is_real"]) else 0
            if ci == expected:
                g["hl_streak"] += 1
                g["hl_step"] += 1
                g["points"] += 1250
                player["score"] += 1250
                g["hl_last_reveal"] = {
                    "step": step,
                    "statement": cur_s["statement"],
                    "is_real": bool(cur_s["is_real"]),
                    "correct": True,
                    "timed_out": False,
                    "fact": cur_s.get("fact", ""),
                }
                if g["hl_step"] >= 4:
                    g["hl_done"] = True
                    g["is_correct"] = True
            else:
                g["hl_done"] = True
                g["hl_failed_step"] = step
                g["hl_timed_out"] = ci == -1
                g["hl_last_reveal"] = {
                    "step": step,
                    "statement": cur_s["statement"],
                    "is_real": bool(cur_s["is_real"]),
                    "correct": False,
                    "timed_out": ci == -1,
                    "fact": cur_s.get("fact", ""),
                }
    elif item["type"] == "double_or_nothing":
        g = round_guesses.get(player_id)
        if g is None:
            if wager is None:
                raise ValueError("Please lock in your wager first.")
            clean_wager = max(500, min(5000, int(round(int(wager) / 500) * 500)))
            round_guesses[player_id] = {
                "wager": clean_wager,
                "choice_index": None,
                "done": False,
                "is_correct": False,
                "points": 0,
            }
        elif not g.get("done"):
            if choice_index is None or not (0 <= int(choice_index) < len(item["options"])):
                raise ValueError("Please pick one of the answer choices.")
            ci = int(choice_index)
            is_correct = ci == item["correct_index"]
            bet = int(g["wager"])
            pts = bet if is_correct else -bet
            g["choice_index"] = ci
            g["is_correct"] = is_correct
            g["points"] = pts
            g["done"] = True
            player["score"] += pts
    elif player_id not in round_guesses:
        if item["type"] == "trivia":
            if choice_index is None or not (0 <= int(choice_index) < len(item["options"])):
                raise ValueError("Please pick one of the answer choices.")
            ci = int(choice_index)
            is_correct = ci == item["correct_index"]
            pts = 5000 if is_correct else 0
            round_guesses[player_id] = {
                "choice_index": ci,
                "is_correct": is_correct,
                "points": pts,
            }
            player["score"] += pts
        elif item["type"] == "vocab":
            clean_txt = (text_answer or "").strip()[:40]
            if not clean_txt:
                raise ValueError("Please enter a Chinese word.")
            is_hit, note = await _evaluate_vocab_answer(
                item, clean_txt, ai_config=sess.get("ai_config")
            )
            pts = 5000 if is_hit else 0
            round_guesses[player_id] = {
                "text_answer": clean_txt,
                "is_correct": is_hit,
                "note": note,
                "points": pts,
            }
            player["score"] += pts
        elif item["type"] == "estimating":
            if estimate_value is None:
                raise ValueError("Please set an estimate on the slider.")
            val = float(estimate_value)
            val = max(float(item["min"]), min(float(item["max"]), val))
            pts = compute_estimating_score(
                val, item["answer"], item["min"], item["max"], item["step"]
            )
            diff = round(abs(val - float(item["answer"])), 2)
            round_guesses[player_id] = {
                "estimate_value": val,
                "diff": diff,
                "points": pts,
            }
            player["score"] += pts
        elif item["type"] == "rank_it":
            expected_ids = [it["id"] for it in item["items"]]
            if not order or len(order) != len(expected_ids) or set(order) != set(expected_ids):
                raise ValueError("Please rank all 4 items.")
            correct_slots = sum(1 for i, oid in enumerate(order) if oid == expected_ids[i])
            pts = correct_slots * 1250
            round_guesses[player_id] = {
                "order": list(order),
                "correct_slots": correct_slots,
                "is_correct": correct_slots == len(expected_ids),
                "points": pts,
            }
            player["score"] += pts
        elif item["type"] == "rank_it":
            by_oid = {it["id"]: it for it in item["items"]}
            shuf_ids = item.get("shuffled_ids") or [it["id"] for it in item["items"]]
            current_prompt = {
                "round_number": round_idx + 1,
                "total_rounds": total_rounds,
                "id": item["id"],
                "type": "rank_it",
                "category": item.get("category", "Rank It!"),
                "prompt": item["prompt"],
                "top_label": item.get("top_label", "First"),
                "bottom_label": item.get("bottom_label", "Last"),
                "items": [
                    {
                        "id": by_oid[oid]["id"],
                        "name": by_oid[oid]["name"],
                        "zh": by_oid[oid].get("zh", ""),
                    }
                    for oid in shuf_ids
                    if oid in by_oid
                ],
            }
            if phase == "reveal":
                guesses_map = sess["guesses"].get(round_idx, {})
                player_guesses = []
                for p in sess["players"]:
                    g = guesses_map.get(p["id"])
                    if g and "order" in g:
                        player_guesses.append(
                            {
                                "player_id": p["id"],
                                "name": p["name"],
                                "color": p["color"],
                                "order": g["order"],
                                "correct_slots": int(g.get("correct_slots", 0)),
                                "is_correct": bool(g.get("is_correct")),
                                "points": g["points"],
                            }
                        )
                player_guesses.sort(key=lambda x: (-x["points"], x["name"].lower()))
                round_results = {
                    "type": "rank_it",
                    "correct_items": item["items"],
                    "fact": item.get("fact", ""),
                    "guesses": player_guesses,
                }
        elif item["type"] == "double_or_nothing":
            guesses_map = sess["guesses"].get(round_idx, {})
            viewer_g = guesses_map.get(viewer_id) if viewer_id else None
            wager_locked = bool(viewer_g and viewer_g.get("wager") is not None)
            current_prompt = {
                "round_number": round_idx + 1,
                "total_rounds": total_rounds,
                "id": item["id"],
                "type": "double_or_nothing",
                "category": item.get("category", "China Trivia"),
                "wager_locked": wager_locked,
                "my_wager": int(viewer_g["wager"]) if wager_locked else None,
                "min_wager": 500,
                "max_wager": 5000,
                "wager_step": 500,
            }
            if wager_locked or phase == "reveal":
                current_prompt["question"] = item["question"]
                current_prompt["options"] = item["options"]
            if phase == "reveal":
                player_guesses = []
                for p in sess["players"]:
                    g = guesses_map.get(p["id"])
                    if g and g.get("done"):
                        player_guesses.append(
                            {
                                "player_id": p["id"],
                                "name": p["name"],
                                "color": p["color"],
                                "wager": int(g.get("wager", 0)),
                                "choice_index": g.get("choice_index"),
                                "is_correct": bool(g.get("is_correct")),
                                "points": g["points"],
                            }
                        )
                player_guesses.sort(key=lambda x: (-x["points"], x["name"].lower()))
                round_results = {
                    "type": "double_or_nothing",
                    "correct_index": item["correct_index"],
                    "question": item["question"],
                    "options": item["options"],
                    "fact": item.get("fact", ""),
                    "guesses": player_guesses,
                }
        elif item["type"] == "real_or_bs":
            stmts = item["statements"]
            guesses_map = sess["guesses"].get(round_idx, {})
            viewer_g = guesses_map.get(viewer_id) if viewer_id else None
            hl_step = int(viewer_g.get("hl_step", 0)) if viewer_g else 0
            hl_streak = int(viewer_g.get("hl_streak", 0)) if viewer_g else 0
            hl_done = bool(viewer_g and viewer_g.get("hl_done"))
            hl_failed_step = viewer_g.get("hl_failed_step") if viewer_g else None
            hl_timed_out = bool(viewer_g and viewer_g.get("hl_timed_out"))
            hl_last_reveal = viewer_g.get("hl_last_reveal") if viewer_g else None
            active_idx = min(hl_step, len(stmts) - 1)
            cur_stmt = stmts[active_idx]
            current_prompt = {
                "round_number": round_idx + 1,
                "total_rounds": total_rounds,
                "id": item["id"],
                "type": "real_or_bs",
                "category": cur_stmt.get("category", "Real or BS?"),
                "statement": cur_stmt["statement"],
                "hl_step": hl_step,
                "hl_total_steps": 4,
                "hl_step_seconds": 10,
                "hl_streak": hl_streak,
                "hl_done": hl_done,
                "hl_failed_step": hl_failed_step,
                "hl_timed_out": hl_timed_out,
                "hl_last_reveal": hl_last_reveal,
            }
            if phase == "reveal":
                player_guesses = []
                for p in sess["players"]:
                    g = guesses_map.get(p["id"])
                    if g:
                        player_guesses.append(
                            {
                                "player_id": p["id"],
                                "name": p["name"],
                                "color": p["color"],
                                "hl_streak": int(g.get("hl_streak", 0)),
                                "is_correct": bool(g.get("is_correct")),
                                "points": g["points"],
                            }
                        )
                player_guesses.sort(key=lambda x: (-x["points"], x["name"].lower()))
                round_results = {
                    "type": "real_or_bs",
                    "statements": [
                        {
                            "statement": s["statement"],
                            "is_real": bool(s["is_real"]),
                            "category": s.get("category", ""),
                            "fact": s.get("fact", ""),
                        }
                        for s in stmts
                    ],
                    "guesses": player_guesses,
                }
        elif item["type"] == "beijing_subway":
            picked_line = (line_id or "").strip()
            if not picked_line:
                raise ValueError("Please click a subway line on the map.")
            is_correct = picked_line == item["id"]
            pts = 5000 if is_correct else 0
            round_guesses[player_id] = {
                "line_id": picked_line,
                "is_correct": is_correct,
                "points": pts,
            }
            player["score"] += pts
        else:
            if lat is None or lng is None:
                raise ValueError("Please drop a pin on the map.")
            picked_region = None
            if item["type"] in ("province", "beijing_district", "pin_the_dish"):
                is_bj = item["type"] == "beijing_district"
                region_id = (
                    item["province_id"] if item["type"] == "pin_the_dish" else item["id"]
                )
                dist_raw, inside = province_border_distance_km(
                    float(lat),
                    float(lng),
                    region_id,
                    item["lat"],
                    item["lng"],
                    is_beijing=is_bj,
                )
                dist = round(dist_raw, 1)
                score_type = "province" if item["type"] == "pin_the_dish" else item["type"]
                pts = compute_map_score(dist, score_type, inside_province=inside)
                if not inside:
                    picked_region = _find_containing_region(
                        float(lat), float(lng), is_beijing=is_bj
                    )
            else:
                inside = False
                dist = round(haversine_km(float(lat), float(lng), item["lat"], item["lng"]), 1)
                pts = compute_map_score(dist, item["type"], inside_province=False)
            round_guesses[player_id] = {
                "lat": round(float(lat), 4),
                "lng": round(float(lng), 4),
                "distance_km": dist,
                "inside_province": inside,
                "picked_region": picked_region,
                "points": pts,
            }
            player["score"] += pts

    active = _active_players(sess)
    if active and all(_is_player_done_round(item, round_guesses.get(p["id"])) for p in active):
        _enter_reveal_phase(sess)

    sess["updated_at"] = time.time()
    return _serialize_session(sess, viewer_id=player_id)



def advance_game_round(code: str, player_id: str) -> Dict[str, Any]:
    room_code = (code or "").strip().upper()
    sess = _SESSIONS.get(room_code)
    if not sess:
        raise ValueError("Game session not found.")
    if sess["host_id"] != player_id:
        raise ValueError("Only the host can advance the round.")

    if sess["phase"] == "playing":
        _enter_reveal_phase(sess)
    elif sess["phase"] == "reveal":
        if sess["current_round"] + 1 >= len(sess["rounds"]):
            sess["phase"] = "finished"
            sess["round_deadline"] = None
        else:
            sess["current_round"] += 1
            sess["phase"] = "playing"
            _start_round_timer(sess)

    sess["updated_at"] = time.time()
    return _serialize_session(sess, viewer_id=player_id)



def restart_game_session(
    code: str,
    player_id: str,
    rounds: Optional[int] = None,
    categories: Optional[List[str]] = None,
    timer_seconds: Optional[int] = None,
    vocab_max_hsk: Optional[int] = None,
) -> Dict[str, Any]:
    room_code = (code or "").strip().upper()
    sess = _SESSIONS.get(room_code)
    if not sess:
        raise ValueError("Game session not found.")
    if sess["host_id"] != player_id:
        raise ValueError("Only the host can restart the game.")

    new_cats = _normalize_categories(categories) if categories else list(sess["categories"])
    new_rounds = max(3, min(30, int(rounds or sess["requested_rounds"])))
    new_timer = (
        max(0, min(300, int(timer_seconds)))
        if timer_seconds is not None
        else int(sess.get("timer_seconds") or 0)
    )
    new_hsk = (
        max(1, min(6, int(vocab_max_hsk)))
        if vocab_max_hsk is not None
        else int(sess.get("vocab_max_hsk") or 4)
    )

    sess["categories"] = new_cats
    sess["requested_rounds"] = new_rounds
    sess["timer_seconds"] = new_timer
    sess["vocab_max_hsk"] = new_hsk
    sess["rounds"] = _pick_rounds(new_rounds, new_cats, vocab_max_hsk=new_hsk)
    sess["phase"] = "playing"
    sess["current_round"] = 0
    sess["guesses"] = {}
    sess["glitch_checked_rounds"] = set()
    sess["glitch_events"] = {}
    sess["roast_events"] = {}
    sess["last_roast_round"] = -999
    for p in sess["players"]:
        p["score"] = 0
        p["missed_streak"] = 0
        p["wrong_streak"] = 0
    _start_round_timer(sess)
    sess["updated_at"] = time.time()
    return _serialize_session(sess, viewer_id=player_id)

# ---------------------------------------------------------------------------
# Real-time Room WebSocket Hub (Voice WebRTC signaling, Targeted Emotes & Chat)
# ---------------------------------------------------------------------------

CHAOS_EVENTS = [
    {
        "emoji": "🌋",
        "eyebrow": "SEISMIC EVENT · ALERT",
        "title": "EARTHQUAKE!",
        "reason": "The ground just swallowed everyone's answer sheets.",
    },
    {
        "emoji": "🐼",
        "eyebrow": "WILDLIFE EMERGENCY",
        "title": "PANDA STAMPEDE!",
        "reason": "A gang of giant pandas ate the scoreboard.",
    },
    {
        "emoji": "🐉",
        "eyebrow": "IMPERIAL DECREE",
        "title": "DRAGON TAX!",
        "reason": "The Jade Emperor demanded an immediate tribute.",
    },
    {
        "emoji": "🥟",
        "eyebrow": "CULINARY CRISIS",
        "title": "DUMPLING COMA!",
        "reason": "Too many xiaolongbao caused a sudden brain freeze.",
    },
    {
        "emoji": "🛸",
        "eyebrow": "COSMIC ANOMALY",
        "title": "ALIEN ABDUCTION!",
        "reason": "UFOs beamed up everyone's geography notes.",
    },
    {
        "emoji": "🌪️",
        "eyebrow": "WEATHER WARNING",
        "title": "GOBI SANDSTORM!",
        "reason": "A fierce desert wind blew the pins right off the map.",
    },
    {
        "emoji": "🚇",
        "eyebrow": "BEIJING TRANSIT ALERT",
        "title": "LINE 10 RUSH HOUR!",
        "reason": "Everyone got trapped transferring at Guomao.",
    },
    {
        "emoji": "☄️",
        "eyebrow": "APOCALYPSE ALERT",
        "title": "METEOR STRIKE!",
        "reason": "A tiny space rock landed directly on the leaderboard.",
    },
    {
        "emoji": "🧧",
        "eyebrow": "FINANCIAL CRISIS",
        "title": "RED ENVELOPE AUDIT!",
        "reason": "The Lunar New Year tax collector arrived early.",
    },
    {
        "emoji": "🍵",
        "eyebrow": "TEA EMERGENCY",
        "title": "SPILLED OOLONG!",
        "reason": "Someone knocked hot tea all over the score server.",
    },
    {
        "emoji": "⚡",
        "eyebrow": "SPACE WEATHER",
        "title": "SOLAR FLARE!",
        "reason": "Cosmic rays mysteriously fried the scoreboard.",
    },
    {
        "emoji": "🦜",
        "eyebrow": "AVIAN INCIDENT",
        "title": "ROGUE MAGPIE!",
        "reason": "A very smug bird flew off with everyone's points.",
    },
]


class GameRoomHub:
    def __init__(self) -> None:
        # room_code -> { player_id -> WebSocket }
        self.connections: Dict[str, Dict[str, Any]] = {}
        # room_code -> set of player_ids with voice chat enabled
        self.voice_members: Dict[str, set] = {}

    async def connect(self, code: str, player_id: str, ws: Any) -> None:
        room = code.strip().upper()
        await ws.accept()
        self.connections.setdefault(room, {})[player_id] = ws
        # Inform the newly connected client of current voice participants
        await self._send_safe(
            ws,
            {
                "type": "voice_peers",
                "peers": sorted(self.voice_members.get(room, set())),
            },
        )

    async def disconnect(self, code: str, player_id: str) -> None:
        room = code.strip().upper()
        conns = self.connections.get(room)
        if conns and conns.get(player_id):
            conns.pop(player_id, None)
            if not conns:
                self.connections.pop(room, None)
        vm = self.voice_members.get(room)
        if vm and player_id in vm:
            vm.discard(player_id)
            if not vm:
                self.voice_members.pop(room, None)
            await self.broadcast(
                room,
                {
                    "type": "voice_peers",
                    "peers": sorted(self.voice_members.get(room, set())),
                    "left_id": player_id,
                },
            )

    async def _send_safe(self, ws: Any, payload: Dict[str, Any]) -> None:
        try:
            await ws.send_json(payload)
        except Exception:
            pass

    async def broadcast(
        self,
        room: str,
        payload: Dict[str, Any],
        target_ids: Optional[List[str]] = None,
    ) -> None:
        conns = self.connections.get(room, {})
        if not conns:
            return
        if target_ids is None:
            recipients = list(conns.values())
        else:
            tset = set(target_ids)
            recipients = [ws for pid, ws in conns.items() if pid in tset]
        for ws in recipients:
            await self._send_safe(ws, payload)

    async def handle_message(self, code: str, player_id: str, data: Dict[str, Any]) -> None:
        room = code.strip().upper()
        sess = _SESSIONS.get(room)
        if not sess:
            return
        sender = next((p for p in sess["players"] if p["id"] == player_id), None)
        if not sender:
            return

        mtype = str(data.get("type") or "")
        raw_targets = data.get("target_ids")
        clean_targets: List[str] = (
            [str(t) for t in raw_targets if t]
            if isinstance(raw_targets, list)
            else []
        )

        if mtype == "chat":
            await self.post_chat(room, player_id, str(data.get("text") or ""), clean_targets)

        elif mtype == "emote":
            await self.post_emote(room, player_id, str(data.get("emote_id") or ""), clean_targets)

        elif mtype == "voice_join":
            vm = self.voice_members.setdefault(room, set())
            vm.add(player_id)
            await self.broadcast(
                room,
                {
                    "type": "voice_peers",
                    "peers": sorted(vm),
                    "joined_id": player_id,
                },
            )

        elif mtype == "voice_leave":
            vm = self.voice_members.get(room)
            if vm:
                vm.discard(player_id)
                if not vm:
                    self.voice_members.pop(room, None)
            await self.broadcast(
                room,
                {
                    "type": "voice_peers",
                    "peers": sorted(self.voice_members.get(room, set())),
                    "left_id": player_id,
                },
            )

        elif mtype in ("rtc_offer", "rtc_answer", "rtc_ice"):
            target_id = str(data.get("target_id") or "")
            if not target_id:
                return
            target_ws = self.connections.get(room, {}).get(target_id)
            if target_ws:
                await self._send_safe(
                    target_ws,
                    {
                        "type": mtype,
                        "from_id": player_id,
                        "payload": data.get("payload"),
                    },
                )

    async def post_chat(
        self, code: str, player_id: str, text: str, target_ids: Optional[List[str]] = None
    ) -> Dict[str, Any]:
        room = code.strip().upper()
        sess = _SESSIONS.get(room)
        if not sess:
            raise ValueError("Game session not found.")
        sender = next((p for p in sess["players"] if p["id"] == player_id), None)
        if not sender:
            raise ValueError("Player not in session.")
        clean_text = (text or "").strip()[:280]
        if not clean_text:
            raise ValueError("Empty message.")
        clean_targets = [str(t) for t in (target_ids or []) if t]
        is_private = len(clean_targets) > 0
        target_names = [
            p["name"] for p in sess["players"] if p["id"] in set(clean_targets)
        ]
        event = {
            "type": "chat",
            "id": uuid.uuid4().hex[:10],
            "from_id": player_id,
            "from_name": sender["name"],
            "from_color": sender["color"],
            "text": clean_text,
            "is_private": is_private,
            "target_ids": clean_targets,
            "target_names": target_names,
            "ts": int(time.time() * 1000),
        }
        chat_log = sess.setdefault("chat_log", [])
        chat_log.append(event)
        if len(chat_log) > 100:
            del chat_log[:-100]
        sess["updated_at"] = time.time()

        recipients = list(set(clean_targets + [player_id])) if is_private else None
        await self.broadcast(room, event, target_ids=recipients)
        return event

    async def post_emote(
        self, code: str, player_id: str, emote_id: str, target_ids: Optional[List[str]] = None
    ) -> Dict[str, Any]:
        room = code.strip().upper()
        sess = _SESSIONS.get(room)
        if not sess:
            raise ValueError("Game session not found.")
        sender = next((p for p in sess["players"] if p["id"] == player_id), None)
        if not sender:
            raise ValueError("Player not in session.")
        clean_emote = (emote_id or "").strip()[:32]
        if not clean_emote:
            raise ValueError("Empty emote.")
        clean_targets = [str(t) for t in (target_ids or []) if t]
        is_private = len(clean_targets) > 0
        target_names = [
            p["name"] for p in sess["players"] if p["id"] in set(clean_targets)
        ]
        event = {
            "type": "emote",
            "id": uuid.uuid4().hex[:10],
            "emote_id": clean_emote,
            "from_id": player_id,
            "from_name": sender["name"],
            "from_color": sender["color"],
            "is_private": is_private,
            "target_ids": clean_targets,
            "target_names": target_names,
            "ts": int(time.time() * 1000),
        }
        emote_log = sess.setdefault("emote_log", [])
        emote_log.append(event)
        if len(emote_log) > 40:
            del emote_log[:-40]
        sess["updated_at"] = time.time()

        # Deliver emotes ONLY to other players (never to the sender's own screen)
        if is_private:
            recipients = [pid for pid in clean_targets if pid != player_id]
        else:
            recipients = [
                pid
                for pid in self.connections.get(room, {}).keys()
                if pid != player_id
            ]
        await self.broadcast(room, event, target_ids=recipients)
        return event

    async def trigger_earthquake(self, code: str, player_id: str) -> Dict[str, Any]:
        room = code.strip().upper()
        sess = _SESSIONS.get(room)
        if not sess:
            raise ValueError("Game session not found.")
        if sess["host_id"] != player_id:
            raise ValueError("Only the host can trigger this.")
        if sess["phase"] not in ("playing", "reveal"):
            raise ValueError("Match is not active.")

        penalty = 10000
        affected_count = 0
        active = _active_players(sess)
        for p in active:
            if p["id"] != sess["host_id"]:
                p["score"] -= penalty  # negative scores allowed!
                affected_count += 1

        eq_log = sess.setdefault("earthquake_log", [])
        last_title = eq_log[-1].get("title") if eq_log else None
        pool = [e for e in CHAOS_EVENTS if e["title"] != last_title] or CHAOS_EVENTS
        chosen = random.choice(pool)

        event = {
            "type": "earthquake",
            "id": uuid.uuid4().hex[:10],
            "penalty": penalty,
            "affected_count": affected_count,
            "total_players": len(active),
            "emoji": chosen["emoji"],
            "eyebrow": chosen["eyebrow"],
            "title": chosen["title"],
            "reason": chosen["reason"],
            "ts": int(time.time() * 1000),
        }
        eq_log.append(event)
        if len(eq_log) > 20:
            del eq_log[:-20]
        sess["updated_at"] = time.time()

        await self.broadcast(room, event, target_ids=None)
        return {
            "event": event,
            "state": _serialize_session(sess, viewer_id=player_id),
        }


room_hub = GameRoomHub()

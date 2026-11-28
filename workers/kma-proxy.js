// Cloudflare Worker: 기상청 API허브(apihub.kma.go.kr) 통합 실시간 프록시
// - AWS(방재기상관측) 1분 실측: 기온, 풍향, 풍속, 순간돌풍, 15분/60분/일 강수
// - ASOS(종관기상관측) 72시간 추세: 해면기압, 3시간 기압변화, 72시간 평균기온, 일교차, 시간당 최대강수, 구름량
// - 평년값(sfc_norm1): 당일 평년 평균기온 대비 편차
// - 기상특보(wrn_now_data): 워킹 출조용 육상 특보(강풍/호우/한파/폭염/태풍 등)
// 배포 전 Secret 등록 필수: npx wrangler secret put KMA_API_KEY

const ASOS_STATIONS = [
  { stn: 108, name: "서울", lat: 37.5714, lon: 126.9658 },
  { stn: 112, name: "인천", lat: 37.4777, lon: 126.6249 },
  { stn: 119, name: "수원", lat: 37.2575, lon: 126.9830 },
  { stn: 202, name: "양평", lat: 37.4886, lon: 127.4945 },
  { stn: 203, name: "이천", lat: 37.2640, lon: 127.4842 },
  { stn: 98,  name: "동두천", lat: 37.9019, lon: 127.0607 },
  { stn: 99,  name: "파주", lat: 37.8859, lon: 126.7665 },
  { stn: 101, name: "춘천", lat: 37.9026, lon: 127.7357 },
  { stn: 114, name: "원주", lat: 37.3375, lon: 127.9466 },
  { stn: 105, name: "강릉", lat: 37.7515, lon: 128.8910 },
  { stn: 127, name: "충주", lat: 36.9705, lon: 127.9525 },
  { stn: 131, name: "청주", lat: 36.6392, lon: 127.4407 },
  { stn: 221, name: "제천", lat: 37.1593, lon: 128.1943 },
  { stn: 133, name: "대전", lat: 36.3720, lon: 127.3721 },
  { stn: 232, name: "천안", lat: 36.7622, lon: 127.2928 },
  { stn: 129, name: "서산", lat: 36.7766, lon: 126.4939 },
  { stn: 235, name: "보령", lat: 36.3272, lon: 126.5574 },
  { stn: 236, name: "부여", lat: 36.2724, lon: 126.9208 },
  { stn: 146, name: "전주", lat: 35.8409, lon: 127.1172 },
  { stn: 140, name: "군산", lat: 36.0053, lon: 126.7614 },
  { stn: 247, name: "남원", lat: 35.4024, lon: 127.3337 },
  { stn: 156, name: "광주", lat: 35.1729, lon: 126.8916 },
  { stn: 165, name: "목포", lat: 34.8169, lon: 126.3812 },
  { stn: 174, name: "순천", lat: 35.0204, lon: 127.3694 },
  { stn: 168, name: "여수", lat: 34.7393, lon: 127.7406 },
  { stn: 136, name: "안동", lat: 36.5729, lon: 128.7073 },
  { stn: 143, name: "대구", lat: 35.8780, lon: 128.6530 },
  { stn: 138, name: "포항", lat: 36.0320, lon: 129.3800 },
  { stn: 192, name: "진주", lat: 35.1638, lon: 128.0400 },
  { stn: 155, name: "창원", lat: 35.1702, lon: 128.5728 },
  { stn: 152, name: "울산", lat: 35.5824, lon: 129.3347 },
  { stn: 159, name: "부산", lat: 35.1047, lon: 129.0320 },
  { stn: 184, name: "제주", lat: 33.5141, lon: 126.5297 }
];

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type"
};

let awsStationsCache = { expiresAt: 0, list: [] };

function jsonResponse(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...CORS_HEADERS,
      ...extraHeaders
    }
  });
}

function haversineKm(lat1, lon1, lat2, lon2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function findNearestAsosStation(lat, lon) {
  let best = ASOS_STATIONS[0];
  let minDist = Infinity;
  for (const s of ASOS_STATIONS) {
    const d = haversineKm(lat, lon, s.lat, s.lon);
    if (d < minDist) {
      minDist = d;
      best = s;
    }
  }
  return { ...best, distKm: Math.round(minDist * 10) / 10 };
}

function getKstParts(date) {
  const kst = new Date(date.getTime() + 9 * 3600 * 1000);
  return {
    y: kst.getUTCFullYear(),
    m: kst.getUTCMonth() + 1,
    d: kst.getUTCDate(),
    hh: kst.getUTCHours(),
    mm: String(kst.getUTCMonth() + 1).padStart(2, "0"),
    dd: String(kst.getUTCDate()).padStart(2, "0"),
    hStr: String(kst.getUTCHours()).padStart(2, "0")
  };
}

function formatKstParam(date) {
  const k = getKstParts(date);
  return `${k.y}${k.mm}${k.dd}${k.hStr}00`;
}

function parseNum(val, minValid = -9) {
  const n = Number(val);
  if (!Number.isFinite(n) || n <= minValid) return null;
  return n;
}

function mapToWmoCode(precip, cloudTenths, ww) {
  if (ww != null) {
    if (ww >= 90) return 95;
    if (ww >= 70 && ww < 80) return 71;
    if (ww >= 50 && ww < 70) return 61;
    if (ww >= 40 && ww < 50) return 45;
  }
  if (precip != null && precip > 0) return 61;
  if (cloudTenths != null) {
    if (cloudTenths <= 2) return 0;
    if (cloudTenths <= 6) return 2;
    return 3;
  }
  return 1;
}

function parseKmaAsosText(rawText) {
  const lines = rawText.split(/\r?\n/);
  let headers = null;
  const rows = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith("#")) {
      if (trimmed.includes("YYMMDDHHMI") && trimmed.includes("STN")) {
        headers = trimmed.replace(/^#+\s*/, "").split(/\s+/);
      }
      continue;
    }
    const cols = trimmed.split(/\s+/);
    if (cols.length < 12 || !/^\d{12}$/.test(cols[0])) continue;

    const idx = (name, fallback) => {
      if (!headers) return fallback;
      const found = headers.indexOf(name);
      return found >= 0 ? found : fallback;
    };

    rows.push({
      tm: cols[idx("YYMMDDHHMI", 0)],
      wd: parseNum(cols[idx("WD", 2)]),
      ws: parseNum(cols[idx("WS", 3)]),
      pa: parseNum(cols[idx("PA", 7)]),
      ps: parseNum(cols[idx("PS", 8)]),
      ta: parseNum(cols[idx("TA", 11)], -50),
      rn: parseNum(cols[idx("RN", 15)]),
      ww: parseNum(cols[idx("WW", 23)]),
      caTot: parseNum(cols[idx("CA_TOT", 24)])
    });
  }

  return rows;
}

async function fetchAwsStations(authKey) {
  if (Date.now() < awsStationsCache.expiresAt && awsStationsCache.list.length > 0) {
    return awsStationsCache.list;
  }

  const url = `https://apihub.kma.go.kr/api/typ01/url/stn_inf.php?inf=AWS&stn=0&help=0&authKey=${encodeURIComponent(authKey)}`;
  const res = await fetch(url);
  if (!res.ok) return [];

  const text = new TextDecoder("euc-kr").decode(await res.arrayBuffer());
  const list = [];

  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const cols = trimmed.split(/\s+/);
    if (cols.length < 10) continue;
    const stn = parseInt(cols[0], 10);
    const lon = parseFloat(cols[1]);
    const lat = parseFloat(cols[2]);
    const name = cols[8];
    const lawAddr = cols.slice(12).join(" ");
    if (!Number.isFinite(stn) || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    list.push({ stn, name, lat, lon, lawAddr });
  }

  if (list.length > 0) {
    awsStationsCache = { expiresAt: Date.now() + 24 * 3600 * 1000, list };
  }
  return list;
}

async function fetchNearestValidAws(lat, lon, authKey) {
  const [stations, minRes] = await Promise.all([
    fetchAwsStations(authKey),
    fetch(`https://apihub.kma.go.kr/api/typ01/cgi-bin/url/nph-aws2_min?stn=0&disp=1&help=0&authKey=${encodeURIComponent(authKey)}`)
  ]);
  if (!stations.length || !minRes.ok) return null;

  const minText = await minRes.text();
  const obsByStn = new Map();
  for (const line of minText.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const c = trimmed.split(",");
    if (c.length < 18) continue;
    const stn = parseInt(c[1], 10);
    const ta = parseNum(c[8], -49);
    if (!Number.isFinite(stn) || ta == null) continue;
    obsByStn.set(stn, {
      observedAt: c[0],
      wd: parseNum(c[6], -49) ?? parseNum(c[2], -49),
      ws: parseNum(c[7], -49) ?? parseNum(c[3], -49),
      wss: parseNum(c[5], -49),
      ta,
      precip15m: parseNum(c[10], -49) ?? 0,
      precip60m: parseNum(c[11], -49) ?? 0,
      precipDay: parseNum(c[13], -49) ?? 0
    });
  }

  const ranked = stations
    .filter((s) => obsByStn.has(s.stn))
    .map((s) => ({ ...s, distKm: Math.round(haversineKm(lat, lon, s.lat, s.lon) * 10) / 10 }))
    .sort((a, b) => a.distKm - b.distKm);

  if (!ranked.length) return null;
  const best = ranked[0];
  return { station: best, obs: obsByStn.get(best.stn) };
}

async function fetchDailyNormalTemp(stn, kstDate, authKey) {
  const url = `https://apihub.kma.go.kr/api/typ01/url/sfc_norm1.php?tmst=2021&norm=D&stn=${stn}&MM1=${kstDate.m}&DD1=${kstDate.d}&MM2=${kstDate.m}&DD2=${kstDate.d}&help=0&authKey=${encodeURIComponent(authKey)}`;
  const res = await fetch(url);
  if (!res.ok) return null;
  const text = new TextDecoder("euc-kr").decode(await res.arrayBuffer());
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const cols = trimmed.split(",");
    if (cols.length < 7) continue;
    const ta = parseFloat(cols[4]);
    if (Number.isFinite(ta)) {
      return Math.round(ta * 10) / 10;
    }
  }
  return null;
}

function extractRegionTokens(lawAddr, stationName) {
  const tokens = new Set();
  if (stationName) tokens.add(stationName.replace(/\(.*\)/g, "").trim());
  if (lawAddr) {
    const parts = lawAddr.split(/\s+/).slice(0, 2);
    for (const p of parts) {
      const cleaned = p
        .replace(/(특별자치도|특별자치시|특별시|광역시|도|시|군|구)$/g, "")
        .trim();
      if (cleaned.length >= 2) tokens.add(cleaned);
    }
  }
  return Array.from(tokens);
}

async function fetchActiveLandWarnings(regionTokens, authKey) {
  const url = `https://apihub.kma.go.kr/api/typ01/url/wrn_now_data.php?fe=f&tm=&disp=1&help=0&authKey=${encodeURIComponent(authKey)}`;
  const res = await fetch(url);
  if (!res.ok) return [];

  let items;
  try {
    items = await res.json();
  } catch (_) {
    return [];
  }
  if (!Array.isArray(items)) return [];

  const matched = [];
  for (const item of items) {
    const regId = String(item.REG_ID || "").trim();
    const wrn = String(item.WRN || "").trim();
    const lvl = String(item.LVL || "").trim();
    const regKo = String(item.REG_KO || "").trim();
    const regUpKo = String(item.REG_UP_KO || "").trim();

    if (!wrn || regId.startsWith("S") || wrn.includes("풍랑") || wrn.includes("해일")) continue;
    if (lvl.includes("해제")) continue;

    const areaText = `${regUpKo} ${regKo}`;
    const isHit = regionTokens.some((t) => areaText.includes(t));
    if (isHit) {
      matched.push({
        region: regKo || regUpKo,
        type: wrn,
        level: lvl,
        effectiveAt: item.TM_EF || ""
      });
    }
  }
  return matched.slice(0, 3);
}

async function handleRawrisWaterLevel(equipNo) {
  if (!/^\d{1,8}$/.test(String(equipNo || ""))) {
    return jsonResponse({ ok: false, error: "Valid numeric equip_no is required" }, 400);
  }
  const targetUrl = `https://rawris-am.ekr.or.kr/wrms/query/json?qid=rawris.wrms.gis.popup.view_info_reservoir&db_type=undefined&equip_no=${equipNo}`;
  try {
    const res = await fetch(targetUrl, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"
      },
      signal: AbortSignal.timeout(5000)
    });
    if (!res.ok) {
      return jsonResponse({ ok: false, error: `RAWRIS HTTP ${res.status}` }, 502);
    }
    const rows = await res.json();
    const row = Array.isArray(rows) && rows[0] ? rows[0] : null;
    if (!row || !row.equip_name) {
      return jsonResponse({ ok: false, error: "No RAWRIS reservoir data returned" }, 404);
    }
    return jsonResponse(
      { ok: true, data: row },
      200,
      { "Cache-Control": "public, max-age=300" }
    );
  } catch (err) {
    return jsonResponse({ ok: false, error: `RAWRIS fetch failed: ${err.message}` }, 502);
  }
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    if (url.pathname === "/rawris" || url.searchParams.has("equip_no")) {
      return handleRawrisWaterLevel(url.searchParams.get("equip_no"));
    }

    if (!env.KMA_API_KEY) {
      return jsonResponse({ ok: false, error: "KMA_API_KEY secret is not configured" }, 500);
    }

    const lat = parseFloat(url.searchParams.get("lat"));
    const lon = parseFloat(url.searchParams.get("lon"));
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
      return jsonResponse({ ok: false, error: "Query parameters lat and lon are required" }, 400);
    }

    const asosStation = findNearestAsosStation(lat, lon);
    const now = new Date();
    const start = new Date(now.getTime() - 72 * 3600 * 1000);
    const tm1 = formatKstParam(start);
    const tm2 = formatKstParam(now);
    const kstNow = getKstParts(now);

    const asosUrl = `https://apihub.kma.go.kr/api/typ01/url/kma_sfctm3.php?tm1=${tm1}&tm2=${tm2}&stn=${asosStation.stn}&help=0&authKey=${encodeURIComponent(env.KMA_API_KEY)}`;

    const [asosRes, awsOutcome, normalOutcome] = await Promise.allSettled([
      fetch(asosUrl),
      fetchNearestValidAws(lat, lon, env.KMA_API_KEY),
      fetchDailyNormalTemp(asosStation.stn, kstNow, env.KMA_API_KEY)
    ]);

    if (asosRes.status !== "fulfilled" || !asosRes.value.ok) {
      const status = asosRes.status === "fulfilled" ? asosRes.value.status : 502;
      return jsonResponse({ ok: false, error: `KMA ASOS HTTP ${status}` }, 502);
    }

    const asosText = await asosRes.value.text();
    const rows = parseKmaAsosText(asosText);
    if (rows.length === 0) {
      return jsonResponse({ ok: false, error: "No KMA ASOS observation rows returned" }, 502);
    }

    const awsData = awsOutcome.status === "fulfilled" ? awsOutcome.value : null;
    const normalTemp = normalOutcome.status === "fulfilled" ? normalOutcome.value : null;

    const regionTokens = extractRegionTokens(
      awsData?.station?.lawAddr || "",
      awsData?.station?.name || asosStation.name
    );
    const warnings = await fetchActiveLandWarnings(regionTokens, env.KMA_API_KEY).catch(() => []);

    const latest = rows[rows.length - 1];
    const row3h = rows.length >= 4 ? rows[rows.length - 4] : rows[0];
    const row24h = rows.length >= 25 ? rows[rows.length - 25] : rows[0];
    const last24Rows = rows.slice(-24);

    const latestPressure = latest.ps ?? latest.pa ?? 1015;
    const prev3hPressure = row3h.ps ?? row3h.pa ?? latestPressure;
    const pressureDiff3h = Math.round((latestPressure - prev3hPressure) * 10) / 10;

    const validTemps72h = rows.map((r) => r.ta).filter((t) => t != null);
    const avgTemp72h = validTemps72h.length
      ? Math.round((validTemps72h.reduce((s, t) => s + t, 0) / validTemps72h.length) * 10) / 10
      : null;

    const validTemps24h = last24Rows.map((r) => r.ta).filter((t) => t != null);
    const diurnalRange24h = validTemps24h.length >= 2
      ? Math.round((Math.max(...validTemps24h) - Math.min(...validTemps24h)) * 10) / 10
      : 0;

    const airTemp = awsData?.obs?.ta ?? latest.ta ?? 15;
    const prev24hTemp = row24h.ta ?? latest.ta ?? airTemp;
    const tempDiff24h = Math.round((airTemp - prev24hTemp) * 10) / 10;

    const windSpeedMs = awsData?.obs?.ws ?? latest.ws ?? 1.5;
    const gustSpeedMs = awsData?.obs?.wss ?? null;
    const windDirDeg =
      awsData?.obs?.wd != null
        ? Math.round(awsData.obs.wd) % 360
        : latest.wd != null
          ? (latest.wd * 10) % 360
          : 225;

    const precipitation = awsData?.obs?.precip60m ?? latest.rn ?? 0;
    const precip72h = Math.round(rows.reduce((sum, r) => sum + (r.rn ?? 0), 0) * 10) / 10;
    const maxHourlyPrecip72h = Math.round(
      rows.reduce((m, r) => Math.max(m, r.rn ?? 0), 0) * 10
    ) / 10;

    const apparentTemp =
      airTemp <= 10 && windSpeedMs > 1.3
        ? Math.round((13.12 + 0.6215 * airTemp - 11.37 * (windSpeedMs * 3.6) ** 0.16 + 0.3965 * airTemp * (windSpeedMs * 3.6) ** 0.16) * 10) / 10
        : airTemp;

    const normalDiff = normalTemp != null ? Math.round((airTemp - normalTemp) * 10) / 10 : null;
    const sourceLabel = awsData
      ? `기상청 AWS(${awsData.station.name}) · ASOS(${asosStation.name})`
      : `기상청(${asosStation.name})`;

    return jsonResponse(
      {
        ok: true,
        station: asosStation,
        awsStation: awsData ? awsData.station : null,
        observedAt: awsData?.obs?.observedAt || latest.tm,
        airTemp,
        apparentTemp,
        windSpeedMs,
        gustSpeedMs,
        windDirDeg,
        pressure: Math.round(latestPressure * 10) / 10,
        pressureDiff3h,
        tempDiff24h,
        avgTemp72h,
        diurnalRange24h,
        precipitation,
        precip72h,
        maxHourlyPrecip72h,
        normalTemp,
        normalDiff,
        warnings,
        weatherCode: mapToWmoCode(precipitation, latest.caTot, latest.ww),
        sourceLabel
      },
      200,
      { "Cache-Control": "public, max-age=300" }
    );
  }
};

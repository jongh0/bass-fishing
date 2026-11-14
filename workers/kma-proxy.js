// Cloudflare Worker: 기상청 API허브(apihub.kma.go.kr) ASOS 실시간 기상 프록시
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

function findNearestStation(lat, lon) {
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

function formatKstParam(date) {
  const kst = new Date(date.getTime() + 9 * 3600 * 1000);
  const y = kst.getUTCFullYear();
  const m = String(kst.getUTCMonth() + 1).padStart(2, "0");
  const d = String(kst.getUTCDate()).padStart(2, "0");
  const hh = String(kst.getUTCHours()).padStart(2, "0");
  return `${y}${m}${d}${hh}00`;
}

function parseNum(val) {
  const n = Number(val);
  if (!Number.isFinite(n) || n <= -9) return null;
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
      ta: parseNum(cols[idx("TA", 11)]),
      rn: parseNum(cols[idx("RN", 15)]),
      ww: parseNum(cols[idx("WW", 23)]),
      caTot: parseNum(cols[idx("CA_TOT", 24)])
    });
  }

  return rows;
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    if (!env.KMA_API_KEY) {
      return jsonResponse({ ok: false, error: "KMA_API_KEY secret is not configured" }, 500);
    }

    const url = new URL(request.url);
    const lat = parseFloat(url.searchParams.get("lat"));
    const lon = parseFloat(url.searchParams.get("lon"));
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
      return jsonResponse({ ok: false, error: "Query parameters lat and lon are required" }, 400);
    }

    const station = findNearestStation(lat, lon);
    const now = new Date();
    const start = new Date(now.getTime() - 72 * 3600 * 1000);
    const tm1 = formatKstParam(start);
    const tm2 = formatKstParam(now);

    const kmaUrl = `https://apihub.kma.go.kr/api/typ01/url/kma_sfctm3.php?tm1=${tm1}&tm2=${tm2}&stn=${station.stn}&help=0&authKey=${encodeURIComponent(env.KMA_API_KEY)}`;

    const res = await fetch(kmaUrl);
    if (!res.ok) {
      return jsonResponse({ ok: false, error: `KMA API HTTP ${res.status}` }, 502);
    }

    const text = await res.text();
    const rows = parseKmaAsosText(text);
    if (rows.length === 0) {
      return jsonResponse({ ok: false, error: "No KMA ASOS observation rows returned" }, 502);
    }

    const latest = rows[rows.length - 1];
    const row3h = rows.length >= 4 ? rows[rows.length - 4] : rows[0];
    const row24h = rows.length >= 25 ? rows[rows.length - 25] : rows[0];

    const latestPressure = latest.ps ?? latest.pa ?? 1015;
    const prev3hPressure = row3h.ps ?? row3h.pa ?? latestPressure;
    const pressureDiff3h = Math.round((latestPressure - prev3hPressure) * 10) / 10;

    const airTemp = latest.ta ?? 15;
    const prev24hTemp = row24h.ta ?? airTemp;
    const tempDiff24h = Math.round((airTemp - prev24hTemp) * 10) / 10;

    const windSpeedMs = latest.ws ?? 1.5;
    const windDirDeg = latest.wd != null ? (latest.wd * 10) % 360 : 225;
    const precipitation = latest.rn ?? 0;
    const precip72h = Math.round(rows.reduce((sum, r) => sum + (r.rn ?? 0), 0) * 10) / 10;

    // 간단한 체감온도 근사 (풍속 반영)
    const apparentTemp =
      airTemp <= 10 && windSpeedMs > 1.3
        ? Math.round((13.12 + 0.6215 * airTemp - 11.37 * (windSpeedMs * 3.6) ** 0.16 + 0.3965 * airTemp * (windSpeedMs * 3.6) ** 0.16) * 10) / 10
        : airTemp;

    return jsonResponse(
      {
        ok: true,
        station,
        observedAt: latest.tm,
        airTemp,
        apparentTemp,
        windSpeedMs,
        windDirDeg,
        pressure: Math.round(latestPressure * 10) / 10,
        pressureDiff3h,
        tempDiff24h,
        precipitation,
        precip72h,
        weatherCode: mapToWmoCode(precipitation, latest.caTot, latest.ww),
        sourceLabel: `기상청(${station.name})`
      },
      200,
      { "Cache-Control": "public, max-age=600" }
    );
  }
};

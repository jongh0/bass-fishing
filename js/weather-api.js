// === 실시간 GPS 위치 · 기상 · 기압 · 농어촌공사(RAWRIS) 수위 · 월령 · 수온 추정 · 배스 활성도 엔진 ===

const WeatherEngine = {
  currentData: null,
  waterLevelsCache: null,
  kmaProxyUrl: "https://bass-kma-proxy.jongh0.workers.dev", // Cloudflare Worker 기상청 실시간 프록시

  getConfiguredKmaProxyUrl() {
    try {
      const params = new URLSearchParams(window.location.search);
      const fromQuery = params.get("kma_proxy");
      if (fromQuery && /^https?:\/\//i.test(fromQuery)) {
        localStorage.setItem("bass_kma_proxy_url", fromQuery.replace(/\/+$/, ""));
      }
      const fromStorage = localStorage.getItem("bass_kma_proxy_url");
      return (this.kmaProxyUrl || fromStorage || "").replace(/\/+$/, "");
    } catch (_) {
      return (this.kmaProxyUrl || "").replace(/\/+$/, "");
    }
  },

  async fetchKmaProxyWeather(lat, lon) {
    const baseUrl = this.getConfiguredKmaProxyUrl();
    if (!baseUrl) return null;

    const res = await this.fetchWithTimeout(`${baseUrl}?lat=${lat}&lon=${lon}`, 5500);
    if (!res.ok) throw new Error(`KMA proxy HTTP ${res.status}`);
    const data = await res.json();
    if (!data || !data.ok) throw new Error(data?.error || "KMA proxy invalid response");

    return {
      airTemp: data.airTemp,
      apparentTemp: data.apparentTemp,
      windSpeedMs: data.windSpeedMs,
      gustSpeedMs: data.gustSpeedMs ?? null,
      windDir: this.getWindDirText(data.windDirDeg ?? 225),
      windDirDeg: data.windDirDeg ?? 225,
      pressure: data.pressure,
      pressureDiff3h: data.pressureDiff3h ?? 0,
      tempDiff24h: data.tempDiff24h ?? 0,
      avgTemp72h: data.avgTemp72h ?? null,
      diurnalRange24h: data.diurnalRange24h ?? null,
      precipitation: data.precipitation ?? 0,
      precip72h: data.precip72h ?? 0,
      maxHourlyPrecip72h: data.maxHourlyPrecip72h ?? 0,
      normalTemp: data.normalTemp ?? null,
      normalDiff: data.normalDiff ?? null,
      warnings: Array.isArray(data.warnings) ? data.warnings : [],
      weatherCode: data.weatherCode ?? 1,
      sunriseStr: null,
      sunsetStr: null,
      sourceLabel: data.sourceLabel || "기상청"
    };
  },

  // WMO Weather Code -> 한글 상태 및 아이콘
  getWeatherDesc(code) {
    if (code === 0) return { text: "맑음 (직사광)", icon: "☀️", cloudFactor: "clear" };
    if (code === 1 || code === 2) return { text: "구름 조금", icon: "🌤️", cloudFactor: "partly" };
    if (code === 3) return { text: "흐림 (로우라이트 호조건!)", icon: "☁️", cloudFactor: "overcast" };
    if (code >= 45 && code <= 48) return { text: "안개 (수면 경계심 하락)", icon: "🌫️", cloudFactor: "overcast" };
    if (code >= 51 && code <= 67) return { text: "비 / 이슬비 (피딩 활성!)", icon: "🌧️", cloudFactor: "rain" };
    if (code >= 71 && code <= 77) return { text: "눈 / 진눈깨비", icon: "❄️", cloudFactor: "snow" };
    if (code >= 80 && code <= 82) return { text: "소나기", icon: "🌦️", cloudFactor: "rain" };
    if (code >= 95) return { text: "뇌우 / 강한 비바람", icon: "⛈️", cloudFactor: "storm" };
    return { text: "보통", icon: "🌤️", cloudFactor: "partly" };
  },

  // 풍향 각도 -> 8방위 한글
  getWindDirText(deg) {
    const dirs = ["북풍", "북동풍", "동풍", "남동풍", "남풍", "남서풍", "서풍", "북서풍"];
    return dirs[Math.round(((deg %= 360) < 0 ? deg + 360 : deg) / 45) % 8];
  },

  // 음력 월령(Moon Phase) 및 물때 계산 (보름/그믐 대물 찬스 판별)
  getMoonPhase(date = new Date()) {
    const lp = 2551443;
    const now = date.getTime() / 1000;
    const newMoonRef = new Date("2024-01-11T11:57:00Z").getTime() / 1000;
    const phaseSec = ((now - newMoonRef) % lp + lp) % lp;
    const phaseRatio = phaseSec / lp;
    const lunarAge = Math.round(phaseRatio * 29.53 * 10) / 10;

    let label = "";
    let icon = "🌙";
    let bonus = 0;
    let tip = "";

    if (phaseRatio < 0.06 || phaseRatio > 0.94) {
      label = "삭 / 그믐 (어두운 밤 · 사리 물때)";
      icon = "🌑";
      bonus = 8;
      tip = "달빛이 없는 그믐/삭 전후는 대물 배스의 경계심이 낮아져 아침 첫피딩과 야간 블랙 컬러 탑워터·러버지그에 런커 확률이 급상승합니다.";
    } else if (phaseRatio >= 0.44 && phaseRatio <= 0.56) {
      label = "보름달 / 만월 (대사리 · 산란/야간 피딩)";
      icon = "🌕";
      bonus = 9;
      tip = "만월(보름) 전후 3일은 연중 배스의 야간 섭식과 봄철 산란 본능이 가장 강해지는 시기입니다. 해질녘~심야 피딩을 적극 노리세요.";
    } else if ((phaseRatio >= 0.20 && phaseRatio <= 0.30) || (phaseRatio >= 0.70 && phaseRatio <= 0.80)) {
      label = "상현달 / 하현달 (중물때)";
      icon = "🌓";
      bonus = 3;
      tip = "낮과 밤의 수중 활성 밸런스가 무난한 시기입니다. 일출·일몰 골든타임과 수온 상승 시간대에 집중하세요.";
    } else {
      label = `음력 약 ${Math.round(lunarAge)}일경`;
      icon = phaseRatio < 0.5 ? "🌒" : "🌖";
      bonus = 4;
      tip = "기본적인 일출·일몰 피딩 패턴과 기압 변화 추이에 맞춰 공략 수심층을 조절하세요.";
    }

    return { lunarAge, label, icon, bonus, tip };
  },

  // 현재 월(Month) 기반 계절 판별
  getSeasonFromDate(date = new Date()) {
    const m = date.getMonth() + 1;
    if (m >= 3 && m <= 5) return "spring";
    if (m >= 6 && m <= 8) return "summer";
    if (m >= 9 && m <= 11) return "autumn";
    return "winter";
  },

  // 기온(72시간 평균 우선) + 계절별 수체 열용량 보정으로 현실적인 추정 수온(Water Temp) 산출
  estimateWaterTemp(airTemp, date = new Date(), avgTemp72h = null) {
    const m = date.getMonth() + 1;
    const monthlyBaseWater = {
      1: 5, 2: 6, 3: 10, 4: 15, 5: 20, 6: 24,
      7: 27, 8: 28, 9: 24, 10: 18, 11: 12, 12: 7
    };
    const base = monthlyBaseWater[m] || 16;
    const estimated =
      avgTemp72h != null
        ? Math.round(base * 0.45 + avgTemp72h * 0.35 + airTemp * 0.20)
        : Math.round(base * 0.55 + airTemp * 0.45);
    return Math.max(4, Math.min(30, estimated));
  },

  // 워킹(연안) 배스 낚시 전용 기상 인사이트 생성 (바람맞이 연안 · 72h 추세/턴오버 · 평년 편차 · 특보)
  buildShoreWeatherInsights(w) {
    const insights = [];
    const windSpeed = w.windSpeedMs ?? 0;
    const gust = w.gustSpeedMs;
    const deg = w.windDirDeg;

    if (windSpeed >= 2.0 && deg != null) {
      const targetDir = this.getWindDirText((deg + 180) % 360).replace("풍", "쪽");
      const leewardDir = this.getWindDirText(deg).replace("풍", "쪽");
      const gustNote =
        gust != null && gust >= 7.0
          ? ` 순간돌풍(${gust}m/s)이 강하므로 캐스팅 비거리와 라인 슬랙 관리를 위해 메탈바이브·프리리그·무거운 스피너베이트가 유리합니다.`
          : "";
      insights.push({
        title: `🧭 워킹 연안 바람 공략 (${w.windDir} ${windSpeed}m/s)`,
        badge: gust != null && gust >= 7.0 ? `돌풍 ${gust}m/s` : "연안 포지셔닝",
        color: "#38bdf8",
        desc: `바람이 불어 닿는 <strong>${targetDir} 연안(바람맞이)</strong>에 플랑크톤과 베이트피시가 몰립니다. 무빙 루어로 먼저 탐색하고, 입질이 예민하거나 맞바람 캐스팅이 버거우면 <strong>${leewardDir} 연안(바람 등진 곳)</strong>에서 피네스 채비로 전환하세요.${gustNote}`
      });
    } else if (gust != null && gust >= 7.0) {
      insights.push({
        title: `💨 순간돌풍 주의 (${gust}m/s)`,
        badge: "캐스팅 유의",
        color: "#f59e0b",
        desc: "평균 풍속 대비 순간 돌풍이 강합니다. 라이트 라인의 원줄이 바람에 날려 바텀 감도가 떨어질 수 있으니 싱커 무게를 한 단계 올리세요."
      });
    }

    const m = new Date().getMonth() + 1;
    const range24 = w.diurnalRange24h;
    const diff24 = w.tempDiff24h ?? 0;
    const maxRain = w.maxHourlyPrecip72h ?? 0;
    const rain72 = w.precip72h ?? 0;

    if ((m >= 9 && m <= 12) && ((range24 != null && range24 >= 12) || diff24 <= -5)) {
      insights.push({
        title: "🌡️ 급냉 · 턴오버 경보 (72시간 기온 추세)",
        badge: range24 != null ? `일교차 ${range24}°C` : `24h ${diff24}°C`,
        color: "#f59e0b",
        desc: "큰 일교차와 밤사이 급격한 냉각으로 수면 물이 가라앉는 턴오버 가능성이 큽니다. 탁하고 반응이 없으면 새물 유입구(인렛)나 맑은 깊은 수심 브레이크라인을 느리게 공략하세요."
      });
    } else if (maxRain >= 10) {
      insights.push({
        title: "🌧️ 집중호우 이후 흙탕물/냉수 주의",
        badge: `최대 시우량 ${maxRain}mm`,
        color: "#f59e0b",
        desc: `최근 72시간 내 강한 비(${rain72}mm)가 지나갔습니다. 급격한 탁수와 냉수 유입 직후에는 연안 장애물(수몰나무·돌바닥) 바로 옆에 바짝 붙은 배스를 진한 컬러(블랙/블루)로 노리세요.`
      });
    } else if (rain72 >= 3 && maxRain < 6) {
      insights.push({
        title: "💧 가랑비 · 새물 유입 호조건",
        badge: `72h 누적 ${rain72}mm`,
        color: "#22c55e",
        desc: "급격한 수온 저하 없이 적당한 비가 내려 연안 산소량과 먹이 활동이 살아나는 흐름입니다. 인렛 주변과 쉘로우 커버를 적극 공략하세요."
      });
    }

    if (w.normalDiff != null && Math.abs(w.normalDiff) >= 2.5) {
      const warm = w.normalDiff > 0;
      const sign = warm ? `+${w.normalDiff}` : `${w.normalDiff}`;
      insights.push({
        title: `📅 평년 기온 대비 ${sign}°C (${warm ? "포근한 흐름" : "쌀쌀한 흐름"})`,
        badge: `평년 ${w.normalTemp}°C`,
        color: warm ? "#4ade80" : "#60a5fa",
        desc: warm
          ? "예년 같은 날짜보다 기온이 높아 배스의 활성 수심층이 한 단계 얕게 유지되고 있습니다. 쉘로우~미드 레인지 공략 비중을 높이세요."
          : "예년보다 기온이 낮아 배스 움직임이 둔해지기 쉽습니다. 해가 뜬 뒤 수온이 오르는 시간대나 깊은 브레이크라인을 천천히 노리세요."
      });
    }

    return insights;
  },

  // 월별 한국 평균 일출/일몰 시각 (시 단위 소수)
  getMonthlySunHours(date = new Date()) {
    const m = date.getMonth() + 1;
    const monthlySun = {
      1: [7.7, 17.6], 2: [7.3, 18.2], 3: [6.7, 18.7], 4: [6.0, 19.1],
      5: [5.4, 19.6], 6: [5.2, 19.9], 7: [5.4, 19.8], 8: [5.8, 19.3],
      9: [6.2, 18.6], 10: [6.6, 17.9], 11: [7.1, 17.4], 12: [7.6, 17.3]
    };
    return monthlySun[m] || [6.3, 18.2];
  },

  formatHourDecimal(h) {
    const hh = Math.floor(h) % 24;
    const mm = Math.round((h - Math.floor(h)) * 60) % 60;
    return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
  },

  // 현재 시각과 일출/일몰 시각을 비교하여 출조 시간대(dawn_dusk / midday / night) 판별
  // - 새벽 피딩(dawn_dusk): 일출 1시간 전 ~ 일출 후 2시간
  // - 한낮(midday): 일출 후 2시간 ~ 일몰 1시간 30분 전
  // - 해질녘 피딩(dawn_dusk): 일몰 1시간 30분 전 ~ 일몰 후 1시간
  // - 야간(night): 일몰 후 1시간 ~ 익일 일출 1시간 전
  determineTimeOfDay(nowDate = new Date(), sunriseStr = null, sunsetStr = null) {
    const hour = nowDate.getHours() + nowDate.getMinutes() / 60;
    let [srHour, ssHour] = this.getMonthlySunHours(nowDate);

    const parseIsoHour = (str) => {
      if (!str || typeof str !== "string") return null;
      const timePart = str.includes("T") ? str.split("T")[1] : str;
      const match = timePart.match(/^(\d{1,2}):(\d{2})/);
      if (match) return parseInt(match[1], 10) + parseInt(match[2], 10) / 60;
      const d = new Date(str);
      return isNaN(d.getTime()) ? null : d.getHours() + d.getMinutes() / 60;
    };

    const parsedSr = parseIsoHour(sunriseStr);
    const parsedSs = parseIsoHour(sunsetStr);
    if (parsedSr !== null) srHour = parsedSr;
    if (parsedSs !== null) ssHour = parsedSs;

    if ((hour >= srHour - 1.0 && hour <= srHour + 2.0) || (hour >= ssHour - 1.5 && hour <= ssHour + 1.0)) {
      return "dawn_dusk";
    }
    if (hour > srHour + 2.0 && hour < ssHour - 1.5) {
      return "midday";
    }
    return "night";
  },

  // 풍속(m/s) -> 바람 상태(calm / moderate / strong)
  determineWindState(windSpeedMs) {
    if (windSpeedMs < 2.0) return "calm";
    if (windSpeedMs < 5.2) return "moderate";
    return "strong";
  },

  // GPS 위경도 기준 가장 가까운 RAWRIS 수위 계측 포인트 찾기
  findNearestEquipSpot(lat, lon) {
    let bestSpot = null;
    let minDist = Infinity;
    for (const s of KOREA_SPOTS) {
      if (!s.equipNo || s.lat == null || s.lon == null) continue;
      const dLat = s.lat - lat;
      const dLon = s.lon - lon;
      const dist = Math.sqrt(dLat * dLat + dLon * dLon);
      if (dist < minDist) {
        minDist = dist;
        bestSpot = s;
      }
    }
    return bestSpot || KOREA_SPOTS.find(s => s.id === "asan") || KOREA_SPOTS[1]; // 기본 아산호
  },

  // 두 좌표 사이의 대원거리(km)
  haversineKm(lat1, lon1, lat2, lon2) {
    const R = 6371;
    const rad = d => (d * Math.PI) / 180;
    const dLat = rad(lat2 - lat1);
    const dLon = rad(lon2 - lon1);
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(a));
  },

  // GPS 위경도 기준 RAWRIS 수위 제공 전체 주요 저수지(window.RAWRIS_RESERVOIRS) 중 최근접 탐색 (거리 km 포함)
  findNearestReservoir(lat, lon) {
    const list = (typeof window !== "undefined" && window.RAWRIS_RESERVOIRS) || [];
    let best = null;
    let min = Infinity;
    for (const r of list) {
      const d = this.haversineKm(lat, lon, r.lat, r.lon);
      if (d < min) {
        min = d;
        best = r;
      }
    }
    return best ? { ...best, distanceKm: min } : null;
  },

  // 한국농어촌공사(RAWRIS) 수위 데이터 로드 및 오름/내림수위 전술 분석
  async fetchWaterLevelData(equipNo) {
    if (!equipNo) return null;

    let raw = null;

    // 0. 내장 스크립트(js/water-levels-data.js -> window.RAWRIS_WATER_LEVELS)에서 즉시 기본 로드 (PC 캐시/CORS/방화벽 무관 100% 보장)
    if (typeof window !== "undefined" && window.RAWRIS_WATER_LEVELS?.equips?.[equipNo]) {
      raw = window.RAWRIS_WATER_LEVELS.equips[equipNo];
    }

    // 1. 저장소 내 최신 동기화 JSON(data/water-levels.json) 로드 시도
    try {
      if (!this.waterLevelsCache) {
        const res = await fetch(`./data/water-levels.json?t=${Date.now()}`);
        if (res.ok) {
          const json = await res.json();
          if (json?.equips && Object.keys(json.equips).length > 0) {
            this.waterLevelsCache = json;
          }
        }
      }
      if (this.waterLevelsCache?.equips?.[equipNo]) {
        raw = this.waterLevelsCache.equips[equipNo];
      }
    } catch (e) {
      // ignore
    }

    // 2. Cloudflare Worker 프록시를 통한 실시간 RAWRIS 수위 조회 (CORS 우회, 최신 10분 데이터 즉시 반영)
    if (this.kmaProxyUrl) {
      try {
        const proxyUrl = `${this.kmaProxyUrl}/rawris?equip_no=${encodeURIComponent(equipNo)}`;
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 3500);
        const resProxy = await fetch(proxyUrl, { signal: ctrl.signal });
        clearTimeout(timer);
        if (resProxy.ok) {
          const json = await resProxy.json();
          if (json?.ok && json.data?.equip_name) {
            raw = json.data;
          }
        }
      } catch (e) {
        // 프록시 실패 시 아래 직접 호출 또는 0/1번 스냅샷 데이터 사용
      }
    }

    // 3. 브라우저 직접 호출 폴백 (CORS 허용 환경일 경우)
    if (!raw) {
      try {
        const directUrl = `https://rawris-am.ekr.or.kr/wrms/query/json?qid=rawris.wrms.gis.popup.view_info_reservoir&db_type=undefined&equip_no=${equipNo}`;
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 1800);
        const resLive = await fetch(directUrl, { signal: ctrl.signal });
        clearTimeout(timer);
        if (resLive.ok) {
          const arr = await resLive.json();
          if (arr && arr[0] && arr[0].equip_name) raw = arr[0];
        }
      } catch (e) {
        // CORS 제한 시 0/1번 스냅샷 데이터 사용
      }
    }

    if (!raw) return null;

    const nowRate = parseFloat(raw.now_rate || 0);
    const ydayRate = parseFloat(raw.yday_rate || 0);
    const norRate = parseFloat(raw.nor_rate || 0);
    const nowWlvl = parseFloat(raw.now_wlvl || 0);
    const ydayWlvl = parseFloat(raw.yday_wlvl || 0);
    const fullWlvl = parseFloat(raw.r_level_full || 0);
    const minWlvl = parseFloat(raw.r_level_defense || 0);
    const floodWlvl = parseFloat(raw.r_level_flood || 0);
    const altitudeWlvl = parseFloat(raw.r_altitude || 0);
    const dischargeNow = parseFloat(raw.t_discharge_volume || 0);
    const dischargeYday = parseFloat(raw.y_discharge_volume || 0);

    const diffWlvl = Math.round((nowWlvl - ydayWlvl) * 100) / 100;
    const diffRate = Math.round((nowRate - ydayRate) * 10) / 10;
    const diffNorRate = norRate > 0 ? Math.round((nowRate - norRate) * 10) / 10 : 0;

    let trend = "stable"; // rising | stable | falling
    let trendLabel = "⚖️ 평수위 / 수위 안정";
    let trendBadgeColor = "#38bdf8";
    let waterTactic = "";
    let biteBonus = 0;

    // 오름수위/내림수위 판별 기준 (전일 대비 변화 + 평년 저수율 대비 상태 종합)
    // - 극심한 갈수기(저수율 45% 이하 또는 평년 대비 -15%p 이하): 전일 대비 소폭 상승해도 연안 육초가 잠기지 않으므로 오름수위 제외
    const isSevereLowWater = nowRate <= 45 || (norRate > 0 && diffNorRate <= -15);
    // - 오름수위 조건: 갈수기가 아니면서(최소 저수율 55% 이상 & 평년 대비 -10%p 이상),
    //   (1) 전일 대비 수위 +0.03m 또는 저수율 +0.5% 이상 상승했거나
    //   (2) 평년 대비 +3.0%p 이상 높은 풍수위이면서 수위가 유지/상승(>= 0) 중일 때
    const isRisingCondition =
      !isSevereLowWater &&
      nowRate >= 55 &&
      (norRate === 0 || diffNorRate >= -10) &&
      (diffWlvl >= 0.03 || diffRate >= 0.5 || (norRate > 0 && diffNorRate >= 3.0 && diffWlvl >= 0));

    // - 내림수위/배수 조건:
    //   (1) 전일 대비 수위 -0.02m 이하 또는 저수율 -0.4% 이하 하락, 또는 방류 중이거나
    //   (2) 평년 대비 -12.0%p 이하(또는 절대 저수율 45% 이하)이면서 전일 대비 유의미한 반등(+1.5% 이상)이 없는 갈수·배수 상태
    const isFallingCondition =
      diffWlvl <= -0.02 ||
      diffRate <= -0.4 ||
      dischargeNow > 0 ||
      (isSevereLowWater && diffRate < 1.5);

    if (isRisingCondition) {
      trend = "rising";
      trendLabel = `📈 오름수위 (${diffWlvl >= 0 ? "+" : ""}${diffWlvl.toFixed(2)}m)`;
      trendBadgeColor = "#22c55e";
      biteBonus = 7;
      waterTactic = "적정 저수율을 유지하며 수위가 오르는 '오름수위' 찬스입니다! 새롭게 물에 잠긴 연안 육초대·갈대·수초 엣지로 베이트피쉬와 빅배스가 대거 올라붙습니다. 쉘로우 무빙 루어(스피너베이트, 채터베이트, 쉘로우 크랭크)와 프로그/노싱커로 연안을 적극 공략하세요!";
    } else if (isFallingCondition) {
      trend = "falling";
      if (isSevereLowWater && diffWlvl > -0.02 && diffRate > -0.4) {
        trendLabel = `📉 갈수기 저수위 (평년비 ${diffNorRate.toFixed(1)}%p)`;
        trendBadgeColor = "#f59e0b";
        biteBonus = -6;
        waterTactic = `전일 대비 소폭 수위 유입(${diffWlvl >= 0 ? "+" : ""}${diffWlvl.toFixed(2)}m)이 있으나, 현재 저수율 ${nowRate.toFixed(1)}%(평년 ${norRate.toFixed(1)}%)로 연안 커버가 육상에 드러난 갈수기 저수위 상태입니다. 얕은 연안 오름수위 패턴 대신 본류권 물골(채널), 급심 브레이크라인, 새물유입구(인렛)를 프리리그·메탈바이브·다운샷으로 공략하세요.`;
      } else {
        trendLabel = `📉 내림수위 (${diffWlvl.toFixed(2)}m)`;
        trendBadgeColor = "#f59e0b";
        biteBonus = -8;
        waterTactic = "전일 대비 수위가 빠지는 '배수(내림수위)' 진행 중입니다. 배스가 수위 저하에 경계심을 느끼고 얕은 연안에서 빠져나와 1차 브레이크라인 턱, 수몰나무 깊은 그늘, 본류 물골(채널)로 후퇴합니다. 다운샷·네꼬리그·프리리그 등 슬로우 피네스 채비나 새물유입구(인렛) 위주로 공략하세요.";
      }
    } else {
      trend = "stable";
      trendLabel = `⚖️ 평수위 (${diffWlvl >= 0 ? "+" : ""}${diffWlvl.toFixed(2)}m)`;
      trendBadgeColor = "#38bdf8";
      biteBonus = 0;
      if (nowRate <= 58 || (norRate > 0 && diffNorRate <= -8)) {
        waterTactic = `현재 저수율 ${nowRate.toFixed(1)}%(평년 ${norRate.toFixed(1)}%)로 다소 낮은 수위에서 소폭 오르내리며 안정화 중입니다. 연안 수초대보다는 1차 브레이크라인 경계석과 물골 주변을 프리리그·섀드웜·크랭크로 탐색하세요.`;
      } else if (nowRate >= 85) {
        waterTactic = `현재 저수율 ${nowRate.toFixed(1)}%로 풍부한 만수위권 안정세입니다. 연안 수초와 수몰나무 커버까지 물이 차 있어 커버 피칭(러버지그, 프리리그)과 연안 패러럴 캐스팅이 모두 위력적입니다.`;
      } else {
        waterTactic = `수위 변동 없이 안정적인 컨디션(${nowRate.toFixed(1)}%)입니다. 시간대별 정석 패턴(아침/저녁 연안 피딩, 한낮 브레이크라인/쉐이드)으로 접근하세요.`;
      }
    }

    return {
      equipNo,
      equipName: String(raw.equip_name || "").replace(/\s*\(.*?\)/g, "").trim(),
      headName: raw.buseo_head_name,
      branchName: raw.buseo_branch_name,
      address: `${raw.equip_addr1 || ""} ${raw.equip_addr2 || ""}`.replace("전남광주통합특별시", "전라남도").trim(),
      nowDate: raw.now_date,
      ydayDate: raw.yday_date,
      nowRate,
      ydayRate,
      norRate,
      nowWlvl,
      ydayWlvl,
      fullWlvl,
      minWlvl,
      floodWlvl,
      altitudeWlvl,
      totalStorage: raw.r_total_storage,
      effecStorage: raw.r_effec_storage,
      areaWatershed: raw.area_watershed,
      nowVow: raw.now_vow,
      ydayVow: raw.yday_vow,
      dischargeNow,
      dischargeYday,
      diffWlvl,
      diffRate,
      diffNorRate,
      isSevereLowWater,
      trend,
      trendLabel,
      trendBadgeColor,
      waterTactic,
      biteBonus
    };
  },

  // 기압(hPa) 및 최근 3시간 기압 변화량 + 날씨 + 수온 + 시간대 + 수위변동을 종합한 배스 활성도 지수(Bite Index)
  analyzeBiteIndex({ pressure, pressureDiff3h, weatherCode, windSpeedMs, waterTemp, timeOfDay, moonBonus, waterLevelBonus = 0 }) {
    // 기본 중립 점수를 48점으로 설정하여 평범한 날에는 50~65점(보통), 악조건에는 30~45점(터프), 호조건이 겹칠 때만 70~85점+가 나오도록 변별력 강화
    let score = 48;
    let pressureStatus = "";
    let pressureTactic = "";

    // 1. 기압 및 3시간 기압 변화 추이 (-14 ~ +12점)
    if (pressureDiff3h <= -1.5) {
      score += 12;
      pressureStatus = `📉 기압 하락세 (${pressureDiff3h.toFixed(1)}hPa / 3h) — 피딩 최고조!`;
      pressureTactic = "저기압 접근으로 배스의 부레 압력이 편안해져 쉘로우와 중층으로 떠올라 적극 사냥합니다. 스피너베이트·채터베이트·크랭크 등 빠른 무빙 루어로 넓게 훑으세요!";
    } else if (pressureDiff3h < -0.5) {
      score += 7;
      pressureStatus = `↘️ 완만한 기압 하강 (${pressureDiff3h.toFixed(1)}hPa / 3h) — 입질 활발`;
      pressureTactic = "기압이 서서히 낮아지며 경계심이 풀리는 좋은 흐름입니다. 연안 브레이크라인과 수초 엣지에서 무빙과 소프트 스위밍 모두 잘 먹힙니다.";
    } else if (pressureDiff3h >= 1.5) {
      score -= 14;
      pressureStatus = `📈 급격한 고기압 상승 (+${pressureDiff3h.toFixed(1)}hPa / 3h) — 터프 컨디션`;
      pressureTactic = "기압이 빠르게 치솟아 배스가 부레 팽창감을 느끼고 수몰나무·바위 틈새 깊숙이 박혀 입을 닫습니다. 네꼬리그·다운샷·러버지그로 스트럭처 내부를 아주 천천히 노리세요.";
    } else if (pressureDiff3h >= 0.6) {
      score -= 6;
      pressureStatus = `↗️ 기압 상승세 (+${pressureDiff3h.toFixed(1)}hPa / 3h) — 경계심 증가`;
      pressureTactic = "기압이 오르며 배스가 중층 회유를 줄이고 스트럭처 그늘이나 바닥 가까이 붙기 시작합니다. 리트리브 속도를 늦추고 스테이 시간을 늘리세요.";
    } else if (pressure > 1020) {
      score -= 7;
      pressureStatus = `☀️ 높은 고기압권 (${Math.round(pressure)}hPa) — 쉐이드/바닥 밀착`;
      pressureTactic = "전형적인 맑은 고기압 패턴입니다. 오픈워터 회유보다 그늘(쉐이드)과 바닥 돌 틈에 붙어 있으므로 피네스 낚시나 바텀 태핑 리액션을 유도하세요.";
    } else {
      score += 0;
      pressureStatus = `⚖️ 기압 안정세 (${Math.round(pressure)}hPa, ${pressureDiff3h >= 0 ? "+" : ""}${pressureDiff3h.toFixed(1)}hPa)`;
      pressureTactic = "기압 변동이 적어 배스가 표준적인 시간대별 회유 루트를 따릅니다. 피딩 타임에는 연안, 한낮에는 브레이크라인을 공략하세요.";
    }

    // 2. 일조량 및 날씨 조건 (-15 ~ +8점)
    const wInfo = this.getWeatherDesc(weatherCode);
    if (wInfo.cloudFactor === "overcast" || wInfo.cloudFactor === "rain") {
      score += 8; // 로우라이트 호조건
    } else if (wInfo.cloudFactor === "clear" && timeOfDay === "midday") {
      score -= 7; // 맑은 날 한낮 직사광선은 배스 경계심 상승
    } else if (wInfo.cloudFactor === "snow") {
      score -= 10;
    } else if (wInfo.cloudFactor === "storm") {
      score -= 15;
    }

    // 3. 수온 활성 구간 (-16 ~ +10점)
    if (waterTemp >= 16 && waterTemp <= 23) {
      score += 10; // 최적 수온
    } else if ((waterTemp >= 13 && waterTemp < 16) || (waterTemp > 23 && waterTemp <= 26)) {
      score += 4;
    } else if ((waterTemp >= 10 && waterTemp < 13) || (waterTemp > 26 && waterTemp <= 28)) {
      score -= 3;
    } else if (waterTemp < 10) {
      score -= 14; // 저수온기 활성 저하
    } else if (waterTemp > 28) {
      score -= 10; // 고수온기 용존산소 부족
    }

    // 4. 출조 시간대 (-5 ~ +9점)
    if (timeOfDay === "dawn_dusk") {
      score += 9; // 일출·일몰 피딩 골든타임
    } else if (timeOfDay === "midday") {
      score -= 5; // 한낮 소강상태
    } else if (timeOfDay === "night") {
      score += 1;
    }

    // 5. 바람 및 수면 파도 (-10 ~ +4점)
    if (windSpeedMs >= 1.8 && windSpeedMs <= 4.2) {
      score += 4; // 적당한 잔파도는 경계심 완화 및 플랑크톤 활성화
    } else if (windSpeedMs < 0.8 && timeOfDay === "midday") {
      score -= 3; // 한낮 완전 장판은 프레셔 증가
    } else if (windSpeedMs > 5.5 && windSpeedMs <= 7.0) {
      score -= 4;
    } else if (windSpeedMs > 7.0) {
      score -= 10;
    }

    // 6. 월령(물때) 및 수위 변동 보너스 합산
    // 사리(삭/그믐/보름)에만 +3~4점, 평일은 0점
    const moonAdj = (moonBonus || 4) >= 8 ? 4 : 0;
    score += moonAdj;
    score += waterLevelBonus;

    const finalScore = Math.max(20, Math.min(96, Math.round(score)));
    let grade = "보통";
    let color = "#38bdf8";
    if (finalScore >= 78) {
      grade = "🔥 폭발적 입질";
      color = "#22c55e";
    } else if (finalScore >= 64) {
      grade = "👍 활성도 좋음";
      color = "#4ade80";
    } else if (finalScore < 48) {
      grade = "🛡️ 저활성 터프";
      color = "#f59e0b";
    }

    return {
      score: finalScore,
      grade,
      color,
      pressureStatus,
      pressureTactic
    };
  },

  // 역지오코딩: 위경도 -> 한국어 지역명
  async fetchLocationName(lat, lon) {
    try {
      const res = await fetch(
        `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat}&longitude=${lon}&localityLanguage=ko`
      );
      if (!res.ok) throw new Error("Geocode error");
      const data = await res.json();
      const city = data.principalSubdivision || "";
      const locality = data.locality || data.city || "";
      return `${city} ${locality}`.trim() || `위도 ${lat.toFixed(2)}, 경도 ${lon.toFixed(2)}`;
    } catch (e) {
      return `위도 ${lat.toFixed(3)}, 경도 ${lon.toFixed(3)}`;
    }
  },

  async fetchWithTimeout(url, timeoutMs = 5500) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      return await fetch(url, { signal: ctrl.signal });
    } finally {
      clearTimeout(timer);
    }
  },

  // Open-Meteo 장애/타임아웃 시 백업 기상 API (wttr.in)
  async fetchBackupWttrWeather(lat, lon) {
    const url = `https://wttr.in/${lat},${lon}?format=j1`;
    const res = await this.fetchWithTimeout(url, 4500);
    if (!res.ok) throw new Error("wttr.in failed");
    const json = await res.json();
    const cur = json?.current_condition?.[0];
    if (!cur) throw new Error("wttr.in empty");

    const astro = json?.weather?.[0]?.astronomy?.[0];
    const parseAmPm = (str) => {
      if (!str) return null;
      const m = str.match(/(\d{1,2}):(\d{2})\s*(AM|PM)/i);
      if (!m) return null;
      let hh = parseInt(m[1], 10);
      const mm = m[2];
      const ap = m[3].toUpperCase();
      if (ap === "PM" && hh < 12) hh += 12;
      if (ap === "AM" && hh === 12) hh = 0;
      return `${String(hh).padStart(2, "0")}:${mm}`;
    };

    const dirMap = {
      N: "북풍", NNE: "북동풍", NE: "북동풍", ENE: "북동풍",
      E: "동풍", ESE: "남동풍", SE: "남동풍", SSE: "남동풍",
      S: "남풍", SSW: "남서풍", SW: "남서풍", WSW: "남서풍",
      W: "서풍", WNW: "북서풍", NW: "북서풍", NNW: "북서풍"
    };

    const wttrCode = parseInt(cur.weatherCode || "113", 10);
    let wmoCode = 1;
    if (wttrCode === 113) wmoCode = 0;
    else if (wttrCode === 116) wmoCode = 2;
    else if (wttrCode === 119 || wttrCode === 122) wmoCode = 3;
    else if (wttrCode === 143 || wttrCode === 248 || wttrCode === 260) wmoCode = 45;
    else if (wttrCode >= 176 && wttrCode <= 314) wmoCode = 61;
    else if (wttrCode >= 386) wmoCode = 95;

    return {
      airTemp: parseFloat(cur.temp_C || 15),
      apparentTemp: parseFloat(cur.FeelsLikeC || cur.temp_C || 15),
      windSpeedMs: Math.round((parseFloat(cur.windspeedKmph || 5) / 3.6) * 10) / 10,
      windDir: dirMap[cur.winddir16Point] || "북서풍",
      pressure: parseFloat(cur.pressure || 1013),
      pressureDiff3h: 0,
      tempDiff24h: 0,
      precipitation: parseFloat(cur.precipMM || 0),
      precip72h: parseFloat(cur.precipMM || 0),
      weatherCode: wmoCode,
      sunriseStr: parseAmPm(astro?.sunrise),
      sunsetStr: parseAmPm(astro?.sunset),
      sourceLabel: "백업기상"
    };
  },

  // 모든 외부 기상 API 실패 시 한국 월별/시간대별 표준 추정치로 폴백 (빈 값 방지)
  buildSeasonalFallbackMetrics(now = new Date()) {
    const m = now.getMonth() + 1;
    const h = now.getHours();
    const monthlyAirAvg = {
      1: -1, 2: 2, 3: 7, 4: 13, 5: 18, 6: 22,
      7: 26, 8: 27, 9: 22, 10: 15, 11: 8, 12: 2
    };
    const dailyAvg = monthlyAirAvg[m] ?? 15;
    // 일교차(새벽 -4°C, 한낮 +4°C) 반영
    const diurnalOffset = Math.round(Math.sin(((h - 9) / 24) * Math.PI * 2) * 4 * 10) / 10;
    const airTemp = Math.round((dailyAvg + diurnalOffset) * 10) / 10;
    const [srH, ssH] = this.getMonthlySunHours(now);

    return {
      airTemp,
      apparentTemp: airTemp,
      windSpeedMs: 1.8,
      windDir: "남서풍",
      pressure: 1015,
      pressureDiff3h: 0,
      tempDiff24h: 0,
      precipitation: 0,
      precip72h: 0,
      weatherCode: 1,
      sunriseStr: this.formatHourDecimal(srH),
      sunsetStr: this.formatHourDecimal(ssH),
      sourceLabel: "계절추정(기상서버 지연)"
    };
  },

  // 기상청 Cloudflare Worker 프록시(1순위) -> Open-Meteo(2순위) -> wttr.in(3순위) -> 캐시 -> 계절추정 통합 조회
  async fetchLiveWeather(lat, lon, customSpotName = null, equipNo = null) {
    const openMeteoUrl = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,apparent_temperature,precipitation,weather_code,surface_pressure,wind_speed_10m,wind_direction_10m&hourly=surface_pressure,temperature_2m&daily=sunrise,sunset,precipitation_sum&timezone=Asia%2FSeoul&past_days=3&forecast_days=1`;

    const [kmaParsed, waterLevel] = await Promise.all([
      this.fetchKmaProxyWeather(lat, lon).catch(() => null),
      this.fetchWaterLevelData(equipNo)
    ]);

    const now = new Date();
    let parsed = kmaParsed;

    if (!parsed) {
      const weatherOutcome = await this.fetchWithTimeout(openMeteoUrl, 5500)
        .then(async (res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return await res.json();
        })
        .catch(() => null);

      if (weatherOutcome && weatherOutcome.current) {
        const cur = weatherOutcome.current;
        const hp = weatherOutcome.hourly?.surface_pressure;
        const ht = weatherOutcome.hourly?.temperature_2m;
        const totalHours = hp ? hp.length : 96;
        const todayBaseIdx = Math.max(24, totalHours - 24);
        const nowHourIndex = todayBaseIdx + now.getHours();
        let pressureDiff3h = 0;
        let tempDiff24h = 0;
        if (hp && hp[nowHourIndex] != null && hp[nowHourIndex - 3] != null) {
          pressureDiff3h = Math.round((hp[nowHourIndex] - hp[nowHourIndex - 3]) * 10) / 10;
        }
        if (ht && ht[nowHourIndex] != null && ht[nowHourIndex - 24] != null) {
          tempDiff24h = Math.round((ht[nowHourIndex] - ht[nowHourIndex - 24]) * 10) / 10;
        }
        const precipArr = weatherOutcome.daily?.precipitation_sum || [];
        const precip72h = Math.round(precipArr.reduce((acc, v) => acc + (Number(v) || 0), 0) * 10) / 10;
        const srList = weatherOutcome.daily?.sunrise || [];
        const ssList = weatherOutcome.daily?.sunset || [];
        const sunriseRaw = srList[srList.length - 1] || srList[0] || null;
        const sunsetRaw = ssList[ssList.length - 1] || ssList[0] || null;
        const formatIsoTime = (iso) => {
          if (!iso) return null;
          const d = new Date(iso);
          return isNaN(d.getTime()) ? null : `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
        };

        parsed = {
          airTemp: Math.round(cur.temperature_2m * 10) / 10,
          apparentTemp: Math.round(cur.apparent_temperature * 10) / 10,
          windSpeedMs: Math.round((cur.wind_speed_10m / 3.6) * 10) / 10,
          windDir: this.getWindDirText(cur.wind_direction_10m),
          pressure: cur.surface_pressure,
          pressureDiff3h,
          tempDiff24h,
          precipitation: cur.precipitation,
          precip72h,
          weatherCode: cur.weather_code,
          sunriseStr: formatIsoTime(sunriseRaw),
          sunsetStr: formatIsoTime(sunsetRaw),
          sourceLabel: "기상청"
        };
      }
    }

    if (!parsed) {
      // 3차: wttr.in 백업 기상 API 시도 -> 4차: 최근 캐시 -> 5차: 계절 표준 추정치
      try {
        parsed = await this.fetchBackupWttrWeather(lat, lon);
      } catch (e) {
        try {
          const cachedRaw = localStorage.getItem("bass_weather_cache_v1");
          if (cachedRaw) {
            const cached = JSON.parse(cachedRaw);
            if (cached && Date.now() - cached.savedAt < 6 * 3600 * 1000) {
              parsed = { ...cached.metrics, sourceLabel: "최근기상 캐시" };
            }
          }
        } catch (_) { /* ignore */ }
      }
      if (!parsed) {
        parsed = this.buildSeasonalFallbackMetrics(now);
      }
    }

    // 실측/백업 기상 수신 성공 시 캐시 저장
    if (parsed.sourceLabel.startsWith("기상청") || parsed.sourceLabel === "백업기상") {
      try {
        localStorage.setItem("bass_weather_cache_v1", JSON.stringify({ savedAt: Date.now(), metrics: parsed }));
      } catch (_) { /* ignore */ }
    }

    const [srH, ssH] = this.getMonthlySunHours(now);
    const sunrise = parsed.sunriseStr || this.formatHourDecimal(srH);
    const sunset = parsed.sunsetStr || this.formatHourDecimal(ssH);

    const season = this.getSeasonFromDate(now);
    const estimatedWaterTemp = this.estimateWaterTemp(parsed.airTemp, now, parsed.avgTemp72h ?? null);
    const timeOfDay = this.determineTimeOfDay(now, sunrise, sunset);
    const windState = this.determineWindState(parsed.windSpeedMs);
    const weatherDesc = this.getWeatherDesc(parsed.weatherCode);
    const moon = this.getMoonPhase(now);

    const locationName = customSpotName || (await this.fetchLocationName(lat, lon));

    const biteAnalysis = this.analyzeBiteIndex({
      pressure: parsed.pressure,
      pressureDiff3h: parsed.pressureDiff3h,
      weatherCode: parsed.weatherCode,
      windSpeedMs: parsed.windSpeedMs,
      waterTemp: estimatedWaterTemp,
      timeOfDay,
      moonBonus: moon.bonus,
      waterLevelBonus: waterLevel ? waterLevel.biteBonus : 0
    });

    const shoreInsights = this.buildShoreWeatherInsights(parsed);

    this.currentData = {
      lat,
      lon,
      locationName,
      sourceLabel: parsed.sourceLabel,
      updatedAt: `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`,
      airTemp: parsed.airTemp,
      apparentTemp: parsed.apparentTemp,
      estimatedWaterTemp,
      windSpeedMs: parsed.windSpeedMs,
      gustSpeedMs: parsed.gustSpeedMs ?? null,
      windDir: parsed.windDir,
      windDirDeg: parsed.windDirDeg ?? null,
      windState,
      pressure: Math.round(parsed.pressure * 10) / 10,
      pressureDiff3h: parsed.pressureDiff3h,
      tempDiff24h: parsed.tempDiff24h,
      avgTemp72h: parsed.avgTemp72h ?? null,
      diurnalRange24h: parsed.diurnalRange24h ?? null,
      normalTemp: parsed.normalTemp ?? null,
      normalDiff: parsed.normalDiff ?? null,
      warnings: parsed.warnings || [],
      shoreInsights,
      cloudFactor: weatherDesc.cloudFactor,
      weatherCode: parsed.weatherCode,
      weatherText: weatherDesc.text,
      weatherIcon: weatherDesc.icon,
      precipitation: parsed.precipitation,
      precip72h: parsed.precip72h,
      maxHourlyPrecip72h: parsed.maxHourlyPrecip72h ?? 0,
      sunrise,
      sunset,
      season,
      timeOfDay,
      moon,
      waterLevel,
      biteAnalysis
    };

    return this.currentData;
  }
};

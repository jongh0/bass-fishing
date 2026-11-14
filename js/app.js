// === 메인 애플리케이션 컨트롤러 (스코어링 엔진 · 2D 캔버스 · 실시간 날씨/RAWRIS 수위 동기화 · 조행일지) ===

const SPOT_STORAGE_KEY = "bass_selected_spot_id";
const THEME_STORAGE_KEY = "bass_theme_mode";

function getInitialTheme() {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === "light" || saved === "dark") return saved;
  } catch (e) {
    // ignore
  }
  return "dark"; // 기본: 차콜 다크 모드
}

const SUN_SVG_ICON = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"></circle><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"></path></svg>`;
const MOON_SVG_ICON = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path></svg>`;

function applyTheme(theme) {
  const nextTheme = theme === "light" ? "light" : "dark";
  document.documentElement.setAttribute("data-theme", nextTheme);
  const metaTheme = document.getElementById("metaThemeColor");
  if (metaTheme) {
    metaTheme.setAttribute("content", nextTheme === "light" ? "#f3f4f6" : "#121316");
  }
  const btn = document.getElementById("btnThemeToggle");
  if (btn) {
    btn.innerHTML = nextTheme === "light" ? MOON_SVG_ICON : SUN_SVG_ICON;
    btn.setAttribute("title", nextTheme === "light" ? "차콜 다크 모드로 전환" : "라이트 모드로 전환");
  }
  try {
    localStorage.setItem(THEME_STORAGE_KEY, nextTheme);
  } catch (e) {
    // ignore
  }
}

function getInitialSpotId() {
  try {
    const saved = localStorage.getItem(SPOT_STORAGE_KEY);
    if (saved && (saved === "gps" || (typeof KOREA_SPOTS !== "undefined" && KOREA_SPOTS.some(s => s.id === saved)))) {
      return saved;
    }
  } catch (e) {
    // localStorage 접근 제한 환경 대비
  }
  return "gps"; // 저장된 설정이 없을 때 기본: 📍 내 현재 위치
}

function saveSelectedSpotId(spotId) {
  try {
    localStorage.setItem(SPOT_STORAGE_KEY, spotId);
  } catch (e) {
    // ignore
  }
}

const initialNow = new Date();
let state = {
  season: typeof WeatherEngine !== "undefined" ? WeatherEngine.getSeasonFromDate(initialNow) : "autumn",
  time: typeof WeatherEngine !== "undefined" ? WeatherEngine.determineTimeOfDay(initialNow) : "dawn_dusk",
  temp: 16,
  waterTrend: "rising", // rising (오름수위) | stable (평수위) | falling (내림/배수기)
  wind: "moderate",
  clarity: "stained",
  struct: "rock_slope",
  catFilter: "ALL",
  selectedLureId: "chatterbait",
  selectedSpotId: getInitialSpotId(), // 최근 선택 기억 (기억된 게 없으면 'gps')
  activeTab: "tab-simulator",
  mobileControlsOpen: true,
  mobileDetailMoreOpen: false,
  mobileAllLuresOpen: false,
  mobileRawrisSpecOpen: false,
  theme: getInitialTheme()
};

const seasonPresets = {
  spring: { temp: 15, wind: "moderate", clarity: "stained", struct: "rock_slope", label: "봄 (산란기 14~18°C)" },
  summer: { temp: 25, wind: "calm", clarity: "stained", struct: "shallow_weed", label: "여름 (고수온 23~28°C)" },
  autumn: { temp: 16, wind: "moderate", clarity: "stained", struct: "rock_slope", label: "가을 (턴오버/피딩 13~18°C)" },
  winter: { temp: 7, wind: "calm", clarity: "clear", struct: "deep_open", label: "겨울 (저수온 4~9°C)" }
};

const timeLabels = {
  dawn_dusk: "🌅 새벽/해질녘 (피딩)",
  midday: "☀️ 한낮 (직사광/쉐이드)",
  night: "🌙 야간 (나이트 게임)"
};

const waterTrendLabels = {
  rising: "📈 오름수위 (연안 활성)",
  stable: "⚖️ 평수위 / 안정",
  falling: "📉 내림수위 (배수기)"
};

const windLabels = {
  calm: "장판 / 무풍",
  moderate: "보통 (잔파도)",
  strong: "강풍 / 파도"
};

const clarityLabels = {
  clear: "맑음",
  stained: "보통 (녹조/수초물)",
  muddy: "탁수 (흙탕물)"
};

const structLabels = {
  shallow_weed: "수초 / 연밭 엣지",
  rock_slope: "석축 / 브레이크라인",
  heavy_cover: "수몰나무 / 헤비커버",
  deep_open: "오픈워터 / 딥채널"
};

// 통합 전술 (기압·기온·수온·수위·광량·시간대·바람 합성) — 랭킹 계산 시마다 갱신
let currentTactic = null;
// 고수 노하우 규칙 매칭 결과 (Expert Rule Layer) — 랭킹 계산 시마다 갱신
let currentExpert = null;

// === 1. 루어 매칭 스코어 계산 엔진 (수온 + 계절 + 시간대 + 지형 + 바람 + 물색 + 통합 전술 + 고수 노하우) ===
function computeScore(lure) {
  let score = 40;

  // 1) 수온 매칭
  const [minT, maxT] = lure.tempRange;
  if (state.temp >= minT && state.temp <= maxT) {
    const mid = (minT + maxT) / 2;
    const dist = Math.abs(state.temp - mid);
    const span = Math.max(1, (maxT - minT) / 2);
    score += 20 - Math.round((dist / span) * 6);
  } else {
    const diff = state.temp < minT ? (minT - state.temp) : (state.temp - maxT);
    score -= Math.min(25, diff * 3.3);
  }

  // 2) 계절 매칭
  if (lure.bestSeasons.includes(state.season)) {
    score += 6;
  }

  // 3) 시간대 매칭
  if (lure.bestTime[0] === state.time) {
    score += 10;
  } else if (lure.bestTime.includes(state.time)) {
    score += 5;
  } else {
    score -= 8;
  }

  // 4) 지형 매칭
  if (lure.bestStruct[0] === state.struct) {
    score += 11;
  } else if (lure.bestStruct.includes(state.struct)) {
    score += 6;
  } else {
    score -= 6;
  }

  // 5) 바람 매칭
  if (lure.bestWind.includes(state.wind)) {
    score += 6;
  } else {
    score -= 5;
  }

  // 6) 물색(Clarity) 매칭
  if (lure.bestClarity && lure.bestClarity[0] === state.clarity) {
    score += 6;
  } else if (lure.bestClarity && lure.bestClarity.includes(state.clarity)) {
    score += 3;
  } else {
    score -= 4;
  }

  // 7) 통합 전술 적합도 (기압·수위·수온 등을 합성한 배스 위치 × 공략 템포와 루어 프로필 비교)
  const fit = TacticEngine.lureFit(lure, currentTactic);
  score += fit.bonus;

  // 8) 고수 노하우 규칙 매칭 보정 (2개 이상 독립 권위 출처로 교차 검증된 조건 규칙만 점수 반영)
  if (typeof ExpertEngine !== "undefined" && currentExpert) {
    score += ExpertEngine.lureBonus(lure.id, currentExpert);
  }

  // 상위권 점수 포화(99점 동점) 방지: 80점 초과분은 완만하게 압축해 순위 변별력 유지
  if (score > 80) score = 80 + (score - 80) * 0.4;

  return Math.max(15, Math.min(99, Math.round(score)));
}

function getFilteredAndRankedLures() {
  const live = WeatherEngine.currentData || null;
  currentTactic = TacticEngine.synthesize(state, live);
  currentExpert = typeof ExpertEngine !== "undefined" ? ExpertEngine.evaluate(state, live) : null;
  return LURES
    .filter(l => state.catFilter === "ALL" || l.category === state.catFilter)
    .map(l => ({
      ...l,
      score: computeScore(l),
      tacticFit: TacticEngine.lureFit(l, currentTactic).fit,
      expertAdvice: currentExpert ? ExpertEngine.adviceFor(l.id, currentExpert) : null
    }))
    .sort((a, b) => b.score - a.score);
}

// === 2. 컨트롤 버튼 활성화 상태 동기화 ===
function syncControlButtons() {
  document.getElementById("tempSlider").value = state.temp;

  const toggleGroup = (selector, attr, val) => {
    document.querySelectorAll(`${selector} .btn-toggle`).forEach(b => {
      b.classList.toggle("active", b.getAttribute(attr) === val);
    });
  };

  toggleGroup("#seasonGroup", "data-season", state.season);
  toggleGroup("#timeGroup", "data-time", state.time);
  toggleGroup("#waterTrendGroup", "data-wtrend", state.waterTrend);
  toggleGroup("#windGroup", "data-wind", state.wind);
  toggleGroup("#clarityGroup", "data-clarity", state.clarity);
  toggleGroup("#structGroup", "data-struct", state.struct);
  toggleGroup("#catFilterGroup", "data-cat", state.catFilter);
}

// === 3. 메인 UI 렌더링 ===
function renderUI() {
  syncControlButtons();

  document.getElementById("seasonLabel").textContent = seasonPresets[state.season].label;
  document.getElementById("timeLabel").textContent = timeLabels[state.time];
  document.getElementById("tempLabel").textContent = `${state.temp}°C`;
  document.getElementById("waterTrendLabel").textContent = waterTrendLabels[state.waterTrend];
  document.getElementById("windLabel").textContent = windLabels[state.wind];
  document.getElementById("clarityLabel").textContent = clarityLabels[state.clarity];
  document.getElementById("structLabel").textContent = structLabels[state.struct];

  const mobileSummaryEl = document.getElementById("mobileControlSummary");
  if (mobileSummaryEl) {
    mobileSummaryEl.textContent = `${state.temp}°C · ${waterTrendLabels[state.waterTrend].split(" ")[1]} · ${clarityLabels[state.clarity].split(" ")[0]} · ${structLabels[state.struct].split(" ")[0]}`;
  }

  const ranked = getFilteredAndRankedLures();
  const catLabels = { ALL: "전체", HARD: "하드베이트", WIRE: "와이어베이트", SOFT: "소프트베이트" };
  document.getElementById("tackleLabel").textContent = `${catLabels[state.catFilter] || "전체"} (${ranked.length}종)`;
  document.getElementById("resultCountLabel").textContent = `총 ${ranked.length}개 루어 분석됨`;

  if (!ranked.some(l => l.id === state.selectedLureId) && ranked.length > 0) {
    state.selectedLureId = ranked[0].id;
  }

  const listEl = document.getElementById("lureListContainer");
  listEl.innerHTML = "";

  ranked.forEach((lure, idx) => {
    const isSelected = lure.id === state.selectedLureId;
    const rankClass = idx === 0 ? "rank-1" : idx === 1 ? "rank-2" : idx === 2 ? "rank-3" : "";
    const catTagClass = lure.category === "HARD" ? "tag-hard" : lure.category === "WIRE" ? "tag-wire" : "tag-soft";
    const barColor = lure.score >= 85 ? "#22c55e" : lure.score >= 70 ? "#38bdf8" : lure.score >= 55 ? "#f59e0b" : "#64748b";
    const mobileHiddenClass = idx >= 5 && !state.mobileAllLuresOpen ? "mobile-hidden-lure" : "";

    const item = document.createElement("div");
    item.className = `lure-item ${rankClass} ${isSelected ? "selected" : ""} ${mobileHiddenClass}`;
    item.onclick = () => {
      state.selectedLureId = lure.id;
      renderUI();
      if (window.innerWidth <= 768) {
        document.getElementById("waterCanvas").scrollIntoView({ behavior: "smooth", block: "center" });
      }
    };

    const expAdv = lure.expertAdvice;
    const expBadgeHtml = expAdv && expAdv.primary
      ? (expAdv.bonus > 0
          ? `<span class="mini-tag tag-expert">🧠 고수 +${expAdv.bonus}</span>`
          : `<span class="mini-tag tag-expert-ref">🧠 참고</span>`)
      : "";

    item.innerHTML = `
      <div class="lure-row-top">
        <div class="lure-name-wrap">
          <span class="rank-num">${idx + 1}</span>
          <span class="lure-title">${lure.name}</span>
          <span class="mini-tag ${catTagClass}">${lure.catLabel}</span>
          <span class="mini-tag lure-depth-inline">수심 ${lure.depthText}</span>
          ${lure.tacticFit === "best" ? '<span class="mini-tag tag-fit">🧭 전술 적합</span>' : ""}
          ${expBadgeHtml}
        </div>
      </div>
      <div class="score-bar-wrap">
        <div class="score-track">
          <div class="score-fill" style="width:${lure.score}%; background:${barColor};"></div>
        </div>
        <span class="score-text" style="color:${barColor};">${lure.score}%</span>
      </div>
      <div class="stat-mini-grid">
        <span>수심: <strong>${lure.depthText}</strong></span>
        <span>파동: <strong>${lure.vibration}/100</strong></span>
        <span>회피력: <strong>${lure.snagRes}/100</strong></span>
        <span>적정수온: <strong>${lure.tempRange[0]}~${lure.tempRange[1]}°C</strong></span>
      </div>
    `;
    listEl.appendChild(item);
  });

  if (ranked.length > 5) {
    const moreBtn = document.createElement("button");
    moreBtn.type = "button";
    moreBtn.className = "btn-more-lures";
    moreBtn.id = "btnMoreLuresMobile";
    moreBtn.innerHTML = state.mobileAllLuresOpen
      ? `🔼 상위 5개 루어만 간결히 보기`
      : `🔽 나머지 루어 더보기 (+${ranked.length - 5}종)`;
    moreBtn.onclick = () => {
      state.mobileAllLuresOpen = !state.mobileAllLuresOpen;
      renderUI();
    };
    listEl.appendChild(moreBtn);
  }

  // 상세 패널 업데이트
  const activeLure = ranked.find(l => l.id === state.selectedLureId) || ranked[0];
  if (activeLure) {
    const detailEl = document.getElementById("detailPanel");
    const catBadgeClass = activeLure.category === "HARD" ? "cat-hard" : activeLure.category === "WIRE" ? "cat-wire" : "cat-soft";
    const currentTimeTip = activeLure.timeTip[state.time];
    const currentColorRec = activeLure.colorGuide ? activeLure.colorGuide[state.clarity] : "내추럴 컬러";

    const expAdv = activeLure.expertAdvice;
    const primaryRule = expAdv?.primary || null;
    const otherRules = expAdv?.others || [];

    // 조건별 동적 컬러 표시 (고수 규칙 매칭 시 최우선 노출 + 하드베이트 표면 마감 원칙 병기)
    const expColors = primaryRule?.advice?.colors?.length ? primaryRule.advice.colors.join(" / ") : null;
    const finishTip = activeLure.category === "HARD" && expAdv?.finishPrinciple
      ? `<div class="spec-sub-note">✨ 마감 공식: <strong>${expAdv.finishPrinciple.code}</strong> (${expAdv.finishPrinciple.useWhen})</div>`
      : "";
    const colorValueHtml = expColors
      ? `<span class="expert-inline-badge">고수 추천</span> ${expColors}<div class="spec-sub-note">기본 가이드: ${currentColorRec}</div>${finishTip}`
      : `${currentColorRec}${finishTip}`;

    // 조건별 동적 무게·트레일러 표시 (모바일 2x2 그리드 균형을 위해 4번째 카드 항상 제공)
    const expWeight = primaryRule?.advice?.weight || null;
    const expTrailer = primaryRule?.advice?.trailer || null;
    const dynWeightPrinciple = expAdv?.weightPrinciple || null;
    const weightSpecHtml = expWeight
      ? `<div class="spec-item" style="border-left-color:#38bdf8;">
          <span class="label">⚖️ 권장 무게 & 트레일러</span>
          <div class="value"><span class="expert-inline-badge">고수 세팅</span> ${expWeight}</div>
          ${expTrailer ? `<div class="spec-sub-note">트레일러/웜: ${expTrailer}</div>` : ""}
        </div>`
      : (dynWeightPrinciple && activeLure.category !== "HARD"
          ? `<div class="spec-item" style="border-left-color:#38bdf8;">
              <span class="label">⚖️ 권장 싱커 무게 공식</span>
              <div class="value">${dynWeightPrinciple.spec}</div>
              <div class="spec-sub-note">${dynWeightPrinciple.reason}</div>
            </div>`
          : `<div class="spec-item" style="border-left-color:#38bdf8;">
              <span class="label">📏 공략 수심 & 템포</span>
              <div class="value">${activeLure.depthText} · ${activeLure.speed}</div>
            </div>`);

    // 고수 실전 노하우 & 출처 박스
    let expertBoxHtml = "";
    if (primaryRule) {
      const verifyBadge = primaryRule.sourceCount >= 2
        ? `<span class="expert-verify-pill verified">교차검증 ${primaryRule.sourceCount}개 출처 · +${expAdv.bonus}점 반영</span>`
        : `<span class="expert-verify-pill single">참고 노하우 (단일 출처 · 점수 미반영)</span>`;

      const sourcesHtml = (primaryRule.sources || [])
        .map(s => `<a href="${s.url}" target="_blank" rel="noopener noreferrer" class="source-chip" title="${(s.quote || "").replace(/"/g, "&quot;")}">🔗 ${s.authority} ↗</a>`)
        .join("");

      const othersHtml = otherRules.length > 0
        ? `<div class="expert-others">
            ${otherRules.map(r => `<div class="expert-other-item">➕ <strong>${r.title}</strong>: ${r.advice?.action || r.reason}</div>`).join("")}
          </div>`
        : "";

      expertBoxHtml = `
        <div class="tactical-box expert-box">
          <div class="expert-box-head">
            <strong>🧠 프로/고수 실전 노하우 — ${primaryRule.title}</strong>
            ${verifyBadge}
          </div>
          ${primaryRule.advice?.action ? `<div class="expert-action-line">🎯 <strong>핵심 운용법:</strong> ${primaryRule.advice.action}</div>` : ""}
          <div class="expert-reason-line">🔬 <strong>생태·물리적 근거:</strong> ${primaryRule.reason}</div>
          ${othersHtml}
          <div class="expert-sources-wrap">
            <span class="sources-label">출처 검증:</span>
            ${sourcesHtml}
          </div>
        </div>
      `;
    }

    const t = currentTactic;
    const fitText = activeLure.tacticFit === "best"
      ? "✅ 현재 통합 전술에 가장 잘 맞는 루어입니다."
      : activeLure.tacticFit === "good"
        ? "👍 전술에 부합하는 보조 선택지입니다."
        : `⚠️ 현재 전술과 결이 다릅니다. 추천: ${ranked.filter(l => l.tacticFit === "best").slice(0, 3).map(l => l.name).join(" · ") || "랭킹 상위 루어"}`;
    const waterTrendAdvice = t
      ? `🧭 [통합 전술: ${t.zoneLabel} × ${t.speedLabel}] ${fitText}`
      : "";

    const coreActionSummary = primaryRule?.advice?.action || currentTimeTip;

    detailEl.innerHTML = `
      <div class="detail-top">
        <div>
          <div style="display:flex; align-items:center; gap:8px; margin-bottom:4px; flex-wrap:wrap;">
            <span class="cat-badge ${catBadgeClass}" style="padding:3px 10px; font-size:0.74rem;">${activeLure.catLabel}</span>
            ${primaryRule ? `<span class="mini-tag tag-expert">🧠 고수 규칙 매칭 (${(expAdv.others?.length || 0) + 1}건)</span>` : ""}
          </div>
          <div class="detail-title">${activeLure.name}</div>
          <div class="detail-sub">공략 수심층: ${activeLure.depthText} | 권장 리트리브 템포: ${activeLure.speed}</div>
        </div>
        <div class="score-pill">
          매칭도 ${activeLure.score}%
        </div>
      </div>

      <div class="detail-specs">
        <div class="spec-item" style="border-left-color:#f59e0b;">
          <span class="label">🎨 물색(${clarityLabels[state.clarity].split(" ")[0]}) 추천 컬러</span>
          <div class="value">${colorValueHtml}</div>
        </div>
        ${weightSpecHtml}
        <div class="spec-item" style="border-left-color:#a855f7;">
          <span class="label">🎣 권장 장비 스펙</span>
          <div class="value">${activeLure.stdSpec}</div>
        </div>
        <div class="spec-item" style="border-left-color:#10b981;">
          <span class="label">🪝 권장 바늘 & 채비</span>
          <div class="value">${activeLure.hookGuide || "표준 훅 세팅"}</div>
        </div>
      </div>

      <div class="detail-core-action">
        <strong>🎯 핵심 운용법:</strong> ${coreActionSummary}
      </div>

      <button type="button" class="btn-detail-more-toggle" id="btnDetailMoreToggle">
        ${state.mobileDetailMoreOpen ? "🔼 고수 노하우 근거 · 시간대 전술 · 출처 접기" : "📖 고수 노하우 근거 · 시간대 전술 · 출처 더보기 ▾"}
      </button>

      <div class="detail-more-body ${state.mobileDetailMoreOpen ? "open" : ""}" id="detailMoreBody">
        ${expertBoxHtml}

        <div class="tactical-box" style="border-color:rgba(250, 204, 21, 0.35); background:rgba(250, 204, 21, 0.07);">
          <strong style="color:#eab308;">🕒 [${timeLabels[state.time]}] & [${waterTrendLabels[state.waterTrend]}] 공략 포인트</strong>
          ${currentTimeTip}<br/>
          <span style="color:var(--accent); font-size:0.81rem; display:inline-block; margin-top:4px;">${waterTrendAdvice}</span>
        </div>

        <div class="tactical-box">
          <strong>💡 기본 액션 & 바이트 유도 원리</strong>
          ${activeLure.desc}
        </div>
      </div>
    `;

    const btnDetailMore = document.getElementById("btnDetailMoreToggle");
    const detailMoreBody = document.getElementById("detailMoreBody");
    if (btnDetailMore && detailMoreBody) {
      btnDetailMore.onclick = () => {
        state.mobileDetailMoreOpen = !state.mobileDetailMoreOpen;
        detailMoreBody.classList.toggle("open", state.mobileDetailMoreOpen);
        btnDetailMore.innerHTML = state.mobileDetailMoreOpen
          ? "🔼 고수 노하우 근거 · 시간대 전술 · 출처 접기"
          : "📖 고수 노하우 근거 · 시간대 전술 · 출처 더보기 ▾";
      };
    }

    const logLureSelect = document.getElementById("logLureInput");
    if (logLureSelect && !logLureSelect.dataset.userEdited) {
      logLureSelect.value = activeLure.name;
    }
  }

  renderTacticStrip(currentTactic, ranked);
  renderGuideTabDynamic();
}

// === 3-1. 통합 전술 브리핑 스트립 (상단 배너) & 기압 탭 분석 박스 ===
function renderTacticStrip(t, ranked) {
  const el = document.getElementById("livePressureTactic");
  if (!el || !t) return;

  const chips = t.factors
    .filter(f => f.effect !== 0 || f.text.startsWith("강풍"))
    .map(f => {
      const cls = f.effect > 0 ? "pos" : f.effect < 0 ? "neg" : "neu";
      return `<span class="tactic-chip ${cls}">${f.icon} ${f.text}</span>`;
    }).join("");

  // 추천 루어: 전술 적합(best/good) 루어 중 랭킹 상위 3개 (부족하면 랭킹 순으로 보충)
  const fitFirst = ranked.filter(l => l.tacticFit !== "poor");
  const pickList = [...fitFirst, ...ranked.filter(l => l.tacticFit === "poor")].slice(0, 3);
  const picks = pickList.map((l, i) =>
    `<button type="button" class="tactic-lure-btn" data-lure-id="${l.id}">${i + 1}. ${l.name}</button>`
  ).join("");

  el.innerHTML = `
    <div class="tactic-unified">
      <div class="tactic-head">
        <strong style="color:${t.actColor};">${t.title}</strong>
        <span class="tactic-axis">${t.actLabel} · ${t.zoneLabel} · ${t.speedLabel}</span>
      </div>
      <div class="tactic-chips">${chips}</div>
      <div class="tactic-detail-pc">
        📍 ${t.zoneReason}. ${t.desc}
        ${t.conflictNote ? `<div class="tactic-conflict">💡 ${t.conflictNote}</div>` : ""}
      </div>
      <div class="tactic-lures"><span class="tactic-lures-label">🎣 추천 루어</span>${picks}</div>
    </div>
  `;

  el.querySelectorAll(".tactic-lure-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      state.selectedLureId = btn.getAttribute("data-lure-id");
      renderUI();
      document.getElementById("detailPanel")?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  });

  const tacticBox = document.getElementById("deepTacticSynthesisBox");
  if (tacticBox) {
    tacticBox.innerHTML = `
      <div class="pattern-item" style="border-left-color:${t.actColor};">
        <div class="p-head">
          <span>🧭 통합 전술: ${t.title}</span>
          <span class="p-range">${t.actLabel} · ${t.zoneLabel} · ${t.speedLabel}</span>
        </div>
        <div class="p-desc">
          <div class="tactic-chips" style="margin:4px 0 6px;">${chips}</div>
          📍 ${t.zoneReason}. ${t.desc}
          ${t.conflictNote ? `<br/>💡 ${t.conflictNote}` : ""}
          <br/>🎣 추천 루어: <strong>${pickList.map(l => l.name).join(" · ")}</strong>
        </div>
      </div>
    `;
  }
}

// === 4. 실시간 날씨 & 농어촌공사(RAWRIS) 수위 조회 및 자동 동기화 ===
async function loadWeatherForSpot(spotId, autoSyncSimulator = true) {
  const statusEl = document.getElementById("liveStatusText");
  statusEl.textContent = "기상청 날씨 & 농어촌공사 수위 데이터 수신 중...";

  // 1. 포인트 정보 및 수위 계측 코드(equipNo) 우선 파악하여 수위 위젯 즉시 렌더링
  const defaultSpot = KOREA_SPOTS.find(s => s.id === "asan") || KOREA_SPOTS[1];
  const initialSpot = spotId !== "gps" ? (KOREA_SPOTS.find(s => s.id === spotId) || defaultSpot) : defaultSpot;
  const initialEquipNo = spotId !== "gps" ? initialSpot.equipNo : defaultSpot.equipNo;

  try {
    // GPS 선택 시에는 위치 확인 전까지 엉뚱한 수위(아산호)를 보여주지 않고 대기 상태 표시
    if (spotId === "gps") throw new Error("gps-pending");
    const quickWl = await WeatherEngine.fetchWaterLevelData(initialEquipNo);
    renderRawrisWidget(quickWl, initialSpot.name);
    const wlValEl = document.getElementById("mWaterLevel");
    const wlSubEl = document.getElementById("mWaterLevelSub");
    if (wlValEl && wlSubEl) {
      if (quickWl) {
        wlValEl.textContent = `${quickWl.nowRate.toFixed(1)}% (${quickWl.nowWlvl.toFixed(2)}m)`;
        wlSubEl.textContent = `${quickWl.equipName}: ${quickWl.trendLabel}`;
        wlSubEl.style.color = quickWl.trendBadgeColor;
      } else {
        wlValEl.textContent = `수위 미지원`;
        wlSubEl.textContent = `다목적댐 (수자원공사 관할)`;
        wlSubEl.style.color = "var(--text-muted)";
      }
    }
  } catch (e) {
    if (spotId === "gps") {
      const t = document.getElementById("rwEquipTitle");
      const sub = document.getElementById("rwBranchSub");
      if (t) t.textContent = "위치 확인 중...";
      if (sub) sub.textContent = "내 위치에서 가장 가까운 농어촌공사 수위 관측 저수지를 찾는 중입니다.";
      const wlValEl = document.getElementById("mWaterLevel");
      const wlSubEl = document.getElementById("mWaterLevelSub");
      if (wlValEl) wlValEl.textContent = "확인 중";
      if (wlSubEl) { wlSubEl.textContent = "가까운 저수지 탐색"; wlSubEl.style.color = "var(--text-muted)"; }
    }
  }

  try {
    let lat, lon, customName = null, equipNo = null, distanceNote = "";
    if (spotId === "gps") {
      const pos = await new Promise((resolve, reject) => {
        if (!navigator.geolocation) reject(new Error("브라우저가 GPS를 지원하지 않습니다."));
        navigator.geolocation.getCurrentPosition(resolve, reject, {
          enableHighAccuracy: true,
          timeout: 8000
        });
      });
      lat = pos.coords.latitude;
      lon = pos.coords.longitude;
      // RAWRIS 수위 제공 전체 주요 저수지 중 최근접 선택 (목록이 없으면 프리셋 기준 폴백)
      const nearest = WeatherEngine.findNearestReservoir(lat, lon);
      if (nearest) {
        equipNo = nearest.equipNo;
        const km = nearest.distanceKm;
        distanceNote = ` | 📍 내 위치에서 ${km.toFixed(1)}km` + (km > 50 ? " ⚠️ 가까운 수위 관측소가 멀리 있습니다(참고용)" : "");
      } else {
        const nearestSpot = WeatherEngine.findNearestEquipSpot(lat, lon);
        equipNo = nearestSpot ? nearestSpot.equipNo : 4140;
      }
    } else {
      const spot = KOREA_SPOTS.find(s => s.id === spotId) || defaultSpot;
      lat = spot.lat;
      lon = spot.lon;
      customName = spot.name.replace(/^[📍🌊🏞️]\s*/, "");
      equipNo = spot.equipNo;
    }

    const w = await WeatherEngine.fetchLiveWeather(lat, lon, customName, equipNo);
    renderWeatherBanner(w);
    renderRawrisWidget(w.waterLevel, customName || w.locationName, distanceNote);

    if (autoSyncSimulator) {
      applyLiveWeatherToSimulator(false);
    }
  } catch (err) {
    const fallback = defaultSpot;
    try {
      const w = await WeatherEngine.fetchLiveWeather(fallback.lat, fallback.lon, "충남 아산호", fallback.equipNo);
      renderWeatherBanner(w);
      renderRawrisWidget(w.waterLevel);
      if (spotId === "gps") {
        statusEl.textContent = `GPS 권한 확인 필요 → ${w.locationName} (${w.sourceLabel || "기상청"}) 기준 표시 중`;
      }
      if (autoSyncSimulator) {
        applyLiveWeatherToSimulator(false);
      }
    } catch (innerErr) {
      statusEl.textContent = "GPS 권한 확인 필요 → 충남 아산호 기준으로 표시 중";
      const fallbackWl = await WeatherEngine.fetchWaterLevelData(fallback.equipNo);
      if (fallbackWl) renderRawrisWidget(fallbackWl);
    }
  }
}

function formatComma(num) {
  if (num == null || num === "") return "-";
  const n = Number(num);
  return isNaN(n) ? String(num) : n.toLocaleString("ko-KR");
}

// 첨부 이미지와 동일한 RAWRIS 수위·취수탑 대시보드 렌더링
function renderRawrisWidget(wl, fallbackSpotName = "선택한 필드", distanceNote = "") {
  if (!wl) {
    document.getElementById("rwEquipTitle").textContent = fallbackSpotName;
    document.getElementById("rwBranchSub").textContent = "한국수자원공사 관할 다목적댐 (농어촌공사 계측 대상 외)";
    document.getElementById("rwNorRate").textContent = "-";
    document.getElementById("rwYdayRate").textContent = "-";
    document.getElementById("rwNowRate").textContent = "-";
    document.getElementById("rwAltitude").textContent = "-";
    document.getElementById("rwFlood").textContent = "-";
    document.getElementById("rwFull").textContent = "-";
    document.getElementById("rwMin").textContent = "-";
    document.getElementById("rwTotalStorage").textContent = "-";
    document.getElementById("rwEffecStorage").textContent = "-";
    document.getElementById("rwWatershed").textContent = "-";
    document.getElementById("rwAddress").textContent = fallbackSpotName;
    document.getElementById("rwOffice").textContent = "한국수자원공사";
    document.getElementById("rwYdayDate").textContent = "전일";
    document.getElementById("rwNowDate").textContent = "금일";
    document.getElementById("rwYdayVow").textContent = "-";
    document.getElementById("rwNowVow").textContent = "-";
    document.getElementById("rwYdayWlvl").textContent = "-";
    const nowWlvlEl = document.getElementById("rwNowWlvl");
    nowWlvlEl.textContent = "-";
    nowWlvlEl.style.color = "var(--text-muted)";
    document.getElementById("rwYdayDischarge").textContent = "-";
    document.getElementById("rwNowDischarge").textContent = "-";
    document.getElementById("rwBadgeFull").textContent = "만수위";
    document.getElementById("rwBadgeCurr").textContent = "수위 미지원";
    document.getElementById("rwBadgeMin").textContent = "사수위";
    document.getElementById("rwTacticalText").innerHTML =
      `<strong style="color:#38bdf8; display:inline;">[댐 수위 안내]</strong> 해당 필드는 한국수자원공사 관할 다목적댐으로 농어촌공사 저수지 계측 대상이 아닙니다. 상단 컨트롤 패널의 '4. 수위 변동'에서 현장 수위 상태(오름/평수위/배수)를 직접 선택해 시뮬레이션하세요.`;
    return;
  }

  const displayEquipTitle = (state.selectedSpotId === "cheonsuman" && wl.equipName === "신송")
    ? "천수만 간월·부남호 (상류 신송수계)"
    : wl.equipName;
  document.getElementById("rwEquipTitle").textContent = displayEquipTitle;
  document.getElementById("rwBranchSub").textContent = `${wl.headName} · ${wl.branchName} | 실시간 수위 계측정보 (${wl.nowDate} 기준)${distanceNote}`;

  document.getElementById("rwNorRate").textContent = wl.norRate ? wl.norRate.toFixed(1) : "-";
  document.getElementById("rwYdayRate").textContent = wl.ydayRate.toFixed(1);
  document.getElementById("rwNowRate").textContent = wl.nowRate.toFixed(1);

  document.getElementById("rwAltitude").textContent = wl.altitudeWlvl.toFixed(2);
  document.getElementById("rwFlood").textContent = wl.floodWlvl.toFixed(2);
  document.getElementById("rwFull").textContent = wl.fullWlvl.toFixed(2);
  document.getElementById("rwMin").textContent = wl.minWlvl.toFixed(2);
  document.getElementById("rwTotalStorage").textContent = formatComma(wl.totalStorage);
  document.getElementById("rwEffecStorage").textContent = formatComma(wl.effecStorage);
  document.getElementById("rwWatershed").textContent = formatComma(wl.areaWatershed);
  document.getElementById("rwAddress").textContent = wl.address || "-";
  document.getElementById("rwOffice").textContent = `${wl.headName} ${wl.branchName}`;

  document.getElementById("rwYdayDate").textContent = wl.ydayDate;
  document.getElementById("rwNowDate").textContent = wl.nowDate;
  document.getElementById("rwYdayVow").textContent = formatComma(wl.ydayVow);
  document.getElementById("rwNowVow").textContent = formatComma(wl.nowVow);
  document.getElementById("rwYdayWlvl").textContent = wl.ydayWlvl.toFixed(2);

  const nowWlvlEl = document.getElementById("rwNowWlvl");
  const diffStr = wl.diffWlvl > 0 ? ` (▲+${wl.diffWlvl.toFixed(2)})` : wl.diffWlvl < 0 ? ` (▼${wl.diffWlvl.toFixed(2)})` : "";
  nowWlvlEl.textContent = `${wl.nowWlvl.toFixed(2)}${diffStr}`;
  nowWlvlEl.style.color = wl.trendBadgeColor;

  document.getElementById("rwYdayDischarge").textContent = formatComma(wl.dischargeYday);
  document.getElementById("rwNowDischarge").textContent = formatComma(wl.dischargeNow);

  // 취수탑 물 높이 및 만수위/현수위/사수위 뱃지 업데이트
  document.getElementById("rwBadgeFull").textContent = `${wl.fullWlvl.toFixed(2)} EL.m (만수위)`;
  document.getElementById("rwBadgeCurr").textContent = `${wl.nowWlvl.toFixed(2)} EL.m (현수위)`;
  document.getElementById("rwBadgeMin").textContent = `${wl.minWlvl.toFixed(2)} EL.m (사수위)`;

  // 사수위(42px) ~ 만수위(192px) 사이 비율(150px 구간)로 물 높이 계산
  const clampedRate = Math.max(5, Math.min(108, wl.nowRate));
  const waterHeightPx = Math.round((clampedRate / 100) * 150);
  const waterFillEl = document.getElementById("rwWaterFill");
  const badgeCurrEl = document.getElementById("rwBadgeCurr");
  if (waterFillEl && badgeCurrEl) {
    waterFillEl.style.height = `${waterHeightPx}px`;
    // 만수위 뱃지(197px)와 겹치지 않도록 위치 보정
    const badgeBottom = Math.min(166, Math.max(44, 42 + waterHeightPx - 14));
    badgeCurrEl.style.bottom = `${badgeBottom}px`;
  }

  // 전술 브리핑 업데이트
  document.getElementById("rwTacticalText").innerHTML = `
    <strong style="color:${wl.trendBadgeColor}; display:inline;">[${wl.trendLabel}]</strong> ${wl.waterTactic}
  `;

  // 공식 실시간 그래프 링크 및 iframe URL 갱신
  const popupUrl = `https://rawris-am.ekr.or.kr/wrms/gis/popviewequip_gis?equip_no=${wl.equipNo}`;
  const directLink = document.getElementById("rawrisDirectLink");
  if (directLink) directLink.href = popupUrl;

  const iframe = document.getElementById("rawrisLiveIframe");
  if (iframe && iframe.dataset.loadedEquip !== String(wl.equipNo)) {
    iframe.dataset.pendingUrl = popupUrl;
    if (document.getElementById("rawrisIframeView").style.display !== "none") {
      iframe.src = popupUrl;
      iframe.dataset.loadedEquip = String(wl.equipNo);
    }
  }
}

function renderWeatherBanner(w) {
  const wl = w.waterLevel;
  const wlStatusText = wl ? ` · 수위계측(${wl.equipName} ${wl.nowDate})` : "";
  const srcLabel = w.sourceLabel || "기상청";
  document.getElementById("liveStatusText").textContent = `${w.locationName} (${w.updatedAt} ${srcLabel}${wlStatusText})`;

  document.getElementById("mAirTemp").textContent = `${w.airTemp}°C`;
  document.getElementById("mAirSub").textContent = `체감 ${w.apparentTemp}°C · ${w.weatherIcon} ${w.weatherText}`;

  document.getElementById("mWaterTemp").textContent = `약 ${w.estimatedWaterTemp}°C`;
  document.getElementById("mWaterSub").textContent =
    w.avgTemp72h != null ? `72h 기온추세 반영 추정 수온` : `계절 열용량 보정 추정 수온`;

  // 실시간 수위 카드 업데이트
  const wlValEl = document.getElementById("mWaterLevel");
  const wlSubEl = document.getElementById("mWaterLevelSub");
  if (wl) {
    wlValEl.textContent = `${wl.nowRate.toFixed(1)}% (${wl.nowWlvl.toFixed(2)}m)`;
    wlSubEl.textContent = `${wl.equipName}: ${wl.trendLabel}`;
    wlSubEl.style.color = wl.trendBadgeColor;
  } else {
    wlValEl.textContent = `수위 미지원`;
    wlSubEl.textContent = `다목적댐 (수자원공사 관할)`;
    wlSubEl.style.color = "var(--text-muted)";
  }

  document.getElementById("mWind").textContent = `${w.windSpeedMs} m/s`;
  const gustTag = w.gustSpeedMs != null && w.gustSpeedMs >= 6.0 ? ` · 돌풍 ${w.gustSpeedMs}m/s` : "";
  document.getElementById("mWindSub").textContent = `${w.windDir} · ${windLabels[w.windState]}${gustTag}`;

  document.getElementById("mPressure").textContent = `${w.pressure} hPa`;
  const diffSign = w.pressureDiff3h >= 0 ? `+${w.pressureDiff3h}` : `${w.pressureDiff3h}`;
  document.getElementById("mPressureSub").textContent = `3시간 변화: ${diffSign} hPa`;

  document.getElementById("mSunTime").textContent = `${w.sunrise} / ${w.sunset}`;
  document.getElementById("mSunSub").textContent = `${w.moon.icon} ${w.moon.label}`;

  const biteEl = document.getElementById("mBiteScore");
  biteEl.textContent = `${w.biteAnalysis.score}점`;
  biteEl.style.color = w.biteAnalysis.color;
  document.getElementById("mBiteSub").textContent = w.biteAnalysis.grade;

  // 상단 통합 전술 스트립(#livePressureTactic)은 renderUI → renderTacticStrip 에서 기압·수위·수온을 합성해 렌더링

  const deepWeatherBox = document.getElementById("deepWeatherAnalysisBox");
  if (deepWeatherBox) {
    const warningsHtml = (w.warnings || [])
      .map(
        (warn) => `
        <div class="pattern-item" style="border-left-color:#ef4444; background:rgba(239,68,68,0.08);">
          <div class="p-head">
            <span>⚠️ 기상특보 발효 중 — ${warn.type}${warn.level}</span>
            <span class="p-range">${warn.region}</span>
          </div>
          <div class="p-desc">워킹 출조 시 미끄러운 석축·제방과 급격한 기상 변화에 유의하세요.</div>
        </div>`
      )
      .join("");

    const shoreInsightsHtml = (w.shoreInsights || [])
      .map(
        (ins) => `
        <div class="pattern-item" style="border-left-color:${ins.color};">
          <div class="p-head">
            <span>${ins.title}</span>
            <span class="p-range">${ins.badge}</span>
          </div>
          <div class="p-desc">${ins.desc}</div>
        </div>`
      )
      .join("");

    deepWeatherBox.innerHTML = `
      <div class="pattern-list">
        <div id="deepTacticSynthesisBox"></div>
        ${warningsHtml}
        ${shoreInsightsHtml}
        ${wl ? `
        <div class="pattern-item" style="border-left-color:${wl.trendBadgeColor};">
          <div class="p-head">
            <span>🌊 농어촌공사 실시간 수위 & 배수기/오름수위 판별 (${wl.equipName})</span>
            <span class="p-range">금일 ${wl.nowRate}% (${wl.nowWlvl} EL.m) / 전일 ${wl.ydayRate}% (${wl.ydayWlvl} EL.m)</span>
          </div>
          <div class="p-desc">${wl.waterTactic}</div>
        </div>` : ""}
        <div class="pattern-item" style="border-left-color:${w.biteAnalysis.color};">
          <div class="p-head">
            <span>📊 현재 기압 & 부레 활성도 브리핑</span>
            <span class="p-range">${w.pressure} hPa (${diffSign} hPa/3h) · 기온 전일비 ${w.tempDiff24h >= 0 ? "+" : ""}${w.tempDiff24h}°C</span>
          </div>
          <div class="p-desc">${w.biteAnalysis.pressureTactic}</div>
        </div>
        <div class="pattern-item" style="border-left-color:#facc15;">
          <div class="p-head">
            <span>${w.moon.icon} 오늘의 음력 월령(물때) & 대물 타깃 전략</span>
            <span class="p-range">${w.moon.label}</span>
          </div>
          <div class="p-desc">${w.moon.tip}</div>
        </div>
        <div class="pattern-item" style="border-left-color:#38bdf8;">
          <div class="p-head">
            <span>🌅 오늘의 골든 피딩 타임 (일출·일몰 전후 90분)</span>
            <span class="p-range">일출 ${w.sunrise} / 일몰 ${w.sunset}</span>
          </div>
          <div class="p-desc">
            오전 피딩: <strong>${w.sunrise} 전후 1시간 30분</strong> (연안 쉘로우 무빙/탑워터 집중) <br/>
            오후 피딩: <strong>${w.sunset} 전후 1시간 30분</strong> (베이트피쉬 연안 회유 목길 공략)
          </div>
        </div>
      </div>
    `;
  }
}

// 필드 지형·수계 프로필 + 실시간 기상/수위/수온 기반 물색(Clarity) 자동 판별
function inferAutoClarity(spot, w, temp, season) {
  const wl = w.waterLevel;
  // GPS 자동 탐색 시 최근접 저수지 제정고(해발고도)가 높으면 계곡지(맑은물)로 추정
  const isHighValleyGps = (!spot || spot.id === "gps") && wl && wl.altitudeWlvl >= 80;
  const spotType = spot?.spotType === "auto"
    ? (isHighValleyGps ? "valley_res" : "flat_res")
    : (spot?.spotType || "flat_res");
  const baseClarity = isHighValleyGps ? "clear" : (spot?.baseClarity || "stained");

  // 1) 호우(>2.0mm) · 강풍(>=5.5m/s) · 급격한 오름수위(전일 대비 +45cm 이상 유입) -> 탁수(muddy)
  if (w.precipitation > 2.0 || w.windSpeedMs >= 5.5 || (wl && wl.diffWlvl >= 0.45)) {
    return "muddy";
  }
  // 2) 간척호(평택/아산/삽교/대호/부사)는 중강풍(>=3.8m/s)에도 바닥 뻘이 뒤집혀 빠르게 탁수화
  if (spotType === "reclaimed_lake" && w.windSpeedMs >= 3.8) {
    return "muddy";
  }
  // 3) 저수온기(10°C 이하) 무강수·약풍 시에는 동물성 플랑크톤/조류 감소로 물색이 맑아짐 (단, 간척호는 보통 유지)
  if (temp <= 10 && w.precipitation === 0 && w.windSpeedMs < 3.5 && spotType !== "reclaimed_lake") {
    return "clear";
  }
  // 4) 한여름 고수온기(26°C 이상)에는 평소 맑은 계곡지/댐도 녹조 발생으로 스테인(보통) 물색 형성
  if (season === "summer" && temp >= 26 && baseClarity === "clear") {
    return "stained";
  }
  return baseClarity;
}

// 필드 특성 + 수위 변동 + 수온/계절 + 출조 시간대 기반 주력 공략 지형(Structure) 자동 추천
function inferAutoStructure(spot, w, temp, season, time, waterTrend, clarity) {
  const wl = w.waterLevel;
  const isHighValleyGps = (!spot || spot.id === "gps") && wl && wl.altitudeWlvl >= 80;
  const spotType = spot?.spotType === "auto"
    ? (isHighValleyGps ? "valley_res" : "flat_res")
    : (spot?.spotType || "flat_res");
  const defaultStruct = spot?.defaultStruct || "rock_slope";

  // 1) 겨울철 / 저수온기(9°C 이하): 수온이 안정된 본류 딥채널 또는 급심 석축 브레이크라인
  if (temp <= 9) {
    return (time === "midday" || temp <= 7) ? "deep_open" : "rock_slope";
  }

  // 2) 오름수위(rising): 육초·버드나무가 잠기며 배스가 쉘로우 커버/수초 엣지로 대거 진입
  if (waterTrend === "rising") {
    return spotType === "reclaimed_lake" ? "shallow_weed" : "heavy_cover";
  }

  // 3) 내림수위 / 배수기(falling): 쉘로우 수초가 드러나므로 1차 브레이크라인(석축) 또는 딥채널로 후퇴
  if (waterTrend === "falling") {
    if (time === "midday" && clarity === "clear" && temp >= 24) {
      return "deep_open";
    }
    return "rock_slope";
  }

  // 4) 평수위 / 안정(stable): 계절·시간대·필드 주력 지형 조합
  if (season === "summer" && time === "midday" && clarity !== "muddy") {
    // 한낮 직사광 고수온: 맑은 계곡댐은 깊은 수온약층(deep_open), 일반 저수지는 수몰나무 그늘(heavy_cover)
    return spotType === "canyon_dam" ? "deep_open" : "heavy_cover";
  }
  if (season === "spring" && temp >= 14 && temp <= 19) {
    // 봄 산란기: 간척호/평지지는 수초/연밭 엣지, 계곡지/댐은 자갈·석축 브레이크라인 또는 수몰나무
    if (spotType === "reclaimed_lake") return "shallow_weed";
    return defaultStruct;
  }

  return defaultStruct;
}

function applyLiveWeatherToSimulator(showToast = true) {
  const w = WeatherEngine.currentData;
  if (!w) return;

  const spot = (typeof KOREA_SPOTS !== "undefined" && KOREA_SPOTS.find(s => s.id === state.selectedSpotId)) || KOREA_SPOTS[0];

  // 1~3, 5. 계절 · 시간대 · 추정 수온 · 바람 자동 설정
  state.season = w.season;
  state.time = w.timeOfDay;
  state.temp = w.estimatedWaterTemp;
  state.wind = w.windState;

  // 4. 수위 변동 자동 설정 (RAWRIS 계측 저수지는 실측 기반, 다목적댐은 강수량/시기 기반 추정)
  if (w.waterLevel) {
    state.waterTrend = w.waterLevel.trend;
  } else {
    const month = new Date().getMonth() + 1;
    if (w.precipitation >= 5.0) {
      state.waterTrend = "rising";
    } else if (month === 5 || month === 6) {
      state.waterTrend = "falling"; // 영농기·장마 전 수위 조절 배수기
    } else {
      state.waterTrend = "stable";
    }
  }

  // 6. 물색 / 탁도 자동 판별 (필드 고유 수질 + 강수/풍속/수위유입/수온 조합)
  state.clarity = inferAutoClarity(spot, w, state.temp, state.season);

  // 7. 공략 지형 자동 추천 (필드 주력 지형 + 수위 변동 + 수온/시간대 조합)
  state.struct = inferAutoStructure(spot, w, state.temp, state.season, state.time, state.waterTrend, state.clarity);

  const top = getFilteredAndRankedLures()[0];
  if (top) state.selectedLureId = top.id;
  renderUI();

  if (showToast) {
    const btn = document.getElementById("btnApplyLive");
    const orig = btn.innerHTML;
    btn.innerHTML = "✅ 7대 필드 조건 자동 맞춤 완료!";
    setTimeout(() => { btn.innerHTML = orig; }, 1800);
  }
}

// === 5. 가이드 탭 (물색 컬러 팔레트 & 싱커표 & 수온 치트시트) 렌더링 ===
function initStaticGuideTables() {
  const sinkerBody = document.getElementById("sinkerTableBody");
  if (sinkerBody) {
    sinkerBody.innerHTML = SINKER_CHART.map(row => `
      <tr>
        <td><strong>${row.oz}</strong></td>
        <td style="color:var(--accent); font-weight:700;">${row.gram}</td>
        <td style="color:var(--text-sub);">${row.use}</td>
      </tr>
    `).join("");
  }

  const tempPatternEl = document.getElementById("waterTempPatternsList");
  if (tempPatternEl) {
    tempPatternEl.innerHTML = WATER_TEMP_PATTERNS.map(p => `
      <div class="pattern-item">
        <div class="p-head">
          <span>${p.title}</span>
          <span class="p-range">${p.range}</span>
        </div>
        <div class="p-desc">${p.desc}</div>
      </div>
    `).join("");
  }
}

function renderGuideTabDynamic() {
  const colorBox = document.getElementById("dynamicColorGuideBox");
  if (!colorBox) return;

  const info = COLOR_PALETTE_GUIDE[state.clarity] || COLOR_PALETTE_GUIDE.stained;
  colorBox.innerHTML = `
    <div style="margin-bottom:8px; font-size:0.86rem; color:var(--accent); font-weight:700;">
      현재 선택된 물색: ${info.label}
    </div>
    <p style="font-size:0.82rem; color:var(--text-muted);">${info.summary}</p>
    <div class="swatch-grid">
      ${info.swatches.map(s => `
        <div class="swatch-item">
          <span class="swatch-circle" style="background:${s.hex};"></span>
          <div>
            <div style="font-size:0.84rem; font-weight:700; color:var(--text-main);">${s.name}</div>
            <div style="font-size:0.72rem; color:var(--text-muted);">${s.sub}</div>
          </div>
        </div>
      `).join("")}
    </div>
  `;
}

// === 6. 나만의 조행 기록장 (LocalStorage CRUD) ===
const STORAGE_KEY = "bass_tactical_catch_logs_v1";

function loadCatchLogs() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
  } catch (e) {
    return [];
  }
}

function saveCatchLogs(logs) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(logs));
}

function renderCatchLogs() {
  const container = document.getElementById("catchLogList");
  if (!container) return;

  const logs = loadCatchLogs();
  if (logs.length === 0) {
    container.innerHTML = `
      <div style="text-align:center; padding:26px; color:var(--text-muted); font-size:0.86rem;">
        아직 저장된 조행 기록이 없습니다. 위 버튼을 눌러 오늘 히트한 루어와 필드 환경(기온·수위·기압·수온)을 원클릭으로 기록해 보세요!
      </div>
    `;
    return;
  }

  container.innerHTML = logs.map(item => `
    <div class="log-entry">
      <div>
        <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap; margin-bottom:4px;">
          <span style="font-weight:800; color:#22c55e; font-size:0.95rem;">🐟 ${item.sizeCm}cm 히트!</span>
          <span style="font-weight:700; color:var(--text-main);">${item.lure}</span>
          <span class="mini-tag tag-spot">${item.spot}</span>
        </div>
        <div style="font-size:0.78rem; color:var(--text-muted);">
          📅 ${item.date} | 🌡️ 기온 ${item.airTemp}°C (수온 ${item.waterTemp}°C) | 🌊 ${item.waterLevelText || "평수위"} | 🧭 ${item.pressure}hPa
        </div>
        ${item.memo ? `<div style="font-size:0.82rem; color:var(--text-sub); margin-top:4px;">💬 ${item.memo}</div>` : ""}
      </div>
      <button class="btn-delete-log" onclick="deleteCatchLog('${item.id}')">삭제</button>
    </div>
  `).join("");
}

window.deleteCatchLog = function(id) {
  const next = loadCatchLogs().filter(item => item.id !== id);
  saveCatchLogs(next);
  renderCatchLogs();
};

function setupCatchLogForm() {
  const lureSelect = document.getElementById("logLureInput");
  if (lureSelect) {
    lureSelect.innerHTML = LURES.map(l => `<option value="${l.name}">${l.name}</option>`).join("");
  }

  const addBtn = document.getElementById("btnAddCatchLog");
  if (addBtn) {
    addBtn.addEventListener("click", () => {
      const sizeCm = document.getElementById("logSizeInput").value.trim() || "35";
      const lure = document.getElementById("logLureInput").value;
      const memo = document.getElementById("logMemoInput").value.trim();
      const w = WeatherEngine.currentData;
      const wl = w?.waterLevel;
      const now = new Date();
      const dateStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")} ${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;

      const newEntry = {
        id: String(Date.now()),
        date: dateStr,
        spot: w ? w.locationName : "필드 기록",
        lure,
        sizeCm,
        airTemp: w ? w.airTemp : state.temp,
        waterTemp: state.temp,
        waterLevelText: wl ? `저수율 ${wl.nowRate}% (${wl.nowWlvl}m, ${waterTrendLabels[state.waterTrend]})` : waterTrendLabels[state.waterTrend],
        pressure: w ? w.pressure : 1013,
        wind: windLabels[state.wind],
        memo
      };

      const logs = loadCatchLogs();
      logs.unshift(newEntry);
      saveCatchLogs(logs);
      document.getElementById("logMemoInput").value = "";
      renderCatchLogs();
    });
  }
}

// === 7. 2D Canvas 수중 시뮬레이션 (물색 탁도 & 시간대 조도 & 루어 궤적) ===
const canvas = document.getElementById("waterCanvas");
const ctx = canvas.getContext("2d");
let animTick = 0;

function depthToY(meter, H) {
  const surfaceY = 54;
  const maxDepthY = H - 28;
  const clamped = Math.max(0, Math.min(5.0, meter));
  return surfaceY + (clamped / 5.0) * (maxDepthY - surfaceY);
}

function getBottomYAtX(x, W, H) {
  const t = Math.max(0, Math.min(1, (x - 50) / (W - 90)));
  if (state.struct === "shallow_weed") {
    return depthToY(0.8 + t * 2.2, H);
  } else if (state.struct === "rock_slope") {
    const breakSlope = t < 0.35 ? 0.8 + t * 2.0 : t < 0.65 ? 1.5 + (t - 0.35) * 6.5 : 3.45 + (t - 0.65) * 2.0;
    return depthToY(breakSlope, H);
  } else if (state.struct === "heavy_cover") {
    return depthToY(1.2 + t * 2.8, H);
  } else {
    return depthToY(1.8 + t * 3.0, H);
  }
}

function drawScene() {
  animTick += 0.018;
  const W = canvas.width;
  const H = canvas.height;
  ctx.clearRect(0, 0, W, H);

  const skyGrad = ctx.createLinearGradient(0, 0, 0, 54);
  if (state.time === "dawn_dusk") {
    skyGrad.addColorStop(0, "#311042");
    skyGrad.addColorStop(0.6, "#7c2d12");
    skyGrad.addColorStop(1, "#f97316");
  } else if (state.time === "midday") {
    skyGrad.addColorStop(0, "#0284c7");
    skyGrad.addColorStop(1, "#7dd3fc");
  } else {
    skyGrad.addColorStop(0, "#020617");
    skyGrad.addColorStop(1, "#0f172a");
  }
  ctx.fillStyle = skyGrad;
  ctx.fillRect(0, 0, W, 54);

  if (state.time === "dawn_dusk") {
    ctx.fillStyle = "rgba(251, 146, 60, 0.85)";
    ctx.beginPath();
    ctx.arc(W * 0.5, 46, 20, Math.PI, 0);
    ctx.fill();
  } else if (state.time === "midday") {
    ctx.fillStyle = "#fef08a";
    ctx.beginPath();
    ctx.arc(W * 0.5, 22, 13, 0, Math.PI * 2);
    ctx.fill();
  } else {
    ctx.fillStyle = "#fde047";
    ctx.beginPath();
    ctx.arc(W * 0.5, 22, 10, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    [0.2, 0.32, 0.43, 0.62, 0.75].forEach((ratio, i) => {
      ctx.fillRect(W * ratio, 12 + (i % 3) * 9, 2, 2);
    });
  }

  const waterGrad = ctx.createLinearGradient(0, 54, 0, H);
  if (state.time === "night") {
    waterGrad.addColorStop(0, "#082032");
    waterGrad.addColorStop(1, "#020813");
  } else if (state.clarity === "muddy") {
    waterGrad.addColorStop(0, "#3f3624");
    waterGrad.addColorStop(0.5, "#292318");
    waterGrad.addColorStop(1, "#12100b");
  } else if (state.clarity === "stained") {
    waterGrad.addColorStop(0, "#0f4c5c");
    waterGrad.addColorStop(0.5, "#09313d");
    waterGrad.addColorStop(1, "#04161e");
  } else {
    waterGrad.addColorStop(0, "#0284c7");
    waterGrad.addColorStop(0.5, "#075985");
    waterGrad.addColorStop(1, "#05192d");
  }
  ctx.fillStyle = waterGrad;
  ctx.fillRect(0, 54, W, H - 54);

  ctx.beginPath();
  const waveAmp = state.wind === "calm" ? 1.2 : state.wind === "moderate" ? 3.5 : 6.8;
  const waveFreq = state.wind === "strong" ? 0.045 : 0.025;
  for (let x = 0; x <= W; x += 8) {
    const wy = 54 + Math.sin(x * waveFreq + animTick * 3.5) * waveAmp;
    if (x === 0) ctx.moveTo(x, wy);
    else ctx.lineTo(x, wy);
  }
  ctx.strokeStyle = state.time === "dawn_dusk" ? "#fdba74" : "#38bdf8";
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.font = "11px sans-serif";
  ctx.fillStyle = "rgba(148, 163, 184, 0.68)";
  ctx.strokeStyle = "rgba(148, 163, 184, 0.14)";
  ctx.lineWidth = 1;
  [1, 2, 3, 4].forEach(m => {
    const y = depthToY(m, H);
    ctx.beginPath();
    ctx.setLineDash([4, 4]);
    ctx.moveTo(45, y);
    ctx.lineTo(W - 15, y);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillText(`${m}.0m`, 10, y + 4);
  });
  ctx.fillText("수면 0m", 6, 48);

  ctx.beginPath();
  ctx.moveTo(0, H);
  ctx.lineTo(0, depthToY(0.3, H));
  ctx.lineTo(50, depthToY(0.5, H));
  for (let x = 50; x <= W; x += 12) {
    ctx.lineTo(x, getBottomYAtX(x, W, H));
  }
  ctx.lineTo(W, H);
  ctx.closePath();
  const terrainGrad = ctx.createLinearGradient(0, 120, 0, H);
  terrainGrad.addColorStop(0, "#334155");
  terrainGrad.addColorStop(1, "#0f172a");
  ctx.fillStyle = terrainGrad;
  ctx.fill();
  ctx.strokeStyle = "#64748b";
  ctx.lineWidth = 2;
  ctx.stroke();

  if (state.struct === "shallow_weed") {
    for (let wx = 110; wx <= W - 180; wx += 32) {
      const by = getBottomYAtX(wx, W, H);
      const weedH = 36 + (wx % 20);
      ctx.beginPath();
      ctx.moveTo(wx, by);
      ctx.quadraticCurveTo(wx + Math.sin(animTick * 2 + wx) * 8, by - weedH * 0.5, wx + Math.sin(animTick * 2 + wx) * 12, by - weedH);
      ctx.strokeStyle = "rgba(34, 197, 94, 0.68)";
      ctx.lineWidth = 3;
      ctx.stroke();
    }
  } else if (state.struct === "rock_slope") {
    for (let rx = 130; rx <= W - 140; rx += 45) {
      const by = getBottomYAtX(rx, W, H);
      ctx.fillStyle = "#475569";
      ctx.beginPath();
      ctx.arc(rx, by - 4, 10, Math.PI, 0);
      ctx.fill();
    }
  } else if (state.struct === "heavy_cover") {
    [W * 0.33, W * 0.52, W * 0.7].forEach(tx => {
      const by = getBottomYAtX(tx, W, H);
      ctx.strokeStyle = "#78350f";
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(tx, by);
      ctx.lineTo(tx, by - 92);
      ctx.moveTo(tx, by - 48);
      ctx.lineTo(tx - 22, by - 72);
      ctx.moveTo(tx, by - 62);
      ctx.lineTo(tx + 24, by - 84);
      ctx.stroke();
    });
  }

  const activeLure = LURES.find(l => l.id === state.selectedLureId) || LURES[0];
  const [minD, maxD] = activeLure.depthRange;
  const zoneTop = depthToY(minD, H);
  const zoneBot = depthToY(Math.max(minD + 0.25, maxD), H);

  ctx.fillStyle = activeLure.category === "HARD"
    ? "rgba(245, 158, 11, 0.13)"
    : activeLure.category === "WIRE"
    ? "rgba(168, 85, 247, 0.13)"
    : "rgba(16, 185, 129, 0.13)";
  ctx.fillRect(50, zoneTop, W - 65, Math.max(14, zoneBot - zoneTop));

  const rodTipX = 66;
  const rodTipY = 26;
  ctx.strokeStyle = "#cbd5e1";
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(16, 50);
  ctx.lineTo(rodTipX, rodTipY);
  ctx.stroke();

  const progress = (animTick * 0.22) % 1;
  const startX = W - 65;
  const endX = 125;
  const lureX = startX - progress * (startX - endX);

  const midDepthY = depthToY((minD + maxD) / 2, H);
  const localBottomY = getBottomYAtX(lureX, W, H);
  let lureY = midDepthY;
  let actionLabel = "정속 리트리브";

  switch (activeLure.actionType) {
    case "top_walk":
    case "buzz_top":
      lureY = 54 + Math.sin(animTick * 12) * 2.5;
      actionLabel = activeLure.actionType === "buzz_top" ? "수면 고속 버징 (물보라)" : "수면 독워킹 & 파즈";
      break;
    case "crank_shallow":
    case "crank_deep":
      lureY = Math.min(midDepthY + Math.sin(animTick * 14) * 5, localBottomY - 8);
      actionLabel = Math.abs(lureY - (localBottomY - 8)) < 4 ? "바텀 태핑 (바닥 돌 노킹!)" : "와블링 잠영 리트리브";
      break;
    case "jerk_pause":
    case "shad_suspend": {
      const cycle = (animTick * 2.5) % 2;
      if (cycle < 1.1) {
        lureY = midDepthY + Math.sin(animTick * 18) * 6;
        actionLabel = "연속 트위칭 / 다팅 액션";
      } else {
        lureY = midDepthY;
        actionLabel = "⏸ 수중 스테이 (바이트 찬스!)";
      }
      break;
    }
    case "metal_liftfall": {
      const saw = Math.abs(Math.sin(animTick * 4.5));
      lureY = (localBottomY - 6) - saw * 34;
      actionLabel = "바닥 리프트 앤 폴";
      break;
    }
    case "soft_fall":
      lureY = 66 + progress * (Math.min(depthToY(1.6, H), localBottomY - 10) - 66);
      actionLabel = "프리폴링 & 수평 트위칭";
      break;
    case "soft_neko":
    case "soft_freerig":
    case "soft_jig": {
      const hop = Math.abs(Math.sin(animTick * 3.8)) * 18;
      lureY = localBottomY - 6 - hop;
      actionLabel = "바닥 호핑 & 쉐이킹";
      break;
    }
    case "soft_downshot":
      lureY = localBottomY - 24 + Math.sin(animTick * 16) * 3;
      actionLabel = "바닥 단차 고정 + 제자리 쉐이킹";
      ctx.strokeStyle = "rgba(148,163,184,0.6)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(lureX, lureY);
      ctx.lineTo(lureX, localBottomY - 2);
      ctx.stroke();
      ctx.fillStyle = "#94a3b8";
      ctx.beginPath();
      ctx.arc(lureX, localBottomY - 3, 3.5, 0, Math.PI * 2);
      ctx.fill();
      break;
    default:
      lureY = Math.min(midDepthY + Math.sin(animTick * 8) * 4, localBottomY - 12);
      actionLabel = "중층 롤링 / 유영 리트리브";
  }

  ctx.beginPath();
  ctx.setLineDash([3, 5]);
  ctx.strokeStyle = "rgba(56, 189, 248, 0.45)";
  ctx.lineWidth = 1.5;
  ctx.moveTo(startX, midDepthY);
  ctx.lineTo(endX, midDepthY);
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.beginPath();
  ctx.moveTo(rodTipX, rodTipY);
  ctx.quadraticCurveTo((rodTipX + lureX) / 2, Math.min(lureY, 66), lureX, lureY);
  ctx.strokeStyle = "rgba(226, 232, 240, 0.72)";
  ctx.lineWidth = 1.3;
  ctx.stroke();

  const pulseRadius = 8 + ((animTick * 18) % 22) * (activeLure.vibration / 85);
  ctx.beginPath();
  ctx.arc(lureX, lureY, pulseRadius, 0, Math.PI * 2);
  ctx.strokeStyle = "rgba(56, 189, 248, 0.35)";
  ctx.lineWidth = 1.5;
  ctx.stroke();

  const lureColor = activeLure.category === "HARD" ? "#f59e0b" : activeLure.category === "WIRE" ? "#c084fc" : "#10b981";
  ctx.fillStyle = lureColor;
  ctx.beginPath();
  ctx.ellipse(lureX, lureY, 11, 5.5, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "#fff";
  ctx.lineWidth = 1.5;
  ctx.stroke();

  const bassX = lureX + 38 + Math.sin(animTick * 3) * 8;
  const bassY = Math.min(localBottomY - 14, lureY + 10);
  ctx.fillStyle = "rgba(74, 222, 128, 0.85)";
  ctx.beginPath();
  ctx.ellipse(bassX, bassY, 14, 7, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(bassX + 12, bassY);
  ctx.lineTo(bassX + 21, bassY - 6);
  ctx.lineTo(bassX + 21, bassY + 6);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = "rgba(15, 23, 42, 0.86)";
  ctx.fillRect(W - 265, 8, 255, 32);
  ctx.strokeStyle = "#334155";
  ctx.strokeRect(W - 265, 8, 255, 32);
  ctx.fillStyle = "#38bdf8";
  ctx.font = "bold 12px sans-serif";
  ctx.fillText(`▶ ${actionLabel}`, W - 254, 28);

  requestAnimationFrame(drawScene);
}

// === 8. 이벤트 바인딩 & 초기화 ===
function renderCustomSpotPicker() {
  const triggerTextEl = document.getElementById("spotTriggerText");
  const listEl = document.getElementById("spotDropdownList");
  const spotSelect = document.getElementById("spotSelect");

  const currentSpot = KOREA_SPOTS.find(s => s.id === state.selectedSpotId) || KOREA_SPOTS[0];
  if (triggerTextEl && currentSpot) {
    triggerTextEl.textContent = currentSpot.name;
  }
  if (spotSelect) {
    spotSelect.innerHTML = KOREA_SPOTS.map(s => `<option value="${s.id}" ${s.id === state.selectedSpotId ? "selected" : ""}>${s.name}</option>`).join("");
  }
  if (!listEl) return;

  const equips = window.RAWRIS_WATER_LEVELS?.equips || {};
  listEl.innerHTML = KOREA_SPOTS.map(s => {
    const isSelected = s.id === state.selectedSpotId;
    let rightBadge = "";
    if (s.id === "gps") {
      rightBadge = `<span class="spot-opt-badge badge-gps">자동 탐색</span>`;
    } else if (s.equipNo && equips[s.equipNo]) {
      const eq = equips[s.equipNo];
      const rate = parseFloat(eq.now_rate || 0).toFixed(1);
      const nor = parseFloat(eq.nor_rate || 0);
      const yday = parseFloat(eq.yday_rate || 0);
      const diffR = parseFloat(eq.now_rate || 0) - yday;
      const diffNor = nor > 0 ? parseFloat(eq.now_rate || 0) - nor : 0;
      const isLow = parseFloat(eq.now_rate || 0) <= 45 || (nor > 0 && diffNor <= -15);
      let badgeCls = "badge-stable";
      if (!isLow && parseFloat(eq.now_rate || 0) >= 55 && diffR >= 0.5) badgeCls = "badge-rising";
      else if (diffR <= -0.4 || isLow) badgeCls = "badge-falling";
      rightBadge = `<span class="spot-opt-badge ${badgeCls}">저수율 ${rate}%</span>`;
    } else {
      rightBadge = `<span class="spot-opt-badge badge-dam">다목적댐</span>`;
    }

    return `
      <button type="button" class="spot-option-item ${isSelected ? "selected" : ""}" data-spot-id="${s.id}" role="option" aria-selected="${isSelected}">
        <div class="spot-opt-main">
          <span class="spot-opt-name">${s.name}</span>
          <span class="spot-opt-region">${s.region || ""}</span>
        </div>
        <div class="spot-opt-right">
          ${rightBadge}
          ${isSelected ? '<span class="spot-opt-check">✓</span>' : ''}
        </div>
      </button>
    `;
  }).join("");

  listEl.querySelectorAll(".spot-option-item").forEach(btn => {
    btn.addEventListener("click", () => {
      const nextId = btn.getAttribute("data-spot-id");
      state.selectedSpotId = nextId;
      saveSelectedSpotId(nextId);
      closeSpotDropdown();
      renderCustomSpotPicker();
      loadWeatherForSpot(nextId, true);
    });
  });
}

function openSpotDropdown() {
  const picker = document.getElementById("customSpotPicker");
  const triggerBtn = document.getElementById("spotTriggerBtn");
  const listEl = document.getElementById("spotDropdownList");
  if (!picker) return;
  renderCustomSpotPicker();
  picker.classList.add("open");
  if (triggerBtn) triggerBtn.setAttribute("aria-expanded", "true");
  const selectedEl = picker.querySelector(".spot-option-item.selected");
  if (selectedEl && listEl) {
    setTimeout(() => {
      const targetTop = Math.max(0, selectedEl.offsetTop - listEl.clientHeight / 2 + selectedEl.clientHeight / 2);
      listEl.scrollTop = targetTop;
    }, 20);
  }
}

function closeSpotDropdown() {
  const picker = document.getElementById("customSpotPicker");
  const triggerBtn = document.getElementById("spotTriggerBtn");
  if (!picker) return;
  picker.classList.remove("open");
  if (triggerBtn) triggerBtn.setAttribute("aria-expanded", "false");
}

function initEvents() {
  applyTheme(state.theme);

  const btnThemeToggle = document.getElementById("btnThemeToggle");
  if (btnThemeToggle) {
    btnThemeToggle.addEventListener("click", () => {
      state.theme = state.theme === "light" ? "dark" : "light";
      applyTheme(state.theme);
    });
  }

  // 모바일 수위 탭 저수지 토목 제원 상세 토글
  const btnToggleRawrisSpec = document.getElementById("btnToggleRawrisSpec");
  const rawrisSpecCard = document.getElementById("rawrisSpecCard");
  if (btnToggleRawrisSpec && rawrisSpecCard) {
    btnToggleRawrisSpec.addEventListener("click", () => {
      state.mobileRawrisSpecOpen = !state.mobileRawrisSpecOpen;
      rawrisSpecCard.classList.toggle("collapsed-mobile", !state.mobileRawrisSpecOpen);
      btnToggleRawrisSpec.innerHTML = state.mobileRawrisSpecOpen
        ? `📋 저수지 제원 상세 접기 ▴`
        : `📋 저수지 제원 상세 보기 (제정고·저수량·소재지) ▾`;
    });
  }

  renderCustomSpotPicker();

  const triggerBtn = document.getElementById("spotTriggerBtn");
  const backdrop = document.getElementById("spotDropdownBackdrop");
  const closeBtn = document.getElementById("spotDropdownClose");
  const picker = document.getElementById("customSpotPicker");

  triggerBtn?.addEventListener("click", (e) => {
    e.stopPropagation();
    if (picker?.classList.contains("open")) closeSpotDropdown();
    else openSpotDropdown();
  });

  backdrop?.addEventListener("click", closeSpotDropdown);
  closeBtn?.addEventListener("click", closeSpotDropdown);

  document.addEventListener("click", (e) => {
    if (picker && picker.classList.contains("open") && !picker.contains(e.target)) {
      closeSpotDropdown();
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeSpotDropdown();
  });

  document.getElementById("btnGpsLocate")?.addEventListener("click", () => {
    state.selectedSpotId = "gps";
    saveSelectedSpotId("gps");
    renderCustomSpotPicker();
    loadWeatherForSpot("gps", true);
  });

  document.getElementById("btnApplyLive")?.addEventListener("click", () => {
    applyLiveWeatherToSimulator(true);
  });

  // RAWRIS 탭 내부 뷰 전환 (커스텀 취수탑 그래픽 vs 농어촌공사 실시간 그래프 원본 iframe)
  const btnTower = document.getElementById("btnShowCustomTower");
  const btnIframe = document.getElementById("btnShowLiveIframe");
  const customView = document.getElementById("rawrisCustomView");
  const iframeView = document.getElementById("rawrisIframeView");
  const iframeEl = document.getElementById("rawrisLiveIframe");

  if (btnTower && btnIframe && customView && iframeView) {
    btnTower.addEventListener("click", () => {
      btnTower.classList.add("active");
      btnIframe.classList.remove("active");
      customView.style.display = "block";
      iframeView.style.display = "none";
    });
    btnIframe.addEventListener("click", () => {
      btnIframe.classList.add("active");
      btnTower.classList.remove("active");
      customView.style.display = "none";
      iframeView.style.display = "block";
      if (iframeEl && iframeEl.dataset.pendingUrl && iframeEl.src !== iframeEl.dataset.pendingUrl) {
        iframeEl.src = iframeEl.dataset.pendingUrl;
      }
    });
  }

  // 모바일 필터 접기/펼치기
  const mobileToggleHeader = document.getElementById("mobileControlToggle");
  const controlsGrid = document.getElementById("controlsGrid");
  if (mobileToggleHeader && controlsGrid) {
    mobileToggleHeader.addEventListener("click", () => {
      state.mobileControlsOpen = !state.mobileControlsOpen;
      controlsGrid.classList.toggle("collapsed-mobile", !state.mobileControlsOpen);
      document.getElementById("mobileToggleIcon").textContent = state.mobileControlsOpen ? "▲ 닫기" : "▼ 상세 조절";
    });
  }

  // 계절 프리셋
  document.querySelectorAll("#seasonGroup .btn-toggle").forEach(btn => {
    btn.addEventListener("click", () => {
      const s = btn.getAttribute("data-season");
      state.season = s;
      state.temp = seasonPresets[s].temp;
      state.wind = seasonPresets[s].wind;
      state.clarity = seasonPresets[s].clarity;
      state.struct = seasonPresets[s].struct;
      const top = getFilteredAndRankedLures()[0];
      if (top) state.selectedLureId = top.id;
      renderUI();
    });
  });

  // 시간대
  document.querySelectorAll("#timeGroup .btn-toggle").forEach(btn => {
    btn.addEventListener("click", () => {
      state.time = btn.getAttribute("data-time");
      const top = getFilteredAndRankedLures()[0];
      if (top) state.selectedLureId = top.id;
      renderUI();
    });
  });

  // 수온 슬라이더
  document.getElementById("tempSlider").addEventListener("input", (e) => {
    state.temp = parseInt(e.target.value, 10);
    const top = getFilteredAndRankedLures()[0];
    if (top) state.selectedLureId = top.id;
    renderUI();
  });

  // 수위 변동 (오름수위 / 안정 / 배수기)
  document.querySelectorAll("#waterTrendGroup .btn-toggle").forEach(btn => {
    btn.addEventListener("click", () => {
      state.waterTrend = btn.getAttribute("data-wtrend");
      const top = getFilteredAndRankedLures()[0];
      if (top) state.selectedLureId = top.id;
      renderUI();
    });
  });

  // 바람
  document.querySelectorAll("#windGroup .btn-toggle").forEach(btn => {
    btn.addEventListener("click", () => {
      state.wind = btn.getAttribute("data-wind");
      const top = getFilteredAndRankedLures()[0];
      if (top) state.selectedLureId = top.id;
      renderUI();
    });
  });

  // 물색
  document.querySelectorAll("#clarityGroup .btn-toggle").forEach(btn => {
    btn.addEventListener("click", () => {
      state.clarity = btn.getAttribute("data-clarity");
      const top = getFilteredAndRankedLures()[0];
      if (top) state.selectedLureId = top.id;
      renderUI();
    });
  });

  // 지형
  document.querySelectorAll("#structGroup .btn-toggle").forEach(btn => {
    btn.addEventListener("click", () => {
      state.struct = btn.getAttribute("data-struct");
      const top = getFilteredAndRankedLures()[0];
      if (top) state.selectedLureId = top.id;
      renderUI();
    });
  });

  // 카테고리 필터
  document.querySelectorAll("#catFilterGroup .btn-toggle").forEach(btn => {
    btn.addEventListener("click", () => {
      state.catFilter = btn.getAttribute("data-cat");
      const top = getFilteredAndRankedLures()[0];
      if (top) state.selectedLureId = top.id;
      renderUI();
    });
  });

  // 상단 탭 & 모바일 하단 네비게이션 전환
  const switchTab = (tabId) => {
    state.activeTab = tabId;
    document.querySelectorAll(".tab-section").forEach(sec => {
      sec.classList.toggle("active", sec.id === tabId);
    });
    document.querySelectorAll(".tab-btn, .m-nav-item").forEach(b => {
      b.classList.toggle("active", b.getAttribute("data-target") === tabId);
    });
    const bannerEl = document.querySelector(".live-weather-banner");
    if (bannerEl) {
      bannerEl.classList.toggle("compact-tab-mode", tabId !== "tab-simulator");
    }
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  document.querySelectorAll(".tab-btn, .m-nav-item").forEach(btn => {
    btn.addEventListener("click", () => switchTab(btn.getAttribute("data-target")));
  });
}

// 초기 실행
window.addEventListener("DOMContentLoaded", () => {
  initStaticGuideTables();
  setupCatchLogForm();
  renderCatchLogs();
  initEvents();
  renderUI();
  requestAnimationFrame(drawScene);

  // 기본 선택 포인트(충남 아산호) 실시간 기상 및 RAWRIS 수위 조회
  loadWeatherForSpot(state.selectedSpotId, true);
});

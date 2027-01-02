(() => {
  "use strict";

  // ───────────────────────── 기본 설정 ─────────────────────────
  const $ = (id) => document.getElementById(id);
  const FLAG = (a2) => `flags/${a2}.png`;
  const TAU = Math.PI * 2;
  const ABORT = new Error("aborted");

  // 행동 룰렛: 전쟁 55 · 동맹 15 · 식민지 풀어주기 10 · 파워 업 10 · 파워 다운 10
  const ACTIONS = [
    { key: "war", label: "전쟁", icon: "⚔️ ", weight: 99, color: "#ff6b4a" },
    { key: "ally", label: "동맹", icon: "🤝 ", weight: 1, color: "#4d96ff" },
    { key: "free", label: "풀어주기", icon: "🕊️ ", weight: 0, color: "#2fbf71" },
    { key: "up", label: "파워+20", icon: "💪 ", weight: 0, color: "#ffb020" },
    { key: "down", label: "파워-20", icon: "🔻 ", weight: 0, color: "#9b6bff" },
  ];
  const POWER_STEP = 0.2; // 파워 업/다운 한 번에 20%p
  const MAX_ALLIANCE_STREAK = 5; // 동맹은 연속 최대 5번
  const DEFAULT_RATE = 50; // 나라별 기본 승률(%)
  const KOREA_RATE = 99; // 대한민국 기본 승률(%)
  const WIN_BONUS = 0.04; // 승리 1번당 승률 +4%p
  const MAX_BONUS = 0.2; // 승리 보너스는 최대 +20%p까지
  const RATES_KEY = "hjworldwar.rates"; // 브라우저에 승률 저장
  const ALLY_KEY = "hjworldwar.startAlliances"; // 브라우저에 시작 동맹 저장
  const CLAIM_KEY = "hjworldwar.claims"; // 브라우저에 미리 차지한 땅 저장
  const NO_ATK_KEY = "hjworldwar.noAllyAttack"; // 동맹국 공격 금지 나라들
  const ERA_KEY = "hjworldwar.koreaEra";
  const NAMES_KEY = "hjworldwar.names"; // 사용자가 바꾼 나라 이름
  const COLORS_KEY = "hjworldwar.colors"; // 사용자가 고른 나라 색 // 브라우저에 대한민국 시대 저장
  const TEAM_KEY = "hjworldwar.teams"; // 브라우저에 팀전 설정 저장
  const MAX_TEAMS = 4;

  const MAX_STRETCH = 3; // 국기를 나라 모양에 맞춰 늘릴 수 있는 최대 배율

  const WHEEL_COLORS = [
    "#ff6b4a", "#ffb547", "#ffd93d", "#6bcB77", "#4d96ff", "#9b72cf",
    "#ff8fab", "#43c6ac", "#f9844a", "#7fb800", "#00a6ed", "#c77dff",
  ];

  const svg = d3.select("#map");
  const mapArea = document.querySelector(".map-area");
  const tooltip = $("tooltip");

  let W = 960;
  let H = 600;
  let path;
  let zoom;
  let currentK = 1;
  let gRoot, gEmpire, gLand, gEyes, gFx, defs;
  let gLabels = null;
  const geomById = new Map(); // 땅 id → 지도 데이터 조각 (국경 합치기용)
  let gOver = null;
  let eraRemnant = null;
  let eraFeature = null; // 지금 쓰는 대한민국 시대 땅 모양 (없으면 지금 모양)
  let featureById = new Map(); // 지도 데이터에 없는 땅 id → 직접 만든 모양

  // 지도 조각 하나하나 (id → 정보)
  const territories = new Map();

  const state = {
    phase: "setup", // setup | game | over
    selected: new Set(), // 참여하는 나라 id
    rates: loadRates(), // 나라 id → 사용자가 정한 승률(%)
    startAlliances: loadStartAlliances(), // 시작할 때 맺어 둘 동맹 [[a, b], ...]
    claims: loadClaims(), // 미리 차지한 땅 [[땅, 주인], ...]
    noAllyAttack: loadNoAtk(), // 동맹국은 공격하지 않는 나라 id들
    ...loadTeams(), // teamMode: 팀전 켜짐, teams: 나라 id → 팀 번호(1~4)
    nations: new Map(), // id → { id, a2, name, wins, alive }
    owner: new Map(), // 땅 id → 주인 나라 id
    split: new Map(), // 남북한이 반씩 나눠 가진 땅 id → { N: 왼쪽(북한 쪽) 주인, S: 오른쪽(대한민국 쪽) 주인 } (owner는 S)
    alliances: [], // [[a, b], ...]
    allianceStreak: 0, // 동맹이 연속으로 나온 횟수
    finalShown: false, // 결승전 안내를 이미 보여줬는지
    turn: 0,
    speed: 1,
    paused: false,
    runId: 0,
    resumers: [],
  };

  // ───────────────────────── 나라별 승률 ─────────────────────────
  function loadRates() {
    try {
      const saved = JSON.parse(localStorage.getItem(RATES_KEY) || "{}");
      return new Map(Object.entries(saved).filter(([, v]) => Number.isFinite(v)));
    } catch {
      return new Map();
    }
  }

  function saveRates() {
    try {
      localStorage.setItem(RATES_KEY, JSON.stringify(Object.fromEntries(state.rates)));
    } catch {
      /* 저장이 안 돼도 게임은 계속 */
    }
  }

  // ───────────────────────── 팀전 ─────────────────────────
  function loadTeams() {
    try {
      const saved = JSON.parse(localStorage.getItem(TEAM_KEY) || "{}");
      return { teamMode: Boolean(saved.on), teams: new Map(Object.entries(saved.teams || {})) };
    } catch {
      return { teamMode: false, teams: new Map() };
    }
  }

  function saveTeams() {
    try {
      localStorage.setItem(TEAM_KEY, JSON.stringify({ on: state.teamMode, teams: Object.fromEntries(state.teams) }));
    } catch {
      /* 저장이 안 돼도 게임은 계속 */
    }
  }

  // 게임 중에는 시작할 때 정한 팀을 써요 (0 = 팀 없음)
  function teamOf(id) {
    if (state.phase !== "setup") return state.nations.get(id)?.team || 0;
    return state.teamMode ? state.teams.get(id) || 0 : 0;
  }

  // 같은 팀이거나 남북한이면 서로 싸우지 않아요
  function friendly(a, b) {
    if (isFixedPair([a, b])) return true;
    const ta = teamOf(a);
    return ta !== 0 && ta === teamOf(b);
  }

  function allFriendly(list) {
    return list.every((x, i) => list.every((y, j) => i === j || friendly(x.id, y.id)));
  }

  // 편 수 (팀은 한 편, 팀 없는 나라는 각자 한 편)
  function sideCount(ids) {
    const sides = new Set(ids.map((id) => (teamOf(id) ? `t${teamOf(id)}` : id)));
    return sides.size;
  }

  const teamBadge = (t) => (t ? `<span class="team-badge t${t}">${t}팀</span>` : "");

  function autoTeams() {
    const k = Number($("team-count").value) || 2;
    const ids = [...state.selected].sort(() => Math.random() - 0.5);
    ids.forEach((id, i) => state.teams.set(id, (i % k) + 1));
    saveTeams();
    refreshSetup();
  }

  // ───────────────────────── 시작 동맹 ─────────────────────────
  function loadStartAlliances() {
    try {
      const saved = JSON.parse(localStorage.getItem(ALLY_KEY) || "[]");
      return Array.isArray(saved) ? saved.filter((p) => Array.isArray(p) && p.length === 2) : [];
    } catch {
      return [];
    }
  }

  function saveStartAlliances() {
    try {
      localStorage.setItem(ALLY_KEY, JSON.stringify(state.startAlliances));
    } catch {
      /* 저장이 안 돼도 게임은 계속 */
    }
  }

  const samePair = ([a, b], [x, y]) => (a === x && b === y) || (a === y && b === x);

  // 언제나 동맹인 나라들 (둘 다 참가하면 자동으로 동맹, 뺄 수 없어요)
  const FIXED_ALLIANCES = [[KOREA_ID, NORTH_KOREA_ID]];
  const MERGED_KOREA_NAME = "대조선공화국"; // 남북한 합체 이름
  const isFixedPair = (p) => FIXED_ALLIANCES.some((f) => samePair(f, p));

  // 고른 나라들 사이의 시작 동맹만 쓰여요 (고정 동맹이 맨 앞)
  function activeStartAlliances() {
    const both = ([a, b]) => state.selected.has(a) && state.selected.has(b);
    return [
      ...FIXED_ALLIANCES.filter(both),
      // 실제 군사력 모드에서는 남북한 말고는 동맹이 없어요
      ...(realPower ? [] : state.startAlliances.filter((p) => both(p) && !isFixedPair(p))),
    ];
  }

  function renderStartAlliances() {
    const box = $("start-allies");
    box.querySelector(".ally-pick").hidden = realPower;
    const ids = [...state.selected]
      .map((id) => territories.get(id))
      .sort((a, b) => a.name.localeCompare(b.name, "ko"));
    box.hidden = ids.length < 2;
    if (ids.length < 2) return;
    const opts = ids.map((t) => `<option value="${t.id}">${t.name}</option>`).join("");
    for (const sel of [$("ally-a"), $("ally-b")]) {
      const keep = sel.value;
      sel.innerHTML = `<option value="">나라 고르기</option>${opts}`;
      if (state.selected.has(keep)) sel.value = keep;
    }
    const list = activeStartAlliances();
    $("ally-list").innerHTML = list.length
      ? list
          .map(([a, b], i) => {
            const ta = territories.get(a);
            const tb = territories.get(b);
            return (
              `<li><img class="flag-sm" src="${FLAG(ta.a2)}" alt=""><b>${ta.name}</b> 🤝 ` +
              `<img class="flag-sm" src="${FLAG(tb.a2)}" alt=""><b>${tb.name}</b>` +
              (isFixedPair([a, b])
                ? `<span class="ally-lock">🔒 언제나 동맹</span></li>`
                : `<button class="btn small ghost ally-del" data-i="${i}" aria-label="동맹 빼기">✕</button></li>`)
            );
          })
          .join("")
      : `<li class="muted">아직 없어요. 시작할 때는 동맹 없이 시작해요.</li>`;
  }

  function addStartAlliance() {
    const a = $("ally-a").value;
    const b = $("ally-b").value;
    const note = $("ally-note");
    note.textContent = "";
    if (!a || !b) return (note.textContent = "두 나라를 골라요");
    if (a === b) return (note.textContent = "서로 다른 나라를 골라요");
    if (isFixedPair([a, b]) || state.startAlliances.some((p) => samePair(p, [a, b])))
      return (note.textContent = "이미 동맹이에요");
    state.startAlliances.push([a, b]);
    saveStartAlliances();
    $("ally-b").value = "";
    renderStartAlliances();
  }

  function removeStartAlliance(i) {
    const pair = activeStartAlliances()[i];
    if (!pair || isFixedPair(pair)) return;
    state.startAlliances = state.startAlliances.filter((p) => !samePair(p, pair));
    saveStartAlliances();
    renderStartAlliances();
  }

  // ───────────────────────── 동맹국 공격 가능/금지 ─────────────────────────
  function loadNoAtk() {
    try {
      const saved = JSON.parse(localStorage.getItem(NO_ATK_KEY) || "[]");
      return new Set(Array.isArray(saved) ? saved : []);
    } catch {
      return new Set();
    }
  }

  function toggleNoAtk(id) {
    state.noAllyAttack.has(id) ? state.noAllyAttack.delete(id) : state.noAllyAttack.add(id);
    try {
      localStorage.setItem(NO_ATK_KEY, JSON.stringify([...state.noAllyAttack]));
    } catch {
      /* 저장이 안 돼도 게임은 계속 */
    }
  }

  // actor가 공격할 수 있는 나라들 (같은 팀·남북한은 언제나 안 되고, 동맹 공격 금지 나라는 동맹국도 안 돼요)
  function warTargets(actor) {
    return aliveNations().filter(
      (n) => n.id !== actor.id && !friendly(actor.id, n.id) && !(state.noAllyAttack.has(actor.id) && isAllied(actor.id, n.id))
    );
  }

  // ───────────────────────── 나라 색 바꾸기 ─────────────────────────
  // 색을 고른 나라는 국기 대신 그 색으로 땅을 칠해요 (정복한 땅도 같은 색)
  const customColors = (() => {
    try {
      const saved = JSON.parse(localStorage.getItem(COLORS_KEY) || "{}");
      return saved && typeof saved === "object" ? saved : {};
    } catch {
      return {};
    }
  })();

  function setCountryColor(id, color) {
    if (color && /^#[0-9a-f]{6}$/i.test(color)) customColors[id] = color;
    else delete customColors[id];
    try {
      localStorage.setItem(COLORS_KEY, JSON.stringify(customColors));
    } catch {
      /* 저장이 안 돼도 게임은 계속 */
    }
    paintEmpires();
  }

  // ───────────────────────── 나라 이름 바꾸기 ─────────────────────────
  const customNames = (() => {
    try {
      const saved = JSON.parse(localStorage.getItem(NAMES_KEY) || "{}");
      return saved && typeof saved === "object" ? saved : {};
    } catch {
      return {};
    }
  })();

  function applyCustomNames() {
    for (const [id, name] of Object.entries(customNames)) {
      const t = territories.get(id);
      if (t && name) t.name = name;
    }
  }

  // 빈 칸이면 원래 이름으로 돌아가요. 특수문자 <>&"' 는 빼고 최대 12글자
  function renameCountry(id, raw) {
    const t = territories.get(id);
    if (!t) return;
    const name = String(raw || "").replace(/[<>&"'`]/g, "").trim().slice(0, 12);
    if (name && name !== t.baseName) customNames[id] = name;
    else delete customNames[id];
    t.name = customNames[id] || t.baseName;
    try {
      localStorage.setItem(NAMES_KEY, JSON.stringify(customNames));
    } catch {
      /* 저장이 안 돼도 게임은 계속 */
    }
    fillSearchList();
    refreshSetup();
  }

  function resetAllNames() {
    for (const id of Object.keys(customNames)) {
      delete customNames[id];
      const t = territories.get(id);
      if (t) t.name = t.baseName;
    }
    try {
      localStorage.removeItem(NAMES_KEY);
    } catch {
      /* 무시 */
    }
    fillSearchList();
    refreshSetup();
  }

  function startRename(span) {
    const id = span.dataset.rename;
    const t = territories.get(id);
    const input = document.createElement("input");
    input.className = "rename-input";
    input.value = t.name;
    input.maxLength = 12;
    input.placeholder = t.baseName;
    span.replaceWith(input);
    input.focus();
    input.select();
    let done = false;
    const finish = (save) => {
      if (done) return;
      done = true;
      save ? renameCountry(id, input.value) : refreshSetup();
    };
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") finish(true);
      if (e.key === "Escape") finish(false);
    });
    input.addEventListener("blur", () => finish(true));
  }

  // ───────────────────────── 대한민국 시대 ─────────────────────────
  function loadEra() {
    try {
      return localStorage.getItem(ERA_KEY) || "now";
    } catch {
      return "now";
    }
  }

  // 대한민국 땅의 이름과 깃발을 고른 시대로 바꿔요
  function applyKoreaEra(key) {
    const era = KOREA_ERAS.find((e) => e.key === key) || KOREA_ERAS[0];
    const t = territories.get(KOREA_ID);
    if (!t) return;
    t.baseName = era.name;
    t.name = customNames[KOREA_ID] || era.name;
    t.a2 = era.a2;
    updateEraShape();
    $("korea-era").value = era.key;
    $("era-note").textContent = era.key === "now" ? "" : `${era.name} (${era.years}) 깃발로 싸워요`;
    try {
      localStorage.setItem(ERA_KEY, era.key);
    } catch {
      /* 저장이 안 돼도 게임은 계속 */
    }
  }

  function renderEraBox() {
    $("era-box").hidden = !state.selected.has(KOREA_ID);
  }

  // ───────────────────────── 미리 차지한 땅 ─────────────────────────
  function loadClaims() {
    try {
      const saved = JSON.parse(localStorage.getItem(CLAIM_KEY) || "[]");
      return Array.isArray(saved) ? saved.filter((c) => Array.isArray(c) && c.length >= 2) : [];
    } catch {
      return [];
    }
  }

  function saveClaims() {
    try {
      localStorage.setItem(CLAIM_KEY, JSON.stringify(state.claims));
    } catch {
      /* 저장이 안 돼도 게임은 계속 */
    }
  }

  // 주인이 참가하고, 땅은 참가하지 않을 때만 쓰여요
  function activeClaims() {
    return state.claims.filter(([land, owner]) => state.selected.has(owner) && !state.selected.has(land) && territories.has(land));
  }

  function renderClaims() {
    const box = $("claims-box");
    box.hidden = state.selected.size < 1;
    if (box.hidden) return;
    const byName = (a, b) => a.name.localeCompare(b.name, "ko");
    const owners = [...state.selected].map((id) => territories.get(id)).sort(byName);
    const lands = [...territories.values()].filter((t) => COUNTRIES[t.id]).sort(byName);
    const fill = (sel, list, label) => {
      const keep = sel.value;
      sel.innerHTML = `<option value="">${label}</option>` +
        list.map((t) => `<option value="${t.id}">${t.name}${state.selected.has(t.id) ? " (참가 중)" : ""}</option>`).join("");
      if (list.some((t) => t.id === keep)) sel.value = keep;
    };
    fill($("claim-owner"), owners, "주인 나라");
    fill($("claim-land"), lands, "차지할 땅");
    // 대륙 전체도 고를 수 있어요
    const keepLand = $("claim-land").value;
    const contOpts = Object.entries(CONTINENTS)
      .map(([k, name]) => `<option value="cont:${k}">🌍 ${name} 전체</option>`).join("");
    const regOpts = Object.keys(REGIONS).map((name) => `<option value="reg:${name}">📍 ${name} 전체</option>`).join("") +
      Object.keys(SEAS).map((name) => `<option value="reg:${name}">${name}에 닿은 나라 전체</option>`).join("") +
      Object.keys(EMPIRES).map((name) => `<option value="reg:${name}">${name}에 들어 있던 나라 전체</option>`).join("");
    $("claim-land").querySelector("option").insertAdjacentHTML("afterend",
      `<optgroup label="대륙 전체">${contOpts}</optgroup><optgroup label="지역 전체">${regOpts}</optgroup>`);
    if (/^(cont|reg):/.test(keepLand)) $("claim-land").value = keepLand;
    $("claim-owner").querySelectorAll("option").forEach((o) => (o.textContent = o.textContent.replace(" (참가 중)", "")));
    const list = activeClaims();
    $("claim-list").innerHTML = list.length
      ? list
          .map(([land, owner]) => {
            const tl = territories.get(land);
            const to = territories.get(owner);
            return (
              `<li><img class="flag-sm" src="${FLAG(to.a2)}" alt=""><b>${to.name}</b> 🏳️ ` +
              `<img class="flag-sm" src="${FLAG(tl.a2)}" alt="">${tl.name}` +
              `<button class="btn small ghost claim-del" data-land="${land}" aria-label="풀어 주기">🔓 풀기</button></li>`
            );
          })
          .join("")
      : `<li class="muted">아직 없어요. 모두 자기 땅만 가지고 시작해요.</li>`;
    if (list.length > 3) $("claim-list").insertAdjacentHTML("afterbegin", `<li><button class="btn small ghost claim-del-all">🔓 모두 풀기 (${list.length}개)</button></li>`);
  }

  function addClaim() {
    const owner = $("claim-owner").value;
    const land = $("claim-land").value;
    const note = $("claim-note");
    note.textContent = "";
    if (!owner || !land) return (note.textContent = "주인 나라와 땅을 골라요");
    if (land.startsWith("cont:")) return addContinentClaim(owner, land.slice(5));
    if (land.startsWith("reg:")) return addContinentClaim(owner, null, land.slice(4));
    if (owner === land) return (note.textContent = "자기 자신은 차지할 수 없어요");
    // 참가 중인 나라를 차지하면 그 나라는 참가하지 않고 땅으로 시작해요
    const wasPlaying = state.selected.has(land);
    if (wasPlaying) {
      state.selected.delete(land);
      note.textContent = `${territories.get(land).name}은(는) 참가하지 않고 ${territories.get(owner).name} 땅으로 시작해요`;
    }
    state.claims = state.claims.filter(([l, o]) => l !== land && o !== land);
    state.claims.push(wasPlaying ? [land, owner, 1] : [land, owner]);
    saveClaims();
    $("claim-land").value = "";
    refreshSetup();
  }

  // 풀어 주면 원래 참가하던 나라는 다시 자기 나라로 참가해요
  // 🌍 대륙 전체: 그 대륙의 모든 나라를 주인 나라 땅으로 (참가하던 나라는 빠져요)
  function addContinentClaim(owner, cont, region) {
    const inArea = (t) => (region ? (REGIONS[region] || SEAS[region] || EMPIRES[region]).includes(t.id) : t.cont === cont);
    const lands = [...territories.values()].filter((t) => COUNTRIES[t.id] && inArea(t) && t.id !== owner);
    let dropped = 0;
    for (const t of lands) {
      const wasPlaying = state.selected.has(t.id);
      if (wasPlaying) {
        state.selected.delete(t.id);
        dropped++;
      }
      state.claims = state.claims.filter(([l, o]) => l !== t.id && o !== t.id);
      state.claims.push(wasPlaying ? [t.id, owner, 1] : [t.id, owner]);
    }
    saveClaims();
    $("claim-land").value = "";
    $("claim-note").textContent =
      `${territories.get(owner).name}이(가) ${region || CONTINENTS[cont]} ${lands.length}개 나라 땅을 가지고 시작해요` +
      (dropped ? ` (참가하던 ${dropped}개 나라는 빠져요)` : "");
    refreshSetup();
  }

  function removeAllClaims() {
    const active = activeClaims();
    for (const [l, , was] of active) if (was) state.selected.add(l);
    state.claims = state.claims.filter((c) => !active.includes(c));
    saveClaims();
    $("claim-note").textContent = "모두 풀어 줬어요";
    refreshSetup();
  }

  function removeClaim(land) {
    const c = state.claims.find(([l]) => l === land);
    if (c && c[2]) state.selected.add(land);
    $("claim-note").textContent = c ? `${territories.get(land).name}을(를) 풀어 줬어요` : "";
    state.claims = state.claims.filter(([l]) => l !== land);
    saveClaims();
    refreshSetup();
  }

  const ANTARCTICA_ID = "010";
  function defaultRate(id) {
    if (id === ANTARCTICA_ID) return 1; // 남극은 1%
    return id === KOREA_ID ? KOREA_RATE : DEFAULT_RATE;
  }

  // ⚔️ 실제 군사력 모드: 군사력 1위 95% → 145위 10%, 순위에 없는 나라 5%
  const MIL_KEY = "hjworldwar.realPower";
  let realPower = (() => {
    try {
      return localStorage.getItem(MIL_KEY) === "1";
    } catch {
      return false;
    }
  })();
  function militaryRate(id) {
    const t = territories.get(id);
    const rank = t && MILITARY_RANK[(COUNTRIES[id] || [])[0]];
    return rank ? Math.round(95 - ((rank - 1) * 85) / 144) : id === "010" ? 1 : 5;
  }
  function militaryRankText(id) {
    const rank = MILITARY_RANK[(COUNTRIES[id] || [])[0]];
    return rank ? `군사력 ${rank}위` : "순위 없음";
  }

  function rateOf(id) {
    if (realPower) return militaryRate(id);
    return state.rates.has(id) ? state.rates.get(id) : defaultRate(id);
  }

  function setRate(id, value) {
    const v = Math.round(Math.min(100, Math.max(0, Number(value))));
    if (!Number.isFinite(v) || v === defaultRate(id)) state.rates.delete(id);
    else state.rates.set(id, v);
    saveRates();
    return rateOf(id);
  }

  // ───────────────────────── 지도 만들기 ─────────────────────────
  function buildMap() {
    const features = topojson.feature(WORLD, WORLD.objects.countries).features;
    // 제주도·울릉도·독도를 대한민국 모양에 붙여요
    const krFeature = features.find((f) => f.id === KOREA_ID);
    if (krFeature) {
      const g = krFeature.geometry;
      const polys = g.type === "MultiPolygon" ? g.coordinates : [g.coordinates];
      krFeature.geometry = { type: "MultiPolygon", coordinates: [...polys, ...islandPolys()] };
    }

    const rect = mapArea.getBoundingClientRect();
    W = Math.max(320, Math.round(rect.width));
    H = Math.max(240, Math.round(rect.height));
    svg.attr("viewBox", `0 0 ${W} ${H}`);

    // 날짜변경선을 동경 169도 서쪽으로 옮겨서 러시아 동쪽 끝(추코트카)이 왼쪽으로 튀어나오지 않게 해요
    const projection = d3
      .geoMercator()
      .rotate([-11, 0])
      // 남극은 너무 커서, 남위 70도까지만 화면에 맞추고 나머지는 아래로 잘려요
      .fitExtent([[10, 10], [W - 10, H - 10]], {
        type: "FeatureCollection",
        features: [
          ...features.filter((f) => f.id !== "010"),
          { type: "Feature", geometry: { type: "LineString", coordinates: [[-100, -70], [0, -70], [100, -70]] } },
        ],
      });
    path = d3.geoPath(projection);

    defs = svg.append("defs");
    gRoot = svg.append("g");
    gEmpire = gRoot.append("g").attr("class", "empires");
    gLand = gRoot.append("g");
    gOver = gRoot.append("g").attr("class", "era-over"); // 시대 땅은 다른 나라 위에 그려요
    gEyes = gRoot.append("g");
    gLabels = gRoot.append("g").attr("class", "real-labels");
    gFx = gRoot.append("g");

    for (const geo of WORLD.objects.countries.geometries) if (geo.id) geomById.set(geo.id, geo);
    const extraFeatures = new Map(); // 지도 데이터에 없는 땅
    for (const f of features) if (!geomById.has(f.id)) extraFeatures.set(f.id, f);
    featureById = extraFeatures;

    for (const f of features) {
      const info = f.id && COUNTRIES[f.id];
      const main = largestPart(f);
      const b = clampBounds(path.bounds(main));
      let anchor = path.centroid(main);
      // 화면 밖(남극 깊은 곳)에 눈이 가지 않게 보이는 부분 가운데로
      if (!(anchor[1] < H - 4)) anchor = [(b[0][0] + b[1][0]) / 2, (b[0][1] + b[1][1]) / 2];
      const t = {
        id: f.id || `x-${f.properties.name}`,
        feature: f,
        playable: Boolean(info),
        a2: info ? info[0] : null,
        name: info ? info[1] : POLAR[f.id] || f.properties.name,
        baseName: info ? info[1] : POLAR[f.id] || f.properties.name, // 원래 이름 (시대를 고르면 시대 이름)
        polar: Boolean(POLAR[f.id]),
        cont: info ? info[2] : null,
        bounds: b,
        anchor,
        size: Math.sqrt(Math.abs(path.area(main))),
        km2: d3.geoArea(f) * 6371 * 6371, // 실제 넓이 (포디움 미니게임)
      };
      territories.set(t.id, t);

      t.el = gLand
        .append("path")
        .attr("class", `land idle${POLAR[f.id] ? " polar" : ""}`)
        .attr("data-id", t.id)
        .attr("d", path(f))
        .classed("pickable", t.playable)
        .on("click", (e) => onLandClick(t, e))
        .on("contextmenu", (e) => {
          if (!champMapMode) return;
          e.preventDefault();
          bumpChamp(t, -1, e);
        })
        .on("mousemove", (e) => showTooltip(e, t))
        .on("mouseleave", hideTooltip);

      if (t.playable) t.eyes = makeEyes(t);
      // 남극은 눈이 언제나 떠 있어요
      if (t.polar) {
        if (!t.eyes) t.eyes = makeEyes(t);
        t.eyes.g.classed("gone", false);
      }
    }

    // 시대 땅을 고르면, 지금 한국 땅 중 시대 땅이 아닌 곳은 빈 땅(연두색)으로 보여요
    const kr = territories.get(KOREA_ID);
    eraRemnant = gLand.insert("path", ":first-child").attr("class", "land idle")
      .attr("d", kr ? kr.el.attr("d") : null).attr("display", "none").style("pointer-events", "none");
    defs.append("clipPath").attr("id", "era-clip").append("path")
      .attr("d", path(topojson.merge(WORLD, ERA_CLIP_IDS.map((id) => geomById.get(id)).filter(Boolean))) +
        path({ type: "MultiPolygon", coordinates: islandPolys() }));

    zoom = d3
      .zoom()
      .scaleExtent([1, 40])
      .translateExtent([[0, 0], [W, H]])
      .on("zoom", (e) => {
        gRoot.attr("transform", e.transform);
        currentK = e.transform.k;
        updateArrowTransform();
        gRoot.selectAll(".found-pin").attr("transform", (d) => `translate(${d[0]},${d[1]}) scale(${1.6 / currentK})`);
      });
    svg.call(zoom).on("dblclick.zoom", null);

    $("loading").hidden = true;
  }

  const ERA_ISLANDS = ["silla", "goryeo", "joseon", "daehanjeguk"];

  // 섬 타원 모양 (d3가 안쪽으로 보게 시계 방향으로)
  function islandPolys() {
    return KOREA_ISLANDS.map(({ c, r }) => {
      const ring = [];
      for (let i = 0; i <= 24; i++) {
        const a = (-i / 24) * 2 * Math.PI;
        ring.push([c[0] + r[0] * Math.cos(a), c[1] + r[1] * Math.sin(a)]);
      }
      const f = { type: "Polygon", coordinates: [ring] };
      if (d3.geoArea(f) > 2 * Math.PI) ring.reverse();
      return [ring];
    });
  }

  // 화면 위아래 밖으로 나간 부분은 빼고 생각해요 (국기 위치·확대용)
  function clampBounds([[x0, y0], [x1, y1]]) {
    return [[x0, Math.max(0, y0)], [x1, Math.min(H, y1)]];
  }

  function largestPart(f) {
    if (f.geometry.type !== "MultiPolygon") return f;
    let best = null;
    let bestArea = -1;
    for (const coords of f.geometry.coordinates) {
      const part = { type: "Feature", geometry: { type: "Polygon", coordinates: coords } };
      const a = Math.abs(path.area(part));
      if (a > bestArea) {
        bestArea = a;
        best = part;
      }
    }
    return best;
  }

  // 나라 모양에 국기 그리기.
  // 국기를 나라 모양 비율에 맞춰 최대 MAX_STRETCH배까지 늘리고, 그래도 남는 부분만 잘라요.
  // (그냥 꽉 채우면 러시아처럼 길쭉한 나라는 국기 위아래가 잘려서 가운데 줄만 보여요)
  function setFlag(img, bounds, a2) {
    const [[x0, y0], [x1, y1]] = bounds;
    const w = Math.max(1, x1 - x0);
    const h = Math.max(1, y1 - y0);
    const fa = FLAG_ASPECT[a2] || 1.5;
    const ia = Math.min(fa * MAX_STRETCH, Math.max(fa / MAX_STRETCH, w / h));
    let iw = w;
    let ih = w / ia;
    if (ih < h) {
      ih = h;
      iw = h * ia;
    }
    img
      .attr("x", (w - iw) / 2)
      .attr("y", (h - ih) / 2)
      .attr("width", iw)
      .attr("height", ih)
      .attr("href", FLAG(a2));
  }

  // 귀여운 눈 (참여하는 나라에만 보여요)
  function makeEyes(t) {
    const r = Math.min(9, Math.max(1.3, t.size * 0.09));
    const g = gEyes
      .append("g")
      .attr("class", "eyes gone")
      .attr("transform", `translate(${t.anchor[0]},${t.anchor[1]})`);
    // 눈 깜빡이기: 나라마다 빠르기와 시작 시점이 달라요
    const lids = g
      .append("g")
      .attr("class", "blink")
      .style("animation-duration", `${(2.5 + Math.random() * 5).toFixed(2)}s`)
      .style("animation-delay", `${(-Math.random() * 7).toFixed(2)}s`);
    const pupils = [];
    for (const side of [-1, 1]) {
      const cx = side * r * 1.15;
      lids.append("circle").attr("class", "white").attr("cx", cx).attr("cy", 0).attr("r", r);
      pupils.push(
        lids.append("circle").attr("class", "pupil").attr("cx", cx).attr("cy", 0).attr("r", r * 0.5).datum(cx)
      );
    }
    // 화난 눈썹: 가운데 쪽으로 내려가요
    for (const side of [-1, 1]) {
      const cx = side * r * 1.15;
      g.append("path").attr("class", "brow")
        .attr("d", `M${cx + side * r * 1.1},${-r * 1.3} L${cx - side * r * 0.8},${-r * 0.35}`)
        .attr("stroke-width", r * 0.5);
    }
    return { g, pupils, r };
  }

  // 😠 싸울 때만 화난 눈썹 (평소에는 보통 눈)
  function setAngry(ids, on) {
    for (const id of ids) {
      const t = territories.get(id);
      if (t && t.eyes) t.eyes.g.classed("angry", on);
    }
  }
  function calmAll() {
    gEyes.selectAll(".eyes.angry").classed("angry", false);
  }

  function lookAt(tid, point) {
    const t = territories.get(tid);
    if (!t || !t.eyes) return;
    const { pupils, r } = t.eyes;
    let dx = 0;
    let dy = 0;
    if (point) {
      const from = t.eyeAt || t.anchor;
      const a = Math.atan2(point[1] - from[1], point[0] - from[0]);
      dx = Math.cos(a) * r * 0.4;
      dy = Math.sin(a) * r * 0.4;
    }
    for (const p of pupils) p.attr("cx", p.datum() + dx).attr("cy", dy);
  }

  // ───────────────────────── 지도 칠하기 ─────────────────────────
  function paint(t) {
    if (!t.playable) return;
    const ownerId = state.owner.get(t.id);
    const playing = Boolean(ownerId);
    t.el.classed("idle", !playing).classed("playing", playing);
    // 눈은 살아 있는 나라의 원래 땅에만
    const nation = state.nations.get(t.id);
    const showEyes = state.phase === "setup" ? state.selected.has(t.id) : Boolean(nation && nation.alive);
    t.eyes.g.classed("gone", !showEyes);
  }

  function paintAll() {
    for (const t of territories.values()) paint(t);
    paintEmpires();
    drawRealLabels();
  }

  // 한 나라가 가진 땅을 하나로 합쳐 그려요: 맞닿은 땅 사이 국경선은 사라지고,
  // 떨어져 있는 덩어리마다 국기를 그 덩어리 가운데에 그려요
  const empireCache = new Map(); // 땅 목록 → [{ d, bounds }, ...]
  function empireParts(tids) {
    const key = [...tids].sort().join(",");
    let parts = empireCache.get(key);
    if (!parts) {
      const useEra = eraFeature && tids.includes(KOREA_ID);
      const geoms = tids.filter((id) => !(useEra && id === KOREA_ID)).map((id) => geomById.get(id)).filter(Boolean);
      const merged = topojson.merge(WORLD, geoms);
      const polys = merged.type === "MultiPolygon" ? merged.coordinates : merged.coordinates.length ? [merged.coordinates] : [];
      for (const id of tids) if (featureById.has(id)) polys.push(featureById.get(id).geometry.coordinates);
      parts = polys.map((coords) => {
        const f = { type: "Feature", geometry: { type: "Polygon", coordinates: coords } };
        return { d: path(f), bounds: clampBounds(path.bounds(f)), c: path.centroid(f), area: Math.abs(path.area(f)) };
      });
      if (tids.includes(KOREA_ID) && !useEra) {
        for (const coords of islandPolys()) {
          const f = { type: "Feature", geometry: { type: "Polygon", coordinates: coords } };
          parts.push({ d: path(f), bounds: clampBounds(path.bounds(f)) });
        }
      }
      if (useEra) parts.push({ d: path(eraFeature), bounds: clampBounds(path.bounds(eraFeature)), over: true });
      if (empireCache.size > 500) empireCache.clear();
      empireCache.set(key, parts);
    }
    return parts;
  }

  // 정복해서 땅이 커지면 눈이 커진 땅 가운데로 옮겨 가고 땅 크기만큼 커져요
  const bigPart = new Map();
  function placeEyes(groups) {
    const pt = new DOMPoint();
    for (const t of territories.values()) {
      if (!t.eyes || t.polar) continue;
      const lands = groups.get(t.id);
      const big = bigPart.get(t.id);
      let at = t.anchor;
      let k = 1;
      if (lands && lands.length > 1 && big) {
        const [x, y] = big.d.c;
        pt.x = x;
        pt.y = y;
        let inside = false;
        try {
          inside = big.el.isPointInFill(pt);
        } catch {
          inside = false;
        }
        if (inside && y < H - 4) at = [x, y];
        const want = Math.min(26, Math.max(1.3, Math.sqrt(big.d.area) * 0.09));
        k = Math.max(1, want / t.eyes.r);
      }
      t.eyeAt = at;
      const tf = `translate(${at[0]},${at[1]}) scale(${k})`;
      if (t.eyes.tf !== tf) {
        t.eyes.tf = tf;
        t.eyes.g.transition().duration(700).attr("transform", tf);
      }
    }
  }

  function paintEmpires() {
    bigPart.clear();
    const groups = new Map();
    for (const [tid, owner] of state.owner) {
      if (state.split.has(tid)) continue; // 반반 땅은 따로 그려요
      if (!groups.has(owner)) groups.set(owner, []);
      groups.get(owner).push(tid);
    }
    const a2Of = (owner) => state.nations.get(owner)?.a2 || territories.get(owner).a2;
    const data = [];
    for (const [owner, tids] of groups) {
      empireParts(tids).forEach((part, i) => data.push({ key: `${owner}-${i}`, owner, a2: a2Of(owner), ...part }));
    }
    // 반반 땅: 같은 모양을 왼쪽/오른쪽 반쪽만 보이게 잘라서 각자 국기로
    for (const [tid, sides] of state.split) {
      const t = territories.get(tid);
      const [[x0, y0], [x1, y1]] = clampBounds(path.bounds(t.feature));
      const mid = (x0 + x1) / 2;
      for (const side of ["N", "S"]) {
        // N = 왼쪽 반(북한), S = 오른쪽 반(대한민국)
        const owner = sides[side];
        const bounds = side === "N" ? [[x0, y0], [mid, y1]] : [[mid, y0], [x1, y1]];
        const clipId = `half-${tid}-${side}`;
        if (defs.select(`#${clipId}`).empty()) {
          defs.append("clipPath").attr("id", clipId).append("rect")
            .attr("x", bounds[0][0] - (side === "N" ? 1 : 0)).attr("y", y0 - 1)
            .attr("width", bounds[1][0] - bounds[0][0] + 1).attr("height", y1 - y0 + 2);
        }
        data.push({ key: `h-${tid}-${side}-${owner}`, owner, a2: a2Of(owner), d: path(t.feature), bounds, half: clipId });
      }
    }
    const sel = gRoot.selectAll("path.empire").data(data, (d) => d.key);
    sel.exit().each((d) => defs.select(`#emp-${d.key}`).remove()).remove();
    // 새 덩어리는 아래 층에 만들고, 시대 땅은 아래에서 위 층으로 옮겨요
    sel.enter().each((d) => {
      defs.append("pattern").attr("id", `emp-${d.key}`).attr("patternUnits", "userSpaceOnUse")
        .append("image").attr("preserveAspectRatio", "none");
      gEmpire.append("path").attr("class", "empire").datum(d);
    });
    gRoot.selectAll("path.empire")
      .attr("d", (d) => d.d)
      .attr("fill", (d) => customColors[d.owner] || (realWar && d.owner !== KOREA_ID ? realColor(d.owner) : `url(#emp-${d.key})`))
      .classed("focus", (d) => focusSet.has(d.owner))
      .each((d) => {
        const [[x0, y0], [x1, y1]] = d.bounds;
        const pat = defs.select(`#emp-${d.key}`)
          .attr("x", x0).attr("y", y0)
          .attr("width", Math.max(1, x1 - x0)).attr("height", Math.max(1, y1 - y0));
        setFlag(pat.select("image"), d.bounds, d.a2);
      })
      .attr("clip-path", (d) => (d.over ? "url(#era-clip)" : d.half ? `url(#${d.half})` : null))
      .each(function (d) {
        // 나라마다 가장 큰 덩어리를 기억해요 (눈 위치·크기용)
        if (!d.area || !d.c) return;
        const cur = bigPart.get(d.owner);
        if (!cur || d.area > cur.d.area) bigPart.set(d.owner, { d, el: this });
      })
      .each(function (d) {
        (d.over ? gOver : gEmpire).node().appendChild(this);
      });
    placeEyes(groups);
  }

  // 시대 땅 모양: 고른 시대가 있고 대한민국이 참가할 때만 바꿔요
  function updateEraShape() {
    const t = territories.get(KOREA_ID);
    if (!t) return;
    const era = KOREA_ERAS.find((e) => e.a2 === t.a2);
    const ring = era && ERA_SHAPES[era.key];
    const want = ring && state.selected.has(KOREA_ID) ? era.key : null;
    if ((eraFeature && eraFeature.era) === want) return;
    if (!t.orig) t.orig = { d: t.el.attr("d"), anchor: t.anchor, bounds: t.bounds, size: t.size };
    empireCache.clear();
    if (want) {
      const main = [[...ring, ring[0]]];
      // d3는 시계 방향 고리만 안쪽으로 봐요: 반대면 뒤집어요
      if (d3.geoArea({ type: "Polygon", coordinates: main }) > 2 * Math.PI) main[0].reverse();
      // 울릉도·독도·제주도까지 다스린 시대는 섬도 같이
      const polys = ERA_ISLANDS.includes(want) ? [main, ...islandPolys()] : [main];
      const f = { type: "Feature", era: want, geometry: { type: "MultiPolygon", coordinates: polys } };
      eraFeature = f;
      t.el.attr("d", path(f)).attr("clip-path", "url(#era-clip)").raise();
      t.anchor = path.centroid(f);
      t.bounds = clampBounds(path.bounds(f));
      t.size = Math.sqrt(Math.abs(path.area(f)));
      eraRemnant.attr("display", null);
    } else {
      eraFeature = null;
      Object.assign(t, { anchor: t.orig.anchor, bounds: t.orig.bounds, size: t.orig.size });
      t.el.attr("d", t.orig.d).attr("clip-path", null);
      eraRemnant.attr("display", "none");
    }
    t.eyes.g.remove();
    t.eyes = makeEyes(t);
    paint(t);
  }

  // ───────────────────────── 화면 이동 ─────────────────────────
  function boundsOf(tids) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const id of tids) {
      const b = territories.get(id).bounds;
      x0 = Math.min(x0, b[0][0]);
      y0 = Math.min(y0, b[0][1]);
      x1 = Math.max(x1, b[1][0]);
      y1 = Math.max(y1, b[1][1]);
    }
    return [[x0, y0], [x1, y1]];
  }

  function landsOf(nid) {
    const out = [];
    for (const [tid, owner] of state.owner) if (owner === nid) out.push(tid);
    return out;
  }

  function zoomToBounds(b, ms = 1000) {
    const [[x0, y0], [x1, y1]] = b;
    const k = Math.max(1, Math.min(12, 0.75 / Math.max((x1 - x0) / W, (y1 - y0) / H)));
    const t = d3.zoomIdentity
      .translate(W / 2, H / 2)
      .scale(k)
      .translate(-(x0 + x1) / 2, -(y0 + y1) / 2);
    return svg
      .transition()
      .duration(ms / state.speed)
      .call(zoom.transform, t)
      .end()
      .catch(() => {});
  }

  function zoomToNations(nids, ms) {
    const lands = nids.flatMap(landsOf);
    return zoomToBounds(boundsOf(lands.length ? lands : [...state.selected]), ms);
  }

  // 나라 찾기: 이름을 넣으면 그 나라로 확대하고 반짝여요
  function fillSearchList() {
    $("search-list").innerHTML = [...territories.values()]
      .map((t) => t.name)
      .sort((a, b) => a.localeCompare(b, "ko"))
      .map((n) => `<option value="${n}"></option>`)
      .join("");
  }

  function findTerritory(q) {
    const norm = (s) => s.replace(/\s+/g, "").toLowerCase();
    const k = norm(q);
    if (!k) return null;
    const all = [...territories.values()];
    const ALIAS = { 한국: "410", 남한: "410", 코리아: "410", 조선: "408", 영국: "826", 호주: "036", 터키: "792" };
    const exact = all.find((t) => norm(t.name) === k);
    if (exact) return exact;
    if (ALIAS[k]) return territories.get(ALIAS[k]);
    return (
      all.find((t) => norm(t.name).startsWith(k)) ||
      all.find((t) => norm(t.name).includes(k) || norm(t.baseName || "").includes(k) || norm(t.feature.properties.name || "").includes(k)) ||
      null
    );
  }

  let searchTimer = null;
  function searchCountry(e) {
    e.preventDefault();
    const note = $("search-note");
    const t = findTerritory($("search-input").value);
    clearTimeout(searchTimer);
    if (!t) {
      note.textContent = "그런 나라를 못 찾았어요";
      note.hidden = false;
      searchTimer = setTimeout(() => (note.hidden = true), 2000);
      return;
    }
    const owner = state.owner.get(t.id);
    let text = t.name;
    if (t.polar) text += " (대륙)";
    else if (champMapMode && t.playable) {
      const id = t.id === NORTH_KOREA_ID ? KOREA_ID : t.id;
      text = `${champT(id).name} 🏆 ${champTotals()[id] || 0}번`;
    }
    else if (!t.playable) text += " (게임에 없는 땅)";
    else if (state.phase !== "setup" && owner && owner !== t.id) text += ` → 지금은 ${state.nations.get(owner).name} 땅`;
    else if (state.phase === "setup") text += state.selected.has(t.id) ? " (참여 중)" : " (눌러서 참여)";
    note.textContent = text;
    note.hidden = false;
    $("search-input").value = t.name;
    zoomToBounds(t.bounds, 900 * state.speed);
    t.el.classed("found", false);
    void t.el.node().getBoundingClientRect();
    t.el.classed("found", true);
    // 진한 테두리 + 핀·이름표 (확대해도 같은 크기로 보여요)
    gRoot.selectAll(".found-outline, .found-pin").remove();
    for (const cls of ["found-outline", "found-outline inner"]) {
      gRoot.append("path").attr("class", cls).attr("d", t.el.attr("d"));
    }
    const [[bx0, by0], [bx1]] = t.bounds;
    const pinAt = [(bx0 + bx1) / 2, by0];
    const pin = gRoot.append("g").attr("class", "found-pin").datum(pinAt)
      .attr("transform", `translate(${pinAt[0]},${pinAt[1]}) scale(${1.6 / currentK})`);
    pin.append("path").attr("d", "M0,0 L-11,-22 A13,13 0 1,1 11,-22 Z").attr("fill", "#ff1e1e").attr("stroke", "#fff").attr("stroke-width", 2.5);
    pin.append("circle").attr("cy", -31).attr("r", 5).attr("fill", "#fff");
    pin.append("text").attr("y", -52).attr("text-anchor", "middle").attr("font-size", 18).text(t.name);
    searchTimer = setTimeout(() => {
      note.hidden = true;
      t.el.classed("found", false);
      gRoot.selectAll(".found-outline, .found-pin").remove();
    }, 4500);
  }

  function zoomHome(ms = 800) {
    return svg
      .transition()
      .duration(ms)
      .call(zoom.transform, d3.zoomIdentity)
      .end()
      .catch(() => {});
  }

  let focusSet = new Set();
  function setFocus(nids) {
    focusSet = new Set(nids);
    gEmpire.selectAll("path.empire").classed("focus", (d) => focusSet.has(d.owner));
  }

  // ───────────────────────── 룰렛 ─────────────────────────
  const canvas = $("wheel");
  const ctx = canvas.getContext("2d");
  const wheel = { rot: 0, segs: [], cum: [0] };
  const flagCache = new Map();

  function flagImg(a2) {
    if (!flagCache.has(a2)) {
      const img = new Image();
      img.onload = () => drawWheel();
      img.src = FLAG(a2);
      flagCache.set(a2, img);
    }
    return flagCache.get(a2);
  }

  function setupCanvas() {
    const dpr = window.devicePixelRatio || 1;
    canvas.width = 300 * dpr;
    canvas.height = 300 * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function setSegments(segs) {
    wheel.segs = segs;
    const total = segs.reduce((s, x) => s + x.weight, 0);
    wheel.cum = [0];
    for (const s of segs) wheel.cum.push(wheel.cum[wheel.cum.length - 1] + (s.weight / total) * TAU);
    wheel.rot = ((wheel.rot % TAU) + TAU) % TAU;
    drawWheel();
  }

  function drawWheel() {
    const segs = wheel.segs;
    const n = segs.length;
    const R = 146;
    ctx.clearRect(0, 0, 300, 300);
    if (!n) return;
    ctx.save();
    ctx.translate(150, 150);
    ctx.rotate(wheel.rot - Math.PI / 2);
    for (let i = 0; i < n; i++) {
      const a0 = wheel.cum[i];
      const a1 = wheel.cum[i + 1];
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, R, a0, a1);
      ctx.closePath();
      ctx.fillStyle = segs[i].color;
      ctx.fill();
      ctx.strokeStyle = "#fff";
      ctx.lineWidth = n > 60 ? 0.5 : 2;
      ctx.stroke();
    }
    // 글씨와 국기
    for (let i = 0; i < n; i++) {
      const s = segs[i];
      const mid = (wheel.cum[i] + wheel.cum[i + 1]) / 2;
      ctx.save();
      ctx.rotate(mid);
      ctx.fillStyle = "#1f2a44";
      if (n <= 4) {
        // 칸이 적을 때는 국기와 이름을 항상 똑바로 세워서 그려요
        ctx.translate(R * 0.55, 0);
        ctx.rotate(-(mid + wheel.rot - Math.PI / 2));
        if (s.a2) {
          // 합체한 칸(대조선공화국)은 국기 두 개를 나란히
          const flags = s.a2b ? [[s.a2, -50], [s.a2b, 2]] : [[s.a2, -27]];
          const fw = s.a2b ? 48 : 54;
          const fh = s.a2b ? 32 : 36;
          for (const [code, x] of flags) {
            const img = flagImg(code);
            if (img.complete && img.naturalWidth) {
              ctx.drawImage(img, x, -38 + (36 - fh), fw, fh);
              ctx.strokeStyle = "rgba(0,0,0,0.2)";
              ctx.lineWidth = 1;
              ctx.strokeRect(x, -38 + (36 - fh), fw, fh);
            }
          }
        }
        ctx.font = "800 16px 'Apple SD Gothic Neo', sans-serif";
        ctx.textAlign = "center";
        ctx.fillText(s.label, 0, s.a2 ? 16 : 6);
        if (s.sub) {
          ctx.font = "700 13px 'Apple SD Gothic Neo', sans-serif";
          ctx.fillText(s.sub, 0, s.a2 ? 34 : 24);
        }
      } else if (n <= 36) {
        ctx.textAlign = "right";
        ctx.font = `700 ${n <= 16 ? 13 : 10}px 'Apple SD Gothic Neo', sans-serif`;
        ctx.fillText(s.label, R - 8, 4);
        if (s.a2b) {
          // 합체한 칸은 안쪽에 남북한 국기를 작게 그려요
          [s.a2, s.a2b].forEach((code, j) => {
            const img = flagImg(code);
            if (img.complete && img.naturalWidth) ctx.drawImage(img, 26 + j * 20, -6, 18, 12);
          });
        }
      }
      ctx.restore();
    }
    ctx.restore();
    // 가운데 동그라미
    ctx.beginPath();
    ctx.arc(150, 150, 20, 0, TAU);
    ctx.fillStyle = "#fff";
    ctx.fill();
    ctx.strokeStyle = "#1f2a44";
    ctx.lineWidth = 3;
    ctx.stroke();
  }

  function segmentAtPointer() {
    const u = (((-wheel.rot) % TAU) + TAU) % TAU;
    for (let i = 0; i < wheel.segs.length; i++) {
      if (u >= wheel.cum[i] && u < wheel.cum[i + 1]) return i;
    }
    return wheel.segs.length - 1;
  }

  function pickWeighted(segs) {
    const total = segs.reduce((s, x) => s + x.weight, 0);
    let r = Math.random() * total;
    for (let i = 0; i < segs.length; i++) {
      r -= segs[i].weight;
      if (r < 0) return i;
    }
    return segs.length - 1;
  }

  function setTicker(seg, done = false) {
    const el = $("ticker");
    el.classList.toggle("done", done);
    el.innerHTML = seg
      ? `${seg.a2 ? `<img src="${FLAG(seg.a2)}" alt="">` : ""}<span>${seg.icon || ""}${seg.label}</span>`
      : "&nbsp;";
  }

  function showStage(title, note = "", withWheel = true) {
    $("stage").hidden = false;
    $("stage-title").textContent = title;
    $("stage-note").textContent = note;
    document.querySelector(".wheel-wrap").hidden = !withWheel;
    setTicker(null);
  }

  // 룰렛을 돌려서 뽑힌 칸의 번호를 돌려줘요
  function spinWheel(title, segs, note = "") {
    const tok = state.runId;
    showStage(title, note, true);
    setSegments(segs);
    const idx = pickWeighted(segs);
    const a0 = wheel.cum[idx];
    const a1 = wheel.cum[idx + 1];
    const u = a0 + (a1 - a0) * (0.15 + Math.random() * 0.7);
    const start = wheel.rot;
    const spins = 4 + Math.floor(Math.random() * 2);
    let target = -u;
    target += Math.ceil((start + spins * TAU - target) / TAU) * TAU;
    const dur = 3200 / state.speed;
    const t0 = performance.now();
    let last = -1;

    return new Promise((resolve) => {
      function frame(now) {
        if (tok !== state.runId) return resolve(idx);
        const p = Math.min(1, (now - t0) / dur);
        wheel.rot = start + (target - start) * d3.easeCubicOut(p);
        drawWheel();
        const cur = segmentAtPointer();
        if (cur !== last) {
          last = cur;
          setTicker(segs[cur]);
          SOUND.sfx.tick();
        }
        if (p < 1) requestAnimationFrame(frame);
        else {
          setTicker(segs[idx], true);
          SOUND.sfx.pick();
          resolve(idx);
        }
      }
      requestAnimationFrame(frame);
    });
  }

  // ───────────────────────── 화살표 ─────────────────────────
  let arrow = null; // { g, inner, deg }

  function updateArrowTransform() {
    if (arrow) arrow.inner.attr("transform", `scale(${1 / currentK}) rotate(${arrow.deg})`);
  }

  function anchorOf(nid) {
    return territories.get(nid).anchor;
  }

  let arrowHit = null; // 화살표가 처음 닿은 점 (전쟁 선을 거기까지 그려요)
  // 화살표 방향마다 처음 닿는 나라를 미리 구해요 (바다·참가 안 한 땅·자기 땅은 지나가요, 다른 나라 땅은 관통 못 해요)
  function rayTable(actorId) {
    const a = anchorOf(actorId);
    const lands = [];
    for (const [tid, owner] of state.owner) {
      if (owner === actorId || !state.nations.get(owner)?.alive) continue;
      const t = territories.get(tid);
      const node = t.el.node();
      const bb = node.getBBox();
      lands.push({ node, owner, x0: bb.x, y0: bb.y, x1: bb.x + bb.width, y1: bb.y + bb.height });
    }
    const pt = new DOMPoint();
    const maxD = (W + H) * 1.2;
    const table = [];
    table.dist = [];
    for (let deg = 0; deg < 360; deg++) {
      const dx = Math.cos((deg * Math.PI) / 180);
      const dy = Math.sin((deg * Math.PI) / 180);
      let hit = null;
      let hitD = 0;
      for (let d = 4; d < maxD && !hit; d += 2) {
        hitD = d;
        const x = a[0] + dx * d;
        const y = a[1] + dy * d;
        for (const l of lands) {
          if (x < l.x0 || x > l.x1 || y < l.y0 || y > l.y1) continue;
          pt.x = x;
          pt.y = y;
          if (l.node.isPointInFill(pt)) {
            hit = l.owner;
            break;
          }
        }
      }
      table.push(hit);
      table.dist.push(hitD);
    }
    return table;
  }

  // 화살표를 아무 방향으로 돌려서, 그 방향으로 처음 닿는 나라가 상대예요
  function spinArrow(actorId, candidates, note = "그 나라와 전쟁을 해요") {
    const tok = state.runId;
    showStage("화살표가 가리키는 나라는?", note, false);
    const a = anchorOf(actorId);
    const ok = new Set(candidates);
    let table = null;
    try {
      table = rayTable(actorId);
    } catch {
      table = null;
    }
    const good = table ? table.map((h, d) => (ok.has(h) ? d : -1)).filter((d) => d >= 0) : [];
    let targetId;
    let finalDeg;
    if (good.length) {
      finalDeg = good[Math.floor(Math.random() * good.length)];
      targetId = table[finalDeg];
      const r = (finalDeg * Math.PI) / 180;
      arrowHit = [a[0] + Math.cos(r) * (table.dist[finalDeg] + 6), a[1] + Math.sin(r) * (table.dist[finalDeg] + 6)];
    } else {
      // 어느 방향으로도 바로 닿는 상대가 없으면 (막혀 있으면) 예전처럼 상대 쪽을 가리켜요
      targetId = candidates[Math.floor(Math.random() * candidates.length)];
      const b0 = anchorOf(targetId);
      arrowHit = null;
      finalDeg = (Math.atan2(b0[1] - a[1], b0[0] - a[0]) * 180) / Math.PI;
      table = null;
    }
    const angles = candidates.map((id) => {
      const b = anchorOf(id);
      return { id, deg: (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI };
    });
    const spins = 3 + Math.floor(Math.random() * 2);
    const endDeg = finalDeg + 360 * spins;

    const g = gFx.append("g").attr("transform", `translate(${a[0]},${a[1]})`);
    const inner = g.append("g");
    inner.append("path").attr("class", "arrow-shape").attr("d", "M0,-7 L72,-7 L72,-18 L104,0 L72,18 L72,7 L0,7 Z");
    inner.append("circle").attr("r", 10).attr("fill", "#1f2a44").attr("stroke", "#fff").attr("stroke-width", 2);
    arrow = { g, inner, deg: 0 };
    updateArrowTransform();

    const dur = 3000 / state.speed;
    const t0 = performance.now();
    let lastId = null;

    return new Promise((resolve) => {
      function frame(now) {
        if (tok !== state.runId) return resolve(targetId);
        const p = Math.min(1, (now - t0) / dur);
        arrow.deg = endDeg * d3.easeCubicOut(p);
        updateArrowTransform();
        // 지금 가리키는 나라를 아래에 보여줘요
        const d = ((arrow.deg % 360) + 360) % 360;
        let best = angles[0];
        let bestDiff = Infinity;
        for (const x of angles) {
          const diff = Math.abs(((x.deg - d + 540) % 360) - 180);
          if (diff < bestDiff) {
            bestDiff = diff;
            best = x;
          }
        }
        const rayId = table ? table[Math.round(d) % 360] : null;
        const showId = p >= 1 ? targetId : table ? rayId || lastId : best.id;
        if (showId && showId !== lastId) {
          lastId = showId;
          const n = state.nations.get(showId);
          setTicker({ a2: n.a2, label: n.name });
          SOUND.sfx.tick();
        }
        if (p < 1) requestAnimationFrame(frame);
        else {
          const n = state.nations.get(targetId);
          setTicker({ a2: n.a2, label: n.name }, true);
          SOUND.sfx.pick();
          resolve(targetId);
        }
      }
      requestAnimationFrame(frame);
    });
  }

  function drawLine(aId, bId, cls, to) {
    const a = anchorOf(aId);
    const b = to || anchorOf(bId);
    gFx.insert("line", ":first-child")
      .attr("class", cls)
      .attr("x1", a[0]).attr("y1", a[1])
      .attr("x2", b[0]).attr("y2", b[1]);
  }

  function clearFx() {
    gFx.selectAll("*").remove();
    arrow = null;
  }

  // ───────────────────────── 게임 진행 ─────────────────────────
  function aliveNations() {
    return [...state.nations.values()].filter((n) => n.alive);
  }

  // 차례 룰렛: 남북한이 둘 다 살아 있으면 한 칸("대조선공화국")으로 합쳐요
  function turnSegs(alive) {
    const koreaBoth = alive.some((n) => n.id === KOREA_ID) && alive.some((n) => n.id === NORTH_KOREA_ID);
    const pool = koreaBoth ? alive.filter((n) => n.id !== NORTH_KOREA_ID) : alive;
    const segs = nationSegs(pool);
    if (koreaBoth) {
      const seg = segs.find((g) => g.id === KOREA_ID);
      seg.label = MERGED_KOREA_NAME;
      seg.a2b = state.nations.get(NORTH_KOREA_ID).a2; // 북한 국기도 같이 그려요
    }
    return { koreaBoth, pool, segs };
  }

  function nationSegs(list) {
    return list.map((n, i) => ({
      id: n.id,
      a2: n.a2,
      label: n.name,
      weight: 1,
      color: WHEEL_COLORS[i % WHEEL_COLORS.length],
    }));
  }

  // 지금 승률 = 정한 승률 + 이긴 횟수 보너스(1번당 +4%p, 최대 +20%p) + 파워 업/다운, 0~100%
  function powerOf(n) {
    const bonus = Math.min(MAX_BONUS, WIN_BONUS * n.wins);
    // 현실적 전쟁: 기술 연도가 앞설수록 세져요 (2500년 기준 ±15%p)
    const tech = 0; // 현실 전쟁의 기술 차이는 전선 싸움에서 따로 크게 반영해요
    return Math.min(1, Math.max(0, n.rate / 100 + bonus + (n.boost || 0) + tech));
  }

  // 두 나라 승률을 맞붙이기: 승률은 "50% 나라와 싸울 때 이길 확률"이에요.
  // 50 vs 50 → 50:50, 99 vs 50 → 99:1, 99 vs 99 → 50:50, 80 vs 60 → 73:27
  function winChance(a, b) {
    const pa = powerOf(a);
    const pb = powerOf(b);
    const x = pa * (1 - pb);
    const y = pb * (1 - pa);
    return x + y === 0 ? 0.5 : x / (x + y);
  }

  function flagTag(n) {
    return `<img class="flag-sm" src="${FLAG(n.a2)}" alt=""> <b>${n.name}</b>`;
  }

  // 동맹을 맺으면 동맹의 동맹끼리도 모두 동맹이 돼요. 새로 생긴 동맹(직접 맺은 것 빼고)을 돌려줘요
  function addAlliance(a, b) {
    if (!isAllied(a, b)) state.alliances.push([a, b]);
    return closeAlliances().filter((p) => !samePair(p, [a, b]));
  }

  function closeAlliances() {
    const added = [];
    const groupOf = (id) => {
      const seen = new Set([id]);
      const queue = [id];
      while (queue.length) {
        const x = queue.pop();
        for (const [p, q] of state.alliances) {
          const y = p === x ? q : q === x ? p : null;
          if (y && !seen.has(y)) {
            seen.add(y);
            queue.push(y);
          }
        }
      }
      return [...seen];
    };
    const done = new Set();
    for (const [p] of [...state.alliances]) {
      if (done.has(p)) continue;
      const g = groupOf(p);
      g.forEach((id) => done.add(id));
      for (let i = 0; i < g.length; i++)
        for (let j = i + 1; j < g.length; j++)
          if (!isAllied(g[i], g[j])) {
            state.alliances.push([g[i], g[j]]);
            added.push([g[i], g[j]]);
          }
    }
    return added;
  }

  function logChained(pairs) {
    for (const [x, y] of pairs) {
      addLog(`🔗 동맹의 동맹: ${flagTag(state.nations.get(x))} 와(과) ${flagTag(state.nations.get(y))} 도 동맹!`);
    }
  }

  function isAllied(a, b) {
    return state.alliances.some(([x, y]) => (x === a && y === b) || (x === b && y === a));
  }

  // 한 단계가 끝날 때마다: 일시정지면 기다리고, 나갔으면 멈춰요
  function makeStep(token) {
    return async (promise) => {
      const result = await promise;
      while (state.paused && token === state.runId) {
        await new Promise((r) => state.resumers.push(r));
      }
      if (token !== state.runId) throw ABORT;
      return result;
    };
  }

  const wait = (ms) => new Promise((r) => setTimeout(r, ms / state.speed));

  // 결승전 안내: FINAL DUEL + 남은 두 나라 이름
  // 결승전 카드: 그 나라의 지금 땅 모양에 국기(색)를 그려 보여줘요
  function drawFinalShape(prefix, n) {
    const ok = drawShapeInto(d3.select(`#${prefix}-shape`), n);
    $(`${prefix}-flag`).classList.toggle("small", ok); // 작은 국기는 이름 옆 표시로만
    $(`${prefix}-flag2`).classList.toggle("small", ok);
  }

  // 나라의 지금 땅 모양(국기 무늬 그대로)을 작은 svg에 그려요. 그릴 땅이 없으면 false
  function drawShapeInto(svgEl, n) {
    svgEl.selectAll("*").remove();
    const ids = n.ids || [n.id];
    const parts = gRoot.selectAll("path.empire").filter((d) => ids.includes(d.owner)).nodes();
    if (!parts.length) {
      svgEl.style("display", "none");
      return false;
    }
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const el of parts) {
      const bb = el.getBBox();
      x0 = Math.min(x0, bb.x); y0 = Math.min(y0, bb.y);
      x1 = Math.max(x1, bb.x + bb.width); y1 = Math.max(y1, bb.y + bb.height);
    }
    const pad = Math.max(x1 - x0, y1 - y0) * 0.04;
    svgEl.style("display", null).attr("viewBox", `${x0 - pad} ${y0 - pad} ${x1 - x0 + pad * 2} ${y1 - y0 + pad * 2}`)
      .attr("preserveAspectRatio", "xMidYMid meet");
    for (const el of parts) {
      // 지도에 쓰는 국기 무늬(같은 좌표)를 그대로 써요
      svgEl.append("path").attr("d", el.getAttribute("d")).attr("fill", el.getAttribute("fill"))
        .attr("clip-path", el.getAttribute("clip-path"));
    }
    return true;
  }

  async function showFinalDuel(a, b) {
    clearFx();
    const all = [...(a.ids || [a.id]), b.id];
    setFocus(all);
    setAngry(all, true);
    for (const x of a.ids || [a.id]) lookAt(x, anchorOf(b.id));
    lookAt(b.id, anchorOf((a.ids || [a.id])[0]));
    const names = `${a.name} vs ${b.name}`;
    for (const [k, n] of [["a", a], ["b", b]]) {
      $(`final-${k}-flag`).src = FLAG(n.a2);
      $(`final-${k}-flag2`).hidden = !n.a2b;
      if (n.a2b) $(`final-${k}-flag2`).src = FLAG(n.a2b);
      $(`final-${k}-name`).textContent = n.name;
      $(`final-${k}-en`).hidden = !n.en;
      $(`final-${k}-en`).textContent = n.en ? `[${n.en}]` : "";
      drawFinalShape(`final-${k}`, n);
    }
    $("final-duel").hidden = false;
    document.body.classList.add("final-mode");
    updateHud();
    const tag = (n) => (n.ids ? `<b>${n.name}</b>(${n.ids.map((id) => flagTag(state.nations.get(id))).join(" + ")})` : flagTag(n));
    addLog(`🏆 결승전 FINAL DUEL: ${tag(a)} vs ${tag(b)}`);
    showStage("🏆 FINAL DUEL", `결승전: ${names}`, false);
    SOUND.sfx.final();
    // 빠르게 해도 잘 보이게 조금만 짧아져요
    await Promise.all([zoomToNations(all, 1000), new Promise((r) => setTimeout(r, 3200 / Math.sqrt(state.speed)))]);
    $("final-duel").hidden = true;
    setAngry(all, false);
  }

  // 남북한 중 하나가 우승하면, 먼저 탈락한 다른 하나도 부활해서 같이 우승해요
  function reviveFixedPartners(winners) {
    const out = [...winners];
    for (const w of winners) {
      for (const pair of FIXED_ALLIANCES) {
        if (!pair.includes(w.id)) continue;
        const partner = state.nations.get(pair[0] === w.id ? pair[1] : pair[0]);
        if (!partner || partner.alive || partner.merged) continue; // 스스로 땅을 넘겨준 북한은 부활하지 않아요
        partner.alive = true;
        state.split.delete(partner.id);
        state.owner.set(partner.id, partner.id); // 원래 땅을 돌려받아요
        out.push(partner);
        addLog(`✨ ${flagTag(partner)} 부활! ${flagTag(w)}와(과) 함께 우승해요`);
      }
    }
    if (out.length > winners.length) {
      paintAll();
      renderInfo();
      $("hud-left").textContent = `🏆 ${out.map((n) => n.name).join(" & ")} 우승`;
    }
    return out;
  }

  // 서로 싸우지 않는 나라끼리(같은 팀, 남북한)만 남으면 다 같이 승리
  // 아무도 서로 공격할 수 없으면(같은 팀·남북한·동맹 공격 금지) 남은 나라가 다 같이 승리
  function isJointWin() {
    const alive = aliveNations();
    return alive.length > 1 && (allFriendly(alive) || alive.every((n) => !warTargets(n).length));
  }

  // 시작 타이틀: BATTLE ROYALE · AFRICA 처럼 영어로 크게
  const AREA_EN = {
    세계: "WORLD", 아시아: "ASIA", 유럽: "EUROPE", 아프리카: "AFRICA", 북아메리카: "NORTH AMERICA", 남아메리카: "SOUTH AMERICA",
    오세아니아: "OCEANIA", 남극: "ANTARCTICA", 동아시아: "EAST ASIA", 동남아시아: "SOUTHEAST ASIA", 남아시아: "SOUTH ASIA", 중앙아시아: "CENTRAL ASIA",
    서아시아: "WEST ASIA", "북아시아(러시아)": "NORTH ASIA", 북유럽: "NORTHERN EUROPE", 서유럽: "WESTERN EUROPE", 남유럽: "SOUTHERN EUROPE",
    동유럽: "EASTERN EUROPE", 북아프리카: "NORTH AFRICA", 서아프리카: "WEST AFRICA", 중앙아프리카: "CENTRAL AFRICA", 동아프리카: "EAST AFRICA",
    남아프리카: "SOUTHERN AFRICA", 북미: "NORTH AMERICA", "중앙아메리카·카리브": "CENTRAL AMERICA & CARIBBEAN", 태평양: "PACIFIC OCEAN",
    대서양: "ATLANTIC OCEAN", 인도양: "INDIAN OCEAN", 북극해: "ARCTIC OCEAN", 지중해: "MEDITERRANEAN SEA", 흑해: "BLACK SEA",
    카스피해: "CASPIAN SEA", 홍해: "RED SEA", 페르시아만: "PERSIAN GULF", 발트해: "BALTIC SEA", 카리브해: "CARIBBEAN SEA",
    남중국해: "SOUTH CHINA SEA", "바다 없는 나라": "LANDLOCKED", 유라시아: "EURASIA", 아프로유라시아: "AFRO-EURASIA", 아메리카: "THE AMERICAS",
    소련: "SOVIET UNION", 대영제국: "BRITISH EMPIRE", 일본제국: "EMPIRE OF JAPAN", 스페인제국: "SPANISH EMPIRE", 로마제국: "ROMAN EMPIRE",
    오스만제국: "OTTOMAN EMPIRE", 몽골제국: "MONGOL EMPIRE",
  };
  const areaEn = (ko) => (ko || "세계").split("·").map((x) => AREA_EN[x] || AREA_EN[ko] || x).join(" + ");
  function showIntro() {
    const el = $("intro");
    $("intro-area").textContent = state.areaEn || AREA_EN[state.area] || areaEn(state.area);
    $("intro-count").innerHTML = `${state.nations.size} COUNTRIES<span class="win">1 WINNER</span>`;
    el.hidden = false;
    el.classList.remove("play");
    void el.offsetWidth; // 애니메이션 다시 시작
    el.classList.add("play");
    SOUND.sfx.final();
    const ms = 8000; // 8초 동안 보여줘요
    el.style.setProperty("--intro-ms", `${ms}ms`);
    return new Promise((r) => setTimeout(() => {
      el.hidden = true;
      r();
    }, ms));
  }


  // ───────────────────────── 🎖️ 현실적 전쟁: 룰렛 없이 전선에서 땅을 조금씩 ─────────────────────────
  // 나라 땅을 작은 칸(보로노이)으로 나누고, 맞닿은 적 칸을 하나씩 뺏어요. 누가 이길지 몰라요
  const rw = { cells: null, g: null };
  function buildCells() {
    const cv = document.createElement("canvas").getContext("2d");
    const pts = [], cellTid = [], owner = [];
    // 고른 간격의 벌집 모양 점 → 칸 크기가 비슷해서 전선이 자연스럽게 움직여요
    const lands = [];
    let area = 0;
    for (const [tid, o] of state.owner) {
      const t = territories.get(tid);
      if (!t || !t.el || !t.el.attr("d")) continue;
      const [[x0, y0], [x1, y1]] = t.bounds;
      area += (x1 - x0) * (y1 - y0) * 0.5;
      lands.push({ tid, o: state.split.get(tid) ? state.split.get(tid).N : o, t, p2: new Path2D(t.el.attr("d")) });
    }
    const S = Math.max(1.2, Math.sqrt(area / 1400));
    rw.S = S;
    for (const L of lands) {
      const [[x0, y0], [x1, y1]] = L.t.bounds;
      let got = 0;
      for (let r = 0, y = Math.floor(y0 / (S * 0.866)) * S * 0.866; y <= y1; y += S * 0.866, r++) {
        const off = (Math.round(y / (S * 0.866)) % 2) * S * 0.5;
        for (let x = Math.floor(x0 / S) * S + off; x <= x1; x += S) {
          if (!cv.isPointInPath(L.p2, x, y)) continue;
          pts.push([x + (Math.random() - 0.5) * S * 0.6, y + (Math.random() - 0.5) * S * 0.6]);
          cellTid.push(L.tid);
          owner.push(L.o);
          got++;
        }
      }
      // 아주 작은 나라도 칸이 몇 개는 있게
      for (let k = 0; k < 400 && got < 3; k++) {
        const x = x0 + Math.random() * (x1 - x0), y = y0 + Math.random() * (y1 - y0);
        if (!cv.isPointInPath(L.p2, x, y)) continue;
        pts.push([x, y]);
        cellTid.push(L.tid);
        owner.push(L.o);
        got++;
      }
      if (!got && L.t.anchor) {
        pts.push([...L.t.anchor]);
        cellTid.push(L.tid);
        owner.push(L.o);
      }
    }
    if (pts.length < 2) return null;
    const del = d3.Delaunay.from(pts);
    let X0 = Infinity, Y0 = Infinity, X1 = -Infinity, Y1 = -Infinity;
    for (const [x, y] of pts) {
      X0 = Math.min(X0, x); Y0 = Math.min(Y0, y); X1 = Math.max(X1, x); Y1 = Math.max(Y1, y);
    }
    const vor = del.voronoi([X0 - 50, Y0 - 50, X1 + 50, Y1 + 50]);
    // 이웃: 같은 나라 땅 안이거나, 국경 너머라도 가까우면 (바다 건너 먼 곳은 아니에요)
    const nb = pts.map(() => []);
    for (let i = 0; i < pts.length; i++) {
      for (const j of del.neighbors(i)) {
        const dd = Math.hypot(pts[i][0] - pts[j][0], pts[i][1] - pts[j][1]);
        if (dd < rw.S * 1.7) nb[i].push(j);
      }
    }
    return { pts, tid: cellTid, owner, orig: [...owner], nb, vor };
  }

  function drawCells() {
    const c = rw.cells;
    if (!rw.g) rw.g = gEmpire.append("g").attr("class", "rw-cells");
    rw.g.selectAll("*").remove();
    // 모든 땅을 하나로 묶어 잘라요 → 국경 사이에 틈(옛 색 조각)이 안 남아요
    defs.select("#rwc-all").remove();
    const clip = defs.append("clipPath").attr("id", "rwc-all");
    for (const tid of new Set(c.tid)) clip.append("path").attr("d", territories.get(tid).el.attr("d"));
    const inner = rw.g.append("g").attr("clip-path", "url(#rwc-all)");
    c.els = c.pts.map((_, i) => inner.append("path").attr("d", c.vor.renderCell(i)));
    fitKoreaFlag();
    for (let i = 0; i < c.pts.length; i++) paintCell(i);
  }
  function paintCell(i) {
    const o = rw.cells.owner[i];
    // 우리나라(대한민국)만 태극기, 다른 나라는 단색
    const col = o === KOREA_ID && !customColors[o] ? "url(#rw-kr)" : customColors[o] || realColor(o);
    rw.cells.els[i].attr("fill", col); // 칸 테두리(주 경계선)는 CSS로 옅게
  }
  // 태극기 무늬를 지금 대한민국 땅 전체(칸들) 크기에 맞춰요
  function fitKoreaFlag() {
    const c = rw.cells;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    c.owner.forEach((o, i) => {
      if (o !== KOREA_ID) return;
      const [x, y] = c.pts[i];
      x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
    });
    if (x0 === Infinity) return;
    const pad = rw.S;
    const b = [[x0 - pad, y0 - pad], [x1 + pad, y1 + pad]];
    let pat = defs.select("#rw-kr");
    if (pat.empty()) {
      pat = defs.append("pattern").attr("id", "rw-kr").attr("patternUnits", "userSpaceOnUse");
      pat.append("image").attr("preserveAspectRatio", "none");
    }
    const key = b.flat().map((v) => Math.round(v)).join(",");
    if (pat.attr("data-k") === key) return;
    pat.attr("data-k", key).attr("x", b[0][0]).attr("y", b[0][1]).attr("width", b[1][0] - b[0][0]).attr("height", b[1][1] - b[0][1]);
    setFlag(pat.select("image"), b, territories.get(KOREA_ID).a2);
  }
  function clearCells() {
    if (rw.g) rw.g.remove();
    rw.g = null;
    rw.cells = null;
    defs.selectAll("clipPath[id^='rwc-']").remove();
    defs.select("#rw-kr").remove();
  }
  // 칸 주인으로 땅 주인(다수결)을 다시 정해요 → 순위·라벨이 맞춰져요
  function syncOwnersFromCells() {
    fitKoreaFlag();
    const c = rw.cells, cnt = new Map();
    c.tid.forEach((tid, i) => {
      if (!cnt.has(tid)) cnt.set(tid, new Map());
      const m = cnt.get(tid);
      m.set(c.owner[i], (m.get(c.owner[i]) || 0) + 1);
    });
    state.split.clear();
    for (const [tid, m] of cnt) state.owner.set(tid, [...m].sort((a, b) => b[1] - a[1])[0][0]);
  }

  async function runRealWar(step) {
    rw.cells = buildCells();
    rw.nkGiving = false;
    if (!rw.cells) return;
    state.finalShown = true; // 현실 전쟁에는 결승전 안내가 없어요
    drawCells();
    showStage("⚔️ 전선 · 📅 2000년", "룰렛 없이 국경에서 땅을 조금씩 뺏어요", false);
    // 📅 언제나 2000년에 시작해서, 실제 시간 5분마다 1년씩 흘러가요 (일시정지 중에는 멈춰요)
    const YEAR_MS = 5 * 60 * 1000;
    let played = 0, last = performance.now(), year = 2000;
    const c = rw.cells;
    // 나라마다 사기(기세)가 오르락내리락 → 누가 이길지 몰라요
    const morale = new Map([...state.nations.keys()].map((id) => [id, 1]));
    let tick = 0;
    const lastBy = new Map();
    const peak = new Map();
    while (aliveNations().length > 1 && !isJointWin()) {
      tick++;
      const nowT = performance.now();
      played += Math.min(2000, nowT - last); // 일시정지로 오래 멈췄던 시간은 빼요
      last = nowT;
      const y = 2000 + Math.floor(played / YEAR_MS);
      if (y !== year) {
        // 1년이 지나면 모든 나라 기술도 1년씩 발전해요 (대한민국은 언제나 1억 년)
        for (const n of state.nations.values()) if (n.id !== KOREA_ID) n.tech = clampTech((n.tech || TECH_MIN) + (y - year), n.id);
        year = y;
        addLog(`📅 ${year}년이 됐어요. 모든 나라 기술이 1년 발전했어요`);
        renderInfo();
        drawRealLabels();
      }
      $("stage-title").textContent = `⚔️ 전선 · 📅 ${year}년`;
      rw.year = year;
      $("hud-turn").textContent = `📅 ${year}년`;
      if (tick % 6 === 1) {
        state.turn++;
        updateHud();
        for (const [id, m] of morale) morale.set(id, Math.min(1.8, Math.max(0.4, m + (Math.random() - 0.5) * 0.4)));
      }
      // 전선(적과 맞닿은 칸 쌍) 모으기
      const front = [];
      for (let i = 0; i < c.pts.length; i++) {
        for (const j of c.nb[i]) if (i < j && c.owner[i] !== c.owner[j] && !friendly(c.owner[i], c.owner[j])) front.push([i, j]);
      }
      // 맞닿은 적이 없으면 바다 건너 가장 가까운 적에게 상륙해요
      if (!front.length) {
        let best = null;
        for (let i = 0; i < c.pts.length; i++) {
          for (let j = i + 1; j < c.pts.length; j++) {
            if (c.owner[i] === c.owner[j] || friendly(c.owner[i], c.owner[j])) continue;
            const dd = Math.hypot(c.pts[i][0] - c.pts[j][0], c.pts[i][1] - c.pts[j][1]);
            if (!best || dd < best[2]) best = [i, j, dd];
          }
        }
        if (!best) break;
        c.nb[best[0]].push(best[1]);
        c.nb[best[1]].push(best[0]);
        addLog(`🚢 ${flagTag(state.nations.get(c.owner[best[0]]))} ↔ ${flagTag(state.nations.get(c.owner[best[1]]))} 바다 건너 전선이 열렸어요`);
        continue;
      }
      // ⚔️ 동시 대결: 맞닿은 나라 쌍마다 따로 전선이 있어서, 모든 전선에서 한꺼번에 싸워요
      // (예: 중국은 남쪽에서, 러시아는 북쪽에서 동시에 공격)
      const wars = new Map();
      for (const e of front) {
        const k = [c.owner[e[0]], c.owner[e[1]]].sort().join("|");
        if (!wars.has(k)) wars.set(k, []);
        wars.get(k).push(e);
      }
      const changed = new Set();
      // 적에게 많이 둘러싸인 칸일수록 먼저 넘어가요 → 전선이 울퉁불퉁하지 않고 고르게 밀려요
      const around = (cell, who) => c.nb[cell].reduce((a, q) => a + (c.owner[q] === who ? 1 : 0), 0);
      const pickFront = (list) => {
        let best = null, bw = -1;
        for (let k = 0; k < 12; k++) {
          const e = list[Math.floor(Math.random() * list.length)];
          const ta = state.nations.get(c.owner[e[0]])?.tech || TECH_MIN, tb = state.nations.get(c.owner[e[1]])?.tech || TECH_MIN;
          const w = (Math.max(around(e[1], c.owner[e[0]]), around(e[0], c.owner[e[1]])) ** 2 + Math.random()) * (1 + Math.abs(ta - tb) / 250);
          if (w > bw) { bw = w; best = e; }
        }
        return best;
      };
      const gains = new Map(); // 이번에 누가 누구 땅을 몇 칸 가져갔는지
      const jobs = [];
      for (const [k, list] of wars) {
        const n = Math.max(1, Math.min(4, Math.round(list.length / 10)));
        for (let q = 0; q < n; q++) jobs.push(list);
      }
      d3.shuffle(jobs);
      for (const list of jobs) {
        const [i, j] = pickFront(list);
        const A = state.nations.get(c.owner[i]), B = state.nations.get(c.owner[j]);
        if (!A || !B || c.owner[i] === c.owner[j]) continue;
        // 승률·기술 차이는 반만 반영하고, 사기(기세)가 크게 흔들어요 → 약한 나라도 이길 수 있어요
        const wc = 0.5 + (winChance(A, B) - 0.5) * 0.5;
        // 기술 차이가 크게 먹혀요: 100년 앞서면 약 1.8배, 300년이면 약 6배, 500년이면 약 20배 잘 이겨요
        const techEdge = Math.exp(Math.max(-30, Math.min(30, ((A.tech || TECH_MIN) - (B.tech || TECH_MIN)) / 165)));
        const odds = (wc / (1 - wc)) * techEdge * (morale.get(A.id) / morale.get(B.id));
        const aWins = Math.random() < odds / (1 + odds);
        const [w, l, cell] = aWins ? [A, B, j] : [B, A, i];
        // 남북한 중 누가 뺏어도 대한민국 땅으로
        const taker = koreaSplitPartner(w.id) ? KOREA_ID : w.id;
        c.owner[cell] = taker;
        paintCell(cell);
        c.els[cell].classed("rw-hit", false);
        c.els[cell].node().getBoundingClientRect(); // 반짝 효과 다시 시작
        c.els[cell].classed("rw-hit", true);
        morale.set(w.id, Math.min(1.6, morale.get(w.id) + 0.01));
        changed.add(l.id);
        lastBy.set(l.id, taker);
        const gk = `${taker}>${l.id}`;
        gains.set(gk, (gains.get(gk) || 0) + 1);
      }
      // 지금 벌어지는 전쟁들을 위에 보여줘요 (전선이 긴 순서로 5개)
      if (tick % 2 === 0) {
        const top = [...wars].sort((a, b) => b[1].length - a[1].length).slice(0, 5).map(([k]) => {
          const [x, y] = k.split("|");
          const gx = (rw.g2?.get(`${x}>${y}`) || 0) + (gains.get(`${x}>${y}`) || 0);
          const gy = (rw.g2?.get(`${y}>${x}`) || 0) + (gains.get(`${y}>${x}`) || 0);
          const [a, b] = gx >= gy ? [x, y] : [y, x];
          return `${state.nations.get(a)?.name} ➜ ${state.nations.get(b)?.name}`;
        });
        $("stage-note").textContent = `동시 전쟁 ${wars.size}곳: ${top.join(" · ")}${wars.size > 5 ? " …" : ""}`;
        rw.g2 = null;
      } else rw.g2 = gains;
      // 북한은 스스로 땅을 대한민국에 조금씩 넘겨줘요
      const nk = state.nations.get(NORTH_KOREA_ID), kr = state.nations.get(KOREA_ID);
      if (nk?.alive && kr?.alive) {
        if (!rw.nkGiving) {
          rw.nkGiving = true;
          addLog(`🤝 ${flagTag(nk)}이(가) 스스로 땅을 ${flagTag(kr)}에 넘겨주기 시작했어요`);
        }
        const mine = [];
        for (let q = 0; q < c.pts.length; q++) if (c.owner[q] === NORTH_KOREA_ID) mine.push(q);
        const near = mine.filter((q) => c.nb[q].some((x) => c.owner[x] === KOREA_ID));
        for (const q of tick % 2 ? [] : (near.length ? near : mine).slice(0, 1)) {
          c.owner[q] = KOREA_ID;
          paintCell(q);
        }
        if (mine.length <= 1 && tick % 2 === 0) {
          nk.alive = false;
          nk.merged = true;
          state.alliances = state.alliances.filter(([a, b]) => a !== NORTH_KOREA_ID && b !== NORTH_KOREA_ID);
          addLog(`🇰🇷 ${flagTag(nk)}이(가) 땅을 모두 ${flagTag(kr)}에 넘겨주고 하나가 됐어요`);
        }
        changed.add(NORTH_KOREA_ID);
      }
      // 포위된 칸(이웃이 전부 한 적)은 저절로 넘어가요
      for (let q = 0; q < c.pts.length; q++) {
        const ns = c.nb[q];
        if (ns.length < 3) continue;
        const o0 = c.owner[ns[0]];
        if (o0 === c.owner[q] || friendly(o0, c.owner[q]) || !ns.every((x) => c.owner[x] === o0)) continue;
        changed.add(c.owner[q]);
        lastBy.set(c.owner[q], o0);
        c.owner[q] = o0;
        paintCell(q);
      }
      // 떨어져 나온 작은 조각(그 나라의 가장 큰 덩어리가 아닌 5칸 이하)은 둘러싼 나라에 넘어가요
      if (tick % 3 === 0) {
        const comp = new Int32Array(c.pts.length).fill(-1), comps = [];
        for (let q = 0; q < c.pts.length; q++) {
          if (comp[q] >= 0) continue;
          const o = c.owner[q], list = [q];
          comp[q] = comps.length;
          for (let h = 0; h < list.length; h++) {
            for (const x of c.nb[list[h]]) if (comp[x] < 0 && c.owner[x] === o) { comp[x] = comps.length; list.push(x); }
          }
          comps.push({ o, list });
        }
        const biggest = new Map();
        for (const k of comps) if ((biggest.get(k.o) || 0) < k.list.length) biggest.set(k.o, k.list.length);
        for (const k of comps) {
          if (k.list.length > 5 || k.list.length === biggest.get(k.o)) continue;
          const cnt = new Map();
          for (const q of k.list) for (const x of c.nb[q]) if (c.owner[x] !== k.o) cnt.set(c.owner[x], (cnt.get(c.owner[x]) || 0) + 1);
          if (!cnt.size) continue; // 바다 위 섬 조각은 그대로
          const [to] = [...cnt].sort((a, b) => b[1] - a[1])[0];
          if (friendly(to, k.o) && to !== KOREA_ID) continue;
          for (const q of k.list) {
            c.owner[q] = to;
            paintCell(q);
          }
          changed.add(k.o);
          lastBy.set(k.o, to);
        }
      }
      // 🏳️ 땅을 많이 잃은 나라는 가끔 항복해요: 대부분은 공격하던 나라에게, 근처 나라도 살짝 가져가요
      if (tick % 6 === 3) {
        const have = new Map(), taken = new Map();
        c.owner.forEach((o, q) => {
          have.set(o, (have.get(o) || 0) + 1);
          const og = c.orig[q];
          if (o !== og) {
            if (!taken.has(og)) taken.set(og, new Map());
            taken.get(og).set(o, (taken.get(og).get(o) || 0) + 1);
          }
        });
        for (const n of aliveNations()) {
          const now = have.get(n.id) || 0;
          peak.set(n.id, Math.max(peak.get(n.id) || 0, now));
          if (!now || now > peak.get(n.id) * 0.45 || Math.random() > 0.18) continue;
          if (n.id === NORTH_KOREA_ID && rw.nkGiving) continue;
          // 가장 많이 빼앗아 간 나라가 주된 공격국
          const tk = [...(taken.get(n.id) || new Map())].filter(([o]) => state.nations.get(o)?.alive && !friendly(o, n.id));
          if (!tk.length) continue;
          const main = tk.sort((a, b) => b[1] - a[1])[0][0];
          const extra = new Map();
          for (let q = 0; q < c.pts.length; q++) {
            if (c.owner[q] !== n.id) continue;
            const side = c.nb[q].map((x) => c.owner[x]).find((o) => o !== n.id && o !== main && state.nations.get(o)?.alive && !friendly(o, n.id));
            const to = side && Math.random() < 0.6 ? side : main;
            c.owner[q] = to;
            paintCell(q);
            if (to !== main) extra.set(to, (extra.get(to) || 0) + 1);
          }
          n.alive = false;
          n.surrendered = true;
          const M = state.nations.get(main);
          M.wins++;
          state.alliances = state.alliances.filter(([a, b]) => a !== n.id && b !== n.id);
          const others = [...extra.keys()].map((o) => flagTag(state.nations.get(o))).join(", ");
          addLog(`🏳️ ${flagTag(n)} 항복! 땅은 대부분 ${flagTag(M)}에게${others ? `, 일부는 ${others}에게` : ""} 넘어가요`);
          SOUND.sfx.final();
        }
      }
      // 칸이 하나도 없는 나라는 멸망
      for (const id of changed) {
        const n = state.nations.get(id);
        if (!n.alive || c.owner.includes(id)) continue;
        n.alive = false;
        const by = state.nations.get(lastBy.get(id)) || aliveNations()[0];
        by.wins++;
        state.alliances = state.alliances.filter(([a, b]) => a !== id && b !== id);
        addLog(`💀 ${flagTag(n)} 멸망! 마지막 땅을 잃었어요`);
        SOUND.sfx.final();
      }
      if (tick % 3 === 0 || changed.size) {
        syncOwnersFromCells();
        drawRealLabels();
        if (tick % 3 === 0) renderInfo();
      }
      await step(wait(450));
    }
    syncOwnersFromCells();
  }

  async function runGame(token) {
    const step = makeStep(token);
    try {
      await step(zoomToNations(aliveNations().map((n) => n.id), 900));
      await step(showIntro());
      if (realWar) await runRealWar(step);
      while (aliveNations().length > 1 && !isJointWin()) {
        await playTurn(step);
      }
      if (rw.cells) {
        clearCells();
        paintAll();
      }
      const left = reviveFixedPartners(aliveNations());
      left.length > 1 ? showJointVictory(left) : showVictory(left[0]);
    } catch (err) {
      if (err !== ABORT) throw err;
    }
  }

  async function playTurn(step) {
    state.turn++;
    updateHud();
    clearFx();
    setFocus([]);

    const alive = aliveNations();
    // 현실 전쟁: 결승전 안내도 룰렛도 없이 바로 전쟁 (보통 모드는 결승전 안내 + 룰렛 그대로)
    if (realWar) {
      const kS = state.nations.get(KOREA_ID), kN = state.nations.get(NORTH_KOREA_ID);
      const sides = alive.filter((n) => !(n === kN && kS?.alive));
      const a = sides[0], b = sides.find((n) => n !== a && !friendly(a.id, n.id));
      if (a && b) return finalBattle(step, [a, b]);
    }
    await checkFinalDuel(step);

    // 1) 이번 차례 나라 뽑기
    return playTurnRest(step, alive);
  }

  async function finalBattle(step, [a, b]) {
    const crewOf = (n) => (n.id === KOREA_ID && state.nations.get(NORTH_KOREA_ID)?.alive ? [KOREA_ID, NORTH_KOREA_ID] : [n.id]);
    const all = [...crewOf(a), ...crewOf(b)];
    showStage("⚔️ 전쟁", `${a.id === KOREA_ID && all.length > 2 ? MERGED_KOREA_NAME : a.name} vs ${b.id === KOREA_ID && all.length > 2 ? MERGED_KOREA_NAME : b.name}`, false);
    setFocus(all);
    await step(zoomToNations(all, 1000));
    drawLine(a.id, b.id, "battle-line");
    setAngry(all, true);
    SOUND.sfx.war();
    lookAt(a.id, anchorOf(b.id));
    lookAt(b.id, anchorOf(a.id));
    await step(wait(1400));
    const p = winChance(a, b);
    const [winner, loser] = Math.random() < p ? [a, b] : [b, a];
    // 남북한 쪽이 지면 둘 다 탈락
    const losers = crewOf(loser).map((id) => state.nations.get(id));
    for (const l of losers) conquer(winner, l);
    SOUND.sfx.conquer();
    $("stage-note").textContent = `${winner.name} 승리!`;
    addLog(`⚔️ 전쟁: ${flagTag(a)} vs ${flagTag(b)}<br>🏳️ ${flagTag(winner)} 승리`);
    renderInfo();
    updateHud();
    await step(wait((SPREAD_MS / Math.sqrt(state.speed)) * state.speed + 500));
    lookAt(winner.id, null);
  }

  async function checkFinalDuel(step) {
    // 0) 나라 2개만 남으면 결승전!
    const alive = aliveNations();
    if (alive.length === 2 && !state.finalShown && !friendly(alive[0].id, alive[1].id)) {
      state.finalShown = true;
      await step(showFinalDuel(alive[0], alive[1]));
    }
    // 남북한이 둘 다 살아서 한 나라와 남으면, 대조선공화국으로 결승전!
    const kS = state.nations.get(KOREA_ID), kN = state.nations.get(NORTH_KOREA_ID);
    const foe = alive.filter((n) => n !== kS && n !== kN);
    if (alive.length === 3 && kS?.alive && kN?.alive && foe.length === 1 && !state.finalShown && !friendly(foe[0].id, KOREA_ID)) {
      state.finalShown = true;
      const kr = { id: KOREA_ID, ids: [KOREA_ID, NORTH_KOREA_ID], name: MERGED_KOREA_NAME, a2: kS.a2, a2b: kN.a2, en: "NORTH, SOUTH KOREA" };
      await step(showFinalDuel(kr, foe[0]));
    }
  }

  async function playTurnRest(step, alive) {
    // 1) 이번 차례 나라 뽑기
    // 남북한은 합체! 둘 다 살아 있으면 룰렛에서 한 칸("대조선공화국")으로 같이 움직여요 (눈·국기는 따로)
    const { koreaBoth, pool, segs } = turnSegs(alive);
    const ai = await step(spinWheel("이번 차례는?", segs, `${pool.length}개 중 하나`));
    const actor = pool[ai];
    await step(wait(600));

    // 2) 그 나라로 확대
    const crew = koreaBoth && actor.id === KOREA_ID ? [KOREA_ID, NORTH_KOREA_ID] : [actor.id];
    setFocus(crew);
    await step(zoomToNations(crew, 1100));

    // 3) 행동 룰렛: 전쟁 / 동맹 / 식민지 풀어주기 / 파워 업 / 파워 다운
    const forcedWar = state.allianceStreak >= MAX_ALLIANCE_STREAK;
    const colonies = landsOf(actor.id).filter((tid) => tid !== actor.id);
    // 이미 동맹인 나라와는 다시 동맹할 수 없어요
    const allyPool = alive.filter((n) => n.id !== actor.id && !isAllied(actor.id, n.id) && !isFixedPair([actor.id, n.id]));
    const noAlly = forcedWar || !allyPool.length || realPower;
    const noWar = !warTargets(actor).length;
    const acts = ACTIONS.filter(
      (x) => x.weight > 0 && !(noAlly && x.key === "ally") && !(x.key === "free" && !colonies.length) && !(noWar && x.key === "war")
    );
    const total = acts.reduce((sum, x) => sum + x.weight, 0);
    const kindSegs = acts.map((x) => ({ ...x, sub: `${Math.round((x.weight / total) * 100)}%` }));
    const notes = [];
    if (forcedWar) notes.push(`동맹은 연속 ${MAX_ALLIANCE_STREAK}번까지만!`);
    else if (state.allianceStreak) notes.push(`지금까지 동맹 연속 ${state.allianceStreak}번 (최대 ${MAX_ALLIANCE_STREAK}번)`);
    else if (realPower) notes.push("실제 군사력 모드라 동맹은 없어요");
    else if (!allyPool.length) notes.push("모든 나라와 이미 동맹이라 동맹은 없어요");
    if (!colonies.length) notes.push("식민지가 없어서 풀어주기는 없어요");
    if (noWar) notes.push("공격할 수 있는 나라가 없어서 전쟁은 없어요");
    const ki = await step(spinWheel(`${actor.name}: 무엇이 나올까?`, kindSegs, notes.join(" · ")));
    const kind = acts[ki].key;
    await step(wait(600));

    const others = alive.filter((n) => n.id !== actor.id);

    if (kind === "free") return freeColony(step, actor, colonies);
    if (kind === "up") return powerUp(step, actor);
    if (kind === "down") return powerDown(step, actor, others, alive);

    if (kind === "ally") {
      // 4-a) 동맹: 룰렛으로 동맹국 뽑기
      const oi = await step(spinWheel(`${actor.name}의 동맹국은?`, nationSegs(allyPool), "이미 동맹인 나라는 빠져요"));
      const ally = allyPool[oi];
      state.allianceStreak++;
      const chained = addAlliance(actor.id, ally.id);
      drawLine(actor.id, ally.id, "ally-line");
      SOUND.sfx.alliance();
      setFocus([actor.id, ally.id]);
      lookAt(actor.id, anchorOf(ally.id));
      lookAt(ally.id, anchorOf(actor.id));
      await step(zoomToNations([actor.id, ally.id], 1000));
      addLog(`🤝 ${flagTag(actor)} 와(과) ${flagTag(ally)} 동맹!`);
      logChained(chained);
      $("stage-note").textContent = "동맹을 맺었어요!";
      renderInfo();
      await step(wait(1400));
      lookAt(actor.id, null);
      lookAt(ally.id, null);
      return;
    }

    // 4-b) 전쟁: 화살표로 상대 정하기
    state.allianceStreak = 0;
    await step(zoomToNations(alive.map((n) => n.id), 900));
    // 같은 팀, 남북한은 서로 공격하지 않아요
    const targets = warTargets(actor);
    const targetId = await step(spinArrow(actor.id, targets.map((n) => n.id)));
    const target = state.nations.get(targetId);
    drawLine(actor.id, target.id, "battle-line", arrowHit);
    setAngry([actor.id, target.id], true);
    SOUND.sfx.war();
    lookAt(actor.id, anchorOf(target.id));
    lookAt(target.id, anchorOf(actor.id));
    setFocus([actor.id, target.id]);
    await step(wait(500));
    await step(zoomToNations([actor.id, target.id], 1000));

    // 5) 승부 룰렛
    const p = winChance(actor, target);
    const pct = (x) => `${Math.round(x * 100)}%`;
    const note =
      Math.abs(p - 0.5) < 0.005
        ? "50 : 50 승부!"
        : actor.rate !== target.rate || actor.boost || target.boost
          ? `정한 승률 ${actor.rate}% vs ${target.rate}%` +
            (actor.wins || target.wins ? " (+ 이긴 횟수 보너스)" : "") +
            (actor.boost || target.boost ? " (+ 파워 업/다운)" : "")
          : "많이 이긴 나라가 조금 더 유리해요";
    const allyNote = isAllied(actor.id, target.id) ? " (동맹국끼리 전쟁!)" : "";
    const bi = await step(
      spinWheel(
        "승부!",
        [
          { a2: actor.a2, label: actor.name, sub: pct(p), weight: p, color: "#ff8a6b" },
          { a2: target.a2, label: target.name, sub: pct(1 - p), weight: 1 - p, color: "#6fa8ff" },
        ],
        note + allyNote
      )
    );
    const winner = bi === 0 ? actor : target;
    const loser = bi === 0 ? target : actor;
    await step(wait(500));

    // 6) 진 나라 땅을 이긴 나라 국기로
    conquer(winner, loser);
    SOUND.sfx.conquer();
    $("stage-note").textContent = `${winner.name} 승리! ${loser.name}의 땅이 ${winner.name} 땅이 됐어요`;
    addLog(
      `⚔️ ${flagTag(actor)} → ${flagTag(target)}${allyNote}<br>🏳️ ${flagTag(winner)} 승리, ${flagTag(loser)} 탈락`
    );
    renderInfo();
    updateHud();
    await step(wait((SPREAD_MS / Math.sqrt(state.speed)) * state.speed + 500)); // 땅이 다 퍼질 때까지 기다려요
    lookAt(winner.id, null);
    setAngry([actor.id, target.id], false);
  }

  // 🕊️ 식민지 풀어주기: 룰렛으로 고른 땅이 독립해서 다시 게임에 참가해요
  async function freeColony(step, actor, colonies) {
    state.allianceStreak = 0;
    const segs = colonies.map((tid, i) => {
      const t = territories.get(tid);
      return { id: tid, a2: t.a2, label: t.name, weight: 1, color: WHEEL_COLORS[i % WHEEL_COLORS.length] };
    });
    const ci = colonies.length > 1 ? await step(spinWheel(`${actor.name}: 어느 식민지를 풀어줄까?`, segs)) : 0;
    const tid = colonies[ci];
    const t = territories.get(tid);
    let n = state.nations.get(tid);
    if (n) {
      n.alive = true;
      n.boost = 0;
    } else {
      // 미리 차지했던 땅은 새 나라로 참가해요
      n = { id: tid, a2: t.a2, name: t.name, wins: 0, alive: true, rate: rateOf(tid), team: 0, boost: 0 };
      state.nations.set(tid, n);
    }
    state.split.delete(tid);
    state.owner.set(tid, tid);
    if (aliveNations().length > 2) state.finalShown = false;
    paint(t);
    paintEmpires();
    SOUND.sfx.alliance();
    setFocus([actor.id, tid]);
    await step(zoomToNations([actor.id, tid], 1000));
    t.el.classed("flash", true);
    setTimeout(() => t.el.classed("flash", false), 1000);
    addLog(`🕊️ ${flagTag(actor)} 이(가) ${flagTag(n)} 을(를) 풀어줬어요! ${n.name} 독립`);
    $("stage-note").textContent = `${n.name} 독립! 다시 게임에 참가해요`;
    renderInfo();
    updateHud();
    await step(wait(1600));
  }

  // ✨ 탈락한 나라 부활: 원래 땅을 돌려받고 다시 참가해요 (승리 수·파워는 처음부터)
  function reviveNation(id) {
    const n = state.nations.get(id);
    if (!n || n.alive || state.phase !== "game") return;
    n.alive = true;
    n.wins = 0;
    n.boost = 0;
    state.split.delete(id);
    state.owner.set(id, id);
    if (aliveNations().length > 2) state.finalShown = false;
    const t = territories.get(id);
    paint(t);
    paintEmpires();
    t.el.classed("flash", true);
    setTimeout(() => t.el.classed("flash", false), 1000);
    SOUND.sfx.alliance();
    addLog(`✨ ${flagTag(n)} 부활! 원래 땅을 돌려받고 다시 참가해요`);
    renderInfo();
    updateHud();
  }

  function boostText(n) {
    const b = Math.round((n.boost || 0) * 100);
    return b ? ` (파워 ${b > 0 ? "+" : ""}${b}%p)` : "";
  }

  // 💪 내 나라 +20% 파워
  async function powerUp(step, actor) {
    state.allianceStreak = 0;
    actor.boost = (actor.boost || 0) + POWER_STEP;
    SOUND.sfx.pick();
    addLog(`💪 ${flagTag(actor)} 파워 +20%p! 지금 승률 ${Math.round(powerOf(actor) * 100)}%`);
    $("stage-note").textContent = `${actor.name} 파워 업! 지금 승률 ${Math.round(powerOf(actor) * 100)}%${boostText(actor)}`;
    renderInfo();
    await step(wait(1600));
  }

  // 🔻 다른 나라 -20% 파워: 화살표가 가리키는 나라가 약해져요
  async function powerDown(step, actor, others, alive) {
    state.allianceStreak = 0;
    await step(zoomToNations(alive.map((n) => n.id), 900));
    const foes = others.filter((n) => !friendly(actor.id, n.id));
    const pool = foes.length ? foes : others;
    const targetId = await step(spinArrow(actor.id, pool.map((n) => n.id), "그 나라 파워가 20% 줄어요"));
    const target = state.nations.get(targetId);
    target.boost = (target.boost || 0) - POWER_STEP;
    SOUND.sfx.war();
    lookAt(actor.id, anchorOf(target.id));
    setFocus([actor.id, target.id]);
    await step(zoomToNations([target.id], 1000));
    addLog(`🔻 ${flagTag(actor)} 의 화살표! ${flagTag(target)} 파워 -20%p, 지금 승률 ${Math.round(powerOf(target) * 100)}%`);
    $("stage-note").textContent = `${target.name} 파워 다운! 지금 승률 ${Math.round(powerOf(target) * 100)}%${boostText(target)}`;
    renderInfo();
    await step(wait(1600));
    lookAt(actor.id, null);
  }

  // 남북한 중 한 나라가 이기고 다른 한 나라도 살아 있으면, 진 나라 땅은 왼쪽(북한)·오른쪽(대한민국)으로 반반
  function koreaSplitPartner(winnerId) {
    const pair = FIXED_ALLIANCES.find((p) => p.includes(winnerId));
    if (!pair) return null;
    const other = state.nations.get(pair[0] === winnerId ? pair[1] : pair[0]);
    return other && other.alive ? other.id : null;
  }

  function setSplit(tid, N, S) {
    if (N === S) {
      state.split.delete(tid);
      state.owner.set(tid, S);
    } else {
      state.split.set(tid, { N, S });
      state.owner.set(tid, S);
    }
  }

  function conquer(winner, loser) {
    const lost = landsOf(loser.id);
    const partner = koreaSplitPartner(winner.id);
    for (const tid of lost) {
      const sp = state.split.get(tid);
      if (sp) setSplit(tid, sp.N === loser.id ? winner.id : sp.N, sp.S === loser.id ? winner.id : sp.S);
      // 남북한 중 누가 이겨도 땅은 반으로 쪼개지 않고 전부 대한민국 땅이 돼요
      else state.owner.set(tid, partner ? KOREA_ID : winner.id);
    }
    // 진 나라가 왼쪽 반만 가진 땅도 넘어가요
    for (const [tid, sp] of [...state.split]) {
      if (sp.N === loser.id) setSplit(tid, winner.id, sp.S);
    }
    // 전쟁 기록 다음에 보이게 조금 뒤에 적어요
    if (partner) {
      const msg = `🇰🇷 ${flagTag(loser)} 땅은 전부 ${flagTag(state.nations.get(KOREA_ID))} 땅이 돼요`;
      queueMicrotask(() => addLog(msg));
    }
    loser.alive = false;
    winner.wins++;
    state.alliances = state.alliances.filter(([a, b]) => a !== loser.id && b !== loser.id);
    paint(territories.get(loser.id));
    spreadConquest(partner ? state.nations.get(KOREA_ID) : winner, lost);
  }

  // 정복한 땅이 왼쪽부터 오른쪽까지 4초에 걸쳐 이긴 나라 국기(색)로 차지돼요
  const SPREAD_MS = 4000; // 땅을 차지하는 시간 (보통 속도에서 4초)
  let spreadSeq = 0;
  function spreadConquest(winner, lost) {
    const ms = SPREAD_MS / Math.sqrt(state.speed); // 빠르게 해도 너무 빨라지지 않게
    const tok = state.runId;
    const id = `spread-${++spreadSeq}`;
    // 진 땅 전체를 덮는 국기 하나
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const tid of lost) {
      const b = territories.get(tid).bounds;
      x0 = Math.min(x0, b[0][0]); y0 = Math.min(y0, b[0][1]);
      x1 = Math.max(x1, b[1][0]); y1 = Math.max(y1, b[1][1]);
    }
    const all = [[x0, y0], [x1, y1]];
    const color = customColors[winner.id];
    let fill = color;
    if (!color) {
      const pat = defs.append("pattern").attr("id", id).attr("patternUnits", "userSpaceOnUse")
        .attr("x", x0).attr("y", y0).attr("width", Math.max(1, x1 - x0)).attr("height", Math.max(1, y1 - y0));
      setFlag(pat.append("image").attr("preserveAspectRatio", "none"), all, winner.a2);
      fill = `url(#${id})`;
    }
    // 왼쪽 끝에서 오른쪽 끝으로 한 줄로 밀고 가요 (여기저기 흩어지지 않게)
    const clip = defs.append("clipPath").attr("id", `${id}-c`);
    const rect = clip.append("rect").attr("x", x0 - 1).attr("y", y0 - 1).attr("width", 0).attr("height", y1 - y0 + 2);
    const made = [clip];
    for (const tid of lost) {
      const t = territories.get(tid);
      made.push(gOver.append("path").attr("class", "spread").attr("d", t.el.attr("d"))
        .attr("fill", fill).attr("clip-path", `url(#${id}-c)`));
    }
    rect.transition().duration(ms).ease(d3.easeLinear).attr("width", x1 - x0 + 2);
    setTimeout(() => {
      made.forEach((m) => m.remove());
      defs.select(`#${id}`).remove();
      if (tok !== state.runId) return;
      for (const tid of lost) paint(territories.get(tid));
      paintEmpires();
    }, ms + 60);
  }

  // ───────────────────────── 화면 정보 ─────────────────────────
  function updateHud() {
    $("hud-turn").textContent = rw.cells ? `📅 ${rw.year || 2000}년` : `${state.turn}턴`;
    const alive = aliveNations();
    $("hud-left").textContent =
      state.finalShown && alive.length === 2 && !rw.cells
        ? `🏆 FINAL DUEL · ${alive[0].name} vs ${alive[1].name}`
        : `남은 나라 ${alive.length}`;
  }

  function renderInfo() {
    const list = [...state.nations.values()]
      .map((n) => ({ n, lands: landsOf(n.id).length }))
      .sort((a, b) => b.n.alive - a.n.alive || b.lands - a.lands || b.n.wins - a.n.wins);
    $("ranking").innerHTML = list
      .map(
        ({ n, lands }, i) =>
          `<li class="${n.alive ? "" : "out"}"><span class="num">${i + 1}</span>` +
          `<img class="flag-sm" src="${FLAG(n.a2)}" alt=""><span class="name">${n.name}</span>${teamBadge(n.team)}` +
          `<span class="stat">땅 ${lands} · 승 ${n.wins} · ${realWar ? `🔬${(n.tech || TECH_MIN).toLocaleString()} · ` : ""}${n.boost > 0 ? "💪" : n.boost < 0 ? "🔻" : ""}${Math.round(powerOf(n) * 100)}%</span>` +
          (!n.alive && state.phase === "game"
            ? `<button class="btn small revive-btn" data-revive="${n.id}" title="원래 땅을 돌려받고 다시 참가해요">✨ 부활</button>`
            : "") +
          `</li>`
      )
      .join("");
    $("alliances").innerHTML = state.alliances.length
      ? state.alliances
          .map(([a, b]) => `<li>${flagTag(state.nations.get(a))} 🤝 ${flagTag(state.nations.get(b))}</li>`)
          .join("")
      : `<li class="muted">아직 없어요</li>`;
  }

  function addLog(html) {
    const li = document.createElement("li");
    li.innerHTML = `<span class="t">${state.turn ? `${state.turn}턴` : "시작"}</span><span>${html}</span>`;
    $("log").prepend(li);
  }

  function setVictoryFlags(list) {
    // 우승한 나라의 땅 모양에 국기를 그려 보여줘요 (땅이 없으면 국기만)
    const box = $("victory-flags");
    box.innerHTML = "";
    for (const n of list.slice(0, 8)) {
      const svgEl = d3.select(box).append("svg").attr("class", "victory-shape").attr("aria-label", n.name);
      if (!drawShapeInto(svgEl, n)) {
        svgEl.remove();
        d3.select(box).append("img").attr("src", FLAG(n.a2)).attr("alt", n.name);
      }
    }
    $("victory-flags").classList.toggle("many", list.length > 2);
  }

  function showJointVictory(list) {
    recordChampions(list.map((n) => n.id));
    state.phase = "over";
    renderInfo(); // 부활 버튼 숨기기
    clearFx();
    setFocus(list.map((n) => n.id));
    setVictoryFlags(list);
    const team = teamOf(list[0].id);
    const oneTeam = team && list.every((n) => teamOf(n.id) === team);
    const names = list.map((n) => n.name).join(" & ");
    const koreaPair = list.length === 2 && list.every((n) => n.id === KOREA_ID || n.id === NORTH_KOREA_ID);
    $("victory-title").textContent = oneTeam ? `${team}팀 승리!`
      : koreaPair ? `${MERGED_KOREA_NAME} ${state.area || "세계"} 통일!` : `${names} 공동 승리!`;
    const wins = list.reduce((sum, n) => sum + n.wins, 0);
    $("victory-sub").textContent =
      (oneTeam ? `${names} · ` : "") +
      `${state.turn}턴 만에 ${state.nations.size}개 나라를 함께 하나로 만들었어요 (승리 ${wins}번)`;
    addLog(`🏆 ${oneTeam ? `${team}팀 ` : ""}${list.map(flagTag).join(" & ")} ${oneTeam ? "승리" : "공동 승리"}!`);
    $("victory").hidden = false;
    SOUND.sfx.victory();
    zoomToNations(list.map((n) => n.id), 1200);
  }

  function showVictory(n) {
    state.phase = "over";
    recordChampions([n.id]);
    renderInfo(); // 부활 버튼 숨기기
    clearFx();
    setFocus([]);
    setVictoryFlags([n]);
    $("victory-title").textContent = `${n.name} ${state.area || "세계"} 통일!`;
    $("victory-sub").textContent = `${state.turn}턴 만에 ${state.nations.size}개 나라를 하나로 만들었어요 (승리 ${n.wins}번)`;
    $("victory").hidden = false;
    SOUND.sfx.victory();
    zoomToNations([n.id], 1200);
  }

  // ───────────────────────── 설정 화면 ─────────────────────────
  function renderContinentButtons() {
    const box = $("continent-buttons");
    box.innerHTML = "";
    const playable = [...territories.values()].filter((t) => t.playable);
    const groups = Object.keys(CONTINENTS).map((code) => ({
      code,
      label: CONTINENTS[code],
      ids: playable.filter((t) => t.cont === code).map((t) => t.id),
    }));
    groups.push({ code: "ALL", label: "🌏 전 세계", ids: playable.map((t) => t.id) });

    for (const g of groups) {
      const btn = document.createElement("button");
      btn.className = "continent-btn" + (g.code === "ALL" ? " all" : "");
      const on = g.ids.filter((id) => state.selected.has(id)).length;
      btn.classList.toggle("on", on === g.ids.length);
      btn.classList.toggle("partial", on > 0 && on < g.ids.length);
      btn.innerHTML = `${g.label}<small>${on ? `${on} / ` : ""}${g.ids.length}개 나라</small>`;
      btn.onclick = () => {
        const all = g.ids.every((id) => state.selected.has(id));
        for (const id of g.ids) all ? state.selected.delete(id) : state.selected.add(id);
        refreshSetup();
      };
      box.appendChild(btn);
    }
    // 📍 지역 버튼 (서아시아, 북유럽 등)
    for (const [boxId, groups] of [["region-buttons", REGIONS], ["sea-buttons", SEAS], ["empire-buttons", EMPIRES]]) {
    const rbox = $(boxId);
    rbox.innerHTML = "";
    for (const [name, list] of Object.entries(groups)) {
      const ids = list.filter((id) => territories.get(id)?.playable);
      const on = ids.filter((id) => state.selected.has(id)).length;
      const btn = document.createElement("button");
      btn.className = "region-btn" + (on === ids.length ? " on" : on ? " partial" : "");
      btn.innerHTML = `${name}<small>${ids.length}</small>`;
      btn.onclick = () => {
        const all = ids.every((id) => state.selected.has(id));
        for (const id of ids) all ? state.selected.delete(id) : state.selected.add(id);
        refreshSetup();
        if (!all) zoomToNations(ids, 900);
      };
      rbox.appendChild(btn);
    }
    }
  }

  function renderRealPower() {
    const btn = $("btn-real-power");
    btn.classList.toggle("on", realPower);
    btn.textContent = realPower ? "⚔️ 실제 군사력 모드 켜짐 (끄려면 누르기)" : "⚔️ 실제 군사력으로 하기";
    $("real-power-note").textContent = realPower
      ? "승률이 Global Firepower 2026 군사력 순위대로 정해져요 (1위 95% → 145위 10%, 순위 없는 나라 5%). 동맹은 없어요 (남북한만 동맹)"
      : "";
  }

  function toggleRealPower() {
    realPower = !realPower;
    try {
      localStorage.setItem(MIL_KEY, realPower ? "1" : "0");
    } catch {
      /* 무시 */
    }
    renderRealPower();
    refreshSetup();
  }

  // ───────────────────────── 🧊 3D 모드 ─────────────────────────
  // 지도를 비스듬히 눕히고, 나라마다 국기·눈이 그려진 컨트리볼이 서 있어요. 셀수록 강한 총!
  // 🎖️ 현실적 전쟁 모드
  const REALWAR_KEY = "hjworldwar.realwar";
  let realWar = (() => {
    try {
      return localStorage.getItem(REALWAR_KEY) === "1";
    } catch {
      return false;
    }
  })();
  // 나라마다 정해지는 차분한 단색 (국기 대신)
  // 게임에 나온 나라끼리는 서로 잘 구분되는 색을 차례로 줘요
  const REAL_PALETTE = ["#c46a6a", "#7096c4", "#d4b868", "#86b273", "#a487c0", "#d28f5e", "#6db5b1", "#c282a6", "#a3a65e", "#7f8fd0",
    "#d27d86", "#5fa383", "#b89472", "#93b8d8", "#d1c46e", "#b07a6c", "#7f9fbd", "#c4a0d0", "#7fae5c", "#dea0a0"]; // 전략 게임 지도 같은 부드러운 색
  const realColorMap = new Map();
  function assignRealColors(ids) {
    realColorMap.clear();
    [...ids].forEach((id, i) => {
      if (i < REAL_PALETTE.length) realColorMap.set(id, REAL_PALETTE[i]);
    });
  }
  function realColor(id) {
    if (realColorMap.has(id)) return realColorMap.get(id);
    let h = 0;
    for (const c of String(id)) h = (h * 31 + c.charCodeAt(0)) % 360;
    h = (h * 47) % 360;
    return `hsl(${h}, 32%, ${44 + (h % 3) * 6}%)`;
  }
  function setRealWar(on) {
    realWar = on;
    try {
      localStorage.setItem(REALWAR_KEY, on ? "1" : "0");
    } catch {
      /* 무시 */
    }
    mapArea.classList.toggle("realwar", on);
    SOUND.setSerious(on); // 효과음은 그대로, 배경음만 진지하게
    $("btn-real").classList.toggle("on", on);
    $("btn-real").textContent = on ? "🎖️ 현실 전쟁 켜짐" : "🎖️ 현실 전쟁";
    paintAll();
    if (state.phase === "setup") refreshSetup();
    else renderInfo();
  }
  // 기술 연도: 최소 2000년 ~ 최대 3000년 (승률이 높을수록 앞선 기술, 이기면 발전)
  const TECH_MIN = 2000, TECH_MAX = 3000;
  const KOREA_TECH_MAX = 100000000; // 대한민국은 언제나 1억 년 기술
  const techMax = (id) => (id === KOREA_ID ? KOREA_TECH_MAX : TECH_MAX);
  const clampTech = (y, id) => Math.round(Math.min(techMax(id), Math.max(TECH_MIN, y)));
  // 나라마다 기술 연도를 직접 정할 수도 있어요 (비우면 승률에 맞춰 자동)
  const TECHS_KEY = "hjworldwar.techs";
  const customTechs = (() => {
    try {
      const v = JSON.parse(localStorage.getItem(TECHS_KEY) || "{}");
      return v && typeof v === "object" ? v : {};
    } catch {
      return {};
    }
  })();
  function setTech(id, value) {
    if (value === "" || value == null) delete customTechs[id];
    else customTechs[id] = clampTech(Number(value), id);
    try {
      localStorage.setItem(TECHS_KEY, JSON.stringify(customTechs));
    } catch {
      /* 무시 */
    }
    return customTechs[id];
  }
  // 기술은 언제나 2000년에서 시작해요 (대한민국은 언제나 1억 년). 직접 정한 나라는 그 연도로
  function startTech(rate, id) {
    if (id === KOREA_ID) return KOREA_TECH_MAX;
    if (customTechs[id]) return customTechs[id];
    return TECH_MIN;
  }
  // 나라 본명 라벨 (본토를 가진 나라만, 땅 크기에 맞춰 글씨 크기)
  function drawRealLabels() {
    if (!gLabels) return;
    const list = [];
    if (realWar && state.phase === "game") {
      for (const n of state.nations.values()) {
        if (!n.alive) continue;
        let best = null;
        for (const [tid, o] of state.owner) {
          if (o !== n.id) continue;
          const t = territories.get(tid);
          if (t && t.anchor && (!best || t.size > best.size)) best = t;
        }
        if (!best) continue;
        const fs0 = Math.min(14, Math.max(2.2, best.size * 0.09));
        let place = { x: best.anchor[0], y: best.anchor[1], fs: fs0, ang: 0 };
        // 히 상병(전략 게임 지도) 느낌: 나라 땅 모양을 따라 비스듬히, 땅 크기만큼 큰 글씨
        if (rw.cells) {
          const c = rw.cells, idx = [];
          c.owner.forEach((o, i) => o === n.id && idx.push(i));
          if (idx.length) {
            const mx = idx.reduce((a, i) => a + c.pts[i][0], 0) / idx.length, my = idx.reduce((a, i) => a + c.pts[i][1], 0) / idx.length;
            let sxx = 0, syy = 0, sxy = 0;
            for (const i of idx) {
              const dx = c.pts[i][0] - mx, dy = c.pts[i][1] - my;
              sxx += dx * dx; syy += dy * dy; sxy += dx * dy;
            }
            sxx /= idx.length; syy /= idx.length; sxy /= idx.length;
            let ang = (0.5 * Math.atan2(2 * sxy, sxx - syy) * 180) / Math.PI;
            ang = Math.max(-35, Math.min(35, ang));
            const major = (sxx + syy) / 2 + Math.sqrt(((sxx - syy) / 2) ** 2 + sxy * sxy);
            const L = 3.4 * Math.sqrt(major) + rw.S * 2;
            const nm = (OFFICIAL_NAMES[n.id] || n.name).length;
            const at = idx.reduce((b, i) => (Math.hypot(c.pts[i][0] - mx, c.pts[i][1] - my) < Math.hypot(c.pts[b][0] - mx, c.pts[b][1] - my) ? i : b), idx[0]);
            place = { x: c.pts[at][0], y: c.pts[at][1], fs: Math.max(2, Math.min(48, L / (nm * 1.25))), ang };
          }
        }
        list.push({ n, t: best, place });
      }
    }
    // 차지한 땅에도 누가 차지했는지 이름을 써요
    const occ = [];
    if (realWar && rw.cells) {
      const c = rw.cells, groups = new Map();
      c.tid.forEach((tid, i) => {
        const o = c.owner[i];
        if (o === c.orig[i] || o === KOREA_ID) return; // 태극기 땅은 이름 없이도 알아볼 수 있어요
        const k = `${tid}|${o}`;
        if (!groups.has(k)) groups.set(k, []);
        groups.get(k).push(i);
      });
      for (const [k, idx] of groups) {
        if (idx.length < 6) continue;
        const n = state.nations.get(k.split("|")[1]);
        if (!n || !n.alive) continue;
        const mx = idx.reduce((a, i) => a + c.pts[i][0], 0) / idx.length, my = idx.reduce((a, i) => a + c.pts[i][1], 0) / idx.length;
        const at = idx.reduce((b, i) => (Math.hypot(c.pts[i][0] - mx, c.pts[i][1] - my) < Math.hypot(c.pts[b][0] - mx, c.pts[b][1] - my) ? i : b), idx[0]);
        occ.push({ key: k, n, x: c.pts[at][0], y: c.pts[at][1], fs: Math.min(5, Math.max(1.6, Math.sqrt(idx.length) * rw.S * 0.18)) });
      }
    }
    const os = gLabels.selectAll("text.occ-label").data(occ, (d) => d.key);
    os.exit().remove();
    os.enter().append("text").attr("class", "real-label occ-label").merge(os)
      .attr("x", (d) => d.x).attr("y", (d) => d.y).attr("font-size", (d) => d.fs).attr("stroke-width", (d) => d.fs * 0.22)
      .text((d) => `🚩${d.n.name}`);
    const sel = gLabels.selectAll("text.real-label:not(.occ-label)").data(list, (d) => d.n.id);
    sel.exit().remove();
    const ent = sel.enter().append("text").attr("class", "real-label");
    ent.append("tspan").attr("class", "nm");
    ent.append("tspan").attr("class", "tech");
    gLabels.selectAll("text.real-label:not(.occ-label)").each(function (d) {
      const { x, y, fs, ang } = d.place;
      const name = OFFICIAL_NAMES[d.n.id] || d.n.name;
      const el = d3.select(this).attr("x", 0).attr("y", 0).attr("transform", `translate(${x},${y}) rotate(${ang.toFixed(1)})`)
        .attr("font-size", fs).attr("stroke-width", fs * 0.08);
      el.select(".nm").text(d.n.id === KOREA_ID && customNames[KOREA_ID] ? d.n.name : name);
      const tf = Math.max(1.6, Math.min(8, fs * 0.38));
      el.select(".tech").attr("x", 0).attr("dy", fs * 0.55 + tf).attr("font-size", tf).text(`🔬 ${(d.n.tech || TECH_MIN).toLocaleString()}년`);
    });
  }

  const MODE3D_KEY = "hjworldwar.mode3d";
  let mode3d = (() => {
    try {
      return localStorage.getItem(MODE3D_KEY) === "1";
    } catch {
      return false;
    }
  })();
  // 파워(이길 확률)에 따라 총이 세져요: 권총 → 소총 → 기관총 → 바주카 → 메가 캐논
  const GUNS = [
    { min: 0, w: 1.1, svg: '<rect x="0" y="4" width="14" height="5" rx="1" fill="#555"/><rect x="2" y="8" width="4" height="7" rx="1" fill="#6b4a2b"/>' },
    { min: 0.4, w: 1.7, svg: '<rect x="0" y="5" width="30" height="4" rx="1" fill="#444"/><rect x="4" y="8" width="5" height="6" fill="#444"/><path d="M-6 5h8v7h-8z" fill="#7a5230"/>' },
    { min: 0.6, w: 2.1, svg: '<rect x="0" y="3" width="34" height="7" rx="2" fill="#333"/><rect x="34" y="5" width="8" height="3" fill="#222"/><rect x="10" y="10" width="5" height="9" fill="#a08a2c"/><path d="M-6 4h7v8h-7z" fill="#333"/>' },
    { min: 0.8, w: 2.4, svg: '<rect x="-4" y="1" width="46" height="11" rx="5" fill="#4b6b3a"/><circle cx="44" cy="6.5" r="6.5" fill="#2e4424"/><path d="M44 2l9 4.5-9 4.5z" fill="#e24b33"/><rect x="12" y="12" width="5" height="6" fill="#333"/>' },
    { min: 0.95, w: 2.8, svg: '<rect x="-6" y="-1" width="56" height="15" rx="7" fill="#ffd93d" stroke="#b8860b" stroke-width="2"/><rect x="50" y="1" width="8" height="11" fill="#555"/><circle cx="62" cy="6.5" r="5" fill="#ff6b4a"><animate attributeName="r" values="3;6;3" dur=".8s" repeatCount="indefinite"/></circle><rect x="14" y="14" width="6" height="7" fill="#333"/>' },
  ];
  function gunFor(p) {
    let g = GUNS[0];
    for (const x of GUNS) if (p >= x.min) g = x;
    return g;
  }
  const ballEls = new Map();
  let balls3dTimer = 0;
  function setMode3d(on) {
    mode3d = on;
    try {
      localStorage.setItem(MODE3D_KEY, on ? "1" : "0");
    } catch {
      /* 무시 */
    }
    mapArea.classList.toggle("mode3d", on);
    $("btn-3d").classList.toggle("on", on);
    $("btn-3d").textContent = on ? "🧊 3D 켜짐" : "🧊 3D";
    clearInterval(balls3dTimer);
    if (on) {
      balls3dTimer = setInterval(updateBalls3d, 120);
      setTimeout(updateBalls3d, 650);
    } else {
      for (const el of ballEls.values()) el.remove();
      ballEls.clear();
      if (gl3.ready) {
        for (const it of gl3.items.values()) gl3.scene.remove(it.g, it.shadow);
        gl3.items.clear();
        gl3.renderer.clear();
      }
    }
  }
  // ── 블렌더로 만든 진짜 3D 컨트리볼 (three.js). 못 쓰면 위의 그림 공으로 보여줘요 ──
  const gl3 = { ready: false, failed: false, items: new Map(), tex: new Map() };
  function init3d() {
    if (gl3.ready || gl3.failed || gl3.loading) return;
    if (!window.THREE || !window.GLTFLoader || !window.COUNTRYBALL_GLB) {
      gl3.failed = true;
      return;
    }
    gl3.loading = true;
    try {
      const T = window.THREE;
      const canvas = document.createElement("canvas");
      canvas.className = "balls3d-gl";
      $("balls3d").appendChild(canvas);
      const renderer = new T.WebGLRenderer({ canvas, alpha: true, antialias: true });
      renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
      renderer.outputColorSpace = T.SRGBColorSpace;
      const scene = new T.Scene();
      const camera = new T.OrthographicCamera(0, 1, 0, -1, -2000, 2000);
      scene.add(new T.HemisphereLight(0xffffff, 0x667788, 1.6));
      const sun = new T.DirectionalLight(0xffffff, 1.8);
      sun.position.set(-0.5, 1, 1.2);
      scene.add(sun);
      const bin = atob(window.COUNTRYBALL_GLB);
      const buf = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
      new window.GLTFLoader().parse(buf.buffer, "", (gltf) => {
        const get = (n) => gltf.scene.getObjectByName(n);
        Object.assign(gl3, {
          T, renderer, scene, camera, canvas,
          ball: get("Ball"), eyes: get("Eyes"),
          guns: [0, 1, 2, 3, 4].map((i) => get(`Gun${i}`)),
          ready: true, loading: false,
        });
        mapArea.classList.add("gl3d");
        requestAnimationFrame(render3d);
      }, () => {
        gl3.failed = true;
        gl3.loading = false;
      });
    } catch {
      gl3.failed = true;
      gl3.loading = false;
    }
  }
  function flagTexture(a2) {
    if (!gl3.tex.has(a2)) {
      const tex = new gl3.T.TextureLoader().load(FLAG(a2));
      tex.colorSpace = gl3.T.SRGBColorSpace;
      gl3.tex.set(a2, tex);
    }
    return gl3.tex.get(a2);
  }
  function makeBall3d(id) {
    const T = gl3.T;
    const g = new T.Group();
    const ball = gl3.ball.clone();
    ball.material = gl3.ball.material.clone();
    ball.position.set(0, 0, 0);
    g.add(ball);
    const eyes = gl3.eyes.clone();
    eyes.position.set(0, 0, 0);
    g.add(eyes);
    gl3.scene.add(g);
    // 공 밑 그림자: 부드럽게 퍼지는 타원
    if (!gl3.shadowMat) {
      const c = document.createElement("canvas");
      c.width = c.height = 64;
      const x = c.getContext("2d");
      const grd = x.createRadialGradient(32, 32, 0, 32, 32, 32);
      grd.addColorStop(0, "rgba(0,0,0,0.75)");
      grd.addColorStop(0.55, "rgba(0,0,0,0.45)");
      grd.addColorStop(1, "rgba(0,0,0,0)");
      x.fillStyle = grd;
      x.fillRect(0, 0, 64, 64);
      gl3.shadowMat = new T.MeshBasicMaterial({ map: new T.CanvasTexture(c), transparent: true, depthWrite: false });
      gl3.shadowGeo = new T.PlaneGeometry(2, 2);
    }
    const shadow = new T.Mesh(gl3.shadowGeo, gl3.shadowMat);
    shadow.renderOrder = -1;
    gl3.scene.add(shadow);
    return { g, ball, eyes, shadow, gun: null, gunIdx: -1, skin: "", x: 0, y: 0, s: 0, tx: 0, ty: 0, ts: 0, left: false, phase: Math.random() * 6 };
  }
  function sync3d(id, owner, x, y, size, gunIdx, left) {
    let it = gl3.items.get(id);
    if (!it) {
      it = makeBall3d(id);
      Object.assign(it, { x, y, s: size });
      gl3.items.set(id, it);
    }
    const skin = customColors[id] || owner.a2;
    if (it.skin !== skin) {
      it.skin = skin;
      const m = it.ball.material;
      if (customColors[id]) {
        m.map = null;
        m.color.set(customColors[id]);
      } else {
        m.map = flagTexture(owner.a2);
        m.color.set(0xffffff);
      }
      m.needsUpdate = true;
    }
    if (it.gunIdx !== gunIdx) {
      if (it.gun) it.g.remove(it.gun);
      it.gun = gl3.guns[gunIdx].clone();
      it.g.add(it.gun);
      it.gunIdx = gunIdx;
    }
    Object.assign(it, { tx: x, ty: y, ts: size, left, alive: true });
  }
  function render3d(now) {
    if (!gl3.ready) return;
    requestAnimationFrame(render3d);
    if (!mode3d) return;
    const W = mapArea.clientWidth;
    const H = mapArea.clientHeight;
    if (gl3.w !== W || gl3.h !== H) {
      gl3.w = W;
      gl3.h = H;
      gl3.renderer.setSize(W, H, false);
      Object.assign(gl3.camera, { left: 0, right: W, top: 0, bottom: -H });
      gl3.camera.updateProjectionMatrix();
    }
    const t = now / 1000;
    for (const [id, it] of gl3.items) {
      if (!it.alive) {
        gl3.scene.remove(it.g);
        gl3.scene.remove(it.shadow);
        gl3.items.delete(id);
        continue;
      }
      it.x += (it.tx - it.x) * 0.2;
      it.y += (it.ty - it.y) * 0.2;
      it.s += (it.ts - it.s) * 0.2;
      const r = it.s / 2;
      const bob = Math.sin(t * 2.2 + it.phase) * r * 0.08;
      it.g.position.set(it.x, -(it.y + bob), -it.y);
      it.g.scale.setScalar(r);
      // 그림자는 땅에 붙어 있고, 공이 뜨면 살짝 작아져요
      const lift = 1 - bob / (r * 0.4);
      it.shadow.position.set(it.x + r * 0.15, -(it.y + r * 0.92), -it.y - r * 4);
      it.shadow.scale.set(r * 1.25 * lift, r * 0.45 * lift, 1);
      it.g.rotation.set(0.35, (it.left ? 0.35 : -0.35) + Math.sin(t * 0.9 + it.phase) * 0.12, 0);
      // 총은 공 옆(앞쪽)에, 왼쪽에 있으면 반대로 들어요
      it.gun.position.set(it.left ? -0.75 : 0.75, 0.45, 0.7);
      it.gun.scale.set(it.left ? -0.55 : 0.55, 0.55, 0.55);
      it.ball.position.y = -1;
      it.eyes.position.y = -1;
    }
    gl3.renderer.render(gl3.scene, gl3.camera);
  }

  function updateBalls3d() {
    if (!mode3d) return;
    init3d();
    if (gl3.ready) for (const it of gl3.items.values()) it.alive = false;
    const layer = $("balls3d");
    const area = mapArea.getBoundingClientRect();
    const ids = state.phase === "setup"
      ? [...state.selected]
      : [...state.nations.values()].filter((n) => n.alive).map((n) => n.id);
    const keep = new Set();
    for (const id of ids) {
      const t = territories.get(id);
      if (!t || !t.eyes) continue;
      const r = t.eyes.g.node().getBoundingClientRect();
      if (!r.width) continue;
      const n = state.nations.get(id);
      const power = state.phase === "setup" || !n ? rateOf(id) / 100 : powerOf(n);
      // 공 크기: 눈 크기(땅 크기)에 맞춰서, 너무 작거나 크지 않게
      const size = Math.max(16, Math.min(64, r.width * 1.3));
      const gun = gunFor(power);
      if (gl3.ready) {
        if (ballEls.size) {
          for (const el of ballEls.values()) el.remove(); // 그림 공은 치워요
          ballEls.clear();
        }
        const cx = r.left + r.width / 2 - area.left;
        const cy = r.top + r.height / 2 - area.top;
        sync3d(id, n || t, cx, cy - size * 0.35, size, GUNS.indexOf(gun), cx > area.width * 0.6);
        keep.add(id);
        continue;
      }
      let el = ballEls.get(id);
      const sig = `${t.a2 || ""}|${customColors[id] || ""}|${GUNS.indexOf(gun)}|${Math.round(size / 4)}|${t.name}`;
      if (!el) {
        el = document.createElement("div");
        el.className = "ball3d";
        layer.appendChild(el);
        ballEls.set(id, el);
      }
      if (el.dataset.sig !== sig) {
        el.dataset.sig = sig;
        const owner = n || t;
        const gw = size * gun.w * 1.3;
        el.style.width = `${size}px`;
        el.style.height = `${size}px`;
        el.innerHTML = `<span class="shadow"></span>${cballHtml({ id, a2: owner.a2 || t.a2 }, size)}` +
          `<svg class="gun" viewBox="-8 -4 72 26" width="${gw}" height="${gw * 26 / 72}">${gun.svg}</svg>` +
          (size >= 26 ? `<span class="tag">${owner.name || t.name}</span>` : "");
      }
      const x = r.left + r.width / 2 - area.left - size / 2;
      const y = r.top + r.height / 2 - area.top - size * 0.9;
      el.classList.toggle("left", x > area.width * 0.6);
      el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
      el.style.zIndex = String(Math.round(y + size));
      keep.add(id);
    }
    for (const [id, el] of ballEls) {
      if (!keep.has(id)) {
        el.remove();
        ballEls.delete(id);
      }
    }
  }

  // ───────────────────────── 🏅 땅 크기 포디움 미니게임 ─────────────────────────
  // 고른 나라를 땅 크기 순으로 줄 세워서 작은 나라부터 하나씩 보여주고, 마지막에 3등 → 2등 → 1등을 포디움에 올려요
  let podiumRun = 0;
  function kmText(km2) {
    return km2 >= 10000 ? `${Math.round(km2 / 10000).toLocaleString("ko-KR")}만 km²` : `${Math.round(km2).toLocaleString("ko-KR")} km²`;
  }
  // 나라 땅 모양(국기 무늬)을 작은 그림으로 만들어요
  let shapeSeq = 0;
  // t.parts가 있으면(대조선공화국) 여러 나라를 한 그림에 각자 국기로 그려요
  function landShape(t, cls) {
    const svg = d3.create("svg").attr("class", cls);
    const parts = t.parts || [t];
    // 본토 근처 땅만 보이게 맞춰요 (프랑스령 기아나·스발바르처럼 멀리 떨어진 섬 때문에 작아지지 않게)
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const grow = ([[a0, b0], [a1, b1]]) => {
      x0 = Math.min(x0, a0); y0 = Math.min(y0, b0); x1 = Math.max(x1, a1); y1 = Math.max(y1, b1);
    };
    for (const p of parts) {
      const main = clampBounds(path.bounds(largestPart(p.feature)));
      grow(main);
      const span = Math.max(main[1][0] - main[0][0], main[1][1] - main[0][1]);
      const polys = p.feature.geometry.type === "MultiPolygon" ? p.feature.geometry.coordinates : [];
      for (const coords of polys) {
        const bb = clampBounds(path.bounds({ type: "Feature", geometry: { type: "Polygon", coordinates: coords } }));
        const gap = Math.max(main[0][0] - bb[1][0], bb[0][0] - main[1][0], main[0][1] - bb[1][1], bb[0][1] - main[1][1]);
        if (gap < span * 0.35) grow(bb);
      }
    }
    const pad = Math.max(x1 - x0, y1 - y0) * 0.04;
    svg.attr("viewBox", `${x0 - pad} ${y0 - pad} ${x1 - x0 + pad * 2} ${y1 - y0 + pad * 2}`)
      .attr("preserveAspectRatio", "xMidYMid meet");
    const defs = svg.append("defs");
    for (const p of parts) {
      const id = `podium-flag-${++shapeSeq}`;
      // 국기는 가장 큰 덩어리(본토) 가운데에 맞춰요 (제주도·독도 때문에 태극이 치우치지 않게)
      const fb = clampBounds(path.bounds(largestPart(p.feature)));
      const pat = defs.append("pattern").attr("id", id).attr("patternUnits", "userSpaceOnUse")
        .attr("x", fb[0][0]).attr("y", fb[0][1]).attr("width", Math.max(1, fb[1][0] - fb[0][0])).attr("height", Math.max(1, fb[1][1] - fb[0][1]));
      setFlag(pat.append("image").attr("preserveAspectRatio", "none"), fb, p.a2);
      svg.append("path").attr("d", p.el.attr("d"))
        .attr("fill", customColors[p.id] || `url(#${id})`)
        .attr("stroke", "#1f2a44").attr("stroke-width", Math.max(x1 - x0, y1 - y0) / 120);
    }
    return svg.node();
  }

  // 대조선공화국 (우승 랭킹에서 남북한을 한 줄로)
  function mergedKorea() {
    const kr = territories.get(KOREA_ID);
    const kp = territories.get(NORTH_KOREA_ID);
    return { id: KOREA_ID, name: MERGED_KOREA_NAME, a2: kr.a2, parts: [kr, kp] };
  }
  const champT = (id) => (id === KOREA_ID ? mergedKorea() : territories.get(id));

  // 🏆 우승 기록 (게임에서 이긴 횟수, 이 브라우저에 저장)
  const CHAMP_KEY = "hjworldwar.champions";
  let champions = (() => {
    try {
      return JSON.parse(localStorage.getItem(CHAMP_KEY)) || {};
    } catch {
      return {};
    }
  })();
  const CHAMP_BASE = { [KOREA_ID]: 100 }; // 대한민국은 우승 100번부터 시작
  function champTotals() {
    const out = { ...CHAMP_BASE };
    for (const [id, c] of Object.entries(champions)) {
      const key = id === NORTH_KOREA_ID ? KOREA_ID : id; // 북한 우승은 대조선공화국으로 합쳐요
      out[key] = (out[key] || 0) + c;
    }
    return out;
  }
  function recordChampions(ids) {
    // 남북한은 대조선공화국 하나로 세요 (같이 이기면 1번)
    const keys = new Set(ids.map((id) => (id === NORTH_KOREA_ID ? KOREA_ID : id)));
    for (const id of keys) champions[id] = (champions[id] || 0) + 1;
    try {
      localStorage.setItem(CHAMP_KEY, JSON.stringify(champions));
    } catch {
      /* 무시 */
    }
  }

  // ✏️ 우승 횟수 직접 바꾸기
  function fillChampEdit() {
    const sel = $("champ-edit-country");
    const keep = sel.value;
    const totals = champTotals();
    sel.innerHTML = [...territories.values()].filter((t) => t.playable && t.id !== NORTH_KOREA_ID).map((t) => champT(t.id))
      .sort((a, b) => (totals[b.id] || 0) - (totals[a.id] || 0) || a.name.localeCompare(b.name, "ko"))
      .map((t) => `<option value="${t.id}">${t.name}${totals[t.id] ? ` (${totals[t.id]}번)` : ""}</option>`).join("");
    sel.value = keep && territories.get(keep) ? keep : sel.options[0]?.value;
    $("champ-edit-count").value = totals[sel.value] || 0;
  }
  function setChampCount(id, total) {
    const v = Math.max(0, Math.min(99999, Math.round(Number(total) || 0)));
    if (id === KOREA_ID) delete champions[NORTH_KOREA_ID]; // 대조선공화국은 한 줄
    champions[id] = v - (CHAMP_BASE[id] || 0);
    if (!champions[id]) delete champions[id];
    try {
      localStorage.setItem(CHAMP_KEY, JSON.stringify(champions));
    } catch {
      /* 무시 */
    }
  }

  // 📋 여러 나라 우승 횟수를 한꺼번에
  function renderChampBulk() {
    const totals = champTotals();
    $("champ-bulk-filter").value = "";
    const list = [...territories.values()].filter((t) => t.playable && t.id !== NORTH_KOREA_ID).map((t) => champT(t.id))
      .sort((a, b) => (totals[b.id] || 0) - (totals[a.id] || 0) || a.name.localeCompare(b.name, "ko"));
    $("champ-bulk-list").innerHTML = list.map((t) =>
      `<label data-name="${t.name}"><img src="${FLAG(t.a2)}" alt=""><span>${t.name}</span>` +
      `<input type="number" min="0" max="99999" data-champ="${t.id}" value="${totals[t.id] || 0}" data-was="${totals[t.id] || 0}"></label>`).join("");
  }
  function saveChampBulk() {
    for (const input of $("champ-bulk-list").querySelectorAll("input[data-champ]")) {
      if (input.value !== input.dataset.was) setChampCount(input.dataset.champ, input.value);
    }
    showPodium("wins");
    renderChampBulk();
  }

  let podiumMode = "size";
  async function showPodium(mode) {
    podiumMode = mode === "wins" ? "wins" : podiumMode === "wins" && mode === undefined ? "wins" : "size";
    const wins = podiumMode === "wins";
    const list = wins
      ? Object.entries(champTotals()).filter(([id, c]) => c > 0 && territories.get(id))
        .map(([id, c]) => ({ t: champT(id), km2: c })).sort((a, b) => b.km2 - a.km2 || a.t.name.localeCompare(b.t.name, "ko"))
      : [...state.selected].map((id) => territories.get(id)).filter(Boolean)
        .map((t) => ({ t, km2: t.km2 })).sort((a, b) => b.km2 - a.km2);
    const fmt = wins ? (c) => `🏆 ${c}번 우승` : kmText;
    $("podium-title").textContent = wins ? "🏆 우승 랭킹" : "🏅 땅 크기 포디움";
    $("btn-champ-reset").hidden = !wins;
    $("champ-edit").hidden = !wins;
    if (!wins) $("champ-bulk").hidden = true;
    if (wins) fillChampEdit();
    const run = ++podiumRun;
    $("podium").hidden = false;
    $("podium-stage").innerHTML = "";
    $("podium-rest").innerHTML = "";
    if (!list.length) {
      $("podium-sub").textContent = "아직 우승한 나라가 없어요. 게임을 해서 우승 나라를 만들어 봐요!";
      return;
    }
    if (!wins && list.length < 2) return;
    $("podium-sub").textContent = wins
      ? `지금까지 우승한 나라 ${list.length}개! 낮은 순위부터 올라와요`
      : `${list.length}개 나라 중 가장 큰 나라는? 작은 나라부터 올라와요`;
    const stage = $("podium-stage");
    const rest = $("podium-rest");
    stage.innerHTML = "";
    rest.innerHTML = "";
    const cols = [];
    // 포디움에는 10위까지: 가운데 1등, 양옆으로 2·3등 … (9 7 5 3 1 2 4 6 8 10)
    const onStage = Math.min(10, list.length);
    stage.style.setProperty("--n", onStage);
    const order = [9, 7, 5, 3, 1, 2, 4, 6, 8, 10].filter((r) => r <= onStage);
    for (const r of order) {
      const it = list[r - 1];
      const col = document.createElement("div");
      col.className = `podium-col r${Math.min(r, 4)}`;
      col.innerHTML = `<div class="pname">${it.t.name}</div>` +
        `<div class="parea">${fmt(it.km2)}</div><div class="podium-block" style="height:${Math.round(170 - (r - 1) * 13)}px">${r}</div>`;
      col.prepend(landShape(it.t, "podium-shape"));
      stage.appendChild(col);
      cols[r] = col;
    }
    for (let i = onStage; i < list.length; i++) {
      const li = document.createElement("li");
      li.innerHTML = `<b>${i + 1}위</b>${list[i].t.name}<small>${fmt(list[i].km2)}</small>`;
      li.querySelector("b").after(landShape(list[i].t, "podium-mini"));
      rest.appendChild(li);
    }
    const pause = (ms) => new Promise((r) => setTimeout(r, ms));
    await pause(400);
    // 낮은 순위부터: 꼴찌 → … → 11위, 그다음 포디움 10위 → … → 2위 → 1위
    for (const li of [...rest.children].reverse()) {
      if (run !== podiumRun) break;
      li.classList.add("show");
      SOUND.sfx.tick();
      await pause(300);
    }
    for (let r = onStage; r >= 1; r--) {
      if (run !== podiumRun || !cols[r]) continue;
      await pause(r === 1 ? 1300 : r <= 3 ? 800 : 450);
      if (run !== podiumRun) break;
      cols[r].classList.add("show");
      if (r <= 3) SOUND.sfx.pick();
      else SOUND.sfx.tick();
    }
    if (run === podiumRun) {
      $("podium-sub").textContent = `1등은 ${list[0].t.name}! (${fmt(list[0].km2)})`;
      SOUND.sfx.victory();
    }
  }

  // ───────────────────────── 🏁 컨트리볼 레이스 미니게임 ─────────────────────────
  // 고른 나라들이 국기 공이 되어 굴러가요. 속도가 계속 바뀌고 가끔 💨 부스트! 먼저 들어온 순서대로 순위
  let raceRun = 0;
  async function showRace() {
    const ids = [...state.selected].filter((id) => territories.get(id));
    if (ids.length < 2) return;
    const run = ++raceRun;
    $("race").hidden = false;
    $("race-result").innerHTML = "";
    const track = $("race-track");
    track.innerHTML = "";
    const laneH = Math.max(26, Math.min(56, Math.floor(420 / ids.length)));
    const ball = Math.round(laneH * 0.78);
    const racers = d3.shuffle(ids.slice()).map((id) => {
      const t = territories.get(id);
      const lane = document.createElement("div");
      lane.className = "race-lane";
      lane.style.height = `${laneH}px`;
      const el = document.createElement("div");
      el.className = "race-ball";
      el.style.setProperty("--b", `${ball}px`);
      const bg = customColors[id] ? `background-color:${customColors[id]}` : `background-image:url('${FLAG(t.a2)}')`;
      el.innerHTML = `<span class="rname">${t.name}</span><span class="boost">💨</span>` +
        `<div class="ball"><div class="roll" style="${bg}"></div><span class="eye l"></span><span class="eye r"></span></div><span class="place"></span>`;
      lane.appendChild(el);
      track.appendChild(lane);
      return { t, el, lane, x: 0, v: 0, boost: 0, spin: 0, done: 0 };
    });
    const pad = ball / 2 + 70; // 이름표 자리
    const pause = (ms) => new Promise((r) => setTimeout(r, ms));
    for (const r of racers) r.el.style.left = `${pad}px`;
    for (const c of ["3", "2", "1", "출발! 🏁"]) {
      if (run !== raceRun) return;
      $("race-sub").textContent = c;
      SOUND.sfx.tick();
      await pause(650);
    }
    const finish = [];
    let last = performance.now();
    let nextChange = 0;
    await new Promise((resolve) => {
      function frame(now) {
        if (run !== raceRun) return resolve();
        const dt = Math.min(0.05, (now - last) / 1000);
        last = now;
        const W = racers[0].lane.clientWidth;
        const end = W - ball / 2;
        const span = end - pad;
        if (now > nextChange) {
          nextChange = now + 400;
          for (const r of racers) {
            r.v = 0.07 + Math.random() * 0.06; // 1초에 트랙의 7~13%
            if (!r.boost && Math.random() < 0.06) r.boost = 1.2;
            if (Math.random() < 0.04) r.el.classList.add("blink"), setTimeout(() => r.el.classList.remove("blink"), 150);
          }
        }
        for (const r of racers) {
          if (r.done) continue;
          const speed = r.v * (r.boost > 0 ? 2.2 : 1);
          if (r.boost > 0) r.boost -= dt;
          r.el.classList.toggle("boosting", r.boost > 0);
          r.x = Math.min(1, r.x + speed * dt);
          r.spin += speed * dt * span / (ball * Math.PI) * 360;
          r.el.style.left = `${pad + r.x * span}px`;
          r.el.querySelector(".roll").style.transform = `rotate(${r.spin}deg)`;
          if (r.x >= 1) {
            r.done = finish.push(r);
            r.el.classList.remove("boosting");
            r.el.querySelector(".place").textContent = r.done <= 3 ? ["🥇", "🥈", "🥉"][r.done - 1] : `${r.done}위`;
            if (r.done === 1) {
              $("race-sub").textContent = `🥇 ${r.t.name} 1등!`;
              SOUND.sfx.victory();
            } else SOUND.sfx.pick();
          }
        }
        // 앞선 공이 보이게 따라가요
        const lead = racers.filter((r) => !r.done).sort((a, b) => b.x - a.x)[0];
        if (lead && track.scrollHeight > track.clientHeight) {
          const top = lead.lane.offsetTop - track.clientHeight / 2;
          track.scrollTop += (top - track.scrollTop) * 0.05;
        }
        if (finish.length === racers.length) return resolve();
        requestAnimationFrame(frame);
      }
      requestAnimationFrame(frame);
    });
    if (run !== raceRun) return;
    const t0 = finish[0];
    $("race-sub").textContent = `🏆 우승: ${t0.t.name}!`;
    $("race-result").innerHTML = finish.map((r, i) =>
      `<li><b>${i < 3 ? ["🥇", "🥈", "🥉"][i] : `${i + 1}위`}</b><img src="${FLAG(r.t.a2)}" alt="">${r.t.name}</li>`).join("");
  }

  // ───────────────────────── 🙈 나라 숨바꼭질 미니게임 ─────────────────────────
  // 술래를 정하면 다른 나라 공들이 나무·바위·집 뒤에 숨고, 술래 나라가 돌아다니며 하나씩 찾아요
  const HIDE_OBJS = ["🌳", "🌲", "🪨", "🏠", "📦", "🛢️", "🌵", "⛺", "🗿", "🏰", "🚗", "🌴", "🛖", "🧱", "🎪", "🚌"];
  function cballHtml(t, size) {
    const bg = customColors[t.id] ? `background-color:${customColors[t.id]}` : `background-image:url('${FLAG(t.a2)}')`;
    return `<span class="cball" style="--b:${size}px;${bg}"><span class="eye l"></span><span class="eye r"></span></span>`;
  }
  // 나라 땅 모양 + 눈 (숨바꼭질 캐릭터)
  function shapeCharHtml(t, size) {
    const svg = landShape(t, "char-shape");
    return `<span class="char" style="--b:${size}px">${svg.outerHTML}<span class="eyes"><span class="eye l"></span><span class="eye r"></span></span></span>`;
  }
  const hideGame = { seeker: null, hiders: [], found: 0, tries: 0, start: 0, done: false, run: 0 };
  function openHide() {
    const ids = [...state.selected].filter((id) => territories.get(id));
    if (ids.length < 2) return;
    const sel = $("hide-seeker");
    sel.innerHTML = ids.map((id) => `<option value="${id}">${territories.get(id).name}</option>`).join("");
    sel.value = ids[Math.floor(Math.random() * ids.length)];
    $("hide").hidden = false;
    startHide();
  }
  function startHide() {
    const ids = [...state.selected].filter((id) => territories.get(id));
    const seeker = territories.get($("hide-seeker").value) || territories.get(ids[0]);
    const hiders = ids.filter((id) => id !== seeker.id).map((id) => territories.get(id));
    const spots = Math.min(48, Math.max(12, hiders.length * 2 + 4));
    const run = ++hideGame.run;
    Object.assign(hideGame, { seeker, hiders, found: 0, tries: 0, start: 0, done: false, queue: hiders.slice(), me: null });
    const scene = $("hide-scene");
    scene.innerHTML = "";
    for (let i = 0; i < spots; i++) {
      const b = document.createElement("button");
      b.className = "hide-spot pickable";
      b.type = "button";
      b.innerHTML = `<span class="obj">${HIDE_OBJS[Math.floor(Math.random() * HIDE_OBJS.length)]}</span>`;
      b.onclick = () => placeHider(b, run);
      scene.appendChild(b);
    }
    // 술래 (숨는 동안은 눈 감고 있어요)
    const me = document.createElement("div");
    me.className = "hide-seeker counting";
    me.innerHTML = `${shapeCharHtml(seeker, 58)}<span class="lbl">술래 ${seeker.name}</span>`;
    me.style.left = "50%";
    me.style.top = "-10px";
    scene.appendChild(me);
    hideGame.me = me;
    $("btn-hide-auto").hidden = false;
    askNextHider();
  }
  // 숨길 나라를 하나씩 보여주고, 사용자가 숨을 곳을 눌러요
  function askNextHider() {
    const t = hideGame.queue[0];
    if (!t) {
      $("btn-hide-auto").hidden = true;
      for (const b of $("hide-scene").querySelectorAll(".hide-spot")) b.classList.remove("pickable");
      hideGame.start = performance.now();
      seekLoop(hideGame.run, hideGame.me);
      return;
    }
    const n = hideGame.hiders.length - hideGame.queue.length + 1;
    updateHideSub(`🙈 ${shapeCharHtml(t, 26)} <b>${t.name}</b>을(를) 어디에 숨길까요? 숨을 곳을 눌러요 (${n}/${hideGame.hiders.length})`);
  }
  function placeHider(b, run) {
    if (run !== hideGame.run || !hideGame.queue.length || b.dataset.hider) return;
    const t = hideGame.queue.shift();
    b.dataset.hider = t.id;
    b.insertAdjacentHTML("beforeend", `<span class="cb">${shapeCharHtml(t, 50)}<span class="lbl">${t.name}</span></span>`);
    b.classList.add("peek"); // 쏙 들어가요
    setTimeout(() => b.classList.remove("peek"), 500);
    SOUND.sfx.tick();
    askNextHider();
  }
  function hideRest() {
    const run = hideGame.run;
    const free = d3.shuffle([...$("hide-scene").querySelectorAll(".hide-spot:not([data-hider])")]);
    while (hideGame.queue.length && free.length) placeHider(free.pop(), run);
  }
  async function seekLoop(run, me) {
    const pause = (ms) => new Promise((r) => setTimeout(r, ms));
    const scene = $("hide-scene");
    const { seeker, hiders } = hideGame;
    me.style.left = "50%";
    me.style.top = "-10px";
    me.classList.add("counting");
    for (let i = 3; i >= 1; i--) {
      if (run !== hideGame.run) return;
      updateHideSub(`${shapeCharHtml(seeker, 26)} <b>${seeker.name}</b> 술래: 다 숨었니? <b>${i}</b>`);
      SOUND.sfx.tick();
      await pause(450);
    }
    me.classList.remove("counting");
    updateHideSub(`${shapeCharHtml(seeker, 26)} <b>${seeker.name}</b>: 찾는다~! 👀`);
    await pause(500);
    const spots = d3.shuffle([...scene.querySelectorAll(".hide-spot")]);
    for (const b of spots) {
      if (run !== hideGame.run || hideGame.done) return;
      me.style.left = `${b.offsetLeft + b.offsetWidth / 2}px`;
      me.style.top = `${b.offsetTop + b.offsetHeight / 2 - 50}px`;
      await pause(650);
      if (run !== hideGame.run) return;
      searchSpot(b);
      await pause(b.dataset.hider ? 700 : 250);
    }
  }
  function updateHideSub(html) {
    $("hide-sub").innerHTML = html;
  }
  function searchSpot(b) {
    if (hideGame.done || b.classList.contains("found") || b.classList.contains("empty")) return;
    hideGame.tries++;
    if (b.dataset.hider) {
      b.classList.remove("peek");
      b.classList.add("found");
      hideGame.found++;
      const t = territories.get(b.dataset.hider);
      SOUND.sfx.pick();
      const left = hideGame.hiders.length - hideGame.found;
      if (left) {
        updateHideSub(`찾았다! <b>${t.name}</b> 🎯 · 남은 나라 ${left}개 · ${hideGame.tries}번 찾아봤어요`);
      } else {
        hideGame.done = true;
        const sec = Math.round((performance.now() - hideGame.start) / 1000);
        updateHideSub(`🎉 ${shapeCharHtml(hideGame.seeker, 26)} <b>${hideGame.seeker.name}</b>이(가) 다 찾았어요! ${hideGame.tries}곳 찾아봤어요 (${sec}초)` +
          ` · 마지막까지 숨은 나라: <b>${t.name}</b> 🏅`);
        SOUND.sfx.victory();
      }
    } else {
      b.classList.add("miss");
      setTimeout(() => {
        b.classList.remove("miss");
        b.classList.add("empty");
      }, 350);
      SOUND.sfx.tick();
      updateHideSub(`여기엔 없어요 🙅 · 남은 나라 ${hideGame.hiders.length - hideGame.found}개 · ${hideGame.tries}번 찾아봤어요`);
    }
  }
  // ───────────────────────── 기준으로 TOP 10 ─────────────────────────
  // 쓴 기준으로 Claude가 TOP 10 나라를 골라요. Claude를 못 쓰는 곳에서는 미리 만든 목록(TOP10)에서 찾아요
  let lastTop = null; // { label, ids, src }
  let samplePromise = null;
  function getSample() {
    if (!samplePromise) {
      samplePromise = window.claude && typeof window.claude.use === "function"
        ? Promise.race([window.claude.use("sample"), new Promise((r) => setTimeout(() => r(null), 8000))]).catch(() => null)
        : Promise.resolve(null);
    }
    return samplePromise;
  }

  function renderTop10() {
    const src = $("top10-src");
    if (src.dataset.busy) return;
    const sameSet = (ids) => ids.length === state.selected.size && ids.every((id) => state.selected.has(id));
    src.classList.remove("err");
    src.textContent = lastTop && sameSet(lastTop.ids)
      ? `${lastTop.label}: ${lastTop.ids.map((id) => territories.get(id).name).join(", ")}${lastTop.src ? ` (${lastTop.src})` : ""}`
      : "";
  }

  function findPreset(q) {
    const norm = (x) => x.replace(/[\s\p{Emoji_Presentation}\p{Extended_Pictographic}()]/gu, "").toLowerCase();
    const k = norm(q);
    const words = { 돈: "money", gdp: "money", 부자: "money", 크기: "size", 면적: "size", 큰: "size", 반도체: "chip", 쓰레기: "trash",
      인구: "people", 사람: "people", 군사: "army", 군대: "army", 커피: "coffee", 작은: "tiny", 행복: "happy", 똑똑: "smart",
      섬많: "islands", 섬나라: "islandnation", 자동차: "cars", 차: "cars", 로블록스: "obby", 오비: "obby", 시대: "dynasty", 왕조: "dynasty",
      더운: "hot", 더위: "hot", 추운: "cold", 추위: "cold", 축구: "soccer" };
    const key = Object.entries(words).find(([w]) => k.includes(w))?.[1];
    return TOP10.find((g) => g.key === key) || TOP10.find((g) => norm(g.label).includes(k) || k.includes(norm(g.label)));
  }

  async function askTop10(q) {
    const sample = await getSample();
    if (!sample) return null;
    const list = [...territories.values()].filter((t) => t.playable).map((t) => `${t.id}:${t.baseName || t.name}`).join(", ");
    const prompt =
      `세계 지도 게임에서 "${q}" 기준으로 TOP 10 나라를 골라 줘. 순위가 정해진 통계가 있으면 최신 자료를 쓰고, ` +
      `없으면 그 기준에 가장 잘 맞는 나라를 골라. 반드시 아래 목록에 있는 나라만, id로 골라. 목록: ${list}\n` +
      `JSON만 답해: {"label": "짧은 제목(이모지 1개 포함)", "ids": ["id", ...10개, 1위부터], "src": "어떤 자료나 기준으로 골랐는지 한 줄"}. ` +
      `기준이 나쁜 뜻(혐오·차별)이면 ids를 빈 배열로.`;
    const ans = await sample.json(prompt, { modelTier: "default" });
    const ids = (Array.isArray(ans?.ids) ? ans.ids : []).map(String).filter((id) => territories.get(id)?.playable);
    return { label: String(ans?.label || `🏆 ${q}`).slice(0, 30), ids: [...new Set(ids)].slice(0, 10), src: String(ans?.src || "").slice(0, 120) };
  }

  async function onTop10Submit(e) {
    e.preventDefault();
    const q = $("top10-input").value.trim();
    const src = $("top10-src");
    if (!q || state.phase !== "setup") return;
    src.classList.remove("err");
    src.dataset.busy = "1";
    src.textContent = `"${q}" TOP 10 찾는 중...`;
    $("top10-go").disabled = true;
    let result = null;
    try {
      result = await askTop10(q);
    } catch (err) {
      result = null;
    }
    if (!result || result.ids.length < 2) {
      const g = findPreset(q);
      if (g) result = { label: g.label, ids: g.ids.filter((id) => territories.get(id)?.playable), src: `자료: ${g.src}` };
    }
    delete src.dataset.busy;
    $("top10-go").disabled = false;
    if (!result || result.ids.length < 2) {
      src.classList.add("err");
      src.textContent = "그 기준으로는 TOP 10을 못 찾았어요. 다른 말로 써 볼래요?";
      return;
    }
    lastTop = result;
    state.selected = new Set(result.ids);
    refreshSetup();
    zoomToNations([...state.selected], 900);
  }

  function refreshSetup() {
    updateEraShape();
    state.owner.clear();
    state.split.clear();
    for (const id of state.selected) state.owner.set(id, id);
    for (const [land, owner] of activeClaims()) state.owner.set(land, owner);
    paintAll();
    renderContinentButtons();
    renderTop10();
    const n = state.selected.size;
    $("selected-count").textContent = `${n}개 나라 선택`;
    const sides = sideCount([...state.selected]);
    const teamProblem = n >= 2 && sides < 2;
    $("btn-start").disabled = n < 2 || teamProblem;
    $("btn-podium").disabled = n < 2;
    $("btn-race").disabled = n < 2;
    $("btn-hide").disabled = n < 2;
    $("btn-start").textContent =
      n < 2 ? "나라를 2개 이상 골라요" : teamProblem ? "팀이 2개 이상 있어야 해요" : `⚔️ ${n}개 나라로 시작!`;
    $("team-box").hidden = n < 2;
    $("team-mode").checked = state.teamMode;
    $("team-tools").hidden = !state.teamMode;
    if (state.teamMode) {
      const counts = Array.from({ length: MAX_TEAMS }, (_, i) =>
        [...state.selected].filter((id) => teamOf(id) === i + 1).length
      );
      const solo = [...state.selected].filter((id) => !teamOf(id)).length;
      $("team-note").innerHTML =
        counts.map((c, i) => (c ? `${teamBadge(i + 1)} ${c}개` : "")).filter(Boolean).join(" · ") +
        (solo ? ` · 팀 없음 ${solo}개` : "");
    } else $("team-note").textContent = "";
    $("rank-title").textContent = `참여하는 나라 (${n})`;
    $("ranking").innerHTML = n
      ? [...state.selected]
          .map((id) => territories.get(id))
          .sort((a, b) => a.name.localeCompare(b.name, "ko"))
          .map(
            (t) =>
              `<li><img class="flag-sm" src="${FLAG(t.a2)}" alt="">` +
              `<span class="name renamable" data-rename="${t.id}" title="눌러서 이름 바꾸기">${t.name}${customNames[t.id] ? ` <small>(${t.baseName})</small>` : ""} ✏️</span>` +
              `<label class="color-pick" title="땅 색 고르기 (안 고르면 국기)"><input type="color" class="${customColors[t.id] ? "set" : ""}" data-color="${t.id}" value="${customColors[t.id] || "#ff6b4a"}">${customColors[t.id] ? "" : "🎨"}</label>` +
              (customColors[t.id] ? `<button class="name-undo" data-uncolor="${t.id}" title="국기로 되돌리기">🏳️</button>` : "") +
              (customNames[t.id] ? `<button class="name-undo" data-unname="${t.id}" title="원래 이름(${t.baseName})으로 되돌리기">↩️</button>` : "") +
              `<label class="rate"${realPower ? ` title="${militaryRankText(t.id)}"` : ""}><input type="number" min="0" max="100" step="5" inputmode="numeric" ` +
              `data-id="${t.id}" value="${rateOf(t.id)}" aria-label="${t.name} 승률"${realPower ? " disabled" : ""}>%</label>` +
              (realWar && t.id === KOREA_ID
                ? `<span class="tech-in" title="대한민국은 언제나 1억 년 기술">🔬${KOREA_TECH_MAX.toLocaleString()}년</span>`
                : realWar
                ? `<label class="tech-in" title="기술 연도 (2000~3000년, 비우면 2000년)">🔬<input type="number" min="2000" max="${techMax(t.id)}" step="50" inputmode="numeric" ` +
                  `data-tech="${t.id}" value="${customTechs[t.id] || ""}" placeholder="2000" aria-label="${t.name} 기술 연도">년</label>`
                : "") +
              (state.noAllyAttack.has(t.id)
                ? `<button class="atk-btn no" data-atk="${t.id}" title="동맹국은 공격 안 해요 (눌러서 바꾸기)">🤝🚫</button>`
                : `<button class="atk-btn" data-atk="${t.id}" title="동맹국도 공격할 수 있어요 (눌러서 바꾸기)">🤝⚔️</button>`) +
              (state.teamMode
                ? `<select class="team-sel t${teamOf(t.id)}" data-team-id="${t.id}" aria-label="${t.name} 팀">` +
                  `<option value="0">팀 없음</option>` +
                  Array.from({ length: MAX_TEAMS }, (_, i) => i + 1)
                    .map((k) => `<option value="${k}"${teamOf(t.id) === k ? " selected" : ""}>${k}팀</option>`)
                    .join("") +
                  `</select>`
                : "") +
              `</li>`
          )
          .join("")
      : `<li class="muted">대륙을 고르거나 지도를 눌러요</li>`;
    $("rate-tools").hidden = n === 0;
    $("rate-tools").classList.toggle("locked", realPower); // 군사력 모드에서는 승률을 못 바꿔요
    $("btn-names-reset").hidden = !Object.keys(customNames).length;
    $("btn-colors-reset").hidden = !Object.keys(customColors).length;
    renderStartAlliances();
    renderClaims();
    renderEraBox();
  }

  function onRateInput(e) {
    const input = e.target.closest("input[data-id]");
    if (!input || state.phase !== "setup" || input.value === "") return;
    const v = setRate(input.dataset.id, input.value);
    if (e.type === "change") input.value = v;
  }

  // 🗺️ 지도에서 눌러서 우승 횟수 바꾸기
  let champMapMode = false;
  function bumpChamp(t, dir, e) {
    if (!t.playable) return;
    const step = Math.max(1, Math.round(Number($("champ-map-step").value) || 1)) * dir;
    const id = t.id === NORTH_KOREA_ID ? KOREA_ID : t.id;
    const now = Math.max(0, (champTotals()[id] || 0) + step);
    setChampCount(id, now);
    const rect = mapArea.getBoundingClientRect();
    const pop = document.createElement("div");
    pop.className = "champ-pop";
    pop.textContent = `${champT(id).name} ${dir > 0 ? "+" : ""}${step} → 🏆${now}`;
    pop.style.left = `${e.clientX - rect.left}px`;
    pop.style.top = `${e.clientY - rect.top}px`;
    mapArea.appendChild(pop);
    setTimeout(() => pop.remove(), 1000);
    showTooltip(e, t); // 툴팁 숫자도 바로 바꿔요
    SOUND.sfx.tick();
  }
  function setChampMapMode(on) {
    champMapMode = on;
    document.body.classList.toggle("champ-map-mode", on);
    $("champ-map-bar").hidden = !on;
    if (on) {
      podiumRun++;
      $("podium").hidden = true;
    } else showPodium("wins");
  }

  function onLandClick(t, e) {
    if (champMapMode) return e && bumpChamp(t, 1, e);
    if (state.phase !== "setup" || !t.playable) return;
    state.selected.has(t.id) ? state.selected.delete(t.id) : state.selected.add(t.id);
    refreshSetup();
  }

  function showTooltip(e, t) {
    const rect = mapArea.getBoundingClientRect();
    let text = t.name;
    if (t.polar) text += " (대륙)";
    else if (champMapMode && t.playable) {
      const id = t.id === NORTH_KOREA_ID ? KOREA_ID : t.id;
      text = `${champT(id).name} 🏆 ${champTotals()[id] || 0}번`;
    }
    else if (!t.playable) text += " (참여 안 함)";
    else if (state.phase !== "setup") {
      const owner = state.owner.get(t.id);
      const sp = state.split.get(t.id);
      if (sp) text += ` → 왼쪽 ${state.nations.get(sp.N).name} · 오른쪽 ${state.nations.get(sp.S).name} 땅`;
      else if (!owner) text += " (참여 안 함)";
      else if (owner !== t.id) text += ` → ${state.nations.get(owner).name} 땅`;
    } else if (!state.selected.has(t.id)) text += " (누르면 참여)";
    tooltip.textContent = text;
    tooltip.style.left = `${e.clientX - rect.left}px`;
    tooltip.style.top = `${e.clientY - rect.top}px`;
    tooltip.hidden = false;
  }

  function hideTooltip() {
    tooltip.hidden = true;
  }

  function goSetup() {
    state.runId++;
    state.paused = false;
    flushResumers();
    state.phase = "setup";
    clearCells();
    state.nations.clear();
    state.alliances = [];
    clearFx();
    setFocus([]);
    for (const t of territories.values()) if (t.eyes) lookAt(t.id, null);
    document.body.classList.add("setup-mode");
    $("setup").hidden = false;
    $("stage").hidden = true;
    $("card-alliances").hidden = true;
    $("card-log").hidden = true;
    $("hud").hidden = true;
    $("victory").hidden = true;
    $("final-duel").hidden = true;
    document.body.classList.remove("final-mode");
    $("btn-pause").textContent = "⏸ 일시정지";
    refreshSetup();
    zoomHome();
  }

  // 고른 나라들이 어느 지역인지 이름 찾기 (우승 때 "OO 인도양 통일!")
  function areaName() {
    const playable = [...territories.values()].filter((t) => t.playable);
    const clean = (s) => s.replace(/^[^가-힣A-Za-z0-9]+/u, "").trim();
    const sel = state.selected;
    const same = (ids) => ids.length === sel.size && ids.every((id) => sel.has(id));
    const valid = (list) => list.filter((id) => territories.get(id)?.playable);
    if (same(playable.map((t) => t.id))) return "세계";
    const groups = [];
    for (const [code, label] of Object.entries(CONTINENTS)) groups.push([label, playable.filter((t) => t.cont === code).map((t) => t.id)]);
    for (const [name, list] of [...Object.entries(REGIONS), ...Object.entries(SEAS), ...Object.entries(EMPIRES)]) groups.push([clean(name), valid(list)]);
    if (lastTop) groups.push([clean(lastTop.label), lastTop.ids]);
    for (const [label, ids] of groups) if (ids.length && same(ids)) return label;
    // 대륙 여러 개를 통째로 고른 경우 (예: 아시아·유럽)
    const conts = Object.entries(CONTINENTS)
      .map(([code, label]) => [label, playable.filter((t) => t.cont === code).map((t) => t.id)])
      .filter(([, ids]) => ids.length && ids.every((id) => sel.has(id)));
    if (conts.length > 1 && conts.reduce((a, [, ids]) => a + ids.length, 0) === sel.size) {
      const names = conts.map(([l]) => l).sort().join("·");
      // 유럽+아시아는 유라시아, 거기에 아프리카까지면 아프로유라시아
      const SUPER = { [["아시아", "유럽"].sort().join("·")]: "유라시아", [["아시아", "유럽", "아프리카"].sort().join("·")]: "아프로유라시아",
        [["북아메리카", "남아메리카"].sort().join("·")]: "아메리카" };
      return SUPER[names] || conts.map(([l]) => l).join("·");
    }
    // 나라 이름으로 부르기: 1~3개국이면 그 나라들 이름, 대륙 + 1개국이면 "대륙·나라"
    const en = (t) => (t.feature.properties.name || t.name).toUpperCase();
    const picked = [...sel].map((id) => territories.get(id)).filter(Boolean);
    if (picked.length <= 3) {
      state.areaEn = picked.map(en).join(" + ");
      return picked.map((t) => t.name).join("·");
    }
    if (conts.length) {
      const inConts = new Set(conts.flatMap(([, ids]) => ids));
      const rest = picked.filter((t) => !inConts.has(t.id));
      if (rest.length === 1) {
        state.areaEn = [...conts.map(([l]) => AREA_EN[l] || l), en(rest[0])].join(" + ");
        return [...conts.map(([l]) => l), rest[0].name].join("·");
      }
    }
    return "세계";
  }

  function startGame() {
    if (state.selected.size < 2 || sideCount([...state.selected]) < 2) return;
    state.areaEn = null;
    state.area = areaName();
    const token = ++state.runId;
    state.phase = "game";
    state.paused = false;
    state.turn = 0;
    state.alliances = [];
    state.allianceStreak = 0;
    state.finalShown = false;
    $("final-duel").hidden = true;
    document.body.classList.remove("final-mode");
    clearCells();
    calmAll();
    // 큰 나라부터 잘 보이는 색
    assignRealColors([...state.selected].sort((a, b) => (territories.get(b)?.size || 0) - (territories.get(a)?.size || 0)));
    state.nations.clear();
    state.owner.clear();
    state.split.clear();
    for (const id of state.selected) {
      const t = territories.get(id);
      state.nations.set(id, {
        id, a2: t.a2, name: t.name, wins: 0, alive: true, rate: rateOf(id), boost: 0, tech: startTech(rateOf(id), id),
        team: state.teamMode ? state.teams.get(id) || 0 : 0,
      });
      state.owner.set(id, id);
      lookAt(id, null);
    }
    const claims = activeClaims();
    for (const [land, owner] of claims) state.owner.set(land, owner);
    clearFx();
    paintAll();
    document.body.classList.remove("setup-mode");
    $("setup").hidden = true;
    $("victory").hidden = true;
    $("card-alliances").hidden = false;
    $("card-log").hidden = false;
    $("rank-title").textContent = "순위";
    $("rate-tools").hidden = true;
    $("hud").hidden = false;
    $("btn-pause").textContent = "⏸ 일시정지";
    $("log").innerHTML = "";
    state.alliances = activeStartAlliances().map((p) => [...p]);
    for (const [x, y] of state.alliances) {
      addLog(`🤝 시작 동맹: ${flagTag(state.nations.get(x))} 와(과) ${flagTag(state.nations.get(y))}`);
    }
    logChained(closeAlliances());
    for (const [land, owner] of claims) {
      addLog(`🏳️ 미리 차지: ${flagTag(state.nations.get(owner))} 이(가) ${territories.get(land).name} 땅을 가지고 시작`);
    }
    renderInfo();
    updateHud();
    showStage("준비!", "곧 룰렛이 돌아가요");
    setSegments(turnSegs(aliveNations()).segs);
    runGame(token);
  }

  function flushResumers() {
    const rs = state.resumers;
    state.resumers = [];
    rs.forEach((r) => r());
  }

  function setSpeed(v) {
    state.speed = Number(v) || 1;
    $("speed-setup").value = String(state.speed);
    $("speed-game").value = String(state.speed);
  }

  // ───────────────────────── 버튼 연결 ─────────────────────────
  function renderSoundButtons() {
    $("btn-sfx").textContent = SOUND.prefs.sfx ? "🔊 효과음" : "🔇 효과음";
    $("btn-bgm").textContent = SOUND.prefs.bgm ? "🎵 배경음" : "🎵 배경음 꺼짐";
    $("btn-sfx").classList.toggle("off", !SOUND.prefs.sfx);
    $("btn-bgm").classList.toggle("off", !SOUND.prefs.bgm);
  }

  function bindSound() {
    // 처음 누를 때 소리를 켜요 (브라우저 규칙)
    const unlock = () => {
      if (SOUND.unlock() && SOUND.prefs.bgm) SOUND.startBgm();
    };
    document.addEventListener("pointerdown", unlock, true);
    document.addEventListener("keydown", unlock, true);
    document.addEventListener("click", (e) => {
      if (e.target.closest("button, .continent-btn")) SOUND.sfx.click();
    });
    $("btn-sfx").onclick = () => {
      SOUND.setSfx(!SOUND.prefs.sfx);
      renderSoundButtons();
    };
    $("btn-bgm").onclick = () => {
      const on = !SOUND.prefs.bgm;
      SOUND.setBgm(on);
      on ? SOUND.startBgm() : SOUND.stopBgm();
      renderSoundButtons();
    };
    renderSoundButtons();
  }

  function bindUi() {
    bindSound();
    $("btn-start").onclick = startGame;
    applyCustomNames();
    fillSearchList();
    $("map-search").addEventListener("submit", searchCountry);
    $("search-input").addEventListener("change", () => $("map-search").requestSubmit());
    $("btn-zoom-home").onclick = () => zoomHome();
    $("btn-ally-add").onclick = addStartAlliance;
    $("top10-form").addEventListener("submit", onTop10Submit);
    $("btn-real-power").onclick = toggleRealPower;
    $("btn-3d").onclick = () => setMode3d(!mode3d);
    $("btn-real").onclick = () => setRealWar(!realWar);
    setRealWar(realWar);
    setMode3d(mode3d);
    $("btn-podium").onclick = () => showPodium("size");
    $("btn-champs").onclick = () => showPodium("wins");
    $("btn-champ-map").onclick = () => setChampMapMode(true);
    $("btn-champ-map-done").onclick = () => setChampMapMode(false);
    $("btn-champ-bulk").onclick = () => {
      const box = $("champ-bulk");
      box.hidden = !box.hidden;
      if (!box.hidden) renderChampBulk();
    };
    // 찾기는 목록을 숨기기만 해요 (고친 숫자는 그대로)
    $("champ-bulk-filter").oninput = () => {
      const q = $("champ-bulk-filter").value.trim();
      for (const row of $("champ-bulk-list").children) row.hidden = Boolean(q) && !row.dataset.name.includes(q);
    };
    $("btn-champ-bulk-fill").onclick = () => {
      for (const input of $("champ-bulk-list").querySelectorAll("label:not([hidden]) input[data-champ]")) {
        input.value = Math.max(0, Math.round(Number($("champ-bulk-all").value) || 0));
        input.classList.toggle("changed", input.value !== input.dataset.was);
      }
    };
    $("champ-bulk-list").addEventListener("input", (e) => {
      const input = e.target.closest("input[data-champ]");
      if (input) input.classList.toggle("changed", input.value !== input.dataset.was);
    });
    $("btn-champ-bulk-save").onclick = saveChampBulk;
    $("champ-edit-country").onchange = () => ($("champ-edit-count").value = champTotals()[$("champ-edit-country").value] || 0);
    $("champ-edit").addEventListener("submit", (e) => {
      e.preventDefault();
      setChampCount($("champ-edit-country").value, $("champ-edit-count").value);
      showPodium("wins");
    });
    $("btn-podium-again").onclick = () => showPodium();
    $("btn-champ-reset").onclick = () => {
      const btn = $("btn-champ-reset");
      if (!btn.dataset.armed) {
        btn.dataset.armed = "1";
        btn.textContent = "정말 지울까요? 한 번 더 눌러요";
        return;
      }
      delete btn.dataset.armed;
      btn.textContent = "🗑️ 우승 기록 지우기";
      champions = {};
      try {
        localStorage.removeItem(CHAMP_KEY);
      } catch {
        /* 무시 */
      }
      showPodium("wins");
    };
    $("btn-race").onclick = showRace;
    $("btn-hide").onclick = openHide;
    $("hide-seeker").onchange = startHide;
    $("btn-hide-again").onclick = startHide;
    $("btn-hide-auto").onclick = hideRest;
    $("btn-hide-random").onclick = () => {
      const o = [...$("hide-seeker").options];
      $("hide-seeker").value = o[Math.floor(Math.random() * o.length)].value;
      startHide();
    };
    $("btn-hide-close").onclick = () => {
      hideGame.run++;
      $("hide").hidden = true;
    };
    $("btn-race-again").onclick = showRace;
    $("btn-race-close").onclick = () => {
      raceRun++;
      $("race").hidden = true;
    };
    $("btn-podium-close").onclick = () => {
      podiumRun++;
      $("podium").hidden = true;
    };
    renderRealPower();
    $("team-mode").onchange = (e) => {
      state.teamMode = e.target.checked;
      if (state.teamMode && ![...state.selected].some((id) => state.teams.get(id))) {
        autoTeams(); // 처음 켜면 2팀으로 자동으로 나눠요
        return;
      }
      saveTeams();
      refreshSetup();
    };
    $("btn-team-auto").onclick = autoTeams;
    $("btn-team-clear").onclick = () => {
      for (const id of state.selected) state.teams.delete(id);
      saveTeams();
      refreshSetup();
    };
    $("btn-names-reset").onclick = resetAllNames;
    $("btn-colors-reset").onclick = () => {
      for (const id of Object.keys(customColors)) delete customColors[id];
      setCountryColor(null, null);
      refreshSetup();
    };
    $("ranking").addEventListener("click", (e) => {
      const uc = e.target.closest("[data-uncolor]");
      if (uc && state.phase === "setup") {
        setCountryColor(uc.dataset.uncolor, null);
        return refreshSetup();
      }
      const un = e.target.closest("[data-unname]");
      if (un && state.phase === "setup") return renameCountry(un.dataset.unname, "");
      const rn = e.target.closest("[data-rename]");
      if (rn && state.phase === "setup") return startRename(rn);
      const rv = e.target.closest("button[data-revive]");
      if (rv) return reviveNation(rv.dataset.revive);
      const btn = e.target.closest("button[data-atk]");
      if (!btn || state.phase !== "setup") return;
      toggleNoAtk(btn.dataset.atk);
      refreshSetup();
    });
    $("ranking").addEventListener("change", (e) => {
      const sel = e.target.closest("select[data-team-id]");
      if (!sel || state.phase !== "setup") return;
      const v = Number(sel.value);
      v ? state.teams.set(sel.dataset.teamId, v) : state.teams.delete(sel.dataset.teamId);
      saveTeams();
      refreshSetup();
    });
    $("korea-era").innerHTML = KOREA_ERAS.map((e) => `<option value="${e.key}">${e.name} (${e.years})</option>`).join("");
    applyKoreaEra(loadEra());
    $("korea-era").onchange = (e) => {
      applyKoreaEra(e.target.value);
      refreshSetup();
    };
    $("btn-claim-add").onclick = addClaim;
    $("claim-list").addEventListener("click", (e) => {
      if (e.target.closest(".claim-del-all")) return removeAllClaims();
      const btn = e.target.closest(".claim-del");
      if (btn) removeClaim(btn.dataset.land);
    });
    $("ally-list").addEventListener("click", (e) => {
      const btn = e.target.closest(".ally-del");
      if (btn) removeStartAlliance(Number(btn.dataset.i));
    });
    $("ranking").addEventListener("input", onRateInput);
    $("ranking").addEventListener("input", (e) => {
      const c = e.target.closest("input[data-color]");
      if (c && state.phase === "setup") setCountryColor(c.dataset.color, c.value);
    });
    $("ranking").addEventListener("change", (e) => {
      const c = e.target.closest("input[data-color]");
      if (c && state.phase === "setup") refreshSetup();
    });
    $("ranking").addEventListener("change", onRateInput);
    $("ranking").addEventListener("change", (e) => {
      const input = e.target.closest("input[data-tech]");
      if (!input || state.phase !== "setup") return;
      const v = setTech(input.dataset.tech, input.value);
      input.value = v || "";
    });
    $("btn-rates-reset").onclick = () => {
      for (const id of state.selected) state.rates.delete(id);
      saveRates();
      refreshSetup();
    };
    $("btn-rates-all").onclick = () => {
      const v = prompt("고른 나라 모두의 승률을 몇 %로 할까요? (0~100)", String(DEFAULT_RATE));
      if (v === null || v.trim() === "" || !Number.isFinite(Number(v))) return;
      for (const id of state.selected) setRate(id, v);
      refreshSetup();
    };
    $("btn-clear").onclick = () => {
      state.selected.clear();
      refreshSetup();
    };
    $("btn-exit").onclick = () => {
      if (confirm("게임을 그만두고 처음 화면으로 갈까요?")) goSetup();
    };
    $("btn-pause").onclick = () => {
      state.paused = !state.paused;
      $("btn-pause").textContent = state.paused ? "▶ 계속" : "⏸ 일시정지";
      if (!state.paused) flushResumers();
    };
    $("btn-again").onclick = startGame;
    $("btn-home").onclick = goSetup;
    $("speed-setup").onchange = (e) => setSpeed(e.target.value);
    $("speed-game").onchange = (e) => setSpeed(e.target.value);
  }

  // ───────────────────────── 시작 ─────────────────────────
  setupCanvas();
  buildMap();
  bindUi();
  goSetup();
})();

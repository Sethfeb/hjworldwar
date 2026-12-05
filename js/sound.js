// 효과음과 배경음: 소리 파일 없이 Web Audio로 직접 만들어요
const SOUND = (() => {
  "use strict";

  const KEY = "hjworldwar.sound";
  let ctx = null;
  let master, sfxBus, bgmBus;
  const prefs = { sfx: true, bgm: true };
  try {
    Object.assign(prefs, JSON.parse(localStorage.getItem(KEY) || "{}"));
  } catch {
    /* 기본값 사용 */
  }

  function save() {
    try {
      localStorage.setItem(KEY, JSON.stringify(prefs));
    } catch {
      /* 저장 안 돼도 괜찮아요 */
    }
  }

  // 브라우저는 사용자가 한 번 누른 뒤에야 소리를 낼 수 있어요
  function unlock() {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return false;
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = 0.8;
      master.connect(ctx.destination);
      sfxBus = ctx.createGain();
      sfxBus.gain.value = prefs.sfx ? 1 : 0;
      sfxBus.connect(master);
      bgmBus = ctx.createGain();
      bgmBus.gain.value = prefs.bgm ? 0.35 : 0;
      bgmBus.connect(master);
    }
    if (ctx.state === "suspended") ctx.resume();
    return true;
  }

  const hz = (midi) => 440 * 2 ** ((midi - 69) / 12);

  // 소리 하나: 파형, 높이(시작→끝), 길이, 크기
  function tone(bus, { type = "square", f0, f1 = f0, at = 0, dur = 0.12, vol = 0.2, attack = 0.005 }) {
    const t = ctx.currentTime + at;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(bus);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  let noiseBuf = null;
  function noise({ at = 0, dur = 0.3, vol = 0.3, freq = 800, q = 0.7, bus = sfxBus }) {
    if (!noiseBuf) {
      noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
      const d = noiseBuf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    const t = ctx.currentTime + at;
    const s = ctx.createBufferSource();
    s.buffer = noiseBuf;
    const f = ctx.createBiquadFilter();
    f.type = "lowpass";
    f.frequency.setValueAtTime(freq, t);
    f.frequency.exponentialRampToValueAtTime(80, t + dur);
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f).connect(g).connect(bus);
    s.start(t);
    s.stop(t + dur + 0.02);
  }

  const ready = () => ctx && prefs.sfx && ctx.state === "running";

  let lastTick = 0;
  const sfx = {
    // 룰렛 칸이 바뀔 때 딸깍
    tick() {
      if (!ready()) return;
      const now = ctx.currentTime;
      if (now - lastTick < 0.045) return;
      lastTick = now;
      tone(sfxBus, { type: "triangle", f0: 1500, f1: 900, dur: 0.035, vol: 0.12 });
    },
    // 룰렛이 멈췄을 때 띵!
    pick() {
      if (!ready()) return;
      tone(sfxBus, { type: "square", f0: hz(84), dur: 0.09, vol: 0.12 });
      tone(sfxBus, { type: "square", f0: hz(91), at: 0.08, dur: 0.22, vol: 0.12 });
    },
    // 전쟁 시작: 쿵쿵 북소리
    war() {
      if (!ready()) return;
      for (const at of [0, 0.16, 0.32]) {
        tone(sfxBus, { type: "sine", f0: 160, f1: 45, at, dur: 0.22, vol: 0.5 });
        noise({ at, dur: 0.12, vol: 0.15, freq: 1200 });
      }
    },
    // 동맹: 반짝이는 화음
    alliance() {
      if (!ready()) return;
      [72, 76, 79, 84].forEach((m, i) =>
        tone(sfxBus, { type: "triangle", f0: hz(m), at: i * 0.08, dur: 0.5, vol: 0.14 })
      );
    },
    // 승부가 나서 땅을 차지할 때: 펑 + 짧은 팡파르
    conquer() {
      if (!ready()) return;
      noise({ dur: 0.5, vol: 0.35, freq: 900 });
      tone(sfxBus, { type: "sine", f0: 120, f1: 40, dur: 0.4, vol: 0.45 });
      [67, 72, 76].forEach((m, i) =>
        tone(sfxBus, { type: "square", f0: hz(m), at: 0.18 + i * 0.09, dur: 0.16, vol: 0.09 })
      );
    },
    // 세계 통일 팡파르
    victory() {
      if (!ready()) return;
      const notes = [
        [72, 0, 0.14], [72, 0.15, 0.14], [72, 0.3, 0.14], [76, 0.45, 0.4],
        [74, 0.9, 0.14], [76, 1.05, 0.14], [79, 1.2, 0.9],
      ];
      for (const [m, at, dur] of notes) {
        tone(sfxBus, { type: "square", f0: hz(m), at, dur, vol: 0.12 });
        tone(sfxBus, { type: "triangle", f0: hz(m - 12), at, dur, vol: 0.12 });
      }
      [60, 64, 67].forEach((m) => tone(sfxBus, { type: "triangle", f0: hz(m), at: 1.2, dur: 1.2, vol: 0.1 }));
    },
    // 버튼 누를 때 톡
    click() {
      if (!ready()) return;
      tone(sfxBus, { type: "triangle", f0: 900, f1: 600, dur: 0.05, vol: 0.12 });
    },
  };

  // ───────── 배경음: 밝은 8마디 반복 ─────────
  const BPM = 112;
  const STEP = 60 / BPM / 2; // 8분음표
  // 멜로디 (0 = 쉼), 8분음표 64개
  const MELODY = [
    72, 0, 76, 79, 81, 79, 76, 0, 74, 0, 76, 74, 72, 0, 67, 0,
    69, 0, 72, 74, 76, 74, 72, 0, 74, 0, 0, 0, 0, 0, 0, 0,
    72, 0, 76, 79, 81, 79, 84, 0, 81, 0, 79, 76, 74, 0, 76, 0,
    79, 0, 76, 74, 72, 0, 74, 76, 72, 0, 0, 0, 0, 0, 0, 0,
  ];
  // 마디마다 베이스 음 (C, A-, F, G 진행)
  const BASS = [48, 45, 41, 43, 48, 45, 41, 43];

  let bgmTimer = null;
  let nextTime = 0;
  let stepIdx = 0;

  function scheduleBgm() {
    while (nextTime < ctx.currentTime + 0.25) {
      const at = nextTime - ctx.currentTime;
      const m = MELODY[stepIdx % MELODY.length];
      if (m) tone(bgmBus, { type: "square", f0: hz(m), at, dur: STEP * 0.9, vol: 0.06, attack: 0.01 });
      const bar = Math.floor(stepIdx / 8) % BASS.length;
      if (stepIdx % 2 === 0) {
        const b = BASS[bar] + (stepIdx % 4 === 2 ? 12 : 0);
        tone(bgmBus, { type: "triangle", f0: hz(b), at, dur: STEP * 1.6, vol: 0.16, attack: 0.01 });
      }
      if (stepIdx % 4 === 0) noise({ at, dur: 0.06, vol: 0.05, freq: 6000, bus: bgmBus });
      nextTime += STEP;
      stepIdx++;
    }
  }

  function startBgm() {
    if (!ctx || bgmTimer) return;
    nextTime = ctx.currentTime + 0.1;
    stepIdx = 0;
    bgmTimer = setInterval(scheduleBgm, 60);
    scheduleBgm();
  }

  function stopBgm() {
    clearInterval(bgmTimer);
    bgmTimer = null;
  }

  function setSfx(on) {
    prefs.sfx = on;
    save();
    if (ctx) sfxBus.gain.value = on ? 1 : 0;
  }

  function setBgm(on) {
    prefs.bgm = on;
    save();
    if (ctx) bgmBus.gain.setTargetAtTime(on ? 0.35 : 0, ctx.currentTime, 0.05);
  }

  return { unlock, sfx, startBgm, stopBgm, setSfx, setBgm, prefs };
})();

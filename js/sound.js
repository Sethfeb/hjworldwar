// 효과음과 배경음: 소리 파일 없이 Web Audio로 직접 만들어요
const SOUND = (() => {
  "use strict";

  const KEY = "hjworldwar.sound";
  const BGM_VOL = 0.45; // 배경음 크기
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
      bgmBus.gain.value = prefs.bgm ? BGM_VOL : 0;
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
    // 결승전: 북 연타 + 높은 팡파르
    final() {
      if (!ready()) return;
      for (let i = 0; i < 8; i++) noise({ at: i * 0.07, dur: 0.08, vol: 0.12 + i * 0.02, freq: 1500 });
      tone(sfxBus, { type: "sine", f0: 150, f1: 40, at: 0.56, dur: 0.5, vol: 0.55 });
      noise({ at: 0.56, dur: 0.9, vol: 0.3, freq: 5000 });
      [[67, 0.6, 0.15], [72, 0.78, 0.15], [76, 0.96, 0.15], [79, 1.14, 0.6]].forEach(([m, at, dur]) => {
        tone(sfxBus, { type: "square", f0: hz(m), at, dur, vol: 0.11 });
        tone(sfxBus, { type: "triangle", f0: hz(m - 12), at, dur, vol: 0.12 });
      });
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

  // ───────── 배경음: 피아노 곡(audio/bgm.mp3)을 이어서 반복 ─────────
  let bgmBuffer = null;
  let bgmLoading = null;
  let bgmSource = null;
  let bgmWanted = false;

  function loadBgm() {

    if (bgmBuffer || bgmLoading || typeof BGM_DATA === "undefined") return bgmLoading;
    const bin = atob(BGM_DATA);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    bgmLoading = new Promise((resolve, reject) => ctx.decodeAudioData(bytes.buffer, resolve, reject))
      .then((buf) => {
        bgmBuffer = buf;
        if (bgmWanted && !serious) playBgm();
      })
      .catch(() => {
        bgmLoading = null;
      });
    return bgmLoading;
  }

  // ───────── 진지한 배경음 (현실적 전쟁 모드): 낮은 현악 드론 + 전쟁 북 + 금관 화음, 직접 만들어요 ─────────
  let serious = false;
  let seriousBuffer = null;
  let seriousLoading = null;
  function makeSerious() {
    if (seriousBuffer || seriousLoading) return seriousLoading;
    const sr = 44100, bpm = 76, beat = 60 / bpm, bars = 8, dur = bars * 4 * beat;
    const oc = new OfflineAudioContext(2, Math.ceil(sr * dur), sr);
    const out = oc.createGain();
    out.gain.value = 0.9;
    out.connect(oc.destination);
    const f = (m) => 440 * 2 ** ((m - 69) / 12);
    // 단조 진행: Dm - B♭ - Gm - A (두 마디씩)
    const chords = [[38, 50, 53, 57], [34, 46, 50, 53], [31, 43, 46, 50], [33, 45, 49, 52]];
    const pad = (m, t, len, vol, type = "sawtooth", cut = 900) => {
      for (const det of [-6, 6]) {
        const o = oc.createOscillator(), g = oc.createGain(), lp = oc.createBiquadFilter();
        o.type = type;
        o.frequency.value = f(m);
        o.detune.value = det;
        lp.type = "lowpass";
        lp.frequency.value = cut;
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(vol, t + 0.6);
        g.gain.setValueAtTime(vol, t + len - 0.5);
        g.gain.exponentialRampToValueAtTime(0.0001, t + len);
        o.connect(lp).connect(g).connect(out);
        o.start(t);
        o.stop(t + len + 0.05);
      }
    };
    const noise = oc.createBuffer(1, sr, sr);
    const nd = noise.getChannelData(0);
    for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
    const drum = (t, vol, pitch = 70) => {
      const o = oc.createOscillator(), g = oc.createGain();
      o.frequency.setValueAtTime(pitch, t);
      o.frequency.exponentialRampToValueAtTime(pitch * 0.45, t + 0.35);
      g.gain.setValueAtTime(vol, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
      o.connect(g).connect(out);
      o.start(t);
      o.stop(t + 0.55);
      const n = oc.createBufferSource(), ng = oc.createGain(), bp = oc.createBiquadFilter();
      n.buffer = noise;
      bp.type = "bandpass";
      bp.frequency.value = 1800;
      ng.gain.setValueAtTime(vol * 0.35, t);
      ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);
      n.connect(bp).connect(ng).connect(out);
      n.start(t);
      n.stop(t + 0.15);
    };
    const bar = 4 * beat;
    for (let b = 0; b < bars; b++) {
      const t = b * bar;
      const ch = chords[Math.floor(b / 2) % 4];
      if (b % 2 === 0) {
        pad(ch[0] - 12, t, bar * 2, 0.16, "sawtooth", 400); // 아주 낮은 현악
        for (const m of ch.slice(1)) pad(m, t, bar * 2, 0.05, "sawtooth", 1100);
      }
      // 전쟁 북: 쿵 . 쿵쿵 | 쿵 . 쿵 .
      drum(t, 0.7, 62);
      drum(t + beat * 1.5, 0.35, 90);
      drum(t + beat * 2, 0.55, 62);
      drum(t + beat * 2.5, 0.3, 90);
      drum(t + beat * 3, 0.5, 62);
      if (b % 4 === 3) for (let k = 0; k < 4; k++) drum(t + beat * 3 + k * beat * 0.25, 0.25 + k * 0.08, 110); // 작은북 몰아치기
      // 금관 같은 짧은 화음
      if (b % 2 === 1) for (const m of ch.slice(1)) pad(m + 12, t + beat * 2, beat * 1.8, 0.05, "square", 1600);
    }
    seriousLoading = oc.startRendering().then((buf) => {
      seriousBuffer = buf;
      if (bgmWanted && serious) playBgm();
    });
    return seriousLoading;
  }

  function setSerious(on) {
    if (serious === on) return;
    serious = on;
    if (!ctx || !bgmWanted) return;
    if (bgmSource) {
      bgmSource.stop();
      bgmSource.disconnect();
      bgmSource = null;
    }
    startBgm();
  }

  function playBgm() {
    const buf = serious ? seriousBuffer : bgmBuffer;
    if (!buf || bgmSource) return;
    bgmSource = ctx.createBufferSource();
    bgmSource.buffer = buf;
    bgmSource.loop = true; // 끊김 없이 반복
    bgmSource.connect(bgmBus);
    bgmSource.start();
  }

  function startBgm() {
    if (!ctx) return;
    bgmWanted = true;
    if (serious) {
      if (seriousBuffer) playBgm();
      else makeSerious();
    } else if (bgmBuffer) playBgm();
    else loadBgm();
  }

  function stopBgm() {
    bgmWanted = false;
    if (bgmSource) {
      bgmSource.stop();
      bgmSource.disconnect();
      bgmSource = null;
    }
  }

  function setSfx(on) {
    prefs.sfx = on;
    save();
    if (ctx) sfxBus.gain.value = on ? 1 : 0;
  }

  function setBgm(on) {
    prefs.bgm = on;
    save();
    if (ctx) bgmBus.gain.setTargetAtTime(on ? BGM_VOL : 0, ctx.currentTime, 0.05);
  }

  return { unlock, sfx, startBgm, stopBgm, setSfx, setBgm, setSerious, prefs };
})();

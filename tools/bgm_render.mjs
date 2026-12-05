import * as fs from "node:fs/promises";
import { BasicMIDI, SoundBankLoader, SpessaSynthProcessor, SpessaSynthSequencer } from "spessasynth_core";
const [sfPath, midPath, outPath] = process.argv.slice(2);
const sf = await fs.readFile(sfPath); const mid = await fs.readFile(midPath);
const midi = BasicMIDI.fromArrayBuffer(mid.buffer.slice(mid.byteOffset, mid.byteOffset + mid.byteLength));
const bank = SoundBankLoader.fromArrayBuffer(sf.buffer.slice(sf.byteOffset, sf.byteOffset + sf.byteLength));
const sr = 44100;
const synth = new SpessaSynthProcessor(sr, { eventsEnabled: false });
synth.soundBankManager.addSoundBank(bank, "main");
await synth.ready;
synth.setSystemParameter?.("autoAllocateVoices", true);
const seq = new SpessaSynthSequencer(synth);
seq.loadNewSongList([midi]); seq.play();
const n = Math.ceil(sr * (midi.duration + 1));
const L = new Float32Array(n), R = new Float32Array(n);
let f = 0;
while (f < n) { seq.processTick(); const b = Math.min(128, n - f); synth.process(L, R, f, b); f += b; }
const out = new Float32Array(n * 2);
for (let i = 0; i < n; i++) { out[2*i] = L[i]; out[2*i+1] = R[i]; }
await fs.writeFile(outPath, Buffer.from(out.buffer));
console.log("rendered", midi.duration);

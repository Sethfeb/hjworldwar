# 배경음 다시 만들기

배경음(`audio/bgm.mp3`)은 이 게임용으로 새로 쓴 행진곡이에요. 악보는 `bgm_compose.py`에 있어요.

```bash
# 1) 악보 → MIDI (같은 곡을 2번 이어서 써요)
python3 tools/bgm_compose.py 2 bgm.mid
# 2) MIDI → 소리 (GeneralUser GS 사운드폰트, spessasynth_core)
npm i generaluser spessasynth_core
node tools/bgm_render.mjs node_modules/generaluser/GeneralUser.sf2 bgm.mid out.f32
# 3) 두 번째 반복(48~96초)만 잘라 mp3로 만들면 끊김 없이 반복돼요
ffmpeg -f f32le -ar 44100 -ac 2 -i out.f32 -ss 48 -t 48 -c:a libmp3lame -b:a 96k audio/bgm.mp3
# 4) audio/bgm.mp3를 base64로 바꿔 js/bgm-data.js의 BGM_DATA에 넣어요
```

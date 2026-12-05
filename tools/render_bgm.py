# 배경음 만들기: python3 tools/render_bgm.py <피아노 샘플 폴더>
# 그다음: ffmpeg -f f32le -ar 44100 -ac 2 -i bgm.f32 -c:a libmp3lame -b:a 96k audio/bgm.mp3
import numpy as np, subprocess, glob, os, re, sys
SR=44100
SAMPDIR=sys.argv[1] if len(sys.argv)>1 else 'piano-samples'  # npm @audio-samples/piano-mp3-velocity8 의 audio 폴더
names={'C':0,'D#':3,'F#':6,'A':9}
samples={}
for f in glob.glob(SAMPDIR+'/*.mp3'):
    m=re.match(r'([A-G]#?)(\d)v8\.mp3',os.path.basename(f))
    midi=12*(int(m.group(2))+1)+names[m.group(1)]
    raw=subprocess.run(['ffmpeg','-v','quiet','-i',f,'-f','f32le','-ac','2','-ar',str(SR),'-'],capture_output=True).stdout
    samples[midi]=np.frombuffer(raw,dtype=np.float32).reshape(-1,2).copy()
keys=sorted(samples)

def note_audio(midi,dur,vel):
    base=min(keys,key=lambda k:abs(k-midi))
    s=samples[base]; ratio=2**((midi-base)/12)
    rel=0.35
    n=int((dur+rel)*SR)
    idx=np.arange(n)*ratio
    idx=idx[idx<len(s)-1]
    i0=idx.astype(int); fr=(idx-i0)[:,None]
    out=s[i0]*(1-fr)+s[i0+1]*fr
    env=np.ones(len(out))
    k=int(dur*SR)
    if k<len(out):
        t=np.arange(len(out)-k)/SR
        env[k:]=np.exp(-t/0.08)
    return out*env[:,None]*vel

BPM=132; BEAT=60/BPM; BAR=4*BEAT
CH={'C':(48,[60,64,67]),'G':(43,[59,62,67]),'Am':(45,[60,64,69]),'F':(41,[60,65,69]),'Em':(40,[59,64,67])}
A=[('C',[(72,1),(76,.5),(79,.5),(84,1.5),(79,.5)]),
   ('G',[(81,.5),(79,.5),(77,.5),(76,.5),(74,2)]),
   ('Am',[(76,1),(72,.5),(76,.5),(81,1.5),(79,.5)]),
   ('F',[(77,.5),(76,.5),(74,.5),(72,.5),(69,2)]),
   ('C',[(72,1),(76,.5),(79,.5),(84,1),(86,1)]),
   ('G',[(86,1.5),(84,.5),(83,.5),(81,.5),(79,1)]),
   ('F',[(81,1),(84,.5),(81,.5),(79,1),(77,1)]),
   ('G',[(76,.5),(77,.5),(79,1),(74,2)])]
B=[('Am',[(76,1.5),(74,.5),(72,1),(71,1)]),
   ('F',[(69,1.5),(72,.5),(77,2)]),
   ('C',[(76,1.5),(74,.5),(72,1),(79,1)]),
   ('G',[(79,1),(77,.5),(76,.5),(74,2)]),
   ('Am',[(76,.5),(77,.5),(79,1),(84,1),(83,.5),(81,.5)]),
   ('F',[(81,1),(77,1),(81,1),(84,1)]),
   ('G',[(83,1.5),(81,.5),(79,1),(77,1)]),
   ('G',[(74,.5),(76,.5),(77,.5),(79,.5),(83,2)])]
Cb=[('F',[(81,1),(79,.5),(77,.5),(72,2)]),
   ('G',[(79,1),(77,.5),(76,.5),(74,2)]),
   ('Em',[(79,1),(76,.5),(79,.5),(83,1.5),(81,.5)]),
   ('Am',[(84,3),(81,1)]),
   ('F',[(77,.5),(81,.5),(84,1),(77,.5),(81,.5),(84,1)]),
   ('G',[(79,.5),(83,.5),(86,1),(79,.5),(83,.5),(86,1)]),
   ('C',[(88,2),(84,1),(79,1)]),
   ('G',[(79,1),(81,.5),(83,.5),(86,2)])]
song=[(b,False) for b in A]+[(b,False) for b in B]+[(b,True) for b in A]+[(b,True) for b in Cb]
for (c,mel),_ in song: assert abs(sum(d for _,d in mel)-4)<1e-9,(c,mel)

total=len(song)*BAR
buf=np.zeros((int((total+4)*SR),2),dtype=np.float32)
def add(t,a):
    i=int(t*SR); buf[i:i+len(a)]+=a[:len(buf)-i]
rng=np.random.default_rng(7)
for bi,((c,mel),full) in enumerate(song):
    t0=bi*BAR
    root,chord=CH[c]
    # 왼손: 1·3박 베이스, 2·4박 화음
    add(t0,note_audio(root,BEAT*0.9,0.55)); add(t0,note_audio(root+12,BEAT*0.9,0.3))
    add(t0+2*BEAT,note_audio(root+7,BEAT*0.9,0.45))
    for bt in (1,3):
        for m in chord: add(t0+bt*BEAT+rng.uniform(0,0.006),note_audio(m,BEAT*0.45,0.22))
    if full:
        for bt in (1.5,3.5):
            for m in chord: add(t0+bt*BEAT,note_audio(m,BEAT*0.3,0.13))
    # 오른손 멜로디
    t=t0
    for m,d in mel:
        v=0.62+rng.uniform(-0.04,0.04)
        add(t,note_audio(m,d*BEAT*0.92,v))
        if full: add(t+0.004,note_audio(m-12,d*BEAT*0.92,v*0.55))
        t+=d*BEAT
# 잔향: 감쇠하는 노이즈 IR, FFT 컨볼루션
irn=int(1.6*SR); tt=np.arange(irn)/SR
ir=(rng.standard_normal((irn,2))*np.exp(-tt/0.45)[:,None]).astype(np.float32)
ir[:int(0.015*SR)]=0; ir/=np.sqrt((ir**2).sum(0))
def conv(x,h):
    n=1<<int(np.ceil(np.log2(len(x)+len(h))))
    return np.fft.irfft(np.fft.rfft(x,n)*np.fft.rfft(h,n),n)[:len(x)]
wet=np.stack([conv(buf[:,i],ir[:,i]) for i in range(2)],1)
mix=buf+0.18*wet
# 이음매 없는 반복: 끝의 꼬리를 앞에 더하기
L=int(total*SR)
loop=mix[:L].copy(); tail=mix[L:]; loop[:len(tail)]+=tail
loop/=np.abs(loop).max()/0.89
open('bgm.f32','wb').write(loop.astype(np.float32).tobytes())
print('seconds',total)

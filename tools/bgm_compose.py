# 귀여운 세계대전 행진곡: MIDI 만들기 (GM 악기)
import struct, sys
TPB=480; BPM=120
def T(beats): return int(round(beats*TPB))

A_MEL=[[(67,.75),(67,.25),(72,1),(72,.75),(74,.25),(76,1)],
       [(74,.75),(72,.25),(71,1),(67,2)],
       [(69,.75),(69,.25),(72,1),(77,.75),(76,.25),(74,1)],
       [(76,1.5),(72,.5),(67,2)],
       [(67,.75),(67,.25),(72,1),(72,.75),(74,.25),(76,1)],
       [(77,.75),(76,.25),(74,.75),(72,.25),(76,2)],
       [(74,.75),(76,.25),(77,1),(79,.75),(77,.25),(74,1)],
       [(72,3),(0,1)]]
A_CH=[[('C',4)],[('G',4)],[('F',4)],[('C',4)],[('C',4)],[('Am',4)],[('F',2),('G',2)],[('C',4)]]
B_MEL=[[(76,.5),(76,.5),(77,.5),(76,.5),(74,1),(72,1)],
       [(71,.5),(71,.5),(72,.5),(71,.5),(68,2)],
       [(69,.5),(72,.5),(76,.5),(81,.5),(79,1),(77,1)],
       [(76,3),(0,1)],
       [(77,.5),(77,.5),(81,.5),(77,.5),(76,1),(74,1)],
       [(76,.5),(76,.5),(79,.5),(76,.5),(72,2)],
       [(74,.5),(78,.5),(81,1),(79,1),(77,1)],
       [(79,.75),(79,.25),(79,.75),(79,.25),(79,.5),(81,.5),(83,1)]]
B_CH=[[('Am',4)],[('E',4)],[('Am',4)],[('E',4)],[('F',4)],[('C',4)],[('D7',2),('G',2)],[('G',4)]]
for m in A_MEL+B_MEL: assert abs(sum(d for _,d in m)-4)<1e-9, m
VOICE={'C':[60,64,67],'G':[59,62,67],'F':[60,65,69],'Am':[60,64,69],'E':[59,64,68],'D7':[60,62,66]}
ROOT={'C':36,'G':43,'F':41,'Am':45,'E':40,'D7':38}

TRP,TBN,HRN,TUBA,STR,PIZZ,GLK,CLA,BSN,DR=0,1,2,3,4,5,6,7,8,9
PROG={TRP:56,TBN:57,HRN:60,TUBA:58,STR:48,PIZZ:45,GLK:9,CLA:71,BSN:70}
VOL={TRP:100,TBN:85,HRN:80,TUBA:95,STR:80,PIZZ:100,GLK:80,CLA:85,BSN:95}
PAN={TRP:70,TBN:50,HRN:40,TUBA:64,STR:60,PIZZ:80,GLK:90,CLA:50,BSN:70}
ev=[]  # (tick, order, bytes)
def note(ch,t,p,d,v):
    if p<=0: return
    ev.append((t,1,bytes([0x90|ch,p,v]))); ev.append((t+max(1,d),0,bytes([0x80|ch,p,0])))

def melody(ch,t0,mel,v,shift=0,leg=0.9):
    t=t0
    for p,d in mel:
        note(ch,t,p+shift if p else 0,T(d*leg),v); t+=T(d)

def harmony(t0,chs,style,tuba=TUBA,off=HRN,offv=70,sus=None,susv=50):
    t=t0
    for c,beats in chs:
        r=ROOT[c]
        for b in range(int(beats)):
            bt=t+T(b)
            if b%2==0: note(tuba,bt,r+(7 if (b%4==2 or (beats==2 and b==1)) else 0),T(.8),88)
            else:
                for p in VOICE[c]: note(off,bt,p,T(.35 if style=='march' else .25),offv)
        if sus is not None:
            for p in VOICE[c]: note(sus,t,p-12 if p>64 else p,T(beats)-10,susv)
        t+=T(beats)

def drums(t0,bars,kind,fill_last=True,crash=False):
    for i in range(bars):
        b=t0+T(4*i)
        last=fill_last and i==bars-1
        if kind=='march':
            note(DR,b,36,60,100); note(DR,b+T(2),36,60,90)
            if not last:
                for k,v in [(0,95),(.5,55),(.75,60),(1,85),(1.5,55),(2,95),(2.5,55),(2.75,60),(3,85),(3.5,60)]:
                    note(DR,b+T(k),38,40,v)
            else:
                for k in range(16): note(DR,b+T(k*.25),38,30,50+k*4)
        else:  # 살금살금
            for k in (1,3): note(DR,b+T(k),37,40,70)   # 림샷
            for k in (0,1,2,3): note(DR,b+T(k+.5),42,30,55)
            if last:
                for k in range(8): note(DR,b+T(2+k*.25),38,30,45+k*7)
        if crash and i==0: note(DR,b,49,200,100)

t=0
# A: 호른 멜로디 + 행진 리듬
melody(HRN,t,[n for m in A_MEL for n in m],92); melody(STR,t,[n for m in A_MEL for n in m],60,shift=12)
for i in range(8): harmony(t+T(4*i),A_CH[i],'march',off=TBN,offv=62)
drums(t,8,'march'); t+=T(32)
# B: 피치카토 + 글로켄 + 클라리넷, 귀엽게 살금살금
melody(GLK,t,[n for m in B_MEL for n in m],85,shift=12,leg=.6); melody(CLA,t,[n for m in B_MEL for n in m],80,leg=.75)
for i in range(8): harmony(t+T(4*i),B_CH[i],'sneak',tuba=BSN,off=PIZZ,offv=85)
drums(t,8,'sneak'); t+=T(32)
# A': 트럼펫 + 트롬본 + 현악 + 글로켄, 크게
melody(TRP,t,[n for m in A_MEL for n in m],108); melody(TBN,t,[n for m in A_MEL for n in m],80,shift=-12)
melody(GLK,t,[n for m in A_MEL for n in m],70,shift=12,leg=.5)
for i in range(8): harmony(t+T(4*i),A_CH[i],'march',off=HRN,offv=78,sus=STR,susv=62)
drums(t,8,'march',crash=True); t+=T(32)
LOOP=t

loops=int(sys.argv[1]) if len(sys.argv)>1 else 2
base=list(ev); ev=[]
for L in range(loops):
    for tk,o,b in base: ev.append((tk+L*LOOP,o,b))
head=[(0,-1,bytes([0xFF,0x51,3])+(60000000//BPM).to_bytes(3,'big'))]
for ch,pg in PROG.items():
    head+= [(0,-1,bytes([0xC0|ch,pg])),(0,-1,bytes([0xB0|ch,7,VOL[ch]])),(0,-1,bytes([0xB0|ch,10,PAN[ch]])),(0,-1,bytes([0xB0|ch,91,45]))]
head.append((0,-1,bytes([0xB9,7,100])))
allev=sorted(head+ev,key=lambda e:(e[0],e[1]))
def vlq(n):
    out=[n&0x7f]; n>>=7
    while n: out.append((n&0x7f)|0x80); n>>=7
    return bytes(reversed(out))
trk=b''; last=0
for tk,o,b in allev: trk+=vlq(tk-last)+b; last=tk
trk+=vlq(T(4))+b'\xff\x2f\x00'
open(sys.argv[2] if len(sys.argv)>2 else 'bgm.mid','wb').write(b'MThd'+struct.pack('>IHHH',6,0,1,TPB)+b'MTrk'+struct.pack('>I',len(trk))+trk)
print('loop seconds', LOOP/TPB*60/BPM)

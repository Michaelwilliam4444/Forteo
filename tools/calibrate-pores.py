# Calibrates the skeletal-gyroid threshold so mean pore chord length follows 1.0 → 0.5 (art direction only).
# Output used in public/js/scene.js PORE_TO_THRESHOLD.
import numpy as np
rng=np.random.default_rng(1)
def g(q): return np.sin(q[...,0])*np.cos(q[...,1])+np.sin(q[...,1])*np.cos(q[...,2])+np.sin(q[...,2])*np.cos(q[...,0])
# random lines, sample void chord lengths
N=3000; L=60.0; n=6000
o=rng.uniform(0,2*np.pi*10,(N,3)); d=rng.normal(size=(N,3)); d/=np.linalg.norm(d,axis=1,keepdims=True)
t=np.linspace(0,L,n); P=o[:,None,:]+d[:,None,:]*t[None,:,None]; G=g(P)
dt=t[1]-t[0]
def chord(c):
    void=G<c   # solid where g>c
    lens=[]
    for row in void:
        x=np.diff(np.concatenate([[0],row.astype(np.int8),[0]]))
        s=np.where(x==1)[0]; e=np.where(x==-1)[0]
        l=(e-s)[1:-1]*dt
        lens.extend(l)
    lens=np.array(lens); return lens.mean(), (G>c).mean()
cs=np.linspace(1.2,-0.6,37)
res=[(c,)+chord(c) for c in cs]
for c,m,sf in res: print(f'c={c:+.3f} meanVoidChord={m:.3f} solid={sf:.3f}')
np.save('calib.npy',np.array(res))

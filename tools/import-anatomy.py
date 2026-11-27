"""Imports licensed anatomical meshes (BodyParts3D, CC BY-SA 2.1 JP) and converts them
into signed-distance grids that tools/build-model.mjs turns into the glass hip.

Source: BodyParts3D, (c) The Database Center for Life Science (DBCLS), licensed CC BY-SA 2.1 Japan.
https://lifesciencedb.jp/bp3d/ — STL mirror: github.com/Kevin-Mattheus-Moerman/BodyParts3D

Usage: python3 tools/import-anatomy.py <dir with FMA*.stl> <out dir>
Scene frame: +x = patient's left (viewer's right, anterior view), +y = up, +z = anterior. 1 unit = 88 mm.
"""
import json, struct, sys, os
import numpy as np
from scipy import ndimage

SRC, OUT = sys.argv[1], sys.argv[2]
os.makedirs(OUT, exist_ok=True)
MM = 1.0 / 88.0
PEDESTAL_Y = -2.32

GROUPS = {  # FMA ids
    'common': ['FMA16586', 'FMA16587', 'FMA16202', 'FMA24475', 'FMA13072', 'FMA13073', 'FMA13074', 'FMA13075', 'FMA13076'],
    'rFemur': ['FMA24474'],
    'discs': ['FMA16033', 'FMA16034', 'FMA16035', 'FMA16036', 'FMA16037'],
}

def read_stl(path):
    b = open(path, 'rb').read(); n = struct.unpack('<I', b[80:84])[0]
    a = np.frombuffer(b[84:84 + n * 50], dtype=np.dtype([('n', '<3f4'), ('v', '<9f4'), ('a', '<u2')]))
    return a['v'].reshape(-1, 3, 3).astype(np.float64)

def to_scene(v, origin):
    # BodyParts3D: x = patient left (+), y = posterior (+), z = superior (+), millimetres
    s = np.empty_like(v); s[..., 0] = v[..., 0]; s[..., 1] = v[..., 2]; s[..., 2] = -v[..., 1]
    return (s - origin) * MM

# ---------- landmarks from the right femur ----------
rf = read_stl(f'{SRC}/FMA24474.stl')
pts = rf.reshape(-1, 3)
# femoral head: sphere fit to the top 30 mm, medial half
top = pts[:, 2].max()
cand = pts[(pts[:, 2] > top - 32) & (pts[:, 0] > np.percentile(pts[pts[:, 2] > top - 32][:, 0], 45))]
A = np.c_[2 * cand, np.ones(len(cand))]; f = (cand ** 2).sum(1)
c, *_ = np.linalg.lstsq(A, f, rcond=None); head_mm = c[:3]; head_r = float(np.sqrt(c[3] + (head_mm ** 2).sum()))
# shaft axis: PCA of the mid-shaft
shaft = pts[(pts[:, 2] > top - 260) & (pts[:, 2] < top - 130)]
sc = shaft.mean(0); _, _, vt = np.linalg.svd(shaft - sc); ax = vt[0] * np.sign(vt[0][2])
# neck axis: from head centre to the shaft axis at head height (projected)
t = (head_mm[2] - sc[2]) / ax[2]; neck_end = sc + ax * t
# greater trochanter apex: most lateral point in the proximal 70 mm
prox = pts[pts[:, 2] > top - 70]; gt = prox[np.argmin(prox[:, 0])]  # right femur: lateral = more negative x
# origin so the right femoral head lands at the same place as the previous model (-1.03, -0.22, 0.02)
head_scene_mm = np.array([head_mm[0], head_mm[2], -head_mm[1]])
origin = head_scene_mm - np.array([-1.03, -0.22, 0.02]) / MM

def S(p_mm): return (np.array([p_mm[0], p_mm[2], -p_mm[1]]) - origin) * MM
land = {
    'headCenter': S(head_mm).tolist(), 'headRadius': head_r * MM, 'neckEnd': S(neck_end).tolist(),
    'greaterTrochanter': S(gt).tolist(), 'shaftAxis': [float(ax[0]), float(ax[2]), float(-ax[1])], 'pedestalY': PEDESTAL_Y,
    'source': 'BodyParts3D (DBCLS), CC BY-SA 2.1 JP', 'mmPerUnit': 88,
}

# ---------- voxelise (scanline parity along z) + signed distance ----------
def sdf_grid(tris, vox, pad=0.06, clip_y=None):
    lo = tris.reshape(-1, 3).min(0) - pad; hi = tris.reshape(-1, 3).max(0) + pad
    if clip_y is not None: lo[1] = max(lo[1], clip_y - pad)
    n = np.ceil((hi - lo) / vox).astype(int) + 1
    xs = lo[0] + np.arange(n[0]) * vox; ys = lo[1] + np.arange(n[1]) * vox
    occ = np.zeros(n, dtype=bool)
    p0, p1, p2 = tris[:, 0], tris[:, 1], tris[:, 2]
    tmin = np.floor((np.minimum(np.minimum(p0, p1), p2)[:, :2] - lo[:2]) / vox).astype(int)
    tmax = np.ceil((np.maximum(np.maximum(p0, p1), p2)[:, :2] - lo[:2]) / vox).astype(int)
    hits_c, hits_z = [], []
    span = (tmax - tmin).max(0) + 1
    for dx in range(span[0]):
        for dy in range(span[1]):
            ix = tmin[:, 0] + dx; iy = tmin[:, 1] + dy
            ok = (ix <= tmax[:, 0]) & (iy <= tmax[:, 1]) & (ix >= 0) & (iy >= 0) & (ix < n[0]) & (iy < n[1])
            if not ok.any(): continue
            px = lo[0] + ix[ok] * vox + 1e-7; py = lo[1] + iy[ok] * vox + 1e-7
            a, b, c = p0[ok], p1[ok], p2[ok]
            d = (b[:, 1] - c[:, 1]) * (a[:, 0] - c[:, 0]) + (c[:, 0] - b[:, 0]) * (a[:, 1] - c[:, 1])
            good = np.abs(d) > 1e-12
            l1 = ((b[:, 1] - c[:, 1]) * (px - c[:, 0]) + (c[:, 0] - b[:, 0]) * (py - c[:, 1])) / np.where(good, d, 1)
            l2 = ((c[:, 1] - a[:, 1]) * (px - c[:, 0]) + (a[:, 0] - c[:, 0]) * (py - c[:, 1])) / np.where(good, d, 1)
            l3 = 1 - l1 - l2
            inside = good & (l1 >= 0) & (l2 >= 0) & (l3 >= 0)
            if not inside.any(): continue
            z = l1 * a[:, 2] + l2 * b[:, 2] + l3 * c[:, 2]
            hits_c.append((ix[ok][inside] * n[1] + iy[ok][inside])); hits_z.append(z[inside])
    hc = np.concatenate(hits_c); hz = np.concatenate(hits_z)
    order = np.lexsort((hz, hc)); hc, hz = hc[order], hz[order]
    # parity fill per column
    starts = np.flatnonzero(np.r_[True, hc[1:] != hc[:-1]]); ends = np.r_[starts[1:], len(hc)]
    zs = lo[2] + np.arange(n[2]) * vox
    for s, e in zip(starts, ends):
        zz = hz[s:e]
        if len(zz) % 2: zz = zz[:-1]  # tolerate a single bad crossing
        col = hc[s]; i, j = divmod(col, n[1])
        for k in range(0, len(zz), 2):
            occ[i, j, (zs >= zz[k]) & (zs <= zz[k + 1])] = True
    occ = ndimage.binary_closing(occ, iterations=1)
    occ = ndimage.binary_fill_holes(occ)
    if clip_y is not None: occ[:, ys < clip_y, :] = False
    d_out = ndimage.distance_transform_edt(~occ) * vox
    d_in = ndimage.distance_transform_edt(occ) * vox
    sdf = (d_out - d_in + np.where(occ, vox * 0.5, -vox * 0.5)).astype(np.float32)
    sdf = ndimage.gaussian_filter(sdf, 0.8)  # smooth stair-steps
    return sdf, lo, n

meta = {'landmarks': land, 'grids': {}}
for name, ids in GROUPS.items():
    tris = np.concatenate([to_scene(read_stl(f'{SRC}/{i}.stl'), origin) for i in ids])
    if name in ('common', 'rFemur'):  # specimen cut: femoral shafts stand on the pedestal
        keep = tris[:, :, 1].max(1) > PEDESTAL_Y - 0.2; tris = tris[keep]
    vox = {'common': 0.013, 'rFemur': 0.009, 'discs': 0.01}[name]
    sdf, lo, n = sdf_grid(tris, vox, clip_y=PEDESTAL_Y if name != 'discs' else None)
    sdf.transpose(2, 1, 0).astype('<f4').tofile(f'{OUT}/{name}.f32')  # x fastest
    meta['grids'][name] = {'min': lo.tolist(), 'size': [int(v) for v in n], 'voxel': vox}
    print(name, 'grid', n, 'inside voxels', int((sdf < 0).sum()))
json.dump(meta, open(f'{OUT}/anatomy.json', 'w'), indent=1)
print(json.dumps(land, indent=1))

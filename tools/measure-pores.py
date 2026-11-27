"""Measures projected pore openings in fixed regions of state renders 0..5.

Usage: python3 tools/measure-pores.py <dir with state0.png..state5.png> <out_dir>
All renders must come from the same camera, zoom, lighting and bone position
(HipScene.renderState with pose 'closeup', 900x900). Regions are fixed pixel
boxes of trabecular bone AWAY from the fracture gap, so any change is pore
change, not fragment movement. Targets (art direction, 9 Nov): 1.0, 0.8, 0.6, 0.4, 0.2, 0 (closed when healed).
"""
import json, sys
import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage

src, out = sys.argv[1], sys.argv[2]
REGIONS = {'femoral shaft': (585, 720, 655, 860), 'pubic ramus (pelvis)': (690, 110, 800, 250)}
DARK = 135  # luminance below this = visible pore opening (dark cavity seen through the shell)

rows, crops = [], []
for st in range(6):
    im = Image.open(f'{src}/state{st}.png').convert('RGB')
    lum = np.asarray(im.convert('L')).astype(np.float32)
    rec = {'state': st}
    for name, (x0, y0, x1, y1) in REGIONS.items():
        r = lum[y0:y1, x0:x1]
        pores = r < DARK
        lab, n = ndimage.label(pores)
        sizes = ndimage.sum(np.ones_like(lab), lab, range(1, n + 1)) if n else np.array([])
        sizes = sizes[sizes >= 4]
        eqd = 2 * np.sqrt(sizes / np.pi) if len(sizes) else np.array([0.0])
        rec[name] = {'poreAreaFraction': round(float(pores.mean()), 4), 'meanPoreDiameterPx': round(float(eqd.mean()), 2), 'poreCount': int(len(sizes))}
    rows.append(rec)
    crops.append(im)

base = {name: rows[0][name]['meanPoreDiameterPx'] for name in REGIONS}
for r in rows:
    for name in REGIONS:
        r[name]['diameterVsState0'] = round(r[name]['meanPoreDiameterPx'] / base[name], 3) if base[name] else None
json.dump({'regions': REGIONS, 'darkThreshold': DARK, 'targets': [1.0, 0.8, 0.6, 0.4, 0.2, 0.0], 'rows': rows}, open(f'{out}/pore-measurements.json', 'w'), indent=2)

# contact sheet: full frames (top) + enlarged crops of each fixed region
tile = 300
sheet = Image.new('RGB', (tile * 6, tile + 2 * 220 + 40), 'white'); d = ImageDraw.Draw(sheet)
for st, im in enumerate(crops):
    full = im.copy(); dd = ImageDraw.Draw(full)
    for (x0, y0, x1, y1) in REGIONS.values(): dd.rectangle([x0, y0, x1, y1], outline=(236, 179, 1), width=4)
    sheet.paste(full.resize((tile, tile)), (st * tile, 0))
    for k, (x0, y0, x1, y1) in enumerate(REGIONS.values()):
        c = im.crop((x0, y0, x1, y1)); s = min(280 / c.width, 210 / c.height); c = c.resize((int(c.width * s), int(c.height * s)), Image.NEAREST)
        sheet.paste(c, (st * tile + (tile - c.width) // 2, tile + 10 + k * 220))
    d.text((st * tile + 8, 8), f'state {st}', fill=(39, 51, 138))
    r = rows[st]
    d.text((st * tile + 8, tile + 2 * 220 + 14), ' / '.join(f"{v['diameterVsState0']:.2f}" for k, v in r.items() if k != 'state'), fill=(39, 51, 138))
sheet.save(f'{out}/six-state-contact-sheet.png')
for r in rows: print(r)

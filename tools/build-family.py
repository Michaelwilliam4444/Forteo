"""Builds the layered family animation assets from the brochure cover photo.

Source: BX0223B9086_042026_letter.pdf, PDF page 3 (printed page 1), embedded
2048x1536 JPEG. This is a flattened photograph, NOT vector artwork. Layers are
cut with an automatic matte (rembg isnet) + hand-drawn polygons. Faces are never
warped; motion is limited to rigid transforms of whole people and limb layers.

Usage: python3 tools/build-family.py <cover.png> <matte.png> <out_dir>
  cover.png : the full 2048x1536 cover image extracted with pdfimages
  matte.png : rembg mask of the crop (40,420)-(1330,1440)
"""
import json, sys
import numpy as np
import cv2
from PIL import Image, ImageDraw, ImageFilter

cover, matte_path, out = sys.argv[1:4]
CROP = (40, 420, 1285, 1440)                      # in cover pixels
OX, OY = CROP[0], CROP[1]
img = Image.open(cover).convert('RGB').crop(CROP)
W, H = img.size
matte = np.array(Image.open(matte_path).convert('L')).astype(np.float32) / 255.0

def poly(points):
    m = Image.new('L', (W, H), 0)
    ImageDraw.Draw(m).polygon([(x - OX, y - OY) for x, y in points], fill=255)
    return np.array(m).astype(np.float32) / 255.0

# --- regions in COVER coordinates ---------------------------------------------
P_BOY = [(40, 600), (300, 640), (320, 700), (345, 770), (370, 900), (390, 1440), (40, 1440)]
P_GIRL_BODY = [(1340, 420), (1075, 420), (1060, 780), (1060, 1250), (1015, 1260), (1015, 1440), (1340, 1440)]
P_GIRL_ARM = [(1075, 800), (1000, 838), (886, 836), (886, 905), (1000, 905), (1075, 910)]   # her left arm to the wrist
P_GMA_FOREARM = [(575, 806), (640, 808), (822, 812), (886, 820), (886, 854), (822, 850), (640, 868), (575, 868)]
P_GPA_ARM = [(250, 470), (365, 470), (405, 600), (425, 700), (385, 742), (335, 700), (272, 600)]
P_GRANDMA = [(565, 420), (1075, 420), (1075, 800), (1000, 838), (886, 836), (886, 905), (1060, 905), (1060, 1250), (1015, 1260), (1015, 1440), (612, 1440), (600, 1200), (568, 1100), (570, 900), (600, 800)]
# grandpa = everything between boy and grandma

boy = matte * poly(P_BOY)
girl = np.clip(matte * poly(P_GIRL_BODY) + matte * poly(P_GIRL_ARM) * (1 - poly(P_GIRL_BODY)), 0, 1)
gpa_arm = matte * poly(P_GPA_ARM) * (1 - poly(P_BOY))
grandma_r = poly(P_GRANDMA)
grandma = matte * grandma_r * (1 - poly(P_GIRL_BODY)) * (1 - poly(P_GIRL_ARM))
used = np.clip(boy + girl + gpa_arm + grandma, 0, 1)
grandpa = np.clip(matte - used, 0, 1) * (1 - grandma_r) * (1 - poly(P_GPA_ARM))
rgb = np.array(img)

def save_layer(name, alpha, src=rgb):
    a = np.clip(alpha * 255, 0, 255).astype(np.uint8)
    ys, xs = np.where(a > 8)
    x0, x1, y0, y1 = xs.min(), xs.max() + 1, ys.min(), ys.max() + 1
    Image.fromarray(np.dstack([src, a])[y0:y1, x0:x1], 'RGBA').save(f'{out}/{name}.webp', quality=90, method=6)
    return {'file': f'{name}.webp', 'x': int(x0), 'y': int(y0), 'w': int(x1 - x0), 'h': int(y1 - y0)}

layers = {'boy': save_layer('boy', boy), 'grandpa': save_layer('grandpa', grandpa), 'grandpaArm': save_layer('grandpa-arm', gpa_arm),
          'girl': save_layer('girl', girl), 'grandma': save_layer('grandma', grandma)}

# Background plate: remove everyone, inpaint at low resolution (soft garden bokeh), keep originals elsewhere.
holeAll = cv2.dilate((matte > 0.08).astype(np.uint8) * 255, np.ones((25, 25), np.uint8))
small = cv2.resize(rgb, (W // 4, H // 4), interpolation=cv2.INTER_AREA)
hs = cv2.resize(holeAll, (W // 4, H // 4), interpolation=cv2.INTER_NEAREST)
fill = cv2.inpaint(small, hs, 12, cv2.INPAINT_TELEA)
fill = cv2.GaussianBlur(fill, (0, 0), 2.5)
fill = cv2.resize(fill, (W, H), interpolation=cv2.INTER_CUBIC)
blend = cv2.GaussianBlur(holeAll.astype(np.float32) / 255.0, (0, 0), 6)[..., None]
plate = (rgb * (1 - blend) + fill * blend).astype(np.uint8)
Image.fromarray(plate).save(f'{out}/garden-plate.jpg', quality=86)

pivots = {  # crop-local coordinates
    'grandpaShoulder': [395 - OX, 715 - OY], 'grandmaElbow': [600 - OX, 838 - OY], 'grandmaFeet': [700 - OX, 1400 - OY],
    'grandmaHip': [735 - OX, 985 - OY], 'girlShoulder': [1080 - OX, 862 - OY], 'girlHand': [862 - OX, 850 - OY],
    'grandmaHand': [862 - OX, 850 - OY], 'girlFeet': [1170 - OX, 1400 - OY], 'boyFeet': [200 - OX, 1400 - OY], 'grandpaFeet': [470 - OX, 1400 - OY],
}
json.dump({'source': 'BX0223B9086_042026_letter.pdf, PDF page 3 cover photo, crop ' + str(CROP), 'size': [W, H], 'layers': layers, 'pivots': pivots,
           'order': ['boy', 'grandpa', 'grandpaArm', 'girl', 'grandma']}, open(f'{out}/family.json', 'w'), indent=1)
print(json.dumps(layers))

"""Unwraps the blue body of the supplied Forteo pen photo (client, 9 Nov) onto a cylinder texture.
Front half (label) comes from the photo; the unseen back is filled with the body's own blue.
Output: public/assets/pen/pen-body.jpg (u = angle around the pen, label centred at u=0.5; v = along the body)."""
import sys, numpy as np
from PIL import Image
src = sys.argv[1] if len(sys.argv) > 1 else 'tools/source/forteo-pen-photo.jpg'
im = np.asarray(Image.open(src).convert('RGB')).astype(np.float32)
Y0, Y1 = 606, 1012                     # body rows in the photo (below the clear holder, above the black button)
bg = np.median(im[Y0:Y1, 100:200].reshape(-1, 3), 0)
rows = []
for y in range(Y0, Y1):
    p = im[y, 250:550]; d = (p[:, 2] - p[:, 0] > 14) & (p[:, 2] > 40)   # blue body pixels
    xs = np.nonzero(d)[0]
    rows.append((y, 250 + xs.min(), 250 + xs.max()))
rows = np.array(rows, float)
# straight-line fit of both edges (removes the small tilt and edge noise)
yy = rows[:, 0]; L = np.polyval(np.polyfit(yy, rows[:, 1], 1), yy) + 2.5; R = np.polyval(np.polyfit(yy, rows[:, 2], 1), yy) - 2.5
W, H = 1024, 1024
out = np.zeros((H, W, 3), np.float32)
u = (np.arange(W) + 0.5) / W
phi = 2 * np.pi * u                     # lathe angle; label centre at phi = pi
s = -np.sin(phi)                        # screen x of a point at angle phi seen from the label side (-1..1)
front = np.cos(phi) < 0
def sample(yf, xf):
    y0 = np.clip(np.floor(yf).astype(int), 0, im.shape[0] - 2); x0 = np.clip(np.floor(xf).astype(int), 0, im.shape[1] - 2)
    fy = (yf - y0)[..., None]; fx = (xf - x0)[..., None]
    return (im[y0, x0] * (1 - fx) + im[y0, x0 + 1] * fx) * (1 - fy) + (im[y0 + 1, x0] * (1 - fx) + im[y0 + 1, x0 + 1] * fx) * fy
reg = im[Y0:Y1, 300:500].reshape(-1, 3); mask = (reg[:, 2] - reg[:, 0] > 70) & (reg[:, 2] > 100)
bm = reg[mask]; blue = np.median(bm[bm.sum(1) >= np.percentile(bm.sum(1), 75)], 0)   # the pen's lit blue
for j in range(H):
    t = j / (H - 1); py = Y0 + t * (Y1 - Y0 - 1); k = int(round(t * (len(rows) - 1)))
    cx, hw = (L[k] + R[k]) / 2, (R[k] - L[k]) / 2
    col = sample(np.full(W, py), cx + s * hw)
    w = np.clip((0.88 - np.abs(s)) / 0.2, 0, 1)[:, None] * front[:, None]  # use the photo only where it is seen face-on
    out[j] = col * w + blue * (1 - w)
# lift the baked studio shading a little so the 3D lighting is not applied twice
img = Image.fromarray(np.clip(out, 0, 255).astype(np.uint8))
img.save('public/assets/pen/pen-body.jpg', quality=92)
print('blue', blue.round(), 'width px', (R - L).mean().round(1), 'rows', len(rows))

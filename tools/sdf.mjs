// Procedural anatomical APPROXIMATION of the pelvis + proximal femora built
// from signed-distance primitives. This is NOT a licensed or validated
// anatomical asset (see docs/ASSETS.md). Units: ~1 unit ≈ 9–10 cm.
// Axes: +x = viewer's right (patient's LEFT), +y = up, +z = anterior (toward camera).
// Fracture is on the patient's RIGHT femur (x < 0), as stated in docs/ASSETS.md.

const { abs, sqrt, max, min, sin, cos, floor } = Math;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

export function smin(a, b, k) { const h = clamp(0.5 + 0.5 * (b - a) / k, 0, 1); return b * (1 - h) + a * h - k * h * (1 - h); }
const len3 = (x, y, z) => sqrt(x * x + y * y + z * z);
export function sphere(x, y, z, c, r) { return len3(x - c[0], y - c[1], z - c[2]) - r; }
export function ellipsoid(x, y, z, c, r) {
  const px = (x - c[0]) / r[0], py = (y - c[1]) / r[1], pz = (z - c[2]) / r[2];
  const k0 = len3(px, py, pz), k1 = len3(px / r[0], py / r[1], pz / r[2]);
  return k1 === 0 ? -min(r[0], r[1], r[2]) : k0 * (k0 - 1) / k1;
}
export function ellipsoidRot(x, y, z, c, r, rz, ry) {
  let px = x - c[0], py = y - c[1], pz = z - c[2];
  // inverse rotate: first undo Y then Z
  let cy = cos(-ry), sy = sin(-ry);
  let qx = cy * px + sy * pz, qz = -sy * px + cy * pz; px = qx; pz = qz;
  let cz = cos(-rz), sz = sin(-rz);
  qx = cz * px - sz * py; let qy = sz * px + cz * py;
  return ellipsoid(qx, qy, pz, [0, 0, 0], r);
}
// round cone (capsule with varying radius) between a (r1) and b (r2)
export function roundCone(x, y, z, a, b, r1, r2) {
  const bax = b[0] - a[0], bay = b[1] - a[1], baz = b[2] - a[2];
  const pax = x - a[0], pay = y - a[1], paz = z - a[2];
  const h = clamp((pax * bax + pay * bay + paz * baz) / (bax * bax + bay * bay + baz * baz), 0, 1);
  return len3(pax - bax * h, pay - bay * h, paz - baz * h) - (r1 + (r2 - r1) * h);
}
function roundedCyl(x, y, z, c, rx, rz, hh, rr) { // elliptic cylinder along y
  const dx = len3((x - c[0]) / rx, 0, (z - c[2]) / rz) * min(rx, rz) - min(rx, rz) + rr;
  const dy = abs(y - c[1]) - hh + rr;
  return min(max(dx, dy), 0) + len3(max(dx, 0), max(dy, 0), 0) - rr;
}

// ---- value noise (deterministic) ----
function hash(i, j, k) { let h = (i * 374761393 + j * 668265263 + k * 2147483647) | 0; h = (h ^ (h >>> 13)) * 1274126177 | 0; return ((h ^ (h >>> 16)) >>> 0) / 4294967295; }
export function noise3(x, y, z) {
  const i = floor(x), j = floor(y), k = floor(z); let fx = x - i, fy = y - j, fz = z - k;
  fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy); fz = fz * fz * (3 - 2 * fz);
  const l = (a, b, t) => a + (b - a) * t;
  return l(l(l(hash(i, j, k), hash(i + 1, j, k), fx), l(hash(i, j + 1, k), hash(i + 1, j + 1, k), fx), fy),
    l(l(hash(i, j, k + 1), hash(i + 1, j, k + 1), fx), l(hash(i, j + 1, k + 1), hash(i + 1, j + 1, k + 1), fx), fy), fz) * 2 - 1;
}

// ---------------- anatomy ----------------
export const HEAD_CENTER = [1.03, -0.22, 0.02];
export const VERTEBRAE = [[1.1, 0.3], [1.5, 0.29], [1.9, 0.28], [2.3, 0.27], [2.7, 0.26]]; // L5..L1 (centre y, half-width)
export const HEAD_R = 0.205;
export const PEDESTAL_Y = -2.32;

function halfPelvis(x, y, z) { // evaluated with x >= 0 (mirrored)
  let d = ellipsoidRot(x, y, z, [1.0, 0.78, -0.1], [0.6, 0.56, 0.17], -0.36, -0.22); // iliac wing (thick, so its interior reads)
  d = smin(d, roundCone(x, y, z, [0.62, 1.22, -0.2], [1.38, 1.12, -0.02], 0.07, 0.075), 0.08); // crest rim
  d = smin(d, roundCone(x, y, z, [1.38, 1.12, -0.02], [1.5, 0.62, 0.08], 0.075, 0.07), 0.07); // ASIS
  d = smin(d, roundCone(x, y, z, [0.84, 0.42, -0.06], [0.97, -0.1, 0.0], 0.17, 0.2), 0.12); // ilium body
  d = smin(d, roundCone(x, y, z, [0.5, 0.7, -0.2], [0.84, 0.5, -0.12], 0.15, 0.15), 0.1); // toward SI joint
  d = smin(d, sphere(x, y, z, [0.94, -0.2, -0.01], 0.27), 0.08); // acetabular rim mass
  d = smin(d, roundCone(x, y, z, [0.9, -0.33, 0.06], [0.17, -0.62, 0.13], 0.12, 0.085), 0.08); // superior pubic ramus
  d = smin(d, ellipsoid(x, y, z, [0.15, -0.71, 0.11], [0.085, 0.15, 0.09]), 0.06); // pubic body
  d = smin(d, roundCone(x, y, z, [0.16, -0.8, 0.08], [0.6, -0.97, -0.02], 0.075, 0.095), 0.06); // inferior ramus
  d = smin(d, roundCone(x, y, z, [0.96, -0.42, -0.03], [0.67, -0.93, -0.05], 0.15, 0.115), 0.08); // ischium
  d = smin(d, ellipsoid(x, y, z, [0.64, -0.97, -0.06], [0.13, 0.1, 0.11]), 0.05); // ischial tuberosity
  d = max(d, -sphere(x, y, z, HEAD_CENTER, HEAD_R + 0.022)); // acetabular socket
  d = max(d, 0.025 - x); // pubic symphysis gap at midline
  return d;
}

function sacrumAndSpine(x, y, z) {
  const ax = abs(x);
  let d = ellipsoid(x, y, z, [0, 0.6, -0.24], [0.4, 0.28, 0.17]);
  d = smin(d, ellipsoid(ax, y, z, [0.36, 0.66, -0.22], [0.2, 0.17, 0.15]), 0.08); // ala
  d = smin(d, ellipsoid(x, y, z, [0, 0.26, -0.27], [0.31, 0.27, 0.14]), 0.08);
  d = smin(d, ellipsoid(x, y, z, [0, -0.05, -0.27], [0.2, 0.22, 0.11]), 0.07);
  d = smin(d, ellipsoid(x, y, z, [0, -0.3, -0.25], [0.11, 0.14, 0.08]), 0.06);
  d = min(d, sphere(x, y, z, [0, -0.48, -0.23], 0.06));
  d = min(d, sphere(x, y, z, [0, -0.58, -0.21], 0.045));
  d = min(d, sphere(x, y, z, [0, -0.66, -0.19], 0.032));
  // sacral foramina
  for (const fy of [0.48, 0.27, 0.07, -0.12]) d = max(d, -(len3(ax - 0.15 + fy * 0.06, y - fy, 0) - 0.032));
  // L5..L1 bodies + transverse processes (discs are a separate glass-only mesh)
  for (const [cy, w] of VERTEBRAE) {
    let v = roundedCyl(x, y, z, [0, cy, -0.2], w, 0.23, 0.15, 0.04);
    v = smin(v, roundCone(ax, y, z, [0.18, cy + 0.02, -0.34], [0.5, cy + 0.06, -0.36], 0.055, 0.04), 0.04);
    d = min(d, v);
  }
  return d;
}

// Proximal femur, x >= 0 frame
export function femur(x, y, z) {
  let d = sphere(x, y, z, HEAD_CENTER, HEAD_R);
  d = smin(d, roundCone(x, y, z, HEAD_CENTER, [1.3, -0.47, 0.0], 0.115, 0.15), 0.05); // neck
  d = smin(d, ellipsoid(x, y, z, [1.43, -0.36, -0.03], [0.15, 0.2, 0.15]), 0.08); // greater trochanter
  d = smin(d, roundCone(x, y, z, [1.37, -0.46, -0.01], [1.3, -0.86, 0.0], 0.17, 0.155), 0.08); // intertrochanteric
  d = smin(d, ellipsoid(x, y, z, [1.17, -0.8, -0.07], [0.085, 0.075, 0.075]), 0.05); // lesser trochanter
  d = smin(d, roundCone(x, y, z, [1.3, -0.86, 0.0], [1.16, PEDESTAL_Y - 0.1, 0.0], 0.155, 0.128), 0.08); // shaft
  d = max(d, PEDESTAL_Y - y); // specimen cut flat on pedestal
  return d;
}

const surfaceDetail = (x, y, z) => 0.0035 * noise3(x * 22, y * 22, z * 22);

// Intervertebral discs (rendered as clear glass, no trabecular interior)
export function discsSDF(x, y, z) {
  let d = 1e9;
  for (let i = 0; i < VERTEBRAE.length; i++) {
    const cy = i === 0 ? 0.915 : (VERTEBRAE[i - 1][0] + VERTEBRAE[i][0]) / 2, w = VERTEBRAE[i][1] - 0.02;
    d = min(d, roundedCyl(x, y, z, [0, cy, -0.2], w, 0.21, i === 0 ? 0.028 : 0.045, 0.02));
  }
  return d;
}
export function commonSDF(x, y, z) { return min(pelvisSDF(x, y, z), femurLeftSDF(x, y, z)); }
export function pelvisSDF(x, y, z) { return min(halfPelvis(abs(x), y, z), sacrumAndSpine(x, y, z)) + surfaceDetail(x, y, z); }
export function femurLeftSDF(x, y, z) { return x > 0 ? femur(x, y, z) + surfaceDetail(x, y, z) : femur(-x, y, z) + 1; } // viewer's right
export function femurRightIntactSDF(x, y, z) { return femur(-x, y, z) + surfaceDetail(x, y, z); } // patient's right (x<0)
export function intactSDF(x, y, z) { return min(pelvisSDF(x, y, z), femur(abs(x), y, z) + surfaceDetail(x, y, z)); }

// ---------------- fracture "puzzle" regions (patient's right femur) ----------------
// Neck axis in the x<0 frame.
const HC = [-HEAD_CENTER[0], HEAD_CENTER[1], HEAD_CENTER[2]];
const NB = [-1.3, -0.47, 0.0];
const AX = (() => { const v = [NB[0] - HC[0], NB[1] - HC[1], NB[2] - HC[2]]; const l = len3(...v); return v.map(c => c / l); })();
const jag = (x, y, z) => 0.028 * noise3(x * 11 + 3.1, y * 11, z * 11) + 0.012 * noise3(x * 29, y * 29 + 7, z * 29);

// signed distance-like value to a noisy plane along the neck axis at parameter t
function neckPlane(x, y, z, t) {
  return (x - HC[0]) * AX[0] + (y - HC[1]) * AX[1] + (z - HC[2]) * AX[2] - t + jag(x, y, z);
}
// wedge C: slab across the neck base
export function wedgeRegion(x, y, z) { return max(-neckPlane(x, y, z, 0.2), neckPlane(x, y, z, 0.36)); }
// chip D: superior-lateral cap of the greater trochanter
export function chipRegion(x, y, z) {
  const n = [-0.62, 0.78, 0.0]; // plane normal pointing up-lateral
  const c = [-1.42, -0.33, 0.0];
  return -((x - c[0]) * n[0] + (y - c[1]) * n[1] + (z - c[2]) * n[2]) + jag(x + 5, y, z) * 0.8;
}
const CRACK = 0.007; // residual crack width visible even at state 5
export function fragmentWedgeSDF(x, y, z) { return max(femurRightIntactSDF(x, y, z), wedgeRegion(x, y, z) + CRACK); }
export function fragmentChipSDF(x, y, z) { return max(femurRightIntactSDF(x, y, z), chipRegion(x, y, z) + CRACK, -(wedgeRegion(x, y, z) - CRACK)); }
export function femurRightBaseSDF(x, y, z) {
  return max(femurRightIntactSDF(x, y, z), -(wedgeRegion(x, y, z) - CRACK), -(chipRegion(x, y, z) - CRACK));
}
export function baseSDF(x, y, z) { return min(pelvisSDF(x, y, z), x > 0 ? femurLeftSDF(x, y, z) : femurRightBaseSDF(x, y, z)); }
export const NECK_AXIS = AX;

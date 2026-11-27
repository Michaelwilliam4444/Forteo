// Licensed anatomical geometry (BodyParts3D, DBCLS, CC BY-SA 2.1 JP) as signed-distance
// functions, sampled from the grids made by tools/import-anatomy.py. The fracture "puzzle"
// pieces are cut on the REAL right femoral neck and greater trochanter (landmarks measured
// from the mesh). Patient's right femur = viewer's left in the anterior view.
import fs from 'node:fs';
import path from 'node:path';
import { noise3 } from './sdf.mjs';

const DIR = process.env.ANATOMY_DIR || path.resolve('tools/anatomy-cache');
const meta = JSON.parse(fs.readFileSync(path.join(DIR, 'anatomy.json'), 'utf8'));
export const LANDMARKS = meta.landmarks;
const { max, min, floor, hypot } = Math;

function grid(name) {
  const g = meta.grids[name];
  const data = new Float32Array(fs.readFileSync(path.join(DIR, name + '.f32')).buffer.slice(0));
  const [nx, ny, nz] = g.size, [x0, y0, z0] = g.min, v = g.voxel, sxy = nx * ny;
  const fn = (x, y, z) => {
    let fx = (x - x0) / v, fy = (y - y0) / v, fz = (z - z0) / v;
    // outside the grid: distance to the box plus a margin (keeps marching cubes closed)
    const ox = max(0, -fx, fx - (nx - 1)), oy = max(0, -fy, fy - (ny - 1)), oz = max(0, -fz, fz - (nz - 1));
    if (ox || oy || oz) return 0.05 + hypot(ox, oy, oz) * v;
    const i = min(floor(fx), nx - 2), j = min(floor(fy), ny - 2), k = min(floor(fz), nz - 2);
    const tx = fx - i, ty = fy - j, tz = fz - k, o = i + j * nx + k * sxy;
    const c00 = data[o] * (1 - tx) + data[o + 1] * tx, c10 = data[o + nx] * (1 - tx) + data[o + nx + 1] * tx;
    const c01 = data[o + sxy] * (1 - tx) + data[o + sxy + 1] * tx, c11 = data[o + sxy + nx] * (1 - tx) + data[o + sxy + nx + 1] * tx;
    return (c00 * (1 - ty) + c10 * ty) * (1 - tz) + (c01 * (1 - ty) + c11 * ty) * tz;
  };
  fn.bounds = { min: g.min, max: [x0 + (nx - 1) * v, y0 + (ny - 1) * v, z0 + (nz - 1) * v], voxel: v };
  return fn;
}

export const commonSDF = grid('common');     // pelvis (both hip bones), sacrum, L1–L5, left femur
export const femurRightIntactSDF = grid('rFemur');
export const discsSDF = grid('discs');

// ---- fracture frame on the real femoral neck ----
const HC = LANDMARKS.headCenter, R = LANDMARKS.headRadius, SA = LANDMARKS.shaftAxis, GT = LANDMARKS.greaterTrochanter;
// neck axis: from the head centre toward the shaft axis 0.35 units below head height (≈130° neck-shaft angle)
const NE = LANDMARKS.neckEnd, k = -0.35 / SA[1];
const NB = [NE[0] + SA[0] * k, NE[1] + SA[1] * k, NE[2] + SA[2] * k];
const AXL = hypot(NB[0] - HC[0], NB[1] - HC[1], NB[2] - HC[2]);
export const NECK_AXIS = [(NB[0] - HC[0]) / AXL, (NB[1] - HC[1]) / AXL, (NB[2] - HC[2]) / AXL];
const T0 = R * 1.08, T1 = R * 1.08 + 0.17; // transcervical slab just outside the head
export const FRACTURE = [0, 1, 2].map(i => HC[i] + NECK_AXIS[i] * (T0 + T1) / 2);

const jag = (x, y, z) => 0.05 * noise3(x * 9 + 3.1, y * 9, z * 9) + 0.02 * noise3(x * 26, y * 26 + 7, z * 26); // jagged break edges
const neckPlane = (x, y, z, t) => (x - HC[0]) * NECK_AXIS[0] + (y - HC[1]) * NECK_AXIS[1] + (z - HC[2]) * NECK_AXIS[2] - t + jag(x, y, z);
export const wedgeRegion = (x, y, z) => max(-neckPlane(x, y, z, T0), neckPlane(x, y, z, T1));
// chip: superior-lateral cap of the greater trochanter
const CN = [-0.62, 0.78, 0.0], CC = [GT[0] + 0.1, GT[1] - 0.02, GT[2]];
export const chipRegion = (x, y, z) => -((x - CC[0]) * CN[0] + (y - CC[1]) * CN[1] + (z - CC[2]) * CN[2]) + jag(x + 5, y, z) * 0.8;
const CRACK = 0.007;
export const fragmentWedgeSDF = (x, y, z) => max(femurRightIntactSDF(x, y, z), wedgeRegion(x, y, z) + CRACK);
export const fragmentChipSDF = (x, y, z) => max(femurRightIntactSDF(x, y, z), chipRegion(x, y, z) + CRACK, -(wedgeRegion(x, y, z) - CRACK));
export const femurRightBaseSDF = (x, y, z) => max(femurRightIntactSDF(x, y, z), -(wedgeRegion(x, y, z) - CRACK), -(chipRegion(x, y, z) - CRACK));
export const intactSDF = (x, y, z) => min(commonSDF(x, y, z), femurRightIntactSDF(x, y, z));
export const HEAD_CENTER = HC;
export const PEDESTAL_Y = LANDMARKS.pedestalY;

// Bounding cube (centre, half-size) of a part, for marching cubes.
export function cube(fn, pad = 0.03, bounds = fn.bounds) {
  const c = [0, 1, 2].map(i => (bounds.min[i] + bounds.max[i]) / 2);
  const half = Math.max(...[0, 1, 2].map(i => (bounds.max[i] - bounds.min[i]) / 2)) + pad;
  return { center: c, half };
}

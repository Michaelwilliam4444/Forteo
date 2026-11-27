// Bakes the licensed anatomical hip (BodyParts3D via tools/import-anatomy.py) into compact binary meshes + data textures.
// Run: npm run build:model   (output: public/assets/model/)
import * as THREE from 'three';
import { MarchingCubes } from 'three/addons/objects/MarchingCubes.js';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import fs from 'node:fs';
import path from 'node:path';
import * as S from './anatomy.mjs';

const OUT = path.resolve('public/assets/model');
fs.mkdirSync(OUT, { recursive: true });

function polygonize(name, sdf, center, half, res) {
  const t0 = Date.now();
  const mc = new MarchingCubes(res, new THREE.MeshBasicMaterial(), false, false, 900000);
  const h = res / 2, f = mc.field;
  for (let k = 0; k < res; k++) for (let j = 0; j < res; j++) for (let i = 0; i < res; i++) {
    const x = center[0] + (i - h) / h * half, y = center[1] + (j - h) / h * half, z = center[2] + (k - h) / h * half;
    f[i + j * res + k * res * res] = -sdf(x, y, z);
  }
  mc.isolation = 0;
  mc.update();
  const n = mc.count;
  const src = mc.geometry.attributes;
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3);
  for (let v = 0; v < n; v++) {
    pos[v * 3] = center[0] + src.position.array[v * 3] * half;
    pos[v * 3 + 1] = center[1] + src.position.array[v * 3 + 1] * half;
    pos[v * 3 + 2] = center[2] + src.position.array[v * 3 + 2] * half;
  }
  let g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g = mergeVertices(g, 1e-5);
  g.computeVertexNormals();
  // smooth normals from the SDF gradient (better than face normals)
  const p = g.attributes.position.array, nn = g.attributes.normal.array, e = 0.004;
  for (let v = 0; v < p.length; v += 3) {
    const x = p[v], y = p[v + 1], z = p[v + 2];
    let gx = sdf(x + e, y, z) - sdf(x - e, y, z), gy = sdf(x, y + e, z) - sdf(x, y - e, z), gz = sdf(x, y, z + e) - sdf(x, y, z - e);
    const l = Math.hypot(gx, gy, gz) || 1; nn[v] = gx / l; nn[v + 1] = gy / l; nn[v + 2] = gz / l;
  }
  console.log(`${name}: ${g.index.count / 3} tris, ${p.length / 3} verts, ${Date.now() - t0} ms`);
  return g;
}

function centroid(g) { g.computeBoundingBox(); const c = new THREE.Vector3(); g.boundingBox.getCenter(c); return c.toArray(); }

const CORTEX = 0.022; // clear glass band between the outer shell and the porous interior
// common = pelvis + spine + intact left femur; rBase/wedge/chip = fractured right femur;
// rIntact = the same right femur fully healed (shown at state 5); discs = glass only.
const WEDGE_C = S.FRACTURE, RB = S.femurRightIntactSDF.bounds;
const cubeFor = (fn, vox, extra = {}) => { const c = S.cube(fn); return { center: c.center, half: c.half, res: Math.min(260, Math.ceil(2 * c.half / vox)), ...extra }; };
const PARTS = {
  common: { sdf: S.commonSDF, ...cubeFor(S.commonSDF, 0.0215), vox: 0.024 },
  rBase: { sdf: S.femurRightBaseSDF, ...cubeFor(S.femurRightIntactSDF, 0.0145), vox: 0.014 },
  wedge: { sdf: S.fragmentWedgeSDF, center: WEDGE_C, half: 0.36, res: 80, vox: 0.011 },
  chip: { sdf: S.fragmentChipSDF, center: S.LANDMARKS.greaterTrochanter, half: 0.3, res: 70, vox: 0.011 },
  rIntact: { sdf: S.femurRightIntactSDF, ...cubeFor(S.femurRightIntactSDF, 0.0145), vox: 0.014 },
  discs: { sdf: S.discsSDF, ...cubeFor(S.discsSDF, 0.02), shellOnly: true },
};
const meshes = {};
for (const [name, P] of Object.entries(PARTS)) {
  meshes[name] = polygonize(name, P.sdf, P.center, P.half, P.res);
  if (!P.shellOnly) meshes[name + 'Inner'] = polygonize(name + 'Inner', (x, y, z) => P.sdf(x, y, z) + CORTEX, P.center, P.half, P.res);
}

const manifest = { generated: new Date().toISOString(), note: 'Procedural anatomical approximation — not a licensed/validated anatomical asset.', cortex: CORTEX, meshes: {}, volumes: {} };
const chunks = []; let offset = 0;
const push = (buf) => { const o = offset; chunks.push(Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength)); offset += buf.byteLength; while (offset % 4) { chunks.push(Buffer.alloc(1)); offset++; } return o; };
for (const [name, g] of Object.entries(meshes)) {
  const pos = g.attributes.position.array, nor = g.attributes.normal.array;
  const n8 = new Int8Array(nor.length); for (let i = 0; i < nor.length; i++) n8[i] = Math.round(nor[i] * 127);
  // compact: positions quantised to Int16 inside the mesh bounds, Uint16 indices when possible
  g.computeBoundingBox(); const lo = g.boundingBox.min.toArray(), hi = g.boundingBox.max.toArray();
  const q = new Int16Array(pos.length);
  for (let i = 0; i < pos.length; i++) { const a = i % 3; q[i] = Math.round(((pos[i] - lo[a]) / ((hi[a] - lo[a]) || 1)) * 65534 - 32767); }
  const nv = pos.length / 3, idx = nv < 65536 ? new Uint16Array(g.index.array) : new Uint32Array(g.index.array);
  manifest.meshes[name] = { vertexCount: nv, indexCount: idx.length, centroid: centroid(meshes[name.replace('Inner', '')] || g), qmin: lo, qmax: hi, index16: nv < 65536,
    positions: push(q), normals: push(n8), indices: push(idx) };
}
// ---- per-part signed-distance volumes (each part sees its own crack faces) ----
const volChunks = []; let vOff = 0;
for (const [name, P] of Object.entries(PARTS)) {
  if (P.shellOnly) continue;
  const g = meshes[name]; g.computeBoundingBox(); const bb = g.boundingBox; const pad = 0.04;
  const lo = [bb.min.x - pad, bb.min.y - pad, bb.min.z - pad], hi = [bb.max.x + pad, bb.max.y + pad, bb.max.z + pad];
  const vox = P.vox;
  const n = lo.map((l, i) => Math.max(8, Math.ceil((hi[i] - l) / vox)));
  const range = 0.25, vol = new Uint8Array(n[0] * n[1] * n[2]);
  for (let k = 0; k < n[2]; k++) for (let j = 0; j < n[1]; j++) for (let i = 0; i < n[0]; i++) {
    const x = lo[0] + (hi[0] - lo[0]) * i / (n[0] - 1), y = lo[1] + (hi[1] - lo[1]) * j / (n[1] - 1), z = lo[2] + (hi[2] - lo[2]) * k / (n[2] - 1);
    vol[i + j * n[0] + k * n[0] * n[1]] = Math.round(THREE.MathUtils.clamp(P.sdf(x, y, z) / range * 0.5 + 0.5, 0, 1) * 255);
  }
  manifest.volumes[name] = { min: lo, max: hi, size: n, range, offset: vOff, bytes: vol.length };
  volChunks.push(Buffer.from(vol)); vOff += vol.length;
  console.log(`volume ${name}: ${n.join('x')}`);
}
fs.writeFileSync(path.join(OUT, 'hip-meshes.bin'), Buffer.concat(chunks));
fs.writeFileSync(path.join(OUT, 'hip-volumes.bin'), Buffer.concat(volChunks));
for (const old of ['cut-height.bin', 'sdf-volume.bin']) fs.rmSync(path.join(OUT, old), { force: true });
manifest.parts = Object.fromEntries(Object.entries(PARTS).map(([k, P]) => [k, { shellOnly: !!P.shellOnly }]));
manifest.anatomy = { headCenter: S.HEAD_CENTER, pedestalY: S.PEDESTAL_Y, neckAxis: S.NECK_AXIS, fracture: S.FRACTURE, greaterTrochanter: S.LANDMARKS.greaterTrochanter, fractureSide: 'patient right (viewer left in anterior view)', source: S.LANDMARKS.source };
manifest.note = 'Anatomy: BodyParts3D, (c) The Database Center for Life Science, CC BY-SA 2.1 Japan. Fracture pieces, glass and porous interior are illustrative.';
fs.writeFileSync(path.join(OUT, 'model.json'), JSON.stringify(manifest, null, 2));
for (const f of fs.readdirSync(OUT)) console.log(f, (fs.statSync(path.join(OUT, f)).size / 1024).toFixed(0), 'KB');

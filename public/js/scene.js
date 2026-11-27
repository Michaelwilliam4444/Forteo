// Persistent 3D hip scene, matched to the supplied glass-hip reference:
// thick clear glass cortex (physical transmission/refraction) over a fine, foam-like
// trabecular interior (ray-marched, stable field), warm glow at the fracture.
// A correct answer: the Forteo pen releases a stream of light particles that flow into
// the fracture; the gap closes and the pores shrink. After step 5 the fragments fuse
// into one intact femur (healed: no seam). Gap and pore size are SEPARATE parameters.
import * as THREE from '../vendor/three.module.min.js';
import { RoomEnvironment } from '../vendor/addons/RoomEnvironment.js';
import { GAP_TARGETS, PORE_TARGETS } from '../shared/engine.js';

const ease = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
const seg = (t, a, b) => ease((t - a) / (b - a));
const lerp = (a, b, t) => a + (b - a) * t;
const interpTable = (xs, ys, x) => {
  for (let i = 0; i < xs.length - 1; i++) { const a = xs[i], b = xs[i + 1]; if ((x <= a && x >= b) || (x >= a && x <= b)) return lerp(ys[i], ys[i + 1], (x - a) / (b - a || 1)); }
  return x > Math.max(...xs) === (xs[0] > xs[xs.length - 1]) ? ys[0] : ys[ys.length - 1];
};
// Pore opening per state → foam-field threshold. Tuned by measurement (tools/measure-pores.py) so the
// projected pore diameter falls ~1.0, 0.8, 0.6, 0.4, 0.2 and the pores close completely at 0 (healed).
const PORE_TO_THRESHOLD = { pore: [1.0, 0.8, 0.6, 0.4, 0.2, 0.0], thr: [1.0, 0.87, 0.6, 0.27, -0.28, -2.6] };
export const thresholdForPore = (pore) => interpTable(PORE_TO_THRESHOLD.pore, PORE_TO_THRESHOLD.thr, pore);

// Fracture centre on the real right femoral neck; overwritten from model.json (anatomy.fracture) at load.
const FRACTURE = new THREE.Vector3(-1.22, -0.42, 0.05);
const FRAG = {
  wedge: { off: new THREE.Vector3(-0.05, -0.08, 0.32), rot: new THREE.Euler(0.16, -0.3, 0.2) },   // forward + down, away from the pen
  chip: { off: new THREE.Vector3(-0.12, -0.16, 0.3), rot: new THREE.Euler(-0.18, 0.22, -0.32) },
};
const FRACTURED_PARTS = ['rBase', 'wedge', 'chip'];
const LABEL_TURN = 0; // fine-tune if the label art changes
const CAP_Y = 0.098, KNOB_Y = -0.405; // pen part rest positions (local units)

const INNER_VERT = /* glsl */`
varying vec3 vLocal; varying vec3 vNormalL;
void main() { vLocal = position; vNormalL = normal; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;

const INNER_FRAG = /* glsl */`
precision highp float; precision highp sampler3D;
uniform sampler3D uVol; uniform vec3 uVolMin; uniform vec3 uVolMax; uniform float uVolRange; uniform float uCortex;
uniform sampler3D uNoise;
uniform vec3 uCamLocal; uniform vec3 uLightL; uniform float uThresh; uniform float uFreq;
uniform float uGlow; uniform vec3 uGlowCenter; uniform vec3 uGlowColor; uniform float uGlowRadius;
uniform vec3 uStrut; uniform vec3 uDeep; uniform vec3 uMarrow; uniform float uPoreTone;
varying vec3 vLocal; varying vec3 vNormalL;
float sdf(vec3 p) {
  vec3 uvw = (p - uVolMin) / (uVolMax - uVolMin);
  if (any(lessThan(uvw, vec3(0.0))) || any(greaterThan(uvw, vec3(1.0)))) return 1.0;
  return (texture(uVol, uvw).r * 2.0 - 1.0) * uVolRange;
}
// Stable foam-like trabecular field: two domain-warped gyroids (coarse + fine). Never time-varying.
float gy(vec3 q, out vec3 g) { vec3 s = sin(q), c = cos(q); g = vec3(c.x * c.y - s.z * s.x, -s.x * s.y + c.y * c.z, -s.y * s.z + c.z * c.x); return s.x * c.y + s.y * c.z + s.z * c.x; }
float field(vec3 p, out vec3 grad) {
  vec3 w = (texture(uNoise, p * 0.7).rgb - 0.5) * 3.4 + (texture(uNoise, p * 2.6 + 0.31).rgb - 0.5) * 1.8;
  vec3 g1, g2;
  float a = gy(p * uFreq + w, g1);
  float b = gy(p * uFreq * 1.93 + w.zxy * 1.3 + 1.7, g2);
  grad = g1 * 0.68 + g2 * 0.32 * 1.93;
  float vary = (texture(uNoise, p * 1.15 + 0.53).a - 0.5) * 0.55; // pore size varies across the bone, like real foam
  return (a * 0.68 + b * 0.32) - (uThresh + vary) * 0.86; // > 0 : bone strut
}
void main() {
  vec3 view = normalize(vLocal - uCamLocal);
  vec3 n = normalize(vNormalL);
  vec3 rd = refract(view, n, 1.0 / 1.45); if (dot(rd, rd) < 0.5) rd = view;
  vec3 p = vLocal + rd * 0.0008; vec3 gr; float f = -1.0; float t = 0.0; bool hit = false;
  for (int i = 0; i < 150; i++) {
    f = field(p, gr);
    if (f > 0.0) { hit = true; break; }
    if (t > 0.012 && sdf(p) > -uCortex * 0.4) break;
    float stepL = clamp(-f / (uFreq * 3.2), 0.0012, 0.011);
    p += rd * stepL; t += stepL;
    if (t > 0.6) break;
  }
  vec3 col;
  float depth = smoothstep(0.0, 0.05, t);
  if (hit) {
    vec3 a = p - rd * 0.0012, b = p;
    for (int k = 0; k < 4; k++) { vec3 m = (a + b) * 0.5; vec3 gg; if (field(m, gg) > 0.0) b = m; else a = m; }
    p = b; field(p, gr);
    vec3 N = normalize(-gr); if (dot(N, rd) > 0.0) N = -N;
    float dif = max(dot(N, uLightL), 0.0), back = max(dot(N, -uLightL), 0.0);
    col = mix(uStrut, uDeep, depth * uPoreTone) * (0.55 + 0.6 * dif + 0.12 * back);
    col += pow(max(dot(reflect(-uLightL, N), -rd), 0.0), 24.0) * 0.3 * (1.0 - depth);
  } else col = mix(uStrut * 0.8, uMarrow, uPoreTone);
  // whole-form shading from the outer surface so the bone reads as a 3D volume
  float ndl = max(dot(n, uLightL), 0.0), ndv = abs(dot(n, -view));
  col *= 0.8 + 0.3 * ndl - 0.18 * pow(1.0 - ndv, 2.0);
  // warm light inside the fracture zone (resting glow + repair pulse)
  float g = uGlow * exp(-pow(length(p - uGlowCenter) / uGlowRadius, 2.0));
  col += uGlowColor * g * (hit ? 1.0 : 0.6);
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

function makeNoise3D(n = 32) {
  const data = new Uint8Array(n * n * n * 4); let seed = 1234567;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  for (let i = 0; i < data.length; i++) data[i] = Math.floor(rnd() * 255);
  const t = new THREE.Data3DTexture(data, n, n, n);
  t.format = THREE.RGBAFormat; t.type = THREE.UnsignedByteType; t.minFilter = t.magFilter = THREE.LinearFilter;
  t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping; t.unpackAlignment = 1; t.needsUpdate = true; return t;
}
function canvasTex(w, h, draw) { const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; }
function seeded(seed) { return () => ((seed = (seed * 16807) % 2147483647) / 2147483647); }


export class HipScene {
  constructor(host, { assetBase = 'assets/', reducedMotion = false, stage = 'light' } = {}) {
    this.host = host; this.assetBase = assetBase; this.reducedMotion = reducedMotion; this.stage = stage;
    this.visual = 0; this.gap = GAP_TARGETS[0]; this.pore = PORE_TARGETS[0]; this.healed = false;
    this.ready = false; this.running = false; this.timeline = null; this._raf = 0; this._dirty = true;
    this.poseName = 'quiz';
  }

  async init() {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2', { antialias: true, alpha: false, powerPreference: 'high-performance' });
    if (!gl) throw new Error('WebGL2 unavailable');
    this.renderer = new THREE.WebGLRenderer({ canvas, context: gl, antialias: true });
    const r = this.renderer;
    r.outputColorSpace = THREE.SRGBColorSpace; r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = this.stage === 'dark' ? 1.15 : 1.0;
    canvas.className = 'bone-canvas'; canvas.setAttribute('role', 'img'); canvas.setAttribute('aria-label', 'Animated 3D glass hip model');
    this.host.appendChild(canvas);
    const dark = this.stage === 'dark';

    const scene = this.scene = new THREE.Scene();
    scene.background = canvasTex(1024, 1024, (g, w, h) => {
      if (dark) {
        const rg = g.createRadialGradient(w * 0.55, h * 0.4, 20, w * 0.5, h * 0.5, w * 0.75); rg.addColorStop(0, '#2a3a58'); rg.addColorStop(0.5, '#141e33'); rg.addColorStop(1, '#070b14');
        g.fillStyle = rg; g.fillRect(0, 0, w, h);
        const rnd = seeded(11);
        for (let i = 0; i < 22; i++) { const x = rnd() * w, y = rnd() * h, rr = 20 + rnd() * 70, b = g.createRadialGradient(x, y, 0, x, y, rr); b.addColorStop(0, rnd() < 0.4 ? 'rgba(255,190,110,0.08)' : 'rgba(140,175,255,0.07)'); b.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = b; g.fillRect(x - rr, y - rr, 2 * rr, 2 * rr); }
      } else {
        // brand-coloured studio backdrop (client, 25 Nov): deep-to-soft blue so the pale bone stands out,
        // with a warm yellow glow low left and a fresh green glow top right
        const lin = g.createLinearGradient(0, 0, w, h); lin.addColorStop(0, '#dbe5f8'); lin.addColorStop(0.5, '#f4f7fd'); lin.addColorStop(1, '#c6d4f1');
        g.fillStyle = lin; g.fillRect(0, 0, w, h);
        const glow = (x, y, r, c) => { const gr = g.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, c); gr.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gr; g.fillRect(0, 0, w, h); };
        glow(w * 0.18, h * 0.9, w * 0.55, 'rgba(236,179,1,0.28)');
        glow(w * 0.88, h * 0.1, w * 0.5, 'rgba(143,189,0,0.18)');
        glow(w * 0.5, h * 0.45, w * 0.5, 'rgba(255,255,255,0.6)');
      }
    });
    if (!dark) scene.backgroundIntensity = 1.35; // keep the pale backdrop bright under ACES tone mapping
    const pmrem = new THREE.PMREMGenerator(r);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.03).texture; pmrem.dispose();
    this.camera = new THREE.PerspectiveCamera(30, 1, 0.1, 100);

    scene.add(new THREE.HemisphereLight('#ffffff', dark ? '#202838' : '#9aa8cf', dark ? 0.5 : 1.0));
    const key = new THREE.DirectionalLight('#ffffff', 2.2); key.position.set(3, 5, 6); scene.add(key);
    const rimC = new THREE.DirectionalLight('#9fc0ff', dark ? 2.2 : 1.0); rimC.position.set(-5, 3, -4); scene.add(rimC);
    const rimW = new THREE.DirectionalLight('#ffd29a', dark ? 1.4 : 0.6); rimW.position.set(5, 1, -5); scene.add(rimW);

    const shadow = new THREE.Mesh(new THREE.PlaneGeometry(5, 1.6), new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false,
      map: canvasTex(256, 128, (g, w, h) => { const rg = g.createRadialGradient(w / 2, h / 2, 2, w / 2, h / 2, w / 2); rg.addColorStop(0, dark ? 'rgba(0,0,0,0.45)' : 'rgba(70,60,40,0.26)'); rg.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = rg; g.fillRect(0, 0, w, h); }) }));
    shadow.rotation.x = -Math.PI / 2; shadow.position.set(0, -2.33, 0); scene.add(shadow);

    await this._loadBone();
    await this._buildPen();
    this._buildFx();

    const F = FRACTURE;
    this.poses = { // framed relative to the fracture on the real femoral neck
      overview: { center: new THREE.Vector3(0, 0.15, -0.05), radius: 2.9, dir: new THREE.Vector3(0.06, 0.08, 1).normalize() },
      quiz: { center: F.clone().add(new THREE.Vector3(0.1, -0.15, -0.05)), radius: 1.1, dir: new THREE.Vector3(0.18, 0.08, 1).normalize() },
      closeup: { center: new THREE.Vector3(-2.1, -0.5, 0.1), radius: 1.3, dir: new THREE.Vector3(0.0, 0.06, 1).normalize() }, // solved: pen (cap on/off), injection site and fracture in frame at every target viewport
    };
    this.camPose = this._clonePose(this.poses.quiz);
    this.applyVisual(0);
    this.renderer.setSize(64, 64, false); this._fit(this.camPose); this.renderer.render(this.scene, this.camera);
    if (this.renderer.info.programs.some(p => p.diagnostics && !p.diagnostics.runnable)) throw new Error('bone shader failed to compile');
    this._ro = new ResizeObserver(() => this.resize()); this._ro.observe(this.host);
    this.ready = true;
  }

  async _loadBone() {
    const base = this.assetBase + 'model/';
    const getBin = (name) => window.FH_BIN_B64
      ? fetch(base + name + '.txt').then(r => r.text()).then(t => { const s = atob(t.trim()), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u.buffer; })
      : fetch(base + name).then(r => { if (!r.ok) throw new Error('missing ' + name); return r.arrayBuffer(); });
    const [man, bin, vbin] = await Promise.all([fetch(base + 'model.json').then(r => r.json()), getBin('hip-meshes.bin'), getBin('hip-volumes.bin')]);
    if (man.anatomy?.fracture) FRACTURE.fromArray(man.anatomy.fracture);
    this.anatomy = man.anatomy;
    const dark = this.stage === 'dark';
    this.shared = {
      uThresh: { value: thresholdForPore(1) }, uFreq: { value: 98.0 }, uCortex: { value: man.cortex }, uNoise: { value: makeNoise3D() },
      uLightL: { value: new THREE.Vector3(0.45, 0.75, 0.5).normalize() }, uPoreTone: { value: 1 },
      uGlow: { value: 0 }, uGlowCenter: { value: FRACTURE.clone() }, uGlowColor: { value: new THREE.Color('#ffb648') }, uGlowRadius: { value: 0.32 },
      uStrut: { value: new THREE.Color(dark ? '#e4dccd' : '#e2d8c5') }, uDeep: { value: new THREE.Color(dark ? '#4c453f' : '#4f473f') }, uMarrow: { value: new THREE.Color(dark ? '#3a3531' : '#453f39') },
    };
    // Physical glass: transmission (refraction of the porous interior behind), thickness, clear coat, env reflections.
    const glass = (tint = '#ffffff') => new THREE.MeshPhysicalMaterial({
      // glass bone restored (client, 26 Nov): clear shell over the porous interior
      color: tint, transmission: 1, thickness: 0.04, ior: 1.45, roughness: 0.0, metalness: 0,
      attenuationColor: new THREE.Color(dark ? '#cfe0ff' : '#e6eef8'), attenuationDistance: 1.6,
      specularIntensity: 1, specularColor: new THREE.Color('#ffffff'), clearcoat: 1, clearcoatRoughness: 0.04, envMapIntensity: dark ? 1.6 : 1.1,    });
    const mkGeo = (m) => {
      const g = new THREE.BufferGeometry();
      let pos;
      if (m.qmin) { // Int16-quantised positions → Float32
        const q = new Int16Array(bin, m.positions, m.vertexCount * 3); pos = new Float32Array(q.length);
        for (let i = 0; i < q.length; i++) { const a = i % 3; pos[i] = m.qmin[a] + ((q[i] + 32767) / 65534) * (m.qmax[a] - m.qmin[a]); }
      } else pos = new Float32Array(bin, m.positions, m.vertexCount * 3);
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(new Int8Array(bin, m.normals, m.vertexCount * 3), 3, true));
      g.setIndex(new THREE.BufferAttribute(m.index16 ? new Uint16Array(bin, m.indices, m.indexCount) : new Uint32Array(bin, m.indices, m.indexCount), 1));
      g.computeBoundingSphere(); return g;
    };
    this.bone = new THREE.Group(); this.scene.add(this.bone); this.parts = {};
    for (const [name, info] of Object.entries(man.parts)) {
      const pivot = new THREE.Group(); const c = man.meshes[name].centroid; pivot.position.fromArray(c);
      const geo = mkGeo(man.meshes[name]);
      const shell = new THREE.Mesh(geo, glass(name === 'discs' ? '#eef4ff' : '#ffffff'));
      shell.position.fromArray(c).negate(); pivot.add(shell);
      const rim = new THREE.Mesh(geo, this._rimMat || (this._rimMat = this._makeRim(dark))); // polished edge highlights
      rim.position.copy(shell.position); rim.renderOrder = 3; pivot.add(rim);
      if (!info.shellOnly) {
        const V = man.volumes[name];
        const vt = new THREE.Data3DTexture(new Uint8Array(vbin, V.offset, V.bytes), V.size[0], V.size[1], V.size[2]);
        vt.format = THREE.RedFormat; vt.type = THREE.UnsignedByteType; vt.minFilter = vt.magFilter = THREE.LinearFilter; vt.unpackAlignment = 1; vt.needsUpdate = true;
        const own = { uVol: { value: vt }, uVolMin: { value: new THREE.Vector3(...V.min) }, uVolMax: { value: new THREE.Vector3(...V.max) }, uVolRange: { value: V.range }, uCamLocal: { value: new THREE.Vector3() } };
        const inner = new THREE.Mesh(mkGeo(man.meshes[name + 'Inner']), new THREE.ShaderMaterial({ vertexShader: INNER_VERT, fragmentShader: INNER_FRAG, uniforms: { ...this.shared, ...own } }));
        inner.position.copy(shell.position); pivot.add(inner);
        const inv = new THREE.Matrix4();
        inner.onBeforeRender = (ren, sc, cam) => { inv.copy(inner.matrixWorld).invert(); own.uCamLocal.value.setFromMatrixPosition(cam.matrixWorld).applyMatrix4(inv); };
      }
      this.bone.add(pivot);
      this.parts[name] = { pivot, home: pivot.position.clone() };
    }
  }

  _makeRim(dark) {
    return new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: dark ? THREE.AdditiveBlending : THREE.NormalBlending,
      uniforms: { uKey: { value: new THREE.Vector3(0.35, 0.6, 0.72).normalize() }, uDark: { value: dark ? 1 : 0 } },
      vertexShader: `varying vec3 vN; varying vec3 vV; void main(){ vec4 mv = modelViewMatrix * vec4(position,1.0); vV = -mv.xyz; vN = normalize(normalMatrix * normal); gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `uniform vec3 uKey; uniform float uDark; varying vec3 vN; varying vec3 vV;
        void main(){ vec3 n = normalize(vN), v = normalize(vV); float ndv = max(dot(n, v), 0.0);
          float fres = pow(1.0 - ndv, 3.0);
          float spec = pow(max(dot(n, normalize(uKey + v)), 0.0), 220.0) * 1.6;
          float strip = smoothstep(0.82, 0.97, reflect(-v, n).y) * fres;
          vec3 rimCol = mix(vec3(0.42, 0.5, 0.62), vec3(0.85, 0.92, 1.0), uDark);
          vec3 col = rimCol * fres + vec3(1.0) * (spec + strip * 0.9);
          float a = clamp(fres * mix(0.75, 0.9, uDark) + spec + strip * 0.8, 0.0, 1.0);
          gl_FragColor = vec4(col, a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
  }

  async _buildPen() {
    // Forteo pen modelled on the client's photograph (9 Nov): proportions measured from the photo,
    // body label unwrapped from it (tools/build-pen-texture.py). Local +y runs from the black
    // injection button to the needle end; the needle tip sits at y = 0.5.
    const pen = new THREE.Group(), S = 1.2;
    const V = (pts) => pts.map(([x, y]) => new THREE.Vector2(x, y));
    const tex = await new THREE.TextureLoader().loadAsync(this.assetBase + 'pen/pen-body.jpg');
    tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
    const blueMat = new THREE.MeshPhysicalMaterial({ color: '#2e5f9e', roughness: 0.32, clearcoat: 0.6, clearcoatRoughness: 0.2 });
    const clearMat = new THREE.MeshPhysicalMaterial({ color: '#ffffff', roughness: 0.04, metalness: 0, clearcoat: 1, transparent: true, opacity: 0.28, depthWrite: false, side: THREE.DoubleSide, envMapIntensity: 1.4 });
    // body: label texture on the side, rounded blue shoulders at each end
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.064, 0.064, 0.476, 96, 1, true), new THREE.MeshPhysicalMaterial({ map: tex, roughness: 0.34, clearcoat: 0.55, clearcoatRoughness: 0.2 }));
    body.position.y = -0.134;
    const shoulders = new THREE.Group();
    shoulders.add(new THREE.Mesh(new THREE.LatheGeometry(V([[0.064, 0.104], [0.062, 0.109], [0.057, 0.112], [0.0, 0.112]]), 64), blueMat));
    // blue collar inside a clear ring, then the clear cartridge holder and the needle nub
    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.047, 0.05, 0.05, 48), blueMat); collar.position.y = 0.135;
    const holder = new THREE.Mesh(new THREE.LatheGeometry(V([[0.055, 0.108], [0.055, 0.158], [0.049, 0.166], [0.049, 0.322], [0.046, 0.336], [0.04, 0.348], [0.03, 0.358], [0.026, 0.362], [0.026, 0.398], [0.0, 0.4]]), 64), clearMat);
    const cart = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.18, 48, 1, true), new THREE.MeshPhysicalMaterial({ color: '#f3f5f7', roughness: 0.05, transparent: true, opacity: 0.22, depthWrite: false })); cart.position.y = 0.255;
    const bandMat = new THREE.MeshStandardMaterial({ color: '#111216', roughness: 0.6 });
    const bands = [0.299, 0.251, 0.204].map(y => { const m = new THREE.Mesh(new THREE.CylinderGeometry(0.0365, 0.0365, 0.008, 48, 1, true), bandMat); m.position.y = y; return m; });
    const stopper = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.034, 0.018, 32), new THREE.MeshStandardMaterial({ color: '#7d1d22', roughness: 0.6 })); stopper.position.y = 0.172;
    const nub = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.022, 0.04, 32), new THREE.MeshStandardMaterial({ color: '#9aa1a8', metalness: 0.9, roughness: 0.3 })); nub.position.y = 0.378;
    // white protective cap over the cartridge holder (removed before the injection)
    const capMat = new THREE.MeshPhysicalMaterial({ color: '#f4f6f8', roughness: 0.25, clearcoat: 0.8, transparent: true });
    const cap = new THREE.Mesh(new THREE.LatheGeometry(V([[0, 0], [0.066, 0], [0.068, 0.02], [0.068, 0.3], [0.062, 0.322], [0.05, 0.332], [0, 0.334]]), 64), capMat); cap.position.y = CAP_Y;
    // black injection button
    const knob = new THREE.Mesh(new THREE.LatheGeometry(V([[0, 0.034], [0.06, 0.034], [0.063, 0.024], [0.066, -0.005], [0.066, -0.018], [0.06, -0.028], [0, -0.03]]), 64), new THREE.MeshPhysicalMaterial({ color: '#15171c', roughness: 0.55, clearcoat: 0.2 }));
    knob.position.y = KNOB_Y;
    // pen needle (hidden under the cap until it is removed)
    const needle = new THREE.Group();
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.03, 0.03, 32), new THREE.MeshPhysicalMaterial({ color: '#dfe6ee', roughness: 0.35, transparent: true, opacity: 0.9 }));
    hub.position.y = 0.415;
    const steel = new THREE.Mesh(new THREE.CylinderGeometry(0.0032, 0.0042, 0.07, 12), new THREE.MeshStandardMaterial({ color: '#c9cfd6', metalness: 1, roughness: 0.18 }));
    steel.position.y = 0.465;
    needle.add(hub, steel);
    const tipGlow = new THREE.Sprite(new THREE.SpriteMaterial({ map: this._dotTex(), color: '#ffcf6a', transparent: true, depthWrite: false, opacity: 0 }));
    tipGlow.position.y = 0.5; tipGlow.scale.setScalar(0.3);
    holder.renderOrder = 3; cart.renderOrder = 2;
    pen.add(body, shoulders, collar, cart, ...bands, stopper, nub, holder, cap, knob, needle, tipGlow); pen.scale.setScalar(S);
    Object.assign(this, { pen, penBody: body, penCap: cap, penKnob: knob, penNeedle: needle, penTipGlow: tipGlow });

    // Injection site: skin of the upper outer thigh beside the hip (subcutaneous; never into the bone).
    const GT = new THREE.Vector3(...(this.anatomy?.greaterTrochanter || [-1.74, -0.53, -0.07]));
    this.skinPoint = GT.clone().add(new THREE.Vector3(-0.3, -0.08, 0.16));
    const d = GT.clone().sub(this.skinPoint).normalize(); this.penDir = d;
    pen.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d);
    this.penContact = this.skinPoint.clone().addScaledVector(d, -(0.5 - 0.06) * S); // needle 0.06 under the skin
    this.penHome = this.penContact.clone().addScaledVector(d, -0.3);                 // hovering, ready / withdrawn
    this.penAway = this.penHome.clone().add(new THREE.Vector3(-1.6, 0.7, 0.7));
    this._resetPen(true); pen.position.copy(this.penAway); pen.visible = false;
    this.scene.add(pen);
    // Faint translucent outline of the patient's hip and thigh, shown only while the injection happens.
    const skinGeo = new THREE.SphereGeometry(1, 64, 48); skinGeo.scale(0.56, 1.0, 0.44);
    this.skin = new THREE.Mesh(skinGeo, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, uniforms: { uOpacity: { value: 0 }, uDark: { value: this.stage === 'dark' ? 1 : 0 } },
      vertexShader: `varying vec3 vN; varying vec3 vV; void main(){ vec4 mv = modelViewMatrix * vec4(position,1.0); vV = -mv.xyz; vN = normalize(normalMatrix * normal); gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `uniform float uOpacity; uniform float uDark; varying vec3 vN; varying vec3 vV;
        void main(){ float f = pow(1.0 - max(dot(normalize(vN), normalize(vV)), 0.0), 2.2);
          vec3 c = mix(vec3(0.86, 0.66, 0.54), vec3(1.0, 0.85, 0.74), uDark);
          gl_FragColor = vec4(c, uOpacity * (0.05 + 0.55 * f));
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }` }));
    this.skin.position.set(this.skinPoint.x + 0.56, this.skinPoint.y - 0.12, this.skinPoint.z - 0.05);
    this.skin.renderOrder = 4; this.skin.visible = false; this.scene.add(this.skin);
  }
  _resetPen(capOn) {
    this.penCap.visible = capOn; this.penCap.position.set(0, CAP_Y, 0); this.penCap.rotation.set(0, 0, 0); this.penCap.material.opacity = 1;
    this.penKnob.position.y = KNOB_Y; this.penNeedle.visible = !capOn;
  }
  // Keep the FORTEO label facing the camera (label centre sits on the body's local -z at rotation 0).
  _orientLabel() {
    if (!this.penBody || !this.camera) return;
    this.pen.updateMatrixWorld(true);
    const c = this.pen.worldToLocal(this.camera.position.clone());
    this.penBody.rotation.y = Math.atan2(-c.x, -c.z) + LABEL_TURN;
  }

  _dotTex() {
    if (!this.__dot) this.__dot = canvasTex(64, 64, (g, w) => { const rg = g.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2); rg.addColorStop(0, 'rgba(255,255,255,1)'); rg.addColorStop(0.3, 'rgba(255,240,200,0.75)'); rg.addColorStop(1, 'rgba(255,200,120,0)'); g.fillStyle = rg; g.fillRect(0, 0, w, w); });
    return this.__dot;
  }

  _buildFx() {
    const dark = this.stage === 'dark';
    // Repair stream: particles flowing out of the pen tip along a curve into the fracture.
    const N = 700, rnd = seeded(5);
    this.streamSeeds = Array.from({ length: N }, () => ({ phase: rnd(), off: new THREE.Vector3(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5), size: 0.5 + rnd(), spin: rnd() * Math.PI * 2 }));
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(N * 3), 3));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(N * 3), 3));
    this.stream = new THREE.Points(g, new THREE.PointsMaterial({ size: 0.05, map: this._dotTex(), vertexColors: true, transparent: true, depthWrite: false, opacity: 0,
      blending: dark ? THREE.AdditiveBlending : THREE.NormalBlending, sizeAttenuation: true }));
    this.stream.frustumCulled = false; this.stream.renderOrder = 6; this.scene.add(this.stream);
    // Loose fragments (debris) at the fracture: visible while broken, gone once healed.
    const M = 70, d = new Float32Array(M * 3); this.debrisHome = [];
    for (let i = 0; i < M; i++) { const v = new THREE.Vector3((rnd() - 0.7) * 0.45, (rnd() - 0.2) * 0.4, (rnd() - 0.3) * 0.35).add(FRACTURE); this.debrisHome.push(v); d.set(v.toArray(), i * 3); }
    const dg = new THREE.BufferGeometry(); dg.setAttribute('position', new THREE.BufferAttribute(d, 3));
    this.debris = new THREE.Points(dg, new THREE.PointsMaterial({ size: 0.022, color: dark ? '#f1e6d2' : '#b9ad98', map: this._dotTex(), transparent: true, depthWrite: false, opacity: 0.9 }));
    this.debris.renderOrder = 5; this.scene.add(this.debris);
    // ripple where the needle meets the skin
    this.ring = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthWrite: false, depthTest: false, opacity: 0,
      map: canvasTex(128, 128, (g, w) => { g.strokeStyle = 'rgba(236,179,1,0.95)'; g.lineWidth = 7; g.beginPath(); g.arc(w / 2, w / 2, w / 2 - 6, 0, Math.PI * 2); g.stroke(); }) }));
    this.ring.renderOrder = 7; this.scene.add(this.ring);
    // soft halo used for the heal flash
    this.halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: this._dotTex(), color: '#ffd27a', transparent: true, depthWrite: false, depthTest: false, opacity: 0 }));
    this.halo.position.copy(FRACTURE).add(new THREE.Vector3(0, 0, 0.3)); this.halo.scale.setScalar(1.2); this.halo.renderOrder = 7; this.scene.add(this.halo);
    this.curve = new THREE.CubicBezierCurve3(new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), FRACTURE.clone());
  }

  // ---- deterministic visual parameters ----
  applyParams(gap, pore, healed = false) {
    this.gap = gap; this.pore = pore; this.healed = healed; this._dirty = true;
    for (const name of ['wedge', 'chip']) {
      const P = this.parts[name], f = FRAG[name];
      P.pivot.position.copy(P.home).addScaledVector(f.off, gap);
      P.pivot.rotation.set(f.rot.x * gap, f.rot.y * gap, f.rot.z * gap);
    }
    for (const n of FRACTURED_PARTS) this.parts[n].pivot.visible = !healed;
    this.parts.rIntact.pivot.visible = healed;
    this.shared.uThresh.value = thresholdForPore(pore);
    this.shared.uPoreTone.value = 1; // pore colour stays constant: only pore SIZE changes (honest measurement)
    this.restGlow = healed ? 0 : 0.22 * gap + 0.05 * Math.min(1, gap * 5); // gentle warm light while broken
    this.shared.uGlow.value = this.restGlow;
    this.debris.material.opacity = healed ? 0 : 0.9 * gap;
    const arr = this.debris.geometry.attributes.position.array;
    this.debrisHome.forEach((v, i) => { const s = 0.4 + 0.6 * gap; arr[i * 3] = FRACTURE.x + (v.x - FRACTURE.x) * s; arr[i * 3 + 1] = FRACTURE.y + (v.y - FRACTURE.y) * s; arr[i * 3 + 2] = FRACTURE.z + (v.z - FRACTURE.z) * s; });
    this.debris.geometry.attributes.position.needsUpdate = true;
  }
  applyVisual(step) { this.visual = step; this.applyParams(GAP_TARGETS[step], PORE_TARGETS[step], step >= 5); }
  _applyBetween(from, to, t, healed = false) { // gap and pore interpolate together from the PREVIOUS displayed state
    this.visual = lerp(from, to, t);
    this.applyParams(lerp(GAP_TARGETS[from], GAP_TARGETS[to], t), lerp(PORE_TARGETS[from], PORE_TARGETS[to], t), healed);
    if (this.trace && this.trace.length < 400) this.trace.push([+this.gap.toFixed(4), +this.pore.toFixed(4)]); // QA trace of each frame
  }

  _clonePose(p) { return { center: p.center.clone(), radius: p.radius, dir: p.dir.clone() }; }
  _blendPose(a, b, t) { return { center: a.center.clone().lerp(b.center, t), radius: lerp(a.radius, b.radius, t), dir: a.dir.clone().lerp(b.dir, t).normalize() }; }
  _fit(pose) {
    const cam = this.camera, w = this.size?.w || 1, h = this.size?.h || 1;
    cam.aspect = w / h;
    const vf = THREE.MathUtils.degToRad(cam.fov), hf = 2 * Math.atan(Math.tan(vf / 2) * cam.aspect);
    cam.position.copy(pose.center).addScaledVector(pose.dir, pose.radius / Math.sin(Math.min(vf, hf) / 2));
    cam.lookAt(pose.center); cam.updateProjectionMatrix(); this._dirty = true;
    this._orientLabel();
  }
  setPose(name) { this.poseName = name; if (!this.timeline) { this.camPose = this._clonePose(this.poses[name]); this._fit(this.camPose); } }

  resize() {
    if (!this.renderer) return false;
    const w = this.host.clientWidth, h = this.host.clientHeight;
    if (!w || !h) return false;
    this.size = { w, h };
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(2.2e6 / (w * h)))); // cap ~2.2 MP for smooth 4K
    this.renderer.setSize(w, h, false);
    this._fit(this.camPose);
    if (this.running) { this.renderer.render(this.scene, this.camera); this._dirty = false; }
    return true;
  }
  waitVisible(maxMs = 4000) { return new Promise((res) => { const t0 = performance.now(); const tick = () => { if (this.resize()) return res(true); if (performance.now() - t0 > maxMs) return res(false); requestAnimationFrame(tick); }; tick(); }); }
  start() { if (this.running) return; this.running = true; this._dirty = true; const loop = (t) => { if (!this.running) return; this._raf = requestAnimationFrame(loop); this._frame(t); }; this._raf = requestAnimationFrame(loop); }
  stop() { this.running = false; cancelAnimationFrame(this._raf); }
  _frame(now) {
    if (this.timeline) { this.timeline(now); this._dirty = true; }
    if (!this._dirty) return;
    this._dirty = false; this.renderer.render(this.scene, this.camera);
  }

  _hideFx() { this.stream.material.opacity = 0; this.halo.material.opacity = 0; this.penTipGlow.material.opacity = 0; if (this.ring) this.ring.material.opacity = 0; if (this.skin) this.skin.visible = false; }
  showStatic(step, { pose = this.poseName, pen = false } = {}) {
    this.cancel(); this.applyVisual(step); this.poseName = pose;
    this.camPose = this._clonePose(this.poses[pose]);
    this.pen.visible = pen; this.pen.position.copy(this.penHome); this._hideFx();
    this._fit(this.camPose);
  }
  cancel() { if (this.timeline) { this.timeline = null; const r = this._resolve; this._resolve = null; r && r('cancelled'); } }

  _updateStream(time, strength, absorb) {
    const tip = this.skinPoint; // the light starts where the needle meets the skin and travels to the fracture
    const dir = FRACTURE.clone().sub(tip);
    this.curve.v0.copy(tip);
    this.curve.v1.copy(tip).addScaledVector(dir, 0.3).add(new THREE.Vector3(0, 0.12, 0.12));
    this.curve.v2.copy(FRACTURE).add(new THREE.Vector3(-0.12, 0.08, 0.18));
    const pos = this.stream.geometry.attributes.position.array, col = this.stream.geometry.attributes.color.array;
    const dark = this.stage === 'dark';
    const p = new THREE.Vector3(), c1 = new THREE.Color(dark ? '#fff6dc' : '#ffd46b'), c2 = new THREE.Color(dark ? '#ffb53d' : '#e89a00'), cc = new THREE.Color();
    this.streamSeeds.forEach((s, i) => {
      const u = (s.phase + time * 0.55) % 1;
      this.curve.getPoint(Math.min(u / 0.82, 1), p);
      const spread = 0.025 + 0.05 * Math.sin(Math.PI * Math.min(u / 0.82, 1));
      p.addScaledVector(s.off, spread);
      if (u > 0.82) { // arrived: swirl around the fracture and sink into the bone
        const k = (u - 0.82) / 0.18, a = s.spin + k * 5.0, rr = (0.06 + 0.22 * s.off.x * s.off.x * 4) * (1 - k * absorb);
        p.copy(FRACTURE).add(new THREE.Vector3(Math.cos(a) * rr, Math.sin(a) * rr * 0.8, s.off.z * 0.2));
      }
      pos.set([p.x, p.y, p.z], i * 3);
      cc.copy(c1).lerp(c2, u); col.set([cc.r, cc.g, cc.b], i * 3);
    });
    this.stream.geometry.attributes.position.needsUpdate = true; this.stream.geometry.attributes.color.needsUpdate = true;
    this.stream.material.opacity = strength; this.stream.material.size = 0.05 + 0.035 * strength;
  }

  /** Correct answer: the pen's stream repairs the fracture, fromStep → toStep (gap AND pores). Resolves 'done'. */
  playCorrect(fromStep, toStep, { durationMs = 6000, holdMs = 1000 } = {}) {
    this.cancel();
    const rm = this.reducedMotion; const D = rm ? 1600 : durationMs;
    const start = this._clonePose(this.camPose), end = this.poses.closeup;
    const heal = toStep >= 5;
    this.trace = [];
    this._applyBetween(fromStep, toStep, 0);
    this.pen.visible = true; this._resetPen(true); this.pen.position.copy(this.penAway); this.poseName = 'closeup';
    return new Promise((resolve) => {
      this._resolve = resolve; const t0 = performance.now(); this._anim = { t0, D };
      this.timeline = (now) => {
        const t = Math.min(1, (now - t0) / D), sec = (now - t0) / 1000;
        if (rm) {
          this.camPose = this._clonePose(end); this.pen.position.copy(this.penContact); this.penCap.visible = false; this.penNeedle.visible = true;
          this._applyBetween(fromStep, toStep, ease(t), heal && t >= 1);
          this._updateStream(sec, 0.6 * Math.sin(Math.PI * t), t);
        } else {
          this.camPose = this._blendPose(start, end, seg(t, 0, 0.14));
          // 1) pen arrives  2) white cap comes off  3) needle into the skin  4) button pressed  5) light repairs  6) withdraw
          const arrive = seg(t, 0.03, 0.18), insert = seg(t, 0.32, 0.4), out = seg(t, 0.9, 0.99);
          this.pen.position.copy(this.penAway).lerp(this.penHome, arrive).lerp(this.penContact, insert * (1 - out));
          const capOff = seg(t, 0.19, 0.25), capAway = seg(t, 0.24, 0.31);
          this.penCap.visible = capAway < 1; this.penNeedle.visible = capOff > 0.6;
          this.penCap.position.set(-0.55 * capAway, CAP_Y + 0.4 * capOff, 0.15 * capAway);
          this.penCap.rotation.z = 0.9 * capAway; this.penCap.material.opacity = 1 - capAway;
          this.penKnob.position.y = KNOB_Y + 0.022 * seg(t, 0.4, 0.47) * (1 - out);
          const skinA = seg(t, 0.24, 0.34) * (1 - seg(t, 0.86, 0.97)); this.skin.visible = skinA > 0.001; this.skin.material.uniforms.uOpacity.value = skinA;
          const flow = seg(t, 0.44, 0.5) * (1 - seg(t, 0.84, 0.92));
          this.penTipGlow.material.opacity = seg(t, 0.4, 0.46) * (1 - seg(t, 0.6, 0.7));
          this.ring.position.copy(this.skinPoint); const rp = seg(t, 0.4, 0.62);
          this.ring.material.opacity = 0.8 * Math.sin(Math.PI * rp); this.ring.scale.setScalar(0.08 + 0.35 * rp);
          this._updateStream(sec, flow, seg(t, 0.6, 0.92));
          const gp = this.progressAt(t);
          const healed = heal && t >= 0.9;
          this._applyBetween(fromStep, toStep, gp, healed);
          const pulse = seg(t, 0.5, 0.62) * (1 - seg(t, 0.84, 0.98));
          const flash = heal ? Math.exp(-Math.pow((t - 0.9) / 0.045, 2)) : 0;
          this.shared.uGlow.value = Math.max(this.restGlow, 0.8 * pulse + 1.3 * flash);
          this.shared.uGlowRadius.value = 0.32 + 0.12 * flash;
          this.halo.material.opacity = 0.25 * pulse + 0.5 * flash; this.halo.scale.setScalar(0.7 + 0.6 * flash);
        }
        this._fit(this.camPose);
        if (now - t0 >= D + holdMs) this.finishNow(toStep);
      };
    });
  }
  /** Repair progress used by the animation at timeline fraction t (0..1). Pure; also used by QA. */
  progressAt(t) { return this.reducedMotion ? ease(t) : seg(t, 0.48, 0.92); }
  paramsAt(from, to, t) { const p = this.progressAt(t); return { gap: lerp(GAP_TARGETS[from], GAP_TARGETS[to], p), pore: lerp(PORE_TARGETS[from], PORE_TARGETS[to], p) }; }

  /** QA: render the correct-answer animation at fraction t (0..1) without waiting in real time. */
  frameAt(from, to, frac, { w = 900, h = 600 } = {}) {
    if (!this._anim || this.visual !== from && !this.timeline) { this.size = { w, h }; this.renderer.setPixelRatio(1); this.renderer.setSize(w, h, false); this.playCorrect(from, to); this.stop(); }
    this.timeline(this._anim.t0 + frac * this._anim.D);
    this.renderer.render(this.scene, this.camera);
    return this.renderer.domElement.toDataURL('image/jpeg', 0.9);
  }
  playIncorrect() { return Promise.resolve('done'); } // incorrect answers never use the repair scene

  /** Guarded end: commits the exact target state. Safe to call repeatedly. */
  finishNow(step) {
    this.applyVisual(step); this._hideFx(); this.shared.uGlowRadius.value = 0.32;
    this._resetPen(false); this.pen.position.copy(this.penHome); this.pen.visible = true;
    this.poseName = 'closeup'; this.camPose = this._clonePose(this.poses.closeup); this._fit(this.camPose);
    const r = this._resolve; this.timeline = null; this._resolve = null; r && r('done');
  }

  /** Off-screen render of a state from a fixed camera (results image, evidence). */
  renderState(step, { pose = 'closeup', w = 900, h = 900, pen = false, type = 'image/jpeg' } = {}) {
    const prev = { size: this.size, pose: this.camPose, visual: this.visual, gap: this.gap, pore: this.pore, healed: this.healed, pen: this.pen.visible };
    this.size = { w, h }; this.renderer.setPixelRatio(1); this.renderer.setSize(w, h, false);
    this.applyVisual(step); this.pen.visible = pen; this.pen.position.copy(this.penHome); this._hideFx();
    this.camPose = this._clonePose(this.poses[pose]); this._fit(this.camPose);
    this.renderer.render(this.scene, this.camera);
    const url = this.renderer.domElement.toDataURL(type, 0.9);
    this.size = prev.size; this.camPose = prev.pose; this.applyParams(prev.gap, prev.pore, prev.healed); this.visual = prev.visual; this.pen.visible = prev.pen;
    this.resize(); this._dirty = true;
    return url;
  }
  snapshot(step) { return this.renderState(step, { pose: 'quiz', pen: false }); }
}

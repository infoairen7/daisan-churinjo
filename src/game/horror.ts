// v4: what makes the caretaker frightening up close. The supplied model keeps its face; this adds, in code,
// - a jaw that drops much further than a jaw should (added to the 'terror' morph, so every clip drives it),
// - lowered inner brows and ears drawn back in the same morph (the authored one looks surprised, not angry),
// - thin, tangled grey hair hanging at the sides (as in the reference photo),
// - long-fingered hands with dark nails instead of the mitten shapes,
// - materials for the skin shader (Renderer CHAR): drained skin, sunken sockets, veins, wet eyes.
import type { ModelTemplate, ModelInstance } from '../engine/gltf';
import { Geometry, Material, Node, meshNode } from '../engine/scene';
import type { V3 } from '../engine/math';

export interface Look { t: number; rim: number; glint: number }
interface Prepared { look: Look; hair: Geometry; hairMat: Material; handL: Geometry; handR: Geometry; handMat: Material; nailMat: Material; nailL: Geometry; nailR: Geometry }

const sm = (a: number, b: number, x: number) => { const k = Math.max(0, Math.min(1, (x - a) / (b - a))); return k * k * (3 - 2 * k); };
const HEAD_MESHES = ['head', 'lips', 'mouth_cavity', 'eyelids_0', 'eyelids_1', 'neck_bridge', 'eye_white_0', 'eye_white_1'];
/** how far the lower teeth follow the dropped jaw (head space metres at full change) */
export const JAW_DROP = 0.03;

/** extra displacement of the changed face at head-space point p */
function delta(x: number, y: number, z: number, mesh: string): V3 {
  if (mesh.startsWith('eye_white')) return [0, 0, 0];
  const ax = Math.abs(x);
  if (mesh === 'neck_bridge') return [0, 0, 0];
  // the jaw: everything below the line between the lips; cheeks stretch over a longer stretch of face
  const lip = sm(0.0002, -0.0065, y), cheek = sm(0.034, -0.03, y);
  const side = mesh === 'head' ? sm(0.022, 0.042, ax) : 0;
  const j = (lip * (1 - side) + cheek * side) * Math.max(0, Math.min(1, (0.022 - z) / 0.08));
  let dx = 0, dy = -JAW_DROP * j, dz = 0.007 * j;
  if (mesh === 'head' || mesh.startsWith('eyelids')) {
    // cheeks fall in
    const c = Math.exp(-(((ax - 0.052) / 0.016) ** 2 + ((y - 0.012) / 0.024) ** 2)) * sm(0.0, -0.025, z);
    dx -= Math.sign(x) * 0.0055 * c; dz += 0.004 * c;
    // brows pulled down toward the nose
    const b = Math.exp(-(((ax - 0.021) / 0.014) ** 2 + ((y - 0.119) / 0.009) ** 2)) * sm(-0.02, -0.05, z) * sm(0.103, 0.11, y);
    dy -= 0.0105 * b; dz -= 0.003 * b;
    // ears drawn back against the skull
    const e = sm(0.074, 0.09, ax);
    dx -= Math.sign(x) * 0.013 * e; dz += 0.012 * e;
  }
  return [dx, dy, dz];
}

class Build {
  P: number[] = []; N: number[] = []; I: number[] = [];
  /** a tube through pts with the given radii (squash flattens it front to back) */
  tube(pts: V3[], r: number[], seg = 8, squash = 1) {
    const base = this.P.length / 3;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
      let d: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]; const l = Math.hypot(...d) || 1; d = [d[0] / l, d[1] / l, d[2] / l];
      const u0: V3 = Math.abs(d[0]) < 0.9 ? [1, 0, 0] : [0, 0, 1];
      const k = u0[0] * d[0] + u0[1] * d[1] + u0[2] * d[2];
      let u: V3 = [u0[0] - d[0] * k, u0[1] - d[1] * k, u0[2] - d[2] * k]; const ul = Math.hypot(...u); u = [u[0] / ul, u[1] / ul, u[2] / ul];
      const v: V3 = [d[1] * u[2] - d[2] * u[1], d[2] * u[0] - d[0] * u[2], d[0] * u[1] - d[1] * u[0]];
      for (let s = 0; s < seg; s++) {
        const t = (s / seg) * Math.PI * 2, c = Math.cos(t), q = Math.sin(t);
        const n: V3 = [u[0] * c + v[0] * q, u[1] * c + v[1] * q, u[2] * c + v[2] * q];
        this.P.push(pts[i][0] + (u[0] * c + v[0] * q * squash) * r[i], pts[i][1] + (u[1] * c + v[1] * q * squash) * r[i], pts[i][2] + (u[2] * c + v[2] * q * squash) * r[i]);
        this.N.push(...n);
        if (i < pts.length - 1) {
          const A = base + i * seg + s, B = base + i * seg + ((s + 1) % seg), C = A + seg, D = B + seg;
          this.I.push(A, B, C, B, D, C);
        }
      }
    }
    for (const end of [0, pts.length - 1]) { // caps
      const c = this.P.length / 3, s0 = base + end * seg, a = pts[end], b = pts[end ? end - 1 : 1];
      const l = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) || 1, k = (r[end] * 0.7) / l;
      this.P.push(a[0] + (a[0] - b[0]) * k, a[1] + (a[1] - b[1]) * k, a[2] + (a[2] - b[2]) * k); this.N.push((a[0] - b[0]) / l, (a[1] - b[1]) / l, (a[2] - b[2]) / l);
      for (let s = 0; s < seg; s++) end ? this.I.push(s0 + s, s0 + ((s + 1) % seg), c) : this.I.push(s0 + ((s + 1) % seg), s0 + s, c);
    }
  }
  done(mirror = false) {
    if (mirror) {
      for (let i = 0; i < this.P.length; i += 3) { this.P[i] *= -1; this.N[i] *= -1; }
      for (let i = 0; i < this.I.length; i += 3) { const a = this.I[i]; this.I[i] = this.I[i + 1]; this.I[i + 1] = a; }
    }
    return new Geometry(new Float32Array(this.P), new Float32Array(this.N), null, new Uint32Array(this.I));
  }
}

/** Right hand in wrist space (fingers down -Y, palm toward the body, knuckles outward), bony and too long. */
function hand(mirror: boolean): [Geometry, Geometry] {
  const b = new Build(), nl = new Build();
  b.tube([[0, 0.022, 0], [0, -0.004, 0], [0, -0.03, 0], [0, -0.062, -0.001], [0, -0.078, -0.002]], [0.02, 0.019, 0.029, 0.034, 0.03], 12, 0.42);
  // fingers: x at the knuckle, length, splay
  for (const [x, len, spl] of [[-0.026, 0.092, -0.16], [-0.009, 0.108, -0.04], [0.009, 0.101, 0.05], [0.025, 0.08, 0.18]] as const) {
    let p: V3 = [x, -0.07, -0.002]; const pts: V3[] = [p], r = [0.0088]; let bend = 0.12;
    for (const [k, rad, bd] of [[0.44, 0.0084, 0.34], [0.06, 0.0072, 0.05], [0.28, 0.0064, 0.4], [0.05, 0.0062, 0.05], [0.17, 0.0036, 0.12]] as const) {
      const L = len * k;
      p = [p[0] + Math.sin(spl) * L, p[1] - Math.cos(bend) * L, p[2] - Math.sin(bend) * L]; bend += bd; pts.push(p); r.push(rad);
    }
    b.tube(pts, r, 8, 0.92);
    const q = pts[4], e = pts[5], d: V3 = [e[0] - q[0], e[1] - q[1], e[2] - q[2]];
    nl.tube([[q[0] + d[0] * 0.55, q[1] + d[1] * 0.55, q[2] + d[2] * 0.55 + 0.0028], [e[0] + d[0] * 0.55, e[1] + d[1] * 0.55, e[2] + d[2] * 0.55]], [0.0036, 0.0012], 6, 0.5);
  }
  b.tube([[-0.02, -0.018, -0.004], [-0.038, -0.04, -0.014], [-0.046, -0.066, -0.024], [-0.045, -0.088, -0.034]], [0.012, 0.0105, 0.0085, 0.0046], 8);
  nl.tube([[-0.0455, -0.079, -0.028], [-0.045, -0.097, -0.037]], [0.0045, 0.0014], 6, 0.5);
  return [b.done(mirror), nl.done(mirror)];
}

/** Thin tangled strands from the sides and the back of the head (head space). */
function strands(): Geometry {
  let s = 90210; const R = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  const P: number[] = [], N: number[] = [], I: number[] = [];
  for (let i = 0; i < 900; i++) {
    // azimuth from the temple round the back to the other temple; the crown stays bald, as in the photo
    const a = (R() - 0.5) * Math.PI * 1.12 + Math.PI / 2; // PI/2 = straight back (+z)
    const y0 = 0.1 + R() * 0.085;
    const up = Math.max(0, (y0 - 0.12) / 0.1), rad = Math.sqrt(Math.max(0.05, 1 - up * up * 0.75));
    let p: V3 = [Math.cos(a) * 0.076 * rad, y0, 0.018 + Math.sin(a) * 0.063 * rad];
    const out: V3 = [Math.cos(a), 0, Math.sin(a)];
    const len = 0.03 + R() * R() * 0.085, w = 0.0006 + R() * 0.0009, curl = (R() - 0.5) * 1.6, wild = R() < 0.16 ? 1 : 0.32;
    let d: V3 = [out[0] * wild + (R() - 0.5) * 0.5, 0.25 * wild - R() * 0.3, out[2] * wild + (R() - 0.5) * 0.5];
    const tx: V3 = [-out[2], 0, out[0]];
    const SEG = 5, base = P.length / 3;
    for (let k = 0; k <= SEG; k++) {
      const ww = w * (1 - 0.75 * (k / SEG));
      for (const sg of [-1, 1]) { P.push(p[0] + tx[0] * ww * sg, p[1], p[2] + tx[2] * ww * sg); N.push(out[0], 0.35, out[2]); }
      if (k < SEG) { const v = base + k * 2; I.push(v, v + 1, v + 2, v + 1, v + 3, v + 2); }
      d = [d[0] * 0.82 + tx[0] * curl * 0.12 + (R() - 0.5) * 0.12, d[1] - 0.3, d[2] * 0.82 + tx[2] * curl * 0.12 + (R() - 0.5) * 0.12];
      const l = Math.hypot(...d) || 1, st = len / SEG;
      p = [p[0] + (d[0] / l) * st, p[1] + (d[1] / l) * st, p[2] + (d[2] / l) * st];
      // stay outside the skull
      const q = Math.hypot(p[0] / 0.079, (p[2] - 0.018) / 0.066); if (q < 1 && p[1] < 0.17) { p[0] /= q || 1; p[2] = 0.018 + (p[2] - 0.018) / (q || 1); }
    }
  }
  return new Geometry(new Float32Array(P), new Float32Array(N), null, new Uint32Array(I));
}

/** Prepare a loaded caretaker template (once). */
export function prepareCaretaker(tpl: ModelTemplate): Prepared {
  const have = (tpl as any).__horror as Prepared | undefined;
  if (have) return have;
  const look: Look = { t: 0, rim: 0.035, glint: 0 };
  const tag = (m: Material, kind: number) => { m.char = look; m.charKind = kind; return m; };
  const eye = new Map<Material, Material>();
  const byName = (n: string) => tpl.materials.find((m) => m.name === n)!;
  for (const n of ['garment_projection', 'back_projection', 'black', 'steel_dark', 'hair_dark', 'hair_light']) { const m = byName(n); if (m) tag(m, 0); }
  // the head's own back uses the garment photo: treat it as plain skin
  if (byName('back_projection')) byName('back_projection').charKind = 2;
  tag(byName('face_projection'), 1); tag(byName('skin'), 2);
  tag(byName('iris_projection'), 4);
  byName('teeth').color = [0.2, 0.165, 0.1, 1]; tag(byName('teeth'), 5);
  const pupil = byName('pupil'); pupil.color = [0.001, 0.001, 0.001, 1]; pupil.roughness = 0.08;
  tpl.nodes.forEach((d) => {
    if (d.mesh === null || !HEAD_MESHES.includes(d.name)) return;
    const mesh = tpl.meshes[d.mesh];
    for (const p of mesh.primitives) {
      if (d.name.startsWith('eye_white')) {
        if (!eye.has(p.material)) eye.set(p.material, tag(p.material.clone('eye_white'), 3));
        p.material = eye.get(p.material)!;
      }
      const g = p.geometry, ti = mesh.targetNames.indexOf('terror'), T = g.targets[ti < 0 ? 0 : ti]?.pos;
      if (!T) continue;
      for (let i = 0; i < g.positions.length; i += 3) {
        const e = delta(g.positions[i], g.positions[i + 1], g.positions[i + 2], d.name);
        T[i] += e[0]; T[i + 1] += e[1]; T[i + 2] += e[2];
      }
    }
  });
  const [handR, nailR] = hand(false), [handL, nailL] = hand(true);
  const handMat = tag(byName('skin').clone('hand'), 2); handMat.color = [0.36, 0.3, 0.235, 1]; handMat.doubleSided = true;
  const nailMat = tag(byName('skin').clone('nail'), 5); nailMat.color = [0.035, 0.026, 0.02, 1]; nailMat.doubleSided = true;
  const hairMat = tag(byName('hair_light').clone('strands'), 6); hairMat.color = [0.17, 0.165, 0.16, 1]; hairMat.doubleSided = true; hairMat.noShadow = true;
  const r: Prepared = { look, hair: strands(), hairMat, handL, handR, handMat, nailMat, nailL, nailR };
  (tpl as any).__horror = r;
  return r;
}

/** Hair, hands and proportions on one instance. */
export function dressCaretaker(inst: ModelInstance, tpl: ModelTemplate): Look {
  const p = prepareCaretaker(tpl);
  inst.node('head')?.add(meshNode('strands', p.hair, p.hairMat));
  for (const [side, g, n] of [['L', p.handL, p.nailL], ['R', p.handR, p.nailR]] as const) {
    const w: Node | null = inst.node('wrist_' + side); if (!w) continue;
    w.mesh = null;
    w.add(meshNode('hand', g, p.handMat), meshNode('nails', n, p.nailMat));
    // arms a hand's breadth too long: you notice something is wrong before you know what
    const e = inst.node('elbow_' + side); if (e) e.scale = [1, 1.16, 1];
  }
  inst.root.scale = [1.05, 1.05, 1.05];
  return p.look;
}

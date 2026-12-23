// Bedroom (normal ending) scene and caretaker instances (v0.2 expression model).
import type { ModelTemplate, ModelInstance } from '../engine/gltf';
import { Mixer } from '../engine/anim';
import { Scene, Node, Material, boxGeometry, meshNode, planeGeometry } from '../engine/scene';
import { dressCaretaker, JAW_DROP, type Look } from './horror';
import { type V3, type Q, quatAxisAngle, quatLookDir, quatSlerp, quatMul, quatRotate, hexLinear, sub, add, scale, len, clamp } from '../engine/math';

export class Caretaker {
  inst: ModelInstance;
  mixer: Mixer;
  root: Node;
  /** joint rotations as authored, so procedural poses (arms out, walking legs) never carry over */
  private rest = new Map<Node, Q>();
  look: Look;
  constructor(tpl: ModelTemplate) {
    this.inst = tpl.instantiate();
    this.root = this.inst.root;
    this.look = dressCaretaker(this.inst, tpl);
    this.mixer = new Mixer(this.inst);
    for (const n of this.inst.nodes) if (n !== this.root) this.rest.set(n, [...n.quaternion] as Q);
  }
  eyeWorld(): V3 {
    this.root.updateWorld(this.root.parent ? this.root.parent.world : null);
    const n = this.inst.node('EYE_ANCHOR');
    return n ? n.worldPos() : [this.root.position[0], this.root.position[1] + 1.58, this.root.position[2]];
  }
  /** Standing, normal face, blinking. */
  normal() {
    this.mixer.stopAll();
    if (this.mixer.has('reset_normal')) this.mixer.pose('reset_normal', this.mixer.duration('reset_normal'));
    this.mixer.play('normal_blink', { loop: true });
  }
  /** Freeze on the normal face (0.0–0.5 s of the reveal). */
  still() {
    this.mixer.stopAll();
    this.mixer.pose('transform_terror', 0);
  }
  /** Transform once, hold the end pose, then the terror_hold loop. */
  transform(onDone?: () => void) {
    this.mixer.stopAll();
    this.convulse = 1; this.stoop = 0.2; this.stoopGoal = null; this.tiltGoal = 0;
    this.mixer.play('transform_terror', {
      clamp: true,
      onFinish: () => { this.mixer.play('terror_hold', { loop: true }); onDone?.(); },
    });
  }
  /** Seated variant: keep the seated body clip, swap only the face/head clip. */
  transformSeated() {
    this.mixer.stop('normal_blink');
    this.convulse = 0.7;
    this.mixer.play('transform_terror', { clamp: true, onFinish: () => this.mixer.play('terror_hold', { loop: true }) });
  }
  seated() {
    this.mixer.stopAll(); this.stoop = 0.05;
    // seated_breathe drives torso/legs; normal_blink drives the face — compatible per CLAUDE_REPLACEMENT.md
    this.mixer.play('seated_breathe', { loop: true });
    this.mixer.play('normal_blink', { loop: true });
  }
  // ---------------------------------------------------------------- the pounce (procedural, layered on the clips)
  armReach = 0; // 0..1 arms raised toward the camera
  twitch = 0; // 0..1 head jitter
  exaggerate = 0; // extra terror morph beyond 1.0 (0..0.4)
  private lungeS: { t: number; dur: number; from: V3; to: V3; baseQ: Q; rise: number; lean: number; onDone?: () => void } | null = null;
  private headBase: Q | null = null;

  /** Throw the body at `to` (world) in `dur` seconds: accelerating, leaning in, arms out. */
  lunge(to: V3, dur: number, opts: { rise?: number; lean?: number; onDone?: () => void } = {}) {
    this.lungeS = { t: 0, dur, from: [...this.root.position] as V3, to, baseQ: [...this.root.quaternion] as Q, rise: opts.rise ?? 0.08, lean: opts.lean ?? 0.42, onDone: opts.onDone };
  }
  /** Leap so the eyes end `dist` metres in front of `cam`, face to the lens (the body leaves the floor). */
  pounceAt(cam: V3, dur: number, opts: { dist?: number; lean?: number; rise?: number; onDone?: () => void } = {}) {
    const lean = opts.lean ?? 0.2, dist = opts.dist ?? 0.32;
    const r0 = [...this.root.position] as V3;
    const e0 = this.eyeWorld();
    const toCam = sub(cam, e0);
    const L = len(toCam) || 1;
    const eyeTo = add(e0, scale(toCam, Math.max(0, L - dist) / L));
    const q0 = this.root.quaternion as Q;
    const local = quatRotate([-q0[0], -q0[1], -q0[2], q0[3]], sub(e0, r0));
    const off = quatRotate(quatMul(q0, quatAxisAngle([1, 0, 0], -lean)), local);
    this.lunge(sub(eyeTo, off), dur, { rise: opts.rise ?? 0.06, lean, onDone: opts.onDone });
  }
  get lunging() { return !!this.lungeS; }
  resetPose() { for (const [n, q] of this.rest) n.quaternion = [...q] as Q; this.armReach = 0; this.twitch = 0; this.exaggerate = 0; this.lungeS = null; this.headBase = null; this.walkS = null; this.turnS = null; this.headTurn = 0; this.headTurnGoal = 0; this.headRoll = 0; this.legPhase = 0; this.legAmt = 0; this.convulse = 0; this.stoop = 0.12; this.stoopGoal = null; this.tilt = 0; this.tiltGoal = 0; this.gaze = null; this.teethBase = null; this.jerk = [0, 0, 0]; this.jerkGoal = [0, 0, 0]; this.look.t = 0; }

  // ---------------------------------------------------------------- v4: posture, eyes, the wrong movements
  /** back bent forward (radians); the head stays up and looks out from under the brow */
  stoop = 0.12;
  /** world point his eyes follow (null = straight ahead) */
  gaze: V3 | null = null;
  /** 0..1 sudden snaps of the head and shoulders once he has changed */
  convulse = 0;
  private jerk: V3 = [0, 0, 0];
  private jerkGoal: V3 = [0, 0, 0];
  private jerkT = 0;
  /** slow sideways tilt of the head (radians), eased toward tiltGoal; stoopGoal likewise for the back */
  tilt = 0;
  tiltGoal = 0;
  stoopGoal: number | null = null;
  private breathP = 0;
  private teethBase: V3 | null = null;
  private eyeRest: [Node, V3][] | null = null;
  private lateUpdate(dt: number, head: Node | null) {
    this.tilt += Math.sign(this.tiltGoal - this.tilt) * Math.min(Math.abs(this.tiltGoal - this.tilt), dt * 0.13);
    if (this.stoopGoal !== null) this.stoop += (this.stoopGoal - this.stoop) * Math.min(1, dt * 0.5);
    this.breathP += dt * (this.look.t > 0.5 ? 5.2 : 1.5);
    const sp = this.inst.node('spine');
    if (sp && this.stoop) {
      const lean = quatAxisAngle([1, 0, 0], -(this.stoop + Math.sin(this.breathP) * 0.012));
      sp.quaternion = this.legAmt > 0 ? quatMul(sp.quaternion, lean) : lean;
    }
    // the snaps: hold still, then be somewhere else
    if (this.convulse > 0 && !this.lungeS) {
      this.jerkT -= dt;
      if (this.jerkT <= 0) {
        this.jerkT = Math.random() < 0.35 ? 0.07 + Math.random() * 0.08 : 0.3 + Math.random() * 0.5;
        const a = this.convulse;
        this.jerkGoal = [(Math.random() - 0.35) * 0.3 * a, (Math.random() - 0.5) * 0.45 * a, (Math.random() < 0.5 ? -1 : 1) * (0.12 + Math.random() * 0.4) * a];
      }
    } else this.jerkGoal = [0, 0, 0];
    for (let i = 0; i < 3; i++) { const d = this.jerkGoal[i] - this.jerk[i]; this.jerk[i] += Math.sign(d) * Math.min(Math.abs(d), dt * 9); }
    if (head) {
      const [x, y, z] = this.jerk;
      head.quaternion = quatMul(quatMul(quatAxisAngle([1, 0, 0], this.stoop * 0.8), head.quaternion), quatMul(quatAxisAngle([0, 1, 0], y), quatMul(quatAxisAngle([1, 0, 0], x), quatAxisAngle([0, 0, 1], z + this.tilt))));
      if (this.convulse > 0 && this.armReach === 0 && this.legAmt === 0) {
        for (const [n, sg] of [['shoulder_L', 1], ['shoulder_R', -1]] as const) {
          const s = this.inst.node(n); if (s) s.quaternion = quatMul(quatAxisAngle([1, 0, 0], 0.1 + Math.abs(z) * 0.5), quatAxisAngle([0, 0, 1], sg * (0.08 + y * 0.3)));
        }
      }
    }
    // how far the change has gone drives the skin, and the lower teeth follow the jaw
    const w = head?.morphWeights;
    if (w && this.root.visible) this.look.t = clamp(w[0], 0, 1);
    const lt = this.inst.node('teeth_lower');
    if (lt && w) { this.teethBase = [...lt.position] as V3; lt.position = [lt.position[0], lt.position[1] - JAW_DROP * 0.86 * Math.max(0, w[0]), lt.position[2] + 0.004 * Math.max(0, w[0])]; }
    // eyes
    if (!this.eyeRest) this.eyeRest = ['iris_0', 'pupil_0', 'iris_1', 'pupil_1'].map((n) => this.inst.node(n)).filter((n): n is Node => !!n).map((n) => [n, [...n.position] as V3]);
    let ox = 0, oy = 0;
    if (this.gaze && head) {
      const q = head.world, p = head.worldPos();
      const d = sub(this.gaze, p), l = len(d) || 1;
      ox = clamp(((d[0] * q[0] + d[1] * q[1] + d[2] * q[2]) / l) * 0.006, -0.0045, 0.0045);
      oy = clamp(((d[0] * q[4] + d[1] * q[5] + d[2] * q[6]) / l) * 0.004, -0.0022, 0.0026);
    }
    for (const [n, r] of this.eyeRest) n.position = [r[0] + ox, r[1] + oy, r[2]];
  }

  // ---------------------------------------------------------------- v2: walking, turning, the head (procedural; the model has no walk clip)
  /** head yaw (radians, + = toward his left) eased toward headTurnGoal at headTurnSpeed rad/s */
  headTurn = 0;
  headTurnGoal = 0;
  headTurnSpeed = 0.8;
  /** sideways tilt (radians) that grows as the head passes a natural turn — an owl, not a man */
  headRoll = 0;
  private walkS: { t: number; dur: number; from: V3; to: V3; onDone?: () => void } | null = null;
  private turnS: { t: number; dur: number; from: Q; to: Q } | null = null;
  private legPhase = 0;
  private legAmt = 0;
  /** Slow, stiff walk to `to` (world, y ignored) over `dur` seconds. */
  walkTo(to: V3, dur: number, onDone?: () => void) {
    this.walkS = { t: 0, dur, from: [...this.root.position] as V3, to: [to[0], this.root.position[1], to[2]], onDone };
  }
  /** Turn the whole body to face world yaw (model forward is -Z) over `dur` seconds. */
  turnTo(yaw: number, dur: number) {
    this.turnS = { t: 0, dur, from: [...this.root.quaternion] as Q, to: quatAxisAngle([0, 1, 0], yaw) };
  }
  /** Yaw that makes him face from his position toward p. */
  yawToward(p: V3): number { const dx = p[0] - this.root.position[0], dz = p[2] - this.root.position[2]; return Math.atan2(-dx, -dz); }
  get walking() { return !!this.walkS; }

  update(dt: number) {
    const head = this.inst.node('head');
    if (head && this.headBase) head.quaternion = this.headBase; // undo last frame's jitter
    if (this.teethBase) { const n = this.inst.node('teeth_lower'); if (n) n.position = this.teethBase; }
    this.mixer.update(dt);
    // walking: ease in/out along the floor, a small bob, legs swinging from the hips
    const W = this.walkS;
    if (W) {
      W.t += dt;
      const k = clamp(W.t / W.dur, 0, 1);
      const e = k * k * (3 - 2 * k);
      // the stride follows the distance actually covered (no skating while he eases in and out)
      const px = this.root.position[0], pz = this.root.position[2];
      const nx = W.from[0] + (W.to[0] - W.from[0]) * e, nz = W.from[2] + (W.to[2] - W.from[2]) * e;
      this.legPhase += (Math.hypot(nx - px, nz - pz) / 0.62) * Math.PI;
      this.legAmt = Math.min(1, this.legAmt + dt * 3);
      // weight drops at each footfall and rises over the passing leg
      const bob = (1 - Math.abs(Math.cos(this.legPhase))) * 0.03 * this.legAmt;
      this.root.position = [nx, W.from[1] + bob, nz];
      if (k >= 1) { const cb = W.onDone; this.walkS = null; this.root.position = [W.to[0], W.from[1], W.to[2]]; cb?.(); }
    } else this.legAmt = Math.max(0, this.legAmt - dt * 4);
    if (this.legAmt > 0) {
      const a = this.legAmt, ph = this.legPhase;
      const sw = Math.sin(ph) * 0.36 * a;
      for (const [hip, knee, ankle, sgn] of [['hip_L', 'knee_L', 'ankle_L', 1], ['hip_R', 'knee_R', 'ankle_R', -1]] as const) {
        const h = this.inst.node(hip), kn = this.inst.node(knee), an = this.inst.node(ankle);
        if (h) h.quaternion = quatAxisAngle([1, 0, 0], -sw * sgn);
        // the knee folds while that leg swings through (lifting the foot), and stays nearly straight under load
        const swing = Math.max(0, Math.sin(ph * 1 + (sgn > 0 ? 0.9 : 0.9 + Math.PI)));
        if (kn) kn.quaternion = quatAxisAngle([1, 0, 0], (swing * 0.75 + 0.06) * a);
        if (an) an.quaternion = quatAxisAngle([1, 0, 0], -swing * 0.25 * a);
      }
      for (const [sh, el, sgn] of [['shoulder_L', 'elbow_L', -1], ['shoulder_R', 'elbow_R', 1]] as const) {
        if (this.armReach !== 0) continue;
        const n = this.inst.node(sh); if (n) n.quaternion = quatMul(quatAxisAngle([1, 0, 0], sw * sgn * 0.55), quatAxisAngle([0, 0, 1], -sgn * 0.05 * a));
        const e = this.inst.node(el); if (e) e.quaternion = quatAxisAngle([1, 0, 0], (0.12 + Math.max(0, sw * sgn) * 0.35) * a);
      }
      // shoulders turn against the hips, the body sways over the standing leg
      const spine = this.inst.node('spine'), pelvis = this.inst.node('pelvis');
      if (spine) spine.quaternion = quatMul(quatAxisAngle([0, 1, 0], -sw * 0.22), quatAxisAngle([1, 0, 0], 0.04 * a));
      if (pelvis) pelvis.quaternion = quatMul(quatAxisAngle([0, 1, 0], sw * 0.18), quatAxisAngle([0, 0, 1], Math.cos(ph) * 0.035 * a));
    }
    const TS = this.turnS;
    if (TS) {
      TS.t += dt; const k = clamp(TS.t / TS.dur, 0, 1);
      this.root.quaternion = quatSlerp(TS.from, TS.to, k * k * (3 - 2 * k));
      if (k >= 1) this.turnS = null;
    }
    const L = this.lungeS;
    if (L) {
      L.t += dt;
      const k = clamp(L.t / L.dur, 0, 1);
      const e = k * k * (2.2 - 1.2 * k); // fast acceleration, slight settle at the very end
      this.root.position = [L.from[0] + (L.to[0] - L.from[0]) * e, L.from[1] + (L.to[1] - L.from[1]) * e + L.rise * Math.sin(k * Math.PI), L.from[2] + (L.to[2] - L.from[2]) * e];
      this.root.quaternion = quatMul(L.baseQ, quatAxisAngle([1, 0, 0], -L.lean * Math.min(1, k * 1.4)));
      this.armReach = Math.max(this.armReach, Math.min(1, k * 1.8));
      this.twitch = Math.max(this.twitch, k);
      if (k >= 1) { const cb = L.onDone; this.lungeS = null; cb?.(); }
    }
    // arms: shoulders swing forward and slightly out, elbows bend
    if (this.armReach > 0) {
      const r = this.armReach;
      for (const [name, side] of [['shoulder_L', -1], ['shoulder_R', 1]] as const) {
        const n = this.inst.node(name);
        if (n) n.quaternion = quatMul(quatAxisAngle([1, 0, 0], r * 1.38), quatAxisAngle([0, 0, 1], side * r * 0.18));
      }
      for (const name of ['elbow_L', 'elbow_R']) { const n = this.inst.node(name); if (n) n.quaternion = quatAxisAngle([1, 0, 0], r * 0.42); }
    }
    // head jitter / slow head turn (restored next frame, so it never accumulates)
    const dh = this.headTurnGoal - this.headTurn;
    this.headTurn += Math.sign(dh) * Math.min(Math.abs(dh), this.headTurnSpeed * dt);
    if (head) {
      this.headBase = [...head.quaternion] as Q;
      if (this.headTurn !== 0) head.quaternion = quatMul(quatAxisAngle([0, 1, 0], this.headTurn), head.quaternion);
      if (this.headRoll !== 0 && this.headTurn !== 0) head.quaternion = quatMul(head.quaternion, quatAxisAngle([0, 0, 1], this.headRoll * clamp((Math.abs(this.headTurn) - 1.2) / 1.4, 0, 1)));
      if (this.twitch > 0) {
        const a = 0.09 * this.twitch;
        head.quaternion = quatMul(head.quaternion, quatMul(quatAxisAngle([1, 0, 0], (Math.random() - 0.5) * a), quatAxisAngle([0, 0, 1], (Math.random() - 0.5) * a * 1.4)));
      }
    }
    // push the terror morph past its authored maximum while a face clip drives it
    if (this.exaggerate > 0 && (this.mixer.isPlaying('terror_hold') || this.mixer.isPlaying('transform_terror'))) {
      for (const n of this.inst.nodes) {
        if (!n.morphWeights || !n.mesh) continue;
        const ti = n.mesh.targetNames.indexOf('terror');
        if (ti >= 0) n.morphWeights[ti] = Math.min(1 + this.exaggerate, n.morphWeights[ti] * (1 + this.exaggerate));
      }
    }
    this.lateUpdate(dt, head);
  }
}

export class Bedroom {
  scene = new Scene();
  wake: V3 = [-0.65, 0.72, -0.7];
  lookAtCaretaker: V3 = [0.65, 1.14, -0.6];
  caretaker: Caretaker | null = null;
  qCeiling: Q;
  qCaretaker: Q;
  t = 0; // 0 = looking at the ceiling, 1 = looking at the caretaker
  constructor(roomTpl: ModelTemplate) {
    const room = roomTpl.instantiate();
    this.scene.root.add(room.root);
    const wake = room.node('WAKE_CAMERA');
    if (wake) {
      this.wake = [...wake.position] as V3;
      if (wake.extras?.lookAt) this.lookAtCaretaker = wake.extras.lookAt as V3;
    }
    const concrete = roomTpl.materials.find((m) => m.name === 'concrete')!;
    const ceiling = meshNode('ceiling', boxGeometry(3.3, 0.08, 3.7), concrete); ceiling.position = [0, 2.64, 0];
    const south = meshNode('south', boxGeometry(3.2, 2.6, 0.08), concrete); south.position = [0, 1.3, 1.84];
    const doorMat = roomTpl.materials.find((m) => m.name === 'wood')!;
    const door = meshNode('door', boxGeometry(0.85, 2.0, 0.04), doorMat); door.position = [1.0, 1.0, 1.79];
    // moonlight through the curtains
    const win = new Material('window_glow'); win.unlit = true; win.color = [0.05, 0.07, 0.11, 1];
    const wp = meshNode('win', planeGeometry(1.08, 1.6), win); wp.position = [0.7, 1.55, -1.775];
    this.scene.root.add(ceiling, south, door, wp);
    for (const n of room.nodes) for (const p of n.mesh?.primitives || []) if (p.material.name === 'lamp') p.material.emissiveIntensity = 0.6;
    this.scene.sky = hexLinear('#1c2333').map((v) => v * 0.5) as V3;
    this.scene.ground = hexLinear('#141214').map((v) => v * 0.4) as V3;
    this.scene.fogDensity = 0.02;
    this.scene.points.push(
      { position: [0.7, 1.7, -1.3], color: hexLinear('#8da6c8'), intensity: 1.2, range: 4.5, enabled: true },
      { position: [-1.27, 0.85, -0.8], color: hexLinear('#E9B96E'), intensity: 0.55, range: 3.0, enabled: true },
      { position: [0.2, 2.2, 0.6], color: hexLinear('#c9c2b8'), intensity: 0.35, range: 4, enabled: true },
    );
    // supine: looking at the ceiling, screen-top toward the feet so "right" turns toward +X (the chair)
    this.qCeiling = quatLookDir([0.05, 1, 0.12], [0, 0, 1]);
    this.qCaretaker = quatLookDir(sub(this.lookAtCaretaker, this.wake));
  }
  setCaretaker(c: Caretaker, roomTplSeat: { pos: V3; rotY: number }) {
    this.caretaker = c;
    c.root.position = roomTplSeat.pos;
    c.root.quaternion = quatAxisAngle([0, 1, 0], roomTplSeat.rotY);
    this.scene.root.add(c.root);
    c.seated();
    // aim at the real eye anchor once seated
    c.update(0.001);
    const eye = c.eyeWorld();
    this.qCaretaker = quatLookDir(sub(eye, this.wake));
  }
  cameraQuat(): Q { return quatSlerp(this.qCeiling, this.qCaretaker, this.t); }
}

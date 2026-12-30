// Vertical (1080x1920) shots for the TikTok promo, frame-stepped from the debug build on :8765.
// node tools/tiktok_capture.mjs <outDir> <shot,shot|all> [every]   every>1 = stills only (every Nth frame as JPEG)
import { open } from './pw.mjs';
import { writeFileSync, mkdirSync, renameSync } from 'node:fs';
import { spawn } from 'node:child_process';
const [out, which = 'all', everyA = '1'] = process.argv.slice(2);
const every = +everyA, FPS = 30; mkdirSync(out, { recursive: true });
const h = await open('http://localhost:8765/local.html?lang=ja', { outDir: out, width: 1080, height: 1920, dpr: 1 });
const ev = (fn, a) => h.page.evaluate(fn, a);
await h.page.waitForFunction(() => window.__p3 && document.querySelector('#loading').hidden, null, { timeout: 120000 });
await ev(() => { const g = window.__p3.game; window.__p3.seed(310517); window.__p3.noAdapt(); g.settings.quality = 'high'; g.settings.caretakerHi = true; g.applySettings(); g.renderer.pixelBudget = 4; });
await h.key('Space');
await h.waitFor((s) => s.mode === 'world' && s.phase === 'INTRO', 90000, 'intro');
await ev(() => window.__p3.game.loadCaretaker());
await ev((s) => { window.__p3.setSub(s); }, every > 1 ? 2 : 1 / 30);
const ease = (x) => { x = Math.max(0, Math.min(1, x)); return x * x * (3 - 2 * x); };
const jump = async (f) => { await ev((f) => { window.__p3.freeze(false); const g = window.__p3.game; g.session++; g.enc.reset(); g.lightOn = false; g.world.faceLight.intensity = 0; if (g.caretaker) { g.caretaker.mixer.stopAll(); g.caretaker.resetPose(); g.caretaker.root.visible = false; g.caretaker.armReach = 0; g.caretaker.exaggerate = 0; } g.save.cleared = { 8: true, 5: true, 3: true }; window.__p3.cam(null); window.__p3.jump(f); }, f); await h.sleep(900); await ev(() => { window.__p3.freeze(true); }); };
const adv = (s) => ev((s) => window.__p3.advance(s), s);
async function film(name, frames, perFrame) {
  if (which !== 'all' && !which.split(',').includes(name)) return;
  await film.setup?.(); const t0 = Date.now();
  let ff = null; const tmp = `${out}/${name}.part.mp4`;
  if (every === 1) ff = spawn('ffmpeg', ['-y', '-v', 'error', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'mjpeg', '-i', '-', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '15', '-pix_fmt', 'yuv420p', tmp], { stdio: ['pipe', 'inherit', 'inherit'] });
  for (let i = 0; i < frames; i++) {
    await perFrame(i / FPS, i);
    if (every > 1 && i % every) { if (i % 3 === 0) await adv(3 / FPS); continue; }
    const u = await ev((d) => window.__p3.step(d), 1 / FPS); const b = Buffer.from(u.split(',')[1], 'base64');
    if (ff) { if (!ff.stdin.write(b)) await new Promise((r) => ff.stdin.once('drain', r)); } else writeFileSync(`${out}/${name}_${String(i).padStart(3, '0')}.jpg`, b);
  }
  if (ff) { ff.stdin.end(); await new Promise((r, j) => ff.on('exit', (c) => (c ? j(new Error('ffmpeg ' + c)) : r()))); renameSync(tmp, `${out}/${name}.mp4`); }
  console.log(name, frames, 'frames', ((Date.now() - t0) / 1000).toFixed(0) + 's');
}
const shot = async (name, frames, setup, fn) => { film.setup = setup; await film(name, frames, fn); };
const cam = (p, y, pi, f) => ev(([p, y, pi, f]) => window.__p3.cam(p, y, pi, f), [p, y, pi, f]);
const CZ = 6.45;
const him = (dz, o = {}) => ev(([dz, o, CZ]) => {
  const g = window.__p3.game, c = g.caretaker; c.mixer.stopAll(); c.resetPose(); c.normal(); c.root.visible = true;
  c.root.position = [0.02, 0, CZ - dz]; c.root.quaternion = [0, 1, 0, 0]; c.stoop = o.stoop ?? 0.24;
  // the paler skin he has just before he changes
  let lk = o.look ?? 0.4; Object.defineProperty(c.look, 't', { get: () => lk, set: (v) => { lk = Math.max(o.look ?? 0.4, v); }, configurable: true }); c.tilt = o.tilt ?? 0; c.tiltGoal = o.tiltGoal ?? 0;
}, [dz, o, CZ]);
const lit = (dz, i, up = 1.12) => ev(([dz, i, up, CZ]) => { const f = window.__p3.game.world.faceLight; f.position = [0.2, up, CZ - dz + 0.6]; f.intensity = i; f.color = [0.84, 0.92, 0.86]; }, [dz, i, up, CZ]);
const mood = (l) => ev((l) => { const m = window.__p3.game.world.mood; m.lamps = l; m.flicker = l.map(() => 0); }, l);

// 1 — the hook: his face, tipping over
await shot('hook', 78, async () => { await jump(3); await him(1.05, { tilt: 0.05, tiltGoal: 0.4 }); await lit(1.05, 1.0); await adv(0.3); },
  (t) => cam([0, 1.6, CZ - 0.12 * ease(t / 2.6)], 0, 0.035, 38));
// 2 — the night it starts: a lit floor, then the power goes
await shot('walk', 75, async () => { await jump(10); await mood([1.25, 1.25, 1.25, 1.25, 1.25, 1.25]); await adv(1.2); },
  async (t, i) => { if (i === 39) await mood([0, 0, 0, 0, 0, 0]); await cam([0.9, 1.6 + Math.sin(t * 8) * 0.012, 3.4 - t * 0.9], -0.3, -0.09, 58); });
// 3 — the parked bikes, passing by
await shot('bikes', 81, async () => { await jump(6); await ev(() => window.__p3.fx().peekDone.add(6)); await ev(() => { window.__p3.game.lightOn = false; }); },
  (t) => cam([1.7, 1.4, 3.3 - t * 0.42], -0.62 - t * 0.05, -0.16, 48));
// 4 — someone behind the pillar; he draws back
await shot('peek', 126, async () => {
  await jump(6); await ev(() => { window.__p3.tp(0, 3.0, Math.PI); window.__p3.fx().peekAt = 0; window.__p3.fx().peekDone.clear(); }); await adv(0.5);
  const p = await ev(() => { const f = window.__p3.fx(); return f.peek && f.peek.root.visible ? f.peek.root.position : null; }); if (!p) throw new Error('no watcher'); film.p = p; console.log('watcher at', p);
}, (t) => ev(([t, p]) => { const g = window.__p3.game; const to = Math.atan2(-(p[0] - g.pos[0]), -(p[2] - g.pos[2])); const e = Math.min(1, t / 1.5), k = e * e * (3 - 2 * e); g.lightOn = t > 0.2; g.yaw = to + (1 - k) * 0.95; g.lookPitch = -0.05; const f = window.__p3.fx(); if (t < 1.5) f.peekSeen = Math.min(f.peekSeen, 0.02); const b = t > 1.3 ? Math.min(1, (t - 1.3) / 1.3) : 0; window.__p3.cam([...g.pos], g.yaw, -0.03, 50 - 20 * b * b * (3 - 2 * b)); }, [t, film.p]));
// 5 — the question
await shot('ask', 165, async () => { await jump(3); await him(1.3, { tilt: 0, tiltGoal: 0.42, stoop: 0.12 }); await ev(() => { window.__p3.game.caretaker.stoopGoal = 0.38; }); await lit(1.3, 0.9); await adv(0.2); },
  (t) => cam([0, 1.6, CZ - 0.2 * ease(t / 5.5)], 0, -0.055, 36));
// 6 — the change
await shot('change', 60, async () => { await jump(3); await him(1.12, { tilt: 0.42, tiltGoal: 0.42, stoop: 0.3 }); await lit(1.12, 1.0); await adv(0.2); await ev(() => window.__p3.game.caretaker.transform()); },
  async (t) => { await lit(1.12, 1.15); await cam([Math.sin(t * 31) * 0.003 * t, 1.6 + Math.sin(t * 27) * 0.003 * t, CZ - 0.18], 0, -0.03, 42 - 5 * ease(t / 2)); });
const changed = async (dz, o) => { await jump(3); await him(dz, { stoop: 0.2 }); await ev((o) => { const c = window.__p3.game.caretaker; c.transform(); }, o); await adv(2.3); await ev((o) => Object.assign(window.__p3.game.caretaker, o), o); await lit(dz, 1.0); await adv(0.1); };
await shot('near', 21, () => changed(0.82, { armReach: 0.9 }), (t) => cam([0, 1.6, CZ], 0, 0.0, 42));
await shot('scare', 24, () => changed(0.8, { armReach: 1.32, exaggerate: 0.35, convulse: 0 }), async (t, i) => {
  if (i === 0) await ev((CZ) => window.__p3.game.caretaker.pounceAt([0, 1.655, CZ], 0.17, { dist: 0.27, lean: 0.16, rise: 0.02 }), CZ);
  const k = Math.max(0, 1 - t / 0.75) * 0.028; await lit(0.42, 0.85, 1.2); await cam([Math.sin(i * 2.7) * k, 1.6 + Math.sin(i * 3.9) * k, CZ], Math.sin(i * 2.1) * k, Math.cos(i * 3.3) * k, 56 - 14 * ease(t / 0.25));
});
// 7 — under the title: the empty aisle
await shot('end', 114, async () => { await jump(2); }, (t) => cam([0, 1.6, 4.6 - t * 0.12], 0, 0.0, 60));
console.log('console', h.logs.filter((l) => !l.includes('ERR_TUNNEL') && !l.includes('GL Driver')).slice(0, 5));
await h.browser.close();

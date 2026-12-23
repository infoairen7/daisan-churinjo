// Frames of the caretaker for the link-card image (debug build on :8765).
// node tools/card_frames.mjs <outDir>
import { open } from './pw.mjs';
import { writeFileSync } from 'node:fs';
const out = process.argv[2];
const h = await open('http://localhost:8765/local.html?lang=ja', { outDir: out, width: 1200, height: 630, dpr: 2 });
const ev = (fn, a) => h.page.evaluate(fn, a);
await h.page.waitForFunction(() => window.__p3 && document.querySelector('#loading').hidden, null, { timeout: 120000 });
await ev(() => { const g = window.__p3.game; window.__p3.seed(310517); window.__p3.noAdapt(); g.settings.quality = 'high'; g.settings.caretakerHi = true; g.applySettings(); g.renderer.pixelBudget = 4; g.renderer.grain = 0.015; });
await h.key('Space');
await h.waitFor((s) => s.mode === 'world' && s.phase === 'INTRO', 60000, 'intro');
await ev(() => window.__p3.game.loadCaretaker());
await ev(() => { const g = window.__p3.game; g.enc.reset(); g.save.cleared = { 8: true, 5: true }; window.__p3.jump(3); g.enc.choiceScale = 99; });
await h.waitFor((s) => s.choice, 120000, 'choice');
await ev(() => { window.__p3.setSub(0.05); window.__p3.freeze(true); });
for (const [name, T, dz, yaw, tilt, li, look] of [['a', 0, 1.0, 0.36, 0.3, 0.9, 0.35], ['b', 1.0, 1.0, 0.36, 0.3, 0.9, 0.8], ['c', 1.5, 0.95, 0.36, -0.28, 0.9, 0.95], ['d', 2.4, 0.95, 0.36, 0.25, 0.8, 1]]) {
  await ev(([T, dz, tilt, li, look, yaw]) => {
    const g = window.__p3.game, c = g.caretaker; c.mixer.stopAll(); c.resetPose(); c.mixer.pose('transform_terror', T);
    let lk = look; Object.defineProperty(c.look, 't', { get: () => lk, set: () => {}, configurable: true });
    c.tilt = c.tiltGoal = tilt; c.stoop = 0.26; c.root.visible = true;
    const cam = [0, 1.6, 6.45]; c.root.position = [0.02, 0, cam[2] - dz]; c.root.quaternion = [0, 1, 0, 0];
    c.gaze = cam; window.__p3.cam(cam, yaw, -0.02, 46);
    const f = g.world.faceLight; f.position = [0.3, 1.12, cam[2] - dz + 0.62]; f.intensity = li; f.color = [0.84, 0.92, 0.86];
  }, [T, dz, tilt, li, look, yaw]);
  await ev(() => window.__p3.advance(0.05));
  const u = await ev(() => window.__p3.step(0.02)); writeFileSync(`${out}/${name}.jpg`, Buffer.from(u.split(',')[1], 'base64'));
}
await h.browser.close();

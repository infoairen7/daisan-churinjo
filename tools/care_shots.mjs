// Stills of the caretaker in the real scenes' lighting, frame-stepped (debug build on :8765).
// node tools/care_shots.mjs <outDir> [w] [h]
import { open } from './pw.mjs';
import { writeFileSync } from 'node:fs';
const [out, w = '960', hh = '540'] = process.argv.slice(2);
const h = await open('http://localhost:8765/local.html?lang=ja', { outDir: out, width: +w, height: +hh });
const ev = (fn, a) => h.page.evaluate(fn, a);
await h.page.waitForFunction(() => window.__p3 && document.querySelector('#loading').hidden, null, { timeout: 120000 });
await ev(() => { window.__p3.seed(310517); window.__p3.noAdapt(); });
await h.key('Space');
await h.waitFor((s) => s.mode === 'world' && s.phase === 'INTRO', 60000, 'intro');
await ev(() => window.__p3.game.loadCaretaker());
const step = async (name, dt) => { const u = await ev((d) => window.__p3.step(d), dt); if (name) writeFileSync(`${out}/${name}.jpg`, Buffer.from(u.split(',')[1], 'base64')); };
const adv = (s) => ev((s) => window.__p3.advance(s), s);
const jump = (f) => ev((f) => { const g = window.__p3.game; g.enc.reset(); g.save.cleared = { 8: true, 5: true, 3: true }; window.__p3.jump(f); g.enc.choiceScale = 50; }, f);
const put = (pos, yaw, face) => ev(([pos, yaw, face]) => { const g = window.__p3.game, c = g.caretaker; c.mixer.stopAll(); c.resetPose(); c.exaggerate = 0; c.root.position = pos; c.root.quaternion = [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)]; c.root.visible = true; face === 'terror' ? c.transform() : c.normal(); }, [pos, yaw, face]);
const light = (p, i) => ev(([p, i]) => { const f = window.__p3.game.world.faceLight; f.position = p; f.intensity = i; }, [p, i]);
const cam = (p, y, pi, f) => ev(([p, y, pi, f]) => window.__p3.cam(p, y, pi, f), [p, y, pi, f]);
await ev(() => { window.__p3.setSub(0.05); });
await jump(2); await h.sleep(500); await ev(() => window.__p3.freeze(true));
const T = Math.PI;
await put([0, 0, 0.6], T, 'normal'); await cam([0, 1.62, 2.4], 0, -0.04, 54); await adv(0.3); await step('1_normal_lobby', 0.05);
await cam([0, 1.55, 1.35], 0, 0.02, 44); await step('2_normal_close', 0.05);
await put([0, 0, 0.6], T, 'terror'); await light([-0.12, 1.12, 1.45], 1.5); await adv(2.2); await step('3_terror_close', 0.05);
await cam([0, 1.58, 1.05], 0, 0.0, 52); await step('4_terror_face', 0.05);
await ev(() => { const c = window.__p3.game.caretaker; c.armReach = 0.9; }); await cam([0, 1.55, 1.75], 0, -0.05, 60); await step('4b_reach', 0.05); await ev(() => { window.__p3.game.caretaker.armReach = 0; }); await light([0, 2, 0], 0); await ev(() => { const g = window.__p3.game; g.lightOn = true; }); await cam([1.6, 1.45, 3.4], 0.5, -0.1, 60); await step('5_terror_body', 0.05); await cam([0, 1.65, 2.6], 1.1, -0.12, 65); await step('5b_bikes_light', 0.05); await ev(() => { const g = window.__p3.game; g.lightOn = false; g.world.mood.flicker = [0,0,0,0,0,0]; g.world.mood.lamps=[1,1,1,1,1,1]; }); await cam([0, 1.65, 3.2], 0.35, -0.22, 65); await adv(1); await step('5c_wet', 0.05);
await ev(() => window.__p3.freeze(false)); await cam(null);
// 5F ride as it plays
await ev(() => { const g = window.__p3.game; g.enc.reset(); g.save.cleared = { 8: true }; window.__p3.jump(5); });
await ev(() => { window.__p3.setMaxDt(0.5); });
await h.waitFor((s) => s.choice, 120000, 'choice');
await ev(() => window.__p3.freeze(true)); await adv(2); await step('6_ride_choice', 0.05);
await ev(() => { window.__p3.freeze(false); });
console.log(h.logs.filter((l) => !l.includes('ERR_TUNNEL') && !l.includes('GL Driver')).slice(0, 5));
await h.browser.close();

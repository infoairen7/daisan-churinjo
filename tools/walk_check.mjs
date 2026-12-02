// Side view of the caretaker walking into the car at 5F, frame-stepped (debug build on :8765).
// node tools/walk_check.mjs <outDir> [fps]
import { open } from './pw.mjs';
import { mkdirSync, writeFileSync } from 'node:fs';
const [out, fpsArg = '10'] = process.argv.slice(2);
const FPS = +fpsArg;
mkdirSync(out, { recursive: true });
const h = await open('http://localhost:8765/local.html?lang=ja', { outDir: out, width: 640, height: 480 });
const ev = (fn, a) => h.page.evaluate(fn, a);
await h.page.waitForFunction(() => window.__p3 && document.querySelector('#loading').hidden, null, { timeout: 120000 });
await ev(() => { window.__p3.seed(310517); window.__p3.noAdapt(); });
await h.key('Space');
await h.waitFor((s) => s.mode === 'world' && s.phase === 'INTRO', 40000, 'intro');
await ev(() => window.__p3.game.loadCaretaker());
await ev(() => { const g = window.__p3.game; g.enc.reset(); g.save.cleared = { 8: true }; window.__p3.jump(6); });
await h.sleep(800);
await ev(() => { const g = window.__p3.game; g.pos = [-0.5, 1.65, 5.9]; g.yaw = Math.PI; g.openPanelFromWorld(); for (const d of window.__p3.answer()) g.panelDigit(d); g.panelOpen(); g.ui.closeAll(); });
await ev(() => { window.__p3.freeze(true); window.__p3.setSub(0.1); });
for (let i = 0; i < 400; i++) { if (await ev(() => !!window.__p3.game.caretaker?.walking)) break; await ev(() => window.__p3.advance(0.2)); }
await ev((f) => window.__p3.setSub(1 / f), FPS);
// side-on from inside the car, low enough to see the legs
await ev(() => window.__p3.cam([-1.5, 1.0, 5.6], -Math.PI / 2 + 0.55, -0.1, 70));
for (let i = 0; i < FPS * 3; i++) {
  const url = await ev((dt) => window.__p3.step(dt), 1 / FPS);
  writeFileSync(`${out}/${String(i).padStart(4, '0')}.jpg`, Buffer.from(url.split(',')[1], 'base64'));
}
console.log('console', h.logs.filter((l) => !l.includes('ERR_TUNNEL') && !l.includes('GL Driver')).slice(0, 8));
await h.browser.close();

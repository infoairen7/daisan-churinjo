// Rendering cost probe (debug build on :8765). For a few typical views it reports draw calls, triangles,
// JS time per frame, and "raster ms": render() + gl.finish() timed in the page. Under SwiftShader the GPU work
// runs on the CPU, so raster ms is a proxy for fragment/vertex cost — compare before/after, not absolute.
// Also saves a canvas grab of each view.
// node tools/perf_probe.mjs <outDir> [w] [h] [dpr] [quality] [ev]   (ev = views of the elevator car floor)
import { open } from './pw.mjs';
import { writeFileSync } from 'node:fs';
const [out, w = '915', hh = '412', dpr = '2.625', quality = 'mid'] = process.argv.slice(2);
const h = await open('http://localhost:8765/local.html?lang=ja', { outDir: out, width: +w, height: +hh, touch: true, dpr: +dpr });
const ev = (fn, a) => h.page.evaluate(fn, a);
await h.page.waitForFunction(() => window.__p3 && document.querySelector('#loading').hidden, null, { timeout: 120000 });
await ev((q) => { const g = window.__p3.game; window.__p3.seed(310517); window.__p3.noAdapt(); g.settings.quality = q; g.applySettings(); }, quality);
await ev(() => document.querySelector('[data-act=new]').__act());
await h.waitFor((s) => s.mode === 'world' && s.phase === 'INTRO', 60000, 'intro');
await ev(() => window.__p3.game.loadCaretaker());
const viewSet = process.argv[7] || 'floors';
const views = viewSet === 'ev' ? [
  ['ev_inside_down', 10, [-0.3, 1.65, 6.2], 0.1, -0.75],
  ['ev_inside_door', 10, [0.2, 1.65, 6.4], 0.0, -0.35],
  ['ev_from_lobby', 10, [0.3, 1.65, 1.2], Math.PI, -0.3],
  ['ev_grazing', 10, [1.2, 1.0, 6.6], 0.6, -0.25],
] : [
  ['10F_aisle', 10, [0.2, 1.65, 2.5], 0, 0],
  ['10F_rows', 10, [-2.6, 1.65, 0.5], Math.PI / 2 + 0.5, -0.15],
  ['7F_aisle', 7, [0.0, 1.65, 1.0], 0.05, -0.05],
  ['2F_dark', 2, [0.2, 1.65, 2.0], 0.2, -0.05],
  ['1F_out', 1, [0.3, 1.65, -9.0], Math.PI, 0],
];
for (const [name, f, pos, yaw, pitch] of views) {
  await ev((f) => { const g = window.__p3.game; g.enc.reset(); g.save.cleared = { 8: true, 5: true, 3: true }; window.__p3.jump(f); }, f);
  await h.sleep(1200);
  await ev(([pos, yaw, pitch]) => { window.__p3.cam(pos, yaw, pitch); }, [pos, yaw, pitch]);
  await h.sleep(800);
  await ev(() => window.__p3.freeze(true));
  const r = await ev(() => {
    const g = window.__p3.game, R = g.renderer, gl = R.gl;
    const sc = g.view === 'facility' ? g.world.scene : g.bedroom.scene;
    const t = []; const px = new Uint8Array(4); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    for (let i = 0; i < 12; i++) { const t0 = performance.now(); R.render(sc, g.camera); R.present?.(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); t.push(performance.now() - t0); }
    t.sort((a, b) => a - b);
    return { rasterMs: +t[6].toFixed(1), draws: R.drawCalls, tris: Math.round(R.triangles), canvas: [R.canvas.width, R.canvas.height], internal: [R.width, R.height], pr: +R.pixelRatio.toFixed(2), points: g.world.scene.points.filter((l) => l.enabled && l.intensity > 0.01).length };
  });
  const url = await ev(() => window.__p3.step(0.02));
  writeFileSync(`${out}/${name}.jpg`, Buffer.from(url.split(',')[1], 'base64'));
  await ev(() => { window.__p3.freeze(false); window.__p3.cam(null); });
  console.log(name, JSON.stringify(r));
}
console.log('console', h.logs.filter((l) => !l.includes('ERR_TUNNEL') && !l.includes('GL Driver')).slice(0, 10));
await h.browser.close();

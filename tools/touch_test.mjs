// Touch controls check (debug build on :8765), phone held sideways: the analog stick walks and turns,
// a drag elsewhere turns the view smoothly, the prompt is tappable. Saves a screenshot with the stick held.
// node tools/touch_test.mjs <outDir> [w] [h] [dpr]
import { open } from './pw.mjs';
const [out, w = '915', hh = '412', dpr = '2.625'] = process.argv.slice(2);
const h = await open('http://localhost:8765/local.html?lang=ja', { outDir: out, width: +w, height: +hh, touch: true, dpr: +dpr });
const ev = (fn, a) => h.page.evaluate(fn, a);
const cdp = await h.page.context().newCDPSession(h.page);
const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y, id]) => ({ x, y, id, radiusX: 4, radiusY: 4, force: 1 })) });
const st = () => ev(() => { const g = window.__p3.game; return { pos: g.pos.map((v) => +v.toFixed(3)), yaw: +g.yaw.toFixed(4), mode: g.mode, axis: { ...g.input.axis }, pend: g.lookPend.map((v) => +v.toFixed(2)) }; });
const fails = [];
const check = (ok, msg) => { console.log(ok ? 'PASS' : 'FAIL', msg); if (!ok) fails.push(msg); };
await h.page.waitForFunction(() => window.__p3 && document.querySelector('#loading').hidden, null, { timeout: 120000 });
await ev(() => { window.__p3.seed(310517); window.__p3.setMaxDt(0.5); });
await ev(() => document.querySelector('[data-act=new]').__act());
await h.waitFor((s) => s.mode === 'world' && s.phase === 'INTRO', 60000, 'intro');
await ev(() => { const g = window.__p3.game; g.enc.reset(); g.save.cleared = { 8: true, 5: true, 3: true }; window.__p3.jump(10); });
await h.sleep(1500);
await ev(() => { const g = window.__p3.game; g.pos = [0.2, 1.65, 1.5]; g.yaw = 0; g.ui.closeAll(); });
await h.sleep(400);
const vis = await ev(() => { const s = document.getElementById('stick'); const cs = getComputedStyle(s); return { display: cs.display, pad: getComputedStyle(document.getElementById('dpad')).display }; });
check(vis.display === 'block' && vis.pad === 'none', `stick shown, D-pad hidden (${JSON.stringify(vis)})`);

// 1) stick: thumb down in the lower left, push up = walk forward
const s0 = await st();
await touch('touchStart', [[110, 320, 1]]);
for (let i = 1; i <= 6; i++) { await touch('touchMove', [[110, 320 - i * 8, 1]]); await h.sleep(40); }
await h.sleep(300);
await h.shot('stick_held');
const s1 = await st();
check(s1.axis.move > 0.5 && Math.abs(s1.axis.turn) < 0.05, `stick up → move axis ${s1.axis.move.toFixed(2)}, turn ${s1.axis.turn.toFixed(2)}`);
await h.sleep(1200);
const s2 = await st();
check(s2.pos[2] < s0.pos[2] - 0.5, `walked forward: z ${s0.pos[2]} → ${s2.pos[2]}`);
// 2) push right as well = turn right while walking
await touch('touchMove', [[150, 290, 1]]);
await h.sleep(800);
const s3 = await st();
check(s3.yaw < s2.yaw - 0.1, `stick right → turned right: yaw ${s2.yaw} → ${s3.yaw}`);
await touch('touchEnd', []);
await h.sleep(500);
const s4 = await st();
check(s4.axis.move === 0 && s4.axis.turn === 0, 'stick released → axes zero');
const rest = await ev(() => document.getElementById('stick').classList.contains('is-active'));
check(!rest, 'stick returns to rest');

// 2b) v4: far forward = walk faster; sideways option; the light and 「後ろ」 buttons
await touch('touchStart', [[110, 300, 1]]); await touch('touchMove', [[110, 200, 1]]); await h.sleep(200);
check((await st()).axis.run === true, 'stick far forward → walk faster'); await touch('touchEnd', []); await h.sleep(300);
await ev(() => { const g = window.__p3.game; g.settings.stickSide = true; g.applySettings(); g.pos = [0.2, 1.65, 1.5]; g.yaw = 0; });
await touch('touchStart', [[110, 300, 1]]); await touch('touchMove', [[160, 300, 1]]); await h.sleep(900); await touch('touchEnd', []); await h.sleep(300);
{ const q = await st(); check(q.pos[0] > 0.5 && Math.abs(q.yaw) < 0.01, `sideways option: x ${q.pos[0]}, yaw ${q.yaw}`); }
await ev(() => { const g = window.__p3.game; g.settings.stickSide = false; g.applySettings(); g.pos = [0.2, 1.65, 1.5]; });
const btn = async (id) => { const r = await ev((id) => { const b = document.getElementById(id).getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2, b.width]; }, id); await touch('touchStart', [[r[0], r[1], 7]]); await h.sleep(60); await touch('touchEnd', []); return r; };
const lb = await btn('btn-light'); await h.sleep(300);
check(lb[2] > 40 && await ev(() => window.__p3.game.lightOn), 'light button turns the phone light on'); await h.shot('touch_light'); await btn('btn-light');
await btn('btn-back'); await h.sleep(1500);
check(Math.abs(Math.abs((await st()).yaw) - Math.PI) < 0.02, '「後ろ」 turns round'); await ev(() => { window.__p3.game.yaw = 0; });

// 3) drag to look on the right half: the view keeps turning a little after the finger stops (smoothing), then settles
const y0 = (await st()).yaw;
await touch('touchStart', [[700, 200, 2]]);
for (let i = 1; i <= 8; i++) { await touch('touchMove', [[700 - i * 15, 200, 2]]); await h.sleep(16); }
await touch('touchEnd', []);
const y1 = (await st()).yaw;
await h.sleep(600);
const y2 = (await st()).yaw;
check(y2 > y0 + 0.2, `drag left → view turned left: yaw ${y0} → ${y2}`);
check(Math.abs((await st()).pend[0]) < 0.05, 'look drag fully applied after release');
console.log('   (yaw right after release', y1, 'settled', y2, ')');

// 4) tap the prompt: face a parked bike and tap the prompt box
await ev(() => {
  const g = window.__p3.game; const t = g.bikeTargets[0];
  const cx = (t.min[0] + t.max[0]) / 2, cz = (t.min[2] + t.max[2]) / 2;
  const px = cx < 0 ? t.max[0] + 0.9 : t.min[0] - 0.9; // stand in the aisle beside it
  g.pos = [px, 1.65, cz]; g.yaw = Math.atan2(-(cx - px), -(cz - cz));
});
await h.sleep(900);
const pr = await ev(() => { const el = document.getElementById('hud-prompt'); if (el.hidden) return null; const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, text: el.textContent }; });
check(!!pr, `prompt visible (${pr?.text})`);
if (pr) {
  await touch('touchStart', [[pr.x, pr.y, 3]]); await h.sleep(60); await touch('touchEnd', []);
  await h.sleep(700);
  const card = await ev(() => document.getElementById('bike-card').classList.contains('is-in') || !!document.querySelector('.ov-inspect, .overlay'));
  check(card, 'tapping the prompt inspected the bike');
  await h.shot('prompt_tapped');
}
// 5) bedroom ending: the stick is shown and pushing it right turns the view
await ev(() => { window.__p3.game.ui.closeAll(); window.__p3.game.enterBedroom(); });
await h.page.waitForFunction(() => window.__p3.game.mode === 'bedroom', null, { timeout: 60000 });
await h.sleep(3800);
const stickBed = await ev(() => getComputedStyle(document.getElementById('stick')).display);
check(stickBed === 'block', `stick shown in the bedroom (${stickBed})`);
const b0 = await ev(() => window.__p3.game.bedroom.t);
await touch('touchStart', [[110, 320, 5]]);
for (let i = 1; i <= 6; i++) { await touch('touchMove', [[110 + i * 9, 320, 5]]); await h.sleep(40); }
await h.sleep(1200);
await touch('touchEnd', []);
const b1 = await ev(() => window.__p3.game.bedroom.t);
check(b1 > b0 + 0.2, `bedroom: stick right turns the view (${b0.toFixed(2)} → ${b1.toFixed(2)})`);
console.log('console', h.logs.filter((l) => !l.includes('ERR_TUNNEL') && !l.includes('GL Driver')).slice(0, 10));
console.log(fails.length ? `RESULT FAIL (${fails.length})` : 'RESULT PASS');
await h.browser.close();

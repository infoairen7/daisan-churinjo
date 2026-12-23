// PC controls check (debug build on :8765): A/D step sideways, ←/→ and Q/E turn, a click captures the mouse,
// mouse movement looks around without a button, a click while captured uses the target, Esc (losing the capture)
// pauses, the classic scheme still turns with A/D. Also: D turns the view in the bedroom ending.
// node tools/pc_test.mjs <outDir>
import { open } from './pw.mjs';
const [out] = process.argv.slice(2);
const h = await open('http://localhost:8765/local.html?lang=ja', { outDir: out, width: 1280, height: 720 });
const ev = (fn, a) => h.page.evaluate(fn, a);
const st = () => ev(() => { const g = window.__p3.game; return { pos: g.pos.map((v) => +v.toFixed(3)), yaw: +g.yaw.toFixed(4), pitch: +g.pitch.toFixed(4), mode: g.mode, locked: g.input.locked, ui: g.ui.isOpen(), pause: g.ui.isOpen('pause') }; });
const fails = [];
const check = (ok, msg) => { console.log(ok ? 'PASS' : 'FAIL', msg); if (!ok) fails.push(msg); };
const hold = async (code, ms) => { await h.page.keyboard.down(code); await h.sleep(ms); await h.page.keyboard.up(code); await h.sleep(250); };
await h.page.waitForFunction(() => window.__p3 && document.querySelector('#loading').hidden, null, { timeout: 120000 });
await ev(() => { window.__p3.seed(310517); window.__p3.setMaxDt(0.5); });
await h.key('Space');
await h.waitFor((s) => s.mode === 'world' && s.phase === 'INTRO', 60000, 'intro');
await ev(() => { const g = window.__p3.game; g.enc.reset(); g.save.cleared = { 8: true, 5: true, 3: true }; window.__p3.jump(10); });
await h.sleep(1500);
const place = () => ev(() => { const g = window.__p3.game; g.ui.closeAll(); g.pos = [0.2, 1.65, 1.5]; g.yaw = 0; g.vel = 0; g.svel = 0; g.turnVel = 0; });
await place(); await h.sleep(300);

// hint shown while the mouse is free
const hint = await ev(() => { const e = document.getElementById('lock-hint'); return { shown: !e.hidden, text: e.textContent }; });
check(hint.shown, `click-to-look hint shown: "${hint.text}"`);

// 1) D = step right: x grows, facing unchanged
let a = await st(); await hold('KeyD', 900); let b = await st();
check(b.pos[0] > a.pos[0] + 0.4 && Math.abs(b.yaw - a.yaw) < 0.01, `D steps right: x ${a.pos[0]} → ${b.pos[0]}, yaw ${a.yaw} → ${b.yaw}`);
// 2) A = step left
a = b; await hold('KeyA', 900); b = await st();
check(b.pos[0] < a.pos[0] - 0.4 && Math.abs(b.yaw - a.yaw) < 0.01, `A steps left: x ${a.pos[0]} → ${b.pos[0]}`);
// 3) W+D diagonal is not faster than W alone (game time stepped exactly: 0.8 s held, 0.4 s to stop)
const walk = async (keys) => {
  await place(); await ev(() => window.__p3.freeze(true)); await h.sleep(100);
  const p0 = await st();
  for (const k of keys) await h.page.keyboard.down(k);
  await h.sleep(60); await ev(() => window.__p3.advance(0.8));
  for (const k of keys) await h.page.keyboard.up(k);
  await h.sleep(60); await ev(() => window.__p3.advance(0.4));
  const p1 = await st(); await ev(() => window.__p3.freeze(false));
  return Math.hypot(p1.pos[0] - p0.pos[0], p1.pos[2] - p0.pos[2]);
};
const straight = await walk(['KeyW']);
const diag = await walk(['KeyW', 'KeyD']);
check(diag <= straight * 1.01, `diagonal ${diag.toFixed(2)} m vs straight ${straight.toFixed(2)} m`);
// 4) arrows and Q/E turn
await place(); a = await st(); await hold('ArrowLeft', 600); b = await st();
check(b.yaw > a.yaw + 0.3 && Math.abs(b.pos[0] - a.pos[0]) < 0.05, `← turns left: yaw ${a.yaw} → ${b.yaw}`);
a = b; await hold('KeyE', 600); b = await st();
check(b.yaw < a.yaw - 0.3, `E turns right: yaw ${a.yaw} → ${b.yaw}`);

// 5) click captures the mouse (headless may refuse: then the drag fallback must be active)
await place(); await h.sleep(200);
await h.page.mouse.click(640, 360);
await h.sleep(500);
let s = await st();
const refused = await ev(() => window.__p3.game.input.dragLook);
console.log('   pointer lock in this browser:', s.locked ? 'granted' : refused ? 'refused → drag fallback' : 'not granted');
if (!s.locked) {
  // simulate the captured state to test the look path itself
  await ev(() => { const i = window.__p3.game.input; i.locked = true; document.documentElement.classList.add('is-locked'); });
}
a = await st();
await ev(() => { for (let i = 0; i < 10; i++) document.dispatchEvent(new MouseEvent('mousemove', { movementX: -20, movementY: 8, bubbles: true })); });
await h.sleep(300);
b = await st();
check(b.yaw > a.yaw + 0.3 && b.pitch < a.pitch - 0.1, `mouse moves the view without a button: yaw ${a.yaw} → ${b.yaw}, pitch ${a.pitch} → ${b.pitch}`);
a = await st();
await ev(() => document.dispatchEvent(new MouseEvent('mousemove', { movementX: -640, movementY: -360, bubbles: true })));
await h.sleep(200); b = await st();
check(Math.abs(b.yaw - a.yaw) < 0.01 && Math.abs(b.pitch - a.pitch) < 0.01, 'a one-event jump of hundreds of pixels is ignored');
const hint2 = await ev(() => document.getElementById('lock-hint').hidden);
check(hint2, 'hint hidden while captured');
// walking keeps the mouse pitch (no auto re-centring)
await hold('KeyW', 800); const c = await st();
check(Math.abs(c.pitch - b.pitch) < 0.02, `pitch kept while walking: ${b.pitch} → ${c.pitch}`);
// a click while captured uses what the reticle is on: face a bike
await ev(() => {
  const g = window.__p3.game; const t = g.bikeTargets[0];
  const cx = (t.min[0] + t.max[0]) / 2, cz = (t.min[2] + t.max[2]) / 2;
  const px = cx < 0 ? t.max[0] + 0.9 : t.min[0] - 0.9;
  g.pos = [px, 1.65, cz]; g.yaw = Math.atan2(-(cx - px), 0); g.lookPitch = -0.25;
});
await h.sleep(700);
const tgt = await ev(() => window.__p3.game.current?.id || null);
const badge = await ev(() => { const k = document.querySelector('#hud-prompt kbd'); return k ? k.innerText.trim() : null; });
check(!(await ev(() => window.__p3.game.input.locked)) || badge === 'クリック', `prompt key while captured: ${badge}`);
await h.shot('pc_locked_prompt');
await ev(() => { window.__pd = []; document.addEventListener('pointerdown', (e) => { const g = window.__p3.game; window.__pd.push({ t: e.target.id || e.target.tagName, locked: g.input.locked, can: g.input.canLock(), cur: g.current?.id, paused: g.paused }); }, { capture: true }); });
await h.page.mouse.click(640, 360); await h.sleep(700);
s = await st();
console.log('   pointerdown seen:', JSON.stringify(await ev(() => window.__pd)));
const inspected = await ev(() => document.getElementById('bike-card').classList.contains('is-in') || window.__p3.game.ui.isOpen());
console.log('   after click:', JSON.stringify(await ev(() => { const g = window.__p3.game; return { cur: g.current?.id || null, cardBike: g.cardBike, yaw: +g.yaw.toFixed(3), pitch: +g.pitch.toFixed(3), lookPitch: +g.lookPitch.toFixed(3), pos: g.pos.map((v) => +v.toFixed(2)) }; })));
check(!!tgt && inspected, `click while captured inspects the target (${tgt}; locked ${s.locked}, card ${await ev(() => document.getElementById('bike-card').className)})`);
await ev(() => window.__p3.game.ui.closeAll()); await h.sleep(600);
if (s.locked) {
  // a menu takes the mouse; closing it captures it again without another click
  s = await st(); check(s.locked, 'mouse captured again after the inspection closed');
  await h.page.keyboard.press('KeyI'); await h.sleep(500);
  const mid = await st();
  await h.page.keyboard.press('Escape'); await h.sleep(600);
  s = await st();
  check(mid.ui && !mid.locked && !s.ui && s.locked, `tools menu frees the mouse (${mid.locked}), closing it captures again (${s.locked})`);
  // losing the capture without us asking (= the player pressed Esc) pauses; resuming captures again
  await ev(() => document.exitPointerLock()); await h.sleep(500);
  s = await st();
  check(s.pause && !s.locked, 'Esc (capture lost) opens the pause menu');
  await ev(() => { window.__p3.game.ui.closeAll(); window.__p3.game.paused = false; }); await h.sleep(600);
  s = await st();
  check(s.locked, 'resuming from the pause captures the mouse again');
  await ev(() => document.exitPointerLock()); await h.sleep(400);
  await ev(() => { window.__p3.game.ui.closeAll(); window.__p3.game.paused = false; });
} else {
  await ev(() => { const i = window.__p3.game.input; i.locked = true; });
  await ev(() => { const i = window.__p3.game.input; i.locked = false; document.documentElement.classList.remove('is-locked'); i.onLockChange(false); });
  await h.sleep(400);
  s = await st();
  check(s.pause, 'Esc (capture lost) opens the pause menu');
  await ev(() => window.__p3.game.ui.closeAll()); await ev(() => { window.__p3.game.paused = false; });
}
await h.shot('pc_world');

// 6) classic scheme: A/D turn again
await ev(() => { const g = window.__p3.game; g.settings.pcMouse = false; g.applySettings(); });
await place(); a = await st(); await hold('KeyD', 600); b = await st();
check(b.yaw < a.yaw - 0.3 && Math.abs(b.pos[0] - a.pos[0]) < 0.05, `classic: D turns right: yaw ${a.yaw} → ${b.yaw}`);
const hint3 = await ev(() => document.getElementById('lock-hint').hidden);
check(hint3, 'classic: no click-to-look hint');
await ev(() => { const g = window.__p3.game; g.settings.pcMouse = true; g.applySettings(); });

// 6a) v4: X turns round; a (mock) controller walks, looks, steps sideways and opens the items
await place(); await h.sleep(200); a = await st(); await h.key('KeyX'); await h.sleep(1500); b = await st();
check(Math.abs(Math.abs(b.yaw - a.yaw) - Math.PI) < 0.02, `X turns round: yaw ${a.yaw} → ${b.yaw}`);
await ev(() => { window.__gp = { connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })) }; navigator.getGamepads = () => [window.__gp]; });
await place(); await h.sleep(200); a = await st(); await ev(() => { window.__gp.axes = [0, -1, 0, 0]; }); await h.sleep(900); await ev(() => { window.__gp.axes = [0, 0, 0, 0]; }); await h.sleep(300); b = await st();
check(b.pos[2] < a.pos[2] - 0.5, `controller: left stick walks (z ${a.pos[2]} → ${b.pos[2]})`);
a = b; await ev(() => { window.__gp.axes = [0, 0, 1, 0]; }); await h.sleep(600); await ev(() => { window.__gp.axes = [0, 0, 0, 0]; }); await h.sleep(200); b = await st();
check(b.yaw < a.yaw - 0.5, `controller: right stick looks right (yaw ${a.yaw} → ${b.yaw})`);
await ev(() => { window.__gp.buttons[2].pressed = true; }); await h.sleep(300); await ev(() => { window.__gp.buttons[2].pressed = false; }); await h.sleep(300); s = await st();
check(s.ui, 'controller: X opens the items');
await ev(() => { window.__gp.buttons[1].pressed = true; }); await h.sleep(300); await ev(() => { window.__gp.buttons[1].pressed = false; }); await h.sleep(300); s = await st();
check(!s.ui, 'controller: B closes them');
await ev(() => { navigator.getGamepads = () => []; });

// 6b) a refused capture right after Esc is the browser's cool-down: not a lasting refusal
const cool = await ev(() => { const i = window.__p3.game.input; i.lockLostAt = performance.now(); i.lockReqAuto = false; i.lockError(); const a = i.dragLook; i.lockLostAt = -1e9; i.lockError(); const b = i.dragLook; i.lockFailed = false; return [a, b]; });
check(cool[0] === false && cool[1] === true, `refusal during the cool-down keeps capture on (${cool[0]}), a lasting refusal falls back to drag (${cool[1]})`);

// 7) bedroom ending: D turns to the right (mouse scheme)
await ev(() => { window.__p3.game.enterBedroom(); });
await h.page.waitForFunction(() => window.__p3.game.mode === 'bedroom', null, { timeout: 60000 });
await h.sleep(3800);
const t0 = await ev(() => window.__p3.game.bedroom.t);
await hold('KeyD', 1200);
const t1 = await ev(() => window.__p3.game.bedroom.t);
check(t1 > t0 + 0.2, `bedroom: D turns the view right (${t0.toFixed(2)} → ${t1.toFixed(2)})`);
console.log('console', h.logs.filter((l) => !l.includes('ERR_TUNNEL') && !l.includes('GL Driver')).slice(0, 10));
console.log(fails.length ? `RESULT FAIL (${fails.length})` : 'RESULT PASS');
await h.browser.close();

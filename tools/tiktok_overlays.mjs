// Transparent 1080x1920 caption layers for the TikTok promo: node tools/tiktok_overlays.mjs <outDir>
import { mkdirSync } from 'node:fs';
let pw; try { pw = (await import('playwright')).default; } catch { pw = (await import('/opt/node22/lib/node_modules/playwright/index.js')).default; }
const out = process.argv[2]; mkdirSync(out, { recursive: true });
// TikTok's own interface covers about 130 px on top, 380 px at the bottom and 130 px on the right: nothing important goes there
const css = `*{box-sizing:border-box;margin:0}body{width:1080px;height:1920px;position:relative;font-family:"Noto Sans CJK JP";color:#f4efe2;overflow:hidden}
.c{position:absolute;left:70px;right:70px;text-align:center;font-family:"Noto Serif CJK JP";font-weight:900;line-height:1.28;white-space:nowrap;-webkit-text-stroke:14px #000;paint-order:stroke fill;text-shadow:0 0 34px #000}
.r{color:#ff4a37}.s{font-family:"Noto Sans CJK JP";font-size:34px;font-weight:700;-webkit-text-stroke:8px #000}
.p{position:absolute;left:80px;width:850px;top:1150px}.w{display:inline-block;background:#8f1f18;color:#fff;font-weight:700;font-size:34px;padding:6px 26px}
.q{background:rgba(12,12,15,.9);border:2px solid rgba(240,235,221,.4);font-size:52px;font-weight:700;padding:22px 30px 26px}.t{height:14px;margin:16px 0;background:rgba(255,255,255,.18)}
.b{display:flex;gap:14px}.b b{flex:auto;text-align:center;font-size:40px;padding:24px 8px;background:rgba(18,18,22,.92);border:3px solid rgba(240,235,221,.36);white-space:nowrap}.b .f{background:#E9B96E;border-color:#E9B96E;color:#15120c}
h1{position:absolute;left:0;right:0;top:560px;text-align:center;font:900 168px/1 "Noto Serif CJK JP";letter-spacing:-.03em;filter:url(#g);text-shadow:0 0 40px rgba(200,30,20,.6)}`;
const svg = `<svg width="0" height="0"><filter id="g" x="-5%" y="-8%" width="110%" height="116%"><feTurbulence type="fractalNoise" baseFrequency=".03 .045" numOctaves="4" seed="7" result="n"/><feDisplacementMap in="SourceGraphic" in2="n" scale="8" result="d"/><feTurbulence type="fractalNoise" baseFrequency=".07 .009" numOctaves="3" seed="21"/><feColorMatrix values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 -9 6.7" result="m"/><feComposite in="d" in2="m" operator="in"/></filter></svg>`;
const ask = (sel) => `<div class="c" style="top:250px;font-size:80px">あなたなら、<br>どう答える？</div><div class="p"><span class="w">管理人</span><div class="q">……1071番の方ですね？</div><div class="t"></div><div class="b"><b class="${sel ? 'f' : ''}">「はい」</b><b>「いいえ」</b><b>黙っている</b></div></div>`;
const L = {
  hook: `<div class="c" style="top:270px;font-size:100px">この質問、<br><span class="r">間違えたら終わり。</span></div><div class="c s" style="top:1460px">※音量注意</div>`,
  walk1: `<div class="c" style="top:300px;font-size:72px">23時。<br>自転車を取りに来ただけ。</div>`,
  walk2: `<div class="c r" style="top:780px;font-size:170px">停電。</div>`,
  bikes: `<div class="c" style="top:300px;font-size:88px">自転車を数えて<br>答えないと、出られない。</div>`.replace('font-size:88px', 'font-size:78px'),
  peek1: `<div class="c" style="top:300px;font-size:88px">数えていると……</div>`,
  peek2: `<div class="c" style="top:300px;font-size:92px">柱の陰に、<br><span class="r">誰かいる。</span></div>`,
  peek3: `<div class="c" style="top:300px;font-size:100px">……今、見えた？</div>`,
  ask0: ask(0), ask1: ask(1),
  end: `<h1>第３駐輪場</h1><div class="c" style="top:780px;font-size:66px">10階から、家に帰れる？</div><div class="c s" style="top:985px;font-size:46px;line-height:1.6">スマホ・PCのブラウザで<br>今すぐ無料で遊べる</div><div class="c s" style="top:1200px;font-size:36px;color:#E9B96E">infoairen7.github.io/daisan-churinjo</div>`,
};
const b = await pw.chromium.launch(); const p = await b.newPage({ viewport: { width: 1080, height: 1920 } });
for (const [n, x] of Object.entries(L)) {
  await p.setContent(`<meta charset="utf-8"><style>${css}</style>${svg}${x}`); await p.waitForTimeout(150);
  const wide = await p.evaluate(() => [...document.querySelectorAll('.c,.b b,.q')].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent)); if (wide.length) console.log('TOO WIDE', n, wide);
  if (n === 'ask0') console.log('timer', await p.evaluate(() => JSON.stringify(document.querySelector('.t').getBoundingClientRect())));
  await p.screenshot({ path: `${out}/${n}.png`, omitBackground: true });
}
await b.close();

// Lay the link card out over a frame from card_frames.mjs: node tools/card_compose.mjs <frame.jpg> <out.jpg>
import { readFileSync } from 'node:fs';
let pw; try { pw = (await import('playwright')).default; } catch { pw = (await import('/opt/node22/lib/node_modules/playwright/index.js')).default; }
const [frame, out] = process.argv.slice(2);
const html = readFileSync(new URL('./card.html', import.meta.url), 'utf8').replace('FRAME', 'data:image/jpeg;base64,' + readFileSync(frame).toString('base64'));
const b = await pw.chromium.launch(); const p = await b.newPage({ viewport: { width: 1200, height: 630 } });
await p.setContent(html); await p.waitForTimeout(500); await p.screenshot({ path: out, type: 'jpeg', quality: 90 }); await b.close();

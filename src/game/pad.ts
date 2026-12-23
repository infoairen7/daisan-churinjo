// v4: game controllers (standard mapping: Xbox / PlayStation / most Bluetooth pads, on PC and Android).
// Left stick walks and steps sideways, right stick looks, A uses, B closes, X items, Y phone light, RB turns round,
// L3 or LT walks faster, Start pauses. In menus the D-pad or the left stick moves the focus.
import type { KeyAction } from './input';

export class Pads {
  /** sticks, after the dead zone: move forward +, side right +, look x right +, look y down + */
  move = 0; side = 0; lookX = 0; lookY = 0; run = false;
  /** the last input came from a controller (rumble it, not the phone) */
  active = false;
  onAction: (a: KeyAction) => void = () => {};
  onTurnBack: () => void = () => {};
  onUse: () => void = () => {};
  private prev: boolean[] = [];
  private navT = 0;
  private navDir = '';
  private pad: Gamepad | null = null;

  poll(dt: number, menu: boolean) {
    let gp: Gamepad | null = null;
    try { for (const p of navigator.getGamepads?.() || []) if (p && p.connected && p.mapping === 'standard') { gp = p; break; } } catch { /* blocked in some frames */ }
    this.pad = gp;
    if (!gp) { if (this.move || this.side || this.lookX || this.lookY) this.clear(); this.run = false; return; }
    const curve = (v: number, p: number) => { const a = Math.abs(v); return a < 0.16 ? 0 : Math.sign(v) * Math.pow((a - 0.16) / 0.84, p); };
    const ax = gp.axes;
    const down = (i: number) => !!gp!.buttons[i]?.pressed;
    this.side = curve(ax[0] || 0, 1.2); this.move = -curve(ax[1] || 0, 1.2);
    this.lookX = curve(ax[2] || 0, 1.8); this.lookY = curve(ax[3] || 0, 1.8);
    this.run = down(10) || down(6);
    const now = gp.buttons.map((b) => b.pressed);
    if (this.move || this.side || this.lookX || this.lookY || now.some(Boolean)) { if (!this.active) { this.active = true; this.onUse(); } }
    const hit = (i: number) => now[i] && !this.prev[i];
    if (hit(0)) this.onAction({ type: 'interact' });
    if (hit(1)) this.onAction({ type: 'pause' });
    if (hit(9)) this.onAction({ type: 'pause' });
    if (hit(2)) this.onAction({ type: 'tools' });
    if (hit(3)) this.onAction(menu ? { type: 'backspace' } : { type: 'light' });
    if (hit(5) && !menu) this.onTurnBack();
    this.prev = now;
    // menu focus: repeat while held
    const dir = down(12) || (menu && this.move > 0.5) ? 'up' : down(13) || (menu && this.move < -0.5) ? 'down' : down(14) || (menu && this.side < -0.5) ? 'left' : down(15) || (menu && this.side > 0.5) ? 'right' : '';
    if (!menu || !dir) { this.navDir = ''; return; }
    if (dir !== this.navDir) { this.navDir = dir; this.navT = 0.38; this.onAction({ type: 'nav', dir: dir as any }); return; }
    this.navT -= dt;
    if (this.navT <= 0) { this.navT = 0.14; this.onAction({ type: 'nav', dir: dir as any }); }
  }
  clear() { this.move = this.side = this.lookX = this.lookY = 0; }
  rumble(p: number[]) {
    if (!this.active || !this.pad) return;
    const ms = p.reduce((a, b) => a + b, 0), k = Math.min(1, ms / 240);
    try { (this.pad as any).vibrationActuator?.playEffect?.('dual-rumble', { duration: ms, strongMagnitude: 0.4 + 0.6 * k, weakMagnitude: 0.5 })?.catch?.(() => {}); } catch { /* ignore */ }
  }
}

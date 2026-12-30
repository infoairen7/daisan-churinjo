"""TikTok promo: captions on the shots, joins them, mixes the game's own sounds. python3 tools/tiktok_edit.py <dir> <out.mp4>
<dir>/v/*.mp4 from tiktok_capture.mjs, <dir>/ov/*.png from tiktok_overlays.mjs"""
import os, subprocess, sys
import numpy as np
D, OUT = sys.argv[1], sys.argv[2]; SR = 48000
ENC = ['-c:v', 'libx264', '-preset', 'medium', '-crf', '22', '-maxrate', '14M', '-bufsize', '20M', '-pix_fmt', 'yuv420p', '-r', '30', '-video_track_timescale', '30000', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', '-an']
os.makedirs(f'{D}/seg', exist_ok=True)
def run(a): subprocess.run(['ffmpeg', '-y', '-v', 'error'] + a, check=True)
# (shot, frames, extra video filter, [(overlay, from, to)])
LIFT = "eq=gamma=1.22:contrast=1.06:saturation=1.05"
E = [
 ('hook', 78, 'eq=gamma=1.1', [('hook', 0, 9)]),
 ('walk', 75, LIFT, [('walk1', 0, 1.3), ('walk2', 1.45, 9)]),
 ('bikes', 81, LIFT, [('bikes', 0.1, 9)]),
 ('peek', 126, LIFT, [('peek1', 0, 1.15), ('peek2', 1.65, 2.75), ('peek3', 3.05, 9)]),
 ('ask', 165, 'eq=gamma=1.1', [('ask0', 0.15, 4.75), ('ask1', 4.75, 9)]),
 ('change', 60, 'eq=gamma=1.08', []), (None, 10, '', []), ('near', 21, 'eq=gamma=1.1', []), (None, 33, '', []),
 ('scare', 24, 'eq=gamma=1.15:contrast=1.08', []), (None, 12, '', []),
 ('end', 114, 'eq=gamma=1.1,fade=t=in:d=0.5,fade=t=out:st=3.6:d=0.2', [('end', 0.35, 9)]),
]
T, t = {}, 0.0; files = []
for i, (s, n, vf, ov) in enumerate(E):
    f = f'{D}/seg/{i:02d}.mp4'; files.append(f); T.setdefault(s or f'b{i}', t); t += n / 30
    if '--sound' in sys.argv: continue
    if s is None:
        run(['-f', 'lavfi', '-i', 'color=black:s=1080x1920:r=30', '-frames:v', str(n)] + ENC + [f]); continue
    a = ['-i', f'{D}/v/{s}.mp4']; g = f'[0:v]scale=out_color_matrix=bt709,hqdn3d=2:1.5:5:5,{vf}[v0]'; last = 'v0'
    for k, (o, x, y) in enumerate(ov):
        a += ['-loop', '1', '-framerate', '30', '-i', f'{D}/ov/{o}.png']
        if o == 'end': g += f';[{k+1}:v]format=rgba,fade=t=in:st={x}:d=0.5:alpha=1,fade=t=out:st=3.55:d=0.2:alpha=1[o{k}]'
        else: g += f';[{k+1}:v]format=rgba[o{k}]'
        g += f";[{last}][o{k}]overlay=enable='between(t,{x},{y})':shortest=1[v{k+1}]"; last = f'v{k+1}'
    if s == 'ask':  # the timer runs down, then turns red
        bar = np.zeros((n, 14, 850, 4), np.uint8)
        for j in range(n):
            p = max(0, 1 - max(0, j / 30 - 0.15) / 5.2)
            if j < 5: continue
            bar[j, :, :int(850 * p)] = (233, 185, 110, 255) if p > 0.45 else (255, 74, 55, 255)
        bar.tofile(f'{D}/bar.rgba'); m = len(ov) + 1
        a += ['-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', '850x14', '-r', '30', '-i', f'{D}/bar.rgba']
        g += f';[{last}][{m}:v]overlay=80:1354[vb]'; last = 'vb'
    run(a + ['-filter_complex', g, '-map', f'[{last}]', '-frames:v', str(n)] + ENC + [f])
DUR = t; print('length', round(DUR, 2), {k: round(v, 2) for k, v in T.items()})
# ---------------------------------------------------------------- sound
mix = np.zeros((int((DUR + 0.5) * SR), 2), np.float32)
def load(p, rate=1.0):
    b = subprocess.run(['ffmpeg', '-v', 'error', '-i', p, '-af', f'asetrate={int(48000*rate)},aresample=48000' if rate != 1 else 'anull', '-f', 'f32le', '-ac', '2', '-ar', '48000', '-'], capture_output=True, check=True).stdout
    return np.frombuffer(b, np.float32).reshape(-1, 2).copy()
def put(x, at, gain=1.0, pan=0.0, dur=None, fi=0.004, fo=0.05):
    if dur: x = x[:int(dur * SR)]
    x = x.copy(); n = len(x); a, b = min(n, int(fi * SR)), min(n, int(fo * SR))
    x[:a] *= np.linspace(0, 1, a)[:, None]; x[n-b:] *= np.linspace(1, 0, b)[:, None]
    x = x * gain * np.array([min(1, 1 - pan), min(1, 1 + pan)], np.float32); i = int(at * SR); m = min(n, len(mix) - i)
    if m > 0: mix[i:i+m] += x[:m]
A = 'public/assets/audio/'; M = 'public/assets/music/'
rng = np.random.default_rng(3)
def noise(d, lo, hi):
    n = int(d * SR); f = np.fft.rfft(rng.normal(0, 1, n)); q = np.fft.rfftfreq(n, 1 / SR); f[(q < lo) | (q > hi)] = 0
    x = np.fft.irfft(f, n); return (x / (np.abs(x).max() + 1e-9)).astype(np.float32)
def beat(at, g=0.8):
    for o, k in ((0, 1), (0.17, 0.7)):
        u = np.arange(int(0.22 * SR)) / SR; x = np.sin(2 * np.pi * (58 * u - 40 * u * u)) * np.exp(-u * 22) * k
        put(np.repeat(x[:, None], 2, 1).astype(np.float32), at + o, g)
def breath(at, d, g, hi=1100):
    x = noise(d, 260, hi); e = np.sin(np.linspace(0, np.pi, len(x))) ** 1.5; put(np.repeat((x * e)[:, None], 2, 1), at, g)
def creak(at, d, g):
    u = np.arange(int(d * SR)) / SR; f = 92 + 30 * np.sin(u * 3.1) + 14 * np.sin(u * 17)
    ph = np.cumsum(f) / SR; x = (np.exp(-((ph % 1) * 9)) * noise(d, 500, 2600) * np.sin(np.linspace(0, np.pi, len(u)))).astype(np.float32); put(np.repeat(x[:, None], 2, 1), at, g)
air, warn = load(A + 'garage_air_loop.wav'), load(M + 'bgm_warning.mp3')
hk, wk, bk, pk, ak, ch, nr, sc, en = (T[k] for k in ('hook', 'walk', 'bikes', 'peek', 'ask', 'change', 'near', 'scare', 'end'))
b1, b2 = T['b6'], T['b8']
put(np.tile(air, (4, 1)), 0, 0.5, dur=b2, fo=0.05)
put(load(M + 'st_hit.mp3'), 0, 0.8, dur=2.6, fo=0.8); creak(0.35, 1.9, 0.5); breath(0.5, 1.9, 0.2)
put(load(M + 'bgm_explore1.mp3')[int(8 * SR):], wk, 0.55, dur=1.3, fi=0.05, fo=0.03)
for k in range(5): put(load(A + ('footstep_left.wav' if k % 2 else 'footstep_right.wav')), wk + 0.1 + k * 0.5, 0.8 if k < 3 else 0.6)
put(load(A + 'power_cut.wav'), wk + 1.3, 1.1); put(load(M + 'st_impact.mp3'), wk + 1.42, 0.75, dur=2.4, fo=1.4)
put(warn, bk, 0.42, dur=ak - bk - 0.05, fi=0.6, fo=0.25)
for k in range(4): put(load(A + ('footstep_left.wav' if k % 2 else 'footstep_right.wav')), bk + 0.25 + k * 0.62, 0.7)
put(load(A + 'footstep_left.wav', 0.72), pk + 0.55, 1.2, -0.6)
put(load(M + 'st_stab.mp3'), pk + 1.55, 0.7, dur=2.4, fo=1.2); put(load(M + 'st_whisper.mp3'), pk + 1.6, 0.9)
put(load(A + 'footstep_right.wav', 0.8), pk + 3.05, 1.1, -0.5)
put(load(A + 'caretaker_presence.wav'), ak, 0.8, fi=0.1); creak(ak + 0.4, 2.6, 0.45); creak(ak + 3.2, 1.6, 0.4)
for k, x in enumerate((0.3, 1.25, 2.1, 2.85, 3.5, 4.05, 4.5, 4.9)): beat(ak + x, 0.75 + 0.05 * k)
breath(ak + 1.5, 1.8, 0.2); put(load(A + 'panel_press.wav'), ak + 4.75, 1.4)
r = load(M + 'st_riser.mp3'); put(r, ch, 1.0, dur=2.0, fo=0.02); creak(ch + 0.1, 1.7, 0.8); put(load(M + 'st_braam.mp3'), ch + 0.25, 0.5, dur=1.75, fo=0.02)
put(load(A + 'power_cut.wav', 1.5), b1, 0.8, dur=0.33); put(load(M + 'st_hit.mp3'), nr, 0.9, dur=0.7, fo=0.02); creak(nr, 0.65, 0.6)
breath(b2 + 0.08, 0.95, 0.42, 900)                      # dark: only this
put(load(M + 'st_scare.mp3'), sc, 1.5, dur=0.8 + 0.3, fo=0.3); put(load(M + 'st_impact.mp3'), sc, 0.9, dur=1.2, fo=0.5)
put(load(M + 'bgm_title.mp3'), en, 0.75, dur=3.8, fi=0.4, fo=0.7); put(load(M + 'st_impact.mp3'), en + 0.35, 0.45, dur=3.2, fo=1.5); beat(en + 2.4, 0.5)
mix = mix[:int(DUR * SR)]
mix = np.tanh(mix * 1.15) * 0.92
mix.astype(np.float32).tofile(f'{D}/mix.f32')
open(f'{D}/list.txt', 'w').writelines(f"file '{os.path.abspath(f)}'\n" for f in files)
run(['-f', 'concat', '-safe', '0', '-i', f'{D}/list.txt', '-f', 'f32le', '-ar', '48000', '-ac', '2', '-i', f'{D}/mix.f32', '-map', '0:v', '-map', '1:a', '-c:v', 'copy', '-af', 'volume=0dB,alimiter=limit=0.7:level=false', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', OUT])

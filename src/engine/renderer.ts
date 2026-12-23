// Forward WebGL2 renderer: hemisphere ambient + up to 8 point lights + one spot light,
// cheap specular with a fake environment term for metals, exp² fog, ACES tone mapping.
// v3: lights out of range are skipped before any maths (most pixels sit inside 3–4 of the 8), specular is only
// computed for glossy pixels, world-space concrete detail (DETAIL), and a fine dither + film grain after tone
// mapping (dark gradients on phone screens band badly without it).
import { Camera, Geometry, Material, Node, Scene, Texture, type PointLight } from './scene';
import { m4, m4Mul, m4NormalMatrix, m4MaxScale, quatLookDir, type M4 } from './math';

const MAX_POINTS = 8;

const VS = `#version 300 es
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNrm;
layout(location=2) in vec2 aUv;
#ifdef MORPH
layout(location=3) in vec3 aMP0;
layout(location=4) in vec3 aMP1;
layout(location=5) in vec3 aMN0;
layout(location=6) in vec3 aMN1;
uniform vec2 uMorph;
#endif
uniform mat4 uModel;
uniform mat4 uViewProj;
uniform mat3 uNormalMat;
out vec3 vWPos;
out vec3 vNrm;
out vec2 vUv;
#ifdef CHAR
out vec3 vOPos;
#endif
#ifdef SHADOW
uniform mat4 uShadowVP;
out vec4 vShadow;
#endif
void main() {
  vec3 p = aPos;
  vec3 n = aNrm;
#ifdef MORPH
  p += aMP0 * uMorph.x + aMP1 * uMorph.y;
  n += aMN0 * uMorph.x + aMN1 * uMorph.y;
#endif
  vec4 w = uModel * vec4(p, 1.0);
  vWPos = w.xyz;
  vNrm = uNormalMat * n;
  vUv = aUv;
#ifdef CHAR
  vOPos = aPos;
#endif
#ifdef SHADOW
  vShadow = uShadowVP * vec4(w.xyz + normalize(vNrm) * 0.012, 1.0);
#endif
  gl_Position = uViewProj * w;
}`;

const FS = `#version 300 es
precision highp float;
in vec3 vWPos;
in vec3 vNrm;
in vec2 vUv;
uniform vec4 uColor;
uniform sampler2D uMap;
uniform float uMetal;
uniform float uRough;
uniform vec3 uEmissive;
uniform vec3 uCamPos;
uniform vec3 uSky;
uniform vec3 uGround;
uniform float uEnvSpec;
uniform int uNumPoints;
uniform vec4 uPointPos[${MAX_POINTS}];
uniform vec3 uPointCol[${MAX_POINTS}];
uniform vec4 uSpotPos;
uniform vec4 uSpotDir;
uniform vec3 uSpotCol;
uniform vec3 uFogColor;
uniform float uFogDensity;
uniform float uExposure;
uniform float uOpacity;
uniform vec4 uFx; // x: grain, y: per-frame noise offset, z: dither amplitude
#ifdef DETAIL
uniform sampler2D uDetail;
uniform vec4 uDetailP; // x: 1/tile metres, y: colour variation, z: damp patches, w: corner shading
uniform vec4 uStrips[6]; // xz, brightness, unused
uniform vec4 uStripP; // y, min z, max z, count
#endif
#ifdef CHAR
in vec3 vOPos;
uniform vec4 uChar; // x: change 0..1, y: kind, z: rim strength
float vnoise(vec3 p) {
  vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  vec4 h = vec4(i.x, i.x + 1.0, i.y, i.y + 1.0);
  #define VH(x, y, z) fract(sin(dot(vec3(x, y, z), vec3(12.9898, 78.233, 37.719))) * 43758.5453)
  float a = mix(mix(VH(h.x, h.z, i.z), VH(h.y, h.z, i.z), f.x), mix(VH(h.x, h.w, i.z), VH(h.y, h.w, i.z), f.x), f.y);
  float b = mix(mix(VH(h.x, h.z, i.z + 1.0), VH(h.y, h.z, i.z + 1.0), f.x), mix(VH(h.x, h.w, i.z + 1.0), VH(h.y, h.w, i.z + 1.0), f.x), f.y);
  return mix(a, b, f.z);
}
#endif
#ifdef SHADOW
in vec4 vShadow;
uniform highp sampler2DShadow uShadowMap;
#endif
// bump from a height that is only known per pixel (Mikkelsen): turns stains and wrinkles into relief
vec3 bump(vec3 N, float h, float k) {
  vec3 px = dFdx(vWPos), py = dFdy(vWPos);
  vec3 r1 = cross(py, N), r2 = cross(N, px);
  float det = dot(px, r1);
  vec3 g = sign(det) * (dFdx(h) * r1 + dFdy(h) * r2);
  float ad = max(abs(det), 1e-9), gl = k * length(g);
  return normalize(ad * N - k * g * min(1.0, 0.75 * ad / max(gl, 1e-12))); // capped: stretched texture must not sparkle
}
out vec4 outColor;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
vec3 finish(vec3 c) {
  // triangular dither (kills banding in the dark gradients) + a little grain, mostly in the shadows
  float n1 = hash12(gl_FragCoord.xy + uFx.y);
  float n2 = hash12(gl_FragCoord.yx * 1.37 + uFx.y * 1.71);
  c += (n1 + n2 - 1.0) * uFx.z;
  float lum = dot(c, vec3(0.299, 0.587, 0.114));
  c += (n1 - 0.5) * uFx.x * (1.0 - lum);
  return c;
}

vec3 aces(vec3 x) {
  const float a = 2.51; const float b = 0.03; const float c = 2.43; const float d = 0.59; const float e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}
vec3 toSRGB(vec3 c) {
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}
float falloff(float d, float range) {
  float r = d / range;
  float w = clamp(1.0 - r * r * r * r, 0.0, 1.0);
  return w * w / (d * d + 1.0);
}

void main() {
  vec4 base = uColor;
#ifdef MAP
  base *= texture(uMap, vUv);
#endif
#ifdef UNLIT
  vec3 col = base.rgb;
#ifdef FOG
  float fd = length(vWPos - uCamPos);
  col = mix(col, uFogColor, 1.0 - exp(-uFogDensity * uFogDensity * fd * fd));
#endif
#ifdef RAW
  outColor = vec4(toSRGB(clamp(col * uExposure, 0.0, 1.0)), base.a * uOpacity);
#else
  outColor = vec4(finish(toSRGB(aces(col * uExposure))), base.a * uOpacity);
#endif
  return;
#else
  vec3 N = normalize(vNrm);
  if (!gl_FrontFacing) N = -N;
  vec3 V = normalize(uCamPos - vWPos);
  float rough = clamp(uRough, 0.08, 1.0);
  float ao = 1.0;
  vec3 extra = vec3(0.0);
#ifdef CHAR
  {
    float t = uChar.x, kind = uChar.y;
    float lum = dot(base.rgb, vec3(0.3, 0.59, 0.11));
    if (kind < 0.5) { // clothes: old, damp, colourless
      base.rgb = mix(base.rgb, vec3(lum) * vec3(0.86, 0.94, 0.95), 0.4) * (0.5 + 0.5 * smoothstep(0.02, 0.2, lum));
      base.rgb *= 0.72 + 0.5 * vnoise(vWPos * 9.0);
    } else if (kind < 2.5) {
      vec3 o = vOPos;
      float sock = 0.0, vein = 0.0, hollow = 0.0;
      if (kind < 1.5) {
        float front = smoothstep(-0.005, -0.04, o.z);
        vec2 e = vec2(abs(o.x) - 0.0365, o.y - 0.088);
        sock = exp(-dot(e * vec2(1.0, 1.25), e * vec2(1.0, 1.25)) / 0.00042) * front;
        vec2 c = vec2(abs(o.x) - 0.052, o.y - 0.022);
        hollow = exp(-dot(c * vec2(1.35, 0.72), c * vec2(1.35, 0.72)) / 0.00055);
        // a dark ring where the lips and the corners of the mouth pull apart
        vec2 m = vec2(o.x, o.y + 0.003);
        hollow += 0.8 * t * exp(-dot(m * vec2(0.8, 1.7), m * vec2(0.8, 1.7)) / 0.0006) * front;
      }
      float n1 = vnoise(o * 70.0 + 3.1), n2 = vnoise(o * 160.0 + 9.7);
      float ridge = 1.0 - smoothstep(0.0, 0.055, abs(n1 * 0.7 + n2 * 0.3 - 0.5));
      vein = ridge * smoothstep(0.35, 0.65, vnoise(o * 28.0 + 1.3));
      // wrinkles as relief, then the blood drains out of the skin
      float hgt = lum;
#ifdef MAP
      hgt = dot(texture(uMap, vUv, 1.6).rgb, vec3(0.3, 0.59, 0.11)); // a softer copy: no per-pixel speckle up close
#endif
      N = bump(N, hgt, 0.002 + 0.0032 * t);
      vec3 dead = vec3(lum) * mix(vec3(0.92, 0.95, 0.86), vec3(0.66, 0.7, 0.62), t);
      base.rgb = mix(base.rgb, dead, 0.42 + 0.4 * t);
      base.rgb *= mix(1.0, smoothstep(0.02, 0.42, lum) * 1.15, 0.45 + 0.4 * t);
      base.rgb *= mix(vec3(1.0), vec3(0.4, 0.34, 0.42), vein * (0.12 + 0.75 * t));
      base.rgb *= mix(vec3(1.0), vec3(0.09, 0.06, 0.07), clamp(sock * (0.55 + 0.42 * t), 0.0, 0.95));
      base.rgb *= 1.0 - clamp(hollow, 0.0, 1.0) * (0.35 + 0.3 * t);
      ao = 1.0 - 0.5 * sock;
      rough = mix(0.62, 0.36, t) + 0.25 * n2; // sweat
    } else { // eyes: wet, and faintly their own light once he has changed
      if (kind < 3.5) { // the white: yellowed, then bloodshot
        float r = 1.0 - smoothstep(0.0, 0.06, abs(vnoise(vOPos * vec3(260.0, 620.0, 420.0)) - 0.5));
        vec2 q = vec2(abs(vOPos.x) - 0.0365, vOPos.y - 0.089);
        float rr2 = length(q * vec2(1.0, 1.5)) / 0.0165;
        // shaded by the lids and dark toward the corners, so the eye sits in the skull
        float sh = (1.0 - 0.8 * smoothstep(0.35, 1.0, rr2)) * (1.0 - 0.75 * smoothstep(-0.001, 0.0085, q.y));
        base.rgb = mix(base.rgb * 0.62, vec3(0.2, 0.17, 0.125), t * 0.85) * mix(1.0, sh, 0.35 + 0.65 * t);
        base.rgb = mix(base.rgb, base.rgb * vec3(0.8, 0.22, 0.17), r * smoothstep(0.3, 0.9, rr2) * (0.1 + 0.6 * t));
        rough = 0.12;
      } else if (kind < 4.5) { // the iris clouds over
        base.rgb = mix(base.rgb * 0.6, vec3(0.34, 0.38, 0.33) * (0.4 + lum), t * 0.85);
        rough = 0.09; extra += base.rgb * t * 0.035;
      } else if (kind < 5.5) { // teeth, nails: stained, wet
        base.rgb *= 0.45 + 0.8 * vnoise(vOPos * 260.0);
        rough = 0.24;
      } else { // hair
        base.rgb *= 0.5 + 0.9 * vnoise(vOPos * 300.0); rough = 0.55;
      }
    }
    if (kind > 2.5 && kind < 4.5) extra += vec3(0.75, 0.8, 0.7) * uChar.w * pow(clamp(dot(N, V), 0.0, 1.0), 2.0); // eyes catching a far light
    if (kind > 2.5) ao = 1.0 - 0.15 * t;
    float rim = kind > 2.5 && kind < 5.5 ? 0.0 : pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 3.0);
    extra += vec3(0.55, 0.72, 0.8) * rim * uChar.z * (0.35 + 0.65 * clamp(N.y * 0.5 + 0.7, 0.0, 1.0));
  }
#endif
#ifdef DETAIL
  float wetAmt = 0.0;
  {
    // world-space projection onto the dominant axis: floors use xz, walls their own plane
    vec3 an = abs(N);
    float up = step(0.6, N.y);
    vec2 wuv = an.y > 0.6 ? vWPos.xz : (an.x > an.z ? vWPos.zy : vWPos.xy);
    vec4 d1 = texture(uDetail, wuv * uDetailP.x);
    vec4 d2 = texture(uDetail, wuv * (uDetailP.x * 0.21) + vec2(0.37, 0.11));
    float grain = d1.r * 0.6 + d1.g * 0.4;
    base.rgb *= mix(1.0, (0.7 + 0.6 * grain) * (0.66 + 0.68 * d2.g), uDetailP.y);
    // walls: leak streaks hanging from the ceiling
    float streak = (1.0 - up) * d2.b * smoothstep(0.9, 2.8, vWPos.y);
    base.rgb *= 1.0 - streak * 0.4 * uDetailP.y;
    // floors: damp, oily patches — darker and glossy, so the lamps glint in them
    float wet = up * smoothstep(0.46, 0.66, d2.a) * uDetailP.z;
    base.rgb *= 1.0 - wet * 0.45;
    rough = mix(rough, 0.16, wet);
    wetAmt = wet;
    N = bump(N, grain, 0.006 * uDetailP.y * (1.0 - wet * 0.85) * clamp(1.6 - 0.16 * length(uCamPos - vWPos), 0.0, 1.0));
    // shading where walls and pillars meet the floor and the ceiling
    float side = 1.0 - up;
    ao = 1.0 - side * uDetailP.w * (1.0 - smoothstep(0.0, 0.75, vWPos.y));
    ao *= 1.0 - side * 0.55 * uDetailP.w * smoothstep(2.35, 2.95, vWPos.y);
  }
#endif
  vec3 diffC = base.rgb * (1.0 - uMetal);
  vec3 F0 = mix(vec3(0.04), base.rgb, uMetal);
  float shin = clamp(2.0 / (rough * rough * rough * rough) - 2.0, 1.0, 512.0);
  bool glossy = rough < 0.8 || uMetal > 0.3;
  float specNorm = (shin + 8.0) / 25.13;
  vec3 hemi = mix(uGround, uSky, N.y * 0.5 + 0.5);
  vec3 col = diffC * hemi;
  vec3 R = reflect(-V, N);
  float NdV = clamp(dot(N, V), 0.0, 1.0);
  vec3 F = F0 + (1.0 - F0) * pow(1.0 - NdV, 5.0) * (1.0 - rough);
  col += F * mix(uGround, uSky, R.y * 0.5 + 0.5) * uEnvSpec * (1.0 - rough * 0.6);
#ifdef DETAIL
  // the ceiling tubes mirrored in the damp patches
  if (wetAmt > 0.02 && uStripP.w > 0.0 && R.y > 0.04 && vWPos.z > uStripP.y && vWPos.z < uStripP.z) {
    float tt = (uStripP.x - vWPos.y) / R.y;
    vec2 hit = vWPos.xz + R.xz * tt;
    float blur = 0.05 + 0.035 * tt, sum = 0.0;
    for (int i = 0; i < 6; i++) {
      vec2 q = max(abs(hit - uStrips[i].xy) - vec2(0.52, 0.06), 0.0);
      sum += uStrips[i].z * exp(-dot(q, q) / (blur * blur));
    }
    float fr = 0.04 + 0.96 * pow(1.0 - NdV, 5.0);
    col += vec3(0.86, 0.95, 0.97) * (sum * wetAmt * (0.16 + 1.4 * fr) * exp(-0.04 * tt));
  }
#endif
  for (int i = 0; i < ${MAX_POINTS}; i++) {
    if (i >= uNumPoints) break;
    vec3 Lv = uPointPos[i].xyz - vWPos;
    float d2 = dot(Lv, Lv);
    float rr = uPointPos[i].w * uPointPos[i].w;
    if (d2 >= rr) continue;
    float d = sqrt(d2);
    vec3 L = Lv / d;
    float NdL = dot(N, L);
    if (NdL <= 0.0) continue;
    float q = d2 / rr;
    float w = 1.0 - q * q;
    vec3 lc = uPointCol[i] * (w * w / (d2 + 1.0) * NdL);
    col += lc * diffC;
    if (glossy) {
      vec3 H = normalize(L + V);
      col += lc * F * (pow(max(dot(N, H), 0.0), shin) * specNorm);
    }
  }
  if (uSpotCol.r + uSpotCol.g + uSpotCol.b > 0.0) {
    vec3 Lv = uSpotPos.xyz - vWPos;
    float d = length(Lv);
    vec3 L = Lv / d;
    float cd = dot(-L, uSpotDir.xyz);
    float cone = smoothstep(uSpotDir.w, uSpotDir.w + 0.08, cd);
    // a phone light: a hot centre, a dim ring, soft spill
    float rr = clamp((1.0 - cd) / (1.0 - uSpotDir.w), 0.0, 1.0);
    cone *= 0.42 + 0.85 * exp(-rr * rr * 7.0) + 0.16 * exp(-(rr - 0.62) * (rr - 0.62) * 90.0);
    float att = falloff(d, uSpotPos.w) * cone;
#ifdef SHADOW
    if (vShadow.w > 0.0 && att > 0.002) {
      vec3 sc = vShadow.xyz / vShadow.w * 0.5 + 0.5;
      if (sc.x > 0.0 && sc.x < 1.0 && sc.y > 0.0 && sc.y < 1.0 && sc.z < 1.0) {
        float bias = 0.0006, e = 1.1 / 1024.0;
        float s = texture(uShadowMap, vec3(sc.xy + vec2(-e, -e * 0.4), sc.z - bias)) + texture(uShadowMap, vec3(sc.xy + vec2(e * 0.4, -e), sc.z - bias))
                + texture(uShadowMap, vec3(sc.xy + vec2(e, e * 0.4), sc.z - bias)) + texture(uShadowMap, vec3(sc.xy + vec2(-e * 0.4, e), sc.z - bias));
        att *= s * 0.25;
      }
    }
#endif
    float NdL = max(dot(N, L), 0.0);
    vec3 H = normalize(L + V);
    float sp = pow(max(dot(N, H), 0.0), shin) * specNorm;
    col += uSpotCol * att * NdL * (diffC + F * sp);
  }
  col *= ao;
  col += uEmissive + extra;
#ifdef FOG
  float fd = length(vWPos - uCamPos);
  col = mix(col, uFogColor, 1.0 - exp(-uFogDensity * uFogDensity * fd * fd));
#endif
  outColor = vec4(finish(toSRGB(aces(col * uExposure))), base.a * uOpacity);
#endif
}`;

const VS_DEPTH = `#version 300 es
layout(location=0) in vec3 aPos;
uniform mat4 uMVP;
void main() { gl_Position = uMVP * vec4(aPos, 1.0); }`;
const FS_DEPTH = `#version 300 es
precision mediump float;
void main() {}`;

interface Program {
  prog: WebGLProgram;
  u: Record<string, WebGLUniformLocation | null>;
}

interface DrawItem { node: Node; geometry: Geometry; material: Material; depth: number; weights: number[] | null; program: string }

export class Renderer {
  canvas: HTMLCanvasElement;
  gl: WebGL2RenderingContext;
  programs = new Map<string, Program>();
  pixelRatio = 1;
  maxPixelRatio = 1.5;
  /** upper bound on drawn pixels (megapixels); high-DPI 5K/4K screens would otherwise render ~8 MP */
  pixelBudget = 2.0;
  /** 0.5–1, lowered automatically when frames are slow */
  dynamicScale = 1;
  private pp = new Float32Array(MAX_POINTS * 4);
  private pc = new Float32Array(MAX_POINTS * 3);
  private sky3 = new Float32Array(3);
  private ground3 = new Float32Array(3);
  private opaque: DrawItem[] = [];
  private transparent: DrawItem[] = [];
  private pts: PointLight[] = [];
  width = 1;
  height = 1;
  drawCalls = 0;
  triangles = 0;
  private aniso: EXT_texture_filter_anisotropic | null;
  private nmat = new Float32Array(9);
  private planes = new Float32Array(24);
  private lost = false;
  /** v3: shared concrete detail texture (data, not colour) used by materials with `detail` */
  detailTex: Texture | null = null;
  /** v3: film grain and dither amplitudes (display units), glossy damp floor patches on/off */
  grain = 0.03;
  dither = 1 / 255;
  wetOn = true;
  private anisoLevel = 4;
  private frameNo = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl2', { antialias: true, alpha: false, powerPreference: 'high-performance', preserveDrawingBuffer: false });
    if (!gl) throw new Error('WebGL2 is not available');
    this.gl = gl;
    this.aniso = gl.getExtension('EXT_texture_filter_anisotropic');
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.lost = true; });
    canvas.addEventListener('webglcontextrestored', () => { this.lost = false; this.programs.clear(); this.shadowProg = null; });
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.CULL_FACE);
  }

  /** Per-quality extras (resolution itself is set by maxPixelRatio / pixelBudget / dynamicScale). */
  setQuality(q: 'low' | 'mid' | 'high') {
    this.grain = q === 'low' ? 0.018 : 0.03;
    this.wetOn = q !== 'low';
    this.shadowsOn = q !== 'low';
    const a = q === 'low' ? 2 : q === 'mid' ? 4 : 8;
    this.anisoLevel = a; // textures already on the GPU pick it up the next time they are bound
  }

  resize(cssW: number, cssH: number) {
    let pr = Math.min(window.devicePixelRatio || 1, this.maxPixelRatio);
    const mp = (cssW * cssH * pr * pr) / 1e6;
    if (mp > this.pixelBudget) pr *= Math.sqrt(this.pixelBudget / mp);
    pr = Math.max(0.45, pr * this.dynamicScale);
    const w = Math.max(1, Math.round(cssW * pr)), h = Math.max(1, Math.round(cssH * pr));
    if (w !== this.canvas.width || h !== this.canvas.height) { this.canvas.width = w; this.canvas.height = h; }
    this.pixelRatio = pr; this.width = w; this.height = h;
  }

  private program(key: string): Program {
    let p = this.programs.get(key);
    if (p) return p;
    const gl = this.gl;
    const defs = key.split('|').filter(Boolean).map((d) => `#define ${d}\n`).join('');
    const compile = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src.replace('#version 300 es\n', '#version 300 es\n' + defs));
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error('shader: ' + gl.getShaderInfoLog(s));
      return s;
    };
    const prog = gl.createProgram()!;
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, VS));
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error('link: ' + gl.getProgramInfoLog(prog));
    const names = ['uModel', 'uViewProj', 'uNormalMat', 'uMorph', 'uColor', 'uMap', 'uMetal', 'uRough', 'uEmissive', 'uCamPos',
      'uSky', 'uGround', 'uEnvSpec', 'uNumPoints', 'uPointPos', 'uPointCol', 'uSpotPos', 'uSpotDir', 'uSpotCol', 'uFogColor',
      'uFogDensity', 'uExposure', 'uOpacity', 'uFx', 'uDetail', 'uDetailP', 'uStrips', 'uStripP', 'uChar', 'uShadowVP', 'uShadowMap'];
    const u: Record<string, WebGLUniformLocation | null> = {};
    for (const n of names) u[n] = gl.getUniformLocation(prog, n);
    p = { prog, u };
    this.programs.set(key, p);
    return p;
  }

  /** Compile all shader variants up front to avoid hitches mid-game. */
  warmup() {
    for (const k of ['FOG|', 'FOG|MAP|', 'FOG|DETAIL|', 'FOG|MORPH|', 'FOG|MAP|MORPH|', 'UNLIT|FOG|', 'UNLIT|FOG|MAP|', 'UNLIT|MAP|', 'UNLIT|MAP|RAW', 'UNLIT|RAW', 'UNLIT|FOG|MAP|RAW', 'UNLIT|FOG|RAW', 'UNLIT|']) this.program(k);
    if (this.shadowsOn) for (const k of ['FOG|SHADOW|', 'FOG|MAP|SHADOW|', 'FOG|DETAIL|SHADOW|']) this.program(k);
  }

  private upload(g: Geometry) {
    const gl = this.gl;
    const vao = gl.createVertexArray()!;
    gl.bindVertexArray(vao);
    const attr = (loc: number, data: Float32Array, size: number) => {
      const b = gl.createBuffer()!;
      gl.bindBuffer(gl.ARRAY_BUFFER, b);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
      g.buffers.push(b);
    };
    attr(0, g.positions, 3);
    attr(1, g.normals, 3);
    if (g.uvs) attr(2, g.uvs, 2); else { gl.disableVertexAttribArray(2); gl.vertexAttrib2f(2, 0, 0); }
    if (g.targets.length) {
      const zero = new Float32Array(g.positions.length);
      attr(3, g.targets[0].pos, 3);
      attr(4, g.targets[1]?.pos || zero, 3);
      attr(5, g.targets[0].nrm || zero, 3);
      attr(6, g.targets[1]?.nrm || zero, 3);
    }
    const ib = gl.createBuffer()!;
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, g.indices, gl.STATIC_DRAW);
    g.buffers.push(ib);
    gl.bindVertexArray(null);
    g.vao = vao;
  }

  disposeGeometry(g: Geometry) {
    const gl = this.gl;
    if (g.vao) gl.deleteVertexArray(g.vao);
    for (const b of g.buffers) gl.deleteBuffer(b);
    g.vao = null; g.buffers = [];
  }

  private bindTexture(t: Texture) {
    const gl = this.gl;
    if (!t.gl) t.gl = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t.gl);
    if (t.glVersion !== t.version && t.source) {
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
      gl.texImage2D(gl.TEXTURE_2D, 0, t.srgb ? gl.SRGB8_ALPHA8 : gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, t.source);
      const wrap = t.clamp ? gl.CLAMP_TO_EDGE : gl.REPEAT;
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      if (t.mipmaps) {
        gl.generateMipmap(gl.TEXTURE_2D);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        if (this.aniso) gl.texParameterf(gl.TEXTURE_2D, this.aniso.TEXTURE_MAX_ANISOTROPY_EXT, this.anisoLevel);
      } else {
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      }
      t.glVersion = t.version;
      (t as any).__aniso = this.anisoLevel;
    } else if (t.mipmaps && this.aniso && (t as any).__aniso !== this.anisoLevel) {
      gl.texParameterf(gl.TEXTURE_2D, this.aniso.TEXTURE_MAX_ANISOTROPY_EXT, this.anisoLevel);
      (t as any).__aniso = this.anisoLevel;
    }
  }

  private extractPlanes(m: M4) {
    // no per-frame arrays: garbage collection pauses are a common source of hitches on phones
    const p = this.planes;
    for (let i = 0; i < 6; i++) {
      const c = i >> 1, sg = i & 1 ? -1 : 1;
      const a = m[3] + sg * m[c], b = m[7] + sg * m[4 + c], cc = m[11] + sg * m[8 + c], d = m[15] + sg * m[12 + c];
      const l = Math.hypot(a, b, cc) || 1;
      p[i * 4] = a / l; p[i * 4 + 1] = b / l; p[i * 4 + 2] = cc / l; p[i * 4 + 3] = d / l;
    }
  }
  /** program key per feature bits, built once (no string building per draw per frame) */
  private keyTable: string[] = [];
  private keyFor(bits: number): string {
    let k = this.keyTable[bits];
    if (k === undefined) {
      k = (bits & 1 ? 'UNLIT|' : '') + (bits & 2 ? 'FOG|' : '') + (bits & 4 ? 'MAP|' : '') + (bits & 8 ? 'DETAIL|' : '') + (bits & 16 ? 'MORPH|' : '') + (bits & 64 ? 'CHAR|' : '') + (bits & 128 ? 'SHADOW|' : '') + (bits & 32 ? 'RAW' : '');
      this.keyTable[bits] = k;
    }
    return k;
  }
  private pool: DrawItem[] = [];
  private poolN = 0;

  private visible(g: Geometry, world: M4): boolean {
    const c = g.center;
    const x = world[0] * c[0] + world[4] * c[1] + world[8] * c[2] + world[12];
    const y = world[1] * c[0] + world[5] * c[1] + world[9] * c[2] + world[13];
    const z = world[2] * c[0] + world[6] * c[1] + world[10] * c[2] + world[14];
    const r = g.radius * m4MaxScale(world);
    const p = this.planes;
    for (let i = 0; i < 6; i++) if (p[i * 4] * x + p[i * 4 + 1] * y + p[i * 4 + 2] * z + p[i * 4 + 3] < -r) return false;
    return true;
  }

  private cp: number[] = [0, 0, 0];
  private collect(n: Node) {
    if (!n.visible) return;
    if (n.mesh) {
      const cp = this.cp;
      for (const prim of n.mesh.primitives) {
        const g = prim.geometry;
        const mat = n.materialOverride || prim.material;
        if (!this.visible(g, n.world)) continue;
        const w = n.world;
        const dx = w[12] - cp[0], dy = w[13] - cp[1], dz = w[14] - cp[2];
        const morph = g.targets.length > 0;
        const bits = (mat.unlit ? 1 : 0) | (mat.fog ? 2 : 0) | (mat.map ? 4 : 0) | (mat.detail && !mat.unlit && this.detailTex ? 8 : 0) | (morph && !mat.unlit ? 16 : 0) | (mat.unlit && !mat.toneMapped ? 32 : 0) | (mat.char && !mat.unlit ? 64 : 0) | (this.shadowNow && !mat.unlit ? 128 : 0);
        let item = this.pool[this.poolN];
        if (!item) { item = { node: n, geometry: g, material: mat, depth: 0, weights: null, program: '' }; this.pool.push(item); }
        this.poolN++;
        item.node = n; item.geometry = g; item.material = mat; item.depth = dx * dx + dy * dy + dz * dz;
        item.weights = morph ? n.morphWeights : null; item.program = this.keyFor(bits);
        (mat.transparent || mat.additive ? this.transparent : this.opaque).push(item);
      }
    }
    for (const c of n.children) this.collect(c);
  }

  render(scene: Scene, camera: Camera) {
    if (this.lost) return;
    const gl = this.gl;
    camera.aspect = this.width / this.height;
    camera.update();
    scene.root.updateWorld(null);
    this.shadowNow = this.shadowsOn && scene.spot.enabled && scene.spot.intensity > 0;
    if (this.shadowNow) this.renderShadow(scene);
    this.extractPlanes(camera.viewProj);

    const opaque = this.opaque, transparent = this.transparent;
    opaque.length = 0; transparent.length = 0;
    this.poolN = 0;
    this.cp = camera.position;
    this.collect(scene.root);
    opaque.sort((a, b) => (a.material.renderOrder - b.material.renderOrder) || (a.program < b.program ? -1 : a.program > b.program ? 1 : a.depth - b.depth));
    transparent.sort((a, b) => (a.material.renderOrder - b.material.renderOrder) || (b.depth - a.depth));

    gl.viewport(0, 0, this.width, this.height);
    gl.clearColor(scene.clearColor[0], scene.clearColor[1], scene.clearColor[2], 1);
    gl.depthMask(true);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    // light uniforms
    const pts = this.pts; pts.length = 0;
    for (const p of scene.points) if (p.enabled && p.intensity > 0.01) pts.push(p);
    // keep the lights that matter most for this view when over budget
    const cp = this.cp;
    if (pts.length > MAX_POINTS) pts.sort((a, b) => dist2(a.position, cp) / (a.intensity * a.range) - dist2(b.position, cp) / (b.intensity * b.range));
    const np = Math.min(pts.length, MAX_POINTS);
    const pp = this.pp, pc = this.pc;
    for (let i = 0; i < np; i++) {
      const L = pts[i];
      pp[i * 4] = L.position[0]; pp[i * 4 + 1] = L.position[1]; pp[i * 4 + 2] = L.position[2]; pp[i * 4 + 3] = L.range;
      pc[i * 3] = L.color[0] * L.intensity; pc[i * 3 + 1] = L.color[1] * L.intensity; pc[i * 3 + 2] = L.color[2] * L.intensity;
    }
    for (let k = 0; k < 3; k++) { this.sky3[k] = scene.sky[k] * scene.ambient; this.ground3[k] = scene.ground[k] * scene.ambient; }
    const s = scene.spot;
    const spotOn = s.enabled && s.intensity > 0;

    this.drawCalls = 0; this.triangles = 0; this.frameNo++;
    let current: Program | null = null;
    let lastMat: Material | null = null;
    const setFrame = (p: Program) => {
      gl.useProgram(p.prog);
      gl.uniformMatrix4fv(p.u.uViewProj, false, camera.viewProj);
      gl.uniform3fv(p.u.uCamPos, camera.position);
      gl.uniform3fv(p.u.uSky, this.sky3);
      gl.uniform3fv(p.u.uGround, this.ground3);
      gl.uniform1f(p.u.uEnvSpec, scene.envSpec);
      gl.uniform1i(p.u.uNumPoints, np);
      gl.uniform4fv(p.u.uPointPos, pp);
      gl.uniform3fv(p.u.uPointCol, pc);
      gl.uniform4f(p.u.uSpotPos, s.position[0], s.position[1], s.position[2], s.range);
      gl.uniform4f(p.u.uSpotDir, s.direction[0], s.direction[1], s.direction[2], Math.cos(s.angle));
      gl.uniform3f(p.u.uSpotCol, spotOn ? s.color[0] * s.intensity : 0, spotOn ? s.color[1] * s.intensity : 0, spotOn ? s.color[2] * s.intensity : 0);
      gl.uniform3fv(p.u.uFogColor, scene.fogColor);
      gl.uniform1f(p.u.uFogDensity, scene.fogDensity);
      gl.uniform1f(p.u.uExposure, scene.exposure);
      gl.uniform1i(p.u.uMap, 0);
      gl.uniform4f(p.u.uFx, this.grain, this.frameNo % 997 * 7.31, this.dither, 0);
      if (p.u.uDetail) {
        gl.uniform1i(p.u.uDetail, 1);
        const st = scene.strips, a = this.strip24;
        for (let i = 0; i < 6; i++) { const q = st[i]; a[i * 4] = q ? q.x : 0; a[i * 4 + 1] = q ? q.z : 0; a[i * 4 + 2] = q ? q.k : 0; }
        gl.uniform4fv(p.u.uStrips, a);
        gl.uniform4f(p.u.uStripP, scene.stripY, scene.stripZ[0], scene.stripZ[1], this.wetOn ? st.length : 0);
      }
      if (p.u.uShadowMap) { gl.uniform1i(p.u.uShadowMap, 2); gl.uniformMatrix4fv(p.u.uShadowVP, false, this.shadowCam.viewProj); }
    };
    const draw = (it: DrawItem) => {
      const p = this.program(it.program);
      if (p !== current) {
        current = p; lastMat = null;
        setFrame(p);
      }
      const m = it.material;
      if (m !== lastMat) {
        gl.uniform4fv(p.u.uColor, m.color);
        gl.uniform1f(p.u.uMetal, m.metallic);
        gl.uniform1f(p.u.uRough, m.roughness);
        gl.uniform3f(p.u.uEmissive, m.emissive[0] * m.emissiveIntensity, m.emissive[1] * m.emissiveIntensity, m.emissive[2] * m.emissiveIntensity);
        gl.uniform1f(p.u.uOpacity, 1);
        if (m.map) { gl.activeTexture(gl.TEXTURE0); this.bindTexture(m.map); }
        if (m.detail && p.u.uDetailP && this.detailTex) {
          const d = m.detail;
          gl.uniform4f(p.u.uDetailP, 1 / d.tile, d.strength, this.wetOn ? d.wet : 0, d.ao);
          gl.activeTexture(gl.TEXTURE1); this.bindTexture(this.detailTex); gl.activeTexture(gl.TEXTURE0);
        }
        if (m.char && p.u.uChar) gl.uniform4f(p.u.uChar, m.char.t, m.charKind, m.char.rim, m.char.glint);
        if (m.doubleSided) gl.disable(gl.CULL_FACE); else gl.enable(gl.CULL_FACE);
        if (m.additive) { gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE); }
        else if (m.transparent) { gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA); }
        else gl.disable(gl.BLEND);
        gl.depthMask(m.depthWrite && !m.additive);
        if (m.depthTest) gl.enable(gl.DEPTH_TEST); else gl.disable(gl.DEPTH_TEST);
        lastMat = m;
      }
      gl.uniformMatrix4fv(p.u.uModel, false, it.node.world);
      gl.uniformMatrix3fv(p.u.uNormalMat, false, m4NormalMatrix(this.nmat, it.node.world));
      if (it.geometry.targets.length) {
        const w = it.weights || [0, 0];
        gl.uniform2f(p.u.uMorph, w[0] || 0, w[1] || 0);
      }
      if (!it.geometry.vao) this.upload(it.geometry);
      gl.bindVertexArray(it.geometry.vao);
      gl.drawElements(gl.TRIANGLES, it.geometry.indices.length, gl.UNSIGNED_INT, 0);
      this.drawCalls++; this.triangles += it.geometry.indices.length / 3;
    };
    for (const it of opaque) draw(it);
    for (const it of transparent) draw(it);
    gl.bindVertexArray(null);
    gl.disable(gl.BLEND);
    gl.depthMask(true);
    gl.enable(gl.DEPTH_TEST);
  }

  // ---------------------------------------------------------------- v4: shadows of the phone light
  /** on for 'mid' and 'high'; the governor turns them off when the device is struggling */
  shadowsOn = true;
  private shadowNow = false;
  private shadowFbo: WebGLFramebuffer | null = null;
  private shadowTex: WebGLTexture | null = null;
  private shadowProg: WebGLProgram | null = null;
  private shadowU: WebGLUniformLocation | null = null;
  private shadowCam = new Camera();
  private shadowMvp = m4();
  private strip24 = new Float32Array(24);
  private renderShadow(scene: Scene) {
    const gl = this.gl, S = 1024;
    if (!this.shadowProg) {
      const mk = (type: number, src: string) => { const s = gl.createShader(type)!; gl.shaderSource(s, src); gl.compileShader(s); return s; };
      const pr = gl.createProgram()!;
      gl.attachShader(pr, mk(gl.VERTEX_SHADER, VS_DEPTH)); gl.attachShader(pr, mk(gl.FRAGMENT_SHADER, FS_DEPTH)); gl.linkProgram(pr);
      this.shadowProg = pr; this.shadowU = gl.getUniformLocation(pr, 'uMVP');
      this.shadowTex = gl.createTexture(); gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, this.shadowTex);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, S, S);
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
        [gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE], [gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL]] as const) gl.texParameteri(gl.TEXTURE_2D, k, v);
      this.shadowFbo = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowFbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, this.shadowTex, 0);
      gl.drawBuffers([gl.NONE]); gl.readBuffer(gl.NONE);
    }
    const s = scene.spot, c = this.shadowCam;
    c.position = s.position; c.quaternion = quatLookDir(s.direction);
    c.near = 0.12; c.far = s.range + 0.5; c.updateSquare(s.angle * 2 + 0.24);
    // the map must not be bound for reading while it is drawn
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowFbo);
    gl.viewport(0, 0, S, S); gl.depthMask(true); gl.enable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.useProgram(this.shadowProg);
    this.extractPlanes(c.viewProj);
    const walk = (n: Node) => {
      if (!n.visible) return;
      if (n.mesh) for (const p of n.mesh.primitives) {
        const mat = n.materialOverride || p.material;
        if (mat.unlit && mat.name !== 'silhouette' || mat.transparent || mat.additive || mat.noShadow || !this.visible(p.geometry, n.world)) continue;
        if (!p.geometry.vao) this.upload(p.geometry);
        gl.uniformMatrix4fv(this.shadowU, false, m4Mul(this.shadowMvp, c.viewProj, n.world));
        gl.bindVertexArray(p.geometry.vao);
        gl.drawElements(gl.TRIANGLES, p.geometry.indices.length, gl.UNSIGNED_INT, 0);
      }
      for (const k of n.children) walk(k);
    };
    walk(scene.root);
    gl.bindVertexArray(null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, this.shadowTex); gl.activeTexture(gl.TEXTURE0);
  }

  /** Upload geometry/textures for a subtree ahead of first draw (avoids stalls on reveal). */
  prepare(root: Node) {
    root.traverse((n) => {
      if (!n.mesh) return;
      for (const p of n.mesh.primitives) {
        if (!p.geometry.vao) this.upload(p.geometry);
        if (p.material.map) { this.gl.activeTexture(this.gl.TEXTURE0); this.bindTexture(p.material.map); }
      }
    });
  }
}

function dist2(a: number[], b: number[]) {
  const dx = a[0] - b[0], dy = a[1] - b[1], dz = a[2] - b[2];
  return dx * dx + dy * dy + dz * dz;
}

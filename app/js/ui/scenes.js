// Ambient scenes: northern lights, a nebula, silk, a lava lamp, a wave
// machine, a pool and fireflies. All but fireflies are one fragment shader over the whole screen, drawn at half
// resolution (the TV's GPU manages about 16 fps at 1080p, 45+ at 540p) and
// stretched, which suits their soft shapes. Fireflies are points, like the
// starfield, so they draw at full resolution.
import { glCanvas } from './glsaver.js';
import { DEV } from '../config.js';
import { makeSky } from './nightsky.js';
import { makeFloaters, DUCK_SIZE } from './floaters.js';

const QUAD_VS = 'attribute vec2 aPos; void main() { gl_Position = vec4(aPos, 0.0, 1.0); }';

// Value noise and its fractal sum. highp: the hash falls apart at mediump on Mali.
// The noise's grid corners use their own hash (lattice): neighbouring cells
// must get the very same value for a corner they share, and a hash that
// scatters tiny differences (as hash does) gives seams where a GPU computes
// (i + 1) * k as i * k + k (the Mali-G51 of a 2025 Tizen 10 TV: the nebula
// came out in squares). Whole numbers below 2^24 are exact in a float, so
// any order of the sums gives the same answer.
export const NOISE = 'precision highp float; uniform float uTime; uniform vec2 uRes;'
  + 'float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }'
  + 'float perm(float x) { return mod((x * 34.0 + 1.0) * x, 289.0); }'
  + 'float lattice(vec2 i) { i = mod(i, 289.0); return fract(perm(perm(i.x) + i.y) * 0.0346021); }' // * 10/289: spreads the 289 values over 0..1
  + 'float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);'
  + '  return mix(mix(lattice(i), lattice(i + vec2(1.0, 0.0)), f.x), mix(lattice(i + vec2(0.0, 1.0)), lattice(i + vec2(1.0, 1.0)), f.x), f.y); }'
  + 'float fbm(vec2 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 4; i++) { s += a * noise(p); p = p * 2.03 + 17.0; a *= 0.5; } return s; }'
  // A sparse field of twinkling stars; cell is their spacing in pixels.
  + 'float stars(vec2 px, float cell) { vec2 g = floor(px / cell); float r = hash(g);'
  + '  vec2 c = (g + 0.2 + 0.6 * vec2(hash(g + 3.1), hash(g + 7.7))) * cell;'
  + '  float tw = 0.6 + 0.4 * sin(uTime * (0.5 + r * 2.0) + r * 60.0);'
  + '  return step(0.93, r) * tw * smoothstep(1.6, 0.0, length(px - c)); }';

// Northern lights over mountains and a lake. Each curtain is a ribbon whose
// footprint folds: the ribbon's own coordinate w wanders back and forth
// across x, and where it bunches up (dw/dx small, or folding over) the
// curtain is seen edge on and shines brighter. Fine rays run along it. Green
// from a sharp lower edge, fading up into faint red; now and then a surge
// (storm) brightens everything, quickens the rays and gives a pink lower
// fringe. The lake mirrors the sky with a ripple that grows nearer the viewer.
// A curtain is the same all the way up a column of the screen, but for how
// high it is, so each frame starts with AURORA_COLUMNS: for each curtain
// (a row) and column, its lower edge, rays, fold and how much of it shows,
// into a 960×3 texture; the screen (AURORA) then reads it, three lookups a
// pixel instead of the noise.
const AURORA_COMMON = NOISE
  // Noise along a line: half the work of noise(), and all a curtain needs.
  + 'float noise1(float x) { float i = mod(floor(x), 289.0), f = fract(x); f = f * f * (3.0 - 2.0 * f);'
  + '  return mix(fract(perm(i) * 0.0346021), fract(perm(mod(i + 1.0, 289.0)) * 0.0346021), f); }'
  // 0 most of the time; a surge of up to about 0.9 that comes on in seconds
  // and dies down over half a minute, in seven of ten 75 s spells.
  + 'float storm(float t) { float n = floor(t / 75.0), f = fract(t / 75.0);'
  + '  float s = (f - 0.05 - 0.3 * hash(vec2(n, 9.0))) * 75.0;'
  + '  float pulse = s > 0.0 ? (1.0 - exp(-s / 4.0)) * exp(-s / 22.0) : 0.0;'
  + '  return step(0.3, hash(vec2(n, 4.0))) * pulse * 1.5 * smoothstep(1.0, 0.9, f); }';
const AURORA_COLUMNS = AURORA_COMMON + 'void main() {'
  + '  float x = gl_FragCoord.x / uRes.x * 1.7778, k = floor(gl_FragCoord.y), t = uTime, st = storm(t);'
  + '  float ph = t * (0.025 + 0.01 * k) + k * 2.3, f = 3.5 + k;'
  + '  float a = 0.1 + 0.16 * (0.5 + 0.5 * sin(t * 0.047 + k * 2.0) * sin(t * 0.029 + k * 5.0));'
  + '  float w = x + a * sin(f * x + ph) + 0.03 * sin(2.7 * f * x - 1.6 * ph);'
  + '  float dw = 1.0 + a * f * cos(f * x + ph) + 0.081 * f * cos(2.7 * f * x - 1.6 * ph);'
  + '  float edge = 0.40 + 0.09 * k + 0.16 * (0.67 * noise1(w * 1.2 + k * 37.0 + t * 0.02) + 0.33 * noise1(w * 2.5 + k * 91.0 - t * 0.03) - 0.5);'
  + '  float r = 0.4 * noise1(w * 38.0 - t * (0.3 + 0.5 * st) + k * 70.0) + 0.25 * noise1(w * 61.0 + t * 0.4 + k * 13.0) + 0.35 * noise1(w * 105.0 + t * 0.7 + k * 29.0);'
  + '  float patch = smoothstep(0.32, 0.72, noise1(w * 1.1 + k * 40.0 + t * 0.035));'
  // Stored in 0..1: the edge from 0.25, to a pixel; the fold up to 2.2.
  + '  gl_FragColor = vec4((edge - 0.25) * 2.0, r * r, min(1.3 / (abs(dw) + 0.3), 2.2) / 2.2, patch);'
  + '}';
const AURORA = AURORA_COMMON + 'uniform sampler2D uCols;'
  + 'float ridgeAt(float x) { return 0.295 + 0.06 * noise1(x * 1.4 + 2.0) + 0.025 * noise1(x * 4.5 + 50.0) + 0.006 * noise1(x * 20.0 + 80.0); }'
  // Spruces along the shore; y is the height above the water.
  + 'float spruce(float x, float y) { float c = x * 34.0; float i = floor(c), d = abs(fract(c) - 0.5);'
  + '  float h = (0.012 + 0.032 * hash(vec2(i, 2.0))) * step(0.35, hash(vec2(i, 5.0)));'
  + '  return smoothstep(0.0015, -0.0015, y - h * (1.0 - d / 0.42)); }'
  + 'void main() {'
  + '  vec2 u = gl_FragCoord.xy / uRes; float t = uTime; const float shore = 0.27;'
  + '  vec2 p = u, px = gl_FragCoord.xy; bool lake = u.y < shore;'
  + '  if (lake) { float dy = shore - u.y;'
  + '    p.y = shore + dy; px.y = 2.0 * shore * uRes.y - px.y;'
  + '    p.x += (0.0008 + 0.005 * dy) * (sin(18.0 * log(dy + 0.03) + t * 1.2) + 0.5 * sin(31.0 * log(dy + 0.03) - t * 0.9 + p.x * 9.0)); }'
  + '  float x = p.x * 1.7778, st = storm(t);'
  + '  vec3 col = mix(vec3(0.0, 0.012, 0.035), vec3(0.008, 0.025, 0.06), p.y);'
  + '  float ridge = ridgeAt(x);'
  + '  float hill = smoothstep(ridge + 0.002, ridge - 0.002, p.y);'
  + '  vec3 light = vec3(0.0);'
  + '  if (hill < 1.0) {' // behind the mountains: no sky to draw
  + '    col += vec3(0.8, 0.85, 1.0) * stars(px, 14.0) * 0.7;'
  + '    for (int i = 0; i < 3; i++) {'
  + '      float k = float(i), near = 1.0 - 0.28 * k;' // the back ones are farther: higher, smaller, dimmer
  + '      vec4 c = texture2D(uCols, vec2(p.x, (k + 0.5) / 3.0));'
  + '      float d = p.y - (0.25 + c.r * 0.5);'
  + '      if (d < -0.03) continue;' // below its lower edge: nothing
  + '      float r = c.g * 1.5;'
  + '      float h = (0.04 + 0.08 * r) * (0.8 + 0.5 * st) * near;'
  + '      float green = smoothstep(-0.008, 0.006, d) * (exp(-max(d, 0.0) / h) + 0.9 * exp(-max(d, 0.0) / 0.014));'
  + '      float red = smoothstep(0.02, 0.18, d) * exp(-max(d, 0.0) / (0.2 * near)) * (0.2 + 0.6 * st);'
  + '      float pink = exp(-abs(d + 0.006) / 0.01) * st;'
  + '      float glow = (0.15 + r) * c.b * 2.2 * c.a * near * (0.45 + 0.6 * st);'
  + '      light += (vec3(0.12, 1.0, 0.42) * green + vec3(0.7, 0.1, 0.28) * red + vec3(0.9, 0.2, 0.55) * pink * 0.6) * glow;'
  + '    }'
  + '  }'
  + '  light += vec3(0.02, 0.07, 0.045) * exp(-max(p.y - 0.3, 0.0) * 5.0) * (0.4 + st);' // a low glow along the horizon
  + '  col = 1.0 - exp(-(col + light) * 1.4);'
  // Mountains, faintly lit by the glow, then the spruces and the shore.
  + '  col = mix(col, vec3(0.028, 0.042, 0.062) + light * 0.12, hill);'
  + '  if (p.y < shore + 0.05) col = mix(col, vec3(0.004, 0.008, 0.012), max(spruce(x, p.y - shore), smoothstep(0.008, 0.005, p.y - shore)));'
  + '  if (lake) col = col * vec3(0.62, 0.7, 0.78) + vec3(0.003, 0.008, 0.013);'
  + '  col += (hash(gl_FragCoord.xy) - 0.5) / 255.0;' // no banding in the dark gradient
  + '  gl_FragColor = vec4(col, 1.0);'
  + '}';

// Clouds of gas: noise warped by more noise, coloured by how the two differ,
// drifting slowly, with stars showing through the thin parts.
const NEBULA = NOISE + 'void main() {'
  + '  vec2 p = gl_FragCoord.xy / uRes.y; float t = uTime * 0.012;'
  + '  float q = fbm(p * 1.6 + vec2(t, -t * 0.6));'
  + '  float w = fbm(p * 2.2 + q * 2.4 + vec2(-t * 0.7, t));'
  + '  float gas = smoothstep(0.24, 0.78, w);'
  + '  vec3 col = mix(vec3(0.05, 0.08, 0.32), vec3(0.62, 0.14, 0.50), smoothstep(0.35, 0.75, q));'
  + '  col = mix(col, vec3(1.0, 0.62, 0.36), smoothstep(0.62, 0.95, w) * 0.7);'
  + '  col *= gas * 1.25;'
  + '  col += vec3(0.01, 0.012, 0.03);'
  + '  float s = stars(gl_FragCoord.xy, 11.0) + 0.7 * stars(gl_FragCoord.xy + 37.0, 23.0);'
  + '  col += vec3(0.9, 0.92, 1.0) * s * (1.0 - gas * 0.75);'
  + '  gl_FragColor = vec4(col, 1.0);'
  + '}';

// Silk: a sheet of satin folding slowly in the dark. The folds are a few
// crossing waves, bent by slow sines (no noise grid, so no seams on any GPU); their
// slope, from two nearby samples, lights them like cloth: a soft sheen where
// a fold faces the light, a bright edge where it turns, dark in the valleys,
// and a slow drift of colour along them.
const SILK = 'precision highp float; uniform float uTime; uniform vec2 uRes;'
  + 'float folds(vec2 p, float t) {'
  + '  vec2 q = p + 0.7 * vec2(sin(0.9 * p.y + t), sin(0.7 * p.x - 0.8 * t));'
  + '  q += 0.3 * vec2(sin(1.9 * q.y - 0.6 * t + 1.0), sin(1.6 * q.x + 0.5 * t + 2.0));'
  + '  return 0.6 * sin(2.2 * q.x + 0.8 * q.y) + 0.4 * sin(1.4 * q.y - 1.1 * q.x + 0.6 * t) + 0.15 * sin(4.0 * q.x + 3.0 * q.y - t); }'
  + 'void main() {'
  + '  vec2 p = 4.4 * (gl_FragCoord.xy - 0.5 * uRes) / uRes.y; float t = uTime * 0.11;'
  + '  float h = folds(p, t); float e = 0.012;'
  + '  vec2 g = vec2(folds(p + vec2(e, 0.0), t) - h, folds(p + vec2(0.0, e), t) - h) / e;'
  + '  vec3 n = normalize(vec3(-0.6 * g, 1.0));'
  + '  vec3 l = normalize(vec3(-0.45, 0.55, 0.7));'
  + '  float diff = 0.5 + 0.5 * dot(n, l);'
  + '  float sheen = pow(max(dot(reflect(-l, n), vec3(0.0, 0.0, 1.0)), 0.0), 14.0);'
  + '  float rim = pow(1.0 - n.z, 2.0);'
  + '  float hue = 0.5 * h + 0.25 * p.x + uTime * 0.012;'
  + '  vec3 deep = mix(vec3(0.02, 0.10, 0.16), vec3(0.20, 0.04, 0.24), 0.5 + 0.5 * sin(hue * 2.4));'
  + '  vec3 lit = mix(vec3(0.10, 0.55, 0.62), vec3(0.78, 0.36, 0.62), 0.5 + 0.5 * sin(hue * 2.4 + 1.3));'
  + '  vec3 col = mix(deep * 0.5, lit, diff * diff * diff) * (0.3 + 0.7 * smoothstep(-1.0, 1.0, h));'
  + '  col += vec3(1.0, 0.9, 0.78) * sheen * 0.45 + lit * rim * 0.35;'
  + '  vec2 v = gl_FragCoord.xy / uRes - 0.5; col *= 1.0 - 0.9 * dot(v, v);'
  + '  gl_FragColor = vec4(col, 1.0);'
  + '}';

// A lava lamp: wax blobs (metaballs) rising off a pool at the bottom as
// they warm and sinking as they cool, merging where they meet, lit from
// below. Each blob has a heat of its own (lavaBlobs, in JavaScript, each
// frame): it warms resting in the pool, rises once warmer than the liquid,
// cools on the way and faster at the top, and sinks back; drawn out as it
// moves, and the hotter, the brighter. One colour of wax in one colour of
// liquid, picked at random each time from pairs that go together
// (LAVA_COLOURS).
const LAVA = NOISE + 'uniform vec3 uWax, uHot, uBg; uniform vec4 uBlobs[9]; uniform float uHeat[9];' // a blob: x, y, radius, speed up
  + 'void main() {'
  + '  vec2 u = gl_FragCoord.xy / uRes; vec2 p = vec2(u.x * 1.7778, u.y); float t = uTime;'
  + '  float f = 0.0, hot = 0.0;'
  + '  for (int i = 0; i < 9; i++) {'
  + '    vec4 bl = uBlobs[i];'
  + '    vec2 d = p - bl.xy; d.y /= 1.0 + 8.0 * abs(bl.w);' // drawn out when moving
  + '    float w = bl.z * bl.z / max(dot(d, d), 1e-5);'
  + '    f += w; hot += w * uHeat[i];'
  + '  }'
  // The pools of wax at the bottom and, thinner, the top.
  + '  float b = u.y + 0.05 - 0.025 * sin(p.x * 3.1 + t * 0.11) - 0.015 * sin(p.x * 7.3 - t * 0.07);'
  + '  float pool = 0.009 / max(b * b, 1e-5);'
  + '  f += pool; hot += pool;'
  + '  float tp = 1.04 - u.y - 0.015 * sin(p.x * 4.3 - t * 0.09);'
  + '  f += 0.0012 / max(tp * tp, 1e-5);'
  + '  float heat = 0.65 + 0.55 * exp(-u.y * 2.2);' // the lamp underneath
  // The liquid: dark, glowing up from the bottom and around the wax.
  + '  vec3 col = uBg * (0.35 + 0.9 * exp(-u.y * 2.6)) + uWax * 0.06 * smoothstep(0.4, 1.0, f);'
  // The wax: brighter where it's thick, a darker rim at its edge.
  + '  vec3 wax = mix(uWax, uHot, 0.3 * smoothstep(1.0, 3.5, f) + 0.3 * smoothstep(0.4, 1.0, hot / f)) * heat * (0.72 + 0.28 * smoothstep(1.0, 1.45, f));'
  + '  col = mix(col, wax, smoothstep(0.975, 1.025, f));'
  + '  vec2 v = u - 0.5; col *= 1.0 - 0.7 * dot(v, v);'
  + '  col += (hash(gl_FragCoord.xy) - 0.5) / 255.0;'
  + '  gl_FragColor = vec4(col, 1.0);'
  + '}';
// [wax, its hot core, the liquid]
const LAVA_COLOURS = [
  [[1.0, 0.33, 0.08], [1.0, 0.75, 0.3], [0.25, 0.04, 0.12]],  // orange in red
  [[1.0, 0.3, 0.6], [1.0, 0.72, 0.86], [0.04, 0.06, 0.25]],   // pink in blue
  [[0.55, 0.95, 0.2], [0.9, 1.0, 0.6], [0.02, 0.14, 0.16]],   // lime in teal
  [[0.22, 0.5, 1.0], [0.62, 0.86, 1.0], [0.03, 0.04, 0.16]],  // blue in navy
  [[1.0, 0.66, 0.1], [1.0, 0.9, 0.5], [0.18, 0.07, 0.02]],    // amber in brown
  [[0.66, 0.3, 1.0], [0.9, 0.72, 1.0], [0.1, 0.02, 0.18]],    // violet in plum
  [[0.1, 0.88, 0.82], [0.7, 1.0, 0.95], [0.12, 0.03, 0.2]],   // turquoise in purple
];

// A wave machine: coloured water under clear oil, rocking from side to side.
// The surface is one height per column: the whole tank tilting, the tank's
// own sloshing (standing waves that meet the walls flat), and a crest that
// runs across and piles up against each wall (with its mirror images, as
// a wave reflects). Now and then the crest swells into a giant and dies
// down again, throwing up spray. Foam where the crest rides, a glint of
// glass at the edges. One of a few water blues each time (WAVE_COLOURS).
const WAVE = NOISE + 'uniform vec3 uDeep, uShallow, uOil;'
  // A crest at d from its top: a rounded point (water's crests are sharp,
  // its troughs wide), steeper on the side it's heading (v).
  + 'float bump(float d, float v) { float k = d * v > 0.0 ? 9.0 : 6.0; return exp(-k * (sqrt(d * d + 0.0016) - 0.04)); }'
  // Ripples running across, as Gerstner waves: the water moves in circles,
  // so it bunches at the crests (sharp) and spreads in the troughs. Their
  // phase at x is found by a few steps back from where it has moved
  // (they mustn't bunch past a point, or the steps don't settle).
  + 'float ripples(float x, float t) {'
  + '  float x0 = x;'
  + '  for (int i = 0; i < 4; i++) x0 = x + 0.025 * sin(14.0 * x0 - t * 1.3) + 0.009 * sin(29.0 * x0 + t * 1.9 + 1.0);'
  + '  return 0.012 * cos(14.0 * x0 - t * 1.3) + 0.005 * cos(29.0 * x0 + t * 1.9 + 1.0); }'
  // Now and then a giant: the crest swells to three times its height and
  // down again over about ten seconds, a trough each side of it: the shape
  // of a Peregrine breather, how a rogue wave rises out of a regular swell
  // (xi: across it, in its widths; uGiant: how far through it, 0 at the
  // top, and 1 if there's one; see giantAt).
  + 'uniform vec2 uGiant;'
  + 'float giant(float xi) {'
  + '  float tau = uGiant.x, D = 1.0 + 4.0 * xi * xi + 4.0 * tau * tau, re = 1.0 - 4.0 / D, im = -8.0 * tau / D;'
  + '  return uGiant.y * (sqrt(re * re + im * im) - 1.0) * exp(-tau * tau * 0.15); }'
  // The surface's height at x and its crest's share; rip: what the ripples
  // and a giant add (the water's colour goes by the surface without them); t in seconds.
  + 'float surf(float x, float t, out float crest, out float rip) {'
  + '  float ph = t * 6.2832 / 16.0;' // one rock every 16 seconds
  + '  float p = 0.5 - 0.5 * cos(ph + 1.2), v = sin(ph + 1.2);' // the crest, lagging the tilt
  + '  crest = bump(x - p, v) + bump(x + p, -v) + bump(2.0 - x - p, -v);'
  + '  float g = giant((x - p) / 0.13) + giant((x + p) / 0.13) + giant((2.0 - x - p) / 0.13);' // riding the crest, mirrored at the walls
  + '  crest += 0.6 * max(g, 0.0);'
  + '  return 0.45 + 0.12 * sin(ph) * (x - 0.5) * 2.0 + 0.11 * crest'
  + '    + 0.025 * cos(6.2832 * x) * cos(t * 0.9 + 1.0) + 0.012 * cos(9.4248 * x) * cos(t * 1.25 + 2.0)'
  + '    + (rip = ripples(x, t) + 0.05 * g); }'
  + 'void main() {'
  + '  vec2 u = gl_FragCoord.xy / uRes; float x = u.x, t = uTime, e = 2.0 / uRes.y;'
  + '  float crest;'
  + '  float rip, c2, r2;'
  + '  float h = surf(x, t, crest, rip);'
  + '  float slope = 0.0;'
  + '  if (abs(u.y - h) < 0.03) slope = (surf(x + 0.004, t, c2, r2) - surf(x - 0.004, t, c2, r2)) / 0.008;' // only the surface line uses it
  // The oil: dark, with the water's glow just above it.
  + '  vec3 col = uOil * (0.7 + 0.5 * u.y) + uShallow * 0.1 * exp(-max(u.y - h, 0.0) * 12.0);'
  // The water: lighter towards the top.
  + '  float depth = clamp((h - rip - u.y) / 0.45, 0.0, 1.0);' // from the surface without its ripples, so they don't streak the water below
  + '  vec3 sea = mix(uShallow, uDeep, sqrt(depth));'
  // A crest is thin: light comes through it.
  + '  sea += uShallow * 0.35 * smoothstep(0.2, 1.0, crest) * (1.0 - depth) * (1.0 - depth) * (1.0 - depth);'
  // Foam along the crest, and the surface's bright edge.
  + '  float foam = smoothstep(0.3, 1.0, crest) * smoothstep(0.035, 0.0, h - u.y) * (0.45 + 0.55 * noise(vec2(x * 70.0 - t * 2.0, u.y * 70.0)));'
  + '  sea = mix(sea, vec3(0.92, 0.96, 1.0), foam * 0.7);'
  + '  col = mix(col, sea, smoothstep(h + e, h - e, u.y));'
  // Spray over a giant: a mist, with drops in it.
  + '  float spray = smoothstep(1.1, 1.8, crest) * step(h, u.y);'
  + '  if (spray > 0.0) { float a = u.y - h; vec2 g = vec2(x * 240.0, a * 135.0 - t * 6.0);'
  + '    float drop = step(0.92, hash(floor(g))) * smoothstep(0.5, 0.1, length(fract(g) - 0.5));'
  + '    col += vec3(0.85, 0.92, 1.0) * spray * (0.35 * exp(-a * 14.0) + 0.6 * drop * exp(-a * 9.0)); }'
  + '  col += mix(uShallow, vec3(1.0), 0.6) * (0.45 + 0.5 * crest + 0.5 * clamp(slope * 0.7, 0.0, 1.0)) * exp(-abs(u.y - h) * uRes.y * 0.7);' // faces turned up to the right catch the light
  // The glass: a glint down each side, darker corners.
  + '  col += vec3(0.05) * (exp(-x * 60.0) + exp(-(1.0 - x) * 60.0));'
  + '  vec2 vg = u - 0.5; col *= 1.0 - 0.6 * dot(vg, vg);'
  + '  col += (hash(gl_FragCoord.xy) - 0.5) / 255.0;'
  + '  gl_FragColor = vec4(col, 1.0);'
  + '}';
// [deep water, near the top, the oil]
const WAVE_COLOURS = [
  [[0.0, 0.05, 0.25], [0.08, 0.45, 0.9], [0.015, 0.025, 0.06]],   // blue
  [[0.0, 0.14, 0.2], [0.1, 0.72, 0.75], [0.01, 0.04, 0.05]],      // turquoise
  [[0.0, 0.09, 0.2], [0.05, 0.55, 0.8], [0.01, 0.03, 0.055]],     // ocean
];

// A swimming pool from above: tiles on the floor, bent by the water moving
// over them, sunlight gathered into bright lines where the surface focuses
// it (caustics), the sky's glint on the slopes. A light breeze keeps the
// surface moving, now and then a drop lands and sends out rings, and a swim
// ring or a rubber duck drifts across, its shadow on the floor. Shallow at the top, deeper
// towards the bottom: bluer, the light lines sharper. The surface comes from
// the clock, so it's one pass like the other scenes, no simulation. Its
// water and tiles: one of POOL_COLOURS each time.
// The leaves that drift across together, the Pool's rarer floater (kind 6):
// flat, with paler veins and a stem, drawn by its shader on the water. Where each lies in the group,
// its turn, size and colour.
const LEAVES = [
  { x: 0, y: 0, turn: 0.3, size: 1.1, colour: [0.82, 0.42, 0.1] },
  { x: 0.1, y: 0.055, turn: 2.2, size: 0.9, colour: [0.86, 0.66, 0.14] },
  { x: -0.085, y: 0.06, turn: -1.1, size: 1.0, colour: [0.6, 0.16, 0.07] },
];
// Each leaf in the group's frame q: e, in its own (a pointed oval, x from -1
// to 1), and d, how far outside it.
const eachLeaf = body => LEAVES.map(l => { const c = Math.cos(l.turn), s = Math.sin(l.turn), k = l.size;
  return '  { vec2 e = q - vec2(' + l.x.toFixed(3) + ', ' + l.y.toFixed(3) + '); e = vec2(' + c.toFixed(4) + ' * e.x + ' + s.toFixed(4) + ' * e.y, ' + c.toFixed(4) + ' * e.y - ' + s.toFixed(4) + ' * e.x) / vec2(' + (0.05 * k).toFixed(4) + ', ' + (0.022 * k).toFixed(4) + ');'
    + ' float w = 1.0 - e.x * e.x, d = max(abs(e.y) - w * (0.55 + 0.45 * w), abs(e.x) - 1.0);' + body(l, k) + ' }'; }).join('');
const POOL = NOISE + 'uniform vec3 uTile, uGrout, uWater; uniform vec4 uFloat;'
  // The surface at p (in screen heights): its slope, and how it curves
  // (the second derivatives xx, xy, yy), added up wave by wave, each worked
  // out exactly; no sampling round the pixel. A wave: amplitude a,
  // direction and frequency k, speed w.
  + 'vec2 slope; vec3 bend;'
  + 'void wave(vec2 p, float a, vec2 k, float w, float t) { float ph = dot(p, k) - t * w;'
  + '  slope += a * cos(ph) * k; bend -= a * sin(ph) * vec3(k.x * k.x, k.x * k.y, k.y * k.y); }'
  + 'void surface(vec2 p, float t) {'
  + '  slope = vec2(0.0); bend = vec3(0.0);'
  + '  wave(p, 0.004, vec2(9.0, 4.0), 1.1, t); wave(p, 0.003, vec2(-5.0, 11.0), 1.4, t);'
  + '  wave(p, 0.0025, vec2(15.0, -7.0), 1.9, t); wave(p, 0.0012, vec2(23.0, 17.0), 2.3, t);'
  + '  wave(p, 0.0015, vec2(-3.0, -4.5), 0.6, t);'
  // The big ones' light, toned down; then small quick ones from all round,
  // which hardly move the tiles but make the net of light lines.
  + '  bend *= 0.35;'
  + '  wave(p, 0.00016, vec2(52.0, -21.0), 3.9, t); wave(p, 0.00015, vec2(-24.0, 53.0), 4.3, t); wave(p, 0.00014, vec2(44.0, 41.0), 4.1, t);'
  + '  wave(p, 0.00013, vec2(-57.0, -12.0), 4.5, t); wave(p, 0.00012, vec2(10.0, -60.0), 4.7, t); wave(p, 0.00011, vec2(-40.0, -47.0), 4.4, t);'
  // Drops: four at a time, each landing somewhere new every few seconds,
  // a ring of ripples spreading out and dying away (curving along the radius; their light toned down,
  // the true curve would glare).
  + '  for (int i = 0; i < 4; i++) {'
  + '    float k = float(i), period = 5.0 + 3.0 * hash(vec2(k, 2.0));'
  + '    float n = floor((t + k * 1.7) / period), age = t + k * 1.7 - n * period;'
  + '    vec2 at = vec2(0.1 + 1.58 * hash(vec2(n, k + 3.0)), 0.1 + 0.8 * hash(vec2(k + 5.0, n)));'
  + '    vec2 d = p - at; float r = max(length(d), 1e-3), front = r - age * 0.16;'
  + '    if (abs(front) > 0.12) continue;' // away from its ring: nothing
  + '    float a = 0.0035 * exp(-age * 0.6) * exp(-front * front * 500.0) / (1.0 + r * 10.0);'
  + '    vec2 e = d / r;'
  + '    slope += a * 110.0 * cos(front * 110.0) * e;'
  + '    bend -= a * 700.0 * sin(front * 110.0) * vec3(e.x * e.x, e.x * e.y, e.y * e.y);'
  + '  } }'
  // What floats across, in its own frame q (x forward, 0 at its middle): a
  // swim ring, or one of floaters.js's meshes, drawn after (kinds as there).
  // dist(): how far outside its outline, for the shadow. ring(): the ring's colour
  // and cover (w), lit from the sun's side (SUN) with a highlight; turn
  // rotates its normals back to the screen.
  + 'const vec3 SUN = vec3(-0.4056, 0.507, 0.7605);'
  + 'float dist(vec2 q, float kind) { float d;'
  + '  if (kind < 0.5) d = abs(length(q) - 0.07) - 0.028;'
  + '  else if (kind < 1.5) { q /= ' + DUCK_SIZE.toFixed(2) + ';'
  + '    d = ' + DUCK_SIZE.toFixed(2) + ' * min((length((q + vec2(0.006, 0.0)) / vec2(0.07, 0.052)) - 1.0) * 0.05, (length((q - vec2(0.071, 0.0)) / vec2(0.017, 0.023)) - 1.0) * 0.02); }'
  + '  else if (kind < 2.5) d = length(q) - 0.05;'
  + '  else if (kind < 3.5) { float k = clamp(q.x, -0.17, 0.17) / 0.17; d = max(abs(q.x) - 0.17, abs(q.y - 0.03 * (1.0 - k * k)) - 0.015); }'
  + '  else if (kind < 4.5) d = (length(q / vec2(0.104, 0.035)) - 1.0) * 0.035;'
  + '  else if (kind < 5.5) d = min(min(abs(length(q) - 0.08) - 0.03, length(q - vec2(0.175, 0.0)) - 0.03), length(vec2(q.x - clamp(q.x, 0.07, 0.2), q.y)) - 0.022);'
  + '  else { if (length(q - vec2(0.005, 0.04)) > 0.16) return 0.05; float m = 1.0;' + eachLeaf((l, k) => ' m = min(m, d * ' + (0.022 * k).toFixed(4) + ');') + ' d = m; }'
  + '  return d; }'
  + 'vec4 leaves(vec2 q) { vec4 o = vec4(0.0);' // the leaves' colour, and how much they cover
  + '  if (length(q - vec2(0.005, 0.04)) > 0.16) return o;' + eachLeaf(l => { const c = 'vec3(' + l.colour.map(v => v.toFixed(2)).join(', ') + ')';
    // paler veins: the midrib, and side veins slanting to the tip, short of the edge; the stem behind, darker
    return ' float a = smoothstep(0.08, -0.08, d), st = smoothstep(0.12, 0.04, abs(e.y)) * step(-1.3, e.x) * step(e.x, -0.9);'
      + ' float vein = max(smoothstep(0.13, 0.05, abs(e.y)) * step(e.x, 0.85), smoothstep(0.13, 0.05, abs(fract((e.x - abs(e.y) * 0.9) * 2.5) - 0.5)) * smoothstep(-0.04, -0.2, d));'
      + ' vec3 lc = mix(mix(' + c + ', ' + c + ' * 1.2 + 0.07, vein * 0.75), ' + c + ' * 0.6, st);'
      + ' o = mix(o, vec4(lc, 1.0), max(a, st));'; }) + ' return o; }'
  + 'vec4 ring(vec2 q, vec2 turn) {'
  + '  vec3 n, base; float a;'
  // A tube round a circle: its height across the tube gives the normal;
  // red and white quarters round it.
  + '  float r = length(q), dr = r - 0.07;'
  + '  a = smoothstep(0.0015, -0.0015, abs(dr) - 0.028);'
  + '  n = vec3(dr * q / max(r, 1e-4), sqrt(max(0.028 * 0.028 - dr * dr, 0.0)));'
  + '  float f = fract(atan(q.y, q.x) / 6.2832 * 4.0);'
  + '  base = mix(vec3(0.95, 0.95, 0.91), vec3(0.86, 0.1, 0.07), smoothstep(-0.012, 0.012, abs(f - 0.5) - 0.25));'
  + '  n = normalize(vec3(turn.x * n.x - turn.y * n.y, turn.y * n.x + turn.x * n.y, n.z));'
  + '  float spec = pow(max(dot(reflect(-SUN, n), vec3(0.0, 0.0, 1.0)), 0.0), 50.0);'
  + '  return vec4(base * mix(vec3(0.5, 0.36, 0.22), vec3(1.1), max(dot(n, SUN), 0.0)) + 0.55 * spec, a); }'
  + 'void main() {'
  + '  vec2 u = gl_FragCoord.xy / uRes; vec2 p = vec2(u.x * 1.7778, u.y); float t = uTime;'
  + '  surface(p, t);'
  + '  float depth = 0.6 + 0.8 * (1.0 - u.y);' // shallow at the top
  // The floor, seen through the water: shifted by the surface's slope.
  + '  vec2 f = (p + slope * (0.24 + 0.08 * depth)) * 11.0;'
  + '  vec2 g = abs(fract(f) - 0.5);'
  + '  float grout = smoothstep(0.455, 0.48, max(g.x, g.y));'
  + '  vec3 tile = uTile * (0.94 + 0.08 * hash(floor(f)));'
  + '  float lane = step(abs(floor(f.y) - 5.0), 0.5) * step(1.0, f.x) * step(f.x, 18.0);' // a dark lane line along the floor
  + '  tile = mix(tile, uWater * 0.35, lane * 0.85);'
  + '  vec3 col = mix(tile, uGrout, grout);'
  // Sunlight through the surface: bent towards the floor as it slopes, it
  // spreads or bunches by how the slope changes; where the bending folds it
  // over (the determinant 0) it gathers into a bright line. Worked out here
  // at the surface, not where the light lands, so: the fold's lines only,
  // a little brightness either side (sun), the patches between left plain.
  + '  float D = 1.0 * depth;'
  + '  float det = (1.0 + D * bend.x) * (1.0 + D * bend.z) - D * D * bend.y * bend.y;'
  + '  float sun = 0.8 + 0.4 * exp(-abs(det) * 3.0);'
  + '  float lines = exp(-abs(det) * (14.0 - 4.0 * depth));'
  // The floater (uFloat: where, its heading, its kind; see floatAt);
  // its shadow falls to one side, softer deeper down.
  + '  vec2 c = uFloat.xy; float ang = uFloat.z, kind = uFloat.w;'
  + '  vec2 turn = vec2(cos(ang), sin(ang));'
  + '  float shade = 0.0; vec4 fl = vec4(0.0);'
  + '  if (length(p - c) < 0.26) {' // away from it and its shadow: nothing
  + '    vec2 d = p - c - vec2(0.035, -0.045) * depth;'
  + '    float soft = 0.004 + 0.01 * depth;'
  + '    shade = smoothstep(soft, -soft, dist(vec2(turn.x * d.x + turn.y * d.y, turn.x * d.y - turn.y * d.x), kind));'
  + '    d = p - c;'
  + '    if (kind < 0.5) fl = ring(vec2(turn.x * d.x + turn.y * d.y, turn.x * d.y - turn.y * d.x), turn);'
  + '    if (kind > 5.5) { d += slope * 0.05; fl = leaves(vec2(turn.x * d.x + turn.y * d.y, turn.x * d.y - turn.y * d.x)); fl.w *= 0.95; } }'
  + '  col *= (0.75 + 0.25 * sun * (1.0 - 0.75 * shade)) * (1.0 - 0.3 * shade);'
  // Through the water: its colour, more of it deeper down; then the light lines.
  + '  col = mix(col, uWater, 0.22 + 0.22 * depth) * (0.85 + 0.25 * u.y);'
  + '  col += vec3(0.9, 1.0, 0.95) * 0.26 * lines * (1.0 - shade);'
  // The sky on the surface: a soft sheen, brighter on slopes facing it.
  + '  vec3 nrm = normalize(vec3(-slope * 1.5, 1.0));'
  + '  float glint = pow(max(dot(reflect(vec3(0.0, 0.0, -1.0), nrm), normalize(vec3(-0.4, 0.5, 0.75))), 0.0), 60.0);'
  + '  col += vec3(1.0) * glint * 0.3;'
  + '  col = mix(col, fl.rgb, fl.w);'
  + '  vec2 v = u - 0.5; col *= 1.0 - 0.45 * dot(v, v);'
  + '  col += (hash(gl_FragCoord.xy) - 0.5) / 255.0;'
  + '  gl_FragColor = vec4(col, 1.0);'
  + '}';
// [tiles, grout, the water]
const POOL_COLOURS = [
  [[0.85, 0.95, 0.97], [0.62, 0.78, 0.83], [0.0, 0.5, 0.75]],    // white tiles, blue water
  [[0.7, 0.93, 0.93], [0.5, 0.72, 0.74], [0.0, 0.6, 0.62]],      // aqua tiles, turquoise water
  [[0.42, 0.7, 0.92], [0.32, 0.52, 0.72], [0.0, 0.38, 0.7]],     // blue mosaic, deep water
];

// setup(gl, prog): a scene's own uniforms, once; it may return
// frame(t, quad), to draw each frame itself (quad() draws the scene's shader).
function quadScene(fs, setup) {
  return container => {
    const g = glCanvas(container, QUAD_VS, fs, { antialias: false }, [960, 540]);
    if (!g) return null;
    const { gl, prog, canvas } = g;
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const aPos = gl.getAttribLocation(prog, 'aPos');
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);
    gl.uniform2f(gl.getUniformLocation(prog, 'uRes'), canvas.width, canvas.height);
    const own = setup ? setup(gl, prog) : null;
    const uTime = gl.getUniformLocation(prog, 'uTime');
    const quad = () => {
      gl.useProgram(prog);
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.enableVertexAttribArray(aPos);
      gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    };
    const from = Math.random() * 600; // a different sky each time
    let running = true;
    const t0 = performance.now();
    (function frame(now) {
      if (!running) return;
      const t = from + (now - t0) / 1000;
      gl.useProgram(prog);
      gl.uniform1f(uTime, t);
      if (own && own.frame) own.frame(t, quad);
      else gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      requestAnimationFrame(frame);
    })(t0);
    return () => { running = false; if (own && own.dispose) own.dispose(); g.dispose(); };
  };
}

export const startNebula = quadScene(NEBULA);
export const startPlasma = quadScene(SILK); // 'plasma' in the settings, from before
// The Pool's floater at t: an 80 s crossing each, slowly turning and
// bobbing. The swim ring and the rubber duck by turns; one crossing in
// eight, something rarer: a beach ball (rolling), a pool noodle, a paper
// boat, an inflatable flamingo or a few leaves. Kinds as in floaters.js.
const rand = n => { const x = Math.sin(n * 12.9898) * 43758.5453; return x - Math.floor(x); };
// The floater a preview asked for (Settings → Screensaver → Floater): the
// next Pool brings only it, starting a crossing at once. Kinds as below.
export const FLOATERS = ['Swim ring', 'Rubber duck', 'Beach ball', 'Pool noodle', 'Paper boat', 'Flamingo', 'Leaves'];
let asked = null;
export function previewFloater(kind) { asked = kind; }
const NOODLES = [[0.2, 0.85, 0.35], [1.0, 0.35, 0.6], [1.0, 0.55, 0.1], [0.2, 0.6, 1.0]];
function floatAt(t, only) {
  const n = Math.floor(t / 80), age = t / 80 - n;
  let kind = rand(n * 1.7 + 0.3) < 1 / 8 ? 2 + Math.floor(rand(n + 0.77) * 5) : n % 2;
  if (DEV && window.__float != null) kind = window.__float; // dev tools
  if (only != null) kind = only;
  const f = {
    kind, x: -0.15 + age * 2.1, y: 0.2 + 0.6 * rand(n + 1) + 0.05 * Math.sin(age * 6) + 0.002 * Math.sin(t * 1.3),
    heading: rand(n + 7.3) * 6.28 + age * 1.5 + 0.15 * Math.sin(t * 0.4),
    pitch: 0.04 * Math.sin(t * 1.1), roll: 0.05 * Math.sin(t * 0.9 + 1), tint: NOODLES[Math.floor(rand(n + 2.9) * 4)],
  };
  if (kind === 2) { f.heading = 0; f.pitch = (f.x + 0.15) / 0.05; f.roll = 0; } // rolls along as it goes
  if (kind === 4) f.roll = -1.1 + 0.06 * Math.sin(t * 0.9 + 1); // paper boats list, showing a side and the sail
  if (kind === 6) { f.pitch *= 0.3; f.roll *= 0.3; f.heading = rand(n + 7.3) * 6.28 + age * 0.6; } // leaves lie flat, turn slowly
  return f;
}
export const startPool = quadScene(POOL, (gl, prog) => {
  const c = POOL_COLOURS[DEV && window.__pool != null ? window.__pool : Math.floor(Math.random() * POOL_COLOURS.length)]; // __pool: dev tools
  ['uTile', 'uGrout', 'uWater'].forEach((name, i) => gl.uniform3fv(gl.getUniformLocation(prog, name), c[i]));
  const uFloat = gl.getUniformLocation(prog, 'uFloat');
  const floaters = makeFloaters(gl, program);
  const only = asked; asked = null;
  let shift = null; // for a preview's floater: its crossing just begun
  return {
    frame(t, quad) {
      if (only != null && shift == null) shift = 80 * (Math.floor(t / 80) + 1.18) - t;
      const f = floatAt(t + (shift || 0), only);
      gl.uniform4f(uFloat, f.x, f.y, f.heading, f.kind);
      quad();
      if (!f.kind || f.x < -0.3 || f.x > 2.1) return;
      if (f.kind !== 6) floaters.draw(f.kind, f.x, f.y, f.heading, f.pitch, f.roll, f.tint); // the leaves: the pool's shader
    },
    dispose: () => floaters.dispose(),
  };
});
// The Wave machine's giant at t: one in most 90 s spells, at a time of its
// own; [how far through it (0 at the top, in 4 s steps), 1 if there's one].
function giantAt(t) {
  const n = Math.floor(t / 90);
  return [(t - n * 90 - 20 - 50 * rand(n + 0.5)) / 4, rand(n + 3.3) < 0.6 ? 1 : 0];
}
export const startWaves = quadScene(WAVE, (gl, prog) => {
  const c = WAVE_COLOURS[DEV && window.__waves != null ? window.__waves : Math.floor(Math.random() * WAVE_COLOURS.length)]; // __waves: dev tools
  ['uDeep', 'uShallow', 'uOil'].forEach((name, i) => gl.uniform3fv(gl.getUniformLocation(prog, name), c[i]));
  const uGiant = gl.getUniformLocation(prog, 'uGiant');
  return { frame(t, quad) { gl.uniform2fv(uGiant, giantAt(t)); quad(); } };
});
// The lava lamp's blobs: step(dt) moves them on; out() gives the shader's
// uBlobs (x, y, radius, speed) and uHeat (0 cold .. 1 hot).
function lavaBlobs() {
  const blobs = [];
  for (let i = 0; i < 9; i++) {
    blobs.push({
      x: 0.15 + 1.48 * ((i * 0.37 + Math.random() * 0.2) % 1), wobble: Math.random() * 6.28,
      y: Math.random() * 1.2 - 0.1, v: 0, heat: Math.random(), r: 0.085 + 0.08 * Math.random(),
      warms: 0.7 + 0.6 * Math.random(), cools: 0.7 + 0.6 * Math.random(),
    });
  }
  let t = 0;
  const step = dt => {
    t += dt;
    blobs.forEach(b => {
      // Heat: from the lamp, down in the pool; lost slowly all the way up, and
      // fast up in the pool at the top.
      if (b.y < -0.1) b.heat += dt * 0.12 * b.warms * (1 - b.heat);
      b.heat -= dt * b.cools * (0.005 + (b.y > 1.08 ? 0.1 : 0)) * b.heat;
      // Warmer than the liquid floats, cooler sinks; the liquid holds it back.
      // Wax stays down in the pool till it's well heated, and up at the top
      // till it's well cooled, so each goes the whole way.
      b.v += dt * (0.14 * (b.heat - 0.55) - 1.0 * b.v);
      if ((b.y <= -0.179 && b.heat < 0.8) || (b.y >= 1.179 && b.heat > 0.35)) b.v = 0;
      b.y += dt * b.v;
      if (b.y < -0.18) { b.y = -0.18; b.v = Math.max(b.v, 0); }
      if (b.y > 1.18) { b.y = 1.18; b.v = Math.min(b.v, 0); }
    });
  };
  for (let i = 0; i < 1200; i++) step(0.1); // two minutes in, so it starts mid-flow
  const pos = new Float32Array(36), heat = new Float32Array(9);
  return {
    step,
    out() {
      blobs.forEach((b, i) => {
        pos.set([b.x + 0.1 * Math.sin(t * 0.025 + b.wobble), b.y, b.r, b.v], i * 4);
        heat[i] = b.heat;
      });
      return { pos, heat };
    },
  };
}
export const startLava = quadScene(LAVA, (gl, prog) => {
  const c = LAVA_COLOURS[DEV && window.__lava != null ? window.__lava : Math.floor(Math.random() * LAVA_COLOURS.length)]; // __lava: dev tools
  ['uWax', 'uHot', 'uBg'].forEach((name, i) => gl.uniform3fv(gl.getUniformLocation(prog, name), c[i]));
  const uBlobs = gl.getUniformLocation(prog, 'uBlobs'), uHeat = gl.getUniformLocation(prog, 'uHeat');
  const lamp = lavaBlobs();
  let last = null;
  return {
    frame(t, quad) {
      lamp.step(last == null ? 0 : Math.min(t - last, 0.1));
      last = t;
      const o = lamp.out();
      gl.uniform4fv(uBlobs, o.pos);
      gl.uniform1fv(uHeat, o.heat);
      quad();
    },
  };
});

// Fireflies over a summer meadow at night: a sky with stars and the moon,
// hazy hills and a tree line, grass in front. The meadow doesn't move, so
// it's drawn once into a texture (half size, stretched like the other
// scenes); each frame copies it and adds the fireflies, glowing points that
// wander on slow loops and pulse, each from its own seed, so the vertex
// shader does all the moving.
const FLIES = 90;
// The land's outline, shared with the stars (nightsky.js) so they set behind
// it: far hills in the haze, then the tree line, rounded crowns of different
// heights in two rows. x runs 0..16/9 across, heights are of the screen.
const TERRAIN = 'float hillsAt(float x) { return 0.30 + 0.07 * noise(vec2(x * 1.6, 3.0)) + 0.03 * noise(vec2(x * 5.0, 7.0)); }'
  + 'float treesAt(float x) { float c1 = x * 13.0, c2 = x * 9.0 + 0.5;'
  + '  float d1 = (fract(c1) - 0.5) * 2.0, d2 = (fract(c2) - 0.5) * 2.0;'
  + '  float crowns = max(sqrt(max(1.0 - d1 * d1, 0.0)) * (0.02 + 0.045 * hash(vec2(floor(c1), 3.0))),'
  + '    sqrt(max(1.0 - d2 * d2, 0.0)) * (0.03 + 0.05 * hash(vec2(floor(c2), 8.0))));'
  + '  return 0.19 + 0.03 * noise(vec2(x * 3.0, 1.0)) + crowns + 0.006 * noise(vec2(x * 90.0, 9.0)); }'
  + 'float skyTop(float x) { return max(hillsAt(x), treesAt(x)); }'
  + 'const vec2 moonAt = vec2(1.38, 0.78);';
const MEADOW = NOISE + TERRAIN + 'uniform float uPhase, uFlip;' + 'void main() {'
  + '  vec2 u = gl_FragCoord.xy / uRes; float x = u.x * 1.7778;'
  // The sky: deep blue overhead, a faint teal glow low down.
  + '  vec3 col = mix(vec3(0.03, 0.06, 0.11), vec3(0.006, 0.012, 0.035), smoothstep(0.2, 1.0, u.y));'
  + '  col += vec3(0.02, 0.05, 0.06) * exp(-abs(u.y - 0.33) * 9.0);'
  // The stars are nightsky.js's, drawn over this each frame.
  // The moon in tonight's phase (uPhase: 0 new, 0.5 full), as seen from the
  // north: waxing lit on the right, waning on the left; upside down from the
  // south (uFlip -1). The line between
  // day and night is half an ellipse across the disc; the dark part keeps a
  // faint earthshine, and the halo follows how much of it is lit.
  + '  vec2 m = vec2(x, u.y) - moonAt; float r = length(m);'
  + '  float k = cos(6.2832 * uPhase), lit = 0.5 - 0.5 * k;'
  + '  col += vec3(0.25, 0.3, 0.38) * exp(-r * 9.0) * 0.6 * (0.15 + 0.85 * lit);'
  + '  float disc = smoothstep(0.042, 0.038, r);'
  + '  vec2 d = uFlip * m / 0.04; float w = sqrt(max(1.0 - d.y * d.y, 0.0));'
  + '  float side = uPhase < 0.5 ? d.x - w * k : -w * k - d.x;'
  + '  float day = smoothstep(-0.08, 0.08, side);'
  + '  vec3 face = vec3(0.86, 0.88, 0.8) * (0.85 + 0.15 * noise(m * 70.0));'
  + '  col = mix(col, face * (0.07 + 0.93 * day), disc);'
  // Far hills in the haze, then the tree line, near black.
  + '  float hills = hillsAt(x);'
  + '  col = mix(col, vec3(0.025, 0.045, 0.07), smoothstep(hills + 0.003, hills - 0.003, u.y));'
  + '  float trees = treesAt(x);'
  + '  col = mix(col, vec3(0.008, 0.016, 0.022), smoothstep(trees + 0.003, trees - 0.003, u.y));'
  // A low mist along the foot of the trees.
  + '  col += vec3(0.03, 0.05, 0.06) * exp(-abs(u.y - 0.17) * 22.0) * (0.6 + 0.4 * noise(vec2(x * 4.0, 2.0)));'
  // Grass in front: blades of different heights, their tips caught by the moon.
  + '  float col1 = floor(gl_FragCoord.x / 2.0);'
  + '  float blade = 0.075 + 0.04 * noise(vec2(x * 9.0, 4.0)) + 0.07 * hash(vec2(col1, 1.0)) * hash(vec2(col1, 2.0));'
  + '  float g = smoothstep(blade + 0.002, blade - 0.002, u.y);'
  + '  vec3 grass = vec3(0.004, 0.01, 0.008) + vec3(0.05, 0.10, 0.08) * smoothstep(blade - 0.04, blade, u.y);'
  + '  col = mix(col, grass, g);'
  + '  col += (hash(gl_FragCoord.xy) - 0.5) / 255.0;' // no banding in the dark gradient
  + '  gl_FragColor = vec4(col, 1.0);'
  + '}';
const COPY_VS = 'attribute vec2 aPos; varying vec2 vUv; void main() { vUv = aPos * 0.5 + 0.5; gl_Position = vec4(aPos, 0.0, 1.0); }';
const COPY_FS = 'precision mediump float; uniform sampler2D uTex; varying vec2 vUv; void main() { gl_FragColor = texture2D(uTex, vUv); }';
const FLY_VS = 'attribute vec4 aFly; uniform float uTime; varying float vLight; varying float vWarm;'
  + 'void main() {'
  + '  float s = aFly.z * 6.2832; float t = uTime * (0.05 + 0.07 * aFly.w);'
  + '  vec2 p = aFly.xy + vec2(sin(t * 1.3 + s) * 0.22 + sin(t * 3.1 + s * 2.0) * 0.05, cos(t * 1.1 + s * 1.7) * 0.16 + sin(t * 2.7 + s) * 0.05);'
  + '  gl_Position = vec4(p, 0.0, 1.0);'
  + '  float blink = sin(uTime * (0.5 + aFly.w * 0.9) + s * 5.0);'
  + '  vLight = smoothstep(-0.2, 0.9, blink);'
  + '  vWarm = aFly.z;'
  + '  gl_PointSize = 44.0 + 70.0 * aFly.w;'
  + '}';
const FLY_FS = 'precision mediump float; varying float vLight; varying float vWarm;'
  + 'void main() {'
  + '  float r = length(gl_PointCoord - 0.5) * 2.0;'
  + '  float glow = 0.8 * pow(max(1.0 - r, 0.0), 2.2) + smoothstep(0.13, 0.0, r);'
  + '  vec3 col = mix(vec3(0.75, 1.0, 0.25), vec3(1.0, 0.8, 0.3), vWarm);'
  + '  gl_FragColor = vec4(col * glow * vLight, 1.0);'
  + '}';

// The moon's phase on date: 0 new, 0.25 first quarter, 0.5 full, 0.75 last
// quarter. Days since a known new moon (6 January 2000, 18:14 UTC) over the
// average lunar month; within about half a day of the real thing.
export function moonPhase(date) {
  const days = (date.getTime() - Date.UTC(2000, 0, 6, 18, 14)) / 86400000;
  const p = (days / 29.530588853) % 1;
  return p < 0 ? p + 1 : p;
}

function program(gl, vs, fs) {
  const shader = (type, src) => { const sh = gl.createShader(type); gl.shaderSource(sh, src); gl.compileShader(sh); return sh; };
  const p = gl.createProgram();
  gl.attachShader(p, shader(gl.VERTEX_SHADER, vs));
  gl.attachShader(p, shader(gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(p);
  return p;
}

export function startFireflies(container) {
  const g = glCanvas(container, FLY_VS, FLY_FS, { antialias: false });
  if (!g) return null;
  const { gl, prog, canvas } = g;
  const BW = 960, BH = 540;

  // The meadow, once, into a texture.
  const quad = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, quad);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, BW, BH, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const fb = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  const meadow = program(gl, QUAD_VS, MEADOW);
  gl.useProgram(meadow);
  const mPos = gl.getAttribLocation(meadow, 'aPos');
  gl.enableVertexAttribArray(mPos);
  gl.vertexAttribPointer(mPos, 2, gl.FLOAT, false, 0, 0);
  const sky = makeSky(gl, NOISE + TERRAIN, program);
  gl.useProgram(meadow);
  gl.uniform2f(gl.getUniformLocation(meadow, 'uRes'), BW, BH);
  gl.uniform1f(gl.getUniformLocation(meadow, 'uFlip'), sky.flip ? -1 : 1);
  gl.uniform1f(gl.getUniformLocation(meadow, 'uTime'), Math.random() * 600);
  gl.uniform1f(gl.getUniformLocation(meadow, 'uPhase'), DEV && window.__moonPhase != null ? window.__moonPhase : moonPhase(new Date())); // __moonPhase: dev tools
  gl.viewport(0, 0, BW, BH);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.viewport(0, 0, canvas.width, canvas.height);
  gl.deleteProgram(meadow);
  gl.deleteFramebuffer(fb);
  const copy = program(gl, COPY_VS, COPY_FS);
  const cPos = gl.getAttribLocation(copy, 'aPos');

  // The fireflies, mostly over the meadow and the trees.
  const data = new Float32Array(FLIES * 4);
  for (let i = 0; i < FLIES; i++) {
    data[i * 4] = Math.random() * 2 - 1;
    data[i * 4 + 1] = Math.random() * 1.15 - 0.95;
    data[i * 4 + 2] = Math.random();
    data[i * 4 + 3] = Math.random();
  }
  const flies = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, flies);
  gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
  const aFly = gl.getAttribLocation(prog, 'aFly');
  const uTime = gl.getUniformLocation(prog, 'uTime');
  gl.blendFunc(gl.ONE, gl.ONE); // glows add up where they cross
  const from = Math.random() * 600;
  let running = true;
  const t0 = performance.now();
  (function frame(now) {
    if (!running) return;
    gl.disable(gl.BLEND);
    gl.useProgram(copy);
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.enableVertexAttribArray(cPos);
    gl.vertexAttribPointer(cPos, 2, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.enable(gl.BLEND);
    sky.draw(from + (now - t0) / 1000);
    gl.useProgram(prog);
    gl.bindBuffer(gl.ARRAY_BUFFER, flies);
    gl.enableVertexAttribArray(aFly);
    gl.vertexAttribPointer(aFly, 4, gl.FLOAT, false, 0, 0);
    gl.uniform1f(uTime, from + (now - t0) / 1000);
    gl.drawArrays(gl.POINTS, 0, FLIES);
    requestAnimationFrame(frame);
  })(t0);
  return () => { running = false; sky.dispose(); gl.deleteTexture(tex); g.dispose(); };
}

// Northern lights: the curtains' columns into a texture, then the screen.
export function startAurora(container) {
  const g = glCanvas(container, QUAD_VS, AURORA, { antialias: false }, [960, 540]);
  if (!g) return null;
  const { gl, prog, canvas } = g;
  const quad = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, quad);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const CW = 960, CH = 3;
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, CW, CH, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const fb = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  const cols = program(gl, QUAD_VS, AURORA_COLUMNS);
  const both = [[cols, CW, CH], [prog, canvas.width, canvas.height]].map(([pr, w, h]) => {
    gl.useProgram(pr);
    gl.uniform2f(gl.getUniformLocation(pr, 'uRes'), w, h);
    return { pr, w, h, aPos: gl.getAttribLocation(pr, 'aPos'), uTime: gl.getUniformLocation(pr, 'uTime') };
  });
  gl.useProgram(prog);
  gl.uniform1i(gl.getUniformLocation(prog, 'uCols'), 0);
  const from = Math.random() * 600; // a different sky each time
  let running = true;
  const t0 = performance.now();
  (function frame(now) {
    if (!running) return;
    const t = from + (now - t0) / 1000;
    both.forEach((s, i) => {
      gl.bindFramebuffer(gl.FRAMEBUFFER, i ? null : fb);
      gl.viewport(0, 0, s.w, s.h);
      gl.useProgram(s.pr);
      gl.enableVertexAttribArray(s.aPos);
      gl.vertexAttribPointer(s.aPos, 2, gl.FLOAT, false, 0, 0);
      gl.uniform1f(s.uTime, t);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    });
    requestAnimationFrame(frame);
  })(t0);
  return () => { running = false; gl.deleteProgram(cols); gl.deleteFramebuffer(fb); gl.deleteTexture(tex); g.dispose(); };
}

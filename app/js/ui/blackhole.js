// A black hole with a glowing disc of gas round it, seen from just above
// the disc, as the light really bends: the black shadow; the far side of the
// disc lifted over the top and under the bottom; a thin ring of light that
// has gone round the hole; the stars behind smeared into arcs near its edge.
// The disc swirls, faster further in, its near-side brighter and bluer
// coming towards us (and redder going away), all of it reddened by climbing
// out of the hole's pull.
//
// How: a ray of light passing the hole stays in one plane, and how it bends
// depends only on how far off centre it was aimed (b). So once, at the
// start, light's path is worked out for each b (the orbit equation for
// light, u'' + u = 1.5 u² with u = 1/r, the hole's radius 1): u along the
// angle it has gone round, into a texture (16 bits in two channels), with
// where it got away to (or that it fell in) in another. Each pixel then
// finds where its ray's plane cuts the disc and looks up how far out it is
// there: a few lookups, no tracing.
import { glCanvas } from './glsaver.js';
import { NOISE } from './scenes.js';

const NB = 256, NP = 512, BMAX = 24, PHIMAX = 4 * Math.PI;
const RIN = 3, ROUT = 10;    // the disc, in the hole's radius (the innermost orbit, 3)
const VIEW = 22;             // the screen's height, in the hole's radius
const FAR = 40;              // the camera's distance: the stars' angle across the screen

function table() {
  const paths = new Uint8Array(NP * NB * 4), ends = new Uint8Array(NB * 4);
  const steps = NP * 8, h = PHIMAX / steps;
  const put = (arr, i, v) => { const n = Math.round(Math.min(Math.max(v, 0), 1) * 65535); arr[i] = n >> 8; arr[i + 1] = n & 255; };
  const f = (u, du) => [du, -u + 1.5 * u * u];
  for (let j = 0; j < NB; j++) {
    const b = Math.max(BMAX * j / (NB - 1), 1e-3);
    let u = 0, du = 1 / b, end = PHIMAX, fell = 0, done = false;
    for (let i = 0; i <= steps; i++) {
      if (i % 8 === 0) put(paths, ((j * NP) + i / 8) * 4, done ? (fell ? 1 : 0) : u);
      if (done || i === steps) continue;
      const k1 = f(u, du), k2 = f(u + h / 2 * k1[0], du + h / 2 * k1[1]), k3 = f(u + h / 2 * k2[0], du + h / 2 * k2[1]), k4 = f(u + h * k3[0], du + h * k3[1]);
      u += h / 6 * (k1[0] + 2 * k2[0] + 2 * k3[0] + k4[0]);
      du += h / 6 * (k1[1] + 2 * k2[1] + 2 * k3[1] + k4[1]);
      if (u >= 1) { fell = 1; done = true; end = (i + 1) * h; }
      else if (u <= 0) { done = true; end = (i + 1) * h; }
    }
    if (!done) fell = 1; // still going round at the end: as good as fallen in
    put(ends, j * 4, end / PHIMAX);
    ends[j * 4 + 2] = fell * 255;
    ends[j * 4 + 3] = 255;
  }
  for (let i = 3; i < paths.length; i += 4) paths[i] = 255;
  return { paths, ends };
}

const QUAD_VS = 'attribute vec2 aPos; void main() { gl_Position = vec4(aPos, 0.0, 1.0); }';
const f1 = n => n.toFixed(4);
const FS = NOISE + 'uniform sampler2D uPaths, uEnds; uniform vec3 uCam, uE1, uE2;'
  + 'const float NB = ' + f1(NB) + ', NP = ' + f1(NP) + ', BMAX = ' + f1(BMAX) + ', PHIMAX = ' + f1(PHIMAX) + ', RIN = ' + f1(RIN) + ', ROUT = ' + f1(ROUT) + ';'
  + 'float dec(vec4 c) { return (c.r * 65280.0 + c.g * 255.0) / 65535.0; }'
  // u at angle phi of the ray aimed b off centre: four texels, mixed here
  // (mixing the two halves of a 16-bit number in the texture would garble it).
  + 'float pathU(float phi, float b) {'
  + '  vec2 p = vec2(phi / PHIMAX * (NP - 1.0), b / BMAX * (NB - 1.0)), i = floor(p), f = p - i, s = vec2(1.0 / NP, 1.0 / NB);'
  + '  vec2 c = (i + 0.5) * s;'
  + '  return mix(mix(dec(texture2D(uPaths, c)), dec(texture2D(uPaths, c + vec2(s.x, 0.0))), f.x),'
  + '    mix(dec(texture2D(uPaths, c + vec2(0.0, s.y))), dec(texture2D(uPaths, c + s)), f.x), f.y); }'
  // The disc's light, from a hot white middle out to dull red.
  + 'vec3 glow(float x) { vec3 c = mix(vec3(0.9, 0.18, 0.02), vec3(1.0, 0.55, 0.15), smoothstep(0.2, 0.7, x));'
  + '  c = mix(c, vec3(1.0, 0.88, 0.7), smoothstep(0.75, 1.15, x));'
  + '  return mix(c, vec3(0.8, 0.88, 1.0), smoothstep(1.2, 1.8, x)); }'
  // The gas at p (in the disc's plane), turning at w: a pattern dragged
  // round, in two phases that take turns so it never winds too tight.
  + 'float gas(vec2 p, float w, float t) { float m = 0.0;'
  + '  for (int i = 0; i < 2; i++) { float ph = fract(t / 40.0 + float(i) * 0.5), a = -w * ph * 40.0, c = cos(a), s = sin(a);'
  + '    vec2 q = vec2(c * p.x - s * p.y, s * p.x + c * p.y);'
  + '    m += (0.6 * noise(q * 1.3 + float(i) * 7.0) + 0.4 * noise(q * 3.7 + 3.0)) * (1.0 - abs(ph * 2.0 - 1.0)); }'
  + '  return m; }'
  + 'void main() {'
  + '  vec2 s = (gl_FragCoord.xy - 0.5 * uRes) / uRes.y * ' + f1(VIEW) + '; float b = length(s), t = uTime;'
  + '  vec3 side = b > 1e-4 ? (s.x * uE1 + s.y * uE2) / b : uE1;'
  // Where the ray ends: round to an angle and away, or fallen in.
  + '  float end, fell;'
  + '  if (b < BMAX) { vec4 e = texture2D(uEnds, vec2((b / BMAX * (NB - 1.0) + 0.5) / NB, 0.5)); end = dec(e) * PHIMAX; fell = e.b; }'
  + '  else { end = 3.14159 + 2.0 / b; fell = 0.0; }'
  // The disc is the plane z = 0: the ray's plane cuts it every half turn.
  + '  float phi0 = atan(-uCam.z, side.z); if (phi0 < 0.0) phi0 += 3.14159;'
  + '  vec3 col = vec3(0.0); float clear = 1.0;'
  + '  for (int k = 0; k < 3; k++) {'
  + '    float phi = phi0 + float(k) * 3.14159;'
  + '    if (phi > end || b >= BMAX) break;'
  + '    float u = pathU(phi, b);'
  + '    if (u <= 0.0) continue;'
  + '    float r = 1.0 / u;'
  + '    if (r < RIN - 0.2 || r > ROUT) continue;'
  + '    vec3 p = (cos(phi) * uCam + sin(phi) * side) * r;'
  // Its gas going round at speed v; towards us brighter and bluer, and
  // all of it reddened climbing out.
  + '    float v = min(sqrt(0.5 / (r - 1.0)), 0.7), gam = 1.0 / sqrt(1.0 - v * v);'
  + '    vec3 dir = normalize(vec3(-p.y, p.x, 0.0));'
  + '    float shift = sqrt(1.0 - 1.0 / r) / (gam * (1.0 - v * dot(dir, uCam)));'
  + '    float heat = pow(r / RIN, -0.75) * pow(max(1.0 - sqrt(RIN / r), 0.0), 0.25) * 2.2;'
  + '    float m = gas(p.xy, v / r, t);'
  + '    float a = smoothstep(RIN - 0.2, RIN + 0.4, r) * smoothstep(ROUT, ROUT - 3.0, r) * (0.5 + 0.5 * m);'
  + '    float x = heat * shift;'
  + '    col += clear * glow(x) * pow(shift, 3.0) * heat * 1.6 * (0.45 + 0.9 * m) * a;'
  + '    clear *= 1.0 - a * 0.85;'
  + '  }'
  // Behind: stars where the ray got away to (turned by the bending, on top
  // of the angle it left the camera at), none in the shadow.
  + '  if (fell < 0.5) {'
  + '    float a = end - b / ' + f1(FAR) + ';'
  + '    vec3 d = cos(a) * uCam + sin(a) * side;'
  + '    vec2 g = vec2(atan(d.y, d.x), asin(clamp(d.z, -1.0, 1.0))) * 260.0, c = floor(g);'
  + '    float st = step(0.975, hash(c)) * smoothstep(0.5, 0.1, length(g - c - 0.5)) * (0.4 + 0.6 * hash(c + 3.0));'
  + '    col += clear * (vec3(0.85, 0.9, 1.0) * st + vec3(0.025, 0.02, 0.04) * noise(g * 0.012));'
  + '  }'
  + '  col = 1.0 - exp(-col * 1.1);'
  + '  col += (hash(gl_FragCoord.xy) - 0.5) / 255.0;'
  + '  gl_FragColor = vec4(col, 1.0);'
  + '}';

let cached = null;
export function startBlackHole(container) {
  const g = glCanvas(container, QUAD_VS, FS, { antialias: false }, [960, 540]);
  if (!g) return null;
  const { gl, prog, canvas } = g;
  if (!cached) cached = table();
  const texture = (data, w, h, unit) => {
    const tx = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tx);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
    [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER].forEach(p => gl.texParameteri(gl.TEXTURE_2D, p, gl.NEAREST));
    [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T].forEach(p => gl.texParameteri(gl.TEXTURE_2D, p, gl.CLAMP_TO_EDGE));
    return tx;
  };
  const paths = texture(cached.paths, NP, NB, 0), ends = texture(cached.ends, NB, 1, 1);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const aPos = gl.getAttribLocation(prog, 'aPos');
  gl.enableVertexAttribArray(aPos);
  gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);
  const un = n => gl.getUniformLocation(prog, n);
  gl.uniform2f(un('uRes'), canvas.width, canvas.height);
  gl.uniform1i(un('uPaths'), 0);
  gl.uniform1i(un('uEnds'), 1);
  const uTime = un('uTime'), uCam = un('uCam'), uE1 = un('uE1'), uE2 = un('uE2');
  const from = Math.random() * 600;
  let running = true;
  const t0 = performance.now();
  (function frame(now) {
    if (!running) return;
    const t = from + (now - t0) / 1000;
    // The camera: just above the disc, rising and sinking a little; the
    // view turned a little, so the disc lies at a slant.
    const tilt = (84 + 3 * Math.sin(t * 0.05)) * Math.PI / 180, roll = -0.22 + 0.04 * Math.sin(t * 0.031);
    const cam = [0, -Math.sin(tilt), Math.cos(tilt)];
    let up = [-cam[2] * cam[0], -cam[2] * cam[1], 1 - cam[2] * cam[2]];
    const ul = Math.hypot(up[0], up[1], up[2]); up = up.map(x => x / ul);
    const right = [up[1] * cam[2] - up[2] * cam[1], up[2] * cam[0] - up[0] * cam[2], up[0] * cam[1] - up[1] * cam[0]];
    const c = Math.cos(roll), s = Math.sin(roll);
    gl.uniform3fv(uCam, cam);
    gl.uniform3fv(uE1, right.map((x, i) => c * x + s * up[i]));
    gl.uniform3fv(uE2, up.map((x, i) => c * x - s * right[i]));
    gl.uniform1f(uTime, t);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    requestAnimationFrame(frame);
  })(t0);
  return () => { running = false; gl.deleteTexture(paths); gl.deleteTexture(ends); g.dispose(); };
}

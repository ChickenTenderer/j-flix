// Things floating across the Pool screensaver (scenes.js), other than the
// swim ring and the leaves (which the pool's own shader draws): the rubber
// duck, and now and then a beach ball, a pool noodle, a paper boat or an
// inflatable flamingo.
// Each is a mesh made in code the first time it's needed, and drawn over the
// pool from straight above, as the pool is seen; only what's above the water,
// darker and wet just above it. Units are screen heights, x forward, y to its
// left, z up from the water. Kinds: 0 the ring, 1 duck, 2 ball, 3 noodle,
// 4 boat, 5 flamingo, 6 leaves; their shadows are the pool shader's dist().

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = a => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

// A mesh being made: points, normals, colours, triangles.
const newMesh = () => ({ pos: [], nrm: [], col: [], idx: [] });
function point(m, p, n, c) { m.pos.push(p[0], p[1], p[2]); m.nrm.push(n[0], n[1], n[2]); m.col.push(c[0], c[1], c[2]); return m.pos.length / 3 - 1; }
// A surface f(s, t) over 0..1 × 0..1, U by V pieces; its normals from its
// slopes (which way they face doesn't matter: drawn from above, the shader
// turns them up). col: a colour, or col(s, t).
function surface(m, U, V, f, col) {
  const first = m.pos.length / 3, e = 1e-3, cl = x => Math.min(Math.max(x, e), 1 - e);
  for (let v = 0; v <= V; v++) for (let u = 0; u <= U; u++) {
    const s = u / U, t = v / V, cs = cl(s), ct = cl(t);
    const n = unit(cross(sub(f(cs + e, ct), f(cs - e, ct)), sub(f(cs, ct + e), f(cs, ct - e))));
    point(m, f(s, t), n, typeof col === 'function' ? col(s, t) : col);
  }
  for (let v = 0; v < V; v++) for (let u = 0; u < U; u++) {
    const a = first + v * (U + 1) + u, b = a + U + 1;
    m.idx.push(a, b, a + 1, a + 1, b, b + 1);
  }
}
// A flat triangle (paper); with out, which way is outside: wound so that its
// front faces that way (the shader shades the inside).
function tri(m, a, b, c, col, out) {
  let n = unit(cross(sub(b, a), sub(c, a)));
  if (out && n[0] * out[0] + n[1] * out[1] + n[2] * out[2] < 0) { [b, c] = [c, b]; n = n.map(v => -v); }
  m.idx.push(point(m, a, n, col), point(m, b, n, col), point(m, c, n, col));
}
const TAU = Math.PI * 2;
const sphere = (c, r) => (s, t) => [c[0] + r[0] * Math.sin(Math.PI * t) * Math.cos(TAU * s), c[1] + r[1] * Math.sin(Math.PI * t) * Math.sin(TAU * s), c[2] + r[2] * Math.cos(Math.PI * t)];

// --- The rubber duck: smooth blends of ellipsoids (body, upturned tail,
// wings, head on its neck, broad beak), its surface found along rays from
// inside it, its normals from the shape's slope. Colours in the shader
// (DUCK below): the eyes are too small for the mesh's points.
const smin = (a, b, k) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k * 0.25; };
function ell(x, y, z, c, r) { // distance (near enough) to an ellipsoid at c with radii r
  const qx = (x - c[0]) / r[0], qy = (y - c[1]) / r[1], qz = (z - c[2]) / r[2];
  const k0 = Math.hypot(qx, qy, qz), k1 = Math.hypot(qx / r[0], qy / r[1], qz / r[2]);
  return k1 > 0 ? k0 * (k0 - 1) / k1 : -Math.min(r[0], r[1], r[2]);
}
const BEAK = { c: [0.071, 0, 0.078], r: [0.024, 0.022, 0.009] };
const HEAD = { c: [0.034, 0, 0.087], r: 0.034 };
function duckShape(x, y, z) {
  let d = ell(x, y, z, [0, 0, 0.018], [0.07, 0.052, 0.042]);                 // body
  d = smin(d, ell(x, y, z, [-0.062, 0, 0.05], [0.026, 0.015, 0.024]), 0.025); // the tail, turned up
  d = smin(d, ell(x, Math.abs(y), z, [-0.008, 0.038, 0.038], [0.036, 0.016, 0.02]), 0.012); // wings
  d = smin(d, Math.hypot(x - HEAD.c[0], y, z - HEAD.c[2]) - HEAD.r, 0.026);  // head, on its neck
  return smin(d, ell(x, y, z, BEAK.c, BEAK.r), 0.006);
}
function duck() {
  const m = newMesh(), U = 96, V = 64, O = [0.005, 0, 0.055];
  for (let v = 0; v <= V; v++) for (let u = 0; u <= U; u++) {
    const ph = Math.PI * v / V, th = TAU * u / U;
    const d = [Math.sin(ph) * Math.cos(th), Math.sin(ph) * Math.sin(th), Math.cos(ph)];
    const at = t => duckShape(O[0] + d[0] * t, O[1] + d[1] * t, O[2] + d[2] * t);
    let t = 0.16;
    while (t > 0 && at(t) > 0) t -= 0.002; // in from outside to the outermost surface
    let lo = t, hi = t + 0.002;
    for (let k = 0; k < 10; k++) { const mid = (lo + hi) / 2; if (at(mid) > 0) hi = mid; else lo = mid; }
    const x = O[0] + d[0] * lo, y = O[1] + d[1] * lo, z = O[2] + d[2] * lo, e = 0.0005;
    point(m, [x, y, z], unit([duckShape(x + e, y, z) - duckShape(x - e, y, z), duckShape(x, y + e, z) - duckShape(x, y - e, z), duckShape(x, y, z + e) - duckShape(x, y, z - e)]), [1, 0.8, 0.04]);
  }
  for (let v = 0; v < V; v++) for (let u = 0; u < U; u++) {
    const a = v * (U + 1) + u, b = a + U + 1;
    m.idx.push(a, b, a + 1, a + 1, b, b + 1);
  }
  return m;
}

// --- A beach ball, half in the water; its panels are coloured in the
// shader, so they stay sharp as it rolls.
function ball() { const m = newMesh(); surface(m, 48, 32, sphere([0, 0, 0.012], [0.05, 0.05, 0.05]), [1, 1, 1]); return m; }

// --- A pool noodle: a long foam tube, a little bent, low in the water, cut
// square at the ends, the hole down its middle showing there. Its colour
// comes from the shader (a different one each time); the mesh's colour
// darkens the hole.
const NOODLE = { half: 0.17, r: 0.015, hole: 0.0045, bend: 0.03 };
function noodle() {
  const m = newMesh(), { half, r, hole, bend } = NOODLE;
  const at = x => { const k = x / half, T = unit([1, -2 * bend * k / half, 0]); return { c: [x, bend * (1 - k * k), 0.004], n: [-T[1], T[0], 0] }; };
  const ring = (x, rad) => (s, t) => { const { c, n } = at(x), a = TAU * t, q = rad(s); return [c[0] + q * Math.cos(a) * n[0], c[1] + q * Math.cos(a) * n[1], c[2] + q * Math.sin(a)]; };
  surface(m, 72, 20, (s, t) => ring(-half + 2 * half * s, () => r)(0, t), [1, 1, 1]);
  [-1, 1].forEach(e => {
    surface(m, 3, 20, (s, t) => ring(e * half, q => hole + (r - hole) * q)(s, t), [1, 1, 1]);   // the cut end
    surface(m, 2, 12, (s, t) => ring(e * (half - 0.012 * s), () => hole)(0, t), [0.35, 0.35, 0.35]); // into the hole
  });
  return m;
}

// --- A folded paper boat, from a newspaper: two flat walls from a short
// keel up to a long rim, meeting at tall points at either end and bowed
// apart in the middle, so it's open there, and the two-ply sail standing up
// out of the middle. Flat faces, sharp folds; the print in the shader.
function boat() {
  const m = newMesh(), paper = [0.92, 0.91, 0.87], f = 0.006;
  const E = [[-0.082, 0, 0.05], [0.082, 0, 0.05]];
  [-1, 1].forEach(y => {
    const A = [-0.03, y * 0.03, 0.036], B = [0.03, y * 0.03, 0.036], K0 = [-0.036, y * 0.006, f], K1 = [0.036, y * 0.006, f];
    const out = [0, y, -0.3];
    tri(m, E[0], A, K0, paper, out); tri(m, A, B, K1, paper, out); tri(m, A, K1, K0, paper, out); tri(m, B, E[1], K1, paper, out);
  });
  [0, 1].forEach(i => { const x = i ? 0.036 : -0.036; tri(m, E[i], [x, 0.006, f], [x, -0.006, f], paper, [i ? 1 : -1, 0, 0]); });
  tri(m, [-0.036, 0.006, f], [0.036, 0.006, f], [0.036, -0.006, f], paper, [0, 0, -1]); tri(m, [-0.036, 0.006, f], [0.036, -0.006, f], [-0.036, -0.006, f], paper, [0, 0, -1]);
  const top = [0, 0, 0.1];
  [-1, 1].forEach(y => tri(m, [-0.032, y * 0.005, 0.016], [0.032, y * 0.005, 0.016], top, paper, [0, y, 0]));
  return m;
}

// --- An inflatable flamingo: a plain pink ring with a small tail raised
// behind, and a thick neck rising from its front and curling over, so the
// head hangs forward, eyes either side, the beak pointing down, cream
// with a big black tip.
function flamingo() {
  const m = newMesh(), R = 0.08, a0 = 0.03, pink = [1, 0.5, 0.64];
  const bump = (u, at, w) => { const d = Math.atan2(Math.sin(u - at), Math.cos(u - at)); return Math.exp(-(d / w) * (d / w)); };
  const tail = u => bump(u, Math.PI, 0.3);
  surface(m, 96, 24, (s, t) => {
    const u = TAU * s, v = TAU * t, a = a0 + 0.004 * tail(u), r = R + a * Math.cos(v);
    return [r * Math.cos(u), r * Math.sin(u), 0.008 + a * Math.sin(v) + 0.018 * tail(u)];
  }, pink);
  // A tube along a curve in the x-z plane (centre(s) gives x, 0, z).
  const tube = (centre, radius) => (s, t) => {
    const c = centre(s), c2 = centre(Math.min(s + 0.01, 1)), c1 = centre(Math.max(s - 0.01, 0));
    const T = unit([c2[0] - c1[0], 0, c2[2] - c1[2]]), N = [-T[2], 0, T[0]], r = radius(s);
    return [c[0] + r * Math.cos(TAU * t) * N[0], r * Math.sin(TAU * t), c[2] + r * Math.cos(TAU * t) * N[2]];
  };
  const P = [[0.072, 0.03], [0.07, 0.17], [0.16, 0.22], [0.165, 0.15]];
  const bez = t => [0, 1].map(k => (1 - t) ** 3 * P[0][k] + 3 * (1 - t) ** 2 * t * P[1][k] + 3 * (1 - t) * t * t * P[2][k] + t ** 3 * P[3][k]);
  surface(m, 36, 18, tube(s => { const b = bez(s); return [b[0], 0, b[1]]; }, s => 0.025 - 0.006 * s), pink);
  surface(m, 20, 16, sphere([0.17, 0, 0.142], [0.033, 0.028, 0.033]), pink);
  [-1, 1].forEach(side => surface(m, 8, 6, sphere([0.18, side * 0.026, 0.153], [0.005, 0.004, 0.005]), [0.04, 0.03, 0.03]));
  surface(m, 16, 12, tube(s => [0.186 + 0.03 * s, 0, 0.122 - 0.038 * s], s => 0.02 - 0.009 * s),
    s => (s > 0.3 ? [0.06, 0.05, 0.05] : [1, 0.86, 0.68]));
  return m;
}

const MAKERS = { 1: duck, 2: ball, 3: noodle, 4: boat, 5: flamingo };
export const DUCK_SIZE = 0.7; // the duck, scaled on the screen: about half the ring's width long
const SIZE = { 1: DUCK_SIZE, 4: 1.6 };
const LIFT = { 4: 0.02 }; // the boat, lying over on its side, sits that much higher (screen heights) // the boat, bigger than a real one, to be seen

const VS = 'attribute vec3 aPos, aNrm, aCol; uniform vec3 uAt; uniform vec3 uRock; uniform float uSize;' // uAt: x, y on the screen, its heading; uRock: pitch, roll, lift
  + 'varying vec3 vN, vL, vC; varying float vZ;'
  + 'vec3 turn(vec3 p) {'
  + '  float c = cos(uRock.x), s = sin(uRock.x); p = vec3(c * p.x + s * p.z, p.y, -s * p.x + c * p.z);' // pitch
  + '  c = cos(uRock.y); s = sin(uRock.y); p = vec3(p.x, c * p.y - s * p.z, s * p.y + c * p.z);'        // roll
  + '  c = cos(uAt.z); s = sin(uAt.z); return vec3(c * p.x - s * p.y, s * p.x + c * p.y, p.z); }'
  + 'void main() {'
  + '  vL = aPos; vC = aCol; vec3 p = turn(aPos * uSize); p.z += uRock.z; vN = turn(aNrm); vZ = p.z;'
  + '  gl_Position = vec4((uAt.x + p.x) / 0.8889 - 1.0, (uAt.y + p.y) * 2.0 - 1.0, -p.z * 4.0, 1.0);'
  + '}';
const eye = [HEAD.c[0] + HEAD.r * 0.62, HEAD.r * 0.6, HEAD.c[2] + HEAD.r * 0.5]; // on the duck's head, a little forward and up
const v3 = a => 'vec3(' + a.map(n => n.toFixed(4)).join(', ') + ')';
const FS = 'precision mediump float; varying vec3 vN, vL, vC; varying float vZ; uniform float uKind; uniform vec3 uTint;'
  + 'const vec3 SUN = vec3(-0.4056, 0.507, 0.7605);'
  + 'void main() {'
  + '  if (vZ < 0.0) discard;' // under the water
  + '  vec3 n = normalize(vN); if (n.z < 0.0) n = -n;' // seen from above, whichever way the mesh made it
  + '  vec3 base = vC; float shine = 0.6;'
  + '  if (uKind < 1.5) {' // the duck: orange beak, white eyes with black middles
  + '    vec3 b = (vL - ' + v3(BEAK.c) + ') / ' + v3(BEAK.r.map(r => r * 1.15)) + ';'
  + '    if (dot(b, b) < 1.0) base = vec3(1.0, 0.5, 0.06);'
  + '    float e = length(vec3(vL.x, abs(vL.y), vL.z) - ' + v3(eye) + ');'
  + '    base = mix(base, vec3(0.97), smoothstep(0.0085, 0.0072, e));'
  + '    base = mix(base, vec3(0.02), smoothstep(0.0052, 0.0044, e));'
  + '  } else if (uKind < 2.5) {' // the ball: six panels round it, white caps where they meet
  + '    float k = floor(fract(atan(vL.y, vL.x) / 6.2832 + 1.0) * 6.0);'
  + '    base = k < 0.5 ? vec3(0.9, 0.12, 0.1) : k < 1.5 ? vec3(0.97) : k < 2.5 ? vec3(1.0, 0.8, 0.1) : k < 3.5 ? vec3(0.97) : k < 4.5 ? vec3(0.1, 0.4, 0.9) : vec3(0.97);'
  + '    if (abs(vL.z - 0.012) > 0.044) base = vec3(0.97);'
  + '  } else if (uKind < 3.5) { base = uTint * vC; shine = 0.15; }' // foam: hardly any shine
  + '  else if (uKind < 4.5) {' // newspaper: columns of lines of print, words with gaps, now and then a headline
  + '    vec2 p = vec2(vL.x, vL.z + abs(vL.y)) / 0.006; float row = floor(p.y), fy = fract(p.y), cx = fract(p.x / 6.0);'
  + '    float head = step(0.8, fract(sin(floor(p.x / 6.0) * 2.1 + floor(row / 5.0) * 1.3) * 43.76));'
  + '    float word = step(0.25, fract(sin(floor(p.x * (0.55 - 0.3 * head)) * 1.7 + row * 0.9) * 43.76));'
  + '    float line = head > 0.5 ? smoothstep(0.0, 0.12, fy) * smoothstep(1.0, 0.88, fy) : smoothstep(0.2, 0.35, fy) * smoothstep(0.8, 0.65, fy);'
  + '    base *= 1.0 - (0.2 + 0.12 * head) * line * word * step(cx, 0.93);'
  + '    if (!gl_FrontFacing) base *= (0.48 + 0.37 * smoothstep(0.0, 0.05, vL.z)) * (0.7 + 0.3 * smoothstep(0.004, 0.018, abs(vL.y)));' // inside the hull: in shadow, darker down in it and by the sail's foot
  + '    shine = 0.04; }'
  + '  float spec = pow(max(dot(n, normalize(SUN + vec3(0.0, 0.0, 1.0))), 0.0), 60.0);'
  + '  vec3 shade = uKind > 3.5 && uKind < 4.5 ? vec3(0.78, 0.77, 0.74) : uKind > 4.5 && uKind < 5.5 ? vec3(0.72, 0.5, 0.56) : vec3(0.6, 0.45, 0.28);' // warm shadows for plastic, rosy for the flamingo, grey for paper
  + '  vec3 col = base * (mix(shade, vec3(1.15), max(dot(n, SUN), 0.0)) + 0.12 * n.z) + shine * spec;' // and a little sky from above
  + '  col *= 0.7 + 0.3 * smoothstep(0.0, 0.008, vZ);' // wet at the waterline
  + '  gl_FragColor = vec4(col, 1.0);'
  + '}';

// The floaters for this GL context: draw(kind, x, y, heading, pitch, roll,
// tint, size) on top of what's there (its mesh made the first time), dispose()
// frees them.
export function makeFloaters(gl, program) {
  const prog = program(gl, VS, FS);
  const at = n => gl.getAttribLocation(prog, n), un = n => gl.getUniformLocation(prog, n);
  const aPos = at('aPos'), aNrm = at('aNrm'), aCol = at('aCol');
  const uAt = un('uAt'), uRock = un('uRock'), uSize = un('uSize'), uKind = un('uKind'), uTint = un('uTint');
  const made = {};
  const upload = kind => {
    const m = MAKERS[kind]();
    const buf = (data, type) => { const b = gl.createBuffer(); gl.bindBuffer(type, b); gl.bufferData(type, data, gl.STATIC_DRAW); return b; };
    return {
      bufs: [[aPos, buf(new Float32Array(m.pos), gl.ARRAY_BUFFER)], [aNrm, buf(new Float32Array(m.nrm), gl.ARRAY_BUFFER)], [aCol, buf(new Float32Array(m.col), gl.ARRAY_BUFFER)]],
      idx: buf(new Uint16Array(m.idx), gl.ELEMENT_ARRAY_BUFFER), count: m.idx.length,
    };
  };
  return {
    draw(kind, x, y, heading, pitch, roll, tint, size) {
      if (!MAKERS[kind]) return;
      const mesh = made[kind] || (made[kind] = upload(kind));
      gl.useProgram(prog);
      mesh.bufs.forEach(([a, b]) => { gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a, 3, gl.FLOAT, false, 0, 0); });
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, mesh.idx);
      gl.uniform3f(uAt, x, y, heading);
      gl.uniform3f(uRock, pitch, roll, LIFT[kind] || 0);
      gl.uniform1f(uSize, (SIZE[kind] || 1) * (size || 1));
      gl.uniform1f(uKind, kind);
      gl.uniform3fv(uTint, tint || [1, 1, 1]);
      gl.enable(gl.DEPTH_TEST);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.drawElements(gl.TRIANGLES, mesh.count, gl.UNSIGNED_SHORT, 0);
      gl.disable(gl.DEPTH_TEST);
      gl.disableVertexAttribArray(aNrm); gl.disableVertexAttribArray(aCol);
    },
    dispose() {
      Object.values(made).forEach(m => { m.bufs.forEach(([, b]) => gl.deleteBuffer(b)); gl.deleteBuffer(m.idx); });
      gl.deleteProgram(prog);
    },
  };
}

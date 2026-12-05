/* Background: a full-screen shader colored from the current palette, reacting to audio and
 * the mouse. There are several styles (silk ribbons, aurora, bloom, waves, nebula, gradient);
 * each is its own small program, compiled the first time it is chosen. All of them share the
 * same inputs and the same finishing pass (zoom, direction, brightness, saturation, contrast,
 * vignette, grain). */
window.Flow = (function () {
  'use strict';

  var VERT = '#version 300 es\n' +
    'in vec2 aPos;\n' +
    'void main(){ gl_Position = vec4(aPos, 0.0, 1.0); }\n';

  var HEAD = [
    '#version 300 es',
    'precision highp float;',
    'uniform vec2 uRes;',
    'uniform float uTime;',
    'uniform vec3 uBg, uC1, uC2, uC3, uC4;',
    'uniform float uBass, uHigh, uWarp, uGrain;',
    'uniform vec3 uMouse;',      // xy: position (aspect units), z: force
    'uniform vec2 uMVel;',
    'uniform float uScale, uBright, uSat, uContrast, uVig;',
    'uniform vec2 uRot;',        // cos, sin of the pattern's rotation
    'out vec4 outColor;',

    'float hash1(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }',
    'vec2 hash2(vec2 p){',
    '  p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));',
    '  return -1.0 + 2.0 * fract(sin(p) * 43758.5453123);',
    '}',
    'float gnoise(vec2 p){',
    '  vec2 i = floor(p), f = fract(p);',
    '  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);',
    '  return mix(mix(dot(hash2(i), f), dot(hash2(i + vec2(1.0, 0.0)), f - vec2(1.0, 0.0)), u.x),',
    '             mix(dot(hash2(i + vec2(0.0, 1.0)), f - vec2(0.0, 1.0)), dot(hash2(i + vec2(1.0, 1.0)), f - vec2(1.0, 1.0)), u.x), u.y);',
    '}',
    'float fbm(vec2 p){',
    '  float a = 0.5, s = 0.0;',
    '  mat2 m = mat2(0.8, -0.6, 0.6, 0.8);',
    '  for (int i = 0; i < 4; i++) { s += a * gnoise(p); p = m * p * 2.03 + 11.7; a *= 0.5; }',
    '  return s;',
    '}',
    'float band(float x, float sharp){ return pow(0.5 + 0.5 * sin(x), sharp); }'
  ].join('\n');

  /* Each style: vec3 scene(vec2 p, float t) with p in aspect units (y = -0.5 .. 0.5). */
  var STYLES = {
    // Long silk ribbons: a domain-warped noise field drawn as bands, with a sheen.
    silk: [
      'vec3 scene(vec2 p, float t){',
      '  float cs = cos(-0.5), sn = sin(-0.5);',
      '  vec2 s = mat2(cs, -sn, sn, cs) * p;',
      '  s *= vec2(0.26, 0.9);',                        // stretch into long silk strands
      '  float amp = uWarp * (1.0 + 0.45 * uBass);',

      '  vec2 q = vec2(fbm(s * 1.1 + vec2(0.0, t * 0.11)), fbm(s * 1.1 + vec2(4.7, 1.9 - t * 0.09)));',
      '  vec2 sr = s * 1.2 + q * 1.5 * amp;',
      '  vec2 r = vec2(fbm(sr + vec2(1.7, 9.2) + t * 0.06), fbm(sr + vec2(8.3, 2.8) - t * 0.05));',
      '  float f = fbm(s * 1.0 + r * 1.7 * amp + vec2(t * 0.03, 0.0));',
      '  float ph = f * 1.5 + r.x * 0.8 + q.y * 0.4;',

      '  float m1 = smoothstep(-0.04, 0.22, q.x);',
      '  float m2 = smoothstep(-0.02, 0.24, q.y);',
      '  float m3 = smoothstep(-0.02, 0.22, r.y);',
      '  float m4 = smoothstep(0.00, 0.26, -q.x + r.x);',
      '  float swell = 0.86 + 0.28 * uBass;',

      '  vec3 col = uBg;',
      '  col = mix(col, uC1, band(ph * 6.0, 4.0) * m1 * 0.92 * swell);',
      '  col = mix(col, uC2, band(ph * 5.0 + 2.1, 5.0) * m2 * 0.85 * swell);',
      '  col = mix(col, uC3, band(ph * 9.0 + 4.0, 8.0) * m3 * 0.80 * swell);',
      '  col = mix(col, uC4, band(ph * 15.0 + 1.0, 18.0) * m4 * 0.90);',

      // Silk sheen from the field gradient.
      '  vec2 gr = vec2(dFdx(ph), dFdy(ph)) * uRes.y * 0.045;',
      '  vec3 n = normalize(vec3(-gr, 1.0));',
      '  float lit = dot(n, normalize(vec3(0.35, 0.55, 0.76)));',
      '  col *= 0.895 + 0.14 * lit;',
      '  float spec = pow(max(dot(n, normalize(vec3(0.2, 0.4, 0.9))), 0.0), 40.0);',
      '  col += spec * 0.05 * (1.0 + uHigh * 1.5);',
      '  return col;',
      '}'
    ],

    // Four curtains of light: a sharp wavy foot, vertical streaks, a long fade upward.
    aurora: [
      'vec3 scene(vec2 p, float t){',
      '  vec3 C[4] = vec3[4](uC1, uC2, uC3, uC4);',
      '  vec3 col = uBg;',
      '  for (int i = 0; i < 4; i++) {',
      '    float fi = float(i);',
      '    float w = fbm(vec2(p.x * 0.8 + fi * 4.3, t * 0.06 + fi * 1.7));',
      '    float y = p.y - (-0.36 + 0.19 * fi + w * 0.6 * uWarp);',
      '    float ray = 0.5 + 0.5 * gnoise(vec2(p.x * 9.0 + w * 6.0 + fi * 9.0, t * 0.12 + fi * 2.0));',
      '    ray = mix(1.0, ray * ray * 1.6, 0.8);',
      '    float body = smoothstep(-0.05, 0.03, y) * exp(-max(y, 0.0) * (4.6 - fi * 0.3));',
      '    float a = body * ray * (0.8 + 0.5 * uBass);',
      '    col = mix(col, C[i], clamp(a, 0.0, 1.0) * (0.9 - 0.12 * fi));',
      '  }',
      '  return col;',
      '}'
    ],

    // Four large soft lights that drift and blend into each other.
    bloom: [
      'vec3 scene(vec2 p, float t){',
      '  vec3 C[4] = vec3[4](uC1, uC2, uC3, uC4);',
      '  vec3 col = uBg;',
      '  vec2 wob = vec2(fbm(p * 0.9 + vec2(0.0, t * 0.05)), fbm(p * 0.9 + vec2(5.2, -t * 0.045))) * 0.4 * uWarp;',
      '  for (int i = 0; i < 4; i++) {',
      '    float fi = float(i);',
      '    vec2 c = vec2(sin(t * (0.090 + 0.023 * fi) + fi * 2.4) * 0.72, cos(t * (0.074 + 0.019 * fi) + fi * 1.7) * 0.36);',
      '    vec2 d = p + wob - c;',
      '    float a = exp(-dot(d, d) * (3.4 - 1.2 * uBass - 0.4 * fi));',
      '    col = mix(col, C[i], a * 0.88);',
      '  }',
      '  return col;',
      '}'
    ],

    // Layered dunes of color, back to front, each with a thin light on its crest.
    waves: [
      'vec3 scene(vec2 p, float t){',
      '  vec3 C[4] = vec3[4](uC1, uC2, uC3, uC4);',
      '  vec3 col = uBg;',
      '  float amp = uWarp * (1.0 + 0.6 * uBass);',
      '  for (int i = 0; i < 5; i++) {',
      '    float fi = float(i);',
      '    float h = 0.30 - fi * 0.16 + amp * (0.075 * sin(p.x * (1.7 + fi * 0.45) + t * (0.16 + fi * 0.05) + fi * 1.9)',
      '      + 0.11 * fbm(vec2(p.x * 1.3 + fi * 5.0, t * 0.07 + fi * 3.0)));',
      '    float below = h - p.y;',
      '    float a = smoothstep(-0.003, 0.003, below);',
      '    vec3 c = C[i % 4];',
      '    vec3 body = mix(c, mix(c, uBg, 0.55), clamp(below * 2.4, 0.0, 1.0));',
      '    col = mix(col, body, a * 0.94);',
      '    col += C[3] * exp(-abs(below) * 260.0) * 0.10 * (1.0 + 1.5 * uHigh);',
      '  }',
      '  return col;',
      '}'
    ],

    // Clouds of color with dark lanes, and stars that twinkle.
    nebula: [
      'vec3 scene(vec2 p, float t){',
      '  vec2 q = p * 1.25;',
      '  vec2 w = vec2(fbm(q * 0.8 + vec2(t * 0.020, 0.0)), fbm(q * 0.8 + vec2(5.2, -t * 0.017)));',
      '  float n1 = fbm(q + w * 1.8 * uWarp + vec2(0.0, t * 0.012));',
      '  float n2 = fbm(q * 1.7 - w * 1.4 * uWarp + vec2(7.3, t * 0.02));',
      '  float n3 = fbm(q * 2.6 + vec2(n1, n2) * 1.2 + 3.1);',
      '  vec3 col = uBg;',
      '  col = mix(col, uC1, smoothstep(-0.10, 0.42, n1) * 0.70);',
      '  col = mix(col, uC2, smoothstep(0.02, 0.46, n2) * 0.62 * (0.9 + 0.3 * uBass));',
      '  col = mix(col, uC3, smoothstep(0.10, 0.45, n3) * smoothstep(-0.1, 0.3, n1) * 0.55);',
      '  col = mix(col, uBg * 0.6, smoothstep(0.05, 0.40, -n1 - n2 * 0.5) * 0.55);',
      '  vec2 g = p * 46.0;',
      '  vec2 id = floor(g), f = fract(g) - 0.5;',
      '  float h = hash1(id);',
      '  vec2 o = (vec2(hash1(id + 17.0), hash1(id + 43.0)) - 0.5) * 0.7;',
      '  float tw = 0.6 + 0.4 * sin(t * (0.8 + h * 2.0) + h * 40.0);',
      '  float star = step(0.86, h) * smoothstep(0.11 * (0.4 + fract(h * 7.0)), 0.0, length(f - o)) * tw;',
      '  col += uC4 * star * (0.55 + uHigh);',
      '  return col;',
      '}'
    ],

    // The calm one: a wide diagonal gradient that breathes slowly.
    gradient: [
      'vec3 scene(vec2 p, float t){',
      '  float w = fbm(p * 0.6 + vec2(t * 0.03, -t * 0.02)) * 0.5 * uWarp;',
      '  float g = p.y * 0.75 + p.x * 0.28 + w + 0.5;',
      '  vec3 col = mix(uC1, uBg, smoothstep(0.0, 0.55, g));',
      '  col = mix(col, uC2, smoothstep(0.45, 1.05, g) * 0.8);',
      '  vec2 d = p - vec2(0.45 * sin(t * 0.05), 0.28 + 0.1 * cos(t * 0.04));',
      '  col = mix(col, uC3, exp(-dot(d, d) * 2.0) * 0.35 * (1.0 + 0.5 * uBass));',
      '  return col;',
      '}'
    ]
  };

  var MAIN = [
    'void main(){',
    '  vec2 p = (gl_FragCoord.xy - 0.5 * uRes) / uRes.y;',
    '  vec2 d = p - uMouse.xy;',
    '  float g = exp(-dot(d, d) * 7.0) * uMouse.z;',
    '  p += vec2(-d.y, d.x) * g * 0.9 + uMVel * g * 0.35;',
    '  p = mat2(uRot.x, -uRot.y, uRot.y, uRot.x) * p / uScale;',
    '  vec3 col = scene(p, uTime);',
    '  col = (col - 0.5) * uContrast + 0.5;',
    '  float l = dot(col, vec3(0.2126, 0.7152, 0.0722));',
    '  col = mix(vec3(l), col, uSat) * uBright;',
    '  vec2 vc = gl_FragCoord.xy / uRes - 0.5;',
    '  col *= 1.0 - uVig * dot(vc, vc);',
    '  col += uGrain * (hash1(gl_FragCoord.xy + fract(uTime) * 91.7) - 0.5) / 128.0;',  // dither against banding
    '  outColor = vec4(max(col, 0.0), 1.0);',
    '}'
  ].join('\n');

  var UNIFORMS = ['uRes', 'uTime', 'uBg', 'uC1', 'uC2', 'uC3', 'uC4', 'uBass', 'uHigh', 'uWarp', 'uGrain', 'uMouse', 'uMVel',
    'uScale', 'uBright', 'uSat', 'uContrast', 'uVig', 'uRot'];

  var canvas, gl, vs, progs = {}, cur = null, style = 'silk';
  var ready = false;
  var quality = 0.5;
  var fadeSecs = 2.2;
  var flowTime = Math.random() * 100;

  var pal = {
    from: null,
    to: null,
    cur: { bg: [0.92, 0.91, 0.89], c: [[0.1, 0.13, 0.19], [0.46, 0.63, 0.8], [0.94, 0.69, 0.53], [0.77, 0.79, 0.84]] },
    t: 1
  };

  var mouse = { tx: 0, ty: 0, x: 0, y: 0, vx: 0, vy: 0, force: 0, enabled: true };

  function compile(type, src) {
    var sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      console.error('Shader error:', gl.getShaderInfoLog(sh));
      return null;
    }
    return sh;
  }

  /* The program of one style (null when it does not compile). */
  function program(name) {
    if (name in progs) return progs[name];
    progs[name] = null;
    var fs = compile(gl.FRAGMENT_SHADER, HEAD + '\n' + STYLES[name].join('\n') + '\n' + MAIN);
    if (!fs) return null;
    var prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.bindAttribLocation(prog, 0, 'aPos');             // the same vertex buffer serves every style
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      console.error('Link error (' + name + '):', gl.getProgramInfoLog(prog));
      return null;
    }
    var uni = {};
    UNIFORMS.forEach(function (n) { uni[n] = gl.getUniformLocation(prog, n); });
    return (progs[name] = { prog: prog, uni: uni });
  }

  function setStyle(name) {
    if (!STYLES[name]) name = 'silk';
    style = name;
    if (!gl) return;
    var p = program(name) || program('silk');
    if (!p) return;
    cur = p;
    gl.useProgram(p.prog);
  }

  function init(cv) {
    canvas = cv;
    gl = canvas.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'high-performance' });
    if (!gl) return false;
    vs = compile(gl.VERTEX_SHADER, VERT);
    if (!vs) return false;
    var buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    setStyle(style);
    if (!cur) return false;

    window.addEventListener('resize', resize);
    window.addEventListener('mousemove', function (e) {
      var h = window.innerHeight || 1;
      mouse.tx = (e.clientX - window.innerWidth / 2) / h;
      mouse.ty = -(e.clientY - window.innerHeight / 2) / h;
    });
    resize();
    ready = true;
    return true;
  }

  function resize() {
    if (!canvas) return;
    var dpr = window.devicePixelRatio || 1;
    var w = Math.max(64, Math.round(window.innerWidth * dpr * quality));
    var h = Math.max(64, Math.round(window.innerHeight * dpr * quality));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    if (gl) gl.viewport(0, 0, w, h);
  }

  function setQuality(q) {
    quality = Math.min(1, Math.max(0.2, q || 0.5));
    resize();
  }

  function to01(c) { return [c[0] / 255, c[1] / 255, c[2] / 255]; }
  function copyPal(p) { return { bg: p.bg.slice(), c: p.c.map(function (x) { return x.slice(); }) }; }

  /* bg and accents are [r,g,b] 0..255. Crossfades from whatever is on screen now. */
  function setPalette(bg, accents, instant) {
    pal.from = copyPal(pal.cur);
    pal.to = { bg: to01(bg), c: accents.slice(0, 4).map(to01) };
    pal.t = instant ? 1 : 0;
    if (instant) pal.cur = copyPal(pal.to);
  }

  function lerp3(a, b, t) { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; }
  function opt(v, fallback) { return typeof v === 'number' && isFinite(v) ? v : fallback; }

  /* state: { bass, mid, high, energy } all 0..1
     opts: { intensity, speed, mouse, grain, bgScale, bgAngle (degrees), bright, sat, contrast, vig } */
  function frame(dt, state, opts) {
    if (!ready) return;

    if (pal.t < 1 && pal.to) {
      pal.t = Math.min(1, pal.t + dt / fadeSecs);
      var e = pal.t * pal.t * (3 - 2 * pal.t);
      pal.cur.bg = lerp3(pal.from.bg, pal.to.bg, e);
      for (var i = 0; i < 4; i++) pal.cur.c[i] = lerp3(pal.from.c[i], pal.to.c[i], e);
    }

    flowTime += dt * opts.speed * (0.75 + 0.9 * state.energy);

    // Mouse: follow with lag; force rises with movement and decays at rest.
    var k = 1 - Math.exp(-dt * 5);
    var dx = mouse.tx - mouse.x, dy = mouse.ty - mouse.y;
    mouse.x += dx * k;
    mouse.y += dy * k;
    mouse.vx += (dx - mouse.vx) * k;
    mouse.vy += (dy - mouse.vy) * k;
    var targetForce = opts.mouse ? Math.min(1, Math.sqrt(dx * dx + dy * dy) * 6) : 0;
    mouse.force += (targetForce - mouse.force) * (1 - Math.exp(-dt * (targetForce > mouse.force ? 8 : 1.2)));

    var uni = cur.uni, ang = opt(opts.bgAngle, 0) * Math.PI / 180;
    gl.uniform2f(uni.uRes, canvas.width, canvas.height);
    gl.uniform1f(uni.uTime, flowTime);
    gl.uniform3fv(uni.uBg, pal.cur.bg);
    gl.uniform3fv(uni.uC1, pal.cur.c[0]);
    gl.uniform3fv(uni.uC2, pal.cur.c[1]);
    gl.uniform3fv(uni.uC3, pal.cur.c[2]);
    gl.uniform3fv(uni.uC4, pal.cur.c[3]);
    gl.uniform1f(uni.uBass, state.bass);
    gl.uniform1f(uni.uHigh, state.high);
    gl.uniform1f(uni.uWarp, opts.intensity);
    gl.uniform1f(uni.uGrain, opt(opts.grain, 1));
    gl.uniform3f(uni.uMouse, mouse.x, mouse.y, mouse.force);
    gl.uniform2f(uni.uMVel, mouse.vx, mouse.vy);
    gl.uniform1f(uni.uScale, Math.max(0.2, opt(opts.bgScale, 1)));
    gl.uniform2f(uni.uRot, Math.cos(ang), Math.sin(ang));
    gl.uniform1f(uni.uBright, opt(opts.bright, 1));
    gl.uniform1f(uni.uSat, opt(opts.sat, 1));
    gl.uniform1f(uni.uContrast, opt(opts.contrast, 1));
    gl.uniform1f(uni.uVig, opt(opts.vig, 0.22));
    var live = window.cosmoLiveAreas;
    if (!live) { gl.drawArrays(gl.TRIANGLES, 0, 3); return; }
    // Preserve panoramic coordinates but shade only the running monitors.
    gl.enable(gl.SCISSOR_TEST);
    for (var i = 0; i < live.rects.length; i++) {
      var r = live.rects[i], sx = canvas.width / live.w, sy = canvas.height / live.h;
      var x = Math.floor(r[0] * sx), y = Math.floor((live.h - r[3]) * sy);
      gl.scissor(x, y, Math.ceil(r[2] * sx) - x, Math.ceil((live.h - r[1]) * sy) - y);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    gl.disable(gl.SCISSOR_TEST);
  }

  return {
    init: init, frame: frame, setPalette: setPalette, setQuality: setQuality, setStyle: setStyle,
    styles: Object.keys(STYLES),
    setFade: function (s) { fadeSecs = Math.max(0.05, s); }
  };
})();

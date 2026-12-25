// Show mode: a 3D view that plays the creation. The honeycomb becomes neon hex
// pillars; playheads are glowing orbs hopping from cell to cell; every note
// fires a rocket from its cell (higher notes fly higher) that bursts into sparks;
// drums shake the floor. Bloom, rims and stars follow the audio level and the
// bass. The camera alternates between an orbiting overview and following one
// playhead at a time.
//
// Voice cells (reached by the singing voice) stand taller with a halo, and
// their syllables float above them; a sung syllable flares, rises from its
// cell, and joins the lyric line at the bottom of the screen.
//
// The sequencer feeds it the same events it draws in 2D (enter/end/drum) plus
// note-ons, at their audio time. three.js is vendored (web/vendor/three.js).

import {
  WebGLRenderer, Scene, PerspectiveCamera, Color, FogExp2, Vector2, Vector3, Object3D,
  InstancedMesh, CylinderGeometry, CircleGeometry, RingGeometry, SphereGeometry, PlaneGeometry,
  MeshStandardMaterial, MeshBasicMaterial, ShaderMaterial, HemisphereLight, DirectionalLight,
  BufferGeometry, BufferAttribute, Points, Mesh, AdditiveBlending, DoubleSide, ACESFilmicToneMapping,
  SRGBColorSpace, InstancedBufferAttribute, DynamicDrawUsage,
  EffectComposer, RenderPass, UnrealBloomPass, OutputPass,
} from '../vendor/three.js';

const SQ3 = Math.sqrt(3);
const cellPos = (q, r) => ({ x: SQ3 * (q + r / 2), z: 1.5 * r });
const BASE_H = 0.5, START_H = 1.1, VOICE_H = 1.05;
const MAX_ORBS = 64, MAX_PARTICLES = 6000, MAX_WAVES = 24, MAX_FLOATS = 24;
const KICKS = new Set([35, 36]), SNARES = new Set([38, 39, 40]);

// the written syllable as shown: no phoneme brackets, no hyphens joining a word's parts
const showSyl = s => String(s || '').trim().replace(/^\[|\]$/g, '').replace(/^-|-$/g, '').trim();

export function createShow({ root, getCells, cellColor, isVoiceCell = () => false, cellLabel = () => '', voiceChannel = 3,
  getAnalyser, getSourceAnalysers, sourceColors, isPlaying, onPlayStop, onExit, exitLabel, getTitle }) {
  // ---- DOM -----------------------------------------------------------------
  root.innerHTML = `
    <canvas class="showcanvas"></canvas>
    <div class="showtop">
      <div class="showbrand"><img src="img/bee.svg" alt=""><span>Beequencer</span><b class="showtitle"></b></div>
      <div class="showbtns">
        <button class="showfs" title="Full screen (F)">⛶</button>
        <button class="showexit"></button>
      </div>
    </div>
    <div class="showwords"></div>
    <div class="showlyrics"></div>
    <div class="showstart"><button class="showbig">▶ Play</button><div class="showsub"></div></div>
    <div class="showbottom"><button class="showplay">▶ Play</button></div>`;
  const $r = sel => root.querySelector(sel);
  const canvas = $r('.showcanvas');
  $r('.showexit').textContent = exitLabel;
  $r('.showexit').addEventListener('click', () => onExit());
  $r('.showfs').addEventListener('click', toggleFullscreen);
  $r('.showbig').addEventListener('click', () => onPlayStop());
  $r('.showplay').addEventListener('click', () => onPlayStop());

  // ---- renderer, scene, post -------------------------------------------------
  const lowPower = matchMedia('(pointer: coarse)').matches;
  const renderer = new WebGLRenderer({ canvas, antialias: !lowPower, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, lowPower ? 1.25 : 1.75));
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.outputColorSpace = SRGBColorSpace;
  const scene = new Scene();
  const bgColor = new Color('#07060b');
  scene.background = bgColor;
  scene.fog = new FogExp2(bgColor, 0.02);
  const camera = new PerspectiveCamera(50, 1, 0.1, 1500);
  scene.add(new HemisphereLight('#bcd2ff', '#1a1208', 0.55));
  const sun = new DirectionalLight('#ffe8c0', 0.9);
  sun.position.set(20, 40, 10);
  scene.add(sun);

  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new Vector2(256, 256), 0.15, 0.5, 0.3);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());

  // ---- floor: a faint hex grid matching the cells ------------------------------
  const floorMat = new ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { uColor: { value: new Color('#ffc83d') }, uCenter: { value: new Vector2() }, uRadius: { value: 30 }, uPulse: { value: 0 } },
    vertexShader: `varying vec2 vXZ; void main(){ vec4 w = modelMatrix * vec4(position,1.0); vXZ = w.xz; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: `
      uniform vec3 uColor; uniform vec2 uCenter; uniform float uRadius; uniform float uPulse; varying vec2 vXZ;
      vec3 cubeRound(vec3 c){ vec3 r = floor(c + 0.5); vec3 d = abs(r - c);
        if (d.x > d.y && d.x > d.z) r.x = -r.y - r.z; else if (d.y > d.z) r.y = -r.x - r.z; else r.z = -r.x - r.y; return r; }
      void main(){
        float q = (0.57735 * vXZ.x - 0.33333 * vXZ.y), r = 0.66667 * vXZ.y;
        vec3 c = cubeRound(vec3(q, r, -q - r));
        vec2 ctr = vec2(1.73205 * (c.x + c.y * 0.5), 1.5 * c.y);
        vec2 l = vXZ - ctr;
        float d = max(abs(l.x), max(abs(dot(l, vec2(0.5, 0.86603))), abs(dot(l, vec2(-0.5, 0.86603)))));
        float edge = smoothstep(0.075, 0.0, 0.86603 - d);
        float fade = 1.0 - smoothstep(uRadius * 0.45, uRadius * 1.15, length(vXZ - uCenter));
        gl_FragColor = vec4(uColor * 0.6, edge * fade * (0.09 + 0.10 * uPulse));
      }`,
  });
  const floor = new Mesh(new PlaneGeometry(1, 1), floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = 0.001;
  scene.add(floor);
  // the ground: opaque, in the colour of the night, out past the aurora, so
  // the aurora's lower edge (and the stars) sink below the horizon
  const ground = new Mesh(new CircleGeometry(1, 96), new MeshBasicMaterial({ color: bgColor }));
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.02;
  scene.add(ground);

  // ---- stars ---------------------------------------------------------------------
  const starGeo = new BufferGeometry();
  const starPos = new Float32Array(1500 * 3);
  for (let i = 0; i < 1500; i++) {
    // a dome of unit size above the horizon (scaled to the world in buildCells)
    const th = Math.random() * Math.PI * 2, ph = Math.acos(0.04 + Math.random() * 0.96), rad = 1 + Math.random() * 0.5;
    starPos.set([Math.sin(ph) * Math.cos(th) * rad, Math.cos(ph) * rad, Math.sin(ph) * Math.sin(th) * rad], i * 3);
  }
  starGeo.setAttribute('position', new BufferAttribute(starPos, 3));
  const starMat = new ShaderMaterial({
    transparent: true, depthWrite: false, blending: AdditiveBlending, fog: false,
    uniforms: { uLevel: { value: 0 } },
    vertexShader: `uniform float uLevel; void main(){ vec4 mv = modelViewMatrix * vec4(position,1.0); gl_PointSize = 1.6 + uLevel * 2.5; gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform float uLevel; void main(){ float d = length(gl_PointCoord - 0.5); gl_FragColor = vec4(vec3(0.75, 0.8, 1.0) * (0.5 + uLevel), smoothstep(0.5, 0.0, d)); }`,
  });
  const stars = new Points(starGeo, starMat);
  scene.add(stars);

  // ---- aurora: soft curtains, one set per source (synth 1-3, drums) -------------------
  // Each source has three layered ribbons bent around the scene high in the
  // sky. Slow waves travel along them and the tops lean and sway; the source's
  // own audio (waveform held still like on an oscilloscope, smoothed in time and
  // along the curtain) adds folds, its level sets brightness and height. Soft
  // noise streaks, a soft lower hem and long faded ends smear it out.
  const WAVE_N = 128, LAYERS = 3;
  const auroraVert = `
    uniform float uWave[${WAVE_N}]; uniform float uTime; uniform float uLevel; uniform float uRadius;
    uniform float uA0; uniform float uSpan; uniform float uBase; uniform float uHeight; uniform vec2 uCenter; uniform float uLayer;
    attribute float aU; attribute float aV;
    varying float vU; varying float vV; varying float vWave;
    float waveAt(float u) { float x = clamp(u, 0.0, 1.0) * ${WAVE_N - 1}.0; int i = int(floor(x)); int j = min(i + 1, ${WAVE_N - 1});
      return mix(uWave[i], uWave[j], fract(x)); }
    void main() {
      float t = uTime, L = uLayer;
      float w = waveAt(aU);
      vWave = w; vU = aU; vV = aV;
      float swell = 0.6 + uLevel;
      // slow waves travelling along the curtain, plus the sound's folds
      float fold = (sin(aU * 8.0 - t * 0.45 + L * 1.7) * 4.0 + sin(aU * 15.0 + t * 0.7 + L) * 2.0) * swell
                 + w * (7.0 + 9.0 * aV);
      // the top leans and sways more than the hem
      float lean = aV * aV * (6.0 * sin(aU * 4.0 + t * 0.25 + L * 2.3) + 3.0 * sin(aU * 11.0 - t * 0.5));
      float ang = uA0 + aU * uSpan + 0.05 * sin(aU * 5.0 + t * 0.15 + L);
      float rad = uRadius + fold * (0.55 + 0.6 * aV) + lean;
      float h = uBase + aV * uHeight * (0.45 + 0.8 * uLevel) * (0.78 + 0.28 * sin(aU * 6.0 - t * 0.35 + L * 1.3))
              + sin(aU * 10.0 + t * 0.6 + L) * 1.5 * (1.0 - aV);
      vec3 p = vec3(uCenter.x + cos(ang) * rad, h, uCenter.y + sin(ang) * rad);
      gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
    }`;
  const auroraFrag = `
    uniform vec3 uColor; uniform float uLevel; uniform float uTime; uniform float uLayer; uniform float uGain;
    varying float vU; varying float vV; varying float vWave;
    float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
      return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
    float fbm(vec2 p) { return 0.55 * noise(p) + 0.3 * noise(p * 2.1 + 3.1) + 0.15 * noise(p * 4.3 + 7.7); }
    void main() {
      float ends = smoothstep(0.0, 0.25, vU) * smoothstep(1.0, 0.75, vU);
      // soft vertical streaks drifting sideways, stretched upwards
      float streak = fbm(vec2(vU * 46.0 + uLayer * 11.0 + uTime * 0.12, vV * 1.3 - uTime * 0.08));
      streak = smoothstep(0.15, 0.85, streak);
      float hem = smoothstep(0.0, 0.14, vV) * exp(-vV * 2.6);     // soft bright lower edge
      float body = pow(1.0 - vV, 1.6);
      float a = ends * (0.1 + uLevel) * (0.5 + 0.7 * abs(vWave)) * (hem * 1.0 + body * streak * 0.8) * uGain;
      vec3 top = uColor * vec3(0.8, 0.75, 1.15);                  // tops drift a little towards violet
      vec3 col = mix(uColor * 1.15, top, smoothstep(0.2, 1.0, vV));
      col = mix(col, vec3(0.8, 1.0, 0.9), 0.12 * hem);
      a = min(a, 0.55);                                          // no layer burns out on its own
      gl_FragColor = vec4(col * a, a);
    }`;
  const auroraGeo = new BufferGeometry();
  {
    const SU = 300, SV = 10, pos = [], us = [], vs = [], idx = [];
    for (let i = 0; i <= SU; i++) for (let j = 0; j <= SV; j++) { pos.push(0, 0, 0); us.push(i / SU); vs.push(j / SV); }
    for (let i = 0; i < SU; i++) for (let j = 0; j < SV; j++) {
      const a = i * (SV + 1) + j, b = a + SV + 1;
      idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
    auroraGeo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
    auroraGeo.setAttribute('aU', new BufferAttribute(new Float32Array(us), 1));
    auroraGeo.setAttribute('aV', new BufferAttribute(new Float32Array(vs), 1));
    auroraGeo.setIndex(idx);
  }
  const auroras = (sourceColors || ['#ffd000', '#00f0d8', '#ff3fa4', '#ff5a1f']).map(col => {
    const wave = new Float32Array(WAVE_N);
    const layers = [];
    for (let l = 0; l < LAYERS; l++) {
      const mat = new ShaderMaterial({
        transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide, fog: false,
        uniforms: {
          uWave: { value: wave }, uTime: { value: 0 }, uLevel: { value: 0 }, uRadius: { value: 150 },
          uA0: { value: 0 }, uSpan: { value: 2.4 }, uBase: { value: 30 }, uHeight: { value: 40 }, uCenter: { value: new Vector2() },
          uColor: { value: new Color(col) }, uLayer: { value: l }, uGain: { value: [2.2, 1.5, 1.1][l] },
        },
        vertexShader: auroraVert, fragmentShader: auroraFrag,
      });
      const mesh = new Mesh(auroraGeo, mat);
      mesh.frustumCulled = false;
      scene.add(mesh);
      layers.push({ mesh, mat });
    }
    return { layers, level: 0, wave, raw: new Float32Array(WAVE_N), buf: new Float32Array(2048) };
  });
  function placeAuroras() {
    const R = bounds.world;
    auroras.forEach((a, i) => a.layers.forEach((ly, l) => {
      const u = ly.mat.uniforms;
      u.uCenter.value.set(bounds.cx, bounds.cz);
      u.uRadius.value = R * (1 + i * 0.06 + (l - 1) * 0.035);
      u.uA0.value = -Math.PI / 2 + (i - 1.5) * 1.3 - 1.6 + (l - 1) * 0.12; // spread around the sky, overlapping
      u.uSpan.value = 3.1;
      u.uBase.value = -R * 0.16 + i * 1.5 + l * 1.2;   // the lower edge sits below the horizon
      u.uHeight.value = R * (0.75 + l * 0.08);
    }));
  }
  function updateAuroras(dt) {
    const ans = getSourceAnalysers?.();
    const kT = 1 - Math.exp(-dt * 4); // smoothing in time
    auroras.forEach((a, i) => {
      const an = ans?.[i];
      let rms = 0;
      if (an) {
        const buf = a.buf.length === an.fftSize ? a.buf : (a.buf = new Float32Array(an.fftSize));
        an.getFloatTimeDomainData(buf);
        let s = 0, peak = 0;
        for (let j = 0; j < buf.length; j++) { s += buf[j] * buf[j]; peak = Math.max(peak, Math.abs(buf[j])); }
        rms = Math.sqrt(s / buf.length);
        let t0 = 0;
        for (let j = 1; j < buf.length / 2; j++) if (buf[j - 1] <= 0 && buf[j] > 0) { t0 = j; break; }
        const span = Math.min(512, buf.length - t0), per = span / WAVE_N;
        const gain = Math.min(1, peak * 5) / Math.max(peak, 0.02);
        for (let j = 0; j < WAVE_N; j++) {
          let v = 0; const from = t0 + Math.floor(j * per), to = t0 + Math.floor((j + 1) * per);
          for (let m = from; m < to; m++) v += buf[m];
          a.raw[j] = (v / Math.max(1, to - from)) * gain;
        }
      } else a.raw.fill(0);
      // smoothing along the curtain (a wide blur), then in time
      for (let j = 0; j < WAVE_N; j++) {
        let v = 0, n = 0;
        for (let m = Math.max(0, j - 5); m <= Math.min(WAVE_N - 1, j + 5); m++) { const wgt = 6 - Math.abs(m - j); v += a.raw[m] * wgt; n += wgt; }
        a.wave[j] += (v / n - a.wave[j]) * kT;
      }
      const target = Math.min(1, rms * (i === 3 ? 4.5 : 9)); // drums are loud and spiky: half as strong
      a.level += (target - a.level) * (target > a.level ? 1 - Math.exp(-dt * 5) : 1 - Math.exp(-dt * 0.9));
      for (const ly of a.layers) {
        ly.mat.uniforms.uLevel.value = a.level;
        ly.mat.uniforms.uTime.value = now;
        ly.mesh.visible = a.level > 0.01;
      }
    });
  }

  // ---- particles (rockets, sparks, trails) -----------------------------------------
  const pPos = new Float32Array(MAX_PARTICLES * 3), pCol = new Float32Array(MAX_PARTICLES * 3);
  const pSize = new Float32Array(MAX_PARTICLES), pAlpha = new Float32Array(MAX_PARTICLES);
  const pVel = new Float32Array(MAX_PARTICLES * 3), pLife = new Float32Array(MAX_PARTICLES), pMax = new Float32Array(MAX_PARTICLES);
  const pKind = new Uint8Array(MAX_PARTICLES); // 0 spark, 1 rocket (bursts at the end), 2 trail
  const pBurst = new Float32Array(MAX_PARTICLES); // rocket: spark count
  let pNext = 0;
  const pGeo = new BufferGeometry();
  for (const [name, arr, n] of [['position', pPos, 3], ['color', pCol, 3], ['size', pSize, 1], ['alpha', pAlpha, 1]]) {
    const a = new BufferAttribute(arr, n); a.setUsage(DynamicDrawUsage); pGeo.setAttribute(name, a);
  }
  const pMat = new ShaderMaterial({
    transparent: true, depthWrite: false, blending: AdditiveBlending, vertexColors: true,
    vertexShader: `attribute float size; attribute float alpha; varying vec3 vC; varying float vA;
      void main(){ vC = color; vA = alpha; vec4 mv = modelViewMatrix * vec4(position,1.0);
        gl_PointSize = size * (260.0 / -mv.z); gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `varying vec3 vC; varying float vA;
      void main(){ float d = length(gl_PointCoord - 0.5); float a = smoothstep(0.5, 0.05, d) * vA; if (a < 0.003) discard;
        gl_FragColor = vec4(vC * a * 1.4, a); }`,
  });
  const particles = new Points(pGeo, pMat);
  particles.frustumCulled = false;
  scene.add(particles);

  function spawn(x, y, z, vx, vy, vz, life, size, color, kind = 0, burst = 0) {
    const i = pNext; pNext = (pNext + 1) % MAX_PARTICLES;
    pPos.set([x, y, z], i * 3); pVel.set([vx, vy, vz], i * 3);
    pCol.set([color.r, color.g, color.b], i * 3);
    pLife[i] = life; pMax[i] = life; pSize[i] = size; pAlpha[i] = 1; pKind[i] = kind; pBurst[i] = burst;
  }
  const tmpCol = new Color();
  function sparkBurst(x, y, z, color, n, speed, life = 1.1, size = 0.35) {
    for (let k = 0; k < n; k++) {
      const u = Math.random() * 2 - 1, th = Math.random() * Math.PI * 2, s = speed * (0.5 + Math.random() * 0.6);
      const rr = Math.sqrt(1 - u * u);
      tmpCol.copy(color).offsetHSL((Math.random() - 0.5) * 0.06, 0, (Math.random() - 0.3) * 0.15);
      spawn(x, y, z, rr * Math.cos(th) * s, u * s, rr * Math.sin(th) * s, life * (0.6 + Math.random() * 0.6), size * (0.6 + Math.random() * 0.8), tmpCol);
    }
  }

  // ---- shock waves (kick) -------------------------------------------------------------
  const waves = [];
  const waveGeo = new RingGeometry(0.94, 1, 6, 1);
  waveGeo.rotateX(-Math.PI / 2);
  for (let i = 0; i < MAX_WAVES; i++) {
    const m = new Mesh(waveGeo, new MeshBasicMaterial({ color: '#ff5a1f', transparent: true, opacity: 0, blending: AdditiveBlending, depthWrite: false, side: DoubleSide, toneMapped: false }));
    m.rotation.y = Math.PI / 6;
    m.visible = false;
    scene.add(m);
    waves.push({ m, t: 0, life: 0, size: 1 });
  }
  let waveNext = 0;
  function shock(x, z, color, size, life = 0.7) {
    const w = waves[waveNext]; waveNext = (waveNext + 1) % MAX_WAVES;
    w.m.position.set(x, 0.05, z); w.m.material.color.copy(color).multiplyScalar(0.9);
    w.t = 0; w.life = life; w.size = size; w.m.visible = true;
  }

  // ---- orbs (playheads) ---------------------------------------------------------------
  const orbGeo = new SphereGeometry(0.32, 20, 14);
  const orbs = new Map(); // id -> orb
  const orbPool = [];
  for (let i = 0; i < MAX_ORBS; i++) {
    const m = new Mesh(orbGeo, new MeshBasicMaterial({ color: '#fff', toneMapped: false }));
    m.visible = false;
    scene.add(m);
    orbPool.push(m);
  }

  // ---- cells: pillars, rims and caps (instanced) ------------------------------------------
  let cellList = [], cellIndex = new Map(), cellState = [];
  let pillars = null, rims = null, caps = null, halos = null;
  const wordsEl = $r('.showwords'), lyricsEl = $r('.showlyrics');
  const bounds = { cx: 0, cz: 0, radius: 10, world: 40 };
  const floats = []; let floatNext = 0; // sung syllables rising from their cell
  const dummy = new Object3D();

  function buildCells() {
    for (const m of [pillars, rims, caps, halos]) if (m) { scene.remove(m); m.geometry.dispose(); m.material.dispose(); }
    cellList = [...getCells()];
    cellIndex = new Map(cellList.map((c, i) => [`${c.q},${c.r}`, i]));
    const n = Math.max(1, cellList.length);
    pillars = new InstancedMesh(new CylinderGeometry(0.88, 0.92, 1, 6, 1), new MeshStandardMaterial({ color: '#ffffff', metalness: 0.35, roughness: 0.55 }), n);
    const rimGeo = new RingGeometry(0.78, 0.9, 6, 1); rimGeo.rotateX(-Math.PI / 2); rimGeo.rotateY(Math.PI / 6);
    rims = new InstancedMesh(rimGeo, new MeshBasicMaterial({ color: '#ffffff', toneMapped: false, side: DoubleSide }), n);
    const capGeo = new CircleGeometry(0.8, 6); capGeo.rotateX(-Math.PI / 2); capGeo.rotateY(Math.PI / 6);
    caps = new InstancedMesh(capGeo, new MeshBasicMaterial({ color: '#ffffff', toneMapped: false }), n);
    // voice cells: a wide soft halo on the floor around the pillar
    const haloGeo = new RingGeometry(0.98, 1.22, 6, 1); haloGeo.rotateX(-Math.PI / 2); haloGeo.rotateY(Math.PI / 6);
    halos = new InstancedMesh(haloGeo, new MeshBasicMaterial({ color: '#ffffff', toneMapped: false, side: DoubleSide, transparent: true, blending: AdditiveBlending, depthWrite: false }), n);
    for (const m of [pillars, rims, caps, halos]) {
      m.instanceMatrix.setUsage(DynamicDrawUsage);
      m.instanceColor = new InstancedBufferAttribute(new Float32Array(n * 3), 3);
      m.instanceColor.setUsage(DynamicDrawUsage);
      m.count = cellList.length;
      scene.add(m);
    }
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    cellState = cellList.map(c => {
      const p = cellPos(c.q, c.r);
      x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); z0 = Math.min(z0, p.z); z1 = Math.max(z1, p.z);
      const voice = !!isVoiceCell(c);
      const base = c.start ? START_H : voice ? VOICE_H : BASE_H;
      const cs = { x: p.x, z: p.z, base, h: base, vh: 0, glow: 0, color: new Color(cellColor(c)), start: !!c.start, voice, flare: 0, label: null };
      const text = voice ? showSyl(cellLabel(c)) : '';
      if (text) {
        const el = document.createElement('span');
        el.className = 'sw';
        el.textContent = text;
        el.style.setProperty('--c', `#${cs.color.getHexString()}`);
        cs.label = el;
      }
      return cs;
    });
    wordsEl.replaceChildren(...cellState.filter(cs => cs.label).map(cs => cs.label));
    floats.length = 0;
    for (let i = 0; i < MAX_FLOATS; i++) {
      const el = document.createElement('span');
      el.className = 'sw float';
      el.style.opacity = 0;
      wordsEl.append(el);
      floats.push({ el, born: -9, life: 1, x: 0, y: 0, z: 0 });
    }
    if (!cellList.length) { x0 = x1 = z0 = z1 = 0; }
    bounds.cx = (x0 + x1) / 2; bounds.cz = (z0 + z1) / 2;
    bounds.radius = Math.max(6, Math.hypot(x1 - x0, z1 - z0) / 2 + 2);
    // a small world: the aurora just outside the camera's path, the horizon
    // (the edge of the ground) a little beyond it, the stars a low dome
    bounds.world = Math.max(22, bounds.radius * 1.45 + 9);
    floor.scale.set(bounds.world * 2, bounds.world * 2, 1);
    ground.scale.set(bounds.world * 1.25, bounds.world * 1.25, 1);
    stars.scale.setScalar(bounds.world * 1.7);
    stars.position.set(bounds.cx, 0, bounds.cz);
    floor.position.set(bounds.cx, 0.001, bounds.cz);
    ground.position.set(bounds.cx, -0.02, bounds.cz);
    floorMat.uniforms.uCenter.value.set(bounds.cx, bounds.cz);
    floorMat.uniforms.uRadius.value = bounds.radius;
    scene.fog.density = 1.2 / (bounds.world * 1.6 + 25);
    placeAuroras();
    camState.init = false;
  }

  // ---- events from the sequencer ------------------------------------------------------------
  const pending = []; // note-ons and drum hits waiting for their playhead's enter (same moment)
  function onEnter(ev) {
    now = performance.now() / 1000;
    const idx = cellIndex.get(`${ev.q},${ev.r}`);
    const cs = idx !== undefined ? cellState[idx] : null;
    const to = cs ? new Vector3(cs.x, cs.h + 0.45, cs.z) : new Vector3(cellPos(ev.q, ev.r).x, 1, cellPos(ev.q, ev.r).z);
    let orb = orbs.get(ev.id);
    const ch = ev.ch;
    const color = new Color(cs ? cs.color : '#ffffff');
    if (!orb) {
      const m = orbPool.find(o => !o.visible);
      if (!m) return;
      m.visible = true;
      orb = { m, from: to.clone(), to, t0: now, hop: 0.0001, ch, color, cell: idx, born: now, dying: -1 };
      orb.m.material.color.copy(color).multiplyScalar(2.5);
      orb.m.position.copy(to);
      orbs.set(ev.id, orb);
    } else {
      orb.from.copy(orb.m.position);
      orb.to = to; orb.t0 = now; orb.hop = Math.min(0.22, Math.max(0.08, (now - orb.lastEnter) * 0.45)); orb.cell = idx;
    }
    orb.lastEnter = now;
    orb.note = ev.note;
    if (cs) { cs.glow = Math.max(cs.glow, 0.35); }
    // a note at this moment on this channel belongs to this playhead
    for (let i = pending.length - 1; i >= 0; i--) {
      const p = pending[i];
      if (p.ch === ch && (p.drum || p.note === ev.note)) { fire(p, cs, color); pending.splice(i, 1); }
    }
  }
  function onEnd(id) {
    const orb = orbs.get(id);
    if (!orb) return;
    orb.dying = now;
    sparkBurst(orb.m.position.x, orb.m.position.y, orb.m.position.z, orb.color, 18, 3.5, 0.8, 0.3);
  }
  // a playhead that entered at this same moment (earlier in this frame) gets it at once
  function matchNow(p) {
    for (const o of orbs.values()) {
      if (o.ch !== p.ch || o.dying >= 0 || o.lastEnter !== now || o.used === now) continue;
      if (p.drum === undefined && o.note !== p.note) continue;
      if (p.drum === undefined) o.used = now; // one note per playhead; drums may hit several
      fire(p, o.cell !== undefined ? cellState[o.cell] : null, o.color);
      return true;
    }
    return false;
  }
  function onNote(ch, note, vel, syl, q, r) {
    const p = { ch, note, vel, syl };
    // the voice says which cell sang: fire there directly
    if (ch === voiceChannel && q !== undefined) {
      const idx = cellIndex.get(`${q},${r}`);
      if (idx !== undefined) {
        now = performance.now() / 1000;
        for (const o of orbs.values()) if (o.ch === ch && o.cell === idx && o.lastEnter === now) o.used = now;
        fire(p, cellState[idx], cellState[idx].color);
        return;
      }
    }
    if (!matchNow(p)) { pending.push(p); flushSoon(); }
  }
  function onDrum(note, vel) { const p = { ch: 9, drum: note, vel }; if (!matchNow(p)) { pending.push(p); flushSoon(); } }
  // notes whose playhead entered earlier in the same frame were matched there;
  // the rest fire from their channel's most recent orb a moment later
  let flushTimer = 0;
  function flushSoon() { if (!flushTimer) flushTimer = setTimeout(() => { flushTimer = 0; flushPending(); }, 30); }
  function flushPending() {
    for (const p of pending.splice(0)) {
      let best = null;
      for (const o of orbs.values()) if (o.ch === p.ch && o.dying < 0 && (!best || o.lastEnter > best.lastEnter)) best = o;
      const cs = best && best.cell !== undefined ? cellState[best.cell] : null;
      fire(p, cs, best ? best.color : new Color(p.drum ? '#ff5a1f' : '#ffc83d'));
    }
  }

  function fire(p, cs, color) {
    const x = cs ? cs.x : bounds.cx, z = cs ? cs.z : bounds.cz, y = cs ? cs.h : 0.5;
    const v = (p.vel ?? 100) / 127;
    const drum = p.drum !== undefined;
    if (cs) { cs.vh += (9 + 14 * v) * (drum ? 0.5 : 1); cs.glow = Math.max(cs.glow, drum ? 0.6 : 1.2); }
    if (p.drum !== undefined) {
      if (KICKS.has(p.drum)) { shock(x, z, color, 4 + 3 * v, 0.55); kick = Math.max(kick, 0.2 + v * 0.2); floorPulse = 0.3; }
      else if (SNARES.has(p.drum)) { sparkBurst(x, y + 0.5, z, color, 16, 5, 0.5, 0.24); }
      else if (p.drum === 49 || p.drum === 57) { sparkBurst(x, y + 1, z, new Color('#fff6d0'), 35, 8, 1.2, 0.26); }
      else { sparkBurst(x, y + 0.4, z, new Color('#e8f6ff'), 6, 3.5, 0.35, 0.18); }
      return;
    }
    if (p.ch === voiceChannel) { sing(p, cs, color, x, y, z, v); return; }
    // a rocket: higher notes fly higher, louder ones faster and with more sparks
    const pitch = Math.max(0, Math.min(1, ((p.note ?? 60) - 30) / 60));
    tmpCol.copy(color).offsetHSL((pitch - 0.5) * 0.08, 0.05, 0.05);
    const speed = 10 + 16 * pitch + 6 * v;
    spawn(x, y + 0.3, z, (Math.random() - 0.5) * 0.8, speed, (Math.random() - 0.5) * 0.8, 0.55 + 0.5 * pitch, 0.9 + v * 0.6, tmpCol, 1, 18 + 34 * v);
  }

  // the voice: no rocket but a ring of soft sparks, motes rising like breath,
  // the cell's syllable flaring and a copy of it floating up, and the lyric line
  function sing(p, cs, color, x, y, z, v) {
    if (cs) cs.flare = 1;
    for (let k = 0; k < 22; k++) {
      const th = (k / 22) * Math.PI * 2 + Math.random() * 0.2, s = 2.2 + Math.random() * 1.2;
      tmpCol.copy(color).offsetHSL(0, 0, 0.1 + Math.random() * 0.15);
      spawn(x + Math.cos(th) * 0.9, y + 0.1, z + Math.sin(th) * 0.9, Math.cos(th) * s, 0.6 + Math.random() * 0.6, Math.sin(th) * s, 0.7 + Math.random() * 0.3, 0.26, tmpCol, 2);
    }
    for (let k = 0; k < 10; k++) {
      tmpCol.copy(color).lerp(new Color('#ffffff'), 0.4);
      spawn(x + (Math.random() - 0.5) * 0.9, y + 0.3, z + (Math.random() - 0.5) * 0.9, (Math.random() - 0.5) * 0.3, 1.6 + Math.random() * 1.6, (Math.random() - 0.5) * 0.3, 1.2 + Math.random() * 0.6, 0.3 + v * 0.2, tmpCol, 2);
    }
    const text = showSyl(p.syl);
    if (!text) return;
    const f = floats[floatNext]; floatNext = (floatNext + 1) % floats.length;
    if (f) {
      f.el.textContent = text;
      f.el.style.setProperty('--c', `#${color.getHexString()}`);
      Object.assign(f, { born: performance.now() / 1000, life: 1.4, x, y: y + 0.6, z });
    }
    addLyric(p.syl, color);
  }

  // the lyric line: the syllables as they are sung, the newest lit; a pause or
  // a full line starts a new one, and it fades out when the voice rests
  let lyricLast = -9, lyricLen = 0, lyricNow = null, lyricFade = 0, lyricJoin = false;
  function addLyric(raw, color) {
    const t = performance.now() / 1000;
    const inner = /^-/.test(String(raw || '').trim()) || lyricJoin;   // "-ven", or after "sae-"
    lyricJoin = /-$/.test(String(raw || '').trim());
    const text = showSyl(raw);
    if (t - lyricLast > 1.6 || (lyricLen + text.length > 44 && !inner)) { lyricsEl.replaceChildren(); lyricLen = 0; lyricNow = null; }
    lyricNow?.classList.remove('now');
    const el = document.createElement('span');
    el.className = 'now';
    el.textContent = (lyricLen && !inner ? ' ' : '') + text;
    el.style.setProperty('--c', `#${color.getHexString()}`);
    lyricsEl.append(el);
    lyricNow = el; lyricLen += el.textContent.length; lyricLast = t;
    lyricsEl.classList.add('on');
    clearTimeout(lyricFade);
    lyricFade = setTimeout(() => lyricsEl.classList.remove('on'), 4000);
  }
  function clearLyrics() {
    clearTimeout(lyricFade);
    lyricsEl.classList.remove('on'); lyricsEl.replaceChildren(); lyricLen = 0; lyricNow = null; lyricLast = -9; lyricJoin = false;
  }

  // the syllables float in 3D: HTML labels placed where their cell is on screen
  const proj = new Vector3();
  function placeWords(dt) {
    const w = root.clientWidth || innerWidth, h = root.clientHeight || innerHeight;
    const put = (el, x, y, z, scale, alpha) => {
      proj.set(x, y, z);
      const dist = proj.distanceTo(camera.position);
      proj.project(camera);
      if (proj.z > 1 || alpha < 0.01 || Math.abs(proj.x) > 1.3 || Math.abs(proj.y) > 1.3) { el.style.opacity = 0; return; }
      const sc = Math.max(0.7, Math.min(1.7, 18 / dist)) * scale;
      el.style.transform = `translate3d(${((proj.x + 1) / 2 * w).toFixed(1)}px,${((1 - proj.y) / 2 * h).toFixed(1)}px,0) translate(-50%,-100%) scale(${sc.toFixed(3)})`;
      el.style.opacity = alpha.toFixed(3);
    };
    for (const cs of cellState) {
      cs.flare *= Math.exp(-dt * 2.6);
      if (cs.label) put(cs.label, cs.x, cs.h + 0.35, cs.z, 1 + cs.flare * 0.8, 0.32 + cs.flare * 0.68);
      cs.label?.classList.toggle('lit', cs.flare > 0.25);
    }
    for (const f of floats) {
      const u = (now - f.born) / f.life;   // real time, so a slow frame rate doesn't keep them longer
      if (u >= 1 || u < 0) { if (f.el.style.opacity !== '0') f.el.style.opacity = 0; continue; }
      put(f.el, f.x, f.y + u * 2.6, f.z, 1.4 + u * 0.5, (1 - u) * (1 - u) * (u < 0.08 ? u / 0.08 : 1));
    }
  }

  // ---- loop ------------------------------------------------------------------------------------
  let now = performance.now() / 1000, last = now, raf = 0, open = false;
  let level = 0, bass = 0, kick = 0, floorPulse = 0, prevBass = 0;
  const freq = new Uint8Array(256), wave = new Float32Array(512);
  const camState = { init: false, az: 0.6, mode: 'overview', until: 0, focus: null, step: -1 };

  function audioLevels(dt) {
    const an = getAnalyser();
    let l = 0, b = 0;
    if (an) {
      an.getFloatTimeDomainData(wave);
      let s = 0; for (let i = 0; i < wave.length; i++) s += wave[i] * wave[i];
      l = Math.min(1, Math.sqrt(s / wave.length) * 4);
      an.getByteFrequencyData(freq);
      const binHz = an.context.sampleRate / an.fftSize;
      const top = Math.max(2, Math.round(150 / binHz));
      let bs = 0; for (let i = 1; i <= top; i++) bs += freq[i];
      b = Math.min(1, (bs / top / 255) * 1.3);
    }
    const k = 1 - Math.exp(-dt * 12);
    level += (l - level) * (l > level ? k : k * 0.35);
    if (b - prevBass > 0.12) kick = Math.max(kick, (b - prevBass) * 2.2);
    prevBass = b;
    bass += (b - bass) * k;
  }

  // The camera always looks at the honeycomb, from low enough that the horizon
  // and the aurora fill the background. Three moods take turns: a slow orbit,
  // following one playhead, and a low view from just outside the grid. Target,
  // distance, height and turning speed all glide to their new values (so every
  // move eases in and out) and the camera follows from those.
  function direct(dt) {
    const alive = [...orbs.values()].filter(o => o.dying < 0);
    const s = camState;
    if (now > s.until || (s.mode === 'follow' && (!s.focus || s.focus.dying >= 0))) {
      const order = ['overview', 'follow', 'overview', 'low'];
      s.step = ((s.step ?? -1) + 1) % order.length;
      let next = order[s.step];
      if (next === 'follow' && !alive.length) next = 'low';
      s.mode = next;
      s.focus = next === 'follow' ? alive[Math.floor(Math.random() * alive.length)] : null;
      s.until = now + (next === 'follow' ? 8 + Math.random() * 3 : 10 + Math.random() * 4);
    }
    const R = bounds.radius;
    const target = new Vector3(bounds.cx, 0.5, bounds.cz);
    let dist, elev, turn;
    if (s.mode === 'follow' && s.focus) {
      target.set(s.focus.m.position.x, 0.8, s.focus.m.position.z);
      dist = 8 + R * 0.12; elev = 0.22; turn = 0.09;
    } else if (s.mode === 'low') {
      dist = R * 1.05 + 6; elev = 0.1; turn = 0.04;
    } else {
      if (alive.length) {
        const c = alive.reduce((a, o) => a.add(o.m.position), new Vector3()).multiplyScalar(1 / alive.length);
        target.lerp(new Vector3(c.x, 0.5, c.z), 0.35);
      }
      dist = R * 1.25 + 7; elev = 0.27 + Math.sin(now * 0.05) * 0.05; turn = 0.06;
    }
    if (!s.init) {
      s.tgt = target.clone(); s.dist = dist; s.elev = elev; s.turn = turn; s.init = true;
    }
    const ease = rate => 1 - Math.exp(-dt * rate);
    s.tgt.lerp(target, ease(s.mode === 'follow' ? 0.9 : 0.6));
    s.dist += (dist - s.dist) * ease(0.45);
    s.elev += (elev - s.elev) * ease(0.45);
    s.turn += (turn - s.turn) * ease(0.5);
    s.az += dt * s.turn;
    camera.position.set(
      s.tgt.x + Math.cos(s.az) * Math.cos(s.elev) * s.dist,
      Math.max(1.2, s.tgt.y + Math.sin(s.elev) * s.dist),
      s.tgt.z + Math.sin(s.az) * Math.cos(s.elev) * s.dist);
    // the kick: a small push
    const shake = kick * 0.06;
    camera.position.x += (Math.random() - 0.5) * shake; camera.position.y += (Math.random() - 0.5) * shake;
    const fov = (s.mode === 'low' ? 56 : 50) - kick * 1.0 - bass * 0.6;
    camera.fov += (fov - camera.fov) * ease(4);
    camera.updateProjectionMatrix();
    camera.lookAt(s.tgt);
  }

  function frame() {
    if (!open) return;
    raf = requestAnimationFrame(frame);
    now = performance.now() / 1000;
    const dt = Math.min(0.05, now - last);
    last = now;
    audioLevels(dt);
    updateAuroras(dt);
    kick *= Math.exp(-dt * 7);
    floorPulse *= Math.exp(-dt * 4);

    // cells: spring back to their height, glow fades
    const pulse = level * 0.35 + bass * 0.15;
    for (let i = 0; i < cellState.length; i++) {
      const cs = cellState[i];
      cs.vh += (cs.base - cs.h) * 90 * dt - cs.vh * 9 * dt;
      cs.h = Math.max(0.15, cs.h + cs.vh * dt);
      cs.glow *= Math.exp(-dt * 3.2);
      dummy.position.set(cs.x, cs.h / 2, cs.z); dummy.scale.set(1, cs.h, 1); dummy.rotation.set(0, 0, 0); dummy.updateMatrix();
      pillars.setMatrixAt(i, dummy.matrix);
      dummy.position.set(cs.x, cs.h + 0.005, cs.z); dummy.scale.set(1, 1, 1); dummy.updateMatrix();
      rims.setMatrixAt(i, dummy.matrix);
      dummy.position.y = cs.h + 0.003; dummy.updateMatrix();
      caps.setMatrixAt(i, dummy.matrix);
      tmpCol.copy(cs.color).multiplyScalar((cs.voice ? 0.2 : 0.12) + cs.glow * 0.35 + cs.flare * 0.3);
      pillars.setColorAt(i, tmpCol);
      tmpCol.copy(cs.color).multiplyScalar((cs.start ? 1.1 : cs.voice ? 0.85 : 0.55) * (0.75 + pulse) + cs.glow * 1.3 + cs.flare * 0.8);
      rims.setColorAt(i, tmpCol);
      tmpCol.copy(cs.color).multiplyScalar(0.04 + cs.glow * 0.9 + (cs.start ? 0.18 : cs.voice ? 0.22 : 0) + cs.flare * 0.6);
      caps.setColorAt(i, tmpCol);
      if (cs.voice) {
        const breathe = 0.5 + 0.5 * Math.sin(now * 1.6 + cs.x * 0.7 + cs.z * 0.5);
        dummy.position.set(cs.x, 0.02, cs.z); dummy.scale.setScalar(1 + cs.flare * 0.35); dummy.updateMatrix();
        tmpCol.copy(cs.color).multiplyScalar(0.35 + 0.15 * breathe + pulse * 0.3 + cs.flare * 1.6);
      } else { dummy.position.set(cs.x, -1, cs.z); dummy.scale.setScalar(0.0001); dummy.updateMatrix(); tmpCol.setRGB(0, 0, 0); }
      halos.setMatrixAt(i, dummy.matrix);
      halos.setColorAt(i, tmpCol);
    }
    for (const m of [pillars, rims, caps, halos]) { m.instanceMatrix.needsUpdate = true; m.instanceColor.needsUpdate = true; }

    // orbs hop between cells
    for (const [id, o] of orbs) {
      if (o.dying >= 0) {
        const k = 1 - (now - o.dying) / 0.35;
        if (k <= 0) { o.m.visible = false; orbs.delete(id); continue; }
        o.m.scale.setScalar(k);
        continue;
      }
      const u = Math.min(1, (now - o.t0) / o.hop);
      const e = u * u * (3 - 2 * u);
      o.m.position.lerpVectors(o.from, o.to, e);
      o.m.position.y += Math.sin(Math.PI * u) * 1.2 + Math.sin(now * 6 + id) * 0.06;
      const sc = 1 + level * 0.6 + (u < 1 ? 0.25 : 0);
      o.m.scale.setScalar(sc);
      if (Math.random() < 0.6) spawn(o.m.position.x, o.m.position.y, o.m.position.z, 0, 0.4, 0, 0.45, 0.35 * sc, o.color, 2);
    }

    // particles
    const g = 9.0;
    for (let i = 0; i < MAX_PARTICLES; i++) {
      if (pLife[i] <= 0) { if (pAlpha[i] !== 0) pAlpha[i] = 0; continue; }
      pLife[i] -= dt;
      const j = i * 3;
      if (pKind[i] === 1) { // rocket: sparks behind it, bursts at the top
        pVel[j + 1] -= g * 0.35 * dt;
        if (Math.random() < 0.9) spawn(pPos[j], pPos[j + 1], pPos[j + 2], (Math.random() - 0.5), -1, (Math.random() - 0.5), 0.35, 0.25, tmpCol.setRGB(pCol[j], pCol[j + 1], pCol[j + 2]), 2);
        if (pLife[i] <= 0) {
          const c = new Color(pCol[j], pCol[j + 1], pCol[j + 2]);
          sparkBurst(pPos[j], pPos[j + 1], pPos[j + 2], c, Math.round(pBurst[i]), 6.5, 1.3, 0.38);
        }
      } else if (pKind[i] === 0) {
        pVel[j + 1] -= g * 0.45 * dt;
        pVel[j] *= 1 - dt * 0.8; pVel[j + 2] *= 1 - dt * 0.8;
      }
      pPos[j] += pVel[j] * dt; pPos[j + 1] += pVel[j + 1] * dt; pPos[j + 2] += pVel[j + 2] * dt;
      if (pPos[j + 1] < 0.05 && pVel[j + 1] < 0) { pPos[j + 1] = 0.05; pVel[j + 1] *= -0.3; }
      const lf = Math.max(0, pLife[i] / pMax[i]);
      pAlpha[i] = pKind[i] === 1 ? 1 : lf * lf;
    }
    for (const n of ['position', 'color', 'size', 'alpha']) pGeo.attributes[n].needsUpdate = true;

    for (const w of waves) {
      if (!w.m.visible) continue;
      w.t += dt;
      const u = w.t / w.life;
      if (u >= 1) { w.m.visible = false; continue; }
      const s = 1 + u * w.size;
      w.m.scale.set(s, 1, s);
      w.m.material.opacity = (1 - u) * (1 - u) * 0.3;
    }

    floorMat.uniforms.uPulse.value = floorPulse * 0.6 + bass * 0.2;
    starMat.uniforms.uLevel.value = level;
    stars.rotation.y += dt * (0.01 + level * 0.05);
    bloom.strength = 0.1 + level * 0.15 + kick * 0.05;
    direct(dt);
    composer.render(dt);
    placeWords(dt);
  }

  // ---- size, controls -------------------------------------------------------------------------
  function resize() {
    const w = root.clientWidth || innerWidth, h = root.clientHeight || innerHeight;
    renderer.setSize(w, h, false);
    composer.setSize(w, h);
    bloom.resolution.set(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  const ro = new ResizeObserver(resize);
  ro.observe(root);

  let idleTimer = 0;
  function poke() {
    root.classList.remove('idle');
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => { if (isPlaying()) root.classList.add('idle'); }, 2500);
  }
  root.addEventListener('pointermove', poke);
  root.addEventListener('pointerdown', poke);

  function toggleFullscreen() {
    if (document.fullscreenElement) document.exitFullscreen?.();
    else root.requestFullscreen?.().catch(() => {});
  }

  function sync() {
    const playing = isPlaying();
    root.classList.toggle('playing', playing);
    $r('.showplay').textContent = playing ? '■ Stop' : '▶ Play';
    const title = getTitle();
    $r('.showtitle').textContent = title ? `· ${title}` : '';
    $r('.showsub').textContent = title || '';
    if (playing) root.classList.add('started');
    poke();
  }

  return {
    open() {
      if (open) return;
      open = true;
      root.hidden = false;
      buildCells();
      resize();
      sync();
      last = performance.now() / 1000;
      raf = requestAnimationFrame(frame);
    },
    close() {
      open = false;
      cancelAnimationFrame(raf);
      root.hidden = true;
      root.classList.remove('started', 'idle');
      for (const o of orbs.values()) o.m.visible = false;
      orbs.clear();
      clearLyrics();
      if (document.fullscreenElement === root) document.exitFullscreen?.();
    },
    isOpen: () => open,
    rebuild() { if (open) buildCells(); },
    sync,
    toggleFullscreen,
    onEnter, onEnd, onNote, onDrum,
        clearPlayheads() { for (const id of [...orbs.keys()]) onEnd(id); },
  };
}

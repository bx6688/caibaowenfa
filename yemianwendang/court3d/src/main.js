/**
 * AI 模拟法庭 · Three.js 精修 v2（角色素材归一化 / 状态机 / 镜头 / 视觉清理）
 * -----------------------------------------------------------------------------
 * 稳定外部接口： window.onSelectRole(roleId)   roleId = judge | clerk | lawyer_p | plaintiff | lawyer_d | defendant
 * 读取 /assets/courtroom_clean.glb（书记员整席已手动左移 −0.85m，前端只读不重置）。
 * 读取 /assets/chars/v2/manifest.json + 同名透明 RGBA PNG（统一头肩、肩线、画幅和底边）。
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  MATERIAL_POLICY, ROLE_ORDER, ROLE_CONFIG, ROLE_ALIASES, GROUP_LOOK, SPECIAL_LOOK,
  CAMERA_POLICY, CAMERA_PRESETS, VISUAL_CLEANUP, SEATING_POLICY,
} from './courtroom.config.js';

const gsap = window.gsap;
if (!gsap) throw new Error('GSAP failed to load');
const { degToRad, radToDeg, clamp } = THREE.MathUtils;
const $ = (s) => document.querySelector(s);
const canvas = $('#stage'), loaderEl = $('#loader'), loaderFill = $('#loader-fill'), loaderPercent = $('#loader-percent');
const loaderStatus = $('#loader-status'), fatalEl = $('#fatal'), nameplate = $('#nameplate');
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const ASSET_ROOT = './assets/chars/v3/';
const TINT = new THREE.Color(MATERIAL_POLICY.color);
const DIM_TINT = new THREE.Color(0xb8c4d1);
const tmpV = new THREE.Vector3(), tmpS = new THREE.Spherical(), tmpC = new THREE.Color();

const state = {
  ready: false, view: 'wide', focus: null, speakingActor: null,
  orbitMode: 'limited', transitioning: false, userInteracting: false,
  baselineTheta: 0, baselinePhi: Math.PI / 2, lastInteraction: performance.now(), idleBase: null,
  progress: 0.03, progressTarget: 0.07, pendingRoles: [],
  renderScale: 1, fpsSmooth: 60, qualityTime: 0, shadowFrozen: false,
};
let camera, scene, renderer, controls, clock, model = null, normalized = null, manifest = null;
let actors = [], actorById = new Map(), anchors = {}, VIEWS = {};
let raycaster, pointerNdc = new THREE.Vector2(), pointerDown = null, hoverPending = null;
let pmrem = null, envTarget = null;

function setLoadProgress(v, text) { state.progressTarget = clamp(v, 0, 1); if (text) loaderStatus.textContent = text; }
function paintProgress() {
  state.progress += (state.progressTarget - state.progress) * .085;
  const p = clamp(state.progress, 0, 1); loaderFill.style.width = (p * 100).toFixed(1) + '%'; loaderPercent.textContent = Math.round(p * 100) + '%';
}
function fail(err) {
  const text = err && err.message ? err.message : String(err || '未知错误');
  fatalEl.textContent = '场景未能载入：' + text + '。点击这里重新加载。';
  fatalEl.classList.add('is-visible'); loaderStatus.textContent = '载入遇到问题';
  fatalEl.onclick = () => window.location.reload();
}
function wideFovForAspect() { return 38; } // refined v2: all presets (incl. wide) use FOV 36–40°; framing is solved by pulling the camera back.

/* ─────────────────────────── renderer & light rig ─────────────────────────── */
function initRenderer() {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2) * state.renderScale);
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = .92;
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap; renderer.setClearColor(0x081522, 1);
  try {
    const gl = renderer.getContext(); const ext = gl.getExtension('WEBGL_debug_renderer_info');
    state.gpuName = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    if (/swiftshader|llvmpipe|software/i.test(state.gpuName)) { gsap.ticker.lagSmoothing(0); state.softwareGPU = true; }
  } catch (e) { /* optional */ }

  scene = new THREE.Scene(); scene.background = new THREE.Color(0x081522);
  camera = new THREE.PerspectiveCamera(38, window.innerWidth / window.innerHeight, CAMERA_POLICY.near, 80);
  clock = new THREE.Clock(); raycaster = new THREE.Raycaster(); pointerNdc = new THREE.Vector2();
  pmrem = new THREE.PMREMGenerator(renderer); pmrem.compileEquirectangularShader();
  envTarget = pmrem.fromScene(new RoomEnvironment(), .035); scene.environment = envTarget.texture;
  if ('environmentIntensity' in scene) scene.environmentIntensity = .42;

  const hemi = new THREE.HemisphereLight(0xfff3e3, 0x465260, 1.06); hemi.name = 'THREE_Light_Hemisphere'; scene.add(hemi);
  const ambient = new THREE.AmbientLight(0xffeedd, .20); ambient.name = 'THREE_Light_Ambient'; scene.add(ambient);
  // Extra warm environment bounce requested in refinement 5.
  const warmAmbient = new THREE.AmbientLight(VISUAL_CLEANUP.warmAmbientColor, .13); warmAmbient.name = 'THREE_Light_WarmAmbient'; scene.add(warmAmbient);

  const key = new THREE.DirectionalLight(0xfff0da, 1.66); key.name = 'THREE_Light_WarmKey';
  key.position.set(3.5, 6.7, 4.6); key.target.position.set(0, 1.12, -.35); key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048); Object.assign(key.shadow.camera, { left: -6.2, right: 6.2, top: 6.2, bottom: -4.2, near: .5, far: 20 });
  key.shadow.bias = -.00035; key.shadow.normalBias = .028; key.shadow.radius = 3.2; scene.add(key, key.target);
  const fill = new THREE.DirectionalLight(0xc5dcff, .44); fill.name = 'THREE_Light_CoolFill'; fill.position.set(-4.3, 3.4, 2.7); fill.target.position.set(0, 1.15, -.6); scene.add(fill, fill.target);
  const back = new THREE.DirectionalLight(0xffd9ae, .42); back.name = 'THREE_Light_WarmRim'; back.position.set(-.4, 3.5, -4.4); back.target.position.set(0, 1.22, .15); scene.add(back, back.target);
  const k = VISUAL_CLEANUP.ceilingBounceScale;
  const topA = new THREE.PointLight(0xffe7c4, 8.5 * k, 9, 2); topA.position.set(-1.55, 2.92, 1.05); topA.name = 'THREE_Light_CeilingBounce_L';
  const topB = new THREE.PointLight(0xffe8cb, 9.5 * k, 9, 2); topB.position.set(1.55, 2.92, 1.05); topB.name = 'THREE_Light_CeilingBounce_R';
  const topC = new THREE.PointLight(0xffe3bd, 6.5 * k, 8, 2); topC.position.set(0, 2.9, -1.25); topC.name = 'THREE_Light_CeilingBounce_Judge';
  scene.add(topA, topB, topC);

  controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true; controls.dampingFactor = .065; controls.enablePan = CAMERA_POLICY.enablePan;
  controls.rotateSpeed = .42; controls.zoomSpeed = .58; controls.screenSpacePanning = false;
  controls.addEventListener('start', () => { state.userInteracting = true; state.idleBase = null; state.lastInteraction = performance.now(); canvas.classList.add('is-dragging'); });
  controls.addEventListener('end', () => { state.userInteracting = false; state.idleBase = null; state.lastInteraction = performance.now(); canvas.classList.remove('is-dragging'); });
}

/* ─────────────────────────── GLB load / normalise / cleanup ─────────────────────────── */
function shrinkSignText(obj, factor) {
  if (!obj || !obj.isMesh || !obj.geometry) return;
  obj.geometry.computeBoundingBox(); const c = obj.geometry.boundingBox.getCenter(new THREE.Vector3());
  const m = new THREE.Matrix4().makeTranslation(c.x, c.y, c.z).multiply(new THREE.Matrix4().makeScale(factor, factor, factor)).multiply(new THREE.Matrix4().makeTranslation(-c.x, -c.y, -c.z));
  obj.geometry.applyMatrix4(m); obj.geometry.computeBoundingBox(); obj.geometry.computeBoundingSphere(); obj.geometry.attributes.position.needsUpdate = true;
}
function makeStandbyMaterial() {
  return new THREE.MeshStandardMaterial({ name: 'TV_Standby_DarkGlass', color: new THREE.Color(VISUAL_CLEANUP.tvStandbyColor), roughness: .24, metalness: .18, emissive: new THREE.Color(0x06101a), emissiveIntensity: .26, envMapIntensity: .8 });
}
function tuneSceneForRefinement() {
  const chairMatCache = new Map(); let standbyMat = null, chairObjects = 0, tvObjects = 0, signObjects = 0, removedFan = false;
  const colorMul = new THREE.Color(...VISUAL_CLEANUP.chairColor);
  const screenMats = /^MAT_TV_(CameraFeedLight|CameraFeedWarm|LCD_BlueGrey|VideoLoss|OSD_White)$/;
  model.traverse((o) => {
    if (!o.isMesh) return;
    if (o.name.startsWith(VISUAL_CLEANUP.hideFanObject)) { o.visible = false; removedFan = true; return; }
    if (/^PROP_Sign_/.test(o.name)) { shrinkSignText(o, VISUAL_CLEANUP.signTextExtraScale); signObjects++; }
    if (/^FURN_Chair_/.test(o.name)) {
      chairObjects++;
      o.material = (Array.isArray(o.material) ? o.material : [o.material]).map((m) => {
        if (chairMatCache.has(m.uuid)) return chairMatCache.get(m.uuid);
        const c = m.clone(); if (c.color) c.color.multiply(colorMul);
        if (typeof c.roughness === 'number') c.roughness = clamp(c.roughness + VISUAL_CLEANUP.chairRoughnessBoost, 0, 1);
        if (typeof c.clearcoat === 'number') c.clearcoat *= VISUAL_CLEANUP.chairClearcoatScale;
        if ('envMapIntensity' in c) c.envMapIntensity *= VISUAL_CLEANUP.chairEnvScale;
        c.needsUpdate = true; chairMatCache.set(m.uuid, c); return c;
      });
      if (o.material.length === 1) o.material = o.material[0];
    }
    const matList = Array.isArray(o.material) ? o.material : [o.material];
    for (let i = 0; i < matList.length; i++) {
      const m = matList[i]; if (!m) continue;
      if (/^MAT_Ceiling_LuminousPanel/.test(m.name || '')) {
        if ('emissiveIntensity' in m) m.emissiveIntensity *= VISUAL_CLEANUP.ceilingEmissiveScale;
        m.color.multiplyScalar(.89); m.needsUpdate = true;
      }
      if (/^PROP_TV_(East|West)/.test(o.name) && screenMats.test(m.name || '')) {
        if (!standbyMat) standbyMat = makeStandbyMaterial();
        if (!Array.isArray(o.material)) { o.material = [o.material]; }
        o.material[i] = standbyMat; tvObjects++;
      }
    }
  });
  state.cleanupReport = { removedFan, signObjects, chairPrimitiveMeshes: chairObjects, tvScreenSlots: tvObjects, hiddenDebugObjects: 0 };
}

/* 弱网（如国内访问 Render）下 GLB 容易停在 10% 不动：改为可续传、带停顿看门狗与自动重试的下载 */
const GLB_URL = './assets/courtroom_clean.glb';
async function downloadCourtroomGlb(url) {
  const MAX_TRIES = 5, STALL_MS = 12000;
  let received = 0, total = 0, chunks = [];
  for (let attempt = 1; attempt <= MAX_TRIES; attempt++) {
    const ctl = new AbortController(); let stalled = false, lastTick = performance.now();
    const watchdog = setInterval(() => { if (performance.now() - lastTick > STALL_MS) { stalled = true; ctl.abort(); } }, 1000);
    try {
      const resp = await fetch(url, { signal: ctl.signal, cache: 'force-cache', headers: received ? { Range: 'bytes=' + received + '-' } : {} });
      if (!resp.ok && resp.status !== 206) throw new Error('HTTP ' + resp.status);
      if (resp.status !== 206) { received = 0; chunks = []; }
      total = received + Number(resp.headers.get('content-length') || 0);
      const reader = resp.body.getReader();
      for (;;) {
        const { done, value } = await reader.read(); if (done) break;
        lastTick = performance.now(); chunks.push(value); received += value.length;
        setLoadProgress(.08 + .42 * (total ? clamp(received / total, 0, 1) : 0), '正在载入法庭模型 ' + (received / 1048576).toFixed(1) + ' / ' + (total ? (total / 1048576).toFixed(1) : '?') + ' MB');
      }
      if (total && received < total) throw new Error('下载未完成');
      const buf = new Uint8Array(received); let off = 0;
      for (const c of chunks) { buf.set(c, off); off += c.length; }
      return buf.buffer;
    } catch (e) {
      if (attempt === MAX_TRIES) throw new Error('法庭模型下载失败（已收到 ' + (received / 1048576).toFixed(1) + ' MB）：' + (e.message || '网络中断'));
      loaderStatus.textContent = (stalled ? '网络停顿，' : '网络波动，') + '正在续传（第 ' + attempt + ' 次重试）';
      await new Promise((r) => setTimeout(r, Math.min(4000, 600 * attempt)));
    } finally { clearInterval(watchdog); }
  }
}
async function loadCourtroom() {
  const loader = new GLTFLoader(); setLoadProgress(.08, '正在载入法庭模型与 PBR 贴图');
  const glbBuffer = await downloadCourtroomGlb(GLB_URL);
  setLoadProgress(.50, '正在解析法庭模型与 PBR 贴图');
  const gltf = await loader.parseAsync(glbBuffer, './assets/');
  model = gltf.scene; model.name = 'AI_Courtroom_GLB'; model.updateMatrixWorld(true);
  const rawBox = new THREE.Box3().setFromObject(model), rawSize = rawBox.getSize(new THREE.Vector3()); const s = 9.8 / rawSize.x;
  model.scale.setScalar(s); model.updateMatrixWorld(true);
  let nb = new THREE.Box3().setFromObject(model);
  model.position.x -= (nb.min.x + nb.max.x) * .5; model.position.z -= (nb.min.z + nb.max.z) * .5; model.position.y -= nb.min.y;
  model.updateMatrixWorld(true); nb = new THREE.Box3().setFromObject(model); scene.add(model); model.updateMatrixWorld(true);
  normalized = { scale: s, width: nb.max.x - nb.min.x, height: nb.max.y - nb.min.y, depth: nb.max.z - nb.min.z, min: nb.min.toArray(), max: nb.max.toArray(), floorOffsetY: model.position.y };
  const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  model.traverse((o) => {
    if (o.isMesh) {
      const propsOrFurniture = /^FURN_|^PROP_/.test(o.name) && o.name !== VISUAL_CLEANUP.hideFanObject;
      o.castShadow = propsOrFurniture; o.receiveShadow = true;
      for (const m of (Array.isArray(o.material) ? o.material : [o.material])) {
        if (!m) continue;
        for (const k of ['map', 'normalMap', 'roughnessMap', 'emissiveMap']) if (m[k]) { m[k].anisotropy = maxAniso; if (k === 'map' || k === 'emissiveMap') m[k].colorSpace = THREE.SRGBColorSpace; }
        if ('envMapIntensity' in m) m.envMapIntensity = .72;
        if ((m.name || '').includes('OfficialStandardArtwork')) { m.transparent = true; m.alphaTest = .28; m.depthWrite = true; m.opacity = 1; m.premultipliedAlpha = false; m.needsUpdate = true; }
      }
    }
    if (o.name && o.name.startsWith('ANCHOR_')) anchors[o.name] = o;
  });
  // Seated staging: place the four litigant busts on the real cushions; their carved chair backs
  // sit 0.62 units further north behind the busts (toward −Z) so no ornament can cross a face.
  const movedChairBacks = [];
  for (const chairName of SEATING_POLICY.chairs) {
    const root = model.getObjectByName(chairName);
    if (!root) throw new Error('座位椅背景未找到: ' + chairName);
    root.position.z += SEATING_POLICY.chairSetbackWorldZ / normalized.scale;
    movedChairBacks.push(chairName);
  }
  model.updateMatrixWorld(true);
  tuneSceneForRefinement();
  // 书记员铭牌：统一为白色，并放到玻璃底板之后绘制，避免深度冲突造成的闪烁
  const clerkSign = model.getObjectByName('PROP_Sign_Clerk');
  if (clerkSign) {
    clerkSign.renderOrder = 6;
    const signMats = Array.isArray(clerkSign.material) ? clerkSign.material : [clerkSign.material];
    for (const m of signMats) {
      if (!m) continue;
      if (m.color) m.color.set(0xffffff);
      if (m.emissive) m.emissive.set(0xffffff);
      if ('emissiveIntensity' in m) m.emissiveIntensity = 0.55;
      m.transparent = true;
      m.depthWrite = false;
      m.depthTest = true;
      m.polygonOffset = true;
      m.polygonOffsetFactor = -4;
      m.polygonOffsetUnits = -4;
      m.needsUpdate = true;
    }
  }
  state.cleanupReport.chairBacksSetback = movedChairBacks.length; state.cleanupReport.chairSetbackWorldZ = SEATING_POLICY.chairSetbackWorldZ;
  // Camera cutaway: the front wall is behind every interior camera. It is only culled for the pulled-back wide orbit.
  // Keep the front wall for interior/reverse views; it is hidden per-frame only while the camera is
  // in the pulled-back wide orbit outside the front plane (dollhouse cutaway).
  state.frontWall = model.getObjectByName('ENV_Wall_Front') || null;
  model.updateMatrixWorld(true); setLoadProgress(.53, '正在归一化角色头肩与暖色底图'); return normalized;
}
function anchorSnapshot(name) {
  const a = anchors[name]; if (!a) throw new Error('缺少锚点 ' + name);
  const position = new THREE.Vector3(); a.getWorldPosition(position);
  const direction = new THREE.Vector3(); a.getWorldDirection(direction); if (direction.lengthSq() < .5) direction.set(0, 0, 1).applyQuaternion(a.getWorldQuaternion(new THREE.Quaternion()));
  direction.normalize(); return { position, direction, yaw: Math.atan2(direction.x, direction.z) };
}

/* ─────────────────────────── procedural soft FX textures ─────────────────────────── */
function radiusGradientTexture(kind) {
  const s = kind === 'halo' ? 256 : 256; const c = document.createElement('canvas'); c.width = c.height = s; const ctx = c.getContext('2d');
  if (kind === 'halo') {
    const g = ctx.createRadialGradient(s/2, s/2, s*.03, s/2, s/2, s*.5); g.addColorStop(0, 'rgba(255,230,177,.70)'); g.addColorStop(.25, 'rgba(255,206,130,.34)'); g.addColorStop(.55, 'rgba(255,187,108,.12)'); g.addColorStop(1, 'rgba(255,180,100,0)'); ctx.fillStyle = g; ctx.fillRect(0, 0, s, s);
  } else {
    // bottom warm-gold soft ring: soft inner wash + brighter wide band + feathered tail (never a hard outline)
    const g = ctx.createRadialGradient(s/2, s/2, s*.06, s/2, s/2, s*.5);
    g.addColorStop(0, 'rgba(255,208,126,.06)'); g.addColorStop(.34, 'rgba(255,204,119,.10)'); g.addColorStop(.53, 'rgba(255,200,110,.40)'); g.addColorStop(.67, 'rgba(255,190,98,.34)'); g.addColorStop(.80, 'rgba(255,180,88,.13)'); g.addColorStop(1, 'rgba(255,170,80,0)'); ctx.fillStyle = g; ctx.fillRect(0, 0, s, s);
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; return t;
}
function makeBlobShadowTexture() {
  const w = 256, h = 96, c = document.createElement('canvas'); c.width = w; c.height = h; const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(w/2, h/2, 0, w/2, h/2, w/2); g.addColorStop(0, 'rgba(5,8,12,.74)'); g.addColorStop(.36, 'rgba(5,8,12,.48)'); g.addColorStop(.74, 'rgba(5,8,12,.12)'); g.addColorStop(1, 'rgba(5,8,12,0)');
  ctx.save(); ctx.translate(w/2, h/2); ctx.scale(1, h/w); ctx.translate(-w/2, -h/2); ctx.fillStyle = g; ctx.fillRect(0, 0, w, w); ctx.restore();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; return t;
}
function makeSoftTexture(source) {
  const img = source.image, w = img.width || img.naturalWidth, h = img.height || img.naturalHeight;
  const c = document.createElement('canvas'); c.width = w; c.height = h; const ctx = c.getContext('2d'); ctx.clearRect(0, 0, w, h);
  if ('filter' in ctx) ctx.filter = `blur(${MATERIAL_POLICY.unselectedSoftBlurPx}px)`;
  ctx.drawImage(img, 0, 0, w, h); ctx.filter = 'none';
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.flipY = true; t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy()); t.needsUpdate = true; return t;
}
function extractAlphaMask(sourceTexture) {
  const img = sourceTexture.image, w = img.width || img.naturalWidth, h = img.height || img.naturalHeight; const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true }); ctx.drawImage(img, 0, 0, w, h); return { w, h, data: ctx.getImageData(0, 0, w, h).data };
}
function makeRoleMixMaterial(initialMap, initialNext) {
  const material = new THREE.MeshBasicMaterial({
    map: initialMap, color: TINT.clone(), transparent: MATERIAL_POLICY.transparent, alphaTest: MATERIAL_POLICY.alphaTest,
    depthWrite: MATERIAL_POLICY.depthWrite, depthTest: MATERIAL_POLICY.depthTest, side: THREE.DoubleSide, toneMapped: false,
  });
  material.userData.nextTexture = initialNext;
  material.customProgramCacheKey = () => 'ai-court-role-crossfade-v1';
  material.onBeforeCompile = (shader) => {
    shader.uniforms.mapNext = { value: material.userData.nextTexture || material.map };
    shader.uniforms.mapMix = { value: 0 };
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <map_pars_fragment>', '#include <map_pars_fragment>\nuniform sampler2D mapNext;\nuniform float mapMix;')
      .replace('#include <map_fragment>', '#ifdef USE_MAP\n  vec4 sampledDiffuseColor = mix( texture2D( map, vMapUv ), texture2D( mapNext, vMapUv ), mapMix );\n  diffuseColor *= sampledDiffuseColor;\n#endif');
    material.userData.shader = shader;
  };
  return material;
}

/* ─────────────────────────── 6 role actors: one plane, cross-faded texture states ─────────────────────────── */
async function buildActors() {
  const textureLoader = new THREE.TextureLoader(), maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const haloTexture = radiusGradientTexture('halo'), ringTexture = radiusGradientTexture('ring'), shadowTexture = makeBlobShadowTexture();
  const totalStates = ROLE_ORDER.reduce((n, id) => n + Object.keys(ROLE_CONFIG[id].states).length, 0); let loadedStates = 0;
  for (const id of ROLE_ORDER) {
    const cfg = ROLE_CONFIG[id], mr = manifest.roles[id], snap = anchorSnapshot(cfg.anchor); if (!mr) throw new Error('manifest 缺少角色 ' + id);
    const pos = snap.position.clone();
    // Clerk: the DESK is read-only and completely locked. Only the person anchor/plane is shifted
    // relative to the desk (0.40 m toward the judge, −Z) and its height is slightly reduced.
    if (cfg.positionLocked) {
      if (Math.abs(pos.x - cfg.lockedSourceX_m * normalized.scale) > .002) throw new Error('书记员锚点位置锁定校验失败：' + pos.x);
      const n = cfg.manualNudge || [0, 0, 0], pf = cfg.personOffsetFromDesk || [0, 0, 0];
      pos.x += n[0] + pf[0]; pos.y += n[1] + pf[1]; pos.z += n[2] + pf[2];
      state.clerkLock = { deskLocked: true, anchorX: snap.position.x, finalX: pos.x, finalZ: pos.z, deskAnchor: snap.position.toArray(), personAnchor: pos.toArray(), personOffsetFromDesk: pf, personOffsetMeters: Math.hypot(...pf), scale: cfg.lockedScale, heightMeters: cfg.spriteHeightMeters, nudgeMeters: n, turns: false, loadedStates: Object.keys(cfg.states), activeArt: cfg.states.front };
    } else if (cfg.placementXZ) { pos.x = cfg.placementXZ[0]; pos.z = cfg.placementXZ[1]; }
    else if (cfg.gateOffset) { pos.x += cfg.gateOffset[0]; pos.z += cfg.gateOffset[1]; }
    if (cfg.baselineLiftY) pos.y += cfg.baselineLiftY; // bust waist baseline: keeps chest/tie/shoulders above the 3D dock lip
    // Fixed manual frame aspect × explicit role height。spriteWidthScale 仅横向加宽立绘（原告女/辩护人女），
    // 让身形比例与同席男性一致；镜像仍由 mesh.scale.x 单独控制，互不影响。
    const h = cfg.spriteHeightMeters, w = h * mr.geometry.canvasW / mr.geometry.canvasH * (cfg.spriteWidthScale || 1), group = new THREE.Group(); group.name = 'ACTOR_' + id; group.position.copy(pos); scene.add(group);
    // 角色贴图单张较小，但弱网仍可能瞬时断流：失败自动重试 2 次再抛错
    const setupTexture = (t) => { t.colorSpace = THREE.SRGBColorSpace; t.flipY = true; t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.anisotropy = maxAniso; return t; };
    const texLoader = async (file) => {
      let lastErr; for (let i = 0; i < 3; i++) {
        try { return setupTexture(await textureLoader.loadAsync(ASSET_ROOT + file)); }
        catch (e) { lastErr = e; await new Promise((r) => setTimeout(r, 400 * (i + 1))); }
      }
      throw lastErr;
    };
    const crisp = {}, soft = {}, alphaMasks = {};
    for (const pose of Object.keys(cfg.states)) {
      const meta = mr.states[pose]; if (!meta) throw new Error(`${id} manifest 缺少已配置状态 ${pose}`);
      const t = await texLoader(meta.file); crisp[pose] = t; soft[pose] = makeSoftTexture(t); alphaMasks[pose] = extractAlphaMask(t); loadedStates++; setLoadProgress(.54 + .40 * loadedStates / totalStates, '正在载入并归一化角色状态：' + cfg.label);
    }
    const initialPose = cfg.defaultPose; if (!crisp[initialPose]) throw new Error(`${id} 缺少默认姿态 ${initialPose}`);
    const material = makeRoleMixMaterial(crisp[initialPose], crisp[initialPose]);
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), material); mesh.name = 'rolePlane_' + id; mesh.position.set(0, h / 2, 0); mesh.frustumCulled = false; mesh.userData.actorId = id; group.add(mesh);
    // Warm back halo (soft additive glow, NOT a silhouette/outline mesh).
    const haloMat = new THREE.SpriteMaterial({ map: haloTexture, color: 0xffbd72, transparent: true, opacity: 0, depthWrite: false, depthTest: true, blending: THREE.AdditiveBlending, toneMapped: false });
    const halo = new THREE.Sprite(haloMat); halo.position.set(0, h * .61, -.055); halo.scale.set(h * .98, h * .80, 1); group.add(halo);
    // Bottom warm-gold soft ring (floor-hugging), shown only for the focused seat.
    const ringMat = new THREE.MeshBasicMaterial({ map: ringTexture, color: 0xffc978, transparent: true, opacity: 0, depthWrite: false, depthTest: true, blending: THREE.AdditiveBlending, toneMapped: false });
    // Soft halo sits just above the visible furniture lip so the warm-gold ring reads around the
    // lower silhouette instead of being buried inside an opaque 3D desk/rail.
    const ringFrac = id === 'judge' ? .30 : id === 'clerk' ? .24 : .36;
    const ring = new THREE.Mesh(new THREE.PlaneGeometry(h * .92, h * .36), ringMat); ring.rotation.x = -Math.PI / 2; ring.position.set(0, h * ringFrac, -.01); group.add(ring);
    // Soft contact shadow keeps the feet / baseline grounded.
    const shadowMat = new THREE.MeshBasicMaterial({ map: shadowTexture, color: 0x000000, transparent: true, opacity: MATERIAL_POLICY.contactShadowOpacity, depthWrite: false, depthTest: true, toneMapped: false });
    const shadow = new THREE.Mesh(new THREE.PlaneGeometry(Math.max(w * .68, h * .52), Math.max(.17, h * .12)), shadowMat); shadow.rotation.x = -Math.PI / 2; shadow.position.set(0, .008, -.015); group.add(shadow);
    const actor = {
      id, cfg, mr, group, mesh, material, w, h, pos: pos.clone(), anchorPos: snap.position.clone(), facingYaw: degToRad(cfg.facingYawDeg),
      crisp, soft, alphaMasks, fromState: initialPose, toState: initialPose, mix: 0,
      visual: { highlight: 0, bright: 1, blur: 0 }, phase: ROLE_ORDER.indexOf(id) * 1.13 + .3, halo, ring, shadow, haloMat, ringMat, shadowMat,
    };
    actors.push(actor); actorById.set(id, actor);
  }
  setLoadProgress(.955, '正在整理灯光与机位'); updateFocusVisuals(.01);
}

/* 四把椅子各自居中到对应人物正后方：X 严格对齐人物锚点；内侧两把前移收回围栏内 */
function pullChairsInsideDock() {
  const ALIGN = [
    ['FURN_Chair_Plaintiff_01', 'lawyer_p', true],
    ['FURN_Chair_Plaintiff_02', 'plaintiff', false],
    ['FURN_Chair_Defendant_01', 'lawyer_d', true],
    ['FURN_Chair_Defendant_02', 'defendant', false],
  ];
  const DZ_WORLD = 0.38;
  for (const [chairName, actorId, pullIn] of ALIGN) {
    const chair = model.getObjectByName(chairName);
    const a = actorById.get(actorId);
    if (!chair || !a) continue;
    chair.position.x = a.pos.x / normalized.scale;                // X 对齐各自人物中心（模型本地坐标）
    if (pullIn) chair.position.z += DZ_WORLD / normalized.scale; // 内侧椅子收回围栏内
  }
}

/* 原/被告席内的木质衬板：沿围栏方向与“原告 / 被告”铭牌同轴（正对两字中间），
   顶面比桌沿低 1.2cm 收口、宽度按桌身内宽内收，整块嵌进桌体并与桌身共用木纹材质，
   既不会再穿过人物立绘，也不会顶穿桌面模型 */
function addDockPanels() {
  const DOCKS = [
    { dock: 'FURN_PlaintiffDock', sign: 'PROP_Sign_Plaintiff', id: 'plaintiff' },
    { dock: 'FURN_DefendantDock', sign: 'PROP_Sign_Defendant', id: 'defendant' },
  ];
  const scale = normalized.scale, invModel = new THREE.Matrix4().copy(model.matrixWorld).invert(), center = new THREE.Vector3();
  for (const d of DOCKS) {
    const dock = model.getObjectByName(d.dock);
    if (!dock) continue;
    const dockBox = new THREE.Box3().setFromObject(dock);           // 桌体世界包围盒：定板宽 / 板高
    const sign = model.getObjectByName(d.sign);
    const signCenterZ = sign ? new THREE.Box3().setFromObject(sign).getCenter(new THREE.Vector3()).z : (dockBox.min.z + dockBox.max.z) * .5;
    // 沿用桌体自身的木纹材质（优先取带贴图的那一份），让挡板和桌面看起来是同一块木料
    let mat = null;
    dock.traverse((o) => { if (mat || !o.isMesh) return; const m = Array.isArray(o.material) ? o.material[0] : o.material; if (m && m.map) mat = m; });
    const topY = dockBox.max.y - 0.012;                              // 顶面收在桌沿以下，避免与桌面共面闪烁
    const width = (dockBox.max.x - dockBox.min.x) - 0.12;           // 左右各留 6cm，整块板收在桌身内
    const panel = new THREE.Mesh(
      new THREE.BoxGeometry(width / scale, topY / scale, 0.06 / scale),
      mat || new THREE.MeshStandardMaterial({ color: 0x5b2f1c, roughness: 0.75 }),
    );
    panel.name = 'PANEL_DockCover_' + d.id;
    center.set((dockBox.min.x + dockBox.max.x) * .5, topY * .5, signCenterZ).applyMatrix4(invModel);
    panel.position.copy(center);
    panel.castShadow = false; panel.receiveShadow = true;
    model.add(panel);
  }
}

function alphaAt(actor, pose, u, v) {
  const m = actor.alphaMasks[pose]; if (!m) return 0;
  const x = clamp(Math.floor(u * m.w), 0, m.w - 1), y = clamp(Math.floor((1 - v) * m.h), 0, m.h - 1);
  return m.data[(y * m.w + x) * 4 + 3];
}
function syncMaterial(actor) {
  const m = actor.material; const useSoft = actor.visual.blur > .5; const set = useSoft ? actor.soft : actor.crisp;
  const fromPose = actor.fromState in set ? actor.fromState : actor.toState, toPose = actor.toState in set ? actor.toState : fromPose;
  const fromTex = set[fromPose], toTex = set[toPose];
  if (m.map !== fromTex) m.map = fromTex;
  m.userData.nextTexture = toTex;
  if (m.userData.shader) { m.userData.shader.uniforms.mapNext.value = toTex; m.userData.shader.uniforms.mapMix.value = actor.mix; }
  m.color.copy(TINT).multiplyScalar(clamp(actor.visual.bright, .1, 1.5));
  // Keep alphaTest / depth / side policy untouched on every frame.
  m.opacity = 1;
}

/* ─────────────────────────── camera rig & poses ─────────────────────────── */
function resolvePreset(spec) {
  const v = { ...spec }; v.pos = spec.pos.map((n) => n === 'CLERK_X' ? actorById.get('clerk').anchorPos.x : n); v.target = spec.target.map((n) => n === 'CLERK_X' ? actorById.get('clerk').anchorPos.x : n); return v;
}
function buildViews() { VIEWS = {}; for (const k of Object.keys(CAMERA_PRESETS)) VIEWS[k] = resolvePreset(CAMERA_PRESETS[k]); }
function wrapAngle(a) { return Math.atan2(Math.sin(a), Math.cos(a)); }
function orbitTheta(pos, target) { return Math.atan2(pos.x - target.x, pos.z - target.z); }
function setOrbitRig(viewName) {
  const v = VIEWS[viewName]; tmpV.copy(camera.position).sub(controls.target); tmpS.setFromVector3(tmpV);
  if (viewName === 'orbit360') {
    // Truly continuous revolution: do NOT stop at the atan2 seam ±π. The raised radius is the safety limit.
    controls.minAzimuthAngle = -Infinity; controls.maxAzimuthAngle = Infinity;
    controls.minPolarAngle = Math.max(.12, tmpS.phi - degToRad(CAMERA_POLICY.verticalOrbitDeg)); controls.maxPolarAngle = Math.min(Math.PI - .12, tmpS.phi + degToRad(CAMERA_POLICY.verticalOrbitDeg));
    controls.minDistance = CAMERA_POLICY.limit360.radiusMin; controls.maxDistance = CAMERA_POLICY.limit360.radiusMax;
  } else {
    const h = degToRad(v.orbitH ?? CAMERA_POLICY.horizontalOrbitDeg), p = degToRad(v.orbitV ?? CAMERA_POLICY.verticalOrbitDeg);
    controls.minAzimuthAngle = tmpS.theta - h; controls.maxAzimuthAngle = tmpS.theta + h;
    controls.minPolarAngle = Math.max(.08, tmpS.phi - p); controls.maxPolarAngle = Math.min(Math.PI - .08, tmpS.phi + p);
    controls.minDistance = v.distanceMin ?? tmpS.radius * CAMERA_POLICY.minZoomFactor; controls.maxDistance = v.distanceMax ?? tmpS.radius * CAMERA_POLICY.maxZoomFactor;
  }
  state.baselineTheta = tmpS.theta; state.baselinePhi = tmpS.phi; state.idleBase = null; state.lastInteraction = performance.now(); controls.enabled = true;
}
function flyTo(viewName, duration = 1.45) {
  const v = VIEWS[viewName]; if (!v) return;
  gsap.killTweensOf(camera.position); gsap.killTweensOf(controls.target); gsap.killTweensOf(camera);
  state.transitioning = true; state.idleBase = null; controls.enabled = false;
  controls.minAzimuthAngle = -Infinity; controls.maxAzimuthAngle = Infinity; controls.minPolarAngle = .035; controls.maxPolarAngle = Math.PI - .035; controls.minDistance = 0; controls.maxDistance = 1e6;
  const pos = new THREE.Vector3(...v.pos), target = new THREE.Vector3(...v.target), ease = 'power3.inOut';
  gsap.to(camera.position, { x: pos.x, y: pos.y, z: pos.z, duration, ease, onUpdate: () => controls.update(), onComplete: () => { setOrbitRig(viewName); state.transitioning = false; } });
  gsap.to(controls.target, { x: target.x, y: target.y, z: target.z, duration, ease });
  gsap.to(camera, { fov: v.fov, duration: duration * .9, ease: 'power2.inOut', onUpdate: () => camera.updateProjectionMatrix() });
  camera.near = CAMERA_POLICY.near; camera.updateProjectionMatrix();
}
function clampCameraInsideRoom() {
  if (state.transitioning || state.view === 'wide' || state.view === 'orbit360') return; // wide is a deliberate outside cutaway; orbit360 stays inside via its safe radius.
  const b = CAMERA_POLICY.wallClamp, p = camera.position; let hit = false;
  const cx = clamp(p.x, b.xMin, b.xMax), cy = clamp(p.y, b.yMin, b.yMax), cz = clamp(p.z, b.zMin, b.zMax);
  if (cx !== p.x || cy !== p.y || cz !== p.z) { p.set(cx, cy, cz); hit = true; }
  if (hit) camera.lookAt(controls.target);
}
function updateFrontWallVisibility() {
  if (!state.frontWall) return;
  const p = camera.position;
  // wide's exterior camera always needs the cutaway. In addition, keep the front wall open for
  // the WHOLE inward part of a camera flight while the lens is still outside/near that wall.
  // state.view becomes the destination immediately on click, so testing only view==='wide'
  // restored the wall while the camera was still at z≈6.8 outside → it filled the frame gray.
  // z>3.30 keeps the cutaway until the lens is safely inside; once settled every interior view
  // (including judge_back, which legitimately looks toward the front wall) shows it again.
  const wideExteriorCutaway = state.view === 'wide' && state.orbitMode === 'limited' && p.z > 3.76;
  const flightNeedsCutaway = state.transitioning && p.z > 3.30;
  state.frontWall.visible = !(wideExteriorCutaway || flightNeedsCutaway);
}

/* ─────────────────────────── focus, dim/blur, state selection ─────────────────────────── */
function canonicalRole(id) { return ROLE_ALIASES[id] || (ROLE_CONFIG[id] ? id : null); }
function activeActorIds() {
  const ids = new Set();
  if (state.focus?.type === 'actor') ids.add(state.focus.id);
  if (state.focus?.type === 'group') for (const a of actors) if (a.cfg.group === state.focus.id) ids.add(a.id);
  if (state.speakingActor && actorById.has(state.speakingActor)) ids.add(state.speakingActor);
  return ids;
}
function updateFocusVisuals(duration = .5) {
  const active = activeActorIds(); const any = active.size > 0;
  for (const a of actors) {
    const on = active.has(a.id);
    gsap.to(a.visual, {
      highlight: on ? 1 : 0,
      bright: any ? (on ? MATERIAL_POLICY.selectedBrightness : MATERIAL_POLICY.unselectedDim) : 1,
      blur: any && !on ? 1 : 0, duration, ease: 'power2.out', overwrite: true,
    });
  }
}
function updateNavActive() {
  let nav = state.view;
  if (nav === 'judge_back') nav = 'judge';
  if (nav === 'lawyer_p' || nav === 'plaintiff') nav = 'left'; else if (nav === 'lawyer_d' || nav === 'defendant') nav = 'right'; else if (nav === 'orbit360') nav = 'orbit360';
  document.querySelectorAll('.dock-btn').forEach((b) => { const v = b.dataset.view; const on = v === nav || (v === 'wide' && nav === 'wide'); b.classList.toggle('is-active', on); });
  document.querySelector('.dock-back').disabled = state.view === 'wide' || state.view === 'orbit360';
}
function updateNameplate() {
  let info = null;
  if (state.view === 'judge_back') info = SPECIAL_LOOK.judge_back; else if (state.view === 'orbit360') info = SPECIAL_LOOK.orbit360;
  else if (state.focus) {
    if (state.focus.type === 'actor') {
      const c = actorById.get(state.focus.id).cfg; info = { title: c.label, kicker: (state.speakingActor === state.focus.id ? '正在发言 · ' : '') + c.kicker, subtitle: c.subtitle };
    }
    else info = GROUP_LOOK[state.focus.id];
  } else if (state.speakingActor) { const c = actorById.get(state.speakingActor).cfg; info = { title: c.label, kicker: '正在发言 · ' + c.kicker, subtitle: c.subtitle }; }
  nameplate.classList.toggle('is-top-left', state.view === 'lawyer_d');
  if (!info) { nameplate.classList.remove('is-visible'); return; }
  $('#np-kicker').textContent = info.kicker; $('#np-title').textContent = info.title; $('#np-subtitle').textContent = info.subtitle;
  nameplate.classList.add('is-visible'); $('#hint').classList.add('is-hidden');
}
function applyViewState(viewName) {
  state.view = viewName;
  if (viewName === 'judge') { state.focus = { type: 'actor', id: 'judge' }; state.speakingActor = null; state.orbitMode = 'limited'; }
  else if (viewName === 'clerk') { state.focus = { type: 'actor', id: 'clerk' }; state.speakingActor = null; state.orbitMode = 'limited'; }
  else if (viewName === 'left') { state.focus = { type: 'group', id: 'plaintiff' }; state.speakingActor = null; state.orbitMode = 'limited'; }
  else if (viewName === 'right') { state.focus = { type: 'group', id: 'defendant' }; state.speakingActor = null; state.orbitMode = 'limited'; }
  else if (viewName === 'judge_back') { state.focus = null; state.speakingActor = null; state.orbitMode = 'limited'; }
  else if (viewName === 'orbit360') { state.focus = null; state.speakingActor = null; state.orbitMode = '360'; }
  else if (ROLE_CONFIG[viewName]) { state.focus = { type: 'actor', id: viewName }; state.speakingActor = null; state.orbitMode = 'limited'; }
  else if (viewName === 'wide' || viewName === 'back') {
    state.view = 'wide'; state.focus = null; state.speakingActor = null; state.orbitMode = 'limited';
    // 返回全景：四名当事人直接落回常态（朝内）姿态，不再播放左右转身的过渡动画
    for (const a of actors) {
      if (a.cfg.group !== 'plaintiff' && a.cfg.group !== 'defendant') continue;
      const pose = resolvedPose(a, a.cfg.normalPose || a.cfg.widePose || a.cfg.defaultPose);
      gsap.killTweensOf(a, 'mix');
      a.fromState = pose; a.toState = pose; a.mix = 0;
      a.mirrored = false; a.mesh.scale.x = 1; // 同时回到素材原朝向，避免飞行途中再左右翻转
    }
  }
  else return false;
  updateFocusVisuals(); updateNameplate(); updateNavActive(); return true;
}
/* 原/被告席两人共用同一组人物特写机位：无论点选人物、外部 focus，还是发言推镜，
   都整组推近同框展示，不再单独特写席上某一个人 */
const LITIGANT_GROUP_VIEW = { lawyer_p: 'left', plaintiff: 'left', lawyer_d: 'right', defendant: 'right' };
function goTo(viewName, opts = {}) {
  if (viewName === 'back') viewName = 'wide';
  viewName = LITIGANT_GROUP_VIEW[viewName] || viewName;
  if (!VIEWS[viewName]) return false;
  applyViewState(viewName); flyTo(viewName, opts.duration ?? 1.45); return true;
}
function selectRole(roleId) {
  const id = canonicalRole(roleId); if (!id) { return false; }
  if (!state.ready) { state.pendingRoles.push(id); return true; }
  return goTo(id);
}
// Stable integration contract. Keep this exact global signature.
window.onSelectRole = function onSelectRole(roleId) { return selectRole(roleId); };
function setSpeaking(roleId, speaking = true, opts = {}) {
  const id = canonicalRole(roleId) || roleId; if (id != null && !actorById.has(id)) return false;
  if (speaking) {
    // opts.fly === false：仅切换发言姿态与高亮，不推近镜头（嵌入 mock-court 时使用）
    if (opts.fly === false) {
      state.speakingActor = id;
    } else {
      // Speaking takes over the highlight from any prior focus; 当事人统一推近整组特写（同框展示），其余角色用各自单人机位。
      const view = LITIGANT_GROUP_VIEW[id] || id;
      applyViewState(view); state.speakingActor = id; flyTo(view, 1.2);
    }
  } else if (state.speakingActor === id) { state.speakingActor = null; }
  updateFocusVisuals(.4); updateNameplate(); updateNavActive(); return true;
}
function toggleJudgeBack() { if (!state.ready) return; goTo(state.view === 'judge' ? 'judge_back' : (state.view === 'judge_back' ? 'judge' : 'judge_back')); }
function setOrbitMode(mode) { if (!state.ready) return false; if (mode === '360' || mode === true) return goTo('orbit360'); if (mode === 'limited' || mode === false) return goTo('wide'); return false; }
function resolvedPose(a, wanted) {
  const seen = new Set(); let cur = wanted;
  while (cur && !a.cfg.states[cur] && !seen.has(cur)) { seen.add(cur); cur = a.cfg.fallbacks?.[cur]; }
  return cur && a.cfg.states[cur] ? cur : a.cfg.defaultPose;
}
function zoneFor(a) {
  const camAz = Math.atan2(camera.position.x - a.pos.x, camera.position.z - a.pos.z);
  const theta = radToDeg(wrapAngle(camAz - a.facingYaw)); const abs = Math.abs(theta);
  if (abs <= 45) return { zone: 'front', theta };
  if (abs <= 110) return { zone: 'side', theta };
  return { zone: 'back', theta };
}
function desiredPose(a) {
  const active = activeActorIds();
  const isLitigant = a.id === 'lawyer_p' || a.id === 'plaintiff' || a.id === 'lawyer_d' || a.id === 'defendant';
  // Round 5: the clerk NEVER turns. clerk_front.png is her single displayed art in wide, all focus
  // modes, speaking, judge_back and both halves of 360. Old side/back files are not loaded at all.
  if (a.id === 'clerk') return resolvedPose(a, 'front');
  // Reverse shot: judge is the viewpoint, litigants show authored inner side portraits only.
  if (state.view === 'judge_back') {
    if (a.id === 'judge') return null;
    if (isLitigant) return 'side';
  }
  if (state.view === 'orbit360') {
    const rearHalf = camera.position.z < controls.target.z;
    if (rearHalf && a.id === 'judge') return null; // rear lens sits too close to the judge bust
    // Litigants stay on their inner side/3-quarter portrait for the entire orbit (never back).
    if (isLitigant) return 'side';
  }
  const anyFocus = active.size > 0;
  if (anyFocus) {
    if (active.has(a.id)) {
      // Round 6: selecting a role always shows its supplied FRONT portrait. Only an explicit
      // speaking role switches to its action-family artwork (judge gavel / lawyer_p side_action /
      // lawyer_d speak / defendant speak; plaintiff & clerk have no action art → front fallback).
      // 本人发言 → 用发言姿态；同席另一人发言 → 也用各自的发言姿态（原被告整组发言）
      const speakingCfg = state.speakingActor && actorById.get(state.speakingActor);
      const sameSideSpeaking = isLitigant && speakingCfg && speakingCfg.cfg.group === a.cfg.group;
      if (state.speakingActor === a.id || sameSideSpeaking) return resolvedPose(a, a.cfg.speakingPose);
      return resolvedPose(a, a.cfg.focusPose);
    }
    // Unselected roles do NOT react to someone else's selection/speech: they keep exactly their
    // wide-scene normal art (judge/clerk front, four litigants inward side). Existing dim/blur
    // highlight is a separate lighting treatment and remains unchanged.
    return resolvedPose(a, a.cfg.normalPose || a.cfg.defaultPose);
  }
  if (state.view === 'wide') return resolvedPose(a, a.cfg.normalPose || a.cfg.widePose || a.cfg.defaultPose);
  const z = zoneFor(a);
  if (z.zone === 'front') return resolvedPose(a, 'front');
  if (z.zone === 'side') return resolvedPose(a, a.cfg.states.side ? 'side' : (z.theta > 0 ? 'side_left' : 'side_right'));
  // A missing authored back portrait must never show a front/side face while every other role
  // shows their back (reverse-view continuity): hide that one bust instead of faking/mirroring a back.
  // (Litigants never enter this branch in reverse/orbit; ordinary presets only use front/side/speak/action.)
  if (a.cfg.states.back && state.view !== 'orbit360' && state.view !== 'judge_back') return 'back';
  return resolvedPose(a, a.cfg.defaultPose);
}
function beginPoseTransition(a, target) {
  if (!target || target === a.toState) return;
  const dominant = a.mix >= .5 ? a.toState : a.fromState;
  a.fromState = a.cfg.states[dominant] ? dominant : target; a.toState = target; a.mix = 0;
  gsap.killTweensOf(a, 'mix');
  gsap.to(a, { mix: 1, duration: MATERIAL_POLICY.poseCrossfadeMs / 1000, ease: 'power1.inOut', overwrite: 'auto', onComplete: () => { if (a.toState === target) { a.fromState = target; a.mix = 0; } } });
}

/* ─────────────────────────── picking & input ─────────────────────────── */
function pickActorAt(clientX, clientY) {
  const r = canvas.getBoundingClientRect(); pointerNdc.x = ((clientX - r.left) / r.width) * 2 - 1; pointerNdc.y = -((clientY - r.top) / r.height) * 2 + 1;
  raycaster.setFromCamera(pointerNdc, camera); const hits = raycaster.intersectObjects(actors.filter(a => a.group.visible).map(a => a.mesh), false);
  for (const hit of hits) {
    const a = actorById.get(hit.object.userData.actorId); if (!a) continue; const uv = hit.uv; if (!uv) continue;
    const al = Math.max(alphaAt(a, a.fromState, uv.x, uv.y), alphaAt(a, a.toState, uv.x, uv.y)); if (al > 48) return a.id;
  }
  return null;
}
function bindInteraction() {
  canvas.addEventListener('pointerdown', (e) => { if (!state.ready || e.button !== 0) return; pointerDown = { x: e.clientX, y: e.clientY, t: performance.now() }; });
  window.addEventListener('pointerup', (e) => {
    if (!pointerDown || !state.ready) { pointerDown = null; return; }
    const dx = e.clientX - pointerDown.x, dy = e.clientY - pointerDown.y, dt = performance.now() - pointerDown.t; pointerDown = null;
    if (Math.hypot(dx, dy) > 6 || dt > 560) return;
    const id = pickActorAt(e.clientX, e.clientY); if (id) selectRole(id);
  });
  canvas.addEventListener('pointermove', (e) => { hoverPending = { x: e.clientX, y: e.clientY }; });
  canvas.addEventListener('pointerleave', () => { hoverPending = null; canvas.classList.remove('is-pointing'); });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  window.addEventListener('keydown', (e) => {
    if (!state.ready) return; const key = e.key.toLowerCase();
    if (key === 'b') toggleJudgeBack(); if (key === 'escape') goTo('wide'); if (key === 'o') setOrbitMode(state.orbitMode === '360' ? 'limited' : '360');
    if (key === '1') goTo('wide'); if (key === '2') goTo('judge'); if (key === '3') goTo('clerk'); if (key === '4') goTo('left'); if (key === '5') goTo('right');
  });
  document.querySelectorAll('.dock-btn').forEach((btn) => btn.addEventListener('click', () => {
    if (!state.ready) return; const target = btn.dataset.view;
    if (target === 'back') { goTo('wide'); return; }
    if (target === 'judge' && state.view === 'judge') { goTo('judge_back'); return; }
    if (target === 'judge' && state.view === 'judge_back') { goTo('judge'); return; }
    goTo(target);
  }));
}

/* ─────────────────────────── per-frame actor / material animation ─────────────────────────── */
function updateActors(dt, time) {
  for (const a of actors) {
    // Camera-facing plane with only a small authored bias toward its logical facing (±7° max): no huge
    // oblique billboard yaw and no mirrored/back-face geometry. Back states are authored textures only.
    const want = desiredPose(a);
    // 原告白衣女 / 被告黑衣女的发言素材是正面像，若完全正对镜头会显得“看着观众”。
    // 这两张发言图额外朝对方座位转过去（最多 50°），让原告面向被告、被告面向原告。
    const faceOpponent = (a.id === 'plaintiff' || a.id === 'lawyer_d') && (want === 'action' || want === 'speak');
    const camAz = Math.atan2(camera.position.x - a.pos.x, camera.position.z - a.pos.z);
    const bias = clamp(wrapAngle(a.facingYaw - camAz) * (faceOpponent ? 1 : .12), -degToRad(faceOpponent ? 44 : 7), degToRad(faceOpponent ? 44 : 7));
    a.group.rotation.y += wrapAngle(camAz + bias - a.group.rotation.y) * (1 - Math.exp(-dt * 8));
    const breathe = reducedMotion ? 0 : Math.sin(time * 1.36 + a.phase) * .0042;
    a.group.position.set(a.pos.x, a.pos.y + breathe, a.pos.z);
    if (want === null) { a.group.visible = false; continue; }
    // Horizontal mirror for authored litigant side portraits is decided from their ACTUAL screen
    // position: a left-of-centre bust must look screen-right and a right-of-centre bust screen-left.
    // Authored gaze: lawyer_p/plaintiff face right(+1); lawyer_d/defendant face left(−1). When the
    // camera goes around to the rear, their projected sides swap, so the same side art is flipped to
    // keep looking inward toward the court centre. No back is ever used for a litigant.
    // 全景（wide）下固定使用素材原朝向：返回全景的飞行途中镜头位置一直在变，按投影判断会在中途
    // 突然左右翻转（看起来像人物先转一下再回正），所以 wide 不参与镜像判断。
    let mirror = false;
    const litigant = (a.id === 'lawyer_p' || a.id === 'plaintiff' || a.id === 'lawyer_d' || a.id === 'defendant');
    // 只在环视/反打这种绕到背后看的机位才按投影翻转；其余机位（全景、双人特写、发言特写）
    // 一律用素材原朝向——原告席朝右（面向被告），被告席朝左（面向原告），不会被翻转成背对对方。
    if ((state.view === 'orbit360' || state.view === 'judge_back') && litigant && (want === 'side' || want === 'side_action')) {
      camera.updateMatrixWorld(); const ndcX = tmpV.copy(a.pos).project(camera).x, authored = (a.id === 'lawyer_p' || a.id === 'plaintiff') ? 1 : -1;
      const desired = Math.abs(ndcX) > .015 ? (ndcX > 0 ? -1 : 1) : authored;
      mirror = desired !== authored;
    }
    a.mirrored = mirror; a.mesh.scale.x = mirror ? -1 : 1;
    // 360 orbit: never let a billboard clip into the lens at the rear wall. When the orbit camera
    // passes right behind the judge chair it becomes a near-camera over-shoulder occluder and hides.
    // 360° orbit clearance is measured to the actor's head volume, not to the foot baseline. The
    // orbit passes about 1.2 units from the inner-side heads; without a soft fade their hair would
    // enter the bottom edge as a giant blurry blob. Hide anyone whose head is inside the lens guard.
    tmpV.set(a.pos.x, a.pos.y + a.h * .94, a.pos.z);
    const cameraTooClose = camera.position.distanceTo(tmpV) < (state.view === 'orbit360' ? 1.45 : .60);
    if (cameraTooClose) { a.group.visible = false; continue; }
    a.group.visible = true; beginPoseTransition(a, want); syncMaterial(a);
    const hi = a.visual.highlight;
    a.haloMat.opacity = hi * (reducedMotion ? .145 : (.14 + Math.sin(time * 1.7 + a.phase) * .022));
    a.halo.visible = a.haloMat.opacity > .004;
    a.ringMat.opacity = hi * (reducedMotion ? .68 : (.66 + Math.sin(time * 1.9 + a.phase) * .06));
    a.ring.visible = a.ringMat.opacity > .004;
    a.shadowMat.opacity = MATERIAL_POLICY.contactShadowOpacity * (.55 + .45 * (a.visual.bright >= .95 ? 1 : .58));
  }
  if (hoverPending && !pointerDown && !state.userInteracting) { const id = pickActorAt(hoverPending.x, hoverPending.y); canvas.classList.toggle('is-pointing', !!id); hoverPending = null; }
}
function updateIdleBreathing(time) {
  if (reducedMotion || state.transitioning || state.userInteracting || !state.ready) return;
  if ((performance.now() - state.lastInteraction) / 1000 < .6) return;
  if (!state.idleBase) { tmpV.copy(camera.position).sub(controls.target); tmpS.setFromVector3(tmpV); state.idleBase = { theta: tmpS.theta, phi: tmpS.phi, radius: tmpS.radius }; }
  const b = state.idleBase; tmpS.theta = b.theta + Math.sin(time * .29) * .0035; tmpS.phi = b.phi + Math.sin(time * .41 + .8) * .0018; tmpS.radius = b.radius * (1 + Math.sin(time * .36 + .3) * .0018);
  tmpV.setFromSpherical(tmpS); camera.position.copy(controls.target).add(tmpV);
}

/* ─────────────────────────── boot / resize / loop ─────────────────────────── */
function resize() {
  if (!renderer) return; const w = window.innerWidth, h = window.innerHeight; camera.aspect = w / h; camera.updateProjectionMatrix();
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2) * state.renderScale); renderer.setSize(w, h, false);
}
async function boot() {
  initRenderer(); animate();
  const manifestResponse = await fetch(ASSET_ROOT + 'manifest.json', { cache: 'no-cache' }); if (!manifestResponse.ok) throw new Error('无法加载 /assets/chars/v2/manifest.json'); manifest = await manifestResponse.json();
  for (const id of ROLE_ORDER) if (!manifest.roles[id]) throw new Error('角色归一化 manifest 缺少 ' + id);
  await loadCourtroom(); await buildActors(); pullChairsInsideDock(); addDockPanels(); buildViews();
  const w = VIEWS.wide; camera.position.set(...w.pos); controls.target.set(...w.target); camera.fov = w.fov; camera.near = CAMERA_POLICY.near; camera.updateProjectionMatrix(); camera.lookAt(controls.target); controls.update(); setOrbitRig('wide');
  bindInteraction(); updateNameplate(); updateNavActive();
  for (const id of state.pendingRoles.splice(0)) selectRole(id);
  renderer.render(scene, camera); state.ready = true; setLoadProgress(1, '庭审现场已就绪');
  await new Promise((resolve) => { const timer = setInterval(() => { if (state.progress > .985) { clearInterval(timer); resolve(); } }, 40); });
  loaderEl.classList.add('is-done'); window.setTimeout(() => loaderEl.setAttribute('aria-hidden', 'true'), 1150);
  window.dispatchEvent(new CustomEvent('courtroom-ready'));
  window.aiCourtroom = {
    ready: true, version: 'v2-refined', onSelectRole: window.onSelectRole, roles: ROLE_ORDER,
    config: { MATERIAL_POLICY, CAMERA_POLICY, ROLE_CONFIG, CAMERA_PRESETS }, presets: Object.keys(VIEWS),
    anchors: Object.fromEntries(Object.entries(anchors).map(([name]) => { const s = anchorSnapshot(name); return [name, { position: s.position.toArray(), direction: s.direction.toArray() }]; })),
    normalized, manifest,
    sceneInventory: (pattern) => { const re = pattern ? new RegExp(pattern) : /Fan|TV|Sign|Chair/; const out = []; model.traverse(o => { if (o.isMesh && re.test(o.name)) out.push({ name: o.name, visible: o.visible, materials: (Array.isArray(o.material) ? o.material : [o.material]).map(m => m && m.name) }); }); return out; },
    goTo, selectRole, focusActor: selectRole, setSpeaking, toggleJudgeBack, setOrbitMode,
    projectActor: (id, fraction = .78) => { const a = actorById.get(canonicalRole(id) || id); if (!a) return null; const v = new THREE.Vector3(a.pos.x, a.pos.y + a.h * fraction, a.pos.z).project(camera); return { x: (v.x + 1) * .5 * window.innerWidth, y: (1 - v.y) * .5 * window.innerHeight, visible: a.group.visible && v.z < 1 }; },
    getState: () => ({
      ready: state.ready, view: state.view, focus: state.focus, speakingActor: state.speakingActor, orbitMode: state.orbitMode, transitioning: state.transitioning, frontWallVisible: !!state.frontWall?.visible, fov: camera.fov, near: camera.near, camera: camera.position.toArray(), target: controls.target.toArray(), renderScale: state.renderScale, fpsSmooth: +state.fpsSmooth.toFixed(1),
      orbitRig: { enabled: controls.enabled, enablePan: controls.enablePan, theta: controls.getAzimuthalAngle(), phi: controls.getPolarAngle(), radius: controls.getDistance(), minAz: controls.minAzimuthAngle, maxAz: controls.maxAzimuthAngle, minPolar: controls.minPolarAngle, maxPolar: controls.maxPolarAngle, minDistance: controls.minDistance, maxDistance: controls.maxDistance },
      actors: Object.fromEntries(actors.map(a => [a.id, { pose: a.toState, from: a.fromState, mix: +a.mix.toFixed(3), crossfading: a.fromState !== a.toState && a.mix > 0 && a.mix < 1, thetaDeg: +zoneFor(a).theta.toFixed(1), stateWeights: a.fromState === a.toState ? { [a.toState]: 1 } : { [a.fromState]: +(1 - a.mix).toFixed(3), [a.toState]: +a.mix.toFixed(3) }, bright: +a.visual.bright.toFixed(3), blur: +a.visual.blur.toFixed(3), highlight: +a.visual.highlight.toFixed(3), visible: a.group.visible, mirrored: !!a.mirrored, position: a.pos.toArray(), height: a.h, width: a.w, softMap: !!a.material.map && a.material.map === a.soft[a.fromState] }])),
      clerkLock: state.clerkLock, cleanup: state.cleanupReport, materialPolicy: { color: '#'+TINT.getHexString(), transparent: actors[0].material.transparent, alphaTest: actors[0].material.alphaTest, depthWrite: actors[0].material.depthWrite, depthTest: actors[0].material.depthTest, side: actors[0].material.side === THREE.DoubleSide ? 'DoubleSide' : String(actors[0].material.side), renderOrder: actors.map(a => a.mesh.renderOrder) },
    }),
  };
}
function animate() {
  requestAnimationFrame(animate); const rawDt = clock.getDelta(); const dt = Math.min(rawDt, .22), time = clock.elapsedTime; paintProgress(); if (!state.ready) return;
  if (!state.transitioning) { controls.update(); clampCameraInsideRoom(); }
  updateActors(dt, time); updateIdleBreathing(time); if (!state.transitioning) clampCameraInsideRoom();
  updateFrontWallVisibility();
  renderer.render(scene, camera);
  if (!state.shadowFrozen) { renderer.shadowMap.autoUpdate = false; state.shadowFrozen = true; }
  if (rawDt > 0 && rawDt < .8) {
    state.fpsSmooth += (Math.min(120, 1 / rawDt) - state.fpsSmooth) * .045; state.qualityTime += rawDt;
    if (state.qualityTime > 2.4) { state.qualityTime = 0; if (state.fpsSmooth < 50 && state.renderScale > .72) { state.renderScale = Math.max(.72, state.renderScale - .12); renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2) * state.renderScale); renderer.setSize(window.innerWidth, window.innerHeight, false); } }
  }
}
window.addEventListener('resize', resize);
window.addEventListener('error', (e) => { if (!state.ready) fail(e.error || e.message); });
boot().catch((err) => { fail(err); });

/**
 * AI 模拟法庭 · 角色 / 机位 / 材质单一配置源（精修 v2）
 * -----------------------------------------------------------------------------
 * 坐标：归一化后的 Three.js 世界（Y↑，摄影机正面朝 −Z 看向审判台，观众视角画面左为 −X）。
 * 角色锚点从 GLB 读取；只有四名当事人（lawyer_p / plaintiff / lawyer_d / defendant）
 * 在 characterGate 中做平面内站位微调。书记员只读手动定位后的 ANCHOR_Clerk，锁定不动。
 */

export const MATERIAL_POLICY = Object.freeze({
  color: 0xffe4c8,          // warm tint for every role/state, exact spec colour
  transparent: true,
  alphaTest: 0.2,
  depthWrite: true,
  depthTest: true,
  side: 'DoubleSide',       // resolved to THREE.DoubleSide at runtime
  selectedBrightness: 1.06, // +6% (inside requested +5~8%)
  unselectedDim: 0.85,      // −15%
  unselectedSoftBlurPx: 1.25,// mild canvas-derived blur texture, only while another role is focused
  poseCrossfadeMs: 250,     // 0.25s pose cross-fade
  contactShadowOpacity: 0.30,
  rimHighlight: 'soft warm-gold bottom ring + faint back halo; NO silhouette outline mesh',
  renderOrderOverride: false,
});

/** canonical role ids are the ids accepted by window.onSelectRole(roleId) */
export const ROLE_ORDER = Object.freeze(['judge', 'clerk', 'lawyer_p', 'plaintiff', 'lawyer_d', 'defendant']);

export const ROLE_CONFIG = Object.freeze({
  judge: {
    roleId: 'judge', label: '审判长', roleZh: '审判长', group: 'judge',
    anchor: 'ANCHOR_Judge', adultStatureMeters: 1.78,
    // +15% over v2 1.035m frame (1.035×1.15=1.19025); keeping the bench anchor, the +15% scale itself raises head/shoulders while the raised camera seats him under the emblem.
    spriteHeightMeters: 1.190, previousHeightMeters: 1.035, previousV1HeightMeters: 0.90, enlargePercent: 15.0, baselineLiftY: 0.0,
    facingYawDeg: 0, defaultPose: 'front', normalPose: 'front', focusPose: 'front', speakingPose: 'action',
    states: { front: 'judge_front.webp', back: 'judge_back.webp', side_left: 'judge_side_left.webp', side_right: 'judge_side_right.webp', speak: 'judge_speak.webp', action: 'judge_action.webp' },
    fallbacks: {}, missing: [],
    subtitle: '合议庭 · 主持庭审', kicker: '审判席 · 当前发言', groupLabel: null,
  },
  clerk: {
    roleId: 'clerk', label: '书记员', roleZh: '书记员', group: 'clerk',
    anchor: 'ANCHOR_Clerk', adultStatureMeters: 1.62,
    spriteHeightMeters: 0.792576, previousHeightMeters: 0.8256, originalHeightMeters: 0.86, shrinkPercent: 4.0, cumulativeShrinkFromOriginalPercent: 7.84,
    // POSITION / SCALE LOCK. These are the manual relocation values baked into the clean GLB.
    // Never reset x to 0 / right, never auto-centre or rescale the clerk station.
    positionLocked: true,
    lockedSourceX_m: -0.85, lockedAnchorBlender: [-0.85, 0.737, 0.89],
    lockedScale: 0.9216, allowedNudgeMetersMax: 0.0, allowedScalePercentMax: 5,
    // Round 4: ONLY the 2.5D person anchor/plane is pulled 0.40 m back toward the judge (−Z).
    // The clerk desk/rostrum/chair/props in the GLB are NOT touched at all (neither moved nor scaled).
    deskLocked: true, personOffsetFromDesk: [0, 0, -0.40],
    deskAnchorWorld: [-0.8040540292369281, 0.9364864121439554, -0.6971621102638916],
    personAnchorWorld: [-0.8040540292369281, 0.9364864121439554, -1.0971621102638916],
    manualNudge: [0, -0.10, 0], // 只下压 10cm：书记员桌（FURN_ClerkRostrum）在人物站位处的桌面高约 0.84m，立绘底边原来悬在 0.936m，下沉后底边收进桌面以下，侧视不再露悬空缝
    facingYawDeg: -55, defaultPose: 'front', normalPose: 'front', focusPose: 'front', speakingPose: 'front', alwaysFront: true, displayStates: ['front'],
    // Round 5: the clerk no longer turns. The supplied clerk_front.png is the ONLY displayed art in
    // every mode (wide/focus/speaking/reverse/360); old side/back files stay archived, never loaded.
    states: { front: 'clerk_front.webp' },
    fallbacks: { speak: 'front', action: 'front', side: 'front', side_left: 'front', side_right: 'front', back: 'front' }, missing: [],
    subtitle: '审判辅助人员 · 记录庭审', kicker: '书记员席 · 法庭记录',
  },
  lawyer_p: {
    roleId: 'lawyer_p', label: '原告律师', roleZh: '原告律师', group: 'plaintiff',
    anchor: 'ANCHOR_Plaintiff_Inner', adultStatureMeters: 1.72,
    // −18.0% against v2 1.36 m. Round 6: normalPose=side (wide / other roles' scenes); selecting
    // this role uses the supplied front; only explicit speaking switches to side_action.
    spriteHeightMeters: 1.1152, previousHeightMeters: 1.36, reducePercent: 18.0,
    facingYawDeg: 90, facingLabel: '朝右（面向法庭中心）', defaultPose: 'side', normalPose: 'side', widePose: 'side', focusPose: 'front', speakingPose: 'side_action',
    // SEATED at plaintiff chair #1: z0.32 is the actual seat-centre depth. x−2.70 与座位中心/外侧原告一致，
    // 使立绘与话筒（x≈−2.33）的距离和原告白衣女（0.37m）相同；椅背由 runtime 后移 0.62（见 SEATING_POLICY）。
    placementXZ: [-2.700, 0.320], seatChair: 'FURN_Chair_Plaintiff_01', seatCenterXZ: [-2.708, 0.322], baselineLiftY: 0.45,
    states: { front: 'lawyer_p_front.webp', side: 'lawyer_p_side.webp', side_action: 'lawyer_p_side_action.webp', back: 'lawyer_p_back.webp' },
    fallbacks: { action: 'side_action', speak: 'side_action' }, missing: [],
    subtitle: '原告方 · 委托诉讼代理人', kicker: '原告席 · 内侧', groupLabel: null,
  },
  plaintiff: {
    roleId: 'plaintiff', label: '原告', roleZh: '原告（女）', group: 'plaintiff',
    anchor: 'ANCHOR_Plaintiff_Outer', adultStatureMeters: 1.66,
    // −13.0% against v2 1.34 m; shrunk into the chair gap and moved left/back into the dock.
    spriteHeightMeters: 1.050, previousHeightMeters: 1.1658, reducePercent: 9.9,
    // 立绘横向加宽：原素材身形偏窄，肩宽/头宽比同席男律师（lawyer_p）窄约 10%，横向 +14% 后比例对齐
    spriteWidthScale: 1.14,
    facingYawDeg: 100, facingLabel: '朝右（面向法庭中心）', defaultPose: 'side', normalPose: 'side', widePose: 'side', focusPose: 'front', speakingPose: 'action',
    // SEATED at plaintiff chair #2: x−2.70 centred on SAME cushion, z1.46 on seat (centre1.381 plus 0.079 front); chair group behind bust, dock rail in front hides lower torso.
    placementXZ: [-2.700, 1.460], seatChair: 'FURN_Chair_Plaintiff_02', seatCenterXZ: [-2.708, 1.381], baselineLiftY: 0.45,
    states: { front: 'plaintiff_front.webp', side: 'plaintiff_side.webp', action: 'plaintiff_action.webp' },
    // 新增 action 素材：发言时使用 plaintiff_action.png
    fallbacks: { speak: 'action', back: 'side' }, missing: ['back'],
    subtitle: '原告方 · 当事人', kicker: '原告席 · 外侧', groupLabel: null,
  },
  lawyer_d: {
    roleId: 'lawyer_d', label: '辩护人', roleZh: '辩护人（女）', group: 'defendant',
    anchor: 'ANCHOR_Defendant_Inner', adultStatureMeters: 1.68,
    // −18.0% against v2 1.36 m；再下调到 1.020 m 与同席男性视觉比例接近
    spriteHeightMeters: 1.050, previousHeightMeters: 1.1152, reducePercent: 5.8,
    // 立绘横向加宽：与同席男被告（defendant）的肩宽比例对齐
    spriteWidthScale: 1.12,
    facingYawDeg: -90, facingLabel: '朝左（面向法庭中心）', defaultPose: 'side', normalPose: 'side', widePose: 'side', focusPose: 'front', speakingPose: 'speak',
    // SEATED at defendant chair #1: seat-centre z0.32, x+2.70 与外侧被告同深度（话筒距离同为 0.37m）；椅背后移，不在铭牌前。
    placementXZ: [2.700, 0.320], seatChair: 'FURN_Chair_Defendant_01', seatCenterXZ: [2.708, 0.322], baselineLiftY: 0.45,
    states: { front: 'lawyer_d_front.webp', side: 'lawyer_d_side.webp', speak: 'lawyer_d_speak.webp', back: 'lawyer_d_back.webp' },
    fallbacks: { action: 'speak' }, missing: ['action'],
    subtitle: '被告方 · 辩护人', kicker: '被告席 · 内侧', groupLabel: null,
  },
  defendant: {
    roleId: 'defendant', label: '被告', roleZh: '被告（男）', group: 'defendant',
    anchor: 'ANCHOR_Defendant_Outer', adultStatureMeters: 1.75,
    // −15.0% against v2 1.38 m; moved right/back into the dock, away from the defendant sign and side rail.
    spriteHeightMeters: 1.1730, previousHeightMeters: 1.38, reducePercent: 15.0,
    facingYawDeg: -100, facingLabel: '朝左（面向法庭中心）', defaultPose: 'side', normalPose: 'side', widePose: 'side', focusPose: 'front', speakingPose: 'speak',
    // SEATED at defendant chair #2: x+2.70 centred on cushion, z1.46 on seat; chair behind bust so brass tacks never pierce face, rail still hides lower torso.
    placementXZ: [2.700, 1.460], seatChair: 'FURN_Chair_Defendant_02', seatCenterXZ: [2.708, 1.381], baselineLiftY: 0.45,
    states: { front: 'defendant_front.webp', side: 'defendant_side.webp', speak: 'defendant_speak.webp', back: 'defendant_back.webp' },
    fallbacks: { action: 'speak' }, missing: ['action'],
    subtitle: '被告方 · 当事人', kicker: '被告席 · 外侧', groupLabel: null,
  },
});

/** Backwards-compatible ids for the existing integration / old bookmarks. */
export const ROLE_ALIASES = Object.freeze({
  judge: 'judge', clerk: 'clerk',
  lawyer_p: 'lawyer_p', plaintiff_lawyer: 'lawyer_p', left_m: 'lawyer_p', left_inner: 'lawyer_p',
  plaintiff: 'plaintiff', plaintiff_client: 'plaintiff', left_f: 'plaintiff', left_outer: 'plaintiff',
  lawyer_d: 'lawyer_d', defense_lawyer: 'lawyer_d', right_f: 'lawyer_d', right_inner: 'lawyer_d',
  defendant: 'defendant', right_m: 'defendant', right_outer: 'defendant',
});

export const GROUP_LOOK = Object.freeze({
  plaintiff: { title: '原告方', kicker: '原告席 · 席位全景', subtitle: '委托诉讼代理人 · 当事人' },
  defendant: { title: '被告方', kicker: '被告席 · 席位全景', subtitle: '辩护人 · 当事人' },
});
export const SPECIAL_LOOK = Object.freeze({
  judge_back: { title: '审判席 · 反打', kicker: '审判长视角 · 俯瞰法庭', subtitle: '台下书记员与诉讼参与人背面' },
  orbit360: { title: '360° 环视', kicker: '受限轨道 · 靠墙回弹', subtitle: '前 / 侧 / 后姿态随相机夹角切换' },
});

/**
 * Camera presets. ALL fov values are 36–40°. Positions/targets are Three.js normalized world.
 * Distances of the four individual litigant views are 2.0–2.8 m, camera 0.30–0.40 m above rail top,
 * with a 5–10° downward pitch. Wide is a pulled-back front cutaway of the room (FOV 38).
 */
export const CAMERA_POLICY = Object.freeze({
  fovMin: 36, fovMax: 40,
  near: 0.15,
  horizontalOrbitDeg: 22,
  verticalOrbitDeg: 8,
  enablePan: false,
  minZoomFactor: 0.88,
  maxZoomFactor: 1.12,
  limit360: { radiusMin: 3.25, radiusMax: 3.72, center: [0, 1.23, 0.05], cameraHeight: 1.88, note: '360° orbit is raised above all chairs/docks so the circular path cannot clip furniture; radial dolly limits stay inside walls.' },
  wallClamp: { xMin: -4.42, xMax: 4.42, zMin: -3.68, zMax: 3.68, yMin: 0.36, yMax: 2.92 },
  railTopY: 1.008, // normalized top of plaintiff/defendant dock
  wideCutaway: true,
});

export const CAMERA_PRESETS = Object.freeze({
  wide:        { kind: 'wide', pos: [0.00, 2.28, 6.95], target: [0.00, 1.34, -0.18], fov: 38, near: 0.15, orbitH: 22, orbitV: 8, distanceMin: 6.25, distanceMax: 7.95, note: '嵌入页面对齐：降低机位、抬高视点，减小俯视角度，避免顶部天花/屋顶压住人物。' },
  judge:       { kind: 'actor', role: 'judge', pos: [0.42, 2.42, 1.32], target: [0.00, 1.36, -3.05], fov: 38, near: 0.15, orbitH: 22, orbitV: 8, note: '抬高偏右的正面机位（仍低于天花）：以高位微俯压迫前景、让1.19m法官头肩完整落在国徽下沿以下。' },
  judge_back:  { kind: 'reverse', pos: [0.06, 1.86, -3.62], target: [0.00, 1.12, 0.55], fov: 40, near: 0.15, orbitH: 22, orbitV: 8, note: '审判席反打；贴近后墙内的安全位置，台下书记员/诉讼参与人切背面姿态，隐藏审判长自身立牌避免挡镜头。' },
  clerk:       { kind: 'actor', role: 'clerk', pos: ['CLERK_X', 1.46, 1.68], target: ['CLERK_X', 1.27, -0.62], fov: 38, near: 0.15, orbitH: 22, orbitV: 8, note: '相机x跟随锁定后的ANCHOR_Clerk.x（约−0.804），仅相机移动，书记员位置/尺度不动。' },
  left:        { kind: 'group', group: 'plaintiff', pos: [-0.30, 1.40, 3.20], target: [-2.30, 1.10, 1.30], fov: 40, near: 0.15, orbitH: 20, orbitV: 8, note: '原告席双人已坐到2号/1号椅；相机从室内前部略偏左斜向取景，距目标2.76m、高出围栏0.39m、俯6.2°，两座均完整入画。' },
  right:       { kind: 'group', group: 'defendant', pos: [0.30, 1.40, 3.20], target: [2.30, 1.10, 1.30], fov: 40, near: 0.15, orbitH: 20, orbitV: 8, note: '被告席双人；与原告席镜像，两座均完整入画且“被告”标牌可见。' },
  lawyer_p:    { kind: 'actor', role: 'lawyer_p', pos: [-0.14, 1.38, 1.45], target: [-2.70, 1.13, 0.32], fov: 40, near: 0.15, orbitH: 20, orbitV: 8, note: '原告律师个人近景随立绘后移 0.26m 平移（距离/俯角不变）：距2.80m、高出围栏0.372m、俯5.1°。' },
  plaintiff:   { kind: 'actor', role: 'plaintiff', pos: [-0.90, 1.38, 3.43], target: [-2.70, 1.06, 1.46], fov: 38, near: 0.15, orbitH: 20, orbitV: 8, note: '原告女个人近景跟到座位#2：距2.67m、俯6.8°；动作图待补，回退front。' },
  lawyer_d:    { kind: 'actor', role: 'lawyer_d', pos: [0.14, 1.38, 1.45], target: [2.70, 1.13, 0.32], fov: 40, near: 0.15, orbitH: 20, orbitV: 8, note: '辩护人个人近景随立绘后移 0.26m 平移（距离/俯角不变）：距2.80m、俯5.1°、speak。' },
  defendant:   { kind: 'actor', role: 'defendant', pos: [0.90, 1.38, 3.43], target: [2.70, 1.06, 1.46], fov: 38, near: 0.15, orbitH: 20, orbitV: 8, note: '被告个人近景跟到右侧座位#2：距2.67m、俯6.8°、speak。' },
  orbit360:    { kind: 'orbit360', pos: [0.00, 2.35, 3.42], target: [0.00, 1.23, 0.05], fov: 40, near: 0.15, orbitH: 180, orbitV: 8, note: '可选高机位自由环视：水平半径约3.41、球半径约3.60，镜头高度约1.9~2.9m，始终高于椅背/围栏顶；受距离与极角双限制，靠墙不溢出、不穿家具。' },
});

/**
 * Seated staging fix. The four litigant busts are placed on the real cushions behind the dock rails.
 * The supplied 3D chairs face the audience, so their carved backs extended south of the cushion
 * centres and occluded faces/torsos. We re-lay ONLY those four chair groups 0.62 scene units north
 * (negative Z, in normalized world) behind the seated busts. All other furniture remains untouched.
 */
export const SEATING_POLICY = Object.freeze({
  chairSetbackWorldZ: -0.62,
  chairs: ['FURN_Chair_Plaintiff_01', 'FURN_Chair_Plaintiff_02', 'FURN_Chair_Defendant_01', 'FURN_Chair_Defendant_02'],
  method: 'runtime translation of each chair Group toward local -Z by |dz|/modelScale; geometry untouched, cast shadows refresh from new location before first render',
});

export const VISUAL_CLEANUP = Object.freeze({
  hideFanObject: 'PROP_Fan_Pedestal',
  signTextExtraScale: 0.62,        // additional −38% relative to current clean GLB's already-shrunk text
  signTextTotalOriginalScale: 0.496,
  ceilingEmissiveScale: 0.83,      // −17%
  ceilingBounceScale: 0.83,
  chairColor: [0.80, 0.82, 0.88],
  chairRoughnessBoost: 0.18,
  chairClearcoatScale: 0.30,
  chairEnvScale: 0.62,
  warmAmbientColor: 0xffcf9c,
  tvStandbyColor: 0x0a1118,
  removeOutlineLayer: true,
});

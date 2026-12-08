import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { Color, PieceSymbol, Square } from 'chess.js';
import type { ChessSnapshot } from '../chess/engine';
import { squareToCoords, coordsToSquare } from '../chess/engine';
import { sortCapturedPieces } from '../ui/pieceIcons';
import type { ShaderPresetEntry, ThemeEntry } from '../cms/types';
import { createPieceGeometries, type PieceGeometryMap, type PieceStyle } from './pieceGeometry';
import { TABLE_CAUSTICS_FRAGMENT, TABLE_CAUSTICS_VERTEX } from './shaders/tableCaustics.glsl';
import { BOARD_TILE_FRAGMENT, BOARD_TILE_VERTEX } from './shaders/boardTile.glsl';
import {
  bakeCrackleTexture,
  createCeramicPieceMaterial,
  type DissolveUniforms,
  type PieceShaderUniforms,
} from './shaders/ceramicPiece.glsl';
import { MOTES_FRAGMENT, MOTES_VERTEX } from './shaders/atmosphericMotes.glsl';
import { ArrowLayer, type BoardArrow } from './ArrowLayer';
import { MoveBadgeLayer, type MoveBadge } from './MoveBadgeLayer';

export type CameraViewPreset = 'player' | 'studio' | 'top' | 'low' | 'flat' | 'black';
/** A free camera view, stored from White's side so it can be mirrored when the board flips. */
export interface CameraPose {
  pos: [number, number, number];
  target: [number, number, number];
  fov: number;
}
export type QualityTier = 'auto' | 'high' | 'medium' | 'low';
export type RenderMode = 'full' | 'background' | 'paused';

interface PieceVisual {
  mesh: THREE.Mesh;
  type: PieceSymbol;
  color: Color;
  square: Square;
  targetPos: THREE.Vector3;
  animFrom: THREE.Vector3;
  animProgress: number;
  isAnimating: boolean;
  topple: number;
  toppleTarget: number;
}

interface DyingPiece {
  mesh: THREE.Mesh;
  t: number;
}

export interface BoardDecor {
  selected: Square | null;
  legalTargets: Square[];
  captureTargets: Square[];
  /** Queued premoves; their squares get the premove wash. */
  premoves?: readonly { from: Square; to: Square }[];
  /** Externally supplied arrows (engine best move, hints, lessons). User arrows are managed here. */
  arrows?: BoardArrow[];
  /** Extra marked squares (lesson goals, hints). */
  marks?: Square[];
}

export interface SceneStats {
  fps: number;
  drawCalls: number;
  triangles: number;
  dpr: number;
  tier: Exclude<QualityTier, 'auto'>;
}

const TILE_SIZE = 1.0;
const BOARD_OFFSET = 3.5 * TILE_SIZE;
const BOARD_TOP_Y = 0.14;
const DRAG_LIFT = 0.52;

export function squareToWorld(square: Square): THREE.Vector3 {
  const { file, rank } = squareToCoords(square);
  return new THREE.Vector3(file * TILE_SIZE - BOARD_OFFSET, BOARD_TOP_Y, (7 - rank) * TILE_SIZE - BOARD_OFFSET);
}

/** Camera presets from White's side. Black's side mirrors x/z. */
const WHITE_PRESETS: Record<Exclude<CameraViewPreset, 'black'>, { pos: THREE.Vector3; target: THREE.Vector3; fovMul?: number }> = {
  // Straight behind the player and high enough that no piece hides another: the default.
  player: { pos: new THREE.Vector3(0, 14.6, 10.6), target: new THREE.Vector3(0, -0.35, 0.15) },
  studio: { pos: new THREE.Vector3(-4.6, 8.8, 10.8), target: new THREE.Vector3(0, -0.25, 0.55) },
  top: { pos: new THREE.Vector3(0.0, 13.6, 0.8), target: new THREE.Vector3(0, 0.0, 0.25) },
  low: { pos: new THREE.Vector3(6.8, 4.6, 7.8), target: new THREE.Vector3(0, 0.35, 0.15) },
  flat: { pos: new THREE.Vector3(0.0, 34, 0.02), target: new THREE.Vector3(0, 0, 0), fovMul: 0.42 },
};

// maxPixels caps the rendered pixel count (fill rate is what limits integrated GPUs): Medium
// renders a 1080p-class stage at about 93% resolution, which keeps an Intel HD 620 at 60 fps.
const TIER_CONFIG = {
  high: { maxDpr: 2, maxPixels: Infinity, shadow: 2048, motes: 220, quality: 2, lathe: 48 },
  medium: { maxDpr: 1.5, maxPixels: 1_500_000, shadow: 1024, motes: 150, quality: 1, lathe: 40 },
  low: { maxDpr: 1, maxPixels: 1_000_000, shadow: 1024, motes: 70, quality: 0, lathe: 32 },
} as const;

const PIECE_RADIUS: Record<PieceSymbol, number> = { p: 0.31, n: 0.34, b: 0.33, r: 0.34, q: 0.36, k: 0.38 };

export interface ChessSceneCallbacks {
  onSquareClick: (square: Square) => void;
  onPieceInspect?: (type: PieceSymbol, color: Color, square: Square) => void;
  canDragPiece?: (square: Square, color: Color) => boolean;
  onPieceDragStart?: (square: Square) => boolean;
  onPieceDropMove?: (from: Square, to: Square) => boolean;
  /** Fired when the user's right-click arrows/marks change. */
  onAnnotate?: (arrows: BoardArrow[], marks: Square[]) => void;
  /** Right click: cancels queued premoves, as on chess.com. */
  onRightClick?: () => void;
}

function makeBlobTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(0,0,0,0.85)');
  g.addColorStop(0.55, 'rgba(0,0,0,0.35)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class ChessScene {
  private readonly container: HTMLElement;
  private readonly callbacks: ChessSceneCallbacks;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly controls: OrbitControls;
  private readonly timer = new THREE.Timer();
  private readonly raycaster = new THREE.Raycaster();
  private readonly pointer = new THREE.Vector2();

  private geometries: PieceGeometryMap;
  private pieceStyle: PieceStyle = 'classic';
  private readonly latheSegments: number;
  private readonly pieceUniforms: PieceShaderUniforms;
  private readonly whitePieceMat: THREE.MeshStandardMaterial;
  private readonly blackPieceMat: THREE.MeshStandardMaterial;
  private readonly dissolve: DissolveUniforms;
  private readonly dyingWhiteMat: THREE.MeshStandardMaterial;
  private readonly dyingBlackMat: THREE.MeshStandardMaterial;
  private readonly proxyGeo = new THREE.CylinderGeometry(0.32, 0.36, 1.2, 10);
  private readonly proxyMat = new THREE.MeshBasicMaterial({ visible: false });

  private readonly tableMaterial: THREE.ShaderMaterial;
  private readonly motesMaterial: THREE.ShaderMaterial;
  private readonly motesGeo: THREE.BufferGeometry;
  private readonly frameMaterial: THREE.MeshStandardMaterial;
  private shadowCatcherMat!: THREE.ShadowMaterial;
  private readonly trimMaterial: THREE.MeshStandardMaterial;
  private readonly trayMaterial: THREE.MeshStandardMaterial;
  private readonly leftTray: THREE.Mesh;
  private readonly rightTray: THREE.Mesh;
  private readonly labelMaterial: THREE.MeshBasicMaterial;
  private labelPlane: THREE.Mesh | null = null;

  private readonly keyLight: THREE.DirectionalLight;
  private readonly rimLight: THREE.SpotLight;
  private readonly ambientLight: THREE.HemisphereLight;

  // Instanced board
  private readonly tiles: THREE.InstancedMesh;
  private readonly tileMaterial: THREE.ShaderMaterial;
  private readonly stateA: THREE.InstancedBufferAttribute;
  private readonly stateB: THREE.InstancedBufferAttribute;
  private readonly targetA = new Float32Array(64 * 4);
  private readonly targetB = new Float32Array(64 * 4);
  private tilesSettled = false;

  // Contact shadow blobs (one instanced draw)
  private readonly blobs: THREE.InstancedMesh;
  private readonly tmpMatrix = new THREE.Matrix4();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpScale = new THREE.Vector3();
  private readonly tmpPos = new THREE.Vector3();

  private readonly pieceGroup = new THREE.Group();
  private readonly deadPieceGroup = new THREE.Group();
  private readonly deadPool: THREE.Mesh[] = [];
  private pieceVisuals: PieceVisual[] = [];
  private dying: DyingPiece[] = [];

  private readonly arrows: ArrowLayer;
  private readonly moveBadge = new MoveBadgeLayer();
  private readonly badgeAnchor = new THREE.Vector3();
  private externalArrows: BoardArrow[] = [];
  private userArrows: BoardArrow[] = [];
  private userMarks = new Set<Square>();
  private externalMarks = new Set<Square>();
  private rightDragFrom: Square | null = null;

  private readonly dragPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -(BOARD_TOP_Y + DRAG_LIFT));
  private readonly dragIntersect = new THREE.Vector3();
  private dragState: {
    piece: PieceVisual;
    fromSquare: Square;
    wasAlreadySelected: boolean;
    hasDragged: boolean;
    hoverTarget: Square | null;
  } | null = null;

  private targetShaderMode = 0.0;
  private currentShaderMode = 0.0;
  private targetClean = 0.0;
  private currentClean = 0.0;
  private backFillLight!: THREE.DirectionalLight;
  private rainBoostTarget = 1;
  private hoveredSquare: Square | null = null;
  private decor: BoardDecor = { selected: null, legalTargets: [], captureTargets: [] };
  private lastMove: { from: Square; to: Square } | null = null;
  private checkedKingSquare: Square | null = null;
  private animSpeed = 1;

  private orientation: Color = 'w';
  private preset: Exclude<CameraViewPreset, 'black'> = 'player';
  private locked = false;
  /** The user's own view while the camera is locked (White's frame); null means the preset. */
  private customPose: CameraPose | null = null;
  private attract = false;
  private insets = { left: 0, right: 0, top: 0, bottom: 0 };
  private viewOffsetX = 0;
  private viewOffsetTarget = 0;
  private viewOffsetY = 0;
  private poseDistance = 0;
  private viewOffsetYTarget = 0;
  private cameraTransition = {
    active: false,
    targetPos: WHITE_PRESETS.player.pos.clone(),
    targetLook: WHITE_PRESETS.player.target.clone(),
    targetFov: 40,
  };

  // Quality / perf
  private tierSetting: QualityTier = 'auto';
  private tier: Exclude<QualityTier, 'auto'> = 'medium';
  private dpr = 1;
  private dprCeiling = 2;
  private frameAccum = 0;
  private frameCount = 0;
  private goodWindows = 0;
  private fpsEma = 60;
  private renderMode: RenderMode = 'full';
  private frameSkip = 0;
  private shadowFrames = 4;

  private pendingPointer: PointerEvent | null = null;
  private pointerDownPos = { x: 0, y: 0 };
  private rafId = 0;
  private disposed = false;
  private interactive = true;

  constructor(
    container: HTMLElement,
    initialTheme: ThemeEntry,
    initialShader: ShaderPresetEntry,
    callbacks: ChessSceneCallbacks,
    opts: { quality?: QualityTier } = {},
  ) {
    this.container = container;
    this.callbacks = callbacks;
    this.tierSetting = opts.quality ?? 'auto';
    this.tier = this.tierSetting === 'auto' ? this.guessTier() : this.tierSetting;
    const cfg = TIER_CONFIG[this.tier];

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: false,
    });
    this.dprCeiling = this.maxDprFor(this.tier);
    this.dpr = this.dprCeiling;
    this.renderer.setPixelRatio(this.dpr);
    const { w, h } = this.size();
    this.renderer.setSize(w, h);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(initialTheme.tableBase);
    this.scene.fog = new THREE.FogExp2(initialTheme.tableBase, 0.022);

    // Image-based lighting gives the glaze real reflections (prefiltered once).
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.36;
    pmrem.dispose();

    const aspect = w / h;
    this.camera = new THREE.PerspectiveCamera(this.computeFov(aspect), aspect, 0.1, 120);
    const initial = this.presetPose('player', aspect);
    this.camera.position.copy(initial.pos);
    this.cameraTransition.targetPos.copy(initial.pos);
    this.cameraTransition.targetLook.copy(initial.target);
    this.cameraTransition.targetFov = initial.fov;

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.06;
    this.controls.maxPolarAngle = Math.PI * 0.46;
    this.controls.minPolarAngle = 0.0;
    this.controls.minDistance = 6.5;
    this.controls.maxDistance = 40.0;
    this.controls.enablePan = false;
    this.controls.autoRotateSpeed = 0.35;
    this.controls.target.copy(initial.target);
    this.controls.addEventListener('start', () => {
      this.cameraTransition.active = false;
    });

    // Lighting
    this.ambientLight = new THREE.HemisphereLight('#b7c9e6', initialTheme.tableBase, 0.8);
    this.scene.add(this.ambientLight);

    this.keyLight = new THREE.DirectionalLight(initialTheme.keyLightColor, 2.25);
    this.keyLight.position.set(6.5, 11.5, 5.5);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(cfg.shadow, cfg.shadow);
    this.keyLight.shadow.camera.near = 2;
    this.keyLight.shadow.camera.far = 28;
    const d = 6.6;
    this.keyLight.shadow.camera.left = -d;
    this.keyLight.shadow.camera.right = d;
    this.keyLight.shadow.camera.top = d;
    this.keyLight.shadow.camera.bottom = -d;
    this.keyLight.shadow.bias = -0.0005;
    this.keyLight.shadow.normalBias = 0.02;
    this.scene.add(this.keyLight);

    this.backFillLight = new THREE.DirectionalLight('#6b98f2', 0.9);
    this.backFillLight.position.set(-5.5, 6.5, -8.5);
    this.scene.add(this.backFillLight);

    this.rimLight = new THREE.SpotLight(initialTheme.keyLightColor, 10, 28, Math.PI * 0.42, 0.85, 1.3);
    this.rimLight.position.set(-7.5, 9.6, -7.8);
    this.scene.add(this.rimLight);

    // Table GLSL plane. Drawn last among opaques so pixels hidden by the board are depth-rejected.
    const initialMode = initialTheme.shaderMode === 'kiln' ? 1.0 : 0.0;
    this.targetShaderMode = initialMode;
    this.currentShaderMode = initialMode;
    const initialClean = initialTheme.shaderMode === 'clean' ? 1.0 : 0.0;
    this.targetClean = initialClean;
    this.currentClean = initialClean;
    this.tableMaterial = new THREE.ShaderMaterial({
      vertexShader: TABLE_CAUSTICS_VERTEX,
      fragmentShader: TABLE_CAUSTICS_FRAGMENT,
      defines: { QUALITY: cfg.quality },
      uniforms: {
        uTime: { value: 0 },
        uShaderMode: { value: initialMode },
        uTableBase: { value: new THREE.Color(initialTheme.tableBase) },
        uAccentColor: { value: new THREE.Color(initialTheme.accentColor) },
        uKeyLightColor: { value: new THREE.Color(initialTheme.keyLightColor) },
        uRippleAmplitude: { value: initialShader.rippleAmplitude },
        uRippleFrequency: { value: initialShader.rippleFrequency },
        uCausticIntensity: { value: initialShader.causticIntensity },
        uGrainStrength: { value: initialShader.grainStrength },
        uActiveWorldPos: { value: new THREE.Vector3(0, 0, 0) },
        uActiveIntensity: { value: 0 },
        uCheckWorldPos: { value: new THREE.Vector3(0, 0, 0) },
        uCheckIntensity: { value: 0 },
        uRainBoost: { value: 1 },
        uClean: { value: initialClean },
      },
    });
    const tablePlane = new THREE.Mesh(new THREE.PlaneGeometry(140, 140), this.tableMaterial);
    tablePlane.rotation.x = -Math.PI * 0.5;
    tablePlane.position.y = -0.08;
    tablePlane.renderOrder = 10;
    this.scene.add(tablePlane);

    // Plinth, bevel trim and a chamfered lip
    this.frameMaterial = new THREE.MeshStandardMaterial({
      color: new THREE.Color(initialTheme.darkSquare).multiplyScalar(0.85),
      roughness: 0.24,
      metalness: 0.35,
    });
    const plinth = new THREE.Mesh(new THREE.BoxGeometry(8.88, 0.24, 8.88), this.frameMaterial);
    plinth.position.y = -0.02;
    plinth.receiveShadow = true;
    plinth.castShadow = true;
    this.scene.add(plinth);

    this.trimMaterial = new THREE.MeshStandardMaterial({
      color: new THREE.Color(initialTheme.accentColor).multiplyScalar(0.62),
      roughness: 0.62,
      metalness: 0.34,
      emissive: new THREE.Color(initialTheme.accentColor),
      emissiveIntensity: 0.04,
    });
    const trim = new THREE.Mesh(new THREE.BoxGeometry(8.94, 0.04, 8.94), this.trimMaterial);
    trim.position.y = 0.04;
    this.scene.add(trim);
    const lip = new THREE.Mesh(new THREE.BoxGeometry(8.16, 0.012, 8.16), this.trimMaterial);
    lip.position.y = BOARD_TOP_Y - 0.075;
    this.scene.add(lip);

    // Graveyard trays: low, slim slabs that grow a second column only when needed.
    this.trayMaterial = new THREE.MeshStandardMaterial({
      color: new THREE.Color(initialTheme.darkSquare).multiplyScalar(0.7),
      roughness: 0.55,
      metalness: 0.2,
    });
    const trayGeo = new THREE.BoxGeometry(1, 0.035, 7.3);
    this.leftTray = new THREE.Mesh(trayGeo, this.trayMaterial);
    this.leftTray.receiveShadow = true;
    this.leftTray.visible = false;
    this.scene.add(this.leftTray);
    this.rightTray = new THREE.Mesh(trayGeo, this.trayMaterial);
    this.rightTray.receiveShadow = true;
    this.rightTray.visible = false;
    this.scene.add(this.rightTray);

    // Coordinates: one atlas plane (was 32 meshes).
    this.labelMaterial = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false });
    const labelPlane = new THREE.Mesh(new THREE.PlaneGeometry(8.88, 8.88), this.labelMaterial);
    labelPlane.rotation.x = -Math.PI * 0.5;
    labelPlane.position.y = 0.105;
    labelPlane.renderOrder = 3;
    this.labelPlane = labelPlane;
    this.scene.add(labelPlane);
    this.drawCoordinateAtlas();
    void document.fonts?.ready.then(() => this.drawCoordinateAtlas());

    // Instanced tiles
    const tileGeo = new THREE.BoxGeometry(TILE_SIZE * 0.985, 0.08, TILE_SIZE * 0.985);
    this.stateA = new THREE.InstancedBufferAttribute(new Float32Array(64 * 4), 4);
    this.stateB = new THREE.InstancedBufferAttribute(new Float32Array(64 * 4), 4);
    this.stateA.setUsage(THREE.DynamicDrawUsage);
    this.stateB.setUsage(THREE.DynamicDrawUsage);
    const light = new Float32Array(64);
    this.tileMaterial = new THREE.ShaderMaterial({
      vertexShader: BOARD_TILE_VERTEX,
      fragmentShader: BOARD_TILE_FRAGMENT,
      uniforms: {
        uTime: { value: 0 },
        uShaderMode: { value: initialMode },
        uLightColor: { value: new THREE.Color(initialTheme.lightSquare) },
        uDarkColor: { value: new THREE.Color(initialTheme.darkSquare) },
        uAccentColor: { value: new THREE.Color(initialTheme.accentColor) },
        uKeyLightColor: { value: new THREE.Color(initialTheme.keyLightColor) },
        uGrainStrength: { value: initialShader.grainStrength },
        uRoughness: { value: initialTheme.glazeRoughness },
        uShowLegal: { value: 1 },
        uClean: { value: initialTheme.shaderMode === 'clean' ? 1 : 0 },
      },
    });
    this.tiles = new THREE.InstancedMesh(tileGeo, this.tileMaterial, 64);
    for (let rank = 0; rank < 8; rank++) {
      for (let file = 0; file < 8; file++) {
        const idx = rank * 8 + file;
        const pos = squareToWorld(coordsToSquare(file, rank));
        this.tmpMatrix.makeTranslation(pos.x, BOARD_TOP_Y - 0.04, pos.z);
        this.tiles.setMatrixAt(idx, this.tmpMatrix);
        light[idx] = (file + rank) % 2 === 1 ? 1 : 0;
      }
    }
    tileGeo.setAttribute('aStateA', this.stateA);
    tileGeo.setAttribute('aStateB', this.stateB);
    tileGeo.setAttribute('aLight', new THREE.InstancedBufferAttribute(light, 1));
    this.tiles.instanceMatrix.needsUpdate = true;
    this.tiles.computeBoundingSphere();
    this.scene.add(this.tiles);

    this.shadowCatcherMat = new THREE.ShadowMaterial({ opacity: 0.42 });
    const shadowCatcher = new THREE.Mesh(new THREE.PlaneGeometry(8.0, 8.0), this.shadowCatcherMat);
    shadowCatcher.rotation.x = -Math.PI * 0.5;
    shadowCatcher.position.y = BOARD_TOP_Y + 0.002;
    shadowCatcher.receiveShadow = true;
    shadowCatcher.renderOrder = 2;
    this.scene.add(shadowCatcher);

    // Contact shadow blobs
    const blobGeo = new THREE.PlaneGeometry(1, 1);
    blobGeo.rotateX(-Math.PI / 2);
    this.blobs = new THREE.InstancedMesh(
      blobGeo,
      new THREE.MeshBasicMaterial({ map: makeBlobTexture(), transparent: true, depthWrite: false, opacity: 0.55 }),
      48,
    );
    this.blobs.count = 0;
    this.blobs.renderOrder = 3;
    this.blobs.frustumCulled = false;
    this.scene.add(this.blobs);

    this.arrows = new ArrowLayer(BOARD_TOP_Y + 0.012);
    this.scene.add(this.arrows.group);
    this.scene.add(this.moveBadge.group);

    // Pieces
    this.latheSegments = cfg.lathe;
    this.geometries = createPieceGeometries(cfg.lathe);
    this.pieceUniforms = {
      uRimColor: { value: new THREE.Color(initialTheme.keyLightColor) },
      uFresnelPower: { value: initialShader.fresnelPower },
      uCrackleIntensity: { value: initialTheme.crackleIntensity },
      uHighlight: { value: 0 },
      uIsWhite: { value: 1 },
      uCrackleMap: { value: bakeCrackleTexture(this.renderer) },
      uKeyDir: { value: this.keyLight.position.clone().sub(this.keyLight.target.position).normalize() },
      uFormStrength: { value: 1 },
      uInkEdge: { value: initialTheme.shaderMode === 'clean' ? 1 : 0.45 },
    };
    this.whitePieceMat = createCeramicPieceMaterial(initialTheme.whitePiece, initialTheme.glazeRoughness, true, this.pieceUniforms);
    this.blackPieceMat = createCeramicPieceMaterial(
      initialTheme.blackPiece,
      Math.min(0.65, initialTheme.glazeRoughness + 0.14),
      false,
      this.pieceUniforms,
    );
    this.dissolve = { uDissolve: { value: 0 }, uEmberColor: { value: new THREE.Color(initialTheme.accentColor) } };
    this.dyingWhiteMat = createCeramicPieceMaterial(initialTheme.whitePiece, initialTheme.glazeRoughness, true, this.pieceUniforms, this.dissolve);
    this.dyingBlackMat = createCeramicPieceMaterial(
      initialTheme.blackPiece,
      Math.min(0.65, initialTheme.glazeRoughness + 0.14),
      false,
      this.pieceUniforms,
      this.dissolve,
    );
    this.scene.add(this.pieceGroup);
    this.scene.add(this.deadPieceGroup);

    const motes = this.buildAtmosphericMotes(initialTheme, initialShader);
    this.motesMaterial = motes.mat;
    this.motesGeo = motes.geo;
    this.motesGeo.setDrawRange(0, cfg.motes);

    this.bindEvents();
    this.animate();
  }

  // ---------------------------------------------------------------- setup helpers

  private size(): { w: number; h: number } {
    return {
      w: this.container.clientWidth || window.innerWidth,
      h: this.container.clientHeight || window.innerHeight,
    };
  }

  /** Highest pixel ratio a tier allows at the current stage size. */
  private maxDprFor(tier: Exclude<QualityTier, 'auto'>): number {
    const cfg = TIER_CONFIG[tier];
    const { w, h } = this.size();
    const budget = Math.sqrt(cfg.maxPixels / Math.max(1, w * h));
    return Math.max(0.75, Math.min(window.devicePixelRatio || 1, cfg.maxDpr, budget));
  }

  private guessTier(): Exclude<QualityTier, 'auto'> {
    const cores = navigator.hardwareConcurrency || 4;
    const mobile = /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent);
    if (mobile || cores <= 4) return 'medium';
    return 'high';
  }

  private drawCoordinateAtlas(): void {
    const S = 1024;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = S;
    const ctx = canvas.getContext('2d')!;
    const toPx = (world: number) => ((world + 4.44) / 8.88) * S;
    ctx.fillStyle = 'rgba(220, 228, 240, 0.55)';
    ctx.font = '500 30px "Fragment Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const files = 'abcdefgh';
    const draw = (text: string, x: number, y: number, flip: boolean) => {
      ctx.save();
      ctx.translate(x, y);
      if (flip) ctx.rotate(Math.PI);
      ctx.fillText(text, 0, 0);
      ctx.restore();
    };
    for (let i = 0; i < 8; i++) {
      const x = toPx(i * TILE_SIZE - BOARD_OFFSET);
      draw(files[i], x, toPx(4.22), false);
      draw(files[i], x, toPx(-4.22), true);
      const z = toPx((7 - i) * TILE_SIZE - BOARD_OFFSET);
      draw(String(i + 1), toPx(-4.22), z, false);
      draw(String(i + 1), toPx(4.22), z, true);
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    this.labelMaterial.map?.dispose();
    this.labelMaterial.map = tex;
    this.labelMaterial.needsUpdate = true;
  }

  private buildAtmosphericMotes(theme: ThemeEntry, shader: ShaderPresetEntry): { mat: THREE.ShaderMaterial; geo: THREE.BufferGeometry } {
    const count = 220;
    const positions = new Float32Array(count * 3);
    const phases = new Float32Array(count);
    const speeds = new Float32Array(count);
    const scales = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      positions[i * 3] = (Math.random() - 0.5) * 18;
      positions[i * 3 + 1] = Math.random() * 8.5;
      positions[i * 3 + 2] = (Math.random() - 0.5) * 18;
      phases[i] = Math.random() * Math.PI * 2;
      speeds[i] = 0.5 + Math.random() * 1.1;
      scales[i] = 0.6 + Math.random() * 1.4;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    geo.setAttribute('aSpeed', new THREE.BufferAttribute(speeds, 1));
    geo.setAttribute('aScale', new THREE.BufferAttribute(scales, 1));
    const mat = new THREE.ShaderMaterial({
      vertexShader: MOTES_VERTEX,
      fragmentShader: MOTES_FRAGMENT,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uShaderMode: { value: theme.shaderMode === 'kiln' ? 1.0 : 0.0 },
        uDensity: { value: shader.emberDensity },
        uAccentColor: { value: new THREE.Color(theme.accentColor) },
        uKeyLightColor: { value: new THREE.Color(theme.keyLightColor) },
        uClean: { value: theme.shaderMode === 'clean' ? 1 : 0 },
      },
    });
    const points = new THREE.Points(geo, mat);
    points.renderOrder = 20;
    this.scene.add(points);
    return { mat, geo };
  }

  // ---------------------------------------------------------------- input

  private bindEvents(): void {
    const dom = this.renderer.domElement;
    dom.addEventListener('pointerdown', this.handlePointerDown);
    dom.addEventListener('pointermove', this.handlePointerMove);
    dom.addEventListener('pointerup', this.handlePointerUp);
    dom.addEventListener('pointercancel', this.handlePointerUp);
    dom.addEventListener('contextmenu', this.preventContext);
    window.addEventListener('resize', this.handleResize);
  }

  private preventContext = (e: Event) => e.preventDefault();

  private updatePointer(e: PointerEvent): void {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
  }

  private pickTileOnly(e: PointerEvent): Square | null {
    this.updatePointer(e);
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hits = this.raycaster.intersectObject(this.tiles, false);
    if (hits.length && hits[0].instanceId !== undefined) {
      const idx = hits[0].instanceId;
      return coordsToSquare(idx % 8, Math.floor(idx / 8));
    }
    return null;
  }

  private pickSquare(e: PointerEvent): { square: Square | null; piece?: PieceVisual } {
    this.updatePointer(e);
    this.raycaster.setFromCamera(this.pointer, this.camera);
    // Low-poly invisible proxies instead of the sculpted meshes.
    const proxies = this.pieceVisuals.map((p) => p.mesh.children[0]).filter(Boolean);
    const hits = this.raycaster.intersectObjects(proxies, false);
    if (hits.length) {
      const proxy = hits[0].object;
      const pv = this.pieceVisuals.find((p) => p.mesh.children[0] === proxy);
      if (pv) return { square: pv.square, piece: pv };
    }
    const tile = this.raycaster.intersectObject(this.tiles, false);
    if (tile.length && tile[0].instanceId !== undefined) {
      const idx = tile[0].instanceId;
      return { square: coordsToSquare(idx % 8, Math.floor(idx / 8)) };
    }
    return { square: null };
  }

  private handlePointerDown = (e: PointerEvent): void => {
    this.pointerDownPos = { x: e.clientX, y: e.clientY };
    if (e.pointerType === 'mouse' && e.button === 2) {
      this.rightDragFrom = this.pickTileOnly(e);
      this.callbacks.onRightClick?.();
      return;
    }
    if (e.pointerType === 'mouse' && e.button !== 0) return;

    // Left click clears hand-drawn annotations, as on chess.com.
    if (this.userArrows.length || this.userMarks.size) {
      this.userArrows = [];
      this.userMarks.clear();
      this.refreshAnnotations(true);
    }
    if (!this.interactive) return;

    const { piece } = this.pickSquare(e);
    if (piece && this.callbacks.canDragPiece?.(piece.square, piece.color)) {
      const wasAlreadySelected = this.decor.selected === piece.square;
      this.controls.enabled = false;
      try {
        this.renderer.domElement.setPointerCapture(e.pointerId);
      } catch {
        /* unsupported */
      }
      this.dragState = { piece, fromSquare: piece.square, wasAlreadySelected, hasDragged: false, hoverTarget: piece.square };
      this.renderer.domElement.style.cursor = 'grabbing';
      this.callbacks.onPieceInspect?.(piece.type, piece.color, piece.square);
      if (!wasAlreadySelected) this.callbacks.onPieceDragStart?.(piece.square);
    }
  };

  private handlePointerMove = (e: PointerEvent): void => {
    // Coalesce: picking happens at most once per frame in animate().
    this.pendingPointer = e;
  };

  private processPointerMove(e: PointerEvent): void {
    if (this.dragState) {
      const dx = e.clientX - this.pointerDownPos.x;
      const dy = e.clientY - this.pointerDownPos.y;
      if (!this.dragState.hasDragged && Math.hypot(dx, dy) > 5) this.dragState.hasDragged = true;
      if (this.dragState.hasDragged) {
        this.updatePointer(e);
        this.raycaster.setFromCamera(this.pointer, this.camera);
        if (this.raycaster.ray.intersectPlane(this.dragPlane, this.dragIntersect)) {
          const x = THREE.MathUtils.clamp(this.dragIntersect.x, -4.3, 4.3);
          const z = THREE.MathUtils.clamp(this.dragIntersect.z, -4.3, 4.3);
          this.dragState.piece.mesh.position.set(x, BOARD_TOP_Y + DRAG_LIFT, z);
          this.dragState.piece.isAnimating = false;
          this.tableMaterial.uniforms.uActiveWorldPos.value.set(x, BOARD_TOP_Y, z);
          this.tableMaterial.uniforms.uActiveIntensity.value = 1.0;
          this.shadowFrames = Math.max(this.shadowFrames, 2);
        }
        const over = this.pickTileOnly(e);
        this.setHover(over);
        this.dragState.hoverTarget = over;
      }
      return;
    }
    const { square } = this.pickSquare(e);
    this.setHover(square);
    this.renderer.domElement.style.cursor = square ? 'pointer' : this.locked ? 'default' : 'grab';
  }

  private handlePointerUp = (e: PointerEvent): void => {
    if (e.pointerType === 'mouse' && e.button === 2) {
      const to = this.pickTileOnly(e);
      const from = this.rightDragFrom;
      this.rightDragFrom = null;
      if (!from || !to) return;
      if (from === to) {
        if (this.userMarks.has(to)) this.userMarks.delete(to);
        else this.userMarks.add(to);
      } else {
        const idx = this.userArrows.findIndex((a) => a.from === from && a.to === to);
        if (idx >= 0) this.userArrows.splice(idx, 1);
        else this.userArrows.push({ from, to, color: this.accentHex(), opacity: 0.78 });
      }
      this.refreshAnnotations(true);
      return;
    }

    if (this.dragState) {
      const drag = this.dragState;
      this.dragState = null;
      this.controls.enabled = !this.locked;
      try {
        if (this.renderer.domElement.hasPointerCapture(e.pointerId)) this.renderer.domElement.releasePointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
      if (drag.hasDragged) {
        const dropSquare = this.pickTileOnly(e) ?? drag.hoverTarget;
        let accepted = false;
        if (dropSquare && dropSquare !== drag.fromSquare) {
          accepted = this.callbacks.onPieceDropMove?.(drag.fromSquare, dropSquare) ?? false;
        }
        if (!accepted) {
          drag.piece.animFrom.copy(drag.piece.mesh.position);
          drag.piece.animProgress = 0;
          drag.piece.isAnimating = true;
          this.tableMaterial.uniforms.uActiveWorldPos.value.copy(squareToWorld(drag.fromSquare));
        }
        this.renderer.domElement.style.cursor = dropSquare ? 'pointer' : 'grab';
        return;
      }
      if (drag.wasAlreadySelected) this.callbacks.onSquareClick(drag.fromSquare);
      this.renderer.domElement.style.cursor = 'pointer';
      return;
    }

    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const dx = e.clientX - this.pointerDownPos.x;
    const dy = e.clientY - this.pointerDownPos.y;
    if (Math.hypot(dx, dy) > 6) return;
    if (!this.interactive) return;
    const { square, piece } = this.pickSquare(e);
    if (!square) return;
    if (piece) this.callbacks.onPieceInspect?.(piece.type, piece.color, piece.square);
    this.callbacks.onSquareClick(square);
  };

  private setHover(sq: Square | null): void {
    if (sq === this.hoveredSquare) return;
    this.hoveredSquare = sq;
    this.refreshTileTargets();
  }

  private accentHex(): string {
    return `#${(this.tileMaterial.uniforms.uAccentColor.value as THREE.Color).getHexString()}`;
  }

  private refreshAnnotations(fromUser = false): void {
    this.arrows.set([...this.externalArrows, ...this.userArrows]);
    this.refreshTileTargets();
    if (fromUser) this.callbacks.onAnnotate?.(this.userArrows.slice(), [...this.userMarks]);
  }

  // ---------------------------------------------------------------- camera

  private computeFov(aspect: number): number {
    if (aspect >= 1.0) return 40;
    return Math.min(72, Math.round(42 / Math.max(aspect, 0.56)));
  }

  /** Aspect of the area actually available to the board (viewport minus docked panels). */
  private stageAspect(): number {
    const { w, h } = this.size();
    const availW = Math.max(200, w - this.insets.left - this.insets.right);
    const availH = Math.max(200, h - this.insets.top - this.insets.bottom);
    return availW / availH;
  }

  private presetPose(preset: Exclude<CameraViewPreset, 'black'>, aspect: number): { pos: THREE.Vector3; target: THREE.Vector3; fov: number } {
    const base = WHITE_PRESETS[preset];
    const flip = this.orientation === 'b' ? -1 : 1;
    const pos = new THREE.Vector3(base.pos.x * flip, base.pos.y, base.pos.z * flip);
    const target = new THREE.Vector3(base.target.x * flip, base.target.y, base.target.z * flip);
    let fov = this.computeFov(aspect) * (base.fovMul ?? 1);
    if (aspect < 0.85) {
      const zoomOut = Math.min(1.55, 0.92 / Math.max(aspect, 0.45));
      pos.copy(target.clone().add(pos.clone().sub(target).multiplyScalar(zoomOut)));
    }
    if (preset === 'flat' && aspect < 1) fov = Math.min(40, fov / Math.max(aspect, 0.5));
    this.fitToStage(pos, target, fov);
    return { pos, target, fov };
  }

  private static readonly FIT_POINTS = (() => {
    const pts: THREE.Vector3[] = [];
    for (const x of [-5, 5]) for (const z of [-5, 5]) pts.push(new THREE.Vector3(x, 0.1, z));
    // Tops of back-rank pieces, which stick out past the board edge from a low camera.
    for (const x of [-3.5, 3.5]) for (const z of [-3.5, 3.5]) pts.push(new THREE.Vector3(x, 1.5, z));
    // The king's cross on its home square.
    for (const z of [-3.5, 3.5]) pts.push(new THREE.Vector3(0.5, 1.7, z));
    return pts;
  })();

  /**
   * Phone layouts only (a bottom sheet or header over the stage): pulls the camera back along its
   * view line until the whole board fits in the free area. Never moves closer. Wide screens keep
   * their composed framing, which deliberately lets the near edge run off the bottom.
   */
  private fitToStage(pos: THREE.Vector3, target: THREE.Vector3, fov: number): void {
    if (!this.insets.bottom && !this.insets.top) return;
    const { w, h } = this.size();
    const { left, right, top, bottom } = this.insets;
    // The free area in normalised device coordinates (y up), inset by a small margin.
    const mx = 0.04 * ((w - left - right) / w);
    const my = 0.06 * ((h - top - bottom) / h);
    const minX = -1 + (2 * left) / w + mx;
    const maxX = 1 - (2 * right) / w - mx;
    const minY = -1 + (2 * bottom) / h + my;
    const maxY = 1 - (2 * top) / h - my;
    const cam = new THREE.PerspectiveCamera(fov, w / h, 0.1, 400);
    cam.setViewOffset(w, h, (right - left) / 2, (bottom - top) / 2, w, h);
    const dir = pos.clone().sub(target);
    const fits = (scale: number): boolean => {
      cam.position.copy(target).addScaledVector(dir, scale);
      cam.lookAt(target);
      cam.updateMatrixWorld();
      cam.updateProjectionMatrix();
      const v = new THREE.Vector3();
      for (const p of ChessScene.FIT_POINTS) {
        v.copy(p);
        if (this.orientation === 'b') v.set(-v.x, v.y, -v.z);
        v.project(cam);
        if (v.x < minX || v.x > maxX || v.y < minY || v.y > maxY) return false;
      }
      return true;
    };
    if (fits(1)) return;
    let lo = 1;
    let hi = 1.5;
    while (!fits(hi) && hi < 6) hi *= 1.5;
    for (let i = 0; i < 12; i++) {
      const mid = (lo + hi) / 2;
      if (fits(mid)) hi = mid;
      else lo = mid;
    }
    pos.copy(target).addScaledVector(dir, hi);
  }

  private applyCameraConstraints(): void {
    const flat = this.preset === 'flat';
    // A phone layout may need the camera further back than the usual limit to fit the board.
    this.controls.maxDistance = Math.max(flat ? 60 : 24, this.poseDistance * 1.08);
    this.controls.enableRotate = !this.locked && !flat;
    this.controls.enableZoom = !this.locked;
    this.controls.enabled = !this.locked && !this.dragState;
    // The home screen's showcase orbit runs even under a preset lock; a saved free view stays put.
    this.controls.autoRotate = this.attract && !this.customPose && !flat;
  }

  /** Picking a preset replaces any locked free view; the lock (if on) then holds the preset. */
  setCameraPreset(preset: CameraViewPreset): void {
    if (preset === 'black') {
      this.orientation = 'b';
      preset = 'player';
    }
    this.preset = preset;
    this.customPose = null;
    this.goToPose();
  }

  /** Eases the camera to the locked free view if there is one, otherwise to the preset. */
  private goToPose(): void {
    const pose = this.customPose ? this.poseFromStored(this.customPose) : this.presetPose(this.preset, this.stageAspect());
    this.poseDistance = pose.pos.distanceTo(pose.target);
    this.cameraTransition = { active: true, targetPos: pose.pos, targetLook: pose.target, targetFov: pose.fov };
    this.applyCameraConstraints();
  }

  private poseFromStored(p: CameraPose): { pos: THREE.Vector3; target: THREE.Vector3; fov: number } {
    const flip = this.orientation === 'b' ? -1 : 1;
    return {
      pos: new THREE.Vector3(p.pos[0] * flip, p.pos[1], p.pos[2] * flip),
      target: new THREE.Vector3(p.target[0] * flip, p.target[1], p.target[2] * flip),
      fov: p.fov,
    };
  }

  /** The view the user is looking at right now (or heading to), in White's frame. */
  captureCameraPose(): CameraPose {
    const t = this.cameraTransition;
    const pos = t.active ? t.targetPos : this.camera.position;
    const target = t.active ? t.targetLook : this.controls.target;
    const fov = t.active ? t.targetFov : this.camera.fov;
    const flip = this.orientation === 'b' ? -1 : 1;
    const r = (n: number) => Math.round(n * 1000) / 1000;
    return {
      pos: [r(pos.x * flip), r(pos.y), r(pos.z * flip)],
      target: [r(target.x * flip), r(target.y), r(target.z * flip)],
      fov: r(fov),
    };
  }

  getCameraPreset(): Exclude<CameraViewPreset, 'black'> {
    return this.preset;
  }

  setOrientation(color: Color): void {
    if (this.orientation === color) return;
    this.orientation = color;
    this.goToPose();
  }

  getOrientation(): Color {
    return this.orientation;
  }

  /**
   * Locks the camera: no orbit or zoom until unlocked. `pose` is a saved free view, `null` holds
   * the chosen preset (refitted to the layout), and leaving it out locks where the user is now.
   * Flipping the board mirrors the locked view. Returns the free view that was locked, if any.
   */
  setCameraLocked(locked: boolean, pose?: CameraPose | null): CameraPose | null {
    if (locked === this.locked && (!locked || (pose ?? null) === this.customPose)) return this.customPose;
    this.locked = locked;
    if (locked) {
      this.customPose = pose === undefined ? this.captureCameraPose() : pose;
      this.goToPose();
    } else {
      // Unlocking leaves the camera where it is; the next preset or layout change moves it.
      this.customPose = null;
      this.applyCameraConstraints();
    }
    return this.customPose;
  }

  isCameraLocked(): boolean {
    return this.locked;
  }

  /** Slow showcase orbit for the home screen. */
  setAttract(on: boolean): void {
    this.attract = on;
    this.applyCameraConstraints();
    if (!on) this.goToPose();
  }

  /** Screen space covered by docked UI; the board recentres in what remains. */
  setStageInsets(insets: Partial<{ left: number; right: number; top: number; bottom: number }>): void {
    this.insets = { ...this.insets, ...insets };
    this.viewOffsetTarget = (this.insets.right - this.insets.left) / 2;
    this.viewOffsetYTarget = (this.insets.bottom - this.insets.top) / 2;
    this.goToPose();
  }

  private applyViewOffset(): void {
    const { w, h } = this.size();
    if (Math.abs(this.viewOffsetX) < 0.5 && Math.abs(this.viewOffsetY) < 0.5) this.camera.clearViewOffset();
    else this.camera.setViewOffset(w, h, this.viewOffsetX, this.viewOffsetY, w, h);
  }

  private handleResize = (): void => {
    if (this.disposed) return;
    const { w, h } = this.size();
    this.camera.aspect = w / h;
    // A fixed tier follows its pixel budget; Auto only clamps, its adaptive loop does the rest.
    const max = this.maxDprFor(this.tier);
    const dpr = this.tierSetting === 'auto' ? Math.min(this.dpr, max) : max;
    if (dpr !== this.dpr) {
      this.dprCeiling = dpr;
      this.dpr = dpr;
      this.renderer.setPixelRatio(dpr);
    }
    this.renderer.setSize(w, h);
    this.applyViewOffset();
    this.camera.updateProjectionMatrix();
    this.goToPose();
  };

  // ---------------------------------------------------------------- appearance

  applyTheme(theme: ThemeEntry): void {
    this.targetShaderMode = theme.shaderMode === 'kiln' ? 1.0 : 0.0;
    const clean = theme.shaderMode === 'clean';
    this.targetClean = clean ? 1.0 : 0.0;
    // Clean: neutral, even light from every side, so no square or piece sits in a dark patch.
    this.ambientLight.color.set(clean ? '#eef0f4' : '#b7c9e6');
    this.ambientLight.intensity = clean ? 1.05 : 0.8;
    this.backFillLight.color.set(clean ? '#ffffff' : '#6b98f2');
    this.backFillLight.intensity = clean ? 0.7 : 0.9;
    this.rimLight.intensity = clean ? 5 : 10;
    this.scene.environmentIntensity = clean ? 0.5 : 0.36;
    this.pieceUniforms.uInkEdge.value = clean ? 1 : 0.45;
    // Clean reads as a real set under a softbox: soft-edged, lighter shadows; a satin
    // lacquered frame instead of metallic slate.
    this.keyLight.shadow.radius = clean ? 4 : 1;
    this.shadowCatcherMat.opacity = clean ? 0.34 : 0.42;
    this.shadowFrames = Math.max(this.shadowFrames, 3);
    this.frameMaterial.roughness = clean ? 0.34 : 0.24;
    this.frameMaterial.metalness = clean ? 0.04 : 0.35;
    this.trimMaterial.roughness = clean ? 0.3 : 0.62;
    this.trimMaterial.metalness = clean ? 0.1 : 0.34;
    const bg = new THREE.Color(theme.tableBase);
    this.scene.background = bg;
    if (this.scene.fog instanceof THREE.FogExp2) this.scene.fog.color.copy(bg);

    this.tableMaterial.uniforms.uTableBase.value.set(theme.tableBase);
    this.tableMaterial.uniforms.uAccentColor.value.set(theme.accentColor);
    this.tableMaterial.uniforms.uKeyLightColor.value.set(theme.keyLightColor);
    this.keyLight.color.set(theme.keyLightColor);
    this.rimLight.color.set(theme.keyLightColor);
    this.ambientLight.groundColor.set(theme.tableBase);

    // Clean: a charcoal lacquered frame, darker than the dark squares so the board has an edge.
    this.frameMaterial.color.set(clean ? '#1b1d21' : theme.darkSquare).multiplyScalar(clean ? 1 : 0.85);
    this.trayMaterial.color.set(theme.darkSquare).multiplyScalar(0.7);
    // The clean board has a plain grey edge instead of a glowing accent trim.
    this.trimMaterial.color.set(clean ? theme.lightSquare : theme.accentColor).multiplyScalar(clean ? 0.42 : 0.62);
    this.trimMaterial.emissive.set(clean ? '#000000' : theme.accentColor);

    for (const [mat, color, rough] of [
      [this.whitePieceMat, theme.whitePiece, theme.glazeRoughness],
      [this.dyingWhiteMat, theme.whitePiece, theme.glazeRoughness],
      [this.blackPieceMat, theme.blackPiece, Math.min(0.65, theme.glazeRoughness + 0.14)],
      [this.dyingBlackMat, theme.blackPiece, Math.min(0.65, theme.glazeRoughness + 0.14)],
    ] as const) {
      mat.color.set(color);
      mat.roughness = rough;
    }
    // Clean: satin white glaze, glossy ebonised black that picks up the room's reflections.
    for (const mat of [this.whitePieceMat, this.dyingWhiteMat]) {
      mat.envMapIntensity = clean ? 0.55 : 0.42;
      if (clean) mat.roughness = 0.32;
    }
    for (const mat of [this.blackPieceMat, this.dyingBlackMat]) {
      mat.envMapIntensity = clean ? 1.1 : 0.7;
      if (clean) mat.roughness = 0.18;
    }
    this.dissolve.uEmberColor.value.set(theme.accentColor);
    this.pieceUniforms.uRimColor.value.set(theme.keyLightColor);
    this.pieceUniforms.uCrackleIntensity.value = theme.crackleIntensity;

    this.motesMaterial.uniforms.uAccentColor.value.set(theme.accentColor);
    this.motesMaterial.uniforms.uKeyLightColor.value.set(theme.keyLightColor);

    const u = this.tileMaterial.uniforms;
    u.uLightColor.value.set(theme.lightSquare);
    u.uDarkColor.value.set(theme.darkSquare);
    u.uAccentColor.value.set(theme.accentColor);
    u.uKeyLightColor.value.set(theme.keyLightColor);
    u.uRoughness.value = theme.glazeRoughness;
    this.userArrows = this.userArrows.map((a) => ({ ...a, color: theme.accentColor }));
    this.refreshAnnotations();
  }

  applyShaderPreset(preset: ShaderPresetEntry): void {
    const t = this.tableMaterial.uniforms;
    t.uRippleAmplitude.value = preset.rippleAmplitude;
    t.uRippleFrequency.value = preset.rippleFrequency;
    t.uCausticIntensity.value = preset.causticIntensity;
    t.uGrainStrength.value = preset.grainStrength;
    this.pieceUniforms.uFresnelPower.value = preset.fresnelPower;
    this.motesMaterial.uniforms.uDensity.value = preset.emberDensity;
    this.tileMaterial.uniforms.uGrainStrength.value = preset.grainStrength;
  }

  /** 1 = calm; up to ~2.2 for time scrambles or wild evaluation swings. */
  setAtmosphereIntensity(boost: number): void {
    this.rainBoostTarget = THREE.MathUtils.clamp(boost, 0.6, 2.4);
  }

  setShowCoordinates(show: boolean): void {
    if (this.labelPlane) this.labelPlane.visible = show;
  }

  setShowLegalMoves(show: boolean): void {

    this.tileMaterial.uniforms.uShowLegal.value = show ? 1 : 0;
  }

  setAnimationSpeed(mult: number): void {
    this.animSpeed = THREE.MathUtils.clamp(mult, 0.25, 4);
  }

  setInteractive(on: boolean): void {
    this.interactive = on;
  }

  /** Swaps every piece on and off the board to another sculpt (classic, faceted, modern). */
  setPieceStyle(style: PieceStyle): void {
    if (style === this.pieceStyle) return;
    this.pieceStyle = style;
    const old = this.geometries;
    this.geometries = createPieceGeometries(this.latheSegments, style);
    for (const v of this.pieceVisuals) v.mesh.geometry = this.geometries[v.type];
    for (const m of this.deadPool) {
      const t = m.userData.pieceType as PieceSymbol | undefined;
      if (t) m.geometry = this.geometries[t];
    }
    // Pieces still burning away keep the old sculpt until they are gone.
    const dyingGeos = new Set(this.dying.map((d) => d.mesh.geometry));
    for (const g of Object.values(old)) if (!dyingGeos.has(g)) g.dispose();
    this.shadowFrames = Math.max(this.shadowFrames, 3);
  }

  /** Game review: the move-class coin above the piece that just moved (null hides it). */
  setMoveBadge(badge: MoveBadge | null): void {
    this.moveBadge.set(badge);
  }

  /** World position just above the head of the piece on `square`, or null if the square is empty. */
  private pieceHead(square: Square): THREE.Vector3 | null {
    const v = this.pieceVisuals.find((p) => p.square === square);
    if (!v) return null;
    const geo = v.mesh.geometry;
    if (!geo.boundingBox) geo.computeBoundingBox();
    const top = (geo.boundingBox?.max.y ?? 0.9) * v.mesh.scale.y;
    return this.badgeAnchor.copy(v.mesh.position).setY(v.mesh.position.y + top);
  }

  setExternalArrows(arrows: BoardArrow[], marks: Square[] = []): void {
    this.externalArrows = arrows;
    this.externalMarks = new Set(marks);
    this.refreshAnnotations();
  }

  clearUserAnnotations(): void {
    this.userArrows = [];
    this.userMarks.clear();
    this.refreshAnnotations();
  }

  // ---------------------------------------------------------------- quality

  setQuality(tier: QualityTier): void {
    this.tierSetting = tier;
    const next = tier === 'auto' ? this.tier : tier;
    this.applyTier(next);
    this.dprCeiling = this.maxDprFor(next);
    this.setDpr(this.dprCeiling);
    this.goodWindows = 0;
  }

  private applyTier(tier: Exclude<QualityTier, 'auto'>): void {
    const cfg = TIER_CONFIG[tier];
    this.tier = tier;
    if (this.tableMaterial.defines.QUALITY !== cfg.quality) {
      this.tableMaterial.defines.QUALITY = cfg.quality;
      this.tableMaterial.needsUpdate = true;
    }
    this.motesGeo.setDrawRange(0, cfg.motes);
    if (this.keyLight.shadow.mapSize.x !== cfg.shadow) {
      this.keyLight.shadow.mapSize.set(cfg.shadow, cfg.shadow);
      this.keyLight.shadow.map?.dispose();
      this.keyLight.shadow.map = null;
      this.shadowFrames = 2;
    }
    const type = THREE.PCFShadowMap;
    if (this.renderer.shadowMap.type !== type) {
      this.renderer.shadowMap.type = type;
      this.shadowFrames = 2;
    }
  }

  private setDpr(dpr: number): void {
    this.dpr = dpr;
    this.renderer.setPixelRatio(dpr);
    const { w, h } = this.size();
    this.renderer.setSize(w, h);
  }

  /** Adaptive resolution: drop DPR when frames run long, recover slowly when there is headroom. */
  private adaptQuality(dt: number): void {
    if (this.renderMode !== 'full' || document.hidden) return;
    this.frameAccum += dt;
    this.frameCount++;
    if (this.frameAccum < 2) return;
    const avgMs = (this.frameAccum / this.frameCount) * 1000;
    this.frameAccum = 0;
    this.frameCount = 0;
    if (this.tierSetting !== 'auto') return;
    if (avgMs > 22) {
      this.goodWindows = 0;
      if (this.dpr > 0.76) {
        this.dprCeiling = Math.max(0.75, this.dpr - 0.25);
        this.setDpr(this.dprCeiling);
      } else if (this.tier !== 'low') {
        this.applyTier(this.tier === 'high' ? 'medium' : 'low');
      }
    } else if (avgMs < 17.5) {
      this.goodWindows++;
      const max = this.maxDprFor(this.tier);
      if (this.goodWindows >= 4 && this.dpr < max) {
        this.setDpr(Math.min(max, this.dpr + 0.25));
        this.goodWindows = 0;
      }
    }
  }

  /** 'background' renders at ~20 fps while a full-screen ledger page covers the stage or the engine is busy; 'paused' stops drawing. */
  setRenderMode(mode: RenderMode): void {
    this.renderMode = mode;
  }

  getStats(): SceneStats {
    return {
      fps: Math.round(this.fpsEma),
      drawCalls: this.renderer.info.render.calls,
      triangles: this.renderer.info.render.triangles,
      dpr: this.dpr,
      tier: this.tier,
    };
  }

  /** PNG snapshot of the current frame (for sharing positions). */
  snapshotPng(): string {
    this.renderer.render(this.scene, this.camera);
    return this.renderer.domElement.toDataURL('image/png');
  }

  // ---------------------------------------------------------------- board sync

  private refreshTileTargets(): void {
    const d = this.decor;
    const legal = new Set(d.legalTargets);
    const cap = new Set(d.captureTargets);
    const pre = new Set<Square>();
    for (const p of d.premoves ?? []) {
      pre.add(p.from);
      pre.add(p.to);
    }
    for (let rank = 0; rank < 8; rank++) {
      for (let file = 0; file < 8; file++) {
        const idx = rank * 8 + file;
        const sq = coordsToSquare(file, rank);
        const o = idx * 4;
        this.targetA[o] = sq === d.selected ? 1 : 0;
        this.targetA[o + 1] = legal.has(sq) ? 1 : 0;
        this.targetA[o + 2] = cap.has(sq) ? 1 : 0;
        this.targetA[o + 3] = this.lastMove && (this.lastMove.from === sq || this.lastMove.to === sq) ? 1 : 0;
        this.targetB[o] = this.checkedKingSquare === sq ? 1 : 0;
        this.targetB[o + 1] = this.hoveredSquare === sq ? 1 : 0;
        this.targetB[o + 2] = pre.has(sq) ? 1 : 0;
        this.targetB[o + 3] = this.userMarks.has(sq) || this.externalMarks.has(sq) ? 1 : 0;
      }
    }
    this.tilesSettled = false;
  }

  syncBoard(snapshot: ChessSnapshot, decor: BoardDecor): void {
    this.decor = decor;
    this.lastMove = snapshot.lastMove;
    this.checkedKingSquare = snapshot.checkedKingSquare;
    if (decor.arrows) {
      this.externalArrows = decor.arrows;
      this.externalMarks = new Set(decor.marks ?? []);
      this.arrows.set([...this.externalArrows, ...this.userArrows]);
    }
    this.refreshTileTargets();

    const focusSquare = decor.selected || snapshot.lastMove?.to || null;
    if (focusSquare) {
      this.tableMaterial.uniforms.uActiveWorldPos.value.copy(squareToWorld(focusSquare));
      this.tableMaterial.uniforms.uActiveIntensity.value = decor.selected ? 1.0 : 0.45;
    } else {
      this.tableMaterial.uniforms.uActiveIntensity.value = 0.0;
    }
    if (snapshot.checkedKingSquare) {
      this.tableMaterial.uniforms.uCheckWorldPos.value.copy(squareToWorld(snapshot.checkedKingSquare));
      this.tableMaterial.uniforms.uCheckIntensity.value = 1.0;
    } else {
      this.tableMaterial.uniforms.uCheckIntensity.value = 0.0;
    }

    const remaining = [...this.pieceVisuals];
    const nextVisuals: PieceVisual[] = [];
    const unmatched: typeof snapshot.pieces = [];
    for (const target of snapshot.pieces) {
      const idx = remaining.findIndex((v) => v.square === target.square && v.type === target.type && v.color === target.color);
      if (idx !== -1) nextVisuals.push(remaining.splice(idx, 1)[0]);
      else unmatched.push(target);
    }

    for (const target of unmatched) {
      let matchIdx = -1;
      if (snapshot.lastMove && snapshot.lastMove.to === target.square) {
        matchIdx = remaining.findIndex((v) => v.square === snapshot.lastMove?.from && v.color === target.color);
      }
      if (matchIdx === -1) {
        // Nearest same-type/color piece (castling rook, navigation jumps).
        const tp = squareToWorld(target.square);
        let best = Infinity;
        remaining.forEach((v, i) => {
          if (v.type !== target.type || v.color !== target.color) return;
          const dist = v.targetPos.distanceTo(tp);
          if (dist < best) {
            best = dist;
            matchIdx = i;
          }
        });
      }
      if (matchIdx !== -1) {
        const moved = remaining.splice(matchIdx, 1)[0];
        if (moved.type !== target.type) {
          moved.mesh.geometry = this.geometries[target.type];
          moved.type = target.type;
          moved.mesh.rotation.y = target.type === 'n' ? (target.color === 'w' ? -Math.PI * 0.5 : Math.PI * 0.5) : 0;
        }
        moved.square = target.square;
        moved.animFrom.copy(moved.mesh.position);
        moved.targetPos.copy(squareToWorld(target.square));
        moved.animProgress = 0;
        moved.isAnimating = true;
        nextVisuals.push(moved);
      } else {
        nextVisuals.push(this.createPiece(target.type, target.color, target.square));
      }
    }

    // Removed pieces: a capture on the last-move square burns away; anything else vanishes.
    for (const removed of remaining) {
      const isCapture =
        snapshot.lastMove &&
        (removed.square === snapshot.lastMove.to ||
          // en passant: captured pawn sits beside the destination
          (removed.type === 'p' && removed.square[1] === snapshot.lastMove.from[1] && removed.square[0] === snapshot.lastMove.to[0]));
      if (isCapture && this.pieceVisuals.length - snapshot.pieces.length <= 1) {
        removed.mesh.material = removed.color === 'w' ? this.dyingWhiteMat : this.dyingBlackMat;
        removed.mesh.castShadow = false;
        this.dissolve.uDissolve.value = 0.001;
        this.dying.push({ mesh: removed.mesh, t: 0 });
      } else {
        this.pieceGroup.remove(removed.mesh);
      }
    }

    // Checkmated king topples; anything else stands upright.
    const matedColor = snapshot.isCheckmate ? snapshot.turn : null;
    for (const v of nextVisuals) v.toppleTarget = v.type === 'k' && v.color === matedColor ? 1 : 0;

    this.pieceVisuals = nextVisuals;
    this.syncDeadPieces(snapshot);
    this.shadowFrames = Math.max(this.shadowFrames, 3);
  }

  private createPiece(type: PieceSymbol, color: Color, square: Square): PieceVisual {
    const mat = color === 'w' ? this.whitePieceMat : this.blackPieceMat;
    const mesh = new THREE.Mesh(this.geometries[type], mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    // Knights show their carved profile to both players rather than the narrow front.
    if (type === 'n') mesh.rotation.y = color === 'w' ? -Math.PI * 0.5 : Math.PI * 0.5;
    const proxy = new THREE.Mesh(this.proxyGeo, this.proxyMat);
    proxy.position.y = 0.6;
    mesh.add(proxy);
    const pos = squareToWorld(square);
    mesh.position.copy(pos);
    this.pieceGroup.add(mesh);
    return {
      mesh,
      type,
      color,
      square,
      targetPos: pos.clone(),
      animFrom: pos.clone(),
      animProgress: 1,
      isAnimating: false,
      topple: 0,
      toppleTarget: 0,
    };
  }

  private syncDeadPieces(snapshot: ChessSnapshot): void {
    let used = 0;
    const place = (pieces: PieceSymbol[], capturedColor: Color, sideSign: -1 | 1) => {
      const sorted = sortCapturedPieces(pieces);
      sorted.forEach((type, idx) => {
        const col = Math.floor(idx / 8);
        const row = idx % 8;
        let mesh = this.deadPool[used];
        if (!mesh) {
          mesh = new THREE.Mesh(this.geometries[type], this.whitePieceMat);
          mesh.castShadow = true;
          mesh.receiveShadow = true;
          mesh.scale.setScalar(0.66);
          this.deadPool.push(mesh);
          this.deadPieceGroup.add(mesh);
        }
        used++;
        mesh.visible = true;
        mesh.geometry = this.geometries[type];
        mesh.userData.pieceType = type;
        mesh.material = capturedColor === 'w' ? this.whitePieceMat : this.blackPieceMat;
        mesh.rotation.y = type === 'n' ? (sideSign < 0 ? Math.PI * 0.5 : -Math.PI * 0.5) : 0;
        mesh.position.set(sideSign * (5.15 + col * 0.62), -0.03, (row - 3.5) * 0.86 * (sideSign < 0 ? -1 : 1));
      });
      return Math.ceil(sorted.length / 8);
    };
    const leftCols = place(snapshot.capturedByWhite, 'b', -1);
    const rightCols = place(snapshot.capturedByBlack, 'w', 1);
    for (let i = used; i < this.deadPool.length; i++) this.deadPool[i].visible = false;

    const sizeTray = (tray: THREE.Mesh, cols: number, sign: number) => {
      tray.visible = cols > 0;
      const width = cols > 1 ? 1.5 : 0.92;
      tray.scale.x = width;
      tray.position.set(sign * (5.15 + (cols > 1 ? 0.31 : 0)), -0.06, 0);
    };
    sizeTray(this.leftTray, leftCols, -1);
    sizeTray(this.rightTray, rightCols, 1);
  }

  // ---------------------------------------------------------------- frame loop

  private updateTiles(dt: number): void {
    if (this.tilesSettled) return;
    const a = this.stateA.array as Float32Array;
    const b = this.stateB.array as Float32Array;
    const k = Math.min(1, dt * 12);
    let moving = false;
    for (let i = 0; i < a.length; i++) {
      const da = this.targetA[i] - a[i];
      const db = this.targetB[i] - b[i];
      if (Math.abs(da) > 0.002) {
        a[i] += da * k;
        moving = true;
      } else a[i] = this.targetA[i];
      if (Math.abs(db) > 0.002) {
        b[i] += db * k;
        moving = true;
      } else b[i] = this.targetB[i];
    }
    this.stateA.needsUpdate = true;
    this.stateB.needsUpdate = true;
    this.tilesSettled = !moving;
  }

  private updatePieces(dt: number, elapsed: number): boolean {
    let active = false;
    let blobCount = 0;
    for (const pv of this.pieceVisuals) {
      const dragged = this.dragState && this.dragState.piece === pv && this.dragState.hasDragged;
      if (dragged) active = true;
      else if (pv.isAnimating) {
        active = true;
        pv.animProgress = Math.min(1, pv.animProgress + dt * 3.8 * this.animSpeed);
        const eased = 1 - Math.pow(1 - pv.animProgress, 3);
        pv.mesh.position.lerpVectors(pv.animFrom, pv.targetPos, eased);
        pv.mesh.position.y += Math.sin(pv.animProgress * Math.PI) * 0.65;
        if (pv.animProgress >= 1) {
          pv.isAnimating = false;
          pv.mesh.position.copy(pv.targetPos);
        }
      } else {
        const lift = pv.square === this.decor.selected ? 0.16 + Math.sin(elapsed * 4.0) * 0.025 : 0;
        const targetY = pv.targetPos.y + lift;
        const dy = targetY - pv.mesh.position.y;
        if (Math.abs(dy) > 0.0005) {
          pv.mesh.position.y += dy * Math.min(1, dt * 14);
          active = true;
        }
      }
      if (Math.abs(pv.toppleTarget - pv.topple) > 0.001) {
        pv.topple += (pv.toppleTarget - pv.topple) * Math.min(1, dt * 2.6);
        const t = pv.topple;
        const dir = pv.color === 'w' ? 1 : -1;
        pv.mesh.rotation.x = dir * t * 1.42;
        pv.mesh.position.y = pv.targetPos.y + Math.sin(t * Math.PI * 0.5) * 0.12;
        active = true;
      }
      // Contact blob follows the piece on the board plane, fading as it lifts.
      const p = pv.mesh.position;
      const lift = Math.max(0, p.y - BOARD_TOP_Y);
      const r = PIECE_RADIUS[pv.type] * 2.4 * (1 + lift * 0.6);
      this.tmpPos.set(p.x, BOARD_TOP_Y + 0.004, p.z);
      this.tmpScale.set(r, 1, r);
      this.tmpMatrix.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
      if (blobCount < 48) this.blobs.setMatrixAt(blobCount++, this.tmpMatrix);
    }
    this.blobs.count = blobCount;
    this.blobs.instanceMatrix.needsUpdate = true;

    if (this.dying.length) {
      active = true;
      for (const d of this.dying) {
        d.t += dt * 1.5 * this.animSpeed;
        d.mesh.position.y += dt * 0.25;
      }
      this.dissolve.uDissolve.value = Math.min(1, Math.max(...this.dying.map((d) => d.t)));
      this.dying = this.dying.filter((d) => {
        if (d.t >= 1) {
          this.pieceGroup.remove(d.mesh);
          return false;
        }
        return true;
      });
      if (!this.dying.length) this.dissolve.uDissolve.value = 0;
    }
    return active;
  }

  private animate = (): void => {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this.animate);

    this.timer.update();
    const dt = Math.min(this.timer.getDelta(), 0.05);
    // Paused: a full-screen sheet covers the stage, so the last frame stays and the CPU goes to the engine.
    if (this.renderMode === 'paused') return;
    if (this.renderMode === 'background') {
      this.frameSkip = (this.frameSkip + 1) % 3;
      if (this.frameSkip !== 0) return;
    }
    const elapsed = this.timer.getElapsed();
    this.fpsEma += (1 / Math.max(dt, 0.001) - this.fpsEma) * 0.05;
    this.adaptQuality(dt);

    if (this.pendingPointer) {
      const e = this.pendingPointer;
      this.pendingPointer = null;
      this.processPointerMove(e);
    }

    this.currentShaderMode += (this.targetShaderMode - this.currentShaderMode) * Math.min(1, dt * 4.5);
    if (Math.abs(this.targetShaderMode - this.currentShaderMode) < 0.0005) this.currentShaderMode = this.targetShaderMode;
    const t = this.tableMaterial.uniforms;
    t.uTime.value = elapsed;
    t.uShaderMode.value = this.currentShaderMode;
    t.uRainBoost.value += (this.rainBoostTarget - t.uRainBoost.value) * Math.min(1, dt * 1.5);
    this.motesMaterial.uniforms.uTime.value = elapsed;
    this.motesMaterial.uniforms.uShaderMode.value = this.currentShaderMode;
    this.tileMaterial.uniforms.uTime.value = elapsed;
    this.tileMaterial.uniforms.uShaderMode.value = this.currentShaderMode;
    this.currentClean += (this.targetClean - this.currentClean) * Math.min(1, dt * 4.5);
    if (Math.abs(this.targetClean - this.currentClean) < 0.0005) this.currentClean = this.targetClean;
    t.uClean.value = this.currentClean;
    this.tileMaterial.uniforms.uClean.value = this.currentClean;
    this.motesMaterial.uniforms.uClean.value = this.currentClean;

    this.updateTiles(dt);
    const piecesActive = this.updatePieces(dt, elapsed);
    if (piecesActive) this.shadowFrames = Math.max(this.shadowFrames, 1);
    const badgeSq = this.moveBadge.square;
    this.moveBadge.update(dt, elapsed, this.camera, badgeSq ? this.pieceHead(badgeSq) : null);

    // View offset glides when docks open/close.
    if (Math.abs(this.viewOffsetTarget - this.viewOffsetX) > 0.5 || Math.abs(this.viewOffsetYTarget - this.viewOffsetY) > 0.5) {
      this.viewOffsetX += (this.viewOffsetTarget - this.viewOffsetX) * Math.min(1, dt * 6);
      this.viewOffsetY += (this.viewOffsetYTarget - this.viewOffsetY) * Math.min(1, dt * 6);
      this.applyViewOffset();
      this.camera.updateProjectionMatrix();
    } else if (this.viewOffsetX !== this.viewOffsetTarget || this.viewOffsetY !== this.viewOffsetYTarget) {
      this.viewOffsetX = this.viewOffsetTarget;
      this.viewOffsetY = this.viewOffsetYTarget;
      this.applyViewOffset();
      this.camera.updateProjectionMatrix();
    }

    if (this.cameraTransition.active) {
      const k = Math.min(1, dt * 5.0);
      this.camera.position.lerp(this.cameraTransition.targetPos, k);
      this.controls.target.lerp(this.cameraTransition.targetLook, k);
      const fovDiff = this.cameraTransition.targetFov - this.camera.fov;
      if (Math.abs(fovDiff) > 0.01) {
        this.camera.fov += fovDiff * k;
        this.camera.updateProjectionMatrix();
      }
      if (this.camera.position.distanceTo(this.cameraTransition.targetPos) < 0.02 && Math.abs(fovDiff) < 0.05) {
        this.cameraTransition.active = false;
      }
    }

    this.controls.update();
    // Shadows re-render only while something moves (they were redrawn every frame before).
    if (this.shadowFrames > 0) {
      this.renderer.shadowMap.needsUpdate = true;
      this.shadowFrames--;
    }
    this.renderer.render(this.scene, this.camera);
  };

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    this.moveBadge.dispose();
    const dom = this.renderer.domElement;
    dom.removeEventListener('pointerdown', this.handlePointerDown);
    dom.removeEventListener('pointermove', this.handlePointerMove);
    dom.removeEventListener('pointerup', this.handlePointerUp);
    dom.removeEventListener('pointercancel', this.handlePointerUp);
    dom.removeEventListener('contextmenu', this.preventContext);
    window.removeEventListener('resize', this.handleResize);
    this.controls.dispose();
    this.renderer.dispose();
    dom.remove();
  }
}

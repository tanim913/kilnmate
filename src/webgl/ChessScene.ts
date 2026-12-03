import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { Color, PieceSymbol, Square } from 'chess.js';
import type { ChessSnapshot } from '../chess/engine';
import { squareToCoords } from '../chess/engine';
import { sortCapturedPieces } from '../ui/pieceIcons';
import type { ShaderPresetEntry, ThemeEntry } from '../cms/types';
import { createPieceGeometries, type PieceGeometryMap } from './pieceGeometry';
import { TABLE_CAUSTICS_FRAGMENT, TABLE_CAUSTICS_VERTEX } from './shaders/tableCaustics.glsl';
import { BOARD_TILE_FRAGMENT, BOARD_TILE_VERTEX } from './shaders/boardTile.glsl';
import { createCeramicPieceMaterial, type PieceShaderUniforms } from './shaders/ceramicPiece.glsl';
import { MOTES_FRAGMENT, MOTES_VERTEX } from './shaders/atmosphericMotes.glsl';

export type CameraViewPreset = 'studio' | 'top' | 'black' | 'low';

interface PieceVisual {
  id: string;
  mesh: THREE.Mesh;
  type: PieceSymbol;
  color: Color;
  square: Square;
  targetPos: THREE.Vector3;
  animFrom: THREE.Vector3;
  animProgress: number;
  isAnimating: boolean;
}

interface TileVisual {
  square: Square;
  isLight: boolean;
  mesh: THREE.Mesh;
  material: THREE.ShaderMaterial;
  worldPos: THREE.Vector3;
}

const TILE_SIZE = 1.0;
const BOARD_OFFSET = 3.5 * TILE_SIZE;
const BOARD_TOP_Y = 0.14;

export function squareToWorld(square: Square): THREE.Vector3 {
  const { file, rank } = squareToCoords(square);
  return new THREE.Vector3(
    file * TILE_SIZE - BOARD_OFFSET,
    BOARD_TOP_Y,
    (7 - rank) * TILE_SIZE - BOARD_OFFSET,
  );
}

const CAMERA_PRESETS: Record<CameraViewPreset, { pos: THREE.Vector3; target: THREE.Vector3 }> = {
  studio: { pos: new THREE.Vector3(-4.6, 8.8, 10.8), target: new THREE.Vector3(0, -0.25, 0.55) },
  top: { pos: new THREE.Vector3(0.0, 13.6, 0.8), target: new THREE.Vector3(0, 0.0, 0.25) },
  black: { pos: new THREE.Vector3(4.6, 8.8, -10.8), target: new THREE.Vector3(0, -0.25, -0.55) },
  low: { pos: new THREE.Vector3(6.8, 4.6, 7.8), target: new THREE.Vector3(0, 0.35, 0.15) },
};

export interface ChessSceneCallbacks {
  onSquareClick: (square: Square) => void;
  onPieceInspect?: (type: PieceSymbol, color: Color, square: Square) => void;
  canDragPiece?: (square: Square, color: Color) => boolean;
  onPieceDragStart?: (square: Square) => boolean;
  onPieceDropMove?: (from: Square, to: Square) => boolean;
}

export class ChessScene {
  private readonly container: HTMLElement;
  private readonly callbacks: ChessSceneCallbacks;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly controls: OrbitControls;
  private readonly clock = new THREE.Clock();
  private readonly raycaster = new THREE.Raycaster();
  private readonly pointer = new THREE.Vector2();

  private readonly geometries: PieceGeometryMap;
  private readonly pieceUniforms: PieceShaderUniforms;
  private readonly whitePieceMat: THREE.MeshStandardMaterial;
  private readonly blackPieceMat: THREE.MeshStandardMaterial;

  private readonly tableMaterial: THREE.ShaderMaterial;
  private readonly motesMaterial: THREE.ShaderMaterial;
  private readonly frameMaterial: THREE.MeshStandardMaterial;
  private readonly trimMaterial: THREE.MeshStandardMaterial;
  private readonly leftTray: THREE.Mesh;
  private readonly rightTray: THREE.Mesh;

  private readonly keyLight: THREE.DirectionalLight;
  private readonly rimLight: THREE.SpotLight;
  private readonly ambientLight: THREE.HemisphereLight;

  private readonly tiles = new Map<Square, TileVisual>();
  private readonly tileMeshes: THREE.Mesh[] = [];
  private readonly pieceGroup = new THREE.Group();
  private readonly deadPieceGroup = new THREE.Group();
  private pieceVisuals: PieceVisual[] = [];

  private readonly dragPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -(BOARD_TOP_Y + 0.52));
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
  private hoveredSquare: Square | null = null;
  private selectedSquare: Square | null = null;
  private legalTargets = new Set<Square>();
  private captureTargets = new Set<Square>();
  private lastMove: { from: Square; to: Square } | null = null;
  private checkedKingSquare: Square | null = null;

  private cameraTransition: {
    active: boolean;
    targetPos: THREE.Vector3;
    targetLook: THREE.Vector3;
  } = {
    active: false,
    targetPos: CAMERA_PRESETS.studio.pos.clone(),
    targetLook: CAMERA_PRESETS.studio.target.clone(),
  };

  private pointerDownPos = { x: 0, y: 0 };
  private rafId = 0;
  private disposed = false;

  constructor(
    container: HTMLElement,
    initialTheme: ThemeEntry,
    initialShader: ShaderPresetEntry,
    callbacks: ChessSceneCallbacks,
  ) {
    this.container = container;
    this.callbacks = callbacks;

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(container.clientWidth || window.innerWidth, container.clientHeight || window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(initialTheme.tableBase);
    this.scene.fog = new THREE.FogExp2(initialTheme.tableBase, 0.022);

    const aspect = (container.clientWidth || window.innerWidth) / (container.clientHeight || window.innerHeight);
    this.camera = new THREE.PerspectiveCamera(this.computeFov(aspect), aspect, 0.1, 100);
    this.applyResponsiveCamera('studio', aspect);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.06;
    this.controls.maxPolarAngle = Math.PI * 0.46;
    this.controls.minPolarAngle = 0.18;
    this.controls.minDistance = 6.5;
    this.controls.maxDistance = 24.0;
    this.controls.enablePan = false;
    this.controls.target.copy(CAMERA_PRESETS.studio.target);

    // Cancel camera tween if the user grabs orbit manually
    this.controls.addEventListener('start', () => {
      this.cameraTransition.active = false;
    });

    // Lighting: key directional + soft back-rim separation light for dark pieces
    this.ambientLight = new THREE.HemisphereLight('#b7c9e6', initialTheme.tableBase, 0.72);
    this.scene.add(this.ambientLight);

    this.keyLight = new THREE.DirectionalLight(initialTheme.keyLightColor, 2.25);
    this.keyLight.position.set(6.5, 11.5, 5.5);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(2048, 2048);
    this.keyLight.shadow.camera.near = 2;
    this.keyLight.shadow.camera.far = 28;
    const d = 6.2;
    this.keyLight.shadow.camera.left = -d;
    this.keyLight.shadow.camera.right = d;
    this.keyLight.shadow.camera.top = d;
    this.keyLight.shadow.camera.bottom = -d;
    this.keyLight.shadow.bias = -0.0005;
    this.scene.add(this.keyLight);

    const backFillLight = new THREE.DirectionalLight('#6b98f2', 0.9);
    backFillLight.position.set(-5.5, 6.5, -8.5);
    this.scene.add(backFillLight);

    this.rimLight = new THREE.SpotLight(initialTheme.keyLightColor, 10, 28, Math.PI * 0.42, 0.85, 1.3);
    this.rimLight.position.set(-7.5, 9.6, -7.8);
    this.scene.add(this.rimLight);

    // Table surface GLSL shader plane
    const initialMode = initialTheme.shaderMode === 'kiln' ? 1.0 : 0.0;
    this.targetShaderMode = initialMode;
    this.currentShaderMode = initialMode;

    this.tableMaterial = new THREE.ShaderMaterial({
      vertexShader: TABLE_CAUSTICS_VERTEX,
      fragmentShader: TABLE_CAUSTICS_FRAGMENT,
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
      },
    });
    const tablePlane = new THREE.Mesh(new THREE.PlaneGeometry(140, 140), this.tableMaterial);
    tablePlane.rotation.x = -Math.PI * 0.5;
    tablePlane.position.y = -0.08;
    this.scene.add(tablePlane);

    // Board plinth & bevel trim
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

    // Side graveyard trays (shown once each side captures pieces)
    const trayMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(initialTheme.darkSquare).multiplyScalar(0.75),
      roughness: 0.88,
      metalness: 0.05,
    });
    const trayGeo = new THREE.BoxGeometry(1.45, 0.06, 7.4);
    this.leftTray = new THREE.Mesh(trayGeo, trayMat);
    this.leftTray.position.set(-5.5, -0.05, 0);
    this.leftTray.receiveShadow = true;
    this.leftTray.visible = false;
    this.scene.add(this.leftTray);

    this.rightTray = new THREE.Mesh(trayGeo, trayMat);
    this.rightTray.position.set(5.5, -0.05, 0);
    this.rightTray.receiveShadow = true;
    this.rightTray.visible = false;
    this.scene.add(this.rightTray);

    this.buildBoardCoordinates();

    // 64 GLSL-shaded tiles
    this.buildBoardTiles(initialTheme, initialShader);

    // Piece materials + geometries
    this.geometries = createPieceGeometries();
    this.pieceUniforms = {
      uRimColor: { value: new THREE.Color(initialTheme.keyLightColor) },
      uFresnelPower: { value: initialShader.fresnelPower },
      uCrackleIntensity: { value: initialTheme.crackleIntensity },
      uHighlight: { value: 0 },
      uIsWhite: { value: 1 },
    };

    this.whitePieceMat = createCeramicPieceMaterial(
      initialTheme.whitePiece,
      initialTheme.glazeRoughness,
      true,
      this.pieceUniforms,
    );
    this.blackPieceMat = createCeramicPieceMaterial(
      initialTheme.blackPiece,
      Math.min(0.65, initialTheme.glazeRoughness + 0.14),
      false,
      this.pieceUniforms,
    );

    this.scene.add(this.pieceGroup);
    this.scene.add(this.deadPieceGroup);

    // Atmospheric rain/kiln motes shader
    this.motesMaterial = this.buildAtmosphericMotes(initialTheme, initialShader);

    // Event bindings
    this.bindEvents();
    this.animate();
  }

  private buildBoardCoordinates(): void {
    const files = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
    const ranks = ['1', '2', '3', '4', '5', '6', '7', '8'];

    const makeLabelTexture = (text: string) => {
      const canvas = document.createElement('canvas');
      canvas.width = 64;
      canvas.height = 64;
      const ctx = canvas.getContext('2d')!;
      ctx.clearRect(0, 0, 64, 64);
      ctx.fillStyle = 'rgba(220, 228, 240, 0.55)';
      ctx.font = '500 30px "Fragment Mono", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, 32, 32);
      const tex = new THREE.CanvasTexture(canvas);
      tex.needsUpdate = true;
      return tex;
    };

    const labelGeo = new THREE.PlaneGeometry(0.32, 0.32);

    for (let i = 0; i < 8; i++) {
      const x = i * TILE_SIZE - BOARD_OFFSET;
      const fileMat = new THREE.MeshBasicMaterial({
        map: makeLabelTexture(files[i]),
        transparent: true,
        depthWrite: false,
      });
      const south = new THREE.Mesh(labelGeo, fileMat);
      south.rotation.x = -Math.PI * 0.5;
      south.position.set(x, 0.105, 4.22);
      this.scene.add(south);

      const north = new THREE.Mesh(labelGeo, fileMat);
      north.rotation.x = -Math.PI * 0.5;
      north.rotation.z = Math.PI;
      north.position.set(x, 0.105, -4.22);
      this.scene.add(north);

      const z = (7 - i) * TILE_SIZE - BOARD_OFFSET;
      const rankMat = new THREE.MeshBasicMaterial({
        map: makeLabelTexture(ranks[i]),
        transparent: true,
        depthWrite: false,
      });
      const west = new THREE.Mesh(labelGeo, rankMat);
      west.rotation.x = -Math.PI * 0.5;
      west.position.set(-4.22, 0.105, z);
      this.scene.add(west);

      const east = new THREE.Mesh(labelGeo, rankMat);
      east.rotation.x = -Math.PI * 0.5;
      east.rotation.z = Math.PI;
      east.position.set(4.22, 0.105, z);
      this.scene.add(east);
    }
  }

  private buildBoardTiles(theme: ThemeEntry, shader: ShaderPresetEntry): void {
    const tileGeo = new THREE.BoxGeometry(TILE_SIZE * 0.985, 0.08, TILE_SIZE * 0.985);
    const files = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
    const mode = theme.shaderMode === 'kiln' ? 1.0 : 0.0;

    for (let rank = 0; rank < 8; rank++) {
      for (let file = 0; file < 8; file++) {
        const square = `${files[file]}${rank + 1}` as Square;
        const isLight = (file + rank) % 2 === 1;
        const baseColor = isLight ? theme.lightSquare : theme.darkSquare;

        const material = new THREE.ShaderMaterial({
          vertexShader: BOARD_TILE_VERTEX,
          fragmentShader: BOARD_TILE_FRAGMENT,
          uniforms: {
            uTime: { value: 0 },
            uShaderMode: { value: mode },
            uBaseColor: { value: new THREE.Color(baseColor) },
            uAccentColor: { value: new THREE.Color(theme.accentColor) },
            uKeyLightColor: { value: new THREE.Color(theme.keyLightColor) },
            uIsLightSquare: { value: isLight ? 1.0 : 0.0 },
            uSelected: { value: 0 },
            uLegalMove: { value: 0 },
            uCaptureTarget: { value: 0 },
            uLastMove: { value: 0 },
            uInCheck: { value: 0 },
            uHover: { value: 0 },
            uGrainStrength: { value: shader.grainStrength },
            uRoughness: { value: theme.glazeRoughness },
          },
        });

        const mesh = new THREE.Mesh(tileGeo, material);
        const pos = squareToWorld(square);
        mesh.position.set(pos.x, BOARD_TOP_Y - 0.04, pos.z);
        mesh.userData.square = square;

        this.scene.add(mesh);
        this.tileMeshes.push(mesh);
        this.tiles.set(square, {
          square,
          isLight,
          mesh,
          material,
          worldPos: pos.clone(),
        });
      }
    }

    // Invisible shadow-catcher plane right atop tiles so PBR piece shadows land crisply over the GLSL tiles
    const shadowCatcher = new THREE.Mesh(
      new THREE.PlaneGeometry(8.0, 8.0),
      new THREE.ShadowMaterial({ opacity: 0.42 }),
    );
    shadowCatcher.rotation.x = -Math.PI * 0.5;
    shadowCatcher.position.y = BOARD_TOP_Y + 0.002;
    shadowCatcher.receiveShadow = true;
    this.scene.add(shadowCatcher);
  }

  private buildAtmosphericMotes(theme: ThemeEntry, shader: ShaderPresetEntry): THREE.ShaderMaterial {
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
      },
    });

    const points = new THREE.Points(geo, mat);
    this.scene.add(points);
    return mat;
  }

  private bindEvents(): void {
    const dom = this.renderer.domElement;
    dom.addEventListener('pointerdown', this.handlePointerDown);
    dom.addEventListener('pointermove', this.handlePointerMove);
    dom.addEventListener('pointerup', this.handlePointerUp);
    dom.addEventListener('pointercancel', this.handlePointerUp);
    window.addEventListener('resize', this.handleResize);
  }

  private updatePointer(e: PointerEvent): void {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
  }

  private pickTileOnly(e: PointerEvent): Square | null {
    this.updatePointer(e);
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const tileHits = this.raycaster.intersectObjects(this.tileMeshes, false);
    if (tileHits.length > 0) {
      return (tileHits[0].object.userData.square as Square | undefined) ?? null;
    }
    return null;
  }

  private pickSquare(e: PointerEvent): { square: Square | null; piece?: PieceVisual } {
    this.updatePointer(e);
    this.raycaster.setFromCamera(this.pointer, this.camera);

    const pieceMeshes = this.pieceVisuals.map((p) => p.mesh);
    const pieceHits = this.raycaster.intersectObjects(pieceMeshes, false);
    if (pieceHits.length > 0) {
      const hitMesh = pieceHits[0].object as THREE.Mesh;
      const pv = this.pieceVisuals.find((p) => p.mesh === hitMesh);
      if (pv) return { square: pv.square, piece: pv };
    }

    const tileHits = this.raycaster.intersectObjects(this.tileMeshes, false);
    if (tileHits.length > 0) {
      const sq = tileHits[0].object.userData.square as Square | undefined;
      if (sq) return { square: sq };
    }

    return { square: null };
  }

  private handlePointerDown = (e: PointerEvent): void => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    this.pointerDownPos = { x: e.clientX, y: e.clientY };

    const { piece } = this.pickSquare(e);
    if (piece && this.callbacks.canDragPiece?.(piece.square, piece.color)) {
      const wasAlreadySelected = this.selectedSquare === piece.square;
      this.controls.enabled = false;
      try {
        this.renderer.domElement.setPointerCapture(e.pointerId);
      } catch {
        /* ignore if unsupported */
      }
      this.dragState = {
        piece,
        fromSquare: piece.square,
        wasAlreadySelected,
        hasDragged: false,
        hoverTarget: piece.square,
      };
      this.renderer.domElement.style.cursor = 'grabbing';
      this.callbacks.onPieceInspect?.(piece.type, piece.color, piece.square);
      if (!wasAlreadySelected) {
        this.callbacks.onPieceDragStart?.(piece.square);
      }
    }
  };

  private handlePointerMove = (e: PointerEvent): void => {
    if (this.dragState) {
      const dx = e.clientX - this.pointerDownPos.x;
      const dy = e.clientY - this.pointerDownPos.y;
      if (!this.dragState.hasDragged && Math.hypot(dx, dy) > 5) {
        this.dragState.hasDragged = true;
      }

      if (this.dragState.hasDragged) {
        this.updatePointer(e);
        this.raycaster.setFromCamera(this.pointer, this.camera);
        if (this.raycaster.ray.intersectPlane(this.dragPlane, this.dragIntersect)) {
          const clampedX = THREE.MathUtils.clamp(this.dragIntersect.x, -4.3, 4.3);
          const clampedZ = THREE.MathUtils.clamp(this.dragIntersect.z, -4.3, 4.3);
          this.dragState.piece.mesh.position.set(clampedX, BOARD_TOP_Y + 0.52, clampedZ);
          this.dragState.piece.isAnimating = false;
          this.tableMaterial.uniforms.uActiveWorldPos.value.set(clampedX, BOARD_TOP_Y, clampedZ);
          this.tableMaterial.uniforms.uActiveIntensity.value = 1.0;
        }
        const overSquare = this.pickTileOnly(e);
        this.hoveredSquare = overSquare;
        this.dragState.hoverTarget = overSquare;
      }
      return;
    }

    const { square } = this.pickSquare(e);
    this.hoveredSquare = square;
    this.renderer.domElement.style.cursor = square ? 'pointer' : 'grab';
  };

  private handlePointerUp = (e: PointerEvent): void => {
    if (this.dragState) {
      const drag = this.dragState;
      this.dragState = null;
      this.controls.enabled = true;
      try {
        if (this.renderer.domElement.hasPointerCapture(e.pointerId)) {
          this.renderer.domElement.releasePointerCapture(e.pointerId);
        }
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

      // Short tap/click on an already-selected piece toggles it off
      if (drag.wasAlreadySelected) {
        this.callbacks.onSquareClick(drag.fromSquare);
      }
      this.renderer.domElement.style.cursor = 'pointer';
      return;
    }

    const dx = e.clientX - this.pointerDownPos.x;
    const dy = e.clientY - this.pointerDownPos.y;
    if (Math.hypot(dx, dy) > 6) return;

    const { square, piece } = this.pickSquare(e);
    if (!square) return;
    if (piece && this.callbacks.onPieceInspect) {
      this.callbacks.onPieceInspect(piece.type, piece.color, piece.square);
    }
    this.callbacks.onSquareClick(square);
  };

  private computeFov(aspect: number): number {
    // Expand vertical FOV cleanly on portrait screens so all 8 board files remain visible.
    if (aspect >= 1.0) return 40;
    return Math.min(72, Math.round(42 / Math.max(aspect, 0.56)));
  }

  private getScaledPreset(preset: CameraViewPreset, aspect: number): { pos: THREE.Vector3; target: THREE.Vector3 } {
    const base = CAMERA_PRESETS[preset];
    if (aspect >= 0.85) {
      return { pos: base.pos.clone(), target: base.target.clone() };
    }
    const zoomOut = Math.min(1.55, 0.92 / Math.max(aspect, 0.45));
    const offset = base.pos.clone().sub(base.target).multiplyScalar(zoomOut);
    return {
      pos: base.target.clone().add(offset),
      target: base.target.clone(),
    };
  }

  private applyResponsiveCamera(preset: CameraViewPreset, aspect: number): void {
    const { pos, target } = this.getScaledPreset(preset, aspect);
    this.camera.position.copy(pos);
    this.cameraTransition.targetPos.copy(pos);
    this.cameraTransition.targetLook.copy(target);
  }

  private handleResize = (): void => {
    if (this.disposed) return;
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    const aspect = w / h;
    this.camera.aspect = aspect;
    this.camera.fov = this.computeFov(aspect);
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  };

  applyTheme(theme: ThemeEntry): void {
    this.targetShaderMode = theme.shaderMode === 'kiln' ? 1.0 : 0.0;

    const bg = new THREE.Color(theme.tableBase);
    this.scene.background = bg;
    if (this.scene.fog instanceof THREE.FogExp2) {
      this.scene.fog.color.copy(bg);
    }

    this.tableMaterial.uniforms.uTableBase.value.set(theme.tableBase);
    this.tableMaterial.uniforms.uAccentColor.value.set(theme.accentColor);
    this.tableMaterial.uniforms.uKeyLightColor.value.set(theme.keyLightColor);

    this.keyLight.color.set(theme.keyLightColor);
    this.rimLight.color.set(theme.keyLightColor);

    this.frameMaterial.color.set(theme.darkSquare).multiplyScalar(0.85);
    this.trimMaterial.color.set(theme.accentColor).multiplyScalar(0.62);
    this.trimMaterial.emissive.set(theme.accentColor);

    this.whitePieceMat.color.set(theme.whitePiece);
    this.whitePieceMat.roughness = theme.glazeRoughness;
    this.blackPieceMat.color.set(theme.blackPiece);
    this.blackPieceMat.roughness = Math.min(0.65, theme.glazeRoughness + 0.14);

    this.pieceUniforms.uRimColor.value.set(theme.keyLightColor);
    this.pieceUniforms.uCrackleIntensity.value = theme.crackleIntensity;

    this.motesMaterial.uniforms.uAccentColor.value.set(theme.accentColor);
    this.motesMaterial.uniforms.uKeyLightColor.value.set(theme.keyLightColor);

    for (const tile of this.tiles.values()) {
      tile.material.uniforms.uBaseColor.value.set(tile.isLight ? theme.lightSquare : theme.darkSquare);
      tile.material.uniforms.uAccentColor.value.set(theme.accentColor);
      tile.material.uniforms.uKeyLightColor.value.set(theme.keyLightColor);
      tile.material.uniforms.uRoughness.value = theme.glazeRoughness;
    }
  }

  applyShaderPreset(preset: ShaderPresetEntry): void {
    this.tableMaterial.uniforms.uRippleAmplitude.value = preset.rippleAmplitude;
    this.tableMaterial.uniforms.uRippleFrequency.value = preset.rippleFrequency;
    this.tableMaterial.uniforms.uCausticIntensity.value = preset.causticIntensity;
    this.tableMaterial.uniforms.uGrainStrength.value = preset.grainStrength;

    this.pieceUniforms.uFresnelPower.value = preset.fresnelPower;
    this.motesMaterial.uniforms.uDensity.value = preset.emberDensity;

    for (const tile of this.tiles.values()) {
      tile.material.uniforms.uGrainStrength.value = preset.grainStrength;
    }
  }

  setCameraPreset(preset: CameraViewPreset): void {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    const cfg = this.getScaledPreset(preset, w / h);
    this.cameraTransition = {
      active: true,
      targetPos: cfg.pos,
      targetLook: cfg.target,
    };
  }

  syncBoard(
    snapshot: ChessSnapshot,
    selectedSquare: Square | null,
    legalMoves: Array<{ to: Square; isCapture: boolean }>,
  ): void {
    this.selectedSquare = selectedSquare;
    this.legalTargets = new Set(legalMoves.filter((m) => !m.isCapture).map((m) => m.to));
    this.captureTargets = new Set(legalMoves.filter((m) => m.isCapture).map((m) => m.to));
    this.lastMove = snapshot.lastMove;
    this.checkedKingSquare = snapshot.checkedKingSquare;

    // Update table active / check reflection coordinates
    const focusSquare = selectedSquare || snapshot.lastMove?.to || null;
    if (focusSquare) {
      this.tableMaterial.uniforms.uActiveWorldPos.value.copy(squareToWorld(focusSquare));
      this.tableMaterial.uniforms.uActiveIntensity.value = selectedSquare ? 1.0 : 0.45;
    } else {
      this.tableMaterial.uniforms.uActiveIntensity.value = 0.0;
    }

    if (snapshot.checkedKingSquare) {
      this.tableMaterial.uniforms.uCheckWorldPos.value.copy(squareToWorld(snapshot.checkedKingSquare));
      this.tableMaterial.uniforms.uCheckIntensity.value = 1.0;
    } else {
      this.tableMaterial.uniforms.uCheckIntensity.value = 0.0;
    }

    // Reconcile piece meshes cleanly so moves animate smoothly along parabolic arcs
    const remaining = [...this.pieceVisuals];
    const nextVisuals: PieceVisual[] = [];

    // First pass: pieces still on the same square
    const unmatchedTarget: typeof snapshot.pieces = [];
    for (const target of snapshot.pieces) {
      const idx = remaining.findIndex(
        (v) => v.square === target.square && v.type === target.type && v.color === target.color,
      );
      if (idx !== -1) {
        const existing = remaining.splice(idx, 1)[0];
        nextVisuals.push(existing);
      } else {
        unmatchedTarget.push(target);
      }
    }

    // Second pass: moved or promoted pieces (match by lastMove or nearest same-color/type)
    for (const target of unmatchedTarget) {
      let matchIdx = -1;
      if (snapshot.lastMove && snapshot.lastMove.to === target.square) {
        matchIdx = remaining.findIndex((v) => v.square === snapshot.lastMove?.from && v.color === target.color);
      }
      if (matchIdx === -1) {
        matchIdx = remaining.findIndex((v) => v.type === target.type && v.color === target.color);
      }

      if (matchIdx !== -1) {
        const moved = remaining.splice(matchIdx, 1)[0];
        if (moved.type !== target.type) {
          moved.mesh.geometry = this.geometries[target.type];
          moved.type = target.type;
        }
        moved.square = target.square;
        moved.animFrom.copy(moved.mesh.position);
        moved.targetPos.copy(squareToWorld(target.square));
        moved.animProgress = 0;
        moved.isAnimating = true;
        nextVisuals.push(moved);
      } else {
        const mat = target.color === 'w' ? this.whitePieceMat : this.blackPieceMat;
        const mesh = new THREE.Mesh(this.geometries[target.type], mat);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        if (target.type === 'n') {
          // Knight muzzle points +Z in raw geometry, so White faces opponent (-Z) at Math.PI.
          mesh.rotation.y = target.color === 'w' ? Math.PI : 0;
        }
        const pos = squareToWorld(target.square);
        mesh.position.copy(pos);
        this.pieceGroup.add(mesh);

        nextVisuals.push({
          id: `${target.color}-${target.type}-${target.square}-${Math.random().toString(36).slice(2, 7)}`,
          mesh,
          type: target.type,
          color: target.color,
          square: target.square,
          targetPos: pos.clone(),
          animFrom: pos.clone(),
          animProgress: 1,
          isAnimating: false,
        });
      }
    }

    // Remove captured / deleted pieces
    for (const removed of remaining) {
      this.pieceGroup.remove(removed.mesh);
    }

    this.pieceVisuals = nextVisuals;
    this.syncDeadPieces(snapshot);
  }

  private syncDeadPieces(snapshot: ChessSnapshot): void {
    while (this.deadPieceGroup.children.length > 0) {
      this.deadPieceGroup.remove(this.deadPieceGroup.children[0]);
    }

    const placeSide = (pieces: PieceSymbol[], capturedColor: Color, sideSign: -1 | 1) => {
      const sorted = sortCapturedPieces(pieces);
      sorted.forEach((type, idx) => {
        const col = Math.floor(idx / 8);
        const row = idx % 8;
        const mesh = new THREE.Mesh(
          this.geometries[type],
          capturedColor === 'w' ? this.whitePieceMat : this.blackPieceMat,
        );
        mesh.scale.setScalar(0.72);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        if (type === 'n') {
          mesh.rotation.y = sideSign < 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
        }
        const x = sideSign * (5.22 + col * 0.68);
        const z = (row - 3.5) * 0.88 * (sideSign < 0 ? -1 : 1);
        mesh.position.set(x, 0.0, z);
        this.deadPieceGroup.add(mesh);
      });
    };

    // White's captured Black pieces rest on the left (-X); Black's captured White pieces on the right (+X).
    this.leftTray.visible = snapshot.capturedByWhite.length > 0;
    this.rightTray.visible = snapshot.capturedByBlack.length > 0;
    placeSide(snapshot.capturedByWhite, 'b', -1);
    placeSide(snapshot.capturedByBlack, 'w', 1);
  }

  private animate = (): void => {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this.animate);

    const dt = Math.min(this.clock.getDelta(), 0.05);
    const elapsed = this.clock.elapsedTime;

    // Smoothly morph shader world mode (rain <-> kiln)
    this.currentShaderMode += (this.targetShaderMode - this.currentShaderMode) * Math.min(1, dt * 4.5);

    this.tableMaterial.uniforms.uTime.value = elapsed;
    this.tableMaterial.uniforms.uShaderMode.value = this.currentShaderMode;

    this.motesMaterial.uniforms.uTime.value = elapsed;
    this.motesMaterial.uniforms.uShaderMode.value = this.currentShaderMode;

    // Update 64 tile shader uniforms smoothly
    for (const tile of this.tiles.values()) {
      const u = tile.material.uniforms;
      u.uTime.value = elapsed;
      u.uShaderMode.value = this.currentShaderMode;

      const lerpRate = Math.min(1, dt * 12);
      const isSel = tile.square === this.selectedSquare ? 1 : 0;
      const isLegal = this.legalTargets.has(tile.square) ? 1 : 0;
      const isCap = this.captureTargets.has(tile.square) ? 1 : 0;
      const isLast =
        this.lastMove && (this.lastMove.from === tile.square || this.lastMove.to === tile.square) ? 1 : 0;
      const isCheck = this.checkedKingSquare === tile.square ? 1 : 0;
      const isHover = tile.square === this.hoveredSquare ? 1 : 0;

      u.uSelected.value += (isSel - u.uSelected.value) * lerpRate;
      u.uLegalMove.value += (isLegal - u.uLegalMove.value) * lerpRate;
      u.uCaptureTarget.value += (isCap - u.uCaptureTarget.value) * lerpRate;
      u.uLastMove.value += (isLast - u.uLastMove.value) * lerpRate;
      u.uInCheck.value += (isCheck - u.uInCheck.value) * lerpRate;
      u.uHover.value += (isHover - u.uHover.value) * lerpRate;
    }

    // Animate piece arcs and subtle hover/selection lift (skip currently dragged piece)
    for (const pv of this.pieceVisuals) {
      if (this.dragState && this.dragState.piece === pv && this.dragState.hasDragged) {
        continue;
      }
      if (pv.isAnimating) {
        pv.animProgress = Math.min(1, pv.animProgress + dt * 3.8);
        const eased = 1 - Math.pow(1 - pv.animProgress, 3);
        pv.mesh.position.lerpVectors(pv.animFrom, pv.targetPos, eased);
        pv.mesh.position.y += Math.sin(pv.animProgress * Math.PI) * 0.65;
        if (pv.animProgress >= 1) {
          pv.isAnimating = false;
          pv.mesh.position.copy(pv.targetPos);
        }
      } else {
        const lift = pv.square === this.selectedSquare ? 0.16 + Math.sin(elapsed * 4.0) * 0.025 : 0;
        const targetY = pv.targetPos.y + lift;
        pv.mesh.position.y += (targetY - pv.mesh.position.y) * Math.min(1, dt * 14);
      }
    }

    // Smooth camera preset interpolation
    if (this.cameraTransition.active) {
      const k = Math.min(1, dt * 5.0);
      this.camera.position.lerp(this.cameraTransition.targetPos, k);
      this.controls.target.lerp(this.cameraTransition.targetLook, k);
      if (this.camera.position.distanceTo(this.cameraTransition.targetPos) < 0.04) {
        this.cameraTransition.active = false;
      }
    }

    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  };

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    const dom = this.renderer.domElement;
    dom.removeEventListener('pointerdown', this.handlePointerDown);
    dom.removeEventListener('pointermove', this.handlePointerMove);
    dom.removeEventListener('pointerup', this.handlePointerUp);
    dom.removeEventListener('pointercancel', this.handlePointerUp);
    window.removeEventListener('resize', this.handleResize);
    this.controls.dispose();
    this.renderer.dispose();
    dom.remove();
  }
}

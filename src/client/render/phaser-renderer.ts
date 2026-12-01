import Phaser from "phaser";
import {
  ASSETS,
  BARREL_EXPLOSION_FRAMES,
  BOSS_CAMERA_SCALE,
  CAMERA_FOLLOW_LERP,
  CAMERA_SCALE,
  CAMERA_TRANSITION_MS,
  MOBILE_LAYOUT_QUERY,
  MOBILE_CAMERA_SCALE,
  DEBRIS_ASSETS,
  BASE_FLOOR_ASSETS,
  DAMAGED_FLOOR_ASSETS,
  EFFECT_FRAMES,
  EXPLOSION_FRAMES,
  FLOOR_ASSETS,
  FLOOR_DAMAGE_CHANCE_PERCENT,
  LOOT_RAM_FRAMES,
  MONSTER_FRAMES,
  PLAYER_DEFAULT_ASSETS,
  PLAYER_FRAMES,
  POWERUP_ASSETS,
  PORTAL_FRAMES,
  SCENERY_ASSETS,
  WEAPON_ASSETS,
} from "../config";
import { backgroundAssetForUrl } from "../domain/background";
import { bossStage } from "../domain/boss-attacks";
import { resolveGeometry, worldPoint } from "../domain/object-geometry";
import { vendingSpringOffset, VENDING_SPRING_DURATION_MS } from "../domain/vending";
import { signageFontForUrl, stationAmbientForUrl, STATION_AMBIENT_TRACKS } from "../domain/level-style";
import {
  DEFAULT_BULLET_SPEC,
  LOOT_DEFINITIONS,
  MINIBOSS_SIZE_MULTIPLIER,
  MONSTER_WALK_REFERENCE_SPEED,
  monsterWalkElapsed,
  PLAYER_SPEC,
  PORTAL_DEFINITION,
  WEAPON_PICKUP_DEFINITIONS,
  WEAPON_VISUAL_DEFINITIONS,
  WORLD_GEOMETRY,
  weaponAsset,
  type LootDefinition,
} from "../domain/world-specs";
import { buildWallFootprints, closedDoorFootprint, securityDoorLeafFootprint, wallHitboxes, type WallRect } from "../domain/wall-collision";
import { isSecurityDoor, securityDoorCanOpen, type SecurityDoor } from "../domain/corridor-encounters";
import { WEAPON_COLORS } from "../domain/weapons";
import { POWERUP_DEFINITIONS } from "../domain/powerups";
import { monsterMovementSpeed, monsterStatusTint, STUN_TINT } from "../domain/monster-status";
import { isGroundDebris, lootLayer } from "./render-layers";
import { directArenaDoorLinks } from "./arena-door-lights";
import { arenaEntrances } from "../domain/arena-entrances";
import type {
  Bullet,
  Decoration,
  DungeonLayout,
  GraphNode,
  LootItem,
  LootKind,
  Monster,
  MonsterAnimation,
  Point,
  SpriteClip,
  Stair,
} from "../types";
import {
  buildCorridorRenderPlan,
  buildRoomWalls,
  doorModuleStyles,
  roomDoorsForLayout,
  wallModuleStyle,
  type CorridorRenderPlan,
  type CorridorSegmentPlan,
  type DoorModulePlan,
  type WallModulePlan,
} from "./corridor-render-plan";
import {
  ELLIPTICAL_LIGHT_PIPELINE,
  EllipticalLightPipeline,
} from "./elliptical-light-pipeline";
import { supportedMaxLights } from "./light-capacity";
import { selectLightsForView } from "./light-culling";
import type { LightDetail } from "./light-detail";

const textureKey = (asset: string): string => `asset:${asset}`;
const SEGMENT_SIZE = WORLD_GEOMETRY.segmentSize;
const FLOOR_TILE_SIZE = WORLD_GEOMETRY.floorTileSize;
const FLOOR_TILE_SCALE = FLOOR_TILE_SIZE / 128;
const HIDDEN_WORLD_ALPHA = 0.24;

type StaticObject =
  | Phaser.GameObjects.Image
  | Phaser.GameObjects.TileSprite
  | Phaser.GameObjects.Container
  | Phaser.GameObjects.Graphics
  | Phaser.GameObjects.Text;

interface DoorEntry {
  door: DoorModulePlan;
  roomId?: number;
  halves: Phaser.GameObjects.Image[];
  open: boolean;
  passable: boolean;
  locked: boolean;
  timers?: Phaser.Time.TimerEvent[];
  security?: {
    model: SecurityDoor;
    light?: WorldLight;
    threatened: boolean;
    healthBar?: Phaser.GameObjects.Container;
  };
}

const ROOM_FLOOR_DEPTH = -2;
const CORRIDOR_FLOOR_DEPTH = -4;
const CORRIDOR_MARKING_DEPTH = -1.75;
const DEBRIS_DEPTH = -1.5;
const PICKUP_DEPTH = -1.4;
/** Floor weapons and power-ups sit just above regular loot but still under actors. */
const SPECIAL_PICKUP_DEPTH = PICKUP_DEPTH + 0.1;
/** Keeps a pedestal reward in front of the pedestal sprite it rests on. */
const PEDESTAL_PICKUP_BIAS = 1;
const Y_DEPTH_OFFSET = 4_000_000;
const OVERHEAD_DEPTH = 8_000_000;
const HEALTH_BAR_DEPTH = 10_000_000;
const SCENERY_HEALTH_BAR_WIDTH = 44;
const sceneryHealthWidth = (item: Decoration): number => SCENERY_HEALTH_BAR_WIDTH * Math.max(0, item.hp) / Math.max(1, item.maxHp);
const DEBUG_DEPTH = 12_000_000;
const yDepth = (y: number, bias = 0): number => Y_DEPTH_OFFSET + y + bias;

/**
 * Depth anchor per wall module — walls order by Y so modules positioned
 * lower on screen draw on top:
 * - E/W walls anchor at their cell's bottom edge, which also lets the
 *   bottom corners (anchored at the room's bottom edge) sort above them.
 * - N walls and top corners anchor at their cell's top edge (their face band
 *   sits just above it) so anything south of them draws in front.
 * - S walls and bottom corners anchor at the cell's bottom edge (+1 to win
 *   boundary ties) so they stay in front.
 */
function wallDepth(module: WallModulePlan): number {
  if (module.kind === "wall" && (module.side === "E" || module.side === "W")) {
    return yDepth(module.y + SEGMENT_SIZE / 2, 1);
  }
  if (module.kind === "top-left" || module.kind === "top-right" || (module.kind === "wall" && module.side === "N")) {
    return yDepth(module.y - SEGMENT_SIZE / 2);
  }
  return yDepth(module.y + SEGMENT_SIZE / 2, 1);
}

const PORTAL_FRAME_MS = 125;
const MAX_LIGHTS = supportedMaxLights();
const MAX_BULLET_LIGHTS = Math.min(192, MAX_LIGHTS);
const BULLET_LIGHTS_ENABLED = import.meta.env.VITE_BULLET_LIGHTS !== "off";
const AMBIENT_LIGHT_COLOR = 0x07121c;
const ENEMY_AURA_COLOR = 0xff344f;
const PICKUP_AURA_COLOR = 0x6fe7ff;
const PORTAL_DOWN_AURA_COLOR = 0xff4dff;
const PORTAL_UP_AURA_COLOR = 0x4da6ff;
const VENDING_AURA_COLOR = 0xffd166;
const VENDING_AURA_RADIUS_SCALE = 0.9;
const VENDING_AURA_INTENSITY = 0.6;
const ARENA_DOOR_LIGHT_COLOR = 0xff3d42;
const SECURITY_DOOR_CLEAR_COLOR = 0x62ffa7;
const SECURITY_DOOR_THREAT_COLOR = 0xff972c;
const DOOR_LIGHT_RADIUS = WORLD_GEOMETRY.doorOpeningWidth;
const DOOR_LIGHT_INTENSITY = 0.9;
const POWERUP_PEDESTAL_Y_OFFSET = -32;
const SHADOW_OFFSET_X = 8;
const SHADOW_OFFSET_Y = 10;
const SHADOW_DISTANCE_SCALE = 0.09;
const SHADOW_MIN_DISTANCE = 6;
const SHADOW_MAX_DISTANCE = 26;
const EFFECT_LIGHT_FALLBACK = { color: 0x8bdfff, radiusScale: 0.8, intensity: 0.9 };
const FLASHLIGHT_MAX_RANGE = 720;
const FLASHLIGHT_RADIUS_SCALE = 0.8;
const FLICKER_BURST_INTERVAL_MS = 1_400;
const FLICKER_STEP_MS = 35;
const CORRIDOR_LIGHT_SPACING = 240;
const CORRIDOR_LIGHT_CULL_CELL = CORRIDOR_LIGHT_SPACING / 2;
const SHOW_DEBUG_GEOMETRY = import.meta.env.VITE_DEBUG_HITBOXES === "true";

const STATION_AMBIENT_VOLUME = 0.6;
const STATION_AMBIENT_FADE_MS = 750;
const BOSS_AMBIENT_VOLUME = 0.14;
const BOSS_MUSIC_VOLUME = 0.28;
const BOSS_MUSIC_FADE_MS = 1200;
const BOSS_TRACKS = Array.from({ length: 9 }, (_, index) => `sounds/boss/boss${index + 1}.mp3`);
const BOSS_ARENA_CLEAR_COLOR = 0xffffff;
const BOSS_ARENA_FIGHT_COLOR = 0xff3d42;

// Spawner sequence: discharge flash and brief ready flash after the monster
// appears, each lasting this long, before settling back onto the dormant frame.
const SPAWNER_DISCHARGE_FRAME_MS = 100;

const ONE_SHOT_SOUNDS: Readonly<Record<string, string>> = {
  "sfx-pickup-generic": "sounds/pickup/generic.mp3",
  "sfx-pickup-ram": "sounds/pickup/ram.mp3",
  "sfx-pickup-weapon": "sounds/pickup/weapon.mp3",
  "sfx-pickup-powerup": "sounds/pickup/powerup.mp3",
  "sfx-portal-up": "sounds/scenery/portal/teleport_up.mp3",
  "sfx-portal-down": "sounds/scenery/portal/teleport_down.mp3",
  "sfx-portal-activation": "sounds/alerts/access_granted.mp3",
  "sfx-portal-shutdown": "sounds/alerts/system_infiltrated.mp3",
  "sfx-script-alert": "sounds/alerts/script_alert.mp3",
  "sfx-boss-alert": "sounds/alerts/boss_alert.mp3",
  "sfx-spawner-spawn": "sounds/scenery/spawner/spawn.mp3",
  "sfx-door-open": "sounds/scenery/doors/door_open.mp3",
  "sfx-door-close": "sounds/scenery/doors/door_close.mp3",
  "sfx-content-toggle": "sounds/scenery/content/toggle.mp3",
  "sfx-vending-coin": "sounds/scenery/vending/coin.mp3",
  "sfx-vending-error": "sounds/scenery/vending/error.mp3",
  "sfx-lights-flicker": "sounds/scenery/lights/flicker.mp3",
  "sfx-player-hurt": "sounds/death/player/damage.mp3",
  "sfx-player-death": "sounds/death/player/wilhelm.mp3",
};
const ONE_SHOT_SFX_VOLUME = 0.3;
const FLICKER_SFX_VOLUME = 0.3;
const FLICKER_SOUND_MIN_INTERVAL_MS = 700;

const WEAPON_SHOT_SOUNDS: Readonly<Record<string, string>> = {
  "pulse-rifle": "sounds/shots/weapon/shot4.mp3",
  "byte-repeater": "sounds/shots/weapon/blaster.mp3",
  "scatter-array": "sounds/shots/weapon/shot1.mp3",
  "fork-driver": "sounds/shots/weapon/shot5.mp3",
  "trident": "sounds/shots/weapon/shot6.mp3",
  "needle-rail": "sounds/shots/weapon/blaster7.mp3",
  "packet-lobber": "sounds/shots/weapon/rocket.mp3",
  "cross-compiler": "sounds/shots/weapon/blaster2.mp3",
  "nova-cache": "sounds/shots/weapon/blaster10.mp3",
  "helix-emitter": "sounds/shots/weapon/blaster4.mp3",
  "sideband-projector": "sounds/shots/weapon/zap.mp3",
};
const ENEMY_SHOT_SOUNDS: Readonly<Record<string, string>> = {
  "shooter-light": "sounds/shots/weapon/blaster8.mp3",
  "shooter-heavy": "sounds/shots/weapon/blaster8.mp3",
  "sentry-light": "sounds/shots/weapon/blaster1.mp3",
  "sentry-heavy": "sounds/shots/weapon/blaster9.mp3",
  "sentry-scatter": "sounds/shots/weapon/blaster11.mp3",
  "deepseek-summoner": "sounds/shots/weapon/blaster12.mp3",
  "qwen-teleporter": "sounds/shots/weapon/blaster12.mp3",
  "glm-hunter": "sounds/shots/weapon/blaster9.mp3",
  "kimi-spiral": "sounds/shots/weapon/blaster8.mp3",
  "hy4-wave": "sounds/shots/weapon/blaster11.mp3",
};
const DEFAULT_ENEMY_SHOT_SOUND = ENEMY_SHOT_SOUNDS["shooter-light"]!;
const DAMAGE_SOUNDS: readonly string[] = [
  "sounds/shots/damage/thud.mp3",
  "sounds/shots/damage/thud1.mp3",
  "sounds/shots/damage/thud2.mp3",
  "sounds/shots/damage/thud3.mp3",
  "sounds/shots/damage/thud4.mp3",
  "sounds/shots/damage/thud5.mp3",
  "sounds/shots/damage/thud6.mp3",
  "sounds/shots/damage/thud7.mp3",
  "sounds/shots/damage/thud8.mp3",
  "sounds/shots/damage/thud9.mp3",
  "sounds/shots/damage/thud10.mp3",
  "sounds/shots/damage/thud_heavy.mp3",
];
const EXPLOSION_SOUNDS: readonly string[] = [
  "sounds/effects/explosion/explosion.mp3",
  "sounds/effects/explosion/explosion1.mp3",
  "sounds/effects/explosion/explosion2.mp3",
  "sounds/effects/explosion/explosion3.mp3",
  "sounds/effects/explosion/explosion4.mp3",
  "sounds/effects/explosion/explosion5.mp3",
];
const ENERGY_DASH_SOUNDS: readonly string[] = [
  "sounds/effects/dash/dash1.mp3",
  "sounds/effects/dash/dash2.mp3",
];
const MELEE_SOUNDS: readonly string[] = [
  "sounds/shots/melee/melee.mp3",
  "sounds/shots/melee/melee1.mp3",
  "sounds/shots/melee/melee2.mp3",
];
const HEAL_SOUND_SRC = "sounds/effects/heal/restore.mp3";
const INVULNERABILITY_TURN_ON_SRC = "sounds/effects/invulnerability/turn_on.mp3";
const INVULNERABILITY_TURN_OFF_SRC = "sounds/effects/invulnerability/turn_off.mp3";
const PLAYER_FOOTSTEP_SOUNDS: readonly string[] = [
  "sounds/footsteps/player/footstep.mp3",
  "sounds/footsteps/player/footstep1.mp3",
];
const MONSTER_LOOP_SOUND_SRC = "sounds/footsteps/robot/robot_heavy1.mp3";
const WORLD_SOUND_MAX_DISTANCE = 1_800;
const MONSTER_FOOTSTEP_MAX_DISTANCE = 1_350;
const MONSTER_FOOTSTEP_RATE_BOOST = 1.2;
const FOOTSTEP_SFX_VOLUME = 0.3;
const FOOTSTEP_INTERVAL_MS = 125;
const PLAYER_DEATH_SFX_VOLUME = 0.45;
const POOLED_SOUND_SOURCES: readonly string[] = [...new Set([
  ...Object.values(WEAPON_SHOT_SOUNDS),
  ...Object.values(ENEMY_SHOT_SOUNDS),
  ...DAMAGE_SOUNDS,
  ...EXPLOSION_SOUNDS,
  ...ENERGY_DASH_SOUNDS,
  ...MELEE_SOUNDS,
  MONSTER_LOOP_SOUND_SRC,
  HEAL_SOUND_SRC,
  INVULNERABILITY_TURN_ON_SRC,
  INVULNERABILITY_TURN_OFF_SRC,
  ...PLAYER_FOOTSTEP_SOUNDS,
])];
const SHOT_SFX_VOLUME = 0.2;
const ENEMY_SHOT_SFX_VOLUME = 0.2;
const DAMAGE_SFX_VOLUME = 0.2;
const EXPLOSION_SFX_VOLUME = 0.3;
const EFFECT_SFX_VOLUME = 0.3;
const DAMAGE_SOUND_MIN_INTERVAL_MS = 80;
const EXPLOSION_SOUND_MIN_INTERVAL_MS = 120;

function pickRandom<T>(items: readonly T[]): T {
  return items[Math.floor(Math.random() * items.length) % items.length]!;
}

interface WorldLight {
  light: Phaser.GameObjects.Light;
  baseIntensity: number;
  flickerAmount: number;
  flickerSeed: number;
  enabled: boolean;
  burstActive?: boolean;
  fullyLit?: boolean;
}

interface WorldBounds {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

interface FootstepChain {
  active: boolean;
  index: number;
  sound: Phaser.Sound.BaseSound | null;
  srcs: readonly string[];
  intervalMs: number;
  lastStepAt: number;
}

interface MonsterFootstep {
  sound: Phaser.Sound.WebAudioSound | null;
}

interface AreaLight extends Phaser.GameObjects.Light {
  areaSoftness?: number;
}

type EffectLightProfile = NonNullable<SpriteClip["light"]>;

interface KeyedEffect {
  effect: Phaser.GameObjects.Sprite;
  light: Phaser.GameObjects.Light | null;
  followPlayer: boolean;
}

interface AnimatedVisual {
  clip: SpriteClip;
  baseSize: number;
  shadow?: Phaser.GameObjects.Image | null;
  visualOffset?: Point;
  shadowPosition?: () => { x: number; y: number; size: number };
  onFrame?: (frameIndex: number) => void;
}

function seededUnit(seed: number): number {
  let value = seed | 0;
  value = Math.imul(value ^ value >>> 16, 0x45d9f3b);
  value = Math.imul(value ^ value >>> 16, 0x45d9f3b);
  return ((value ^ value >>> 16) >>> 0) / 0xffffffff;
}

function roomIsBright(room: GraphNode): boolean {
  return room.isRoot || room.isBossArena === true || Math.abs(room.id) % 2 === 0;
}

function assetPaths(...sources: unknown[]): string[] {
  const paths = new Set<string>();
  const visit = (value: unknown): void => {
    if (typeof value === "string") {
      if (value.startsWith("assets/")) paths.add(value);
      return;
    }
    if (Array.isArray(value)) {
      value.forEach(visit);
      return;
    }
    if (value && typeof value === "object") Object.values(value).forEach(visit);
  };
  sources.forEach(visit);
  return [...paths];
}

export class PhaserRenderer {
  private game: Phaser.Game | null = null;
  private scene: Phaser.Scene | null = null;
  private hostResizeObserver: ResizeObserver | null = null;
  private renderDpr = 1;
  private layout: DungeonLayout | null = null;
  private bossArenaRoomIds = new Set<number>();
  private startedArenaRoomIds = new Set<number>();
  private visited = new Set<number>();
  private visitedCorridors = new Set<string>();
  private lockedArenaRoomIds = new Set<number>();
  onDoorCollisionChanged: ((footprints: WallRect[]) => void) | null = null;
  private doors: DoorEntry[] = [];
  private securityDoorModels: readonly SecurityDoor[] = [];
  private roomSecurityDoorKeys = new Set<string>();
  private securityDoors = new Map<string, DoorEntry>();
  private background: Phaser.GameObjects.TileSprite | null = null;
  private backgroundAsset: string = ASSETS.backgroundTechTile;
  private staticObjects: Phaser.GameObjects.GameObject[] = [];
  private roomStatics = new Map<number, StaticObject[]>();
  private corridorStatics = new Map<string, StaticObject[]>();
  private bulletSprites = new Map<string, Phaser.GameObjects.Image>();
  private debugGraphics: Phaser.GameObjects.Graphics | null = null;
  private debugWallGraphics: Phaser.GameObjects.Graphics | null = null;
  private wallFootprints: WallRect[] = [];
  private decorations: Phaser.GameObjects.Container[] = [];
  private decorationSprites = new Map<string, Phaser.GameObjects.Image | Phaser.GameObjects.Sprite>();
  private decorationShadows = new Map<string, Phaser.GameObjects.Image>();
  private decorationContainers = new Map<string, Phaser.GameObjects.Container>();
  private vendingPushes = new Map<string, { item: Decoration; startedAt: number; direction: Point }>();
  private objects: Phaser.GameObjects.Container[] = [];
  private portals = new Map<string, Phaser.GameObjects.Container>();
  private portalStartupPreview = false;
  private monsters = new Map<string, Phaser.GameObjects.Container>();
  private monsterHealthBars = new Map<string, Phaser.GameObjects.Container>();
  private decorationHealthBars = new Map<string, Phaser.GameObjects.Container>();
  private player: Phaser.GameObjects.Container | null = null;
  private cameraTarget: Phaser.GameObjects.Container | null = null;
  private playerSprite: Phaser.GameObjects.Sprite | null = null;
  private playerShadow: Phaser.GameObjects.Image | null = null;
  private currentPlayer: Point = { x: 0, y: 0 };
  private currentCameraTarget: Point = { x: 0, y: 0 };
  private currentPlayerHp = 10;
  private currentPlayerMaxHp = 10;
  private currentPlayerAsset: string = PLAYER_DEFAULT_ASSETS.right;
  private currentDecorations: readonly Decoration[] = [];
  private currentStairs: readonly Stair[] = [];
  private currentLoot: readonly LootItem[] = [];
  private currentMonsters: readonly Monster[] = [];
  private currentBullets: readonly Bullet[] = [];
  private currentLootAssets: Partial<Record<LootKind, string>> = {};
  private cameraRoom: GraphNode | null = null;
  private cameraRoomId: number | null = null;
  private readonly mobileLayout = window.matchMedia(MOBILE_LAYOUT_QUERY);
  private currentLightCullKey: string | null = null;
  private playerProtectionActive = false;
  private playerProtectionTintVisible = false;
  private playerDashTintActive = false;
  private lightingEnabled = false;
  private lightPipeline: EllipticalLightPipeline | null = null;
  private roomLights = new Map<number, WorldLight>();
  private corridorLights = new Map<string, WorldLight[]>();
  private arenaDoorLights = new Map<string, WorldLight>();
  private arenaDoorApproach = new Map<string, number>();
  private lightProfiles: WorldLight[] = [];
  private floorMarkingTextures = new Set<string>();
  private floorMarkingTextureSerial = 0;
  private lastFlickerUpdate = -Infinity;
  private lastFlickerSoundAt = -Infinity;
  private lastDamageSoundAt = -Infinity;
  private lastExplosionSoundAt = -Infinity;
  private playerFootsteps: FootstepChain = {
    active: false,
    index: 0,
    sound: null,
    srcs: PLAYER_FOOTSTEP_SOUNDS,
    intervalMs: FOOTSTEP_INTERVAL_MS,
    lastStepAt: 0,
  };
  private monsterFootsteps = new Map<string, MonsterFootstep>();
  private corridorBounds = new Map<string, WorldBounds>();
  private staticVisibility = new Map<StaticObject, boolean>();
  private bulletLights: Phaser.GameObjects.Light[] = [];
  private monsterAuras = new Map<string, Phaser.GameObjects.Light>();
  private lootAuras = new Map<string, Phaser.GameObjects.Light>();
  private portalAuras = new Map<string, Phaser.GameObjects.Light>();
  private vendingAuras = new Map<string, Phaser.GameObjects.Light>();
  private activeEffectLights = new Set<Phaser.GameObjects.Light>();
  private decorationEffectLights = new Map<string, Phaser.GameObjects.Light>();
  private activeEffects = new Set<Phaser.GameObjects.Sprite>();
  private effectTimers = new Map<Phaser.GameObjects.Sprite, Phaser.Time.TimerEvent>();
  private playerFollowingEffects = new Map<Phaser.GameObjects.Sprite, Phaser.GameObjects.Light | null>();
  private animationKeys = new Map<string, string>();
  private animatedVisuals = new WeakMap<Phaser.GameObjects.Sprite, AnimatedVisual>();
  private playerStateLight: Phaser.GameObjects.Light | null = null;
  private lastDecorationAnimationUpdate = -Infinity;
  private lastShadowOffsetUpdate = -Infinity;
  private keyedEffects = new Map<string, KeyedEffect>();
  private stationAmbient: Phaser.Sound.BaseSound | null = null;
  private stationAmbientKey: string = STATION_AMBIENT_TRACKS[0];
  private stationAmbientEnabled = false;
  private bossAlert: { roomId: number; sound: Phaser.Sound.BaseSound; startedAt: number;
    durationMs: number; fallback: Phaser.Time.TimerEvent } | null = null;
  private shakingArenaSprites = new WeakSet<Phaser.GameObjects.Sprite>();
  private bossMusicRoomId: number | null = null;
  private bossMusic: Phaser.Sound.BaseSound | null = null;
  private bossMusicFadeTimer: Phaser.Time.TimerEvent | null = null;
  private bossMusicEpoch = 0;
  private bossTrackQueue: string[] = [];
  private bossLastTrack: string | null = null;
  private bossPendingTrack: string | null = null;
  private failedBossTracks = new Set<string>();
  private bossTrackLoads = new Map<string, Array<() => void>>();
  private signageFont = "Prefix";

  constructor(private readonly host: HTMLElement, private readonly lightDetail: LightDetail) {
    this.host.dataset.lightDetail = lightDetail;
  }

  private get shadowsEnabled(): boolean {
    return this.lightDetail === "medium" || this.lightDetail === "high";
  }

  private get aurasEnabled(): boolean {
    return this.lightingEnabled && this.shadowsEnabled;
  }

  private get effectLightsEnabled(): boolean {
    return this.lightingEnabled && this.lightDetail === "high";
  }

  start(options?: {
    onBootComplete?: () => void;
    onFrame?: () => void;
    onUpdate?: (durationMs: number) => void;
    onRender?: (durationMs: number) => void;
    onBetweenFrames?: (durationMs: number) => void;
  }): void {
    if (this.game) return;
    this.host.dataset.debugHitboxes = String(SHOW_DEBUG_GEOMETRY);
    const renderer = this;
    class DungeonScene extends Phaser.Scene {
      constructor() {
        super("dungeon");
      }

      preload(): void {
        const assets = assetPaths(
          ASSETS,
          BARREL_EXPLOSION_FRAMES,
          DEBRIS_ASSETS,
          EFFECT_FRAMES,
          EXPLOSION_FRAMES,
          FLOOR_ASSETS,
          LOOT_RAM_FRAMES,
          MONSTER_FRAMES,
          PLAYER_DEFAULT_ASSETS,
          PLAYER_FRAMES,
          POWERUP_ASSETS,
          PORTAL_FRAMES,
          SCENERY_ASSETS,
          WEAPON_ASSETS,
        );
        for (const asset of assets) this.load.image(textureKey(asset), asset);
        for (const src of STATION_AMBIENT_TRACKS) this.load.audio(src, src);
        for (const [key, src] of Object.entries(ONE_SHOT_SOUNDS)) this.load.audio(key, src);
        for (const src of POOLED_SOUND_SOURCES) this.load.audio(src, src);
      }

      create(): void {
        renderer.attach(this);
        const { onUpdate, onRender, onBetweenFrames } = options ?? {};
        if (onUpdate || onRender || onBetweenFrames) {
          let stepStartedAt = 0;
          let renderStartedAt = 0;
          let lastRenderEndedAt: number | null = null;
          this.game.events.on(Phaser.Core.Events.PRE_STEP, () => {
            stepStartedAt = performance.now();
            if (lastRenderEndedAt !== null) onBetweenFrames?.(stepStartedAt - lastRenderEndedAt);
          });
          this.game.events.on(Phaser.Core.Events.POST_STEP, () => {
            renderStartedAt = performance.now();
            onUpdate?.(renderStartedAt - stepStartedAt);
          });
          this.game.events.on(Phaser.Core.Events.POST_RENDER, () => {
            lastRenderEndedAt = performance.now();
            onRender?.(lastRenderEndedAt - renderStartedAt);
          });
        }
        options?.onBootComplete?.();
      }

      override update(): void {
        options?.onFrame?.();
      }
    }

    this.renderDpr = this.currentDpr();
    this.game = new Phaser.Game({
      type: Phaser.AUTO,
      parent: this.host,
      transparent: true,
      render: {
        antialias: true,
        pixelArt: false,
        roundPixels: true,
        maxLights: MAX_LIGHTS,
        powerPreference: "high-performance",
      },
      scale: {
        // Render the canvas at device-pixel resolution and display it back at
        // CSS size (zoom = 1/dpr) so high-DPI screens get crisp output.
        mode: Phaser.Scale.NONE,
        width: this.scaledGameWidth(),
        height: this.scaledGameHeight(),
        zoom: 1 / this.renderDpr,
      },
      scene: DungeonScene,
    });
  }

  private currentDpr(): number {
    const configured = Number(import.meta.env.VITE_RENDER_DPR);
    if (Number.isFinite(configured) && configured > 0) return configured;
    return Math.min(2, window.devicePixelRatio || 1);
  }

  private scaledGameWidth(): number {
    return Math.max(1, Math.round(this.host.clientWidth * this.renderDpr));
  }

  private scaledGameHeight(): number {
    return Math.max(1, Math.round(this.host.clientHeight * this.renderDpr));
  }

  private handleHostResize(): void {
    if (!this.game) return;
    const dpr = this.currentDpr();
    const dprChanged = dpr !== this.renderDpr;
    this.renderDpr = dpr;
    if (dprChanged
      || this.game.scale.gameSize.width !== this.scaledGameWidth()
      || this.game.scale.gameSize.height !== this.scaledGameHeight()) {
      // In Scale.NONE mode Phaser only rewrites the canvas inline style when
      // _resetZoom is armed, so setZoom must run last for its refresh to write
      // the new host size (otherwise the stale boot-time style wins over CSS).
      this.game.scale.setGameSize(this.scaledGameWidth(), this.scaledGameHeight());
      this.game.scale.setZoom(1 / dpr);
    }
  }

  private attach(scene: Phaser.Scene): void {
    this.scene = scene;
    this.lightingEnabled = scene.game.renderer.type === Phaser.WEBGL && this.lightDetail !== "none";
    this.host.dataset.lightingMode = this.lightingEnabled ? "webgl" : "disabled";
    this.host.dataset.auraMode = this.aurasEnabled ? "light2d" : "off";
    this.host.dataset.bulletGlowMode = BULLET_LIGHTS_ENABLED && this.effectLightsEnabled ? "batched-light2d" : "off";
    this.host.dataset.maxLights = String(MAX_LIGHTS);
    if (this.lightingEnabled) {
      const webgl = scene.game.renderer as Phaser.Renderer.WebGL.WebGLRenderer;
      this.lightPipeline = webgl.pipelines.add(
        ELLIPTICAL_LIGHT_PIPELINE,
        new EllipticalLightPipeline(scene.game),
      ) as EllipticalLightPipeline;
      scene.lights.enable().setAmbientColor(AMBIENT_LIGHT_COLOR);
      // Both Phaser's base light pipeline and our custom uniforms must use
      // the same radius-aware selection. Phaser's default ranks centers only.
      scene.lights.getLights = camera => {
        const selected = selectLightsForView(scene.lights.lights, camera.worldView,
          scene.lights.maxLights, light => light.willRender(camera));
        Object.assign(scene.lights, { visibleLights: selected.length });
        // Phaser's types declare Light[], but getLights actually returns wrappers.
        return selected as unknown as Phaser.GameObjects.Light[];
      };
      if (this.aurasEnabled) {
        this.playerStateLight = scene.lights.addLight(0, 0, 110, 0xb7e2ff, 0.48).setVisible(false);
      }
      this.host.dataset.ambientLight = AMBIENT_LIGHT_COLOR.toString(16).padStart(6, "0");
      this.host.dataset.auraFlicker = "false";
      this.host.dataset.bulletShape = "bar";
      this.host.dataset.flickerMode = "occasional-burst-35ms";
      this.host.dataset.flashlightColor = "ffffff";
      this.host.dataset.flashlightRadiusScale = String(FLASHLIGHT_RADIUS_SCALE);
      this.host.dataset.portalDownAuraColor = PORTAL_DOWN_AURA_COLOR.toString(16).padStart(6, "0");
      this.host.dataset.portalUpAuraColor = PORTAL_UP_AURA_COLOR.toString(16).padStart(6, "0");
    }
    scene.scale.on(Phaser.Scale.Events.RESIZE, this.refreshCameraForResize, this);
    this.hostResizeObserver?.disconnect();
    this.hostResizeObserver = new ResizeObserver(() => this.handleHostResize());
    this.hostResizeObserver.observe(this.host);
    this.drawWorld();
    this.renderDecorations(this.currentDecorations, this.visited);
    this.renderObjects(this.currentStairs, this.currentLoot, this.visited, this.currentLootAssets);
    this.renderMonsters(this.currentMonsters);
    this.renderBullets(this.currentBullets);
    this.updateEffectLightDataset();
    this.setPlayer(this.currentPlayer, this.currentPlayerHp, this.currentPlayerMaxHp, this.currentPlayerAsset);
    this.applyCameraMode(true);
    this.host.dataset.debugHitboxes = String(SHOW_DEBUG_GEOMETRY);
    (window as unknown as { __webcrawlScene?: Phaser.Scene }).__webcrawlScene = scene;
  }

  clear(): void {
    this.stopBossEncounter();
    this.portalStartupPreview = false;
    delete this.host.dataset.portalIntro;
    this.layout = null;
    this.securityDoorModels = [];
    this.bossArenaRoomIds.clear();
    this.startedArenaRoomIds.clear();
    this.lockedArenaRoomIds.clear();
    this.cameraRoom = null;
    this.cameraRoomId = null;
    this.currentLightCullKey = null;
    this.scene?.cameras.main.stopFollow().setDeadzone().resetFX();
    this.background?.destroy();
    this.background = null;
    this.destroyStaticObjects();
    for (const object of this.bulletSprites.values()) object.destroy(true);
    this.bulletSprites.clear();
    this.debugGraphics?.clear();
    this.debugWallGraphics?.clear();
    this.wallFootprints = [];
    delete this.host.dataset.debugWallRegions;
    this.destroyAll(this.decorations);
    this.decorationSprites.clear();
    this.decorationShadows.clear();
    this.decorationContainers.clear();
    this.vendingPushes.clear();
    this.destroyAll(this.objects);
    this.destroyPortalObjects();
    for (const object of this.monsters.values()) object.destroy(true);
    this.monsters.clear();
    for (const bar of this.monsterHealthBars.values()) bar.destroy(true);
    this.monsterHealthBars.clear();
    for (const bar of this.decorationHealthBars.values()) bar.destroy(true);
    this.decorationHealthBars.clear();
    this.destroyLights(this.monsterAuras);
    this.destroyLights(this.lootAuras);
    this.destroyLights(this.portalAuras);
    this.destroyLights(this.vendingAuras);
    for (const light of this.activeEffectLights) this.scene?.lights.removeLight(light);
    this.activeEffectLights.clear();
    for (const light of this.decorationEffectLights.values()) this.scene?.lights.removeLight(light);
    this.decorationEffectLights.clear();
    for (const timer of this.effectTimers.values()) timer.remove();
    this.effectTimers.clear();
    for (const effect of this.activeEffects) effect.destroy();
    this.activeEffects.clear();
    this.keyedEffects.clear();
    this.playerFollowingEffects.clear();
    this.playerStateLight?.setVisible(false);
    this.setHostData("playerLight", "false");
    for (const light of this.bulletLights) light.setVisible(false);
    if (this.lightPipeline) this.lightPipeline.flashlight.active = false;
    this.player?.destroy(true);
    this.player = null;
    this.cameraTarget?.destroy(true);
    this.cameraTarget = null;
    this.playerSprite = null;
    this.playerShadow = null;
    this.currentDecorations = [];
    this.currentStairs = [];
    this.currentLoot = [];
    this.currentMonsters = [];
    this.currentBullets = [];
    delete this.host.dataset.rooms;
    delete this.host.dataset.corridors;
    delete this.host.dataset.availableWeapons;
    delete this.host.dataset.firstWeaponX;
    delete this.host.dataset.firstWeaponY;
    delete this.host.dataset.firstWeaponKind;
    delete this.host.dataset.firstLootX;
    delete this.host.dataset.firstLootY;
    delete this.host.dataset.firstLootKind;
    delete this.host.dataset.activePortals;
    delete this.host.dataset.weaponPedestals;
    delete this.host.dataset.monsterAssets;
    delete this.host.dataset.renderedMonsters;
    delete this.host.dataset.flashlightActive;
    delete this.host.dataset.roomLights;
    delete this.host.dataset.corridorLights;
    delete this.host.dataset.bossRoomLights;
    delete this.host.dataset.flickeringLights;
    delete this.host.dataset.roomLightIntensities;
    delete this.host.dataset.roomLightRadii;
    delete this.host.dataset.fullRoomLights;
    delete this.host.dataset.rootRoomLightIntensity;
    delete this.host.dataset.bossRoomLightIntensity;
    delete this.host.dataset.enemyAuras;
    delete this.host.dataset.pickupAuras;
    delete this.host.dataset.vendingAuras;
    delete this.host.dataset.arenaDoorLights;
    delete this.host.dataset.bulletGlows;
    delete this.host.dataset.effectLights;
    delete this.host.dataset.followingEffects;
    delete this.host.dataset.followingEffectX;
    delete this.host.dataset.followingEffectY;
    delete this.host.dataset.sceneryShadows;
    delete this.host.dataset.monsterShadows;
    delete this.host.dataset.signageFont;
    delete this.host.dataset.stationAmbient;
  }

  /** Tear the Phaser game down completely so a fresh renderer can reuse the host. */
  destroy(): void {
    this.clear();
    this.hostResizeObserver?.disconnect();
    this.hostResizeObserver = null;
    const game = this.game;
    this.game = null;
    this.scene = null;
    this.lightPipeline = null;
    game?.destroy(true);
    (window as unknown as { __webcrawlScene?: Phaser.Scene }).__webcrawlScene = undefined;
  }

  playStationAmbient(): void {
    this.stationAmbientEnabled = true;
    const scene = this.scene;
    if (!scene || !scene.cache.audio.exists(this.stationAmbientKey)) return;
    const sound = this.stationAmbient ??= scene.sound.add(this.stationAmbientKey, {
      loop: true,
      volume: 0,
    });
    scene.tweens.killTweensOf(sound);
    if (!sound.isPlaying && !sound.isPaused) sound.play();
    scene.tweens.add({
      targets: sound,
      volume: this.bossMusicRoomId === null ? STATION_AMBIENT_VOLUME : BOSS_AMBIENT_VOLUME,
      duration: STATION_AMBIENT_FADE_MS,
      ease: "Linear",
    });
  }

  stopStationAmbient(): void {
    this.stationAmbientEnabled = false;
    const scene = this.scene;
    const sound = this.stationAmbient;
    if (!scene || !sound) return;
    scene.tweens.killTweensOf(sound);
    scene.tweens.add({
      targets: sound,
      volume: 0,
      duration: STATION_AMBIENT_FADE_MS,
      ease: "Linear",
      onComplete: () => sound.stop(),
    });
  }

  private setStationAmbientVolume(volume: number): void {
    if (!this.stationAmbient || !this.scene || !this.stationAmbientEnabled) return;
    this.scene.tweens.killTweensOf(this.stationAmbient);
    this.scene.tweens.add({ targets: this.stationAmbient, volume, duration: STATION_AMBIENT_FADE_MS });
  }

  private nextBossTrack(): string {
    if (!this.bossTrackQueue.length) {
      this.bossTrackQueue = [...BOSS_TRACKS];
      for (let index = this.bossTrackQueue.length - 1; index > 0; index -= 1) {
        const other = Math.floor(Math.random() * (index + 1));
        [this.bossTrackQueue[index], this.bossTrackQueue[other]] =
          [this.bossTrackQueue[other]!, this.bossTrackQueue[index]!];
      }
      if (this.bossTrackQueue.at(-1) === this.bossLastTrack) {
        [this.bossTrackQueue[0], this.bossTrackQueue[this.bossTrackQueue.length - 1]] =
          [this.bossTrackQueue.at(-1)!, this.bossTrackQueue[0]!];
      }
    }
    const track = this.bossTrackQueue.pop()!;
    this.bossLastTrack = track;
    return track;
  }

  private loadBossTrack(track: string, ready: () => void): void {
    const scene = this.scene;
    if (!scene) return;
    if (scene.cache.audio.exists(track)) { ready(); return; }
    const waiting = this.bossTrackLoads.get(track);
    if (waiting) { waiting.push(ready); return; }
    this.bossTrackLoads.set(track, [ready]);
    const complete = (): void => {
      const callbacks = this.bossTrackLoads.get(track) ?? [];
      this.bossTrackLoads.delete(track);
      callbacks.forEach(callback => callback());
    };
    scene.load.once(`filecomplete-audio-${track}`, complete);
    scene.load.once(Phaser.Loader.Events.COMPLETE, () => {
      scene.load.off(`filecomplete-audio-${track}`, complete);
      if (this.bossTrackLoads.has(track)) complete();
    });
    scene.load.audio(track, track);
    scene.load.start();
  }

  startBossAlert(roomId: number, onComplete: () => void): void {
    const scene = this.scene;
    if (!scene || this.bossAlert?.roomId === roomId) return;
    this.stopBossAlert();
    this.setStationAmbientVolume(BOSS_AMBIENT_VOLUME);
    // Begin fetching the first song during the warning, not during initial boot.
    const track = this.bossPendingTrack ??= this.nextBossTrack();
    this.loadBossTrack(track, () => undefined);
    if (!scene.cache.audio.exists("sfx-boss-alert")) { onComplete(); return; }
    const sound = scene.sound.add("sfx-boss-alert", { volume: ONE_SHOT_SFX_VOLUME });
    const durationMs = Math.max(200, sound.duration * 1000 || 200);
    const finish = (): void => {
      if (this.bossAlert?.sound !== sound) return;
      this.bossAlert.fallback.remove();
      this.bossAlert = null;
      sound.destroy();
      onComplete();
    };
    const fallback = scene.time.delayedCall(durationMs + 150, finish);
    this.bossAlert = { roomId, sound, startedAt: performance.now(), durationMs, fallback };
    sound.once(Phaser.Sound.Events.COMPLETE, finish);
    sound.play();
  }

  private stopBossAlert(): void {
    if (!this.bossAlert) return;
    const sound = this.bossAlert.sound;
    this.bossAlert.fallback.remove();
    this.bossAlert = null;
    sound.destroy();
  }

  startBossMusic(roomId: number): void {
    if (!this.scene || this.bossMusicRoomId === roomId) return;
    this.stopBossMusic();
    this.bossMusicRoomId = roomId;
    this.setStationAmbientVolume(BOSS_AMBIENT_VOLUME);
    this.playNextBossTrack(this.bossMusicEpoch);
  }

  private playNextBossTrack(epoch: number): void {
    const scene = this.scene;
    if (!scene || epoch !== this.bossMusicEpoch || this.bossMusicRoomId === null) return;
    const track = this.bossPendingTrack ?? this.nextBossTrack();
    this.bossPendingTrack = null;
    this.loadBossTrack(track, () => {
      if (epoch !== this.bossMusicEpoch || this.bossMusicRoomId === null) return;
      if (!scene.cache.audio.exists(track)) {
        this.failedBossTracks.add(track);
        if (this.failedBossTracks.size === BOSS_TRACKS.length) this.stopBossMusic();
        else this.playNextBossTrack(epoch);
        return;
      }
      const sound = scene.sound.add(track, { volume: 0 });
      this.bossMusic = sound;
      sound.once(Phaser.Sound.Events.COMPLETE, () => {
        if (this.bossMusic !== sound) return;
        this.bossMusic = null;
        this.bossMusicFadeTimer?.remove();
        this.bossMusicFadeTimer = null;
        sound.destroy();
        this.playNextBossTrack(epoch);
      });
      sound.play();
      scene.tweens.add({ targets: sound, volume: BOSS_MUSIC_VOLUME, duration: BOSS_MUSIC_FADE_MS });
      this.bossPendingTrack = this.nextBossTrack();
      this.loadBossTrack(this.bossPendingTrack, () => undefined);
      const fadeAt = Math.max(BOSS_MUSIC_FADE_MS, sound.duration * 1000 - BOSS_MUSIC_FADE_MS);
      this.bossMusicFadeTimer = scene.time.delayedCall(fadeAt, () => {
        if (this.bossMusic === sound) scene.tweens.add({ targets: sound, volume: 0, duration: BOSS_MUSIC_FADE_MS });
      });
    });
  }

  stopBossMusic(roomId?: number): void {
    if (roomId !== undefined && this.bossMusicRoomId !== roomId) return;
    if (this.bossMusicRoomId === null) return;
    this.bossMusicRoomId = null;
    this.bossMusicEpoch += 1;
    this.bossPendingTrack = null;
    this.bossMusicFadeTimer?.remove();
    this.bossMusicFadeTimer = null;
    const sound = this.bossMusic;
    this.bossMusic = null;
    if (sound && this.scene) {
      this.scene.tweens.killTweensOf(sound);
      this.scene.tweens.add({ targets: sound, volume: 0, duration: BOSS_MUSIC_FADE_MS,
        onComplete: () => sound.destroy() });
    }
    this.setStationAmbientVolume(STATION_AMBIENT_VOLUME);
  }

  stopBossEncounter(): void {
    const alertOnly = this.bossAlert !== null && this.bossMusicRoomId === null;
    this.stopBossAlert();
    this.stopBossMusic();
    if (alertOnly) this.setStationAmbientVolume(STATION_AMBIENT_VOLUME);
  }

  playPickupSound(kind: "generic" | "ram" | "weapon" | "powerup"): void {
    this.playOneShot(`sfx-pickup-${kind}`);
  }

  playVendingSound(kind: "coin" | "error"): void {
    this.playOneShot(`sfx-vending-${kind}`);
  }

  playPortalSound(type: "up" | "down"): void {
    this.playOneShot(`sfx-portal-${type}`);
  }

  playTeleportSound(): void {
    this.playOneShot("sfx-portal-down");
  }

  playPortalActivationSound(): void {
    // A non-positional sound stays centered on the player, regardless of portal distance.
    this.playOneShot("sfx-portal-activation", 1);
  }

  playPortalShutdownSound(): void {
    this.playOneShot("sfx-portal-shutdown", 1);
  }

  playScriptAlertSound(): void {
    this.playOneShot("sfx-script-alert", 1);
  }

  setPortalStartupPreview(preview: boolean): void {
    if (this.portalStartupPreview === preview) return;
    this.portalStartupPreview = preview;
    this.host.dataset.portalIntro = String(preview);
    if (!preview) this.syncPortals(this.currentStairs, this.visited);
  }

  playSpawnerSpawnSound(source: Point): void {
    this.playOneShot("sfx-spawner-spawn", ONE_SHOT_SFX_VOLUME, source);
  }

  playContentToggleSound(source: Point): void {
    this.playOneShot("sfx-content-toggle", ONE_SHOT_SFX_VOLUME, source);
  }

  playWeaponShotSound(kind: string): void {
    this.playOneShot(WEAPON_SHOT_SOUNDS[kind] ?? WEAPON_SHOT_SOUNDS["pulse-rifle"]!, SHOT_SFX_VOLUME);
  }

  playEnemyShotSound(kind: string, source: Point): void {
    this.playOneShot(ENEMY_SHOT_SOUNDS[kind] ?? DEFAULT_ENEMY_SHOT_SOUND, ENEMY_SHOT_SFX_VOLUME, source);
  }

  playMeleeSound(source: Point): void {
    this.playOneShot(pickRandom(MELEE_SOUNDS), SHOT_SFX_VOLUME, source);
  }

  playDamageSound(source: Point): void {
    const now = performance.now();
    if (now - this.lastDamageSoundAt < DAMAGE_SOUND_MIN_INTERVAL_MS) return;
    if (this.playOneShot(pickRandom(DAMAGE_SOUNDS), DAMAGE_SFX_VOLUME, source)) this.lastDamageSoundAt = now;
  }

  playExplosionSound(source: Point): void {
    const now = performance.now();
    if (now - this.lastExplosionSoundAt < EXPLOSION_SOUND_MIN_INTERVAL_MS) return;
    if (this.playOneShot(pickRandom(EXPLOSION_SOUNDS), EXPLOSION_SFX_VOLUME, source)) this.lastExplosionSoundAt = now;
  }

  playHealSound(): void {
    this.playOneShot(HEAL_SOUND_SRC, EFFECT_SFX_VOLUME);
  }

  playEnergyDashSound(): void {
    this.playOneShot(pickRandom(ENERGY_DASH_SOUNDS), EFFECT_SFX_VOLUME);
  }

  playInvulnerabilitySound(on: boolean): void {
    this.playOneShot(on ? INVULNERABILITY_TURN_ON_SRC : INVULNERABILITY_TURN_OFF_SRC, EFFECT_SFX_VOLUME);
  }

  playPlayerHurtSound(): void {
    this.playOneShot("sfx-player-hurt", EFFECT_SFX_VOLUME);
  }

  playPlayerDeathSound(): void {
    this.playOneShot("sfx-player-death", PLAYER_DEATH_SFX_VOLUME);
  }

  setPlayerFootsteps(active: boolean, time = performance.now()): void {
    this.setFootsteps(this.playerFootsteps, active, time);
  }

  stopMovementSounds(): void {
    // Hard-stop every movement sound (player footsteps, monster walk loops);
    // used on player death and when changing floors so nothing drones on.
    const chain = this.playerFootsteps;
    chain.active = false;
    chain.lastStepAt = 0;
    chain.sound?.destroy();
    chain.sound = null;
    for (const state of this.monsterFootsteps.values()) {
      const sound = state.sound;
      if (!sound) continue;
      state.sound = null;
      sound.stop();
      sound.destroy();
    }
    this.monsterFootsteps.clear();
  }

  updateFootsteps(time: number): void {
    this.stepFootstepChain(this.playerFootsteps, time);
  }

  private setFootsteps(chain: FootstepChain, active: boolean, time: number): void {
    if (active === chain.active) return;
    chain.active = active;
    chain.sound?.destroy();
    chain.sound = null;
    if (active) this.playFootstep(chain, time);
  }

  private stepFootstepChain(chain: FootstepChain, time: number): void {
    if (!chain.active || time - chain.lastStepAt < chain.intervalMs) return;
    this.playFootstep(chain, time);
  }

  private playFootstep(chain: FootstepChain, time: number): void {
    // Frozen audio context (window out of focus): drop the chain so the next
    // movement tick restarts it once focus returns.
    if (document.hidden || !document.hasFocus()) {
      chain.active = false;
      return;
    }
    const scene = this.scene;
    if (!scene) return;
    chain.lastStepAt = time;
    const src = chain.srcs[chain.index % chain.srcs.length]!;
    chain.index += 1;
    chain.sound?.destroy();
    const sound = scene.sound.add(src, { volume: FOOTSTEP_SFX_VOLUME });
    chain.sound = sound;
    sound.once(Phaser.Sound.Events.COMPLETE, () => {
      if (chain.sound === sound) chain.sound = null;
      sound.destroy();
    });
    sound.play();
  }

  private updateMonsterFootsteps(items: readonly Monster[]): void {
    const scene = this.scene;
    if (!scene) return;
    const focused = !document.hidden && document.hasFocus();
    const present = new Set<string>();
    for (const item of items) {
      present.add(item.id);
      let state = this.monsterFootsteps.get(item.id);
      const walking = item.active && !item.dead && item.moving;
      if (!walking) {
        if (state?.sound) {
          state.sound.destroy();
          state.sound = null;
        }
        continue;
      }
      const sprite = this.monsters.get(item.id);
      if (!sprite) continue;
      const attenuation = this.soundAttenuation(item, MONSTER_FOOTSTEP_MAX_DISTANCE);
      if (!focused || attenuation <= 0) {
        state?.sound?.destroy();
        if (state) state.sound = null;
        continue;
      }
      const rate = Math.min(2, Math.max(0.5, item.speed / MONSTER_WALK_REFERENCE_SPEED * MONSTER_FOOTSTEP_RATE_BOOST));
      if (!state) {
        state = { sound: null };
        this.monsterFootsteps.set(item.id, state);
      }
      if (!state.sound) {
        const sound = scene.sound.add(MONSTER_LOOP_SOUND_SRC, { loop: true, volume: 0 }) as Phaser.Sound.WebAudioSound;
        state.sound = sound;
        sound.setRate(rate);
        sound.play();
      }
      state.sound.setVolume(FOOTSTEP_SFX_VOLUME * attenuation);
    }
    for (const [id, state] of [...this.monsterFootsteps]) {
      if (!present.has(id)) {
        state.sound?.destroy();
        this.monsterFootsteps.delete(id);
      }
    }
  }

  private soundAttenuation(source: Point, maxDistance = WORLD_SOUND_MAX_DISTANCE): number {
    const distance = Math.hypot(source.x - this.currentPlayer.x, source.y - this.currentPlayer.y);
    // Squared falloff keeps nearby effects clear without distant combat dominating.
    return Math.max(0, 1 - distance / maxDistance) ** 2;
  }

  private playOneShot(key: string, volume = ONE_SHOT_SFX_VOLUME, source?: Point): boolean {
    // A suspended WebAudio context (window out of focus) freezes context time;
    // sounds started meanwhile would all fire together when focus returns.
    if (document.hidden || !document.hasFocus()) return false;
    const scene = this.scene;
    if (!scene || !scene.cache.audio.exists(key)) return false;
    if (source) volume *= this.soundAttenuation(source);
    if (volume <= 0) return false;
    const sound = scene.sound.add(key, { volume });
    sound.play();
    sound.once(Phaser.Sound.Events.COMPLETE, () => sound.destroy());
    return true;
  }

  setWorld(layout: DungeonLayout, visited: ReadonlySet<number>, pageUrl: string, corridors: ReadonlySet<string> = new Set(),
    securityDoors: readonly SecurityDoor[] = []): void {
    this.visitedCorridors = new Set(corridors);
    this.layout = layout;
    this.bossArenaRoomIds = new Set(layout.nodes.filter(room => room.isBossArena).map(room => room.id));
    this.startedArenaRoomIds.clear();
    this.lockedArenaRoomIds.clear();
    this.backgroundAsset = backgroundAssetForUrl(pageUrl);
    this.signageFont = signageFontForUrl(pageUrl);
    this.host.dataset.signageFont = this.signageFont;
    const ambientKey = stationAmbientForUrl(pageUrl);
    if (ambientKey !== this.stationAmbientKey) {
      if (this.stationAmbient) {
        this.scene?.tweens.killTweensOf(this.stationAmbient);
        this.stationAmbient.destroy();
        this.stationAmbient = null;
      }
      this.stationAmbientKey = ambientKey;
      if (this.stationAmbientEnabled) this.playStationAmbient();
    }
    this.host.dataset.stationAmbient = ambientKey;
    this.visited = new Set(visited);
    this.host.dataset.rooms = String(layout.nodes.length);
    this.host.dataset.corridors = String(layout.links.length);
    const root = layout.nodes.find(room => room.isRoot);
    const firstExit = root ? layout.links.find(link => link.source.id === root.id) : undefined;
    if (firstExit) {
      this.host.dataset.firstExit = firstExit.direction;
      this.host.dataset.firstDoorX = String(Math.round(firstExit.points[0]!.x));
      this.host.dataset.firstDoorY = String(Math.round(firstExit.points[0]!.y));
    }
    this.securityDoorModels = securityDoors;
    this.roomSecurityDoorKeys = new Set(securityDoors.flatMap(door => {
      if (door.roomDoorRoomId === undefined) return [];
      const point = `${door.position.x}:${door.position.y}`;
      return [`${door.roomDoorRoomId}:${point}`,
        ...(door.roomDoorSourceId === undefined ? [] : [`${door.roomDoorSourceId}:${point}`])];
    }));
    this.drawWorld();
  }

  setFog(visited: ReadonlySet<number>, corridors: ReadonlySet<string> = this.visitedCorridors): void {
    this.visitedCorridors = new Set(corridors);
    this.visited = new Set(visited);
    this.updateWorldVisibility();
  }

  private drawWorld(): void {
    const scene = this.scene;
    if (!scene || !this.layout) return;
    this.background?.destroy();
    this.background = null;
    this.destroyStaticObjects();
    this.updateBackground();

    const corridorPlan = buildCorridorRenderPlan(this.layout, SEGMENT_SIZE);
    for (const link of this.layout.links) {
      if (link.direct) continue;
      const visible = this.visitedCorridors.has(link.id);
      this.renderCorridor(link, corridorPlan, visible ? 1 : 0);
      this.addCorridorLights(link, corridorPlan, visible);
    }
    for (const door of this.securityDoorModels) this.renderSecurityDoor(door);

    for (const room of this.layout.nodes) {
      const visible = this.visited.has(room.id);
      this.renderRoom(room, visible ? 1 : HIDDEN_WORLD_ALPHA);
      this.addRoomLight(room, visible);
    }
    this.addArenaDoorLights();
    this.updateDoors(false);
    this.refreshLocalLightVisibility(true);
    this.wallFootprints = SHOW_DEBUG_GEOMETRY ? buildWallFootprints(this.layout, this.securityDoorModels) : [];
    this.renderDebugWalls();
  }

  private updateWorldVisibility(): void {
    const layout = this.layout;
    if (!layout) return;
    for (const room of layout.nodes) {
      const alpha = this.visited.has(room.id) ? 1 : HIDDEN_WORLD_ALPHA;
      for (const object of this.roomStatics.get(room.id) ?? []) object.setAlpha(alpha);
    }
    for (const link of layout.links) {
      const alpha = this.visitedCorridors.has(link.id) ? 1 : 0;
      for (const object of this.corridorStatics.get(link.id) ?? []) object.setAlpha(alpha);
    }
    this.updateDoors(true);
    this.refreshLocalLightVisibility(true);
    this.updateStaticWorldVisibility();
  }

  private updateStaticWorldVisibility(): void {
    const camera = this.scene?.cameras.main;
    const layout = this.layout;
    if (!camera || !layout) return;

    this.updateBackground();
    const view = camera.worldView;
    const padding = 128;
    const bounds: WorldBounds = {
      left: view.x - padding,
      right: view.x + view.width + padding,
      top: view.y - padding,
      bottom: view.y + view.height + padding,
    };
    const intersects = (candidate: WorldBounds): boolean =>
      candidate.right >= bounds.left &&
      candidate.left <= bounds.right &&
      candidate.bottom >= bounds.top &&
      candidate.top <= bounds.bottom;

    for (const room of layout.nodes) {
      for (const object of this.roomStatics.get(room.id) ?? []) this.setStaticVisible(object, intersects({
        left: room.x - room.width / 2,
        right: room.x + room.width / 2,
        top: room.y - room.height / 2,
        bottom: room.y + room.height / 2,
      }));
    }
    for (const link of layout.links) {
      for (const object of this.corridorStatics.get(link.id) ?? []) {
        this.setStaticVisible(object, intersects(this.corridorBounds.get(link.id) ?? {
          left: Infinity,
          right: -Infinity,
          top: Infinity,
          bottom: -Infinity,
        }));
      }
    }
  }

  private updateBackground(): void {
    const scene = this.scene;
    if (!scene) return;
    const view = scene.cameras.main.worldView;
    const pad = 192;
    // TileSprite allocates a canvas of its full display size. Bound that canvas
    // to the camera rather than the whole level, which can span tens of thousands of pixels.
    const width = Math.ceil(view.width + pad * 2);
    const height = Math.ceil(view.height + pad * 2);
    if (!this.background || this.background.width < width || this.background.height < height) {
      this.background?.destroy();
      this.background = this.illuminate(scene.add.tileSprite(
        0, 0, width, height, textureKey(this.backgroundAsset),
      ).setOrigin(0).setDepth(-10));
    }
    const left = Math.floor(view.x - pad);
    const top = Math.floor(view.y - pad);
    this.background.setPosition(left, top).setTilePosition(left, top);
  }

  private setStaticVisible(object: StaticObject | undefined, visible: boolean): void {
    if (!object || this.staticVisibility.get(object) === visible) return;
    object.setVisible(visible);
    this.staticVisibility.set(object, visible);
  }

  private renderRoom(room: GraphNode, alpha: number): void {
    const scene = this.scene;
    if (!scene) return;
    const left = room.x - room.width / 2;
    const top = room.y - room.height / 2;
    const floorContainer = this.rememberStatic(scene.add.container(0, 0).setDepth(ROOM_FLOOR_DEPTH).setAlpha(alpha));
    const floor = scene.add.tileSprite(left, top, room.width, room.height, textureKey(this.roomFloorAsset(room)))
      .setOrigin(0)
      .setTileScale(FLOOR_TILE_SCALE);
    this.illuminate(floor);
    floorContainer.add(floor);
    const damagedFloorTiles = this.addRoomFloorDetails(floorContainer, room);
    if (room.sectionOf === undefined) this.addRoomFloorMarking(floorContainer, room);
    floorContainer.add(damagedFloorTiles);
    const statics: StaticObject[] = [floorContainer];
    const doors = this.roomDoors(room);
    for (const module of buildRoomWalls(room, doors, SEGMENT_SIZE)) {
      statics.push(this.rememberStatic(this.createEnvironmentModule(module).setAlpha(alpha)));
    }
    for (const door of doors.filter(door => !door.sharedTarget && !door.open &&
      !this.roomSecurityDoorKeys.has(`${room.id}:${door.position.x}:${door.position.y}`))) {
      const halves = this.createDoorHalves(door);
      this.doors.push({ door, roomId: room.id, halves, open: false, passable: false, locked: false });
      for (const half of halves) {
        statics.push(this.rememberStatic(half.setAlpha(alpha)));
      }
    }
    this.roomStatics.set(room.id, statics);
  }

  private renderCorridor(
    link: DungeonLayout["links"][number],
    plan: CorridorRenderPlan,
    alpha: number,
  ): void {
    const scene = this.scene;
    if (!scene) return;
    const floorContainer = this.rememberStatic(scene.add.container(0, 0).setDepth(CORRIDOR_FLOOR_DEPTH).setAlpha(alpha));
    const junctionContainer = this.rememberStatic(scene.add.container(0, 0).setDepth(CORRIDOR_FLOOR_DEPTH + 0.1).setAlpha(alpha));
    const detailContainer = this.rememberStatic(scene.add.container(0, 0).setDepth(CORRIDOR_FLOOR_DEPTH + 0.2).setAlpha(alpha));
    const markingContainer = this.rememberStatic(scene.add.container(0, 0).setDepth(CORRIDOR_MARKING_DEPTH).setAlpha(alpha));
    const statics: StaticObject[] = [floorContainer, junctionContainer, detailContainer, markingContainer];
    this.corridorBounds.set(link.id, link.points.reduce<WorldBounds>((bounds, point) => ({
      left: Math.min(bounds.left, point.x - link.width / 2),
      right: Math.max(bounds.right, point.x + link.width / 2),
      top: Math.min(bounds.top, point.y - link.width / 2),
      bottom: Math.max(bounds.bottom, point.y + link.width / 2),
    }), {
      left: Infinity,
      right: -Infinity,
      top: Infinity,
      bottom: -Infinity,
    }));
    for (const segment of plan.segments.filter(candidate => candidate.ownerLinkId === link.id)) {
      const floor = this.createCorridorFloor(segment);
      this.illuminate(floor);
      floorContainer.add(floor);
    }
    for (const floorPlan of plan.junctionFloors.filter(candidate => candidate.ownerLinkId === link.id)) {
      const floor = this.createCorridorJunctionFloor(floorPlan.x, floorPlan.y, floorPlan.seed);
      this.illuminate(floor);
      junctionContainer.add(floor);
    }
    for (const detail of plan.floorDetails.filter(candidate => candidate.ownerLinkId === link.id)) {
      detailContainer.add(this.illuminate(scene.add.image(detail.x, detail.y, textureKey(detail.asset))
        .setDisplaySize(FLOOR_TILE_SIZE, FLOOR_TILE_SIZE)));
    }
    for (const wall of plan.walls.filter(candidate => candidate.ownerLinkId === link.id)) {
      statics.push(this.rememberStatic(this.createEnvironmentModule(wall).setAlpha(alpha)));
    }
    for (const corner of plan.corners.filter(candidate => candidate.ownerLinkId === link.id)) {
      statics.push(this.rememberStatic(this.createEnvironmentModule(corner).setAlpha(alpha)));
    }
    for (const marking of plan.markings.filter(candidate => candidate.ownerLinkId === link.id)) {
      this.addCorridorSegmentMarking(
        markingContainer,
        marking.start,
        marking.end,
        marking.position,
        marking.label,
        marking.lateralOffset,
      );
    }
    this.corridorStatics.set(link.id, statics);
  }

  private roomFloorAsset(room: GraphNode): string {
    const owner = room.sectionOf === undefined ? room : this.layout?.nodes.find(node => node.id === room.sectionOf) ?? room;
    if (owner.isRoot) return ASSETS.floorPlain;
    if (owner.isBossArena) return ASSETS.floorHex;
    return BASE_FLOOR_ASSETS[owner.lootSeed % BASE_FLOOR_ASSETS.length] ?? ASSETS.floorPlain;
  }

  private addRoomFloorDetails(
    container: Phaser.GameObjects.Container,
    room: GraphNode,
  ): Phaser.GameObjects.Image[] {
    const scene = this.scene!;
    const damagedFloorTiles: Phaser.GameObjects.Image[] = [];
    const columns = Math.max(1, Math.floor(room.width / FLOOR_TILE_SIZE));
    const rows = Math.max(1, Math.floor(room.height / FLOOR_TILE_SIZE));
    const count = Math.min(5, 2 + room.lootSeed % 4);
    const occupied = new Set<string>();
    let seed = room.lootSeed >>> 0;
    for (let index = 0; index < count; index += 1) {
      seed = (seed * 1_664_525 + 1_013_904_223) >>> 0;
      const column = seed % columns;
      seed = (seed * 1_664_525 + 1_013_904_223) >>> 0;
      const row = seed % rows;
      const key = `${column}:${row}`;
      if (occupied.has(key)) continue;
      occupied.add(key);
      const damaged = seed % 100 < FLOOR_DAMAGE_CHANCE_PERCENT;
      const asset = damaged
        ? DAMAGED_FLOOR_ASSETS[(seed >>> 8) % DAMAGED_FLOOR_ASSETS.length] ?? ASSETS.floorCracks
        : BASE_FLOOR_ASSETS[(room.lootSeed + index * 5) % BASE_FLOOR_ASSETS.length] ?? ASSETS.floorPlain;
      const detail = scene.add.image(
        room.x - room.width / 2 + column * FLOOR_TILE_SIZE + FLOOR_TILE_SIZE / 2,
        room.y - room.height / 2 + row * FLOOR_TILE_SIZE + FLOOR_TILE_SIZE / 2,
        textureKey(asset),
      ).setDisplaySize(FLOOR_TILE_SIZE, FLOOR_TILE_SIZE);
      this.illuminate(detail);
      if (damaged) damagedFloorTiles.push(detail);
      else container.add(detail);
    }
    return damagedFloorTiles;
  }

  private addRoomFloorMarking(container: Phaser.GameObjects.Container, room: GraphNode): void {
    const rotated = (room.lootSeed >>> 1) % 4 === 0;
    const label = this.createFloorMarking(
      0,
      0,
      room.floorLabel,
      34,
      rotated ? Math.PI / 2 : 0,
    );
    const maxWidth = (rotated ? room.height : room.width) - 128;
    if (label.displayWidth > maxWidth) label.setScale(maxWidth / label.displayWidth);
    const boundsWidth = rotated ? label.displayHeight : label.displayWidth;
    const boundsHeight = rotated ? label.displayWidth : label.displayHeight;
    const inset = 24;
    const topLeft = (room.lootSeed & 1) === 0;
    const direction = topLeft ? -1 : 1;
    const targetX = room.x + direction * room.width * 0.2;
    const targetY = room.y + direction * room.height * 0.2;
    const minX = room.x - room.width / 2 + inset + boundsWidth / 2;
    const maxX = room.x + room.width / 2 - inset - boundsWidth / 2;
    const minY = room.y - room.height / 2 + inset + boundsHeight / 2;
    const maxY = room.y + room.height / 2 - inset - boundsHeight / 2;
    label.setPosition(
      Math.max(minX, Math.min(maxX, targetX)),
      Math.max(minY, Math.min(maxY, targetY)),
    );
    container.add(label);
  }

  private addCorridorSegmentMarking(
    container: Phaser.GameObjects.Container,
    start: Point,
    end: Point,
    position: Point,
    label: string,
    lateralOffset: number,
  ): void {
    const vertical = start.x === end.x;
    const pointsTowardStart = end.x < start.x || end.y > start.y;
    const text = label
      ? pointsTowardStart ? `< ${label}` : `${label} >`
      : pointsTowardStart ? "<" : ">";
    const marking = this.createFloorMarking(
      position.x + (vertical ? lateralOffset : 0),
      position.y + (vertical ? 0 : lateralOffset),
      text,
      25,
      vertical ? -Math.PI / 2 : 0,
    );
    if (marking.displayWidth > SEGMENT_SIZE) marking.setScale(SEGMENT_SIZE / marking.displayWidth);
    container.add(marking);
  }

  private createFloorMarking(
    x: number,
    y: number,
    text: string,
    fontSize: number,
    rotation = 0,
  ): Phaser.GameObjects.Image {
    const measureCanvas = document.createElement("canvas");
    const measureContext = measureCanvas.getContext("2d");
    if (!measureContext) throw new Error("Unable to create floor-marking texture.");
    const font = `900 ${fontSize}px "${this.signageFont}", monospace`;
    measureContext.font = font;
    // Measure with the same alignment used for drawing, so the ink bounding
    // box is relative to the exact point the text will be drawn at.
    measureContext.textAlign = "center";
    measureContext.textBaseline = "middle";
    const metrics = measureContext.measureText(text);
    const padding = 24;
    const inkWidth = Math.max(metrics.width, metrics.actualBoundingBoxLeft + metrics.actualBoundingBoxRight);
    const inkHeight = metrics.actualBoundingBoxAscent + metrics.actualBoundingBoxDescent;
    const width = Math.ceil(inkWidth + padding * 2);
    const height = Math.ceil(Math.max(fontSize * 1.45, inkHeight) + padding * 2);
    const key = `floor-marking:${this.floorMarkingTextureSerial++}`;
    const texture = this.scene!.textures.createCanvas(key, width, height);
    if (!texture) throw new Error("Unable to allocate floor-marking texture.");
    const context = texture.context;
    context.clearRect(0, 0, width, height);
    context.font = font;
    context.fillStyle = "rgba(236, 232, 219, 0.46)";
    context.textAlign = "center";
    context.textBaseline = "middle";
    // Glyph bearings are asymmetric, so the ink is not centered on the draw
    // origin; compensate so the visible text is centered in the texture.
    context.fillText(
      text,
      width / 2 + (metrics.actualBoundingBoxLeft - metrics.actualBoundingBoxRight) / 2,
      height / 2 + (metrics.actualBoundingBoxAscent - metrics.actualBoundingBoxDescent) / 2,
    );
    texture.refresh();
    this.floorMarkingTextures.add(key);
    return this.illuminate(this.scene!.add.image(x, y, key))
      .setOrigin(0.5)
      .setRotation(rotation);
  }

  private createCorridorFloor(segment: CorridorSegmentPlan): Phaser.GameObjects.TileSprite {
    const floorAsset = BASE_FLOOR_ASSETS[Math.abs(segment.seed) % BASE_FLOOR_ASSETS.length] ?? ASSETS.floorTread;
    if (segment.start.y === segment.end.y) {
      return this.createAlignedFloor(
        Math.min(segment.start.x, segment.end.x),
        segment.start.y - segment.width / 2,
        Math.abs(segment.end.x - segment.start.x),
        segment.width,
        floorAsset,
      );
    }
    return this.createAlignedFloor(
      segment.start.x - segment.width / 2,
      Math.min(segment.start.y, segment.end.y),
      segment.width,
      Math.abs(segment.end.y - segment.start.y),
      floorAsset,
    );
  }

  private createCorridorJunctionFloor(x: number, y: number, seed: number): Phaser.GameObjects.TileSprite {
    const floorAsset = BASE_FLOOR_ASSETS[Math.abs(seed) % BASE_FLOOR_ASSETS.length] ?? ASSETS.floorTread;
    return this.createAlignedFloor(
      x - SEGMENT_SIZE / 2,
      y - SEGMENT_SIZE / 2,
      SEGMENT_SIZE,
      SEGMENT_SIZE,
      floorAsset,
    );
  }

  private createAlignedFloor(
    left: number,
    top: number,
    width: number,
    height: number,
    asset: string,
  ): Phaser.GameObjects.TileSprite {
    return this.scene!.add.tileSprite(left, top, width, height, textureKey(asset))
      .setOrigin(0)
      .setTileScale(FLOOR_TILE_SCALE)
      .setTilePosition(left / FLOOR_TILE_SCALE, top / FLOOR_TILE_SCALE);
  }

  private createEnvironmentModule(module: WallModulePlan): Phaser.GameObjects.Image {
    const style = wallModuleStyle(module, SEGMENT_SIZE);
    return this.illuminate(
      this.scene!.add.image(
        module.x + style.offsetX,
        module.y + style.offsetY,
        textureKey(style.asset),
      )
        .setDisplaySize(style.width, style.height)
        .setDepth(wallDepth(module)),
    );
  }

  private roomDoors(room: GraphNode): (DoorModulePlan & { sharedTarget?: boolean })[] {
    return this.layout ? roomDoorsForLayout(this.layout, room) : [];
  }

  private createDoorHalves(door: DoorModulePlan): Phaser.GameObjects.Image[] {
    const scene = this.scene!;
    return doorModuleStyles(door.side, SEGMENT_SIZE).map(style => this.illuminate(scene.add.image(
      door.position.x + style.offsetX,
      door.position.y + style.offsetY,
      textureKey(style.asset),
    ).setDisplaySize(style.width, style.height)
      .setDepth(yDepth(door.position.y + style.orderingOffsetY))));
  }

  private renderSecurityDoor(door: SecurityDoor): void {
    const halves = this.createDoorHalves(door);
    const light = this.addDoorLight(door.position, door.side, SECURITY_DOOR_CLEAR_COLOR);
    const entry: DoorEntry = { door, halves, open: false, passable: false, locked: false,
      security: { model: door, light, threatened: false } };
    this.doors.push(entry);
    this.securityDoors.set(door.id, entry);
    const statics = halves.map(half => this.rememberStatic(half));
    this.corridorStatics.get(door.linkId)?.push(...statics);
  }

  private securityDoorKnown(door: SecurityDoor): boolean {
    return this.visitedCorridors.has(door.linkId) || (door.roomDoorRoomId !== undefined &&
      (this.visited.has(door.roomDoorRoomId) || this.visited.has(door.roomDoorSourceId ?? -1)));
  }

  private updateSecurityLight(security: NonNullable<DoorEntry["security"]>, revealed: boolean): void {
    if (!security.light) return;
    const profile = security.light;
    const enabled = revealed && security.model.hp > 0;
    if (profile.enabled === enabled) return;
    profile.enabled = enabled;
    profile.light.setVisible(enabled && this.lightOnScreen(profile));
  }

  updateSecurityDoorDamage(id: string): void {
    const security = this.securityDoors.get(id)?.security;
    if (!security) return;
    this.syncSecurityDoorHealthBar(security, this.securityDoorKnown(security.model));
    if (security.model.destroyed) this.updateSecurityDoor(id, false, false);
  }

  private syncSecurityDoorHealthBar(security: NonNullable<DoorEntry["security"]>, revealed: boolean): void {
    const door = security.model;
    if (!revealed || door.destroyed || door.hp >= door.maxHp) {
      security.healthBar?.destroy(true);
      security.healthBar = undefined;
      return;
    }
    if (security.healthBar) {
      const fill = security.healthBar.getByName<Phaser.GameObjects.Rectangle>("hp");
      fill.setSize(sceneryHealthWidth(door), fill.height);
      return;
    }
    // The door textures have transparent padding above the visible frame.
    const frameTop = -(door.side === "E" ? 1.4 : 0.56) * SEGMENT_SIZE;
    security.healthBar = this.createSceneryHealthBar(door, { x: door.x, y: door.y }, frameTop - 8)
      .setName(`security-door-health:${door.id}`);
  }

  updateSecurityDoor(id: string, threatened: boolean, occupied: boolean): void {
    const entry = this.securityDoors.get(id);
    if (!entry?.security || !this.scene) return;
    const security = entry.security;
    const known = this.securityDoorKnown(security.model);
    const nearby = known && security.model.hp > 0 && threatened;
    if (security.threatened !== nearby) {
      security.threatened = nearby;
      security.light?.light.setColor(nearby ? SECURITY_DOOR_THREAT_COLOR : SECURITY_DOOR_CLEAR_COLOR);
    }
    if (security.model.hp <= 0) {
      this.updateSecurityLight(security, known);
      entry.locked = false;
      this.transitionDoor(entry, true, known);
      return;
    }
    const locked = security.threatened && (entry.locked || !occupied);
    if (entry.locked !== locked) {
      entry.locked = locked;
      if (locked && entry.open) this.playOneShot("sfx-door-close", ONE_SHOT_SFX_VOLUME, entry.door.position);
    }
    this.transitionDoor(entry, known && !locked && securityDoorCanOpen(security.model, this.visited), true);
  }

  private updateDoors(animate: boolean): void {
    if (!this.layout || !this.scene) return;
    for (const entry of this.doors) {
      if (entry.security) {
        const known = this.securityDoorKnown(entry.security.model);
        for (const half of entry.halves) half.setAlpha(known ? 1 : 0);
        this.updateSecurityLight(entry.security, known);
        this.syncSecurityDoorHealthBar(entry.security, known);
        const destroyed = entry.security.model.hp <= 0;
        this.transitionDoor(entry, destroyed || (known && !entry.locked &&
          securityDoorCanOpen(entry.security.model, this.visited)), animate && known);
        continue;
      }
      const link = this.layout.links.find(link => {
        const endpoint = link.source.id === entry.roomId ? link.points[0] :
          link.target.id === entry.roomId ? link.points[link.points.length - 1] : undefined;
        return endpoint?.x === entry.door.position.x && endpoint?.y === entry.door.position.y;
      });
      if (!link) continue;
      const corridorKnown = this.visitedCorridors.has(link.id);
      const roomKnown = entry.roomId !== undefined && this.visited.has(entry.roomId);
      const shouldOpen = link.direct
        ? this.visited.has(link.source.id) && this.visited.has(link.target.id)
        : roomKnown && corridorKnown;
      const visible = roomKnown || (link.direct
        ? this.visited.has(link.source.id) || this.visited.has(link.target.id)
        : corridorKnown);
      for (const half of entry.halves) half.setAlpha(visible ? 1 : HIDDEN_WORLD_ALPHA);
      this.transitionDoor(entry, shouldOpen && !entry.locked, animate);
    }
    this.notifyDoorCollisions();
  }

  private transitionDoor(entry: DoorEntry, open: boolean, animate: boolean): void {
    // Visibility updates must not restart an active transition.
    if (entry.open === open && (animate || entry.passable === open || !open) && entry.timers !== undefined) return;
    const wasOpen = entry.open;
    for (const timer of entry.timers ?? []) timer.remove(false);
    entry.timers = [];
    entry.open = open;
    const passable = (value: boolean): void => {
      if (entry.passable === value) return;
      entry.passable = value;
      this.notifyDoorCollisions();
    };
    const styles = doorModuleStyles(entry.door.side, SEGMENT_SIZE);
    const frame = (suffix: string): void => {
      entry.halves.forEach((half, index) => half.setTexture(textureKey(
        styles[index]!.asset.replace("_open.png", `_${suffix}.png`),
      )));
      if (suffix === "open") passable(true);
    };
    if (!open) passable(false);
    if (!animate || (!open && !wasOpen)) {
      frame(open ? "open" : "closed");
      return;
    }
    if (open) this.playOneShot("sfx-door-open", ONE_SHOT_SFX_VOLUME, entry.door.position);
    const frames = open ? ["interim_2", "interim_1", "open"] : ["interim_1", "interim_2", "closed"];
    frames.forEach((suffix, index) => {
      entry.timers!.push(this.scene!.time.delayedCall((index + 1) * 100, () => frame(suffix)));
    });
  }

  private notifyDoorCollisions(): void {
    this.onDoorCollisionChanged?.(this.doors.filter(entry => !entry.passable)
      .map(entry => entry.security ? { ...securityDoorLeafFootprint(entry.door), securityDoorId: entry.security.model.id } :
        closedDoorFootprint(entry.door)));
  }

  /**
   * Shut or reopen one boss arena's doors. Locking makes the doorway
   * solid immediately (movement, bullets and monster routing all respect the
   * closed-door footprints) while the closing animation plays; the ordinary
   * discovery rules cannot reopen a locked door. Unlocking falls back to the
   * standard open logic, which animates the doors back open.
   */
  setArenaDoorsLocked(roomId: number, locked: boolean): void {
    if (!this.layout || !this.scene) return;
    if (locked) this.setBossArenaLight(roomId, true);
    if (locked) this.lockedArenaRoomIds.add(roomId);
    else this.lockedArenaRoomIds.delete(roomId);
    const lockedPositions = arenaEntrances(this.layout)
      .filter(entrance => this.lockedArenaRoomIds.has(entrance.arena.id))
      .map(entrance => entrance.position);
    const shouldLock = (entry: (typeof this.doors)[number]): boolean => lockedPositions.some(point =>
      point.x === entry.door.position.x && point.y === entry.door.position.y);
    const toToggle = this.doors.filter(entry => !entry.security && entry.locked !== shouldLock(entry));
    if (!toToggle.length) return;
    const closing = toToggle.filter(entry => !entry.locked)
      .sort((a, b) => this.soundAttenuation(b.door.position) - this.soundAttenuation(a.door.position))[0];
    if (closing) this.playOneShot("sfx-door-close", ONE_SHOT_SFX_VOLUME, closing.door.position);
    for (const entry of toToggle) {
      entry.locked = shouldLock(entry);
      if (entry.locked) this.transitionDoor(entry, false, true);
    }
    this.setHostData("arenaDoorsLocked", String(this.doors.filter(entry => !entry.security && entry.locked).length));
    if (toToggle.some(entry => !entry.locked)) this.updateDoors(true);
  }

  setBossArenaLight(roomId: number, started: boolean): void {
    if (this.startedArenaRoomIds.has(roomId) === started) return;
    if (started) this.startedArenaRoomIds.add(roomId);
    else this.startedArenaRoomIds.delete(roomId);
    const profile = this.roomLights.get(roomId);
    if (!profile || !this.bossArenaRoomIds.has(roomId)) return;
    const color = started ? BOSS_ARENA_FIGHT_COLOR : BOSS_ARENA_CLEAR_COLOR;
    profile.light.setColor(color);
    this.setHostData("bossRoomLightColor", color.toString(16).padStart(6, "0"));
  }

  private rememberStatic<T extends Phaser.GameObjects.GameObject>(object: T): T {
    this.staticObjects.push(object);
    return object;
  }

  private destroyStaticObjects(): void {
    for (const entry of this.doors) for (const timer of entry.timers ?? []) timer.remove(false);
    this.doors = [];
    for (const entry of this.securityDoors.values()) {
      if (entry.security?.light) this.scene?.lights.removeLight(entry.security.light.light);
      entry.security?.healthBar?.destroy(true);
    }
    this.securityDoors.clear();
    for (const object of this.staticObjects) object.destroy();
    this.staticObjects.length = 0;
    for (const key of this.floorMarkingTextures) this.scene?.textures.remove(key);
    this.floorMarkingTextures.clear();
    for (const profile of this.roomLights.values()) this.scene?.lights.removeLight(profile.light);
    this.roomLights.clear();
    for (const profiles of this.corridorLights.values()) {
      for (const profile of profiles) this.scene?.lights.removeLight(profile.light);
    }
    this.corridorLights.clear();
    for (const profile of this.arenaDoorLights.values()) this.scene?.lights.removeLight(profile.light);
    this.arenaDoorLights.clear();
    this.arenaDoorApproach.clear();
    this.lightProfiles.length = 0;
    this.corridorBounds.clear();
    this.staticVisibility.clear();
    this.roomStatics.clear();
    this.corridorStatics.clear();
  }

  private addRoomLight(room: GraphNode, visible: boolean): void {
    if (!this.lightingEnabled || !this.scene) return;
    const seed = room.lootSeed + room.id * 101;
    const bossArena = room.isBossArena === true;
    const dimRoom = !roomIsBright(room);
    const dimRoomColors = [0x7ec8ff, 0x8edaff, 0xa6c8ff] as const;
    const roomRadius = Math.hypot(room.width, room.height) / 2;
    const dimCoverage = 0.1 + seededUnit(seed + 43) * 0.2;
    const brightCoverage = room.isRoot ? 0.9 : 0.6 + seededUnit(seed + 89) * 0.3;
    const baseIntensity = bossArena
      ? 1.35
      : dimRoom
        ? 0.3 + seededUnit(seed + 29) * 0.15
        : 0.82 + seededUnit(seed + 29) * 0.16;
    const radius = bossArena
      ? roomRadius * 0.9
      : dimRoom
        ? roomRadius * dimCoverage
        : roomRadius * brightCoverage;
    const color = bossArena
      ? this.startedArenaRoomIds.has(room.id) ? BOSS_ARENA_FIGHT_COLOR : BOSS_ARENA_CLEAR_COLOR
      : dimRoom
        ? dimRoomColors[Math.abs(seed) % dimRoomColors.length]!
        : 0xf4fbff;
    const flickerAmount = !bossArena && Math.abs(room.id) % 4 === 2
      ? 0.16 + seededUnit(seed + 71) * 0.12
      : 0;
    const light = this.scene.lights.addLight(room.x, room.y, radius, color, baseIntensity) as AreaLight;
    light.areaSoftness = 1;
    light.setVisible(visible);
    const profile = {
      light,
      baseIntensity,
      flickerAmount,
      flickerSeed: seed,
      enabled: visible,
      fullyLit: !dimRoom,
    };
    this.roomLights.set(room.id, profile);
    this.lightProfiles.push(profile);
  }

  private addArenaDoorLights(): void {
    if (!this.layout || !this.lightingEnabled) return;
    for (const { link, approach, door } of directArenaDoorLinks(this.layout)) {
      const profile = this.addDoorLight(door, link.direction, ARENA_DOOR_LIGHT_COLOR);
      if (!profile) continue;
      this.arenaDoorLights.set(link.id, profile);
      this.arenaDoorApproach.set(link.id, approach.id);
    }
  }

  private addDoorLight(door: Point, side: DoorModulePlan["side"], color: number): WorldLight | undefined {
    if (!this.scene || !this.lightingEnabled) return;
    const vertical = side === "E" || side === "W";
    const light = this.scene.lights.addLight(
      door.x,
      door.y + (vertical ? WORLD_GEOMETRY.verticalDoorPassableOffsetY : 0),
      DOOR_LIGHT_RADIUS,
      color,
      DOOR_LIGHT_INTENSITY,
    ) as AreaLight;
    light.areaSoftness = 1;
    light.setVisible(false);
    const profile: WorldLight = { light, baseIntensity: DOOR_LIGHT_INTENSITY, flickerAmount: 0, flickerSeed: 0, enabled: false };
    this.lightProfiles.push(profile);
    return profile;
  }

  private addCorridorLights(
    link: DungeonLayout["links"][number],
    plan: CorridorRenderPlan,
    visible: boolean,
  ): void {
    if (!this.lightingEnabled || !this.scene) return;
    const profiles: WorldLight[] = [];
    const brightCorridor = roomIsBright(link.target);
    const bossCorridor = link.target.isBossArena === true;
    const baseIntensity = bossCorridor ? 0.78 : brightCorridor ? 0.76 : 0.24;
    const radius = Math.max(link.width * 1.15, CORRIDOR_LIGHT_SPACING * 0.8);
    const color = bossCorridor ? 0xd94b52 : brightCorridor ? 0xeaf8ff : 0x5f8ca8;
    const areaSoftness = brightCorridor ? 0.8 : 0.45;
    for (const segment of plan.segments.filter(candidate => candidate.ownerLinkId === link.id)) {
      const start = segment.start;
      const end = segment.end;
      const length = Math.hypot(end.x - start.x, end.y - start.y);
      const count = Math.max(1, Math.ceil(length / CORRIDOR_LIGHT_SPACING));
      for (let index = 0; index < count; index += 1) {
        const progress = (index + 0.5) / count;
        const light = this.scene.lights.addLight(
          start.x + (end.x - start.x) * progress,
          start.y + (end.y - start.y) * progress,
          radius,
          color,
          baseIntensity,
        ) as AreaLight;
        light.areaSoftness = areaSoftness;
        light.setVisible(visible);
        const profile = {
          light,
          baseIntensity,
          flickerAmount: 0,
          flickerSeed: segment.seed,
          enabled: visible,
        };
        profiles.push(profile);
        this.lightProfiles.push(profile);
      }
    }
    this.corridorLights.set(link.id, profiles);
  }

  private updateWorldLightDataset(): void {
    const layout = this.layout;
    if (!layout) return;
    const visibleRooms = layout.nodes.filter(room => this.roomLights.get(room.id)?.enabled);
    const visibleCorridors = layout.links.filter(link =>
      this.corridorLights.get(link.id)?.some(profile => profile.enabled)
    );
    this.setHostData("roomLights", String(visibleRooms.length));
    this.setHostData("bossRoomLights", String(visibleRooms.filter(room => room.isBossArena).length));
    this.setHostData("corridorLights", String(visibleCorridors.reduce(
      (count, link) => count + (this.corridorLights.get(link.id)?.length ?? 0),
      0,
    )));
    this.setHostData("flickeringLights", String([
      ...this.roomLights.values(),
      ...[...this.corridorLights.values()].flat(),
    ].filter(profile => profile.enabled && profile.flickerAmount > 0).length));
    this.setHostData("roomLightIntensities", [...this.roomLights.values()]
      .map(profile => profile.baseIntensity.toFixed(2))
      .join(","));
    this.setHostData("roomLightRadii", [...this.roomLights.values()]
      .map(profile => Math.round(profile.light.radius))
      .join(","));
    this.setHostData("fullRoomLights", String([...this.roomLights.values()]
      .filter(profile => profile.fullyLit).length));
    const root = layout.nodes.find(room => room.isRoot);
    const boss = layout.nodes.find(room => room.isBossArena);
    if (root) this.setHostData("rootRoomLightIntensity", this.roomLights.get(root.id)!.baseIntensity.toFixed(2));
    if (boss) this.setHostData("bossRoomLightIntensity", this.roomLights.get(boss.id)!.baseIntensity.toFixed(2));
    this.setHostData("bossRoomLightColor", this.startedArenaRoomIds.size ? "ff3d42" : "ffffff");
  }

  private refreshLocalLightVisibility(force = false): void {
    const layout = this.layout;
    if (!layout || !this.lightingEnabled) return;
    const cullKey = [
      Math.floor(this.currentPlayer.x / CORRIDOR_LIGHT_CULL_CELL),
      Math.floor(this.currentPlayer.y / CORRIDOR_LIGHT_CULL_CELL),
      this.visited.size,
    ].join(":");
    if (!force && this.currentLightCullKey === cullKey) return;
    this.currentLightCullKey = cullKey;
    for (const [roomId, profile] of this.roomLights) {
      // Large rooms can remain in view several graph hops away from the
      // player. Discovery controls eligibility; light reach controls culling.
      profile.enabled = this.visited.has(roomId);
      profile.light.setVisible(profile.enabled && this.lightOnScreen(profile));
    }
    for (const link of layout.links) {
      const revealed = this.visitedCorridors.has(link.id);
      for (const profile of this.corridorLights.get(link.id) ?? []) {
        profile.enabled = revealed;
        profile.light.setVisible(revealed && this.lightOnScreen(profile));
      }
    }
    for (const [linkId, profile] of this.arenaDoorLights) {
      const approachId = this.arenaDoorApproach.get(linkId);
      profile.enabled = approachId !== undefined && this.visited.has(approachId);
      profile.light.setVisible(profile.enabled && this.lightOnScreen(profile));
    }
    for (const light of this.lootAuras.values()) light.setVisible(true);
    for (const light of this.portalAuras.values()) light.setVisible(true);
    for (const light of this.vendingAuras.values()) light.setVisible(true);
    const activeMonsterIds = new Set(this.currentMonsters.filter(item => item.active).map(item => item.id));
    for (const [id, light] of this.monsterAuras) {
      light.setVisible(activeMonsterIds.has(id) && (this.monsters.get(id)?.visible ?? false));
    }
    this.setHostData("pickupAuras", String([
      ...this.lootAuras.values(),
      ...this.portalAuras.values(),
    ].filter(light => light.visible).length));
    this.setHostData("vendingAuras", String([...this.vendingAuras.values()].filter(light => light.visible).length));
    this.setHostData("enemyAuras", String([...this.monsterAuras.values()].filter(light => light.visible).length));
    this.updateWorldLightDataset();
    this.syncBulletLights(this.currentBullets);
  }

  private cullLightsToView(): void {
    for (const profile of this.lightProfiles) {
      const visible = profile.enabled && this.lightOnScreen(profile);
      if (visible !== profile.light.visible) profile.light.setVisible(visible);
    }
    this.setHostData("localLightRooms", [...this.roomLights]
      .filter(([, profile]) => profile.light.visible).map(([roomId]) => roomId).join(","));
    this.setHostData("arenaDoorLights", String([...this.arenaDoorLights.values()]
      .filter(profile => profile.light.visible).length));
  }

  private lightOnScreen(profile: WorldLight): boolean {
    const view = this.scene?.cameras.main.worldView;
    if (!view) return true;
    const light = profile.light;
    const pad = light.radius + 96;
    return (
      light.x + pad >= view.x &&
      light.x - pad <= view.right &&
      light.y + pad >= view.y &&
      light.y - pad <= view.bottom
    );
  }

  updateLighting(time: number): void {
    this.updateStaticWorldVisibility();
    this.cullLightsToView();
    if (time - this.lastFlickerUpdate < FLICKER_STEP_MS) return;
    this.lastFlickerUpdate = time;
    for (const profile of this.lightProfiles) {
      if (!profile.light.visible || profile.flickerAmount === 0) continue;
      const shiftedTime = time + seededUnit(profile.flickerSeed + 17) * FLICKER_BURST_INTERVAL_MS;
      const burst = Math.floor(shiftedTime / FLICKER_BURST_INTERVAL_MS);
      const burstElapsed = shiftedTime % FLICKER_BURST_INTERVAL_MS;
      const burstDuration = 120 + seededUnit(profile.flickerSeed + burst * 977 + 31) * 160;
      const burstActive = seededUnit(profile.flickerSeed + burst * 977) < 0.3 && burstElapsed < burstDuration;
      if (burstActive && !profile.burstActive && time - this.lastFlickerSoundAt >= FLICKER_SOUND_MIN_INTERVAL_MS) {
        this.lastFlickerSoundAt = time;
        this.playOneShot("sfx-lights-flicker", FLICKER_SFX_VOLUME, profile.light);
      }
      profile.burstActive = burstActive;
      const step = Math.floor(shiftedTime / FLICKER_STEP_MS);
      const illuminated = !burstActive || seededUnit(profile.flickerSeed + step * 31) > 0.42;
      profile.light.setIntensity(illuminated ? profile.baseIntensity : 0);
    }
  }

  private illuminate<T extends Phaser.GameObjects.Image | Phaser.GameObjects.Sprite | Phaser.GameObjects.TileSprite>(object: T): T {
    if (this.lightingEnabled) object.setPipeline(ELLIPTICAL_LIGHT_PIPELINE);
    return object;
  }

  private applyClip(
    sprite: Phaser.GameObjects.Image | Phaser.GameObjects.Sprite,
    clip: SpriteClip,
    baseSize: number,
    elapsedMs = 0,
    assetOverride?: string,
    visualOffset?: Point,
  ): void {
    const rawIndex = Math.max(0, Math.floor(elapsedMs / clip.frameDurationMs));
    const asset = assetOverride ?? clip.frames[clip.loop
      ? rawIndex % clip.frames.length
      : Math.min(clip.frames.length - 1, rawIndex)]!;
    const key = textureKey(asset);
    const textureChanged = this.scene?.textures.exists(key) && sprite.texture.key !== key;
    if (textureChanged) sprite.setTexture(key);
    const height = baseSize * clip.sizeScale;
    const width = height * sprite.width / sprite.height;
    if (textureChanged || sprite.displayWidth !== width || sprite.displayHeight !== height) {
      sprite.setDisplaySize(width, height);
    }
    const origin = visualOffset ? { x: 0.5, y: 0.5 } : clip.origin;
    if (sprite.originX !== origin.x || sprite.originY !== origin.y) {
      sprite.setOrigin(origin.x, origin.y);
    }
    if (visualOffset) {
      sprite.setPosition(visualOffset.x, visualOffset.y);
      sprite.setData("visualOffset", visualOffset);
    }
  }

  private animationKey(clip: SpriteClip): string {
    const identity = `${clip.frameDurationMs}:${Boolean(clip.loop)}:${clip.frames.join("|")}`;
    let key = this.animationKeys.get(identity);
    if (key) return key;
    key = `webcrawl-clip-${this.animationKeys.size}`;
    this.scene!.anims.create({
      key,
      frames: clip.frames.map(asset => ({ key: textureKey(asset) })),
      frameRate: 1_000 / clip.frameDurationMs,
      repeat: clip.loop ? -1 : 0,
      sortFrames: false,
      skipMissedFrames: false,
    });
    this.animationKeys.set(identity, key);
    return key;
  }

  private syncAnimatedVisual(sprite: Phaser.GameObjects.Sprite): void {
    const visual = this.animatedVisuals.get(sprite);
    if (!visual) return;
    const { clip, baseSize, shadow, visualOffset, shadowPosition, onFrame } = visual;
    const asset = sprite.texture.key.replace(/^asset:/, "");
    this.applyClip(sprite, clip, baseSize, 0, asset, visualOffset);
    if (shadow) {
      this.applyClip(shadow, clip, baseSize, 0, asset, visualOffset);
      const position = shadowPosition?.();
      if (position) this.applyShadowOffset(shadow, position.x, position.y, position.size);
    }
    onFrame?.(sprite.anims.currentFrame?.index !== undefined ? sprite.anims.currentFrame.index - 1 : 0);
  }

  private playClip(
    sprite: Phaser.GameObjects.Sprite,
    clip: SpriteClip,
    baseSize: number,
    { shadow, visualOffset, shadowPosition, onFrame, elapsedMs = 0, timeScale = 1, restart = false }: {
      shadow?: Phaser.GameObjects.Image | null;
      visualOffset?: Point;
      shadowPosition?: () => { x: number; y: number; size: number };
      onFrame?: (frameIndex: number) => void;
      elapsedMs?: number;
      timeScale?: number;
      restart?: boolean;
    } = {},
  ): void {
    const key = clip.frames.length > 1 ? this.animationKey(clip) : null;
    const visual = this.animatedVisuals.get(sprite);
    if (!visual) {
      sprite.on(Phaser.Animations.Events.ANIMATION_UPDATE, () => this.syncAnimatedVisual(sprite));
    }
    this.animatedVisuals.set(sprite, { clip, baseSize, shadow, visualOffset, shadowPosition, onFrame });
    if (key && (sprite.getData("clipKey") !== key || restart)) {
      sprite.setData("clipKey", key);
      sprite.play(key);
      if (elapsedMs > 0) {
        const animation = this.scene!.anims.get(key);
        const index = Math.min(clip.frames.length - 1, Math.floor(elapsedMs / clip.frameDurationMs) % clip.frames.length);
        sprite.anims.setCurrentFrame(animation.frames[index]!);
      }
    } else if (!key && (sprite.getData("clipKey") !== null || sprite.texture.key !== textureKey(clip.frames[0]!))) {
      sprite.stop();
      sprite.setData("clipKey", null);
      sprite.setTexture(textureKey(clip.frames[0]!));
    }
    sprite.anims.timeScale = timeScale;
    this.syncAnimatedVisual(sprite);
  }

  private createShadow(asset: string): Phaser.GameObjects.Image | null {
    if (!this.shadowsEnabled) return null;
    return this.scene!.add.image(0, 0, textureKey(asset))
      .setName("shadow")
      .setTintFill(0x000000)
      .setAlpha(0.3);
  }

  private applyShadowOffset(shadow: Phaser.GameObjects.Image, x: number, y: number, size: number): void {
    const offset = shadow.getData("visualOffset") as Point | undefined;
    const dx = x - this.currentPlayer.x;
    const dy = y - this.currentPlayer.y;
    const length = Math.hypot(dx, dy);
    if (length < 1) {
      shadow.setPosition(SHADOW_OFFSET_X + (offset?.x ?? 0), SHADOW_OFFSET_Y + (offset?.y ?? 0));
      return;
    }
    const distance = Math.min(SHADOW_MAX_DISTANCE, Math.max(SHADOW_MIN_DISTANCE, size * SHADOW_DISTANCE_SCALE));
    shadow.setPosition(dx / length * distance + (offset?.x ?? 0), dy / length * distance + (offset?.y ?? 0));
  }

  private createAuraLight(
    x: number,
    y: number,
    color: number,
    radius: number,
    intensity: number,
  ): Phaser.GameObjects.Light | null {
    if (!this.aurasEnabled || !this.scene) return null;
    return this.scene.lights.addLight(x, y, radius, color, intensity);
  }

  private destroyLights(lights: Map<string, Phaser.GameObjects.Light>): void {
    for (const light of lights.values()) this.scene?.lights.removeLight(light);
    lights.clear();
  }

  private decorationClip(item: Decoration, now: number): { clip: SpriteClip; elapsed: number } {
    if (item.destroyed && item.visual.destroyed?.length) {
      const clips = item.visual.destroyed;
      return { clip: clips[(item.visualVariant ?? 0) % clips.length]!, elapsed: 0 };
    }
    const spawn = item.visual.animations?.spawn;
    if (spawn && item.spawnAnimationStartedAt !== undefined) {
      if (item.spawner) {
        // The game controls when the charge and discharge phases start;
        // Phaser advances the frames within each phase.
        const frames = spawn.frames;
        if (item.pendingSpawnAt !== undefined) {
          const total = Math.max(1, item.pendingSpawnAt - item.spawnAnimationStartedAt);
          return {
            clip: { ...spawn, frames: [frames[1]!, frames[3]!], frameDurationMs: total * 0.9 },
            elapsed: Math.max(0, now - item.spawnAnimationStartedAt),
          };
        }
        const elapsed = Math.max(0, now - item.spawnAnimationStartedAt);
        if (elapsed < SPAWNER_DISCHARGE_FRAME_MS * 2) {
          return { clip: { ...spawn, frames: [frames[2]!, frames[3]!], frameDurationMs: SPAWNER_DISCHARGE_FRAME_MS }, elapsed };
        }
        return { clip: item.visual.normal, elapsed: 0 };
      }
      if (item.contentTurningOff) {
        return {
          clip: {
            ...spawn,
            // The on frame is already visible before shutdown begins; reverse the
            // transition itself, then settle into the normal off frame.
            frames: [...spawn.frames.slice(0, -1)].reverse().concat(item.visual.normal.frames[0]!),
            holdLast: true,
          },
          elapsed: Math.max(0, now - item.spawnAnimationStartedAt),
        };
      }
      const elapsed = Math.max(0, now - item.spawnAnimationStartedAt);
      return elapsed >= spawn.frames.length * spawn.frameDurationMs
        ? { clip: { ...spawn, frames: [spawn.frames[spawn.frames.length - 1]!] }, elapsed: 0 }
        : { clip: spawn, elapsed };
    }
    if (item.contentPoint && item.contentEnabled && spawn) {
      return { clip: { ...spawn, frames: [spawn.frames[spawn.frames.length - 1]!] }, elapsed: 0 };
    }
    return { clip: item.visual.normal, elapsed: 0 };
  }

  private decorationVisualOffset(item: Decoration, clip: SpriteClip): Point {
    const offset = worldPoint(item, "visualOffset");
    if (!item.destroyed) return offset;
    // Keep differently sized debris resting at the same base as the intact prop.
    return {
      x: offset.x,
      y: offset.y + item.size * (1 - clip.sizeScale) / 2,
    };
  }

  private lootClip(item: LootItem, definition?: LootDefinition): SpriteClip | null {
    if (item.kind === "weapon" || !definition?.frames?.length) return null;
    return {
      frames: definition.frames,
      frameDurationMs: definition.frameDurationMs ?? 200,
      sizeScale: 1,
      origin: { x: 0.5, y: 0.5 },
      loop: true,
    };
  }

  renderDecorations(items: readonly Decoration[], visited: ReadonlySet<number>): void {
    this.currentDecorations = items;
    this.host.dataset.activeSpawners = String(items.filter(item =>
      item.spawner && !item.destroyed && visited.has(item.roomId)
    ).length);
    this.host.dataset.weaponPedestals = String(items.filter(item =>
      item.kind === "weapon-pedestal" && visited.has(item.roomId)
    ).length);
    this.destroyAll(this.decorations);
    this.decorationSprites.clear();
    this.decorationShadows.clear();
    this.decorationContainers.clear();
    for (const bar of this.decorationHealthBars.values()) bar.destroy(true);
    this.decorationHealthBars.clear();
    for (const light of this.decorationEffectLights.values()) this.scene?.lights.removeLight(light);
    this.decorationEffectLights.clear();
    for (const light of this.vendingAuras.values()) this.scene?.lights.removeLight(light);
    this.vendingAuras.clear();
    const scene = this.scene;
    if (!scene) return;
    for (const item of items) {
      if (isSecurityDoor(item)) continue; // The two animated leaves and their bar belong to the corridor.
      const revealed = item.corridorId ? this.visitedCorridors.has(item.corridorId) : visited.has(item.roomId);
      if (!revealed || (item.destroyed && !item.visual.destroyed?.length)) continue;
      const state = this.decorationClip(item, performance.now());
      const asset = state.clip.frames[0]!;
      const sprite = this.illuminate(item.visual.animations?.spawn
        ? scene.add.sprite(0, 0, textureKey(asset))
        : scene.add.image(0, 0, textureKey(asset)));
      const shadow = this.createShadow(asset);
      const visualOffset = this.decorationVisualOffset(item, state.clip);
      if (sprite instanceof Phaser.GameObjects.Sprite) {
        this.playClip(sprite, state.clip, item.size, { shadow, visualOffset, elapsedMs: state.elapsed });
      } else {
        this.applyClip(sprite, state.clip, item.size, state.elapsed, undefined, visualOffset);
        if (shadow) this.applyClip(shadow, state.clip, item.size, state.elapsed, undefined, visualOffset);
      }
      if (shadow) {
        this.applyShadowOffset(shadow, item.x, item.y, item.size);
        this.decorationShadows.set(item.id, shadow);
      }
      const container = scene.add.container(item.x, item.y, shadow ? [shadow, sprite] : [sprite])
        .setDepth(isGroundDebris(item) ? DEBRIS_DEPTH : yDepth(item.y));
      if (item.vendingKind) {
        container.setName(`vending:${item.id}`);
      }
      if (item.kind === "vending") {
        const aura = this.createAuraLight(
          item.x,
          item.y + worldPoint(item, "hitboxOffset").y,
          VENDING_AURA_COLOR,
          Math.max(60, item.size * VENDING_AURA_RADIUS_SCALE),
          VENDING_AURA_INTENSITY,
        );
        if (aura) this.vendingAuras.set(item.id, aura);
      }
      this.decorationContainers.set(item.id, container);
      this.decorationSprites.set(item.id, sprite);
      this.syncDecorationEffectLight(item, state);
      this.decorations.push(container);
      if (item.destructible && !item.destroyed && item.hp != item.maxHp) {
        const hitboxOffset = worldPoint(item, "hitboxOffset");
        const barY = hitboxOffset.y - worldPoint(item, "hitboxRadii").y - 30;
        this.decorationHealthBars.set(item.id,
          this.createSceneryHealthBar(item, { x: item.x + hitboxOffset.x, y: item.y }, barY));
      }
    }
    this.setHostData("sceneryShadows", String(this.decorationShadows.size));
    this.updateVendingPushes(performance.now());
    this.refreshLocalLightVisibility(true);
    this.renderDebugGeometry();
  }

  private createSceneryHealthBar(item: Decoration, position: Point, barY: number): Phaser.GameObjects.Container {
    const add = this.scene!.add;
    const left = -SCENERY_HEALTH_BAR_WIDTH / 2;
    const bg = add.rectangle(left, barY, SCENERY_HEALTH_BAR_WIDTH, 5, 0x071018).setOrigin(0, 0.5);
    const hp = add.rectangle(left, barY, sceneryHealthWidth(item), 5, 0x62e6c8).setOrigin(0, 0.5).setName("hp");
    return add.container(position.x, position.y, [bg, hp]).setDepth(HEALTH_BAR_DEPTH);
  }

  updateDecorationAnimations(items: readonly Decoration[], now: number): void {
    if (now - this.lastDecorationAnimationUpdate < 50) return;
    this.lastDecorationAnimationUpdate = now;
    for (const item of items) {
      if (item.spawnAnimationStartedAt === undefined) continue;
      const sprite = this.decorationSprites.get(item.id);
      if (!sprite) continue;
      const state = this.decorationClip(item, now);
      const visualOffset = this.decorationVisualOffset(item, state.clip);
      if (!(sprite instanceof Phaser.GameObjects.Sprite)) continue;
      const shadow = this.decorationShadows.get(item.id);
      this.playClip(sprite, state.clip, item.size, { shadow, visualOffset, elapsedMs: state.elapsed });
      if (shadow) this.applyShadowOffset(shadow, item.x, item.y, item.size);
      this.syncDecorationEffectLight(item, state);
    }
  }

  decorationTexture(id: string): string | null {
    return this.decorationSprites.get(id)?.texture.key ?? null;
  }

  pushVendingMachine(item: Decoration, player: Point, timestamp: number): void {
    const dx = item.x - player.x;
    const dy = item.y - player.y;
    const distance = Math.max(1, Math.hypot(dx, dy));
    this.vendingPushes.set(item.id, {
      item, startedAt: timestamp, direction: { x: dx / distance, y: dy / distance },
    });
  }

  updateVendingPushes(now: number): void {
    for (const [id, push] of this.vendingPushes) {
      const { item, startedAt, direction } = push;
      const elapsed = now - startedAt;
      const stationary = item.destroyed || !item.destructible;
      const offset = stationary ? { x: 0, y: 0 } : vendingSpringOffset(direction, elapsed);
      this.decorationContainers.get(id)?.setPosition(item.x + offset.x, item.y + offset.y);
      const hitbox = worldPoint(item, "hitboxOffset");
      this.decorationHealthBars.get(id)?.setPosition(item.x + hitbox.x + offset.x, item.y + offset.y);
      if (stationary || elapsed >= VENDING_SPRING_DURATION_MS) this.vendingPushes.delete(id);
    }
  }

  updateShadowOffsets(items: readonly Decoration[], now: number): void {
    if (now - this.lastShadowOffsetUpdate < 50) return;
    this.lastShadowOffsetUpdate = now;
    for (const item of items) {
      const shadow = this.decorationShadows.get(item.id);
      const container = this.decorationContainers.get(item.id);
      if (shadow) this.applyShadowOffset(shadow, container?.x ?? item.x, container?.y ?? item.y, item.size);
    }
    for (const container of this.portals.values()) {
      const shadow = container.getByName("shadow") as Phaser.GameObjects.Image | null;
      if (shadow) this.applyShadowOffset(shadow, container.x, container.y, PORTAL_DEFINITION.size);
    }
  }

  private syncDecorationEffectLight(
    item: Decoration,
    state: { clip: SpriteClip; elapsed: number },
  ): void {
    const profile = state.clip.light;
    const active = Boolean(profile) && state.elapsed < state.clip.frames.length * state.clip.frameDurationMs;
    const radius = Math.max(52, item.size * (profile?.radiusScale ?? 0));
    let light = this.decorationEffectLights.get(item.id);
    if (!this.effectLightsEnabled || !this.scene || !active || !profile ||
      !this.pointNearView(item.x, item.y + worldPoint(item, "hitboxOffset").y, radius)) {
      if (light) this.scene?.lights.removeLight(light);
      this.decorationEffectLights.delete(item.id);
      this.updateEffectLightDataset();
      return;
    }
    if (!light) {
      light = this.scene.lights.addLight(
        item.x,
        item.y + worldPoint(item, "hitboxOffset").y,
        radius,
        profile.color,
        profile.intensity,
      );
      this.decorationEffectLights.set(item.id, light);
    }
    const duration = Math.max(1, state.clip.frames.length * state.clip.frameDurationMs);
    const progress = state.elapsed / duration;
    light.setIntensity(profile.intensity * (0.8 + Math.sin(progress * Math.PI) * 0.2));
    this.updateEffectLightDataset();
  }

  renderObjects(
    stairs: readonly Stair[],
    loot: readonly LootItem[],
    visited: ReadonlySet<number>,
    lootAssets: Partial<Record<LootKind, string>>,
  ): void {
    this.currentStairs = stairs;
    this.currentLoot = loot;
    this.currentLootAssets = lootAssets;
    const visibleItems = loot.filter(item => item.corridorId ? this.visitedCorridors.has(item.corridorId) : visited.has(item.roomId));
    const byDistance = (left: LootItem, right: LootItem): number =>
      Math.hypot(left.x - this.currentPlayer.x, left.y - this.currentPlayer.y) -
      Math.hypot(right.x - this.currentPlayer.x, right.y - this.currentPlayer.y);
    const visibleWeapon = visibleItems
      .filter(item => item.kind === "weapon" && item.weapon)
      .sort(byDistance)[0];
    const visibleLoot = visibleItems
      .filter(item => item.kind !== "weapon")
      .sort(byDistance)[0];
    this.host.dataset.availableWeapons = String(visibleItems.filter(item => item.kind === "weapon").length);
    if (visibleWeapon?.weapon) {
      this.host.dataset.firstWeaponX = String(Math.round(visibleWeapon.x));
      this.host.dataset.firstWeaponY = String(Math.round(visibleWeapon.y));
      this.host.dataset.firstWeaponKind = visibleWeapon.weapon.kind;
    } else {
      delete this.host.dataset.firstWeaponX;
      delete this.host.dataset.firstWeaponY;
      delete this.host.dataset.firstWeaponKind;
    }
    if (visibleLoot) {
      this.host.dataset.firstLootX = String(Math.round(visibleLoot.x));
      this.host.dataset.firstLootY = String(Math.round(visibleLoot.y));
      this.host.dataset.firstLootKind = visibleLoot.kind;
    } else {
      delete this.host.dataset.firstLootX;
      delete this.host.dataset.firstLootY;
      delete this.host.dataset.firstLootKind;
    }
    this.destroyAll(this.objects);
    this.destroyLights(this.lootAuras);
    this.syncPortals(stairs, visited);
    const scene = this.scene;
    if (!scene) return;
    for (const item of visibleItems) {
      const layer = lootLayer(item);
      const depth = layer === "pedestal" ? yDepth(item.y, PEDESTAL_PICKUP_BIAS)
        : layer === "special" ? SPECIAL_PICKUP_DEPTH : PICKUP_DEPTH;
      const powerup = item.kind === "powerup" && item.powerup ? POWERUP_DEFINITIONS[item.powerup] : undefined;
      const auraRadius = item.kind === "weapon" ? 112 : 86;
      const lootAura = this.createAuraLight(
        item.x,
        item.y,
        powerup?.color ?? PICKUP_AURA_COLOR,
        auraRadius,
        item.kind === "weapon" ? 0.72 : 0.58,
      );
      if (lootAura) this.lootAuras.set(item.id, lootAura);
      if (item.kind === "weapon" && item.weapon) {
        const definition = WEAPON_PICKUP_DEFINITIONS[item.weaponPlacement ?? "floor"];
        const visual = WEAPON_VISUAL_DEFINITIONS[item.weapon.kind];
        const yOffset = item.weaponPlacement === "pedestal"
          ? visual.pedestalYOffset
          : definition.yOffset;
        const sprite = this.illuminate(scene.add.image(0, yOffset, textureKey(weaponAsset(item.weapon.kind)))
          .setDisplaySize(definition.size, definition.size)
          .setOrigin(visual.origin.x, visual.origin.y));
        this.objects.push(scene.add.container(item.x, item.y, [sprite]).setDepth(depth));
        continue;
      }
      const definition = item.kind === "weapon" ? undefined : LOOT_DEFINITIONS[item.kind];
      const asset = powerup?.asset ?? definition?.asset ?? lootAssets[item.kind];
      if (!asset || !definition) continue;
      const clip = this.lootClip(item, definition);
      if (clip) {
        const sprite = this.illuminate(scene.add.sprite(0, 0, textureKey(clip.frames[0]!)));
        this.playClip(sprite, clip, definition.size, {
          elapsedMs: performance.now() % (clip.frames.length * clip.frameDurationMs),
        });
        this.objects.push(scene.add.container(item.x, item.y, [sprite]).setDepth(depth));
        continue;
      }
      const yOffset = item.kind === "powerup" && item.powerupPlacement === "pedestal" ? POWERUP_PEDESTAL_Y_OFFSET : 0;
      const sprite = this.illuminate(scene.add.image(0, yOffset, textureKey(asset)).setDisplaySize(definition.size, definition.size));
      this.objects.push(scene.add.container(item.x, item.y, [sprite]).setDepth(depth));
    }
    this.refreshLocalLightVisibility(true);
    this.renderDebugGeometry();
  }

  private syncPortals(stairs: readonly Stair[], visited: ReadonlySet<number>): void {
    const visible = new Set(stairs.filter(stair => visited.has(stair.roomId)).map(stair => stair.id));
    this.host.dataset.activePortals = String(visible.size);
    const scene = this.scene;
    if (!scene) return;
    for (const [id, container] of this.portals) {
      if (visible.has(id)) continue;
      container.destroy(true);
      this.portals.delete(id);
      const aura = this.portalAuras.get(id);
      if (aura) scene.lights.removeLight(aura);
      this.portalAuras.delete(id);
    }

    for (const stair of stairs) {
      if (!visible.has(stair.id)) continue;
      const visualEnabled = stair.enabled || this.portalStartupPreview;
      let container = this.portals.get(stair.id);
      if (!container) {
        const frame = PORTAL_DEFINITION.frames[stair.type][0];
        const shadow = this.createShadow(frame);
        if (shadow) {
          shadow.setDisplaySize(PORTAL_DEFINITION.size, PORTAL_DEFINITION.size)
            .setOrigin(0.5, 0.5)
            .setData("visualOffset", PORTAL_DEFINITION.visualOffset);
          this.applyShadowOffset(shadow, stair.x, stair.y, PORTAL_DEFINITION.size);
        }
        const sprite = this.illuminate(scene.add.sprite(0, 0, textureKey(frame))
          .setDisplaySize(PORTAL_DEFINITION.size, PORTAL_DEFINITION.size)
          .setOrigin(0.5, 0.5)
          .setPosition(PORTAL_DEFINITION.visualOffset.x, PORTAL_DEFINITION.visualOffset.y)
          .setName("sprite"));
        container = scene.add.container(stair.x, stair.y, shadow ? [shadow, sprite] : [sprite])
          .setDepth(yDepth(stair.y + PORTAL_DEFINITION.orderingOffsetY));
        container.setData("enabled", false);
        this.portals.set(stair.id, container);
        const portalAura = this.createAuraLight(
          stair.x,
          stair.y,
          stair.type === "down" ? PORTAL_DOWN_AURA_COLOR : PORTAL_UP_AURA_COLOR,
          PORTAL_DEFINITION.size * 0.82,
          visualEnabled ? 0.82 : 0.3,
        );
        if (portalAura) this.portalAuras.set(stair.id, portalAura);
        this.animatePortal(container, stair.type, visualEnabled, true);
        continue;
      }
      container.setPosition(stair.x, stair.y);
      const aura = this.portalAuras.get(stair.id);
      if (aura) {
        aura.x = stair.x;
        aura.y = stair.y;
        aura.setIntensity(visualEnabled ? 0.82 : 0.3);
      }
      if (Boolean(container.getData("enabled")) !== visualEnabled) {
        this.animatePortal(container, stair.type, visualEnabled, false);
      }
    }
  }

  private animatePortal(
    container: Phaser.GameObjects.Container,
    type: Stair["type"],
    enabled: boolean,
    initial: boolean,
  ): void {
    const sprite = container.getByName("sprite") as Phaser.GameObjects.Sprite;
    const shadow = container.getByName("shadow") as Phaser.GameObjects.Image | null;
    const frames = PORTAL_DEFINITION.frames[type];
    container.setData("enabled", enabled);
    const clip: SpriteClip = {
      frames: initial && !enabled ? [frames[0]!] : initial && this.portalStartupPreview
        ? [frames[frames.length - 1]!] : enabled ? frames : [...frames].reverse(),
      frameDurationMs: PORTAL_FRAME_MS,
      sizeScale: 1,
      origin: { x: 0.5, y: 0.5 },
    };
    this.playClip(sprite, clip, PORTAL_DEFINITION.size, {
      shadow,
      visualOffset: PORTAL_DEFINITION.visualOffset,
      restart: !initial,
    });
  }

  renderMonsters(items: readonly Monster[]): void {
    this.currentMonsters = items;
    this.host.dataset.activeMonsters = String(items.filter(item => item.active && !item.dead).length);
    this.host.dataset.activeBosses = String(items.filter(item => item.active && item.bossKind && !item.dead).length);
    this.host.dataset.activeMinibosses = String(items.filter(item => item.active && item.miniboss && !item.dead).length);
    const activeBoss = items.find(item => item.active && item.bossKind && !item.dead);
    if (activeBoss?.bossKind) {
      this.host.dataset.activeBossKind = activeBoss.bossKind;
      this.host.dataset.activeBossStage = String(bossStage(activeBoss.hp, activeBoss.maxHp));
      this.host.dataset.activeBossX = String(Math.round(activeBoss.x));
      this.host.dataset.activeBossY = String(Math.round(activeBoss.y));
      this.host.dataset.activeBossRoom = String(activeBoss.roomId);
      const arena = this.layout?.nodes.find(room => room.id === activeBoss.spawnRoomId);
      if (arena) {
        const footprint = worldPoint(activeBoss, "footprintRadii");
        this.host.dataset.activeBossArenaLeft = String(arena.x - arena.width / 2 + footprint.x);
        this.host.dataset.activeBossArenaRight = String(arena.x + arena.width / 2 - footprint.x);
        this.host.dataset.activeBossArenaTop = String(arena.y - arena.height / 2 + footprint.y);
        this.host.dataset.activeBossArenaBottom = String(arena.y + arena.height / 2 - footprint.y);
      }
    } else {
      delete this.host.dataset.activeBossKind;
      delete this.host.dataset.activeBossStage;
      delete this.host.dataset.activeBossX;
      delete this.host.dataset.activeBossY;
      delete this.host.dataset.activeBossRoom;
      delete this.host.dataset.activeBossArenaLeft;
      delete this.host.dataset.activeBossArenaRight;
      delete this.host.dataset.activeBossArenaTop;
      delete this.host.dataset.activeBossArenaBottom;
      delete this.host.dataset.activeBossDisplayWidth;
      delete this.host.dataset.activeBossDisplayHeight;
    }
    const scene = this.scene;
    if (!scene) return;
    const visibleIds = new Set(items.filter(item => this.shouldRenderMonster(item)).map(item => item.id));
    for (const [id, object] of this.monsters) {
      if (!visibleIds.has(id)) {
        object.destroy(true);
        this.monsters.delete(id);
        this.monsterHealthBars.get(id)?.destroy(true);
        this.monsterHealthBars.delete(id);
        const aura = this.monsterAuras.get(id);
        if (aura) scene.lights.removeLight(aura);
        this.monsterAuras.delete(id);
      }
    }
    for (const item of items) {
      if (!visibleIds.has(item.id)) continue;
      const hitboxOffset = worldPoint(item, "hitboxOffset");
      const hitboxRadii = worldPoint(item, "hitboxRadii");
      let container = this.monsters.get(item.id);
      if (container && Boolean(container.getData("dead")) !== item.dead) {
        container.destroy(true);
        this.monsters.delete(item.id);
        this.monsterHealthBars.get(item.id)?.destroy(true);
        this.monsterHealthBars.delete(item.id);
        const aura = this.monsterAuras.get(item.id);
        if (aura) scene.lights.removeLight(aura);
        this.monsterAuras.delete(item.id);
        container = undefined;
      }
      const onScreen = this.monsterOnScreen(item);
      // Newly summoned actors stay in game state without allocating render
      // objects, animation callbacks or lights until they approach the view.
      if (!container && !onScreen) continue;
      if (!container) {
        const frame = this.monsterFrame(item, performance.now());
        const asset = frame.clip.frames[0]!;
        const sprite = this.illuminate(scene.add.sprite(0, 0, textureKey(asset)).setName("sprite"));
        const shadow = this.createShadow(asset);
        sprite.on(Phaser.Animations.Events.ANIMATION_UPDATE, () => this.updateMonsterAssetDataset());
        if (shadow) this.applyShadowOffset(shadow, item.x, item.y, item.size);
        const barScale = item.miniboss ? MINIBOSS_SIZE_MULTIPLIER : 1;
        const barWidth = 44 * barScale;
        const barY = hitboxOffset.y - hitboxRadii.y - 30;
        const children: Phaser.GameObjects.GameObject[] = shadow ? [shadow, sprite] : [sprite];
        container = scene.add.container(item.x, item.y, children)
          .setDepth(this.monsterDepth(item));
        container.setData("hpWidth", barWidth);
        container.setData("monsterId", item.id);
        container.setData("dead", item.dead);
        this.monsters.set(item.id, container);
        if (!item.dead && !item.bossKind) {
          const barHeight = 5 * barScale;
          const fillColor = item.miniboss ? 0xffc857 : item.speed === 0 ? 0xc07cff : 0xff6b6b;
          const barChildren: Phaser.GameObjects.GameObject[] = [
            scene.add.rectangle(-barWidth / 2, barY, barWidth, barHeight, 0x071018).setOrigin(0, 0.5),
            scene.add.rectangle(-barWidth / 2, barY, barWidth, barHeight, fillColor).setOrigin(0, 0.5).setName("hp"),
          ];
          const bar = scene.add.container(item.x + hitboxOffset.x, item.y, barChildren).setDepth(HEALTH_BAR_DEPTH);
          this.monsterHealthBars.set(item.id, bar);
        }
        if (!item.dead && !item.bossKind) {
          const auraRadius = Math.max(hitboxRadii.x, hitboxRadii.y) + 64;
          const auraY = item.y + hitboxOffset.y;
          const aura = this.createAuraLight(
            item.x,
            auraY,
            ENEMY_AURA_COLOR,
            auraRadius,
            0.62,
          );
          if (aura) this.monsterAuras.set(item.id, aura);
        }
      }
      this.setMonsterVisible(item, container, onScreen);
      if (!onScreen) continue;
      container.setPosition(item.x, item.y).setDepth(this.monsterDepth(item));
      const barContainer = this.monsterHealthBars.get(item.id);
      barContainer?.setPosition(item.x + hitboxOffset.x, item.y);
      const sprite = container.getByName("sprite") as Phaser.GameObjects.Sprite;
      this.applyMonsterFrame(container, item, performance.now());
      this.shakeArenaMonster(item, sprite, performance.now());
      const aura = this.monsterAuras.get(item.id);
      if (aura) {
        aura.x = item.x;
        aura.y = item.y + hitboxOffset.y;
      }
      const hp = (barContainer ?? container).getByName("hp") as Phaser.GameObjects.Rectangle | null;
      if (hp) hp.width = Number(container.getData("hpWidth") ?? 40) * Math.max(0, item.hp) / Math.max(1, item.maxHp);
      if (item === activeBoss) {
        this.host.dataset.activeBossDisplayWidth = String(sprite.displayWidth);
        this.host.dataset.activeBossDisplayHeight = String(sprite.displayHeight);
      }
    }
    this.updateMonsterAssetDataset();
    this.refreshLocalLightVisibility(true);
    this.renderDebugGeometry();
  }

  updateMonsterPositions(items: readonly Monster[]): void {
    if (items.some(item => this.shouldRenderMonster(item) &&
      !this.monsters.has(item.id) && this.monsterOnScreen(item))) {
      this.renderMonsters(items);
    }
    if (this.monsters.size === 0) return;
    let assetChanged = false;
    const now = performance.now();
    this.updateMonsterFootsteps(items);
    for (const item of items) {
      const container = this.monsters.get(item.id);
      if (!container) continue;
      const onScreen = this.monsterOnScreen(item);
      assetChanged = this.setMonsterVisible(item, container, onScreen) || assetChanged;
      if (!onScreen) continue;
      container.setPosition(item.x, item.y).setDepth(this.monsterDepth(item));
      const hitboxOffset = worldPoint(item, "hitboxOffset");
      this.monsterHealthBars.get(item.id)?.setPosition(item.x + hitboxOffset.x, item.y);
      const sprite = container.getByName("sprite") as Phaser.GameObjects.Sprite;
      const previousAsset = sprite.texture.key;
      this.applyMonsterFrame(container, item, now);
      this.shakeArenaMonster(item, sprite, now);
      assetChanged ||= previousAsset !== sprite.texture.key;
      const aura = this.monsterAuras.get(item.id);
      if (aura) {
        aura.x = item.x;
        aura.y = item.y + hitboxOffset.y;
      }
      const hp = this.monsterHealthBars.get(item.id)?.getByName("hp") as Phaser.GameObjects.Rectangle | null;
      if (hp) hp.width = Number(container.getData("hpWidth") ?? 40) * Math.max(0, item.hp) / Math.max(1, item.maxHp);
      if (item.bossKind && item.active && !item.dead) {
        this.setHostData("activeBossStage", String(bossStage(item.hp, item.maxHp)));
      }
      if (item.bossKind && item.active && !item.dead) {
        this.setHostData("activeBossX", String(Math.round(item.x)));
        this.setHostData("activeBossY", String(Math.round(item.y)));
        this.setHostData("activeBossDisplayWidth", String(sprite.displayWidth));
        this.setHostData("activeBossDisplayHeight", String(sprite.displayHeight));
      }
    }
    if (assetChanged) this.updateMonsterAssetDataset();
    this.renderDebugGeometry();
  }

  private pointNearView(x: number, y: number, padding: number): boolean {
    const view = this.scene?.cameras.main.worldView;
    if (!view) return true;
    return x + padding >= view.x && x - padding <= view.x + view.width &&
      y + padding >= view.y && y - padding <= view.y + view.height;
  }

  private monsterOnScreen(item: Monster): boolean {
    // Include tall sprites, debris, shadows and health bars near screen edges.
    return this.pointNearView(item.x, item.y, Math.max(item.size, item.spriteSize) + 96);
  }

  private shakeArenaMonster(item: Monster, sprite: Phaser.GameObjects.Sprite, now: number): void {
    const alert = this.bossAlert;
    if (!alert || !this.bossArenaRoomIds.has(alert.roomId) || alert.roomId !== item.spawnRoomId ||
        item.roomId !== alert.roomId || item.active || item.dead) {
      if (this.shakingArenaSprites.has(sprite)) {
        this.shakingArenaSprites.delete(sprite);
        const base = worldPoint(item, item.dead ? "destroyedVisualOffset" : "visualOffset");
        sprite.setPosition(base.x, base.y);
      }
      return;
    }
    this.shakingArenaSprites.add(sprite);
    const base = worldPoint(item, "visualOffset");
    const progress = Math.min(1, Math.max(0, (now - alert.startedAt) / alert.durationMs));
    const amplitude = 0.6 + 7 * progress * progress;
    sprite.setPosition(
      base.x + Math.sin(now * 0.07 + item.seed) * amplitude,
      base.y + Math.cos(now * 0.09 + item.seed) * amplitude * 0.65,
    );
  }

  private shouldRenderMonster(item: Monster): boolean {
    if (item.active) return !item.dead || item.deathAnimating || Boolean(item.visual.destroyed?.length);
    return !item.dead && !item.spawnCorridorId && this.bossArenaRoomIds.has(item.spawnRoomId) && this.visited.has(item.spawnRoomId);
  }

  private setMonsterVisible(item: Monster, container: Phaser.GameObjects.Container, visible: boolean): boolean {
    const changed = container.visible !== visible;
    container.setVisible(visible);
    this.monsterHealthBars.get(item.id)?.setVisible(visible && item.active);
    this.monsterAuras.get(item.id)?.setVisible(visible && item.active);
    const sprite = container.getByName("sprite") as Phaser.GameObjects.Sprite;
    if (!visible || !item.active || (!item.dead && (item.stunRemainingMs ?? 0) > 0)) sprite.anims.pause();
    else if (sprite.anims.isPaused) sprite.anims.resume();
    return changed;
  }

  private updateMonsterAssetDataset(): void {
    const visible = [...this.monsters.values()].filter(container => container.visible);
    this.setHostData("renderedMonsters", String(visible.length));
    this.setHostData("monsterShadows", String(this.shadowsEnabled ? visible.length : 0));
    this.setHostData("enemyAuras", String([...this.monsterAuras.values()].filter(light => light.visible).length));
    this.setHostData("monsterAssets", visible.flatMap(container => {
      const sprite = container.getByName("sprite") as Phaser.GameObjects.Sprite | null;
      return sprite ? [sprite.texture.key.replace(/^asset:/, "")] : [];
    }).join(","));
  }

  private applyMonsterFrame(container: Phaser.GameObjects.Container, item: Monster, now: number): void {
    const sprite = container.getByName("sprite") as Phaser.GameObjects.Sprite;
    const shadow = container.getByName("shadow") as Phaser.GameObjects.Image | null;
    const tint = item.active ? monsterStatusTint(item) : STUN_TINT;
    if (tint === null) sprite.clearTint();
    else sprite.setTint(tint);
    // A neutral tint only darkens colored sprites; desaturate dormant and stunned actors after lighting.
    const grayscale = sprite.getData("stunGrayscale") as Phaser.FX.ColorMatrix | undefined;
    const stunned = !item.dead && (item.stunRemainingMs ?? 0) > 0;
    const grayedOut = !item.active || stunned;
    if (grayedOut && !grayscale) {
      const effect = sprite.postFX.addColorMatrix();
      effect.grayscale(1);
      sprite.setData("stunGrayscale", effect);
    } else if (!grayedOut && grayscale) {
      sprite.postFX.clear();
      sprite.setData("stunGrayscale", undefined);
    }
    // Preserve the exact frame being displayed when hit, rather than switching to an idle clip.
    if (!stunned || !this.animatedVisuals.has(sprite)) {
      const frame = this.monsterFrame(item, now);
      const attackStartedAt = frame.animation === "melee" || frame.animation === "ranged" ? item.lastAttackAt : null;
      const restart = attackStartedAt !== null && sprite.getData("attackStartedAt") !== attackStartedAt;
      sprite.setData("attackStartedAt", attackStartedAt);
      this.playClip(sprite, frame.clip, item.dead ? item.size : item.spriteSize, {
        shadow,
        visualOffset: worldPoint(item, item.dead ? "destroyedVisualOffset" : "visualOffset"),
        shadowPosition: () => ({ x: item.x, y: item.y, size: item.size }),
        elapsedMs: frame.elapsed,
        timeScale: frame.animation === "walk"
          ? Math.min(2, Math.max(0.5, monsterMovementSpeed(item) / MONSTER_WALK_REFERENCE_SPEED)) : 1,
        restart,
      });
    }
    if (stunned || !item.active) sprite.anims.pause();
    this.updateStunSpinner(container, item, sprite, stunned, now);
    if (shadow) this.applyShadowOffset(shadow, item.x, item.y, item.size);
  }

  private updateStunSpinner(
    container: Phaser.GameObjects.Container, item: Monster, sprite: Phaser.GameObjects.Sprite, stunned: boolean, now: number,
  ): void {
    let spinner = container.getByName("stun-spinner") as Phaser.GameObjects.Graphics | null;
    if (!stunned) {
      if (spinner) {
        container.remove(spinner, true);
      }
      return;
    }
    const radius = Math.max(5, Math.min(12, item.spriteSize * 0.075));
    if (!spinner) {
      spinner = this.scene!.add.graphics().setName("stun-spinner").setAlpha(0.55);
      spinner.lineStyle(1, 0x888888, 1).strokeCircle(0, 0, radius);
      spinner.lineStyle(1.5, 0xffffff, 1).beginPath().arc(0, 0, radius, -Math.PI / 2, Math.PI).strokePath();
      container.add(spinner);
    }
    spinner.setPosition(
      sprite.x + sprite.displayWidth * (0.5 - sprite.originX),
      sprite.y + sprite.displayHeight * (0.5 - sprite.originY),
    );
    spinner.setRotation((now % 700) / 700 * Math.PI * 2);
  }

  private monsterDepth(item: Monster): number {
    return item.dead && item.visual.destroyed?.length ? DEBRIS_DEPTH : yDepth(item.y);
  }

  private monsterFrame(item: Monster, now: number): { animation: MonsterAnimation; clip: SpriteClip; elapsed: number } {
    if (item.dead && item.visual.destroyed?.length) {
      const clip = item.visual.destroyed[item.seed % item.visual.destroyed.length]!;
      return { animation: "normal", clip, elapsed: 0 };
    }
    const direction = item.moveDir ?? "down";
    const visual = item.visual.directions[direction] ?? item.visual.directions.down!;
    if ((item.stunRemainingMs ?? 0) > 0) return { animation: "normal", clip: visual.normal, elapsed: 0 };
    const attackElapsed = now - item.lastAttackAt;
    const attackAnimation = item.attackKind ?? "melee";
    const attackClip = visual[attackAnimation];
    if (attackClip && attackElapsed >= 0 && attackElapsed < attackClip.frames.length * attackClip.frameDurationMs) {
      return { animation: attackAnimation, clip: attackClip, elapsed: attackElapsed };
    }
    if (item.moving && visual.walk) {
      const elapsed = monsterWalkElapsed(visual.walk, now, item.seed, monsterMovementSpeed(item));
      return { animation: "walk", clip: visual.walk, elapsed };
    }
    return { animation: "normal", clip: visual.normal, elapsed: 0 };
  }

  renderBullets(items: readonly Bullet[]): void {
    this.currentBullets = items;
    this.setHostData("bullets", String(items.length));
    const scene = this.scene;
    if (!scene) return;
    const visibleIds = new Set(items.map(item => item.id));
    for (const [id, object] of this.bulletSprites) {
      if (!visibleIds.has(id)) {
        object.destroy(true);
        this.bulletSprites.delete(id);
      }
    }
    for (const bullet of items) {
      let sprite = this.bulletSprites.get(bullet.id);
      if (!sprite) {
        sprite = this.createBulletSprite(bullet);
        this.bulletSprites.set(bullet.id, sprite);
      }
      sprite.setPosition(bullet.x, bullet.y).setDepth(yDepth(bullet.y + bullet.depthOffsetY));
      this.applyBulletSprite(sprite, bullet);
    }
    this.syncBulletLights(items);
    this.setHostData("bulletGlows", String(items.length));
    this.setHostData("bulletShape", "bar");
    this.renderDebugGeometry();
  }

  private createBulletSprite(bullet: Bullet): Phaser.GameObjects.Image {
    return this.scene!.add.image(bullet.x, bullet.y, textureKey(ASSETS.bullet))
      .setBlendMode(Phaser.BlendModes.ADD);
  }

  private applyBulletSprite(sprite: Phaser.GameObjects.Image, bullet: Bullet): void {
    const radius = bullet.radius ?? DEFAULT_BULLET_SPEC.radius;
    const speed = Math.hypot(bullet.vx, bullet.vy);
    const angle = speed > 0 ? Math.atan2(bullet.vy, bullet.vx) : 0;
    const trailLength = Math.min(78, Math.max(18, speed * 0.045));
    sprite.setTint(this.bulletColor(bullet));
    sprite.setDisplaySize(Math.max(12, radius * 9.2), (trailLength + radius * 2) * 1.25);
    sprite.setRotation(angle + Math.PI / 2);
  }

  bulletColor(bullet: Bullet): number {
    if (bullet.style === "shockwave") return 0xffa34d;
    if (bullet.style === "boss") return 0xee78ff;
    if (bullet.owner === "enemy") return 0xff596e;
    return bullet.weaponKind ? WEAPON_COLORS[bullet.weaponKind] : 0x86fff0;
  }

  private syncBulletLights(items: readonly Bullet[]): void {
    if (!BULLET_LIGHTS_ENABLED || !this.effectLightsEnabled || !this.scene) return;
    const lightCount = Math.min(items.length, MAX_BULLET_LIGHTS);
    while (this.bulletLights.length < lightCount) {
      this.bulletLights.push(this.scene.lights.addLight(0, 0, 72, 0xffffff, 0.7).setVisible(false));
    }

    const selected: Array<{ bullet: Bullet; distanceSquared: number }> = [];
    for (const bullet of items) {
      const dx = bullet.x - this.currentPlayer.x;
      const dy = bullet.y - this.currentPlayer.y;
      const distanceSquared = dx * dx + dy * dy;
      if (selected.length < lightCount) {
        selected.push({ bullet, distanceSquared });
        continue;
      }
      let farthest = 0;
      for (let index = 1; index < selected.length; index += 1) {
        if (selected[index]!.distanceSquared > selected[farthest]!.distanceSquared) farthest = index;
      }
      if (distanceSquared < selected[farthest]!.distanceSquared) selected[farthest] = { bullet, distanceSquared };
    }

    for (let index = 0; index < this.bulletLights.length; index += 1) {
      const light = this.bulletLights[index]!;
      const entry = selected[index];
      if (!entry) {
        light.setVisible(false);
        continue;
      }
      const bullet = entry.bullet;
      const radius = bullet.radius ?? DEFAULT_BULLET_SPEC.radius;
      light.x = bullet.x;
      light.y = bullet.y;
      light.setColor(this.bulletColor(bullet));
      light.setRadius(Math.max(72, radius * 8));
      light.setIntensity(bullet.style === "shockwave" ? 1.05 : 0.72);
      light.setVisible(true);
    }
    this.setHostData("bulletLights", String(selected.length));
  }

  setPlayer(position: Point, hp: number, maxHp: number, asset: string): void {
    this.currentPlayer.x = position.x;
    this.currentPlayer.y = position.y;
    this.currentPlayerHp = hp;
    this.currentPlayerMaxHp = maxHp;
    this.setHostData("playerX", String(Math.round(position.x)));
    this.setHostData("playerY", String(Math.round(position.y)));
    const scene = this.scene;
    if (!scene) return;
    const clip = this.playerClipForAsset(asset);
    if (!this.player) {
      this.playerShadow = this.createShadow(asset);
      this.playerSprite = this.illuminate(scene.add.sprite(0, 0, textureKey(asset))
        .setOrigin(clip.origin.x, clip.origin.y));
      this.player = scene.add.container(position.x, position.y, this.playerShadow
        ? [this.playerShadow, this.playerSprite] : [this.playerSprite])
        .setDepth(yDepth(position.y));
      this.playClip(this.playerSprite, clip, PLAYER_SPEC.spriteSize, {
        shadow: this.playerShadow,
        visualOffset: PLAYER_SPEC.visualOffset,
        onFrame: () => this.setHostData("playerAsset", this.playerSprite!.texture.key.replace(/^asset:/, "")),
      });
    }
    this.player.setPosition(position.x, position.y).setDepth(yDepth(position.y));
    this.syncPlayerFollowingEffects();
    if (this.playerShadow) {
      this.applyShadowOffset(this.playerShadow, position.x, position.y, PLAYER_SPEC.spriteSize);
    }
    this.applyPlayerProtectionTint();
    this.syncPlayerStateLight();
    this.refreshLocalLightVisibility();
    this.renderDebugGeometry();
  }

  setPlayerProtection(active: boolean, tintVisible: boolean): void {
    if (this.playerProtectionActive === active && this.playerProtectionTintVisible === tintVisible) return;
    this.playerProtectionActive = active;
    this.playerProtectionTintVisible = tintVisible;
    this.setHostData("playerInvulnerable", String(active));
    this.setHostData("playerProtectionTinted", String(active && tintVisible));
    this.applyPlayerProtectionTint();
    this.syncPlayerStateLight();
  }

  setPlayerDashTint(active: boolean): void {
    if (this.playerDashTintActive === active) return;
    this.playerDashTintActive = active;
    this.setHostData("playerDashing", String(active));
    this.applyPlayerProtectionTint();
    this.syncPlayerStateLight();
  }

  private applyPlayerProtectionTint(): void {
    if (!this.playerSprite) return;
    if (this.playerDashTintActive) {
      this.playerSprite.setTint(0x4db3ff);
    } else if (this.playerProtectionActive && this.playerProtectionTintVisible) {
      this.playerSprite.setTint(0x78ff9b);
    } else {
      this.playerSprite.clearTint();
    }
  }

  private syncPlayerStateLight(): void {
    const light = this.playerStateLight;
    if (!light) {
      this.setHostData("playerLight", "false");
      return;
    }
    light.x = this.currentPlayer.x;
    light.y = this.currentPlayer.y + PLAYER_SPEC.hitboxOffset.y;
    light.setColor(this.playerDashTintActive ? 0x4db3ff : this.playerProtectionActive ? 0x78ff9b : 0xb7e2ff);
    light.setRadius(this.playerDashTintActive ? 210 : this.playerProtectionActive ? 150 : 110);
    light.setIntensity(this.playerDashTintActive ? 1.3 : this.playerProtectionActive ? 0.8 : 0.48);
    light.setVisible(true);
    this.setHostData("playerLight", "true");
  }

  setFlashlightTarget(target: Point | null): void {
    const pipeline = this.lightPipeline;
    if (!pipeline || !target) {
      if (pipeline) pipeline.flashlight.active = false;
      this.setHostData("flashlightActive", "false");
      return;
    }
    const originX = this.currentPlayer.x;
    const originY = this.currentPlayer.y + PLAYER_SPEC.hitboxOffset.y;
    const dx = target.x - originX;
    const dy = target.y - originY;
    const rawDistance = Math.hypot(dx, dy);
    if (rawDistance < 1) {
      pipeline.flashlight = {
        active: true,
        originX,
        originY,
        targetX: originX,
        targetY: originY,
        axisX: 1,
        axisY: 0,
        majorRadius: 244 * FLASHLIGHT_RADIUS_SCALE,
        minorRadius: 224 * FLASHLIGHT_RADIUS_SCALE,
        intensity: 1.48,
      };
      this.setHostData("flashlightActive", "true");
      this.setHostData("flashlightTargetX", String(Math.round(originX)));
      this.setHostData("flashlightTargetY", String(Math.round(originY)));
      this.setHostData("flashlightMajorRadius", String(Math.round(pipeline.flashlight.majorRadius)));
      this.setHostData("flashlightMinorRadius", String(Math.round(pipeline.flashlight.minorRadius)));
      return;
    }
    const distance = Math.min(rawDistance, FLASHLIGHT_MAX_RANGE);
    const targetX = originX + dx / rawDistance * distance;
    const targetY = originY + dy / rawDistance * distance;
    const distanceRatio = distance / FLASHLIGHT_MAX_RANGE;
    pipeline.flashlight = {
      active: true,
      originX,
      originY,
      targetX,
      targetY,
      axisX: dx / rawDistance,
      axisY: dy / rawDistance,
      majorRadius: (244 + 156 * distanceRatio) * FLASHLIGHT_RADIUS_SCALE,
      minorRadius: (224 + 4 * distanceRatio) * FLASHLIGHT_RADIUS_SCALE,
      intensity: 1.48 - 0.28 * distanceRatio,
    };
    this.setHostData("flashlightActive", "true");
    this.setHostData("flashlightTargetX", String(Math.round(targetX)));
    this.setHostData("flashlightTargetY", String(Math.round(targetY)));
    this.setHostData("flashlightMajorRadius", String(Math.round(pipeline.flashlight.majorRadius)));
    this.setHostData("flashlightMinorRadius", String(Math.round(pipeline.flashlight.minorRadius)));
  }

  private renderDebugWalls(): void {
    if (!SHOW_DEBUG_GEOMETRY || !this.scene || !this.layout) return;
    const graphics = this.debugWallGraphics ??= this.scene.add.graphics().setDepth(DEBUG_DEPTH - 1);
    graphics.clear().fillStyle(0xff4b70, 0.35);
    for (const rect of this.wallFootprints) graphics.fillRect(rect.x, rect.y, rect.width, rect.height);
    graphics.fillStyle(0x8cf6ff, 0.26);
    for (const rect of wallHitboxes(this.wallFootprints)) graphics.fillRect(rect.x, rect.y, rect.width, rect.height);
    this.host.dataset.debugWallRegions = String(this.wallFootprints.length);
  }

  private renderDebugGeometry(): void {
    if (!SHOW_DEBUG_GEOMETRY || !this.scene) return;
    const graphics = this.debugGraphics ??= this.scene.add.graphics().setDepth(DEBUG_DEPTH);
    graphics.clear();
    const drawFootprint = (x: number, y: number, center: Point, radii: Point): void => {
      graphics.lineStyle(1, 0xffbd5d, 0.95);
      graphics.lineBetween(center.x, center.y, x, y);
      graphics.strokeEllipse(x, y, radii.x * 2, radii.y * 2);
    };
    graphics.lineStyle(1, 0x69f7de, 0.9);
    graphics.strokeEllipse(this.currentPlayer.x + PLAYER_SPEC.hitboxOffset.x, this.currentPlayer.y + PLAYER_SPEC.hitboxOffset.y,
      PLAYER_SPEC.hitboxRadii.x * 2, PLAYER_SPEC.hitboxRadii.y * 2);
    drawFootprint(this.currentPlayer.x, this.currentPlayer.y,
      { x: this.currentPlayer.x + PLAYER_SPEC.hitboxOffset.x, y: this.currentPlayer.y + PLAYER_SPEC.hitboxOffset.y }, PLAYER_SPEC.footprintRadii);
    for (const monster of this.currentMonsters) {
      if (!monster.active || monster.dead) continue;
      const geometry = resolveGeometry(monster);
      const center = { x: monster.x + geometry.hitboxOffset.x, y: monster.y + geometry.hitboxOffset.y };
      graphics.lineStyle(1, 0xff5c77, 0.9);
      graphics.strokeEllipse(center.x, center.y, geometry.hitboxRadii.x * 2, geometry.hitboxRadii.y * 2);
      drawFootprint(monster.x, monster.y, center, geometry.footprintRadii);
    }
    for (const item of this.currentDecorations) {
      if (item.destroyed) continue;
      const geometry = resolveGeometry(item);
      if (item.destructible && geometry.hitboxRadii.x && geometry.hitboxRadii.y) {
        graphics.lineStyle(1, 0x8cf6ff, 0.85);
        graphics.strokeEllipse(item.x + geometry.hitboxOffset.x, item.y + geometry.hitboxOffset.y,
          geometry.hitboxRadii.x * 2, geometry.hitboxRadii.y * 2);
      }
      if (geometry.footprintRadii.x && geometry.footprintRadii.y) {
        graphics.lineStyle(1, 0xffbd5d, 0.85);
        graphics.strokeEllipse(item.x, item.y, geometry.footprintRadii.x * 2, geometry.footprintRadii.y * 2);
      }
    }
    graphics.lineStyle(1, 0x6fe7ff, 0.9);
    for (const item of this.currentLoot) {
      if (!this.visited.has(item.roomId)) continue;
      const radii = item.kind === "weapon"
        ? WEAPON_PICKUP_DEFINITIONS[item.weaponPlacement ?? "floor"].footprintRadii
        : LOOT_DEFINITIONS[item.kind].footprintRadii;
      graphics.strokeEllipse(item.x, item.y, radii.x * 2, radii.y * 2);
    }
    for (const portal of this.layout ? this.currentStairs : []) {
      graphics.lineStyle(1, 0xffbd5d, 0.85);
      graphics.strokeEllipse(portal.x, portal.y, PORTAL_DEFINITION.footprintRadii.x * 2, PORTAL_DEFINITION.footprintRadii.y * 2);
    }
    graphics.lineStyle(1, 0xf8ef77, 0.9);
    for (const bullet of this.currentBullets) {
      graphics.strokeCircle(bullet.x, bullet.y, bullet.radius ?? DEFAULT_BULLET_SPEC.radius);
    }
    graphics.lineStyle(1, 0xff8bd2, 0.9);
    for (const room of this.layout?.nodes ?? []) {
      graphics.strokeRect(
        room.x - room.width / 2,
        room.y - room.height / 2,
        room.width,
        room.height,
      );
    }
    for (const link of this.layout?.links ?? []) {
      for (let index = 1; index < link.points.length; index += 1) {
        const start = link.points[index - 1]!;
        const end = link.points[index]!;
        if (start.y === end.y) {
          graphics.strokeRect(
            Math.min(start.x, end.x),
            start.y - link.width / 2,
            Math.abs(end.x - start.x),
            link.width,
          );
        } else {
          graphics.strokeRect(
            start.x - link.width / 2,
            Math.min(start.y, end.y),
            link.width,
            Math.abs(end.y - start.y),
          );
        }
      }
    }
  }

  setPlayerAnimation(direction: string, moving: boolean): void {
    const visual = PLAYER_SPEC.visual.directions[direction] ?? PLAYER_SPEC.visual.directions.down!;
    const clip = moving && visual.walk ? visual.walk : visual.normal;
    this.currentPlayerAsset = clip.frames[0]!;
    const sprite = this.playerSprite;
    if (!sprite) return;
    this.playClip(sprite, clip, PLAYER_SPEC.spriteSize, {
      shadow: this.playerShadow,
      visualOffset: PLAYER_SPEC.visualOffset,
      onFrame: () => this.setHostData("playerAsset", sprite.texture.key.replace(/^asset:/, "")),
    });
    this.setHostData("playerAsset", sprite.texture.key.replace(/^asset:/, ""));
    if (this.playerShadow) this.applyShadowOffset(this.playerShadow, this.currentPlayer.x, this.currentPlayer.y, PLAYER_SPEC.spriteSize);
    this.applyPlayerProtectionTint();
  }

  private setHostData(key: string, value: string): void {
    if (this.host.dataset[key] !== value) this.host.dataset[key] = value;
  }

  private updateEffectLightDataset(): void {
    this.setHostData(
      "effectLights",
      String(this.activeEffectLights.size + this.decorationEffectLights.size),
    );
  }

  private playerClipForAsset(asset: string): SpriteClip {
    for (const directional of Object.values(PLAYER_SPEC.visual.directions)) {
      for (const clip of [directional.normal, directional.walk]) {
        if (clip?.frames.includes(asset)) return clip;
      }
    }
    return PLAYER_SPEC.visual.directions.down!.normal;
  }

  spawnExplosion(clip: SpriteClip | undefined, x: number, y: number, objectSize: number): void {
    if (!clip) return;
    // The burst and its light share the exploding object's current world-space size.
    this.spawnEffect(clip, x, y, objectSize, { size: objectSize * clip.sizeScale });
  }

  spawnEffect(
    clip: SpriteClip | undefined,
    x: number,
    y: number,
    baseSize: number,
    options: { key?: string; lightColor?: number; followPlayer?: boolean; size?: number } = {},
  ): void {
    const scene = this.scene;
    if (!scene || !clip?.frames.length) return;
    if (options.size !== undefined) {
      // Explicit world-space sizes replace the clip's target-relative scale.
      clip = { ...clip, sizeScale: 1 };
      baseSize = options.size;
    }
    const profile = clip.light ?? EFFECT_LIGHT_FALLBACK;
    const lightRadius = Math.max(options.size === undefined ? 52 : 0, baseSize * profile.radiusScale);
    const lightColor = options.lightColor ?? profile.color;
    const followPlayer = options.followPlayer ?? false;
    // An unseen stationary burst cannot affect the image. Include its light's
    // radius so effects just outside the view can still illuminate the edge.
    if (!followPlayer && !this.pointNearView(x, y, Math.max(lightRadius, baseSize * clip.sizeScale))) return;
    const key = options.key;
    const existing = key ? this.keyedEffects.get(key) : undefined;
    if (key && existing) {
      this.resetKeyedEffect(existing, clip, x, y, baseSize, profile, lightRadius, lightColor, followPlayer);
      return;
    }
    const effect = scene.add.sprite(x, y, textureKey(clip.frames[0]!))
      .setDepth(OVERHEAD_DEPTH)
      .setBlendMode(Phaser.BlendModes.ADD);
    this.activeEffects.add(effect);
    this.setHostData("lastEffect", clip.frames[0]!);
    this.setHostData("effectSpriteMode", "emissive");
    const light = this.effectLightsEnabled
      ? scene.lights.addLight(x, y, lightRadius, lightColor, profile.intensity)
      : null;
    if (light) {
      this.activeEffectLights.add(light);
      this.updateEffectLightDataset();
    }
    if (followPlayer) {
      this.playerFollowingEffects.set(effect, light);
      this.syncPlayerFollowingEffects();
    }
    if (key) this.keyedEffects.set(key, { effect, light, followPlayer });
    effect.once(Phaser.Animations.Events.ANIMATION_COMPLETE, () => this.finishEffect(effect, light, key));
    this.playEffectClip(effect, clip, baseSize, profile, light);
  }

  private resetKeyedEffect(
    record: KeyedEffect,
    clip: SpriteClip,
    x: number,
    y: number,
    baseSize: number,
    profile: EffectLightProfile,
    lightRadius: number,
    lightColor: number,
    followPlayer: boolean,
  ): void {
    record.followPlayer = followPlayer;
    record.effect.setPosition(x, y);
    if (record.light) {
      record.light.x = x;
      record.light.y = y;
      record.light.setColor(lightColor);
      record.light.setRadius(lightRadius);
      record.light.setIntensity(profile.intensity);
    }
    if (followPlayer) {
      this.playerFollowingEffects.set(record.effect, record.light);
      this.syncPlayerFollowingEffects();
    } else {
      this.playerFollowingEffects.delete(record.effect);
    }
    this.playEffectClip(record.effect, clip, baseSize, profile, record.light, true);
  }

  private playEffectClip(
    effect: Phaser.GameObjects.Sprite,
    clip: SpriteClip,
    baseSize: number,
    profile: EffectLightProfile,
    light: Phaser.GameObjects.Light | null,
    restart = false,
  ): void {
    this.effectTimers.get(effect)?.remove();
    this.effectTimers.delete(effect);
    this.playClip(effect, clip, baseSize, {
      restart,
      onFrame: frameIndex => {
        if (light) light.setIntensity(profile.intensity * (1 - frameIndex / Math.max(1, clip.frames.length - 1) * 0.45));
      },
    });
    if (clip.frames.length === 1) {
      const timer = this.scene!.time.delayedCall(clip.frameDurationMs, () => {
        this.effectTimers.delete(effect);
        this.finishEffect(effect, light, [...this.keyedEffects].find(([, record]) => record.effect === effect)?.[0]);
      });
      this.effectTimers.set(effect, timer);
    }
  }

  private finishEffect(
    effect: Phaser.GameObjects.Sprite,
    light: Phaser.GameObjects.Light | null,
    key?: string,
  ): void {
    this.effectTimers.get(effect)?.remove();
    this.effectTimers.delete(effect);
    effect.destroy();
    this.activeEffects.delete(effect);
    this.playerFollowingEffects.delete(effect);
    if (key && this.keyedEffects.get(key)?.effect === effect) this.keyedEffects.delete(key);
    this.syncPlayerFollowingEffects();
    if (light) {
      this.scene?.lights.removeLight(light);
      this.activeEffectLights.delete(light);
      this.updateEffectLightDataset();
    }
  }

  private syncPlayerFollowingEffects(): void {
    for (const [effect, light] of this.playerFollowingEffects) {
      effect.setPosition(this.currentPlayer.x, this.currentPlayer.y);
      if (light) {
        light.x = this.currentPlayer.x;
        light.y = this.currentPlayer.y;
      }
    }
    this.setHostData("followingEffects", String(this.playerFollowingEffects.size));
    if (this.playerFollowingEffects.size === 0) {
      delete this.host.dataset.followingEffectX;
      delete this.host.dataset.followingEffectY;
      return;
    }
    this.setHostData("followingEffectX", String(Math.round(this.currentPlayer.x)));
    this.setHostData("followingEffectY", String(Math.round(this.currentPlayer.y)));
  }

  setCameraRoom(room: GraphNode | null, immediate = false): void {
    const bossRoom = room?.isBossArena ? room : null;
    const nextRoomId = bossRoom?.id ?? null;
    this.cameraRoom = bossRoom;
    if (!immediate && nextRoomId === this.cameraRoomId) return;
    this.cameraRoomId = nextRoomId;
    this.applyCameraMode(immediate);
  }

  setCameraTarget(position: Point, immediate = false): void {
    if (
      !immediate &&
      this.cameraTarget &&
      this.currentCameraTarget.x === position.x &&
      this.currentCameraTarget.y === position.y
    ) return;
    this.currentCameraTarget = { ...position };
    if (!this.scene) return;
    this.cameraTarget ??= this.scene.add.container(position.x, position.y);
    this.cameraTarget.setPosition(position.x, position.y);
    if (immediate && !this.cameraRoom) this.scene.cameras.main.centerOn(position.x, position.y);
  }

  private applyCameraMode(immediate: boolean): void {
    const camera = this.scene?.cameras.main;
    if (!camera || !this.player) return;
    camera.resetFX();
    this.setCameraTarget(this.currentCameraTarget);
    camera.startFollow(this.cameraTarget!, false, CAMERA_FOLLOW_LERP, CAMERA_FOLLOW_LERP);
    camera.setDeadzone();
    const zoom = (this.cameraRoom ? BOSS_CAMERA_SCALE : CAMERA_SCALE) * this.cameraScaleFactor();
    if (immediate) {
      camera.setZoom(zoom);
      if (!this.cameraRoom) camera.centerOn(this.currentCameraTarget.x, this.currentCameraTarget.y);
    } else {
      camera.zoomTo(zoom, CAMERA_TRANSITION_MS, "Sine.easeInOut", true);
    }
  }

  private cameraScaleFactor(): number {
    return this.renderDpr * (this.mobileLayout.matches ? MOBILE_CAMERA_SCALE : 1);
  }

  private refreshCameraForResize(): void {
    const camera = this.scene?.cameras.main;
    if (!camera) return;
    if (this.cameraRoom) {
      this.applyCameraMode(true);
      return;
    }
    const zoom = CAMERA_SCALE * this.cameraScaleFactor();
    if (Math.abs(camera.zoom - zoom) > 1e-3) camera.setZoom(zoom);
  }

  worldPointAt(clientX: number, clientY: number): Point | null {
    const bounds = this.host.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return null;
    const camera = this.scene?.cameras.main;
    if (!camera) {
      return {
        x: this.currentPlayer.x + (clientX - bounds.left - bounds.width / 2) / CAMERA_SCALE,
        y: this.currentPlayer.y + (clientY - bounds.top - bounds.height / 2) / CAMERA_SCALE,
      };
    }
    const x = (clientX - bounds.left) * camera.width / bounds.width;
    const y = (clientY - bounds.top) * camera.height / bounds.height;
    const point = camera.getWorldPoint(x, y);
    return { x: point.x, y: point.y };
  }

  cameraState(): { x: number; y: number; zoom: number; bossRoomId: number | null } | null {
    const camera = this.scene?.cameras.main;
    if (!camera) return null;
    return {
      x: camera.midPoint.x,
      y: camera.midPoint.y,
      zoom: camera.zoom / this.renderDpr,
      bossRoomId: this.cameraRoomId,
    };
  }

  viewportSize(): { width: number; height: number } {
    return { width: Math.max(1, this.host.clientWidth), height: Math.max(1, this.host.clientHeight) };
  }

  isWithinMonsterActivityRange(x: number, y: number, screens = 2): boolean {
    const view = this.scene?.cameras.main.worldView;
    if (!view) return true;
    return (
      x >= view.x - view.width * screens &&
      x <= view.x + view.width * (screens + 1) &&
      y >= view.y - view.height * screens &&
      y <= view.y + view.height * (screens + 1)
    );
  }

  /** One screen width in world units; the radius within which monsters notice the player. */
  monsterAggroRadius(): number {
    const view = this.scene?.cameras.main.worldView;
    return view ? view.width : Infinity;
  }

  private destroyAll(objects: Phaser.GameObjects.Container[]): void {
    for (const object of objects) object.destroy(true);
    objects.length = 0;
  }

  private destroyPortalObjects(): void {
    for (const object of this.portals.values()) object.destroy(true);
    this.portals.clear();
    this.destroyLights(this.portalAuras);
  }
}

import { fetchHtml, normalizeUrl } from "./api/fetch-html";
import {
  playButtonClick,
  playWelcomeAmbient,
  startInterfaceTextLoop,
  startLoadingElevator,
  stopAllMusic,
  stopInterfaceTextLoop,
  stopLoadingElevator,
} from "./audio/sfx";
import {
  BOSS_FIGHT_DOOR_ENTRY_DISTANCE,
  LOOT_ASSETS,
  MAX_NODES,
  MOBILE_LAYOUT_QUERY,
  PLAYER_DEFAULT_ASSETS,
  WEAPON_ASSETS,
} from "./config";
import {
  bossChargeCooldown,
  bossChargeDuration,
  bossChargeSpeedMultiplier,
  bossRangedMovement,
  bossRingCooldown,
  bossRingProjectiles,
  bossStage,
  bossStageCooldown,
  bossSummonCooldown,
  bossSummonCount,
  bossTeleportCooldown,
  bossTeleportDestination,
  bossVolleyProjectiles,
  hy4RingCooldown,
  kimiSpiralCooldown,
  type BossStage,
} from "./domain/boss-attacks";
import { arenaCleared } from "./domain/arena-encounter";
import { artDebugLevel, type AuthoredRooms } from "./domain/authored-rooms";
import { worldPoint } from "./domain/object-geometry";
import {
  bumpsVendingMachine, purchaseVendingItem, touchingVendingMachine,
  vendingLootPosition, vendingPrice, vendingWreck, VENDING_DEPLETION_DELAY_MS, VENDING_PRODUCTS,
} from "./domain/vending";
import { signageFontForUrl } from "./domain/level-style";
import {
  actorAimDirection,
  actorCollisionCenter,
  actorProjectileOrigin,
  applyObstacleDamage,
  barrelExplosionTargets,
  bossCrushedScenery,
  energyDashPower,
  enemyVolleyProjectiles,
  meleeBlockingScenery,
  monsterAttackIsReady,
  MONSTER_ATTACK_WARMUP_MS,
  monsterEngagementRange,
  monsterMeleeRange,
  monsterWithinAggroRange,
  projectileHitsCircle,
  projectileHitsDecoration,
  revealedHomingTargets,
  sceneryBlocksProjectiles,
  steerDashDirection,
  steerPlayerBullet,
  visiblePlayerHitPoint,
} from "./domain/combat";
import { beginCrowdDetour, continueCrowdDetour } from "./domain/crowd-navigation";
import { connectedRoomAdjacency, corridorJunctions, type CorridorJunction } from "./domain/corridor-junctions";
import { discoveriesAtPoint, scriptDoorAmbush } from "./domain/discovery";
import { arenaEntrances, isNearArenaEntrance, playerBeyondArenaDoors } from "./domain/arena-entrances";
import { FloorGeometry } from "./domain/floor-geometry";
import {
  distanceSquared,
  footprintMoveIsClear,
  footprintsOverlap,
  pointInCorridor,
  roomContainingFloorPoint,
  slideAlongObstacles,
  type EllipseObstacle,
} from "./domain/geometry";
import {
  buildDecorations as createDecorations,
  buildInteractiveObjects as createInteractiveObjects,
  buildMonsters as createMonsters,
  buildSceneryDrops as createSceneryDrops,
  bossLootDrops,
  bonusLootDrop,
  monsterLootDropKindForSeed,
  monsterSpecForBossSummon,
  monsterSpecForSceneryAmbush,
  monsterSpecForSpawner,
  rewardPedestalForRoom,
  ROOM_AMBUSH_TRIGGER_RADIUS,
  sceneryAmbushOutcome,
  sceneryAmbushPowerupDrop,
} from "./domain/generation";
import { approachRoomSecurityDoor, buildSecurityDoors, corridorDoorDistance, isSecurityDoor, securityDoorCanSeal,
  SECURITY_DOOR_RADIUS, type SecurityDoor } from "./domain/corridor-encounters";
import { contentPagesForRoom, domToGraph } from "./domain/graph";
import { layoutOrthogonal } from "./domain/layout";
import { advanceMonsterStatuses, applyBulletStatuses, monsterMovementSpeed, stunMonster } from "./domain/monster-status";
import { chooseReachablePath, FailedPathCache, hasClearRouteTo, monsterEscapeStep, monsterPathSearchIsDue, PathSearchBudget, SharedPathCache, walkableApproachPoint, walkableSegment } from "./domain/pathfinding";
import { closestPortalWithUrl, entryPortalFor, hasBlockingPortalMonsters, initialPlayerPosition, LUCKY_PORTAL_LABEL, LUCKY_PORTAL_URL, updatePortalAvailability, updatePortalContacts } from "./domain/portals";
import { scoreForRun, timedShieldState, type LootInventory } from "./domain/scoring";
import {
  bailoutDurationMs, collectPowerup, createPlayerState, criticalBulletDamage, extraProjectiles,
  playerAttackDamage, powerupForSeed, POWERUP_DEFINITIONS,
  ramPerPickup, receivedPlayerDamage, regeneratePlayer, resourcesAfterShot,
  type PlayerState,
} from "./domain/powerups";
import { forSpatialCells, indexMonsterHitboxes, monsterBlockingRadii, monsterCollisionCandidates, MonsterFootprintIndex, spatialCellKey } from "./domain/spatial";
import { buildWallFootprints, ellipseOverlapsWall, securityDoorAimPoint, securityDoorLeafFootprint, wallBlocksSegment, wallHitboxes,
  wallHitBySegment, wallOverlapsEllipse, wallSafeProjectileOrigin, WallRectIndex, type WallRect } from "./domain/wall-collision";
import {
  BARREL_EXPLOSION_DAMAGE,
  BOSS_DEFINITIONS,
  CRYSTAL_INVULNERABILITY_BLINK_START_MS,
  DEFAULT_BULLET_SPEC,
  ENERGY_DASH_GRACE_MS,
  ENERGY_DASH_SPEED,
  ENERGY_DASH_STUN_DURATION_MS,
  ENERGY_DASH_TURN_RATE,
  GLM_HUNTER_ATTACKS,
  LOOT_DEFINITIONS,
  MAX_ACTOR_FOOTPRINT,
  PLAYER_DAMAGE_INVULNERABILITY_MS,
  PLAYER_SPEC,
  WEAPON_PICKUP_DEFINITIONS,
  WORLD_GEOMETRY,
} from "./domain/world-specs";
import {
  DEFAULT_WEAPON,
  projectilesForWeapon,
  replenishWeaponAmmo,
  weaponForKind,
  weaponForMonster,
} from "./domain/weapons";
import type { PhaserRenderer } from "./render/phaser-renderer";
import type { WelcomeSceneHandle } from "./render/welcome-scene";
import { supportedMaxLights } from "./render/light-capacity";
import { minimapVisibilityForPlayer, MinimapRenderer, type MinimapVisibility } from "./render/minimap";
import { loadLightDetail, storeLightDetail, type LightDetail } from "./render/light-detail";
import { loadHighScores, rankHighScore, storeHighScores } from "./storage/high-scores";
import type {
  Bullet,
  BulletStyle,
  Decoration,
  EllipseRadii,
  DungeonGraph,
  DungeonLayout,
  GraphNode,
  HighScore,
  LayoutLink,
  LoadPageOptions,
  LootItem,
  Monster,
  MonsterState,
  ObstacleState,
  PlayerDirection,
  PowerupKind,
  Point,
  RunStats,
  SpriteDirection,
  Stair,
  WeaponSpec,
  WeaponKind,
} from "./types";
import { requireElement } from "./ui/elements";
import { hudBarRatioChanged } from "./ui/hud-bar";
import { renderPowerupInventory } from "./ui/powerup-inventory";
import { isMobileDevice, requestMobileFullscreen } from "./ui/fullscreen";
import { createThoughtPicker } from "./ui/loading-texts";
import { setupWelcomePrompt, type WelcomePromptHandle } from "./ui/welcome-prompt";

const DEBUG_MODE = import.meta.env.VITE_DEBUG === "true";
const ART_DEBUG = import.meta.env.VITE_ART_DEBUG === "true"
  || new URLSearchParams(window.location.search).has("art-debug");
const MONSTERS_ENABLED = import.meta.env.VITE_NO_MONSTERS !== "true";
const PLAYER_MAX_HP = DEBUG_MODE ? 1_000 : PLAYER_SPEC.maxHp;

const gameViewport = requireElement<HTMLElement>("#gameViewport");
const gameCanvasHost = requireElement<HTMLElement>("#gameCanvas");
const debugFps = requireElement<HTMLElement>("#debugFps");
debugFps.hidden = !DEBUG_MODE;
const moveStick = requireElement<HTMLElement>("#moveStick");
const aimStick = requireElement<HTMLElement>("#aimStick");
const bailoutButton = requireElement<HTMLButtonElement>("#bailoutButton");
const captureButton = requireElement<HTMLButtonElement>("#captureButton");
gameCanvasHost.dataset.debugMode = String(DEBUG_MODE);
gameCanvasHost.dataset.monstersEnabled = String(MONSTERS_ENABLED);
gameCanvasHost.dataset.playerMaxHp = String(PLAYER_MAX_HP);
let renderer!: PhaserRenderer;
const linkMenu = requireElement<HTMLDivElement>("#linkMenu");
const contentBrowserEl = requireElement<HTMLElement>("#contentBrowser");
const portalPreviewEl = requireElement<HTMLElement>("#portalPreview");
const portalPreviewUrlEl = requireElement<HTMLElement>("#portalPreviewUrl");
const vendingPreviewEl = requireElement<HTMLElement>("#vendingPreview");
const CONTENT_BROWSER_RADIUS = 112;
const PORTAL_PREVIEW_RADIUS = 112;
let visibleContentPointId: string | null = null;
let visiblePortalId: string | null = null;

const welcomeScreen = requireElement<HTMLDivElement>("#welcomeScreen");
const welcomeForm = requireElement<HTMLFormElement>("#welcomeForm");
const welcomeUrlInput = requireElement<HTMLInputElement>("#welcomeUrlInput");
const luckyButton = requireElement<HTMLButtonElement>("#luckyButton");
const welcomePromptBody = requireElement<HTMLElement>("#welcomePromptBody");
const gameUi = requireElement<HTMLDivElement>("#gameUi");
const bossHud = requireElement<HTMLElement>("#bossHud");
const bossHudName = requireElement<HTMLElement>("#bossHudName");
const bossHudHealth = requireElement<HTMLElement>("#bossHudHealth");
const bossHudHealthFill = requireElement<HTMLElement>("#bossHudHealthFill");

const loginLayout = requireElement<HTMLDivElement>("#loginLayout");
const loginPanel = requireElement<HTMLElement>(".login-layout .login-panel");
const welcomeSceneHost = requireElement<HTMLElement>("#welcomeScene");
const promptLayout = requireElement<HTMLDivElement>("#promptLayout");
const loginForm = requireElement<HTMLFormElement>("#loginForm");
const settingsButton = requireElement<HTMLButtonElement>("#settingsButton");
const settingsDialog = requireElement<HTMLDialogElement>("#settingsDialog");
const settingsCloseButton = requireElement<HTMLButtonElement>("#settingsCloseButton");
const settingsForm = requireElement<HTMLFormElement>("#settingsForm");
const lightDetailSelect = requireElement<HTMLSelectElement>("#lightDetailSelect");
let lightDetail: LightDetail = loadLightDetail(supportedMaxLights());
lightDetailSelect.value = lightDetail;
const loginFields = [
  requireElement<HTMLInputElement>("#loginUsername"),
  requireElement<HTMLInputElement>("#loginPassword"),
];

let welcomePrompt: WelcomePromptHandle | null = null;
let welcomeSessionStarted = false;
let welcomeScene: WelcomeSceneHandle | null = null;
let welcomeSceneInitialized = false;
let loginTransitioning = false;

// The holographic "inside the machine" room that sits behind the sign-in
// panel. It is loaded lazily so three.js never lands in the game bundle.
// Keep the DOM form hidden until the scene takes over (it paints the form
// into the screen texture), so the plain form cannot flash on first paint.
welcomeScreen.classList.add("scene-form");

async function initWelcomeScene(): Promise<void> {
  if (welcomeSceneInitialized) return;
  welcomeSceneInitialized = true;
  const canvas = requireElement<HTMLCanvasElement>("#welcomeSceneCanvas");
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  try {
    const { createWelcomeScene } = await import("./render/welcome-scene");
    welcomeScene = createWelcomeScene({
      canvas,
      formElement: loginPanel,
      lowQuality: isMobileDevice(),
      reduceMotion,
    });
  } catch {
    welcomeScene = null;
  }
  // WebGL unavailable: fall back to the plain, fully visible DOM form.
  if (!welcomeScene) welcomeScreen.classList.remove("scene-form");
}

// The art-debug floor boots straight into the game, so the holographic sign-in
// room never shows; skipping it keeps its 3D render loop from competing with
// the game renderer while the art floor's assets load.
if (!ART_DEBUG) void initWelcomeScene();

// The welcome screen (login panel first) fades in once fonts and images have
// settled, so early interactions do not hit mid-layout elements.
const imagesReady = Promise.all(
  Array.from(document.images, (img) =>
    img.complete
      ? Promise.resolve()
      : new Promise<void>((resolve) => {
        img.addEventListener("load", () => resolve(), { once: true });
        img.addEventListener("error", () => resolve(), { once: true });
      }),
  ),
);
void Promise.race([
  Promise.all([document.fonts?.ready ?? Promise.resolve(), imagesReady]),
  new Promise<void>((resolve) => window.setTimeout(resolve, 1200)),
]).then(() => {
  welcomeScreen.classList.add("welcome-ready");
});

const sideMinimapCanvas = requireElement<HTMLCanvasElement>("#sideMinimapCanvas");
const minimapRenderer = new MinimapRenderer(sideMinimapCanvas);
let minimapVisibilityLayout: DungeonLayout | null = null;
let minimapVisibilityKey = "";
let minimapVisibility: MinimapVisibility;
const sideFloorLabelEl = requireElement<HTMLElement>("#sideFloorLabel");

let currentRequest = 0;
let currentPageUrl: string | null = null;
let currentStateId: string | null = null;
let runStartUrl: string | null = null;
let gameStarted = false;
let initialFloorPortalIntroPending = true;
const portalActivationAnnouncedLevels = new Set<string>();
const navigationHistory: string[] = [];
const navigationReturnRooms: Array<number | null> = [];

let currentLayout: DungeonLayout | null = null;
let currentLinksById = new Map<string, LayoutLink>();
let currentCorridorJunctions: CorridorJunction[] = [];
let currentGraph: DungeonGraph | null = null;
let currentAuthoredRooms: AuthoredRooms | null = null;
interface FloorSnapshot {
  graph: DungeonGraph;
  layout: DungeonLayout;
  url: string;
}
const floorSnapshots = new Map<string, FloorSnapshot>();
let currentRoomsById = new Map<number, GraphNode>();
let currentStairs: Stair[] = [];
let currentLoot: LootItem[] = [];
let currentMonsters: Monster[] = [];
let currentDecorations: Decoration[] = [];
let currentVendingMachines: Decoration[] = [];
let currentSpawners: Decoration[] = [];
const currentRoomAmbushProps = new Map<number, Decoration[]>();
let currentSecurityDoors = new Map<string, SecurityDoor>();
let closedSecurityLeaves = new WallRectIndex([]);
let closedSecurityLeavesByRoom = new Map<number, WallRect[]>();
let closedSecurityLeavesByLink = new Map<string, WallRect[]>();
let currentArenaEntrances: Point[] = [];
let currentArenaDoorsByRoom = new Map<number, Point[]>();
const vendingContacts = new Map<string, number>();
const destroyedObstaclesByPage = new Map<string, Map<string, ObstacleState>>();
let visitedRooms = new Set<number>();
let visitedCorridors = new Set<string>();
const discoveredCorridorsByPage = new Map<string, Set<string>>();
let roomRoutingDirty = true;
let nextRoomTowardPlayer = new Map<number, number>();
let floorGeometry: FloorGeometry | null = null;
let wallFootprints = new WallRectIndex([]);
let staticWallFootprints: WallRect[] = [];
let wallProjectileHitboxes = new WallRectIndex([]);
let obstacleCells = new Map<string, Set<Decoration>>();
let sceneryHitboxCells = new Map<string, Set<Decoration>>();
let monsterCells = new Map<string, Set<Monster>>();
const monsterFootprintIndex = new MonsterFootprintIndex();
const failedMonsterPaths = new FailedPathCache();
let monsterAggroRadiusOverride: number | null = null;
const sharedMonsterPaths = new SharedPathCache();
const monsterPathSearchBudget = new PathSearchBudget();
interface MonsterPathPlanningStats {
  attempts: number;
  searches: number;
  budgetDenials: number;
  approachScans: number;
}
let monsterPathPlanningStats: MonsterPathPlanningStats | null = null;
const crowdApproaches = new WeakMap<Monster, { point: Point; player: Point; roomId: number | null; retryAt: number }>();
const MONSTER_PATH_REFRESH_MS = 600;
const discoveredRoomsByPage = new Map<string, Set<number>>();
const monsterStatesByPage = new Map<string, Map<string, MonsterState>>();

let currentRoomId: number | null = null;
let player: Point = { x: 0, y: 0 };
let playerFacing: Point = { x: 0, y: -1 };
let playerState = createPlayerState(isMobileDevice(), PLAYER_MAX_HP);
let playerAlive = true;
let playerInvulnerable = false;
let crystalInvulnerableUntil = 0;
let crystalShieldSoundActive = false;
let playerDamageInvulnerableUntil = 0;
let energyDash: {
  dirX: number;
  dirY: number;
  traveled: number;
  maxDistance: number;
  damage: number;
  hitTargets: Set<string>;
  playerInvulnerableBefore: boolean;
} | null = null;
let lastPlayerShotAt = -Infinity;
let currentWeapon: WeaponSpec = { ...DEFAULT_WEAPON };
let currentWeaponAmmo: number | null = null;
let weaponShotSequence = 0;

let bullets: Bullet[] = [];
const extraLootByPage = new Map<string, LootItem[]>();
const extraLootSerialByPage = new Map<string, number>();
let lastDroppedWeapon: LootItem | null = null;
let queuedLootDrops: LootItem[] = [];
const temporarilyBlockedLoot = new Set<string>();

const GAME_TICK_INTERVAL_MS = 1_000 / 120;
let gameAnimationFrame: number | null = null;
let lastGameTick: number | null = null;
let nextGameTick: number | null = null;
let lastPlayerInputFrameAt: number | null = null;
let fpsSampleStart: number | null = null;
let fpsSampleFrames = 0;
let tickSampleCount = 0;
let tickSampleTotalMs = 0;
let updateSampleCount = 0;
let updateSampleTotalMs = 0;
let renderSampleCount = 0;
let renderSampleTotalMs = 0;
let betweenFrameSampleCount = 0;
let betweenFrameSampleTotalMs = 0;
let gameLoopSuspended = false;

const lootInventory: LootInventory = { credits: 0, crystals: 0, cores: 0, energy: 0, medkits: 0 };
const collectedLoot = new Set<string>();

const runStats: RunStats = {
  kills: 0,
  fastKills: 0,
  slowKills: 0,
  sentryKills: 0,
  bossKills: 0,
  shotsFired: 0
};

let playerSpriteAnimationToken = 0;
let playerMoving = false;
let playerShooting = false;
let currentPlayerSpriteAsset = PLAYER_DEFAULT_ASSETS.up;
let primaryPointerDown = false;
let queuedPlayerShot = false;
let pointerInViewport = false;
let pointerClientPosition: Point | null = null;
let playerAimDirty = false;
let lastAimCamera: Point | null = null;
let portalTransitioning = false;
let teleportPauseActive = false;
const portalContacts = new Set<string>();
const PORTAL_INTRO_DURATION_MS = 2_000;
const PORTAL_INTRO_SOUND_DELAY_MS = 1_000;
let portalIntroTimer: number | null = null;
let portalIntroSoundTimer: number | null = null;
const PORTAL_ACTIVATION_SOUND_DELAY_MS = 1_000;
let portalActivationSoundTimer: number | null = null;

function setTeleportPaused(active: boolean): void {
  teleportPauseActive = active;
  if (active) {
    queuedPlayerShot = false;
    hideVendingPreview();
  }
  gameCanvasHost.dataset.gamePaused = String(active);
}
const heldMovementKeys = new Set<string>();

const killsCountEl = document.querySelector<HTMLElement>("#killsCount");
const hudHealthFillEl = requireElement<HTMLElement>("#hudHealthFill");
const creditCountEl = requireElement<HTMLElement>("#creditCount");
const crystalCountEl = requireElement<HTMLElement>("#crystalCount");
const powerupInventoryEl = requireElement<HTMLElement>("#powerupInventory");
const hudEnergyFillEl = requireElement<HTMLElement>("#hudEnergyFill");
const weaponNameEl = requireElement<HTMLElement>("#weaponName");
const hudAmmoFillEl = requireElement<HTMLElement>("#hudAmmoFill");
const weaponHudIconEl = requireElement<HTMLImageElement>("#weaponHudIcon");
const hudHealthFillMiniEl = requireElement<HTMLElement>("#hudHealthFillMini");
const hudEnergyFillMiniEl = requireElement<HTMLElement>("#hudEnergyFillMini");
const hudAmmoFillMiniEl = requireElement<HTMLElement>("#hudAmmoFillMini");
const creditCountMiniEl = requireElement<HTMLElement>("#creditCountMini");
const crystalCountMiniEl = requireElement<HTMLElement>("#crystalCountMini");
const powerupInventoryMiniEl = requireElement<HTMLElement>("#powerupInventoryMini");
const rightHud = requireElement<HTMLElement>("#rightHud");

const deathModal = requireElement<HTMLDivElement>("#deathModal");
const deathScoreEl = requireElement<HTMLElement>("#deathScore");
const newHighScoreEl = requireElement<HTMLElement>("#newHighScore");
const deathKillsEl = requireElement<HTMLElement>("#deathKills");
const deathFastKillsEl = requireElement<HTMLElement>("#deathFastKills");
const deathSlowKillsEl = requireElement<HTMLElement>("#deathSlowKills");
const deathSentryKillsEl = requireElement<HTMLElement>("#deathSentryKills");
const deathBossKillsEl = requireElement<HTMLElement>("#deathBossKills");
const deathShotsEl = requireElement<HTMLElement>("#deathShots");
const deathLootCreditsEl = requireElement<HTMLElement>("#deathLootCredits");
const deathLootCrystalsEl = requireElement<HTMLElement>("#deathLootCrystals");
const deathPowerupInventoryEl = requireElement<HTMLElement>("#deathPowerupInventory");
const highScoreRowsEl = requireElement<HTMLTableSectionElement>("#highScoreRows");
const restartButton = requireElement<HTMLButtonElement>("#restartButton");
const deathWelcomeButton = requireElement<HTMLButtonElement>("#deathWelcomeButton");

const urlBar = requireElement<HTMLDivElement>("#urlBar");
const urlBarText = requireElement<HTMLElement>("#urlBarText");

const fetchErrorModal = requireElement<HTMLDivElement>("#fetchErrorModal");
const fetchErrorMessageEl = requireElement<HTMLElement>("#fetchErrorMessage");
const fetchErrorDetailEl = requireElement<HTMLElement>("#fetchErrorDetail");
const fetchErrorDismissButton = requireElement<HTMLButtonElement>("#fetchErrorDismissButton");

function setStatus(message: string, isError = false): void {
  if (isError) {
    console.error(`[WebCrawl] ${message}`);
  } else {
    console.log(`[WebCrawl] ${message}`);
  }
}

const URL_BAR_MAX_LENGTH = 64;

function elideUrl(url: string): string {
  if (url.length <= URL_BAR_MAX_LENGTH) return url;
  const head = Math.ceil((URL_BAR_MAX_LENGTH - 1) / 2);
  const tail = Math.floor((URL_BAR_MAX_LENGTH - 1) / 2);
  return `${url.slice(0, head)}…${url.slice(url.length - tail)}`;
}

function updateUrlBar(): void {
  if (!currentPageUrl) return;
  urlBar.hidden = false;
  urlBarText.textContent = elideUrl(currentPageUrl);
  urlBar.title = currentPageUrl;
}

function hideLinkMenu(): void {
  linkMenu.hidden = true;
  linkMenu.replaceChildren();
}

let dismissedContentPointId: string | null = null;

function dismissContentBrowser(): void {
  dismissedContentPointId = visibleContentPointId;
  contentBrowserEl.hidden = true;
}

function hideContentBrowser(): void {
  contentBrowserEl.hidden = true;
  visibleContentPointId = null;
  dismissedContentPointId = null;
}

function hidePortalPreview(): void {
  portalPreviewEl.hidden = true;
  visiblePortalId = null;
}

function renderPortalPreview(): void {
  const closest = closestPortalWithUrl(
    currentStairs.filter(stair => visitedRooms.has(stair.roomId)),
    player,
    PORTAL_PREVIEW_RADIUS,
  );
  if (!closest) {
    hidePortalPreview();
    return;
  }
  if (visiblePortalId !== closest.id) {
    portalPreviewUrlEl.textContent = closest.url === LUCKY_PORTAL_URL ? LUCKY_PORTAL_LABEL : closest.url;
    visiblePortalId = closest.id;
  }
  portalPreviewEl.hidden = false;
}

function hideVendingPreview(): void {
  vendingPreviewEl.hidden = true;
}

function renderVendingPreview(): void {
  if (gameUi.hidden || !playerAlive || teleportPauseActive) {
    hideVendingPreview();
    return;
  }
  let closest: Decoration | null = null;
  let closestDistance = PORTAL_PREVIEW_RADIUS * PORTAL_PREVIEW_RADIUS;
  for (const item of currentVendingMachines) {
    if (!item.vendingKind || item.destroyed || !item.vendingRemaining || !visitedRooms.has(item.roomId)) continue;
    const distance = distanceSquared(player, item);
    if (distance <= closestDistance) {
      closest = item;
      closestDistance = distance;
    }
  }
  if (!closest?.vendingKind) {
    hideVendingPreview();
    return;
  }
  const price = `$${vendingPrice(closest.vendingKind, floorNumber())}`;
  if (vendingPreviewEl.textContent !== price) vendingPreviewEl.textContent = price;
  // Stack above a nearby portal's popup when both are visible.
  const portalHeight = portalPreviewEl.hidden ? 0 : portalPreviewEl.getBoundingClientRect().height + 8;
  vendingPreviewEl.style.setProperty("--portal-preview-height", `${portalHeight}px`);
  vendingPreviewEl.hidden = false;
}

function renderContentBrowser(): void {
  const point = currentDecorations.find(item =>
    item.contentPoint &&
    !item.destroyed &&
    item.contentEnabled &&
    distanceSquared(player, item) <= CONTENT_BROWSER_RADIUS * CONTENT_BROWSER_RADIUS
  );
  const room = point ? currentRoomsById.get(point.roomId) : undefined;
  if (!point || !room) {
    hideContentBrowser();
    return;
  }
  if (visibleContentPointId === point.id) {
    if (dismissedContentPointId !== point.id) contentBrowserEl.hidden = false;
    return;
  }

  const closeButton = document.createElement("button");
  closeButton.type = "button";
  closeButton.className = "content-browser-close";
  closeButton.setAttribute("aria-label", "Close recovered content");
  closeButton.textContent = "×";

  const heading = document.createElement("h2");
  heading.textContent = room.floorLabel;
  const content = document.createElement("div");
  content.className = "content-browser-body";
  const pages = contentPagesForRoom(room, currentLayout?.nodes);
  const navigation = document.createElement("nav");
  navigation.className = "content-browser-pages";
  const previous = document.createElement("button");
  previous.type = "button";
  previous.textContent = "Previous";
  const status = document.createElement("span");
  const next = document.createElement("button");
  next.type = "button";
  next.textContent = "Next";
  let page = 0;
  const showPage = (): void => {
    // Chunks use the same fixed allowlist as the old contentHtml preview.
    content.innerHTML = pages[page]?.html ?? "<p>No readable content in this section.</p>";
    for (const image of content.querySelectorAll("img")) {
      const showUnavailableImage = (): void => {
        if (!image.parentElement) return;
        const fallback = document.createElement("p");
        const source = document.createElement("a");
        source.href = image.src;
        source.target = "_blank";
        source.rel = "noopener noreferrer";
        source.textContent = image.alt.trim() || image.src;
        fallback.append("Image unavailable: ", source);
        image.replaceWith(fallback);
      };
      image.addEventListener("error", showUnavailableImage, { once: true });
      if (image.complete && image.naturalWidth === 0) showUnavailableImage();
    }
    status.textContent = `${pages[page]?.label ?? room.floorLabel} · ${page + 1}/${Math.max(1, pages.length)}`;
    previous.disabled = page === 0;
    next.disabled = page >= pages.length - 1;
  };
  previous.addEventListener("click", () => { page -= 1; showPage(); });
  next.addEventListener("click", () => { page += 1; showPage(); });
  navigation.append(previous, status, next);
  navigation.hidden = pages.length <= 1;
  showPage();
  closeButton.addEventListener("click", dismissContentBrowser);
  contentBrowserEl.replaceChildren(closeButton, heading, content, navigation);
  contentBrowserEl.hidden = false;
  visibleContentPointId = point.id;
  dismissedContentPointId = null;
}

async function navigateTo(url: string, returnRoomId = currentRoomId): Promise<void> {
  hideLinkMenu();
  if (url === LUCKY_PORTAL_URL) {
    showLoadingScreen(LUCKY_PORTAL_LABEL);
    setLoadingTask("lucky", "Picking a random page");
    url = await luckyUrl();
    completeLoadingTask("lucky");
  }
  const nextStateId = stateIdForPage(url, floorNumber() + 1);
  return loadPage(url, {
    pushCurrent: true,
    returnRoomId,
    stateId: nextStateId,
  });
}

function goBack(): Promise<void> {
  const previous = navigationHistory[navigationHistory.length - 1];
  if (!previous) return Promise.resolve();

  const returnRoomId =
    navigationReturnRooms[navigationReturnRooms.length - 1] ?? null;

  hideLinkMenu();
  const previousStateId = stateIdForPage(previous, Math.max(1, floorNumber() - 1));
  return loadPage(previous, {
    popBack: true,
    spawnRoomId: returnRoomId,
    stateId: previousStateId,
  });
}

document.addEventListener("click", (event) => {
  if (event.target instanceof Node && !linkMenu.contains(event.target)) hideLinkMenu();
});

function roomContainingPoint(x: number, y: number): GraphNode | null {
  if (!currentLayout) return null;
  return roomContainingFloorPoint(currentLayout.nodes, { x, y });
}

function updateFogOfWar(): void {
  renderer.setFog(visitedRooms, visitedCorridors);

  if (!gameUi.hidden) {
    updateHudPanels();
  }
}

function markVisited(room: GraphNode | null): void {
  if (!room || visitedRooms.has(room.id)) return;

  visitedRooms.add(room.id);
  sharedMonsterPaths.clear();
  roomRoutingDirty = true;

  if (currentPageUrl) {
    discoveredRoomsByPage.set(currentStateId ?? currentPageUrl, new Set(visitedRooms));
  }

  updateFogOfWar();
  activateMonstersInRoom(room.id);
  renderDecorations();
  updateFloorPortals();
  renderInteractiveObjects();
}

function revealRoomsFromCorridor(x: number, y: number): void {
  if (!currentLayout) return;
  const discovery = discoveriesAtPoint(currentLayout, currentCorridorJunctions, { x, y }, visitedRooms, visitedCorridors);
  const ambush = scriptDoorAmbush(currentLayout, currentCorridorJunctions, visitedRooms, visitedCorridors, discovery);
  const rooms = [...new Map([...discovery.rooms, ...(ambush?.rooms ?? [])].map(room => [room.id, room])).values()]
    .filter(room => !visitedRooms.has(room.id));
  const corridors = [...new Set([...discovery.corridors, ...(ambush?.corridors ?? [])])]
    .filter(id => !visitedCorridors.has(id));
  if (!rooms.length && !corridors.length) return;

  for (const id of corridors) visitedCorridors.add(id);
  for (const room of rooms) visitedRooms.add(room.id);
  if (rooms.length) {
    sharedMonsterPaths.clear();
    roomRoutingDirty = true;
    if (currentPageUrl) discoveredRoomsByPage.set(currentStateId ?? currentPageUrl, new Set(visitedRooms));
  }
  if (corridors.length) {
    const key = currentStateId ?? currentPageUrl;
    if (key) discoveredCorridorsByPage.set(key, new Set(visitedCorridors));
  }
  updateFogOfWar();
  if (ambush) renderer.playScriptAlertSound();
  const revealedRooms = new Set(rooms.map(room => room.id));
  const revealedCorridors = new Set(corridors);
  activateMonsters(monster => monster.spawnCorridorId
    ? revealedCorridors.has(monster.spawnCorridorId)
    : revealedRooms.has(monster.spawnRoomId) && currentRoomsById.get(monster.spawnRoomId)?.isBossArena !== true);
  if (corridors.length) updateSecurityDoors();
  if (rooms.length || currentDecorations.some(item => item.corridorId && revealedCorridors.has(item.corridorId) && !isSecurityDoor(item))) {
    renderDecorations();
  }
  const portalsChanged = updateFloorPortals();
  if (rooms.length || portalsChanged || currentLoot.some(item => item.corridorId && revealedCorridors.has(item.corridorId))) {
    renderInteractiveObjects();
  }
}

function updateCurrentRoom(): void {
  const room = roomContainingPoint(player.x, player.y);

  if (room) {
    const roomChanged = currentRoomId !== room.id;
    const alreadyVisited = visitedRooms.has(room.id);
    currentRoomId = room.id;
    gameCanvasHost.dataset.currentRoomTag = room.tag;
    if (roomChanged) roomRoutingDirty = true;
    markVisited(room);
    if (roomChanged) updateBossHud();
    if (roomChanged && alreadyVisited && !gameUi.hidden) updateHudPanels();
  }
}

function updateCameraForPlayer(immediate = false): void {
  if (immediate || mobileLayoutQuery.matches) renderer.setCameraTarget(player, immediate);
  renderer.setCameraRoom(roomContainingPoint(player.x, player.y), immediate);
}

function renderSideMinimap(): void {
  if (!currentLayout || gameUi.hidden || minimapActivityHidden) return;
  const portalsOpen = currentStairs.some(stair => stair.type === "down" && stair.enabled);
  const key = `${[...visitedRooms].join(",")}|${[...visitedCorridors].join(",")}|${playerState.powerups.map_expansion ?? 0}|${Boolean(playerState.powerups.map_radar)}|${Boolean(playerState.powerups.map_loot)}|${portalsOpen}`;
  if (minimapVisibilityLayout !== currentLayout || minimapVisibilityKey !== key) {
    minimapVisibilityLayout = currentLayout;
    minimapVisibilityKey = key;
    minimapVisibility = minimapVisibilityForPlayer(
      currentLayout, visitedRooms, playerState.powerups,
      portalsOpen, new Set(currentStairs.map(stair => stair.roomId)),
      visitedCorridors,
    );
  }
  minimapRenderer.render(currentLayout, visitedRooms, currentStairs, currentLoot, currentMonsters, player, minimapVisibility, currentVendingMachines);
}

const MINIMAP_SHOW_DELAY_MS = 1600;
const mobileLayoutQuery = window.matchMedia(MOBILE_LAYOUT_QUERY);
let minimapActivityHidden = false;
let lastPlayerActivityAt = 0;
let lastActivityPlayerPos: Point | null = null;

function updateMinimapVisibility(now: number): void {
  if (
    lastActivityPlayerPos === null ||
    player.x !== lastActivityPlayerPos.x ||
    player.y !== lastActivityPlayerPos.y
  ) {
    lastActivityPlayerPos = { x: player.x, y: player.y };
    lastPlayerActivityAt = now;
  }
  const shouldHide = mobileLayoutQuery.matches
    && lastPlayerActivityAt > 0
    && now - lastPlayerActivityAt < MINIMAP_SHOW_DELAY_MS;
  if (shouldHide === minimapActivityHidden) return;
  minimapActivityHidden = shouldHide;
  rightHud.classList.toggle("minimap-hidden", minimapActivityHidden);
}

function updateHudPanels(): void {
  const floor = navigationHistory.length + 1;
  const rooms = visitedRooms.size;

  sideFloorLabelEl.textContent = `FLOOR ${floor}`;
  gameCanvasHost.dataset.visitedRooms = String(rooms);
  gameCanvasHost.dataset.floor = String(floor);
  gameCanvasHost.dataset.kills = String(runStats.kills);
  gameCanvasHost.dataset.shotsFired = String(runStats.shotsFired);
  renderSideMinimap();
}

function floorNumber(): number {
  return navigationHistory.length + 1;
}

function stateIdForPage(url: string, floor = floorNumber()): string {
  return `${url}::floor-${floor}`;
}

function floorIdentity(pageUrl: string): string {
  return currentStateId ?? stateIdForPage(pageUrl);
}

const hudBarPulseAnimations = new WeakMap<HTMLElement, Animation>();
// Track the numeric ratio, not the rendered width: the CSSOM normalizes
// serialized percentages (e.g. "70.00000000000001%" reads back as "70%"), so a
// string comparison would report a change on every render.
const hudBarRatios = new WeakMap<HTMLElement, number>();

function updateHudBarFill(fill: HTMLElement, miniFill: HTMLElement, ratio: number): void {
  const changed = hudBarRatioChanged(hudBarRatios.get(fill), ratio);
  hudBarRatios.set(fill, ratio);
  const width = `${ratio * 100}%`;
  const reduceMotion = changed && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  for (const element of [fill, miniFill]) {
    element.style.width = width;
    if (!changed) continue;

    const track = element.parentElement;
    if (!track) continue;
    hudBarPulseAnimations.get(track)?.cancel();
    if (reduceMotion) continue;

    hudBarPulseAnimations.set(track, track.animate([
      { filter: "brightness(1)" },
      { filter: "brightness(1.65)" },
      { filter: "brightness(1)" },
    ], { duration: 380, easing: "ease-out" }));
  }
}

function updateHealthUi(): void {
  const ratio = Math.max(0, Math.min(1, playerState.hp / playerState.maxHp));
  updateHudBarFill(hudHealthFillEl, hudHealthFillMiniEl, ratio);
  hudHealthFillEl.parentElement?.classList.toggle("is-critical", ratio < 0.2);
  hudHealthFillMiniEl.parentElement?.classList.toggle("is-critical", ratio < 0.2);
  gameCanvasHost.dataset.playerHp = String(playerState.hp);
  gameCanvasHost.dataset.playerMaxHp = String(playerState.maxHp);

  renderer.setPlayer(player, playerState.hp, playerState.maxHp, currentPlayerSpriteAsset);
}

function updateWeaponUi(): void {
  weaponNameEl.textContent = currentWeapon.name;
  weaponHudIconEl.src = WEAPON_ASSETS[currentWeapon.kind];
  const ammoRatio = currentWeaponAmmo === null
    ? 1
    : Math.max(0, Math.min(1, currentWeaponAmmo / Math.max(1, currentWeapon.maxAmmo ?? currentWeaponAmmo)));
  updateHudBarFill(hudAmmoFillEl, hudAmmoFillMiniEl, ammoRatio);
  gameCanvasHost.dataset.weaponKind = currentWeapon.kind;
  gameCanvasHost.dataset.weaponAmmo = currentWeaponAmmo === null ? "infinite" : String(currentWeaponAmmo);
}

function updateLootUi(): void {
  creditCountEl.textContent = String(lootInventory.credits);
  crystalCountEl.textContent = String(lootInventory.crystals);
  creditCountMiniEl.textContent = String(lootInventory.credits);
  crystalCountMiniEl.textContent = String(lootInventory.crystals);
  renderPowerupInventory(powerupInventoryEl, playerState.powerups, playerState.powerupOrder);
  renderPowerupInventory(powerupInventoryMiniEl, playerState.powerups, playerState.powerupOrder);
  gameCanvasHost.dataset.credits = String(lootInventory.credits);
  gameCanvasHost.dataset.crystals = String(lootInventory.crystals);
  gameCanvasHost.dataset.cores = String(lootInventory.cores);
  gameCanvasHost.dataset.energyLoot = String(lootInventory.energy);
  gameCanvasHost.dataset.medkits = String(lootInventory.medkits);
  updateEnergyUi();
  updateHudPanels();
}

function updateEnergyUi(): void {
  const fill = Math.min(playerState.maxEnergy, playerState.energy);
  updateHudBarFill(hudEnergyFillEl, hudEnergyFillMiniEl, fill / playerState.maxEnergy);
  gameCanvasHost.dataset.playerMaxEnergy = String(playerState.maxEnergy);
  gameCanvasHost.dataset.energy = String(playerState.energy);
  const full = playerState.energy >= playerState.maxEnergy;
  hudEnergyFillEl.parentElement?.classList.toggle("is-full", full);
  hudEnergyFillMiniEl.parentElement?.classList.toggle("is-full", full);
}

function isPlayerInvulnerable(now = performance.now()): boolean {
  return playerInvulnerable || now < crystalInvulnerableUntil || now < playerDamageInvulnerableUntil;
}

function updatePlayerProtectionVisual(now = performance.now()): void {
  if (crystalShieldSoundActive && now >= crystalInvulnerableUntil) {
    crystalShieldSoundActive = false;
    renderer?.playInvulnerabilitySound(false);
  }
  const timedShield = timedShieldState(
    crystalInvulnerableUntil,
    now,
    CRYSTAL_INVULNERABILITY_BLINK_START_MS,
  );
  const active = playerInvulnerable || timedShield.active;
  const tintVisible = playerInvulnerable || timedShield.tintVisible;
  renderer.setPlayerProtection(active, tintVisible);
}

function activateCrystalInvulnerability(now = performance.now()): boolean {
  if (!playerAlive || lootInventory.crystals <= 0) return false;
  lootInventory.crystals -= 1;
  const durationMs = bailoutDurationMs(playerState);
  crystalInvulnerableUntil = now + durationMs;
  crystalShieldSoundActive = true;
  renderer?.playInvulnerabilitySound(true);
  updateLootUi();
  updatePlayerProtectionVisual(now);
  setStatus(`Crystal shield active for ${durationMs / 1_000} seconds.`);
  return true;
}

function equipWeapon(weapon: WeaponSpec): void {
  equipWeaponWithAmmo(weapon, weapon.maxAmmo);
}

function equipWeaponWithAmmo(weapon: WeaponSpec, ammo: number | null): void {
  currentWeapon = { ...weapon };
  playerState.ammoRegenRemainder = 0;
  playerState.regenElapsedMs.ammo_regen = 0;
  currentWeaponAmmo = weapon.maxAmmo === null || ammo === null
    ? weapon.maxAmmo
    : Math.max(0, Math.min(weapon.maxAmmo, ammo));
  weaponShotSequence = 0;
  updateWeaponUi();
}

function equipDefaultWeapon(): void {
  equipWeapon(DEFAULT_WEAPON);
}

function lootReplenishesAmmo(item: LootItem): boolean {
  return item.kind === "core";
}

function extraLootForCurrentPage(): LootItem[] {
  if (!currentPageUrl) return [];
  const key = floorIdentity(currentPageUrl);
  const items = extraLootByPage.get(key);
  if (items) return items;
  const created: LootItem[] = [];
  extraLootByPage.set(key, created);
  return created;
}

function nextExtraLootId(prefix: string): string | null {
  if (!currentPageUrl) return null;
  const key = floorIdentity(currentPageUrl);
  const serial = (extraLootSerialByPage.get(key) ?? 0) + 1;
  extraLootSerialByPage.set(key, serial);
  return `${key}::${prefix}-${serial}`;
}

function persistDroppedWeapon(weapon: WeaponSpec, ammo: number, position: Point, roomId: number): void {
  if (!currentPageUrl || weapon.maxAmmo === null || ammo <= 0) return;
  const id = nextExtraLootId(`dropped-weapon::${weapon.kind}`);
  if (!id) return;
  const dropped: LootItem = {
    id,
    roomId,
    x: position.x,
    y: position.y,
    kind: "weapon",
    weapon: { ...weapon },
    weaponAmmo: ammo,
    weaponPlacement: "floor",
  };
  const items = extraLootForCurrentPage();
  if (items.some(item => item.id === dropped.id)) return;
  items.push(dropped);
  queuedLootDrops.push(dropped);
  temporarilyBlockedLoot.add(dropped.id);
  lastDroppedWeapon = dropped;
}

function recordHighScore(): { scores: HighScore[]; rank: number | null } {
  const entry: HighScore = {
    score: scoreForRun(lootInventory, runStats),
    kills: runStats.kills,
    fastKills: runStats.fastKills,
    slowKills: runStats.slowKills,
    sentryKills: runStats.sentryKills,
    bossKills: runStats.bossKills,
    shotsFired: runStats.shotsFired,
    at: new Date().toISOString()
  };

  const { scores, rank } = rankHighScore(loadHighScores(), entry);
  storeHighScores(scores);
  return { scores, rank };
}

function showDeathModal(): void {
  hideVendingPreview();
  restartButton.disabled = false;
  deathWelcomeButton.disabled = false;
  const { scores, rank } = recordHighScore();
  renderer?.stopStationAmbient();

  deathScoreEl.textContent = `Final score: ${scoreForRun(lootInventory, runStats)}`;
  deathKillsEl.textContent = String(runStats.kills);
  deathFastKillsEl.textContent = String(runStats.fastKills);
  deathSlowKillsEl.textContent = String(runStats.slowKills);
  deathSentryKillsEl.textContent = String(runStats.sentryKills ?? 0);
  deathBossKillsEl.textContent = String(runStats.bossKills ?? 0);
  deathShotsEl.textContent = String(runStats.shotsFired);
  deathLootCreditsEl.textContent = String(lootInventory.credits);
  deathLootCrystalsEl.textContent = String(lootInventory.crystals);
  renderPowerupInventory(deathPowerupInventoryEl, playerState.powerups, playerState.powerupOrder);

  newHighScoreEl.textContent =
    rank === 1
      ? "New session high score."
      : rank
        ? `Run placed #${rank}.`
        : "";

  highScoreRowsEl.replaceChildren();

  scores.slice(0, 5).forEach((score, index) => {
    const tr = document.createElement("tr");
    const date = score.at
      ? new Date(score.at).toLocaleDateString()
      : "—";

    for (const value of [
      index + 1,
      score.score ?? 0,
      score.kills ?? 0,
      date
    ]) {
      const td = document.createElement("td");
      td.textContent = String(value);
      tr.appendChild(td);
    }

    highScoreRowsEl.appendChild(tr);
  });

  deathModal.hidden = false;
  gameUi.classList.remove("game-ui-ready");
  deathModal.classList.remove("closing");
  void deathModal.offsetWidth;
  deathModal.classList.add("open");
}

function beginDeathModalClose(): void {
  restartButton.disabled = true;
  deathWelcomeButton.disabled = true;
  deathModal.classList.remove("open");
  deathModal.classList.add("closing");
}

restartButton.addEventListener("click", () => {
  playButtonClick();
  beginDeathModalClose();
  const url = runStartUrl;
  if (!url) {
    window.setTimeout(() => location.reload(), SCREEN_FADE_MS);
    return;
  }
  window.setTimeout(() => {
    deathModal.hidden = true;
    deathModal.classList.remove("closing");
    document.querySelector("#hud")?.classList.remove("game-over");
    unloadLevel();
    resetRunState();
    equipDefaultWeapon();
    updateHudPanels();
    gameUi.classList.add("game-ui-ready");
    void loadPage(url, {});
  }, SCREEN_FADE_MS);
});

deathWelcomeButton.addEventListener("click", () => {
  playButtonClick();
  beginDeathModalClose();
  window.setTimeout(() => {
    deathModal.hidden = true;
    deathModal.classList.remove("closing");
    document.querySelector("#hud")?.classList.remove("game-over");
    unloadLevel();
    returnToWelcome();
  }, SCREEN_FADE_MS);
});

function showFetchErrorModal(pageUrl: string, message: string): void {
  fetchErrorMessageEl.textContent = `Could not load ${pageUrl}.`;
  fetchErrorDetailEl.textContent = message;
  fetchErrorModal.hidden = false;
  fetchErrorModal.classList.add("open");
}

fetchErrorDismissButton.addEventListener("click", () => {
  playButtonClick();
  fetchErrorModal.hidden = true;
  fetchErrorModal.classList.remove("open");
  if (!gameStarted) returnToWelcome();
});

function resetRunState(): void {
  cancelPortalIntro();
  renderer?.setPortalStartupPreview(false);
  cancelPortalActivationSound();
  initialFloorPortalIntroPending = true;
  portalActivationAnnouncedLevels.clear();
  currentPageUrl = null;
  currentStateId = null;
  navigationHistory.length = 0;
  navigationReturnRooms.length = 0;
  playerState = createPlayerState(isMobileDevice(), PLAYER_MAX_HP);
  playerAlive = true;
  playerInvulnerable = false;
  playerDamageInvulnerableUntil = 0;
  if (crystalShieldSoundActive) renderer?.playInvulnerabilitySound(false);
  crystalShieldSoundActive = false;
  crystalInvulnerableUntil = 0;
  energyDash = null;
  lastPlayerShotAt = -Infinity;
  playerFacing = { x: 0, y: -1 };
  gameLoopSuspended = false;
  visitedRooms = new Set();
  discoveredRoomsByPage.clear();
  discoveredCorridorsByPage.clear();
  visitedCorridors.clear();
  destroyedObstaclesByPage.clear();
  monsterStatesByPage.clear();
  floorSnapshots.clear();
  extraLootByPage.clear();
  extraLootSerialByPage.clear();
  lastDroppedWeapon = null;
  queuedLootDrops = [];
  temporarilyBlockedLoot.clear();
  collectedLoot.clear();
  lootInventory.credits = 0;
  lootInventory.crystals = 0;
  lootInventory.cores = 0;
  lootInventory.energy = 0;
  lootInventory.medkits = 0;
  runStats.kills = 0;
  runStats.fastKills = 0;
  runStats.slowKills = 0;
  runStats.sentryKills = 0;
  runStats.bossKills = 0;
  runStats.shotsFired = 0;
  if (killsCountEl) killsCountEl.textContent = "0";
}

/** Drop the current level once a run ends so its objects, sounds and data can be collected. */
function unloadLevel(): void {
  renderer?.stopMovementSounds();
  renderer?.stopStationAmbient();
  renderer?.clear();
  bullets = [];
  currentMonsters = [];
  bossHud.hidden = true;
  currentDecorations = [];
  currentVendingMachines = [];
  currentSpawners = [];
  currentRoomAmbushProps.clear();
  currentSecurityDoors.clear();
  closedSecurityLeaves = new WallRectIndex([]);
  closedSecurityLeavesByRoom = new Map();
  closedSecurityLeavesByLink = new Map();
  currentArenaEntrances = [];
  currentArenaDoorsByRoom.clear();
  currentStairs = [];
  currentLoot = [];
  monsterCells = new Map();
  obstacleCells = new Map();
  sceneryHitboxCells = new Map();
  monsterFootprintIndex.rebuild([]);
  sharedMonsterPaths.clear();
  monsterPathSearchBudget.clear();
  wallFootprints = new WallRectIndex([]);
  staticWallFootprints = [];
  wallProjectileHitboxes = new WallRectIndex([]);
  currentLayout = null;
  currentLinksById = new Map();
  currentGraph = null;
  currentAuthoredRooms = null;
  currentCorridorJunctions = [];
  currentRoomsById = new Map();
  nextRoomTowardPlayer = new Map();
  floorGeometry = null;
  currentRoomId = null;
  minimapVisibilityLayout = null;
  minimapVisibilityKey = "";
  minimapRenderer.clear();
  floorSnapshots.clear();
  portalContacts.clear();
  vendingContacts.clear();
  bossFightArmedRoomId = null;
}

function returnToWelcome(): void {
  resetRunState();
  stopAllMusic();
  renderer?.stopStationAmbient();
  hideLinkMenu();
  hideContentBrowser();
  hidePortalPreview();
  hideVendingPreview();
  urlBar.hidden = true;
  gameUi.hidden = true;
  gameUi.classList.remove("game-ui-ready");
  welcomeTransitioning = false;
  luckyButton.disabled = false;
  luckyButton.removeAttribute("aria-busy");
  welcomePrompt?.cancel();
  welcomePromptBody.replaceChildren();
  spawnWelcomePrompt();
  welcomeScreen.hidden = false;
  welcomeScreen.classList.remove("closing", "welcome-ready");
  void welcomeScreen.offsetWidth;
  welcomeScreen.classList.add("welcome-ready");
  playWelcomeAmbient();
}

const loadingScreen = requireElement<HTMLDivElement>("#loadingScreen");
const loadingPromptTextEl = requireElement<HTMLElement>("#loadingPromptText");
const loadingTasksEl = requireElement<HTMLElement>("#loadingTasks");
const loadingSpinnerEl = requireElement<HTMLElement>("#loadingSpinner");
const loadingThoughtEl = requireElement<HTMLElement>("#loadingThought");
const loadingElapsedEl = requireElement<HTMLElement>("#loadingElapsed");
const loadingThoughtHistoryEl = requireElement<HTMLElement>("#loadingThoughtHistory");

const LOADING_SPINNER_FRAMES = ["✻", "✳", "✶", "✽", "✢", "∗", "·"];
const LOADING_TASK_FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
const LOADING_SCREEN_ENABLED =
  import.meta.env.VITE_LOADING_SCREEN !== "off" ||
  new URLSearchParams(window.location.search).has("loading-screen");
const SCREEN_FADE_MS = 320;
const LUCKY_REQUEST_TIMEOUT_MS = 5_000;
const WIKIPEDIA_RANDOM_URL = "https://en.wikipedia.org/wiki/Special:Random";
const WIKIPEDIA_RANDOM_API_URL =
  "https://en.wikipedia.org/w/api.php?action=query&list=random&rnnamespace=0&rnlimit=1&format=json&origin=*";
const HACKER_NEWS_TOP_STORIES_URL = "https://hacker-news.firebaseio.com/v0/topstories.json";
const HACKER_NEWS_ITEM_URL = "https://hacker-news.firebaseio.com/v0/item";
const nextLoadingThought = createThoughtPicker();
let loadingFrame = 0;
let loadingShownAt = 0;
let loadingSpinnerTimer: number | undefined;
let loadingThoughtTimer: number | undefined;
let loadingHideTimer: number | undefined;
let loadingBootGuardTimer: number | undefined;
let welcomeTransitioning = false;

function loadingAllTasksSettled(): boolean {
  const rows = loadingTasksEl.querySelectorAll<HTMLElement>(".loading-task");
  return rows.length > 0 && Array.from(rows).every(
    (row) => row.dataset.state === "done" || row.dataset.state === "failed",
  );
}

function showLoadingScreen(pageUrl: string): void {
  if (!LOADING_SCREEN_ENABLED) return;
  loadingPromptTextEl.textContent = `webcrawl ${pageUrl}`;
  if (!loadingScreen.hidden) return;
  stopAllMusic();
  startLoadingElevator();
  renderer?.stopStationAmbient();
  gameUi.classList.remove("game-ui-ready");
  window.clearTimeout(loadingHideTimer);
  loadingHideTimer = undefined;
  loadingScreen.classList.remove("open", "closing");
  loadingScreen.hidden = false;
  void loadingScreen.offsetWidth;
  loadingScreen.classList.add("open");
  loadingTasksEl.replaceChildren();
  loadingThoughtHistoryEl.replaceChildren();
  loadingFrame = 0;
  loadingShownAt = performance.now();
  loadingThoughtEl.textContent = nextLoadingThought();
  loadingSpinnerEl.textContent = LOADING_SPINNER_FRAMES[0]!;
  loadingSpinnerTimer = window.setInterval(() => {
    loadingFrame += 1;
    loadingSpinnerEl.textContent = LOADING_SPINNER_FRAMES[loadingFrame % LOADING_SPINNER_FRAMES.length]!;
    for (const glyph of loadingTasksEl.querySelectorAll<HTMLElement>(".loading-task-glyph")) {
      if (glyph.closest<HTMLElement>(".loading-task")?.dataset.state === "run") {
        glyph.textContent = LOADING_TASK_FRAMES[loadingFrame % LOADING_TASK_FRAMES.length]!;
      }
    }
    const elapsed = (performance.now() - loadingShownAt) / 1000;
    loadingElapsedEl.textContent = `· ${elapsed.toFixed(1)}s`;
  }, 90);
  loadingThoughtTimer = window.setInterval(() => {
    const line = document.createElement("div");
    line.className = "loading-history-line";
    line.textContent = `· ${loadingThoughtEl.textContent}`;
    loadingThoughtHistoryEl.prepend(line);
    while (loadingThoughtHistoryEl.children.length > 4) {
      loadingThoughtHistoryEl.lastChild?.remove();
    }
    loadingThoughtEl.textContent = nextLoadingThought();
  }, 2000);
}

function setLoadingTask(id: string, label: string): void {
  window.clearTimeout(loadingHideTimer);
  loadingHideTimer = undefined;
  let row = loadingTasksEl.querySelector<HTMLElement>(`.loading-task[data-task="${id}"]`);
  if (!row) {
    row = document.createElement("div");
    row.className = "loading-task";
    row.dataset.task = id;
    const glyph = document.createElement("span");
    glyph.className = "loading-task-glyph";
    const text = document.createElement("span");
    text.className = "loading-task-label";
    row.append(glyph, text);
    loadingTasksEl.append(row);
  }
  row.dataset.state = "run";
  row.querySelector<HTMLElement>(".loading-task-glyph")!.textContent = LOADING_TASK_FRAMES[0]!;
  row.querySelector<HTMLElement>(".loading-task-label")!.textContent = label;
}

function queueLoadingTask(id: string, label: string): void {
  if (loadingTasksEl.querySelector(`[data-task="${id}"]`)) return;
  const row = document.createElement("div");
  row.className = "loading-task";
  row.dataset.task = id;
  row.dataset.state = "pending";
  const glyph = document.createElement("span");
  glyph.className = "loading-task-glyph";
  glyph.textContent = "·";
  const text = document.createElement("span");
  text.className = "loading-task-label";
  text.textContent = label;
  row.append(glyph, text);
  loadingTasksEl.append(row);
}

function completeLoadingTask(id: string, ok = true): void {
  const row = loadingTasksEl.querySelector<HTMLElement>(`.loading-task[data-task="${id}"]`);
  if (!row || row.dataset.state !== "run") return;
  row.dataset.state = ok ? "done" : "failed";
  row.querySelector<HTMLElement>(".loading-task-glyph")!.textContent = ok ? "✓" : "✗";
  if (loadingAllTasksSettled() && !loadingScreen.hidden) {
    loadingHideTimer = window.setTimeout(() => {
      loadingHideTimer = undefined;
      if (loadingAllTasksSettled()) hideLoadingScreen();
    }, 400);
  }
}

function hideLoadingScreen(): void {
  if (loadingScreen.hidden) return;
  requestMobileFullscreen();
  stopLoadingElevator();
  renderer?.playStationAmbient();
  window.clearTimeout(loadingHideTimer);
  loadingHideTimer = undefined;
  window.clearInterval(loadingSpinnerTimer);
  window.clearInterval(loadingThoughtTimer);
  loadingSpinnerTimer = undefined;
  loadingThoughtTimer = undefined;
  gameUi.classList.add("game-ui-ready");
  loadingScreen.classList.remove("open");
  loadingScreen.classList.add("closing");
  window.setTimeout(() => {
    loadingScreen.classList.remove("closing");
    loadingScreen.hidden = true;
  }, 240);
}

function cardinalDirection(dx: number, dy: number): SpriteDirection {
  if (Math.abs(dx) > Math.abs(dy)) return dx < 0 ? "left" : "right";
  return dy < 0 ? "up" : "down";
}

function isBoss(monster: Monster): boolean {
  return monster.bossKind !== undefined;
}

function obstacleStateMapForPage(pageUrl: string): Map<string, ObstacleState> {
  const key = currentStateId ?? stateIdForPage(pageUrl);
  if (!destroyedObstaclesByPage.has(key)) {
    destroyedObstaclesByPage.set(key, new Map());
  }
  return destroyedObstaclesByPage.get(key)!;
}

function saveObstacleState(item: Decoration): void {
  if (!currentPageUrl || !item.destructible) return;

  obstacleStateMapForPage(currentPageUrl).set(item.id, {
    hp: item.hp,
    destroyed: item.destroyed,
    roomDoorOpened: isSecurityDoor(item) ? item.roomDoorOpened : undefined,
    contentUnlocked: item.contentUnlocked,
    spawnedCount: item.spawnedCount,
    vendingRemaining: item.vendingRemaining,
  });
}

function buildDecorations(layout: DungeonLayout, pageUrl: string, securityDoors: readonly SecurityDoor[]): Decoration[] {
  const pageIdentity = floorIdentity(pageUrl);
  return [
    ...createDecorations(layout, obstacleStateMapForPage(pageUrl), floorNumber(), wallFootprints,
      currentAuthoredRooms ?? undefined, securityDoors),
    ...layout.nodes.flatMap((room) => {
      if (currentAuthoredRooms?.has(room.id)) return [];
      const pedestal = rewardPedestalForRoom(room, pageIdentity, wallFootprints);
      return pedestal ? [pedestal] : [];
    }),
  ];
}

function renderDecorations(): void {
  renderer.renderDecorations(currentDecorations, visitedRooms);
}

function nearbyVendingLootPosition(item: Decoration): Point | null {
  if (!item.vendingKind) return null;
  const kind = VENDING_PRODUCTS[item.vendingKind].kind;
  const radii = LOOT_DEFINITIONS[kind].footprintRadii;
  const room = currentRoomsById.get(item.roomId);
  return vendingLootPosition(item, room ?? player, point =>
    isGeometryWalkable(point.x, point.y, radii) &&
    !pointBlockedByDecoration(point.x, point.y, radii) &&
    !wallBlocksSegment(item, point, radii, wallFootprints));
}

function bumpVendingMachine(item: Decoration, timestamp: number): void {
  if (!item.vendingKind || !currentPageUrl) return;
  vendingContacts.set(item.id, Math.hypot(player.x - item.x, player.y - item.y));
  renderer.pushVendingMachine(item, player, timestamp);
  if (item.vendingRemaining === 0) {
    item.vendingExhaustedAt = timestamp + VENDING_DEPLETION_DELAY_MS;
    renderer.playVendingSound("error");
    setStatus("Vending machine is empty");
    return;
  }
  const product = VENDING_PRODUCTS[item.vendingKind];
  const price = vendingPrice(item.vendingKind, floorNumber());
  if (lootInventory.credits < price) {
    renderer.playVendingSound("error");
    setStatus(`${product.name} costs ${price} RAM · Not enough RAM`);
    return;
  }
  const position = nearbyVendingLootPosition(item);
  if (!position) {
    setStatus(`${product.name} · No space to dispense`);
    return;
  }
  const result = purchaseVendingItem(item, lootInventory.credits, floorNumber());
  if (!result.purchased) return;
  lootInventory.credits = result.credits;
  const drop: LootItem = {
    id: `${floorIdentity(currentPageUrl)}::${item.id}::vend-${item.vendingCapacity! - item.vendingRemaining!}`,
    roomId: item.roomId,
    ...position,
    kind: product.kind,
  };
  extraLootForCurrentPage().push(drop);
  currentLoot.push(drop);
  renderer.playVendingSound("coin");
  saveObstacleState(item);
  updateLootUi();
  renderVendingPreview();
  renderInteractiveObjects();
  setStatus(`${product.name} dispensed · ${price} RAM · ${item.vendingRemaining} remaining`);
}

function bulletDamageEffectSize(bullet?: Bullet): number | undefined {
  // A radius-6 bullet produces a 72-unit impact, regardless of the target size.
  return bullet ? (bullet.radius ?? DEFAULT_BULLET_SPEC.radius) * 12 : undefined;
}

function renderBulletImpact(bullet: Bullet): void {
  renderer.spawnEffect(
    PLAYER_SPEC.visual.effects?.damage,
    bullet.x,
    bullet.y,
    PLAYER_SPEC.spriteSize,
    { lightColor: renderer.bulletColor(bullet), size: bulletDamageEffectSize(bullet) },
  );
  renderer.playDamageSound(bullet);
}

function damageObstacle(item: Decoration, amount: number, bullet?: Bullet, pendingAmbushes?: Decoration[]): void {
  if (isSecurityDoor(item) && !securityDoorCanSeal(item, performance.now())) return;
  if (!applyObstacleDamage(item, amount)) return;

  if (isSecurityDoor(item)) {
    saveObstacleState(item);
    renderer.updateSecurityDoorDamage(item.id);
    if (item.destroyed) renderer.playExplosionSound(item);
    return;
  }

  if (item.hp <= 0) {
    const depleted = item.vendingExhaustedAt !== undefined;
    item.vendingExhaustedAt = undefined;
    item.destroyed = true;
    sharedMonsterPaths.clear();
    // Wake local failures even when the prop becomes an indestructible wreck,
    // and even if a partial route has moved its actor since the failure was cached.
    const footprint = worldPoint(item, "footprintRadii");
    const radius = WORLD_GEOMETRY.spatialCellSize;
    for (const monster of monsterFootprintIndex.nearby(item, radius + Math.max(footprint.x, footprint.y))) {
      if (!failedMonsterPaths.has(monster) || !footprintsOverlap(monster, radius, item, footprint)) continue;
      failedMonsterPaths.forget(monster);
      monster.nextPathRefreshAt = 0;
    }
    if (item.contentPoint) {
      item.contentEnabled = false;
      item.contentTurningOff = false;
      item.spawnAnimationStartedAt = undefined;
    }
    saveObstacleState(item);
    const destroyedItem = { ...item };
    renderer.spawnExplosion(item.visual.animations?.destroy, item.x, item.y, item.size);
    renderer.playExplosionSound(item);
    // Keep the same object reference so existing obstacle cells immediately see the wreck.
    if (item.vendingKind) Object.assign(item, vendingWreck(item));
    renderDecorations();
    if (currentPageUrl) {
      const floor = floorIdentity(currentPageUrl);
      const ambush = sceneryAmbushOutcome(destroyedItem, floor, floorNumber());
      const drops = createSceneryDrops([destroyedItem], floor, collectedLoot);
      const bonus = persistBonusDrop(destroyedItem);
      if (bonus) drops.push(bonus);
      if (ambush === "powerup") {
        const powerup = persistExtraDrop(sceneryAmbushPowerupDrop(destroyedItem, floor));
        if (powerup) drops.push(powerup);
      }
      if (item.vendingKind) {
        const position = nearbyVendingLootPosition(item) ?? item;
        for (const drop of drops) {
          drop.x = position.x;
          drop.y = position.y;
          if (!extraLootForCurrentPage().some(item => item.id === drop.id)) extraLootForCurrentPage().push(drop);
        }
      }
      currentLoot.push(...drops);
      if (drops.length) renderInteractiveObjects();
      if (ambush === "monster") {
        if (pendingAmbushes) pendingAmbushes.push(destroyedItem);
        else spawnSceneryAmbush(destroyedItem);
      }
    }
    renderContentBrowser();
    renderVendingPreview();
    if (depleted) applyPlayerDamage(1);
    if (item.kind === "barrel") {
      const targets = barrelExplosionTargets(item, currentDecorations, currentMonsters, player);
      for (const decoration of targets.decorations) damageObstacle(decoration, BARREL_EXPLOSION_DAMAGE);
      for (const monster of targets.monsters) damageMonster(monster, BARREL_EXPLOSION_DAMAGE);
      if (targets.hitsPlayer) applyPlayerDamage(BARREL_EXPLOSION_DAMAGE);
    }
  } else {
    renderer.spawnEffect(
      item.visual.animations?.damage,
      item.x,
      item.y + worldPoint(item, "hitboxOffset").y,
      item.size,
      {
        key: `decoration:${item.id}`,
        lightColor: bullet ? renderer.bulletColor(bullet) : undefined,
        size: bulletDamageEffectSize(bullet),
      },
    );
    renderer.playDamageSound(item);
    saveObstacleState(item);
    renderDecorations();
  }
}

function crushSceneryAlongFootprint(from: Point, to: Point, radius: EllipseRadii): void {
  const nearby = new Set<Decoration>();
  forSpatialCells(
    Math.min(from.x, to.x) - radius.x,
    Math.max(from.x, to.x) + radius.x,
    Math.min(from.y, to.y) - radius.y,
    Math.max(from.y, to.y) + radius.y,
    key => {
      for (const item of sceneryHitboxCells.get(key) ?? []) nearby.add(item);
    },
  );
  for (const item of bossCrushedScenery(from, to, radius, [...nearby])) {
    damageObstacle(item, item.hp);
  }
}

function crushSceneryUnderBoss(monster: Monster, from: Point): void {
  crushSceneryAlongFootprint(from, monster, worldPoint(monster, "footprintRadii"));
}

function monsterStateMapForPage(pageUrl: string): Map<string, MonsterState> {
  const key = currentStateId ?? stateIdForPage(pageUrl);
  if (!monsterStatesByPage.has(key)) {
    monsterStatesByPage.set(key, new Map());
  }
  return monsterStatesByPage.get(key)!;
}

function saveMonsterState(monster: Monster): void {
  if (!currentPageUrl) return;

  const states = monsterStateMapForPage(currentPageUrl);
  states.set(monster.id, {
    x: monster.x,
    y: monster.y,
    roomId: monster.roomId,
    hp: monster.hp,
    dead: monster.dead,
    active: monster.active,
    droppedLoot: monster.droppedLoot || false,
    dropId: monster.dropId || null,
    dropX: monster.dropX ?? null,
    dropY: monster.dropY ?? null,
    dropKind: monster.dropKind ?? null,
    attackSequence: monster.attackSequence,
    summonedCount: monster.summonedCount,
    slowRemainingMs: monster.slowRemainingMs,
    stunRemainingMs: monster.stunRemainingMs,
  });
}

function lootDropsForMonster(monster: Monster): LootItem[] {
  if (!currentPageUrl) return [];
  const namespace = floorIdentity(currentPageUrl);
  const x = monster.dropX ?? monster.x;
  const y = monster.dropY ?? monster.y;
  if (!isBoss(monster)) {
    if (!monster.dropId || !monster.dropKind) return [];
    return [{
      id: monster.dropId,
      roomId: monster.roomId,
      x,
      y,
      kind: monster.dropKind,
      weapon: monster.dropKind === "weapon"
        ? weaponForMonster(monster.kind, monster.seed)
        : undefined,
      weaponPlacement: monster.dropKind === "weapon" ? "floor" : undefined,
      powerup: monster.dropKind === "powerup" ? powerupForSeed(monster.seed) : undefined,
      powerupPlacement: monster.dropKind === "powerup" ? "floor" : undefined,
    }];
  }
  return bossLootDrops(
    { ...monster, dropX: x, dropY: y },
    namespace,
    floorNumber(),
    currentRoomsById.get(monster.spawnRoomId),
  );
}

function saveCurrentFloorState(): void {
  if (!currentPageUrl || !currentStateId) return;
  discoveredRoomsByPage.set(currentStateId, new Set(visitedRooms));
  for (const item of currentDecorations) {
    if (item.vendingExhaustedAt !== undefined && !item.destroyed) damageObstacle(item, item.hp);
    if (item.destructible) saveObstacleState(item);
  }
  for (const monster of currentMonsters) saveMonsterState(monster);
}

function buildMonsters(layout: DungeonLayout, pageUrl: string, playerSpawn?: Point): Monster[] {
  const monsters = createMonsters(
    layout,
    monsterStateMapForPage(pageUrl),
    visitedRooms,
    floorNumber(),
    currentDecorations,
    playerSpawn,
    wallFootprints,
    currentAuthoredRooms ?? undefined,
    visitedCorridors,
    [...currentSecurityDoors.values()],
  );
  for (const monster of monsters) {
    const saved = monsterStateMapForPage(pageUrl).get(monster.id);
    monster.slowRemainingMs = saved?.slowRemainingMs;
    monster.stunRemainingMs = saved?.stunRemainingMs;
    if (monster.dead && monster.droppedLoot) {
      currentLoot.push(...lootDropsForMonster(monster).filter(item => !collectedLoot.has(item.id)));
    }
  }
  return monsters;
}

function updateFloorPortals(): boolean {
  const changed = updatePortalAvailability(currentStairs, currentMonsters, visitedRooms, visitedCorridors);
  if (currentStairs.some(stair => stair.type === "down" && stair.enabled)) schedulePortalActivationSound();
  else cancelPortalActivationSound();
  updatePortalContacts(
    currentStairs,
    player,
    PLAYER_SPEC.footprintRadii,
    portalContacts,
  );
  return changed;
}

function cancelPortalActivationSound(): void {
  if (portalActivationSoundTimer !== null) window.clearTimeout(portalActivationSoundTimer);
  portalActivationSoundTimer = null;
}

function cancelPortalIntro(): void {
  if (portalIntroTimer !== null) window.clearTimeout(portalIntroTimer);
  if (portalIntroSoundTimer !== null) window.clearTimeout(portalIntroSoundTimer);
  portalIntroTimer = null;
  portalIntroSoundTimer = null;
}

function schedulePortalIntroEnd(playSound: boolean): void {
  if (playSound) {
    portalIntroSoundTimer = window.setTimeout(() => {
      portalIntroSoundTimer = null;
      if (initialFloorPortalIntroPending && floorNumber() === 1 &&
          hasBlockingPortalMonsters(currentMonsters, visitedRooms, visitedCorridors) &&
          currentStairs.some(stair => stair.url !== null && !stair.enabled)) {
        initialFloorPortalIntroPending = false;
        renderer.playPortalShutdownSound();
      }
    }, PORTAL_INTRO_SOUND_DELAY_MS);
  }
  portalIntroTimer = window.setTimeout(() => {
    portalIntroTimer = null;
    renderer.setPortalStartupPreview(false);
  }, PORTAL_INTRO_DURATION_MS);
}

function schedulePortalActivationSound(): void {
  const stateId = currentStateId;
  if (!stateId || portalActivationAnnouncedLevels.has(stateId) || portalActivationSoundTimer !== null) return;
  portalActivationSoundTimer = window.setTimeout(() => {
    portalActivationSoundTimer = null;
    if (currentStateId !== stateId || !playerAlive || gameUi.hidden ||
        !currentStairs.some(stair => stair.type === "down" && stair.enabled)) return;
    portalActivationAnnouncedLevels.add(stateId);
    renderer.playPortalActivationSound();
  }, PORTAL_ACTIVATION_SOUND_DELAY_MS);
}

function activateMonstersInRoom(roomId: number): void {
  // The boss fight activates its own arena; revealing the arena from its
  // corridor must not wake the enemies inside before the player steps in.
  if (currentRoomsById.get(roomId)?.isBossArena === true) return;
  activateMonsters(monster => !monster.spawnCorridorId && monster.spawnRoomId === roomId);
}

function activateMonsters(matches: (monster: Monster) => boolean): void {
  let changed = false;

  for (const monster of currentMonsters) {
    if (!monster.dead && !monster.active && matches(monster)) {
      monster.active = true;
      saveMonsterState(monster);
      changed = true;
    }
  }

  if (changed) renderMonsters();
}

function bossForArenaRoom(roomId: number): Monster | undefined {
  return currentMonsters.find(monster => monster.bossKind && monster.spawnRoomId === roomId);
}

/** True while the arena's boss is alive but the fight has not begun: its enemies sleep and are invulnerable. */
function bossFightPendingForRoom(roomId: number): boolean {
  if (currentRoomsById.get(roomId)?.isBossArena !== true) return false;
  const boss = bossForArenaRoom(roomId);
  return Boolean(boss && !boss.dead && !boss.active);
}

function playerInsideArenaPastDoors(room: GraphNode): boolean {
  return roomContainingPoint(player.x, player.y)?.id === room.id &&
    playerBeyondArenaDoors(currentArenaDoorsByRoom.get(room.id) ?? [], player, BOSS_FIGHT_DOOR_ENTRY_DISTANCE);
}

/** Wake the arena's already-visible enemies when the fight begins. */
function activateArenaEnemies(room: GraphNode): void {
  activateMonsters(monster => !monster.spawnCorridorId && monster.spawnRoomId === room.id);
}

/** The arena is armed: the doors seal now, the enemies wake when the alert ends. */
let bossFightArmedRoomId: number | null = null;

/**
 * Boss-fight lifecycle per arena: seal the doors and wake the enemies
 * once the player has walked past the doorway into the arena, and re-seal the
 * doors of a fight restored mid-run until every enemy in the arena is gone.
 */
function updateBossFightForRoom(room: GraphNode): void {
  // A lethal bullet can stop the encounter earlier in this same game tick.
  if (!playerAlive) return;
  const boss = bossForArenaRoom(room.id);
  if (!boss) return;
  if (boss.dead) {
    renderer.setBossArenaLight(room.id, true);
    const cleared = arenaCleared(room.id, currentMonsters);
    renderer.setArenaDoorsLocked(room.id, !cleared);
    if (cleared) renderer.stopBossMusic(room.id);
    else renderer.startBossMusic(room.id);
    return;
  }
  if (boss.active) {
    // A fight restored from a snapshot must re-seal its doors.
    renderer.setArenaDoorsLocked(room.id, true);
    renderer.startBossMusic(room.id);
    return;
  }
  if (!playerInsideArenaPastDoors(room)) return;
  if (bossFightArmedRoomId !== room.id) {
    bossFightArmedRoomId = room.id;
    renderer.setArenaDoorsLocked(room.id, true);
    const stateId = currentStateId;
    renderer.startBossAlert(room.id, () => {
      if (!playerAlive || currentStateId !== stateId || bossFightArmedRoomId !== room.id || boss.dead) return;
      bossFightArmedRoomId = null;
      for (const monster of currentMonsters) {
        if (monster.dead || monster.active || monster.spawnCorridorId || monster.spawnRoomId !== room.id) continue;
        renderer.spawnExplosion(monster.visual.effects?.destroy, monster.x, monster.y, monster.size);
      }
      activateArenaEnemies(room);
      renderer.startBossMusic(room.id);
    });
    return;
  }
}

function updateRoomAmbush(room: GraphNode): void {
  const props = currentRoomAmbushProps.get(room.id);
  if (!props || Math.hypot(player.x - room.x, player.y - room.y) > ROOM_AMBUSH_TRIGGER_RADIUS ||
      roomContainingPoint(player.x, player.y)?.id !== room.id) return;

  currentRoomAmbushProps.delete(room.id);
  // Clear the whole set before spawning anything: adjacent props may otherwise block a heavy enemy.
  const pendingAmbushes: Decoration[] = [];
  for (const item of props) {
    if (!item.destroyed) damageObstacle(item, item.hp, undefined, pendingAmbushes);
  }
  for (const item of pendingAmbushes) spawnSceneryAmbush(item);
}

const SPAWNER_CHARGE_UP_MS = 2_000;

function updateMonsterSpawners(timestamp: number): void {
  if (!MONSTERS_ENABLED) return;
  let spawned = false;
  for (const spawner of currentSpawners) {
    if (
      !spawner.spawner ||
      spawner.destroyed ||
      !visitedRooms.has(spawner.roomId)
    ) continue;
    // Arena spawners sleep with the rest of the arena until the fight begins.
    if (bossFightPendingForRoom(spawner.roomId)) continue;
    if (currentRoomsById.get(spawner.roomId)?.isBossArena && bossForArenaRoom(spawner.roomId)?.dead) continue;

    // Charge-up sequence already running: spawn once the timeout elapses.
    if (spawner.pendingSpawnAt !== undefined) {
      if (timestamp < spawner.pendingSpawnAt) continue;
      const index = spawner.spawnedCount ?? 0;
      const monster = monsterSpecForSpawner(spawner, floorNumber(), index);
      monster.hp = monster.maxHp;
      monster.active = true;
      const position = findSpawnerSpawnPosition(monster, spawner);
      if (!position) {
        // Blocked mid-charge (something moved in): revert to dormant, retry soon.
        delete spawner.pendingSpawnAt;
        delete spawner.spawnAnimationStartedAt;
        renderDecorations();
        spawner.nextSpawnAt = timestamp + 1_000;
        continue;
      }
      monster.x = position.x;
      monster.y = position.y;
      monster.attackWarmupUntil = timestamp + MONSTER_ATTACK_WARMUP_MS;
      currentMonsters.push(monster);
      monsterFootprintIndex.update(monster);
      spawner.spawnedCount = index + 1;
      spawner.nextSpawnAt = timestamp + (spawner.spawnIntervalMs ?? 20_000);
      // Enter the discharge flash; the clip settles back onto the dormant frame.
      spawner.spawnAnimationStartedAt = timestamp;
      delete spawner.pendingSpawnAt;
      saveObstacleState(spawner);
      saveMonsterState(monster);
      renderer.spawnExplosion(monster.visual.effects?.destroy, monster.x, monster.y, monster.size);
      spawned = true;
      continue;
    }

    if (spawner.nextSpawnAt === undefined) {
      spawner.nextSpawnAt = timestamp + (spawner.spawnIntervalMs ?? 20_000);
      continue;
    }
    if (timestamp < spawner.nextSpawnAt) continue;

    // Only start sound + animation when there is actually room to spawn.
    const index = spawner.spawnedCount ?? 0;
    const monster = monsterSpecForSpawner(spawner, floorNumber(), index);
    if (!findSpawnerSpawnPosition(monster, spawner)) {
      spawner.nextSpawnAt = timestamp + 1_000;
      continue;
    }
    spawner.spawnAnimationStartedAt = timestamp;
    spawner.pendingSpawnAt = timestamp + SPAWNER_CHARGE_UP_MS;
    renderer.playSpawnerSpawnSound(spawner);
  }
  if (spawned) {
    renderMonsters();
    if (updateFloorPortals()) renderInteractiveObjects();
  }
}

function findSpawnerSpawnPosition(monster: Monster, spawner: Decoration): Point | null {
  const sideDistance = worldPoint(spawner, "footprintRadii").x + worldPoint(monster, "footprintRadii").x + 8;
  // Spawn beside the spawner so actor and scenery footprints do not overlap.
  const spawnOffsets: Point[] = [
    { x: sideDistance, y: 0 }, { x: -sideDistance, y: 0 },
    { x: 0, y: sideDistance }, { x: 0, y: -sideDistance },
    { x: sideDistance, y: sideDistance }, { x: -sideDistance, y: -sideDistance },
  ];
  return spawnOffsets
    .map(offset => ({ x: spawner.x + offset.x, y: spawner.y + offset.y }))
    .find(point => monsterSpawnPositionIsClear(monster, point) &&
      spawnerSpawnStaysInArenaRoom(point, spawner.roomId)) ?? null;
}

function spawnSceneryAmbush(item: Decoration): void {
  if (!MONSTERS_ENABLED) return;
  const monster = monsterSpecForSceneryAmbush(item, floorNumber());
  if (!monster) return;
  const corridor = item.corridorId && currentLayout?.links.find(link => link.id === item.corridorId);
  const footprint = worldPoint(monster, "footprintRadii");
  const canSpawnAt = (point: Point) =>
    (corridor ? pointInCorridor(point.x, point.y, corridor) : roomContainingPoint(point.x, point.y)?.id === item.roomId) &&
    !isNearArenaEntrance(currentArenaEntrances, point.x, point.y) && monsterSpawnPositionIsClear(monster, point);
  const position = [0, 48, 88, 128].flatMap(radius => radius === 0 ? [{ x: item.x, y: item.y }] :
    Array.from({ length: 8 }, (_, index) => ({
      x: item.x + Math.cos(index * Math.PI / 4) * radius,
      y: item.y + Math.sin(index * Math.PI / 4) * radius,
    }))).find(point => !wallBlocksSegment(item, point, footprint, wallFootprints) && canSpawnAt(point)) ??
    (item.roomAmbush ? findNearbyRoomAmbushSpace(item, canSpawnAt) : undefined);
  if (!position) return;
  Object.assign(monster, position, {
    hp: monster.maxHp,
    active: item.corridorId ? visitedCorridors.has(item.corridorId) :
      visitedRooms.has(item.roomId) && !bossFightPendingForRoom(item.roomId),
    attackWarmupUntil: performance.now() + MONSTER_ATTACK_WARMUP_MS,
  });
  currentMonsters.push(monster);
  monsterFootprintIndex.update(monster);
  saveMonsterState(monster);
  renderMonsters();
  if (updateFloorPortals()) renderInteractiveObjects();
}

function findNearbyRoomAmbushSpace(item: Decoration, canSpawnAt: (point: Point) => boolean): Point | undefined {
  const room = currentRoomsById.get(item.roomId);
  if (!room) return;
  // A large monster may not fit where the prop did. Find the nearest open spot
  // in the same room, testing line of sight from the prop and clearance at the destination.
  const step = 24;
  const candidates: Point[] = [item];
  for (let y = room.y - room.height / 2 + step / 2; y < room.y + room.height / 2; y += step) {
    for (let x = room.x - room.width / 2 + step / 2; x < room.x + room.width / 2; x += step) {
      candidates.push({ x, y });
    }
  }
  return candidates.sort((a, b) => distanceSquared(item, a) - distanceSquared(item, b)).find(point =>
    !wallBlocksSegment(item, point, { x: 0, y: 0 }, wallFootprints) && canSpawnAt(point));
}

/** Arena spawners only ever spawn inside the arena and never in the entrance keep-out zone. */
function spawnerSpawnStaysInArenaRoom(point: Point, roomId: number): boolean {
  if (currentRoomsById.get(roomId)?.isBossArena !== true) return true;
  if (isNearArenaEntrance(currentArenaEntrances, point.x, point.y)) return false;
  return roomContainingPoint(point.x, point.y)?.id === roomId;
}

function renderMonsters(): void {
  renderer.renderMonsters(currentMonsters);
  updateBossHud();
}

function updateMonsterPositions(): void {
  renderer.updateMonsterPositions(currentMonsters);
}

function updateBossHud(): void {
  const activeBosses = currentMonsters.filter(monster =>
    monster.bossKind && !monster.dead && monster.active && visitedRooms.has(monster.spawnRoomId)
  );
  const boss = activeBosses.length === 1
    ? activeBosses[0]
    : activeBosses.find(monster => monster.roomId === currentRoomId);
  if (!boss?.bossKind) {
    bossHud.hidden = true;
    return;
  }

  bossHud.hidden = false;
  bossHudName.textContent = BOSS_DEFINITIONS[boss.bossKind].label;
  bossHud.dataset.stage = String(bossStage(boss.hp, boss.maxHp));
  bossHudHealth.setAttribute("aria-label", `${bossHudName.textContent} health`);
  bossHudHealth.setAttribute("aria-valuemax", String(boss.maxHp));
  bossHudHealth.setAttribute("aria-valuenow", String(boss.hp));
  bossHudHealthFill.style.width = `${Math.max(0, boss.hp) / Math.max(1, boss.maxHp) * 100}%`;
}

function applyPlayerDamage(amount: number, bullet?: Bullet): void {
  if (!playerAlive) return;

  const now = performance.now();
  if (isPlayerInvulnerable(now)) return;

  renderer.spawnEffect(
    PLAYER_SPEC.visual.effects?.damage,
    player.x,
    player.y + PLAYER_SPEC.hitboxOffset.y,
    PLAYER_SPEC.spriteSize,
    {
      key: "player",
      lightColor: bullet ? renderer.bulletColor(bullet) : undefined,
      size: bulletDamageEffectSize(bullet),
    },
  );
  renderer.playPlayerHurtSound();

  playerState.hp = Math.max(0, playerState.hp - receivedPlayerDamage(playerState, amount));
  playerDamageInvulnerableUntil = now + PLAYER_DAMAGE_INVULNERABILITY_MS;

  updateHealthUi();

  if (playerState.hp <= 0) {
    playerAlive = false;
    renderer.stopBossEncounter();
    cancelPortalIntro();
    renderer.setPortalStartupPreview(false);
    cancelPortalActivationSound();
    renderer.playPlayerDeathSound();
    renderer.stopMovementSounds();
    resetPlayerInput();
    pauseGameLoop();
    const hud = document.querySelector("#hud");
    hud?.classList.add("game-over");
    setStatus("Agent signal lost.", true);
    showDeathModal();
  }
}

function persistBonusDrop(source: Monster | Decoration): LootItem | null {
  if (!currentPageUrl) return null;
  const drop = bonusLootDrop(source, floorIdentity(currentPageUrl), playerState.powerups.extra_loot ?? 0);
  return drop && persistExtraDrop(drop);
}

function persistExtraDrop(drop: LootItem): LootItem | null {
  const extraLoot = extraLootForCurrentPage();
  if (collectedLoot.has(drop.id) || extraLoot.some(item => item.id === drop.id)) return null;
  extraLoot.push(drop);
  return drop;
}

function monsterDrop(monster: Monster): void {
  if (!currentPageUrl || monster.droppedLoot) return;

  const dropKind = isBoss(monster) ? null : monsterLootDropKindForSeed(monster.seed, monster.miniboss, monster.dropsLoot);
  const bonus = persistBonusDrop(monster);
  if (bonus) currentLoot.push(bonus);

  monster.droppedLoot = true;
  monster.dropX = monster.x;
  monster.dropY = monster.y;
  if (!isBoss(monster)) {
    monster.dropId = `${floorIdentity(currentPageUrl)}::${monster.id}::monster-drop`;
    monster.dropKind = dropKind;
  }
  currentLoot.push(...lootDropsForMonster(monster).filter(item => !collectedLoot.has(item.id)));
}

function damageMonster(
  monster: Monster,
  amount: number,
  bullet?: Bullet,
  options: { ignoreArenaGuards?: boolean } = {},
): void {
  if (monster.dead) return;
  // Dormant monsters cannot take damage, even when already visible in an arena.
  // Test hooks may explicitly bypass this guard.
  if (!options.ignoreArenaGuards && (!monster.active ||
      (!monster.spawnCorridorId && bossFightPendingForRoom(monster.spawnRoomId)))) return;

  const previousStage = monster.bossKind ? bossStage(monster.hp, monster.maxHp) : null;
  monster.hp = Math.max(0, monster.hp - amount);
  if (previousStage && monster.hp > 0 && bossStage(monster.hp, monster.maxHp) > previousStage) {
    const stage = bossStage(monster.hp, monster.maxHp);
    const now = performance.now();
    if (monster.bossKind === "deepseek-summoner" || monster.bossKind === "qwen-teleporter" ||
      monster.bossKind === "glm-hunter") {
      monster.nextSpecialAt = Math.min(monster.nextSpecialAt ?? Infinity, now + 500);
    }
    if (monster.bossKind === "glm-hunter") {
      monster.nextVolleyAt = Math.min(monster.nextVolleyAt ?? Infinity, now + bossRingCooldown(stage));
    } else if (monster.bossKind === "hy4-wave") {
      monster.nextVolleyAt = Math.min(monster.nextVolleyAt ?? Infinity, now + hy4RingCooldown(stage));
    } else if (monster.bossKind === "kimi-spiral") {
      monster.nextVolleyAt = Math.min(monster.nextVolleyAt ?? Infinity, now + kimiSpiralCooldown(stage));
    }
  }

  if (monster.hp <= 0) {
    monster.dead = true;
    monsterFootprintIndex.update(monster);
    failedMonsterPaths.forget(monster);
    monster.deathAnimating = true;
    renderer.spawnExplosion(monster.visual.effects?.destroy, monster.x, monster.y, monster.size);
    renderer.playExplosionSound(monster);
    runStats.kills += 1;

    if (isBoss(monster)) {
      runStats.bossKills = (runStats.bossKills ?? 0) + 1;
    } else if (monster.speed === 0) {
      runStats.sentryKills = (runStats.sentryKills ?? 0) + 1;
    } else if (monster.fast) {
      runStats.fastKills += 1;
    } else {
      runStats.slowKills += 1;
    }
    const arenaId = currentRoomsById.get(monster.spawnRoomId)?.isBossArena ? monster.spawnRoomId :
      currentRoomsById.get(monster.roomId)?.isBossArena ? monster.roomId : null;
    if (arenaId !== null && bossForArenaRoom(arenaId)?.dead && arenaCleared(arenaId, currentMonsters)) {
      renderer.setArenaDoorsLocked(arenaId, false);
      renderer.stopBossMusic(arenaId);
    }
    updateFloorPortals();

    if (killsCountEl) killsCountEl.textContent = String(runStats.kills);
    updateHudPanels();

    monsterDrop(monster);
    saveMonsterState(monster);
    renderMonsters();
    renderInteractiveObjects();
    updateContentPoints(performance.now());

    setTimeout(() => {
      monster.deathAnimating = false;
      renderMonsters();
    }, 460);
  } else {
    if (bullet?.owner === "player") applyBulletStatuses(monster, playerState);
    renderer.spawnEffect(
      monster.visual.effects?.damage,
      monster.x,
      monster.y + worldPoint(monster, "hitboxOffset").y,
      monster.size,
      {
        key: `monster:${monster.id}`,
        lightColor: bullet ? renderer.bulletColor(bullet) : undefined,
        size: bulletDamageEffectSize(bullet),
      },
    );
    renderer.playDamageSound(monster);
    saveMonsterState(monster);
    updateMonsterPositions();
    if (monster.bossKind) updateBossHud();
  }
}

const CONTENT_TOGGLE_FRAME_MS = 180;

function updateContentPoints(timestamp: number): void {
  let changed = false;
  const occupiedRoomId = roomContainingPoint(player.x, player.y)?.id ?? null;
  for (const item of currentDecorations) {
    if (!item.contentPoint || item.destroyed) continue;
    const playerInRoom = occupiedRoomId === item.roomId;
    if (
      !item.contentUnlocked &&
      playerInRoom &&
      !currentMonsters.some(monster => !monster.dead && !monster.spawnCorridorId && monster.spawnRoomId === item.roomId)
    ) {
      item.contentUnlocked = true;
      saveObstacleState(item);
    }
    const enabled = Boolean(item.contentUnlocked && playerInRoom);
    if (item.contentEnabled !== enabled) {
      item.contentEnabled = enabled;
      item.contentTurningOff = !enabled;
      item.spawnAnimationStartedAt = timestamp;
      changed = true;
      renderer.playContentToggleSound(item);
    } else if (enabled && item.spawnAnimationStartedAt === undefined) {
      item.contentTurningOff = false;
      item.spawnAnimationStartedAt = timestamp - CONTENT_TOGGLE_FRAME_MS;
    }
  }
  if (changed) renderDecorations();
  renderContentBrowser();
  renderPortalPreview();
  renderVendingPreview();
}

function queueEnemyBullet(
  monster: Monster,
  direction: Point,
  {
    speed = monster.projectileSpeed,
    damage = monster.attackDamage,
    radius = DEFAULT_BULLET_SPEC.radius,
    maxDistance = monster.projectileRange,
    style = "enemy",
    lateralOffset = 0,
    forwardOffset = 0,
  }: {
    speed?: number;
    damage?: number;
    radius?: number;
    maxDistance?: number;
    style?: BulletStyle;
    lateralOffset?: number;
    forwardOffset?: number;
  } = {},
): void {
  const hitboxRadii = worldPoint(monster, "hitboxRadii");
  const muzzleDistance = Math.max(Math.max(hitboxRadii.x, hitboxRadii.y) + radius + 5, monster.size * 0.42);
  const muzzle = actorProjectileOrigin(
    monster,
    direction,
    worldPoint(monster, "hitboxOffset"),
    muzzleDistance + forwardOffset,
    lateralOffset,
  );
  const origin = wallSafeProjectileOrigin(actorCollisionCenter(monster, worldPoint(monster, "hitboxOffset")),
    muzzle, radius, wallProjectileHitboxes);
  bullets.push({
    id: `${monster.id}-${performance.now()}-${bullets.length}`,
    owner: "enemy",
    damage,
    x: origin.x,
    y: origin.y,
    vx: direction.x * speed,
    vy: direction.y * speed,
    depthOffsetY: -worldPoint(monster, "hitboxOffset").y,
    traveled: 0,
    radius,
    maxDistance,
    style,
  });
}

function playerCollisionCenter(): Point {
  return actorCollisionCenter(player, PLAYER_SPEC.hitboxOffset);
}

function shootEnemyVolley(monster: Monster, direction: Point, timestamp: number): void {
  for (const projectile of enemyVolleyProjectiles(direction, monster.attackPattern, 15)) {
    queueEnemyBullet(monster, projectile.direction, { lateralOffset: projectile.lateralOffset });
  }
  monster.attackKind = "ranged";
  monster.lastAttackAt = timestamp;
  renderer.playEnemyShotSound(monster.kind, monster);
  renderBullets();
}

function fireBossVolley(monster: Monster, target: Point, timestamp: number, ring = false): void {
  const sequence = monster.attackSequence ?? 0;
  const aimed = actorAimDirection(
    monster,
    worldPoint(monster, "hitboxOffset"),
    target,
  );
  const stage = bossStage(monster.hp, monster.maxHp);
  const projectiles = ring
    ? bossRingProjectiles(stage, sequence)
    : bossVolleyProjectiles(monster.bossKind!, stage, sequence, aimed);
  for (const projectile of projectiles) {
    queueEnemyBullet(monster, projectile.direction, {
      lateralOffset: projectile.lateralOffset,
      forwardOffset: projectile.forwardOffset,
      damage: monster.bossKind === "glm-hunter" || monster.bossKind === "kimi-spiral" || monster.bossKind === "hy4-wave"
        ? Math.max(1, Math.floor(monster.attackDamage / 2)) : monster.attackDamage,
      radius: monster.bossKind === "glm-hunter" ? 8 : 6,
      style: monster.bossKind === "glm-hunter" ? "shockwave" : "boss",
    });
  }
  monster.attackSequence = sequence + 1;
  monster.attackKind = "ranged";
  if (!ring) monster.lastAttackAt = timestamp;
  saveMonsterState(monster);
  renderer.playEnemyShotSound(monster.kind, monster);
  renderBullets();
}

function summonBossMinions(boss: Monster, timestamp: number): void {
  const stage = bossStage(boss.hp, boss.maxHp);
  const prefix = `${boss.id}::summon-`;
  const alive = currentMonsters.filter(monster => monster.id.startsWith(prefix) && !monster.dead).length;
  const summonedCount = boss.summonedCount ?? 0;
  const count = bossSummonCount(stage, alive);
  let added = 0;
  for (let offset = 0; offset < count; offset += 1) {
    const index = summonedCount + added;
    const minion = monsterSpecForBossSummon(boss, floorNumber(), index);
    const angle = Math.atan2(minion.y - boss.y, minion.x - boss.x);
    const distance = Math.hypot(minion.x - boss.x, minion.y - boss.y);
    const position = [1, 1.45, 1.9].flatMap(scale => Array.from({ length: 12 }, (_, slot) => ({
      x: boss.x + Math.cos(angle + slot * Math.PI / 6) * distance * scale,
      y: boss.y + Math.sin(angle + slot * Math.PI / 6) * distance * scale,
    }))).find(point =>
      roomContainingPoint(point.x, point.y)?.id === boss.roomId &&
      // Minions never materialize in the entrance keep-out zone.
      !isNearArenaEntrance(currentArenaEntrances, point.x, point.y) &&
      isWalkable(point.x, point.y, worldPoint(minion, "footprintRadii")) &&
      !footprintsOverlap(point, worldPoint(minion, "footprintRadii"), player, PLAYER_SPEC.footprintRadii) &&
      monsterFootprintIndex.positionIsClear(minion, point)
    );
    if (!position) break;
    minion.x = position.x;
    minion.y = position.y;
    minion.roomId = boss.roomId;
    minion.hp = minion.maxHp;
    minion.active = true;
    minion.attackWarmupUntil = timestamp + MONSTER_ATTACK_WARMUP_MS;
    currentMonsters.push(minion);
    monsterFootprintIndex.update(minion);
    saveMonsterState(minion);
    renderer.spawnEffect(PLAYER_SPEC.visual.effects?.teleport, minion.x,
      minion.y + worldPoint(minion, "hitboxOffset").y, minion.size);
    added += 1;
  }
  boss.summonedCount = summonedCount + added;
  boss.nextSpecialAt = timestamp + bossSummonCooldown(stage);
  saveMonsterState(boss);
  if (added) {
    renderer.playTeleportSound();
    renderMonsters();
    if (updateFloorPortals()) renderInteractiveObjects();
  }
}

function monsterMoveIsClear(monster: Monster, to: Point, checkPlayer = true, checkMonsters = true): boolean {
  return !wallBlocksSegment(monster, to, worldPoint(monster, "footprintRadii"), wallFootprints) &&
    walkableSegment(monster, to, point => isMonsterWalkable(monster, point.x, point.y, checkPlayer, checkMonsters));
}

function moveMonsterTo(monster: Monster, position: Point): void {
  monster.x = position.x;
  monster.y = position.y;
  monsterFootprintIndex.update(monster);
}

function wallLineOfSight(from: Point, to: Point): boolean {
  return !wallBlocksSegment(from, to, { x: DEFAULT_BULLET_SPEC.radius, y: DEFAULT_BULLET_SPEC.radius }, wallProjectileHitboxes);
}

function hasLineOfSight(from: Point, to: Point): boolean {
  const floorFrom = { x: from.x, y: from.y - PLAYER_SPEC.hitboxOffset.y };
  const floorTo = { x: to.x, y: to.y - PLAYER_SPEC.hitboxOffset.y };
  return wallLineOfSight(from, to) &&
    walkableSegment(from, to, point => !pointBlockedByDecoration(point.x, point.y, DEFAULT_BULLET_SPEC.radius, true)) &&
    walkableSegment(floorFrom, floorTo, point => !pointBlockedByDecoration(point.x, point.y, DEFAULT_BULLET_SPEC.radius, true));
}

function visiblePlayerAimPoint(from: Point): Point | null {
  return visiblePlayerHitPoint(
    playerCollisionCenter(), Math.max(PLAYER_SPEC.hitboxRadii.x, PLAYER_SPEC.hitboxRadii.y),
    // Scenery can intercept projectiles, but only walls block shooting visibility.
    point => wallLineOfSight(from, point),
  );
}

function nearbyPathScenery(monster: Monster): Set<Decoration> {
  const radius = WORLD_GEOMETRY.spatialCellSize;
  const scenery = new Set<Decoration>();
  forSpatialCells(
    monster.x - radius, monster.x + radius, monster.y - radius, monster.y + radius,
    key => {
      for (const item of obstacleCells.get(key) ?? []) {
        if (item.obstacle && item.destructible && !item.destroyed &&
            footprintsOverlap(monster, radius, item, worldPoint(item, "footprintRadii"))) scenery.add(item);
      }
    },
  );
  return scenery;
}

function monsterPathIsUnreachable(monster: Monster, target: Point = player): boolean {
  if (!failedMonsterPaths.has(monster)) return false;
  const unchanged = failedMonsterPaths.unchanged(monster, { ...target, roomId: currentRoomId },
    performance.now());
  if (!unchanged) monster.nextPathRefreshAt = 0;
  return unchanged;
}

function rememberUnreachableMonsterPath(monster: Monster, target: Point = player): void {
  // These are static reachability failures: moving crowds do not change them.
  // Crowd-blocked movement keeps its route and checks the live blockers every tick.
  failedMonsterPaths.remember(monster, nearbyPathScenery(monster),
    { ...target, roomId: currentRoomId }, performance.now() + 2_000 + monster.seed % 500);
}

function monsterApproachPoint(monster: Monster, timestamp: number): Point | null | undefined {
  if (monsterPathIsUnreachable(monster)) return null;
  const crowd = crowdApproaches.get(monster);
  if (crowd) {
    if (crowd.roomId !== currentRoomId || Math.hypot(player.x - crowd.player.x, player.y - crowd.player.y) > 48 ||
      !isMonsterWalkable(monster, crowd.point.x, crowd.point.y, true, false)) {
      crowdApproaches.delete(monster);
    } else {
      if (performance.now() >= crowd.retryAt) {
        crowd.retryAt = performance.now() + 2_000 + monster.seed % 500;
        const closer = freeCrowdApproach(monster);
        if (closer && Math.hypot(closer.x - player.x, closer.y - player.y) <
          Math.hypot(crowd.point.x - player.x, crowd.point.y - player.y) - WORLD_GEOMETRY.pathGridStep / 2) {
          adoptCrowdApproach(monster, closer);
          return closer;
        }
      }
      return crowd.point;
    }
  }
  // Without a route to follow, a denied/backed-off search would otherwise pay
  // for a fresh visibility scan every tick.
  // Undefined means deferred, rather than "no approach exists" (null). The
  // caller must keep the old target and skip planning until the retry is due.
  if (!monster.path?.length && timestamp < Math.max(monster.nextPathRefreshAt ?? 0,
    monster.pathSearchRetryAt ?? 0)) return undefined;
  if (monsterPathPlanningStats) monsterPathPlanningStats.approachScans++;
  return walkableApproachPoint(
    player,
    monster,
    point => isMonsterWalkable(monster, point.x, point.y, true, false),
    point => monster.bossKind
      ? wallLineOfSight(actorCollisionCenter(point, worldPoint(monster, "hitboxOffset")), playerCollisionCenter())
      : hasLineOfSight(actorCollisionCenter(point, worldPoint(monster, "hitboxOffset")), playerCollisionCenter()),
    Math.max(worldPoint(monster, "footprintRadii").x + PLAYER_SPEC.footprintRadii.x,
      worldPoint(monster, "footprintRadii").y + PLAYER_SPEC.footprintRadii.y) + WORLD_GEOMETRY.pathGridStep * 2,
  );
}

function freeCrowdApproach(monster: Monster): Point | null {
  const footprint = worldPoint(monster, "footprintRadii");
  const radius = Math.max(footprint.x + PLAYER_SPEC.footprintRadii.x,
    footprint.y + PLAYER_SPEC.footprintRadii.y) + WORLD_GEOMETRY.pathGridStep * 2;
  if (Math.hypot(monster.x - player.x, monster.y - player.y) > radius * 3) return null;
  const neighbors = [...monsterFootprintIndex.nearby(player, WORLD_GEOMETRY.spatialCellSize)];
  const blocking = monsterBlockingRadii(monster);
  const point = walkableApproachPoint(player, monster,
    point => isMonsterWalkable(monster, point.x, point.y) && neighbors.every(other =>
      other === monster || !other.active || other.pathTargetX === undefined || other.pathTargetY === undefined ||
      !footprintsOverlap(point, blocking, { x: other.pathTargetX, y: other.pathTargetY }, monsterBlockingRadii(other))),
    point => hasLineOfSight(actorCollisionCenter(point, worldPoint(monster, "hitboxOffset")), playerCollisionCenter()),
    radius + Math.max(footprint.x, footprint.y) * 2);
  return point && monsterMoveIsClear(monster, point, false, false) ? point : null;
}

function adoptCrowdApproach(monster: Monster, point: Point): void {
  crowdApproaches.set(monster, { point, player: { ...player }, roomId: currentRoomId,
    retryAt: performance.now() + 2_000 + monster.seed % 500 });
  monster.path = [{ x: monster.x, y: monster.y }, point];
  monster.pathIndex = 1;
  monster.pathPartial = false;
  monster.pathTargetX = point.x;
  monster.pathTargetY = point.y;
  monster.pathPursuitRoomId = currentRoomId;
  monster.pathTargetRoomId = currentRoomId;
  failedMonsterPaths.forget(monster);
}

function monsterPathBounds(monster: Monster, target: Point, via: readonly Point[] = []): {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
} {
  return {
    minX: Math.min(monster.x, target.x, ...via.map(point => point.x)) - WORLD_GEOMETRY.pathBoundsPadding,
    maxX: Math.max(monster.x, target.x, ...via.map(point => point.x)) + WORLD_GEOMETRY.pathBoundsPadding,
    minY: Math.min(monster.y, target.y, ...via.map(point => point.y)) - WORLD_GEOMETRY.pathBoundsPadding,
    maxY: Math.max(monster.y, target.y, ...via.map(point => point.y)) + WORLD_GEOMETRY.pathBoundsPadding,
  };
}

function updateMonsterPath(
  monster: Monster,
  target: Point,
  targetRoomId: number | null,
  timestamp: number,
  fallback?: GraphNode,
  boundsVia: readonly Point[] = [],
  failureTarget: Point = player,
): void {
  if (monster.speed === 0) return;
  if (monsterPathIsUnreachable(monster, failureTarget)) return;
  const targets = fallback ? [target, fallback] : [target];
  if (!monsterPathSearchIsDue(monster, targetRoomId, targets, timestamp, MONSTER_PATH_REFRESH_MS)) return;

  const start = { x: monster.x, y: monster.y };
  // Plan through temporary actors; movement still uses full scenery/player
  // footprints and half-sized monster/monster footprints.
  const walkable = (point: Point): boolean => isMonsterWalkable(monster, point.x, point.y, false, false);
  const footprint = worldPoint(monster, "footprintRadii");
  const key = `${footprint.x},${footprint.y}:${isBoss(monster)}:${monster.spawnSourceId ?? ""}:${targetRoomId}`;
  if (monsterPathPlanningStats) monsterPathPlanningStats.attempts++;
  let route = sharedMonsterPaths.find(key, start, targets, walkable, timestamp,
    (from, to) => !wallBlocksSegment(from, to, footprint, wallFootprints) && walkableSegment(from, to, walkable));
  if (!route) {
    if (!monsterPathSearchBudget.take(timestamp)) {
      monster.pathSearchRetryAt = timestamp + 50 + monster.seed % 50;
      monster.nextPathRefreshAt = monster.pathSearchRetryAt;
      if (monsterPathPlanningStats) monsterPathPlanningStats.budgetDenials++;
      return;
    }
    if (monsterPathPlanningStats) monsterPathPlanningStats.searches++;
    monster.lastPathSearchAt = timestamp;
    route = chooseReachablePath(start, targets, walkable, WORLD_GEOMETRY.pathGridStep, 1800,
      destination => monsterPathBounds(monster, destination, fallback ? [fallback, ...boundsVia] : boundsVia), true);
    if (route) sharedMonsterPaths.remember(key, start, targets, route, timestamp);
  }
  const destination = route?.targetIndex === 1 ? fallback! : target;
  monster.pathSearchRetryAt = undefined;
  monster.path = route?.path ?? [];
  monster.pathPartial = Boolean(route?.partial || route?.targetIndex === 1);
  if (route) monster.blockedWaypoint = undefined;
  monster.pathIndex = route && route.path.length > 1 ? 1 : 0;
  monster.pathPursuitRoomId = targetRoomId;
  monster.pathTargetRoomId = route?.targetIndex === 1 ? fallback!.id : targetRoomId;
  monster.pathTargetX = destination.x;
  monster.pathTargetY = destination.y;
  monster.nextPathRefreshAt = timestamp + MONSTER_PATH_REFRESH_MS + monster.seed % 250;
  if (!route || route.partial) rememberUnreachableMonsterPath(monster, failureTarget);
  else failedMonsterPaths.forget(monster);
}

function attackBlockingScenery(monster: Monster, target: Point, timestamp: number): boolean {
  if (!monsterAttackIsReady(monster, timestamp)) return false;
  const item = meleeBlockingScenery(monster, target, obstacleCells.get(spatialCellKey(monster.x, monster.y)) ?? []);
  if (!item || !wallLineOfSight(monster, item)) return false;
  monster.moveDir = cardinalDirection(item.x - monster.x, item.y - monster.y);
  monster.attackKind = "melee";
  monster.lastAttackAt = timestamp;
  renderer.playMeleeSound(monster);
  damageObstacle(item, monster.attackDamage);
  if (!item.destroyed && !monster.dead && !monster.path?.length) rememberUnreachableMonsterPath(monster);
  return true;
}

function moveMonsterTowards(monster: Monster, target: Point, dt: number, timestamp: number,
  failureTarget: Point = player): void {
  const detour = continueCrowdDetour(monster, monsterMovementSpeed(monster) * dt, timestamp,
    point => monsterMoveIsClear(monster, point));
  if (detour) {
    monster.moveDir = cardinalDirection(detour.x - monster.x, detour.y - monster.y);
    moveMonsterTo(monster, detour);
    monster.moving = true;
    return;
  }
  const waypoint = monster.path?.[monster.pathIndex ?? 0];
  if (!waypoint) {
    monster.moveDir = null;
    attackBlockingScenery(monster, monster.blockedWaypoint ?? target, timestamp);
    return;
  }
  const dx = waypoint.x - monster.x;
  const dy = waypoint.y - monster.y;
  const distance = Math.hypot(dx, dy);

  if (distance <= 10 && monster.path && (monster.pathIndex ?? 0) < monster.path.length - 1 &&
    monsterMoveIsClear(monster, monster.path[(monster.pathIndex ?? 0) + 1]!, false, false)) {
    monster.pathIndex = (monster.pathIndex ?? 0) + 1;
    moveMonsterTowards(monster, target, dt, timestamp, failureTarget);
    return;
  }

  if (distance <= 0.001) {
    monster.moveDir = null;
    monster.moving = false;
    monster.blockedMoveCount = 0;
    attackBlockingScenery(monster, target, timestamp);
    return;
  }

  const step = Math.min(distance, monsterMovementSpeed(monster) * dt);
  const nextX = monster.x + dx / distance * step;
  const nextY = monster.y + dy / distance * step;

  monster.moveDir =
    Math.abs(dx) > Math.abs(dy)
      ? (dx < 0 ? "left" : "right")
      : (dy < 0 ? "up" : "down");

  const walkable = (point: Point): boolean => isMonsterWalkable(monster, point.x, point.y);
  if (!wallBlocksSegment(monster, { x: nextX, y: nextY }, worldPoint(monster, "footprintRadii"), wallFootprints) &&
      walkableSegment(monster, { x: nextX, y: nextY }, walkable)) {
    moveMonsterTo(monster, { x: nextX, y: nextY });
    monster.moving = true;
    monster.blockedMoveCount = 0;
    monster.blockedWaypoint = undefined;
    return;
  }

  const crowdBlocked = monsterMoveIsClear(monster, { x: nextX, y: nextY }, false, false);
  const horizontalStep = { x: nextX, y: monster.y };
  const verticalStep = { x: monster.x, y: nextY };
  const axisSteps = Math.abs(dx) > Math.abs(dy)
    ? [horizontalStep, verticalStep]
    : [verticalStep, horizontalStep];
  for (const candidate of axisSteps) {
    const axisDistance = Math.hypot(candidate.x - monster.x, candidate.y - monster.y);
    // Tiny sideways shuffles are not progress through a crowd. Let sustained
    // avoidance run instead of treating those shuffles as successful pursuit.
    if (axisDistance <= 0.001 || (crowdBlocked && axisDistance < step * 0.2)) continue;
    if (wallBlocksSegment(monster, candidate, worldPoint(monster, "footprintRadii"), wallFootprints) ||
        !walkableSegment(monster, candidate, walkable)) continue;
    monster.moveDir = cardinalDirection(candidate.x - monster.x, candidate.y - monster.y);
    moveMonsterTo(monster, candidate);
    monster.moving = true;
    monster.blockedMoveCount = 0;
    monster.blockedWaypoint = undefined;
    return;
  }

  // A crowd or player is temporarily occupying an otherwise valid step.
  // Wait on this waypoint instead of discarding the path and running A* again.
  if (crowdBlocked) {
    monster.moving = false;
    monster.moveDir = null;
    monster.blockedMoveCount = 0;
    if (monster.nextCrowdAvoidanceAt === undefined) {
      monster.nextCrowdAvoidanceAt = timestamp + 400 + monster.seed % 200;
    } else if (timestamp >= monster.nextCrowdAvoidanceAt) {
      monster.nextCrowdAvoidanceAt = timestamp + 400 + monster.seed % 200;
      // Followers can have passed a shared join point while sidestepping a
      // neighbor. Advance to a visible route point rather than turning back
      // into that neighbor just to touch the old waypoint.
      const pathIndex = monster.pathIndex ?? 0;
      for (let index = Math.min(pathIndex + 12, monster.path!.length - 1); index > pathIndex; index--) {
        const point = monster.path![index]!;
        if (Math.hypot(point.x - monster.x, point.y - monster.y) > WORLD_GEOMETRY.spatialCellSize ||
          !monsterMoveIsClear(monster, point, false, false)) continue;
        monster.pathIndex = index;
        break;
      }
      const ahead = monster.path![monster.pathIndex ?? 0]!;
      const aheadDistance = Math.hypot(ahead.x - monster.x, ahead.y - monster.y);
      const aheadStep = Math.min(aheadDistance, monsterMovementSpeed(monster) * dt);
      const next = aheadDistance > 0 ? { x: monster.x + (ahead.x - monster.x) / aheadDistance * aheadStep,
        y: monster.y + (ahead.y - monster.y) / aheadDistance * aheadStep } : { x: monster.x, y: monster.y };
      if (aheadDistance > 0 && monsterMoveIsClear(monster, next)) {
        monster.moveDir = cardinalDirection(next.x - monster.x, next.y - monster.y);
        moveMonsterTo(monster, next);
        monster.moving = true;
        return;
      }
      const blockers = monsterFootprintIndex.blockingMonsters(monster, next);
      if (!blockers.size) return;
      // Avoid converging on a donor's occupied goal: reserve a nearby free
      // approach position using local checks, without asking A* for a new route.
      const approach = !isBoss(monster) ? freeCrowdApproach(monster) : null;
      if (approach) {
        adoptCrowdApproach(monster, approach);
        return;
      }
      const sidestep = beginCrowdDetour(monster, { x: ahead.x - monster.x, y: ahead.y - monster.y },
        blockers, monsterMovementSpeed(monster) * dt, timestamp, point => monsterMoveIsClear(monster, point));
      if (sidestep) {
        monster.moveDir = cardinalDirection(sidestep.x - monster.x, sidestep.y - monster.y);
        moveMonsterTo(monster, sidestep);
        monster.moving = true;
      }
    }
    return;
  }

  monster.path = [];
  monster.blockedWaypoint = { ...waypoint };
  monster.nextPathRefreshAt = 0;
  monster.blockedMoveCount = (monster.blockedMoveCount ?? 0) + 1;
  if (monster.blockedMoveCount < 4 && !monster.miniboss) return;
  if (attackBlockingScenery(monster, waypoint, timestamp)) return;
  const escaped = monsterEscapeStep(
    monster,
    { x: dx, y: dy },
    Math.max(step, 6),
    point => !wallBlocksSegment(monster, point, worldPoint(monster, "footprintRadii"), wallFootprints) &&
      walkableSegment(monster, point, walkable),
    monster.seed + monster.blockedMoveCount,
  );
  if (escaped) {
    const escapeDx = escaped.x - monster.x;
    const escapeDy = escaped.y - monster.y;
    monster.moveDir = cardinalDirection(escapeDx, escapeDy);
    moveMonsterTo(monster, escaped);
    monster.moving = true;
    monster.blockedMoveCount = 0;
    monster.blockedWaypoint = undefined;
  } else {
    rememberUnreachableMonsterPath(monster, failureTarget);
  }
}

function teleportBoss(monster: Monster, playerRoom: GraphNode, timestamp: number, stage: BossStage): boolean {
  const clear = (point: Point): boolean =>
    roomContainingPoint(point.x, point.y)?.id === playerRoom.id &&
    isMonsterWalkable(monster, point.x, point.y) &&
    Math.hypot(point.x - monster.x, point.y - monster.y) >= 140 &&
    Math.hypot(point.x - player.x, point.y - player.y) >= Math.max(worldPoint(monster, "footprintRadii").x + PLAYER_SPEC.footprintRadii.x,
      worldPoint(monster, "footprintRadii").y + PLAYER_SPEC.footprintRadii.y) + 120 &&
    monsterFootprintIndex.positionIsClear(monster, point);
  const destination = bossTeleportDestination(player, monster.attackSequence ?? 0, 320, clear,
    point => hasLineOfSight(
      actorCollisionCenter(point, worldPoint(monster, "hitboxOffset")),
      playerCollisionCenter(),
    ));
  if (!destination) {
    monster.nextSpecialAt = timestamp + 800;
    return false;
  }

  const effect = PLAYER_SPEC.visual.effects?.teleport;
  const effectOffsetY = worldPoint(monster, "hitboxOffset").y;
  renderer.spawnEffect(effect, monster.x, monster.y + effectOffsetY, monster.size);
  moveMonsterTo(monster, destination);
  monster.roomId = playerRoom.id;
  monster.path = [];
  monster.pathIndex = 0;
  monster.nextPathRefreshAt = 0;
  monster.moving = false;
  monster.attackWarmupUntil = timestamp + 650;
  monster.lastAttackAt = timestamp - bossStageCooldown(monster.attackCooldownMs, stage) + 650;
  monster.nextSpecialAt = timestamp + bossTeleportCooldown(stage);
  renderer.spawnEffect(effect, monster.x, monster.y + effectOffsetY, monster.size);
  renderer.playTeleportSound();
  saveMonsterState(monster);
  return true;
}

function retreatBoss(monster: Monster, playerRoom: GraphNode, dt: number): void {
  const dx = monster.x - player.x;
  const dy = monster.y - player.y;
  const distance = Math.hypot(dx, dy);
  if (distance < 0.001 || distance >= 360) return;
  const step = monsterMovementSpeed(monster) * dt;
  for (const angle of [0, 0.7, -0.7]) {
    const cosine = Math.cos(angle);
    const sine = Math.sin(angle);
    const point = {
      x: monster.x + (dx * cosine - dy * sine) / distance * step,
      y: monster.y + (dx * sine + dy * cosine) / distance * step,
    };
    if (roomContainingPoint(point.x, point.y)?.id !== playerRoom.id ||
      !monsterMoveIsClear(monster, point)) continue;
    moveMonsterTo(monster, point);
    monster.moving = true;
    return;
  }
}

function strafeBoss(
  monster: Monster,
  playerRoom: GraphNode,
  dt: number,
  timestamp: number,
  kind: "kimi-spiral" | "hy4-wave",
): void {
  for (const direction of bossRangedMovement(kind, monster, player, timestamp, monster.seed)) {
    const point = {
      x: monster.x + direction.x * monsterMovementSpeed(monster) * dt,
      y: monster.y + direction.y * monsterMovementSpeed(monster) * dt,
    };
    if (roomContainingPoint(point.x, point.y)?.id !== playerRoom.id ||
      !monsterMoveIsClear(monster, point)) continue;
    moveMonsterTo(monster, point);
    monster.moving = true;
    return;
  }
}

/** Returns true while the telegraphed charge or its recovery replaces normal pursuit. */
function updateGlmCharge(monster: Monster, dt: number, timestamp: number, stage: BossStage, sharesPlayerRoom: boolean): boolean {
  if (monster.chargeWindupUntil !== undefined) {
    if (timestamp < monster.chargeWindupUntil) return true;
    monster.chargeWindupUntil = undefined;
    monster.chargeUntil = timestamp + bossChargeDuration(stage);
  }

  if (monster.chargeUntil !== undefined) {
    if (timestamp < monster.chargeUntil && monster.chargeDirection) {
      const next = {
        x: monster.x + monster.chargeDirection.x * monsterMovementSpeed(monster) * bossChargeSpeedMultiplier(stage) * dt,
        y: monster.y + monster.chargeDirection.y * monsterMovementSpeed(monster) * bossChargeSpeedMultiplier(stage) * dt,
      };
      if (monsterMoveIsClear(monster, next, false)) {
        moveMonsterTo(monster, next);
        monster.moving = true;
      } else {
        monster.chargeUntil = timestamp;
      }
      if (!monster.chargeHit && Math.hypot(monster.x - player.x, monster.y - player.y) <= monster.attackRange &&
        hasLineOfSight(actorCollisionCenter(monster, worldPoint(monster, "hitboxOffset")), playerCollisionCenter())) {
        monster.chargeHit = true;
        monster.attackKind = "melee";
        monster.lastAttackAt = timestamp;
        renderer.playMeleeSound(monster);
        applyPlayerDamage(monster.attackDamage);
      }
      if (timestamp < monster.chargeUntil) return true;
    }
    monster.chargeUntil = undefined;
    monster.chargeDirection = undefined;
    monster.chargeRecoverUntil = timestamp + GLM_HUNTER_ATTACKS.chargeRecoveryMs;
    return true;
  }

  if (monster.chargeRecoverUntil !== undefined) {
    if (timestamp < monster.chargeRecoverUntil) return true;
    monster.chargeRecoverUntil = undefined;
  }
  if (!sharesPlayerRoom) return false;
  if (monster.nextSpecialAt === undefined) monster.nextSpecialAt = timestamp + GLM_HUNTER_ATTACKS.initialChargeDelayMs;
  const distance = Math.hypot(player.x - monster.x, player.y - monster.y);
  if (timestamp < monster.nextSpecialAt || distance < monster.attackRange * 1.5 || distance > 800) return false;

  monster.chargeDirection = { x: (player.x - monster.x) / distance, y: (player.y - monster.y) / distance };
  monster.chargeHit = false;
  monster.chargeWindupUntil = timestamp + GLM_HUNTER_ATTACKS.chargeWindupMs;
  monster.nextSpecialAt = timestamp + bossChargeCooldown(stage);
  monster.moveDir = cardinalDirection(player.x - monster.x, player.y - monster.y);
  renderer.spawnEffect(monster.visual.effects?.damage, monster.x, monster.y, monster.size, { lightColor: 0xff8b4d });
  return true;
}

function updateBoss(monster: Monster, dt: number, timestamp: number): boolean | void {
  if (currentRoomId === null) return;
  const stage = bossStage(monster.hp, monster.maxHp);
  const attackReady =
    (monster.attackWarmupUntil === undefined || timestamp >= monster.attackWarmupUntil) &&
    timestamp - monster.lastAttackAt >= bossStageCooldown(monster.attackCooldownMs, stage);
  const playerRoom = roomContainingPoint(player.x, player.y);
  const sharesPlayerRoom = playerRoom?.id === monster.roomId;
  let nextRoom: GraphNode | undefined;
  if (!sharesPlayerRoom && playerRoom) {
    const nextRoomId = nextRoomTowardPlayer.get(monster.roomId);
    nextRoom = nextRoomId === undefined ? undefined : currentRoomsById.get(nextRoomId);
    if (!nextRoom) return;
  }
  const charging = monster.bossKind === "glm-hunter" &&
    updateGlmCharge(monster, dt, timestamp, stage, sharesPlayerRoom);
  if (charging) return;
  const approach = monsterApproachPoint(monster, timestamp);
  if (monster.bossKind === "glm-hunter") {
    if (approach !== undefined && (approach || nextRoom)) {
      updateMonsterPath(monster, approach ?? nextRoom!, playerRoom?.id ?? currentRoomId, timestamp, nextRoom);
      moveMonsterTowards(monster, approach ?? nextRoom!, dt, timestamp);
    }
  } else if (!sharesPlayerRoom) {
    const destination = approach === undefined ? undefined : approach ?? nextRoom;
    if (destination) {
      updateMonsterPath(monster, destination, playerRoom?.id ?? currentRoomId, timestamp, nextRoom);
      moveMonsterTowards(monster, destination, dt, timestamp);
    }
  } else if (monster.bossKind === "deepseek-summoner" && playerRoom) {
    retreatBoss(monster, playerRoom, dt);
  } else if (playerRoom && (monster.bossKind === "kimi-spiral" || monster.bossKind === "hy4-wave")) {
    strafeBoss(monster, playerRoom, dt, timestamp, monster.bossKind);
  }
  const playerDistance = Math.hypot(player.x - monster.x, player.y - monster.y);
  monster.moveDir = cardinalDirection(player.x - monster.x, player.y - monster.y);
  const aimPoint = playerDistance <= monster.projectileRange
    ? visiblePlayerAimPoint(actorCollisionCenter(monster,
      worldPoint(monster, "hitboxOffset"))) : null;

  if (monster.bossKind === "deepseek-summoner") {
    if (monster.nextSpecialAt === undefined) monster.nextSpecialAt = timestamp + 1_300;
    if (sharesPlayerRoom && timestamp >= monster.nextSpecialAt) summonBossMinions(monster, timestamp);
    if (aimPoint && attackReady) fireBossVolley(monster, aimPoint, timestamp);
    return;
  }

  if (monster.bossKind === "qwen-teleporter") {
    if (monster.nextSpecialAt === undefined) monster.nextSpecialAt = timestamp + 3_200;
    if (sharesPlayerRoom && playerRoom && timestamp >= monster.nextSpecialAt) {
      return teleportBoss(monster, playerRoom, timestamp, stage);
    }
    if (aimPoint && attackReady) fireBossVolley(monster, aimPoint, timestamp);
    return;
  }

  if (monster.bossKind === "kimi-spiral") {
    if (monster.nextVolleyAt === undefined) monster.nextVolleyAt = timestamp + 650;
    if (aimPoint && timestamp >= monster.nextVolleyAt) {
      fireBossVolley(monster, aimPoint, timestamp);
      monster.nextVolleyAt = timestamp + kimiSpiralCooldown(stage);
    }
    return;
  }

  if (monster.bossKind === "hy4-wave") {
    if (aimPoint && attackReady) fireBossVolley(monster, aimPoint, timestamp);
    if (monster.nextVolleyAt === undefined) monster.nextVolleyAt = timestamp + GLM_HUNTER_ATTACKS.initialRingDelayMs * 2;
    if (aimPoint && timestamp >= monster.nextVolleyAt) {
      fireBossVolley(monster, aimPoint, timestamp, true);
      monster.nextVolleyAt = timestamp + hy4RingCooldown(stage);
    }
    return;
  }

  if (playerDistance <= monsterMeleeRange(monster) && attackReady &&
    hasLineOfSight(actorCollisionCenter(monster, worldPoint(monster, "hitboxOffset")), playerCollisionCenter())) {
    monster.attackKind = "melee";
    monster.lastAttackAt = timestamp;
    renderer.playMeleeSound(monster);
    applyPlayerDamage(monster.attackDamage);
  }
  if (monster.nextVolleyAt === undefined) monster.nextVolleyAt = timestamp + GLM_HUNTER_ATTACKS.initialRingDelayMs;
  if (timestamp >= monster.nextVolleyAt && aimPoint) {
    fireBossVolley(monster, aimPoint, timestamp, true);
    monster.nextVolleyAt = timestamp + bossRingCooldown(stage);
  }
}

function renderBullets(): void {
  renderer.renderBullets(bullets);
}

function shootBullet(): boolean {
  if (!playerAlive || teleportPauseActive) return false;

  const now = performance.now();
  if (now - lastPlayerShotAt < currentWeapon.fireCooldownMs / playerState.shotRateMultiplier) return false;
  lastPlayerShotAt = now;
  lastPlayerActivityAt = now;
  runStats.shotsFired += 1;
  gameCanvasHost.dataset.shotsFired = String(runStats.shotsFired);
  playPlayerShootFrames();
  renderer.playWeaponShotSound(currentWeapon.kind);

  const projectiles = extraProjectiles(
    projectilesForWeapon(currentWeapon, playerFacing, weaponShotSequence), playerState.powerups.shot_pattern ?? 0,
  );
  for (const [index, projectile] of projectiles.entries()) {
    const muzzleDistance = Math.max(PLAYER_SPEC.hitboxRadii.x, PLAYER_SPEC.hitboxRadii.y) + projectile.radius + 7;
    const origin = actorProjectileOrigin(
      player,
      playerFacing,
      PLAYER_SPEC.hitboxOffset,
      muzzleDistance,
      projectile.lateralOffset,
    );
    bullets.push({
      id: `${now}-${weaponShotSequence}-${index}`,
      owner: "player",
      damage: playerAttackDamage(playerState, projectile.damage),
      ...origin,
      vx: projectile.direction.x * projectile.speed,
      vy: projectile.direction.y * projectile.speed,
      depthOffsetY: -PLAYER_SPEC.hitboxOffset.y,
      traveled: 0,
      radius: projectile.radius,
      maxDistance: projectile.range,
      style: "player",
      weaponKind: currentWeapon.kind,
    });
  }
  gameCanvasHost.dataset.lastPlayerVolley = String(projectiles.length);
  weaponShotSequence += 1;
  const resources = resourcesAfterShot(playerState, currentWeaponAmmo);
  const usedEnergy = resources.energy < playerState.energy;
  if (resources.energy !== playerState.energy) {
    playerState.energy = resources.energy;
    updateEnergyUi();
  }
  if (currentWeaponAmmo !== null) {
    currentWeaponAmmo = resources.ammo;
    if (currentWeaponAmmo === 0 && !usedEnergy) equipDefaultWeapon();
    else updateWeaponUi();
  }

  renderBullets();
  return true;
}

function requestPlayerShot(): void {
  queuedPlayerShot = !shootBullet();
}

function updateSecurityDoors(): void {
  const now = performance.now();
  for (const door of currentSecurityDoors.values()) {
    const known = visitedCorridors.has(door.linkId) || (door.roomDoorRoomId !== undefined &&
      (visitedRooms.has(door.roomDoorRoomId) || visitedRooms.has(door.roomDoorSourceId ?? -1)));
    if (door.hp <= 0 || !known) continue;
    if (approachRoomSecurityDoor(door, player, now, visitedRooms)) saveObstacleState(door);
    const threatened = securityDoorCanSeal(door, now) && currentMonsters.some(monster => monster.active && !monster.dead &&
      distanceSquared(monster, door.position) <= SECURITY_DOOR_RADIUS ** 2);
    const leaf = securityDoorLeafFootprint(door);
    // Let actors already crossing clear the doorway before making it solid.
    const occupied = threatened && (ellipseOverlapsWall(player, PLAYER_SPEC.footprintRadii, leaf) ||
      currentMonsters.some(monster => monster.active && !monster.dead &&
        ellipseOverlapsWall(monster, worldPoint(monster, "footprintRadii"), leaf)));
    renderer.updateSecurityDoor(door.id, threatened, occupied);
  }
}

/** Divert pursuit before asking A* for a route through a closed leaf. */
function handleSecurityDoorPursuit(monster: Monster, dt: number, timestamp: number): boolean {
  if (!closedSecurityLeaves.rects.length) return false;
  const footprint = worldPoint(monster, "footprintRadii");
  const waypoint = monster.path?.[monster.pathIndex ?? 0];
  // A bend can put the leaf outside the actor/player bounding box entirely.
  // Also inspect doors on this actor's corridor and its adjoining rooms.
  const leaves = closedSecurityLeaves.candidates(monster, player, footprint);
  for (const leaf of closedSecurityLeavesByRoom.get(monster.roomId) ?? []) leaves.add(leaf);
  for (const leaf of closedSecurityLeavesByLink.get(monster.spawnCorridorId ?? "") ?? []) leaves.add(leaf);
  let blocker: { door: SecurityDoor; leaf: WallRect; distance: number } | undefined;
  for (const leaf of leaves) {
    const door = currentSecurityDoors.get(leaf.securityDoorId!);
    if (!door) continue;
    if (door.destroyed || !securityDoorCanSeal(door, timestamp)) continue;
    const axis = door.side === "E" ? "x" : "y";
    const lateral = axis === "x" ? "y" : "x";
    const midline = axis === "x" ? leaf.x + leaf.width / 2 : leaf.y + leaf.height / 2;
    const actorSide = monster[axis] - midline;
    const playerSide = player[axis] - midline;
    const link = currentLinksById.get(door.linkId);
    const corridorDistance = link && door.roomDoorRoomId === undefined
      ? corridorDoorDistance(link, door.position, monster, player, monster.roomId, currentRoomId,
        nextRoomTowardPlayer.get(monster.roomId)) : null;
    // Unexplored corridors are still solid. Target their doors when they sit on
    // the route or right beside the stuck monster, not because a distant line
    // happens to pass through their frame.
    const known = visitedCorridors.has(door.linkId) || visitedRooms.has(door.roomDoorRoomId ?? -1) ||
      visitedRooms.has(door.roomDoorSourceId ?? -1);
    if (!known && corridorDistance === null &&
        distanceSquared(monster, door.position) > SECURITY_DOOR_RADIUS ** 2) continue;
    if (actorSide * playerSide >= 0 && corridorDistance === null) continue;
    // Check the full frame when choosing a pursuit target; aim at the leaf below.
    const span = WORLD_GEOMETRY.corridorHalfWidth * 2;
    const edge = door[lateral] - span / 2;
    const crossesLeaf = (target: Point): boolean => {
      if (actorSide * (target[axis] - midline) >= 0) return false;
      const progress = -actorSide / (target[axis] - monster[axis]);
      const crossing = monster[lateral] + (target[lateral] - monster[lateral]) * progress;
      return crossing >= edge - footprint[lateral] && crossing <= edge + span + footprint[lateral];
    };
    // The player's direct line or the monster's current route reaches the leaf.
    // Also cover a player stepping sideways after passing the leaf while the
    // monster is still on its straight approach within the corridor.
    const onApproach = monster[lateral] >= edge && monster[lateral] <= edge + span &&
      Math.abs(actorSide) <= SECURITY_DOOR_RADIUS && Math.abs(playerSide) <= SECURITY_DOOR_RADIUS &&
      Math.abs(player[lateral] - door[lateral]) <= WORLD_GEOMETRY.corridorHalfWidth * 2;
    if (corridorDistance === null && !crossesLeaf(player) && !(waypoint && crossesLeaf(waypoint)) && !onApproach) continue;
    const distance = corridorDistance ?? Math.abs(actorSide);
    if (!blocker || distance < blocker.distance) blocker = { door, leaf, distance };
  }
  if (!blocker) return false;

  // Corridor projections and stale waypoints can nominate an unrelated door.
  // Actual player access takes priority, including a shot around a door frame
  // or a cached detour that bypasses the leaf. Do not run a new A* search here.
  const attackCenter = actorCollisionCenter(monster, worldPoint(monster, "hitboxOffset"));
  const playerTarget = playerCollisionCenter();
  const attackRange = monster.attackPattern === "melee" ? monsterMeleeRange(monster) : monsterEngagementRange(monster);
  if (distanceSquared(attackCenter, playerTarget) <= attackRange ** 2 &&
      (monster.attackPattern === "melee" ? wallLineOfSight(attackCenter, playerTarget) : visiblePlayerAimPoint(attackCenter))) return false;
  if (monster.speed > 0 && hasClearRouteTo(monster, player,
    monster.pathPartial ? [] : monster.path ?? [], monster.pathIndex ?? 0,
    (from, to) => !wallBlocksSegment(from, to, footprint, wallFootprints) &&
      walkableSegment(from, to, point => isMonsterWalkable(monster, point.x, point.y, false, false)))) return false;

  const { door, leaf } = blocker;
  const vertical = door.side === "E";
  const axis = vertical ? "x" : "y";
  const lateral = vertical ? "y" : "x";
  const span = vertical ? leaf.height : leaf.width;
  const thickness = vertical ? leaf.width : leaf.height;
  const nearSide = monster[axis] < leaf[axis] + thickness / 2 ? -1 : 1;
  const face = leaf[axis] + (nearSide === 1 ? thickness : 0);
  const aim = securityDoorAimPoint(leaf, attackCenter, door.side);
  const reach = Math.abs(monster[axis] - face);
  monster.moveDir = cardinalDirection(aim.x - attackCenter.x, aim.y - attackCenter.y);
  const shotRange = Math.min(monsterEngagementRange(monster), monster.projectileRange);
  const ranged = monster.attackPattern !== "melee" && distanceSquared(attackCenter, aim) <= shotRange ** 2;
  if (ranged && wallHitBySegment(attackCenter, aim, { x: 1, y: 1 }, wallProjectileHitboxes)?.securityDoorId === door.id) {
    if (monsterAttackIsReady(monster, timestamp)) {
      shootEnemyVolley(monster, actorAimDirection(monster, worldPoint(monster, "hitboxOffset"), aim), timestamp);
    }
    return true;
  }

  const margin = Math.min(span / 2, Math.max(16, footprint[lateral] + 4));
  const edge = { ...monster, [axis]: face + nearSide * 2,
    [lateral]: Math.max(leaf[lateral] + margin, Math.min(monster[lateral], leaf[lateral] + span - margin)) };
  if (monster.attackPattern === "melee" && distanceSquared(monster, edge) <= monsterMeleeRange(monster) ** 2 &&
      !wallBlocksSegment(monster, edge, { x: 1, y: 1 }, wallFootprints)) {
    if (monsterAttackIsReady(monster, timestamp)) bashSecurityDoor(monster, door, timestamp);
    return true;
  }
  if (monster.speed === 0) return true;

  // Route around corridor bends to the near face. A straight local step here
  // would run into the wall at the corner, while routing to the player would
  // repeatedly search across the closed leaf.
  const approach = { ...edge, [axis]: face + nearSide * (footprint[axis] + 4),
    [lateral]: Math.abs(monster[lateral] - door[lateral]) > span ? leaf[lateral] + span / 2 : edge[lateral] };
  const directGeometryClear = !wallBlocksSegment(monster, approach, footprint, wallFootprints) &&
    walkableSegment(monster, approach, point => isGeometryWalkable(point.x, point.y, footprint));
  if (!directGeometryClear) {
    // Let the normal target-staleness and failure backoff handle a moving
    // approach point; forcing a retry here defeated both throttles.
    updateMonsterPath(monster, approach, currentRoomId, timestamp, undefined,
      currentLinksById.get(door.linkId)?.points, approach);
    moveMonsterTowards(monster, approach, dt, timestamp, approach);
    return true;
  }

  // Crowded monsters wait at the door instead of repeatedly searching for a
  // route around one another.
  const distance = Math.hypot(approach.x - monster.x, approach.y - monster.y);
  const step = Math.min(distance, monsterMovementSpeed(monster) * dt);
  if (reach > 0 && step > 0) {
    const next = { x: monster.x + (approach.x - monster.x) * step / distance,
      y: monster.y + (approach.y - monster.y) * step / distance };
    if (monsterMoveIsClear(monster, next)) {
      moveMonsterTo(monster, next);
      monster.moving = true;
    } else {
      attackBlockingScenery(monster, approach, timestamp);
    }
  }
  return true;
}

function bashSecurityDoor(monster: Monster, door: SecurityDoor, timestamp: number): void {
  monster.attackKind = "melee";
  monster.lastAttackAt = timestamp;
  renderer.playMeleeSound(door);
  damageObstacle(door, monster.attackDamage);
}

function updateBullets(dt: number): void {
  if (!bullets.length) return;

  const survivors = [];
  // Share one discovery-filtered list across this tick's player projectiles.
  const homingTargets = playerState.aimAid > 0 && bullets.some(bullet => bullet.owner === "player")
    ? revealedHomingTargets(currentMonsters, floorGeometry, visitedRooms, visitedCorridors) : [];

  for (const bullet of bullets) {
    if (bullet.owner === "player" && playerState.aimAid > 0) {
      steerPlayerBullet(bullet, homingTargets, playerState.aimAid, dt);
    }
    const stepX = bullet.vx * dt;
    const stepY = bullet.vy * dt;
    const stepDistance = Math.hypot(stepX, stepY);

    // Sub-step fast bullets so they do not tunnel through monsters/walls.
    const segments = Math.max(1, Math.ceil(stepDistance / 8));
    const dx = stepX / segments;
    const dy = stepY / segments;
    let alive = true;

    for (let i = 0; i < segments && alive; i++) {
      bullet.x += dx;
      bullet.y += dy;
      bullet.traveled += Math.hypot(dx, dy);
      const bulletRadius = bullet.radius ?? DEFAULT_BULLET_SPEC.radius;

      if (bullet.traveled >= (bullet.maxDistance ?? DEFAULT_BULLET_SPEC.maxDistance)) {
        alive = false;
        break;
      }
      const wall = wallHitBySegment({ x: bullet.x - dx, y: bullet.y - dy }, bullet,
        { x: bulletRadius, y: bulletRadius }, wallProjectileHitboxes);
      if (wall) {
        renderBulletImpact(bullet);
        const door = wall.securityDoorId && currentSecurityDoors.get(wall.securityDoorId);
        if (door) damageObstacle(door,
          bullet.owner === "player" ? criticalBulletDamage(playerState, bullet.damage) : bullet.damage);
        alive = false;
        break;
      }

      if (bullet.owner === "player") {
        for (const monster of monsterCollisionCandidates(monsterCells, bullet, bulletRadius)) {
          if (!monster.active || monster.dead) continue;

          if (projectileHitsCircle(
            actorCollisionCenter(monster, worldPoint(monster, "hitboxOffset")),
            worldPoint(monster, "hitboxRadii"),
            bullet,
            bulletRadius,
          )) {
            damageMonster(monster, criticalBulletDamage(playerState, bullet.damage), bullet);
            alive = false;
            break;
          }
        }
      }

      if (!alive) break;

      if (bullet.owner === "enemy") {
        if (projectileHitsCircle(playerCollisionCenter(), PLAYER_SPEC.hitboxRadii, bullet, bulletRadius)) {
          applyPlayerDamage(bullet.damage, bullet);
          alive = false;
          break;
        }
      }

      for (const item of sceneryHitboxCells.get(spatialCellKey(bullet.x, bullet.y)) ?? []) {
        if (!sceneryBlocksProjectiles(item)) continue;

        if (projectileHitsDecoration(item, bullet, bulletRadius)) {
          if (item.destructible) damageObstacle(item,
            bullet.owner === "player" ? criticalBulletDamage(playerState, bullet.damage) : bullet.damage, bullet);
          else renderBulletImpact(bullet);
          alive = false;
          break;
        }
      }
    }

    if (alive) survivors.push(bullet);
  }

  bullets = survivors;
  renderBullets();
}

function rebuildRoomRouting(): void {
  if (!roomRoutingDirty || !currentLayout || currentRoomId === null) return;
  roomRoutingDirty = false;
  nextRoomTowardPlayer = new Map([[currentRoomId, currentRoomId]]);
  const adjacency = connectedRoomAdjacency(currentLayout, visitedRooms);
  const queue = [currentRoomId];
  for (let index = 0; index < queue.length; index += 1) {
    const roomId = queue[index]!;
    for (const neighbor of adjacency.get(roomId) ?? []) {
      if (nextRoomTowardPlayer.has(neighbor)) continue;
      nextRoomTowardPlayer.set(neighbor, roomId);
      queue.push(neighbor);
    }
  }
}


function gameTick(timestamp: number): void {
  gameAnimationFrame = requestAnimationFrame(gameTick);
  if (nextGameTick !== null && timestamp + 0.25 < nextGameTick) return;
  nextGameTick = nextGameTick === null
    ? timestamp + GAME_TICK_INTERVAL_MS
    : Math.max(timestamp + GAME_TICK_INTERVAL_MS, nextGameTick + GAME_TICK_INTERVAL_MS);
  const startedAt = DEBUG_MODE ? performance.now() : 0;
  runGameTick(timestamp);
  if (DEBUG_MODE) {
    tickSampleTotalMs += performance.now() - startedAt;
    tickSampleCount += 1;
  }
}

function runGameTick(timestamp: number): void {
  renderer.updateLighting(timestamp);
  renderer.updateFootsteps(timestamp);
  updateMinimapVisibility(timestamp);

  if (teleportPauseActive || !playerAlive || !currentLayout) {
    lastGameTick = timestamp;
    setPlayerMoving(false, timestamp);
    return;
  }

  if (lastGameTick == null) {
    lastGameTick = timestamp;
    return;
  }

  const elapsedMs = Math.max(0, timestamp - lastGameTick);
  const dt = Math.min(0.05, elapsedMs / 1_000);
  lastGameTick = timestamp;
  const previousHp = playerState.hp;
  const previousEnergy = playerState.energy;
  const regenerated = regeneratePlayer(playerState, currentWeapon, currentWeaponAmmo, elapsedMs);
  if (playerState.hp !== previousHp) updateHealthUi();
  if (playerState.energy !== previousEnergy) updateEnergyUi();
  if (regenerated.ammo !== currentWeaponAmmo) {
    currentWeaponAmmo = regenerated.ammo;
    updateWeaponUi();
  }
  // Monster movement happens after dash and bullet collisions; refresh their hitboxes each tick.
  monsterCells = indexMonsterHitboxes(currentMonsters);

  for (const monster of currentMonsters) advanceMonsterStatuses(monster, elapsedMs);
  updatePlayerProtectionVisual(timestamp);
  updateEnergyDash(dt);
  updateBullets(dt);
  updateMonsterSpawners(timestamp);
  const room = currentRoomId !== null ? currentRoomsById.get(currentRoomId) : undefined;
  if (room?.isBossArena === true) updateBossFightForRoom(room);
  else if (room) updateRoomAmbush(room);
  for (const monster of currentMonsters) monsterFootprintIndex.update(monster);
  updateContentPoints(timestamp);
  renderer.updateDecorationAnimations(currentDecorations, timestamp);
  renderer.updateShadowOffsets(currentDecorations, timestamp);

  rebuildRoomRouting();

  const aggroRadius = monsterAggroRadiusOverride ?? renderer.monsterAggroRadius();
  const playerTarget = playerCollisionCenter();
  for (const monster of currentMonsters) {
    if (!monster.active || monster.dead) continue;
    monster.moving = false;
    if ((monster.stunRemainingMs ?? 0) > 0) continue;
    if (!renderer.isWithinMonsterActivityRange(monster.x, monster.y)) {
      monster.path = [];
      monster.pathIndex = 0;
      monster.nextPathRefreshAt = Infinity;
      continue;
    }
    if (monster.nextPathRefreshAt === Infinity) monster.nextPathRefreshAt = 0;

    // Newly-appeared monsters stand still until their attack warmup elapses.
    if (monster.attackWarmupUntil !== undefined && timestamp < monster.attackWarmupUntil) {
      monster.path = [];
      monster.pathIndex = 0;
      monster.nextPathRefreshAt = 0;
      continue;
    }

    // Monsters do not notice the player outside their aggro radius (one screen),
    // so skip pursuit and pathfinding until the player closes the distance.
    if (!isBoss(monster) && !monsterWithinAggroRange(monster, playerTarget, aggroRadius)) {
      monster.path = [];
      monster.pathIndex = 0;
      monster.nextPathRefreshAt = Infinity;
      continue;
    }
    if (monster.nextPathRefreshAt === Infinity) monster.nextPathRefreshAt = 0;

    const containingRoom = roomContainingPoint(monster.x, monster.y);
    if (containingRoom && visitedRooms.has(containingRoom.id)) {
      monster.roomId = containingRoom.id;
    }

    if (isBoss(monster)) {
      const from = { x: monster.x, y: monster.y };
      const teleported = updateBoss(monster, dt, timestamp);
      if (teleported) crushSceneryUnderBoss(monster, monster);
      else if (from.x !== monster.x || from.y !== monster.y) crushSceneryUnderBoss(monster, from);
      if (pointBlockedByDecoration(monster.x, monster.y, worldPoint(monster, "footprintRadii"), true)) {
        moveMonsterTo(monster, from);
        monster.moving = false;
      }
      continue;
    }

    if (handleSecurityDoorPursuit(monster, dt, timestamp)) continue;

    const nextRoomId = nextRoomTowardPlayer.get(monster.roomId);
    if (nextRoomId === undefined && !monster.spawnCorridorId) continue;

    if (monster.speed === 0) {
      const target = playerCollisionCenter();
      const monsterCenter = actorCollisionCenter(
        monster,
        worldPoint(monster, "hitboxOffset"),
      );
      monster.moveDir = cardinalDirection(target.x - monsterCenter.x, target.y - monsterCenter.y);
      const playerDistance = Math.hypot(target.x - monsterCenter.x, target.y - monsterCenter.y);
      const aimPoint = playerDistance <= monsterEngagementRange(monster)
        ? visiblePlayerAimPoint(monsterCenter) : null;
      if (
        aimPoint && monsterAttackIsReady(monster, timestamp)
      ) {
        shootEnemyVolley(monster, actorAimDirection(
          monster,
          worldPoint(monster, "hitboxOffset"),
          aimPoint,
        ), timestamp);
      }
      continue;
    }

    const approach = monsterApproachPoint(monster, timestamp);
    const targetPoint = approach === undefined && monster.pathTargetX !== undefined && monster.pathTargetY !== undefined
      ? { x: monster.pathTargetX, y: monster.pathTargetY } : approach ?? player;
    const nextRoom = nextRoomId !== undefined && monster.roomId !== currentRoomId
      ? currentRoomsById.get(nextRoomId) : undefined;

    const target = playerCollisionCenter();
    let monsterCenter = actorCollisionCenter(
      monster,
      worldPoint(monster, "hitboxOffset"),
    );
    let playerDistance = Math.hypot(target.x - monsterCenter.x, target.y - monsterCenter.y);
    let aimPoint = monster.attackPattern !== "melee" && playerDistance <= monsterEngagementRange(monster)
      ? visiblePlayerAimPoint(monsterCenter) : null;
    if (!aimPoint) {
      if (approach !== undefined) updateMonsterPath(monster, targetPoint, currentRoomId, timestamp, nextRoom);
      moveMonsterTowards(monster, targetPoint, dt, timestamp);
      monsterCenter = actorCollisionCenter(
        monster,
        worldPoint(monster, "hitboxOffset"),
      );
      playerDistance = Math.hypot(target.x - monsterCenter.x, target.y - monsterCenter.y);
      if (monster.attackPattern !== "melee" && playerDistance <= monsterEngagementRange(monster)) {
        aimPoint = visiblePlayerAimPoint(monsterCenter);
      }
    } else {
      monster.moveDir = cardinalDirection(target.x - monsterCenter.x, target.y - monsterCenter.y);
    }

    if (
      monster.attackPattern === "melee" &&
      playerDistance <= monsterMeleeRange(monster) &&
      monsterAttackIsReady(monster, timestamp) &&
      wallLineOfSight(monsterCenter, target)
    ) {
      monster.attackKind = "melee";
      monster.lastAttackAt = timestamp;
      renderer.playMeleeSound(monster);
      applyPlayerDamage(monster.attackDamage);
    } else if (
      monster.attackPattern !== "melee" &&
      aimPoint && monsterAttackIsReady(monster, timestamp)
    ) {
      shootEnemyVolley(monster, actorAimDirection(
        monster,
        worldPoint(monster, "hitboxOffset"),
        aimPoint,
      ), timestamp);
    }
  }

  updateSecurityDoors();
  updateMonsterPositions();

  // The player died this tick; silence monster walk loops the tick may have restarted.
  if (!playerAlive) renderer.stopMovementSounds();
}

function updatePlayerInputFrame(): void {
  const now = performance.now();
  renderer.updateVendingPushes(now);
  // Finish an empty-machine explosion even if player death has stopped the gameplay tick.
  for (const item of currentVendingMachines) {
    if (item.vendingExhaustedAt !== undefined && now >= item.vendingExhaustedAt) damageObstacle(item, item.hp);
  }
  if (DEBUG_MODE) {
    if (fpsSampleStart === null) fpsSampleStart = now;
    else fpsSampleFrames += 1;
    const elapsed = now - fpsSampleStart;
    if (elapsed >= 1_000) {
      const tickMs = tickSampleCount ? (tickSampleTotalMs / tickSampleCount).toFixed(2) : "--";
      const updateMs = updateSampleCount ? (updateSampleTotalMs / updateSampleCount).toFixed(2) : "--";
      const renderMs = renderSampleCount ? (renderSampleTotalMs / renderSampleCount).toFixed(2) : "--";
      const betweenFramesMs = betweenFrameSampleCount
        ? (betweenFrameSampleTotalMs / betweenFrameSampleCount).toFixed(2) : "--";
      debugFps.textContent = `${Math.round(fpsSampleFrames * 1_000 / elapsed)} FPS\nTick: ${tickMs} ms\nPhaser update: ${updateMs} ms\nRender (CPU): ${renderMs} ms\nBetween frames: ${betweenFramesMs} ms`;
      fpsSampleStart = now;
      fpsSampleFrames = 0;
      tickSampleCount = 0;
      tickSampleTotalMs = 0;
      updateSampleCount = 0;
      updateSampleTotalMs = 0;
      renderSampleCount = 0;
      renderSampleTotalMs = 0;
      betweenFrameSampleCount = 0;
      betweenFrameSampleTotalMs = 0;
    }
  }
  if (gameAnimationFrame === null || teleportPauseActive || !playerAlive || !currentLayout) {
    lastPlayerInputFrameAt = null;
    renderSideMinimap();
    return;
  }

  const dt = lastPlayerInputFrameAt === null
    ? 0
    : Math.min(0.05, Math.max(0, (now - lastPlayerInputFrameAt) / 1000));
  lastPlayerInputFrameAt = now;
  if (!energyDash) updatePlayerMovement(dt, now);
  // Use this frame's position, and refresh drops and monsters even while idle.
  renderSideMinimap();
  if (teleportPauseActive) return; // Movement can enter a portal.
  if (touchAimActive) updateTouchAim(dt);
  else {
    if (playerAimNeedsUpdate()) updatePlayerAimFromPointer();
    if (!pointerInViewport || !pointerClientPosition) updateIdleFlashlight();
  }

  if (queuedPlayerShot || (primaryPointerDown && pointerInViewport) || touchAimActive) {
    if (shootBullet()) queuedPlayerShot = false;
  }
}

function startGameLoop(): void {
  if (gameAnimationFrame !== null) cancelAnimationFrame(gameAnimationFrame);
  lastGameTick = null;
  nextGameTick = null;
  lastPlayerInputFrameAt = performance.now();
  playerAimDirty = true;
  gameAnimationFrame = requestAnimationFrame(gameTick);
}

function pauseGameLoop(): void {
  if (gameAnimationFrame === null) return;
  cancelAnimationFrame(gameAnimationFrame);
  gameAnimationFrame = null;
  lastPlayerInputFrameAt = null;
  gameLoopSuspended = true;
}

function resumeGameLoop(): void {
  if (!playerAlive || !gameLoopSuspended) return;
  gameLoopSuspended = false;
  startGameLoop();
}

function rebuildSpatialIndexes(): void {
  obstacleCells = new Map();
  sceneryHitboxCells = new Map();
  if (!currentLayout) return;
  const margin = Math.max(48, MAX_ACTOR_FOOTPRINT);

  for (const item of currentDecorations) {
    if (isSecurityDoor(item)) continue; // Animated leaves are indexed as walls.
    if (item.obstacle) {
      const footprint = worldPoint(item, "footprintRadii");
      const extentX = footprint.x + margin;
      const extentY = footprint.y + margin;
      forSpatialCells(item.x - extentX, item.x + extentX, item.y - extentY, item.y + extentY, key => {
        const cell = obstacleCells.get(key) ?? new Set();
        cell.add(item);
        obstacleCells.set(key, cell);
      });
    }
    if (sceneryBlocksProjectiles(item)) {
      const hitbox = worldPoint(item, "hitboxRadii");
      const offset = worldPoint(item, "hitboxOffset");
      const footprint = worldPoint(item, "footprintRadii");
      const extentX = Math.max(hitbox.x + Math.abs(offset.x), footprint.x) +
        Math.max(24, PLAYER_SPEC.hitboxRadii.x);
      const extentY = Math.max(hitbox.y + Math.abs(offset.y), footprint.y) +
        Math.max(24, PLAYER_SPEC.hitboxRadii.y);
      forSpatialCells(item.x - extentX, item.x + extentX, item.y - extentY, item.y + extentY, key => {
        const cell = sceneryHitboxCells.get(key) ?? new Set();
        cell.add(item);
        sceneryHitboxCells.set(key, cell);
      });
    }
  }
}

function pointBlockedByDecoration(
  x: number,
  y: number,
  radius: number | EllipseRadii = PLAYER_SPEC.footprintRadii,
  ignoreDestructible = false,
): boolean {
  for (const item of obstacleCells.get(spatialCellKey(x, y)) ?? []) {
    if (!item.obstacle || item.destroyed || (ignoreDestructible && item.destructible)) continue;

    if (footprintsOverlap({ x, y }, radius, item, worldPoint(item, "footprintRadii"))) return true;
  }

  return false;
}

/** Circle obstacles for the sliding movement solver. */
function slideObstaclesNear(x: number, y: number): EllipseObstacle[] {
  const scenery = [...(obstacleCells.get(spatialCellKey(x, y)) ?? [])]
    .filter(item => item.obstacle && !item.destroyed)
    .map(item => ({ x: item.x, y: item.y, radii: worldPoint(item, "footprintRadii") }));
  const actors = currentMonsters
    .filter(monster => monster.obstacle && monster.active && !monster.dead &&
      footprintsOverlap({ x, y }, PLAYER_SPEC.footprintRadii, monster, worldPoint(monster, "footprintRadii")))
    .map(monster => ({ x: monster.x, y: monster.y, radii: worldPoint(monster, "footprintRadii") }));
  return [...scenery, ...actors];
}

function isFloorPoint(x: number, y: number): boolean {
  return floorGeometry?.contains({ x, y }) ?? false;
}

function isGeometryWalkable(x: number, y: number, radius: number | EllipseRadii = PLAYER_SPEC.footprintRadii): boolean {
  const radii = typeof radius === "number" ? { x: radius, y: radius } : radius;
  return isFloorPoint(x, y) && !wallOverlapsEllipse({ x, y }, radii, wallFootprints);
}

function isWalkable(x: number, y: number, radius: number | EllipseRadii = PLAYER_SPEC.footprintRadii): boolean {
  return (
    isGeometryWalkable(x, y, radius) &&
    !pointBlockedByDecoration(x, y, radius)
  );
}

function isPlayerWalkable(x: number, y: number, allowEscape = true): boolean {
  if (!isWalkable(x, y)) return false;
  return currentMonsters.every(monster => !monster.active || monster.dead ||
    !monster.obstacle ||
    (allowEscape
      ? footprintMoveIsClear(player, { x, y }, PLAYER_SPEC.footprintRadii, monster, worldPoint(monster, "footprintRadii"))
      : !footprintsOverlap({ x, y }, PLAYER_SPEC.footprintRadii, monster, worldPoint(monster, "footprintRadii"))));
}

function isMonsterWalkable(monster: Monster, x: number, y: number, checkPlayer = true, checkMonsters = true): boolean {
  const footprint = worldPoint(monster, "footprintRadii");
  if (!isGeometryWalkable(x, y, footprint)) return false;
  if (checkPlayer && playerAlive && PLAYER_SPEC.obstacle &&
    !footprintMoveIsClear(monster, { x, y }, footprint, player, PLAYER_SPEC.footprintRadii)) return false;
  for (const item of obstacleCells.get(spatialCellKey(x, y)) ?? []) {
    if (!item.obstacle || item.destroyed || (isBoss(monster) && item.destructible)) continue;
    if (!footprintsOverlap({ x, y }, footprint, item, worldPoint(item, "footprintRadii"))) continue;
    if (item.id === monster.spawnSourceId) {
      if (footprintMoveIsClear(monster, { x, y }, footprint, item, worldPoint(item, "footprintRadii"))) continue;
    }
    return false;
  }
  return !checkMonsters || monsterFootprintIndex.moveIsClear(monster, { x, y });
}

function monsterSpawnPositionIsClear(monster: Monster, position: Point): boolean {
  const footprint = worldPoint(monster, "footprintRadii");
  if (!isGeometryWalkable(position.x, position.y, footprint)) return false;
  for (const item of currentDecorations) {
    if (!item.obstacle || item.destroyed) continue;
    if (footprintsOverlap(position, footprint, item, worldPoint(item, "footprintRadii"))) return false;
  }
  if (PLAYER_SPEC.obstacle && footprintsOverlap(position, footprint, player, PLAYER_SPEC.footprintRadii)) return false;
  return monsterFootprintIndex.positionIsClear(monster, position);
}

function buildInteractiveObjects(layout: DungeonLayout, pageUrl: string): {
  stairs: Stair[];
  loot: LootItem[];
} {
  const base = createInteractiveObjects(
    layout,
    floorIdentity(pageUrl),
    navigationHistory[navigationHistory.length - 1] ?? null,
    collectedLoot,
    wallFootprints,
    currentAuthoredRooms ?? undefined,
  );
  return {
    stairs: base.stairs,
    loot: [...base.loot, ...extraLootForCurrentPage().filter(item => !collectedLoot.has(item.id))],
  };
}

function renderInteractiveObjects(): void {
  renderer.renderObjects(currentStairs, currentLoot, visitedRooms, LOOT_ASSETS);
  renderer.setPlayer(player, playerState.hp, playerState.maxHp, currentPlayerSpriteAsset);
  updatePlayerVisual();
  updatePlayerAnimationClasses();
  updateHealthUi();
}

function updatePlayerVisual(): void {
  renderer.setPlayer(player, playerState.hp, playerState.maxHp, currentPlayerSpriteAsset);
  updatePlayerProtectionVisual();
}

function playerOverlapsPickup(item: LootItem): boolean {
  const footprintRadii = item.kind === "weapon"
    ? WEAPON_PICKUP_DEFINITIONS[item.weaponPlacement ?? "floor"].footprintRadii
    : LOOT_DEFINITIONS[item.kind].footprintRadii;
  return footprintsOverlap(player, PLAYER_SPEC.footprintRadii, item, footprintRadii);
}

function checkLoot(): void {
  let changed = false;
  queuedLootDrops = [];

  for (const item of currentLoot) {
    if (
      temporarilyBlockedLoot.has(item.id) &&
      !playerOverlapsPickup(item)
    ) {
      temporarilyBlockedLoot.delete(item.id);
    }
  }

  currentLoot = currentLoot.filter(item => {
    if (
      playerOverlapsPickup(item) &&
      !temporarilyBlockedLoot.has(item.id)
    ) {
      collectedLoot.add(item.id);
      renderer.playPickupSound(
        item.kind === "weapon" || item.kind === "core" ? "weapon"
        : item.kind === "powerup" ? "powerup"
        : item.kind === "credit" ? "ram"
        : "generic",
      );

      if (item.kind === "powerup" && item.powerup) {
        collectPowerup(playerState, item.powerup);
        updateHealthUi();
        setStatus(`Picked up ${POWERUP_DEFINITIONS[item.powerup].name}`);
      }
      if (item.kind === "credit") lootInventory.credits += ramPerPickup(playerState);
      if (item.kind === "crystal") lootInventory.crystals += 1;
      if (item.kind === "core") lootInventory.cores += 1;
      if (item.kind === "energy") {
        lootInventory.energy += 1;
        playerState.energy = Math.min(playerState.maxEnergy, playerState.energy + 1);
      }
      if (item.kind === "medkit") lootInventory.medkits += 1;
      updateLootUi();

      if (item.kind === "weapon" && item.weapon) {
        if (currentWeapon.maxAmmo !== null && currentWeaponAmmo !== null && currentWeaponAmmo > 0) {
          persistDroppedWeapon(currentWeapon, currentWeaponAmmo, item, item.roomId);
        }
        equipWeaponWithAmmo(item.weapon, item.weaponAmmo ?? item.weapon.maxAmmo);
        setStatus(`Equipped ${item.weapon.name} · ${item.weaponAmmo ?? item.weapon.maxAmmo} / ${item.weapon.maxAmmo} ammo`);
      } else if (lootReplenishesAmmo(item)) {
        const replenishedAmmo = replenishWeaponAmmo(currentWeapon, currentWeaponAmmo);
        if (replenishedAmmo !== currentWeaponAmmo) {
          currentWeaponAmmo = replenishedAmmo;
          updateWeaponUi();
        }
      }

      if (item.kind === "medkit" && playerAlive) {
        const restored = Math.min(1, playerState.maxHp - playerState.hp);
        if (restored > 0) {
          playerState.hp += restored;
          renderer.spawnEffect(
            PLAYER_SPEC.visual.effects?.healing,
            player.x,
            player.y,
            PLAYER_SPEC.spriteSize,
            { followPlayer: true },
          );
          renderer.playHealSound();
          updateHealthUi();
          setStatus(`Health pack restored ${Number(restored.toFixed(2))} HP · ${currentPageUrl}`);
        }
      }

      changed = true;
      return false;
    }
    return true;
  });

  if (queuedLootDrops.length) {
    const existing = new Set(currentLoot.map(item => item.id));
    for (const item of queuedLootDrops) {
      if (existing.has(item.id)) continue;
      currentLoot.push(item);
      existing.add(item.id);
      changed = true;
    }
  }
  queuedLootDrops = [];

  if (changed) {
    renderInteractiveObjects();
  }
}

function checkStairs(): boolean {
  if (portalTransitioning) return true;
  const stair = updatePortalContacts(
    currentStairs,
    player,
    PLAYER_SPEC.footprintRadii,
    portalContacts,
  );
  if (!stair) return false;
  portalTransitioning = true;
  setTeleportPaused(true);
  renderer.stopMovementSounds();
  renderer.spawnEffect(
    PLAYER_SPEC.visual.effects?.teleport,
    player.x,
    player.y + PLAYER_SPEC.hitboxOffset.y,
    PLAYER_SPEC.spriteSize,
  );
  renderer.playPortalSound(stair.type);
  setTimeout(() => {
    portalTransitioning = false;
    const navigation = stair.type === "up"
      ? goBack()
      : stair.url
        ? navigateTo(stair.url, stair.roomId)
        : null;
    navigation?.finally(() => setTeleportPaused(false));
  }, 400);
  return true;
}

function playerAssetForDirection(direction: PlayerDirection = playerDirectionName()): string {
  return PLAYER_DEFAULT_ASSETS[direction];
}

function updatePlayerFacingAsset(): void {
  if (!playerShooting) {
    const direction = playerDirectionName();
    currentPlayerSpriteAsset = playerAssetForDirection(direction);
    renderer.setPlayerAnimation(direction, playerMoving);
  }
}

function playPlayerShootFrames(): void {
  // The current player pack has no shooting frames, so retain the directional movement frame.
}

function playerDirectionName(): PlayerDirection {
  const octant = Math.round(Math.atan2(playerFacing.y, playerFacing.x) / (Math.PI / 4));
  return ([
    "right",
    "downRight",
    "down",
    "downLeft",
    "left",
    "upLeft",
    "up",
    "upRight",
  ] as const)[(octant + 8) % 8]!;
}

function updatePlayerAnimationClasses(): void {
  // CSS player classes are not used by the Phaser sprite.
}

function setPlayerMoving(moving: boolean, timestamp: number): void {
  renderer?.setPlayerFootsteps(moving, timestamp);
  if (playerMoving !== moving) {
    playerMoving = moving;
    updatePlayerAnimationClasses();

    if (!playerShooting) updatePlayerFacingAsset();
  }
}

const movementDirections: Record<string, Point> = {
  ArrowUp: { x: 0, y: -1 },
  KeyW: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 },
  KeyS: { x: 0, y: 1 },
  ArrowLeft: { x: -1, y: 0 },
  KeyA: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
  KeyD: { x: 1, y: 0 },
};

function updatePlayerMovement(dt: number, timestamp: number): void {
  if (!playerAlive) {
    setPlayerMoving(false, timestamp);
    return;
  }

  for (const item of currentVendingMachines) {
    const closest = vendingContacts.get(item.id);
    if (closest === undefined) continue;
    const distance = Math.hypot(player.x - item.x, player.y - item.y);
    if (item.destroyed || (!touchingVendingMachine(player, item) && distance > closest + 8)) {
      vendingContacts.delete(item.id);
    } else {
      vendingContacts.set(item.id, Math.min(closest, distance));
    }
  }

  let inputX = 0;
  let inputY = 0;
  if (touchMoveVector) {
    const stickMagnitude = Math.hypot(touchMoveVector.x, touchMoveVector.y);
    if (stickMagnitude > MOVE_STICK_DEADZONE) {
      inputX = touchMoveVector.x;
      inputY = touchMoveVector.y;
    }
  } else {
    for (const code of heldMovementKeys) {
      const direction = movementDirections[code];
      if (!direction) continue;
      inputX += direction.x;
      inputY += direction.y;
    }
  }

  const magnitude = Math.hypot(inputX, inputY);
  if (magnitude === 0) {
    setPlayerMoving(false, timestamp);
    return;
  }

  const speedScale = touchMoveVector
    ? Math.max(MOVE_STICK_MIN_SPEED, Math.min(1, magnitude))
    : Math.min(1, magnitude);
  const distance = PLAYER_SPEC.speed * playerState.walkSpeedMultiplier * dt * speedScale;
  const dx = inputX / magnitude * distance;
  const dy = inputY / magnitude * distance;
  const next = {
    x: player.x + dx,
    y: player.y + dy,
  };

  if (!wallBlocksSegment(player, next, PLAYER_SPEC.footprintRadii, wallFootprints)) {
    const machine = currentVendingMachines.find(item => visitedRooms.has(item.roomId) &&
      !vendingContacts.has(item.id) && bumpsVendingMachine(player, next, item));
    if (machine) bumpVendingMachine(machine, timestamp);
  }

  let moved = false;
  if (!wallBlocksSegment(player, next, PLAYER_SPEC.footprintRadii, wallFootprints) &&
      walkableSegment(player, next, point => isPlayerWalkable(point.x, point.y))) {
    player = next;
    moved = true;
  } else {
    const slid = slideAlongObstacles(
      player,
      { x: dx, y: dy },
      PLAYER_SPEC.footprintRadii,
      slideObstaclesNear(next.x, next.y),
      point => isPlayerWalkable(point.x, point.y),
    );
    if (slid && !wallBlocksSegment(player, slid, PLAYER_SPEC.footprintRadii, wallFootprints) &&
        walkableSegment(player, slid, point => isPlayerWalkable(point.x, point.y))) {
      player = slid;
      moved = true;
    }
  }
  if (!moved) {
    if (dx !== 0 && !wallBlocksSegment(player, { x: player.x + dx, y: player.y }, PLAYER_SPEC.footprintRadii, wallFootprints) &&
        walkableSegment(player, { x: player.x + dx, y: player.y }, point => isPlayerWalkable(point.x, point.y))) {
      player.x += dx;
      moved = true;
    }
    if (dy !== 0 && !wallBlocksSegment(player, { x: player.x, y: player.y + dy }, PLAYER_SPEC.footprintRadii, wallFootprints) &&
        walkableSegment(player, { x: player.x, y: player.y + dy }, point => isPlayerWalkable(point.x, point.y))) {
      player.y += dy;
      moved = true;
    }
  }

  setPlayerMoving(moved, timestamp);
  if (!moved) return;

  playerAimDirty = true;
  updatePlayerVisual();
  revealRoomsFromCorridor(player.x, player.y);
  updateCurrentRoom();
  updateCameraForPlayer();
  checkLoot();
  if (checkStairs()) heldMovementKeys.clear();
}

function startEnergyDash(clientX: number, clientY: number): void {
  const target = mobileLayoutQuery.matches
    ? playerFacingTarget()
    : renderer.worldPointAt(clientX, clientY);
  if (!target) return;
  startEnergyDashTowards(target);
}

function playerFacingTarget(): Point {
  const center = playerCollisionCenter();
  return {
    x: center.x + playerFacing.x * 120,
    y: center.y + playerFacing.y * 120,
  };
}

function energyDashAimTarget(): Point | null {
  if (mobileLayoutQuery.matches) return playerFacingTarget();
  return pointerInViewport && pointerClientPosition
    ? renderer.worldPointAt(pointerClientPosition.x, pointerClientPosition.y)
    : null;
}

function startEnergyDashTowards(target: Point): void {
  if (!playerAlive || !currentLayout || energyDash || playerState.energy <= 0) return;
  const center = actorCollisionCenter(player, PLAYER_SPEC.hitboxOffset);
  const dx = target.x - center.x;
  const dy = target.y - center.y;
  const magnitude = Math.hypot(dx, dy);
  if (magnitude < 1) return;
  const power = energyDashPower(playerState.energy);
  energyDash = {
    dirX: dx / magnitude,
    dirY: dy / magnitude,
    traveled: 0,
    maxDistance: power.maxDistance,
    damage: playerAttackDamage(playerState, power.damage),
    hitTargets: new Set(),
    playerInvulnerableBefore: playerInvulnerable,
  };
  playerState.energy = 0;
  updateLootUi();
  playerInvulnerable = true;
  renderer.setPlayerDashTint(true);
  renderer.playEnergyDashSound();
  updatePlayerProtectionVisual();
  setStatus("Energy surge!");
}

function endEnergyDash(): void {
  const dash = energyDash;
  if (!dash) return;
  playerInvulnerable = dash.playerInvulnerableBefore;
  playerDamageInvulnerableUntil = Math.max(playerDamageInvulnerableUntil, performance.now() + ENERGY_DASH_GRACE_MS);
  energyDash = null;
  renderer.setPlayerDashTint(false);
  updatePlayerProtectionVisual();
}

function applyEnergyDashDamage(): void {
  const dash = energyDash;
  if (!dash) return;
  const center = playerCollisionCenter();
  for (const monster of monsterCollisionCandidates(monsterCells, center, Math.max(PLAYER_SPEC.hitboxRadii.x, PLAYER_SPEC.hitboxRadii.y))) {
    if (!monster.active || monster.dead || dash.hitTargets.has(monster.id)) continue;
    if (projectileHitsCircle(
      actorCollisionCenter(monster, worldPoint(monster, "hitboxOffset")),
      worldPoint(monster, "hitboxRadii"),
      center,
      PLAYER_SPEC.hitboxRadii,
    )) {
      dash.hitTargets.add(monster.id);
      damageMonster(monster, dash.damage);
      stunMonster(monster, ENERGY_DASH_STUN_DURATION_MS);
    }
  }
  for (const item of sceneryHitboxCells.get(spatialCellKey(player.x, player.y)) ?? []) {
    if (!item.destructible || item.destroyed || dash.hitTargets.has(item.id)) continue;
    if (projectileHitsDecoration(item, center, PLAYER_SPEC.hitboxRadii)) {
      dash.hitTargets.add(item.id);
      damageObstacle(item, dash.damage);
    }
  }
}

function updateEnergyDash(dt: number): void {
  const dash = energyDash;
  if (!dash) return;

  const target = energyDashAimTarget();
  if (target) {
    const direction = steerDashDirection(
      { x: dash.dirX, y: dash.dirY },
      playerCollisionCenter(),
      target,
      ENERGY_DASH_TURN_RATE * dt,
    );
    dash.dirX = direction.x;
    dash.dirY = direction.y;
  }

  const remaining = dash.maxDistance - dash.traveled;
  const distance = Math.min(ENERGY_DASH_SPEED * dt, remaining);
  if (distance > 0) {
    // Pass through actors and destructible scenery, but stop at permanent obstacles.
    const steps = Math.ceil(distance / (Math.min(PLAYER_SPEC.footprintRadii.x, PLAYER_SPEC.footprintRadii.y) / 2));
    const step = distance / steps;
    for (let index = 0; index < steps; index += 1) {
      const next = {
        x: player.x + dash.dirX * step,
        y: player.y + dash.dirY * step,
      };
      if (!isGeometryWalkable(next.x, next.y, PLAYER_SPEC.footprintRadii) ||
          pointBlockedByDecoration(next.x, next.y, PLAYER_SPEC.footprintRadii, true) ||
          wallBlocksSegment(player, next, PLAYER_SPEC.footprintRadii, wallFootprints)) {
        dash.traveled = dash.maxDistance;
        break;
      }
      crushSceneryAlongFootprint(player, next, PLAYER_SPEC.footprintRadii);
      // Crushing a vending machine creates a blocking wreck within this step.
      if (pointBlockedByDecoration(next.x, next.y, PLAYER_SPEC.footprintRadii, true)) {
        dash.traveled = dash.maxDistance;
        break;
      }
      player = next;
      dash.traveled += step;
      applyEnergyDashDamage();
    }
  } else {
    dash.traveled = dash.maxDistance;
  }

  applyEnergyDashDamage();

  playerAimDirty = true;
  updatePlayerVisual();
  revealRoomsFromCorridor(player.x, player.y);
  updateCurrentRoom();
  updateCameraForPlayer();
  checkLoot();
  if (checkStairs()) {
    endEnergyDash();
    return;
  }

  if (dash.traveled >= dash.maxDistance) endEnergyDash();
}

function teleportPlayerTo(x: number, y: number, immediate = true): void {
  if (!currentLayout || !isPlayerWalkable(x, y, false)) return;
  player = { x, y };
  touchAimCursor = null;
  updatePlayerVisual();
  updatePlayerAimFromPointer();
  revealRoomsFromCorridor(player.x, player.y);
  updateCurrentRoom();
  updateCameraForPlayer(immediate);
  checkLoot();
}

(window as Window & {
  __webcrawlTest?: {
    teleportPlayerTo: (x: number, y: number, immediate?: boolean) => void;
    setWeaponAmmo: (ammo: number) => void;
    equipWeapon: (kind: WeaponKind, ammo: number) => void;
    shoot: (target?: Point) => boolean;
    hitMonster: (id: string, damage: number) => void;
    monsters: () => Array<Pick<Monster, "id" | "kind" | "x" | "y" | "roomId" | "spawnCorridorId" | "active" | "dead" | "hp" | "maxHp" | "speed" | "miniboss" | "bossKind" | "slowRemainingMs" | "stunRemainingMs">>;
    bullets: () => Array<Pick<Bullet, "id" | "owner" | "x" | "y" | "vx" | "vy" | "traveled">>;
    scenery: () => Array<Pick<Decoration, "id" | "definitionId" | "corridorId" | "x" | "y" | "roomId" | "destructible" | "destroyed" | "roomAmbush">>;
    securityDoors: () => SecurityDoor[];
    lastMonsterPathSearchAt: (id: string) => number | undefined;
    resetMonsterPathPlanningStats: () => void;
    monsterPathPlanningStats: () => MonsterPathPlanningStats | null;
    discoveredCorridors: () => string[];
    discoveredRooms: () => number[];
    closedSecurityDoors: () => string[];
    layout: () => DungeonLayout | null;
    destroyScenery: (id: string) => void;
    setPlayerInvulnerable: (enabled: boolean) => void;
    grantCrystals: (count: number) => void;
    grantEnergy: (count: number) => void;
    grantRam: (count: number) => void;
    vendingMachines: () => Array<Pick<Decoration, "id" | "x" | "y" | "roomId" | "kind" | "obstacle" | "destructible" | "vendingKind" | "vendingCapacity" | "vendingRemaining" | "destroyed" | "dropKind"> & { price: number }>;
    energy: () => number;
    dashing: () => boolean;
    useCrystal: () => boolean;
    expireCrystalShield: () => void;
    playerHp: () => number;
    playerState: () => PlayerState;
    spawnPowerup: (kind: PowerupKind, position?: Point) => LootItem | null;
    playerFacing: () => Point;
    damagePlayer: (amount: number) => void;
    primeEnemyBulletHit: (damage: number) => void;
    spawnHealingEffect: () => void;
    primeSpawnerSpawn: () => Pick<Monster, "id" | "x" | "y"> | null;
    primeMinibossSceneryBlock: () => { monster: Monster; blocker: Decoration } | null;
    primeDoorwayCrowd: () => Monster[];
    placeCorridorMonster: (id: string, position: Point, linkId: string) => Monster | undefined;
    setMonsterAggroRadius: (radius: number | null) => void;
    primeMonsterAttackAnimation: () => number;
    gameTickAt: () => number | null;
    stairs: () => Array<Pick<Stair, "id" | "type" | "x" | "y" | "url" | "enabled">>;
    defeatAllMonsters: () => void;
    destroyContentPoint: (id: string) => void;
    contentPoints: () => Array<{
      id: string;
      x: number;
      y: number;
      unlocked: boolean;
      enabled: boolean;
      turningOff: boolean;
      animating: boolean;
      texture: string | null;
    }>;
    portalContacts: () => string[];
    loot: () => Array<{ id: string; kind: string; x: number; y: number; ammo: number | null; name: string | null; placement: string | null; powerup: PowerupKind | null }>;
    lastDroppedWeapon: () => { id: string; x: number; y: number; ammo: number | null; maxAmmo: number | null; name: string | null; placement: string | null } | null;
    camera: () => { x: number; y: number; zoom: number; bossRoomId: number | null } | null;
    navigate: (url: string) => Promise<void>;
    goBack: () => Promise<void>;
  };
}).__webcrawlTest = {
  teleportPlayerTo,
  equipWeapon: (kind, ammo) => equipWeaponWithAmmo(weaponForKind(kind), ammo),
  shoot(target) {
    if (target) applyAimTarget(target);
    return shootBullet();
  },
  hitMonster(id, damage): void {
    const monster = currentMonsters.find(item => item.id === id);
    if (monster) damageMonster(monster, damage, {
      id: "test-hit", owner: "player", x: monster.x, y: monster.y, vx: 0, vy: 0,
      damage, traveled: 0, depthOffsetY: 0,
    }, { ignoreArenaGuards: true });
  },
  monsters: () => currentMonsters.map(({ id, kind, x, y, roomId, spawnCorridorId, active, dead, hp, maxHp, speed, miniboss, bossKind, slowRemainingMs, stunRemainingMs }) =>
    ({ id, kind, x, y, roomId, spawnCorridorId, active, dead, hp, maxHp, speed, miniboss, bossKind, slowRemainingMs, stunRemainingMs })),
  bullets: () => bullets.map(({ id, owner, x, y, vx, vy, traveled }) => ({ id, owner, x, y, vx, vy, traveled })),
  scenery: () => currentDecorations.map(({ id, definitionId, corridorId, x, y, roomId, destructible, destroyed, roomAmbush }) =>
    ({ id, definitionId, corridorId, x, y, roomId, destructible, destroyed, roomAmbush })),
  securityDoors: () => structuredClone([...currentSecurityDoors.values()]),
  placeCorridorMonster(id, position, linkId): Monster | undefined {
    const monster = currentMonsters.find(item => item.id === id);
    const link = currentLinksById.get(linkId);
    if (!monster || !link) return;
    moveMonsterTo(monster, position);
    monster.roomId = link.source.id;
    monster.spawnCorridorId = linkId;
    monster.active = true;
    monster.dead = false;
    monster.hp = monster.maxHp;
    monster.attackWarmupUntil = undefined;
    monster.path = [];
    monster.pathPartial = false;
    monster.pathIndex = 0;
    monster.pathPursuitRoomId = undefined;
    monster.pathTargetRoomId = undefined;
    monster.pathTargetX = undefined;
    monster.pathTargetY = undefined;
    monster.blockedWaypoint = undefined;
    monster.blockedMoveCount = 0;
    monster.nextPathRefreshAt = 0;
    monster.pathSearchRetryAt = undefined;
    monster.lastPathSearchAt = undefined;
    failedMonsterPaths.forget(monster);
    return monster;
  },
  lastMonsterPathSearchAt: id => currentMonsters.find(monster => monster.id === id)?.lastPathSearchAt,
  resetMonsterPathPlanningStats(): void {
    monsterPathPlanningStats = { attempts: 0, searches: 0, budgetDenials: 0, approachScans: 0 };
  },
  monsterPathPlanningStats: () => monsterPathPlanningStats ? { ...monsterPathPlanningStats } : null,
  discoveredCorridors: () => [...visitedCorridors],
  discoveredRooms: () => [...visitedRooms],
  closedSecurityDoors: () => closedSecurityLeaves.rects.map(leaf => leaf.securityDoorId!),
  layout: () => structuredClone(currentLayout),
  destroyScenery(id): void {
    const item = currentDecorations.find(item => item.id === id);
    if (item?.destructible && !item.destroyed) damageObstacle(item, item.hp);
  },
  setWeaponAmmo(ammo: number): void {
    if (currentWeapon.maxAmmo === null) return;
    currentWeaponAmmo = Math.max(0, Math.min(currentWeapon.maxAmmo, ammo));
    lastPlayerShotAt = -Infinity;
    updateWeaponUi();
  },
  setPlayerInvulnerable(enabled: boolean): void {
    playerInvulnerable = enabled;
    updatePlayerProtectionVisual();
  },
  grantCrystals(count: number): void {
    lootInventory.crystals = Math.max(0, lootInventory.crystals + count);
    updateLootUi();
  },
  grantEnergy(count: number): void {
    playerState.energy = Math.min(playerState.maxEnergy, Math.max(0, playerState.energy + count));
    updateEnergyUi();
  },
  grantRam(count: number): void {
    lootInventory.credits = Math.max(0, lootInventory.credits + count);
    updateLootUi();
  },
  vendingMachines: () => currentVendingMachines.map(item => ({
    id: item.id, x: item.x, y: item.y, roomId: item.roomId, vendingKind: item.vendingKind,
    vendingCapacity: item.vendingCapacity, vendingRemaining: item.vendingRemaining,
    kind: item.kind, obstacle: item.obstacle, destructible: item.destructible,
    destroyed: item.destroyed, dropKind: item.dropKind, price: vendingPrice(item.vendingKind!, floorNumber()),
  })),
  energy: () => playerState.energy,
  dashing: () => energyDash !== null,
  useCrystal: () => activateCrystalInvulnerability(),
  expireCrystalShield(): void {
    crystalInvulnerableUntil = 0;
    updatePlayerProtectionVisual();
  },
  playerHp: () => playerState.hp,
  playerState: () => structuredClone(playerState),
  spawnPowerup(kind: PowerupKind, position: Point = { x: player.x + 80, y: player.y }): LootItem | null {
    if (currentRoomId === null) return null;
    const id = nextExtraLootId("test-powerup");
    if (!id) return null;
    const item: LootItem = {
      id, roomId: currentRoomId, ...position,
      kind: "powerup", powerup: kind, powerupPlacement: "floor",
    };
    extraLootForCurrentPage().push(item);
    currentLoot.push(item);
    renderInteractiveObjects();
    return item;
  },
  playerFacing: () => ({ ...playerFacing }),
  damagePlayer: applyPlayerDamage,
  primeEnemyBulletHit(damage): void {
    playerDamageInvulnerableUntil = 0;
    bullets.push({
      id: "test-enemy-hit", owner: "enemy", ...playerCollisionCenter(),
      vx: 0, vy: 0, damage, traveled: 0, depthOffsetY: 0,
    });
  },
  spawnHealingEffect(): void {
    renderer.spawnEffect(PLAYER_SPEC.visual.effects?.healing, player.x, player.y, PLAYER_SPEC.spriteSize, { followPlayer: true });
  },
  primeSpawnerSpawn(): Pick<Monster, "id" | "x" | "y"> | null {
    const spawner = currentSpawners.find(item => !item.destroyed && item.roomId === currentRoomId) ??
      currentSpawners.find(item => !item.destroyed && visitedRooms.has(item.roomId));
    if (!spawner) return null;
    const id = `${spawner.id}::reinforcement-${spawner.spawnedCount ?? 0}`;
    const now = performance.now();
    spawner.spawnAnimationStartedAt = now;
    spawner.pendingSpawnAt = now;
    updateMonsterSpawners(now);
    const monster = currentMonsters.find(item => item.id === id);
    return monster ? { id: monster.id, x: monster.x, y: monster.y } : null;
  },
  setMonsterAggroRadius(radius: number | null): void {
    monsterAggroRadiusOverride = radius;
  },
  primeMinibossSceneryBlock(): { monster: Monster; blocker: Decoration } | null {
    const monster = currentMonsters.find(item => item.miniboss && item.speed > 0 && item.attackPattern !== "melee");
    const blocker = currentDecorations.find(item => item.roomId === currentRoomId &&
      item.obstacle && item.destructible && !item.destroyed);
    if (!monster || !blocker || currentRoomId === null) return null;
    Object.assign(monster, {
      x: blocker.x, y: blocker.y, roomId: currentRoomId, spawnRoomId: currentRoomId,
      active: true, hp: monster.maxHp, path: [], pathIndex: 0, blockedWaypoint: undefined,
      attackWarmupUntil: 0, lastAttackAt: -Infinity, lastPathSearchAt: -Infinity, nextPathRefreshAt: 0,
      pathSearchRetryAt: undefined,
    });
    failedMonsterPaths.forget(monster);
    monsterFootprintIndex.update(monster);
    renderMonsters();
    return { monster, blocker };
  },
  primeDoorwayCrowd(): Monster[] {
    const room = currentRoomId === null ? undefined : currentRoomsById.get(currentRoomId);
    const template = currentMonsters.find(item => item.kind === "melee-heavy" && !item.miniboss && !item.dead);
    if (!ART_DEBUG || !room || !template) return [];
    const crowd = Array.from({ length: 24 }, (_, index): Monster => ({
      ...template, id: `${template.id}::door-crowd-${index}`, seed: template.seed + index * 47,
      x: room.x + room.width / 2 - 160 - index % 6 * 50,
      y: room.y + (Math.floor(index / 6) - 1.5) * 50,
      active: true, roomId: room.id, spawnRoomId: room.id, attackWarmupUntil: 0,
      path: [], pathPartial: false, pathIndex: 0, nextPathRefreshAt: 0, lastPathSearchAt: -Infinity,
      pathSearchRetryAt: undefined,
    }));
    currentMonsters.push(...crowd);
    for (const monster of crowd) monsterFootprintIndex.update(monster);
    renderMonsters();
    return crowd;
  },
  primeMonsterAttackAnimation(): number {
    const now = performance.now();
    let primed = 0;
    for (const monster of currentMonsters) {
      if (!monster.active || monster.dead || !monster.visual.directions.down?.ranged) continue;
      monster.moveDir = "down";
      monster.moving = false;
      monster.attackKind = "ranged";
      monster.lastAttackAt = now;
      monster.attackWarmupUntil = now + 10_000;
      primed += 1;
    }
    updateMonsterPositions();
    return primed;
  },
  gameTickAt: () => lastGameTick,
    stairs: () => currentStairs.map(({ id, type, x, y, url, enabled }) => ({ id, type, x, y, url, enabled })),
    defeatAllMonsters(): void {
      for (const monster of currentMonsters) {
        if (!monster.dead) damageMonster(monster, monster.hp, undefined, { ignoreArenaGuards: true });
      }
    },
    destroyContentPoint(id: string): void {
      const point = currentDecorations.find(item => item.id === id && item.contentPoint);
      if (point) damageObstacle(point, point.hp);
    },
    contentPoints: () => currentDecorations
      .filter(item => item.contentPoint)
      .map(item => ({
        id: item.id,
        x: item.x,
        y: item.y,
        unlocked: Boolean(item.contentUnlocked),
        enabled: Boolean(item.contentEnabled),
        turningOff: Boolean(item.contentTurningOff),
        animating: item.spawnAnimationStartedAt !== undefined,
        texture: renderer.decorationTexture(item.id),
      })),
  portalContacts: () => [...portalContacts],
  camera: () => renderer.cameraState(),
  navigate: (url: string) => navigateTo(url),
  goBack: () => goBack(),
  loot: () => currentLoot.map(item => ({
    id: item.id,
    kind: item.kind,
    x: item.x,
    y: item.y,
    ammo: item.weaponAmmo ?? item.weapon?.maxAmmo ?? null,
    name: item.weapon?.name ?? null,
    placement: item.weaponPlacement ?? item.powerupPlacement ?? null,
    powerup: item.powerup ?? null,
  })),
  lastDroppedWeapon: () => lastDroppedWeapon
    ? {
      id: lastDroppedWeapon.id,
      x: lastDroppedWeapon.x,
      y: lastDroppedWeapon.y,
      ammo: lastDroppedWeapon.weaponAmmo ?? lastDroppedWeapon.weapon?.maxAmmo ?? null,
      maxAmmo: lastDroppedWeapon.weapon?.maxAmmo ?? null,
      name: lastDroppedWeapon.weapon?.name ?? null,
      placement: lastDroppedWeapon.weaponPlacement ?? null,
    }
    : null,
};

window.addEventListener("keydown", event => {
  if (event.code === "Space") {
    if (!gameUi.hidden) event.preventDefault();
    if (!teleportPauseActive) activateCrystalInvulnerability();
    return;
  }
  if (!(event.code in movementDirections)) return;
  if (
    gameUi.hidden ||
    event.target instanceof HTMLInputElement ||
    event.target instanceof HTMLTextAreaElement ||
    (event.target instanceof HTMLElement && event.target.isContentEditable)
  ) return;

  event.preventDefault();
  if (!event.repeat) heldMovementKeys.add(event.code);
}, { passive: false });

window.addEventListener("keyup", event => {
  if (!(event.code in movementDirections)) return;
  heldMovementKeys.delete(event.code);
});

function applyAimTarget(target: Point): void {
  renderer.setFlashlightTarget(target);
  const center = actorCollisionCenter(player, PLAYER_SPEC.hitboxOffset);
  renderer.setCameraTarget(mobileLayoutQuery.matches ? player : {
    x: player.x + (target.x - player.x) / 3,
    y: player.y + (target.y - player.y) / 3,
  });
  const dx = target.x - center.x;
  const dy = target.y - center.y;
  const magnitude = Math.hypot(dx, dy);
  if (magnitude < 1) return;
  playerFacing = { x: dx / magnitude, y: dy / magnitude };
  updatePlayerFacingAsset();
}

function updatePlayerAimFromPointer(): void {
  if (!renderer) return;
  if (!pointerInViewport || !pointerClientPosition) {
    renderer.setCameraTarget(player);
    updateIdleFlashlight();
    playerAimDirty = false;
    lastAimCamera = null;
    return;
  }
  const target = renderer.worldPointAt(pointerClientPosition.x, pointerClientPosition.y);
  if (!target) {
    renderer.setFlashlightTarget(null);
    playerAimDirty = false;
    return;
  }
  applyAimTarget(target);
  const camera = renderer.cameraState();
  lastAimCamera = camera ? { x: camera.x, y: camera.y } : null;
  playerAimDirty = false;
}

function updateIdleFlashlight(): void {
  renderer.setFlashlightTarget({
    x: player.x,
    y: player.y + PLAYER_SPEC.hitboxOffset.y,
  });
}

function playerAimNeedsUpdate(): boolean {
  if (playerAimDirty) return true;
  if (!pointerInViewport || !pointerClientPosition) return false;
  const camera = renderer.cameraState();
  if (!camera || !lastAimCamera) return true;
  return Math.abs(camera.x - lastAimCamera.x) > 0.1 || Math.abs(camera.y - lastAimCamera.y) > 0.1;
}

function updateTouchAim(dt: number): void {
  const vector = touchAimVector ?? { x: 0, y: 0 };
  const center = actorCollisionCenter(player, PLAYER_SPEC.hitboxOffset);
  if (!touchAimCursor) {
    const magnitude = Math.hypot(vector.x, vector.y);
    const direction = magnitude > STICK_DEADZONE
      ? { x: vector.x / magnitude, y: vector.y / magnitude }
      : { x: playerFacing.x, y: playerFacing.y };
    touchAimCursor = {
      x: center.x + direction.x * TOUCH_AIM_SEED_RANGE,
      y: center.y + direction.y * TOUCH_AIM_SEED_RANGE,
    };
  } else {
    const magnitude = Math.hypot(vector.x, vector.y);
    if (magnitude > STICK_DEADZONE) {
      touchAimCursor = {
        x: touchAimCursor.x + vector.x * TOUCH_AIM_SPEED * dt,
        y: touchAimCursor.y + vector.y * TOUCH_AIM_SPEED * dt,
      };
    }
    const dx = touchAimCursor.x - center.x;
    const dy = touchAimCursor.y - center.y;
    const distance = Math.hypot(dx, dy);
    if (distance > TOUCH_AIM_MAX_RANGE) {
      touchAimCursor = {
        x: center.x + dx / distance * TOUCH_AIM_MAX_RANGE,
        y: center.y + dy / distance * TOUCH_AIM_MAX_RANGE,
      };
    }
  }
  applyAimTarget(touchAimCursor);
}

function updatePlayerAim(clientX: number, clientY: number): void {
  pointerClientPosition = { x: clientX, y: clientY };
  playerAimDirty = true;
  updatePlayerAimFromPointer();
}

function resetPlayerInput(): void {
  heldMovementKeys.clear();
  primaryPointerDown = false;
  queuedPlayerShot = false;
  pointerClientPosition = null;
  playerAimDirty = true;
  lastAimCamera = null;
  playerSpriteAnimationToken += 1;
  playerShooting = false;
  touchMoveVector = null;
  moveStickPointerId = null;
  touchAimActive = false;
  touchAimVector = null;
  touchAimCursor = null;
  aimStickPointerId = null;
  renderer?.setFlashlightTarget(null);
  setPlayerMoving(false, performance.now());
  if (renderer) updatePlayerFacingAsset();
}

gameViewport.addEventListener("pointerenter", event => {
  pointerInViewport = true;
  if (!gameUi.hidden) updatePlayerAim(event.clientX, event.clientY);
});

gameViewport.addEventListener("pointermove", event => {
  pointerInViewport = true;
  if (primaryPointerDown && (event.buttons & 1) === 0) primaryPointerDown = false;
  if (!gameUi.hidden) updatePlayerAim(event.clientX, event.clientY);
});

gameViewport.addEventListener("pointerdown", event => {
  if (
    gameUi.hidden ||
    teleportPauseActive ||
    !currentLayout ||
    !playerAlive
  ) return;

  pointerInViewport = true;
  updatePlayerAim(event.clientX, event.clientY);

  if (event.button === 2) {
    event.preventDefault();
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    startEnergyDash(event.clientX, event.clientY);
    return;
  }
  if (event.button !== 0) return;

  event.preventDefault();
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  if (mobileLayoutQuery.matches) return;
  primaryPointerDown = true;
  requestPlayerShot();
});

gameViewport.addEventListener("contextmenu", event => {
  event.preventDefault();
});

gameViewport.addEventListener("pointerleave", () => {
  pointerInViewport = false;
  pointerClientPosition = null;
  primaryPointerDown = false;
  renderer?.setCameraTarget(player);
  renderer?.setFlashlightTarget(null);
});

window.addEventListener("pointerup", event => {
  if (event.button === 0) primaryPointerDown = false;
  if (mobileLayoutQuery.matches && event.pointerType !== "mouse") {
    pointerInViewport = false;
    pointerClientPosition = null;
    playerAimDirty = true;
    lastAimCamera = null;
  }
});

window.addEventListener("pointercancel", () => {
  primaryPointerDown = false;
  pointerInViewport = false;
  pointerClientPosition = null;
  playerAimDirty = true;
  lastAimCamera = null;
});

const MOVE_STICK_DEADZONE = 0.08;
const MOVE_STICK_MIN_SPEED = 0.65;
const STICK_DEADZONE = 0.18;
const TOUCH_AIM_SPEED = 520;
const TOUCH_AIM_MAX_RANGE = 210;
const TOUCH_AIM_SEED_RANGE = 80;
let touchMoveVector: Point | null = null;
let touchAimVector: Point | null = null;
let touchAimActive = false;
let touchAimCursor: Point | null = null;
let moveStickPointerId: number | null = null;
let aimStickPointerId: number | null = null;

function stickVectorFromEvent(stick: HTMLElement, event: PointerEvent): Point {
  const rect = stick.getBoundingClientRect();
  const radius = rect.width / 2;
  if (!radius) return { x: 0, y: 0 };
  let dx = (event.clientX - (rect.left + radius)) / radius;
  let dy = (event.clientY - (rect.top + radius)) / radius;
  const magnitude = Math.hypot(dx, dy);
  if (magnitude > 1) {
    dx /= magnitude;
    dy /= magnitude;
  }
  return { x: dx, y: dy };
}

function setStickKnob(stick: HTMLElement, vector: Point): void {
  const knob = stick.querySelector<HTMLElement>(".touch-stick-knob");
  if (!knob) return;
  const travel = Math.max(0, stick.clientWidth / 2 - knob.clientWidth / 2 - 2);
  knob.style.transform =
    `translate(calc(-50% + ${(vector.x * travel).toFixed(1)}px), calc(-50% + ${(vector.y * travel).toFixed(1)}px))`;
}

moveStick.addEventListener("pointerdown", event => {
  if (gameUi.hidden || moveStickPointerId !== null) return;
  event.preventDefault();
  moveStickPointerId = event.pointerId;
  moveStick.setPointerCapture(event.pointerId);
  touchMoveVector = stickVectorFromEvent(moveStick, event);
  setStickKnob(moveStick, touchMoveVector);
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
});

moveStick.addEventListener("pointermove", event => {
  if (event.pointerId !== moveStickPointerId) return;
  event.preventDefault();
  touchMoveVector = stickVectorFromEvent(moveStick, event);
  setStickKnob(moveStick, touchMoveVector);
});

function releaseMoveStick(event: PointerEvent): void {
  if (event.pointerId !== moveStickPointerId) return;
  moveStickPointerId = null;
  touchMoveVector = null;
  setStickKnob(moveStick, { x: 0, y: 0 });
}

moveStick.addEventListener("pointerup", releaseMoveStick);
moveStick.addEventListener("pointercancel", releaseMoveStick);

aimStick.addEventListener("pointerdown", event => {
  if (gameUi.hidden || aimStickPointerId !== null) return;
  event.preventDefault();
  aimStickPointerId = event.pointerId;
  aimStick.setPointerCapture(event.pointerId);
  touchAimActive = true;
  touchAimVector = stickVectorFromEvent(aimStick, event);
  touchAimCursor = null;
  setStickKnob(aimStick, touchAimVector);
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  if (teleportPauseActive || !currentLayout || !playerAlive) return;
  updateTouchAim(0);
  requestPlayerShot();
});

aimStick.addEventListener("pointermove", event => {
  if (event.pointerId !== aimStickPointerId) return;
  event.preventDefault();
  touchAimVector = stickVectorFromEvent(aimStick, event);
  setStickKnob(aimStick, touchAimVector);
});

function releaseAimStick(event: PointerEvent): void {
  if (event.pointerId !== aimStickPointerId) return;
  aimStickPointerId = null;
  touchAimActive = false;
  touchAimVector = null;
  touchAimCursor = null;
  setStickKnob(aimStick, { x: 0, y: 0 });
  renderer.setCameraTarget(player);
  renderer.setFlashlightTarget(null);
}

aimStick.addEventListener("pointerup", releaseAimStick);
aimStick.addEventListener("pointercancel", releaseAimStick);

bailoutButton.addEventListener("click", () => {
  if (gameUi.hidden || teleportPauseActive) return;
  activateCrystalInvulnerability();
});

captureButton.addEventListener("click", () => {
  if (gameUi.hidden || teleportPauseActive || !currentLayout || !playerAlive) return;
  const target = energyDashAimTarget() ?? playerFacingTarget();
  startEnergyDashTowards(target);
});

window.addEventListener("blur", () => {
  pointerInViewport = false;
  resetPlayerInput();
  pauseGameLoop();
});

window.addEventListener("focus", () => {
  resumeGameLoop();
});

document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    resetPlayerInput();
    pauseGameLoop();
  } else {
    resumeGameLoop();
  }
});

function renderGraph(
  graph: DungeonGraph,
  pageUrl: string,
  {
    spawnRoomId = null,
    stateId = null,
    spawnPortalUrl = null,
  }: Pick<LoadPageOptions, "spawnRoomId" | "stateId"> & { spawnPortalUrl?: string | null } = {},
  preparedLayout: DungeonLayout | null = null,
  authoredRooms: AuthoredRooms | null = null,
): void {
  cancelPortalIntro();
  cancelPortalActivationSound();
  bossFightArmedRoomId = null;
  currentStateId = stateId ?? stateIdForPage(pageUrl);
  renderer.clear();
  bossHud.hidden = true;
  if (killsCountEl) killsCountEl.textContent = String(runStats.kills);
  updateHealthUi();
  updateWeaponUi();
  bullets = [];
  hideLinkMenu();
  hideContentBrowser();
  hidePortalPreview();
  hideVendingPreview();

  const layout = preparedLayout ?? layoutOrthogonal(graph, authoredRooms ?? undefined);
  currentAuthoredRooms = authoredRooms;
  currentGraph = graph;
  currentLayout = layout;
  currentLinksById = new Map(layout.links.map(link => [link.id, link]));
  floorGeometry = new FloorGeometry(layout);
  currentCorridorJunctions = corridorJunctions(layout.links);
  currentRoomsById = new Map(layout.nodes.map(room => [room.id, room]));
  const entrances = arenaEntrances(layout);
  currentArenaEntrances = entrances.map(entrance => entrance.position);
  currentArenaDoorsByRoom = new Map();
  for (const entrance of entrances) {
    const doors = currentArenaDoorsByRoom.get(entrance.arena.id) ?? [];
    doors.push(entrance.position);
    currentArenaDoorsByRoom.set(entrance.arena.id, doors);
  }
  roomRoutingDirty = true;
  nextRoomTowardPlayer = new Map();

  const savedDiscovery = discoveredRoomsByPage.get(currentStateId);
  visitedCorridors = new Set(discoveredCorridorsByPage.get(currentStateId) ?? []);
  visitedRooms = savedDiscovery
    ? new Set([...savedDiscovery].filter(id => layout.nodes.some(node => node.id === id)))
    : new Set();

  currentRoomId = null;
  sharedMonsterPaths.clear();
  monsterPathSearchBudget.clear();

  const securityDoors = layout.nodes.every(room => currentAuthoredRooms?.has(room.id)) ? [] :
    buildSecurityDoors(layout, obstacleStateMapForPage(pageUrl));
  currentSecurityDoors = new Map(securityDoors.map(door => [door.id, door]));
  const wallRects = buildWallFootprints(layout, securityDoors);
  staticWallFootprints = wallRects;
  wallFootprints = new WallRectIndex(wallRects);
  wallProjectileHitboxes = new WallRectIndex(wallHitboxes(wallRects));

  const objects = buildInteractiveObjects(layout, pageUrl);
  currentStairs = objects.stairs;
  currentLoot = objects.loot;
  currentDecorations = buildDecorations(layout, pageUrl, securityDoors);
  currentDecorations.push(...securityDoors);
  currentVendingMachines = currentDecorations.filter(item => item.vendingKind);
  vendingContacts.clear();
  currentSpawners = currentDecorations.filter(item => item.spawner);
  currentRoomAmbushProps.clear();
  if (MONSTERS_ENABLED) {
    for (const item of currentDecorations) {
      if (!item.roomAmbush || item.destroyed) continue;
      const props = currentRoomAmbushProps.get(item.roomId) ?? [];
      props.push(item);
      currentRoomAmbushProps.set(item.roomId, props);
    }
  }
  rebuildSpatialIndexes();
  currentLoot.push(...createSceneryDrops(currentDecorations.filter(item => !item.vendingKind), floorIdentity(pageUrl), collectedLoot));

  const root =
    layout.nodes.find(node => node.isRoot) ||
    layout.nodes.find(node => node.parentId === null);

  const spawnRoom =
    (spawnRoomId !== null
      ? layout.nodes.find(node => node.id === spawnRoomId)
      : null) ||
    root;

  const entryPortal = spawnRoom
    ? entryPortalFor(currentStairs.filter(stair => stair.roomId === spawnRoom.id), spawnPortalUrl)
    : null;
  const spawnPosition = spawnRoom ? initialPlayerPosition(entryPortal, spawnRoom) : null;
  currentMonsters = MONSTERS_ENABLED ? buildMonsters(layout, pageUrl, spawnPosition ?? undefined) : [];
  monsterCells = indexMonsterHitboxes(currentMonsters);
  monsterFootprintIndex.rebuild(currentMonsters);
  renderer.setPortalStartupPreview(true);

  if (spawnRoom) {
    player = spawnPosition!;
    touchAimCursor = null;

    currentRoomId = spawnRoom.id;
    gameCanvasHost.dataset.currentRoomTag = spawnRoom.tag;
    visitedRooms.add(spawnRoom.id);

    if (root) {
      visitedRooms.add(root.id);
    }

    discoveredRoomsByPage.set(currentStateId, new Set(visitedRooms));
  }
  portalContacts.clear();
  updateFloorPortals();

  renderer.setWorld(layout, visitedRooms, pageUrl, visitedCorridors, [...currentSecurityDoors.values()]);
  updateFogOfWar();
  renderDecorations();

  for (const roomId of visitedRooms) {
    activateMonstersInRoom(roomId);
  }
  activateMonsters(monster => Boolean(monster.spawnCorridorId && visitedCorridors.has(monster.spawnCorridorId)));
  updateSecurityDoors();

  renderMonsters();
  renderInteractiveObjects();
  // Re-seal the doors of a fight restored from a snapshot, and start a fresh
  // fight when the player spawns inside an arena (returning mid-fight through
  // the up portal). Walking in is handled by the game loop.
  for (const room of layout.nodes) {
    if (room.isBossArena === true) updateBossFightForRoom(room);
  }
  updateContentPoints(performance.now());
  updatePlayerFacingAsset();
  revealRoomsFromCorridor(player.x, player.y);
  updateCameraForPlayer(true);
  updateLootUi();
  startGameLoop();
  const playIntroSound = initialFloorPortalIntroPending && floorNumber() === 1;
  schedulePortalIntroEnd(playIntroSound);

  setStatus(
    `Map: ${layout.nodes.length} visible rooms · ${layout.links.length} corridors` +
    ` · ${currentStairs.filter(d => d.type === "down").length} down stairs` +
    ` · ${currentLoot.length} loot` +
    ` · ${currentMonsters.filter(d => d.active && !d.dead).length} active monsters` +
    (layout.hiddenCount ? ` · ${layout.hiddenCount} hidden to avoid overlap` : "") +
    (graph.coalescedCount ? ` · coalesced ${graph.coalescedCount} of ${graph.originalCount}` : "") +
    ` · ${pageUrl}` +
    (graph.truncated ? ` · source capped at ${MAX_NODES} elements` : "")
  );
}

async function loadPage(
  rawUrl: string,
  {
    pushCurrent = false,
    popBack = false,
    returnRoomId = null,
    spawnRoomId = null,
    stateId = null
  }: LoadPageOptions = {},
  rendererReady: (() => Promise<void>) | null = null,
): Promise<void> {
  const retainedPointerPosition = pointerInViewport ? pointerClientPosition : null;
  hideVendingPreview();
  resetPlayerInput();
  portalTransitioning = false;
  const requestId = ++currentRequest;
  const departingPageUrl = currentPageUrl;

  let url: string;
  try {
    url = normalizeUrl(rawUrl);
  } catch {
    setStatus("That does not look like a valid URL.", true);
    return;
  }
  cancelPortalIntro();
  renderer?.setPortalStartupPreview(false);
  cancelPortalActivationSound();

  const snapshot = stateId ? floorSnapshots.get(stateId) ?? null : null;
  let resolvedUrl = url;
  let graph: DungeonGraph;
  let layout: DungeonLayout;

  if (snapshot) {
    // Returning to a previously loaded floor (going back up or re-entering it
    // via a down portal): reuse its stored level instead of re-fetching and
    // re-generating it.
    if (LOADING_SCREEN_ENABLED) hideLoadingScreen();
    graph = snapshot.graph;
    layout = snapshot.layout;
    resolvedUrl = snapshot.url;
  } else {
    setStatus("Fetching " + url + " …");
    if (LOADING_SCREEN_ENABLED) {
      showLoadingScreen(url);
      setLoadingTask("fetch", "Fetching the page");
    }
    try {
      const { html, url: fetchedUrl, via } = await fetchHtml(url);
      if (requestId !== currentRequest) return;

      completeLoadingTask("fetch");
      setLoadingTask("generate", "Generating level");
      setStatus(`Fetched via ${via} · Generating level …`);
      graph = domToGraph(html, fetchedUrl, floorNumber());
      layout = layoutOrthogonal(graph);
      resolvedUrl = fetchedUrl;
      completeLoadingTask("generate");
    } catch (err) {
      if (requestId !== currentRequest) return;
      hideLoadingScreen();
      const message = err instanceof Error ? err.message : "Unknown error";
      setStatus(`Could not load ${url}: ${message}`, true);
      showFetchErrorModal(url, message);
      return;
    }
  }

  try {
    if (rendererReady) await rendererReady();
    if (requestId !== currentRequest) return;
    // Floor labels are canvas textures; wait for this page's face before drawing them.
    await document.fonts?.load(`900 ${34}px "${signageFontForUrl(resolvedUrl)}"`).catch(() => undefined);
    if (requestId !== currentRequest) return;
    saveCurrentFloorState();
    if (currentPageUrl && currentStateId && currentGraph && currentLayout) {
      floorSnapshots.set(currentStateId, {
        graph: currentGraph,
        layout: currentLayout,
        url: currentPageUrl,
      });
    }

    if (pushCurrent && currentPageUrl) {
      navigationHistory.push(currentPageUrl);
      navigationReturnRooms.push(returnRoomId ?? currentRoomId);
    }

    if (
      popBack &&
      navigationHistory[navigationHistory.length - 1] === resolvedUrl
    ) {
      navigationHistory.pop();
      navigationReturnRooms.pop();
    }

    currentPageUrl = resolvedUrl;
    updateUrlBar();
    currentStateId = stateId ?? stateIdForPage(resolvedUrl);
    renderGraph(graph, resolvedUrl, {
      spawnRoomId,
      stateId: currentStateId,
      spawnPortalUrl: popBack ? departingPageUrl : null,
    }, layout);
    gameStarted = true;
    if (!LOADING_SCREEN_ENABLED) renderer.playStationAmbient();
    if (retainedPointerPosition && pointerInViewport) {
      pointerClientPosition = retainedPointerPosition;
      updatePlayerAimFromPointer();
    }
  } catch (err) {
    if (requestId !== currentRequest) return;
    hideLoadingScreen();
    const message = err instanceof Error ? err.message : "Unknown error";
    setStatus(`Could not load ${url}: ${message}`, true);
    showFetchErrorModal(url, message);
  }
}

async function loadRenderer(): Promise<void> {
  // A previous session's Phaser game must be torn down, or its stale canvas
  // stays stacked over the host and hides the next level.
  renderer?.destroy();
  const { PhaserRenderer } = await import("./render/phaser-renderer");
  renderer = new PhaserRenderer(gameCanvasHost, lightDetail);
  let previousStaticWalls: readonly WallRect[] | undefined;
  let previousDoorLeaves: readonly WallRect[] = [];
  renderer.onDoorCollisionChanged = doors => {
    if (previousStaticWalls === staticWallFootprints && previousDoorLeaves.length === doors.length &&
      doors.every((door, index) => {
        const previous = previousDoorLeaves[index]!;
        return door.x === previous.x && door.y === previous.y && door.width === previous.width &&
          door.height === previous.height && door.securityDoorId === previous.securityDoorId;
      })) return;
    previousStaticWalls = staticWallFootprints;
    previousDoorLeaves = doors;
    const footprints = [...staticWallFootprints, ...doors];
    wallFootprints = new WallRectIndex(footprints);
    wallProjectileHitboxes = new WallRectIndex(wallHitboxes(footprints));
    closedSecurityLeaves = new WallRectIndex(doors.filter(door => door.securityDoorId));
    closedSecurityLeavesByRoom = new Map();
    closedSecurityLeavesByLink = new Map();
    for (const leaf of closedSecurityLeaves.rects) {
      const door = currentSecurityDoors.get(leaf.securityDoorId!);
      const link = door && currentLinksById.get(door.linkId);
      if (!link) continue;
      const byLink = closedSecurityLeavesByLink.get(link.id) ?? [];
      byLink.push(leaf);
      closedSecurityLeavesByLink.set(link.id, byLink);
      for (const roomId of new Set([link.source.id, link.target.id])) {
        const byRoom = closedSecurityLeavesByRoom.get(roomId) ?? [];
        byRoom.push(leaf);
        closedSecurityLeavesByRoom.set(roomId, byRoom);
      }
    }
    sharedMonsterPaths.clear();
    for (const monster of currentMonsters) {
      failedMonsterPaths.forget(monster);
      monster.nextPathRefreshAt = 0;
    }
  };
}

async function startArtDebug(): Promise<void> {
  const pageUrl = "https://art-debug.webcrawl.invalid/";
  welcomeScreen.hidden = true;
  loadingScreen.hidden = true;
  gameUi.hidden = false;
  resetRunState();
  lootInventory.credits = 200;
  playerState.energy = playerState.maxEnergy;
  equipDefaultWeapon();
  updateHudPanels();
  try {
    await loadRenderer();
    await startRenderer();
    gameUi.classList.add("game-ui-ready");
    const level = artDebugLevel();
    currentPageUrl = pageUrl;
    updateUrlBar();
    renderGraph(level.graph, pageUrl, {}, level.layout, level.rooms);
    gameStarted = true;
    renderer.playStationAmbient();
  } catch (error) {
    setStatus(`Could not start art debug: ${error instanceof Error ? error.message : String(error)}`, true);
  }
}

function startRenderer(): Promise<void> {
  return new Promise((resolve) => {
    renderer.start({
      onFrame: updatePlayerInputFrame,
      onUpdate: DEBUG_MODE ? (durationMs) => {
        updateSampleTotalMs += durationMs;
        updateSampleCount += 1;
      } : undefined,
      onRender: DEBUG_MODE ? (durationMs) => {
        renderSampleTotalMs += durationMs;
        renderSampleCount += 1;
      } : undefined,
      onBetweenFrames: DEBUG_MODE ? (durationMs) => {
        betweenFrameSampleTotalMs += durationMs;
        betweenFrameSampleCount += 1;
      } : undefined,
      onBootComplete: () => {
        window.clearTimeout(loadingBootGuardTimer);
        loadingBootGuardTimer = undefined;
        completeLoadingTask("boot");
        if (!LOADING_SCREEN_ENABLED) {
          gameUi.classList.add("game-ui-ready");
        }
        resolve();
      },
    });
  });
}

async function fetchLuckyJson(url: string): Promise<unknown> {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), LUCKY_REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      headers: { Accept: "application/json" },
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`Hacker News returned HTTP ${response.status}.`);
    return await response.json();
  } finally {
    window.clearTimeout(timeout);
  }
}

function externalStoryUrl(story: unknown): string | null {
  if (typeof story !== "object" || story === null || !("url" in story)) return null;
  const url = story.url;
  if (typeof url !== "string") return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.href : null;
  } catch {
    return null;
  }
}

interface WikipediaRandomResponse {
  query?: { random?: Array<{ title?: unknown }> };
}

async function wikipediaRandomUrl(): Promise<string> {
  try {
    const data = await fetchLuckyJson(WIKIPEDIA_RANDOM_API_URL) as WikipediaRandomResponse;
    const title = data.query?.random?.[0]?.title;
    if (typeof title !== "string" || title.trim() === "") {
      throw new Error("Wikipedia returned no random page.");
    }
    return `https://en.wikipedia.org/wiki/${encodeURIComponent(title.trim().replaceAll(" ", "_"))}`;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error";
    setStatus(`Could not select a Wikipedia article: ${message}. Using the random page redirect instead.`, true);
    return WIKIPEDIA_RANDOM_URL;
  }
}

async function luckyUrl(): Promise<string> {
  if (Math.random() < 0.5) return wikipediaRandomUrl();

  try {
    const storyIds = await fetchLuckyJson(HACKER_NEWS_TOP_STORIES_URL);
    const ids = Array.isArray(storyIds)
      ? storyIds.filter((id): id is number => typeof id === "number")
      : [];
    const id = ids[Math.floor(Math.random() * ids.length)];
    if (id === undefined) throw new Error("Hacker News returned no top stories.");

    const story = await fetchLuckyJson(`${HACKER_NEWS_ITEM_URL}/${id}.json`);
    return externalStoryUrl(story) ?? `https://news.ycombinator.com/item?id=${id}`;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error";
    setStatus(`Could not select a Hacker News story: ${message}. Using Wikipedia instead.`, true);
    return WIKIPEDIA_RANDOM_URL;
  }
}

function startWelcomeCrawl(rawUrl: string): void {
  stopAllMusic();
  welcomeTransitioning = true;
  runStartUrl = rawUrl;
  welcomePrompt?.cancel();
  welcomeScreen.classList.add("closing");

  window.setTimeout(() => {
    welcomeScreen.hidden = true;
    welcomeScreen.classList.remove("closing");

    resetRunState();
    gameUi.hidden = false;

    if (LOADING_SCREEN_ENABLED) {
      showLoadingScreen(rawUrl);
      setLoadingTask("fetch", "Fetching the page");
      setLoadingTask("phaser", "Fetching Phaser");
      queueLoadingTask("generate", "Generating level");
      queueLoadingTask("boot", "Booting the renderer");
    }
    equipDefaultWeapon();

    const phaserReady = loadRenderer().then(
      () => completeLoadingTask("phaser"),
      (error: unknown) => {
        completeLoadingTask("phaser", false);
        throw error;
      },
    );
    void loadPage(rawUrl, {}, async () => {
      await phaserReady;
      setLoadingTask("boot", "Booting the renderer");
      loadingBootGuardTimer = window.setTimeout(() => {
        loadingBootGuardTimer = undefined;
        completeLoadingTask("boot");
      }, 30_000);
      await startRenderer();
    });
    updateHudPanels();
  }, SCREEN_FADE_MS);
}

function spawnWelcomePrompt(): void {
  welcomePrompt = setupWelcomePrompt({
    promptHost: welcomePromptBody,
    urlInput: welcomeUrlInput,
    surface: welcomeScreen,
    onTypingStart: startInterfaceTextLoop,
    onTypingEnd: stopInterfaceTextLoop,
    isInteractionBlocked: () => settingsDialog.open,
  });
}

function startWelcomeSession(): void {
  if (welcomeSessionStarted) return;
  welcomeSessionStarted = true;
  if (settingsDialog.open) settingsDialog.close();
  playWelcomeAmbient();
  promptLayout.classList.add("open");
  loginLayout.classList.add("closing");
  window.setTimeout(() => {
    loginLayout.hidden = true;
    loginLayout.classList.remove("closing");
  }, SCREEN_FADE_MS);
  spawnWelcomePrompt();
}

loginForm.addEventListener("submit", (event) => {
  event.preventDefault();
  if (loginTransitioning || welcomeSessionStarted) return;
  loginTransitioning = true;
  playButtonClick();
  welcomeScreen.classList.add("signing-in");

  const openWelcome = (): void => {
    startWelcomeSession();
    window.setTimeout(() => {
      welcomeScreen.classList.remove("signing-in");
      welcomeSceneHost.hidden = true;
      welcomeScene?.dispose();
      welcomeScene = null;
    }, SCREEN_FADE_MS);
  };

  if (welcomeScene) {
    const guard = new Promise<void>((resolve) => window.setTimeout(resolve, 1400));
    void Promise.race([welcomeScene.playSignInTransition(), guard]).then(openWelcome, openWelcome);
  } else {
    openWelcome();
  }
});

settingsButton.addEventListener("click", () => {
  settingsDialog.showModal();
  settingsButton.setAttribute("aria-expanded", "true");
  lightDetailSelect.focus();
});

settingsCloseButton.addEventListener("click", () => settingsDialog.close());
settingsDialog.addEventListener("close", () => {
  settingsButton.setAttribute("aria-expanded", "false");
  if (!settingsButton.hidden) settingsButton.focus();
});
settingsForm.addEventListener("submit", event => event.preventDefault());
lightDetailSelect.addEventListener("change", () => {
  lightDetail = lightDetailSelect.value as LightDetail;
  storeLightDetail(lightDetail);
});

for (const field of loginFields) {
  const moveCaretToEnd = (): void => {
    const length = field.value.length;
    field.setSelectionRange(length, length);
  };
  field.addEventListener("focus", moveCaretToEnd);
  field.addEventListener("click", moveCaretToEnd);
  field.addEventListener("pointerdown", (event) => {
    if (event.pointerType !== "touch") return;
    window.setTimeout(() => {
      if (document.activeElement === field) moveCaretToEnd();
    }, 0);
  });
}

document.addEventListener("keydown", (event) => {
  if (event.key !== "Enter" || welcomeSessionStarted || loginLayout.hidden) return;
  if (settingsDialog.open || (event.target instanceof Element && event.target.closest("#loginForm, #settingsButton"))) return;
  event.preventDefault();
  loginForm.requestSubmit();
});

welcomeForm.addEventListener("submit", (event) => {
  event.preventDefault();
  if (welcomeTransitioning) return;
  playButtonClick();
  requestMobileFullscreen();
  startWelcomeCrawl(welcomeUrlInput.value);
});

luckyButton.addEventListener("click", () => {
  if (welcomeTransitioning) return;
  playButtonClick();
  requestMobileFullscreen();
  welcomeTransitioning = true;
  luckyButton.disabled = true;
  luckyButton.setAttribute("aria-busy", "true");
  void luckyUrl()
    .then((url) => {
      welcomeUrlInput.value = url;
      startWelcomeCrawl(url);
    })
    .catch((error: unknown) => {
      welcomeTransitioning = false;
      luckyButton.disabled = false;
      luckyButton.removeAttribute("aria-busy");
      const message = error instanceof Error ? error.message : "Unknown error";
      setStatus(`Could not pick a random page: ${message}`, true);
    });
});

if (ART_DEBUG) void startArtDebug();

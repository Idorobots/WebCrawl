import { ENVIRONMENT_SEGMENT_SIZE, ROOM_HEIGHT, ROOM_WIDTH } from "../config";
import { buildPhysicalSegments } from "../render/corridor-render-plan";
import type {
  Decoration,
  EllipseRadii,
  BossKind,
  DungeonLayout,
  GraphNode,
  LayoutLink,
  LootItem,
  LootKind,
  Monster,
  MonsterState,
  ObstacleState,
  Point,
  RegularMonsterKind,
  Stair,
} from "../types";
import { stableHash } from "./hash";
import { footprintsOverlap, pointInCorridor, pointInRoomFloor } from "./geometry";
import {
  CORRIDOR_MONSTER_MIN_LENGTH, buildSecurityDoors, corridorEncounterLinks, corridorEncounterPositionIsClear,
  corridorKeepOutPoints, corridorRuns, type SecurityDoor,
} from "./corridor-encounters";
import { FloorGeometry } from "./floor-geometry";
import { buildWallFootprints, WallRectIndex, wallOverlapsEllipse } from "./wall-collision";
import { hasReadableRoomContent } from "./graph";
import {
  BOSS_DEFINITIONS,
  DECORATION_DEFINITIONS,
  MAX_REGULAR_MONSTER_FOOTPRINT,
  MINIBOSS_CHANCE_PERCENT,
  MINIBOSS_DAMAGE_MULTIPLIER,
  MINIBOSS_HP_MULTIPLIER,
  MINIBOSS_SIZE_MULTIPLIER,
  MONSTER_APPEARANCE_HALF_DEPTH,
  MONSTER_APPEARANCE_WEIGHTS,
  MONSTER_SPAWN_PROFILES,
  PLAYER_SPEC,
  PORTAL_DEFINITION,
  REGULAR_MONSTER_DEFINITIONS,
  ROOM_SCENERY_THEMES,
  SCENERY_DEFINITIONS,
  VENDING_DEFINITIONS,
  WORLD_GEOMETRY,
  type DecorationDefinition,
  type RoomSceneryTheme,
  type WeightedDecorationDefinition,
} from "./world-specs";
import { worldPoint } from "./object-geometry";
import { isNearArenaEntrance, arenaEntrances, entrancePositionsForRoom } from "./arena-entrances";
import { monsterDropsWeapon, REGULAR_MONSTER_WEAPON_DROP_CHANCE_PER_10K, weaponForMonster, weaponForRoom, type WeaponSource } from "./weapons";
import { authoredDecorations, authoredLoot, type AuthoredRooms } from "./authored-rooms";
import { vendingDropForSeed, vendingKindForRoom, vendingStateForSeed, vendingWreck, VENDING_PRODUCTS } from "./vending";
import { monsterDropsPowerup, powerupChance, powerupForSeed } from "./powerups";

export const REGULAR_MONSTER_CRYSTAL_DROP_CHANCE_PER_10K = REGULAR_MONSTER_WEAPON_DROP_CHANCE_PER_10K;

export function lootKindForSeed(seed: number): LootKind {
  return lootKindForRoll((seed >>> 3) % 100);
}

export function monsterLootKindForSeed(seed: number, miniboss = false): LootKind {
  // Adjacent monster IDs produce correlated hashes. Mix a loot-specific seed
  // before rolling so nearby monsters do not inherit the same loot streak.
  let mixed = stableHash(`${seed}|monster-loot`);
  mixed = Math.imul(mixed ^ (mixed >>> 16), 0x85ebca6b);
  mixed = Math.imul(mixed ^ (mixed >>> 13), 0xc2b2ae35);
  const roll = ((mixed ^ (mixed >>> 16)) >>> 0) % 10_000;
  if (roll < 3_000) return "credit";
  if (roll < 6_000) return "energy";
  if (roll < 8_000) return "core";
  const crystalChance = miniboss ? 500 : REGULAR_MONSTER_CRYSTAL_DROP_CHANCE_PER_10K;
  return roll < 10_000 - crystalChance ? "medkit" : "crystal";
}

/** Rare regular drops roll per kill, independently of the common-loot eligibility flag. */
export function monsterLootDropKindForSeed(seed: number, miniboss: boolean, dropsLoot: boolean): LootKind | null {
  if (monsterDropsPowerup(seed, miniboss)) return "powerup";
  if (monsterDropsWeapon(seed, miniboss)) return "weapon";
  const kind = monsterLootKindForSeed(seed, miniboss);
  return dropsLoot || (!miniboss && kind === "crystal") ? kind : null;
}

function lootKindForRoll(roll: number): LootKind {
  if (roll < 30) return "credit";
  if (roll < 60) return "energy";
  if (roll < 80) return "core";
  if (roll < 95) return "medkit";
  return "crystal";
}

export function bossLootDrops(
  monster: Monster,
  floorIdentity: string,
  floor: number,
  sourceRoom?: Pick<GraphNode, "tag" | "title" | "lootSeed">,
): LootItem[] {
  if (!monster.bossKind) return [];
  const count = 9 + Math.min(8, Math.floor(floor / 2));
  const x = monster.dropX ?? monster.x;
  const y = monster.dropY ?? monster.y;
  const weaponRoom = sourceRoom ?? {
    tag: "script",
    title: `<script> ${monster.bossKind}`,
    lootSeed: monster.seed,
  };
  const specialKind = stableHash(`${monster.seed}|boss-reward`) % 2 === 0 ? "weapon" : "powerup";
  return Array.from({ length: count }, (_, index) => {
    const angle = index / count * Math.PI * 2;
    const radius = 46 + (index % 2) * 28;
    const kind = index === 0 ? "medkit" : index === 1 ? specialKind : index === 2 ? "powerup"
      : index % 3 === 0 ? "core" : lootKindForSeed(monster.seed + index * 7_919);
    return {
      id: `${floorIdentity}::${monster.id}::boss-drop-${index}`,
      roomId: monster.roomId,
      x: x + Math.cos(angle) * radius,
      y: y + Math.sin(angle) * radius,
      kind,
      weapon: kind === "weapon" ? weaponForRoom(weaponRoom, "boss") : undefined,
      weaponPlacement: kind === "weapon" ? "floor" : undefined,
      powerup: kind === "powerup" ? powerupForSeed(index === 1 ? monster.seed : stableHash(`${monster.seed}|boss-powerup-${index}`)) : undefined,
      powerupPlacement: kind === "powerup" ? "floor" : undefined,
    };
  });
}

function roomPositionOffWalls(position: Point, room: GraphNode, footprint: EllipseRadii, walls: WallRectIndex): Point | null {
  for (let step = 0; step <= 20; step += 1) {
    const fraction = step / 20;
    const candidate = {
      x: position.x + (room.x - position.x) * fraction,
      y: position.y + (room.y - position.y) * fraction,
    };
    if (pointInRoomFloor(candidate.x, candidate.y, room) &&
        !wallOverlapsEllipse(candidate, footprint, walls)) return candidate;
  }
  return null;
}

export function roomRewardLoot(
  room: GraphNode, pageUrl: string,
  walls = new WallRectIndex(buildWallFootprints({ nodes: [room], links: [], hiddenCount: 0 })),
): LootItem | null {
  if (room.isRoot || room.tag === "script") return null;
  const source: WeaponSource = room.isHidden ? "hidden" : "room";
  const chance = room.isHidden ? 100 : room.tag === "img" ? 25 : 10;
  if (stableHash(`${room.lootSeed}|weapon-drop`) % 100 >= chance) return null;
  const maxYOffset = Math.max(
    0,
    room.height / 2 - WORLD_GEOMETRY.wallThickness - PLAYER_SPEC.footprintRadii.y - 10,
  );
  const position = roomPositionOffWalls(
    { x: room.x, y: room.y - Math.min(135, maxYOffset) },
    room, worldPoint(DECORATION_DEFINITIONS.pedestal, "footprintRadii"), walls,
  );
  if (!position) return null;
  const kind = stableHash(`${room.lootSeed}|room-reward-kind`) % 2 === 0 ? "weapon" : "powerup";
  return {
    id: `${pageUrl}::${room.id}::${kind}`,
    roomId: room.id,
    ...position,
    kind,
    weapon: kind === "weapon" ? weaponForRoom(room, source) : undefined,
    weaponPlacement: kind === "weapon" ? "pedestal" : undefined,
    powerup: kind === "powerup" ? powerupForSeed(room.lootSeed) : undefined,
    powerupPlacement: kind === "powerup" ? "pedestal" : undefined,
  };
}

export function weaponLootForRoom(room: GraphNode, pageUrl: string, walls?: WallRectIndex): LootItem | null {
  const reward = roomRewardLoot(room, pageUrl, walls);
  return reward?.kind === "weapon" ? reward : null;
}

export function weaponPedestalForRoom(
  room: GraphNode, pageUrl: string,
  walls?: WallRectIndex,
): Decoration | null {
  const pedestal = rewardPedestalForRoom(room, pageUrl, walls);
  return pedestal?.kind === "weapon-pedestal" ? pedestal : null;
}

export function rewardPedestalForRoom(
  room: GraphNode, pageUrl: string, walls?: WallRectIndex,
): Decoration | null {
  const reward = roomRewardLoot(room, pageUrl, walls);
  if (!reward) return null;
  return {
    ...DECORATION_DEFINITIONS.pedestal,
    id: `${reward.id}::pedestal`,
    kind: reward.kind === "powerup" ? "powerup-pedestal" : "weapon-pedestal",
    roomId: room.id,
    x: reward.x,
    y: reward.y,
    visualVariant: room.lootSeed,
    maxHp: DECORATION_DEFINITIONS.pedestal.hp,
    destroyed: false,
    dropKind: null,
  };
}

function hasContentBrowser(room: Pick<GraphNode, "tag" | "contentHtml" | "contentChunks" | "isRoot" | "childCount">): boolean {
  if (room.tag === "script" || !hasReadableRoomContent(room)) return false;
  return room.contentChunks !== undefined || (!room.isRoot && room.childCount === 0);
}

function portalCountForRoom(room: Pick<GraphNode, "tag" | "hrefs" | "isRoot" | "contentHtml" | "contentChunks" | "childCount">): number {
  const cap = 8 - (room.isRoot ? 1 : 0) - (hasContentBrowser(room) ? 1 : 0);
  return Math.min(cap, room.hrefs.length);
}

export function contentBrowserForRoom(room: GraphNode, walls?: WallRectIndex): Decoration | null {
  if (!hasContentBrowser(room)) return null;
  const dropCount = 3 + stableHash(`${room.lootSeed}|content-browser-drops`) % 5;
  const portalCount = portalCountForRoom(room);
  const position = staircasePositions(room, portalCount + 1, 0, true)[portalCount] ?? room;
  const clearPosition = walls
    ? roomPositionOffWalls(position, room, worldPoint(DECORATION_DEFINITIONS.contentBrowser, "footprintRadii"), walls)
    : position;
  if (!clearPosition) return null;
  return {
    ...DECORATION_DEFINITIONS.contentBrowser,
    id: `${room.id}::content-browser`,
    roomId: room.id,
    ...clearPosition,
    visualVariant: room.lootSeed,
    maxHp: DECORATION_DEFINITIONS.contentBrowser.hp,
    destroyed: false,
    dropKind: "credit",
    dropCount,
    contentPoint: true,
    contentUnlocked: false,
    contentEnabled: false,
  };
}

const FAVORED_CRATE_LOOT: Readonly<Record<string, LootKind>> = {
  [DECORATION_DEFINITIONS.crateMedical.definitionId]: "medkit",
  [DECORATION_DEFINITIONS.crateAmmo.definitionId]: "core",
  [DECORATION_DEFINITIONS.crateArmored.definitionId]: "energy",
};

export function sceneryDropKindForSeed(seed: number, definitionId?: string): LootKind | null {
  const vending = Object.values(VENDING_DEFINITIONS).find(type => type.definitionId === definitionId);
  if (vending?.vendingKind) return vendingDropForSeed(seed, vending.vendingKind);
  if (stableHash(`${seed}|drop`) % 100 >= 30) return null;

  return sceneryLootKindForSeed(seed, definitionId);
}

function sceneryLootKindForSeed(seed: number, definitionId?: string): LootKind {
  const vending = Object.values(VENDING_DEFINITIONS).find(type => type.definitionId === definitionId);
  if (vending?.vendingKind) return VENDING_PRODUCTS[vending.vendingKind].kind;
  const favoredKind = definitionId ? FAVORED_CRATE_LOOT[definitionId] : undefined;
  // Keep the scenery drop chance unchanged; bias only the contents of a successful crate drop.
  if (favoredKind && stableHash(`${seed}|crate-drop-bias`) % 100 < 60) return favoredKind;
  return lootKindForRoll(stableHash(`${seed}|drop-kind`) % 100);
}

/** The occurrence roll is separate from the usual loot-type/rarity rolls. Persist the result at destruction. */
export function bonusLootDrop(source: Monster | Decoration, namespace: string, stacks: number): LootItem | null {
  const chance = powerupChance(stacks, 0.02);
  if (!chance || stableHash(`${namespace}|${source.id}|bonus-loot-chance`) % 10_000 >= chance * 10_000) return null;
  const seed = stableHash(`${namespace}|${source.id}|bonus-loot-kind`);
  const monster = "seed" in source;
  const kind = monster ? monsterLootDropKindForSeed(seed, source.miniboss, true)!
    : monsterDropsPowerup(seed, false) ? "powerup" : monsterDropsWeapon(seed, false) ? "weapon"
    : sceneryLootKindForSeed(seed, source.definitionId);
  return {
    id: `${namespace}::${source.id}::bonus-drop`,
    roomId: source.roomId, x: source.x, y: source.y, kind,
    ...(!monster && source.corridorId ? { corridorId: source.corridorId } : {}),
    weapon: kind === "weapon" ? monster ? weaponForMonster(source.kind, seed)
      : weaponForRoom({ tag: source.kind, title: source.definitionId, lootSeed: seed }) : undefined,
    weaponPlacement: kind === "weapon" ? "floor" : undefined,
    powerup: kind === "powerup" ? powerupForSeed(seed) : undefined,
    powerupPlacement: kind === "powerup" ? "floor" : undefined,
  };
}

const ROOM_SCENERY_THEME_IDS = Object.keys(ROOM_SCENERY_THEMES) as RoomSceneryTheme[];
const NON_ARENA_ROOM_SCENERY_THEME_IDS = ROOM_SCENERY_THEME_IDS.filter(id => id !== "arena");
const UNOCCUPIED_ROOM_PERCENT = 20;
const AMBUSH_SHARE_OF_UNOCCUPIED = 0.15;
const AMBUSH_ROOM_TARGET_PROPS = 3;
export const ROOM_AMBUSH_TRIGGER_RADIUS = 100;

export function roomEncounterForRoom(
  room: Pick<GraphNode, "lootSeed" | "isRoot" | "tag" | "isBossArena">,
): "occupied" | "unoccupied" | "ambush" {
  if (room.isRoot || room.isBossArena || room.tag === "img") return "occupied";
  const roll = stableHash(`${room.lootSeed}|room-encounter`) % 100;
  if (roll < UNOCCUPIED_ROOM_PERCENT * AMBUSH_SHARE_OF_UNOCCUPIED) return "ambush";
  return roll < UNOCCUPIED_ROOM_PERCENT ? "unoccupied" : "occupied";
}

export function roomSceneryThemeForRoom(room: Pick<GraphNode, "lootSeed" | "isBossArena">): RoomSceneryTheme {
  if (room.isBossArena === true) return "arena";
  return NON_ARENA_ROOM_SCENERY_THEME_IDS[
    stableHash(`${room.lootSeed}|scenery-theme`) % NON_ARENA_ROOM_SCENERY_THEME_IDS.length
  ]!;
}

function weightedDecoration(
  entries: readonly WeightedDecorationDefinition[],
  seed: number,
): DecorationDefinition {
  const totalWeight = entries.reduce((sum, entry) => sum + entry.weight, 0);
  let roll = seed % totalWeight;
  for (const entry of entries) {
    if (roll < entry.weight) return entry.definition;
    roll -= entry.weight;
  }
  return entries[0]!.definition;
}

function roomDecorationSlots(room: GraphNode, seed: number): Point[] {
  const edgeX = Math.max(70, room.width / 2 - WORLD_GEOMETRY.wallThickness - PLAYER_SPEC.footprintRadii.x - 20);
  const edgeY = Math.max(65, room.height / 2 - WORLD_GEOMETRY.wallThickness - PLAYER_SPEC.footprintRadii.y - 20);
  const horizontal = [-1, -0.5, 0, 0.5, 1].map(scale => ({ x: scale * edgeX, y: -edgeY }));
  const vertical = [-0.5, 0, 0.5].map(scale => ({ x: edgeX, y: scale * edgeY }));
  const groups: Point[][] = [
    horizontal,
    vertical,
    horizontal.map(point => ({ x: -point.x, y: edgeY })),
    vertical.map(point => ({ x: -edgeX, y: -point.y })),
    [-0.6, -0.2, 0.2, 0.6].map(scale => ({ x: scale * edgeX, y: -edgeY * 0.35 })),
    [-0.6, -0.2, 0.2, 0.6].map(scale => ({ x: -scale * edgeX, y: edgeY * 0.35 })),
  ];
  const start = seed % 4;
  const perimeter = [...groups.slice(start, 4), ...groups.slice(0, start), ...groups.slice(4)];
  if ((seed >>> 5) % 2) perimeter.forEach(group => group.reverse());
  return perimeter.flat().map(point => ({ x: room.x + point.x, y: room.y + point.y }));
}

function decorationFits(
  position: Point,
  definition: DecorationDefinition,
  room: GraphNode,
  placed: readonly Decoration[],
  walls: WallRectIndex,
): boolean {
  const footprint = worldPoint(definition, "footprintRadii");
  const radius = { x: Math.max(10, footprint.x), y: Math.max(10, footprint.y) };
  const maxWeaponYOffset = Math.max(
    0,
    room.height / 2 - WORLD_GEOMETRY.wallThickness - PLAYER_SPEC.footprintRadii.y - 10,
  );
  const interactionPoints = [
    { x: room.x, y: room.y - Math.min(135, maxWeaponYOffset) },
    ...lootPositions(room, 5),
    ...staircasePositions(
      room,
      portalCountForRoom(room) + (room.isRoot ? 1 : 0) + (hasContentBrowser(room) ? 1 : 0),
      room.isBossArena ? room.height * 0.24 : 0,
      hasContentBrowser(room),
    ),
  ];
  const leavesInteractionsClear = !definition.obstacle || interactionPoints.every(point =>
    Math.hypot(position.x - point.x, position.y - point.y) >=
      Math.max(radius.x + PLAYER_SPEC.footprintRadii.x, radius.y + PLAYER_SPEC.footprintRadii.y) + 10
  );
  const leavesRoomCenterClear = !definition.obstacle || Math.hypot(
    position.x - room.x,
    position.y - room.y,
  ) >= Math.max(radius.x, radius.y) + MAX_REGULAR_MONSTER_FOOTPRINT + 20;
  return leavesRoomCenterClear && leavesInteractionsClear &&
    pointInRoomFloor(position.x, position.y, room) &&
    !wallOverlapsEllipse(position, radius, walls) && placed.every(item =>
    Math.hypot(position.x - item.x, position.y - item.y) >=
      Math.max(radius.x, radius.y) + Math.max(10, worldPoint(item, "footprintRadii").x, worldPoint(item, "footprintRadii").y) + 8
  );
}

export function decorationSpecsForRoom(
  room: GraphNode, floor = 1,
  walls = new WallRectIndex(buildWallFootprints({ nodes: [room], links: [], hiddenCount: 0 })),
  entrances: readonly Point[] = [],
  doors: readonly Point[] = [],
): Decoration[] {
  const seed = stableHash(`${room.lootSeed}|decor`);
  const difficulty = floorDifficulty(floor);
  const count = Math.max(5, Math.floor(roomSegmentArea(room) * sceneryDensityForFloor(floor))) + (seed % 3);
  const themeId = roomSceneryThemeForRoom(room);
  const theme = ROOM_SCENERY_THEMES[themeId];
  const encounter = roomEncounterForRoom(room);
  const slots = roomDecorationSlots(room, seed);
  const spawnerRate = Math.min(82, 12 + difficulty * 6);
  const spawnerRoomRoll = stableHash(`${room.lootSeed}|spawner-rate`) % 100;
  const expectedSpawners = roomSegmentArea(room) * spawnerDensityForFloor(floor);
  const minSpawnerCount = Math.max(0, Math.floor(expectedSpawners));
  const maxSpawnerCount = Math.max(minSpawnerCount, Math.min(4, Math.ceil(expectedSpawners)));
  let requestedSpawnerCount = 0;
  if (encounter === "occupied" && !room.isRoot && room.tag !== "img" && spawnerRoomRoll < spawnerRate) {
    requestedSpawnerCount = minSpawnerCount === maxSpawnerCount
      ? Math.max(1, minSpawnerCount)
      : minSpawnerCount + (stableHash(`${room.lootSeed}|spawner-count`) % (maxSpawnerCount - minSpawnerCount + 1));
  }
  const spawners: Decoration[] = [];
  for (let index = 0; index < requestedSpawnerCount; index += 1) {
    const itemSeed = stableHash(`${room.lootSeed}|spawner|${index}|${floor}`);
    const type = DECORATION_DEFINITIONS.spawner;
    const slotIndex = slots.findIndex(position =>
      // Arena spawners never sit in the entrance keep-out zone: their spawns
      // appear beside them and must not materialize on top of the doorway.
      !isNearArenaEntrance(entrances, position.x, position.y) &&
      decorationFits(position, type, room, spawners, walls));
    if (slotIndex < 0) break;
    const [position] = slots.splice(slotIndex, 1);
    spawners.push({
      ...type,
      id: `${room.id}::spawner-${index}`,
      roomId: room.id,
      ...position!,
      visualVariant: itemSeed,
      maxHp: type.hp,
      destroyed: false,
      dropKind: sceneryDropKindForSeed(itemSeed),
      spawner: true,
      spawnIntervalMs: Math.max(10_000, 20_000 - difficulty * 1_000),
      spawnedCount: 0,
    });
  }
  const decorations: Decoration[] = [];
  const themedAmbushProps = encounter === "ambush"
    ? [...theme.primary, ...theme.accents].filter(({ definition }) => canContainSceneryAmbush(definition))
    : [];
  if (encounter === "ambush") {
    for (let index = 0; index < AMBUSH_ROOM_TARGET_PROPS; index += 1) {
      const itemSeed = stableHash(`${room.lootSeed}|room-ambush-prop|${index}`);
      const fittingSlot = (type: DecorationDefinition) => slots.findIndex(position =>
        !doors.some(door => blocksDoorApproach({ ...type, ...position }, room, door)) &&
        decorationFits(position, type, room, decorations, walls));
      const fittingProps = themedAmbushProps.filter(({ definition }) => fittingSlot(definition) >= 0);
      // Engine rooms have no ambush-capable theme props. A cargo crate also fits
      // where the room's larger props (such as pods or shelves) cannot.
      const type = fittingProps.length ? weightedDecoration(fittingProps, itemSeed) : DECORATION_DEFINITIONS.crateCargo;
      const slotIndex = fittingSlot(type);
      if (slotIndex < 0) break;
      const [position] = slots.splice(slotIndex, 1);
      decorations.push({
        ...type, ...position!, id: `${room.id}::ambush-prop-${index}`, roomId: room.id,
        visualVariant: itemSeed, maxHp: type.hp, destroyed: false, roomAmbush: true,
        dropKind: sceneryDropKindForSeed(itemSeed, type.definitionId),
      });
    }
  }
  const vendingKind = vendingKindForRoom(room, themeId === "medical", NON_ARENA_ROOM_SCENERY_THEME_IDS.length);
  if (vendingKind) {
    const type = VENDING_DEFINITIONS[vendingKind];
    const slotIndex = slots.findIndex(position => decorationFits(position, type, room, [...spawners, ...decorations], walls));
    if (slotIndex >= 0) {
      const [position] = slots.splice(slotIndex, 1);
      const itemSeed = stableHash(`${room.lootSeed}|vending`);
      decorations.push({
        ...type,
        id: `${room.id}::vending`,
        roomId: room.id,
        ...position!,
        visualVariant: itemSeed,
        maxHp: type.hp,
        destroyed: false,
        ...vendingStateForSeed(itemSeed, vendingKind),
      });
    }
  }
  const sceneryCount = count - decorations.length;
  for (let index = 0; index < sceneryCount; index += 1) {
    const itemSeed = stableHash(`${room.lootSeed}|decor|${index}`);
    const usePrimary = itemSeed % 100 < theme.primaryPercent;
    let pool = usePrimary ? theme.primary : theme.accents;
    if (index < 4) {
      const blocking = pool.filter(entry => entry.definition.obstacle);
      pool = blocking.length
        ? blocking
        : [...theme.primary, ...theme.accents].filter(entry => entry.definition.obstacle);
    }
    const type = weightedDecoration(pool, itemSeed >>> 7);
    const slotIndex = slots.findIndex(position => decorationFits(position, type, room, [...spawners, ...decorations], walls));
    if (slotIndex < 0) continue;
    const [position] = slots.splice(slotIndex, 1);
    decorations.push({
      ...type,
      id: `${room.id}::decor-${index}`,
      roomId: room.id,
      ...position!,
      visualVariant: itemSeed,
      maxHp: type.hp,
      destroyed: false,
      ...(encounter === "ambush" && canContainSceneryAmbush(type) ? { roomAmbush: true } : {}),
      dropKind: type.destructible ? sceneryDropKindForSeed(itemSeed, type.definitionId) : null,
    });
  }

  const debrisSeed = stableHash(`${room.lootSeed}|room-debris`);
  const debris = SCENERY_DEFINITIONS[debrisSeed % SCENERY_DEFINITIONS.length]!;
  const debrisPosition = slots.find(position => decorationFits(position, debris, room, [...decorations, ...spawners], walls));
  if (debrisPosition) {
    decorations.push({
      ...debris, ...debrisPosition, id: `${room.id}::floor-debris`, roomId: room.id,
      visualVariant: debrisSeed, maxHp: debris.hp, destroyed: false, dropKind: null,
    });
  }
  return [...decorations, ...spawners];
}

type CorridorRun = ReturnType<typeof corridorRuns>[number];
const CORRIDOR_DEBRIS_SPACING = 5 * ENVIRONMENT_SEGMENT_SIZE;

export function decorationSpecsForCorridor(
  link: LayoutLink,
  walls = new WallRectIndex(buildWallFootprints({ nodes: [link.source, link.target], links: [link], hiddenCount: 0 })),
  runs = corridorRuns(link),
): Decoration[] {
  return runs.flatMap(({ start, end, length }) => {
    const count = Math.round(length / CORRIDOR_DEBRIS_SPACING);
    return Array.from({ length: count }, (_, index) => {
      const id = `${link.id}::debris:${start.x}:${start.y}:${end.x}:${end.y}:${index}`;
      const seed = stableHash(`${link.source.lootSeed}|${id}`);
      const t = (index + 0.5) / count;
      const side = (seed & 1) ? 26 : -26;
      const position = {
        x: start.x + (end.x - start.x) * t - (end.y - start.y) / length * side,
        y: start.y + (end.y - start.y) * t + (end.x - start.x) / length * side,
      };
      const definition = SCENERY_DEFINITIONS[seed % SCENERY_DEFINITIONS.length]!;
      return { ...definition, ...position, id, roomId: link.ownerRoomId, corridorId: link.id,
        visualVariant: seed, kind: "corridor-prop", maxHp: definition.hp, destroyed: false, dropKind: null };
    }).filter(item => !wallOverlapsEllipse(item, worldPoint(item, "footprintRadii"), walls));
  });
}

function corridorDecorationsOverlap(left: Pick<Decoration, "x" | "y" | "size">, right: Pick<Decoration, "x" | "y" | "size">): boolean {
  return Math.hypot(left.x - right.x, left.y - right.y) < (left.size + right.size) / 2;
}

const CORRIDOR_FURNISHING_MIN_RUN = 3 * ENVIRONMENT_SEGMENT_SIZE;
const CORRIDOR_FURNISHING_SPACING = 14 * ENVIRONMENT_SEGMENT_SIZE;
const MIN_FURNISHING_SEPARATION = 3 * ENVIRONMENT_SEGMENT_SIZE;
const CORRIDOR_FURNISHINGS: readonly DecorationDefinition[] = [
  DECORATION_DEFINITIONS.crateCargo,
  DECORATION_DEFINITIONS.crateAmmo,
  DECORATION_DEFINITIONS.crateArmored,
  DECORATION_DEFINITIONS.crateMedical,
  DECORATION_DEFINITIONS.engineToolCart,
  DECORATION_DEFINITIONS.luggageStack,
  DECORATION_DEFINITIONS.palletJack,
  DECORATION_DEFINITIONS.survivalCase,
  DECORATION_DEFINITIONS.plantTeal,
  DECORATION_DEFINITIONS.plantAmber,
  DECORATION_DEFINITIONS.metalChair,
];

function corridorFurnishing(
  link: LayoutLink, id: string, run: CorridorRun, seed: number, short: boolean,
  walls: WallRectIndex, landmarks: readonly Point[], placed: readonly Decoration[],
): Decoration | null {
  const halfWidth = link.width ? link.width / 2 : WORLD_GEOMETRY.corridorHalfWidth;
  const { start, end, length } = run;
  const horizontal = start.y === end.y;
  const steps = short ? 2 : Math.floor(length / (ENVIRONMENT_SEGMENT_SIZE / 2));
  const slots = Array.from({ length: steps - 1 }, (_, i) => {
    const fraction = (i + 1) / steps;
    return { x: start.x + (end.x - start.x) * fraction, y: start.y + (end.y - start.y) * fraction };
  }).filter(point => short
    ? landmarks.every(other => Math.hypot(point.x - other.x, point.y - other.y) >= ENVIRONMENT_SEGMENT_SIZE)
    : corridorEncounterPositionIsClear(point, landmarks));
  const preferred = (seed >>> 8) % CORRIDOR_FURNISHINGS.length;
  for (let i = 0; i < CORRIDOR_FURNISHINGS.length; i += 1) {
    const definition = CORRIDOR_FURNISHINGS[(preferred + i) % CORRIDOR_FURNISHINGS.length]!;
    const footprint = worldPoint(definition, "footprintRadii");
    for (const { x, y } of slots) {
      const acrossRadius = horizontal ? footprint.y : footprint.x;
      const offset = halfWidth - acrossRadius - WORLD_GEOMETRY.wallThickness / 2 - 8;
      // Leave a clear center lane, including for larger enemies.
      if (offset - acrossRadius < MAX_REGULAR_MONSTER_FOOTPRINT + 8) continue;
      const side = (seed & 1) === 0 ? offset : -offset;
      for (const shift of [side, -side]) {
        const position = { x: x + (horizontal ? 0 : shift), y: y + (horizontal ? shift : 0) };
        if (wallOverlapsEllipse(position, footprint, walls) ||
            placed.some(item => Math.hypot(item.x - position.x, item.y - position.y) < MIN_FURNISHING_SEPARATION)) continue;
        return {
          ...definition, ...position, id, roomId: link.ownerRoomId, corridorId: link.id,
          visualVariant: seed, maxHp: definition.hp, destroyed: false,
          dropKind: sceneryDropKindForSeed(seed, definition.definitionId),
        };
      }
    }
  }
  return null;
}

function pointToSegmentDistance(point: Point, start: Point, end: Point): number {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const lengthSquared = dx * dx + dy * dy;
  if (!lengthSquared) return Math.hypot(point.x - start.x, point.y - start.y);
  const t = Math.max(0, Math.min(1, ((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSquared));
  return Math.hypot(point.x - (start.x + t * dx), point.y - (start.y + t * dy));
}

function blocksDoorApproach(item: Point & DecorationDefinition, room: GraphNode, door: Point): boolean {
  if (!item.obstacle) return false;
  const dx = room.x - door.x;
  const dy = room.y - door.y;
  const distance = Math.hypot(dx, dy);
  const approach = {
    x: door.x + dx / distance * Math.min(140, distance),
    y: door.y + dy / distance * Math.min(140, distance),
  };
  const footprint = worldPoint(item, "footprintRadii");
  return pointToSegmentDistance(item, door, approach) < Math.max(footprint.x, footprint.y) + MAX_REGULAR_MONSTER_FOOTPRINT + 20;
}

function clearRoomDoorways(
  items: Decoration[],
  room: GraphNode,
  doors: readonly Point[],
  walls: WallRectIndex,
  entrances: readonly Point[] = [],
): Decoration[] {
  if (!doors.length) return items;
  const spawnerCandidates: Point[] = [
    { x: room.x - room.width * 0.27, y: room.y - room.height * 0.27 },
    { x: room.x + room.width * 0.27, y: room.y + room.height * 0.27 },
    { x: room.x - room.width * 0.27, y: room.y + room.height * 0.27 },
    { x: room.x + room.width * 0.27, y: room.y - room.height * 0.27 },
    { x: room.x, y: room.y + room.height * 0.32 },
    { x: room.x, y: room.y - room.height * 0.32 },
  ];
  const cleared: Decoration[] = [];
  for (const [index, item] of items.entries()) {
    if (!doors.some(door => blocksDoorApproach(item, room, door))) {
      cleared.push(item);
      continue;
    }
    if (item.spawner) {
      const occupied = [...cleared, ...items.slice(index + 1)];
      const position = spawnerCandidates.find(candidate =>
        !isNearArenaEntrance(entrances, candidate.x, candidate.y) &&
        !doors.some(door => blocksDoorApproach({ ...item, ...candidate }, room, door)) &&
        decorationFits(candidate, DECORATION_DEFINITIONS.spawner, room, occupied, walls)
      );
      if (position) {
        cleared.push({ ...item, ...position });
        continue;
      }
    }
    cleared.push({
      ...item,
      ...DECORATION_DEFINITIONS.debrisCircuit,
      kind: "doorway-debris",
      maxHp: DECORATION_DEFINITIONS.debrisCircuit.hp,
      dropKind: null,
      roomAmbush: undefined,
      spawner: false,
      spawnedCount: undefined,
    });
  }
  return cleared;
}

export function buildDecorations(
  layout: DungeonLayout,
  savedStates: ReadonlyMap<string, ObstacleState>,
  floor = 1,
  walls = new WallRectIndex(buildWallFootprints(layout)),
  authoredRooms: AuthoredRooms = new Map(),
  securityDoors?: readonly SecurityDoor[],
): Decoration[] {
  const doorsByRoom = new Map<number, Point[]>();
  for (const link of layout.links) {
    const sourceDoors = doorsByRoom.get(link.source.id) ?? [];
    sourceDoors.push(link.points[0]!);
    doorsByRoom.set(link.source.id, sourceDoors);
    const targetDoors = doorsByRoom.get(link.target.id) ?? [];
    targetDoors.push(link.points[link.points.length - 1]!);
    doorsByRoom.set(link.target.id, targetDoors);
  }
  const roomItems = layout.nodes.flatMap(room => {
    const template = authoredRooms.get(room.id);
    if (template && template.proceduralArena !== true) {
      return authoredDecorations(room, template).map((item, index) => ({
        ...item,
        dropKind: item.destructible
          ? sceneryDropKindForSeed(stableHash(`${room.lootSeed}|authored-decor|${index}`), item.definitionId)
          : null,
      }));
    }
    const doors = doorsByRoom.get(room.id) ?? [];
    const entrances = room.isBossArena === true ? doors : [];
    return clearRoomDoorways(
      decorationSpecsForRoom(room, floor, walls, entrances, doors),
      room,
      doors,
      walls,
      entrances,
    );
  });
  const corridorItems: Decoration[] = [];
  if (!layout.nodes.every(room => authoredRooms.has(room.id))) {
    const links = new Map(layout.links.map(link => [link.id, link]));
    const sections = buildPhysicalSegments(layout).map(segment => {
      const link = links.get(segment.ownerLinkId)!;
      const entrance = link.points[0]!;
      const distance = (point: Point): number => Math.hypot(point.x - entrance.x, point.y - entrance.y);
      const [start, end] = distance(segment.start) <= distance(segment.end)
        ? [segment.start, segment.end] : [segment.end, segment.start];
      return { link, start, end, distance: distance(start), length: Math.hypot(end.x - start.x, end.y - start.y) };
    });
    const keepOut = corridorKeepOutPoints(layout);
    const doorPositions = (securityDoors ?? buildSecurityDoors(layout, savedStates)).map(door => door.position);
    const candidates = sections.filter(section => section.length >= 2 * ENVIRONMENT_SEGMENT_SIZE).map(section => {
      const { link, start, end, length } = section;
      const id = `${link.id}::${start.x}:${start.y}:${end.x}:${end.y}::furnishing`;
      return { ...section, id, short: length < CORRIDOR_FURNISHING_MIN_RUN,
        seed: stableHash(`${link.source.lootSeed}|${link.target.lootSeed}|${id}`) };
    });
    // Count shared trunks once, while allowing every branch and parallel hall to contribute.
    const longLength = candidates.reduce((sum, candidate) => sum + (candidate.short ? 0 : candidate.length), 0);
    // Larger room presets can stretch the fork trunks considerably. Keep
    // corridor encounters sparse instead of scaling only with that length.
    let remaining = Math.max(1, Math.min(Math.floor(layout.nodes.length / 2),
      Math.ceil(longLength / CORRIDOR_FURNISHING_SPACING)));
    candidates.sort((a, b) => Number(a.short) - Number(b.short) || a.link.source.depth - b.link.source.depth ||
      a.distance - b.distance || a.seed - b.seed);
    for (const section of candidates) {
      const { link, id, seed, short, start, end } = section;
      const landmarks = [start, end, ...(keepOut.get(link.id) ?? []), ...doorPositions];
      const item = corridorFurnishing(link, id, section, seed, short, walls, landmarks, corridorItems);
      if (!item) continue;
      corridorItems.push(item);
      if (--remaining === 0) break;
    }
    for (const section of sections) {
      for (const item of decorationSpecsForCorridor(section.link, walls, [section])) {
        if (!corridorItems.some(placed => corridorDecorationsOverlap(placed, item))) corridorItems.push(item);
      }
    }
  }
  return [
    ...roomItems,
    ...layout.nodes.flatMap(room => {
      const browser = authoredRooms.has(room.id) ? null : contentBrowserForRoom(room, walls);
      return browser ? [browser] : [];
    }),
    ...corridorItems,
  ].map((item) => {
    const state = savedStates.get(item.id);
    const restored = {
      ...item,
      hp: state?.hp ?? item.hp,
      destroyed: state?.destroyed ?? false,
      contentUnlocked: state?.contentUnlocked ?? state?.contentEnabled ?? item.contentUnlocked,
      contentEnabled: false,
      spawnedCount: state?.spawnedCount ?? item.spawnedCount,
      vendingRemaining: state?.vendingRemaining ?? item.vendingRemaining,
    };
    return restored.vendingKind && restored.destroyed ? vendingWreck(restored) : restored;
  });
}

export function buildSceneryDrops(
  decorations: readonly Decoration[],
  pageUrl: string,
  collectedLoot: ReadonlySet<string>,
): LootItem[] {
  return decorations.flatMap((item) => {
    if (!item.destroyed || !item.dropKind) return [];

    const id = `${pageUrl}::${item.id}::scenery-drop`;
    const count = item.dropCount ?? 1;
    return Array.from({ length: count }, (_, index) => {
      const dropId = count === 1 ? id : `${id}-${index}`;
      const angle = count === 1 ? 0 : index / count * Math.PI * 2;
      const radius = count === 1 ? 0 : 24 + index % 2 * 12;
      return {
        id: dropId,
        roomId: item.roomId,
        ...(item.corridorId ? { corridorId: item.corridorId } : {}),
        x: item.x + Math.cos(angle) * radius,
        y: item.y + Math.sin(angle) * radius,
        kind: item.dropKind!,
      };
    }).filter(drop => !collectedLoot.has(drop.id));
  });
}

const MONSTER_DENSITY_PER_SEGMENT = 0.16;
const MONSTER_DENSITY_PER_FLOOR = 0.03;
const SCENERY_DENSITY_PER_SEGMENT = 0.34;
const SCENERY_DENSITY_PER_FLOOR = 0.03;
const SPAWNER_DENSITY_PER_SEGMENT = 0.0625;
const SPAWNER_DENSITY_PER_FLOOR = 0.015;
const BOSS_ARENA_MONSTER_DENSITY_FACTOR = 0.3;

function roomSegmentArea(room: GraphNode): number {
  return room.width * room.height / (ENVIRONMENT_SEGMENT_SIZE * ENVIRONMENT_SEGMENT_SIZE);
}

function monsterDensityForFloor(floor: number): number {
  return MONSTER_DENSITY_PER_SEGMENT + floorDifficulty(floor) * MONSTER_DENSITY_PER_FLOOR;
}

function sceneryDensityForFloor(floor: number): number {
  return SCENERY_DENSITY_PER_SEGMENT + floorDifficulty(floor) * SCENERY_DENSITY_PER_FLOOR;
}

function spawnerDensityForFloor(floor: number): number {
  return SPAWNER_DENSITY_PER_SEGMENT + floorDifficulty(floor) * SPAWNER_DENSITY_PER_FLOOR;
}

function floorDifficulty(floor: number): number {
  return Math.max(0, floor - 1);
}

/** Fraction of the baseline within which each monster's speed and damage are jittered. */
export const MONSTER_STAT_VARIANCE = 0.1;

/** Deterministic per-monster multiplier in [1 - MONSTER_STAT_VARIANCE, 1 + MONSTER_STAT_VARIANCE). */
function monsterStatVariance(seed: number, shift: number): number {
  const roll = ((seed >>> shift) % 1_000) / 1_000;
  return 1 + (roll * 2 - 1) * MONSTER_STAT_VARIANCE;
}

function monsterCountForRoom(room: GraphNode, floor: number, densityFactor = 1): number {
  const expected = roomSegmentArea(room) * monsterDensityForFloor(floor) * densityFactor;
  const minimum = Math.max(1, Math.floor(expected));
  const countSeed = stableHash(`${room.lootSeed}|monster-count|${floor}`);
  return minimum + (countSeed % 2);
}

function monsterKindForSeed(seed: number, difficulty = 0): RegularMonsterKind {
  // Approach the deep-floor mix smoothly rather than cutting off any species
  // or making a sudden difficulty jump at a particular floor.
  const progression = difficulty / (difficulty + MONSTER_APPEARANCE_HALF_DEPTH);
  const weights = (Object.entries(MONSTER_APPEARANCE_WEIGHTS) as Array<[
    RegularMonsterKind, { firstFloor: number; deepFloor: number },
  ]>).map(([kind, { firstFloor, deepFloor }]) => ({
    kind,
    weight: firstFloor + (deepFloor - firstFloor) * progression,
  }));
  const totalWeight = weights.reduce((sum, entry) => sum + entry.weight, 0);
  // Use an appearance-specific roll so HP and other seed-based stats do not
  // bias the archetype, and retain enough precision for rare first-floor rolls.
  let roll = stableHash(`${seed}|monster-appearance`) / 0x1_0000_0000 * totalWeight;
  for (const { kind, weight } of weights) {
    if (roll < weight) return kind;
    roll -= weight;
  }
  return weights[weights.length - 1]!.kind;
}

const BOSS_KINDS: BossKind[] = ["deepseek-summoner", "qwen-teleporter", "glm-hunter", "kimi-spiral", "hy4-wave"];

export function bossKindForRoom(room: GraphNode): BossKind {
  return BOSS_KINDS[stableHash(`${room.lootSeed}|boss-kind`) % BOSS_KINDS.length]!;
}

export function bossSpecForRoom(
  room: GraphNode,
  floor = 1,
  bossKind: BossKind = bossKindForRoom(room),
): Monster {
  const difficulty = floorDifficulty(floor);
  const seed = stableHash(`${room.lootSeed}|boss|${floor}`);
  const definition = BOSS_DEFINITIONS[bossKind];
  const positionSeed = stableHash(`${room.lootSeed}|boss-position`);
  const xOffset = ((positionSeed % 3) - 1) * 38;
  const yOffset = -room.height * 0.18 + (((positionSeed >>> 5) % 3) - 1) * 14;
  return {
    id: `${room.id}::boss`,
    seed,
    kind: bossKind,
    visual: definition.visual,
    bossKind,
    spawnRoomId: room.id,
    roomId: room.id,
    x: room.x + xOffset,
    y: room.y + yOffset,
    maxHp: definition.baseHp + difficulty * definition.hpPerDifficulty + (seed % definition.hpVariance),
    speed: (definition.speed + Math.min(definition.maxSpeedBonus, difficulty * definition.speedPerDifficulty))
      * monsterStatVariance(seed, 12),
    fast: false,
    obstacle: definition.obstacle,
    visualOffset: definition.visualOffset,
    destroyedVisualOffset: definition.destroyedVisualOffset,
    hitboxOffset: definition.hitboxOffset,
    hitboxRadii: definition.hitboxRadii,
    footprintRadii: definition.footprintRadii,
    size: definition.size,
    spriteSize: definition.spriteSize,
    miniboss: false,
    attackPattern: "single",
    attackRange: definition.attackRange,
    attackDamage: (definition.attackDamage + Math.floor(difficulty / definition.attackDamageDifficultyDivisor))
      * monsterStatVariance(seed, 20),
    attackCooldownMs: Math.max(
      definition.minAttackCooldownMs,
      definition.attackCooldownMs - difficulty * definition.cooldownReductionPerDifficulty,
    ),
    projectileSpeed: definition.projectileSpeed + difficulty * definition.projectileSpeedPerDifficulty,
    projectileRange: definition.projectileRange,
    dropsLoot: true,
    lastAttackAt: -Infinity,
    active: false,
    dead: false,
    moving: false,
    hp: 1,
    path: [] as Point[],
    pathIndex: 0,
    pathTargetRoomId: null,
    pathTargetX: room.x,
    pathTargetY: room.y,
    nextPathRefreshAt: 0,
    attackSequence: 0,
    summonedCount: 0,
  };
}

function regularMonsterSpec(
  id: string,
  seed: number,
  roomId: number,
  position: Point,
  floor: number,
  profileName: keyof typeof MONSTER_SPAWN_PROFILES,
  fixedKind?: RegularMonsterKind,
): Monster {
  const difficulty = floorDifficulty(floor);
  const kind = fixedKind ?? monsterKindForSeed(seed, difficulty);
  const definition = REGULAR_MONSTER_DEFINITIONS[kind];
  const profile = MONSTER_SPAWN_PROFILES[profileName];
  const scaledPercent = (value: number, percent: number): number => Math.round(value * percent / 100);
  const speed = definition.speed + Math.min(definition.maxSpeedBonus, difficulty * definition.speedPerDifficulty);
  const attackRange = definition.attackRange + Math.min(
    definition.maxAttackRangeBonus,
    difficulty * definition.attackRangePerDifficulty,
  );
  const projectileSpeed = definition.projectileSpeed + Math.min(
    definition.maxProjectileSpeedBonus,
    difficulty * definition.projectileSpeedPerDifficulty,
  );
  const projectileRange = definition.projectileRange + Math.min(
    definition.maxProjectileRangeBonus,
    difficulty * definition.projectileRangePerDifficulty,
  );
  const cooldownVariance = definition.attackCooldownVarianceMs ?? 140;
  const cooldownJitter = cooldownVariance > 0 ? (seed >>> 15) % cooldownVariance : 0;
  return {
    id,
    seed,
    kind,
    visual: definition.visual,
    spawnRoomId: roomId,
    roomId,
    ...position,
    maxHp: definition.baseHp + profile.hpBonus + (seed >>> 11) % definition.hpVariance + Math.min(6, Math.floor(difficulty / 2)),
    hp: 1,
    speed: scaledPercent(speed, profile.speedPercent) * monsterStatVariance(seed, 12),
    fast: definition.fast,
    obstacle: definition.obstacle,
    visualOffset: definition.visualOffset,
    destroyedVisualOffset: definition.destroyedVisualOffset,
    hitboxOffset: definition.hitboxOffset,
    hitboxRadii: definition.hitboxRadii,
    footprintRadii: definition.footprintRadii,
    size: definition.size,
    spriteSize: definition.spriteSize,
    miniboss: false,
    attackPattern: definition.attackPattern,
    attackRange: scaledPercent(attackRange, profile.rangePercent),
    attackDamage: (definition.attackDamage + Math.min(2, Math.floor(difficulty / 4)))
      * monsterStatVariance(seed, 20),
    attackCooldownMs: Math.max(
      definition.minAttackCooldownMs,
      scaledPercent(
        definition.attackCooldownMs - difficulty * definition.cooldownReductionPerDifficulty + cooldownJitter,
        profile.cooldownPercent,
      ),
    ),
    projectileSpeed,
    projectileRange,
    dropsLoot: profile.dropsLoot && ((seed >>> 23) % 100) < 72,
    lastAttackAt: -Infinity,
    active: false,
    dead: false,
    moving: false,
    path: [],
    pathIndex: 0,
    pathTargetRoomId: null,
    pathTargetX: position.x,
    pathTargetY: position.y,
    nextPathRefreshAt: 0,
  };
}

function promoteToMiniboss(monster: Monster): Monster {
  return {
    ...monster,
    miniboss: true,
    maxHp: Math.ceil(monster.maxHp * MINIBOSS_HP_MULTIPLIER),
    attackDamage: Math.ceil(monster.attackDamage * MINIBOSS_DAMAGE_MULTIPLIER),
    size: monster.size * MINIBOSS_SIZE_MULTIPLIER,
    spriteSize: monster.spriteSize * MINIBOSS_SIZE_MULTIPLIER,
  };
}

export function monsterSpecsForRoom(
  room: GraphNode,
  floor = 1,
  bossKind?: BossKind,
  entrances: readonly Point[] = [],
): Monster[] {
  if (room.isRoot || (room.tag === "img" && !room.isBossArena) || roomEncounterForRoom(room) !== "occupied") return [];
  const roomSeed = stableHash(`${room.lootSeed}|monsters`);
  const count = monsterCountForRoom(
    room,
    floor,
    room.isBossArena ? BOSS_ARENA_MONSTER_DENSITY_FACTOR : 1,
  );
  const offsetScaleX = room.width / ROOM_WIDTH;
  const offsetScaleY = room.height / ROOM_HEIGHT;
  const rawOffsets: Array<[number, number]> = room.isBossArena
    ? [
      [-250, -20], [250, -20],
      [-220, 150], [220, 150], [0, 190],
    ]
    : [
      [-90, -55], [90, 55], [80, -65],
      [-80, 70], [0, -92],
    ];
  let offsets = rawOffsets;
  if (room.isBossArena && entrances.length) {
    const clearOfEntrance = rawOffsets.filter(([offsetX, offsetY]) => !isNearArenaEntrance(
      entrances,
      room.x + offsetX * offsetScaleX,
      room.y + offsetY * offsetScaleY,
    ));
    // A layout could place the door near every fixed slot; keep the farthest
    // slots rather than dropping the arena population entirely.
    if (clearOfEntrance.length) offsets = clearOfEntrance;
  }
  let regularMonsters = Array.from({ length: count }, (_, index): Monster => {
    const seed = stableHash(`${roomSeed}|${floor}|${index}`);
    const [offsetX, offsetY] = offsets[index % offsets.length]!;
    return regularMonsterSpec(
      `${room.id}::monster-${index}`,
      seed,
      room.id,
      { x: room.x + offsetX * offsetScaleX, y: room.y + offsetY * offsetScaleY },
      floor,
      "room",
    );
  });
  const minibossSeed = stableHash(`${room.lootSeed}|miniboss`);
  if (regularMonsters.length && minibossSeed % 100 < MINIBOSS_CHANCE_PERCENT) {
    const minibossIndex = stableHash(`${room.lootSeed}|miniboss-slot`) % regularMonsters.length;
    regularMonsters = regularMonsters.map((monster, index) => index === minibossIndex
      ? promoteToMiniboss(monster)
      : monster);
  }
  return room.isBossArena
    ? [bossSpecForRoom(room, floor, bossKind), ...regularMonsters]
    : regularMonsters;
}

const CORRIDOR_MONSTER_SPAWN_CHANCE_PERCENT = 60;

export function monsterSpecsForCorridor(link: LayoutLink, floor = 1, keepOut = link.points): Monster[] {
  const runs = corridorRuns(link);
  const length = runs.reduce((sum, run) => sum + run.length, 0);
  if (length < CORRIDOR_MONSTER_MIN_LENGTH) return [];
  const encounterRoll = stableHash(`${link.source.lootSeed}|${link.target.lootSeed}|${link.id}|${floor}|corridor-encounter`);
  if (encounterRoll % 100 >= CORRIDOR_MONSTER_SPAWN_CHANCE_PERCENT) return [];
  const candidates = runs.flatMap(({ start, end, length }) => {
    const steps = Math.ceil(length / ENVIRONMENT_SEGMENT_SIZE);
    return Array.from({ length: steps }, (_, index) => ({
      x: start.x + (end.x - start.x) * (index + 0.5) / steps,
      y: start.y + (end.y - start.y) * (index + 0.5) / steps,
    }));
  }).filter(point => corridorEncounterPositionIsClear(point, keepOut));
  const count = Math.min(candidates.length, 3, Math.floor(length / CORRIDOR_MONSTER_MIN_LENGTH));
  return Array.from({ length: count }, (_, index) => {
    const id = `${link.id}::corridor-monster-${index}`;
    const seed = stableHash(`${link.source.lootSeed}|${id}|${floor}`);
    const position = candidates[Math.floor((index + 0.5) * candidates.length / count)]!;
    return {
      ...regularMonsterSpec(id, seed, link.ownerRoomId, position, floor, "room",
        (seed >>> 16) % 3 === 0 ? "shooter-light" : "melee-light"),
      spawnCorridorId: link.id,
    };
  });
}

const HEAVY_AMBUSH_KINDS = ["melee-heavy", "shooter-heavy"] as const;
const SCENERY_AMBUSH_KINDS = new Map<string, RegularMonsterKind | readonly RegularMonsterKind[]>([
  ["crate-cargo", "melee-light"],
  ["crate-armored", "melee-light"],
  ["crate-ammo", "shooter-light"],
  ["crate-medical", "melee-light"],
  ["steel-crate-stack", "melee-light"],
  ["cargo-shelf", "melee-light"],
  ["tool-locker", "shooter-light"],
  ["personal-locker", "shooter-light"],
  ["sealed-escape-capsule", HEAVY_AMBUSH_KINDS],
  ["lifeboat-pod", HEAVY_AMBUSH_KINDS],
  ["server-rack", HEAVY_AMBUSH_KINDS],
  ["plant-green", "melee-light"],
  ["planter-divider", "shooter-light"],
]);

const SCENERY_AMBUSH_BASE_PERCENT = 5;
const SCENERY_AMBUSH_PER_FLOOR_PERCENT = 2;
const SCENERY_AMBUSH_POWERUP_THRESHOLD = 0.98;
const ROOM_AMBUSH_POWERUP_THRESHOLD = 0.95;

function canContainSceneryAmbush(item: Pick<Decoration, "definitionId" | "destructible">): boolean {
  return item.destructible && SCENERY_AMBUSH_KINDS.has(item.definitionId);
}

export function sceneryAmbushOutcome(
  item: Pick<Decoration, "id" | "definitionId" | "destructible" | "roomAmbush">,
  floorIdentity: string,
  floor: number,
): "monster" | "powerup" | null {
  if (!canContainSceneryAmbush(item)) return null;
  const roll = stableHash(`${floorIdentity}|${item.id}|scenery-ambush`) / 0x1_0000_0000;
  if (item.roomAmbush) return roll >= ROOM_AMBUSH_POWERUP_THRESHOLD ? "powerup" : "monster";
  // Reserve the last 2% of the roll for a powerup, even on the deepest floors.
  if (roll >= SCENERY_AMBUSH_POWERUP_THRESHOLD) return "powerup";
  if (roll < (SCENERY_AMBUSH_BASE_PERCENT + floorDifficulty(floor) * SCENERY_AMBUSH_PER_FLOOR_PERCENT) / 100) return "monster";
  return null;
}

export function sceneryAmbushPowerupDrop(item: Decoration, floorIdentity: string): LootItem {
  const id = `${floorIdentity}::${item.id}::ambush-powerup`;
  return {
    id,
    roomId: item.roomId,
    ...(item.corridorId ? { corridorId: item.corridorId } : {}),
    x: item.x,
    y: item.y,
    kind: "powerup",
    powerup: powerupForSeed(stableHash(id)),
    powerupPlacement: "floor",
  };
}

export function monsterSpecForSceneryAmbush(item: Decoration, floor: number): Monster | null {
  const kinds = SCENERY_AMBUSH_KINDS.get(item.definitionId);
  if (!kinds || !item.destructible) return null;
  const id = `${item.id}::ambush`;
  const seed = stableHash(`${id}|${floor}`);
  const kind = typeof kinds === "string" ? kinds : kinds[(seed >>> 16) % kinds.length]!;
  return {
    ...regularMonsterSpec(id, seed, item.roomId, { x: item.x, y: item.y }, floor, "room", kind),
    spawnSourceId: item.id,
    spawnCorridorId: item.corridorId,
    dropsLoot: false,
  };
}

export function monsterSpecForSpawner(spawner: Decoration, floor: number, index: number): Monster {
  const seed = stableHash(`${spawner.id}|reinforcement|${floor}|${index}`);
  return {
    ...regularMonsterSpec(
    `${spawner.id}::reinforcement-${index}`,
    seed,
    spawner.roomId,
    { x: spawner.x, y: spawner.y },
    floor,
    "spawner",
    ),
    spawnSourceId: spawner.id,
  };
}

export function monsterSpecForBossSummon(boss: Monster, floor: number, index: number): Monster {
  const seed = stableHash(`${boss.id}|summon|${floor}|${index}`);
  const angle = index * 2.399963;
  const kind = monsterKindForSeed(seed, floorDifficulty(floor));
  const candidateFootprint = worldPoint(REGULAR_MONSTER_DEFINITIONS[kind], "footprintRadii");
  const bossFootprint = worldPoint(boss, "footprintRadii");
  const distance = Math.max(bossFootprint.x + candidateFootprint.x,
    bossFootprint.y + candidateFootprint.y) + 30;
  return regularMonsterSpec(
    `${boss.id}::summon-${index}`,
    seed,
    boss.spawnRoomId,
    { x: boss.x + Math.cos(angle) * distance, y: boss.y + Math.sin(angle) * distance },
    floor,
    "summon",
  );
}

export function buildMonsters(
  layout: DungeonLayout,
  savedStates: ReadonlyMap<string, MonsterState>,
  visitedRooms: ReadonlySet<number>,
  floor = 1,
  decorations: readonly Decoration[] = [],
  playerSpawn?: Point,
  walls = new WallRectIndex(buildWallFootprints(layout)),
  authoredRooms: AuthoredRooms = new Map(),
  visitedCorridors: ReadonlySet<string> = new Set(),
  securityDoors: readonly SecurityDoor[] = [],
): Monster[] {
  const floors = new FloorGeometry(layout);
  const arenaRoomIds = new Set(layout.nodes
    .filter(room => room.isBossArena === true)
    .map(room => room.id));
  const entrances = arenaEntrances(layout);
  const roomSpecs = layout.nodes.flatMap(room => {
    const template = authoredRooms.get(room.id);
    if (!template) return monsterSpecsForRoom(
      room,
      floor,
      undefined,
      entrancePositionsForRoom(entrances, room.id),
    );
    return (template.monsters ?? []).map(({ kind, miniboss, x, y }, index) => {
      const position = { x: room.x + x, y: room.y + y };
      const monster = kind in BOSS_DEFINITIONS
        ? bossSpecForRoom(room, floor, kind as BossKind)
        : regularMonsterSpec(`${room.id}::authored-monster-${index}`, room.id * 100 + index,
          room.id, position, floor, "room", kind as RegularMonsterKind);
      return { ...(miniboss ? promoteToMiniboss(monster) : monster), id: `${room.id}::authored-monster-${index}`, ...position };
    });
  });
  const bossSummons = roomSpecs
    .filter(monster => monster.bossKind === "deepseek-summoner")
    .flatMap(boss => Array.from(
      { length: savedStates.get(boss.id)?.summonedCount ?? 0 },
      (_, index) => monsterSpecForBossSummon(boss, floor, index),
    ).filter(monster => !savedStates.get(monster.id)?.dead));
  const corridorLinks = new Map(layout.links.map(link => [link.id, link]));
  const corridorClearance = corridorKeepOutPoints(layout);
  for (const door of securityDoors) corridorClearance.get(door.linkId)?.push(door.position);
  const specs = [
    ...roomSpecs,
    ...(layout.nodes.every(room => authoredRooms.has(room.id)) ? [] : corridorEncounterLinks(layout)
      .flatMap(link => monsterSpecsForCorridor(link, floor, corridorClearance.get(link.id)))),
    ...decorations.filter(item => item.destroyed && savedStates.has(`${item.id}::ambush`))
      .flatMap(item => monsterSpecForSceneryAmbush(item, floor) ?? []),
    ...decorations
      .filter(item => item.spawner)
      .flatMap(item => Array.from(
        { length: item.spawnedCount ?? 0 },
        (_, index) => monsterSpecForSpawner(item, floor, index),
      )),
    ...bossSummons,
  ];
  const placedMonsters: Array<Point & { footprintRadii: EllipseRadii }> = [];
  const monsters: Monster[] = [];
  for (const spec of specs) {
    const saved = savedStates.get(spec.id);
    const desired = { x: saved?.x ?? spec.x, y: saved?.y ?? spec.y };
    const corridor = spec.spawnCorridorId ? corridorLinks.get(spec.spawnCorridorId) : undefined;
    const keepOut = spec.spawnCorridorId ? corridorClearance.get(spec.spawnCorridorId) ?? [] : [];
    const restrictPosition = !saved && corridor ? (point: Point): boolean =>
      pointInCorridor(point.x, point.y, corridor) && corridorEncounterPositionIsClear(point, keepOut) : undefined;
    const position = safeMonsterPosition(spec, desired, layout, decorations, placedMonsters, playerSpawn, walls, floors,
      !saved, restrictPosition);
    if (!position) continue;
    if (!(saved?.dead ?? false) && spec.obstacle) placedMonsters.push({ x: position.x, y: position.y, footprintRadii: worldPoint(spec, "footprintRadii") });
    const relocated = position.x !== desired.x || position.y !== desired.y;
    monsters.push({
      ...spec,
      ...position,
      roomId: relocated ? spec.spawnRoomId : saved?.roomId ?? spec.roomId,
      hp: saved?.hp ?? spec.maxHp,
      dead: saved?.dead ?? false,
      active: saved?.active ??
        // Arena enemies sleep until the player actually enters the arena,
        // even once the room has been revealed from its corridor.
        (spec.spawnCorridorId ? visitedCorridors.has(spec.spawnCorridorId) :
          !arenaRoomIds.has(spec.spawnRoomId) && visitedRooms.has(spec.spawnRoomId)),
      droppedLoot: saved?.droppedLoot ?? false,
      dropId: saved?.dropId ?? null,
      dropX: saved?.dropX ?? null,
      dropY: saved?.dropY ?? null,
      dropKind: saved?.dropKind ?? null,
      attackSequence: saved?.attackSequence ?? spec.attackSequence,
      summonedCount: saved?.summonedCount ?? spec.summonedCount,
    });
  }
  if (layout.nodes.length > 1 && !layout.nodes.every(room => authoredRooms.has(room.id)) &&
      !monsters.some(monster => monster.miniboss)) {
    const arenaId = layout.nodes.find(room => room.isBossArena)?.id;
    const rooms = layout.nodes
      .filter(room => !room.isRoot && room.id !== arenaId && monsters.some(monster =>
        monster.spawnRoomId === room.id && !monster.bossKind && !monster.spawnSourceId && !monster.spawnCorridorId
      ))
      .sort((left, right) => left.id - right.id);
    if (rooms.length) {
      const floorSeed = stableHash([
        floor,
        "floor-miniboss",
        ...layout.nodes.map(room => room.lootSeed).sort((left, right) => left - right),
      ].join("|"));
      const room = rooms[floorSeed % rooms.length]!;
      const candidates = monsters.filter(monster => monster.spawnRoomId === room.id &&
        !monster.bossKind && !monster.spawnSourceId && !monster.spawnCorridorId).sort((left, right) => left.id.localeCompare(right.id));
      const firstIndex = stableHash(`${floorSeed}|${room.lootSeed}|miniboss-slot`) % candidates.length;
      for (let index = 0; index < candidates.length; index += 1) {
        const selected = candidates[(firstIndex + index) % candidates.length]!;
        const promoted = promoteToMiniboss(selected);
        const otherMonsters = monsters.filter(monster => monster !== selected && !monster.dead && monster.obstacle)
          .map(monster => ({ x: monster.x, y: monster.y, footprintRadii: worldPoint(monster, "footprintRadii") }));
        const position = safeMonsterPosition(promoted, selected, layout, decorations, otherMonsters, playerSpawn, walls, floors);
        if (!position) continue;
        Object.assign(selected, promoted, position, { hp: savedStates.get(selected.id)?.hp ?? promoted.maxHp });
        break;
      }
    } else if (arenaId !== undefined) {
      // A two-room floor has no regular entrance monsters to promote.
      const root = layout.nodes.find(room => room.isRoot && room.id !== arenaId);
      if (root) {
        const seed = stableHash(`${root.lootSeed}|floor-miniboss|${floor}`);
        const spec = promoteToMiniboss(regularMonsterSpec(
          `${root.id}::floor-miniboss`, seed, root.id,
          { x: root.x + 90, y: root.y + 85 }, floor, "room",
        ));
        const saved = savedStates.get(spec.id);
        const desired = { x: saved?.x ?? spec.x, y: saved?.y ?? spec.y };
        const position = safeMonsterPosition(spec, desired, layout, decorations, placedMonsters, undefined, walls, floors);
        if (position) monsters.push({
          ...spec,
          ...position,
          hp: saved?.hp ?? spec.maxHp,
          dead: saved?.dead ?? false,
          active: saved?.active ?? visitedRooms.has(root.id),
          droppedLoot: saved?.droppedLoot ?? false,
          dropId: saved?.dropId ?? null,
          dropX: saved?.dropX ?? null,
          dropY: saved?.dropY ?? null,
          dropKind: saved?.dropKind ?? null,
          roomId: saved?.roomId ?? root.id,
        });
      }
    }
  }
  return monsters;
}

export function monsterPositionIsClear(
  position: Point,
  footprint: number | EllipseRadii,
  layout: DungeonLayout,
  decorations: readonly Decoration[],
  placedMonsters: ReadonlyArray<Point & { footprintRadii: EllipseRadii }> = [],
  walls = new WallRectIndex(buildWallFootprints(layout)),
  floors = new FloorGeometry(layout),
): boolean {
  if (!floors.contains(position)) return false;
  if (wallOverlapsEllipse(position, typeof footprint === "number" ? { x: footprint, y: footprint } : footprint, walls)) return false;
  return decorations.every(item =>
    !item.obstacle ||
    item.destroyed ||
    !footprintsOverlap(position, footprint, item, worldPoint(item, "footprintRadii"))
  ) && placedMonsters.every(placed =>
    !footprintsOverlap(position, footprint, placed, placed.footprintRadii)
  );
}

function safeMonsterPosition(
  monster: Monster,
  desired: Point,
  layout: DungeonLayout,
  decorations: readonly Decoration[],
  placedMonsters: ReadonlyArray<Point & { footprintRadii: EllipseRadii }> = [],
  playerSpawn?: Point,
  walls = new WallRectIndex(buildWallFootprints(layout)),
  floors = new FloorGeometry(layout),
  restrictToSpawnRoom = false,
  restrictPosition?: (point: Point) => boolean,
): Point | null {
  const room = layout.nodes.find(candidate => candidate.id === monster.spawnRoomId);
  const centers = [desired, ...(room && !restrictPosition ? [{ x: room.x, y: room.y }] : [])];
  const candidates: Point[] = [];
  const footprint = worldPoint(monster, "footprintRadii");
  const spacing = Math.max(footprint.x, footprint.y) + 24;
  const angleOffset = (monster.seed % 12) / 12 * Math.PI * 2;
  for (const center of centers) {
    candidates.push(center);
    for (let ring = 1; ring <= 4; ring += 1) {
      for (let index = 0; index < 12; index += 1) {
        const angle = angleOffset + index / 12 * Math.PI * 2;
        candidates.push({
          x: center.x + Math.cos(angle) * spacing * ring,
          y: center.y + Math.sin(angle) * spacing * ring,
        });
      }
    }
  }
  if (room && !restrictPosition) {
    // Dense rooms can exhaust the ring candidates; fall back to a
    // deterministic scan of the room floor so crowded spots still relocate.
    // Perimeter obstacles leave narrow walkable strips along the walls, so
    // the step stays fine relative to the monster's footprint.
    const step = Math.max(16, Math.min(footprint.x, footprint.y) / 3);
    const left = room.x - room.width / 2 + footprint.x;
    const right = room.x + room.width / 2 - footprint.x;
    const top = room.y - room.height / 2 + footprint.y;
    const bottom = room.y + room.height / 2 - footprint.y;
    for (let y = top; y <= bottom; y += step) {
      for (let x = left; x <= right; x += step) {
        candidates.push({ x, y });
      }
    }
  }
  return candidates.find(position =>
    // Fresh arena spawns never land outside their arena, whatever else the
    // layout offers; restored positions (a boss that moved) are left alone.
    (!restrictPosition || restrictPosition(position)) &&
    (!restrictToSpawnRoom || monster.spawnCorridorId || !room?.isBossArena || pointInRoomFloor(position.x, position.y, room)) &&
    (!playerSpawn || !footprintsOverlap(position, footprint, playerSpawn, PLAYER_SPEC.footprintRadii)) &&
    monsterPositionIsClear(position, footprint, layout, decorations, placedMonsters, walls, floors)
  ) ?? null;
}

export function lootCountForRoom(room: GraphNode): number {
  const seed = stableHash(`${room.lootSeed}|loot-count`);
  if (room.tag === "img") return 3 + (seed % 5);
  if (seed % 100 >= 60) return 0;
  return 1 + ((seed >>> 8) % 2);

}

const LOOT_SEPARATION = 66;

export function lootPositions(room: GraphNode, count: number): Point[] {
  if (!count) return [];
  const offsets: Array<[number, number]> = [
    [-160, -100], [160, -100],
    [-160, 100], [160, 100], [0, 135],
  ];
  const positions: Point[] = [];
  for (let index = 0; index < count; index += 1) {
    let position = index < offsets.length
      ? { x: room.x + offsets[index]![0], y: room.y + offsets[index]![1] }
      : null;
    if (!position || lootPositionsOverlap(position, positions)) {
      const seed = stableHash(`${room.lootSeed}|loot|${index}`);
      for (let attempt = 0; attempt < 16; attempt += 1) {
        const angle = ((seed >>> attempt) % 720) / 720 * Math.PI * 2 + attempt * 0.4;
        const fraction = 0.35 + ((seed >>> (attempt + 4)) % 55) / 100;
        const candidate = {
          x: room.x + Math.cos(angle) * room.width / 2 * fraction,
          y: room.y + Math.sin(angle) * room.height / 2 * fraction,
        };
        if (!lootPositionsOverlap(candidate, positions)) {
          position = candidate;
          break;
        }
      }
      position ??= { x: room.x, y: room.y + ((seed >>> 6) % 2 ? 135 : -135) };
    }
    positions.push(position);
  }
  return positions;
}

function lootPositionsOverlap(position: Point, placed: readonly Point[]): boolean {
  return placed.some(other =>
    Math.hypot(position.x - other.x, position.y - other.y) < LOOT_SEPARATION
  );
}

export function staircasePositions(
  room: GraphNode,
  count: number,
  yOffset = 0,
  reserveContentBrowser = false,
): Point[] {
  const capped = Math.min(8, Math.max(0, count));
  if (!capped) return [];
  const portalSize = PORTAL_DEFINITION.size;
  const horizontalSpacing = reserveContentBrowser ? 170 : 135;
  const verticalSpacing = reserveContentBrowser ? 160 : 115;
  const fittingColumns = Math.max(1, Math.floor((room.width - portalSize) / horizontalSpacing) + 1);
  const columns = Math.min(5, capped, fittingColumns);
  const rows = Math.ceil(capped / columns);
  return Array.from({ length: capped }, (_, index) => {
    const row = Math.floor(index / columns);
    const column = index % columns;
    const itemsInRow = Math.min(columns, capped - row * columns);
    return {
      x: room.x - ((itemsInRow - 1) * horizontalSpacing) / 2 + column * horizontalSpacing,
      y: room.y - ((rows - 1) * verticalSpacing) / 2 + row * verticalSpacing + yOffset,
    };
  });
}

export function buildInteractiveObjects(
  layout: DungeonLayout,
  pageUrl: string,
  previousUrl: string | null,
  collectedLoot: ReadonlySet<string>,
  walls = new WallRectIndex(buildWallFootprints(layout)),
  authoredRooms: AuthoredRooms = new Map(),
): { stairs: Stair[]; loot: LootItem[] } {
  const stairs: Stair[] = [];
  const loot: LootItem[] = [];

  for (const room of layout.nodes) {
    const hrefs = room.hrefs.slice(0, portalCountForRoom(room));
    const positions = staircasePositions(
      room,
      hrefs.length + (room.isRoot ? 1 : 0) + (hasContentBrowser(room) ? 1 : 0),
      room.isBossArena ? room.height * 0.24 : 0,
      hasContentBrowser(room),
    );
    let positionIndex = 0;
    if (room.isRoot) {
      const position = positions[positionIndex++]!;
      stairs.push({
        id: `${pageUrl}::${room.id}::portal-up`,
        type: "up",
        roomId: room.id,
        url: previousUrl,
        enabled: Boolean(previousUrl),
        ...position,
      });
    }
    for (const [index, url] of hrefs.entries()) {
      const position = positions[positionIndex++]!;
      stairs.push({
        id: `${pageUrl}::${room.id}::portal-down-${index}`,
        type: "down",
        roomId: room.id,
        url,
        enabled: true,
        ...position,
      });
    }

    const template = authoredRooms.get(room.id);
    if (template) {
      loot.push(...authoredLoot(room, template, pageUrl).filter(item => !collectedLoot.has(item.id)));
      continue;
    }
    const count = lootCountForRoom(room);
    const spots = lootPositions(room, count);
    for (let index = 0; index < count; index += 1) {
      const id = `${pageUrl}::${room.id}::loot-${index}`;
      if (collectedLoot.has(id)) continue;
      const position = spots[index]!;
      loot.push({
        id,
        roomId: room.id,
        ...position,
        kind: lootKindForSeed(stableHash(`${room.lootSeed}|loot|${index}`)),
      });
    }
    const reward = roomRewardLoot(room, pageUrl, walls);
    if (reward && !collectedLoot.has(reward.id)) loot.push(reward);
  }
  return { stairs, loot };
}

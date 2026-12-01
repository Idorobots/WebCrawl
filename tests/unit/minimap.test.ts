import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildMinimapGeometry, DISCOVERED_MINIMAP_VISIBILITY, MINIMAP_COLORS, minimapMarkers, MinimapRenderer,
  minimapVisibilityForPlayer, MINIMAP_SCAN_BASE_RADIUS, MINIMAP_SCAN_RADIUS_PER_STACK,
} from "../../src/client/render/minimap";
import type { Decoration, Direction, DungeonLayout, GraphNode, LootItem, Monster, Stair } from "../../src/client/types";
import { WORLD_GEOMETRY } from "../../src/client/domain/world-specs";
import { ROOM_SIZE_PRESETS } from "../../src/client/domain/specs";

function room(id: number, x: number, y = 0): GraphNode {
  return {
    id, x, y, parentId: null, tag: "div", depth: 0, hrefs: [], coalescedCount: 0,
    label: "Room", floorLabel: "Room", title: "Room", contentHtml: null,
    width: 200, height: 200, lootSeed: id, isRoot: id === 0, isHidden: false,
    parentSide: null, directionFromParent: null, shape: "rectangle", childCount: 0,
  };
}

function floor(): DungeonLayout {
  const rooms = [room(0, -300), room(1, 300), room(2, 900, 600)];
  rooms[1]!.isBossArena = true;
  return {
    nodes: rooms,
    links: [{
      id: "0-1", source: rooms[0]!, target: rooms[1]!, direction: "E", ownerRoomId: 0,
      width: 100, points: [{ x: -200, y: 0 }, { x: 200, y: 0 }],
    }],
    hiddenCount: 0,
  };
}

function directFloor(direction: Direction): DungeonLayout {
  const vector = { N: { x: 0, y: -1 }, E: { x: 1, y: 0 }, S: { x: 0, y: 1 }, W: { x: -1, y: 0 } }[direction];
  const source = room(0, 0);
  const target = room(1, vector.x * 200, vector.y * 200);
  const door = { x: vector.x * 100, y: vector.y * 100 };
  return {
    nodes: [source, target], hiddenCount: 0,
    links: [{ id: "direct", source, target, direction, ownerRoomId: 0, width: 100, direct: true, points: [door, door] }],
  };
}

function drawingContext() {
  return {
    fillStyle: "", strokeStyle: "", lineWidth: 1, lineCap: "", lineJoin: "",
    setTransform: vi.fn(), clearRect: vi.fn(), drawImage: vi.fn(), save: vi.fn(), restore: vi.fn(),
    beginPath: vi.fn(), arc: vi.fn(), clip: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), closePath: vi.fn(),
    strokeRect: vi.fn(), fill: vi.fn(), stroke: vi.fn(), fillRect: vi.fn(),
    strokeText: vi.fn(), fillText: vi.fn(),
  };
}

const pickup = (id: string, roomId: number, x: number, y = 0): LootItem => ({ id, roomId, x, y, kind: "credit" });
const portal = (id: string, roomId: number, type: "up" | "down"): Stair => ({
  id, roomId, type, x: 0, y: 0, url: null, enabled: false,
});
// Visibility only reads position, room membership and death state.
const monster = (id: string, roomId: number, x: number, dead = false, y = 0): Monster =>
  ({ id, roomId, x, y, dead, active: false } as Monster);

const unlockedVisibility = {
  ...DISCOVERED_MINIMAP_VISIBILITY,
  pickup: (_item: LootItem, visible: boolean) => visible,
  monster: (_item: Monster, visible: boolean) => visible,
  portal: (_item: Stair, visible: boolean) => visible,
  vending: (_item: Decoration, visible: boolean) => visible,
  bossArena: () => true,
};

afterEach(() => vi.unstubAllGlobals());

describe("minimap geometry and visibility", () => {
  it("marks a known room's corridor entrance without exposing the corridor or remote door", () => {
    const layout = floor();
    const revealed = new Set([0]);
    const visibility = minimapVisibilityForPlayer(layout, revealed, {}, false, new Set(), new Set());
    const geometry = buildMinimapGeometry(layout, revealed, 300, 300, visibility);
    expect(geometry.links).toEqual([]);
    expect(geometry.doors).toEqual([{
      position: { x: -200, y: WORLD_GEOMETRY.verticalDoorPassableOffsetY }, vertical: true,
    }]);
  });

  it("marks both corridor endpoints using their own orientations without revealing the remote room", () => {
    const layout = floor();
    layout.links[0]!.targetDirection = "N";
    const revealed = new Set([0]);
    const visibility = minimapVisibilityForPlayer(layout, revealed, {}, false, new Set(), new Set(["0-1"]));
    const geometry = buildMinimapGeometry(layout, revealed, 300, 300, visibility);
    expect(geometry.roomIds).toEqual(new Set([0]));
    expect(geometry.doors).toEqual([
      { position: { x: -200, y: WORLD_GEOMETRY.verticalDoorPassableOffsetY }, vertical: true },
      { position: { x: 200, y: 0 }, vertical: false },
    ]);
  });

  it("deduplicates shared corridor entrances and hides entirely undiscovered doors", () => {
    const layout = floor();
    layout.links.push({ ...layout.links[0]!, id: "shared" });
    const revealed = new Set([0]);
    const visibility = minimapVisibilityForPlayer(layout, revealed, {}, false, new Set(), new Set());
    expect(buildMinimapGeometry(layout, revealed, 300, 300, visibility).doors).toHaveLength(1);
    const hidden = minimapVisibilityForPlayer(layout, new Set(), {}, false, new Set(), new Set());
    expect(buildMinimapGeometry(layout, new Set(), 300, 300, hidden).doors).toEqual([]);
  });

  it("keeps corridors hidden until discovered even when both endpoint rooms are known", () => {
    const layout = floor();
    const revealed = new Set([0, 1]);
    const discovered = new Set<string>();
    const visibility = minimapVisibilityForPlayer(layout, revealed, {}, false, new Set(), discovered);
    expect(buildMinimapGeometry(layout, revealed, 300, 300, visibility).links).toEqual([]);
    discovered.add("0-1");
    expect(buildMinimapGeometry(layout, revealed, 300, 300, visibility).links).toEqual(layout.links);
  });

  it("reveals a discovered corridor without revealing its destination room", () => {
    const layout = floor();
    const revealed = new Set([0]);
    const visibility = minimapVisibilityForPlayer(layout, revealed, {}, false, new Set(), new Set(["0-1"]));
    const geometry = buildMinimapGeometry(layout, revealed, 300, 300, visibility);
    expect(geometry.links).toEqual(layout.links);
    expect(geometry.roomIds).toEqual(new Set([0]));
  });

  it("centers the entire discovered floor and fits room corners and corridor edges inside the circle", () => {
    const layout = floor();
    const geometry = buildMinimapGeometry(layout, new Set([0, 1, 2]), 300, 300);
    for (const node of layout.nodes) {
      for (const dx of [-node.width / 2, node.width / 2]) {
        for (const dy of [-node.height / 2, node.height / 2]) {
          const point = geometry.project({ x: node.x + dx, y: node.y + dy });
          expect(Math.hypot(point.x - 150, point.y - 150)).toBeLessThan(geometry.radius - 10);
        }
      }
    }
    expect(geometry.project({ x: 300, y: 300 })).toEqual({ x: 150, y: 150 });
    for (const point of layout.links[0]!.points) {
      const projected = geometry.project({ x: point.x, y: point.y + 50 });
      expect(Math.hypot(projected.x - 150, projected.y - 150)).toBeLessThan(geometry.radius);
    }
  });

  it("uses the same precise transform inside rooms and corridors without snapping to a room", () => {
    const geometry = buildMinimapGeometry(floor(), new Set([0, 1]), 300, 300);
    const points = [-300, -250, -100, 0, 100, 250, 300].map(x => geometry.project({ x, y: 0 }));
    for (let index = 1; index < points.length; index++) {
      expect(points[index]!.x).toBeGreaterThan(points[index - 1]!.x);
      expect(points[index]!.y).toBe(points[0]!.y);
    }
    expect(geometry.project({ x: 0, y: 0 })).toEqual(geometry.center);
    expect(geometry.project({ x: 40, y: 30 }).y - geometry.center.y).toBeCloseTo(30 * geometry.scale);
  });

  it("does not include unrevealed rooms in map bounds, while retaining discovered corridor connectors", () => {
    const layout = floor();
    const geometry = buildMinimapGeometry(layout, new Set([0]), 132, 132);
    expect(geometry.rooms.map(node => node.id)).toEqual([0]);
    expect(geometry.links).toHaveLength(1);
    const before = geometry.project({ x: -300, y: 0 });
    layout.nodes[2]!.x = 100_000;
    expect(buildMinimapGeometry(layout, new Set([0]), 132, 132).project({ x: -300, y: 0 })).toEqual(before);
    const empty = buildMinimapGeometry(layout, new Set(), 132, 132);
    expect(empty.rooms).toEqual([]);
    expect(Number.isFinite(empty.project({ x: 0, y: 0 }).x)).toBe(true);
  });

  it.each<Direction>(["N", "S", "E", "W"])("marks the actual shared doorway for a %s direct connection without revealing its destination", direction => {
    const layout = directFloor(direction);
    const vertical = direction === "E" || direction === "W";
    const door = layout.links[0]!.points[0]!;
    for (const roomId of [0, 1]) {
      const geometry = buildMinimapGeometry(layout, new Set([roomId]), 300, 300);
      expect(geometry.rooms.map(node => node.id)).toEqual([roomId]);
      expect(geometry.doors).toEqual([{
        position: { x: door.x, y: door.y + (vertical ? WORLD_GEOMETRY.verticalDoorPassableOffsetY : 0) }, vertical,
      }]);
    }
    expect(buildMinimapGeometry(layout, new Set([0, 1]), 300, 300).doors).toHaveLength(1);
    expect(buildMinimapGeometry(layout, new Set(), 300, 300).doors).toEqual([]);
    expect(buildMinimapGeometry(floor(), new Set([0, 1]), 300, 300).doors).toHaveLength(2);
  });

  it("groups portals once per room and direction, including disabled portals, without exposing hidden rooms", () => {
    const geometry = buildMinimapGeometry(floor(), new Set([0, 1]), 300, 300);
    const stairs = [portal("a", 0, "down"), portal("b", 0, "down"), portal("c", 0, "up"), portal("d", 2, "down")];
    const markers = minimapMarkers(geometry, new Set([0, 1]), stairs, [], [], unlockedVisibility);
    expect(markers.portals).toEqual([{ room: geometry.rooms[0], up: true, down: true }]);
  });

  it("tracks remaining pickups and living monsters at their actual revealed positions, including corridors", () => {
    const revealed = new Set([0]);
    const geometry = buildMinimapGeometry(floor(), revealed, 300, 300);
    const loot = [pickup("room", 0, -300), pickup("drop", 0, 0), pickup("hidden", 1, 300)];
    const monsters = [
      monster("alive", 0, -300), monster("dead", 0, -300, true), monster("corridor", 0, 0),
      monster("stale-room", 0, 300), monster("hidden", 2, 900, false, 600),
    ];
    expect(minimapMarkers(geometry, revealed, [], loot, monsters, unlockedVisibility).pickups.map(item => item.id)).toEqual(["room", "drop"]);
    expect(minimapMarkers(geometry, revealed, [], loot, monsters, unlockedVisibility).monsters.map(item => item.id)).toEqual(["alive", "corridor"]);
    monsters[0]!.dead = true;
    expect(minimapMarkers(geometry, revealed, [], loot.slice(1), monsters, unlockedVisibility).pickups.map(item => item.id)).toEqual(["drop"]);
    expect(minimapMarkers(geometry, revealed, [], [], monsters, unlockedVisibility).monsters.map(item => item.id)).toEqual(["corridor"]);
  });

  it("allows map visibility modifiers without altering discovery or showing dead monsters", () => {
    const layout = floor();
    const revealed = new Set([0]);
    const visibility = {
      ...DISCOVERED_MINIMAP_VISIBILITY,
      room: () => true,
      pickup: () => true,
      monster: () => true,
    };
    const geometry = buildMinimapGeometry(layout, revealed, 300, 300, visibility);
    const markers = minimapMarkers(geometry, revealed, [], [pickup("hidden", 2, 900, 600)],
      [monster("alive", 2, 900, false, 600), monster("dead", 2, 900, true, 600)], visibility);
    expect(geometry.rooms).toHaveLength(3);
    expect(markers.pickups).toHaveLength(1);
    expect(markers.monsters.map(item => item.id)).toEqual(["alive"]);
    expect([...revealed]).toEqual([0]);
  });
});

it("paints boss rooms red, portals as triangles and live dots, while caching geometry and resizing on demand", () => {
  const foreground = drawingContext();
  const background = drawingContext();
  const filledRooms: string[] = [];
  const fills: string[] = [];
  const corridorWidths: number[] = [];
  background.fillRect.mockImplementation(() => { filledRooms.push(background.fillStyle); });
  background.stroke.mockImplementation(() => { corridorWidths.push(background.lineWidth); });
  foreground.fill.mockImplementation(() => { fills.push(foreground.fillStyle); });
  const canvas = { dataset: {}, width: 0, height: 0, clientWidth: 300, clientHeight: 300, getContext: () => foreground };
  const cachedCanvas = { width: 0, height: 0, getContext: () => background };
  vi.stubGlobal("document", { createElement: () => cachedCanvas });
  vi.stubGlobal("window", { devicePixelRatio: 2 });
  const renderer = new MinimapRenderer(canvas as unknown as HTMLCanvasElement);
  const layout = floor();
  const revealed = new Set([0, 1]);
  const stairs = [portal("a", 1, "down"), portal("b", 1, "down"), portal("c", 1, "up")];
  const loot = [pickup("loot", 0, -300)];
  const monsters = [monster("monster", 1, 300)];
  renderer.render(layout, revealed, stairs, loot, monsters, { x: 300, y: 30 }, unlockedVisibility);
  expect(filledRooms).toContain(MINIMAP_COLORS.boss);
  expect(corridorWidths[0]).toBeGreaterThan(4);
  expect(fills).toEqual([MINIMAP_COLORS.pickup, MINIMAP_COLORS.monster, MINIMAP_COLORS.upPortal, MINIMAP_COLORS.downPortal, MINIMAP_COLORS.player]);
  expect(foreground.closePath).toHaveBeenCalledTimes(2);
  expect(foreground.clip).toHaveBeenCalled();
  expect(foreground.arc.mock.calls.at(-1)?.slice(0, 2)).toEqual(Object.values(buildMinimapGeometry(layout, revealed, 300, 300).project({ x: 300, y: 30 })));
  expect(canvas.width).toBe(600);
  renderer.render(layout, revealed, stairs, [], [], { x: 0, y: 0 }, unlockedVisibility);
  expect(background.clearRect).toHaveBeenCalledTimes(2);
  expect(foreground.arc.mock.calls.at(-1)?.slice(0, 2)).toEqual([150, 150]);
  canvas.clientWidth = canvas.clientHeight = 132;
  renderer.render(layout, revealed, stairs, [], [], { x: 0, y: 0 }, unlockedVisibility);
  expect(canvas.width).toBe(264);
  expect(background.clearRect).toHaveBeenCalledTimes(3);
  revealed.add(2);
  renderer.render(layout, revealed, stairs, [], [], { x: 0, y: 0 }, unlockedVisibility);
  expect(background.clearRect).toHaveBeenCalledTimes(4);
});

it.each<Direction>(["E", "S"])("draws %s direct-room doors over the current-room border, readable at mobile scale", direction => {
  const foreground = drawingContext();
  const background = drawingContext();
  const strokes: Array<{ color: string; width: number }> = [];
  foreground.stroke.mockImplementation(() => { strokes.push({ color: foreground.strokeStyle, width: foreground.lineWidth }); });
  const canvas = { dataset: {}, width: 0, height: 0, clientWidth: 132, clientHeight: 132, getContext: () => foreground };
  vi.stubGlobal("document", { createElement: () => ({ width: 0, height: 0, getContext: () => background }) });
  vi.stubGlobal("window", { devicePixelRatio: 1 });
  const layout = directFloor(direction);
  const revealed = new Set([0, 1]);
  const geometry = buildMinimapGeometry(layout, revealed, 132, 132);
  const renderer = new MinimapRenderer(canvas as unknown as HTMLCanvasElement);
  renderer.render(layout, revealed, [], [], [], { x: 0, y: 0 });
  expect(strokes[0]).toEqual({ color: MINIMAP_COLORS.door, width: 2 });
  const start = foreground.moveTo.mock.calls[0]!;
  const end = foreground.lineTo.mock.calls[0]!;
  const position = geometry.project(geometry.doors[0]!.position);
  expect((start[0] + end[0]) / 2).toBeCloseTo(position.x);
  expect((start[1] + end[1]) / 2).toBeCloseTo(position.y);
  expect(Math.hypot(end[0] - start[0], end[1] - start[1])).toBeGreaterThanOrEqual(3);
  expect(direction === "E" ? start[0] === end[0] : start[1] === end[1]).toBe(true);
  expect(foreground.strokeRect.mock.invocationCallOrder[0]).toBeLessThan(foreground.stroke.mock.invocationCallOrder[0]!);
});

it("draws dormant enemies at their spawn positions in darker unexplored rooms without numeric badges", () => {
  const foreground = drawingContext();
  const background = drawingContext();
  const colors: string[] = [];
  const enemyDots: number[][] = [];
  background.fillRect.mockImplementation(() => { colors.push(background.fillStyle); });
  foreground.fill.mockImplementation(() => {
    if (foreground.fillStyle === MINIMAP_COLORS.monster) {
      enemyDots.push(foreground.arc.mock.calls.at(-1)!.slice(0, 2));
    }
  });
  const canvas = { dataset: {}, clientWidth: 300, clientHeight: 300, getContext: () => foreground };
  vi.stubGlobal("document", { createElement: () => ({ getContext: () => background }) });
  vi.stubGlobal("window", { devicePixelRatio: 1 });
  const layout = floor();
  const revealed = new Set([0]);
  const visibility = minimapVisibilityForPlayer(layout, revealed, { map_expansion: 1, map_radar: 1 });
  const geometry = buildMinimapGeometry(layout, revealed, 300, 300, visibility);
  const enemies = [monster("a", 1, 260, false, -40), monster("b", 1, 340, false, 50),
    monster("dead", 1, 300, true), monster("unmapped", 2, 900, false, 600)];
  const renderer = new MinimapRenderer(canvas as unknown as HTMLCanvasElement);
  renderer.render(layout, revealed, [], [], enemies, { x: -100, y: 0 }, visibility);
  expect(enemyDots).toEqual(enemies.slice(0, 2).map(enemy => Object.values(geometry.project(enemy))));
  expect(colors).toContain(MINIMAP_COLORS.scannedBoss);
  expect(colors).not.toContain(MINIMAP_COLORS.boss);
  expect(foreground.fillText).not.toHaveBeenCalled();
  expect(foreground.strokeText).not.toHaveBeenCalled();
  expect(enemies.every(enemy => !enemy.active)).toBe(true);
  expect([...revealed]).toEqual([0]);
  revealed.add(1);
  renderer.render(layout, revealed, [], [], enemies, { x: -100, y: 0 }, visibility);
  expect(colors).toContain(MINIMAP_COLORS.boss);
});

describe("minimap powerup composition", () => {
  const layout = (): DungeonLayout => {
    const nodes = [room(0, 0), room(1, 200), room(2, 700), room(3, 1_200, 600), room(4, 200, 600), room(5, 4_000)];
    return {
      nodes, hiddenCount: 0,
      links: [[0, 1], [1, 2], [2, 3], [1, 4], [3, 4]].map(([from, to], index) => ({
        id: `link-${index}`, source: nodes[from!]!, target: nodes[to!]!, direction: "E", ownerRoomId: from!, width: 100,
        points: index === 0 ? [{ x: 100, y: 0 }, { x: 100, y: 0 }] : [nodes[from!]!, nodes[to!]!],
        ...(index === 0 ? { direct: true } : {}),
      })),
    };
  };

  it("reaches the far side of the smallest adjacent room from just outside its door", () => {
    const side = ROOM_SIZE_PRESETS.square.width;
    const layout = directFloor("E");
    layout.nodes[0]!.width = side;
    layout.nodes[0]!.height = side;
    layout.nodes[1]!.width = side;
    layout.nodes[1]!.height = side;
    layout.nodes[1]!.x = side;
    const revealed = new Set([0]);
    const player = { x: side / 2 - WORLD_GEOMETRY.segmentSize / 2, y: 0 };
    const visibility = minimapVisibilityForPlayer(layout, revealed, { map_radar: 1, map_loot: 1 });
    const geometry = buildMinimapGeometry(layout, revealed, 300, 300, visibility);
    const item = pickup("far-wall", 1, side * 1.5 - WORLD_GEOMETRY.segmentSize / 2);
    expect(MINIMAP_SCAN_BASE_RADIUS).toBe(side + WORLD_GEOMETRY.segmentSize);
    expect(geometry.rooms.map(node => node.id)).toEqual([0]);
    const markers = minimapMarkers(geometry, revealed, [], [item], [monster("far-wall", 1, item.x)], visibility, [], player);
    expect(markers.pickups).toEqual([item]);
    expect(markers.monsters).toHaveLength(1);
  });

  it("increases each scan radius per stack, tracks movement, and shows loot and portals in hidden rooms", () => {
    const layout = floor();
    const revealed = new Set([0]);
    const near = MINIMAP_SCAN_BASE_RADIUS;
    const beyond = near + MINIMAP_SCAN_RADIUS_PER_STACK;
    expect(MINIMAP_SCAN_RADIUS_PER_STACK).toBe(320);
    const player = { x: -300, y: 0 };
    const loot = [pickup("edge", 1, player.x + near), pickup("next", 1, player.x + beyond),
      pickup("far", 2, 900, 600)];
    const monsters = loot.map(item => monster(item.id, item.roomId, item.x, false, item.y));
    const stairs = [{ ...portal("near", 1, "down"), x: loot[0]!.x },
      { ...portal("far", 2, "down"), x: loot[2]!.x, y: loot[2]!.y }];
    const vending = loot.map(item => ({ ...item, vendingKind: "medical", destroyed: false } as Decoration));
    const first = minimapVisibilityForPlayer(layout, revealed, { map_radar: 1, map_loot: 1 });
    const geometry = buildMinimapGeometry(layout, revealed, 300, 300, first);
    expect(geometry.rooms.map(node => node.id)).toEqual([0]);
    const scan = (visibility: ReturnType<typeof minimapVisibilityForPlayer>, position = player) =>
      minimapMarkers(geometry, revealed, stairs, loot, monsters, visibility, vending, position);
    expect(scan(first).pickups.map(item => item.id)).toEqual(["edge"]);
    expect(scan(first).monsters.map(item => item.id)).toEqual(["edge"]);
    expect(scan(first).portals).toHaveLength(1);
    expect(scan(first).vending.map(item => item.id)).toEqual(["edge"]);

    const moreRadar = minimapVisibilityForPlayer(layout, revealed, { map_radar: 2, map_loot: 1 });
    expect(scan(moreRadar).monsters.map(item => item.id)).toEqual(["edge", "next"]);
    expect(scan(moreRadar).pickups.map(item => item.id)).toEqual(["edge"]);
    const moreLoot = minimapVisibilityForPlayer(layout, revealed, { map_radar: 1, map_loot: 2 });
    expect(scan(moreLoot).monsters.map(item => item.id)).toEqual(["edge"]);
    expect(scan(moreLoot).pickups.map(item => item.id)).toEqual(["edge", "next"]);
    expect(scan(moreLoot).vending.map(item => item.id)).toEqual(["edge", "next"]);
    expect(scan(first, { x: 300, y: 0 }).pickups.map(item => item.id)).toEqual(["edge", "next"]);
    expect(scan(first, { x: 3_000, y: 0 }).pickups).toEqual([]);
    expect([...revealed]).toEqual([0]);
    expect(monsters.every(item => !item.active)).toBe(true);
  });

  it("reveals every portal after the boss dies regardless of the loot radius", () => {
    const layout = floor();
    const revealed = new Set([0]);
    const stairs = [{ ...portal("near", 1, "up"), x: 300 }, { ...portal("far", 2, "down"), x: 900, y: 600 }];
    const opened = minimapVisibilityForPlayer(layout, revealed, { map_loot: 1 }, true,
      new Set(stairs.map(stair => stair.roomId)));
    const geometry = buildMinimapGeometry(layout, revealed, 300, 300, opened);
    expect(minimapMarkers(geometry, revealed, stairs, [], [], opened, [], { x: -300, y: 0 }).portals)
      .toHaveLength(2);
  });

  it("stacks expansion by connected-room hops, handles cycles and does not mutate exploration", () => {
    const floor = layout();
    const revealed = new Set([0]);
    for (const [stacks, expected, doorCount] of [[0, [0], 1], [1, [0, 1], 2], [2, [0, 1, 2, 4], 4], [3, [0, 1, 2, 3, 4], 5], [100, [0, 1, 2, 3, 4], 5]] as const) {
      const visibility = minimapVisibilityForPlayer(floor, revealed, { map_expansion: stacks });
      const geometry = buildMinimapGeometry(floor, revealed, 300, 300, visibility);
      expect(geometry.rooms.map(node => node.id)).toEqual(expected);
      expect(geometry.doors).toHaveLength(doorCount);
      expect(geometry.links.every(link => revealed.has(link.source.id) || revealed.has(link.target.id) ||
        (geometry.roomIds.has(link.source.id) && geometry.roomIds.has(link.target.id)))).toBe(true);
    }
    expect([...revealed]).toEqual([0]);
  });

  it("scans nearby markers independently of room mapping, with separate radar and loot upgrades", () => {
    const floor = layout();
    const revealed = new Set([0]);
    const monsters = [monster("known", 0, 0), monster("scanned", 1, 200), monster("far", 2, 700)];
    const loot = [pickup("known", 0, 0), pickup("scanned", 1, 200), pickup("far", 2, 700)];
    const stairs = [portal("known", 0, "up"), { ...portal("scanned", 1, "down"), x: 200 },
      { ...portal("far", 2, "down"), x: 700 }];
    const vending = [0, 1, 2].map(id => ({ id: `vending-${id}`, roomId: id, x: floor.nodes[id]!.x, y: 0,
      vendingKind: "medical", destroyed: false } as Decoration));
    for (const expansion of [0, 1]) for (const radar of [0, 1]) for (const rag of [0, 1]) {
      const visibility = minimapVisibilityForPlayer(floor, revealed, { map_expansion: expansion, map_radar: radar, map_loot: rag });
      const geometry = buildMinimapGeometry(floor, revealed, 300, 300, visibility);
      const markers = minimapMarkers(geometry, revealed, stairs, loot, monsters, visibility, vending, { x: 0, y: 0 });
      expect(markers.monsters).toHaveLength(radar ? 2 : 0);
      expect(markers.pickups).toHaveLength(rag ? 2 : 0);
      expect(markers.portals).toHaveLength(rag ? 2 : 0);
      expect(markers.vending).toHaveLength(rag ? 2 : 0);
      expect(geometry.rooms.map(node => node.id)).toEqual(expansion ? [0, 1] : [0]);
      expect(visibility.bossArena(floor.nodes[1]!)).toBe(Boolean(radar));
    }
    vending[0]!.destroyed = true;
    const visibility = minimapVisibilityForPlayer(floor, revealed, { map_loot: 1 });
    expect(minimapMarkers(buildMinimapGeometry(floor, revealed, 300, 300, visibility), revealed,
      [], [], [], visibility, vending).vending.map(item => item.id)).toEqual(["vending-1"]);
    expect(monsters.every(item => !item.active)).toBe(true);
    expect([...revealed]).toEqual([0]);
  });

  it("reveals every portal room once the floor portals open, even without RAG or discovery", () => {
    const floor = layout();
    const revealed = new Set([0]);
    const stairs = [portal("known", 0, "up"), portal("near", 1, "down"), portal("far", 2, "down")];
    const portalRoomIds = new Set(stairs.map(stair => stair.roomId));

    const closed = minimapVisibilityForPlayer(floor, revealed, {});
    const closedGeometry = buildMinimapGeometry(floor, revealed, 300, 300, closed);
    expect(closedGeometry.rooms.map(room => room.id)).toEqual([0]);
    expect(minimapMarkers(closedGeometry, revealed, stairs, [], [], closed).portals).toEqual([]);

    const open = minimapVisibilityForPlayer(floor, revealed, {}, true, portalRoomIds);
    const openGeometry = buildMinimapGeometry(floor, revealed, 300, 300, open);
    expect(openGeometry.rooms.map(room => room.id)).toEqual([0, 1, 2]);
    expect(minimapMarkers(openGeometry, revealed, stairs, [], [], open).portals).toHaveLength(3);
    expect([...revealed]).toEqual([0]);
  });

  it("counts dormant regular monsters, minibosses and bosses in unvisited rooms, updating after death", () => {
    const floor = layout();
    const revealed = new Set([0]);
    const visibility = minimapVisibilityForPlayer(floor, revealed, { map_expansion: 1, map_radar: 1 });
    const geometry = buildMinimapGeometry(floor, revealed, 300, 300, visibility);
    const monsters = [monster("regular", 1, 200), { ...monster("mini", 1, 210), miniboss: true },
      { ...monster("boss", 1, 220), bossKind: "glm-hunter" as const }, monster("dead", 1, 200, true),
      monster("known", 0, 0), monster("far", 2, 700)];
    expect(minimapMarkers(geometry, revealed, [], [], monsters, visibility, [], { x: 0, y: 0 }).monsterCounts)
      .toEqual([{ room: floor.nodes[1], count: 3 }]);
    monsters[0]!.dead = true;
    expect(minimapMarkers(geometry, revealed, [], [], monsters, visibility, [], { x: 0, y: 0 }).monsterCounts[0]!.count).toBe(2);
    expect(minimapVisibilityForPlayer(floor, revealed, { map_radar: 20 }).room(floor.nodes[2]!, revealed)).toBe(false);
    expect([...revealed]).toEqual([0]);
  });
});

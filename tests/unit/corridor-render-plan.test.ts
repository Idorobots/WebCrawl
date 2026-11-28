import { describe, expect, it } from "vitest";
import { ASSETS, BASE_FLOOR_ASSETS, DAMAGED_FLOOR_ASSETS, FLOOR_DAMAGE_CHANCE_PERCENT } from "../../src/client/config";
import { layoutOrthogonal } from "../../src/client/domain/layout";
import { WORLD_GEOMETRY } from "../../src/client/domain/specs";
import { connectedRoomAdjacency, corridorJunctions, junctionRoomsAtPoint } from "../../src/client/domain/corridor-junctions";
import { pointInCorridor } from "../../src/client/domain/geometry";
import { FloorGeometry } from "../../src/client/domain/floor-geometry";
import { monsterPositionIsClear } from "../../src/client/domain/generation";
import { worldPoint } from "../../src/client/domain/object-geometry";
import { aStarPath, revealedRoomPath, walkableSegment } from "../../src/client/domain/pathfinding";
import { buildWallFootprints, wallBlocksSegment, wallOverlapsEllipse, WallRectIndex } from "../../src/client/domain/wall-collision";
import { PLAYER_SPEC, REGULAR_MONSTER_DEFINITIONS } from "../../src/client/domain/world-specs";
import {
  buildCorridorRenderPlan,
  buildRoomWalls,
  doorModuleStyles,
  wallModuleStyle,
  type CorridorCornerKind,
  type DoorModulePlan,
} from "../../src/client/render/corridor-render-plan";
import type {
  Direction,
  DungeonLayout,
  GraphNode,
  LayoutLink,
  Point,
} from "../../src/client/types";

const SEGMENT_SIZE = WORLD_GEOMETRY.segmentSize;
const CORRIDOR_WIDTH = WORLD_GEOMETRY.corridorHalfWidth * 2;

function room(id: number, parentId: number | null = null): GraphNode {
  return {
    id,
    parentId,
    tag: "div",
    depth: parentId === null ? 0 : 1,
    hrefs: [],
    coalescedCount: 0,
    label: `Room ${id}`,
    floorLabel: `F${id}`,
    title: `Room ${id}`,
    contentHtml: null,
    x: 0,
    y: 0,
    width: SEGMENT_SIZE * 4,
    height: SEGMENT_SIZE * 4,
    lootSeed: id + 100,
    isRoot: parentId === null,
    isHidden: false,
    parentSide: null,
    directionFromParent: null,
    shape: "rectangle",
    childCount: 0,
  };
}

function directionBetween(start: Point, end: Point): Direction {
  if (end.x > start.x) return "E";
  if (end.x < start.x) return "W";
  if (end.y > start.y) return "S";
  return "N";
}

function layoutForArms(directions: readonly Direction[]): DungeonLayout {
  const source = room(0);
  const links = directions.map<LayoutLink>((direction, index) => {
    const target = room(index + 1, 0);
    const end = ({
      N: { x: 0, y: -SEGMENT_SIZE * 2 },
      E: { x: SEGMENT_SIZE * 2, y: 0 },
      S: { x: 0, y: SEGMENT_SIZE * 2 },
      W: { x: -SEGMENT_SIZE * 2, y: 0 },
    } as const)[direction];
    return {
      id: `arm-${direction}`,
      source,
      target,
      direction,
      ownerRoomId: source.id,
      width: CORRIDOR_WIDTH,
      points: [{ x: 0, y: 0 }, end],
    };
  });
  return { nodes: [source, ...links.map(link => link.target)], links, hiddenCount: 0 };
}

function sortedCornerKinds(layout: DungeonLayout): string[] {
  return buildCorridorRenderPlan(layout, SEGMENT_SIZE).corners
    .filter(corner => corner.kind !== "wall")
    .map(corner => corner.kind)
    .sort();
}

const cell = (kind: string): Point => ({
  x: kind.endsWith("left") ? -SEGMENT_SIZE / 2 : SEGMENT_SIZE / 2,
  y: kind.startsWith("top") ? -SEGMENT_SIZE / 2 : SEGMENT_SIZE / 2,
});

const oppositeCorner = (kind: string): string => {
  const vertical = kind.startsWith("top") ? "bottom" : "top";
  const horizontal = kind.endsWith("left") ? "right" : "left";
  return `${vertical}-${horizontal}`;
};

describe("corridor render planning", () => {
  it("places sparse damaged tiles at the same per-tile rate as room floor details", () => {
    const source = room(0);
    const target = room(1, 0);
    const length = SEGMENT_SIZE * 200;
    const link: LayoutLink = {
      id: "long-floor", source, target, direction: "E", ownerRoomId: source.id,
      width: CORRIDOR_WIDTH, points: [{ x: 0, y: 0 }, { x: length, y: 0 }],
    };
    const layout = { nodes: [source, target], links: [link], hiddenCount: 0 };
    const plan = buildCorridorRenderPlan(layout, SEGMENT_SIZE);
    const details = plan.floorDetails;
    const tileCount = (length / WORLD_GEOMETRY.floorTileSize) *
      (CORRIDOR_WIDTH / WORLD_GEOMETRY.floorTileSize);
    const expectedDetails = tileCount * 3.5 / 64;
    const expectedDamage = expectedDetails * FLOOR_DAMAGE_CHANCE_PERCENT / 100;

    expect(details).toEqual(buildCorridorRenderPlan(layout, SEGMENT_SIZE).floorDetails);
    expect(details.length).toBeGreaterThan(expectedDetails / 2);
    expect(details.length).toBeLessThan(expectedDetails * 2);
    expect(details.every(detail => detail.x > 0 && detail.x < length &&
      Math.abs(detail.y) < CORRIDOR_WIDTH / 2)).toBe(true);
    const damaged = details.filter(detail => detail.damaged);
    expect(damaged.length).toBeGreaterThan(expectedDamage / 3);
    expect(damaged.length).toBeLessThan(expectedDamage * 3);
    expect(damaged.every(detail => DAMAGED_FLOOR_ASSETS.includes(detail.asset as typeof DAMAGED_FLOOR_ASSETS[number]))).toBe(true);
    expect(details.filter(detail => !detail.damaged).every(detail =>
      BASE_FLOOR_ASSETS.includes(detail.asset as typeof BASE_FLOOR_ASSETS[number]))).toBe(true);
  });

  it("does not double-place details where corridor segments and junction floors overlap", () => {
    const plan = buildCorridorRenderPlan(layoutForArms(["N", "E", "S", "W"]), SEGMENT_SIZE);
    expect(new Set(plan.floorDetails.map(tile => `${tile.x}:${tile.y}`)).size).toBe(plan.floorDetails.length);
  });

  it.each([
    [["N", "W"], "bottom-right", 4],
    [["N", "E"], "bottom-left", 5],
    [["S", "W"], "top-right", 5],
    [["S", "E"], "top-left", 6],
  ] as const)("encloses the %s bend with the %s corner construction on both corner cells", (directions, expectedCorner, expectedWalls) => {
    const plan = buildCorridorRenderPlan(layoutForArms(directions), SEGMENT_SIZE);
    const outerCell = cell(expectedCorner);
    const innerKindCell = oppositeCorner(expectedCorner);
    const innerCell = cell(innerKindCell);
    const innerShift = {
      x: innerKindCell.endsWith("left") ? -SEGMENT_SIZE : SEGMENT_SIZE,
      y: innerKindCell.startsWith("top") ? -SEGMENT_SIZE : SEGMENT_SIZE,
    };

    expect(plan.corners.filter(corner => corner.kind !== "wall").map(corner => corner.kind))
      .toEqual([expectedCorner, expectedCorner]);
    // The inner bottom-right construction adds a floor tile behind its sprite's
    // transparent notch.
    expect(plan.junctionFloors).toHaveLength(expectedCorner === "bottom-right" ? 2 : 1);
    expect(plan.corners.filter(corner => corner.kind !== "wall")).toMatchObject([
      { kind: expectedCorner, x: outerCell.x, y: outerCell.y },
      { kind: expectedCorner, x: innerCell.x + innerShift.x, y: innerCell.y + innerShift.y },
    ]);
    expect(plan.walls).toHaveLength(expectedWalls);
  });

  for (const route of ["separate links", "single bent link"] as const) {
    it.each([
      [["N", "W"], "bottom-right"],
      [["N", "E"], "bottom-left"],
      [["S", "W"], "top-right"],
      [["S", "E"], "top-left"],
    ] as const)(`lets players and monsters traverse the outer %s bend floor with ${route}`, (directions, kind) => {
      // Isolate the corridor: the render-plan fixtures otherwise have rooms
      // over the junction, which would mask missing corridor floor ownership.
      const layout = { ...layoutForArms(directions), nodes: [] };
      if (route === "single bent link") {
        const [first, second] = layout.links;
        layout.links = [{ ...first!, points: [first!.points[1]!, { x: 0, y: 0 }, second!.points[1]!] }];
      }
      const floors = new FloorGeometry(layout);
      const walls = new WallRectIndex(buildWallFootprints(layout));
      const outerCell = cell(kind);
      const outerPoint = { x: outerCell.x / 2, y: outerCell.y / 2 };
      const from = { x: -Math.sign(outerPoint.x) * SEGMENT_SIZE, y: outerPoint.y };
      const to = { x: outerPoint.x, y: -Math.sign(outerPoint.y) * SEGMENT_SIZE };
      expect(layout.links.some(link => pointInCorridor(outerPoint.x, outerPoint.y, link))).toBe(false);
      expect(floors.contains(outerPoint)).toBe(true);
      expect(floors.isRevealed(outerPoint, new Set(), new Set())).toBe(false);
      expect(floors.isRevealed(outerPoint, new Set(), new Set(layout.links.map(link => link.id)))).toBe(true);

      const footprints = [PLAYER_SPEC.footprintRadii, worldPoint(REGULAR_MONSTER_DEFINITIONS["melee-heavy"], "footprintRadii")];
      for (const footprint of footprints) {
        const walkable = (point: Point) => floors.contains(point) && !wallOverlapsEllipse(point, footprint, walls);
        for (const [start, end] of [[from, outerPoint], [outerPoint, to], [to, outerPoint], [outerPoint, from]]) {
          expect(walkableSegment(start!, end!, walkable)).toBe(true);
          expect(wallBlocksSegment(start!, end!, footprint, walls)).toBe(false);
        }
        expect(monsterPositionIsClear(outerPoint, footprint, layout, [], [], walls, floors)).toBe(true);

        const boundary = { x: Math.sign(outerPoint.x) * SEGMENT_SIZE, y: outerPoint.y };
        expect(floors.contains(boundary)).toBe(true);
        expect(walkable(boundary)).toBe(false);
        expect(wallBlocksSegment(outerPoint, boundary, footprint, walls)).toBe(true);
        const beyond = { x: boundary.x + Math.sign(outerPoint.x), y: boundary.y };
        expect(floors.contains(beyond)).toBe(false);
        expect(monsterPositionIsClear(beyond, footprint, layout, [], [], walls, floors)).toBe(false);
      }
    });
  }

  it.each([
    [["N", "W", "E"], ["bottom-left", "bottom-right"], 5],
    [["S", "W", "E"], ["top-left", "top-right"], 7],
    [["E", "N", "S"], ["bottom-left", "top-left"], 7],
    [["W", "N", "S"], ["bottom-right", "top-right"], 5],
  ] as const)("encloses the %s junction with the opposite constructions on its concave corners", (directions, expectedCorners, expectedWalls) => {
    const layout = layoutForArms(directions);
    const plan = buildCorridorRenderPlan(layout, SEGMENT_SIZE);

    expect(sortedCornerKinds(layout)).toEqual([...expectedCorners].sort());
    for (const corner of plan.corners.filter(candidate => candidate.kind !== "wall")) {
      // The construction kind is the diagonally opposite room corner of the
      // corner's own cell.
      expect(corner.kind).toBe(oppositeCorner(
        `${corner.y < 0 ? "top" : "bottom"}-${corner.x < 0 ? "left" : "right"}`,
      ));
    }
    expect(plan.junctionFloors).toHaveLength(expectedCorners.some(kind => kind === "bottom-right") ? 1 : 0);
    expect(plan.walls).toHaveLength(expectedWalls);
  });

  it("encloses a four-way junction with the opposite construction on every corner", () => {
    const layout = layoutForArms(["N", "E", "S", "W"]);
    const plan = buildCorridorRenderPlan(layout, SEGMENT_SIZE);
    const cornerModules = plan.corners.filter(corner => corner.kind !== "wall");

    expect(cornerModules.map(corner => corner.kind).sort()).toEqual([
      "bottom-left",
      "bottom-right",
      "top-left",
      "top-right",
    ]);
    for (const corner of cornerModules) {
      expect(corner.kind).toBe(oppositeCorner(
        `${corner.y < 0 ? "top" : "bottom"}-${corner.x < 0 ? "left" : "right"}`,
      ));
    }
    expect(plan.junctionFloors).toHaveLength(5);
    expect(plan.junctionFloors).toContainEqual(expect.objectContaining({
      x: -SEGMENT_SIZE,
      y: -SEGMENT_SIZE,
      seed: layout.nodes[0]!.lootSeed,
    }));
    expect(plan.walls).toHaveLength(4);
    expect(plan.walls.some(wall =>
      Math.abs(wall.x) <= SEGMENT_SIZE / 2 &&
      Math.abs(wall.y) <= SEGMENT_SIZE / 2
    )).toBe(false);
  });

  it("removes both straight wall modules where corridor arms overlap", () => {
    const source = room(0);
    const corner = { x: 0, y: 0 };
    const west = { x: -SEGMENT_SIZE * 2, y: 0 };
    const north = { x: 0, y: -SEGMENT_SIZE * 2 };
    const links: LayoutLink[] = [
      {
        id: "west",
        source,
        target: room(1, 0),
        direction: directionBetween(west, corner),
        ownerRoomId: source.id,
        width: CORRIDOR_WIDTH,
        points: [west, corner],
      },
      {
        id: "north",
        source,
        target: room(2, 0),
        direction: directionBetween(corner, north),
        ownerRoomId: source.id,
        width: CORRIDOR_WIDTH,
        points: [corner, north],
      },
    ];
    const plan = buildCorridorRenderPlan({ nodes: [source], links, hiddenCount: 0 }, SEGMENT_SIZE);
    const hasWall = (side: Direction, x: number, y: number): boolean => plan.walls.some(wall =>
      wall.side === side && wall.x === x && wall.y === y
    );

    expect(hasWall("N", -SEGMENT_SIZE / 2, -SEGMENT_SIZE / 2)).toBe(false);
    expect(hasWall("W", -SEGMENT_SIZE / 2, -SEGMENT_SIZE / 2)).toBe(false);
    expect(hasWall("S", -SEGMENT_SIZE / 2, SEGMENT_SIZE / 2)).toBe(true);
    expect(hasWall("E", SEGMENT_SIZE / 2, -SEGMENT_SIZE / 2)).toBe(true);
  });

  it("opens and routes through two four-way crossings inside corridor runs", () => {
    const s = SEGMENT_SIZE;
    const rooms = Array.from({ length: 6 }, (_, index) => room(index));
    const links: LayoutLink[] = [
      { id: "across", source: rooms[0]!, target: rooms[1]!, ownerRoomId: 0, direction: "E",
        width: CORRIDOR_WIDTH, points: [{ x: -6 * s, y: 0 }, { x: 6 * s, y: 0 }] },
      { id: "left", source: rooms[2]!, target: rooms[3]!, ownerRoomId: 2, direction: "S",
        width: CORRIDOR_WIDTH, points: [{ x: -2 * s, y: -4 * s }, { x: -2 * s, y: 4 * s }] },
      { id: "right", source: rooms[4]!, target: rooms[5]!, ownerRoomId: 4, direction: "S",
        width: CORRIDOR_WIDTH, points: [{ x: 2 * s, y: -4 * s }, { x: 2 * s, y: 4 * s }] },
    ];
    const layout = { nodes: rooms, links, hiddenCount: 0 };
    const plan = buildCorridorRenderPlan(layout, s);

    expect(corridorJunctions(links).map(junction => junction.point)).toEqual([
      { x: -2 * s, y: 0 }, { x: 2 * s, y: 0 },
    ]);
    expect(junctionRoomsAtPoint(layout, corridorJunctions(links), { x: -2 * s, y: 0 }).map(room => room.id))
      .toEqual([0, 1, 2, 3]);
    expect(junctionRoomsAtPoint(layout, corridorJunctions(links), { x: 2 * s, y: 0 }).map(room => room.id))
      .toEqual([0, 1, 4, 5]);
    expect(junctionRoomsAtPoint(layout, corridorJunctions(links), { x: 0, y: 0 })).toEqual([]);
    expect(plan.segments).toHaveLength(7);
    expect(plan.corners.filter(corner => corner.kind !== "wall")).toHaveLength(8);
    expect(plan.junctionFloors).toHaveLength(10);
    expect(new Set(plan.junctionFloors.map(tile => `${tile.x}:${tile.y}`)).size).toBe(10);
    for (const x of [-2 * s, 2 * s]) {
      expect(plan.junctionFloors).toContainEqual(expect.objectContaining({ x: x - s, y: -s }));
    }
    for (const x of [-2 * s, 2 * s]) {
      expect(plan.walls.some(wall => Math.abs(wall.x - x) < s && Math.abs(wall.y) < s)).toBe(false);
    }
    const visited = new Set(rooms.map(candidate => candidate.id));
    expect(connectedRoomAdjacency(layout, visited).get(0)).toContain(3);
    expect(connectedRoomAdjacency(layout, visited).get(0)).toContain(5);
    expect(revealedRoomPath(layout, visited, 0, 3)).toEqual([0, 3]);
    const walkable = (point: Point): boolean => links.some(link => pointInCorridor(point.x, point.y, link));
    const path = aStarPath({ x: -4 * s, y: 0 }, { x: -2 * s, y: 2 * s }, walkable, s / 5, 5000);
    expect(path).not.toBeNull();
    expect(path!.some(point => Math.abs(point.x + 2 * s) <= s && Math.abs(point.y) <= s)).toBe(true);
  });

  it("deduplicates collinear overlap and concurrent junctions at the same point", () => {
    const s = SEGMENT_SIZE;
    const rooms = Array.from({ length: 6 }, (_, index) => room(index));
    const links: LayoutLink[] = [
      { id: "long", source: rooms[0]!, target: rooms[1]!, ownerRoomId: 0, direction: "E",
        width: CORRIDOR_WIDTH, points: [{ x: -6 * s, y: 0 }, { x: 6 * s, y: 0 }] },
      { id: "shared", source: rooms[2]!, target: rooms[3]!, ownerRoomId: 2, direction: "E",
        width: CORRIDOR_WIDTH, points: [{ x: -4 * s, y: 0 }, { x: 4 * s, y: 0 }] },
      { id: "cross", source: rooms[4]!, target: rooms[5]!, ownerRoomId: 4, direction: "S",
        width: CORRIDOR_WIDTH, points: [{ x: 0, y: -4 * s }, { x: 0, y: 4 * s }] },
    ];
    const layout = { nodes: rooms, links, hiddenCount: 0 };
    const plan = buildCorridorRenderPlan(layout, s);
    expect(corridorJunctions(links)).toHaveLength(3);
    expect(junctionRoomsAtPoint(layout, corridorJunctions(links), { x: 0, y: 0 })).toHaveLength(6);
    expect(plan.segments).toHaveLength(6);
    expect(plan.corners.filter(corner => corner.kind !== "wall")).toHaveLength(4);
    expect(plan.junctionFloors).toHaveLength(5);
    expect(revealedRoomPath(layout, new Set([0, 2, 4]), 0, 4)).toEqual([0, 4]);
    expect(revealedRoomPath(layout, new Set([0, 4]), 0, 4)).toEqual([0, 4]);
    expect(revealedRoomPath(layout, new Set([0, 1]), 0, 4)).toBeNull();
  });

  it("fills the top-left notch at each four-way fork along a generated corridor", () => {
    const source = { ...room(0), lootSeed: 12 };
    const nodes = [source, ...Array.from({ length: 8 }, (_, index) => room(index + 1, 0))];
    const layout = layoutOrthogonal({
      nodes, links: [], originalCount: nodes.length, coalescedCount: 0, truncated: false,
    });
    const branches = layout.links.filter(link => link.forkId);
    expect(new Set(branches.map(link => link.forkId)).size).toBe(1);
    const plan = buildCorridorRenderPlan(layout, SEGMENT_SIZE);
    const forks = [...new Map(branches.map(link => {
      const point = link.points[link.forkPointIndex!]!;
      return [`${point.x}:${point.y}`, point] as const;
    })).values()];
    expect(forks).toHaveLength(4);
    for (const point of forks.slice(0, -1)) {
      expect(plan.junctionFloors).toContainEqual(expect.objectContaining({
        x: point.x - SEGMENT_SIZE,
        y: point.y - SEGMENT_SIZE,
        seed: source.lootSeed,
      }));
    }
  });

  it("reserves a shared doorway without drawing corridor floors, walls or signs", () => {
    const nodes = [{ ...room(0), lootSeed: 10 }, { ...room(1, 0), lootSeed: 12 }];
    const layout = layoutOrthogonal({ nodes, links: [], originalCount: 2, coalescedCount: 0, truncated: false });
    const link = layout.links[0]!;
    expect(link.direct).toBe(true);
    const plan = buildCorridorRenderPlan(layout, SEGMENT_SIZE);
    expect(plan).toEqual({ segments: [], walls: [], junctionFloors: [], floorDetails: [], corners: [], markings: [] });
    expect(corridorJunctions(layout.links)).toEqual([]);
    const door = link.points[0]!;
    const sourceWalls = buildRoomWalls(link.source, [{ position: door, side: link.direction }], SEGMENT_SIZE);
    const targetWalls = buildRoomWalls(link.target, [{ position: door, side: link.targetDirection! }], SEGMENT_SIZE);
    expect(sourceWalls.filter(wall => wall.side === link.direction && wall.kind === "wall" &&
      Math.abs(wall.x - door.x) < SEGMENT_SIZE && Math.abs(wall.y - door.y) < SEGMENT_SIZE)).toEqual([]);
    expect(targetWalls.filter(wall => wall.side === link.targetDirection && wall.kind === "wall" &&
      Math.abs(wall.x - door.x) < SEGMENT_SIZE && Math.abs(wall.y - door.y) < SEGMENT_SIZE)).toEqual([]);
  });

  it("keeps distinct corridors separate in a dense generated layout", () => {
    let seed = 1;
    const nodes = [room(0)];
    for (let index = 1; index < 80; index += 1) {
      seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
      nodes.push({ ...room(index, seed % index), lootSeed: (index * 65_537 + 3_917) >>> 0 });
    }
    nodes[0]!.lootSeed = 3_917;
    const layout = layoutOrthogonal({
      nodes, links: [], originalCount: nodes.length, coalescedCount: 0, truncated: false,
    });
    expect(layout.links.length).toBeGreaterThan(20);
    expect(layout.links.some(link => link.forkId !== undefined)).toBe(true);
    expect(corridorJunctions(layout.links)).toEqual([]);
    const bounds = (start: Point, end: Point, halfWidth: number) => ({
      left: Math.min(start.x, end.x) - halfWidth,
      right: Math.max(start.x, end.x) + halfWidth,
      top: Math.min(start.y, end.y) - halfWidth,
      bottom: Math.max(start.y, end.y) + halfWidth,
    });
    for (const [index, link] of layout.links.entries()) {
      for (const other of layout.links.slice(index + 1)) {
        if (link.forkId && link.forkId === other.forkId) continue;
        for (let a = 1; a < link.points.length; a += 1) {
          for (let b = 1; b < other.points.length; b += 1) {
            const left = bounds(link.points[a - 1]!, link.points[a]!, link.width / 2);
            const right = bounds(other.points[b - 1]!, other.points[b]!, other.width / 2);
            expect(left.right <= right.left || left.left >= right.right ||
              left.bottom <= right.top || left.top >= right.bottom, `${link.id} intersects ${other.id}`).toBe(true);
          }
        }
      }
    }
  });

  it("keeps the shared wall between adjacent parallel corridors that do not connect", () => {
    const south = { x: 0, y: 0 };
    const links: LayoutLink[] = [
      {
        id: "run-a",
        source: room(0),
        target: room(1, 0),
        direction: "E",
        ownerRoomId: 0,
        width: CORRIDOR_WIDTH,
        points: [south, { x: SEGMENT_SIZE * 4, y: 0 }],
      },
      {
        id: "run-b",
        source: room(2),
        target: room(3, 2),
        direction: "E",
        ownerRoomId: 2,
        width: CORRIDOR_WIDTH,
        points: [{ x: 0, y: SEGMENT_SIZE * 2 }, { x: SEGMENT_SIZE * 4, y: SEGMENT_SIZE * 2 }],
      },
    ];
    const plan = buildCorridorRenderPlan({ nodes: [room(0), room(2)], links, hiddenCount: 0 }, SEGMENT_SIZE);
    expect(corridorJunctions(links)).toEqual([]);
    const hasWall = (side: Direction, x: number, y: number): boolean => plan.walls.some(wall =>
      wall.side === side && wall.x === x && wall.y === y
    );

    // The bands touch along y = one segment; both facing walls must survive.
    for (const column of [1, 2, 3]) {
      const x = (column + 0.5) * SEGMENT_SIZE;
      expect(hasWall("S", x, SEGMENT_SIZE - SEGMENT_SIZE / 2)).toBe(true);
      expect(hasWall("N", x, SEGMENT_SIZE + SEGMENT_SIZE / 2)).toBe(true);
    }
  });

  it("keeps the corridor mouth open where a perpendicular corridor connects mid-run", () => {
    const links: LayoutLink[] = [
      {
        id: "run-a",
        source: room(0),
        target: room(1, 0),
        direction: "E",
        ownerRoomId: 0,
        width: CORRIDOR_WIDTH,
        points: [{ x: 0, y: 0 }, { x: SEGMENT_SIZE * 6, y: 0 }],
      },
      {
        id: "branch",
        source: room(2),
        target: room(3, 2),
        direction: "S",
        ownerRoomId: 2,
        width: CORRIDOR_WIDTH,
        points: [{ x: SEGMENT_SIZE * 2, y: 0 }, { x: SEGMENT_SIZE * 2, y: SEGMENT_SIZE * 4 }],
      },
    ];
    const plan = buildCorridorRenderPlan({ nodes: [room(0), room(2)], links, hiddenCount: 0 }, SEGMENT_SIZE);
    const hasWall = (side: Direction, x: number, y: number): boolean => plan.walls.some(wall =>
      wall.side === side && wall.x === x && wall.y === y
    );

    // The trunk's south wall is open across the branch's mouth...
    expect(hasWall("S", SEGMENT_SIZE * 2 - SEGMENT_SIZE / 2, SEGMENT_SIZE / 2)).toBe(false);
    expect(hasWall("S", SEGMENT_SIZE * 2 + SEGMENT_SIZE / 2, SEGMENT_SIZE / 2)).toBe(false);
    // ...stays closed past it, and the north wall is intact all along.
    expect(hasWall("S", SEGMENT_SIZE * 4 + SEGMENT_SIZE / 2, SEGMENT_SIZE / 2)).toBe(true);
    expect(hasWall("S", SEGMENT_SIZE * 5 + SEGMENT_SIZE / 2, SEGMENT_SIZE / 2)).toBe(true);
    expect(hasWall("N", SEGMENT_SIZE * 2 - SEGMENT_SIZE / 2, -SEGMENT_SIZE / 2)).toBe(true);
    expect(hasWall("N", SEGMENT_SIZE * 2 + SEGMENT_SIZE / 2, -SEGMENT_SIZE / 2)).toBe(true);
  });

  it("deduplicates four fork trunks and gives their entrances and branches distinct signs", () => {
    const nodes = [
      { ...room(0), lootSeed: 10 },
      ...Array.from({ length: 8 }, (_, index) => room(index + 1, 0)),
    ];
    const layout = layoutOrthogonal({
      nodes,
      links: [],
      originalCount: nodes.length,
      coalescedCount: 0,
      truncated: false,
    });
    const branches = layout.links.filter(link => link.forkId);
    const plan = buildCorridorRenderPlan(layout, SEGMENT_SIZE);
    const segmentKeys = plan.segments.map(segment => [
      Math.min(segment.start.x, segment.end.x),
      Math.min(segment.start.y, segment.end.y),
      Math.max(segment.start.x, segment.end.x),
      Math.max(segment.start.y, segment.end.y),
    ].join(":"));
    const entrySigns = plan.markings.filter(marking => marking.label === "");
    const forwardBranchSigns = plan.markings.filter(marking =>
      layout.links.some(link => marking.label === link.target.floorLabel)
    );
    const returnBranchSigns = plan.markings.filter(marking => marking.label === nodes[0]!.floorLabel);
    const nearestForkDistance = Math.min(...branches.map(link => {
      const start = link.points[0]!;
      const fork = link.points[link.forkPointIndex!]!;
      return Math.hypot(fork.x - start.x, fork.y - start.y);
    }));

    expect(new Set(segmentKeys).size).toBe(segmentKeys.length);
    expect(plan.segments).toHaveLength(branches.length + 4);
    expect(entrySigns).toHaveLength(4);
    expect(entrySigns.every(sign => sign.lateralOffset === 0)).toBe(true);
    expect(entrySigns.every(sign => Math.hypot(
      sign.end.x - sign.start.x, sign.end.y - sign.start.y,
    ) === nearestForkDistance)).toBe(true);
    expect(Math.hypot(
      entrySigns[0]!.position.x - entrySigns[0]!.start.x,
      entrySigns[0]!.position.y - entrySigns[0]!.start.y,
    )).toBe(SEGMENT_SIZE / 2);
    expect(forwardBranchSigns).toHaveLength(branches.length);
    for (const marking of forwardBranchSigns) {
      expect(marking.lateralOffset).toBeCloseTo(-SEGMENT_SIZE * 5 / 6);
    }
    expect(forwardBranchSigns.every(marking => Math.hypot(
      marking.position.x - marking.start.x,
      marking.position.y - marking.start.y,
    ) === SEGMENT_SIZE * 1.5)).toBe(true);
    expect(new Set(forwardBranchSigns.map(marking => marking.label))).toEqual(
      new Set(branches.map(link => link.target.floorLabel)),
    );
    expect(returnBranchSigns).toHaveLength(branches.length);
    for (const marking of returnBranchSigns) {
      expect(marking.lateralOffset).toBeCloseTo(SEGMENT_SIZE / 3);
    }
    expect(returnBranchSigns.every(marking => Math.hypot(
      marking.position.x - marking.start.x,
      marking.position.y - marking.start.y,
    ) === SEGMENT_SIZE / 2)).toBe(true);
  });

  it("renders four independent fork entrances and reserves both doors on a shared side", () => {
    const nodes = [room(0), room(1, 0), ...Array.from({ length: 32 }, (_, index) => room(index + 2, 1))];
    const layout = layoutOrthogonal({
      nodes, links: [], originalCount: nodes.length, coalescedCount: 0, truncated: false,
    });
    const children = layout.links.filter(link => link.source.id === 1);
    const groups = new Map<string, LayoutLink[]>();
    for (const link of children) {
      const group = groups.get(link.forkId!) ?? [];
      group.push(link);
      groups.set(link.forkId!, group);
    }
    const plan = buildCorridorRenderPlan(layout, SEGMENT_SIZE);
    const segmentKeys = plan.segments.map(segment => [
      Math.min(segment.start.x, segment.end.x), Math.min(segment.start.y, segment.end.y),
      Math.max(segment.start.x, segment.end.x), Math.max(segment.start.y, segment.end.y),
    ].join(":"));

    expect(groups.size).toBe(4);
    expect(new Set(segmentKeys).size).toBe(plan.segments.length);
    expect(plan.markings.filter(marking => marking.label === "")).toHaveLength(4);
    expect(plan.markings.filter(marking => children.some(link => marking.label === link.target.floorLabel))).toHaveLength(32);

    const shared = [...groups.values()].map(links => links[0]!)
      .filter(link => [...groups.values()].filter(group => group[0]!.direction === link.direction).length === 2);
    expect(shared).toHaveLength(2);
    const hub = layout.nodes.find(candidate => candidate.id === 1)!;
    const walls = buildRoomWalls(hub, layout.links.flatMap(link => [
      ...(link.source.id === hub.id ? [{ side: link.direction, position: link.points[0]! }] : []),
      ...(link.target.id === hub.id ? [{ side: link.targetDirection!, position: link.points.at(-1)! }] : []),
    ]), SEGMENT_SIZE);
    for (const link of shared) {
      const start = link.points[0]!;
      const sideWalls = walls.filter(wall => wall.side === link.direction && wall.kind === "wall");
      expect(sideWalls.length).toBeGreaterThan(0);
      expect(sideWalls.every(wall =>
        link.direction === "N" || link.direction === "S"
          ? Math.abs(wall.x - start.x) >= SEGMENT_SIZE
          : Math.abs(wall.y - start.y) >= SEGMENT_SIZE
      )).toBe(true);
    }
  });

  it("places signs just inside both entrances of a straight corridor", () => {
    const source = room(0);
    const target = room(1, 0);
    const end = { x: SEGMENT_SIZE * 6, y: 0 };
    const link: LayoutLink = {
      id: "long-run",
      source,
      target,
      direction: "E",
      ownerRoomId: source.id,
      width: CORRIDOR_WIDTH,
      points: [{ x: 0, y: 0 }, end],
    };

    const markings = buildCorridorRenderPlan(
      { nodes: [source, target], links: [link], hiddenCount: 0 },
      SEGMENT_SIZE,
    ).markings;

    expect(markings).toMatchObject([
      {
        start: { x: 0, y: 0 },
        end,
        position: { x: SEGMENT_SIZE / 2, y: 0 },
        label: target.floorLabel,
      },
      {
        start: end,
        end: { x: 0, y: 0 },
        position: { x: end.x - SEGMENT_SIZE / 2, y: 0 },
        label: source.floorLabel,
      },
    ]);
    expect(markings[0]!.lateralOffset).toBeCloseTo(-SEGMENT_SIZE * 5 / 6);
    expect(markings[1]!.lateralOffset).toBeCloseTo(SEGMENT_SIZE / 3);
  });
});

describe("wall module styles", () => {
  const style = (side: Direction, kind: "wall" | CorridorCornerKind) =>
    wallModuleStyle({ x: 0, y: 0, side, kind }, SEGMENT_SIZE);

  it("shifts northern horizontal walls one segment up", () => {
    expect(style("N", "wall")).toMatchObject({ offsetX: 0, offsetY: -SEGMENT_SIZE, width: SEGMENT_SIZE, height: SEGMENT_SIZE });
    expect(style("S", "wall")).toMatchObject({ offsetX: 0, offsetY: 0, width: SEGMENT_SIZE, height: SEGMENT_SIZE });
  });

  it("shifts western vertical walls one segment left and bottom-anchors the overlap", () => {
    expect(style("E", "wall")).toMatchObject({ offsetX: 0, offsetY: -SEGMENT_SIZE / 2, width: SEGMENT_SIZE, height: SEGMENT_SIZE * 2 });
    expect(style("W", "wall")).toMatchObject({ offsetX: -SEGMENT_SIZE, offsetY: -SEGMENT_SIZE / 2, width: SEGMENT_SIZE, height: SEGMENT_SIZE * 2 });
  });

  it("anchors left corners like vertical walls and top corners like northern walls", () => {
    expect(style("W", "top-left")).toMatchObject({ offsetX: -SEGMENT_SIZE, offsetY: -SEGMENT_SIZE, height: SEGMENT_SIZE });
    expect(style("E", "top-right")).toMatchObject({ offsetX: 0, offsetY: -SEGMENT_SIZE, height: SEGMENT_SIZE });
    expect(style("W", "bottom-left")).toMatchObject({ offsetX: -SEGMENT_SIZE, offsetY: -SEGMENT_SIZE / 2, height: SEGMENT_SIZE * 2 });
    expect(style("E", "bottom-right")).toMatchObject({ offsetX: 0, offsetY: -SEGMENT_SIZE / 2, height: SEGMENT_SIZE * 2 });
  });

  it.each(["N", "S"] as const)("joins horizontal %s halves at the opening without changing the doorway bounds", side => {
    const halves = doorModuleStyles(side, SEGMENT_SIZE);
    expect(halves.map(half => half.asset)).toEqual([ASSETS.doorHorizontalLeft, ASSETS.doorHorizontalRight]);
    const [left, right] = halves;
    expect(left!.offsetX - left!.width / 2).toBe(-SEGMENT_SIZE);
    expect(left!.offsetX + left!.width / 2).toBe(0);
    expect(right!.offsetX - right!.width / 2).toBe(0);
    expect(right!.offsetX + right!.width / 2).toBe(SEGMENT_SIZE);
    for (const half of halves) {
      expect(half.offsetY - half.height / 2).toBe(-SEGMENT_SIZE);
      expect(half.offsetY + half.height / 2).toBe(0);
      expect(half.orderingOffsetY).toBe(side === "N" ? 0 : 1);
    }
  });

  it.each(["E", "W"] as const)("joins vertical %s halves with their original proportions and doorway bounds", side => {
    const halves = doorModuleStyles(side, SEGMENT_SIZE);
    expect(halves.map(half => half.asset)).toEqual([ASSETS.doorVerticalTop, ASSETS.doorVerticalDown]);
    const [top, down] = halves;
    expect(top!.height).toBe(down!.height);
    expect(top!.offsetY - top!.height / 2).toBe(-2 * SEGMENT_SIZE);
    expect(top!.offsetY + top!.height / 2).toBe(0);
    expect(down!.offsetY - down!.height / 2).toBe(-SEGMENT_SIZE);
    expect(down!.offsetY + down!.height / 2).toBe(SEGMENT_SIZE);
    for (const half of halves) {
      expect(half.offsetX - half.width / 2).toBe(-SEGMENT_SIZE);
      expect(half.offsetX + half.width / 2).toBe(0);
    }
  });

  it.each(["E", "W"] as const)("sorts actors and scenery in a vertical %s opening between the two jambs", side => {
    const doorY = 500;
    const [top, down] = doorModuleStyles(side, SEGMENT_SIZE);
    const topDepth = doorY + top!.orderingOffsetY;
    const downDepth = doorY + down!.orderingOffsetY;
    for (const objectY of [doorY + WORLD_GEOMETRY.verticalDoorPassableOffsetY, doorY]) {
      expect(topDepth).toBeLessThan(objectY);
      expect(downDepth).toBeGreaterThan(objectY);
    }
    expect(topDepth).toBeGreaterThan(doorY - SEGMENT_SIZE);
    expect(downDepth).toBeLessThan(doorY + SEGMENT_SIZE);
    expect(downDepth).toBe(doorY + SEGMENT_SIZE / 2 + 1);
  });
});

describe("room wall layout", () => {
  const door = (side: DoorModulePlan["side"], boundary: Point): DoorModulePlan => ({ position: boundary, side });

  it("reserves two cells for horizontal doors and the opening of vertical doors", () => {
    // 4x4-segment room centered on the origin; boundaries at +-2 segments.
    const baseRoom = { ...room(0), x: 0, y: 0 };
    const modules = buildRoomWalls(baseRoom, [
      door("N", { x: 0, y: -SEGMENT_SIZE * 2 }),
      door("E", { x: SEGMENT_SIZE * 2, y: 0 }),
    ], SEGMENT_SIZE);
    const edgeWall = (side: Direction, x: number, y: number): boolean => modules.some(module =>
      module.kind === "wall" && module.side === side && module.x === x && module.y === y,
    );

    // North row: columns 1 and 2 flank the boundary at x=0 and are both
    // reserved; only the top-left corner's own segment remains.
    expect(edgeWall("N", -SEGMENT_SIZE / 2, -SEGMENT_SIZE * 1.5)).toBe(false);
    expect(edgeWall("N", SEGMENT_SIZE / 2, -SEGMENT_SIZE * 1.5)).toBe(false);
    expect(modules.filter(module => module.side === "N" && module.kind === "wall")).toHaveLength(1);

    // The south row stays fully walled.
    expect(edgeWall("S", -SEGMENT_SIZE / 2, SEGMENT_SIZE * 1.5)).toBe(true);
    expect(edgeWall("S", SEGMENT_SIZE / 2, SEGMENT_SIZE * 1.5)).toBe(true);

    // East column: the door cell and the one above (rows 1..2) are reserved;
    // the top-right corner's extra vertical segment stays at the corner row.
    expect(edgeWall("E", SEGMENT_SIZE * 1.5, -SEGMENT_SIZE * 1.5)).toBe(true);
    expect(edgeWall("E", SEGMENT_SIZE * 1.5, -SEGMENT_SIZE / 2)).toBe(false);
    expect(edgeWall("E", SEGMENT_SIZE * 1.5, SEGMENT_SIZE / 2)).toBe(false);
    expect(modules.filter(module => module.side === "E" && module.kind === "wall")).toHaveLength(1);

    // Corners are always placed regardless of reservations.
    expect(modules.filter(module => module.kind !== "wall")).toHaveLength(4);
  });

  it.each(["E", "W"] as const)("keeps the overlapping wall above centered and offset %s doors", side => {
    const baseRoom = { ...room(0), height: SEGMENT_SIZE * 8 };
    const x = side === "E" ? baseRoom.width / 2 : -baseRoom.width / 2;
    const wallX = side === "E" ? x - SEGMENT_SIZE / 2 : x + SEGMENT_SIZE / 2;
    const top = -baseRoom.height / 2;

    for (const doorY of [-2, 0, 2].map(offset => offset * SEGMENT_SIZE)) {
      const modules = buildRoomWalls(baseRoom, [door(side, { x, y: doorY })], SEGMENT_SIZE);
      const boundaryIndex = Math.round((doorY - top) / SEGMENT_SIZE);
      const hasWallAtRow = (row: number): boolean => modules.some(module =>
        module.side === side && module.kind === "wall" &&
        module.x === wallX && module.y === top + (row + 0.5) * SEGMENT_SIZE,
      );

      expect(hasWallAtRow(boundaryIndex - 2)).toBe(true);
      expect(hasWallAtRow(boundaryIndex - 1)).toBe(false);
      expect(hasWallAtRow(boundaryIndex)).toBe(false);
    }
  });

  it("places plain wall modules on every unreserved perimeter cell", () => {
    const baseRoom = { ...room(0), x: 0, y: 0 };
    const modules = buildRoomWalls(baseRoom, [], SEGMENT_SIZE);
    // 2 cells per edge plus the extra segments the top-left, top-right and
    // bottom-left corner cells need next to their corner sprites.
    expect(modules.filter(module => module.kind === "wall")).toHaveLength(12);
    expect(modules.filter(module => module.kind === "wall" && module.side === "N")).toEqual([
      { x: -SEGMENT_SIZE * 1.5, y: -SEGMENT_SIZE * 1.5, side: "N", kind: "wall" },
      { x: -SEGMENT_SIZE / 2, y: -SEGMENT_SIZE * 1.5, side: "N", kind: "wall" },
      { x: SEGMENT_SIZE / 2, y: -SEGMENT_SIZE * 1.5, side: "N", kind: "wall" },
    ]);
  });
});

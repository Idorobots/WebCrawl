import { describe, expect, it } from "vitest";
import { corridorDoorDistance } from "../../src/client/domain/corridor-encounters";
import { pointInCorridor } from "../../src/client/domain/geometry";
import { chooseReachablePath } from "../../src/client/domain/pathfinding";
import { wallOverlapsEllipse, WallRectIndex } from "../../src/client/domain/wall-collision";
import { WORLD_GEOMETRY } from "../../src/client/domain/world-specs";
import type { GraphNode, LayoutLink, Point } from "../../src/client/types";

const source = { id: 1, x: 0, y: -60, width: 120, height: 120 } as GraphNode;
const target = { id: 2, x: 500, y: -60, width: 120, height: 120 } as GraphNode;
const link = {
  id: "bend", source, target, direction: "S", ownerRoomId: 1, width: 240,
  points: [{ x: 0, y: 0 }, { x: 0, y: 600 }, { x: 500, y: 600 }, { x: 500, y: 0 }],
} satisfies LayoutLink;

describe("security door pursuit around corridor bends", () => {
  it("finds the first closed leaf on the route even when no straight line or bounding box touches it", () => {
    const actor = { x: 0, y: 80 };
    const player = { x: 500, y: 80 };
    const first = corridorDoorDistance(link, { x: 0, y: 300 }, actor, player, 1, 2);
    const second = corridorDoorDistance(link, { x: 500, y: 400 }, actor, player, 1, 2);
    expect(first).toBe(220);
    expect(second).toBe(1220);
    expect(first).toBeLessThan(second!);
  });

  it("routes a script-room monster toward its linked door when the player has moved on", () => {
    const actor = { x: 0, y: -60 };
    const player = { x: 900, y: -200 };
    expect(corridorDoorDistance(link, { x: 500, y: 400 }, actor, player, 1, 3, 2)).toBe(1300);
    expect(corridorDoorDistance(link, { x: 500, y: 400 }, actor, player, 1, 3, 4)).toBeNull();
  });

  it("ignores a door behind the monster, or on a corridor it is not pursuing", () => {
    const actor = { x: 500, y: 200 };
    expect(corridorDoorDistance(link, { x: 0, y: 300 }, actor, target, 1, 2)).toBeNull();
    expect(corridorDoorDistance(link, { x: 500, y: 400 }, { x: -400, y: 100 }, target, 1, 2)).toBeNull();
    expect(corridorDoorDistance(link, { x: 500, y: 400 }, source, source, 1, 1)).toBeNull();
  });

  it("finds a walkable near-face route around the corner without searching through the closed leaf", () => {
    const actor = { x: 0, y: 80 };
    const nearFace = { x: 500, y: 340 };
    const leaf = new WallRectIndex([{ x: 440, y: 288, width: 120, height: 25 }]);
    const walkable = (point: Point) => pointInCorridor(point.x, point.y, link) &&
      !wallOverlapsEllipse(point, { x: 20, y: 20 }, leaf);
    const bounds = (via: readonly Point[]) => ({
      minX: Math.min(actor.x, nearFace.x, ...via.map(point => point.x)) - WORLD_GEOMETRY.pathBoundsPadding,
      maxX: Math.max(actor.x, nearFace.x, ...via.map(point => point.x)) + WORLD_GEOMETRY.pathBoundsPadding,
      minY: Math.min(actor.y, nearFace.y, ...via.map(point => point.y)) - WORLD_GEOMETRY.pathBoundsPadding,
      maxY: Math.max(actor.y, nearFace.y, ...via.map(point => point.y)) + WORLD_GEOMETRY.pathBoundsPadding,
    });
    expect(chooseReachablePath(actor, [nearFace], walkable, 13, 1800, () => bounds([]))?.path.at(-1))
      .not.toEqual(nearFace);
    const route = chooseReachablePath(actor, [nearFace], walkable, 13, 1800, () => bounds(link.points));
    expect(route?.partial).toBeUndefined();
    expect(route?.path.at(-1)).toEqual(nearFace);
    expect(route?.path.some(point => point.y >= 480)).toBe(true);
  });
});

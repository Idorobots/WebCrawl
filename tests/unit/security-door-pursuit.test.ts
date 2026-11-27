import { describe, expect, it } from "vitest";
import { corridorDoorDistance } from "../../src/client/domain/corridor-encounters";
import { pointInCorridor } from "../../src/client/domain/geometry";
import { actorAimDirection, actorCollisionCenter, actorProjectileOrigin } from "../../src/client/domain/combat";
import { worldPoint } from "../../src/client/domain/object-geometry";
import { chooseReachablePath } from "../../src/client/domain/pathfinding";
import { securityDoorAimPoint, securityDoorLeafFootprint, wallBlocksSegment, wallHitboxes, wallHitBySegment,
  wallOverlapsEllipse, wallSafeProjectileOrigin, WallRectIndex } from "../../src/client/domain/wall-collision";
import { DEFAULT_BULLET_SPEC, REGULAR_MONSTER_DEFINITIONS, WORLD_GEOMETRY } from "../../src/client/domain/world-specs";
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

describe("point-blank security door shots", () => {
  for (const kind of ["shooter-light", "shooter-heavy"] as const) {
    for (const side of ["E", "S"] as const) {
      it.each([-1, 1])(`${kind} hits a ${side} door from side %s without spawning through it`, nearSide => {
        const definition = REGULAR_MONSTER_DEFINITIONS[kind];
        const leaf = { ...securityDoorLeafFootprint({ side, position: { x: 0, y: 0 } }), securityDoorId: "door" };
        const axis = side === "E" ? "x" : "y";
        const lateral = side === "E" ? "y" : "x";
        const thickness = side === "E" ? leaf.width : leaf.height;
        const span = side === "E" ? leaf.height : leaf.width;
        const footprint = worldPoint(definition, "footprintRadii");
        const anchor = { x: 0, y: 0,
          [axis]: leaf[axis] + (nearSide > 0 ? thickness : 0) + nearSide * (footprint[axis] + 1),
          [lateral]: leaf[lateral] + span / 2 };
        const offset = worldPoint(definition, "hitboxOffset");
        const center = actorCollisionCenter(anchor, offset);
        const aim = securityDoorAimPoint(leaf, center, side);
        const walls = new WallRectIndex(wallHitboxes([leaf]));
        const direction = actorAimDirection(anchor, offset, aim);
        const radius = DEFAULT_BULLET_SPEC.radius;
        const hitbox = worldPoint(definition, "hitboxRadii");
        const muzzleDistance = Math.max(hitbox.x + radius + 5, hitbox.y + radius + 5, definition.size * 0.42);
        const muzzle = actorProjectileOrigin(anchor, direction, offset, muzzleDistance);
        expect(wallHitBySegment(center, aim, { x: 1, y: 1 }, walls)?.securityDoorId).toBe("door");
        const origin = wallSafeProjectileOrigin(center, muzzle, radius, walls);
        const next = { x: origin.x + direction.x * 8, y: origin.y + direction.y * 8 };
        expect(wallHitBySegment(origin, next, { x: radius, y: radius }, walls)?.securityDoorId).toBe("door");
        if (!wallOverlapsEllipse(center, { x: radius, y: radius }, walls)) {
          expect(wallBlocksSegment(center, origin, { x: radius, y: radius }, walls)).toBe(false);
        } else {
          expect(origin).toEqual(center);
        }
      });
    }
  }

  it("keeps a nonzero firing direction even at the center of a door's projectile hitbox", () => {
    const leaf = securityDoorLeafFootprint({ side: "S", position: { x: 0, y: 0 } });
    const shotLeaf = wallHitboxes([leaf])[0]!;
    const center = { x: shotLeaf.x + shotLeaf.width / 2, y: shotLeaf.y + shotLeaf.height / 2 };
    const aim = securityDoorAimPoint(leaf, center, "S");
    expect(aim).not.toEqual(center);
    expect(wallOverlapsEllipse(aim, { x: 1, y: 1 }, new WallRectIndex([shotLeaf]))).toBe(true);
  });

  it("preserves unobstructed spread offsets, but cannot skip a wall with a lateral/forward muzzle offset", () => {
    const from = { x: 0, y: 0 };
    const muzzle = actorProjectileOrigin(from, { x: 1, y: 0 }, { x: 0, y: 0 }, 100, 15);
    expect(wallSafeProjectileOrigin(from, muzzle, 4, new WallRectIndex([]))).toEqual(muzzle);
    const walls = new WallRectIndex([{ x: 30, y: -50, width: 10, height: 100 }]);
    const origin = wallSafeProjectileOrigin(from, muzzle, 4, walls);
    expect(origin.x).toBeCloseTo(26, 1);
    expect(wallBlocksSegment(from, origin, { x: 4, y: 4 }, walls)).toBe(false);
    expect(wallBlocksSegment(origin, { x: origin.x + 8, y: origin.y }, { x: 4, y: 4 }, walls)).toBe(true);
  });
});

import { ASSETS } from "../config";
import type { Decoration, DungeonLayout, LayoutLink, ObstacleState, Point } from "../types";
import { corridorJunctions } from "./corridor-junctions";
import { pointInCorridor, pointInRoomFloor } from "./geometry";
import { stableHash } from "./hash";
import { WORLD_GEOMETRY } from "./world-specs";

const segment = WORLD_GEOMETRY.segmentSize;
export const CORRIDOR_MONSTER_MIN_LENGTH = 6 * segment;
export const SECURITY_DOOR_MIN_LENGTH = 6 * segment;
export const SECURITY_DOOR_RADIUS = 4 * segment;
export const SECURITY_DOOR_MAX_HP = 18;
export const ROOM_SECURITY_DOOR_APPROACH_RADIUS = 2 * segment;
export const ROOM_SECURITY_DOOR_ARM_DELAY_MS = 2400;
export const CORRIDOR_ENCOUNTER_CLEARANCE = 1.25 * segment;
const EXTRA_SECURITY_DOOR_LENGTH = 8 * segment;
const SECURITY_DOOR_SPACING = 4 * segment;
const MAX_SECURITY_DOORS_PER_CORRIDOR = 3;

export interface SecurityDoor extends Decoration {
  kind: "security-door";
  linkId: string;
  position: Point;
  side: "E" | "S";
  /** An entrance replacing the regular door of this room, rather than a corridor checkpoint. */
  roomDoorRoomId?: number;
  roomDoorSourceId?: number;
  roomDoorOpened?: boolean;
  /** Runtime deadline after the first approach; restored doors are already armed. */
  armedAt?: number;
}

export function isSecurityDoor(item: Decoration): item is SecurityDoor {
  return item.kind === "security-door";
}

export function approachRoomSecurityDoor(door: SecurityDoor, player: Point, now: number,
  revealedRooms: ReadonlySet<number>): boolean {
  if (door.roomDoorRoomId === undefined || !revealedRooms.has(door.roomDoorRoomId) || door.roomDoorOpened || door.destroyed ||
      Math.hypot(player.x - door.x, player.y - door.y) > ROOM_SECURITY_DOOR_APPROACH_RADIUS) return false;
  door.roomDoorOpened = true;
  door.armedAt = now + ROOM_SECURITY_DOOR_ARM_DELAY_MS;
  return true;
}

/** Seeing a corridor or source room reveals the door, but does not unlock its destination. */
export function securityDoorCanOpen(door: SecurityDoor, revealedRooms: ReadonlySet<number>): boolean {
  return door.roomDoorRoomId === undefined ||
    (revealedRooms.has(door.roomDoorRoomId) && door.roomDoorOpened === true);
}

export function securityDoorCanSeal(door: SecurityDoor, now: number): boolean {
  return door.roomDoorRoomId === undefined || (door.roomDoorOpened === true && now >= (door.armedAt ?? 0));
}

/** Distance along a bent corridor to a door between the actor and its destination.
 * The straight actor-to-player segment need not intersect the door at a corner. */
export function corridorDoorDistance(
  link: LayoutLink, door: Point, actor: Point, player: Point,
  actorRoomId: number, playerRoomId: number | null, nextRoomId?: number,
): number | null {
  if (link.direct) return null;
  const runs = corridorRuns(link);
  const progress = (point: Point): number => {
    let traveled = 0;
    let nearest = Infinity;
    let result = 0;
    for (const { start, end, length } of runs) {
      const fraction = Math.max(0, Math.min(1, length
        ? ((point.x - start.x) * (end.x - start.x) + (point.y - start.y) * (end.y - start.y)) / length ** 2
        : 0));
      const x = start.x + fraction * (end.x - start.x);
      const y = start.y + fraction * (end.y - start.y);
      const distance = (point.x - x) ** 2 + (point.y - y) ** 2;
      if (distance < nearest) { nearest = distance; result = traveled + fraction * length; }
      traveled += length;
    }
    return result;
  };
  const length = runs.reduce((sum, run) => sum + run.length, 0);
  const actorInCorridor = pointInCorridor(actor.x, actor.y, link);
  const actorAtSource = actorRoomId === link.source.id && pointInRoomFloor(actor.x, actor.y, link.source);
  const actorAtTarget = actorRoomId === link.target.id && pointInRoomFloor(actor.x, actor.y, link.target);
  if (!actorInCorridor && !actorAtSource && !actorAtTarget) return null;
  const from = actorInCorridor ? progress(actor) : actorAtSource ? 0 : length;
  let to: number;
  if (pointInCorridor(player.x, player.y, link)) to = progress(player);
  else if (playerRoomId === link.source.id && pointInRoomFloor(player.x, player.y, link.source)) to = 0;
  else if (playerRoomId === link.target.id && pointInRoomFloor(player.x, player.y, link.target)) to = length;
  else if (actorRoomId === link.source.id && nextRoomId === link.target.id) to = length;
  else if (actorRoomId === link.target.id && nextRoomId === link.source.id) to = 0;
  else return null;
  const at = progress(door);
  return (from < at && at < to || to < at && at < from) ? Math.abs(at - from) : null;
}

export function corridorRuns(link: LayoutLink): { start: Point; end: Point; length: number }[] {
  if (link.direct) return [];
  return link.points.slice(1).map((end, index) => {
    const start = link.points[index]!;
    return { start, end, length: Math.hypot(end.x - start.x, end.y - start.y) };
  }).filter(run => run.length > 0);
}

function corridorLength(link: LayoutLink): number {
  return corridorRuns(link).reduce((sum, run) => sum + run.length, 0);
}

/** A shared fork trunk gets a single encounter, owned by its longest link. */
export function corridorEncounterLinks(layout: DungeonLayout): LayoutLink[] {
  const forks = new Map<string, LayoutLink>();
  for (const link of layout.links) {
    if (!link.forkId) continue;
    const owner = forks.get(link.forkId);
    if (!owner || corridorLength(link) > corridorLength(owner)) forks.set(link.forkId, link);
  }
  return layout.links.filter(link => !link.direct && (!link.forkId || forks.get(link.forkId) === link));
}

export function corridorKeepOutPoints(layout: DungeonLayout): Map<string, Point[]> {
  const forks = new Map<string, Point[]>();
  for (const link of layout.links) {
    if (!link.forkId || link.forkPointIndex === undefined) continue;
    const point = link.points[link.forkPointIndex];
    if (!point) continue;
    const points = forks.get(link.forkId) ?? [];
    points.push(point);
    forks.set(link.forkId, points);
  }
  const points = new Map(layout.links.map(link => [link.id, [...link.points, ...(forks.get(link.forkId ?? "") ?? [])]]));
  for (const junction of corridorJunctions(layout.links)) {
    for (const id of junction.linkIds) points.get(id)?.push(junction.point);
  }
  return points;
}

export function corridorEncounterPositionIsClear(point: Point, keepOut: readonly Point[]): boolean {
  return keepOut.every(other => Math.hypot(point.x - other.x, point.y - other.y) >= CORRIDOR_ENCOUNTER_CLEARANCE);
}

export function buildSecurityDoors(layout: DungeonLayout, saved: ReadonlyMap<string, ObstacleState>): SecurityDoor[] {
  const keepOut = corridorKeepOutPoints(layout);
  const corridorDoors = corridorEncounterLinks(layout).flatMap(link => {
    const length = corridorLength(link);
    if (length < SECURITY_DOOR_MIN_LENGTH) return [];
    const count = Math.min(MAX_SECURITY_DOORS_PER_CORRIDOR,
      1 + Math.floor((length - SECURITY_DOOR_MIN_LENGTH) / EXTRA_SECURITY_DOOR_LENGTH));
    const landmarks = keepOut.get(link.id) ?? [];
    const candidates = corridorRuns(link).sort((a, b) => b.length - a.length).flatMap(run => {
      const slots = Math.floor(run.length / segment);
      const offsets = Array.from({ length: Math.max(0, slots - 1) }, (_, index) => index + 1)
        .sort((a, b) => Math.abs(a - slots / 2) - Math.abs(b - slots / 2));
      return offsets.flatMap(offset => {
        const progress = offset * segment / run.length;
        const position = {
          x: run.start.x + (run.end.x - run.start.x) * progress,
          y: run.start.y + (run.end.y - run.start.y) * progress,
        };
        return corridorEncounterPositionIsClear(position, landmarks)
          ? [{ position, vertical: run.start.y === run.end.y }] : [];
      });
    });
    if (!candidates.length) return [];

    // Keep the original center-first doorway and save ID. Extra doors split
    // the largest available gaps without crowding entrances or junctions.
    const placements = [candidates[0]!];
    while (placements.length < count) {
      let best: (typeof candidates)[number] | undefined;
      let bestClearance = -Infinity;
      for (const candidate of candidates) {
        const { x, y } = candidate.position;
        const distance = (point: Point): number => Math.hypot(point.x - x, point.y - y);
        const doorClearance = Math.min(...placements.map(door => distance(door.position)));
        if (doorClearance < SECURITY_DOOR_SPACING) continue;
        const clearance = Math.min(doorClearance, ...landmarks.map(distance));
        if (clearance <= bestClearance) continue;
        best = candidate;
        bestClearance = clearance;
      }
      if (!best) break;
      placements.push(best);
    }

    return placements.map(({ position, vertical }, index): SecurityDoor => {
      const id = `${link.id}::security-door${index === 0 ? "" : `-${index + 1}`}`;
      const state = saved.get(id);
      const hp = state?.destroyed ? 0 : state?.hp ?? SECURITY_DOOR_MAX_HP;
      const thickness = WORLD_GEOMETRY.wallThickness / segment / 2;
      return {
        id, kind: "security-door", definitionId: "security-door", roomId: link.ownerRoomId,
        linkId: link.id, corridorId: link.id, position, ...position, side: vertical ? "E" : "S",
        hp, maxHp: SECURITY_DOOR_MAX_HP, destroyed: hp <= 0, destructible: true, dropKind: null,
        // The animated leaf supplies its own rectangular footprint and projectile collision.
        obstacle: false, size: segment, visualOffset: { x: 0, y: 0 },
        hitboxOffset: { x: vertical ? -thickness : 0, y: -0.25 - (vertical ? 0 : thickness) },
        hitboxRadii: vertical ? { x: thickness, y: 1 } : { x: 1, y: thickness },
        footprintRadii: vertical ? { x: thickness, y: 1 } : { x: 1, y: thickness },
        visual: { normal: { frames: [vertical ? ASSETS.doorVerticalTop : ASSETS.doorHorizontalLeft],
          frameDurationMs: 0, sizeScale: 1, origin: { x: 0.5, y: 0.5 } } },
      };
    });
  });
  const roomDoors = layout.links.flatMap((link): SecurityDoor[] => {
    const room = link.target;
    if (link.open || room.isRoot || room.isHidden || room.isBossArena || room.tag === "script" ||
        stableHash(`${room.lootSeed}|${link.id}|room-security-door`) % 4 !== 0) return [];
    const position = link.points[link.points.length - 1]!;
    const direction = link.targetDirection ?? ({ N: "S", E: "W", S: "N", W: "E" } as const)[link.direction];
    const vertical = direction === "E" || direction === "W";
    const id = `${link.id}::room-security-door`;
    const state = saved.get(id);
    const hp = state?.destroyed ? 0 : state?.hp ?? SECURITY_DOOR_MAX_HP;
    const thickness = WORLD_GEOMETRY.wallThickness / segment / 2;
    return [{
      id, kind: "security-door", definitionId: "security-door", roomId: room.id,
      roomDoorRoomId: room.id, roomDoorOpened: state?.roomDoorOpened ?? false,
      roomDoorSourceId: link.direct ? link.source.id : undefined,
      armedAt: state?.roomDoorOpened ? 0 : undefined,
      linkId: link.id, corridorId: link.id, position, ...position, side: vertical ? "E" : "S",
      hp, maxHp: SECURITY_DOOR_MAX_HP, destroyed: hp <= 0, destructible: true, dropKind: null,
      obstacle: false, size: segment, visualOffset: { x: 0, y: 0 },
      hitboxOffset: { x: vertical ? -thickness : 0, y: -0.25 - (vertical ? 0 : thickness) },
      hitboxRadii: vertical ? { x: thickness, y: 1 } : { x: 1, y: thickness },
      footprintRadii: vertical ? { x: thickness, y: 1 } : { x: 1, y: thickness },
      visual: { normal: { frames: [vertical ? ASSETS.doorVerticalTop : ASSETS.doorHorizontalLeft],
        frameDurationMs: 0, sizeScale: 1, origin: { x: 0.5, y: 0.5 } } },
    }];
  });
  return [...corridorDoors, ...roomDoors];
}

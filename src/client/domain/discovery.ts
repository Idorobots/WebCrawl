import type { DungeonLayout, GraphNode, LayoutLink, Point } from "../types";
import type { CorridorJunction } from "./corridor-junctions";
import { pointInCorridor, pointNearDirectDoor } from "./geometry";
import { WORLD_GEOMETRY } from "./world-specs";

/** Discovery is separate for a corridor and each of its endpoint rooms. */
export function discoveriesAtPoint(
  layout: DungeonLayout,
  junctions: readonly CorridorJunction[],
  point: Point,
  rooms: ReadonlySet<number>,
  corridors: ReadonlySet<string>,
): { rooms: GraphNode[]; corridors: string[] } {
  const newRooms = new Map<number, GraphNode>();
  const newCorridors = new Set<string>();
  const corridorKnown = (id: string): boolean => corridors.has(id) || newCorridors.has(id);
  for (const link of layout.links) {
    const sourceKnown = rooms.has(link.source.id);
    const targetKnown = rooms.has(link.target.id);
    if (link.direct) {
      if (sourceKnown !== targetKnown && pointNearDirectDoor(point, sourceKnown ? link.source : link.target, link)) {
        const room = sourceKnown ? link.target : link.source;
        newRooms.set(room.id, room);
      }
      continue;
    }
    if (link.forkId && link.forkPointIndex !== undefined && !corridorKnown(link.id) &&
        layout.links.some(other => other.forkId === link.forkId && corridorKnown(other.id))) {
      const fork = link.points[link.forkPointIndex];
      const next = link.points[link.forkPointIndex + 1];
      if (fork && next) {
        const length = Math.hypot(next.x - fork.x, next.y - fork.y);
        const progress = length ? ((point.x - fork.x) * (next.x - fork.x) +
          (point.y - fork.y) * (next.y - fork.y)) / length : 0;
        if (progress > link.width / 2 && pointInCorridor(point.x, point.y,
          { ...link, points: link.points.slice(link.forkPointIndex) })) newCorridors.add(link.id);
      }
    }
    for (const [room, door, side] of [
      [link.source, link.points[0]!, link.direction],
      [link.target, link.points[link.points.length - 1]!, link.targetDirection ?? ({ N: "S", S: "N", E: "W", W: "E" } as const)[link.direction]],
    ] as const) {
      const offsetY = side === "E" || side === "W" ? WORLD_GEOMETRY.verticalDoorPassableOffsetY : 0;
      if (Math.hypot(point.x - door.x, point.y - door.y - offsetY) > WORLD_GEOMETRY.segmentSize / 2) continue;
      if (rooms.has(room.id) && !corridorKnown(link.id)) newCorridors.add(link.id);
      if (corridorKnown(link.id) && !rooms.has(room.id)) newRooms.set(room.id, room);
    }
  }
  // Crossing a corridor reveals the connected floor, never its remote rooms.
  for (const junction of junctions) {
    if (Math.abs(point.x - junction.point.x) > WORLD_GEOMETRY.corridorHalfWidth ||
        Math.abs(point.y - junction.point.y) > WORLD_GEOMETRY.corridorHalfWidth) continue;
    for (const id of junction.linkIds) if (!corridorKnown(id)) newCorridors.add(id);
  }
  // A doorless bend is one visible space. Reveal every open section together,
  // without revealing the ordinary rooms beyond its external doors.
  const openLinks = layout.links.filter(link => link.direct && link.open);
  let changed = true;
  while (changed) {
    changed = false;
    for (const link of openLinks) {
      const sourceKnown = rooms.has(link.source.id) || newRooms.has(link.source.id);
      const targetKnown = rooms.has(link.target.id) || newRooms.has(link.target.id);
      if (sourceKnown === targetKnown) continue;
      const room = sourceKnown ? link.target : link.source;
      newRooms.set(room.id, room);
      changed = true;
    }
  }
  return { rooms: [...newRooms.values()], corridors: [...newCorridors] };
}

/** Opening a script doorway releases the other script rooms on its connected corridor floor. */
export function scriptDoorAmbush(
  layout: DungeonLayout,
  junctions: readonly CorridorJunction[],
  visitedRooms: ReadonlySet<number>,
  visitedCorridors: ReadonlySet<string>,
  discovery: { rooms: readonly GraphNode[]; corridors: readonly string[] },
): { rooms: GraphNode[]; corridors: string[] } | null {
  const discoveredRooms = new Set(discovery.rooms.map(room => room.id));
  const discoveredCorridors = new Set(discovery.corridors);
  const scriptEnds = (link: LayoutLink): GraphNode[] =>
    [link.source, link.target].filter(room => room.tag === "script" && !room.isBossArena);
  const opening = layout.links.filter(link => !link.direct && scriptEnds(link).some(room =>
    (visitedRooms.has(room.id) || discoveredRooms.has(room.id)) &&
    (visitedCorridors.has(link.id) || discoveredCorridors.has(link.id)) &&
    !(visitedRooms.has(room.id) && visitedCorridors.has(link.id))));
  if (!opening.length) return null;

  const linksById = new Map(layout.links.filter(link => !link.direct).map(link => [link.id, link]));
  const neighbors = new Map([...linksById.keys()].map(id => [id, new Set<string>()]));
  const connect = (first: string, second: string): void => {
    neighbors.get(first)?.add(second);
    neighbors.get(second)?.add(first);
  };
  const forks = new Map<string, string>();
  for (const link of linksById.values()) {
    if (!link.forkId) continue;
    const sibling = forks.get(link.forkId);
    if (sibling) connect(link.id, sibling);
    else forks.set(link.forkId, link.id);
  }
  for (const junction of junctions) connect(...junction.linkIds);

  const rooms = new Map<number, GraphNode>();
  const corridors = new Set<string>();
  const checked = new Set<string>();
  let ambush = false;
  for (const trigger of opening) {
    if (checked.has(trigger.id)) continue;
    const component: LayoutLink[] = [];
    const pending = [trigger.id];
    while (pending.length) {
      const id = pending.pop()!;
      if (checked.has(id)) continue;
      checked.add(id);
      const link = linksById.get(id);
      if (!link) continue;
      component.push(link);
      pending.push(...neighbors.get(id) ?? []);
    }
    const scriptRooms = new Map<number, GraphNode>();
    for (const link of component) for (const room of scriptEnds(link)) scriptRooms.set(room.id, room);
    // A lone script room still follows ordinary doorway discovery. Only sound
    // the alert if the group opens at least one door beyond the triggering one.
    if (scriptRooms.size < 2 || !component.some(link => scriptEnds(link).some(room =>
      !(visitedRooms.has(room.id) || discoveredRooms.has(room.id)) ||
      !(visitedCorridors.has(link.id) || discoveredCorridors.has(link.id))))) continue;
    ambush = true;
    for (const room of scriptRooms.values()) if (!visitedRooms.has(room.id)) rooms.set(room.id, room);
    for (const link of component) if (!visitedCorridors.has(link.id)) corridors.add(link.id);
  }
  return ambush ? { rooms: [...rooms.values()], corridors: [...corridors] } : null;
}

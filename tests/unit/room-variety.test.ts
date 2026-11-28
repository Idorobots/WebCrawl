import { describe, expect, it } from "vitest";
import { domToGraph } from "../../src/client/domain/graph";
import { doorCapacity, doorPositionForSlot, layoutOrthogonal, roomBounds, corridorIntersectsRoom, roomSizeForSeed } from "../../src/client/domain/layout";
import { buildDecorations, buildInteractiveObjects, buildMonsters } from "../../src/client/domain/generation";
import { pointInRoomFloor } from "../../src/client/domain/geometry";
import { worldPoint } from "../../src/client/domain/object-geometry";
import { discoveriesAtPoint } from "../../src/client/domain/discovery";
import { buildSecurityDoors } from "../../src/client/domain/corridor-encounters";
import { roomDoorsForLayout } from "../../src/client/render/corridor-render-plan";
import { buildMinimapGeometry } from "../../src/client/render/minimap";
import { ROOM_SIZE_PRESETS, PLAYER_SPEC, WORLD_GEOMETRY } from "../../src/client/domain/specs";
import { buildWallFootprints, wallBlocksSegment, wallOverlapsEllipse, WallRectIndex } from "../../src/client/domain/wall-collision";
import type { Direction, DungeonLayout, GraphNode } from "../../src/client/types";

const s = WORLD_GEOMETRY.segmentSize;
const html = `<body><main>${Array.from({ length: 6 }, (_, i) =>
  `<article><h1>Deck ${i}</h1><p>Readable section ${i}</p><a href="/next-${i}">Next</a></article>`).join("")}</main></body>`;
const graphFor = (seed: number) => domToGraph(html, `https://example.com/room-variety-${seed}`);
const sectionLinks = (layout: DungeonLayout) => layout.links.filter(link => link.target.sectionOf !== undefined);

describe("room variety", () => {
  it("keeps small rooms dominant while still producing all eight presets deterministically", () => {
    const seen = new Set<string>();
    let small = 0;
    let totalArea = 0;
    const samples = 4000;
    for (let seed = 0; seed < samples; seed++) {
      const room = roomSizeForSeed(seed);
      seen.add(`${room.width}:${room.height}`);
      if (room.width === 4 * s && room.height === 4 * s) small += 1;
      totalArea += room.width * room.height / (s * s);
      expect(roomSizeForSeed(seed)).toEqual(room);
    }
    expect(seen).toEqual(new Set(Object.values(ROOM_SIZE_PRESETS).map(size => `${size.width}:${size.height}`)));
    expect(small / samples).toBeGreaterThan(0.75);
    expect(small / samples).toBeLessThan(0.85);
    expect(totalArea / samples).toBeLessThan(20); // Previously uniform presets averaged 30.5.
  });

  it("keeps the starting room small and ordinary rooms compact across generated floors", () => {
    const rooms = Array.from({ length: 30 }, (_, seed) => layoutOrthogonal(graphFor(seed)).nodes).flat();
    expect(rooms.filter(room => room.isRoot).every(room => room.width === 4 * s && room.height === 4 * s)).toBe(true);
    const ordinary = rooms.filter(room => !room.isRoot && !room.isBossArena && room.childCount <= 3);
    expect(ordinary.filter(room => room.width === 4 * s && room.height === 4 * s).length / ordinary.length).toBeGreaterThan(0.75);
  });

  it("keeps every doorway clear of corner modules on every size preset", () => {
    const base = domToGraph("<body></body>", "https://example.com/door-slots").nodes[0]!;
    const vectors: Record<Direction, { x: number; y: number; opposite: Direction }> = {
      N: { x: 0, y: -1, opposite: "S" }, E: { x: 1, y: 0, opposite: "W" },
      S: { x: 0, y: 1, opposite: "N" }, W: { x: -1, y: 0, opposite: "E" },
    };
    for (const size of Object.values(ROOM_SIZE_PRESETS)) {
      const room = { ...base, ...size };
      for (const side of Object.keys(vectors) as Direction[]) {
        const vector = vectors[side];
        for (let slot = 0; slot < doorCapacity(room, side); slot++) {
          const door = doorPositionForSlot(room, side, slot);
          const target: GraphNode = {
            ...base, ...ROOM_SIZE_PRESETS.square, id: 1, isRoot: false,
            x: door.x + vector.x * 2 * s, y: door.y + vector.y * 2 * s,
          };
          const layout: DungeonLayout = { nodes: [room, target], hiddenCount: 0, links: [{
            id: "shared", source: room, target, direction: side, targetDirection: vector.opposite,
            ownerRoomId: room.id, width: 2 * s, direct: true, points: [door, door],
          }] };
          const walls = new WallRectIndex(buildWallFootprints(layout));
          const offsetY = vector.x ? WORLD_GEOMETRY.verticalDoorPassableOffsetY : 0;
          const from = { x: door.x - vector.x * s / 2, y: door.y - vector.y * s / 2 + offsetY };
          const to = { x: door.x + vector.x * s / 2, y: door.y + vector.y * s / 2 + offsetY };
          expect(wallBlocksSegment(from, to, PLAYER_SPEC.footprintRadii, walls), `${size.width}:${size.height} ${side}:${slot}`).toBe(false);
        }
      }
    }
  });

  it.each([1, 2, 3, 4, 5, 6])("builds connected bent suites without room or corridor overlap (seed %i)", seed => {
    const layout = layoutOrthogonal(graphFor(seed));
    const connections = sectionLinks(layout);
    expect(connections.length).toBeGreaterThan(0);
    expect(connections.length).toBeLessThanOrEqual(4);
    const walls = new WallRectIndex(buildWallFootprints(layout));
    for (const link of connections) {
      expect(link.direct).toBe(true);
      expect(link.open).toBe(true);
      expect(link.points[0]).toEqual(link.points[1]);
      expect(link.target.parentId).toBe(link.source.id);
      const door = link.points[0]!;
      const horizontal = link.direction === "E" || link.direction === "W";
      const from = { x: door.x - (horizontal ? s / 2 : 0), y: door.y - (horizontal ? 0 : s / 2) + (horizontal ? WORLD_GEOMETRY.verticalDoorPassableOffsetY : 0) };
      const to = { x: from.x + (horizontal ? s : 0), y: from.y + (horizontal ? 0 : s) };
      expect(wallBlocksSegment(from, to, PLAYER_SPEC.footprintRadii, walls), link.id).toBe(false);
      // The full arch is usable, including space that an ordinary door jamb blocks.
      for (const offset of [-s / 2, s / 2]) {
        const lateral = horizontal ? { x: 0, y: offset } : { x: offset, y: 0 };
        expect(wallBlocksSegment(
          { x: from.x + lateral.x, y: from.y + lateral.y },
          { x: to.x + lateral.x, y: to.y + lateral.y }, PLAYER_SPEC.footprintRadii, walls,
        ), `${link.id} offset ${offset}`).toBe(false);
      }
      if (link.source.sectionOf !== undefined) {
        expect(link.direction === "E" || link.direction === "W").not.toBe(
          link.source.directionFromParent === "E" || link.source.directionFromParent === "W");
      }
    }
    for (const [index, room] of layout.nodes.entries()) {
      const bounds = roomBounds(room);
      for (const other of layout.nodes.slice(index + 1)) {
        const otherBounds = roomBounds(other);
        expect(bounds.right <= otherBounds.left || bounds.left >= otherBounds.right ||
          bounds.bottom <= otherBounds.top || bounds.top >= otherBounds.bottom, `${room.id}:${other.id}`).toBe(true);
      }
      for (const link of layout.links.filter(link => !link.direct)) {
        if (link.source.id !== room.id && link.target.id !== room.id) expect(corridorIntersectsRoom(link, room)).toBe(false);
      }
    }
    const boss = layout.nodes.find(room => room.isBossArena)!;
    expect(boss).toBeDefined();
    expect(boss.sectionOf).toBeUndefined();
    expect(layout.links.filter(link => link.source.id === boss.id || link.target.id === boss.id)).toHaveLength(1);
  });

  it("reveals the entire bend together, while keeping external rooms and security doors separate", () => {
    const layout = layoutOrthogonal(graphFor(2));
    const first = sectionLinks(layout).find(link => link.target.sectionOf === link.source.id)!;
    const second = sectionLinks(layout).find(link => link.source.id === first.target.id)!;
    // Reverse link order to also check that discovery follows the complete open component.
    const discovery = discoveriesAtPoint({ ...layout, links: [...layout.links].reverse() }, [], first.source,
      new Set([first.source.id]), new Set());
    expect(new Set(discovery.rooms.map(room => room.id))).toEqual(new Set([first.target.id, second.target.id]));
    const links = new Set([first.id, second.id]);
    expect(buildSecurityDoors(layout, new Map()).some(door => links.has(door.linkId))).toBe(false);
    expect(roomDoorsForLayout(layout, first.source)).toContainEqual(expect.objectContaining({
      position: first.points[0], open: true,
    }));
    const minimap = buildMinimapGeometry(layout, new Set(layout.nodes.map(room => room.id)), 240, 240);
    expect(minimap.doors.length).toBeGreaterThan(0);
    for (const link of sectionLinks(layout)) {
      const offsetY = link.direction === "E" || link.direction === "W" ? WORLD_GEOMETRY.verticalDoorPassableOffsetY : 0;
      expect(minimap.doors.some(door => door.position.x === link.points[0]!.x &&
        door.position.y === link.points[0]!.y + offsetY)).toBe(false);
    }
  });

  it("preserves content, URLs, source graph and section identities when rebuilt", () => {
    const graph = graphFor(1);
    const original = structuredClone(graph);
    const first = layoutOrthogonal(graph);
    expect(first).toEqual(layoutOrthogonal(graph));
    expect(graph).toEqual(original);
    const ids = first.nodes.map(room => room.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(first.nodes.filter(room => room.sectionOf !== undefined).every(room => room.id > Math.max(...graph.nodes.map(node => node.id)))).toBe(true);
    expect(first.nodes.flatMap(room => room.contentChunks ?? []).map(chunk => chunk.html).sort())
      .toEqual(graph.nodes.flatMap(room => room.contentChunks ?? []).map(chunk => chunk.html).sort());
    expect(new Set(first.nodes.flatMap(room => room.hrefs))).toEqual(new Set(graph.nodes.flatMap(room => room.hrefs)));
  });

  it("generates scenery, pickups and monsters inside each section with clear footprints", () => {
    const layout = layoutOrthogonal(graphFor(2));
    const walls = new WallRectIndex(buildWallFootprints(layout));
    const rooms = new Map(layout.nodes.map(room => [room.id, room]));
    const scenery = buildDecorations(layout, new Map(), 1, walls);
    const objects = buildInteractiveObjects(layout, "https://example.com/room-variety-2", null, new Set(), walls);
    const monsters = buildMonsters(layout, new Map(), new Set(), 1, scenery, undefined, walls);
    const items = [...scenery, ...objects.loot, ...monsters].filter(item => rooms.get(item.roomId)?.sectionOf !== undefined);
    expect(items.length).toBeGreaterThan(0);
    for (const item of items) {
      const room = rooms.get(item.roomId)!;
      expect(pointInRoomFloor(item.x, item.y, room), item.id).toBe(true);
      if ("footprintRadii" in item) expect(wallOverlapsEllipse(item, worldPoint(item, "footprintRadii"), walls), item.id).toBe(false);
    }
  });

  it("preserves authored dimensions and does not add sections to authored rooms", () => {
    const graph = graphFor(3);
    const authored = new Map(graph.nodes.map(room => [room.id, { width: 8 * s, height: 6 * s }]));
    const layout = layoutOrthogonal(graph, authored);
    expect(layout.nodes.every(room => room.width === 8 * s && room.height === 6 * s)).toBe(true);
    expect(sectionLinks(layout)).toEqual([]);
  });
});

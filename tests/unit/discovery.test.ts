import { describe, expect, it } from "vitest";
import { discoveriesAtPoint, scriptDoorAmbush } from "../../src/client/domain/discovery";
import { WORLD_GEOMETRY } from "../../src/client/domain/world-specs";
import type { DungeonLayout, GraphNode } from "../../src/client/types";

const s = WORLD_GEOMETRY.segmentSize;
const source = { id: 0, x: -2 * s, y: 0, width: 4 * s, height: 4 * s } as GraphNode;
const target = { ...source, id: 1, x: 6 * s };
const layout: DungeonLayout = {
  nodes: [source, target], hiddenCount: 0,
  links: [{ id: "hall", source, target, direction: "E", targetDirection: "W", ownerRoomId: 0,
    width: 2 * s, points: [{ x: 0, y: 0 }, { x: 4 * s, y: 0 }] }],
};
const y = WORLD_GEOMETRY.verticalDoorPassableOffsetY;

describe("doorway discovery", () => {
  it("starts corridors undiscovered and reveals only the corridor at its entrance threshold", () => {
    const rooms = new Set([0]);
    const corridors = new Set<string>();
    expect(discoveriesAtPoint(layout, [], { x: -s / 2 - 1, y }, rooms, corridors))
      .toEqual({ rooms: [], corridors: [] });
    expect(discoveriesAtPoint(layout, [], { x: -s / 2, y }, rooms, corridors))
      .toEqual({ rooms: [], corridors: ["hall"] });
    expect(corridors.size).toBe(0);
  });

  it("keeps the destination hidden until approaching its door from a discovered corridor", () => {
    const rooms = new Set([0]);
    const corridors = new Set(["hall"]);
    expect(discoveriesAtPoint(layout, [], { x: 2 * s, y }, rooms, corridors).rooms).toEqual([]);
    expect(discoveriesAtPoint(layout, [], { x: 4 * s - s / 2, y }, rooms, corridors))
      .toEqual({ rooms: [target], corridors: [] });
    expect(discoveriesAtPoint(layout, [], { x: 4 * s, y }, rooms, new Set()).rooms).toEqual([]);
  });

  it("discovers corridors from either room and does not rediscover them", () => {
    expect(discoveriesAtPoint(layout, [], { x: 4 * s + s / 2, y }, new Set([1]), new Set()))
      .toEqual({ rooms: [], corridors: ["hall"] });
    expect(discoveriesAtPoint(layout, [], { x: 0, y }, new Set([0]), new Set(["hall"])))
      .toEqual({ rooms: [], corridors: [] });
  });

  it("does not expose a corridor just because both rooms are known", () => {
    expect(discoveriesAtPoint(layout, [], { x: source.x, y: 0 }, new Set([0, 1]), new Set()))
      .toEqual({ rooms: [], corridors: [] });
  });

  it("reveals crossing corridors without revealing their endpoint rooms", () => {
    expect(discoveriesAtPoint(layout,
      [{ point: { x: 2 * s, y: 0 }, linkIds: ["hall", "crossing"] }],
      { x: 2 * s, y: 0 }, new Set([0]), new Set(["hall"])))
      .toEqual({ rooms: [], corridors: ["crossing"] });
  });
});

describe("connected script-door ambush", () => {
  const first = { ...target, tag: "script" };
  const second = { ...target, id: 2, tag: "script" };
  const crossing = { ...target, id: 3, tag: "script" };
  const separate = { ...target, id: 4, tag: "script" };
  const arena = { ...target, id: 5, tag: "script", isBossArena: true };
  const links: DungeonLayout["links"] = [
    { ...layout.links[0]!, id: "first", target: first, forkId: "shared" },
    { ...layout.links[0]!, id: "second", target: second, forkId: "shared" },
    { ...layout.links[0]!, id: "crossing", target: crossing },
    { ...layout.links[0]!, id: "separate", target: separate },
    { ...layout.links[0]!, id: "arena", target: arena, forkId: "shared" },
  ];
  const complex: DungeonLayout = { nodes: [source, first, second, crossing, separate, arena],
    links, hiddenCount: 0 };
  const junctions = [{ point: { x: 2 * s, y: 0 }, linkIds: ["second", "crossing"] as [string, string] }];

  it("opens all script doors along connected forks and junctions when one is approached", () => {
    const visitedRooms = new Set([source.id]);
    const visitedCorridors = new Set(["first"]);
    const discovery = { rooms: [first], corridors: [] };
    const ambush = scriptDoorAmbush(complex, junctions, visitedRooms, visitedCorridors, discovery);
    expect(ambush?.rooms.map(room => room.id).sort()).toEqual([first.id, second.id, crossing.id]);
    expect(ambush?.corridors.sort()).toEqual(["second", "crossing", "arena"].sort());
    expect(visitedRooms).toEqual(new Set([source.id]));
    expect(visitedCorridors).toEqual(new Set(["first"]));
  });

  it("waits for an actual script doorway opening and does not repeat after discovery", () => {
    const visitedRooms = new Set([source.id]);
    const corridors = new Set(["first"]);
    expect(scriptDoorAmbush(complex, junctions, visitedRooms, corridors, { rooms: [], corridors: [] })).toBeNull();
    expect(scriptDoorAmbush(complex, junctions, visitedRooms, new Set(), { rooms: [], corridors: ["first"] }))
      .toBeNull();
    expect(scriptDoorAmbush(complex, junctions, visitedRooms, new Set(["separate"]),
      { rooms: [separate], corridors: [] })).toBeNull();
    expect(scriptDoorAmbush(complex, junctions, new Set([0, 1, 2, 3]),
      new Set(["first", "second", "crossing", "arena"]), { rooms: [], corridors: [] })).toBeNull();
  });

  it("opens a sibling's closed corridor door even if its room was already visited", () => {
    const ambush = scriptDoorAmbush(complex, junctions, new Set([0, 1, 2, 3]), new Set(["first"]),
      { rooms: [], corridors: ["second"] });
    expect(ambush?.rooms).toEqual([]);
    expect(ambush?.corridors).toContain("crossing");
  });

  it("triggers when entering a corridor from a known script room, but not from a boss arena", () => {
    const visitedRooms = new Set([source.id, first.id]);
    expect(scriptDoorAmbush(complex, junctions, visitedRooms, new Set(),
      { rooms: [], corridors: ["first"] })?.rooms.map(room => room.id).sort())
      .toEqual([second.id, crossing.id]);
    const bossOnly: DungeonLayout = { ...complex, links: [links[4]!, links[3]!] };
    expect(scriptDoorAmbush(bossOnly, [], new Set([source.id, arena.id]), new Set(),
      { rooms: [], corridors: ["arena"] })).toBeNull();
  });
});

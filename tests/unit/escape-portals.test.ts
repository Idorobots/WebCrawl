import { describe, expect, it } from "vitest";
import { domToGraph } from "../../src/client/domain/graph";
import { layoutOrthogonal } from "../../src/client/domain/layout";
import { buildDecorations, buildInteractiveObjects } from "../../src/client/domain/generation";
import { footprintsOverlap } from "../../src/client/domain/geometry";
import { worldPoint } from "../../src/client/domain/object-geometry";
import { LUCKY_PORTAL_URL, updatePortalAvailability } from "../../src/client/domain/portals";
import { PLAYER_SPEC } from "../../src/client/domain/world-specs";
import type { DungeonLayout } from "../../src/client/types";

const pageUrl = "https://example.com/dead-end";
const portalsFor = (layout: DungeonLayout) => buildInteractiveObjects(layout, pageUrl, null, new Set()).stairs;

describe("escape portals", () => {
  it("gives an empty single-room floor an enabled lucky exit and preserves the entrance", () => {
    const graph = domToGraph("<body></body>", pageUrl);
    const layout = layoutOrthogonal(graph);
    expect(layout.nodes).toHaveLength(1);
    const stairs = portalsFor(layout);
    expect(stairs).toHaveLength(2);
    expect(stairs.find(stair => stair.type === "up")).toMatchObject({ url: null, enabled: false });
    const lucky = stairs.find(stair => stair.url === LUCKY_PORTAL_URL)!;
    expect(lucky).toMatchObject({ type: "down", roomId: layout.nodes[0]!.id, enabled: true });
    expect(lucky.x).not.toBe(stairs.find(stair => stair.type === "up")!.x);
    expect(graph.nodes[0]!.hrefs).toEqual([]);
  });

  it("reserves a lucky slot even when a single room already has enough links to fill its portals", () => {
    const graph = domToGraph("<body></body>", pageUrl);
    graph.nodes[0]!.hrefs = Array.from({ length: 8 }, (_, index) => `https://example.com/${index}`);
    const stairs = portalsFor(layoutOrthogonal(graph));
    expect(stairs.filter(stair => stair.url === LUCKY_PORTAL_URL)).toHaveLength(1);
    expect(stairs.some(stair => stair.url === "https://example.com/0")).toBe(true);
    expect(stairs.length).toBeLessThanOrEqual(8);
    expect(graph.nodes[0]!.hrefs).toHaveLength(8);
  });

  it("puts a linkless floor's lucky exit in the boss arena and keeps the combat lock", () => {
    const layout = layoutOrthogonal(domToGraph("<body><main>Boss deck</main></body>", pageUrl));
    expect(layout.links.length).toBeGreaterThan(0); // Corridors are not outgoing page links.
    const arena = layout.nodes.find(room => room.isBossArena)!;
    expect(arena).toBeDefined();
    const stairs = portalsFor(layout);
    const lucky = stairs.filter(stair => stair.url === LUCKY_PORTAL_URL);
    expect(lucky).toHaveLength(1);
    expect(lucky[0]!.roomId).toBe(arena.id);
    const boss = { bossKind: "kimi-spiral" as const, roomId: arena.id, spawnRoomId: arena.id, dead: false };
    updatePortalAvailability(stairs, [boss], new Set([layout.nodes[0]!.id]));
    expect(lucky[0]!.enabled).toBe(false);
    updatePortalAvailability(stairs, [{ ...boss, dead: true }], new Set([arena.id]));
    expect(lucky[0]!.enabled).toBe(true);

    const decorations = buildDecorations(layout, new Map());
    expect(decorations.filter(item => item.obstacle).some(item =>
      footprintsOverlap(lucky[0]!, PLAYER_SPEC.footprintRadii, item, worldPoint(item, "footprintRadii"))
    )).toBe(false);
  });

  it("preserves a multi-room floor's real destinations without adding a lucky exit", () => {
    const layout = layoutOrthogonal(domToGraph('<body><main><a href="/next">Next page</a></main></body>', pageUrl));
    expect(layout.nodes.length).toBeGreaterThan(1);
    const stairs = portalsFor(layout);
    expect(stairs.some(stair => stair.url === "https://example.com/next")).toBe(true);
    expect(stairs.some(stair => stair.url === LUCKY_PORTAL_URL)).toBe(false);
  });

  it("rebuilds linkless floors deterministically without duplicating the exit", () => {
    const graph = domToGraph("<body><main>Boss deck</main></body>", pageUrl);
    const first = portalsFor(layoutOrthogonal(graph));
    const second = portalsFor(layoutOrthogonal(graph));
    expect(second).toEqual(first);
    expect(second.filter(stair => stair.url === LUCKY_PORTAL_URL)).toHaveLength(1);
    expect(graph.nodes.every(room => room.hrefs.length === 0)).toBe(true);
  });

  it("handles an empty layout without inventing a room", () => {
    const graph = domToGraph("<body></body>", pageUrl);
    const layout = layoutOrthogonal({ ...graph, nodes: [], links: [] });
    expect(layout.nodes).toEqual([]);
    expect(portalsFor(layout)).toEqual([]);
  });
});

import { expect, test } from "@playwright/test";
import { WORLD_GEOMETRY } from "../../src/client/domain/world-specs";
import { LIGHT_DETAIL_STORAGE_KEY } from "../../src/client/render/light-detail";
import { doorModuleStyles } from "../../src/client/render/corridor-render-plan";
import type { DungeonLayout } from "../../src/client/types";

type TestWindow = Window & {
  __webcrawlScene: import("phaser").Scene;
  __webcrawlTest: {
    layout(): DungeonLayout;
    discoveredRooms(): number[];
    teleportPlayerTo(x: number, y: number): void;
    setPlayerInvulnerable(enabled: boolean): void;
    defeatAllMonsters(): void;
    navigate(url: string): Promise<void>;
    goBack(): Promise<void>;
  };
};

test("reveals a compact bend with doorless openings, explores it, and preserves it on revisit", async ({ page }) => {
  test.setTimeout(120_000);
  const html = `<body><main>${Array.from({ length: 6 }, (_, i) =>
    `<article><h1>Deck ${i}</h1><p>Readable section ${i}</p><a href="/next-${i}">Next</a></article>`).join("")}</main></body>`;
  await page.addInitScript(key => localStorage.setItem(key, "low"), LIGHT_DETAIL_STORAGE_KEY);
  await page.route("https://example.com/**", route => route.fulfill({ contentType: "text/html", body: html }));
  await page.route("**/api/fetch?**", route => route.fulfill({ contentType: "text/html", body: html }));
  await page.goto("/");
  await page.getByRole("button", { name: "Sign In" }).click();
  await page.locator("#welcomeUrlInput").fill("https://example.com/room-variety-2");
  await page.getByRole("button", { name: "Go" }).click();
  const host = page.locator("#gameCanvas");
  await expect(host).toHaveAttribute("data-rooms", /[1-9]\d*/, { timeout: 60_000 });

  const layout = await page.evaluate(() => {
    const api = (window as unknown as TestWindow).__webcrawlTest;
    api.setPlayerInvulnerable(true);
    api.defeatAllMonsters();
    return api.layout();
  });
  const ordinary = layout.nodes.filter(room => !room.isBossArena && room.childCount <= 3);
  expect(ordinary.filter(room => room.width === 4 * WORLD_GEOMETRY.segmentSize && room.height === 4 * WORLD_GEOMETRY.segmentSize).length / ordinary.length).toBeGreaterThan(0.6);
  const first = layout.links.find(link => link.target.sectionOf === link.source.id)!;
  expect(first).toBeDefined();
  const second = layout.links.find(link => link.source.id === first.target.id && link.target.sectionOf === first.source.id)!;
  expect(second).toBeDefined();
  const floors = await page.evaluate(rooms => {
    const scene = (window as unknown as TestWindow).__webcrawlScene;
    return rooms.map(room => {
      for (const object of scene.children.list) {
        const container = object as import("phaser").GameObjects.Container;
        const floor = container.list?.find(child => {
          const tile = child as import("phaser").GameObjects.TileSprite;
          return tile.type === "TileSprite" && tile.x === room.x - room.width / 2 && tile.y === room.y - room.height / 2;
        }) as import("phaser").GameObjects.TileSprite | undefined;
        if (floor) {
          // Phaser exposes only the generated canvas texture in its typings;
          // displayTexture holds the original floor asset at runtime.
          return (floor as typeof floor & { displayTexture: import("phaser").Textures.Texture }).displayTexture.key;
        }
      }
      return null;
    });
  }, [first.source, first.target, second.target]);
  expect(floors).not.toContain(null);
  expect(new Set(floors).size).toBe(1);
  expect(first.direction === "E" || first.direction === "W").not.toBe(second.direction === "E" || second.direction === "W");
  const visitedBefore = await page.evaluate(() => (window as unknown as TestWindow).__webcrawlTest.discoveredRooms());
  expect(visitedBefore).not.toContain(first.target.id);
  expect(visitedBefore).not.toContain(second.target.id);

  for (const link of [first, second]) {
    const vector = { N: { x: 0, y: -1 }, E: { x: 1, y: 0 }, S: { x: 0, y: 1 }, W: { x: -1, y: 0 } }[link.direction];
    const door = link.points[0]!;
    const from = {
      x: door.x - vector.x * 100,
      y: door.y - vector.y * 100 + (vector.x ? WORLD_GEOMETRY.verticalDoorPassableOffsetY : 0),
    };
    await page.evaluate(({ source, from }) => {
      const api = (window as unknown as TestWindow).__webcrawlTest;
      api.teleportPlayerTo(source.x, source.y);
      api.teleportPlayerTo(from.x, from.y);
    }, { source: link.source, from });
    const revealed = await page.evaluate(() => (window as unknown as TestWindow).__webcrawlTest.discoveredRooms());
    expect(revealed).toContain(first.target.id);
    expect(revealed).toContain(second.target.id);
    // These openings must actually render without the ordinary door leaves.
    const styles = doorModuleStyles(link.direction, WORLD_GEOMETRY.segmentSize);
    expect(await page.evaluate(({ door, styles }) => {
      const scene = (window as unknown as TestWindow).__webcrawlScene;
      return scene.children.list.some(object => {
        const image = object as import("phaser").GameObjects.Image;
        return styles.some(style => image.x === door.x + style.offsetX && image.y === door.y + style.offsetY &&
          image.texture?.key === `asset:${style.asset}`);
      });
    }, { door, styles })).toBe(false);
    const key = { N: "ArrowUp", E: "ArrowRight", S: "ArrowDown", W: "ArrowLeft" }[link.direction];
    await page.keyboard.down(key);
    try {
      await expect.poll(async () => {
        const axis = vector.x ? "x" : "y";
        const position = Number(await host.getAttribute(`data-player-${axis}`));
        return (position - door[axis]) * (vector.x || vector.y);
      }, { timeout: 15_000 }).toBeGreaterThan(50);
    } finally {
      await page.keyboard.up(key);
    }
    expect(await page.evaluate(() => (window as unknown as TestWindow).__webcrawlTest.discoveredRooms())).toContain(link.target.id);
  }

  const visited = await page.evaluate(() => (window as unknown as TestWindow).__webcrawlTest.discoveredRooms());
  await page.evaluate(async () => {
    const api = (window as unknown as TestWindow).__webcrawlTest;
    await api.navigate("https://example.com/another-floor");
    await api.goBack();
  });
  await expect(page.locator("#sideFloorLabel")).toHaveText("FLOOR 1");
  const restored = await page.evaluate(() => {
    const api = (window as unknown as TestWindow).__webcrawlTest;
    return { layout: api.layout(), visited: api.discoveredRooms() };
  });
  expect(restored.layout).toEqual(layout);
  expect(restored.visited).toEqual(visited);
});

import { expect, test } from "@playwright/test";
import type Phaser from "phaser";
import { LIGHT_DETAIL_STORAGE_KEY } from "../../src/client/render/light-detail";
import { artDebugLevel } from "../../src/client/domain/authored-rooms";
import { REGULAR_MONSTER_DEFINITIONS } from "../../src/client/domain/specs";
import type { Decoration, Monster } from "../../src/client/types";

test.setTimeout(90_000);

type TestWindow = Window & {
  __webcrawlScene: Phaser.Scene;
  __webcrawlTest: {
    setPlayerInvulnerable: (enabled: boolean) => void;
    teleportPlayerTo: (x: number, y: number) => void;
    primeMinibossSceneryBlock: () => { monster: Monster; blocker: Decoration } | null;
    primeDoorwayCrowd: () => Monster[];
    setMonsterAggroRadius: (radius: number | null) => void;
    resetMonsterPathPlanningStats: () => void;
    monsterPathPlanningStats: () => { attempts: number; searches: number; budgetDenials: number; approachScans: number };
  };
  __minibossBlock?: { monster: Monster; blocker: Decoration; start: { x: number; y: number } };
  __regularRecovery?: Monster;
  __doorCrowd?: { monsters: Monster[]; searches: number };
  __offscreenCrowd?: Monster[];
  __deferredApproach?: { monster: Monster; point: { x: number; y: number }; deadline: number };
};

test("a trapped ranged miniboss breaks scenery and resumes pursuit", async ({ page }) => {
  await page.addInitScript(key => localStorage.setItem(key, "none"), LIGHT_DETAIL_STORAGE_KEY);
  await page.goto("/?art-debug");
  await expect(page.locator("#gameCanvas")).toHaveAttribute("data-active-monsters", "0", { timeout: 30_000 });
  await page.evaluate(() => {
    const target = window as unknown as TestWindow;
    target.__webcrawlTest.setPlayerInvulnerable(true);
    target.__webcrawlTest.setMonsterAggroRadius(Number.POSITIVE_INFINITY);
    const scenario = target.__webcrawlTest.primeMinibossSceneryBlock();
    if (!scenario) throw new Error("Miniboss navigation scenario unavailable");
    target.__minibossBlock = { ...scenario, start: { x: scenario.monster.x, y: scenario.monster.y } };
    target.__webcrawlScene.cameras.main.stopFollow().centerOn(scenario.monster.x, scenario.monster.y);
  });
  await expect.poll(() => page.evaluate(() =>
    (window as unknown as TestWindow).__minibossBlock!.blocker.destroyed
  ), { timeout: 20_000 }).toBe(true);
  await expect.poll(() => page.evaluate(() => {
    const { monster, start } = (window as unknown as TestWindow).__minibossBlock!;
    return Math.hypot(monster.x - start.x, monster.y - start.y);
  }), { timeout: 10_000 }).toBeGreaterThan(5);
});

test("a regular monster caches an unreachable doorway and resumes pursuit when the player returns", async ({ page }) => {
  await page.addInitScript(key => localStorage.setItem(key, "none"), LIGHT_DETAIL_STORAGE_KEY);
  await page.goto("/?art-debug");
  const game = page.locator("#gameCanvas");
  await expect(game).toHaveAttribute("data-active-monsters", "0", { timeout: 30_000 });
  const { layout } = artDebugLevel();
  const gallery = layout.nodes[0]!;
  const adjoiningRoom = layout.nodes[1]!;
  await page.evaluate(({ definition, gallery, adjoiningRoom }) => {
    const target = window as unknown as TestWindow;
    const api = target.__webcrawlTest;
    api.setPlayerInvulnerable(true);
    api.setMonsterAggroRadius(Number.POSITIVE_INFINITY);
    const scenario = api.primeMinibossSceneryBlock();
    if (!scenario) throw new Error("Navigation actor unavailable");
    const monster = scenario.monster;
    // Enlarge the geometry to make the doorway reliably impassable while
    // explicitly exercising the ordinary-monster AI, not the miniboss branch.
    Object.assign(monster, definition, {
      miniboss: false, size: definition.size * 3, spriteSize: definition.spriteSize * 3,
      y: gallery.height / 2 - 300,
    });
    monster.x = gallery.width / 2 - monster.size * monster.footprintRadii.x - 80;
    target.__regularRecovery = monster;
    api.teleportPlayerTo(adjoiningRoom.x, adjoiningRoom.y + 100);
    target.__webcrawlScene.cameras.main.stopFollow().centerOn(monster.x, monster.y);
  }, { definition: REGULAR_MONSTER_DEFINITIONS["melee-heavy"], gallery, adjoiningRoom });
  await expect(game).toHaveAttribute("data-player-x", String(adjoiningRoom.x));
  await expect.poll(() => page.evaluate(() => {
    const monster = (window as unknown as TestWindow).__regularRecovery!;
    return Number.isFinite(monster.lastPathSearchAt) && Boolean(monster.path?.length);
  })).toBe(true);
  const firstSearch = await page.evaluate(() => (window as unknown as TestWindow).__regularRecovery!.lastPathSearchAt);
  await page.waitForTimeout(600);
  expect(await page.evaluate(() => (window as unknown as TestWindow).__regularRecovery!.lastPathSearchAt)).toBe(firstSearch);
  const start = await page.evaluate(() => {
    const target = window as unknown as TestWindow;
    const monster = target.__regularRecovery!;
    const start = { x: monster.x, y: monster.y };
    target.__webcrawlTest.teleportPlayerTo(start.x - 280, start.y);
    target.__webcrawlScene.cameras.main.stopFollow().centerOn(start.x, start.y);
    return start;
  });
  await expect.poll(() => page.evaluate(() =>
    (window as unknown as TestWindow).__regularRecovery!.x
  ), { timeout: 10_000 }).toBeLessThan(start.x - 25);
  expect(await page.evaluate(() => (window as unknown as TestWindow).__regularRecovery!.lastPathSearchAt)).toBeGreaterThan(firstSearch!);
});

for (const actor of ["regular monster", "boss"]) test(`a deferred ${actor} approach preserves the previous target until its retry`, async ({ page }) => {
  await page.addInitScript(key => localStorage.setItem(key, "none"), LIGHT_DETAIL_STORAGE_KEY);
  await page.goto("/?art-debug");
  await expect(page.locator("#gameCanvas")).toHaveAttribute("data-active-monsters", "0", { timeout: 30_000 });
  const { layout } = artDebugLevel();
  const room = layout.nodes[0]!;
  await page.evaluate(({ definition, room, actor }) => {
    const target = window as unknown as TestWindow;
    const api = target.__webcrawlTest;
    api.setPlayerInvulnerable(true);
    api.setMonsterAggroRadius(Number.POSITIVE_INFINITY);
    const scenario = api.primeMinibossSceneryBlock();
    if (!scenario) throw new Error("Navigation actor unavailable");
    api.teleportPlayerTo(room.x, room.y);
    const point = { x: room.x, y: room.y + 65 };
    const deadline = performance.now() + 1200;
    Object.assign(scenario.monster, definition, {
      x: room.x - 300, y: room.y, miniboss: false, roomId: room.id,
      path: [], pathTargetX: point.x, pathTargetY: point.y, pathPursuitRoomId: room.id,
      nextPathRefreshAt: deadline, pathSearchRetryAt: undefined,
      bossKind: actor === "boss" ? "glm-hunter" : undefined, nextSpecialAt: Infinity,
    });
    target.__deferredApproach = { monster: scenario.monster, point, deadline };
    api.resetMonsterPathPlanningStats();
    target.__webcrawlScene.cameras.main.stopFollow().centerOn(room.x, room.y);
  }, { definition: REGULAR_MONSTER_DEFINITIONS["melee-light"], room, actor });
  await page.waitForTimeout(300);
  const deferred = await page.evaluate(() => {
    const target = window as unknown as TestWindow;
    const { monster, point, deadline } = target.__deferredApproach!;
    return { expected: point, actual: { x: monster.pathTargetX, y: monster.pathTargetY },
      waiting: performance.now() < deadline, stats: target.__webcrawlTest.monsterPathPlanningStats() };
  });
  expect(deferred.waiting).toBe(true);
  expect(deferred.actual).toEqual(deferred.expected);
  expect(deferred.stats).toMatchObject({ attempts: 0, approachScans: 0 });
  await expect.poll(() => page.evaluate(() =>
    (window as unknown as TestWindow).__webcrawlTest.monsterPathPlanningStats().attempts)).toBeGreaterThan(0);
});

test("an off-screen 24-monster crowd backs off all planning attempts after retargeting", async ({ page }) => {
  await page.addInitScript(key => localStorage.setItem(key, "none"), LIGHT_DETAIL_STORAGE_KEY);
  await page.goto("/?art-debug");
  await expect(page.locator("#gameCanvas")).toHaveAttribute("data-active-monsters", "0", { timeout: 30_000 });
  const { layout } = artDebugLevel();
  const destination = layout.nodes[1]!;
  const start = await page.evaluate(({ definition, destination }) => {
    const target = window as unknown as TestWindow;
    const api = target.__webcrawlTest;
    api.setPlayerInvulnerable(true);
    api.setMonsterAggroRadius(Number.POSITIVE_INFINITY);
    const monsters = api.primeDoorwayCrowd();
    if (monsters.length !== 24) throw new Error("Expected 24 crowd monsters");
    for (const [index, monster] of monsters.entries()) Object.assign(monster, definition, {
      // Make the doorway impassable and the shared-cache keys distinct so the
      // crowd really queues for the aggregate budget, including denied tries.
      size: definition.size * (3 + index / 100), miniboss: false,
      hp: 1000, maxHp: 1000,
      // Keep an old route while waiting, as happens when an existing pursuit
      // changes targets. This also exercises the nonempty-path retry branch.
      path: [{ x: monster.x, y: monster.y }], pathIndex: 0, pathPartial: true,
      pathTargetX: monster.x - 200, pathTargetY: monster.y, pathPursuitRoomId: monster.roomId,
      pathSearchRetryAt: undefined, nextPathRefreshAt: 0, lastPathSearchAt: -Infinity,
    });
    target.__offscreenCrowd = monsters;
    const player = { x: destination.x + 100, y: destination.y };
    api.teleportPlayerTo(player.x, player.y);
    const camera = target.__webcrawlScene.cameras.main;
    const offset = Math.max(...monsters.map(monster =>
      Math.max(Math.abs(monster.x - player.x) / camera.width, Math.abs(monster.y - player.y) / camera.height)));
    camera.setZoom(1.3 / offset).stopFollow().centerOn(player.x, player.y);
    api.resetMonsterPathPlanningStats();
    return performance.now();
  }, { definition: REGULAR_MONSTER_DEFINITIONS["melee-heavy"], destination });
  await page.waitForTimeout(1000);
  const result = await page.evaluate(start => {
    const target = window as unknown as TestWindow;
    const view = target.__webcrawlScene.cameras.main.worldView;
    const monsters = target.__offscreenCrowd!;
    return {
      elapsed: performance.now() - start,
      count: monsters.length,
      offscreen: monsters.every(monster => {
        const radius = monster.spriteSize / 2;
        return monster.x + radius < view.left || monster.x - radius > view.right ||
          monster.y + radius < view.top || monster.y - radius > view.bottom;
      }),
      withinActivityRange: monsters.every(monster => monster.x >= view.left - view.width * 2 &&
        monster.x <= view.right + view.width * 2 && monster.y >= view.top - view.height * 2 &&
        monster.y <= view.bottom + view.height * 2),
      stats: target.__webcrawlTest.monsterPathPlanningStats(),
    };
  }, start);
  expect(result.offscreen).toBe(true);
  expect(result.withinActivityRange).toBe(true);
  expect(result.stats.attempts).toBeGreaterThanOrEqual(result.count);
  expect(result.stats.searches).toBeGreaterThan(0);
  expect(result.stats.budgetDenials).toBeGreaterThan(0);
  // This counts every shared-cache lookup, including denied A* attempts.
  // At 120 simulation ticks/s the stale-target bug greatly exceeds this bound.
  expect(result.stats.attempts).toBeLessThanOrEqual(result.count * (1 + Math.ceil(result.elapsed / 50)));
});

for (const destinationRoom of [1, 2]) test(`a 24-monster shared-path crowd clears the doorway toward room ${destinationRoom}`, async ({ page }) => {
  await page.addInitScript(key => localStorage.setItem(key, "none"), LIGHT_DETAIL_STORAGE_KEY);
  await page.goto("/?art-debug");
  await expect(page.locator("#gameCanvas")).toHaveAttribute("data-active-monsters", "0", { timeout: 30_000 });
  const { layout } = artDebugLevel();
  const gallery = layout.nodes[0]!;
  const destinationRooms = layout.nodes.slice(1, destinationRoom + 1);
  await page.evaluate(({ gallery, destinationRooms }) => {
    const target = window as unknown as TestWindow;
    const api = target.__webcrawlTest;
    api.setPlayerInvulnerable(true);
    api.setMonsterAggroRadius(Number.POSITIVE_INFINITY);
    const monsters = api.primeDoorwayCrowd();
    if (monsters.length !== 24) throw new Error("Expected 24 doorway crowd monsters");
    // The gallery contains explosive props. Keep incidental combat damage from
    // turning this navigation assertion into a count of surviving monsters.
    for (const monster of monsters) monster.hp = monster.maxHp = 1000;
    target.__doorCrowd = { monsters, searches: 0 };
    const searches = new Map<Monster, number>();
    target.__webcrawlScene.events.on("postupdate", () => {
      for (const monster of monsters) {
        if (!Number.isFinite(monster.lastPathSearchAt) || searches.get(monster) === monster.lastPathSearchAt) continue;
        searches.set(monster, monster.lastPathSearchAt!);
        target.__doorCrowd!.searches++;
      }
    });
    for (const room of destinationRooms) api.teleportPlayerTo(room.x + 100, room.y);
    target.__webcrawlScene.cameras.main.stopFollow().centerOn(gallery.width / 2, 0);
  }, { gallery, destinationRooms });
  try {
    await expect.poll(() => page.evaluate(doorX =>
      (window as unknown as TestWindow).__doorCrowd!.monsters.filter(monster => monster.x > doorX + 35).length,
    gallery.width / 2), { timeout: 60_000 }).toBeGreaterThanOrEqual(destinationRoom === 1 ? 12 : 24);
  } catch (error) {
    const state = await page.evaluate(() => {
      const { monsters, searches } = (window as unknown as TestWindow).__doorCrowd!;
      return { searches, monsters: monsters.map(monster => ({
        x: monster.x, y: monster.y, pathIndex: monster.pathIndex, partial: monster.pathPartial,
        waypoint: monster.path?.[monster.pathIndex ?? 0], lastSearch: monster.lastPathSearchAt,
        escape: monster.escapeDirection, escapeUntil: monster.escapeUntil,
        dead: monster.dead, hp: monster.hp, moving: monster.moving,
      })) };
    });
    throw new Error(`Doorway crowd stalled: ${JSON.stringify(state)}`, { cause: error });
  }
  await page.waitForTimeout(1200);
  const counts = await page.evaluate(() => {
    const { monsters, searches } = (window as unknown as TestWindow).__doorCrowd!;
    return { searches, routed: monsters.filter(monster => monster.path?.length).length };
  });
  expect(counts.routed).toBe(24);
  expect(counts.searches).toBeLessThanOrEqual(12);
});

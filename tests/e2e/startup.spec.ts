import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { BOSS_CAMERA_SCALE, CAMERA_SCALE, MOBILE_CAMERA_SCALE } from "../../src/client/config";
import { LIGHT_DETAIL_STORAGE_KEY } from "../../src/client/render/light-detail";
import { LUCKY_PORTAL_LABEL, LUCKY_PORTAL_URL } from "../../src/client/domain/portals";
import {
  BOSS_DEFINITIONS,
  PLAYER_DAMAGE_INVULNERABILITY_MS,
  PLAYER_SPEC,
  PORTAL_DEFINITION,
  WORLD_GEOMETRY,
} from "../../src/client/domain/world-specs";

// A second WebGL page booting in parallel can consume most of Playwright's
// default 30-second budget before the assertions get a chance to run.
test.describe.configure({ timeout: 90_000 });

async function stubRemoteFetchFallbacks(page: Page, body: string): Promise<void> {
  await page.route("https://example.com/**", route => route.fulfill({
    status: 200,
    headers: { "access-control-allow-origin": "*" },
    contentType: "text/html",
    body,
  }));
}

async function signIn(page: Page): Promise<void> {
  const signInButton = page.getByRole("button", { name: "Sign In" });
  await expect(signInButton).toBeVisible({ timeout: 15_000 });
  await signInButton.click();
  await expect(page.locator("#welcomeUrlInput")).toBeVisible();
}

async function startGame(page: Page): Promise<void> {
  await page.addInitScript(key => localStorage.setItem(key, "high"), LIGHT_DETAIL_STORAGE_KEY);
  const fixture = fs.readFileSync(path.resolve("tests/fixtures/page.html"), "utf8");
  await stubRemoteFetchFallbacks(page, fixture);
  await page.route("**/api/fetch?**", (route) => route.fulfill({
    status: 200,
    contentType: "text/html",
    body: fixture,
  }));
  await page.goto("/");

  await expect(page.locator("#welcomeScreen")).toBeVisible({ timeout: 15_000 });
  await signIn(page);
  await page.locator("#welcomeUrlInput").fill("https://example.com/start");
  await page.getByRole("button", { name: "Go" }).click();

  await expect(page.locator("#gameUi")).toBeVisible();
  await expect(page.locator("#gameCanvas canvas")).toBeVisible();
  // The renderer boots (and loads its texture atlas) before the world is
  // generated, so world attributes can lag the first canvas by several
  // seconds. 30s matches the app's own loading boot guard.
  await expect(page.locator("#gameCanvas")).toHaveAttribute("data-rooms", "8", { timeout: 30_000 });
  await expect(page.locator("#gameCanvas")).toHaveAttribute("data-active-monsters", "0");
  await expect(page.locator("#gameCanvas")).toHaveAttribute("data-visited-rooms", "1");
}

async function playerPosition(page: Page): Promise<{ x: number; y: number }> {
  const player = page.locator("#gameCanvas");
  return {
    x: Number(await player.getAttribute("data-player-x")),
    y: Number(await player.getAttribute("data-player-y")),
  };
}

async function alignPlayerToDoor(
  page: Page,
  door: { x: number; y: number },
  direction: string | null,
  extraGap = 20,
): Promise<void> {
  // Start inside the doorway, beyond obstacles in the middle of the room,
  // then walk through the opening. The gap past the player's hitbox and the
  // wall keeps the player clear of the door; tests that need the adjacent
  // room already revealed (the discovery radius is half a segment) shrink it.
  const inset = Math.max(PLAYER_SPEC.hitboxRadii.x, PLAYER_SPEC.hitboxRadii.y) + WORLD_GEOMETRY.wallThickness + extraGap;
  const target = direction === "N" ? { x: door.x, y: door.y + inset }
    : direction === "S" ? { x: door.x, y: door.y - inset }
    : direction === "E" ? { x: door.x - inset, y: door.y + WORLD_GEOMETRY.verticalDoorPassableOffsetY }
    : direction === "W" ? { x: door.x + inset, y: door.y + WORLD_GEOMETRY.verticalDoorPassableOffsetY }
    : null;
  if (!target) throw new Error(`Unknown exit direction: ${direction}`);
  await teleportPlayer(page, target);
  await expect.poll(async () => {
    const position = await playerPosition(page);
    return Math.hypot(position.x - target.x, position.y - target.y);
  }).toBeLessThan(2);
}

async function cameraState(page: Page): Promise<{ x: number; y: number; zoom: number; bossRoomId: number | null } | null> {
  return page.evaluate(() =>
    (window as Window & {
      __webcrawlTest?: { camera: () => { x: number; y: number; zoom: number; bossRoomId: number | null } | null };
    }).__webcrawlTest?.camera() ?? null
  );
}

async function screenPositionFor(page: Page, world: { x: number; y: number }): Promise<{ x: number; y: number }> {
  const bounds = await page.locator("#gameViewport").boundingBox();
  if (!bounds) throw new Error("Game viewport unavailable");
  let camera = await cameraState(page);
  const deadline = Date.now() + 15_000;
  while (!camera && Date.now() < deadline) {
    await page.waitForTimeout(50);
    camera = await cameraState(page);
  }
  if (!camera) throw new Error("Camera unavailable");
  return {
    x: bounds.x + bounds.width / 2 + (world.x - camera.x) * camera.zoom,
    y: bounds.y + bounds.height / 2 + (world.y - camera.y) * camera.zoom,
  };
}

async function teleportPlayer(page: Page, target: { x: number; y: number }): Promise<void> {
  await page.evaluate(({ x, y }) => {
    (window as Window & {
      __webcrawlTest?: { teleportPlayerTo: (nextX: number, nextY: number) => void };
    }).__webcrawlTest?.teleportPlayerTo(x, y);
  }, target);
}

async function setWeaponAmmo(page: Page, ammo: number): Promise<void> {
  await page.evaluate((nextAmmo) => {
    (window as Window & {
      __webcrawlTest?: { setWeaponAmmo: (ammo: number) => void };
    }).__webcrawlTest?.setWeaponAmmo(nextAmmo);
  }, ammo);
}

async function setPlayerInvulnerable(page: Page, enabled: boolean): Promise<void> {
  await page.evaluate((nextEnabled) => {
    (window as Window & {
      __webcrawlTest?: { setPlayerInvulnerable: (value: boolean) => void };
    }).__webcrawlTest?.setPlayerInvulnerable(nextEnabled);
  }, enabled);
}

async function grantCrystals(page: Page, count: number): Promise<void> {
  await page.evaluate((nextCount) => {
    (window as Window & {
      __webcrawlTest?: { grantCrystals: (count: number) => void };
    }).__webcrawlTest?.grantCrystals(nextCount);
  }, count);
}

async function grantEnergy(page: Page, count: number): Promise<void> {
  await page.evaluate((nextCount) => {
    (window as Window & {
      __webcrawlTest?: { grantEnergy: (count: number) => void };
    }).__webcrawlTest?.grantEnergy(nextCount);
  }, count);
}

async function playerHp(page: Page): Promise<number> {
  return page.evaluate(() =>
    (window as Window & { __webcrawlTest?: { playerHp: () => number } }).__webcrawlTest?.playerHp() ?? 0
  );
}

async function damagePlayer(page: Page, amount: number): Promise<void> {
  await page.evaluate((damage) => {
    (window as Window & { __webcrawlTest?: { damagePlayer: (amount: number) => void } }).__webcrawlTest?.damagePlayer(damage);
  }, amount);
}

async function playerFacing(page: Page): Promise<{ x: number; y: number }> {
  return page.evaluate(() =>
    (window as Window & {
      __webcrawlTest?: { playerFacing: () => { x: number; y: number } };
    }).__webcrawlTest?.playerFacing() ?? { x: 0, y: 0 }
  );
}

async function expireCrystalShield(page: Page): Promise<void> {
  await page.evaluate(() => {
    (window as Window & { __webcrawlTest?: { expireCrystalShield: () => void } }).__webcrawlTest?.expireCrystalShield();
  });
}

async function visibleLoot(page: Page): Promise<Array<{ id: string; kind: string; x: number; y: number; ammo: number | null; name: string | null; placement: string | null }>> {
  return page.evaluate(() =>
    (window as Window & {
      __webcrawlTest?: {
        loot: () => Array<{ id: string; kind: string; x: number; y: number; ammo: number | null; name: string | null; placement: string | null }>;
      };
    }).__webcrawlTest?.loot() ?? []
  );
}

async function lastDroppedWeapon(page: Page): Promise<{ id: string; x: number; y: number; ammo: number | null; maxAmmo: number | null; name: string | null; placement: string | null } | null> {
  return page.evaluate(() =>
    (window as Window & {
      __webcrawlTest?: {
        lastDroppedWeapon: () => { id: string; x: number; y: number; ammo: number | null; maxAmmo: number | null; name: string | null; placement: string | null } | null;
      };
    }).__webcrawlTest?.lastDroppedWeapon() ?? null
  );
}

test("shows a GitHub repository badge on the welcome screen", async ({ page }) => {
  await page.goto("/");

  const badge = page.getByRole("link", { name: /view webcrawl on github/i });
  await expect(badge).toBeVisible({ timeout: 15_000 });
  await expect(badge).toHaveAttribute("href", "https://github.com/Idorobots/WebCrawl");
  await expect(badge).toHaveAttribute("target", "_blank");
  await expect(badge).toHaveAttribute("rel", "noopener noreferrer");

  const bounds = await badge.boundingBox();
  const viewport = page.viewportSize();
  expect(bounds).not.toBeNull();
  expect(viewport).not.toBeNull();
  expect(bounds!.x + bounds!.width).toBeGreaterThan(viewport!.width - 80);
  expect(bounds!.y).toBeLessThan(20);
});

test("starts a lucky crawl from Wikipedia's random page", async ({ page }) => {
  const fixture = fs.readFileSync(path.resolve("tests/fixtures/page.html"), "utf8");
  await page.addInitScript(() => {
    Math.random = () => 0;
  });
  await page.route("https://en.wikipedia.org/**", route => route.abort());
  await page.route("https://en.wikipedia.org/w/api.php**", route => route.fulfill({
    status: 200,
    headers: { "access-control-allow-origin": "*" },
    contentType: "application/json",
    body: JSON.stringify({ query: { random: [{ id: 1, ns: 0, title: "Example article" }] } }),
  }));
  await page.route("**/api/fetch?**", route => route.fulfill({
    status: 200,
    headers: { "x-webcrawl-final-url": "https://en.wikipedia.org/wiki/Example_article" },
    contentType: "text/html",
    body: fixture,
  }));
  await page.goto("/");
  await signIn(page);

  await page.getByRole("button", { name: "I'm feeling lucky" }).click();

  await expect(page.locator("#gameCanvas canvas")).toBeVisible();
  await expect(page.locator("#urlBarText")).toHaveText("https://en.wikipedia.org/wiki/Example_article", { timeout: 30_000 });
});

test("starts a lucky crawl from a Hacker News top story", async ({ page }) => {
  const fixture = fs.readFileSync(path.resolve("tests/fixtures/page.html"), "utf8");
  await page.addInitScript(() => {
    Math.random = () => 0.75;
  });
  await page.route("https://hacker-news.firebaseio.com/v0/topstories.json", route => route.fulfill({
    status: 200,
    headers: { "access-control-allow-origin": "*" },
    contentType: "application/json",
    body: JSON.stringify([101, 202]),
  }));
  await page.route("https://hacker-news.firebaseio.com/v0/item/202.json", route => route.fulfill({
    status: 200,
    headers: { "access-control-allow-origin": "*" },
    contentType: "application/json",
    body: JSON.stringify({ url: "https://example.com/lucky" }),
  }));
  await page.route("https://example.com/lucky", route => route.fulfill({
    status: 200,
    headers: { "access-control-allow-origin": "*" },
    contentType: "text/html",
    body: fixture,
  }));
  await page.goto("/");
  await signIn(page);

  await page.getByRole("button", { name: "I'm feeling lucky" }).click();

  await expect(page.locator("#gameCanvas canvas")).toBeVisible();
  await expect(page.locator("#urlBarText")).toHaveText("https://example.com/lucky", { timeout: 30_000 });
});

test("starts a crawl and renders a playable floor", async ({ page }) => {
  const failedAssets: string[] = [];
  page.on("response", response => {
    if (response.url().includes("/assets/") && response.status() >= 400) {
      failedAssets.push(`${response.status()} ${response.url()}`);
    }
  });
  await startGame(page);
  await expect(page.locator("#gameCanvas")).toHaveAttribute("data-debug-mode", "false");
  await expect(page.locator("#gameCanvas")).toHaveAttribute("data-player-max-hp", String(PLAYER_SPEC.maxHp));
  expect(await playerHp(page)).toBe(PLAYER_SPEC.maxHp);
  await expect.poll(() => page.locator("#playerHudPortrait").evaluate(image =>
    (image as HTMLImageElement).naturalWidth
  ), { timeout: 15_000 }).toBeGreaterThan(0);
  expect(failedAssets).toEqual([]);
  await expect(page.locator("#gameCanvas")).toHaveAttribute("data-active-portals", "1");
  await expect(page.locator("#gameViewport")).toHaveCSS("cursor", "crosshair");
  await expect(page.locator("#rightHud")).toBeVisible();
  await expect(page.locator("#rightHud")).toContainText("FLOOR 1");
  const minimap = page.locator("#sideMinimapCanvas");
  await expect(minimap).toBeVisible();
  await expect.poll(() => minimap.evaluate(canvas => (canvas as HTMLCanvasElement).width), {
    timeout: 15_000,
  }).toBeGreaterThan(1);
  await page.keyboard.press("m");
  await expect(page.locator('[role="dialog"][aria-label*="map" i]')).toHaveCount(0);
  await expect(minimap).toBeVisible();
});

test("shows a circular full-floor minimap with a separate centered floor panel on desktop and mobile", async ({ page }) => {
  await startGame(page);
  for (const viewport of [{ width: 1280, height: 900 }, { width: 390, height: 720 }]) {
    await page.setViewportSize(viewport);
    await expect(page.locator("#rightHud")).not.toHaveClass(/minimap-hidden/);
    const canvas = page.locator("#sideMinimapCanvas");
    const panel = page.locator(".minimap-panel");
    const label = page.locator(".minimap-floor-panel");
    await expect(label).toBeVisible();
    await expect(label).toHaveText("FLOOR 1");
    await expect(canvas).toHaveCSS("border-radius", "50%");
    await expect(panel).toHaveCSS("border-radius", "50%");
    await expect(panel).toHaveCSS("overflow", "hidden");
    await expect(panel).toHaveCSS("opacity", "0.5");
    const panelBounds = (await panel.boundingBox())!;
    expect(Math.abs(panelBounds.width - panelBounds.height)).toBeLessThan(1);
    const mapBounds = (await canvas.boundingBox())!;
    const labelBounds = (await label.boundingBox())!;
    expect(Math.abs(mapBounds.width - mapBounds.height)).toBeLessThan(1);
    expect(labelBounds.y + labelBounds.height).toBeLessThan(mapBounds.y);
    expect(Math.abs(labelBounds.x + labelBounds.width / 2 - mapBounds.x - mapBounds.width / 2)).toBeLessThan(1);
    await expect.poll(() => canvas.evaluate(element => {
      const map = element as HTMLCanvasElement;
      return map.width / map.clientWidth;
    })).toBeCloseTo(Math.min(2, await page.evaluate(() => devicePixelRatio)), 1);
    const pixels = await canvas.evaluate(element => {
      const map = element as HTMLCanvasElement;
      const context = map.getContext("2d")!;
      return {
        cornerAlpha: context.getImageData(0, 0, 1, 1).data[3],
        backgroundAlpha: context.getImageData(Math.floor(map.width / 2), 3, 1, 1).data[3],
        centerAlpha: context.getImageData(Math.floor(map.width / 2), Math.floor(map.height / 2), 1, 1).data[3],
      };
    });
    expect(pixels.cornerAlpha).toBe(0);
    // Compose solid map elements first; CSS applies translucency to the whole panel.
    expect(pixels.backgroundAlpha).toBe(255);
    expect(pixels.centerAlpha).toBe(255);
  }
});

test("updates the precise minimap player marker while moving inside an already revealed room", async ({ page }) => {
  await startGame(page);
  const markerPosition = () => page.locator("#sideMinimapCanvas").evaluate(element => {
    const map = element as HTMLCanvasElement;
    const pixels = map.getContext("2d")!.getImageData(0, 0, map.width, map.height).data;
    let x = 0, y = 0, count = 0;
    for (let index = 0; index < pixels.length; index += 4) {
      if (pixels[index]! < 245 || pixels[index + 1]! < 245 || pixels[index + 2]! < 245 || pixels[index + 3]! < 200) continue;
      const pixel = index / 4;
      x += pixel % map.width;
      y += Math.floor(pixel / map.width);
      count++;
    }
    return count ? { x: x / count, y: y / count } : null;
  });
  await expect.poll(markerPosition).not.toBeNull();
  const before = (await markerPosition())!;
  const playerBefore = await playerPosition(page);
  await teleportPlayer(page, { x: playerBefore.x + 64, y: playerBefore.y });
  await expect.poll(async () => (await playerPosition(page)).x).toBeCloseTo(playerBefore.x + 64, 0);
  await expect(page.locator("#gameCanvas")).toHaveAttribute("data-visited-rooms", "1");
  await expect.poll(async () => (await markerPosition())?.x ?? before.x).toBeGreaterThan(before.x + 1);
  const after = (await markerPosition())!;
  expect(Math.abs(after.y - before.y)).toBeLessThan(1);
});

test("briefly lights the starting up portal without enabling travel", async ({ page }) => {
  await page.addInitScript(() => {
    const snapshots: Array<{ state: string; texture: string | null; enabled: boolean; time: number }> = [];
    const turnOffFrames: string[] = [];
    (window as Window & { __portalIntroSnapshots?: typeof snapshots }).__portalIntroSnapshots = snapshots;
    (window as Window & { __portalTurnOffFrames?: typeof turnOffFrames }).__portalTurnOffFrames = turnOffFrames;
    new MutationObserver(() => {
      const state = document.querySelector<HTMLElement>("#gameCanvas")?.dataset.portalIntro;
      if (state !== "true" && state !== "false") return;
      const portal = (window as Window & {
        __webcrawlTest?: { stairs: () => Array<{ type: string; x: number; y: number; enabled: boolean }> };
      }).__webcrawlTest?.stairs().find(stair => stair.type === "up");
      if (!portal) return;
      const scene = (window as Window & {
        __webcrawlScene?: { children: { list: Array<{
          x: number; y: number; list?: Array<{
            name: string; texture?: { key: string }; on?: (event: string, callback: () => void) => void;
          }>;
        }> } };
      }).__webcrawlScene;
      const container = scene?.children.list.find(item => item.x === portal.x && item.y === portal.y &&
        item.list?.some(child => child.name === "sprite" && child.texture?.key.includes("portal_up_")));
      const sprite = container?.list?.find(child => child.name === "sprite");
      if (state === "false" && sprite?.texture && sprite.on) {
        turnOffFrames.push(sprite.texture.key);
        sprite.on("animationupdate", () => {
          if (sprite.texture) turnOffFrames.push(sprite.texture.key);
        });
        sprite.on("animationcomplete", () => {
          if (sprite.texture && turnOffFrames.at(-1) !== sprite.texture.key) turnOffFrames.push(sprite.texture.key);
        });
      }
      snapshots.push({
        state,
        texture: sprite?.texture?.key ?? null,
        enabled: portal.enabled,
        time: performance.now(),
      });
    }).observe(document, { subtree: true, attributes: true, attributeFilter: ["data-portal-intro"] });
  });

  await startGame(page);
  await expect(page.locator("#gameCanvas")).toHaveAttribute("data-portal-intro", "false");
  const snapshots = await page.evaluate(() =>
    (window as Window & { __portalIntroSnapshots?: Array<{
      state: string; texture: string | null; enabled: boolean; time: number;
    }> }).__portalIntroSnapshots ?? []
  );
  expect(snapshots.map(snapshot => snapshot.state)).toEqual(["true", "false"]);
  expect(snapshots[0]?.texture).toContain("portal_up_active.png");
  expect(snapshots[0]?.enabled).toBe(false);
  expect(snapshots[1]!.time - snapshots[0]!.time).toBeGreaterThanOrEqual(1_950);
  await expect.poll(() => page.evaluate(() =>
    (window as Window & { __portalTurnOffFrames?: string[] }).__portalTurnOffFrames ?? []
  ), { timeout: 15_000 }).toHaveLength(4);
  const frames = await page.evaluate(() =>
    (window as Window & { __portalTurnOffFrames?: string[] }).__portalTurnOffFrames ?? []
  );
  expect(frames.map(frame => frame.split("/").pop())).toEqual([
    "portal_up_active.png", "portal_up_activation_02.png",
    "portal_up_activation_01.png", "portal_up_inactive.png",
  ]);
  await expect.poll(() => page.evaluate(() => {
    const scene = (window as Window & {
      __webcrawlScene?: { children: { list: Array<{
        list?: Array<{ name: string; texture?: { key: string } }>;
      }> } };
    }).__webcrawlScene;
    return scene?.children.list.flatMap(container => container.list ?? [])
      .find(child => child.name === "sprite" && child.texture?.key.includes("portal_up_"))?.texture?.key ?? null;
  })).toContain("portal_up_inactive.png");
});

test("sounds the portal warning only on the first floor of a run", async ({ page }) => {
  test.setTimeout(120_000);
  await page.addInitScript(() => {
    const calls: Array<{ time: number; intro: string | undefined }> = [];
    const transitions: Array<{ state: string; time: number }> = [];
    (window as Window & { __portalShutdownSounds?: typeof calls }).__portalShutdownSounds = calls;
    (window as Window & { __portalIntroTransitions?: typeof transitions }).__portalIntroTransitions = transitions;
    new MutationObserver(() => {
      const state = document.querySelector<HTMLElement>("#gameCanvas")?.dataset.portalIntro;
      if (state === "true" || state === "false") transitions.push({ state, time: performance.now() });
    }).observe(document, { subtree: true, attributes: true, attributeFilter: ["data-portal-intro"] });
    Object.defineProperty(window, "__webcrawlScene", {
      configurable: true,
      set(scene: { sound: { add: (key: string, ...args: unknown[]) => unknown } }) {
        Object.defineProperty(window, "__webcrawlScene", { configurable: true, writable: true, value: scene });
        const sound = scene.sound;
        const add = sound.add.bind(sound);
        sound.add = (key, ...args) => {
          if (key === "sfx-portal-shutdown") {
            calls.push({
              time: performance.now(),
              intro: document.querySelector<HTMLElement>("#gameCanvas")?.dataset.portalIntro,
            });
          }
          return add(key, ...args);
        };
      },
    });
  });
  await startGame(page);
  const game = page.locator("#gameCanvas");
  const soundCount = () => page.evaluate(() =>
    (window as Window & { __portalShutdownSounds?: Array<{ time: number }> }).__portalShutdownSounds?.length ?? 0
  );
  await expect.poll(soundCount).toBe(1);
  const firstSound = await page.evaluate(() => {
    const state = window as Window & {
      __portalShutdownSounds?: Array<{ time: number; intro: string | undefined }>;
      __portalIntroTransitions?: Array<{ state: string; time: number }>;
    };
    return {
      sound: state.__portalShutdownSounds?.[0],
      startedAt: state.__portalIntroTransitions?.find(transition => transition.state === "true")?.time,
    };
  });
  expect(firstSound.sound?.intro).toBe("true");
  expect(firstSound.sound!.time - firstSound.startedAt!).toBeGreaterThanOrEqual(900);

  await page.evaluate(() => {
    void (window as Window & { __webcrawlTest?: { navigate: (url: string) => Promise<void> } })
      .__webcrawlTest?.navigate("https://example.com/next");
  });
  await expect(game).toHaveAttribute("data-floor", "2", { timeout: 20_000 });
  await expect(game).toHaveAttribute("data-portal-intro", "false", { timeout: 10_000 });
  await page.evaluate(() => {
    void (window as Window & { __webcrawlTest?: { goBack: () => Promise<void> } })
      .__webcrawlTest?.goBack();
  });
  await expect(game).toHaveAttribute("data-floor", "1", { timeout: 20_000 });
  await expect(game).toHaveAttribute("data-portal-intro", "false", { timeout: 10_000 });
  expect(await soundCount()).toBe(1);
  expect(await page.evaluate(() =>
    (window as Window & { __portalIntroTransitions?: Array<{ state: string }> })
      .__portalIntroTransitions?.map(transition => transition.state) ?? []
  )).toEqual(["true", "false", "true", "false", "true", "false"]);
});

test("announces down-portal access once per level, including revisits and cancelled announcements", async ({ page }) => {
  test.setTimeout(120_000);
  await page.addInitScript(() => {
    const floors: Array<string | undefined> = [];
    (window as Window & { __portalAccessFloors?: typeof floors }).__portalAccessFloors = floors;
    Object.defineProperty(window, "__webcrawlScene", {
      configurable: true,
      set(scene: { sound: { add: (key: string, ...args: unknown[]) => unknown } }) {
        Object.defineProperty(window, "__webcrawlScene", { configurable: true, writable: true, value: scene });
        const add = scene.sound.add.bind(scene.sound);
        scene.sound.add = (key, ...args) => {
          if (key === "sfx-portal-activation") {
            floors.push(document.querySelector<HTMLElement>("#gameCanvas")?.dataset.floor);
          }
          return add(key, ...args);
        };
      },
    });
  });
  await startGame(page);
  const game = page.locator("#gameCanvas");
  const announcements = () => page.evaluate(() =>
    (window as Window & { __portalAccessFloors?: Array<string | undefined> }).__portalAccessFloors ?? []
  );
  const clearFloor = () => page.evaluate(() => {
    const api = (window as Window & { __webcrawlTest?: {
      setPlayerInvulnerable: (enabled: boolean) => void;
      defeatAllMonsters: () => void;
    } }).__webcrawlTest;
    api?.setPlayerInvulnerable(true);
    api?.defeatAllMonsters();
  });
  const nextFloor = () => page.evaluate(() =>
    (window as Window & { __webcrawlTest?: { navigate: (url: string) => Promise<void> } })
      .__webcrawlTest?.navigate("https://example.com/next")
  );
  const previousFloor = () => page.evaluate(() =>
    (window as Window & { __webcrawlTest?: { goBack: () => Promise<void> } })
      .__webcrawlTest?.goBack()
  );

  // Leaving before the delay expires must not consume floor one's announcement.
  await clearFloor();
  await nextFloor();
  await expect(game).toHaveAttribute("data-floor", "2");
  await expect(game).toHaveAttribute("data-portal-intro", "false");
  const portals = await page.evaluate(() =>
    (window as Window & { __webcrawlTest?: {
      stairs: () => Array<{ type: string; enabled: boolean }>;
    } }).__webcrawlTest?.stairs() ?? []
  );
  expect(portals.find(portal => portal.type === "up")?.enabled).toBe(true);
  const downPortals = portals.filter(portal => portal.type === "down");
  expect(downPortals.length).toBeGreaterThan(0);
  expect(downPortals.every(portal => !portal.enabled)).toBe(true);
  // An available return portal must stay silent past the activation delay.
  await page.waitForTimeout(1_200);
  expect(await announcements()).toEqual([]);

  await previousFloor();
  await expect(game).toHaveAttribute("data-floor", "1");
  await expect.poll(announcements).toEqual(["1"]);

  await nextFloor();
  await expect(game).toHaveAttribute("data-floor", "2");
  await clearFloor();
  await expect.poll(announcements).toEqual(["1", "2"]);

  await previousFloor();
  await expect(game).toHaveAttribute("data-floor", "1");
  await expect(game).toHaveAttribute("data-portal-intro", "false");
  expect(await announcements()).toEqual(["1", "2"]);
  await nextFloor();
  await expect(game).toHaveAttribute("data-floor", "2");
  await expect(game).toHaveAttribute("data-portal-intro", "false");
  expect(await announcements()).toEqual(["1", "2"]);
});

test("loads the server-hosted three-room test level", async ({ page }) => {
  const levelUrl = "http://127.0.0.1:3000/test-level.html";
  await page.goto("/");
  await signIn(page);
  await page.locator("#welcomeUrlInput").fill(levelUrl);
  await page.getByRole("button", { name: "Go" }).click();

  await expect(page.locator("#gameCanvas")).toHaveAttribute("data-rooms", "3", { timeout: 30_000 });
  const links = await page.evaluate(() =>
    (window as Window & { __webcrawlTest?: { stairs: () => Array<{ type: string; url: string | null }> } })
      .__webcrawlTest?.stairs().filter(stair => stair.type === "down").map(stair => stair.url) ?? []
  );
  expect(links).toEqual([`${levelUrl}?path=left`, `${levelUrl}?path=right`]);
});

test("uses the build-time VITE_DEBUG flag for starting HP", async ({ page }) => {
  await startGame(page);
  const game = page.locator("#gameCanvas");
  const debug = process.env.VITE_DEBUG === "true";
  const maxHp = debug ? 1_000 : PLAYER_SPEC.maxHp;
  await expect(game).toHaveAttribute("data-debug-mode", String(debug));
  await expect(game).toHaveAttribute("data-player-max-hp", String(maxHp));
  await expect(game).toHaveAttribute("data-player-hp", String(maxHp));
  expect(await playerHp(page)).toBe(maxHp);
});

test("reports the configured collision-debug state", async ({ page }) => {
  await startGame(page);
  const canvas = page.locator("#gameCanvas");
  await expect(canvas).toHaveAttribute(
    "data-debug-hitboxes",
    process.env.VITE_DEBUG_HITBOXES === "true" ? "true" : "false",
  );
  if (process.env.VITE_DEBUG_HITBOXES === "true") {
    await expect.poll(async () => Number(await canvas.getAttribute("data-debug-wall-regions")))
      .toBeGreaterThan(0);
  }
});

test("renders ambient lighting and aims the elliptical flashlight at the cursor", async ({ page }) => {
  test.setTimeout(90_000);
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  page.on("console", message => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  await startGame(page);
  await page.waitForTimeout(100);
  expect(pageErrors).toEqual([]);
  expect(consoleErrors).toEqual([]);
  const game = page.locator("#gameCanvas");
  await expect(game).toHaveAttribute("data-lighting-mode", "webgl", { timeout: 15_000 });
  await expect(game).toHaveAttribute("data-ambient-light", "07121c");
  await expect(game).toHaveAttribute("data-aura-mode", "light2d");
  await expect(game).toHaveAttribute("data-aura-flicker", "false");
  await expect(game).toHaveAttribute("data-max-lights", "4");
  await expect(game).toHaveAttribute("data-portal-down-aura-color", "ff4dff");
  await expect(game).toHaveAttribute("data-portal-up-aura-color", "4da6ff");
  await expect(game).toHaveAttribute("data-bullet-glow-mode", "batched-light2d");
  await expect(game).toHaveAttribute("data-bullet-shape", "bar");
  await expect(game).toHaveAttribute("data-flicker-mode", "occasional-burst-35ms");
  await expect(game).toHaveAttribute("data-flashlight-color", "ffffff");
  await expect(game).toHaveAttribute("data-flashlight-radius-scale", "0.8");
  await expect(game).toHaveAttribute("data-player-light", "true");
  await expect(game).toHaveAttribute("data-visited-rooms", "1");
  await expect.poll(async () => Number(await game.getAttribute("data-room-lights"))).toBe(1);
  const roomIntensities = (await game.getAttribute("data-room-light-intensities") ?? "").split(",");
  expect(new Set(roomIntensities).size).toBeGreaterThan(1);
  expect(Number(await game.getAttribute("data-full-room-lights"))).toBeGreaterThanOrEqual(roomIntensities.length / 2);
  expect(Number(await game.getAttribute("data-root-room-light-intensity"))).toBeGreaterThanOrEqual(0.8);
  const roomRadii = (await game.getAttribute("data-room-light-radii") ?? "").split(",").map(Number);
  expect(Math.max(...roomRadii) / Math.min(...roomRadii)).toBeGreaterThan(1.5);
  await expect.poll(async () => Number(await game.getAttribute("data-pickup-auras"))).toBeGreaterThan(0);
  await expect.poll(async () => Number(await game.getAttribute("data-scenery-shadows"))).toBeGreaterThan(0);

  const position = await playerPosition(page);
  const viewport = await page.locator("#gameViewport").boundingBox();
  if (!viewport) throw new Error("Game viewport unavailable");
  const nearAim = await screenPositionFor(page, { x: position.x + 36, y: position.y });
  await page.mouse.move(nearAim.x, nearAim.y);
  await expect(game).toHaveAttribute("data-flashlight-active", "true");
  const nearMajorRadius = Number(await game.getAttribute("data-flashlight-major-radius"));
  const nearMinorRadius = Number(await game.getAttribute("data-flashlight-minor-radius"));
  expect(nearMinorRadius / nearMajorRadius).toBeGreaterThan(0.85);
  await page.mouse.move(viewport.x + viewport.width * 0.75, viewport.y + viewport.height * 0.4);
  await expect(game).toHaveAttribute("data-flashlight-active", "true");
  await expect.poll(async () => Number(await game.getAttribute("data-flashlight-target-x"))).toBeGreaterThan(position.x);
  expect(Number(await game.getAttribute("data-flashlight-major-radius"))).toBeGreaterThan(190);

  const movedEffect = await page.evaluate(() => {
    const host = document.querySelector<HTMLElement>("#gameCanvas")!;
    const api = (window as Window & {
      __webcrawlTest?: {
        damagePlayer: (amount: number) => void;
        spawnHealingEffect: () => void;
        teleportPlayerTo: (x: number, y: number) => void;
      };
    }).__webcrawlTest;
    api?.damagePlayer(1);
    const effectLights = Number(host.dataset.effectLights);
    api?.spawnHealingEffect();
    const lastEffect = host.dataset.lastEffect;
    const effectSpriteMode = host.dataset.effectSpriteMode;
    const followingEffects = host.dataset.followingEffects;
    const beforeX = Number(host.dataset.playerX);
    const beforeY = Number(host.dataset.playerY);
    api?.teleportPlayerTo(beforeX + 4, beforeY);
    return {
      effectLights,
      lastEffect,
      effectSpriteMode,
      followingEffects,
      beforeX,
      playerX: Number(host.dataset.playerX),
      playerY: Number(host.dataset.playerY),
      effectX: Number(host.dataset.followingEffectX),
      effectY: Number(host.dataset.followingEffectY),
    };
  });
  expect(movedEffect.effectLights).toBeGreaterThan(0);
  expect(movedEffect.lastEffect).toMatch(/effects\/healing\/frame_01\.png$/);
  expect(movedEffect.effectSpriteMode).toBe("emissive");
  expect(movedEffect.followingEffects).toBe("1");
  expect(movedEffect.playerX).toBeGreaterThan(movedEffect.beforeX);
  expect(movedEffect.effectX).toBe(movedEffect.playerX);
  expect(movedEffect.effectY).toBe(movedEffect.playerY);

  await setPlayerInvulnerable(page, true);
  const direction = await game.getAttribute("data-first-exit");
  const door = {
    x: Number(await game.getAttribute("data-first-door-x")),
    y: Number(await game.getAttribute("data-first-door-y")),
  };
  await alignPlayerToDoor(page, door, direction);
  const key = { N: "ArrowUp", E: "ArrowRight", S: "ArrowDown", W: "ArrowLeft" }[direction ?? "N"] ?? "ArrowUp";
  await page.keyboard.down(key);
  try {
    await expect.poll(async () => Number(await game.getAttribute("data-visited-rooms")), {
      timeout: 15_000,
    }).toBeGreaterThanOrEqual(2);
    await expect.poll(async () => Number(await game.getAttribute("data-room-lights")), {
      timeout: 15_000,
    }).toBeGreaterThanOrEqual(2);
  } finally {
    await page.keyboard.up(key);
  }
});

test("uses crystals for temporary invulnerability without counting supplies as score loot", async ({ page }) => {
  await startGame(page);
  const game = page.locator("#gameCanvas");
  await expect(page.locator("#creditCount")).toHaveText("0");
  await expect(page.locator("#crystalCount")).toHaveText("0");
  await expect(game).toHaveAttribute("data-cores", "0");
  await expect(game).toHaveAttribute("data-energy", "0");
  await expect(game).toHaveAttribute("data-energy-loot", "0");
  await expect(game).toHaveAttribute("data-medkits", "0");
  await expect(page.locator(".loot-status-card > .loot-slot")).toHaveCount(2);

  await grantCrystals(page, 2);
  await expect(page.locator("#crystalCount")).toHaveText("2");
  await expect(game).toHaveAttribute("data-crystals", "2");

  await page.keyboard.press("Space");
  await expect(page.locator("#crystalCount")).toHaveText("1");
  await expect(game).toHaveAttribute("data-player-invulnerable", "true");
  await expect(game).toHaveAttribute("data-player-protection-tinted", "true");

  const protectedHp = await playerHp(page);
  await damagePlayer(page, 3);
  expect(await playerHp(page)).toBe(protectedHp);

  await page.keyboard.press("Space");
  await expect(page.locator("#crystalCount")).toHaveText("0");
  await expireCrystalShield(page);
  await expect(game).toHaveAttribute("data-player-invulnerable", "false");
  await damagePlayer(page, 3);
  expect(await playerHp(page)).toBe(protectedHp - 3);
});

test("ignores repeated damage for 200ms after taking a hit", async ({ page }) => {
  await startGame(page);
  const initialHp = await playerHp(page);

  // Both hits must land inside one evaluate: the first damage spawns an
  // effect light, which makes Phaser recompile its light pipeline and can
  // stall the main thread past the 200ms window between CDP roundtrips.
  const hpAfterBurst = await page.evaluate((initial) => {
    const api = (window as Window & {
      __webcrawlTest?: { damagePlayer: (amount: number) => void; playerHp: () => number };
    }).__webcrawlTest;
    api?.damagePlayer(2);
    api?.damagePlayer(2);
    return api?.playerHp() ?? initial;
  }, initialHp);
  expect(hpAfterBurst).toBe(initialHp - 2);

  await page.waitForTimeout(PLAYER_DAMAGE_INVULNERABILITY_MS + 50);
  await damagePlayer(page, 2);
  expect(await playerHp(page)).toBe(initialHp - 4);
});

test("charges energy and launches an invulnerable energy dash with right click", async ({ page }) => {
  await startGame(page);
  const game = page.locator("#gameCanvas");
  await grantEnergy(page, 5);
  await expect(game).toHaveAttribute("data-energy", "5");
  await expect(page.locator("#hudEnergyFill")).toHaveAttribute("style", /width: 50%/);
  await expect(game).toHaveAttribute("data-energy-loot", "0");

  const before = await playerPosition(page);
  const aim = await screenPositionFor(page, { x: before.x + 120, y: before.y });
  await page.mouse.move(aim.x, aim.y);
  await page.mouse.down({ button: "right" });
  await expect.poll(async () => await game.getAttribute("data-player-dashing"), {
    timeout: 3_000,
    intervals: [15],
  }).toBe("true");
  await page.mouse.up({ button: "right" });

  await expect.poll(async () => game.getAttribute("data-player-dashing"), {
    timeout: 5_000,
    intervals: [50],
  }).toBe("false");
  await expect.poll(async () => {
    const position = await playerPosition(page);
    return position.x - before.x;
  }, { timeout: 5_000, intervals: [50] }).toBeGreaterThan(10);
  await expect(page.locator("#hudEnergyFill")).toHaveAttribute("style", /width: 0%/);
  await expect(game).toHaveAttribute("data-energy", "0");
});

test("a full energy meter shines and a single charge can launch a dash", async ({ page }) => {
  await startGame(page);
  const game = page.locator("#gameCanvas");
  await grantEnergy(page, 15);
  await expect(game).toHaveAttribute("data-energy", "10");
  await expect(page.locator("#hudEnergyFill")).toHaveAttribute("style", /width: 100%/);
  await expect(page.locator(".energy-track.is-full")).toHaveCount(2);
  expect(await page.locator("#hudEnergyFill").evaluate(element =>
    getComputedStyle(element, "::after").animationName
  )).toBe("energyShine");

  await grantEnergy(page, -9);
  await expect(page.locator(".energy-track.is-full")).toHaveCount(0);
  await expect(page.locator("#hudEnergyFill")).toHaveAttribute("style", /width: 10%/);
  const before = await playerPosition(page);
  const aim = await screenPositionFor(page, { x: before.x + 120, y: before.y });
  await page.mouse.move(aim.x, aim.y);
  await page.mouse.click(aim.x, aim.y, { button: "right" });
  await expect(game).toHaveAttribute("data-energy", "0");
  await expect.poll(async () => (await playerPosition(page)).x, { timeout: 5_000 }).not.toBe(before.x);
});

test("restores the previous floor from its snapshot without re-fetching it", async ({ page }) => {
  await startGame(page);
  const game = page.locator("#gameCanvas");
  await expect(game).toHaveAttribute("data-floor", "1");
  const startRooms = await game.getAttribute("data-rooms");

  await page.evaluate(() => {
    void (window as Window & {
      __webcrawlTest?: { navigate: (url: string) => Promise<void> };
    }).__webcrawlTest?.navigate("https://example.com/next");
  });
  await expect(game).toHaveAttribute("data-floor", "2");

  // The previous floor must not be re-fetched when going back: if the game
  // tries to reload it, this route aborts and the level load fails.
  await page.route("**/api/fetch?*", route => route.abort());
  await page.route("https://example.com/**", route => route.abort());

  await page.evaluate(() => {
    void (window as Window & {
      __webcrawlTest?: { goBack: () => Promise<void> };
    }).__webcrawlTest?.goBack();
  });
  await expect(game).toHaveAttribute("data-floor", "1", { timeout: 10_000 });
  await expect(game).toHaveAttribute("data-rooms", startRooms ?? "");
  await expect(game).toHaveAttribute("data-visited-rooms", "1");

  // Descending into the same page again must reuse its stored level too.
  await page.evaluate(() => {
    void (window as Window & {
      __webcrawlTest?: { navigate: (url: string) => Promise<void> };
    }).__webcrawlTest?.navigate("https://example.com/next");
  });
  await expect(game).toHaveAttribute("data-floor", "2", { timeout: 10_000 });
});

test("spawns beside an enabled up portal and returns without clearing the floor", async ({ page }) => {
  test.setTimeout(90_000);
  await startGame(page);
  const game = page.locator("#gameCanvas");
  const position = await playerPosition(page);
  const aim = await screenPositionFor(page, { x: position.x + 120, y: position.y });
  await page.mouse.move(aim.x, aim.y);
  await expect(game).toHaveAttribute("data-flashlight-active", "true");
  await page.evaluate(() => {
    void (window as Window & {
      __webcrawlTest?: { navigate: (url: string) => Promise<void> };
    }).__webcrawlTest?.navigate("https://example.com/next");
  });
  await expect(game).toHaveAttribute("data-floor", "2");
  await expect(game).toHaveAttribute("data-flashlight-active", "true");

  const state = await page.evaluate(() => {
    const testApi = (window as Window & {
      __webcrawlTest?: {
        stairs: () => Array<{ id: string; type: "up" | "down"; x: number; y: number; enabled: boolean }>;
        portalContacts: () => string[];
      };
    }).__webcrawlTest;
    return {
      stairs: testApi?.stairs() ?? [],
      contacts: testApi?.portalContacts() ?? [],
    };
  });
  const entryPortal = state.stairs.find(stair => stair.type === "up");
  if (!entryPortal) throw new Error("Expected an up portal on floor two");

  expect(await playerPosition(page)).toEqual({
    x: Math.round(entryPortal.x + PORTAL_DEFINITION.spawnOffset.x),
    y: Math.round(entryPortal.y + PORTAL_DEFINITION.spawnOffset.y),
  });
  expect(state.contacts).not.toContain(entryPortal.id);
  expect(entryPortal.enabled).toBe(true);
  expect(state.stairs.some(stair => stair.type === "down" && !stair.enabled)).toBe(true);
  await page.waitForTimeout(500);
  await expect(game).toHaveAttribute("data-floor", "2");

  await page.keyboard.down("ArrowUp");
  try {
    await expect(game).toHaveAttribute("data-floor", "1", { timeout: 10_000 });
  } finally {
    await page.keyboard.up("ArrowUp");
  }
  expect(await page.evaluate(() =>
    (window as Window & { __webcrawlTest?: {
      stairs: () => Array<{ type: string; enabled: boolean }>;
    } }).__webcrawlTest?.stairs().find(stair => stair.type === "up")?.enabled
  )).toBe(false);
});

test("previews portal URLs by proximity even before portals are active", async ({ page }) => {
  test.setTimeout(90_000);
  await startGame(page);
  const preview = page.locator("#portalPreview");
  const previewUrl = page.locator("#portalPreviewUrl");
  const game = page.locator("#gameCanvas");
  const start = await playerPosition(page);
  const firstFloorStairs = await page.evaluate(() =>
    (window as Window & { __webcrawlTest?: {
      stairs: () => Array<{ type: string; x: number; y: number; url: string | null; enabled: boolean }>;
    } }).__webcrawlTest?.stairs() ?? []
  );
  const firstDown = firstFloorStairs.find(stair => stair.type === "down");
  if (!firstDown) throw new Error("Expected a down portal on floor one");
  expect(firstDown.enabled).toBe(false);
  await expect(preview).toBeHidden();

  await teleportPlayer(page, { x: firstDown.x, y: firstDown.y + 40 });
  await expect(previewUrl).toHaveText(firstDown.url!);
  await expect(preview).toBeVisible();
  await expect(game).toHaveAttribute("data-floor", "1");
  await teleportPlayer(page, start);
  await expect(preview).toBeHidden();

  await page.evaluate(() => {
    void (window as Window & { __webcrawlTest?: { navigate: (url: string) => Promise<void> } })
      .__webcrawlTest?.navigate("https://example.com/next");
  });
  await expect(game).toHaveAttribute("data-floor", "2");
  const secondFloorStairs = await page.evaluate(() =>
    (window as Window & { __webcrawlTest?: {
      stairs: () => Array<{ type: string; x: number; y: number; url: string | null; enabled: boolean }>;
    } }).__webcrawlTest?.stairs() ?? []
  );
  const up = secondFloorStairs.find(stair => stair.type === "up");
  if (!up) throw new Error("Expected an up portal on floor two");
  expect(up.enabled).toBe(true);
  expect(up.url).toBe("https://example.com/start");
  await expect(previewUrl).toHaveText(up.url!);
  await expect(game).toHaveAttribute("data-floor", "2");
});

test("keeps the Phaser viewport playable on mobile", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 720 });
  await startGame(page);
  await expect(page.locator("#rightHud")).toBeVisible();
  await expect(page.locator("#topBarStats")).toBeVisible();
  await expect(page.locator("#urlBar")).toBeHidden();
  await expect(page.locator("#bottomHud")).toBeHidden();
  const bounds = await page.locator("#gameViewport").boundingBox();
  expect(bounds?.width).toBeGreaterThanOrEqual(390);
  expect(bounds?.height).toBeGreaterThan(500);
});

test("fits the welcome prompt on mobile portrait and landscape", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await signIn(page);

  const panel = page.locator("#promptLayout .welcome-panel");
  await expect(panel).toBeVisible();
  await expect(page.locator("#promptLayout .welcome-header-dim")).toBeHidden();
  await page.waitForTimeout(450);

  const titlebar = await page.locator(".welcome-titlebar").boundingBox();
  const visual = await page.locator(".welcome-visual").boundingBox();
  expect(visual).not.toBeNull();
  expect(visual!.y).toBeGreaterThanOrEqual((titlebar?.y ?? 0) + (titlebar?.height ?? 0));

  const portrait = await panel.boundingBox();
  expect(portrait!.x).toBeGreaterThanOrEqual(0);
  expect(portrait!.x + portrait!.width).toBeLessThanOrEqual(390);

  const go = await page.getByRole("button", { name: "Go" }).boundingBox();
  const lucky = await page.getByRole("button", { name: "I'm feeling lucky" }).boundingBox();
  expect(Math.abs(go!.y - lucky!.y)).toBeLessThanOrEqual(1);
  expect(Math.round(go!.height)).toBe(Math.round(lucky!.height));

  await page.setViewportSize({ width: 844, height: 390 });
  await expect(panel).toBeVisible();
  await page.waitForTimeout(450);
  const landscape = await panel.boundingBox();
  expect(landscape!.height).toBeGreaterThan(150);
});

test("keeps generated world coordinates independent of viewport size", async ({ page }) => {
  await startGame(page);
  const desktop = {
    player: await playerPosition(page),
    doorX: await page.locator("#gameCanvas").getAttribute("data-first-door-x"),
    doorY: await page.locator("#gameCanvas").getAttribute("data-first-door-y"),
  };

  await page.setViewportSize({ width: 390, height: 720 });
  await page.goto("/");
  await signIn(page);
  await page.locator("#welcomeUrlInput").fill("https://example.com/start");
  await page.getByRole("button", { name: "Go" }).click();
  await expect(page.locator("#gameCanvas canvas")).toBeVisible();
  await expect(page.locator("#gameCanvas")).toHaveAttribute("data-rooms", "8", { timeout: 30_000 });

  expect({
    player: await playerPosition(page),
    doorX: await page.locator("#gameCanvas").getAttribute("data-first-door-x"),
    doorY: await page.locator("#gameCanvas").getAttribute("data-first-door-y"),
  }).toEqual(desktop);
});

test("animates the camera both ways and keeps an active boss sized consistently when leaving its arena", async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1280, height: 720 });
  const bossFixture = "<!doctype html><html><body><main>Boss deck</main></body></html>";
  await stubRemoteFetchFallbacks(page, bossFixture);
  await page.route("**/api/fetch?**", route => route.fulfill({
    status: 200,
    contentType: "text/html",
    body: bossFixture,
  }));
  await page.goto("/");
  await signIn(page);
  await page.locator("#welcomeUrlInput").fill("https://example.com/boss");
  await page.getByRole("button", { name: "Go" }).click();
  const game = page.locator("#gameCanvas");
  await expect(page.locator("#gameCanvas canvas")).toBeVisible();
  await expect(game).toHaveAttribute("data-rooms", /^\d+$/, { timeout: 30_000 });
  await setPlayerInvulnerable(page, true);
  await expect(game).toHaveAttribute("data-active-bosses", "0");
  await expect(game).not.toHaveAttribute("data-arena-doors-locked");
  const bossHud = page.locator("#bossHud");
  await expect(bossHud).toBeHidden();
  const entrancePosition = await playerPosition(page);
  const entrancePositions = [entrancePosition, ...[-1, 0, 1].flatMap(x =>
    [-1, 0, 1].map(y => ({ x: x * WORLD_GEOMETRY.segmentSize, y: y * WORLD_GEOMETRY.segmentSize }))
  )];
  const relocatePlayer = async (positions: Array<{ x: number; y: number }>, immediate = true): Promise<void> => {
    const relocated = await page.evaluate(({ positions, immediate }) => {
      const api = (window as Window & {
        __webcrawlTest?: { teleportPlayerTo: (x: number, y: number, immediate?: boolean) => void };
      }).__webcrawlTest!;
      const host = document.querySelector<HTMLElement>("#gameCanvas")!;
      for (const point of positions) {
        api.teleportPlayerTo(point.x, point.y, immediate);
        if (Math.hypot(Number(host.dataset.playerX) - point.x, Number(host.dataset.playerY) - point.y) < 2) return true;
      }
      return false;
    }, { positions, immediate });
    expect(relocated, "Expected an unoccupied floor position for the camera transition").toBe(true);
  };

  const direction = await game.getAttribute("data-first-exit");
  const door = {
    x: Number(await game.getAttribute("data-first-door-x")),
    y: Number(await game.getAttribute("data-first-door-y")),
  };
  await alignPlayerToDoor(page, door, direction, 5);
  // Standing in the entrance room's doorway, the arena is already revealed,
  // but the fight must not have started: the player is still outside the room.
  await expect.poll(async () => Number(await game.getAttribute("data-visited-rooms")), { timeout: 10_000 })
    .toBeGreaterThanOrEqual(2);
  await expect(game).toHaveAttribute("data-current-room-tag", "body");
  await expect(game).toHaveAttribute("data-active-bosses", "0");
  await expect(game).not.toHaveAttribute("data-arena-doors-locked");

  const exitKey = { N: "ArrowUp", E: "ArrowRight", S: "ArrowDown", W: "ArrowLeft" }[direction ?? "N"] ?? "ArrowUp";
  // Capture inside the browser: round-trip polling can miss the entire zoom.
  await page.evaluate(() => {
    const target = window as Window & {
      __webcrawlScene?: import("phaser").Scene;
      __webcrawlTest?: { camera: () => { zoom: number } | null };
      __bossZoomSamples?: number[];
    };
    target.__bossZoomSamples = [];
    target.__webcrawlScene!.game.events.on("postrender", () => {
      const camera = target.__webcrawlTest?.camera();
      if (camera) target.__bossZoomSamples!.push(camera.zoom);
    });
  });
  const zoomSamples = () => page.evaluate(() =>
    (window as Window & { __bossZoomSamples?: number[] }).__bossZoomSamples ?? []
  );
  // Walking through the doorway into the arena wakes the boss and seals the
  // doors behind the player.
  await page.keyboard.down(exitKey);
  await expect.poll(async () =>
    await game.getAttribute("data-active-bosses"), { timeout: 60_000 }).toBe("1");
  await page.keyboard.up(exitKey);
  await expect(game).toHaveAttribute("data-arena-doors-locked", /^[1-9]\d*$/);

  await expect(game).toHaveAttribute("data-active-boss-kind", /^(deepseek-summoner|qwen-teleporter|glm-hunter|kimi-spiral|hy4-wave)$/);
  await expect(game).toHaveAttribute("data-active-boss-stage", "1");
  await expect(bossHud).toBeVisible();
  const bossKind = await game.getAttribute("data-active-boss-kind") as keyof typeof BOSS_DEFINITIONS;
  await expect(page.locator("#bossHudName")).toHaveText(BOSS_DEFINITIONS[bossKind].label);
  await expect(page.locator("#bossHudHealth")).toHaveAttribute("aria-valuenow", /^\d+$/);
  const desktopHud = await bossHud.boundingBox();
  const bottomHud = await page.locator("#bottomHud").boundingBox();
  if (!desktopHud || !bottomHud) throw new Error("Desktop boss HUD or bottom panels unavailable");
  expect(desktopHud.y + desktopHud.height).toBeLessThan(bottomHud.y);
  await expect.poll(
    async () => Number(await game.getAttribute("data-active-boss-display-width")),
    { timeout: 15_000 },
  ).toBeGreaterThan(0);
  const initialBossSize = {
    width: Number(await game.getAttribute("data-active-boss-display-width")),
    height: Number(await game.getAttribute("data-active-boss-display-height")),
  };
  expect(initialBossSize.width).toBeGreaterThan(0);
  expect(initialBossSize.height).toBe(initialBossSize.width);
  const arena = {
    left: Number(await game.getAttribute("data-active-boss-arena-left")),
    right: Number(await game.getAttribute("data-active-boss-arena-right")),
    top: Number(await game.getAttribute("data-active-boss-arena-top")),
    bottom: Number(await game.getAttribute("data-active-boss-arena-bottom")),
  };
  const arenaPositions = [0.25, 0.5, 0.75].flatMap(x => [0.25, 0.5, 0.75].map(y => ({
    x: arena.left + (arena.right - arena.left) * x,
    y: arena.top + (arena.bottom - arena.top) * y,
  })));
  // Exercise camera transitions without making the camera test depend on
  // navigating past moving monsters or props at the doorway.
  await relocatePlayer(entrancePositions);
  await page.evaluate(() => {
    (window as Window & { __bossZoomSamples?: number[] }).__bossZoomSamples = [];
  });
  await relocatePlayer(arenaPositions, false);
  await expect(game).toHaveAttribute("data-current-room-tag", "main", { timeout: 10_000 });
  await expect(game).toHaveAttribute("data-boss-room-lights", "1");
  await expect(game).toHaveAttribute("data-boss-room-light-color", "ff3d42");
  await expect(game).toHaveAttribute("data-arena-door-lights", /^\d+$/);
  expect(Number(await game.getAttribute("data-boss-room-light-intensity"))).toBeGreaterThanOrEqual(1.3);
  await expect.poll(async () => (await cameraState(page))?.zoom, { timeout: 15_000 })
    .toBeCloseTo(BOSS_CAMERA_SCALE, 2);
  expect(await cameraState(page)).toMatchObject({ bossRoomId: expect.any(Number) });
  expect((await zoomSamples()).some(zoom =>
    zoom > BOSS_CAMERA_SCALE + 0.01 && zoom < CAMERA_SCALE - 0.01
  )).toBe(true);

  await page.evaluate(() => {
    (window as Window & { __bossZoomSamples?: number[] }).__bossZoomSamples = [];
  });
  await relocatePlayer(entrancePositions, false);
  await expect.poll(() => cameraState(page), { timeout: 10_000 }).toMatchObject({ bossRoomId: null });
  await expect.poll(() => cameraState(page), { timeout: 15_000 }).toMatchObject({ zoom: CAMERA_SCALE, bossRoomId: null });
  expect((await zoomSamples()).some(zoom =>
    zoom > BOSS_CAMERA_SCALE + 0.01 && zoom < CAMERA_SCALE - 0.01
  )).toBe(true);

  // Re-enter before checking mobile arena framing and persistent boss sizing.
  await relocatePlayer(arenaPositions, false);
  await expect(game).toHaveAttribute("data-current-room-tag", "main", { timeout: 10_000 });
  await expect.poll(() => cameraState(page), { timeout: 15_000 }).toMatchObject({ zoom: BOSS_CAMERA_SCALE });
  await page.setViewportSize({ width: 390, height: 720 });
  await expect(bossHud).toBeVisible();
  const mobileHud = await bossHud.boundingBox();
  const mobileAbilities = await page.locator(".mobile-abilities").boundingBox();
  if (!mobileHud || !mobileAbilities) throw new Error("Mobile boss HUD or controls unavailable");
  expect(mobileHud.y + mobileHud.height).toBeLessThan(mobileAbilities.y);
  await expect.poll(async () => (await cameraState(page))?.zoom, { timeout: 15_000 })
    .toBeCloseTo(BOSS_CAMERA_SCALE * MOBILE_CAMERA_SCALE, 2);
  await relocatePlayer(entrancePositions);
  await expect(bossHud).toBeVisible();
  await expect(game).toHaveAttribute("data-current-room-tag", "body");
  await expect.poll(async () => await cameraState(page)).toMatchObject({ zoom: CAMERA_SCALE * MOBILE_CAMERA_SCALE, bossRoomId: null });
  const finalBoss = {
    x: Number(await game.getAttribute("data-active-boss-x")),
    y: Number(await game.getAttribute("data-active-boss-y")),
    width: Number(await game.getAttribute("data-active-boss-display-width")),
    height: Number(await game.getAttribute("data-active-boss-display-height")),
  };
  expect(Math.abs(finalBoss.width - initialBossSize.width) / initialBossSize.width).toBeLessThan(0.12);
  expect(Math.abs(finalBoss.height - initialBossSize.height) / initialBossSize.height).toBeLessThan(0.12);
  await page.evaluate(() => {
    (window as Window & { __webcrawlTest?: { defeatAllMonsters: () => void } }).__webcrawlTest?.defeatAllMonsters();
  });
  await expect(bossHud).toBeHidden();
  // The fight is over: the arena doors unlock and reopen.
  await expect(game).toHaveAttribute("data-arena-doors-locked", "0");
});

test("hides boss health during restart loading and resets it for the next encounter", async ({ page }) => {
  const bossFixture = "<!doctype html><html><body><main>Boss deck</main></body></html>";
  let holdFetch = false;
  let releaseFetch!: () => void;
  const fetchGate = new Promise<void>(resolve => { releaseFetch = resolve; });
  const respond = async (route: import("@playwright/test").Route): Promise<void> => {
    if (holdFetch) await fetchGate;
    await route.fulfill({
      status: 200,
      headers: { "access-control-allow-origin": "*" },
      contentType: "text/html",
      body: bossFixture,
    });
  };
  await page.route("https://example.com/**", respond);
  await page.route("**/api/fetch?**", respond);
  await page.goto("/?loading-screen");
  await signIn(page);
  await page.locator("#welcomeUrlInput").fill("https://example.com/boss");
  await page.getByRole("button", { name: "Go" }).click();

  const game = page.locator("#gameCanvas");
  const loading = page.locator("#loadingScreen");
  const bossHud = page.locator("#bossHud");
  await expect(game).toHaveAttribute("data-rooms", /^\d+$/, { timeout: 30_000 });
  await expect(loading).toBeHidden({ timeout: 30_000 });
  await setPlayerInvulnerable(page, true);
  const direction = await game.getAttribute("data-first-exit");
  await alignPlayerToDoor(page, {
    x: Number(await game.getAttribute("data-first-door-x")),
    y: Number(await game.getAttribute("data-first-door-y")),
  }, direction, 5);
  const exitKey = { N: "ArrowUp", E: "ArrowRight", S: "ArrowDown", W: "ArrowLeft" }[direction ?? "N"] ?? "ArrowUp";
  await page.keyboard.down(exitKey);
  try {
    await expect(game).toHaveAttribute("data-active-bosses", "1", { timeout: 30_000 });
  } finally {
    await page.keyboard.up(exitKey);
  }
  await expect(bossHud).toBeVisible();

  await setPlayerInvulnerable(page, false);
  await damagePlayer(page, 100);
  await expect(page.locator("#deathModal")).toBeVisible();
  await expect(bossHud).toBeHidden();
  holdFetch = true;
  try {
    await page.locator("#restartButton").click();
    await expect(loading).toBeVisible();
    await expect(page.locator('[data-task="fetch"]')).toHaveAttribute("data-state", "run");
    await expect(bossHud).toBeHidden();
    await expect(bossHud).toHaveAttribute("hidden", "");
  } finally {
    releaseFetch();
  }
  await expect(loading).toBeHidden({ timeout: 30_000 });
  await expect(game).toHaveAttribute("data-active-bosses", "0");
  await expect(bossHud).toBeHidden();
});

for (const [name, fixture, rooms, boss] of [
  ["single-room", "<body></body>", "1", false],
  ["linkless boss", "<body><main>Boss deck</main></body>", "2", true],
] as const) test(`escapes a ${name} floor through an I'm feeling lucky portal`, async ({ page }) => {
  test.setTimeout(120_000);
  let selections = 0;
  await stubRemoteFetchFallbacks(page, fixture);
  await page.route("**/api/fetch?**", route => route.fulfill({ contentType: "text/html", body: fixture }));
  await page.route("https://en.wikipedia.org/wiki/**", route => route.fulfill({
    contentType: "text/html", headers: { "access-control-allow-origin": "*" }, body: fixture,
  }));
  await page.route("https://en.wikipedia.org/w/api.php?**", route => {
    selections += 1;
    return route.fulfill({ json: { query: { random: [{ title: "Lucky destination" }] } } });
  });
  await page.route("https://hacker-news.firebaseio.com/v0/topstories.json", route => {
    selections += 1;
    return route.fulfill({ json: [123] });
  });
  await page.route("https://hacker-news.firebaseio.com/v0/item/123.json", route =>
    route.fulfill({ json: { url: "https://example.com/lucky" } }));
  await page.goto("/");
  await signIn(page);
  await page.locator("#welcomeUrlInput").fill("https://example.com/dead-end");
  await page.getByRole("button", { name: "Go" }).click();
  const game = page.locator("#gameCanvas");
  await expect(game).toHaveAttribute("data-rooms", rooms, { timeout: 30_000 });
  await setPlayerInvulnerable(page, true);
  const stairs = () => page.evaluate(() =>
    (window as Window & { __webcrawlTest?: { stairs: () => Array<{
      id: string; url: string | null; enabled: boolean; x: number; y: number;
    }> } }).__webcrawlTest!.stairs());
  const exits = (await stairs()).filter(stair => stair.url === LUCKY_PORTAL_URL);
  expect(exits).toHaveLength(1);
  expect(exits[0]!.enabled).toBe(!boss);
  expect(selections).toBe(0);
  await page.evaluate(() => {
    (window as Window & { __webcrawlTest?: { defeatAllMonsters: () => void } }).__webcrawlTest!.defeatAllMonsters();
  });
  await expect.poll(async () => (await stairs()).find(stair => stair.url === LUCKY_PORTAL_URL)?.enabled).toBe(true);
  const exit = exits[0]!;
  await teleportPlayer(page, { x: exit.x, y: exit.y + 50 });
  await expect(page.locator("#portalPreviewUrl")).toHaveText(LUCKY_PORTAL_LABEL);
  await page.keyboard.down("ArrowUp");
  try {
    await expect.poll(async () => ({
      floor: await page.locator("#sideFloorLabel").textContent(),
      selections,
      player: await playerPosition(page),
    }), { timeout: 30_000 }).toMatchObject({ floor: "FLOOR 2", selections: 1 });
  } finally {
    await page.keyboard.up("ArrowUp");
  }
  await expect(page.locator("#urlBarText")).toHaveText(/^https:\/\/(example\.com\/lucky|en\.wikipedia\.org\/wiki\/Lucky_destination)$/);
  expect(selections).toBe(1);
  await page.evaluate(() => {
    return (window as Window & { __webcrawlTest?: { goBack: () => Promise<void> } }).__webcrawlTest!.goBack();
  });
  await expect(page.locator("#sideFloorLabel")).toHaveText("FLOOR 1");
  await expect(page.locator("#urlBarText")).toHaveText("https://example.com/dead-end");
  expect((await stairs()).filter(stair => stair.url === LUCKY_PORTAL_URL)).toHaveLength(1);
  expect(selections).toBe(1);
});

test("moves continuously with WASD and arrow keys", async ({ page }) => {
  await startGame(page);

  const start = await playerPosition(page);
  await page.keyboard.down("d");
  await page.waitForTimeout(120);
  const first = await playerPosition(page);
  await page.waitForTimeout(120);
  const second = await playerPosition(page);
  await page.keyboard.up("d");

  expect(first.x).toBeGreaterThan(start.x + 5);
  expect(second.x).toBeGreaterThan(first.x + 5);

  await page.keyboard.down("ArrowLeft");
  try {
    await expect.poll(async () => (await playerPosition(page)).x).toBeLessThan(second.x - 5);
  } finally {
    await page.keyboard.up("ArrowLeft");
  }
});

test("buffers a quick click during cooldown and fires it after release", async ({ page }) => {
  await startGame(page);
  const game = page.locator("#gameCanvas");
  const immediateShots = await page.evaluate(() => {
    const viewport = document.querySelector<HTMLElement>("#gameViewport")!;
    const rect = viewport.getBoundingClientRect();
    const click = () => {
      viewport.dispatchEvent(new PointerEvent("pointerdown", {
        bubbles: true, button: 0, clientX: rect.left + rect.width * 0.7, clientY: rect.top + rect.height / 2,
      }));
      window.dispatchEvent(new PointerEvent("pointerup", { button: 0 }));
    };
    click();
    click();
    return Number(document.querySelector<HTMLElement>("#gameCanvas")!.dataset.shotsFired);
  });

  expect(immediateShots).toBe(1);
  await expect(game).toHaveAttribute("data-shots-fired", "2");
  await page.waitForTimeout(300);
  await expect(game).toHaveAttribute("data-shots-fired", "2");
});

test("centers the camera one third of the way from the player to the cursor", async ({ page }) => {
  await startGame(page);
  await expect.poll(async () => await cameraState(page), { timeout: 15_000 }).not.toBeNull();
  const viewport = await page.locator("#gameViewport").boundingBox();
  if (!viewport) throw new Error("Game viewport unavailable");
  const cursor = {
    x: viewport.x + viewport.width / 2 + 120,
    y: viewport.y + viewport.height / 2 - 60,
  };
  await page.mouse.move(cursor.x, cursor.y);

  await expect.poll(async () => {
    const position = await playerPosition(page);
    const camera = (await cameraState(page))!;
    const cursorWorld = {
      x: camera.x + (cursor.x - viewport.x - viewport.width / 2) / camera.zoom,
      y: camera.y + (cursor.y - viewport.y - viewport.height / 2) / camera.zoom,
    };
    return Math.hypot(
      camera.x - (position.x * 2 + cursorWorld.x) / 3,
      camera.y - (position.y * 2 + cursorWorld.y) / 3,
    );
  }, { timeout: 5_000 }).toBeLessThan(4);
  expect((await cameraState(page))!.zoom).toBeCloseTo(CAMERA_SCALE, 2);
});

test("uses Phaser's native player walk animation", async ({ page }) => {
  await startGame(page);
  const game = page.locator("#gameCanvas");
  await page.keyboard.down("ArrowRight");
  try {
    await expect.poll(() => page.evaluate(() => {
      const scene = (window as Window & {
        __webcrawlScene?: { children: { list: Array<{ list?: Array<{
          type?: string; anims?: { currentAnim?: { frames: unknown[] }; isPlaying?: boolean };
        }> }> } };
      }).__webcrawlScene;
      const sprite = scene?.children.list.flatMap(container => container.list ?? [])
        .find(child => child.type === "Sprite" && child.anims?.isPlaying);
      return sprite?.anims?.currentAnim?.frames.length ?? 0;
    })).toBe(4);
    await expect(game).toHaveAttribute("data-player-asset", /player\/walk\/[A-Z]+\/walk_[A-Z]+_0[1-4]\.png$/);
  } finally {
    await page.keyboard.up("ArrowRight");
  }
  await expect(game).toHaveAttribute("data-player-asset", /assets\/player\/(idle|walk)\//);
});

test("updates the player shadow when aiming after walking", async ({ page }) => {
  await startGame(page);
  const game = page.locator("#gameCanvas");
  const shadowTexture = () => page.evaluate(() => {
    const asset = document.querySelector<HTMLElement>("#gameCanvas")?.dataset.playerAsset;
    const scene = (window as Window & {
      __webcrawlScene?: {
        children: { list: Array<{ list?: Array<{ name: string; texture?: { key: string } }> }> };
      };
    }).__webcrawlScene;
    const player = scene?.children.list.find(container =>
      container.list?.some(child => child.name !== "shadow" && child.texture?.key === `asset:${asset}`)
    );
    return player?.list?.find(child => child.name === "shadow")?.texture?.key ?? null;
  });

  await page.keyboard.down("ArrowRight");
  await expect(game).toHaveAttribute("data-player-asset", /player\/walk\/[A-Z]+\/walk_/);
  await page.keyboard.up("ArrowRight");

  const position = await playerPosition(page);
  const leftAim = await screenPositionFor(page, { x: position.x - 160, y: position.y });
  await page.mouse.move(leftAim.x, leftAim.y);
  await expect(game).toHaveAttribute("data-player-asset", /player_left\.png$/);
  const asset = await game.getAttribute("data-player-asset");
  await expect.poll(shadowTexture).toBe(`asset:${asset}`);
});

test("aims with the cursor and repeatedly fires while moving backward", async ({ page }) => {
  await startGame(page);

  const game = page.locator("#gameCanvas");
  await expect(game).toHaveAttribute("data-lighting-mode", "webgl", { timeout: 15_000 });
  const aimFrom = await playerPosition(page);
  const aim = await screenPositionFor(page, { x: aimFrom.x + 120, y: aimFrom.y });
  await page.mouse.move(aim.x, aim.y);
  const rightFacingAsset = /assets\/player\/(?:idle\/player_right\.png|walk\/E\/walk_E_\d{2}\.png)/;
  await expect(page.locator("#gameCanvas")).toHaveAttribute("data-player-asset", rightFacingAsset);

  await page.keyboard.press("Space");
  await expect(game).toHaveAttribute("data-shots-fired", "0");

  const start = await playerPosition(page);
  await page.keyboard.down("a");
  await page.mouse.down();
  await expect.poll(async () => Number(await game.getAttribute("data-shots-fired"))).toBeGreaterThanOrEqual(2);

  const moving = await playerPosition(page);
  expect(moving.x).toBeLessThan(start.x - 20);
  await expect(page.locator("#gameCanvas")).toHaveAttribute("data-player-asset", rightFacingAsset);
  await expect.poll(async () => Number(await page.locator("#gameCanvas").getAttribute("data-bullets"))).toBeGreaterThan(0);
  await expect.poll(async () => Number(await page.locator("#gameCanvas").getAttribute("data-bullet-glows"))).toBeGreaterThan(0);
  await expect(game).toHaveAttribute("data-bullet-shape", "bar");
  await expect.poll(async () => Number(await game.getAttribute("data-bullet-lights"))).toBeGreaterThan(0);
  const viewport = await page.locator("#gameViewport").boundingBox();
  if (!viewport) throw new Error("Game viewport unavailable");
  await expect.poll(async () => {
    const camera = (await cameraState(page))!;
    const position = await playerPosition(page);
    const cursorWorld = {
      x: camera.x + (aim.x - viewport.x - viewport.width / 2) / camera.zoom,
      y: camera.y + (aim.y - viewport.y - viewport.height / 2) / camera.zoom,
    };
    const center = { x: position.x + PLAYER_SPEC.hitboxOffset.x, y: position.y + PLAYER_SPEC.hitboxOffset.y };
    const expectedMagnitude = Math.hypot(cursorWorld.x - center.x, cursorWorld.y - center.y);
    const facing = await playerFacing(page);
    return facing.x * (cursorWorld.x - center.x) / expectedMagnitude +
      facing.y * (cursorWorld.y - center.y) / expectedMagnitude;
  }).toBeGreaterThan(0.995);

  await page.mouse.up();
  await page.keyboard.up("a");
  const shotsAfterRelease = await game.getAttribute("data-shots-fired");
  await page.waitForTimeout(300);
  await expect(game).toHaveAttribute("data-shots-fired", shotsAfterRelease ?? "");
});

test("ignores manual pan and zoom gestures", async ({ page }) => {
  await startGame(page);

  const viewport = page.locator("#gameViewport");
  const bounds = await viewport.boundingBox();
  if (!bounds) throw new Error("Game viewport has no bounds");
  const centerX = bounds.x + bounds.width / 2;
  const centerY = bounds.y + bounds.height / 2;
  const canvas = page.locator("#gameCanvas canvas");
  const initialPosition = await playerPosition(page);

  await page.mouse.move(centerX, centerY);
  await page.mouse.wheel(0, -500);
  await page.mouse.down({ button: "middle" });
  await page.mouse.move(centerX + 80, centerY + 50);
  await page.mouse.up({ button: "middle" });

  await expect(canvas).toHaveCSS("transform", "none");
  expect(await playerPosition(page)).toEqual(initialPosition);
});

test("reveals a directly connected room half a segment before its doorway", async ({ page }) => {
  await startGame(page);
  const game = page.locator("#gameCanvas");
  const direction = await game.getAttribute("data-first-exit");
  const door = {
    x: Number(await game.getAttribute("data-first-door-x")),
    y: Number(await game.getAttribute("data-first-door-y")),
  };
  const normal = direction === "E" ? { x: 1, y: 0 } : direction === "W" ? { x: -1, y: 0 }
    : direction === "S" ? { x: 0, y: 1 } : { x: 0, y: -1 };
  const center = {
    x: door.x,
    y: door.y + (normal.x ? WORLD_GEOMETRY.verticalDoorPassableOffsetY : 0),
  };
  const approach = (distance: number) => ({
    x: center.x - normal.x * distance,
    y: center.y - normal.y * distance,
  });
  const range = WORLD_GEOMETRY.segmentSize / 2;

  await teleportPlayer(page, approach(range + 2));
  await expect.poll(async () => {
    const position = await playerPosition(page);
    return Math.hypot(position.x - approach(range + 2).x, position.y - approach(range + 2).y);
  }).toBeLessThan(2);
  await expect(game).toHaveAttribute("data-visited-rooms", "1");

  await page.evaluate(() => {
    type DoorImage = { texture?: { key: string }; setTexture(key: string): unknown };
    const state = window as unknown as {
      __webcrawlScene: { children: { list: DoorImage[] } };
      doorFrames: string[];
    };
    state.doorFrames = [];
    const doors = state.__webcrawlScene.children.list.filter(image => image.texture?.key.includes("/doors/"));
    if (!doors.length || doors.some(image => !image.texture!.key.endsWith("_closed.png"))) {
      throw new Error("All doors must start closed");
    }
    for (const image of doors) {
      const original = image.setTexture.bind(image);
      image.setTexture = key => {
        state.doorFrames.push(key);
        return original(key);
      };
    }
  });
  await teleportPlayer(page, approach(range - 2));
  await expect.poll(async () => Number(await game.getAttribute("data-visited-rooms"))).toBeGreaterThanOrEqual(2);
  await expect.poll(() => page.evaluate(() => {
    const frames = (window as unknown as { doorFrames: string[] }).doorFrames;
    const opened = frames.find(key => key.endsWith("_open.png"));
    if (!opened) return [];
    const prefix = opened.slice(0, -"open.png".length);
    return frames.filter(key => key.startsWith(prefix)).map(key => key.slice(prefix.length));
  })).toEqual(["closed.png", "interim_2.png", "interim_1.png", "open.png"]);
  await teleportPlayer(page, approach(range + 2));
  await expect.poll(() => page.evaluate(() => {
    const frames = (window as unknown as { doorFrames: string[] }).doorFrames;
    const opened = frames.find(key => key.endsWith("_open.png"));
    const prefix = opened?.slice(0, -"open.png".length);
    return frames.filter(key => prefix && key.startsWith(prefix)).at(-1);
  })).toMatch(/_open\.png$/);
});

test("spawns multiple enemies once another room is revealed", async ({ page }) => {
  test.setTimeout(90_000);
  const pageErrors: string[] = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  await startGame(page);
  await setPlayerInvulnerable(page, true);

  const game = page.locator("#gameCanvas");
  await expect(game).toHaveAttribute("data-lighting-mode", "webgl", { timeout: 15_000 });
  const direction = await game.getAttribute("data-first-exit");
  const door = {
    x: Number(await game.getAttribute("data-first-door-x")),
    y: Number(await game.getAttribute("data-first-door-y")),
  };
  await alignPlayerToDoor(page, door, direction);
  const key = { N: "ArrowUp", E: "ArrowRight", S: "ArrowDown", W: "ArrowLeft" }[direction ?? "N"] ?? "ArrowUp";
  await page.keyboard.down(key);
  await expect.poll(async () => {
    const value = await game.getAttribute("data-visited-rooms");
    return Number(value ?? "0");
  }, { timeout: 15_000 }).toBeGreaterThanOrEqual(2);
  await expect.poll(
    async () => Number(await page.locator("#gameCanvas").getAttribute("data-active-monsters")),
    { timeout: 15_000 },
  ).toBeGreaterThanOrEqual(2);
  await expect(page.locator("#gameCanvas")).toHaveAttribute("data-active-spawners", /^[0-4]$/);
  await page.keyboard.up(key);
  await expect.poll(
    async () => Number(await game.getAttribute("data-rendered-monsters")),
    { timeout: 15_000 },
  ).toBeGreaterThanOrEqual(2);
  await expect.poll(async () => Number(await game.getAttribute("data-enemy-auras"))).toBeGreaterThanOrEqual(2);
  await expect.poll(async () => Number(await game.getAttribute("data-monster-shadows"))).toBeGreaterThanOrEqual(2);

  const assets = (await game.getAttribute("data-monster-assets") ?? "").split(",").filter(Boolean);
  expect(assets.length).toBeGreaterThanOrEqual(2);
  expect(assets.every(asset => /^assets\/enemies\/.+\/frame_0[1-4]\.png$/.test(asset))).toBe(true);
  expect(pageErrors).toEqual([]);
});

test("advances monster attack textures while the game loop runs", async ({ page }) => {
  await startGame(page);
  const game = page.locator("#gameCanvas");
  const direction = await game.getAttribute("data-first-exit");
  const door = {
    x: Number(await game.getAttribute("data-first-door-x")),
    y: Number(await game.getAttribute("data-first-door-y")),
  };
  const inset = WORLD_GEOMETRY.segmentSize / 2 - 5;
  const target = direction === "N" ? { x: door.x, y: door.y + inset }
    : direction === "S" ? { x: door.x, y: door.y - inset }
    : direction === "E" ? { x: door.x - inset, y: door.y + WORLD_GEOMETRY.verticalDoorPassableOffsetY }
    : { x: door.x + inset, y: door.y + WORLD_GEOMETRY.verticalDoorPassableOffsetY };
  await teleportPlayer(page, target);
  await expect.poll(async () => Number(await game.getAttribute("data-active-monsters"))).toBeGreaterThanOrEqual(2);
  await expect.poll(async () => Number(await game.getAttribute("data-rendered-monsters"))).toBeGreaterThanOrEqual(2);
  await page.bringToFront();

  // Sample within the browser: round trips to Playwright can miss an entire
  // four-frame attack on a busy CI worker.
  const observation = await page.evaluate(async () => {
    const api = (window as Window & {
      __webcrawlTest?: {
        primeMonsterAttackAnimation: () => number;
        gameTickAt: () => number | null;
      };
    }).__webcrawlTest;
    if (!api) throw new Error("Game test API unavailable");
    const host = document.querySelector<HTMLElement>("#gameCanvas")!;
    const primed = api.primeMonsterAttackAnimation();
    const initialTick = api.gameTickAt();
    const initialAssets = host.dataset.monsterAssets ?? "";
    const assets = new Set([initialAssets]);
    const start = performance.now();
    while (performance.now() - start < 5_000) {
      await new Promise<void>(resolve => setTimeout(resolve, 20));
      assets.add(host.dataset.monsterAssets ?? "");
      if (assets.size > 1 && (api.gameTickAt() ?? -1) > (initialTick ?? -1)) break;
    }
    return {
      primed, initialTick, finalTick: api.gameTickAt(), initialAssets,
      assets: [...assets].slice(0, 8), focused: document.hasFocus(), hidden: document.hidden,
    };
  });
  expect(observation.primed).toBeGreaterThanOrEqual(2);
  expect(observation.initialAssets).toContain("attack/shoot/front/frame_01.png");
  expect(observation.finalTick ?? -1, JSON.stringify(observation)).toBeGreaterThan(observation.initialTick ?? -1);
  expect(observation.assets.length, JSON.stringify(observation)).toBeGreaterThan(1);
});

test("swaps temporary weapons, refills only from ammo cores, and falls back to pulse rifle", async ({ page }) => {
  test.setTimeout(90_000);
  const weaponFixture = "<!doctype html><html><body><img style=\"display:none\" src=\"artifact.png\" alt=\"Secret armory\" /><section style=\"display:none\"><p>Backup cache</p></section><footer>fallback</footer></body></html>";
  await stubRemoteFetchFallbacks(page, weaponFixture);
  await page.route("**/api/fetch?**", route => route.fulfill({
    status: 200,
    contentType: "text/html",
    body: weaponFixture,
  }));
  await page.goto("/");
  await signIn(page);
  await page.locator("#welcomeUrlInput").fill("https://example.com/weapons");
  await page.getByRole("button", { name: "Go" }).click();

  const game = page.locator("#gameCanvas");
  await expect(page.locator("#gameCanvas canvas")).toBeVisible();
  await expect(game).toHaveAttribute("data-rooms", /^\d+$/, { timeout: 30_000 });
  await setPlayerInvulnerable(page, true);
  await expect(game).toHaveAttribute("data-weapon-kind", "pulse-rifle");
  await expect(game).toHaveAttribute("data-weapon-ammo", "infinite");

  const door = {
    x: Number(await game.getAttribute("data-first-door-x")),
    y: Number(await game.getAttribute("data-first-door-y")),
  };
  const start = await playerPosition(page);
  const direction = await game.getAttribute("data-first-exit");
  const target = {
    x: door.x + Math.sign(door.x - start.x || 1) * 32,
    y: direction === "E" || direction === "W"
      ? door.y + WORLD_GEOMETRY.verticalDoorPassableOffsetY
      : door.y + Math.sign(door.y - start.y || 1) * 32,
  };
  await teleportPlayer(page, target);
  await expect.poll(async () => {
    const value = await game.getAttribute("data-visited-rooms");
    return Number(value ?? "0");
  }, { timeout: 30_000 }).toBeGreaterThanOrEqual(2);

  await expect(game).toHaveAttribute("data-available-weapons", /[1-9]/);
  await expect(game).toHaveAttribute("data-weapon-pedestals", /[1-9]/);
  const pedestalCount = await game.getAttribute("data-weapon-pedestals");

  const weaponTarget = {
    x: Number(await game.getAttribute("data-first-weapon-x")),
    y: Number(await game.getAttribute("data-first-weapon-y")),
  };
  await teleportPlayer(page, weaponTarget);
  await expect(game).not.toHaveAttribute("data-weapon-kind", "pulse-rifle");
  await expect(game).toHaveAttribute("data-weapon-pedestals", pedestalCount ?? "");

  const equippedKind = await game.getAttribute("data-weapon-kind");
  const startingAmmo = Number(await game.getAttribute("data-weapon-ammo"));
  expect(Number.isFinite(startingAmmo)).toBe(true);
  await setWeaponAmmo(page, Math.max(2, Math.min(startingAmmo, 4)));
  const reducedAmmo = Number(await game.getAttribute("data-weapon-ammo"));
  expect(reducedAmmo).toBeGreaterThanOrEqual(2);

  const lootBeforeSwap = await visibleLoot(page);
  const secondWeapon = lootBeforeSwap.find(item =>
    item.kind === "weapon" && Math.hypot(item.x - weaponTarget.x, item.y - weaponTarget.y) > 30
  );
  if (!secondWeapon) throw new Error("Expected a second weapon pickup for swap coverage");
  expect(secondWeapon.placement).toBe("pedestal");
  await teleportPlayer(page, { x: secondWeapon.x, y: secondWeapon.y });
  const swappedAmmoBeforeShot = Number(await game.getAttribute("data-weapon-ammo"));
  expect(swappedAmmoBeforeShot).toBeGreaterThan(0);

  const droppedWeapon = await lastDroppedWeapon(page);
  expect(droppedWeapon).toBeDefined();
  expect(droppedWeapon?.ammo).toBe(reducedAmmo);
  expect(droppedWeapon?.maxAmmo).toBe(startingAmmo);
  expect(droppedWeapon?.placement).toBe("floor");
  expect(droppedWeapon?.x).toBe(secondWeapon.x);
  expect(droppedWeapon?.y).toBe(secondWeapon.y);
  await expect(game).toHaveAttribute("data-weapon-ammo", String(swappedAmmoBeforeShot));

  const firingOffset = {
    x: secondWeapon.x + 120,
    y: secondWeapon.y,
  };
  const gunTarget = await screenPositionFor(page, firingOffset);
  await page.mouse.move(gunTarget.x, gunTarget.y);
  await page.mouse.click(gunTarget.x, gunTarget.y);

  const volleyAfterShot = Number(await game.getAttribute("data-last-player-volley"));
  expect(volleyAfterShot).toBeGreaterThan(0);
  await expect.poll(async () => Number(await game.getAttribute("data-weapon-ammo"))).toBe(swappedAmmoBeforeShot - 1);
  await expect(game).toHaveAttribute("data-last-player-volley", String(volleyAfterShot));

  await teleportPlayer(page, start);
  await expect.poll(async () => {
    const position = await playerPosition(page);
    return Math.hypot(position.x - droppedWeapon!.x, position.y - droppedWeapon!.y);
  }).toBeGreaterThan(40);
  await teleportPlayer(page, { x: droppedWeapon!.x, y: droppedWeapon!.y });
  await expect(game).toHaveAttribute("data-weapon-ammo", String(reducedAmmo));

  const ammoBeforeOrb = Number(await game.getAttribute("data-weapon-ammo"));
  const lootTarget = {
    x: Number(await game.getAttribute("data-first-loot-x")),
    y: Number(await game.getAttribute("data-first-loot-y")),
  };
  const lootKind = await game.getAttribute("data-first-loot-kind");
  await teleportPlayer(page, lootTarget);
  const replenishedAmmo = Number(await game.getAttribute("data-weapon-ammo"));
  if (lootKind === "core") {
    expect(replenishedAmmo).toBeGreaterThan(ammoBeforeOrb);
  } else {
    expect(replenishedAmmo).toBe(ammoBeforeOrb);
  }

  await setWeaponAmmo(page, 1);
  await expect(game).toHaveAttribute("data-weapon-ammo", "1");
  const fallbackAimFrom = await playerPosition(page);
  const fallbackAim = await screenPositionFor(page, { x: fallbackAimFrom.x + 120, y: fallbackAimFrom.y });
  await page.mouse.click(fallbackAim.x, fallbackAim.y);
  await expect.poll(async () => await game.getAttribute("data-weapon-kind")).toBe("pulse-rifle");
  await expect.poll(async () => await game.getAttribute("data-weapon-ammo")).toBe("infinite");
  expect(equippedKind).not.toBe("pulse-rifle");
});

test("loads a page directly when the site allows CORS, without hitting the relay server", async ({ page }) => {
  const fixture = fs.readFileSync(path.resolve("tests/fixtures/page.html"), "utf8");
  await page.route("https://example.com/**", route => route.fulfill({
    status: 200,
    headers: { "access-control-allow-origin": "*" },
    contentType: "text/html",
    body: fixture,
  }));
  let relayHits = 0;
  await page.route("**/api/fetch?**", route => {
    relayHits += 1;
    route.fulfill({ status: 200, contentType: "text/html", body: fixture });
  });
  await page.goto("/");
  await signIn(page);
  await page.locator("#welcomeUrlInput").fill("https://example.com/start");
  await page.getByRole("button", { name: "Go" }).click();
  await expect(page.locator("#gameCanvas")).toHaveAttribute("data-rooms", "8", { timeout: 30_000 });
  expect(relayHits).toBe(0);
});

test("shows the ClosedNS Code loading session while fetching a page", async ({ page }) => {
  const fixture = fs.readFileSync(path.resolve("tests/fixtures/page.html"), "utf8");
  await page.route("https://example.com/**", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 700));
    await route.fulfill({
      status: 200,
      headers: { "access-control-allow-origin": "*" },
      contentType: "text/html",
      body: fixture,
    });
  });
  await page.goto("/?loading-screen");
  await signIn(page);
  await page.locator("#welcomeUrlInput").fill("https://example.com/start");
  await page.getByRole("button", { name: "Go" }).click();

  const loading = page.locator("#loadingScreen");
  await expect(loading).toBeVisible();
  await expect(page.locator("#loadingPromptText")).toContainText("webcrawl https://example.com/start");
  await expect(page.locator("#loadingThought")).not.toBeEmpty();
  const tasks = page.locator("#loadingTasks .loading-task");
  await expect(tasks).toHaveCount(4);
  await expect(tasks.nth(0)).toHaveAttribute("data-task", "fetch");
  await expect(tasks.nth(1)).toHaveAttribute("data-task", "phaser");
  await expect(tasks.nth(2)).toHaveAttribute("data-task", "generate");
  await expect(tasks.nth(3)).toHaveAttribute("data-task", "boot");
  await expect(page.locator('[data-task="fetch"] .loading-task-label')).toHaveText("Fetching the page");
  await expect(page.locator('[data-task="phaser"] .loading-task-label')).toHaveText("Fetching Phaser");
  await expect(page.locator('[data-task="generate"] .loading-task-label')).toHaveText("Generating level");
  await expect(page.locator('[data-task="boot"] .loading-task-label')).toHaveText("Booting the renderer");

  await expect(page.locator("#gameCanvas")).toHaveAttribute("data-rooms", "8", { timeout: 30_000 });
  await expect(loading).not.toBeVisible({ timeout: 30_000 });
});

test("pauses the game while teleporting through a portal", async ({ page }) => {
  test.setTimeout(90_000);
  await startGame(page);
  const game = page.locator("#gameCanvas");
  await setPlayerInvulnerable(page, true);

  const stairs = await page.evaluate(() => {
    const api = (window as Window & {
      __webcrawlTest?: {
        stairs: () => Array<{ id: string; type: string; x: number; y: number; enabled: boolean }>;
      };
    }).__webcrawlTest;
    return api?.stairs() ?? [];
  });
  expect(stairs.find(stair => stair.type === "up")?.enabled).toBe(false);
  const portal = stairs.find(stair => stair.type === "down") ?? null;
  if (!portal) throw new Error("Expected a down portal on floor one");
  expect(portal.enabled).toBe(false);

  const contactX = portal.x;
  const contactY = portal.y;
  await teleportPlayer(page, { x: contactX, y: contactY });
  await expect.poll(async () => {
    const position = await playerPosition(page);
    return Math.hypot(position.x - contactX, position.y - contactY);
  }).toBeLessThan(2);
  await expect(game).toHaveAttribute("data-floor", "1");

  await page.evaluate(() => {
    (window as Window & { __webcrawlTest?: { defeatAllMonsters: () => void } }).__webcrawlTest?.defeatAllMonsters();
  });
  const unlocked = await page.evaluate(() => {
    const api = (window as Window & {
      __webcrawlTest?: { stairs: () => Array<{ type: string; enabled: boolean }> };
    }).__webcrawlTest;
    return api?.stairs() ?? [];
  });
  expect(unlocked.find(stair => stair.type === "up")?.enabled).toBe(false);
  expect(unlocked.find(stair => stair.type === "down")?.enabled).toBe(true);

  await teleportPlayer(page, {
    x: contactX,
    y: contactY + PORTAL_DEFINITION.footprintRadii.y + 12,
  });
  expect(await playerPosition(page)).toEqual({
    x: Math.round(contactX),
    y: Math.round(contactY + PORTAL_DEFINITION.footprintRadii.y + 12),
  });
  await page.keyboard.down("ArrowDown");
  await expect.poll(async () => page.evaluate(() =>
    (window as Window & { __webcrawlTest?: { portalContacts: () => string[] } }).__webcrawlTest?.portalContacts() ?? []
  )).not.toContain(portal.id);
  await page.keyboard.up("ArrowDown");
  await page.keyboard.down("ArrowUp");

  await expect.poll(
    async () => await game.getAttribute("data-game-paused"),
    { timeout: 30_000 },
  ).toBe("true");
  await page.keyboard.up("ArrowUp");
  await expect.poll(
    async () => await game.getAttribute("data-game-paused"),
    { timeout: 15_000 },
  ).toBe("false");
  await expect.poll(
    async () => await game.getAttribute("data-floor"),
    { timeout: 15_000 },
  ).toBe("2");
});

test("starts a lucky crawl after an error returns to the welcome screen", async ({ page }) => {
  const fixture = fs.readFileSync(path.resolve("tests/fixtures/page.html"), "utf8");
  await page.addInitScript(() => {
    Math.random = () => 0;
  });
  await page.route("https://en.wikipedia.org/**", route => route.abort());
  await page.route("**/api/fetch?**", route => route.abort());
  await page.route("https://cors.io/**", route => route.abort());
  await page.goto("/");
  await signIn(page);

  const lucky = page.getByRole("button", { name: "I'm feeling lucky" });
  await lucky.click();

  const modal = page.locator("#fetchErrorModal");
  await expect(modal).toBeVisible();
  await page.getByRole("button", { name: "Reject Optional Cookies" }).click();
  await expect(modal).not.toBeVisible();
  await expect(page.locator("#welcomeScreen")).toBeVisible();

  await expect(lucky).toBeEnabled();

  await page.route("https://en.wikipedia.org/w/api.php**", route => route.fulfill({
    status: 200,
    headers: { "access-control-allow-origin": "*" },
    contentType: "application/json",
    body: JSON.stringify({ query: { random: [{ id: 1, ns: 0, title: "Example article" }] } }),
  }));
  await page.route("**/api/fetch?**", route => route.fulfill({
    status: 200,
    headers: { "x-webcrawl-final-url": "https://en.wikipedia.org/wiki/Example_article" },
    contentType: "text/html",
    body: fixture,
  }));
  await lucky.click();

  await expect(page.locator("#gameCanvas canvas")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator("#urlBarText")).toHaveText("https://en.wikipedia.org/wiki/Example_article", { timeout: 30_000 });
});

test("rescales the game when the viewport is resized", async ({ page }) => {
  await startGame(page);
  const host = page.locator("#gameCanvas");
  const canvas = page.locator("#gameCanvas canvas");

  const dpr = await page.evaluate(() => window.devicePixelRatio || 1);
  await page.setViewportSize({ width: 700, height: 900 });

  // The canvas buffer must track the host size and the canvas must fill the
  // host again (previously a stale inline style kept the boot-time size).
  await expect.poll(async () => {
    const [hostBox, canvasBox] = await Promise.all([host.boundingBox(), canvas.boundingBox()]);
    if (!hostBox || !canvasBox) return null;
    return {
      width: Math.round(canvasBox.width),
      height: Math.round(canvasBox.height),
      hostWidth: Math.round(hostBox.width),
      hostHeight: Math.round(hostBox.height),
      bufferWidth: await canvas.evaluate((element) => (element as HTMLCanvasElement).width),
      bufferHeight: await canvas.evaluate((element) => (element as HTMLCanvasElement).height),
    };
  }, { timeout: 15_000 }).toEqual({
    width: 700,
    height: 900,
    hostWidth: 700,
    hostHeight: 900,
    bufferWidth: Math.round(700 * dpr),
    bufferHeight: Math.round(900 * dpr),
  });
});

test("shows the could-not-load modal when every fetch route fails", async ({ page }) => {
  await page.route("https://example.com/**", route => route.abort());
  await page.route("**/api/fetch?**", route => route.abort());
  await page.route("https://cors.io/**", route => route.abort());
  await page.goto("/?loading-screen");
  await signIn(page);
  await page.locator("#welcomeUrlInput").fill("https://example.com/start");
  await page.getByRole("button", { name: "Go" }).click();
  const modal = page.locator("#fetchErrorModal");
  await expect(modal).toBeVisible();
  await expect(page.locator("#loadingScreen")).not.toBeVisible();
  await expect(page.locator("#fetchErrorMessage")).toContainText("https://example.com/start");
  await page.getByRole("button", { name: "Reject Optional Cookies" }).click();
  await expect(modal).not.toBeVisible();
  await expect(page.locator("#welcomeScreen")).toBeVisible();
  await expect(page.locator("#gameUi")).not.toBeVisible();
  await expect(page.locator("#welcomeUrlInput")).toHaveValue("https://example.com/start");
});

test("pages through long root content and closes the browser when destroyed", async ({ page }) => {
  const fixture = `<body>${"A".repeat(55_000)}END<main><p>Another room</p></main></body>`;
  await stubRemoteFetchFallbacks(page, fixture);
  await page.route("**/api/fetch?**", route => route.fulfill({
    status: 200, contentType: "text/html", body: fixture,
  }));
  await page.goto("/");
  await signIn(page);
  await page.locator("#welcomeUrlInput").fill("https://example.com/start");
  await page.getByRole("button", { name: "Go" }).click();
  await expect(page.locator("#gameCanvas canvas")).toBeVisible({ timeout: 30_000 });
  await expect.poll(async () => page.evaluate(() =>
    (window as Window & {
      __webcrawlTest?: { contentPoints: () => Array<{ id: string; x: number; y: number }> };
    }).__webcrawlTest?.contentPoints().find(point => point.id === "0::content-browser") ?? null
  ), { timeout: 30_000 }).not.toBeNull();
  const point = await page.evaluate(() =>
    (window as Window & {
      __webcrawlTest?: { contentPoints: () => Array<{ id: string; x: number; y: number }> };
    }).__webcrawlTest?.contentPoints().find(item => item.id === "0::content-browser")
  );
  expect(point).toBeDefined();
  await teleportPlayer(page, point!);
  await expect(page.locator("#contentBrowser")).toBeVisible();
  await expect(page.locator(".content-browser-pages")).toContainText("1/3");
  await page.locator(".content-browser-pages button").last().click();
  await expect(page.locator(".content-browser-pages")).toContainText("2/3");
  await expect(page.locator(".content-browser-body")).toContainText("END");
  await page.locator(".content-browser-pages button").last().click();
  await expect(page.locator(".content-browser-pages")).toContainText("MAIN · 3/3");
  await expect(page.locator(".content-browser-body")).toContainText("Another room");
  await page.evaluate(() => {
    (window as Window & {
      __webcrawlTest?: { destroyContentPoint: (id: string) => void };
    }).__webcrawlTest?.destroyContentPoint("0::content-browser");
  });
  await expect(page.locator("#contentBrowser")).toBeHidden();
  await expect.poll(() => page.evaluate(() =>
    (window as Window & {
      __webcrawlTest?: { contentPoints: () => Array<{ id: string; enabled: boolean }> };
    }).__webcrawlTest?.contentPoints().find(item => item.id === "0::content-browser")?.enabled
  )).toBe(false);
});

test("does not create content browsers for script-only pages", async ({ page }) => {
  const fixture = "<body><script>ignored()</script></body>";
  await stubRemoteFetchFallbacks(page, fixture);
  await page.route("**/api/fetch?**", route => route.fulfill({
    status: 200, contentType: "text/html", body: fixture,
  }));
  await page.goto("/");
  await signIn(page);
  await page.locator("#welcomeUrlInput").fill("https://example.com/start");
  await page.getByRole("button", { name: "Go" }).click();
  await expect(page.locator("#gameCanvas canvas")).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => page.evaluate(() =>
    (window as Window & { __webcrawlTest?: { stairs: () => Array<{ id: string }> } })
      .__webcrawlTest?.stairs().length ?? 0
  ), { timeout: 30_000 }).toBeGreaterThan(0);
  expect(await page.evaluate(() =>
    (window as Window & {
      __webcrawlTest?: { contentPoints: () => Array<{ id: string }> };
    }).__webcrawlTest?.contentPoints()
  )).toEqual([]);
});

test("shows a source link when an image room cannot load its image", async ({ page }) => {
  const fixture = '<body><img src="/vanished.png" alt=""></body>';
  await stubRemoteFetchFallbacks(page, fixture);
  await page.route("https://example.com/vanished.png", route => route.abort());
  await page.route("**/api/fetch?**", route => route.fulfill({
    status: 200, contentType: "text/html", body: fixture,
  }));
  await page.goto("/");
  await signIn(page);
  await page.locator("#welcomeUrlInput").fill("https://example.com/start");
  await page.getByRole("button", { name: "Go" }).click();
  await expect.poll(() => page.evaluate(() =>
    (window as Window & {
      __webcrawlTest?: { contentPoints: () => Array<{ id: string; x: number; y: number }> };
    }).__webcrawlTest?.contentPoints().find(item => item.id === "1::content-browser") ?? null
  ), { timeout: 30_000 }).not.toBeNull();
  const point = await page.evaluate(() =>
    (window as Window & {
      __webcrawlTest?: { contentPoints: () => Array<{ id: string; x: number; y: number }> };
    }).__webcrawlTest?.contentPoints().find(item => item.id === "1::content-browser")
  );
  expect(point).toBeDefined();
  // An image-only floor makes this room the boss arena; clear its guardian to
  // unlock the recovered content before approaching the terminal.
  await page.evaluate(() => {
    (window as Window & { __webcrawlTest?: { defeatAllMonsters: () => void } })
      .__webcrawlTest?.defeatAllMonsters();
  });
  await teleportPlayer(page, point!);
  await expect.poll(async () => page.evaluate(() =>
    (window as Window & { __webcrawlTest?: { contentPoints: () => Array<{ id: string; enabled: boolean }> } })
      .__webcrawlTest?.contentPoints().find(item => item.id === "1::content-browser")?.enabled ?? false
  )).toBe(true);
  await expect(page.locator("#contentBrowser")).toBeVisible();
  await expect(page.locator(".content-browser-body")).toContainText("Image unavailable");
  await expect(page.locator(".content-browser-body a")).toHaveAttribute("href", "https://example.com/vanished.png");
});

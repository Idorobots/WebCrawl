import { expect, test } from "@playwright/test";
import { artDebugLevel } from "../../src/client/domain/authored-rooms";
import { PLAYER_ENERGY_MAX, REGULAR_MONSTER_DEFINITIONS, WORLD_GEOMETRY } from "../../src/client/domain/world-specs";
import { LIGHT_DETAIL_STORAGE_KEY, type LightDetail } from "../../src/client/render/light-detail";

test.describe.configure({ timeout: 90_000 });
const { layout } = artDebugLevel();

test("boots directly into the playable, authored art floor without fetching a page", async ({ page }) => {
  const fetches: string[] = [];
  await page.route("**/api/fetch?**", route => {
    fetches.push(route.request().url());
    return route.abort();
  });
  await page.goto("/?art-debug");
  const host = page.locator("#gameCanvas");
  await expect(page.locator("#welcomeScreen")).toBeHidden();
  await expect(page.locator("#loadingScreen")).toBeHidden();
  await expect(page.locator("#gameUi")).toBeVisible();
  await expect(host.locator("canvas")).toBeVisible({ timeout: 30_000 });
  await expect(host).toHaveAttribute("data-rooms", String(layout.nodes.length), { timeout: 60_000 });
  const fps = page.locator("#debugFps");
  if (process.env.VITE_DEBUG === "true") {
    await expect(fps).toBeVisible();
    await expect(fps).toHaveText(/^[1-9]\d* FPS\s+Tick: \d+\.\d{2} ms\s+Phaser update: \d+\.\d{2} ms\s+Render \(CPU\): \d+\.\d{2} ms\s+Between frames: \d+\.\d{2} ms$/, { timeout: 10_000 });
  } else {
    await expect(fps).toBeHidden();
  }
  await expect(host).toHaveAttribute("data-active-monsters", "0");
  await expect(host).toHaveAttribute("data-credits", "200");
  await expect(host).toHaveAttribute("data-energy", String(PLAYER_ENERGY_MAX));
  await expect(page.locator("#hudEnergyFill")).toHaveAttribute("style", /width:\s*100%/);
  expect(fetches).toEqual([]);

  const enemyRoom = layout.nodes[1]!;
  await page.evaluate(({ x, y }) => {
    (window as Window & { __webcrawlTest?: { teleportPlayerTo: (x: number, y: number) => void } })
      .__webcrawlTest?.teleportPlayerTo(x, y);
  }, { x: enemyRoom.x, y: enemyRoom.y + 150 });
  await expect(host).toHaveAttribute("data-active-monsters", "1");
  const heavy = REGULAR_MONSTER_DEFINITIONS["melee-heavy"];
  const expectedSpriteOffset = { x: heavy.visualOffset.x * heavy.size, y: heavy.visualOffset.y * heavy.size };
  await expect.poll(() => page.evaluate(roomId => {
    const scene = (window as unknown as Window & { __webcrawlScene: import("phaser").Scene }).__webcrawlScene;
    const container = scene.children.list.find(object => object.getData("monsterId") === `${roomId}::authored-monster-0`) as
      import("phaser").GameObjects.Container | undefined;
    const sprite = container?.getByName("sprite") as import("phaser").GameObjects.Sprite | undefined;
    return sprite ? { x: sprite.x, y: sprite.y } : null;
  }, enemyRoom.id)).toEqual(expectedSpriteOffset);

  await page.evaluate(() => {
    (window as Window & { __webcrawlTest?: { setPlayerInvulnerable: (enabled: boolean) => void } })
      .__webcrawlTest?.setPlayerInvulnerable(true);
  });
  const minibossRooms = layout.nodes.filter(room => room.tag === "miniboss");
  for (const [index, minibossRoom] of minibossRooms.entries()) {
    await page.evaluate(({ x, y }) => {
      (window as Window & { __webcrawlTest?: { teleportPlayerTo: (x: number, y: number) => void } })
        .__webcrawlTest?.teleportPlayerTo(x, y);
    }, { x: minibossRoom.x, y: minibossRoom.y + 150 });
    await expect(host).toHaveAttribute("data-active-minibosses", String(index + 1));
    await expect(host).toHaveAttribute("data-active-monsters", String(index + 2));
    await expect(host).toHaveAttribute("data-active-bosses", "0");
    await expect(page.locator("#bossHud")).toBeHidden();
  }

  const bossRoom = layout.nodes.find(room => room.isBossArena)!;
  await page.evaluate(({ x, y }) => {
    (window as Window & { __webcrawlTest?: { teleportPlayerTo: (x: number, y: number) => void } })
      .__webcrawlTest?.teleportPlayerTo(x, y);
  }, { x: bossRoom.x, y: bossRoom.y + 180 });
  await expect(host).toHaveAttribute("data-active-bosses", "1", { timeout: 30_000 });
  await expect(page.locator("#bossHud")).toBeVisible();
});

test("does not start another boss song after a lethal projectile hits the player", async ({ page }) => {
  await page.goto("/?art-debug");
  const host = page.locator("#gameCanvas");
  await expect(host).toHaveAttribute("data-rooms", String(layout.nodes.length), { timeout: 60_000 });
  await host.click(); // Unlock Web Audio before starting the encounter.
  const arena = layout.nodes.find(room => room.label === "kimi-spiral")!;
  await page.evaluate(({ x, y }) => {
    const target = window as unknown as Window & {
      __webcrawlScene: import("phaser").Scene;
      __webcrawlTest: {
        setPlayerInvulnerable: (enabled: boolean) => void;
        teleportPlayerTo: (x: number, y: number) => void;
      };
      __bossDeathSongs: string[];
    };
    target.__bossDeathSongs = [];
    const sound = target.__webcrawlScene.sound;
    const add = sound.add.bind(sound);
    sound.add = ((key, config) => {
      if (key.startsWith("sounds/boss/")) target.__bossDeathSongs.push(key);
      return add(key, config);
    }) as typeof sound.add;
    const api = target.__webcrawlTest;
    api.setPlayerInvulnerable(true);
    api.teleportPlayerTo(x, y);
  }, { x: arena.x, y: arena.y + 180 });
  const songs = () => page.evaluate(() =>
    (window as unknown as Window & { __bossDeathSongs: string[] }).__bossDeathSongs);
  await expect(host).toHaveAttribute("data-active-bosses", "1", { timeout: 30_000 });
  await expect.poll(songs, { timeout: 30_000 }).toHaveLength(1);
  await expect.poll(() => page.evaluate(() => {
    const scene = (window as unknown as Window & { __webcrawlScene: import("phaser").Scene }).__webcrawlScene;
    return scene.cache.audio.getKeys().filter(key => key.startsWith("sounds/boss/")).length;
  }), { timeout: 30_000 }).toBeGreaterThanOrEqual(2);

  // Prime a lethal projectile so death occurs inside updateBullets,
  // before the encounter lifecycle runs later in the same game tick.
  await page.evaluate(() => {
    const api = (window as unknown as Window & { __webcrawlTest: {
      primeEnemyBulletHit: (damage: number) => void;
      setPlayerInvulnerable: (enabled: boolean) => void;
    } }).__webcrawlTest;
    api.setPlayerInvulnerable(false);
    api.primeEnemyBulletHit(100);
  });
  await expect(page.locator("#deathModal")).toBeVisible();
  await expect.poll(() => page.evaluate(() => {
    const target = window as unknown as Window & {
      __webcrawlScene: import("phaser").Scene;
      __bossDeathSongs: string[];
    };
    return target.__bossDeathSongs.flatMap(key => target.__webcrawlScene.sound.getAll(key))
      .map(sound => ({ key: sound.key, playing: sound.isPlaying, pendingRemove: sound.pendingRemove }));
  })).toEqual([]);
  expect(await songs()).toHaveLength(1);
});

test("shows a dormant grayscale boss before the arena doors lock and wakes it afterward", async ({ page }) => {
  await page.goto("/?art-debug");
  const host = page.locator("#gameCanvas");
  await expect(host).toHaveAttribute("data-rooms", String(layout.nodes.length), { timeout: 60_000 });
  const arena = layout.nodes.find(room => room.isBossArena)!;
  const door = layout.links.find(link => link.target.id === arena.id)!.points[0]!;
  await page.evaluate(({ x, y }) => {
    const api = (window as unknown as Window & { __webcrawlTest: {
      teleportPlayerTo: (x: number, y: number) => void;
      setPlayerInvulnerable: (enabled: boolean) => void;
    } }).__webcrawlTest;
    api.setPlayerInvulnerable(true);
    api.teleportPlayerTo(x, y);
  }, { x: door.x + 60, y: door.y });

  const bossAppearance = () => page.evaluate(roomId => {
    const api = (window as unknown as Window & { __webcrawlTest: {
      monsters: () => Array<{ id: string; roomId: number; bossKind?: string; active: boolean; hp: number }>;
    } }).__webcrawlTest;
    const boss = api.monsters().find(monster => monster.roomId === roomId && monster.bossKind);
    const scene = (window as unknown as Window & { __webcrawlScene: import("phaser").Scene }).__webcrawlScene;
    const container = scene.children.list.find(object => object.getData("monsterId") === boss?.id) as
      import("phaser").GameObjects.Container | undefined;
    const sprite = container?.getByName("sprite") as import("phaser").GameObjects.Sprite | undefined;
    return {
      active: boss?.active, hp: boss?.hp, visible: container?.visible ?? false,
      grayscale: Boolean(sprite?.getData("stunGrayscale")), paused: sprite?.anims.isPaused,
      offset: sprite ? { x: sprite.x, y: sprite.y } : null,
    };
  }, arena.id);
  await expect.poll(bossAppearance).toMatchObject({ active: false, visible: true, grayscale: true, paused: true });
  const dormant = await bossAppearance();
  const dormantHp = dormant.hp;
  const restingOffset = dormant.offset!;
  await expect(host).toHaveAttribute("data-active-bosses", "0");
  await expect(host).toHaveAttribute("data-boss-room-light-color", "ffffff");
  const doorLight = await page.evaluate(({ x, y, radius, verticalOffset }) => {
    const scene = (window as unknown as Window & { __webcrawlScene: import("phaser").Scene }).__webcrawlScene;
    const light = scene.lights.lights.find(item => item.x === x && item.y === y + verticalOffset && item.radius === radius);
    return light ? [light.color.r, light.color.g, light.color.b].map(channel => Math.round(channel * 255)) : null;
  }, { x: door.x, y: door.y, radius: WORLD_GEOMETRY.doorOpeningWidth,
    verticalOffset: WORLD_GEOMETRY.verticalDoorPassableOffsetY });
  expect(doorLight).toEqual([255, 61, 66]);

  await page.evaluate(() => {
    const scene = (window as unknown as Window & { __webcrawlScene: import("phaser").Scene }).__webcrawlScene;
    const captured = { sounds: [] as string[], explosions: 0 };
    (window as unknown as Window & { __bossIntro: typeof captured }).__bossIntro = captured;
    const addSound = scene.sound.add.bind(scene.sound);
    scene.sound.add = ((key, config) => {
      captured.sounds.push(key);
      return addSound(key, config);
    }) as typeof scene.sound.add;
    const addSprite = scene.add.sprite.bind(scene.add);
    scene.add.sprite = ((x, y, texture, frame) => {
      if (typeof texture === "string" && texture.includes("/effects/explosion/")) captured.explosions += 1;
      return addSprite(x, y, texture, frame);
    }) as typeof scene.add.sprite;
  });

  await page.evaluate(({ x, y }) => {
    (window as unknown as Window & { __webcrawlTest: { teleportPlayerTo: (x: number, y: number) => void } })
      .__webcrawlTest.teleportPlayerTo(x, y);
  }, { x: door.x + 101, y: door.y });
  await expect(host).toHaveAttribute("data-boss-room-light-color", "ff3d42");
  await expect.poll(bossAppearance).toMatchObject({ active: false, hp: dormantHp });
  const intro = () => page.evaluate(() =>
    (window as unknown as Window & { __bossIntro: { sounds: string[]; explosions: number } }).__bossIntro);
  await expect.poll(async () => (await intro()).sounds).toContain("sfx-boss-alert");
  expect((await intro()).sounds.some(key => key.startsWith("sounds/boss/"))).toBe(false);
  await expect.poll(async () => {
    const state = await page.evaluate(({ roomId, restingOffset }) => {
      const scene = (window as unknown as Window & { __webcrawlScene: import("phaser").Scene }).__webcrawlScene;
      const boss = (window as unknown as Window & { __webcrawlTest: { monsters: () => Array<{ id: string; roomId: number; bossKind?: string }> } })
        .__webcrawlTest.monsters().find(monster => monster.roomId === roomId && monster.bossKind);
      const container = scene.children.list.find(object => object.getData("monsterId") === boss?.id) as
        import("phaser").GameObjects.Container | undefined;
      const sprite = container?.getByName("sprite") as import("phaser").GameObjects.Sprite | undefined;
      return { active: (window as unknown as Window & { __webcrawlTest: { monsters: () => Array<{ id: string; active: boolean }> } })
        .__webcrawlTest.monsters().find(monster => monster.id === boss?.id)?.active,
      displacement: Math.hypot((sprite?.x ?? restingOffset.x) - restingOffset.x,
        (sprite?.y ?? restingOffset.y) - restingOffset.y) };
    }, { roomId: arena.id, restingOffset });
    return !state.active && state.displacement > 0.1;
  }).toBe(true);
  await expect.poll(bossAppearance, { timeout: 30_000 })
    .toMatchObject({ active: true, visible: true, grayscale: false, hp: dormantHp });
  await expect.poll(bossAppearance).toMatchObject({ offset: restingOffset });
  await expect(host).toHaveAttribute("data-active-bosses", "1");
  expect((await intro()).explosions).toBeGreaterThan(0);
  await expect.poll(async () => (await intro()).sounds.some(key => key.startsWith("sounds/boss/boss")),
    { timeout: 30_000 }).toBe(true);
});

test("opens, renders and activates every art-debug boss arena independently", async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto("/?art-debug");
  const host = page.locator("#gameCanvas");
  await expect(host).toHaveAttribute("data-rooms", String(layout.nodes.length), { timeout: 60_000 });
  await page.evaluate(() => {
    (window as Window & { __webcrawlTest?: { setPlayerInvulnerable: (enabled: boolean) => void } })
      .__webcrawlTest?.setPlayerInvulnerable(true);
  });

  for (const [index, arena] of layout.nodes.filter(room => room.isBossArena).entries()) {
    const door = layout.links.find(link => link.target.id === arena.id)!.points.at(-1)!;
    const bossState = () => page.evaluate(roomId => {
      const api = (window as unknown as Window & { __webcrawlTest: {
        monsters: () => Array<{ id: string; roomId: number; bossKind?: string; active: boolean; dead: boolean }>;
      } }).__webcrawlTest;
      const boss = api.monsters().find(monster => monster.roomId === roomId && monster.bossKind);
      const scene = (window as unknown as Window & { __webcrawlScene: import("phaser").Scene }).__webcrawlScene;
      const container = scene.children.list.find(object => object.getData("monsterId") === boss?.id) as
        import("phaser").GameObjects.Container | undefined;
      const sprite = container?.getByName("sprite") as import("phaser").GameObjects.Sprite | undefined;
      return { id: boss?.id, active: boss?.active, dead: boss?.dead, visible: container?.visible ?? false,
        grayscale: Boolean(sprite?.getData("stunGrayscale")) };
    }, arena.id);

    await page.evaluate(({ x, y }) => {
      (window as unknown as Window & { __webcrawlTest: { teleportPlayerTo: (x: number, y: number) => void } })
        .__webcrawlTest.teleportPlayerTo(x, y);
    }, { x: door.x + 60, y: door.y });
    await expect.poll(bossState).toMatchObject({ active: false, visible: true, grayscale: true });
    expect(Number(await host.getAttribute("data-arena-doors-locked"))).toBe(0);

    await page.evaluate(({ x, y }) => {
      (window as unknown as Window & { __webcrawlTest: { teleportPlayerTo: (x: number, y: number) => void } })
        .__webcrawlTest.teleportPlayerTo(x, y);
    }, { x: door.x + 101, y: door.y });
    await expect.poll(bossState, { timeout: 30_000 }).toMatchObject({ active: true, visible: true, grayscale: false });
    await expect.poll(async () => Number(await host.getAttribute("data-arena-doors-locked"))).toBeGreaterThan(0);

    if (index === 0) {
      const reinforcement = await page.evaluate(() => {
        const api = (window as unknown as Window & { __webcrawlTest: {
          primeSpawnerSpawn: () => { id: string } | null;
          monsters: () => Array<{ id: string; roomId: number }>;
        } }).__webcrawlTest;
        const spawned = api.primeSpawnerSpawn();
        return spawned ? api.monsters().find(monster => monster.id === spawned.id)?.roomId : null;
      });
      expect(reinforcement).toBe(arena.id);
    }

    const id = (await bossState()).id!;
    await page.evaluate(bossId => {
      (window as unknown as Window & { __webcrawlTest: { hitMonster: (id: string, damage: number) => void } })
        .__webcrawlTest.hitMonster(bossId, 1_000_000);
    }, id);
    await expect.poll(bossState).toMatchObject({ dead: true });
    const livingMinions = await page.evaluate(roomId =>
      (window as unknown as Window & { __webcrawlTest: {
        monsters: () => Array<{ id: string; roomId: number; dead: boolean }>;
      } }).__webcrawlTest.monsters().filter(monster => monster.roomId === roomId && !monster.dead)
        .map(monster => monster.id), arena.id);
    if (index === 0) expect(livingMinions.length).toBeGreaterThan(0);
    if (livingMinions.length) await expect.poll(async () => Number(await host.getAttribute("data-arena-doors-locked")))
      .toBeGreaterThan(0);
    await page.evaluate(ids => {
      const api = (window as unknown as Window & { __webcrawlTest: {
        hitMonster: (id: string, damage: number) => void;
      } }).__webcrawlTest;
      ids.forEach(minionId => api.hitMonster(minionId, 1_000_000));
    }, livingMinions);
    await expect(host).toHaveAttribute("data-arena-doors-locked", "0");
    if (index === 0) {
      const afterVictory = await page.evaluate(roomId => {
        const api = (window as unknown as Window & { __webcrawlTest: {
          primeSpawnerSpawn: () => { id: string } | null;
          monsters: () => Array<{ roomId: number; dead: boolean }>;
        } }).__webcrawlTest;
        api.primeSpawnerSpawn();
        return api.monsters().filter(monster => monster.roomId === roomId && !monster.dead).length;
      }, arena.id);
      expect(afterVictory).toBe(0);
    }
  }
});

for (const detail of ["none", "low", "medium", "high"] as const satisfies readonly LightDetail[]) {
  test(`applies ${detail} lighting to the art floor`, async ({ page }) => {
    await page.addInitScript(({ key, detail }) => localStorage.setItem(key, detail), {
      key: LIGHT_DETAIL_STORAGE_KEY,
      detail,
    });
    await page.goto("/?art-debug");
    const host = page.locator("#gameCanvas");
  await expect(host).toHaveAttribute("data-rooms", String(layout.nodes.length), { timeout: 60_000 });
    await expect(host).toHaveAttribute("data-light-detail", detail);
    await expect(host).toHaveAttribute("data-lighting-mode", detail === "none" ? "disabled" : "webgl");
    await expect(host).toHaveAttribute("data-flashlight-active", detail === "none" ? "false" : "true");
    if (detail !== "none") {
      await expect.poll(async () => Number(await host.getAttribute("data-room-lights"))).toBeGreaterThan(0);
    }
    await expect(host).toHaveAttribute("data-aura-mode", detail === "medium" || detail === "high" ? "light2d" : "off");
    await expect(host).toHaveAttribute("data-bullet-glow-mode", detail === "high" ? "batched-light2d" : "off");
    await expect(host).toHaveAttribute("data-player-light", detail === "medium" || detail === "high" ? "true" : "false");
    const shadows = Number(await host.getAttribute("data-scenery-shadows"));
    if (detail === "medium" || detail === "high") expect(shadows).toBeGreaterThan(0);
    else expect(shadows).toBe(0);
    const effectLights = await page.evaluate(() => {
      (window as Window & { __webcrawlTest?: { spawnHealingEffect: () => void } }).__webcrawlTest?.spawnHealingEffect();
      return document.querySelector<HTMLElement>("#gameCanvas")?.dataset.effectLights;
    });
    expect(effectLights).toBe(detail === "high" ? "1" : "0");
  });
}

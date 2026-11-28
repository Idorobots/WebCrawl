import { expect, test, type Page } from "@playwright/test";
import type { SecurityDoor } from "../../src/client/domain/corridor-encounters";
import { SECURITY_DOOR_MAX_HP, SECURITY_DOOR_RADIUS } from "../../src/client/domain/corridor-encounters";
import { ROOM_AMBUSH_TRIGGER_RADIUS, sceneryAmbushOutcome } from "../../src/client/domain/generation";
import { pointInCorridor, pointInRoomFloor } from "../../src/client/domain/geometry";
import { DECORATION_DEFINITIONS, REGULAR_MONSTER_DEFINITIONS, SCENERY_DEFINITIONS, WORLD_GEOMETRY } from "../../src/client/domain/world-specs";
import { worldPoint } from "../../src/client/domain/object-geometry";
import { securityDoorLeafFootprint } from "../../src/client/domain/wall-collision";
import { doorModuleStyles } from "../../src/client/render/corridor-render-plan";
import { LIGHT_DETAIL_STORAGE_KEY } from "../../src/client/render/light-detail";
import type { Decoration, DungeonLayout, Monster, Point, PowerupKind, WeaponKind } from "../../src/client/types";

type TestWindow = Window & {
  __webcrawlScene: import("phaser").Scene;
  __webcrawlTest: {
    layout(): DungeonLayout;
    securityDoors(): SecurityDoor[];
    discoveredCorridors(): string[];
    discoveredRooms(): number[];
    closedSecurityDoors(): string[];
    lastMonsterPathSearchAt(id: string): number | undefined;
    placeCorridorMonster(id: string, position: Point, linkId: string): Monster | undefined;
    monsters(): Pick<Monster, "id" | "kind" | "x" | "y" | "roomId" | "spawnCorridorId" | "active" | "dead" | "speed" | "bossKind">[];
    scenery(): Pick<Decoration, "id" | "definitionId" | "x" | "y" | "roomId" | "corridorId" | "destructible" | "destroyed" | "roomAmbush">[];
    loot(): Array<Point & { id: string; kind: string; placement: string | null; powerup: PowerupKind | null }>;
    teleportPlayerTo(x: number, y: number): void;
    setPlayerInvulnerable(enabled: boolean): void;
    defeatAllMonsters(): void;
    setMonsterAggroRadius(radius: number): void;
    equipWeapon(kind: WeaponKind, ammo: number): void;
    setWeaponAmmo(ammo: number): void;
    shoot(target: Point): boolean;
    hitMonster(id: string, damage: number): void;
    destroyScenery(id: string): void;
    gameTickAt(): number | null;
    navigate(url: string): Promise<void>;
    goBack(): Promise<void>;
  };
  __doorShooter?: Monster;
  __doorShots?: Array<{ at: number; kind: Monster["attackKind"] }>;
  __doorShotVolumes?: number[];
};

const url = "https://example.com/corridor-encounters";
const html = `<body><nav><ul>${Array.from({ length: 12 }, (_, index) =>
  `<li><a href="/nav-${index}">Navigation ${index}</a></li>`
).join("")}</ul></nav><main>${Array.from({ length: 20 }, (_, index) =>
  `<article id="entry-${index}"><h1>Article ${index}</h1><p>First paragraph.</p><p>Second paragraph.</p></article>`
).join("")}</main></body>`;

async function openFixture(page: Page, fixtureUrl = url, fixtureHtml = html) {
  await page.addInitScript(key => localStorage.setItem(key, "low"), LIGHT_DETAIL_STORAGE_KEY);
  await page.route("**/api/fetch?**", route => route.fulfill({ contentType: "text/html", body: fixtureHtml }));
  await page.route("https://example.com/**", route => route.fulfill({ contentType: "text/html", body: fixtureHtml }));
  await page.goto("/");
  await page.getByRole("button", { name: "Sign In" }).click();
  await page.locator("#welcomeUrlInput").fill(fixtureUrl);
  await page.getByRole("button", { name: "Go" }).click();
  const host = page.locator("#gameCanvas");
  await expect(host).toHaveAttribute("data-rooms", /[1-9]\d*/, { timeout: 60_000 });
  return host;
}

const teleport = (page: Page, point: Point) => page.evaluate(({ x, y }) =>
  (window as unknown as TestWindow).__webcrawlTest.teleportPlayerTo(x, y), point);

const revisitFloor = (page: Page) => page.evaluate(async () => {
  const api = (window as unknown as TestWindow).__webcrawlTest;
  await api.navigate("https://example.com/another-floor");
  await api.goBack();
});

test("opening one script doorway opens its connected siblings and plays one alert", async ({ page }) => {
  test.setTimeout(90_000);
  const fixture = `<body><main>${Array.from({ length: 12 }, (_, index) =>
    `<script>function room${index}(){ return ${index}; }</script>`).join("")}</main></body>`;
  await openFixture(page, `${url}-scripts`, fixture);
  const setup = await page.evaluate(() => {
    const { __webcrawlTest: api, __webcrawlScene: scene } = window as unknown as TestWindow;
    api.setPlayerInvulnerable(true);
    api.setMonsterAggroRadius(0);
    const sounds: string[] = [];
    const add = scene.sound.add.bind(scene.sound);
    scene.sound.add = ((key, config) => {
      if (key === "sfx-script-alert") sounds.push(key);
      return add(key, config);
    }) as typeof scene.sound.add;
    (window as unknown as Window & { __scriptAlerts: string[] }).__scriptAlerts = sounds;
    const layout = api.layout();
    const forks = new Map<string, DungeonLayout["links"]>();
    for (const link of layout.links) {
      if (!link.forkId || link.source.tag === "script" || link.target.tag !== "script" || link.target.isBossArena) continue;
      const links = forks.get(link.forkId) ?? [];
      links.push(link);
      forks.set(link.forkId, links);
    }
    const group = [...forks.values()].find(links => links.length >= 2 &&
      links.some(link => api.monsters().some(monster => monster.roomId === link.target.id && !monster.spawnCorridorId)));
    if (!group) return null;
    return { source: { x: group[0]!.source.x, y: group[0]!.source.y },
      links: group.map(link => ({ id: link.id, targetId: link.target.id,
        start: link.points[0]!, end: link.points.at(-1)!, direction: link.direction,
        targetDirection: link.targetDirection! })) };
  });
  expect(setup).not.toBeNull();
  const group = setup!;
  await teleport(page, group.source);
  const first = group.links[0]!;
  const inward = { N: { x: 0, y: -1 }, S: { x: 0, y: 1 }, E: { x: 1, y: 0 }, W: { x: -1, y: 0 } }[first.direction];
  await teleport(page, { x: first.start.x + inward.x * 61,
    y: first.start.y + inward.y * 61 + (inward.x ? WORLD_GEOMETRY.verticalDoorPassableOffsetY : 0) });
  const before = await page.evaluate(() => ({
    alerts: (window as unknown as Window & { __scriptAlerts: string[] }).__scriptAlerts.length,
    monsters: (window as unknown as TestWindow).__webcrawlTest.monsters(),
  }));
  expect(before.alerts).toBe(0);
  const approach = { N: { x: 0, y: 1 }, S: { x: 0, y: -1 }, E: { x: -1, y: 0 }, W: { x: 1, y: 0 } }[first.targetDirection];
  await teleport(page, { x: first.end.x + approach.x * 61,
    y: first.end.y + approach.y * 61 + (approach.x ? WORLD_GEOMETRY.verticalDoorPassableOffsetY : 0) });
  await expect.poll(() => page.evaluate(() =>
    (window as unknown as Window & { __scriptAlerts: string[] }).__scriptAlerts.length)).toBe(1);
  const after = await page.evaluate(() => (window as unknown as TestWindow).__webcrawlTest.monsters());
  const siblings = new Set(group.links.map(link => link.targetId));
  const newlyActive = after.filter(monster => siblings.has(monster.roomId) && !monster.spawnCorridorId &&
    !before.monsters.find(previous => previous.id === monster.id)?.active && monster.active);
  expect(newlyActive.length).toBeGreaterThan(0);
  const second = group.links[1]!;
  const half = doorModuleStyles(second.targetDirection, WORLD_GEOMETRY.segmentSize)[0]!;
  await expect.poll(() => page.evaluate(({ x, y, asset }) =>
    (window as unknown as TestWindow).__webcrawlScene.children.list.some(object => {
      const image = object as import("phaser").GameObjects.Image;
      return image.x === x && image.y === y && image.texture?.key === `asset:${asset}`;
    }), { x: second.end.x + half.offsetX, y: second.end.y + half.offsetY, asset: half.asset })).toBe(true);
  await revisitFloor(page);
  expect(await page.evaluate(() =>
    (window as unknown as Window & { __scriptAlerts: string[] }).__scriptAlerts.length)).toBe(1);
});

test("a regular room's security entrance stays closed until reveal and stays opened on revisit", async ({ page }) => {
  test.setTimeout(120_000);
  const host = await openFixture(page);
  const setup = await page.evaluate(segmentSize => {
    const api = (window as unknown as TestWindow).__webcrawlTest;
    api.setPlayerInvulnerable(true);
    api.setMonsterAggroRadius(0);
    api.defeatAllMonsters();
    const layout = api.layout();
    const door = api.securityDoors().find(item => item.roomDoorRoomId !== undefined &&
      !api.discoveredRooms().includes(item.roomDoorRoomId) &&
      layout.links.some(link => link.id === item.linkId && !link.direct &&
        Math.hypot(link.source.x - link.target.x, link.source.y - link.target.y) > 6 * segmentSize));
    const link = layout.links.find(candidate => candidate.id === door?.linkId);
    return door && link ? { id: door.id, roomId: door.roomDoorRoomId!, source: link.source, start: link.points[0]!, end: door.position,
      direction: link.direction, targetDirection: link.targetDirection ??
        ({ N: "S", E: "W", S: "N", W: "E" } as const)[link.direction], side: door.side } : null;
  }, WORLD_GEOMETRY.segmentSize);
  expect(setup).not.toBeNull();
  const { id, roomId, source, start, end, direction, targetDirection, side } = setup!;
  await teleport(page, source);
  const inward = { N: { x: 0, y: -1 }, S: { x: 0, y: 1 }, E: { x: 1, y: 0 }, W: { x: -1, y: 0 } }[direction];
  await teleport(page, { x: start.x + inward.x * 61,
    y: start.y + inward.y * 61 + (inward.x ? WORLD_GEOMETRY.verticalDoorPassableOffsetY : 0) });
  const outward = { N: { x: 0, y: -1 }, S: { x: 0, y: 1 }, E: { x: 1, y: 0 }, W: { x: -1, y: 0 } }[targetDirection];
  const approach = (distance: number) => ({ x: end.x + outward.x * distance,
    y: end.y + outward.y * distance + (outward.x ? WORLD_GEOMETRY.verticalDoorPassableOffsetY : 0) });
  await teleport(page, approach(2.5 * WORLD_GEOMETRY.segmentSize));
  await expect.poll(() => page.evaluate(({ id, doorY, radius }) => {
    const { __webcrawlTest: api, __webcrawlScene: scene } = window as unknown as TestWindow;
    const door = api.securityDoors().find(item => item.id === id)!;
    const light = scene.lights.lights.find(candidate => candidate.x === door.x &&
      candidate.y === door.y + (door.side === "E" ? doorY : 0) && candidate.radius === radius);
    return { opened: door.roomDoorOpened, color: light ? [light.color.r, light.color.g, light.color.b]
      .map(value => Math.round(value * 255)) : null };
  }, { id, doorY: WORLD_GEOMETRY.verticalDoorPassableOffsetY, radius: WORLD_GEOMETRY.doorOpeningWidth }))
    .toEqual({ opened: false, color: [98, 255, 167] });
  const beforeReveal = approach(WORLD_GEOMETRY.segmentSize);
  await teleport(page, beforeReveal);
  await expect(host).toHaveAttribute("data-player-x", String(Math.round(beforeReveal.x)));
  await expect(host).toHaveAttribute("data-player-y", String(Math.round(beforeReveal.y)));
  const tick = await page.evaluate(() => (window as unknown as TestWindow).__webcrawlTest.gameTickAt());
  await expect.poll(() => page.evaluate(() =>
    (window as unknown as TestWindow).__webcrawlTest.gameTickAt() ?? 0)).toBeGreaterThan(tick ?? 0);
  expect(await page.evaluate(({ id, roomId }) => {
    const api = (window as unknown as TestWindow).__webcrawlTest;
    const door = api.securityDoors().find(door => door.id === id)!;
    return { revealed: api.discoveredRooms().includes(roomId), opened: door.roomDoorOpened,
      armed: door.armedAt !== undefined, closed: api.closedSecurityDoors().includes(id) };
  }, { id, roomId })).toEqual({ revealed: false, opened: false, armed: false, closed: true });
  const reveal = approach(WORLD_GEOMETRY.segmentSize / 2 - 3);
  await teleport(page, reveal);
  await expect(host).toHaveAttribute("data-player-x", String(Math.round(reveal.x)));
  await expect(host).toHaveAttribute("data-player-y", String(Math.round(reveal.y)));
  await expect.poll(() => page.evaluate(({ id, roomId }) => {
    const api = (window as unknown as TestWindow).__webcrawlTest;
    return { revealed: api.discoveredRooms().includes(roomId),
      opened: api.securityDoors().find(door => door.id === id)?.roomDoorOpened };
  }, { id, roomId })).toEqual({ revealed: true, opened: true });
  const half = doorModuleStyles(side, WORLD_GEOMETRY.segmentSize)[0]!;
  await expect.poll(() => page.evaluate(({ x, y }) =>
    (window as unknown as TestWindow).__webcrawlScene.children.list.flatMap(object => {
      const image = object as import("phaser").GameObjects.Image;
      return image.x === x && image.y === y && image.texture?.key ? [image.texture.key] : [];
    }), { x: end.x + half.offsetX, y: end.y + half.offsetY }), { timeout: 20_000 }).toContain(`asset:${half.asset}`);
  await revisitFloor(page);
  expect(await page.evaluate(id => (window as unknown as TestWindow).__webcrawlTest.securityDoors()
    .find(door => door.id === id)?.roomDoorOpened, id)).toBe(true);
});

test("compound corridors reveal furnishings, rooms show debris, and security doors trap encounters", async ({ page }) => {
  test.setTimeout(90_000);
  const host = await openFixture(page);
  const initial = await page.evaluate(() => {
    const api = (window as unknown as TestWindow).__webcrawlTest;
    api.setPlayerInvulnerable(true);
    api.setMonsterAggroRadius(0);
    return { doors: api.securityDoors(), monsters: api.monsters(), layout: api.layout(), scenery: api.scenery() };
  });
  const furnishing = initial.scenery.find(item => {
    if (!item.id.endsWith("::furnishing")) return false;
    const link = initial.layout.links.find(link => link.id === item.corridorId);
    return link?.forkPointIndex !== undefined &&
      pointInCorridor(item.x, item.y, { ...link, points: link.points.slice(link.forkPointIndex) });
  });
  expect(furnishing).toBeDefined();
  const furnishingLink = initial.layout.links.find(link => link.id === furnishing!.corridorId)!;
  const furnishingArt = Object.values(DECORATION_DEFINITIONS).find(definition => definition.definitionId === furnishing!.definitionId)!
    .visual.normal.frames[0]!;
  const sceneryVisible = ({ x, y }: Point, assets: string[]) => page.evaluate(({ x, y, assets }) =>
    (window as unknown as TestWindow).__webcrawlScene.children.list.some(object => {
      const container = object as import("phaser").GameObjects.Container;
      return container.type === "Container" && container.visible && container.x === x && container.y === y &&
        container.list.some(child => assets.includes((child as import("phaser").GameObjects.Image).texture?.key));
    }), { x, y, assets: assets.map(asset => `asset:${asset}`) });
  const furnishingVisible = () => sceneryVisible(furnishing!, [furnishingArt]);
  expect(await furnishingVisible()).toBe(false);
  const root = initial.layout.nodes.find(room => room.isRoot)!;
  const roomDebris = initial.scenery.find(item => item.roomId === root.id && item.id.endsWith("::floor-debris"));
  expect(roomDebris).toBeDefined();
  await expect.poll(() => sceneryVisible(roomDebris!, SCENERY_DEFINITIONS.flatMap(definition => [...definition.visual.normal.frames]))).toBe(true);
  const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
  const door = initial.doors.find(item => item.roomDoorRoomId === undefined && initial.monsters.some(monster =>
    monster.spawnCorridorId === item.linkId && distance(monster, item.position) <= SECURITY_DOOR_RADIUS));
  expect(door, `Expected a populated security door; found ${initial.doors.length} doors`).toBeDefined();
  const link = initial.layout.links.find(link => link.id === door!.linkId)!;
  const nearbyMonster = initial.monsters.find(monster => monster.spawnCorridorId === link.id &&
    distance(monster, door!.position) <= SECURITY_DOOR_RADIUS)!;
  expect(nearbyMonster.active).toBe(false);
  const { x, y } = door!.position;
  const horizontal = door!.side === "E";
  const step = Math.sign(horizontal ? x - nearbyMonster.x : y - nearbyMonster.y) * 110;
  const from = { x: x + (horizontal ? step : 0), y: y + (horizontal ? 0 : step) };
  const target = { x, y: y - 32 };
  const state = () => page.evaluate(({ id, center, radius }) => {
    const { __webcrawlTest: api, __webcrawlScene: scene } = window as unknown as TestWindow;
    const light = scene.lights.lights.find(light => light.x === center.x && light.y === center.y && light.radius === radius);
    const color = light ? [light.color.r, light.color.g, light.color.b].map(channel => Math.round(channel * 255)) : null;
    const bar = scene.children.getByName(`security-door-health:${id}`) as import("phaser").GameObjects.Container | null;
    return { hp: api.securityDoors().find(item => item.id === id)?.hp, visible: light?.visible, color,
      barWidth: bar?.getByName<import("phaser").GameObjects.Rectangle>("hp")?.width ?? null };
  }, {
    id: door!.id,
    center: { x, y: y + (horizontal ? WORLD_GEOMETRY.verticalDoorPassableOffsetY : 0) },
    radius: WORLD_GEOMETRY.doorOpeningWidth,
  });
  const revealCorridor = async (link: DungeonLayout["links"][number]) => {
    const start = link.points[0]!;
    const inward = { N: { x: 0, y: 1 }, S: { x: 0, y: -1 }, E: { x: -1, y: 0 }, W: { x: 1, y: 0 } }[link.direction];
    const reveal = {
      x: start.x + inward.x * 61,
      y: start.y + inward.y * 61 + (inward.x ? WORLD_GEOMETRY.verticalDoorPassableOffsetY : 0),
    };
    // Visit the source room before revealing the corridor at its exit.
    await teleport(page, reveal);
    await expect(host).toHaveAttribute("data-player-x", String(Math.round(reveal.x)));
    await expect(host).toHaveAttribute("data-player-y", String(Math.round(reveal.y)));
    await teleport(page, reveal);
  };

  expect(await state()).toMatchObject({ visible: false });
  await revealCorridor(link);
  await expect.poll(() => page.evaluate(id => (window as unknown as TestWindow).__webcrawlTest.monsters()
    .find(monster => monster.id === id)?.active, nearbyMonster.id)).toBe(true);
  await teleport(page, from);
  await expect(host).toHaveAttribute("data-player-x", String(Math.round(from.x)));
  await expect(host).toHaveAttribute("data-player-y", String(Math.round(from.y)));
  await expect.poll(state).toEqual({ hp: SECURITY_DOOR_MAX_HP, visible: true, color: [255, 151, 44], barWidth: null });
  // Travel toward the monster on the opposite side; the sealed door blocks movement.
  const key = horizontal ? (step > 0 ? "KeyA" : "KeyD") : (step > 0 ? "KeyW" : "KeyS");
  const axis = horizontal ? "x" : "y";
  await page.keyboard.down(key);
  await expect.poll(async () => Math.abs(Number(await host.getAttribute(`data-player-${axis}`)) - from[axis]))
    .toBeGreaterThan(30);
  await page.keyboard.up(key);
  await teleport(page, door!.position);
  expect(Number(await host.getAttribute(`data-player-${axis}`))).not.toBe(door!.position[axis]);

  const shoot = () => page.evaluate(target => {
    const api = (window as unknown as TestWindow).__webcrawlTest;
    api.setWeaponAmmo(20);
    return api.shoot(target);
  }, target);
  await teleport(page, from);
  await page.evaluate(() => (window as unknown as TestWindow).__webcrawlTest.equipWeapon("needle-rail", 20));
  expect(await shoot()).toBe(true);
  await expect.poll(async () => (await state()).hp).toBeLessThan(SECURITY_DOOR_MAX_HP);
  const damaged = await state();
  expect(damaged).toMatchObject({ visible: true, color: [255, 151, 44] });
  expect(damaged.barWidth).toBeCloseTo(44 * damaged.hp! / SECURITY_DOOR_MAX_HP);

  // Hold fire and let the monster attack the other side without running A*.
  await page.evaluate(() => (window as unknown as TestWindow).__webcrawlTest.setMonsterAggroRadius(1000));
  await expect.poll(async () => (await state()).barWidth ?? Infinity, { timeout: 10_000 }).toBeLessThan(damaged.barWidth!);
  const searches = await page.evaluate(id => {
    const api = (window as unknown as TestWindow).__webcrawlTest;
    api.setMonsterAggroRadius(0);
    return api.lastMonsterPathSearchAt(id);
  }, nearbyMonster.id);
  expect(searches).toBeUndefined();
  await expect.poll(async () => {
    if ((await state()).hp !== 0) await shoot();
    return state();
  }, { intervals: [140], timeout: 10_000 }).toMatchObject({ hp: 0, visible: false, barWidth: null });
  const half = doorModuleStyles(door!.side, WORLD_GEOMETRY.segmentSize)[0]!;
  await expect.poll(() => page.evaluate(({ x, y, asset }) => {
    const scene = (window as unknown as TestWindow).__webcrawlScene;
    return scene.children.list.some(object => {
      const image = object as import("phaser").GameObjects.Image;
      return image.x === x && image.y === y && image.texture?.key === `asset:${asset}`;
    });
  }, { x: x + half.offsetX, y: y + half.offsetY, asset: half.asset })).toBe(true);
  await expect.poll(async () => {
    await teleport(page, door!.position);
    return Number(await host.getAttribute(`data-player-${axis}`));
  }).toBe(Math.round(door!.position[axis]));

  await revealCorridor(furnishingLink);
  await expect.poll(furnishingVisible).toBe(true);
  await revisitFloor(page);
  await expect(host).toHaveAttribute("data-floor", "1");
  await teleport(page, door!.position);
  await expect.poll(state).toMatchObject({ hp: 0, visible: false, barWidth: null });
});

for (const kind of ["shooter-light", "shooter-heavy"] as const) test(`${kind} shoots security doors at point-blank range from both sides`, async ({ page }) => {
  test.setTimeout(180_000);
  const host = await openFixture(page);
  const initial = await page.evaluate(() => {
    const target = window as unknown as TestWindow;
    const api = target.__webcrawlTest;
    api.setPlayerInvulnerable(true);
    api.setMonsterAggroRadius(0);
    api.defeatAllMonsters();
    target.__doorShotVolumes = [];
    const sound = target.__webcrawlScene.sound;
    const add = sound.add.bind(sound);
    sound.add = ((key, config) => {
      if (key === "sounds/shots/weapon/blaster8.mp3") target.__doorShotVolumes!.push(config?.volume ?? 1);
      return add(key, config);
    }) as typeof sound.add;
    let previousAttack = -Infinity;
    target.__webcrawlScene.events.on("postupdate", () => {
      const monster = target.__doorShooter;
      if (!monster || !Number.isFinite(monster.lastAttackAt) || monster.lastAttackAt === previousAttack) return;
      previousAttack = monster.lastAttackAt;
      target.__doorShots!.push({ at: previousAttack, kind: monster.attackKind });
    });
    return { doors: api.securityDoors(), monsterId: api.monsters().find(item => item.kind === "melee-light")?.id };
  });
  expect(initial.monsterId).toBeDefined();
  const definition = REGULAR_MONSTER_DEFINITIONS[kind];
  const footprint = worldPoint(definition, "footprintRadii");
  for (const side of ["E", "S"] as const) for (const nearSide of [-1, 1]) {
    const door = initial.doors.find(item => item.side === side && item.roomDoorRoomId === undefined)!;
    expect(door).toBeDefined();
    const leaf = securityDoorLeafFootprint({ side, position: door.position });
    const axis = side === "E" ? "x" : "y";
    const lateral = side === "E" ? "y" : "x";
    const thickness = side === "E" ? leaf.width : leaf.height;
    const span = side === "E" ? leaf.height : leaf.width;
    const actor = { ...door.position,
      [axis]: leaf[axis] + (nearSide > 0 ? thickness : 0) + nearSide * (footprint[axis] + 1),
      [lateral]: leaf[lateral] + span / 2 };
    const player = { ...actor, [axis]: leaf[axis] + thickness / 2 - nearSide * 200 };
    await page.evaluate(() => (window as unknown as TestWindow).__webcrawlTest.setMonsterAggroRadius(0));
    await teleport(page, player);
    await expect(host).toHaveAttribute("data-player-x", String(Math.round(player.x)));
    await expect(host).toHaveAttribute("data-player-y", String(Math.round(player.y)));
    await page.evaluate(({ id, actor, linkId, definition }) => {
      const target = window as unknown as TestWindow;
      const monster = target.__webcrawlTest.placeCorridorMonster(id, actor, linkId);
      if (!monster) throw new Error("Door shooter unavailable");
      Object.assign(monster, definition, { miniboss: false, hp: 1000, maxHp: 1000,
        lastAttackAt: -Infinity, attackKind: undefined });
      target.__doorShooter = monster;
      target.__doorShots = [];
      target.__webcrawlScene.cameras.main.stopFollow().centerOn(actor.x, actor.y);
    }, { id: initial.monsterId!, actor, linkId: door.linkId, definition });
    await expect.poll(() => page.evaluate(id =>
      (window as unknown as TestWindow).__webcrawlTest.closedSecurityDoors().includes(id), door.id)).toBe(true);
    const hp = await page.evaluate(id => {
      const api = (window as unknown as TestWindow).__webcrawlTest;
      const hp = api.securityDoors().find(item => item.id === id)!.hp;
      (window as unknown as TestWindow).__doorShotVolumes = [];
      api.setMonsterAggroRadius(Infinity);
      return hp;
    }, door.id);
    await expect.poll(() => page.evaluate(id =>
      (window as unknown as TestWindow).__webcrawlTest.securityDoors().find(item => item.id === id)!.hp,
    door.id), { timeout: 20_000 }).toBeLessThanOrEqual(hp - definition.attackDamage * 2);
    const result = await page.evaluate(() => {
      const target = window as unknown as TestWindow;
      target.__webcrawlTest.setMonsterAggroRadius(0);
      return { shots: target.__doorShots!, lastSearch: target.__doorShooter!.lastPathSearchAt,
        position: { x: target.__doorShooter!.x, y: target.__doorShooter!.y }, volumes: target.__doorShotVolumes! };
    });
    expect(result.position).toEqual(actor);
    expect(result.lastSearch).toBeUndefined();
    expect(result.shots.length).toBeGreaterThanOrEqual(2);
    expect(result.shots.every(shot => shot.kind === "ranged")).toBe(true);
    expect(result.volumes.length).toBeGreaterThanOrEqual(2);
    const expectedVolume = 0.2 * (1 - Math.hypot(actor.x - player.x, actor.y - player.y) / 1_800) ** 2;
    for (const volume of result.volumes) expect(volume).toBeCloseTo(expectedVolume, 5);
    for (let index = 1; index < result.shots.length; index++) {
      expect(result.shots[index]!.at - result.shots[index - 1]!.at).toBeGreaterThanOrEqual(definition.attackCooldownMs);
    }
  }
});

test("monsters reach a sealed security door around a corridor bend without repeated player searches", async ({ page }) => {
  test.setTimeout(120_000);
  await openFixture(page);
  const setup = await page.evaluate(() => {
    const api = (window as unknown as TestWindow).__webcrawlTest;
    api.setPlayerInvulnerable(true);
    api.setMonsterAggroRadius(0);
    const layout = api.layout();
    const monster = api.monsters().find(item => !item.dead && item.kind === "melee-light");
    if (!layout || !monster) return null;
    for (const door of api.securityDoors()) {
      if (door.roomDoorRoomId !== undefined) continue;
      const link = layout.links.find(item => item.id === door.linkId);
      if (!link) continue;
      const runs = link.points.slice(1).map((end, index) => {
        const start = link.points[index]!;
        return { start, end, length: Math.hypot(end.x - start.x, end.y - start.y) };
      });
      for (let index = 1; index < runs.length; index++) {
        const previous = runs[index - 1]!;
        const run = runs[index]!;
        if (previous.length < 700 || run.length < 340) continue;
        const along = (door.x - run.start.x) * (run.end.x - run.start.x) / run.length +
          (door.y - run.start.y) * (run.end.y - run.start.y) / run.length;
        const beforeBend = (door.x - previous.start.x) * (previous.end.x - previous.start.x) / previous.length +
          (door.y - previous.start.y) * (previous.end.y - previous.start.y) / previous.length;
        if (Math.abs(along) > 1 || beforeBend < 540 || beforeBend > previous.length - 400 ||
          Math.hypot(door.x - previous.start.x - (previous.end.x - previous.start.x) * beforeBend / previous.length,
            door.y - previous.start.y - (previous.end.y - previous.start.y) * beforeBend / previous.length) > 1) continue;
        const actor = { x: run.start.x + (run.end.x - run.start.x) * 330 / run.length,
          y: run.start.y + (run.end.y - run.start.y) * 330 / run.length };
        const player = { x: door.x - (previous.end.x - previous.start.x) * 500 / previous.length,
          y: door.y - (previous.end.y - previous.start.y) * 500 / previous.length };
        if (Math.hypot(actor.x - player.x, actor.y - player.y) > 1200) continue;
        return { link, door, monsterId: monster.id, actor, player };
      }
    }
    return null;
  });
  expect(setup).not.toBeNull();
  const { link, door, monsterId, actor, player } = setup!;
  const axis = door.side === "E" ? "x" : "y";
  const lateral = axis === "x" ? "y" : "x";
  const fraction = (door[axis] - actor[axis]) / (player[axis] - actor[axis]);
  expect(Math.abs(actor[lateral] + (player[lateral] - actor[lateral]) * fraction - door[lateral]))
    .toBeGreaterThan(WORLD_GEOMETRY.corridorHalfWidth + 24);
  await teleport(page, { x: link.source.x, y: link.source.y });
  const inward = { N: { x: 0, y: -1 }, S: { x: 0, y: 1 }, E: { x: 1, y: 0 }, W: { x: -1, y: 0 } }[link.direction];
  await teleport(page, { x: link.points[0]!.x + inward.x * 61,
    y: link.points[0]!.y + inward.y * 61 + (inward.x ? WORLD_GEOMETRY.verticalDoorPassableOffsetY : 0) });
  await teleport(page, player);
  const host = page.locator("#gameCanvas");
  await expect(host).toHaveAttribute("data-player-x", String(Math.round(player.x)));
  await expect(host).toHaveAttribute("data-player-y", String(Math.round(player.y)));
  await page.evaluate(({ monsterId, actor, linkId }) => {
    const api = (window as unknown as TestWindow).__webcrawlTest;
    api.defeatAllMonsters();
    api.placeCorridorMonster(monsterId, actor, linkId);
    api.setMonsterAggroRadius(2000);
  }, { monsterId, actor, linkId: link.id });
  await expect.poll(() => page.evaluate(id =>
    (window as unknown as TestWindow).__webcrawlTest.securityDoors().find(item => item.id === id)?.hp,
  door.id), { timeout: 20_000 }).toBeLessThan(door.hp);
  const firstSearch = await page.evaluate(id =>
    (window as unknown as TestWindow).__webcrawlTest.lastMonsterPathSearchAt(id), monsterId);
  expect(firstSearch).toBeDefined();
  await page.waitForTimeout(2600);
  expect(await page.evaluate(id =>
    (window as unknown as TestWindow).__webcrawlTest.lastMonsterPathSearchAt(id), monsterId)).toBe(firstSearch);
});

test("monsters target a sealed security door before its corridor is discovered", async ({ page }) => {
  test.setTimeout(120_000);
  await openFixture(page);
  const setup = await page.evaluate(() => {
    const api = (window as unknown as TestWindow).__webcrawlTest;
    api.setPlayerInvulnerable(true);
    api.setMonsterAggroRadius(0);
    const layout = api.layout();
    const monster = api.monsters().find(item => !item.dead && !item.bossKind &&
      (item.kind.startsWith("shooter") || item.speed > 0));
    if (!layout || !monster) return null;
    const pointAt = (link: DungeonLayout["links"][number], distance: number) => {
      let remaining = distance;
      for (let index = 1; index < link.points.length; index++) {
        const start = link.points[index - 1]!;
        const end = link.points[index]!;
        const length = Math.hypot(end.x - start.x, end.y - start.y);
        if (remaining <= length || index === link.points.length - 1) {
          const fraction = length ? Math.min(1, remaining / length) : 0;
          return { x: start.x + (end.x - start.x) * fraction, y: start.y + (end.y - start.y) * fraction };
        }
        remaining -= length;
      }
      return link.points[link.points.length - 1]!;
    };
    for (const door of api.securityDoors()) {
      if (door.roomDoorRoomId !== undefined) continue;
      const link = layout.links.find(item => item.id === door.linkId);
      if (!link || link.points.length < 2) continue;
      let traveled = 0;
      let doorDistance = 0;
      for (let index = 1; index < link.points.length; index++) {
        const start = link.points[index - 1]!;
        const end = link.points[index]!;
        const length = Math.hypot(end.x - start.x, end.y - start.y);
        const fraction = length ? Math.max(0, Math.min(1,
          ((door.x - start.x) * (end.x - start.x) + (door.y - start.y) * (end.y - start.y)) / length ** 2)) : 0;
        const x = start.x + (end.x - start.x) * fraction;
        const y = start.y + (end.y - start.y) * fraction;
        if (Math.hypot(door.x - x, door.y - y) < 2) { doorDistance = traveled + fraction * length; break; }
        traveled += length;
      }
      const total = link.points.slice(1).reduce((sum, point, index) =>
        sum + Math.hypot(point.x - link.points[index]!.x, point.y - link.points[index]!.y), 0);
      const targetSide = doorDistance >= 400;
      const sourceSide = total - doorDistance >= 400;
      if (!targetSide && !sourceSide) continue;
      const room = targetSide
        ? layout.nodes.find(item => item.id === link.target.id)
        : layout.nodes.find(item => item.id === link.source.id);
      if (!room) continue;
      const actor = pointAt(link, targetSide ? doorDistance - 320 : doorDistance + 320);
      return { door, link, room, actor, monsterId: monster.id };
    }
    return null;
  });
  expect(setup).not.toBeNull();
  const { door, link, room, actor, monsterId } = setup!;
  await teleport(page, { x: room.x, y: room.y });
  await page.evaluate(({ monsterId, actor, linkId }) => {
    const api = (window as unknown as TestWindow).__webcrawlTest;
    api.defeatAllMonsters();
    api.placeCorridorMonster(monsterId, actor, linkId);
    api.setMonsterAggroRadius(Number.POSITIVE_INFINITY);
  }, { monsterId, actor, linkId: link.id });
  expect(await page.evaluate(() => (window as unknown as TestWindow).__webcrawlTest.discoveredCorridors()))
    .not.toContain(link.id);
  expect(await page.evaluate(() => (window as unknown as TestWindow).__webcrawlTest.closedSecurityDoors()))
    .toContain(door.id);
  // Keep the camera on the player while leaving this distant corridor active.
  await page.evaluate(({ actor, room }) => {
    const camera = (window as unknown as TestWindow).__webcrawlScene.cameras.main;
    const offset = Math.max(Math.abs(actor.x - room.x) / camera.width, Math.abs(actor.y - room.y) / camera.height);
    camera.setZoom(0.85 / offset).stopFollow().centerOn(room.x, room.y);
  }, { actor, room });
  await expect.poll(() => page.evaluate(id =>
    (window as unknown as TestWindow).__webcrawlTest.securityDoors().find(item => item.id === id)?.hp,
  door.id), { timeout: 30_000 }).toBeLessThan(door.hp);
  const firstSearch = await page.evaluate(id =>
    (window as unknown as TestWindow).__webcrawlTest.lastMonsterPathSearchAt(id), monsterId);
  await page.waitForTimeout(1500);
  expect(await page.evaluate(id =>
    (window as unknown as TestWindow).__webcrawlTest.lastMonsterPathSearchAt(id), monsterId)).toBe(firstSearch);
});

test("destroyed scenery spawns one ambush monster or one collectible powerup, with results saved on return", async ({ page }) => {
  test.setTimeout(90_000);
  await openFixture(page);
  const initial = await page.evaluate(() => {
    const api = (window as unknown as TestWindow).__webcrawlTest;
    api.setPlayerInvulnerable(true);
    api.setMonsterAggroRadius(0);
    return { scenery: api.scenery(), layout: api.layout() };
  });
  const scenery = initial.scenery.filter(item => !item.corridorId && !item.roomAmbush &&
    !initial.layout.nodes.find(room => room.id === item.roomId)?.isBossArena);
  const floor = `${url}::floor-1`;
  const ambush = scenery.find(item => sceneryAmbushOutcome(item, floor, 1) === "monster");
  const reward = scenery.find(item => sceneryAmbushOutcome(item, floor, 1) === "powerup");
  expect(ambush).toBeDefined();
  expect(reward).toBeDefined();
  const room = initial.layout.nodes.find(room => room.id === ambush!.roomId)!;
  await teleport(page, { x: room.x, y: room.y });
  const ambushMonsters = (id: string) => page.evaluate(id => (window as unknown as TestWindow).__webcrawlTest.monsters()
    .filter(monster => monster.id === `${id}::ambush`), id);
  const ambushPowerups = (id: string) => page.evaluate(id => (window as unknown as TestWindow).__webcrawlTest.loot()
    .filter(item => item.id === id), `${floor}::${id}::ambush-powerup`);
  const destroyTwice = (id: string) => page.evaluate(id => {
    const api = (window as unknown as TestWindow).__webcrawlTest;
    api.destroyScenery(id);
    api.destroyScenery(id);
  }, id);
  await destroyTwice(ambush!.id);
  await destroyTwice(reward!.id);
  await expect.poll(() => ambushMonsters(ambush!.id)).toEqual([expect.objectContaining({
    kind: expect.stringMatching(/^(melee|shooter)-(light|heavy)$/), dead: false,
  })]);
  expect(await ambushPowerups(ambush!.id)).toEqual([]);
  expect(await ambushMonsters(reward!.id)).toEqual([]);
  const uncollected = await ambushPowerups(reward!.id);
  expect(uncollected).toEqual([expect.objectContaining({ kind: "powerup", powerup: expect.any(String), placement: "floor" })]);
  await page.evaluate(id => (window as unknown as TestWindow).__webcrawlTest.hitMonster(id, 1000), `${ambush!.id}::ambush`);

  await revisitFloor(page);
  await expect.poll(() => ambushMonsters(ambush!.id)).toEqual([expect.objectContaining({ dead: true })]);
  expect(await ambushPowerups(reward!.id)).toEqual(uncollected);
  await teleport(page, uncollected[0]!);
  expect(await ambushPowerups(reward!.id)).toEqual([]);
  await revisitFloor(page);
  expect(await ambushPowerups(reward!.id)).toEqual([]);
});

test("ambush room props burst near the center once, and their outcomes survive a floor revisit", async ({ page }) => {
  test.setTimeout(90_000);
  const fixtureUrl = "https://example.com/ambush-probe-18";
  await openFixture(page, fixtureUrl);
  const initial = await page.evaluate(() => {
    const api = (window as unknown as TestWindow).__webcrawlTest;
    api.setPlayerInvulnerable(true);
    api.setMonsterAggroRadius(0);
    return { scenery: api.scenery(), monsters: api.monsters(), layout: api.layout() };
  });
  const floor = `${fixtureUrl}::floor-1`;
  const pods = initial.scenery.filter(item => item.roomAmbush &&
    ["sealed-escape-capsule", "lifeboat-pod"].includes(item.definitionId));
  expect(pods).toHaveLength(3);
  const podRoom = initial.layout.nodes.find(room => room.id === pods[0]!.roomId)!;
  await teleport(page, { x: podRoom.x, y: podRoom.y });
  await expect.poll(async () => {
    const monsters = await page.evaluate(() => (window as unknown as TestWindow).__webcrawlTest.monsters());
    return monsters.filter(monster => pods.some(pod => monster.id === `${pod.id}::ambush`) &&
      monster.active && monster.kind.endsWith("-heavy") && pointInRoomFloor(monster.x, monster.y, podRoom));
  }).toHaveLength(pods.length);

  const room = initial.layout.nodes.find(room => {
    const outcomes = initial.scenery.filter(item => item.roomId === room.id && item.roomAmbush)
      .map(item => sceneryAmbushOutcome(item, floor, 1));
    return outcomes.includes("monster") && outcomes.includes("powerup");
  });
  expect(room).toBeDefined();
  const props = initial.scenery.filter(item => item.roomId === room!.id && item.roomAmbush);
  expect(initial.monsters.filter(monster => !monster.spawnCorridorId && monster.id.startsWith(`${room!.id}::`))).toEqual([]);
  const monsterIds = props.filter(item => sceneryAmbushOutcome(item, floor, 1) === "monster").map(item => `${item.id}::ambush`);
  const powerupIds = props.filter(item => sceneryAmbushOutcome(item, floor, 1) === "powerup")
    .map(item => `${floor}::${item.id}::ambush-powerup`);
  const outcomes = () => page.evaluate(({ propIds, monsterIds, powerupIds }) => {
    const api = (window as unknown as TestWindow).__webcrawlTest;
    return {
      destroyed: api.scenery().filter(item => propIds.includes(item.id) && item.destroyed).length,
      monsters: api.monsters().filter(item => monsterIds.includes(item.id))
        .map(({ id, active, dead }) => ({ id, active, dead })),
      powerups: api.loot().filter(item => powerupIds.includes(item.id)).map(({ id }) => id),
    };
  }, { propIds: props.map(item => item.id), monsterIds, powerupIds });
  const edge = { x: room!.x + ROOM_AMBUSH_TRIGGER_RADIUS + 32, y: room!.y };
  expect(pointInRoomFloor(edge.x, edge.y, room!)).toBe(true);
  await teleport(page, edge);
  const tick = () => page.evaluate(() => (window as unknown as TestWindow).__webcrawlTest.gameTickAt() ?? 0);
  const outsideTick = await tick();
  await expect.poll(tick).toBeGreaterThan(outsideTick);
  expect(await outcomes()).toEqual({ destroyed: 0, monsters: [], powerups: [] });

  await teleport(page, { x: room!.x, y: room!.y });
  const triggered = { destroyed: props.length, monsters: monsterIds.map(id => ({ id, active: true, dead: false })), powerups: powerupIds };
  await expect.poll(outcomes).toEqual(triggered);
  await page.evaluate(id => (window as unknown as TestWindow).__webcrawlTest.hitMonster(id, 1000), monsterIds[0]!);
  await revisitFloor(page);
  await teleport(page, { x: room!.x, y: room!.y });
  await expect.poll(outcomes).toEqual({
    ...triggered,
    monsters: triggered.monsters.map(({ id }) => ({ id, active: true, dead: id === monsterIds[0] })),
  });
});

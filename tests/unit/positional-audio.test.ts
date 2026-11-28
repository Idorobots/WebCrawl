/// <reference types="vite/client" />
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PhaserRenderer } from "../../src/client/render/phaser-renderer";
import type { Monster, Point } from "../../src/client/types";

vi.mock("phaser", () => ({ default: {
  Renderer: { WebGL: { Pipelines: { LightPipeline: class {} } } },
  Sound: { Events: { COMPLETE: "complete" } },
} }));
vi.mock("../../src/client/render/light-capacity", () => ({ supportedMaxLights: () => 4 }));

function audioRenderer() {
  const sounds: Array<{ play: ReturnType<typeof vi.fn>; destroy: ReturnType<typeof vi.fn>;
    setRate: ReturnType<typeof vi.fn>; setVolume: ReturnType<typeof vi.fn>; once: ReturnType<typeof vi.fn> }> = [];
  const add = vi.fn((_key: string, _config: { volume: number; loop?: boolean }) => {
    const sound = { play: vi.fn(), destroy: vi.fn(), setRate: vi.fn(), setVolume: vi.fn(), once: vi.fn() };
    sounds.push(sound);
    return sound;
  });
  const player = { x: 2_000, y: -1_000 };
  const renderer = Object.assign(Object.create(PhaserRenderer.prototype), {
    scene: { cache: { audio: { exists: () => true } }, sound: { add } },
    currentPlayer: player, lastDamageSoundAt: -Infinity, lastExplosionSoundAt: -Infinity,
    monsters: new Map(), monsterFootsteps: new Map(),
  }) as Pick<PhaserRenderer, "playMeleeSound" | "playEnemyShotSound" | "playDamageSound" |
    "playExplosionSound" | "playSpawnerSpawnSound" | "playContentToggleSound" |
    "playPlayerHurtSound" | "playPortalActivationSound"> & {
      updateMonsterFootsteps(items: readonly Monster[]): void;
      monsters: Map<string, object>;
    };
  return { renderer, player, add, sounds };
}

beforeEach(() => { vi.spyOn(document, "hasFocus").mockReturnValue(true); });

describe("positional world audio", () => {
  const effects: Array<[string, (renderer: ReturnType<typeof audioRenderer>["renderer"], source: Point) => void, number]> = [
    ["door-bashing melee", (renderer, source) => renderer.playMeleeSound(source), 0.2],
    ["enemy gunfire", (renderer, source) => renderer.playEnemyShotSound("shooter-light", source), 0.2],
    ["impacts", (renderer, source) => renderer.playDamageSound(source), 0.2],
    ["explosions", (renderer, source) => renderer.playExplosionSound(source), 0.3],
    ["spawners", (renderer, source) => renderer.playSpawnerSpawnSound(source), 0.3],
    ["content terminals", (renderer, source) => renderer.playContentToggleSound(source), 0.3],
  ];

  it.each(effects)("fades %s with world distance from the player", (_name, play, baseVolume) => {
    const volumes: number[] = [];
    // Diagonal distances exercise both axes; the listener is away from the world origin.
    for (const distance of [0, 450, 900, 1_350]) {
      const { renderer, player, add } = audioRenderer();
      play(renderer, { x: player.x + distance * 0.6, y: player.y + distance * 0.8 });
      expect(add).toHaveBeenCalledOnce();
      volumes.push(add.mock.lastCall![1].volume);
    }
    expect(volumes[0]).toBe(baseVolume);
    expect(volumes[1]).toBeLessThan(volumes[0]!);
    expect(volumes[2]).toBeCloseTo(baseVolume / 4);
    expect(volumes[3]).toBeLessThan(volumes[2]!);
  });

  it.each(effects)("skips inaudible %s without suppressing a nearby effect", (_name, play) => {
    const { renderer, player, add } = audioRenderer();
    play(renderer, { x: player.x + 1_800, y: player.y });
    play(renderer, { x: player.x, y: player.y - 2_000 });
    expect(add).not.toHaveBeenCalled();
    play(renderer, player);
    expect(add).toHaveBeenCalledOnce();
  });

  it("keeps player feedback and global alerts at their configured volumes", () => {
    const { renderer, add } = audioRenderer();
    renderer.playPlayerHurtSound();
    expect(add).toHaveBeenLastCalledWith("sfx-player-hurt", { volume: 0.3 });
    renderer.playPortalActivationSound();
    expect(add).toHaveBeenLastCalledWith("sfx-portal-activation", { volume: 1 });
  });

  it("quiets walking monsters as the player retreats, stops out-of-range loops, and resumes in range", () => {
    const { renderer, player, sounds, add } = audioRenderer();
    const monster = { id: "walker", x: player.x, y: player.y, active: true, moving: true,
      dead: false, speed: 100 } as Monster;
    renderer.monsters.set(monster.id, {});
    renderer.updateMonsterFootsteps([monster]);
    expect(sounds[0]!.setVolume).toHaveBeenLastCalledWith(0.3);

    player.x += 675;
    renderer.updateMonsterFootsteps([monster]);
    expect(sounds[0]!.setVolume).toHaveBeenLastCalledWith(0.075);
    expect(add).toHaveBeenCalledOnce();

    player.x += 675;
    renderer.updateMonsterFootsteps([monster]);
    expect(sounds[0]!.destroy).toHaveBeenCalledOnce();
    renderer.updateMonsterFootsteps([monster]);
    expect(add).toHaveBeenCalledOnce();

    player.x = monster.x;
    renderer.updateMonsterFootsteps([monster]);
    expect(add).toHaveBeenCalledTimes(2);
    expect(sounds[1]!.play).toHaveBeenCalledOnce();
    expect(sounds[1]!.setVolume).toHaveBeenLastCalledWith(0.3);
  });
});

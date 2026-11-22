/// <reference types="vite/client" />
import { afterEach, describe, expect, it, vi } from "vitest";
import { arenaCleared } from "../../src/client/domain/arena-encounter";
import { PhaserRenderer } from "../../src/client/render/phaser-renderer";
import type { Monster } from "../../src/client/types";

vi.mock("phaser", () => ({ default: {
  Renderer: { WebGL: { Pipelines: { LightPipeline: class {} } } },
  Sound: { Events: { COMPLETE: "complete" } },
  Loader: { Events: { COMPLETE: "complete" } },
} }));
vi.mock("../../src/client/render/light-capacity", () => ({ supportedMaxLights: () => 4 }));

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe("boss encounters", () => {
  const boss = { roomId: 2, spawnRoomId: 2, bossKind: "glm-hunter" as const, dead: false };
  const minion = { roomId: 2, spawnRoomId: 2, bossKind: undefined, dead: false };

  it("keeps doors locked until the boss, its minions and arena intruders are gone", () => {
    expect(arenaCleared(2, [boss, minion])).toBe(false);
    expect(arenaCleared(2, [{ ...boss, dead: true }, minion])).toBe(false);
    expect(arenaCleared(2, [{ ...boss, dead: true }, { ...minion, dead: true },
      { ...minion, spawnRoomId: 1 }])).toBe(false);
    expect(arenaCleared(2, [{ ...boss, dead: true }, { ...minion, dead: true }])).toBe(true);
    expect(arenaCleared(2, [minion])).toBe(false);
  });

  it("turns only the arena's central light red after its doors lock", () => {
    const arenaLight = { setColor: vi.fn() };
    const approachLight = { setColor: vi.fn() };
    const renderer = Object.assign(Object.create(PhaserRenderer.prototype), {
      bossArenaRoomIds: new Set([2]), startedArenaRoomIds: new Set<number>(),
      roomLights: new Map([[2, { light: arenaLight }]]),
      arenaDoorLights: new Map([["door", { light: approachLight }]]),
      setHostData: vi.fn(),
    }) as Pick<PhaserRenderer, "setBossArenaLight">;
    renderer.setBossArenaLight(2, true);
    expect(arenaLight.setColor).toHaveBeenCalledWith(0xff3d42);
    expect(approachLight.setColor).not.toHaveBeenCalled();
  });

  it("waits for the boss alert to finish before waking enemies, and cancels it on exit", () => {
    vi.useFakeTimers();
    class FakeSound {
      duration = 2;
      play = vi.fn();
      destroy = vi.fn();
      private listeners = new Map<string, () => void>();
      once(event: string, callback: () => void): this { this.listeners.set(event, callback); return this; }
      emit(event: string): void { this.listeners.get(event)?.(); this.listeners.delete(event); }
    }
    const sounds: FakeSound[] = [];
    const scene = {
      cache: { audio: { exists: () => true } },
      sound: { add: vi.fn(() => {
        const sound = new FakeSound();
        sounds.push(sound);
        return sound;
      }) },
      time: { delayedCall: (delay: number, callback: () => void) => {
        const timer = setTimeout(callback, delay);
        return { remove: () => clearTimeout(timer) };
      } },
    };
    const renderer = Object.assign(Object.create(PhaserRenderer.prototype), {
      scene, bossAlert: null, bossPendingTrack: null, bossTrackQueue: [], bossLastTrack: null,
    }) as Pick<PhaserRenderer, "startBossAlert" | "stopBossEncounter">;
    const wake = vi.fn();
    renderer.startBossAlert(2, wake);
    expect(sounds[0]!.play).toHaveBeenCalledOnce();
    expect(wake).not.toHaveBeenCalled();
    sounds[0]!.emit("complete");
    expect(wake).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(2500);
    expect(wake).toHaveBeenCalledOnce();
    renderer.startBossAlert(2, wake);
    renderer.stopBossEncounter();
    vi.advanceTimersByTime(2500);
    expect(wake).toHaveBeenCalledOnce();
    expect(sounds[1]!.destroy).toHaveBeenCalledOnce();
  });

  it("shuffles all nine tracks before repeating and avoids a back-to-back repeat", () => {
    vi.spyOn(Math, "random").mockReturnValue(0);
    const renderer = Object.assign(Object.create(PhaserRenderer.prototype), {
      bossTrackQueue: [], bossLastTrack: null,
    }) as { nextBossTrack(): string };
    const tracks = Array.from({ length: 18 }, () => renderer.nextBossTrack());
    expect(new Set(tracks.slice(0, 9)).size).toBe(9);
    expect(new Set(tracks.slice(9)).size).toBe(9);
    expect(tracks[8]).not.toBe(tracks[9]);
  });

  it("fades the station ambient under shuffled boss songs and restores it on victory", () => {
    vi.useFakeTimers();
    class FakeMusic {
      duration = 5;
      play = vi.fn();
      destroy = vi.fn();
      private complete: (() => void) | null = null;
      once(_event: string, callback: () => void): this { this.complete = callback; return this; }
      finish(): void { this.complete?.(); }
    }
    const songs: Array<{ key: string; sound: FakeMusic }> = [];
    const tweens = { killTweensOf: vi.fn(), add: vi.fn() };
    const scene = {
      cache: { audio: { exists: () => true } },
      sound: { add: vi.fn((key: string) => {
        const sound = new FakeMusic();
        songs.push({ key, sound });
        return sound;
      }) },
      tweens,
      time: { delayedCall: (delay: number, callback: () => void) => {
        const timer = setTimeout(callback, delay);
        return { remove: () => clearTimeout(timer) };
      } },
    };
    const renderer = Object.assign(Object.create(PhaserRenderer.prototype), {
      scene, stationAmbient: { volume: 0.6 }, stationAmbientEnabled: true,
      bossMusicRoomId: null, bossMusicEpoch: 0, bossTrackQueue: [], bossLastTrack: null,
      bossPendingTrack: null, bossTrackLoads: new Map(), bossMusic: null, bossMusicFadeTimer: null,
    }) as Pick<PhaserRenderer, "startBossMusic" | "stopBossMusic">;
    renderer.startBossMusic(2);
    expect(songs).toHaveLength(1);
    expect(tweens.add).toHaveBeenCalledWith(expect.objectContaining({ volume: 0.14 }));
    expect(tweens.add).toHaveBeenCalledWith(expect.objectContaining({ volume: 0.28, duration: 1200 }));
    vi.advanceTimersByTime(3800);
    expect(tweens.add).toHaveBeenCalledWith(expect.objectContaining({ volume: 0, duration: 1200 }));
    songs[0]!.sound.finish();
    expect(songs).toHaveLength(2);
    expect(songs[1]!.key).not.toBe(songs[0]!.key);
    renderer.stopBossMusic(2);
    expect(tweens.add).toHaveBeenCalledWith(expect.objectContaining({ volume: 0.6 }));
    songs[1]!.sound.finish();
    expect(songs).toHaveLength(2);
  });

  it("increases dormant enemy sprite shake over the alert without moving its hitbox", () => {
    type SpritePosition = { x: number; y: number; setPosition(x: number, y: number): void };
    const sprite: SpritePosition = { x: 16, y: -32, setPosition(x, y) { this.x = x; this.y = y; } };
    const renderer = Object.assign(Object.create(PhaserRenderer.prototype), {
      bossAlert: { roomId: 2, startedAt: 0, durationMs: 1000 },
      bossArenaRoomIds: new Set([2]), shakingArenaSprites: new WeakSet(),
    }) as { shakeArenaMonster(monster: Monster, sprite: SpritePosition, now: number): void };
    const enemy = { spawnRoomId: 2, roomId: 2, active: false, dead: false, seed: 0, size: 128,
      visualOffset: { x: 0.125, y: -0.25 }, destroyedVisualOffset: { x: 0, y: 0 } } as Monster;
    renderer.shakeArenaMonster(enemy, sprite, 50);
    const initial = Math.hypot(sprite.x - 16, sprite.y + 32);
    renderer.shakeArenaMonster(enemy, sprite, 900);
    expect(Math.hypot(sprite.x - 16, sprite.y + 32)).toBeGreaterThan(initial * 3);
    renderer.shakeArenaMonster({ ...enemy, active: true }, sprite, 901);
    expect(sprite).toMatchObject({ x: 16, y: -32 });
  });

  it("never changes the visual offset of ordinary or already active monster sprites", () => {
    const setPosition = vi.fn();
    type SpritePosition = { x: number; y: number; setPosition(x: number, y: number): void };
    const sprite: SpritePosition = { x: 16, y: -32, setPosition };
    const renderer = Object.assign(Object.create(PhaserRenderer.prototype), {
      bossAlert: { roomId: 2, startedAt: 0, durationMs: 1000 },
      bossArenaRoomIds: new Set([2]), shakingArenaSprites: new WeakSet(),
    }) as { shakeArenaMonster(monster: Monster, sprite: SpritePosition, now: number): void;
      bossAlert: unknown };
    const monster = { spawnRoomId: 3, roomId: 3, active: false, dead: false, seed: 0, size: 128,
      visualOffset: { x: 0.125, y: -0.25 } } as Monster;
    renderer.shakeArenaMonster(monster, sprite, 900);
    renderer.shakeArenaMonster({ ...monster, spawnRoomId: 2, roomId: 2, active: true }, sprite, 900);
    renderer.bossAlert = null;
    renderer.shakeArenaMonster(monster, sprite, 901);
    expect(setPosition).not.toHaveBeenCalled();
    expect(sprite).toMatchObject({ x: 16, y: -32 });
  });
});

import type { Monster } from "../types";

/** Native enemies and intruders both have to be gone before an arena is safe. */
export function arenaCleared(roomId: number, monsters: readonly Pick<Monster,
  "roomId" | "spawnRoomId" | "bossKind" | "dead">[]): boolean {
  const boss = monsters.find(monster => monster.bossKind && monster.spawnRoomId === roomId);
  return Boolean(boss?.dead) && !monsters.some(monster => !monster.dead &&
    (monster.spawnRoomId === roomId || monster.roomId === roomId));
}

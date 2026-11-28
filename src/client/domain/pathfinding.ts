import type { Decoration, DungeonLayout, Monster, Point } from "../types";
import { connectedRoomAdjacency } from "./corridor-junctions";
import { WORLD_GEOMETRY } from "./specs";

interface Bounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

interface PathTarget extends Point {
  roomId: number | null;
}

type PathScenery = Pick<Decoration, "destroyed"> & Partial<Pick<Decoration, "destructible" | "obstacle">>;

/** Failed searches sleep until their target or local blockers change, or a retry is due. */
export class FailedPathCache {
  private readonly failures = new WeakMap<Point, {
    scenery: readonly { item: PathScenery; destructible?: boolean; obstacle?: boolean }[];
    monsters: ReadonlyMap<Monster, Point>;
    target?: PathTarget;
    retryAt: number;
  }>();

  has(actor: Point): boolean {
    return this.failures.has(actor);
  }

  remember(actor: Point, scenery: Iterable<PathScenery>, target?: PathTarget, retryAt = Infinity,
    monsters: Iterable<Monster> = []): void {
    this.failures.set(actor, {
      scenery: [...scenery].filter(item => !item.destroyed).map(item => ({
        item, destructible: item.destructible, obstacle: item.obstacle,
      })),
      monsters: new Map([...monsters].filter(other => other !== actor && !other.dead && other.obstacle)
        .map(other => [other, { x: other.x, y: other.y }])),
      target: target ? { ...target } : undefined,
      retryAt,
    });
  }

  unchanged(actor: Point, target?: PathTarget, timestamp = performance.now(), monsters?: Iterable<Monster>): boolean {
    const failure = this.failures.get(actor);
    if (!failure) return false;
    const targetChanged = target && failure.target && (
      target.roomId !== failure.target.roomId ||
      Math.hypot(target.x - failure.target.x, target.y - failure.target.y) >= WORLD_GEOMETRY.pathGridStep * 4
    );
    let monstersChanged = false;
    for (const [other, position] of failure.monsters) {
      if (other.dead || !other.obstacle || other.x !== position.x || other.y !== position.y) {
        monstersChanged = true;
        break;
      }
    }
    let neighborhoodChanged = false;
    if (monsters && !monstersChanged) {
      let count = 0;
      for (const other of monsters) {
        if (other === actor || other.dead || !other.obstacle) continue;
        count += 1;
        if (!failure.monsters.has(other)) { neighborhoodChanged = true; break; }
      }
      neighborhoodChanged ||= count !== failure.monsters.size;
    }
    if (failure.scenery.some(({ item, destructible, obstacle }) =>
      item.destroyed || item.destructible !== destructible || item.obstacle !== obstacle) ||
      monstersChanged || neighborhoodChanged || targetChanged || timestamp >= failure.retryAt) {
      this.forget(actor);
      return false;
    }
    return true;
  }

  forget(actor: Point): void {
    this.failures.delete(actor);
  }
}

export interface ReachablePath {
  path: Point[];
  targetIndex: number;
  partial?: boolean;
}

/** Bound aggregate route searches, rather than giving every queued actor its own budget. */
export class PathSearchBudget {
  private nextSearchAt = -Infinity;

  constructor(private readonly intervalMs = 100) {}

  take(timestamp: number): boolean {
    if (timestamp < this.nextSearchAt) return false;
    this.nextSearchAt = timestamp + this.intervalMs;
    return true;
  }

  clear(): void {
    this.nextSearchAt = -Infinity;
  }
}

/** Share static route tails; actors still perform their own movement/crowd collision checks. */
export class SharedPathCache {
  private routes: {
    key: string;
    targets: Point[];
    route: ReachablePath;
    expiresAt: number;
  }[] = [];

  clear(): void {
    this.routes = [];
  }

  remember(key: string, start: Point, targets: readonly Point[], route: ReachablePath, timestamp: number): void {
    if (!route.path.length) return;
    const path = route.path.map(point => ({ x: point.x, y: point.y }));
    if (path[0]!.x !== start.x || path[0]!.y !== start.y) path.unshift({ ...start });
    this.routes.unshift({
      key, targets: targets.map(point => ({ x: point.x, y: point.y })),
      route: { ...route, path }, expiresAt: timestamp + (route.partial ? 1_500 : 3_000),
    });
    this.routes.length = Math.min(this.routes.length, 32);
  }

  find(key: string, start: Point, targets: readonly Point[], isWalkable: (point: Point) => boolean,
    timestamp: number, segmentIsClear = (from: Point, to: Point) => walkableSegment(from, to, isWalkable)): ReachablePath | null {
    this.routes = this.routes.filter(entry => timestamp < entry.expiresAt);
    // A complete route is preferable to approaching the same inaccessible doorway again.
    for (const partial of [false, true]) for (const entry of this.routes) {
      if (entry.key !== key || Boolean(entry.route.partial) !== partial || entry.targets.length !== targets.length ||
        entry.targets.some((target, index) => Math.hypot(target.x - targets[index]!.x, target.y - targets[index]!.y) > 48)) continue;
      let targetIndex = entry.route.targetIndex;
      const end = entry.route.path.at(-1)!;
      // A room waypoint may have brought its donor close enough to pursue the
      // player directly. Do not keep followers parked at that fallback forever.
      if (targetIndex !== 0 && Math.hypot(end.x - targets[0]!.x, end.y - targets[0]!.y) <= WORLD_GEOMETRY.spatialCellSize &&
        segmentIsClear(end, targets[0]!)) targetIndex = 0;
      const destination = targets[targetIndex]!;
      const endChanged = end.x !== destination.x || end.y !== destination.y;
      const reachesTarget = (!partial && !endChanged) || segmentIsClear(end, destination);
      if (!partial && !reachesTarget) continue;
      // Try only three nearby join points, not a new search from every waypoint.
      const joins: { index: number; distance: number }[] = [];
      for (let index = 0; index < entry.route.path.length; index++) {
        const point = entry.route.path[index]!;
        const distance = (point.x - start.x) ** 2 + (point.y - start.y) ** 2;
        if (distance > WORLD_GEOMETRY.spatialCellSize ** 2) continue;
        if (joins.length === 3 && distance >= joins[2]!.distance) continue;
        joins.push({ index, distance });
        joins.sort((a, b) => a.distance - b.distance || b.index - a.index);
        if (joins.length > 3) joins.pop();
      }
      // Prefer forward progress among the nearby connectors, rather than
      // making every follower converge on the donor's original start point.
      for (const join of joins.sort((a, b) => b.index - a.index)) {
        if (!segmentIsClear(start, entry.route.path[join.index]!)) continue;
        const path = [{ ...start }, ...entry.route.path.slice(join.index).map(point => ({ ...point }))];
        if (reachesTarget && endChanged) {
          // Do not require a follower to touch the donor's occupied goal before
          // reaching its own goal when the preceding waypoint has a clear link.
          if (path.length > 1 && segmentIsClear(path[path.length - 2]!, destination)) path.pop();
          path.push({ x: destination.x, y: destination.y });
        }
        return { path, targetIndex, partial: partial && !reachesTarget || undefined };
      }
    }
    return null;
  }
}

/** A planned target only makes a route stale once a search has actually produced one.
 * Treating "no plan yet" as stale defeats the search backoff and retries every tick. */
export function pathTargetChanged(
  plannedRoomId: number | null | undefined,
  plannedTarget: Point | undefined,
  targetRoomId: number | null,
  destinations: readonly Point[],
  tolerance = 48,
): boolean {
  if (plannedRoomId !== undefined && plannedRoomId !== targetRoomId) return true;
  if (!plannedTarget) return false;
  return !destinations.some(destination =>
    Math.hypot(plannedTarget.x - destination.x, plannedTarget.y - destination.y) <= tolerance);
}

/** Target changes can invalidate a route, but cannot bypass a denied-search retry. */
export function monsterPathSearchIsDue(
  monster: Pick<Monster, "path" | "pathPartial" | "pathPursuitRoomId" | "pathTargetX" | "pathTargetY" |
    "nextPathRefreshAt" | "pathSearchRetryAt" | "lastPathSearchAt">,
  targetRoomId: number | null,
  destinations: readonly Point[],
  timestamp: number,
  refreshMs: number,
): boolean {
  if (timestamp < (monster.pathSearchRetryAt ?? 0) ||
      timestamp - (monster.lastPathSearchAt ?? -Infinity) < refreshMs) return false;
  const planned = monster.pathTargetX === undefined || monster.pathTargetY === undefined
    ? undefined : { x: monster.pathTargetX, y: monster.pathTargetY };
  const stale = pathTargetChanged(monster.pathPursuitRoomId, planned, targetRoomId, destinations);
  // Moving neighbors do not invalidate complete static routes.
  if (!stale && monster.path?.length && !monster.pathPartial) return false;
  return stale || timestamp >= (monster.nextPathRefreshAt ?? 0);
}

export function revealedRoomPath(
  layout: DungeonLayout | null,
  visitedRooms: ReadonlySet<number>,
  fromRoomId: number | null,
  toRoomId: number | null,
): number[] | null {
  if (!layout || fromRoomId === null || toRoomId === null) return null;
  if (fromRoomId === toRoomId) return [fromRoomId];

  const adjacency = connectedRoomAdjacency(layout, visitedRooms);
  if (!adjacency.has(fromRoomId) || !adjacency.has(toRoomId)) return null;

  const queue = [fromRoomId];
  const previous = new Map<number, number | null>([[fromRoomId, null]]);
  while (queue.length) {
    const current = queue.shift();
    if (current === undefined) break;
    for (const next of adjacency.get(current) ?? []) {
      if (previous.has(next)) continue;
      previous.set(next, current);
      if (next === toRoomId) {
        const path = [toRoomId];
        let cursor: number | null = current;
        while (cursor !== null) {
          path.push(cursor);
          cursor = previous.get(cursor) ?? null;
        }
        return path.reverse();
      }
      queue.push(next);
    }
  }
  return null;
}

interface AStarNode {
  x: number;
  y: number;
  f: number;
  g: number;
}

function pointKey(x: number, y: number): string {
  return `${x},${y}`;
}

function pushOpen(open: AStarNode[], node: AStarNode): void {
  open.push(node);
  let index = open.length - 1;
  while (index > 0) {
    const parent = Math.floor((index - 1) / 2);
    if (open[parent]!.f <= node.f) break;
    open[index] = open[parent]!;
    index = parent;
  }
  open[index] = node;
}

function popOpen(open: AStarNode[]): AStarNode | undefined {
  const first = open[0];
  const last = open.pop();
  if (!first || !last || !open.length) return first;
  let index = 0;
  while (true) {
    const left = index * 2 + 1;
    const right = left + 1;
    if (left >= open.length) break;
    const child = right < open.length && open[right]!.f < open[left]!.f ? right : left;
    if (open[child]!.f >= last.f) break;
    open[index] = open[child]!;
    index = child;
  }
  open[index] = last;
  return first;
}

/** Check the space between waypoints, including thin doorway wall bands. */
export function walkableSegment(
  from: Point,
  to: Point,
  isWalkable: (point: Point) => boolean,
  maxStep = WORLD_GEOMETRY.wallThickness / 2,
): boolean {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const segments = Math.max(1, Math.ceil(Math.hypot(dx, dy) / maxStep));
  for (let index = 1; index <= segments; index += 1) {
    const fraction = index / segments;
    if (!isWalkable({ x: from.x + dx * fraction, y: from.y + dy * fraction })) return false;
  }
  return true;
}

/** Validate a direct shortcut or the unconsumed part of an existing route. */
export function hasClearRouteTo(
  from: Point,
  target: Point,
  path: readonly Point[],
  pathIndex: number,
  canTraverse: (from: Point, to: Point) => boolean,
): boolean {
  if (canTraverse(from, target)) return true;
  if (pathIndex < 0 || pathIndex >= path.length || !canTraverse(path[path.length - 1]!, target)) return false;
  let previous = from;
  for (let index = pathIndex; index < path.length; index++) {
    const point = path[index]!;
    if (!canTraverse(previous, point)) return false;
    previous = point;
  }
  return true;
}

/** Prefer a reachable player position over a graph-room waypoint. */
export function chooseReachablePath(
  start: Point,
  targets: readonly Point[],
  isWalkable: (point: Point) => boolean,
  step: number,
  maxIterations: number,
  boundsFor: (target: Point) => Bounds,
  allowPartial = false,
): ReachablePath | null {
  let partialRoute: { path: Point[]; targetIndex: number; partial: true } | null = null;
  for (let index = 0; index < targets.length; index += 1) {
    const target = targets[index]!;
    const targetWalkable = isWalkable(target);
    if (!targetWalkable && !allowPartial) continue;
    let path: Point[] | null = null;
    if (targetWalkable && walkableSegment(start, target, isWalkable)) {
      path = [target];
    } else {
      const longRoute = Math.hypot(target.x - start.x, target.y - start.y) > step * 32;
      if (longRoute && targetWalkable) path = aStarPath(start, target, isWalkable, step * 2, maxIterations, boundsFor(target));
      path ??= aStarPath(start, target, isWalkable, step,
        !allowPartial && index === 0 && longRoute ? Math.max(maxIterations, 6000) : maxIterations,
        boundsFor(target), allowPartial);
    }
    if (!path) continue;
    const end = path[path.length - 1]!;
    if (end.x === target.x && end.y === target.y) return { path, targetIndex: index };
    partialRoute ??= { path, targetIndex: index, partial: true };
  }
  return partialRoute;
}

/** Find a nearby position for a larger actor when the target hugs a wall. */
export function walkableApproachPoint(
  target: Point,
  from: Point,
  isWalkable: (point: Point) => boolean,
  hasAccessToTarget: (point: Point) => boolean,
  maxDistance: number,
  step = WORLD_GEOMETRY.pathGridStep,
): Point | null {
  if (isWalkable(target)) return target;
  const angle = Math.atan2(from.y - target.y, from.x - target.x);
  for (let distance = step; distance <= maxDistance; distance += step) {
    for (let index = 0; index < 16; index += 1) {
      const offset = Math.ceil(index / 2) * (index % 2 ? 1 : -1);
      const direction = angle + offset * Math.PI / 8;
      const candidate = {
        x: target.x + Math.cos(direction) * distance,
        y: target.y + Math.sin(direction) * distance,
      };
      if (isWalkable(candidate) && hasAccessToTarget(candidate)) return candidate;
    }
  }
  return null;
}

export function aStarPath(
  start: Point,
  goal: Point,
  isWalkable: (point: Point) => boolean,
  step = 20,
  maxIterations = 2500,
  bounds?: Bounds,
  allowPartial = false,
): Point[] | null {
  const goalWalkable = isWalkable(goal);
  if (!goalWalkable && !allowPartial) return null;

  const inBounds = (point: Point): boolean => {
    if (!bounds) return true;
    return point.x >= bounds.minX && point.x <= bounds.maxX && point.y >= bounds.minY && point.y <= bounds.maxY;
  };

  const neighbors = [
    { x: -1, y: 0, cost: 1 },
    { x: 1, y: 0, cost: 1 },
    { x: 0, y: -1, cost: 1 },
    { x: 0, y: 1, cost: 1 },
    { x: -1, y: -1, cost: Math.SQRT2 },
    { x: 1, y: -1, cost: Math.SQRT2 },
    { x: -1, y: 1, cost: Math.SQRT2 },
    { x: 1, y: 1, cost: Math.SQRT2 },
  ];

  const open: AStarNode[] = [];
  const previous = new Map<string, string | null>();
  const bestCost = new Map<string, number>();
  const pathTo = (key: string): Point[] => {
    const path: Point[] = [];
    let cursor: string | null = key;
    while (cursor) {
      const [x = 0, y = 0] = cursor.split(",").map(Number);
      path.push({ x, y });
      cursor = previous.get(cursor) ?? null;
    }
    return [start, ...path.reverse()];
  };
  let closestKey: string | null = null;
  let closestDistance = Math.hypot(goal.x - start.x, goal.y - start.y);
  const gridX = Math.round(start.x / step) * step;
  const gridY = Math.round(start.y / step) * step;
  // An actor can stand near a wall while its nearest snapped grid point is
  // blocked. Connect to any nearby cell it can actually reach instead.
  for (let offsetX = -1; offsetX <= 1; offsetX += 1) {
    for (let offsetY = -1; offsetY <= 1; offsetY += 1) {
      const point = { x: gridX + offsetX * step, y: gridY + offsetY * step };
      if (!inBounds(point) || !walkableSegment(start, point, isWalkable)) continue;
      const key = pointKey(point.x, point.y);
      const cost = Math.hypot(point.x - start.x, point.y - start.y) / step;
      previous.set(key, null);
      bestCost.set(key, cost);
      pushOpen(open, { ...point, g: cost, f: cost + Math.hypot(goal.x - point.x, goal.y - point.y) / step });
    }
  }

  for (let iterations = 0; open.length && iterations < maxIterations; iterations += 1) {
    const current = popOpen(open);
    if (!current) break;
    const currentKey = pointKey(current.x, current.y);
    if (current.g > (bestCost.get(currentKey) ?? Infinity)) continue;
    const goalDistance = Math.hypot(goal.x - current.x, goal.y - current.y);
    if (allowPartial && goalDistance < closestDistance - 0.001) {
      closestKey = currentKey;
      closestDistance = goalDistance;
    }
    if (goalWalkable && goalDistance <= step * Math.SQRT2 &&
      walkableSegment(current, goal, isWalkable)) {
      return [...pathTo(currentKey), goal];
    }

    for (const neighbor of neighbors) {
      const next = {
        x: current.x + neighbor.x * step,
        y: current.y + neighbor.y * step,
      };
      if (!inBounds(next) || !walkableSegment(current, next, isWalkable)) continue;

      if (neighbor.x !== 0 && neighbor.y !== 0) {
        const horizontal = { x: current.x + neighbor.x * step, y: current.y };
        const vertical = { x: current.x, y: current.y + neighbor.y * step };
        if (!inBounds(horizontal) || !inBounds(vertical) ||
          !walkableSegment(current, horizontal, isWalkable) ||
          !walkableSegment(current, vertical, isWalkable)) continue;
      }

      const nextKey = pointKey(next.x, next.y);
      const nextCost = current.g + neighbor.cost;
      if (nextCost >= (bestCost.get(nextKey) ?? Infinity)) continue;

      bestCost.set(nextKey, nextCost);
      previous.set(nextKey, currentKey);
      pushOpen(open, {
        x: next.x,
        y: next.y,
        g: nextCost,
        f: nextCost + Math.hypot(goal.x - next.x, goal.y - next.y) / step,
      });
    }
  }

  return allowPartial && closestKey ? pathTo(closestKey) : null;
}

export function monsterEscapeStep(
  position: Point,
  desiredDirection: Point,
  distance: number,
  isWalkable: (point: Point) => boolean,
  seed = 0,
): Point | null {
  const magnitude = Math.hypot(desiredDirection.x, desiredDirection.y);
  const forward = magnitude > 0
    ? { x: desiredDirection.x / magnitude, y: desiredDirection.y / magnitude }
    : { x: 1, y: 0 };
  const side = seed % 2 === 0 ? 1 : -1;
  const angles = [side * Math.PI / 2, -side * Math.PI / 2, side * Math.PI / 4, -side * Math.PI / 4, Math.PI];
  for (const angle of angles) {
    const cosine = Math.cos(angle);
    const sine = Math.sin(angle);
    const direction = {
      x: forward.x * cosine - forward.y * sine,
      y: forward.x * sine + forward.y * cosine,
    };
    const candidate = {
      x: position.x + direction.x * distance,
      y: position.y + direction.y * distance,
    };
    if (isWalkable(candidate)) return candidate;
  }
  return null;
}

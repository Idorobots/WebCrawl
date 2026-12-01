import { pointInCorridor, pointInRoomFloor, roomContainingFloorPoint } from "../domain/geometry";
import { ROOM_SIZE_PRESETS, WORLD_GEOMETRY } from "../domain/world-specs";
import type { Decoration, DungeonLayout, GraphNode, LayoutLink, LootItem, Monster, Point, PowerupKind, Stair } from "../types";

/** Map powerups can replace individual visibility rules without changing discovery. */
export interface MinimapVisibility {
  room(room: GraphNode, revealed: ReadonlySet<number>): boolean;
  corridor(link: LayoutLink, revealed: ReadonlySet<number>): boolean;
  pickup(item: LootItem, locationRevealed: boolean, revealed: ReadonlySet<number>, player: Point): boolean;
  monster(monster: Monster, locationRevealed: boolean, revealed: ReadonlySet<number>, player: Point): boolean;
  portal(stair: Stair, locationRevealed: boolean, revealed: ReadonlySet<number>, player: Point): boolean;
  vending(item: Decoration, locationRevealed: boolean, revealed: ReadonlySet<number>, player: Point): boolean;
  bossArena(room: GraphNode): boolean;
  countMonsters(room: GraphNode): boolean;
}

export const DISCOVERED_MINIMAP_VISIBILITY: MinimapVisibility = {
  room: (room, revealed) => revealed.has(room.id),
  corridor: (link, revealed) => revealed.has(link.source.id) || revealed.has(link.target.id),
  pickup: () => false,
  monster: () => false,
  portal: () => false,
  vending: () => false,
  bossArena: () => false,
  countMonsters: () => false,
};

// A scan from just outside a doorway reaches the far side of the smallest (square) room.
export const MINIMAP_SCAN_BASE_RADIUS = Math.max(ROOM_SIZE_PRESETS.square.width, ROOM_SIZE_PRESETS.square.height) + WORLD_GEOMETRY.segmentSize;
export const MINIMAP_SCAN_RADIUS_PER_STACK = 320;

function withinScanRadius(item: Point, player: Point, stacks: number): boolean {
  if (stacks <= 0) return false;
  const radius = MINIMAP_SCAN_BASE_RADIUS + (stacks - 1) * MINIMAP_SCAN_RADIUS_PER_STACK;
  return Math.hypot(item.x - player.x, item.y - player.y) <= radius;
}

/** Mapping is knowledge only: never mutate visited rooms or activate their monsters. */
export function minimapVisibilityForPlayer(
  layout: DungeonLayout, revealed: ReadonlySet<number>, powerups: Partial<Record<PowerupKind, number>>,
  portalsOpen = false, portalRoomIds: ReadonlySet<number> = new Set(),
  discoveredCorridors?: ReadonlySet<string>,
): MinimapVisibility {
  const mapped = new Set(revealed);
  const adjacency = new Map<number, number[]>();
  for (const link of layout.links) {
    for (const [from, to] of [[link.source.id, link.target.id], [link.target.id, link.source.id]]) {
      const neighbors = adjacency.get(from!) ?? [];
      neighbors.push(to!);
      adjacency.set(from!, neighbors);
    }
  }
  let frontier = [...mapped];
  const depth = powerups.map_expansion ?? 0;
  for (let hop = 0; hop < depth && frontier.length; hop++) {
    const next: number[] = [];
    for (const id of frontier) {
      for (const neighbor of adjacency.get(id) ?? []) {
        if (mapped.has(neighbor)) continue;
        mapped.add(neighbor);
        next.push(neighbor);
      }
    }
    frontier = next;
  }
  const radar = powerups.map_radar ?? 0;
  const rag = powerups.map_loot ?? 0;
  return {
    room: room => mapped.has(room.id) || (portalsOpen && portalRoomIds.has(room.id)),
    corridor: link => (link.direct || !discoveredCorridors
      ? revealed.has(link.source.id) || revealed.has(link.target.id)
      : discoveredCorridors.has(link.id)) ||
      (depth > 0 && mapped.has(link.source.id) && mapped.has(link.target.id)),
    pickup: (item, _visible, _revealed, player) => withinScanRadius(item, player, rag),
    monster: (monster, _visible, _revealed, player) => withinScanRadius(monster, player, radar),
    portal: (stair, _visible, _revealed, player) => portalsOpen || withinScanRadius(stair, player, rag),
    vending: (item, _visible, _revealed, player) => withinScanRadius(item, player, rag),
    bossArena: () => radar > 0,
    countMonsters: () => radar > 0,
  };
}

export interface MinimapGeometry {
  layout: DungeonLayout;
  rooms: GraphNode[];
  links: LayoutLink[];
  doors: Array<{ position: Point; vertical: boolean }>;
  roomIds: Set<number>;
  roomsById: Map<number, GraphNode>;
  center: Point;
  radius: number;
  scale: number;
  project(point: Point): Point;
}

export function buildMinimapGeometry(
  layout: DungeonLayout,
  revealed: ReadonlySet<number>,
  width: number,
  height: number,
  visibility = DISCOVERED_MINIMAP_VISIBILITY,
): MinimapGeometry {
  const rooms = layout.nodes.filter(room => visibility.room(room, revealed));
  const links = layout.links.filter(link => visibility.corridor(link, revealed));
  const roomIds = new Set(rooms.map(room => room.id));
  const visibleLinkIds = new Set(links.map(link => link.id));
  const doors: MinimapGeometry["doors"] = [];
  const doorKeys = new Set<string>();
  for (const link of layout.links) {
    if (link.direct && link.open) continue;
    const corridorVisible = visibleLinkIds.has(link.id);
    const endpoints = link.direct
      ? [{ point: link.points[0], side: link.direction,
          visible: roomIds.has(link.source.id) || roomIds.has(link.target.id) }]
      : [
          { point: link.points[0], side: link.direction, visible: corridorVisible || roomIds.has(link.source.id) },
          { point: link.points[link.points.length - 1],
            side: link.targetDirection ?? ({ N: "S", E: "W", S: "N", W: "E" } as const)[link.direction],
            visible: corridorVisible || roomIds.has(link.target.id) },
        ];
    for (const { point, side, visible } of endpoints) {
      if (!point || !visible) continue;
      const vertical = side === "E" || side === "W";
      const key = `${point.x}:${point.y}:${vertical}`;
      if (doorKeys.has(key)) continue;
      doorKeys.add(key);
      doors.push({
        position: { x: point.x, y: point.y + (vertical ? WORLD_GEOMETRY.verticalDoorPassableOffsetY : 0) },
        vertical,
      });
    }
  }
  const center = { x: width / 2, y: height / 2 };
  const radius = Math.max(0, Math.min(width, height) / 2 - 1);
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const include = (point: Point, halfWidth: number, halfHeight: number): void => {
    minX = Math.min(minX, point.x - halfWidth);
    maxX = Math.max(maxX, point.x + halfWidth);
    minY = Math.min(minY, point.y - halfHeight);
    maxY = Math.max(maxY, point.y + halfHeight);
  };
  for (const room of rooms) include(room, room.width / 2, room.height / 2);
  for (const link of links) {
    if (!link.direct) for (const point of link.points) include(point, link.width / 2, link.width / 2);
  }
  const hasBounds = Number.isFinite(minX);
  const worldCenter = hasBounds ? { x: (minX + maxX) / 2, y: (minY + maxY) / 2 } : { x: 0, y: 0 };
  // Fit the bounding rectangle's diagonal, so its corners also fit the circle.
  const padding = Math.min(18, Math.min(width, height) * 0.06);
  const scale = hasBounds
    ? Math.max(0, radius - padding) / Math.max(1, Math.hypot(maxX - minX, maxY - minY) / 2)
    : 1;
  return {
    layout, rooms, links, doors, center, radius, scale, roomIds,
    roomsById: new Map(layout.nodes.map(room => [room.id, room])),
    project: point => ({
      x: center.x + (point.x - worldCenter.x) * scale,
      y: center.y + (point.y - worldCenter.y) * scale,
    }),
  };
}

function roomForMinimapPoint(geometry: MinimapGeometry, point: Point, roomId: number): GraphNode | null {
  const assignedRoom = geometry.roomsById.get(roomId);
  return assignedRoom && pointInRoomFloor(point.x, point.y, assignedRoom)
    ? assignedRoom : roomContainingFloorPoint(geometry.layout.nodes, point);
}

function locationIsRevealed(geometry: MinimapGeometry, point: Point, roomId: number): boolean {
  const room = roomForMinimapPoint(geometry, point, roomId);
  // A corridor touching an unrevealed room must not expose entities inside that room.
  if (room) return geometry.roomIds.has(room.id);
  return geometry.links.some(link => pointInCorridor(point.x, point.y, link));
}

export function minimapMarkers(
  geometry: MinimapGeometry,
  revealed: ReadonlySet<number>,
  stairs: readonly Stair[],
  loot: readonly LootItem[],
  monsters: readonly Monster[],
  visibility = DISCOVERED_MINIMAP_VISIBILITY,
  vendingMachines: readonly Decoration[] = [],
  player: Point = { x: 0, y: 0 },
): {
  portals: Array<{ room: GraphNode; up: boolean; down: boolean }>;
  pickups: LootItem[]; monsters: Monster[]; vending: Decoration[];
  monsterCounts: Array<{ room: GraphNode; count: number }>;
} {
  const portals = new Map<number, { room: GraphNode; up: boolean; down: boolean }>();
  for (const stair of stairs) {
    const room = geometry.roomsById.get(stair.roomId);
    if (!room) continue;
    if (!visibility.portal(stair, geometry.roomIds.has(stair.roomId), revealed, player)) continue;
    let marker = portals.get(stair.roomId);
    if (!marker) {
      marker = { room, up: false, down: false };
      portals.set(stair.roomId, marker);
    }
    marker[stair.type] = true;
  }
  const visibleMonsters = monsters.filter(monster => !monster.dead &&
    visibility.monster(monster, locationIsRevealed(geometry, monster, monster.roomId), revealed, player));
  const counts = new Map<number, number>();
  for (const room of geometry.rooms) {
    if (!revealed.has(room.id) && visibility.countMonsters(room)) counts.set(room.id, 0);
  }
  for (const monster of visibleMonsters) {
    const room = roomForMinimapPoint(geometry, monster, monster.roomId);
    if (room && geometry.roomIds.has(room.id) && !revealed.has(room.id)) {
      counts.set(room.id, (counts.get(room.id) ?? 0) + 1);
    }
  }
  return {
    portals: [...portals.values()],
    pickups: loot.filter(item => visibility.pickup(item, locationIsRevealed(geometry, item, item.roomId), revealed, player)),
    monsters: visibleMonsters,
    vending: vendingMachines.filter(item => !item.destroyed && item.vendingKind &&
      visibility.vending(item, locationIsRevealed(geometry, item, item.roomId), revealed, player)),
    monsterCounts: [...counts].map(([id, count]) => ({ room: geometry.roomsById.get(id)!, count })),
  };
}

export const MINIMAP_COLORS = {
  background: "#071018",
  corridor: "#1a303e",
  room: "#1a303e",
  root: "#244d59",
  boss: "#782b39",
  border: "#568198",
  door: "#77909e",
  currentRoom: "#bafff1",
  downPortal: "#ff4fd8",
  upPortal: "#4d8dff",
  pickup: "#57d9c1",
  monster: "#ff525f",
  vending: "#ffd166",
  scannedRoom: "#0e1821",
  scannedBoss: "#39171f",
  scannedBorder: "#2c4859",
  player: "#ffffff",
} as const;

export class MinimapRenderer {
  private background = document.createElement("canvas");
  private geometry: MinimapGeometry | null = null;
  private revealed = new Set<number>();
  private visibility: MinimapVisibility | null = null;
  private width = 0;
  private height = 0;
  private ratio = 0;
  private markerBoundsKey = "";

  constructor(private canvas: HTMLCanvasElement) {}

  render(
    layout: DungeonLayout,
    revealed: ReadonlySet<number>,
    stairs: readonly Stair[],
    loot: readonly LootItem[],
    monsters: readonly Monster[],
    player: Point,
    visibility = DISCOVERED_MINIMAP_VISIBILITY,
    vendingMachines: readonly Decoration[] = [],
  ): void {
    const width = Math.max(1, this.canvas.clientWidth);
    const height = Math.max(1, this.canvas.clientHeight);
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    const resized = width !== this.width || height !== this.height || ratio !== this.ratio;
    if (resized) {
      this.width = width;
      this.height = height;
      this.ratio = ratio;
      this.canvas.width = this.background.width = Math.round(width * ratio);
      this.canvas.height = this.background.height = Math.round(height * ratio);
    }
    let redrawBackground = resized || this.geometry?.layout !== layout || this.visibility !== visibility ||
      this.revealed.size !== revealed.size || [...revealed].some(id => !this.revealed.has(id));
    if (redrawBackground) {
      this.geometry = buildMinimapGeometry(layout, revealed, width, height, visibility);
      this.revealed = new Set(revealed);
      this.visibility = visibility;
    }
    const geometry = this.geometry!;
    const markers = minimapMarkers(geometry, revealed, stairs, loot, monsters, visibility, vendingMachines, player);
    const markerPoints: Point[] = [
      ...markers.pickups, ...markers.monsters, ...markers.vending, ...markers.portals.map(marker => marker.room),
    ];
    const boundsKey = markerPoints.map(point => `${point.x},${point.y}`).join("|");
    if (boundsKey !== this.markerBoundsKey) {
      this.markerBoundsKey = boundsKey;
      redrawBackground = true;
    }
    if (redrawBackground) {
      let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
      const include = (point: Point): void => {
        left = Math.min(left, point.x); right = Math.max(right, point.x);
        top = Math.min(top, point.y); bottom = Math.max(bottom, point.y);
      };
      for (const room of geometry.rooms) {
        include({ x: room.x - room.width / 2, y: room.y - room.height / 2 });
        include({ x: room.x + room.width / 2, y: room.y + room.height / 2 });
      }
      for (const link of geometry.links) {
        if (!link.direct) for (const point of link.points) {
          include({ x: point.x - link.width / 2, y: point.y - link.width / 2 });
          include({ x: point.x + link.width / 2, y: point.y + link.width / 2 });
        }
      }
      for (const point of markerPoints) include(point);
      const hasBounds = Number.isFinite(left);
      const center = hasBounds ? { x: (left + right) / 2, y: (top + bottom) / 2 } : { x: 0, y: 0 };
      const padding = Math.min(18, Math.min(width, height) * 0.06);
      geometry.scale = hasBounds
        ? Math.max(0, geometry.radius - padding) / Math.max(1, Math.hypot(right - left, bottom - top) / 2)
        : 1;
      geometry.project = point => ({
        x: geometry.center.x + (point.x - center.x) * geometry.scale,
        y: geometry.center.y + (point.y - center.y) * geometry.scale,
      });
      this.renderBackground();
    }
    const context = this.canvas.getContext("2d");
    if (!context) return;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);
    context.drawImage(this.background, 0, 0, width, height);
    context.save();
    this.clip(context, geometry);
    const compact = width < 200;
    const currentRoom = roomContainingFloorPoint(geometry.rooms, player);
    if (currentRoom) {
      const corner = geometry.project({ x: currentRoom.x - currentRoom.width / 2, y: currentRoom.y - currentRoom.height / 2 });
      context.strokeStyle = MINIMAP_COLORS.currentRoom;
      context.lineWidth = 1.5;
      context.strokeRect(corner.x, corner.y, currentRoom.width * geometry.scale, currentRoom.height * geometry.scale);
    }
    // Draw after the current-room outline so shared-wall exits remain visible.
    context.strokeStyle = MINIMAP_COLORS.door;
    context.lineWidth = compact ? 2 : 3;
    context.lineCap = "butt";
    const halfDoor = Math.max(compact ? 3 : 5, WORLD_GEOMETRY.doorOpeningWidth * geometry.scale) / 2;
    for (const door of geometry.doors) {
      const position = geometry.project(door.position);
      context.beginPath();
      context.moveTo(position.x - (door.vertical ? 0 : halfDoor), position.y - (door.vertical ? halfDoor : 0));
      context.lineTo(position.x + (door.vertical ? 0 : halfDoor), position.y + (door.vertical ? halfDoor : 0));
      context.stroke();
    }
    this.canvas.dataset.mappedRooms = String(geometry.rooms.length);
    this.canvas.dataset.monsters = String(markers.monsters.length);
    this.canvas.dataset.portals = String(markers.portals.reduce((count, marker) => count + Number(marker.up) + Number(marker.down), 0));
    this.canvas.dataset.pickups = String(markers.pickups.length);
    this.canvas.dataset.vending = String(markers.vending.length);
    this.canvas.dataset.monsterCounts = markers.monsterCounts.map(marker => `${marker.room.id}:${marker.count}`).join(",");
    const dot = (point: Point, color: string, radius: number): void => {
      const position = geometry.project(point);
      context.fillStyle = color;
      context.beginPath();
      context.arc(position.x, position.y, radius, 0, Math.PI * 2);
      context.fill();
    };
    for (const item of markers.pickups) dot(item, MINIMAP_COLORS.pickup, compact ? 1.5 : 2);
    for (const monster of markers.monsters) {
      dot(monster, MINIMAP_COLORS.monster, (compact ? 1.5 : 2) + (monster.bossKind ? 1.5 : monster.miniboss ? 0.75 : 0));
    }
    for (const item of markers.vending) {
      const position = geometry.project(item);
      const size = compact ? 3 : 4;
      context.fillStyle = MINIMAP_COLORS.vending;
      context.fillRect(position.x - size / 2, position.y - size / 2, size, size);
    }
    for (const marker of markers.portals) {
      const position = geometry.project(marker.room);
      const size = Math.max(2, Math.min(compact ? 3 : 5, marker.room.width * geometry.scale / 6, marker.room.height * geometry.scale / 3));
      const both = marker.up && marker.down;
      for (const type of ["up", "down"] as const) {
        if (!marker[type]) continue;
        const x = position.x + (both ? (type === "up" ? -1 : 1) * (size + 1) : 0);
        const direction = type === "up" ? -1 : 1;
        context.fillStyle = type === "up" ? MINIMAP_COLORS.upPortal : MINIMAP_COLORS.downPortal;
        context.beginPath();
        context.moveTo(x, position.y + direction * size);
        context.lineTo(x - size, position.y - direction * size);
        context.lineTo(x + size, position.y - direction * size);
        context.closePath();
        context.fill();
      }
    }
    dot(player, MINIMAP_COLORS.player, compact ? 2.5 : 3.5);
    context.strokeStyle = "#071018";
    context.lineWidth = 1;
    context.stroke();
    context.restore();
  }

  private clip(context: CanvasRenderingContext2D, geometry: MinimapGeometry): void {
    context.beginPath();
    context.arc(geometry.center.x, geometry.center.y, geometry.radius, 0, Math.PI * 2);
    context.clip();
  }

  /** Drop cached geometry and the drawn image so an unloaded level can be collected. */
  clear(): void {
    this.geometry = null;
    this.revealed = new Set();
    this.visibility = null;
    this.markerBoundsKey = "";
    const context = this.canvas.getContext("2d");
    context?.setTransform(1, 0, 0, 1, 0, 0);
    context?.clearRect(0, 0, this.canvas.width, this.canvas.height);
    const backgroundContext = this.background.getContext("2d");
    backgroundContext?.clearRect(0, 0, this.background.width, this.background.height);
  }

  private renderBackground(): void {
    const context = this.background.getContext("2d");
    const geometry = this.geometry!;
    if (!context) return;
    context.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
    context.clearRect(0, 0, this.width, this.height);
    context.save();
    this.clip(context, geometry);
    context.fillStyle = MINIMAP_COLORS.background;
    context.fillRect(0, 0, this.width, this.height);
    context.lineCap = "round";
    context.lineJoin = "round";
    context.strokeStyle = MINIMAP_COLORS.corridor;
    for (const link of geometry.links) {
      if (link.direct) continue;
      context.lineWidth = Math.max(this.width < 200 ? 2.5 : 4, link.width * geometry.scale);
      context.beginPath();
      link.points.forEach((point, index) => {
        const position = geometry.project(point);
        if (index) context.lineTo(position.x, position.y);
        else context.moveTo(position.x, position.y);
      });
      context.stroke();
    }
    for (const room of geometry.rooms) {
      const corner = geometry.project({ x: room.x - room.width / 2, y: room.y - room.height / 2 });
      const explored = this.revealed.has(room.id);
      const boss = room.isBossArena && this.visibility!.bossArena(room);
      context.fillStyle = explored
        ? boss ? MINIMAP_COLORS.boss : room.isRoot ? MINIMAP_COLORS.root : MINIMAP_COLORS.room
        : boss ? MINIMAP_COLORS.scannedBoss : MINIMAP_COLORS.scannedRoom;
      context.fillRect(corner.x, corner.y, room.width * geometry.scale, room.height * geometry.scale);
      context.strokeStyle = explored ? MINIMAP_COLORS.border : MINIMAP_COLORS.scannedBorder;
      context.lineWidth = 1;
      context.strokeRect(corner.x, corner.y, room.width * geometry.scale, room.height * geometry.scale);
    }
    // Show the same wide gaps as the world, rather than drawing three closed
    // rectangles (and misleading door markers) for a single bent space.
    context.lineCap = "butt";
    context.lineWidth = 2;
    for (const link of geometry.links) {
      if (!link.direct || !link.open || !geometry.roomIds.has(link.source.id) || !geometry.roomIds.has(link.target.id)) continue;
      const point = geometry.project(link.points[0]!);
      const halfSpan = WORLD_GEOMETRY.segmentSize * geometry.scale;
      const vertical = link.direction === "E" || link.direction === "W";
      context.strokeStyle = this.revealed.has(link.source.id) && this.revealed.has(link.target.id)
        ? MINIMAP_COLORS.room : MINIMAP_COLORS.scannedRoom;
      context.beginPath();
      context.moveTo(point.x - (vertical ? 0 : halfSpan), point.y - (vertical ? halfSpan : 0));
      context.lineTo(point.x + (vertical ? 0 : halfSpan), point.y + (vertical ? halfSpan : 0));
      context.stroke();
    }
    context.restore();
  }
}

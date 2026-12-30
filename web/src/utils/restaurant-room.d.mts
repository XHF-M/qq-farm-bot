/** 餐厅房间等距预览（F-46）：常量与纯函数，数据来自 GET /api/restaurant/levels。 */

export const ROOM_STAGE_WIDTH: number
export const ROOM_STAGE_HEIGHT: number
export const ROOM_MIN_FLOOR_COORD: number
export const ROOM_WALL_WIDTH_PX: number
export const ROOM_TILE_WIDTH_MAX: number
export const ROOM_DEFAULT_COLS: number
export const ROOM_DEFAULT_ROWS: number
export const ROOM_MIN_SIZE: number
export const ROOM_MAX_SIZE: number

export interface RoomDirection {
  code: number
  name: string
  arrow: string
}

export const ROOM_DIRECTIONS: readonly RoomDirection[]

export interface RoomGrid {
  cols: number
  rows: number
  roomCols: number
  roomRows: number
  sumSpan: number
  tileWidth: number
  tileHeight: number
  wallHeight: number
  mid: number
  centerX: number
  centerY: number
  stageWidth: number
  stageHeight: number
  minFloorCoord: number
}

export interface RoomBounds {
  xMin: number
  xMax: number
  yMin: number
  yMax: number
}

export interface RoomPoint {
  x: number
  y: number
}

export interface RoomZoneView {
  id: number | string
  name: string
  editable: boolean
  allowedDirections: number[]
  allowedFurnitureTypes: number[]
  bounds: RoomBounds | null
  polygon: string
  tone: number
}

export interface RoomPlacementView {
  key: string
  instanceId: string
  furnitureId: string
  label: string
  x: number
  y: number
  width: number
  height: number
  direction: number
  arrow: string
  directionName: string
  zoneId: number
  zoneName: string
  polygon: string
  center: RoomPoint
  issues: string[]
}

export interface RoomView {
  grid: RoomGrid
  cols: number
  rows: number
  floorPolygon: string
  zones: RoomZoneView[]
  placements: RoomPlacementView[]
  issueCount: number
}

export function clampRoomSize(value: unknown, fallback?: number): number
export function computeRoomGrid(cols?: number, rows?: number): RoomGrid
export function projectTile(x: number, y: number, grid: RoomGrid): RoomPoint
export function rectDiamond(x: number, y: number, width: number, height: number, grid: RoomGrid): string
export function tileDiamond(x: number, y: number, grid: RoomGrid): string
export function rectCenter(x: number, y: number, width: number, height: number, grid: RoomGrid): RoomPoint
export function normalizeDirection(direction: unknown): number
export function directionInfo(direction: unknown): RoomDirection
export function resolveZoneBounds(zone: unknown, cols?: number, rows?: number): RoomBounds | null
export function zoneBoundsPolygon(zone: unknown, cols: number, rows: number, grid: RoomGrid): string
export function furnitureFootprint(geometry: unknown, direction: unknown): { width: number, height: number }
export function isDirectionAllowed(geometry: unknown, zone: unknown, direction: unknown): boolean
export function placementIssues(row: unknown, context?: { geometry?: unknown, zone?: unknown, cols?: number, rows?: number }): string[]
export function buildRoomView(levels: unknown, rows?: unknown[]): RoomView
export function roomViewBox(view: RoomView | null | undefined, padding?: number): string

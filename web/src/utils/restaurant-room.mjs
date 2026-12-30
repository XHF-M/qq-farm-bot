/**
 * 餐厅房间等距预览的纯函数（F-46）。
 *
 * 数据来自 GET /api/restaurant/levels（F-51，core/src/controllers/admin/restaurant-levels.ts）。
 * 比例与投影公式与上游 RestaurantDecorRoom.vue 一致（行号见 docs/dev-board/upstream-gap.md 8.6）：
 *   STAGE 1000×700、MIN_FLOOR_COORD=3、墙纸切片 32×102 → wallH=(102/32)*tw、2:1 等距。
 *   初始网格 12×12（坐标 3..14），上限 26。
 *   tw = min(32, 860/sumSpan, 580/(sumSpan/2 + 102/32))
 *   th = tw/2, wallH = (102/32)*tw, mid = (2*3 + cols + rows)/2
 *   cx = 500 - ((cols-rows)/2)*tw, cy = 350 + wallH/2 + 8
 *   proj(x,y) = { cx + (x-y)*tw, cy + (x+y-mid)*th }
 *
 * 朝向只有 1..4（右上/右下/左下/左上），旋转是水平镜像不是 rotate（upstream-gap 8.5）。
 * 占格：官方 grid_size 按 dir=1 定义，dir=2/4 时宽高互换；DTO 带 gridSizeByDirection 时直接用。
 */

export const ROOM_STAGE_WIDTH = 1000
export const ROOM_STAGE_HEIGHT = 700
export const ROOM_MIN_FLOOR_COORD = 3
export const ROOM_WALL_WIDTH_PX = 102
export const ROOM_TILE_WIDTH_MAX = 32
export const ROOM_DEFAULT_COLS = 14
export const ROOM_DEFAULT_ROWS = 14
export const ROOM_MIN_SIZE = 6
export const ROOM_MAX_SIZE = 26

/** 朝向表：code 1..4，箭头只用于显示。 */
export const ROOM_DIRECTIONS = Object.freeze([
  Object.freeze({ code: 1, name: '右上', arrow: '↗' }),
  Object.freeze({ code: 2, name: '右下', arrow: '↘' }),
  Object.freeze({ code: 3, name: '左下', arrow: '↙' }),
  Object.freeze({ code: 4, name: '左上', arrow: '↖' }),
])

function round2(n) {
  return Math.round(n * 100) / 100
}

function pointsAttr(points) {
  return points.map(p => `${round2(p.x)},${round2(p.y)}`).join(' ')
}

/** 网格边长夹到 6..26；非数字回落默认 14。 */
export function clampRoomSize(value, fallback = ROOM_DEFAULT_COLS) {
  const n = Math.floor(Number(value))
  if (!Number.isFinite(n))
    return fallback
  return Math.min(ROOM_MAX_SIZE, Math.max(ROOM_MIN_SIZE, n))
}

/** 算整套投影参数（cols/rows 为坐标上限，默认 14 → 12×12 可走区域）。 */
export function computeRoomGrid(cols = ROOM_DEFAULT_COLS, rows = ROOM_DEFAULT_ROWS) {
  const c = clampRoomSize(cols, ROOM_DEFAULT_COLS)
  const r = clampRoomSize(rows, ROOM_DEFAULT_ROWS)
  const roomCols = c - 2
  const roomRows = r - 2
  const sumSpan = roomCols + roomRows
  const tileWidth = Math.min(
    ROOM_TILE_WIDTH_MAX,
    860 / sumSpan,
    580 / (sumSpan / 2 + ROOM_WALL_WIDTH_PX / ROOM_TILE_WIDTH_MAX),
  )
  const tileHeight = tileWidth / 2
  const wallHeight = (ROOM_WALL_WIDTH_PX / ROOM_TILE_WIDTH_MAX) * tileWidth
  const mid = (2 * ROOM_MIN_FLOOR_COORD + c + r) / 2
  const centerX = ROOM_STAGE_WIDTH / 2 - ((c - r) / 2) * tileWidth
  const centerY = ROOM_STAGE_HEIGHT / 2 + wallHeight / 2 + 8
  return {
    cols: c,
    rows: r,
    roomCols,
    roomRows,
    sumSpan,
    tileWidth,
    tileHeight,
    wallHeight,
    mid,
    centerX,
    centerY,
    stageWidth: ROOM_STAGE_WIDTH,
    stageHeight: ROOM_STAGE_HEIGHT,
    minFloorCoord: ROOM_MIN_FLOOR_COORD,
  }
}

/** 格坐标 → 画布像素（格子左上角点）。 */
export function projectTile(x, y, grid) {
  return {
    x: grid.centerX + (x - y) * grid.tileWidth,
    y: grid.centerY + (x + y - grid.mid) * grid.tileHeight,
  }
}

/** 矩形占格（x..x+w-1, y..y+h-1）在等距画布上的菱形顶点串，可直接给 SVG polygon points。 */
export function rectDiamond(x, y, width, height, grid) {
  const w = Math.max(1, Math.floor(Number(width) || 1))
  const h = Math.max(1, Math.floor(Number(height) || 1))
  const x0 = Number(x) || 0
  const y0 = Number(y) || 0
  return pointsAttr([
    projectTile(x0, y0, grid),
    projectTile(x0 + w, y0, grid),
    projectTile(x0 + w, y0 + h, grid),
    projectTile(x0, y0 + h, grid),
  ])
}

/** 单格菱形（rectDiamond 的 1×1 特例）。 */
export function tileDiamond(x, y, grid) {
  return rectDiamond(x, y, 1, 1, grid)
}

/** 矩形占格中心点，用来放文字/图标。 */
export function rectCenter(x, y, width, height, grid) {
  const w = Math.max(1, Math.floor(Number(width) || 1))
  const h = Math.max(1, Math.floor(Number(height) || 1))
  return projectTile((Number(x) || 0) + w / 2, (Number(y) || 0) + h / 2, grid)
}

/** 朝向码归一：1..4 之外回落 1（只用于算占格，合法性由 placementIssues 判）。 */
export function normalizeDirection(direction) {
  const n = Math.floor(Number(direction))
  return n >= 1 && n <= 4 ? n : 1
}

/** 朝向中文名与箭头；非法码给「未知 ?」。 */
export function directionInfo(direction) {
  const n = Math.floor(Number(direction))
  const hit = ROOM_DIRECTIONS.find(d => d.code === n)
  return hit ? { ...hit } : { code: n || 0, name: '未知', arrow: '?' }
}

/**
 * 房间矩形：boundsRule 里 xMax/yMax 可能是 'cols'/'rows'，按当前网格尺寸代入。
 * 不可编辑区（editable === false，如 104 街区）没有矩形，返回 null。
 */
export function resolveZoneBounds(zone, cols = ROOM_DEFAULT_COLS, rows = ROOM_DEFAULT_ROWS) {
  if (!zone || zone.editable === false)
    return null
  const rule = zone.boundsRule || zone.bounds
  if (!rule)
    return null
  const c = clampRoomSize(cols, ROOM_DEFAULT_COLS)
  const r = clampRoomSize(rows, ROOM_DEFAULT_ROWS)
  const pick = v => (v === 'cols' ? c : v === 'rows' ? r : Number(v))
  const xMin = Math.floor(pick(rule.xMin))
  const xMax = Math.floor(pick(rule.xMax))
  const yMin = Math.floor(pick(rule.yMin))
  const yMax = Math.floor(pick(rule.yMax))
  if (![xMin, xMax, yMin, yMax].every(Number.isFinite))
    return null
  if (xMin > xMax || yMin > yMax)
    return null
  return { xMin, xMax, yMin, yMax }
}

/** 区域矩形的等距菱形；没有矩形（104 街区）回空串。 */
export function zoneBoundsPolygon(zone, cols, rows, grid) {
  const bounds = resolveZoneBounds(zone, cols, rows)
  if (!bounds)
    return ''
  return rectDiamond(bounds.xMin, bounds.yMin, bounds.xMax - bounds.xMin + 1, bounds.yMax - bounds.yMin + 1, grid)
}

/**
 * 家具在某个朝向下的占格（格数，不是像素）。
 * 优先用 DTO 的 gridSizeByDirection；缺几何时按官方规则兜底：dir=2/4 宽高互换。
 */
export function furnitureFootprint(geometry, direction) {
  const dir = normalizeDirection(direction)
  const map = geometry?.gridSizeByDirection
  const hit = map ? (map[String(dir)] ?? map[dir]) : null
  const hitW = Math.floor(Number(hit?.width))
  const hitH = Math.floor(Number(hit?.height))
  if (hitW > 0 && hitH > 0)
    return { width: hitW, height: hitH }
  const w = Math.max(1, Math.floor(Number(geometry?.gridWidth) || 1))
  const h = Math.max(1, Math.floor(Number(geometry?.gridHeight) || 1))
  return dir === 2 || dir === 4 ? { width: h, height: w } : { width: w, height: h }
}

/** 某个朝向是否被家具/区域的 dirMask 允许。 */
export function isDirectionAllowed(geometry, zone, direction) {
  const dir = Math.floor(Number(direction))
  if (!(dir >= 1 && dir <= 4))
    return false
  const geoAllowed = geometry?.allowedDirections
  if (Array.isArray(geoAllowed) && geoAllowed.length && !geoAllowed.includes(dir))
    return false
  const zoneAllowed = zone?.allowedDirections
  if (Array.isArray(zoneAllowed) && zoneAllowed.length && !zoneAllowed.includes(dir))
    return false
  return true
}

/**
 * 一条摆放草稿的问题清单（空数组 = 没问题）。
 * zone 传 undefined 表示草稿里的 zoneId 不在分区表里。
 */
export function placementIssues(row, { geometry, zone, cols = ROOM_DEFAULT_COLS, rows = ROOM_DEFAULT_ROWS } = {}) {
  const issues = []
  const rawDir = Math.floor(Number(row?.direction))
  if (!(rawDir >= 1 && rawDir <= 4)) {
    issues.push('朝向只能是 1–4（右上/右下/左下/左上）')
  }
  const dir = normalizeDirection(row?.direction)
  const geoAllowed = geometry?.allowedDirections
  if (Array.isArray(geoAllowed) && geoAllowed.length && !geoAllowed.includes(dir)) {
    issues.push(`这件家具不支持朝向 ${dir}（可用 ${geoAllowed.join('/')}）`)
  }
  const zoneId = Math.floor(Number(row?.zoneId) || 0)
  if (zone) {
    if (zone.editable === false)
      issues.push(`区域 ${zone.id}（${zone.name}）不可摆放`)
    const zoneAllowed = zone.allowedDirections
    if (Array.isArray(zoneAllowed) && zoneAllowed.length && !zoneAllowed.includes(dir))
      issues.push(`区域 ${zone.id}（${zone.name}）只允许朝向 ${zoneAllowed.join('/')}`)
  }
  else if (zoneId > 0) {
    issues.push(`区域 ${zoneId} 不在分区表里（101–107）`)
  }
  const x = Math.floor(Number(row?.x))
  const y = Math.floor(Number(row?.y))
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    issues.push('坐标不是数字')
    return issues
  }
  const fp = furnitureFootprint(geometry, dir)
  const bounds = resolveZoneBounds(zone, cols, rows)
  // 墙区（105 y=2 / 106 x=2）本来就压在地板起点 3 之外，下界跟着区域矩形走。
  const minX = bounds ? Math.min(ROOM_MIN_FLOOR_COORD, bounds.xMin) : ROOM_MIN_FLOOR_COORD
  const minY = bounds ? Math.min(ROOM_MIN_FLOOR_COORD, bounds.yMin) : ROOM_MIN_FLOOR_COORD
  if (x < minX || y < minY || x + fp.width - 1 > cols || y + fp.height - 1 > rows) {
    issues.push(`超出可摆放范围（x ${minX}–${cols}，y ${minY}–${rows}，占 ${fp.width}×${fp.height}）`)
    return issues
  }
  if (bounds && (x < bounds.xMin || x + fp.width - 1 > bounds.xMax || y < bounds.yMin || y + fp.height - 1 > bounds.yMax)) {
    issues.push(`不在区域 ${zone.id}（${zone.name}）的矩形内（x ${bounds.xMin}–${bounds.xMax}，y ${bounds.yMin}–${bounds.yMax}）`)
  }
  return issues
}

/**
 * 把 F-51 的 levels DTO + 布局草稿行 → 渲染模型。
 * rows 传整份 layoutDraft（未勾选的行会被跳过）。
 */
export function buildRoomView(levels, rows = []) {
  const floor = levels?.floor || {}
  const cols = clampRoomSize(floor.cols ?? levels?.grid?.defaultCols, ROOM_DEFAULT_COLS)
  const rowCount = clampRoomSize(floor.rows ?? levels?.grid?.defaultRows, ROOM_DEFAULT_ROWS)
  const grid = computeRoomGrid(cols, rowCount)

  const zones = (Array.isArray(levels?.zones) ? levels.zones : []).map((zone, index) => {
    const bounds = resolveZoneBounds(zone, cols, rowCount)
    return {
      id: zone.id,
      name: zone.name,
      editable: zone.editable !== false,
      allowedDirections: Array.isArray(zone.allowedDirections) ? [...zone.allowedDirections] : [],
      allowedFurnitureTypes: Array.isArray(zone.allowedFurnitureTypes) ? [...zone.allowedFurnitureTypes] : [],
      bounds,
      polygon: bounds
        ? rectDiamond(bounds.xMin, bounds.yMin, bounds.xMax - bounds.xMin + 1, bounds.yMax - bounds.yMin + 1, grid)
        : '',
      tone: index % 7,
    }
  })
  const zoneById = new Map(zones.map(z => [String(z.id), z]))
  const furnitureById = new Map((Array.isArray(levels?.furniture) ? levels.furniture : []).map(f => [String(f.id), f]))

  const placements = []
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!row || row.selected === false)
      continue
    const furniture = furnitureById.get(String(row.furnitureId))
    const geometry = furniture?.geometry || null
    const zone = zoneById.get(String(row.zoneId))
    const dir = normalizeDirection(row.direction)
    const fp = furnitureFootprint(geometry, dir)
    const x = Math.floor(Number(row.x) || 0)
    const y = Math.floor(Number(row.y) || 0)
    const info = directionInfo(dir)
    placements.push({
      key: String(row.instanceId || `${row.furnitureId}-${x}-${y}-${placements.length}`),
      instanceId: String(row.instanceId || ''),
      furnitureId: String(row.furnitureId || ''),
      label: furniture?.furnitureType || `家具 #${row.furnitureId}`,
      x,
      y,
      width: fp.width,
      height: fp.height,
      direction: dir,
      arrow: info.arrow,
      directionName: info.name,
      zoneId: Math.floor(Number(row.zoneId) || 0),
      zoneName: zone?.name || '未分区',
      polygon: rectDiamond(x, y, fp.width, fp.height, grid),
      center: rectCenter(x, y, fp.width, fp.height, grid),
      issues: placementIssues(row, { geometry, zone, cols, rows: rowCount }),
    })
  }
  // 画家算法：x+y 越大越靠近镜头，后画盖住前面的。
  placements.sort((a, b) => (a.x + a.y) - (b.x + b.y) || (a.x - b.x))

  return {
    grid,
    cols,
    rows: rowCount,
    floorPolygon: rectDiamond(ROOM_MIN_FLOOR_COORD, ROOM_MIN_FLOOR_COORD, cols - ROOM_MIN_FLOOR_COORD + 1, rowCount - ROOM_MIN_FLOOR_COORD + 1, grid),
    zones,
    placements,
    issueCount: placements.reduce((n, p) => n + p.issues.length, 0),
  }
}

/**
 * 收紧 SVG 的 viewBox：地板 + 所有区域矩形的投影包围盒 + padding。
 * 上游画布是整块 1000×700 舞台（上方留给墙纸精灵），我们只画地板和占格，直接用整块舞台会留出一大片空白。
 */
export function roomViewBox(view, padding = 28) {
  const grid = view?.grid || computeRoomGrid()
  const points = []
  const pushRect = (x, y, w, h) => {
    for (const [cx, cy] of [[x, y], [x + w, y], [x + w, y + h], [x, y + h]])
      points.push(projectTile(cx, cy, grid))
  }
  const cols = view?.cols ?? ROOM_DEFAULT_COLS
  const rows = view?.rows ?? ROOM_DEFAULT_ROWS
  pushRect(ROOM_MIN_FLOOR_COORD, ROOM_MIN_FLOOR_COORD, cols - ROOM_MIN_FLOOR_COORD + 1, rows - ROOM_MIN_FLOOR_COORD + 1)
  for (const zone of view?.zones || []) {
    const b = zone?.bounds
    if (b)
      pushRect(b.xMin, b.yMin, b.xMax - b.xMin + 1, b.yMax - b.yMin + 1)
  }
  const xs = points.map(p => p.x)
  const ys = points.map(p => p.y)
  const minX = Math.min(...xs) - padding
  const minY = Math.min(...ys) - padding
  const width = Math.max(...xs) + padding - minX
  const height = Math.max(...ys) + padding - minY
  return `${round2(minX)} ${round2(minY)} ${round2(width)} ${round2(height)}`
}

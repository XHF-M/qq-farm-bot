// 覆盖 web/src/utils/restaurant-room.mjs：餐厅房间等距投影/占格/朝向/区域矩形（F-46）。
// 公式对齐上游 RestaurantDecorRoom.vue（见 docs/dev-board/upstream-gap.md 8.6）：
//   cols=rows=14 → tw=32 th=16 wallH=102 mid=17 cx=500 cy=409；
//   占格官方按 dir=1 定义，dir=2/4 宽高互换；朝向只有 1..4。
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildRoomView,
  clampRoomSize,
  computeRoomGrid,
  directionInfo,
  furnitureFootprint,
  isDirectionAllowed,
  normalizeDirection,
  placementIssues,
  projectTile,
  rectCenter,
  rectDiamond,
  resolveZoneBounds,
  ROOM_DIRECTIONS,
  ROOM_DEFAULT_COLS,
  ROOM_DEFAULT_ROWS,
  ROOM_MAX_SIZE,
  ROOM_MIN_SIZE,
  roomViewBox,
} from '../src/utils/restaurant-room.mjs'

const ZONES = [
  { id: 101, name: '厨房', editable: true, allowedFurnitureTypes: [2, 4, 8, 9], allowedDirections: [1, 2, 3, 4], boundsRule: { xMin: 3, xMax: 5, yMin: 5, yMax: 'rows' } },
  { id: 102, name: '大厅', editable: true, allowedFurnitureTypes: [1, 4, 8, 9], allowedDirections: [1, 2, 3, 4], boundsRule: { xMin: 7, xMax: 'cols', yMin: 3, yMax: 'rows' } },
  { id: 104, name: '街区', editable: false, allowedFurnitureTypes: [], allowedDirections: [1, 2, 3, 4], boundsRule: null },
  { id: 105, name: '东北墙', editable: true, allowedFurnitureTypes: [5, 6, 10, 11], allowedDirections: [1, 3], boundsRule: { xMin: 3, xMax: 'cols', yMin: 2, yMax: 2 } },
  { id: 106, name: '西北墙', editable: true, allowedFurnitureTypes: [5, 10, 11], allowedDirections: [2, 4], boundsRule: { xMin: 2, xMax: 2, yMin: 3, yMax: 'rows' } },
]

const TABLE_GEOMETRY = {
  gridWidth: 1,
  gridHeight: 2,
  defaultDirection: 2,
  allowedDirections: [1, 2, 3, 4],
  gridSizeByDirection: {
    1: { width: 1, height: 2 },
    2: { width: 2, height: 1 },
    3: { width: 1, height: 2 },
    4: { width: 2, height: 1 },
  },
}

const LEVELS = {
  floor: { id: '1', name: '1 层', cols: 14, rows: 14, editable: true },
  directions: ROOM_DIRECTIONS.map(d => ({ ...d })),
  zones: ZONES,
  furniture: [
    { id: '18010001', furnitureType: '桌椅', geometry: TABLE_GEOMETRY },
    { id: '18090001', furnitureType: '摆件' },
  ],
}

test('投影参数：14×14 下 tw=32 th=16 wallH=102 mid=17 cx=500 cy=409', () => {
  const grid = computeRoomGrid(ROOM_DEFAULT_COLS, ROOM_DEFAULT_ROWS)
  assert.equal(grid.tileWidth, 32)
  assert.equal(grid.tileHeight, 16)
  assert.equal(grid.wallHeight, 102)
  assert.equal(grid.mid, 17)
  assert.equal(grid.centerX, 500)
  assert.equal(grid.centerY, 409)
  assert.equal(grid.roomCols, 12)
  assert.equal(grid.roomRows, 12)
  assert.equal(grid.sumSpan, 24)

  // 26×26（上限）时 tw 缩到 860/48 ≈ 17.92，不再被 32 卡住
  const big = computeRoomGrid(26, 26)
  assert.ok(big.tileWidth < 18 && big.tileWidth > 17.9)
  assert.equal(big.wallHeight, big.tileWidth * 102 / 32)
  assert.equal(big.centerX, 500)

  // 非方阵：cx 按 (cols-rows)/2 偏移
  const wide = computeRoomGrid(26, 14)
  assert.equal(wide.centerX, 500 - ((26 - 14) / 2) * wide.tileWidth)
})

test('投影：proj(3,3) 落在中轴，proj(x,y) 沿 2:1 菱形展开', () => {
  const grid = computeRoomGrid(14, 14)
  const top = projectTile(3, 3, grid)
  assert.equal(top.x, 500)
  assert.equal(top.y, 409 + (6 - 17) * 16)
  const bottom = projectTile(14, 14, grid)
  assert.equal(bottom.x, 500)
  assert.equal(bottom.y, 409 + (28 - 17) * 16)
  // 相邻格：+x 往右下（x+32,y+16），+y 往左下（x-32,y+16）
  const a = projectTile(5, 5, grid)
  const b = projectTile(6, 5, grid)
  const c = projectTile(5, 6, grid)
  assert.deepEqual({ x: b.x - a.x, y: b.y - a.y }, { x: 32, y: 16 })
  assert.deepEqual({ x: c.x - a.x, y: c.y - a.y }, { x: -32, y: 16 })
})

test('菱形多边形：rectDiamond 给 4 个顶点，1×1 与 rectDiamond(...,1,1) 相同', () => {
  const grid = computeRoomGrid(14, 14)
  const diamond = rectDiamond(5, 5, 1, 1, grid)
  assert.equal(diamond.split(' ').length, 4)
  const [p0, p1, p2, p3] = diamond.split(' ').map(s => s.split(',').map(Number))
  // 左上、右上、右下、左下四个顶点：x 最小的是左顶点（proj(5,6)），最大的是右顶点（proj(6,5)）
  assert.equal(p0[0], projectTile(5, 5, grid).x)
  assert.equal(p1[0], projectTile(6, 5, grid).x)
  assert.equal(p3[0], projectTile(5, 6, grid).x)
  assert.equal(Math.min(...[p0, p1, p2, p3].map(p => p[0])), projectTile(5, 6, grid).x)
  assert.equal(Math.max(...[p0, p1, p2, p3].map(p => p[0])), projectTile(6, 5, grid).x)

  const two = rectDiamond(5, 5, 2, 1, grid)
  assert.notEqual(two, diamond)
  const center = rectCenter(5, 5, 1, 1, grid)
  assert.deepEqual(center, projectTile(5.5, 5.5, grid))
})

test('网格边长夹到 6..26，非法回落 14', () => {
  assert.equal(clampRoomSize(4), ROOM_MIN_SIZE)
  assert.equal(clampRoomSize(99), ROOM_MAX_SIZE)
  assert.equal(clampRoomSize('abc'), 14)
  assert.equal(clampRoomSize('18'), 18)
  assert.equal(clampRoomSize(undefined, 12), 12)
  assert.equal(clampRoomSize(14.9), 14)
})

test('朝向只有 1..4；非法码给未知 ?', () => {
  assert.deepEqual(directionInfo(1), { code: 1, name: '右上', arrow: '↗' })
  assert.deepEqual(directionInfo(4), { code: 4, name: '左上', arrow: '↖' })
  assert.deepEqual(directionInfo(9), { code: 9, name: '未知', arrow: '?' })
  assert.equal(normalizeDirection(0), 1)
  assert.equal(normalizeDirection(7), 1)
  assert.equal(normalizeDirection('3'), 3)
})

test('占格：优先 gridSizeByDirection；缺几何时 dir=2/4 宽高互换', () => {
  assert.deepEqual(furnitureFootprint(TABLE_GEOMETRY, 1), { width: 1, height: 2 })
  assert.deepEqual(furnitureFootprint(TABLE_GEOMETRY, 2), { width: 2, height: 1 })
  assert.deepEqual(furnitureFootprint(TABLE_GEOMETRY, 4), { width: 2, height: 1 })
  // 只有宽高、没有 map 的兜底
  assert.deepEqual(furnitureFootprint({ gridWidth: 2, gridHeight: 1 }, 1), { width: 2, height: 1 })
  assert.deepEqual(furnitureFootprint({ gridWidth: 2, gridHeight: 1 }, 3), { width: 2, height: 1 })
  assert.deepEqual(furnitureFootprint({ gridWidth: 2, gridHeight: 1 }, 4), { width: 1, height: 2 })
  // 完全没有几何 → 1×1
  assert.deepEqual(furnitureFootprint(null, 2), { width: 1, height: 1 })
})

test('区域矩形：boundsRule 的 cols/rows 按当前网格重算，104 街区不可编辑无矩形', () => {
  const hall = ZONES[1]
  assert.deepEqual(resolveZoneBounds(hall, 14, 14), { xMin: 7, xMax: 14, yMin: 3, yMax: 14 })
  assert.deepEqual(resolveZoneBounds(hall, 20, 16), { xMin: 7, xMax: 20, yMin: 3, yMax: 16 })
  assert.equal(resolveZoneBounds(ZONES[2], 14, 14), null)
  // 墙区不在可走区域（y=2 / x=2），不能被夹进 3..14
  assert.deepEqual(resolveZoneBounds(ZONES[3], 14, 14), { xMin: 3, xMax: 14, yMin: 2, yMax: 2 })
  assert.deepEqual(resolveZoneBounds(ZONES[4], 14, 14), { xMin: 2, xMax: 2, yMin: 3, yMax: 14 })
})

test('朝向是否允许：家具 dirMask 与区域 dirMask 都要过', () => {
  const wall = ZONES[3] // 东北墙 [1,3]
  assert.equal(isDirectionAllowed({ allowedDirections: [1, 2, 3, 4] }, wall, 1), true)
  assert.equal(isDirectionAllowed({ allowedDirections: [1, 2, 3, 4] }, wall, 2), false)
  assert.equal(isDirectionAllowed({ allowedDirections: [1, 4] }, null, 2), false)
  assert.equal(isDirectionAllowed(null, null, 9), false)
  assert.equal(isDirectionAllowed(null, null, 2), true)
})

test('问题清单：越界 / 非法朝向 / 家具或区域不允许 / 未知区域 / 不在区域矩形内', () => {
  const zone = ZONES[0] // 厨房 x3..5 y5..14
  // 正常：桌椅在厨房 dir=2（占 2×1），x=4 y=6
  assert.deepEqual(placementIssues({ zoneId: 101, x: 4, y: 6, direction: 2 }, { geometry: TABLE_GEOMETRY, zone }), [])
  // 越界：x=5 时占 2 格会伸到 6（厨房 xMax=5）→ 先命中区域矩形；y=14 时也越界
  const outOfZone = placementIssues({ zoneId: 101, x: 5, y: 6, direction: 2 }, { geometry: TABLE_GEOMETRY, zone })
  assert.equal(outOfZone.length, 1)
  assert.match(outOfZone[0], /不在区域 101（厨房）的矩形内/)

  const outOfFloor = placementIssues({ zoneId: 102, x: 14, y: 14, direction: 2 }, { geometry: TABLE_GEOMETRY, zone: ZONES[1] })
  assert.ok(outOfFloor.some(m => m.startsWith('超出可摆放范围')))

  const badDir = placementIssues({ zoneId: 101, x: 4, y: 6, direction: 7 }, { geometry: TABLE_GEOMETRY, zone })
  assert.ok(badDir.some(m => m.startsWith('朝向只能是 1–4')))

  const geoDir = placementIssues({ zoneId: 101, x: 4, y: 6, direction: 2 }, { geometry: { allowedDirections: [1, 4] }, zone })
  assert.ok(geoDir.some(m => m.includes('这件家具不支持朝向 2')))

  const zoneDir = placementIssues({ zoneId: 105, x: 3, y: 2, direction: 2 }, { geometry: TABLE_GEOMETRY, zone: ZONES[3] })
  assert.ok(zoneDir.some(m => m.includes('只允许朝向 1/3')))

  const unknownZone = placementIssues({ zoneId: 1, x: 8, y: 8, direction: 1 }, { geometry: TABLE_GEOMETRY, zone: undefined })
  assert.ok(unknownZone.some(m => m.includes('区域 1 不在分区表里')))

  const notNumber = placementIssues({ zoneId: 101, x: 'a', y: 6, direction: 1 }, { geometry: TABLE_GEOMETRY, zone })
  assert.ok(notNumber.includes('坐标不是数字'))

  const blocked = placementIssues({ zoneId: 104, x: 8, y: 8, direction: 1 }, { geometry: TABLE_GEOMETRY, zone: ZONES[2] })
  assert.ok(blocked.some(m => m.includes('不可摆放')))
})

test('buildRoomView：跳过未勾选行、按 x+y 排序、带区域多边形与问题数', () => {
  const rows = [
    { instanceId: '11', furnitureId: '18010001', selected: true, zoneId: 102, x: 10, y: 6, direction: 2 },
    { instanceId: '12', furnitureId: '18010001', selected: true, zoneId: 101, x: 4, y: 6, direction: 1 },
    { instanceId: '13', furnitureId: '18090001', selected: false, zoneId: 101, x: 4, y: 7, direction: 1 },
    { instanceId: '14', furnitureId: '18090001', selected: true, zoneId: 102, x: 8, y: 8, direction: 1 },
    { instanceId: '15', furnitureId: '18090001', selected: true, zoneId: 105, x: 4, y: 2, direction: 2 },
  ]
  const view = buildRoomView(LEVELS, rows)
  assert.equal(view.cols, 14)
  assert.equal(view.rows, 14)
  assert.equal(view.grid.tileWidth, 32)
  assert.equal(view.placements.length, 4, '未勾选的 13 不进画布')
  assert.deepEqual(view.placements.map(p => p.instanceId), ['11', '12', '14', '15'].sort((a, b) => {
    const by = id => rows.find(r => r.instanceId === id)
    return (by(a).x + by(a).y) - (by(b).x + by(b).y) || (by(a).x - by(b).x)
  }))

  const p11 = view.placements.find(p => p.instanceId === '11')
  assert.equal(p11.width, 2)
  assert.equal(p11.height, 1)
  assert.equal(p11.arrow, '↘')
  assert.equal(p11.label, '桌椅')
  assert.equal(p11.zoneName, '大厅')
  assert.deepEqual(p11.issues, [])

  const p12 = view.placements.find(p => p.instanceId === '12')
  assert.equal(p12.width, 1)
  assert.equal(p12.height, 2)
  assert.equal(p12.directionName, '右上')

  // 18090001 没有 geometry → 1×1 兜底
  const p14 = view.placements.find(p => p.instanceId === '14')
  assert.equal(p14.width, 1)
  assert.equal(p14.label, '摆件')

  // 东北墙只允许 1/3，dir=2 记一条问题
  const p15 = view.placements.find(p => p.instanceId === '15')
  assert.equal(p15.issues.length, 1)
  assert.equal(view.issueCount, 1)

  // 区域：104 街区没有多边形
  const zone104 = view.zones.find(z => z.id === 104)
  assert.equal(zone104.polygon, '')
  assert.equal(zone104.editable, false)
  assert.ok(view.zones.find(z => z.id === 102).polygon.split(' ').length === 4)
  assert.ok(view.floorPolygon.split(' ').length === 4)
  assert.equal(view.zones.length, 5)
})

test('buildRoomView：空 levels 不炸，回默认 14×14 与空列表', () => {
  const view = buildRoomView(null, undefined)
  assert.equal(view.cols, 14)
  assert.equal(view.rows, 14)
  assert.deepEqual(view.zones, [])
  assert.deepEqual(view.placements, [])
  assert.equal(view.issueCount, 0)
  assert.ok(view.floorPolygon.length > 0)
})

test('roomViewBox：收紧到地板 + 区域矩形的投影包围盒（含 105/106 墙区）', () => {
  const withWalls = buildRoomView(LEVELS, [])
  // 墙区把包围盒往左上顶：105 y=2 → y 顶到 217，106 x=2 → x 退到 84，再各留 28 padding
  assert.equal(roomViewBox(withWalls), '56 189 888 456')
  assert.equal(roomViewBox(withWalls, 0), '84 217 832 400')
  // 没有区域时只剩地板：x 116..884（±28 → 88..912），y 233..617
  const noZones = buildRoomView({ floor: { cols: 14, rows: 14 }, zones: [], furniture: [] }, [])
  assert.equal(roomViewBox(noZones), '88 205 824 440')
  assert.equal(roomViewBox(null), '88 205 824 440')
})

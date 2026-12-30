/**
 * 餐厅装修房间的展示几何（F-51，依据上游 1d79f394 / bf77238c）。
 *
 * 为什么是 controller 而不是数据文件：上游 `RestaurantDecorRoom.vue` 的房间矩形、栅格投影都是
 * **.vue 里的硬编码常量**，不在任何 JSON 里（核对结论见 docs/dev-board/upstream-gap.md 第八节）。
 * 这里把它们连同家具占格、zone 规则一起归一成一份只读 DTO，供 web 面板的装修房间可视化（F-46）一次取全。
 *
 * 数据来源：
 *   - 家具占格/朝向几何：复用 services/restaurant/furniture-geometry.ts（F-52，962ff202），
 *     它已经处理了皮肤归基 id、dir=2/4 宽高互换、fallback、18110001 招牌的 defaultDirectionAllowed 标记。
 *   - zone 列表：activity-data/restaurant-2026122801.json 的 `zones`（7 条，带 allowedDirection）。
 *   - zone 规则/房间矩形/栅格：常量，逐条注明上游 RestaurantDecorRoom.vue 行号。
 *
 * 纯静态数据：不唤醒 worker、不占账号队列、不发任何 RPC。
 */
export {};

const catalog = require('../../activity-data/restaurant-2026122801.json');
const { furnitureGeometry } = require('../../services/restaurant/furniture-geometry');

/**
 * zone 规则（上游 RestaurantDecorRoom.vue:100-131 ZONE_RULES）。
 * 104 街区不在这张表里 —— 上游不可编辑，所以它没有 dirMask，也没有房间矩形。
 */
const ZONE_RULES: Record<string, { name: string, types: number[], dirMask: number }> = {
    101: { name: '厨房', types: [2, 4, 8, 9], dirMask: 15 },
    102: { name: '大厅', types: [1, 4, 8, 9], dirMask: 15 },
    103: { name: '出餐区', types: [3, 4], dirMask: 15 },
    105: { name: '东北墙', types: [5, 6, 10, 11], dirMask: 5 },
    106: { name: '西北墙', types: [5, 10, 11], dirMask: 10 },
    107: { name: '学艺区', types: [4, 7, 8], dirMask: 15 },
};

/**
 * 房间矩形规则（上游 RestaurantDecorRoom.vue:578-596 zoneBounds）。
 * 格坐标闭区间；`'cols'` / `'rows'` 表示贴到网格边界，随网格大小变化。
 */
const ZONE_BOUNDS_RULES: Record<string, { xMin: number, xMax: number | 'cols', yMin: number, yMax: number | 'rows' }> = {
    101: { xMin: 3, xMax: 5, yMin: 5, yMax: 'rows' },
    102: { xMin: 7, xMax: 'cols', yMin: 3, yMax: 'rows' },
    103: { xMin: 6, xMax: 6, yMin: 3, yMax: 'rows' },
    105: { xMin: 3, xMax: 'cols', yMin: 2, yMax: 2 },
    106: { xMin: 2, xMax: 2, yMin: 3, yMax: 'rows' },
    107: { xMin: 3, xMax: 5, yMin: 3, yMax: 4 },
};
/** 未命中上面任何一条时的兜底矩形（上游 `default: x 3..cols y 3..rows`，:578-596）。 */
const DEFAULT_ZONE_BOUNDS_RULE = { xMin: 3, xMax: 'cols' as const, yMin: 3, yMax: 'rows' as const };

/**
 * 栅格常量（上游 RestaurantDecorRoom.vue:25-27、:283-334、:514-520）。
 *   tw = min(32, 860/sumSpan, 580/(sumSpan/2 + 102/32))   // 单格半宽
 *   th = tw/2                                              // 2:1 等距
 * 初始网格 12×12（坐标 3..14），即 cols=rows=14；本仓 expansion 没有 x/y 格数，
 * 所以 F-46 现阶段只用这组默认值（upstream-gap 8.6 已注明）。
 */
const GRID_CONST = {
    stageWidth: 1000,
    stageHeight: 700,
    minFloorCoord: 3,
    tileWidthMax: 32,
    spanScale: 860,
    wallScale: 580,
    wallSliceRatio: 102 / 32,
    initialCells: 12,
    defaultCols: 14,
    defaultRows: 14,
    maxCols: 26,
    maxRows: 26,
};

/** 朝向：只有 1..4 四个，靠水平镜像而不是旋转（upstream-gap 8.5，:133-144）。 */
const DIRECTIONS = [
    { code: 1, name: '右上', arrow: '↗', label: '右上 ↗' },
    { code: 2, name: '右下', arrow: '↘', label: '右下 ↘' },
    { code: 3, name: '左下', arrow: '↙', label: '左下 ↙' },
    { code: 4, name: '左上', arrow: '↖', label: '左上 ↖' },
];

function round4(value: number): number {
    return Math.round(value * 10000) / 10000;
}

/** 栅格投影（上游 `grid` computed :283-334 与 `proj` :514-520）。 */
function computeGrid(cols: number, rows: number) {
    const roomCols = cols - 2;
    const roomRows = rows - 2;
    const sumSpan = roomCols + roomRows;
    const tileWidth = Math.min(
        GRID_CONST.tileWidthMax,
        GRID_CONST.spanScale / sumSpan,
        GRID_CONST.wallScale / (sumSpan / 2 + GRID_CONST.wallSliceRatio),
    );
    const tileHeight = tileWidth / 2;
    const wallHeight = GRID_CONST.wallSliceRatio * tileWidth;
    const mid = (2 * GRID_CONST.minFloorCoord + cols + rows) / 2;
    const centerX = GRID_CONST.stageWidth / 2 - ((cols - rows) / 2) * tileWidth;
    const centerY = GRID_CONST.stageHeight / 2 + wallHeight / 2 + 8;
    return {
        cols,
        rows,
        tileWidth: round4(tileWidth),
        tileHeight: round4(tileHeight),
        wallHeight: round4(wallHeight),
        mid: round4(mid),
        centerX: round4(centerX),
        centerY: round4(centerY),
    };
}

/** 把规则解析成闭区间矩形；`'cols'` / `'rows'` 贴网格边界。 */
function resolveBounds(rule: { xMin: number, xMax: number | 'cols', yMin: number, yMax: number | 'rows' }, cols: number, rows: number) {
    return {
        xMin: rule.xMin,
        xMax: rule.xMax === 'cols' ? cols : rule.xMax,
        yMin: rule.yMin,
        yMax: rule.yMax === 'rows' ? rows : rule.yMax,
    };
}

/** 位掩码 → 允许的朝向码，升序（与 furniture-geometry 的 allowedDirections 同口径）。 */
function maskToDirections(mask: number): number[] {
    const value = Number.isFinite(mask) ? Number(mask) : 15;
    const list = [1, 2, 3, 4].filter(d => (value & (1 << (d - 1))) !== 0);
    return list.length ? list : [1, 2, 3, 4];
}

function buildZones(cols: number, rows: number) {
    const rowsIn = Array.isArray(catalog.zones) ? catalog.zones : [];
    return rowsIn.map((zone: any) => {
        const id = String(zone.id);
        const rule = ZONE_RULES[id] || null;
        const boundsRule = ZONE_BOUNDS_RULES[id] || null;
        // dirMask 优先用上游 ZONE_RULES（104 街区没有）；catalog 的 allowedDirection 与之一致，只作交叉校验兜底。
        const dirMask = rule ? rule.dirMask : (Number.isFinite(Number(zone.allowedDirection)) ? Number(zone.allowedDirection) : 15);
        return {
            id,
            name: String(zone.name || (rule && rule.name) || ''),
            allowedFurnitureTypes: Array.isArray(zone.allowedFurnitureTypes)
                ? zone.allowedFurnitureTypes.map((t: any) => Number(t)).filter((t: number) => Number.isFinite(t))
                : [],
            dirMask,
            allowedDirections: maskToDirections(dirMask),
            /** 是否可在装修房间里编辑：104 街区上游不可编辑。 */
            editable: !!rule,
            /** 规则原文（含 'cols'/'rows' 占位），网格大小变化时前端可自行重算。 */
            boundsRule: rule ? (boundsRule || DEFAULT_ZONE_BOUNDS_RULE) : null,
            /** 按当前网格解析后的闭区间矩形；不可编辑区为 null。 */
            bounds: rule ? resolveBounds(boundsRule || DEFAULT_ZONE_BOUNDS_RULE, cols, rows) : null,
        };
    });
}

function buildFurniture() {
    const list = Array.isArray(catalog.furniture) ? catalog.furniture : [];
    return list.map((item: any) => ({
        id: String(item.id),
        furnitureType: String(item.furnitureType || ''),
        score: Number(item.score) || 0,
        defaultSkins: Array.isArray(item.defaultSkins) ? item.defaultSkins.map((s: any) => String(s)) : [],
        // 几何（gridWidth/gridHeight/defaultDirection/defaultDirectionName/defaultDirectionAllowed/
        // directionMask/allowedDirections/canDrag/placeLayer/source/gridSizeByDirection）全部来自 F-52。
        geometry: furnitureGeometry(item.id),
    }));
}

let cachedLevels: any = null;

/** 组装 DTO（幂等，首次构建后缓存）。 */
function getRestaurantLevels() {
    if (cachedLevels) return cachedLevels;
    const cols = GRID_CONST.defaultCols;
    const rows = GRID_CONST.defaultRows;
    const grid = computeGrid(cols, rows);
    cachedLevels = {
        // 上游只有单层房间（没有多楼层字段）；楼层信息就用这一个 floor 对象承载。
        floor: { id: '1', name: '1 层', cols, rows, editable: true },
        grid: {
            ...GRID_CONST,
            ...grid,
            // 单格步进：proj(x,y) = { x: centerX + (x-y)*tileWidth, y: centerY + (x+y-mid)*tileHeight }
            projectHint: 'x = centerX + (x - y) * tileWidth; y = centerY + (x + y - mid) * tileHeight',
        },
        directions: DIRECTIONS,
        zones: buildZones(cols, rows),
        furniture: buildFurniture(),
        sources: {
            zoneRules: 'RestaurantDecorRoom.vue:100-131',
            zoneBounds: 'RestaurantDecorRoom.vue:578-596',
            grid: 'RestaurantDecorRoom.vue:283-334,514-520',
            directions: 'RestaurantDecorRoom.vue:133-144',
            furnitureGeometry: 'core/src/services/restaurant/furniture-geometry.ts (F-52, 962ff202)',
        },
    };
    return cachedLevels;
}

module.exports = {
    getRestaurantLevels,
    // 导出常量给测试断言用
    ZONE_RULES,
    ZONE_BOUNDS_RULES,
    GRID_CONST,
    DIRECTIONS,
    computeGrid,
};

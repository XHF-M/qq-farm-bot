/**
 * 家具占格与朝向几何（F-52，依据上游 1d79f394 的 `core/src/services/restaurant/model.ts`
 * `buildFurnitureGeometryMap()`，字段语义见 docs/dev-board/upstream-gap.md 第八节）。
 *
 * 为什么单独一个文件：本仓的家具配置来自 `core/src/activity-data/restaurant-2026122801.json`
 * 的 `catalog.furniture`，那份快照是抓包导出的，只有「类型 / 默认朝向 / 朝向掩码 / 层级」，
 * **没有占格（grid_size）也没有 canDrag** —— 而装修房间的可视化（F-46）要算的就是占地。
 * 占格在 F-49 取回的上游 `core/src/gameConfig/restaurant/RestaurantFurniture.json`（72 条）里，
 * 这里把它转成「按家具 id 的几何索引」，再由 index.ts 合进家具 DTO。
 *
 * 几个必须照抄上游的坑：
 *   1. `id` 在 JSON 里是 number，本仓 `catalog.furniture.id` 是 string —— 一律 `String()` 对齐；
 *      皮肤 id（12 位）按前 8 位归到基 id 上，面板拿皮肤查也能查到。
 *   2. `default_direction` 是中文（右上/右下/左下/左上），不是 1..4；DTO 里同时给数字与中文名。
 *   3. `grid_size` 按 dir=1（右上）定义；**dir=2 或 4 时宽高互换**（上游 `RestaurantDecorRoom.vue:213-220`）。
 *   4. `direction_mask` 是位掩码 `1 << (dir - 1)`：105 东北墙 = 5（只允许 1/3）、106 西北墙 = 10（只允许 2/4）。
 *   5. 配置缺失时给保守兜底（1×1、全朝向、可拖），并用 `source: 'fallback'` 标出来 ——
 *      上游的 `FALLBACK_FURNITURE_SPECS` 只覆盖 20 来个基 id，不能假定全覆盖。
 */
import furnitureRows from '../../gameConfig/restaurant/RestaurantFurniture.json';

export {};

/** 中文朝向 → 数字码（上游 `DIRECTION_NAME_TO_CODE`）。 */
const DIRECTION_NAME_TO_CODE: Record<string, number> = {
    右上: 1,
    右下: 2,
    左下: 3,
    左上: 4,
};

/** 数字码 → 中文朝向（上游 `DIRECTION_LABELS` 去掉箭头，箭头只在前端展示）。 */
const DIRECTION_CODE_TO_NAME: Record<number, string> = {
    1: '右上',
    2: '右下',
    3: '左下',
    4: '左上',
};

/** W 方向的朝向码：这些朝向下占格宽高互换。 */
const SWAP_FOOTPRINT_DIRECTIONS = [2, 4];

/** 位掩码全开：1..4 都允许。 */
const ALL_DIRECTIONS_MASK = 15;

/**
 * 基 id：家具 id 是 8 位（18010001），皮肤 id 是 12 位（180100010001）。
 * 上游装修界面拿的是家具 id，本仓部分 DTO 里是皮肤 id，统一按前 8 位对齐。
 */
function baseFurnitureId(id: unknown): string {
    return String(id == null ? '' : id).slice(0, 8);
}

/** 掩码里允许的朝向码，升序（上游 `allowedDirections` 的取位口径）。 */
function allowedDirections(mask: number): number[] {
    const value = Number.isFinite(mask) ? Number(mask) : ALL_DIRECTIONS_MASK;
    const directions = [1, 2, 3, 4].filter((direction: number) => (value & (1 << (direction - 1))) !== 0);
    return directions.length ? directions : [1, 2, 3, 4];
}

function toGridSize(raw: any): { width: number, height: number } {
    const width = Number(raw && raw.width);
    const height = Number(raw && raw.height);
    return {
        width: Number.isFinite(width) && width > 0 ? Math.floor(width) : 1,
        height: Number.isFinite(height) && height > 0 ? Math.floor(height) : 1,
    };
}

/** 单条配置 → 几何 DTO。 */
function normalizeFurnitureSpec(row: any): any {
    const nameCode = DIRECTION_NAME_TO_CODE[String(row && row.default_direction)];
    const mask = Number(row && row.direction_mask);
    const directionMask = Number.isFinite(mask) && mask > 0 ? Math.floor(mask) : ALL_DIRECTIONS_MASK;
    const directions = allowedDirections(directionMask);
    // 默认朝向照配置原样下发（服务端下发的布局朝向以它为准）。
    // 配置里确实有一条自相矛盾（18110001 招牌：默认右上，掩码 6 只允许 2/3），
    // 这种不替上游改数据，只把「默认朝向是否落在可转集合里」标出来让前端自己提示。
    const defaultDirection = nameCode || directions[0];
    const grid = toGridSize(row && row.grid_size);
    const layer = Number(row && row.place_layer);
    return {
        gridWidth: grid.width,
        gridHeight: grid.height,
        defaultDirection,
        defaultDirectionName: DIRECTION_CODE_TO_NAME[defaultDirection] || '右上',
        defaultDirectionAllowed: directions.includes(defaultDirection),
        directionMask,
        allowedDirections: directions,
        canDrag: !(row && row.canDrag === false),
        placeLayer: Number.isFinite(layer) && layer > 0 ? Math.floor(layer) : 1,
        source: 'config',
    };
}

/** 配置里没有这件家具时的兜底：1×1、全朝向、可拖、层级 1（不猜具体占格，交给前端按 fallback 提示）。 */
function fallbackFurnitureSpec(): any {
    return {
        gridWidth: 1,
        gridHeight: 1,
        defaultDirection: 1,
        defaultDirectionName: DIRECTION_CODE_TO_NAME[1],
        directionMask: ALL_DIRECTIONS_MASK,
        allowedDirections: [1, 2, 3, 4],
        canDrag: true,
        placeLayer: 1,
        source: 'fallback',
    };
}

/** 按朝向算实际占格：dir=2/4 宽高互换。 */
function footprintForGrid(spec: any, direction: number): { width: number, height: number } {
    const gridWidth = Number(spec && spec.gridWidth) || 1;
    const gridHeight = Number(spec && spec.gridHeight) || 1;
    if (SWAP_FOOTPRINT_DIRECTIONS.includes(Number(direction))) {
        return { width: gridHeight, height: gridWidth };
    }
    return { width: gridWidth, height: gridHeight };
}

/** 四个朝向各自的占格表，面板不必自己实现互换规则。 */
function gridSizeByDirection(spec: any): Record<string, { width: number, height: number }> {
    const table: Record<string, any> = {};
    for (const direction of [1, 2, 3, 4]) table[String(direction)] = footprintForGrid(spec, direction);
    return table;
}

/** 几何索引：基 id → 几何 DTO。 */
const furnitureGeometryById: Map<string, any> = new Map();
for (const row of (Array.isArray(furnitureRows) ? furnitureRows : [])) {
    const id = baseFurnitureId((row as any) && (row as any).id);
    if (!id) continue;
    furnitureGeometryById.set(id, normalizeFurnitureSpec(row));
}

/**
 * 取某件家具的几何；配置里没有就返回兜底（`source: 'fallback'`）。
 *
 * @param id 家具 id（8 位）或皮肤 id（12 位），都按前 8 位查。
 */
function furnitureGeometry(id: unknown): any {
    const key = baseFurnitureId(id);
    const spec = key ? furnitureGeometryById.get(key) : null;
    const geometry = spec || fallbackFurnitureSpec();
    return {
        ...geometry,
        gridSizeByDirection: gridSizeByDirection(geometry),
    };
}

/** 某件家具在某个朝向下的占格；朝向非法时按默认朝向算。 */
function furnitureFootprint(id: unknown, direction?: unknown): { width: number, height: number } {
    const spec = furnitureGeometry(id);
    const requested = Number(direction);
    const resolved = [1, 2, 3, 4].includes(requested) ? requested : Number(spec.defaultDirection);
    return spec.gridSizeByDirection[String(resolved)] || { width: spec.gridWidth, height: spec.gridHeight };
}

/** 配置条数（测试与日志用）。 */
function furnitureGeometryCount(): number {
    return furnitureGeometryById.size;
}

/**
 * 给一条家具 DTO（catalog 条目或背包聚合行）挂上几何。
 *
 * 挂在 `geometry` 子对象里而不是平铺：本仓 catalog 条目已经有中文 `defaultDirection`（'右下'），
 * 平铺数字码会把它覆盖掉；子对象内部的字段名与上游 DTO 保持一致。
 */
function attachFurnitureGeometry(item: any): any {
    if (!item || typeof item !== 'object') return item;
    return { ...item, geometry: furnitureGeometry(item.id || item.furnitureId) };
}

module.exports = {
    DIRECTION_NAME_TO_CODE,
    DIRECTION_CODE_TO_NAME,
    SWAP_FOOTPRINT_DIRECTIONS,
    baseFurnitureId,
    allowedDirections,
    normalizeFurnitureSpec,
    fallbackFurnitureSpec,
    footprintForGrid,
    gridSizeByDirection,
    furnitureGeometry,
    furnitureFootprint,
    furnitureGeometryCount,
    attachFurnitureGeometry,
};

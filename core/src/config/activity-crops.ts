/**
 * 活动作物 / 活动道具补录表。
 *
 * ⚠️ 现状（2026-11-30 起）：红薯 1020307 / 黄金·红薯 1120307 已**并入官方 `Plant.json`**
 * （与上游 bc7f235c 对齐，`EventPlants.json` 中的重复条目已删除），官方 `ItemInfo.json`
 * 也包含 20307 / 40307 / 1040307。所以名称、生长阶段、经验、土地等级现在全部来自官方主表，
 * 本表**不再承担**这些字段的兜底。
 *
 * 保留本表的三件事，缺一不可：
 *   1. `isActivitySeed()` —— 背包排序时把活动种子排在普通种子之前（有期限，不种就作废）。
 *      它读的是本表静态数据，与 Plant.json 无关，所以作物进主表后这个行为仍然生效。
 *   2. 贴图兜底 —— 新增 png 后未重启 core（图片索引没刷新）时，仍能拿到图片 URL。
 *   3. 下一期活动作物在官方配置更新前的临时补录（拿不到官方配置时才加）。
 *
 * 新增活动作物时：优先等官方 `Plant.json` / `EventPlants.json`，实在拿不到才加到这里。
 *
 * 原始背景：活动临时作物早期不在官方 `Plant.json` / `ItemInfo.json` 里，
 * 名称会退化成「植物1020307」，`seedImage` 为空，背包卡片只剩「物」占位字。
 *
 * 贴图放在 gameConfig/seed_images_named/seed_images/ 下，命名沿用官方的
 * `{ID}.png` 规则，同一张图可以落多个文件名（作物 / 种子 / 果实各一份）。
 */

export interface ActivityCropOverride {
    /** 作物 ID（服务端 LandInfo.plant.id） */
    plantId: number;
    /** 种子道具 ID */
    seedId: number;
    /** 果实道具 ID（收获物） */
    fruitId: number;
    /** 展示名 */
    name: string;
    /** 贴图地址（后端静态资源路径） */
    image: string;
    /** 变异（黄金）版作物 ID，仅用于展示层名称映射 */
    goldenPlantId?: number;
    /** 变异（黄金）版果实道具 ID */
    goldenItemId?: number;
    /** 变异（黄金）版展示名 */
    goldenName?: string;
    /** 占地格数，缺省 1；自动种植用它算地块布局 */
    size?: number;
    /** 种植所需土地等级，缺省 0；服务端仍会再校验一次 */
    landLevelNeed?: number;
}

/**
 * 活动道具补录。type 语义与 ItemInfo.type 一致：
 * 5 种子、6 果实、17 超变果实，其余按普通道具处理。
 */
export interface ActivityItemOverride {
    id: number;
    type: number;
    name: string;
    image: string;
}

const IMAGE_BASE = '/game-config/seed_images_named/seed_images';

const ACTIVITY_CROP_LIST: ActivityCropOverride[] = [
    {
        plantId: 1020307,
        seedId: 20307,
        fruitId: 40307,
        name: '红薯',
        image: `${IMAGE_BASE}/1020307.png`,
        goldenPlantId: 1120307,
        goldenItemId: 1040307,
        goldenName: '黄金·红薯',
        size: 1,
        landLevelNeed: 0,
    },
    // 琼酿换万金：官方 Plant.json / ItemInfo.json 已含黑布林（1020017 / 20017 / 40017），
    // 这里只保留「活动种子优先种植」与贴图兜底（新增 png 未重启时仍能出图），
    // 名称 / 生长阶段 / 等级仍以官方主表为准。
    {
        plantId: 1020017,
        seedId: 20017,
        fruitId: 40017,
        name: '黑布林',
        image: `${IMAGE_BASE}/1020017.png`,
        size: 1,
        landLevelNeed: 1,
    },
];

const ACTIVITY_ITEM_LIST: ActivityItemOverride[] = [
    // 活动货币：ItemInfo 里 asset_name / icon_res 都是空，只能靠 seed_images 的文件名命中；
    // 这里再登记一份，图片索引没扫到（新增图后未重启）时也能拿到 URL。
    { id: 1032, type: 0, name: '蜜薯', image: `${IMAGE_BASE}/1032.png` },
    { id: 1033, type: 0, name: '福气币', image: `${IMAGE_BASE}/1033.png` },
    { id: 20307, type: 5, name: '红薯种子', image: `${IMAGE_BASE}/20307.png` },
    { id: 40307, type: 6, name: '红薯', image: `${IMAGE_BASE}/40307.png` },
    { id: 1040307, type: 17, name: '黄金·红薯', image: `${IMAGE_BASE}/1040307.png` },
    // 黑布林：官方 ItemInfo 已有名称，这里补的是图片索引未刷新时的 URL 兜底。
    { id: 20017, type: 5, name: '黑布林种子', image: `${IMAGE_BASE}/20017.png` },
    { id: 40017, type: 6, name: '黑布林', image: `${IMAGE_BASE}/40017.png` },
];

const byPlantId = new Map<number, ActivityCropOverride>();
const bySeedId = new Map<number, ActivityCropOverride>();
const byFruitId = new Map<number, ActivityCropOverride>();
for (const crop of ACTIVITY_CROP_LIST) {
    byPlantId.set(crop.plantId, crop);
    bySeedId.set(crop.seedId, crop);
    if (crop.fruitId) byFruitId.set(crop.fruitId, crop);
    // 黄金版作物 ID 也登记一份，服务端直接下发 1120307 时名字才不会退化。
    const goldenPlantId = Number(crop.goldenPlantId) || 0;
    if (goldenPlantId > 0) {
        byPlantId.set(goldenPlantId, {
            ...crop,
            plantId: goldenPlantId,
            name: crop.goldenName || crop.name,
            image: crop.goldenItemId ? `${IMAGE_BASE}/${crop.goldenItemId}.png` : crop.image,
        });
    }
}

const byItemId = new Map<number, ActivityItemOverride>(
    ACTIVITY_ITEM_LIST.map(item => [item.id, item])
);

export function getActivityCropByPlantId(plantId: number | string): ActivityCropOverride | undefined {
    const id = Number(plantId) || 0;
    return id > 0 ? byPlantId.get(id) : undefined;
}

export function getActivityCropBySeedId(seedId: number | string): ActivityCropOverride | undefined {
    const id = Number(seedId) || 0;
    return id > 0 ? bySeedId.get(id) : undefined;
}

export function getActivityCropByFruitId(fruitId: number | string): ActivityCropOverride | undefined {
    const id = Number(fruitId) || 0;
    return id > 0 ? byFruitId.get(id) : undefined;
}

export function getActivityCropName(plantId: number | string): string {
    return getActivityCropByPlantId(plantId)?.name || '';
}

export function getActivityCropImage(plantId: number | string): string {
    return getActivityCropByPlantId(plantId)?.image || '';
}

export function getActivityItemById(itemId: number | string): ActivityItemOverride | undefined {
    const id = Number(itemId) || 0;
    return id > 0 ? byItemId.get(id) : undefined;
}

export function getActivityItemName(itemId: number | string): string {
    return getActivityItemById(itemId)?.name || '';
}

export function getActivityItemImage(itemId: number | string): string {
    return getActivityItemById(itemId)?.image || '';
}

export function getActivityItems(): ActivityItemOverride[] {
    return ACTIVITY_ITEM_LIST.map(item => ({ ...item }));
}

/** 活动作物列表（不含黄金版的派生条目），用于构建合成 Plant。 */
export function getActivityCrops(): ActivityCropOverride[] {
    return ACTIVITY_CROP_LIST.map(crop => ({ ...crop }));
}

/**
 * 是否是活动作物的种子。
 * 自动种植用它把活动种子排在普通种子前面（活动有期限，不种就浪费），
 * 但不会因此进入 getAllSeeds()。
 */
export function isActivitySeed(seedId: number | string): boolean {
    const id = Number(seedId) || 0;
    return id > 0 && bySeedId.has(id);
}

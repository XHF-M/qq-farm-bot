export {};

/**
 * 餐厅任务定向偷师目标（依据上游 muyuewang/qq-farm-bot-404 a6fccf10 的 study-targets.ts）。
 *
 * 餐厅任务会下发类似「在好友 29309 的餐厅偷师『糖醋里脊』」的定向目标。
 * 这类好友是机器人餐厅（host_type=1），且任务要求学的是某一道指定菜：
 *   1. 优先读取 Task.params 中的菜谱 ID；
 *   2. 旧回包缺少结构化参数时再从描述里按官方菜名表识别；
 *   3. 好友 GID 优先从描述里取，取不到再从 params 里挑一个不是菜谱 ID 的数字。
 */

const catalog = require('../../activity-data/restaurant-2026122801.json');

const positive = (n: number) => Number.isSafeInteger(n) && n > 0;
const validId = (value: unknown) => {
    if (typeof value === 'number' && !Number.isSafeInteger(value)) return '';
    const text = String(value ?? '');
    return /^[1-9]\d{0,18}$/.test(text) && BigInt(text) <= 9223372036854775807n ? text : '';
};

const DISH_IDS = new Set<number>(
    (Array.isArray(catalog?.dishes) ? catalog.dishes : [])
        .map((dish: any) => Number(dish?.dishId))
        .filter(positive),
);

const STUDY_DISH_NAMES: Array<[string, number]> = (Array.isArray(catalog?.dishes) ? catalog.dishes : [])
    .map((dish: any) => [String(dish?.name || ''), Number(dish?.dishId) || 0] as [string, number])
    .filter(([name, id]) => !!name && positive(id))
    .sort((a, b) => b[0].length - a[0].length);

export interface StudyTaskTarget {
    gid: string;
    recipeId: number;
}

/** 从餐厅任务列表里找出还没完成/未领取的「去指定好友餐厅偷师指定菜」目标。 */
export function activeStudyTaskTargets(tasks: any[]): StudyTaskTarget[] {
    const targets: StudyTaskTarget[] = [];
    const seen = new Set<string>();
    for (const task of Array.isArray(tasks) ? tasks : []) {
        if (!task || task.isClaimed || task.isUnlocked === false) continue;
        const target = Number(task.totalProgress ?? task.total_progress ?? task.target ?? 0);
        const progress = Number(task.progress ?? 0);
        if (target > 0 && progress >= target) continue;
        const desc = String(task.desc || '');
        if (!desc.includes('偷师')) continue;
        const params = Array.isArray(task.params) ? task.params.map((value: any) => String(value)) : [];
        const tokens = params.flatMap((value: string) => value.match(/\d+/g) || []);
        const recipeId = Number(tokens.find(value => DISH_IDS.has(Number(value))) || 0)
            || Number(STUDY_DISH_NAMES.find(([name]) => desc.includes(name))?.[1] || 0);
        if (!positive(recipeId)) continue;
        const fromDesc = desc.match(/好友\s*(?:GID|ID)?\s*[:：#]?\s*(\d{1,19})/i)?.[1] || '';
        const fromParams = tokens.find(value =>
            validId(value)
            && Number(value) !== recipeId
            && !DISH_IDS.has(Number(value))) || '';
        const gid = validId(fromDesc || fromParams);
        if (!gid) continue;
        const key = `${gid}:${recipeId}`;
        if (seen.has(key)) continue;
        seen.add(key);
        targets.push({ gid, recipeId });
    }
    return targets;
}

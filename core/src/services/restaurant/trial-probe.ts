export {};
/**
 * 自动研发里「试配」的探测逻辑（F-20）。
 *
 * 背景：服务端 `TrialRecipe` 在食材种类数不对时回 1054209（文案「试配食材种类数错误」），
 * 而我们从 `RevealRecipe` / `trial_progress.ingredient_ids` 拿到的是一组候选食材 id，
 * 未必正好是服务端要的「几种」。以前的做法是把这组 id 整组提交一次，失败就放弃该菜，
 * 于是这类菜永远研发不出来。这里把探测规则收敛成纯函数，方便用例覆盖：
 *
 *   1. `learnRequiredCount(submitted)`：被 1054209 拒过一次，就说明刚才提交的种类数不对，
 *      把它减一当作下一次的目标种类数（一次只退一格，避免把「种类数」猜成 1 白烧次数）。
 *   2. `maxTrialsFor(poolSize, requiredCount) = max(4, ceil(poolSize / requiredCount) + 2)`：
 *      一轮试配的次数预算。按组合规模反推「够覆盖一轮」的次数，最少给 4 次。
 *   3. `TRIAL_ROUND_LIMIT = 8`：单轮最多 8 次试配（原来写死 3，探不完一轮组合就断了）。
 *   4. `ingredientCombinations(pool, size, limit)`：只从**该菜谱自己的**食材池里按字典序
 *      取组合，顺序稳定，跳过已试过的组合由调用方负责；池子凑不出 size 时返回空数组，
 *      调用方据此直接放弃该菜（不要退化成「随便凑」）。
 */

/** 单轮试配上限：原来写死 3，一轮组合都探不完；8 是「够覆盖典型 3~4 种食材池」的经验值。 */
const TRIAL_ROUND_LIMIT: number = 8;

/** 一轮试配的次数预算：按组合规模反推，最少 4 次。 */
function maxTrialsFor(poolSize: number, requiredCount: number): number {
    const pool = Math.max(1, Math.trunc(Number(poolSize) || 0));
    const required = Math.max(1, Math.trunc(Number(requiredCount) || 0));
    return Math.max(4, Math.ceil(pool / required) + 2);
}

/** 被 1054209 拒过一次：把上次提交的种类数退一格当作下一次的目标。 */
function learnRequiredCount(submittedCount: number): number {
    return Math.max(1, Math.trunc(Number(submittedCount) || 0) - 1);
}

function combinationKey(ids: string[]): string {
    return [...ids].sort().join(',');
}

/**
 * 按字典序枚举 `size` 个食材的组合。
 * @param pool   该菜谱自己的食材池（顺序即候选顺序，用于稳定排序）
 * @param size   目标种类数
 * @param limit  最多生成多少个组合（Infinity = 不限）
 */
function ingredientCombinations(pool: string[], size: number, limit: number = Number.POSITIVE_INFINITY): string[][] {
    const items = Array.from(new Set((pool || []).map(id => String(id)).filter(id => id && id !== '0')));
    const k = Math.trunc(Number(size) || 0);
    if (k <= 0 || items.length < k) return [];
    const cap = Number.isFinite(limit) ? Math.max(0, Math.trunc(limit)) : Number.POSITIVE_INFINITY;
    if (cap === 0) return [];
    const out: string[][] = [];
    const pick: number[] = [];
    function walk(start: number): void {
        if (out.length >= cap) return;
        if (pick.length === k) {
            out.push(pick.map(index => items[index]));
            return;
        }
        // 剩余位置够不够选：不够就提前剪枝，别把大池子枚举全。
        for (let index = start; index <= items.length - (k - pick.length); index += 1) {
            pick.push(index);
            walk(index + 1);
            pick.pop();
            if (out.length >= cap) return;
        }
    }
    walk(0);
    return out;
}

module.exports = {
    TRIAL_ROUND_LIMIT,
    maxTrialsFor,
    learnRequiredCount,
    ingredientCombinations,
    combinationKey,
};

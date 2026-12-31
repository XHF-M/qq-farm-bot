/**
 * 菜品策略（二期，2026-12-31）：参考上游 muyuewang auto-dishes.ts 的选菜口径，适配本 fork 的 catalog。
 *
 * 只做「选哪道菜、换哪个槽」的纯计算，不发 RPC 也不碰状态：
 *   - 目标槽：每类（主餐/配餐）只能换售价最低的槽（同价取经验最低，再按槽位编号），
 *     这是 ReplaceDish 的服务端口径（上游实测）；空槽按售价 0 参与排序，所以有已解锁空槽时优先填空槽。
 *   - 候选：已掌握（learned）且没在任何已解锁槽位上的菜，等级不超过餐厅等级。
 *   - 策略：level（解锁等级）/ exp（每份经验）/ profit（每份利润）/ preferred（指定菜品，
 *     不可用时走备选策略 none/level/exp/profit）；候选得分不高于当前槽位菜就不换（指定菜品除外）。
 *   - 库存护栏：目标槽旧菜还剩库存（remaining > 0）不换，交回 waiting 由调用方等售完并暂停该槽补货；
 *     空槽 / 已售罄槽才换。
 */
import catalog from '../../activity-data/restaurant-2026122801.json';

export const DISH_STRATEGIES = ['level', 'exp', 'profit', 'preferred'];
export const DISH_FALLBACK_STRATEGIES = ['level', 'exp', 'profit', 'none'];

export const DISH_SLOT_KIND_MAIN = 1;
export const DISH_SLOT_KIND_SIDE = 2;

export interface DishMeta {
    dishId: string;
    name: string;
    kind: number;
    level: number;
    price: number;
    cost: number;
    profit: number;
    exp: number;
}

export interface LearnedDishInput {
    dishId: string;
    dishTypeCode?: number;
    unlockLevel?: number;
}

export interface DishSwapDecision {
    slotId: string;
    kind: number;
    kindName: string;
    currentDishId: string;
    currentName: string;
    replacementDishId: string;
    replacementName: string;
    reason: string;
}

export interface DishWaitForSellout {
    slotId: string;
    kind: number;
    dishId: string;
    name: string;
    remaining: number;
}

export interface DishSwapPlan {
    decisions: DishSwapDecision[];
    waiting: DishWaitForSellout[];
}

const LEVEL_PATTERN = /餐厅等级[:：]\s*(\d+)/;

function toMeta(row: any): DishMeta {
    const price = Number(row?.sellPrice?.count || 0);
    const cost = Number(row?.buyPrice?.count || 0);
    const match = LEVEL_PATTERN.exec(String(row?.cond || ''));
    return {
        dishId: String(row?.dishId || ''),
        name: String(row?.name || ''),
        kind: row?.dishType === '主餐' ? DISH_SLOT_KIND_MAIN : DISH_SLOT_KIND_SIDE,
        level: Math.max(1, Number(match?.[1] || 1)),
        price,
        cost,
        profit: price - cost,
        exp: Number(row?.exp || 0),
    };
}

const metaById: Map<string, DishMeta> = new Map(
    ((catalog as any).dishes || []).map((row: any) => [String(row?.dishId || ''), toMeta(row)]),
);

export function dishMeta(dishId: unknown): DishMeta | null {
    const id = String(dishId ?? '');
    if (!id || id === '0') return null;
    return metaById.get(id) || null;
}

export function dishStrategyScore(meta: DishMeta | null, strategy: string): number {
    if (!meta) return -Infinity;
    if (strategy === 'exp') return meta.exp;
    if (strategy === 'profit') return meta.profit;
    return meta.level;
}

/**
 * 某类里「可以被 ReplaceDish 换掉的槽」：售价最低（同价取经验最低，再按槽位编号）。
 * 空槽（dishId 0）售价按 0 参与排序，所以有已解锁空槽时先填空槽。
 * 这类槽里出现 catalog 查不到的菜（未知菜品）时返回 null：不能跳过未知菜去推断次低槽。
 */
export function lowestPriceSlot(slots: any[], kind: number): any | null {
    const sameKind = (slots || []).filter((slot: any) => slot
        && slot.unlocked !== false
        && Number(slot.slotType) === kind);
    for (const slot of sameKind) {
        const id = String(slot.dishId ?? '0');
        if (!id || id === '0') continue; // 空槽合法，按售价 0 参与排序
        const meta = dishMeta(id);
        if (!meta || meta.kind !== kind || !(meta.price > 0)) return null;
    }
    return [...sameKind].sort((a: any, b: any) => {
        const metaA = dishMeta(a.dishId);
        const metaB = dishMeta(b.dishId);
        return (metaA?.price ?? 0) - (metaB?.price ?? 0)
            || (metaA?.exp ?? 0) - (metaB?.exp ?? 0)
            || (Number(a.slotId) || 0) - (Number(b.slotId) || 0);
    })[0] || null;
}

export function planDishSwaps(input: {
    slots: any[];
    learned: LearnedDishInput[];
    level?: number;
    strategy?: string;
    fallbackStrategy?: string;
    mainDish?: number | string;
    sideDish?: number | string;
}): DishSwapPlan {
    const slots = Array.isArray(input.slots) ? input.slots : [];
    const level = Number(input.level) || 0;
    const strategy = DISH_STRATEGIES.includes(String(input.strategy || '')) ? String(input.strategy) : 'level';
    const fallbackStrategy = DISH_FALLBACK_STRATEGIES.includes(String(input.fallbackStrategy || ''))
        ? String(input.fallbackStrategy) : 'none';
    const occupied = new Set(slots
        .filter((slot: any) => slot?.dishId && String(slot.dishId) !== '0')
        .map((slot: any) => String(slot.dishId)));

    const decisions: DishSwapDecision[] = [];
    const waiting: DishWaitForSellout[] = [];

    for (const kind of [DISH_SLOT_KIND_MAIN, DISH_SLOT_KIND_SIDE]) {
        const kindName = kind === DISH_SLOT_KIND_MAIN ? '主餐' : '配餐';
        const target = lowestPriceSlot(slots, kind);
        if (!target) continue;
        const currentId = String(target.dishId || '0');
        const currentMeta = dishMeta(currentId);
        const currentName = currentMeta?.name || String(target.name || '') || '空槽';

        const candidates = (input.learned || [])
            .filter((dish: any) => dish?.dishId && !occupied.has(String(dish.dishId)))
            .map((dish: any) => dishMeta(dish.dishId))
            .filter((meta: DishMeta | null): meta is DishMeta => !!meta
                && meta.kind === kind
                && (level <= 0 || meta.level <= level)
                && meta.price > 0);
        if (!candidates.length) continue;

        let picked: DishMeta | null = null;
        let reason = '';
        let metric = strategy;
        if (strategy === 'preferred') {
            const preferredId = String((kind === DISH_SLOT_KIND_MAIN ? input.mainDish : input.sideDish) ?? '0');
            if (!preferredId || preferredId === '0') continue; // 指定「不调整」= 这类菜不换
            picked = candidates.find((meta: DishMeta) => meta.dishId === preferredId) || null;
            if (picked) {
                reason = '指定菜品';
            } else {
                metric = fallbackStrategy;
                if (metric === 'none') continue; // 指定菜不可用且备选「保留当前槽位」
            }
        }
        if (!picked) {
            const useMetric = metric === 'exp' || metric === 'profit' ? metric : 'level';
            const sorted = [...candidates].sort((a, b) => dishStrategyScore(b, useMetric) - dishStrategyScore(a, useMetric)
                || Number(a.dishId) - Number(b.dishId));
            picked = sorted[0] || null;
            reason = useMetric === 'exp' ? '经验优先' : useMetric === 'profit' ? '利润优先' : '等级优先';
        }
        if (!picked) continue;

        // 空槽直接上；有菜时必须严格强于当前槽位菜才换（指定菜品由用户显式指定，不比较）。
        if (currentMeta && reason !== '指定菜品') {
            const useMetric = metric === 'exp' || metric === 'profit' ? metric : 'level';
            if (!(dishStrategyScore(picked, useMetric) > dishStrategyScore(currentMeta, useMetric))) continue;
        }

        // 库存护栏：旧菜还有库存不换，等售完（写进 waiting，调用方据此暂停该槽补货）。
        const remaining = Number(target.remaining) || 0;
        if (currentId !== '0' && remaining > 0) {
            waiting.push({ slotId: String(target.slotId), kind, dishId: currentId, name: currentName, remaining });
            continue;
        }

        decisions.push({
            slotId: String(target.slotId),
            kind,
            kindName,
            currentDishId: currentId,
            currentName,
            replacementDishId: picked.dishId,
            replacementName: picked.name,
            reason,
        });
    }

    return { decisions, waiting };
}

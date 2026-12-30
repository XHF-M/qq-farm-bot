export {};
/**
 * 牧场喂养的回执复核（F-19）。
 *
 * 背景（`tools/capture-20261230/README.md` 里牧场那一段 + 线上日志）：
 * `FeedAnimalReply` 只给三样东西 —— `ranches`（只含本次涉及的栏舍）、
 * `deduct_secs`（本次真正扣掉多少秒罐头）、`bucket_remain_secs`（扣完的桶余量）、
 * `op_results`（每条 kind=1，facility_inst_id=栏舍实例、target_id=动物实例）。
 * 原来 `actions.ts` 直接内联了「消耗在 0..上限之间 + 余量 = 喂养前总量 - 消耗」三条断言，
 * 有四个坑：
 *   1. `used === 0` 被当成失败。动物这轮先被别的腿喂过时，真机会回 0 秒消耗 + 空
 *      op_results，这是「什么都没做」，不是「结果不明」。
 *   2. 余量只认回包自报的数字。回包与背包不一致时没法用「同场景即时回读」兜底，
 *      只要回包少报一个字段就整轮判 unknown，用户看到「罐头消耗或余量不匹配」却没真出错。
 *   3. 背包里根本没有这个桶（7003/7004 都是虚拟物品，缺条目 ≠ 余额为 0）时，
 *      `balance()` 返回 '0'，于是「之前 0 秒、扣 0 秒」也能算匹配。
 *   4. `op_results` 从来没对过 targets：扣了罐头却把结果挂在别的动物身上时，
 *      后续「喂完自动生产」会照着错的动物去生产。
 *
 * 这里把复核收敛成一个纯函数，`actions.ts` 只负责取数（包括不一致时的一次即时回读）。
 */

const { quantity } = require('./model');

type Bag = { physical_items?: any[]; virtual_items?: any[] };

/** 计划里跟喂养复核相关的那部分（`planAction('feed')` 的产物）。 */
type FeedPlan = { bucketId: number; costItems: any[]; payload: { targets?: any[] }; count: number };

type FeedReceiptOk = { ok: true; used: bigint; remaining: bigint; nothingFed: boolean; source: 'reply' | 'bag' };
type FeedReceiptFail = { ok: false; reason: string; needsLiveBag?: boolean };

/** 桶条目必须真的在背包里：缺条目不能当「余额 0」用（否则空背包能骗过所有算术校验）。 */
function bucketEntries(bag: Bag | null | undefined, id: number): any[] | null {
    if (!bag) return null;
    const rows = [...(bag.physical_items || []), ...(bag.virtual_items || [])];
    return rows.filter(item => Number(item.id) === id);
}

function bucketTotal(bag: Bag | null | undefined, id: number): bigint | null {
    const entries = bucketEntries(bag, id);
    if (!entries) return null;
    return entries.reduce((sum: bigint, item: any) => sum + BigInt(quantity(item.count)), 0n);
}

/**
 * 复核一次喂养回执。
 *
 * @param plan    `planAction('feed')` 的计划：`bucketId`(7003/7004)、`costItems[0].count`(本轮最多可耗秒数)、
 *                `payload.targets`（本次要喂的动物）
 * @param reply   `FeedAnimalReply` 解码结果
 * @param before  喂养前的原始状态（用了 `before.bag`）
 * @param after   不一致时的同场景即时回读（`{ bag }`）；没有就传 null
 */
function verifyFeedReceipt(plan: FeedPlan, reply: any, before: any, after: any): FeedReceiptOk | FeedReceiptFail {
    const bucketId = Number(plan?.bucketId);
    const cap = BigInt(quantity(plan?.costItems?.[0]?.count ?? 0));
    if (!bucketId) return { ok: false, reason: '喂养计划里没有罐头桶，无法核对消耗' };
    if (cap <= 0n) return { ok: false, reason: '本次可用罐头时长未知，无法核对消耗' };

    const beforeTotal = bucketTotal(before?.bag, bucketId);
    if (beforeTotal === null) return { ok: false, reason: '喂养前的背包未能读到' };
    if (!bucketEntries(before?.bag, bucketId)?.length) return { ok: false, reason: `喂养前背包里没有罐头桶 ${bucketId}，无法核对余量` };

    const used = BigInt(quantity(reply?.deduct_secs));
    if (used < 0n) return { ok: false, reason: '回执上报的罐头消耗为负' };
    if (used > cap) return { ok: false, reason: `回执上报的罐头消耗 ${used} 秒超过本轮可用的 ${cap} 秒` };
    const expected = beforeTotal - used;
    if (expected < 0n) return { ok: false, reason: `回执上报的罐头消耗 ${used} 秒超过喂养前的 ${beforeTotal} 秒` };

    const targets = new Set<string>((plan?.payload?.targets || [])
        .map((target: any) => `${quantity(target.ranch_inst_id)}:${quantity(target.animal_inst_id)}`));
    const results: any[] = Array.isArray(reply?.op_results) ? reply.op_results : [];

    if (used === 0n) {
        // 「什么都没喂」的唯一合法形状：没扣秒、没有结果、余量保持原值。
        if (results.length) return { ok: false, reason: '回执没有扣罐头却带了操作结果' };
        const declared = BigInt(quantity(reply?.bucket_remain_secs));
        if (declared === beforeTotal) return { ok: true, used: 0n, remaining: beforeTotal, nothingFed: true, source: 'reply' };
        const live = bucketTotal(after?.bag, bucketId);
        if (live !== null && live === beforeTotal) return { ok: true, used: 0n, remaining: beforeTotal, nothingFed: true, source: 'bag' };
        return { ok: false, reason: `回执没有扣罐头，但余量既不是回包的 ${declared} 也不是实读的 ${live === null ? '未能读到' : live}，应为 ${beforeTotal}` };
    }

    if (!results.length) return { ok: false, reason: '回执扣了罐头却没有喂养结果' };
    for (const row of results) {
        const key = `${quantity(row?.facility_inst_id)}:${quantity(row?.target_id)}`;
        if (Number(row?.kind) !== 1) return { ok: false, reason: '回执里的喂养结果类型不是动物操作' };
        if (!targets.size) return { ok: false, reason: '喂养计划没有目标动物，回执却带了喂养结果' };
        if (!targets.has(key)) return { ok: false, reason: `回执里的喂养结果 ${key} 不在本次目标里` };
    }

    const declared = BigInt(quantity(reply?.bucket_remain_secs));
    if (declared === expected) return { ok: true, used, remaining: expected, nothingFed: false, source: 'reply' };

    // 回包余量和背包算术不一致：用同场景即时回读兜一次，实读为准（回包可能少报/漏报字段）。
    const live = bucketTotal(after?.bag, bucketId);
    if (live === null) return { ok: false, reason: `回执余量 ${declared} 与喂养前 ${beforeTotal} 秒 - 消耗 ${used} 秒不符，且未能回读背包`, needsLiveBag: true };
    if (live === expected) return { ok: true, used, remaining: expected, nothingFed: false, source: 'bag' };
    return {
        ok: false,
        reason: `罐头消耗与余量不匹配：回执 ${used} 秒 / 余量 ${declared}，实读余量 ${live}，应为 ${expected}`,
        needsLiveBag: true,
    };
}

module.exports = { verifyFeedReceipt };

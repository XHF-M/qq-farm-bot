export {};

/**
 * 餐厅服务的公共依赖。
 *
 * 原来餐厅挂在活动中心下，这些工具函数直接从 activity-center.ts 借；现在餐厅是
 * 独立玩法，不能反向依赖活动中心，所以在这里留一份最小实现（与活动中心同语义）。
 */

const LongModule = require('long');
const { getItemById, getItemImageById } = require('../../config/gameConfig');

type Int64Like = any;

function businessError(code: string, message: string): Error {
    const error: any = new Error(message);
    error.name = 'RestaurantBusinessError';
    error.code = code;
    return error;
}

function int64String(value: Int64Like): string {
    if (value == null) return '0';
    if (LongModule.isLong(value)) return value.toString();
    if (typeof value === 'string') return /^-?\d+$/.test(value) ? value : '0';
    return Number.isSafeInteger(value) ? String(value) : '0';
}

function int64Number(value: Int64Like): number {
    const parsed = Number(int64String(value));
    return Number.isSafeInteger(parsed) ? parsed : 0;
}

function bytesToText(value: any): string {
    if (!value) return '';
    if (typeof value === 'string') return value;
    return Buffer.from(value).toString('utf8');
}

function itemDto(item: any) {
    const rawId = item?.item_id ?? item?.itemId ?? item?.id;
    const id = int64String(rawId);
    const numericId = int64Number(rawId);
    const metadata = numericId > 0 ? getItemById(numericId) : undefined;
    return {
        id,
        count: int64String(item?.count),
        name: metadata?.name || bytesToText(item?.name),
        image: numericId > 0 ? getItemImageById(numericId) : '',
        rarity: Number(metadata?.rarity) || 0,
    };
}

/** 写操作串行器：餐厅的补货/上架/结算互相影响，不能并发落库。 */
function createSerializer() {
    let tail: Promise<void> = Promise.resolve();
    return function serialize<T>(operation: () => Promise<T>): Promise<T> {
        const result = tail.then(operation, operation);
        tail = result.then(() => undefined, () => undefined);
        return result;
    };
}

module.exports = { businessError, int64String, int64Number, bytesToText, itemDto, createSerializer };

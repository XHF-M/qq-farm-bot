export {};
/**
 * 稀有商店每日自动购买（不含刷新）。
 *
 * 与上游的差异：本项目**不做「看广告刷新换架」**（协议端拿不到广告平台回执，
 * 上游 3560e669 已判定为确定性失败）。所以这里的自动化只有一件事：
 * 每天把当前 4 格货架里「可买 + 币种允许 + 买得起 + 当天没买过」的稀有种子买下来。
 *
 * 保守默认：总开关默认关闭、只允许金币（钻石必须显式开启）、购买提醒默认关闭。
 * 状态按账号落盘到 data/rare-shop-state.json，按系统时区自然日判定「一天一次」。
 * 官方自然轮换（next_refresh_time）后货架变化，下一轮 tick 会作为新候选再次尝试。
 */

const { getDataFile } = require('../config/runtime-paths');
const { readJsonFileStrict, writeJsonFileAtomic } = require('./json-db');
const { getSystemDateKey, log, logWarn } = require('../utils/utils');

const RARE_SHOP_STATE_FILE = getDataFile('rare-shop-state.json');
const GOLD_ITEM_ID = 1001;
const DIAMOND_ITEM_ID = 1004;
const RARE_SHOP_CHECK_INTERVAL_MS = 30 * 60 * 1000;

const RARE_SHOP_AUTOMATION_KEYS = [
    'rare_shop_auto_buy',
    'rare_shop_allow_gold',
    'rare_shop_allow_diamond',
    'rare_shop_purchase_notify',
] as const;

interface RareShopState {
    date: string;
    bought: string[];
}

interface RareShopDecision {
    skipped?: 'disabled';
    buyCandidates: any[];
    dateKey: string;
}

interface StateOptions {
    filePath?: string;
    accountId?: string;
}

interface RareShopPush {
    title: string;
    content: string;
}

function emptyState(): RareShopState {
    return { date: '', bought: [] };
}

/** 一格货架的唯一标识：位序 + 物品 id + 单价。货架换过（价/物变化）即视为新候选。 */
function slotKey(slot: any): string {
    return `${Math.max(0, Number(slot?.index) || 0)}:${Math.max(0, Number(slot?.reward?.id) || 0)}:${Math.max(0, Number(slot?.price?.count) || 0)}`;
}

function isRareShopAutomationEnabled(automation: any = {}): boolean {
    return automation.rare_shop_auto_buy === true;
}

function rareShopConfigChanged(prevAuto: any = {}, nextAuto: any = {}): boolean {
    return RARE_SHOP_AUTOMATION_KEYS.some(key => !!prevAuto[key] !== !!nextAuto[key]);
}

function isCurrencyAllowed(currencyId: number, automation: any = {}): boolean {
    if (currencyId === GOLD_ITEM_ID) return automation.rare_shop_allow_gold !== false;
    if (currencyId === DIAMOND_ITEM_ID) return automation.rare_shop_allow_diamond === true;
    return false;
}

function normalizeState(raw: any, dateKey: string): RareShopState {
    const base = emptyState();
    if (!raw || typeof raw !== 'object') return { ...base, date: dateKey };
    const sameDay = raw.date === dateKey;
    const bought: string[] = Array.isArray(raw.bought)
        ? (raw.bought as unknown[]).filter((item): item is string => typeof item === 'string')
        : [];
    return {
        date: dateKey,
        bought: sameDay ? [...new Set(bought)] : [],
    };
}

/** 纯决策函数：便于单测覆盖「一天一次」「币种开关」「已买过不再重复买」。 */
function decideRareShopTick(shop: any, automation: any = {}, state: RareShopState = emptyState(), dateKey: string = getSystemDateKey()): RareShopDecision {
    if (!isRareShopAutomationEnabled(automation)) return { skipped: 'disabled', buyCandidates: [], dateKey };
    const normalized = normalizeState(state, dateKey);
    const bought = new Set(normalized.bought);
    const buyCandidates = (Array.isArray(shop?.goods) ? shop.goods : []).filter((slot: any) => {
        if (!slot?.available || slot.affordable !== true) return false;
        if (!isCurrencyAllowed(Number(slot?.price?.id) || 0, automation)) return false;
        return !bought.has(slotKey(slot));
    });
    return { buyCandidates, dateKey };
}

function readState(options: StateOptions = {}): Record<string, any> {
    const file = options.filePath || RARE_SHOP_STATE_FILE;
    try {
        const raw = readJsonFileStrict(file, () => ({}));
        return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    } catch {
        return {};
    }
}

function loadAccountState(accountId: string, dateKey: string, options: StateOptions = {}): RareShopState {
    return normalizeState(readState(options)[accountId], dateKey);
}

function saveAccountState(accountId: string, state: RareShopState, options: StateOptions = {}): void {
    const file = options.filePath || RARE_SHOP_STATE_FILE;
    try {
        const all = readState(options);
        all[accountId] = state;
        writeJsonFileAtomic(file, all);
    } catch (error: any) {
        logWarn('商城', `稀有商店自动化状态保存失败: ${error.message}`, {
            module: 'shop', event: '稀有商店自动化', result: 'error',
        });
    }
}

async function buySlots(slots: any[], buy: (index: number, count: number, expected: any) => Promise<any>, state: RareShopState): Promise<any[]> {
    const bought: any[] = [];
    for (const slot of slots) {
        const index = Math.max(0, Number(slot.index) || 0);
        if (!index) continue;
        // 买整格剩余；余额不够时按余额能买的最大数量买。
        const remaining = Math.max(0, Number(slot.remaining) || 0);
        const unitPrice = Math.max(0, Number(slot.price?.count) || 0);
        const balance = Number(slot.price?.balance);
        const affordable = Number.isFinite(balance) && unitPrice > 0 ? Math.floor(balance / unitPrice) : remaining;
        const count = Math.max(0, Math.min(remaining, affordable, 999));
        if (count <= 0) continue;
        try {
            const result = await buy(index, count, {
                itemId: slot.reward?.id,
                priceId: slot.price?.id,
                price: slot.price?.count,
            });
            state.bought.push(slotKey(slot));
            bought.push({ slot, result });
            log('商城', `稀有商店自动购买：${slot.reward?.name || '稀有种子'} x${count}，花费 ${unitPrice * count} ${slot.price?.name || ''}`, {
                module: 'shop', event: '稀有商店自动购买', result: 'success',
                itemId: Number(slot.reward?.id) || 0, currencyId: Number(slot.price?.id) || 0,
            });
        } catch (error: any) {
            logWarn('商城', `稀有商店自动购买失败: ${error.message}`, {
                module: 'shop', event: '稀有商店自动购买', result: 'error', itemId: Number(slot.reward?.id) || 0,
            });
        }
    }
    return bought;
}

async function checkRareShopTick(options: StateOptions & {
    automation?: any;
    accountId?: string;
    getShop?: () => Promise<any>;
    buy?: (index: number, count: number, expected: any) => Promise<any>;
} = {}): Promise<{ skipped?: string; bought: any[]; push: RareShopPush | null }> {
    const automation = options.automation || require('../models/store').getAutomation() || {};
    if (!isRareShopAutomationEnabled(automation)) return { skipped: 'disabled', bought: [], push: null };

    const accountId = String(options.accountId || process.env.FARM_ACCOUNT_ID || 'default');
    const dateKey = getSystemDateKey();
    const state = loadAccountState(accountId, dateKey, options);
    const commerce = require('./commerce');
    const getShop = options.getShop || commerce.getRareShop;
    const buy = options.buy || ((index: number, count: number, expected: any) => commerce.purchaseRareShop(index, count, expected));

    let shop: any;
    try {
        shop = await getShop();
    } catch (error: any) {
        logWarn('商城', `稀有商店读取失败: ${error.message}`, {
            module: 'shop', event: '稀有商店自动化', result: 'error',
        });
        return { skipped: 'error', bought: [], push: null };
    }

    const decision = decideRareShopTick(shop, automation, state, dateKey);
    const bought = await buySlots(decision.buyCandidates, buy, state);
    saveAccountState(accountId, state, options);

    const push: RareShopPush | null = bought.length && automation.rare_shop_purchase_notify === true
        ? {
            title: '稀有商店已自动购买',
            content: bought.map(({ slot, result }) => {
                const reward = result?.purchase?.reward || slot.reward;
                return `${reward?.name || '稀有种子'} x${reward?.count || 1}`;
            }).join('、'),
        }
        : null;
    return { bought, push };
}

module.exports = {
    RARE_SHOP_CHECK_INTERVAL_MS,
    RARE_SHOP_AUTOMATION_KEYS,
    GOLD_ITEM_ID,
    DIAMOND_ITEM_ID,
    emptyState,
    slotKey,
    normalizeState,
    isRareShopAutomationEnabled,
    rareShopConfigChanged,
    isCurrencyAllowed,
    decideRareShopTick,
    checkRareShopTick,
};

export {};

/**
 * 流水 CSV 导出：把 readLedger / queryLedger 的结果转成带 UTF-8 BOM 的 CSV 文本。
 * 纯函数、不依赖 Express，便于单测；时区用服务端配置时区格式化（与账本切天一致）。
 */

const { CONFIG } = require('../config/config');

/**
 * 表格软件会把以 = + - @ 开头的单元格当公式执行（CSV/Formula 注入）。
 * 纯数字（含负数金额 -1200 / -12.5）不转义：它本来就不构成表达式，转义反而让
 * Excel 把整列当文本、丢掉求和；但只要 - 后面还跟着别的字符（-1+1、-2+3+cmd|…），
 * 一律加单引号顶成文本。
 */
const PURE_NUMBER = /^-?\d+(?:\.\d+)?$/;

function csvCell(value: unknown): string {
    const text = value === null || value === undefined ? '' : String(value);
    // 前导 = + - @ 会被表格软件当公式执行，加单引号转义；含逗号/引号/换行时整体加引号
    const safe = !PURE_NUMBER.test(text) && /^[=+\-@]/.test(text) ? `'${text}` : text;
    return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/**
 * Intl.DateTimeFormat 构造一次要几十微秒，5 万行 × 每格新建是 8 秒级开销（F-63）。
 * 按 timeZone 缓存实例（非法时区缓存 null，避免每行都抛一次 RangeError）。
 */
const dateTimeFormatByZone = new Map<string, Intl.DateTimeFormat | null>();

function formatterForZone(timeZone: string): Intl.DateTimeFormat | null {
    if (dateTimeFormatByZone.has(timeZone)) return dateTimeFormatByZone.get(timeZone) ?? null;
    let formatter: Intl.DateTimeFormat | null = null;
    try {
        formatter = new Intl.DateTimeFormat('en-GB', {
            timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
            hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
        });
    } catch {
        formatter = null;
    }
    dateTimeFormatByZone.set(timeZone, formatter);
    return formatter;
}

/** 测试用：看当前缓存了几个时区实例（只读，不改状态）。 */
function __getDateTimeFormatCacheSize(): number {
    return dateTimeFormatByZone.size;
}

/**
 * 以指定 IANA 时区输出 `YYYY-MM-DD HH:mm:ss`。
 * 时区非法时**降级到服务端配置时区（再不行用 UTC）继续输出完整日期时间**，
 * 不再只吐一个日期——列格式固定，下游按列切片才不会错位。
 */
function formatDateTime(ts: number, timeZone: string): string {
    const ms = Number(ts) || 0;
    const formatter = formatterForZone(String(timeZone || 'Asia/Shanghai'))
        || formatterForZone(String(CONFIG.timeZone || 'Asia/Shanghai'))
        || formatterForZone('UTC');
    if (!formatter) return '';
    const map: Record<string, string> = {};
    for (const part of formatter.formatToParts(new Date(ms))) {
        if (part.type !== 'literal') map[part.type] = part.value;
    }
    return `${map.year}-${map.month}-${map.day} ${map.hour}:${map.minute}:${map.second}`;
}

const CURRENCY_NAMES: Record<string, string> = { gold: '金币', coupon: '点券', diamond: '钻石', goldBean: '金豆' };

export interface CsvOptions {
    timeZone?: string;
    type?: string;
}

/** 货币流水 CSV。列：时间、币种、变动、变动前、变动后、原因、汇总组、方法、候选、归因分组（经营/未归因）。 */
function currencyLedgerCsv(data: any, options: CsvOptions = {}): string {
    const timeZone = options.timeZone || data?.timeZone || CONFIG.timeZone || 'Asia/Shanghai';
    const header = ['时间', '币种', '变动', '变动前余额', '变动后余额', '原因', '汇总组', '请求方法', '同时进行', '归因分组'];
    const lines = [header.join(',')];
    for (const entry of data?.entries || []) {
        const unattributed = entry.reasonKey === 'login_sync' || entry.reasonKey === 'server_push' || entry.reasonKey === 'balance_refresh';
        lines.push([
            formatDateTime(entry.ts, timeZone),
            CURRENCY_NAMES[entry.currency] || entry.currency,
            entry.delta,
            entry.balanceBefore,
            entry.balanceAfter,
            entry.reason,
            entry.summaryLabel || '',
            entry.method || '',
            (entry.candidates || []).join(' | '),
            unattributed ? '未归因' : '经营',
        ].map(csvCell).join(','));
    }
    return `\uFEFF${lines.join('\r\n')}\r\n`;
}

/** 农作物流水 / 牧场流水 CSV。列：时间、动作、明细、经验、收入、支出、原始标签。 */
function operationLedgerCsv(data: any, options: CsvOptions = {}): string {
    const timeZone = options.timeZone || CONFIG.timeZone || 'Asia/Shanghai';
    const summary = data?.summary || {};
    const expLabel = summary.expLabel || '经验';
    const currencyName = summary.currency?.name || (options.type === 'ranch' ? '金券' : '金币');
    const header = ['时间', '动作', '明细', expLabel, `${currencyName}收入`, `${currencyName}支出`, '标签'];
    const lines = [header.join(',')];
    for (const entry of data?.entries || []) {
        const metrics = entry.metrics || {};
        let detail = '';
        if (entry.op === 'sell') {
            detail = (entry.items || []).map((item: any) => `${item.name}×${item.count}${item.unitPrice ? `@${item.unitPrice}` : ''}`).join(' | ');
        } else if (entry.op === 'harvest') {
            const info = entry.harvestInfo || [];
            detail = info.length ? `${entry.harvestCount ?? info.length} 块：${[...new Set(info.map((h: any) => h.name))].join('、')}` : '';
        } else if (entry.op === 'buy_seed') {
            detail = `${entry.seedName || ''}×${entry.count ?? 0}${entry.unitPrice ? `@${entry.unitPrice}` : ''}（共 ${entry.totalCost ?? 0}）`;
        } else if (entry.op === 'plant') {
            detail = `${entry.seedName || ''} 种下 ${entry.landCount ?? 0} 块`;
        } else if (entry.op === 'fertilize') {
            const lands = entry.landCount ?? 0;
            const times = entry.times ?? lands;
            detail = times === lands ? `${entry.fertilizerName || ''} 施 ${lands} 块` : `${entry.fertilizerName || ''} 施 ${times} 次 · ${lands} 块`;
        } else {
            const costs = (entry.costs || []).map((item: any) => `${item.name}×${item.count}`).join('、');
            const rewards = (entry.rewards || []).map((item: any) => `${item.name}×${item.count}`).join('、');
            detail = [costs ? `消耗 ${costs}` : '', rewards ? `获得 ${rewards}` : ''].filter(Boolean).join('；');
        }
        lines.push([
            formatDateTime(entry.ts, timeZone),
            entry.actionLabel || entry.action || entry.op || '',
            detail,
            metrics.exp || 0,
            metrics.income || 0,
            metrics.expense || 0,
            entry.label || '',
        ].map(csvCell).join(','));
    }
    return `\uFEFF${lines.join('\r\n')}\r\n`;
}

module.exports = { currencyLedgerCsv, operationLedgerCsv, formatDateTime, csvCell, __getDateTimeFormatCacheSize };

import type { Response } from 'express';
export {};

/**
 * 面板接口统一错误响应（F-06 第 2 步）。
 *
 * 契约：`{ ok: false, error, code, upstreamCode?, retryable? }`
 * - `error` 是给人看的中文/原文案，**逐字保持**（老前端零改动，`web/src/api/index.ts:31-33` 读它）；
 * - `code` 是稳定机器码，大写下划线，新前端只认它；
 * - `upstreamCode` 承载协议数字码（`1034014`）与 worker 的 `CONFIG_ACK_*`；
 * - `retryable` 让前端不再靠文案猜要不要给重试按钮。
 *
 * 判定表与 code 全表见 docs/dev-board/api-error-codes.md §3 / §4。
 * 本文件只做「消费侧归类」，不改 services 层的抛出点。
 */

/** 网关协议错：`gamepb.xxx.Service.Method 错误: code=NNN 文案`。 */
const GATEWAY_MESSAGE_RE = /^(?:[\w-]+\.)+[\w-]+(?:\s+.*?)?\bcode=\d+(?:\s|$)/;

/** 重试有意义：链路/账号状态问题，不是用户输入错。 */
const RETRYABLE_CODES: ReadonlySet<string> = new Set([
    'ACCOUNT_OFFLINE',
    'UPSTREAM_TIMEOUT',
    'CONNECTION_CLOSED',
    'NOT_LOGGED_IN',
    'BUSY',
    'CONFIG_UNCONFIRMED',
]);

/** 走 HTTP 200 + `ok:false` 的软错误码（前端靠 `ok` 判断成功，不靠状态码）。 */
const SOFT_CODES: ReadonlySet<string> = new Set([
    ...RETRYABLE_CODES,
    'GATEWAY_PROTOCOL_ERROR',
    'PROTO_DECODE_FAILED',
]);

function messageOf(err: any): string {
    return String(typeof err === 'string' ? err : err?.message || '').trim();
}

/** 运行态软错误：这两句文案在 `web/src/api/index.ts:108` 被精确匹配，不能改。 */
function isSoftRuntimeError(err: any): boolean {
    const message = messageOf(err);
    return message === '账号未运行' || message === 'API Timeout';
}

function isGatewayProtocolError(err: any): boolean {
    return String(err?.name || '') === 'GatewayError'
        || typeof err?.errorMessage === 'string'
        || typeof err?.error_message === 'string'
        || GATEWAY_MESSAGE_RE.test(messageOf(err));
}

function getProtocolErrorMessage(err: any): string {
    const direct = String(err?.errorMessage || err?.error_message || '').trim();
    if (direct) return direct;
    const message = messageOf(err);
    if (!isGatewayProtocolError(err)) return '';
    return message.match(/\bcode=\d+\b\s*(.*)$/)?.[1]?.trim() || '';
}

/** 上游数字码：`err.code` / `err.serverCode` / 文案里的 `code=NNN`。 */
function upstreamCodeOf(err: any): number | undefined {
    for (const candidate of [err?.code, err?.serverCode]) {
        const numeric = Number(candidate);
        if (Number.isFinite(numeric) && numeric !== 0 && String(candidate).trim() !== '') return numeric;
    }
    const matched = messageOf(err).match(/\bcode=(\d+)\b/);
    return matched ? Number(matched[1]) : undefined;
}

/** `err.code` 里的字符串码（SCREAMING_SNAKE 语义码，数字串不算）。 */
function stringCodeOf(err: any): string {
    if (typeof err?.code !== 'string') return '';
    const raw = err.code.trim();
    return raw && !/^\d+$/.test(raw) ? raw : '';
}

/** 上游运行态码（CONFIG_ACK_*）统一收敛成 CONFIG_UNCONFIRMED。 */
function resolveCode(err: any): { code: string, upstreamCode?: number | string } {
    const raw = stringCodeOf(err);
    if (raw && /^CONFIG_ACK_/.test(raw)) return { code: 'CONFIG_UNCONFIRMED', upstreamCode: raw };
    if (raw) return { code: raw, upstreamCode: upstreamCodeOf(err) };
    if (isGatewayProtocolError(err)) return { code: 'GATEWAY_PROTOCOL_ERROR', upstreamCode: upstreamCodeOf(err) };

    const message = messageOf(err);
    const numeric = upstreamCodeOf(err);
    if (message === '账号未运行') return { code: 'ACCOUNT_OFFLINE', upstreamCode: numeric };
    if (message === 'API Timeout' || message.startsWith('请求超时: ')) return { code: 'UPSTREAM_TIMEOUT', upstreamCode: numeric };
    if (message.startsWith('连接未打开: ') || message.startsWith('发送失败: ')) return { code: 'CONNECTION_CLOSED', upstreamCode: numeric };
    if (message.startsWith('账号尚未登录: ')) return { code: 'NOT_LOGGED_IN', upstreamCode: numeric };
    if (message.includes('请求队列已满')) return { code: 'BUSY', upstreamCode: numeric };
    if (message.startsWith('解码失败: ') || message.includes('回包不完整') || message.includes('proto 未加载')) {
        return { code: 'PROTO_DECODE_FAILED', upstreamCode: numeric };
    }
    return { code: 'UPSTREAM_FAILED', upstreamCode: numeric };
}

function isRetryableCode(code: string): boolean {
    return RETRYABLE_CODES.has(code);
}

/**
 * 把任意异常归一成契约响应体、以及应当使用的 HTTP 状态。
 * 第 2 步保持既有状态语义（软错 200、其余 500），状态归位留到第 3 步。
 */
function toApiError(err: any): { status: number, body: any } {
    const { code, upstreamCode } = resolveCode(err);
    const protocolMessage = getProtocolErrorMessage(err);
    const body: any = {
        ok: false,
        error: protocolMessage || messageOf(err) || 'Unknown error',
        code,
    };
    if (upstreamCode !== undefined) body.upstreamCode = upstreamCode;
    if (isRetryableCode(code)) body.retryable = true;
    return { status: SOFT_CODES.has(code) ? 200 : 500, body };
}

/** 统一出口：`handleApiError(res, err)` 与所有手写失败分支都应该走它。 */
function sendApiError(res: Response, err: any): void {
    const { status, body } = toApiError(err);
    res.status(status).json(body);
}

/** 手写失败分支用：已知语义直接给码给状态，无需伪造 Error。 */
function sendApiErrorCode(
    res: Response,
    status: number,
    code: string,
    message: string,
    extra?: { upstreamCode?: number | string, retryable?: boolean, detail?: any },
): void {
    const body: any = { ok: false, error: String(message || 'Unknown error'), code: String(code || 'UPSTREAM_FAILED') };
    if (extra?.upstreamCode !== undefined) body.upstreamCode = extra.upstreamCode;
    if (extra?.retryable === true || isRetryableCode(body.code)) body.retryable = true;
    if (extra?.detail !== undefined) body.detail = extra.detail;
    res.status(status).json(body);
}

module.exports = {
    isSoftRuntimeError,
    isGatewayProtocolError,
    getProtocolErrorMessage,
    upstreamCodeOf,
    resolveCode,
    isRetryableCode,
    toApiError,
    sendApiError,
    sendApiErrorCode,
};

import crypto from 'node:crypto';
import { getNativeWxLoginCode } from './native-protocol';
import { wsPing } from './ws';

const QR_CONNECT_URL = 'https://open.weixin.qq.com/connect/qrconnect';
const QR_IMAGE_BASE = 'https://open.weixin.qq.com/connect/qrcode/';
const QR_POLL_URL = 'https://long.open.weixin.qq.com/connect/l/qrconnect';
const CALLBACK_URL = 'https://yybadaccess.3g.qq.com/pc_yyb/pcyyb_oauth';
const LOGIN_BUFFER_URL = 'https://yybadaccess.3g.qq.com/pc_yyb_auth/pcyyb_get_wx_login_buffer_auth';
const USER_INFO_URL = 'https://yybadaccess.3g.qq.com/pc_yyb/pcyyb_get_user_info';
const OAUTH_APP_ID = 'wxd44977328b36e647';
const USER_AGENT = 'Mozilla/5.0';
const LOGIN_BUFFER_ACCESS_KEY = 'wgrdg373hy26ww2';
/**
 * 桌面客户端的 WebSocket 激活端点：扫码前必须先注册 guid，否则 OAuth 回调 403。
 * wss 主机是 yybadaccessuse（多一个 use），与 HTTP 的 yybadaccess 不是同一主机。
 */
const SUBSCRIBE_URL = 'wss://yybadaccessuse.3g.qq.com/pcyyb/subscribe';
/** 官方客户端身份与回调页来源：OAuth 网关同时校验这两项。 */
const YYB_CLIENT_UA = 'YYBAppClient/5.10.8200.6949';
const WEIXIN_REFERER = 'https://open.weixin.qq.com/';
const GUID_REGISTER_TIMEOUT_MS = 12_000;
/** 回调所在的 HTTP 源：与 wss 激活端点 yybadaccessuse 不是同一主机。 */
const YYB_HOST_ORIGIN = 'https://yybadaccess.3g.qq.com';
/** 预热只用 8 秒：它只是给回调省掉 TLS 握手，失败要快速让位给主流程。 */
const WARMUP_TIMEOUT_MS = 8_000;

/** 农场小程序的 AppID：扫码、换取 code 与自动重登必须一致 */
export const WX_FARM_APP_ID = 'wx5306c5978fdb76e4';

export type ScanStatus = 'waiting' | 'scanned' | 'authorized' | 'cancelled' | 'expired';

export interface WxLoginSession {
    cookies: Map<string, string>;
    uuid: string;
    /** 扫码前注册的 32 位 guid：同时充当 OAuth state 与回调 Cookie，未注册的 guid 会被网关 403。 */
    guid?: string;
    oauthCode?: string;
    openid?: string;
    nickname?: string;
    loginBuffer?: string;
}

interface HttpResult {
    status: number;
    body: Buffer;
    headers: Headers;
}

function cookieHeader(cookies: Map<string, string>): string {
    return Array.from(cookies, ([name, value]) => `${name}=${value}`).join('; ');
}

function storeCookies(cookies: Map<string, string>, headers: Headers): void {
    const headerValue = headers.get('set-cookie');
    const values = typeof (headers as any).getSetCookie === 'function'
        ? (headers as any).getSetCookie()
        : headerValue ? [headerValue] : [];
    for (const value of values) {
        const pair = value.split(';', 1)[0].trim();
        const separator = pair.indexOf('=');
        if (separator > 0) {
            // 回调会下发带双引号的值（如 scope="snsapi_login,..."），先去外层引号再入库。
            const name = pair.slice(0, separator).trim();
            const cookieValue = pair.slice(separator + 1).trim().replace(/^"([^"]*)"$/, '$1');
            cookies.set(name, cookieValue);
        }
    }
}

async function request(url: string, cookies: Map<string, string>, init: RequestInit = {}, timeout = 35_000): Promise<HttpResult> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
        let currentUrl = url;
        let method = init.method || 'GET';
        let body = init.body;
        for (let redirects = 0; redirects <= 5; redirects++) {
            const headers = new Headers(init.headers);
            // 调用方指定 UA（应用宝回调要客户端 UA）时不要被默认值覆盖。
            if (!headers.has('User-Agent')) headers.set('User-Agent', USER_AGENT);
            if (cookies.size) headers.set('Cookie', cookieHeader(cookies));
            const response = await fetch(currentUrl, { ...init, method, body, headers, redirect: 'manual', signal: controller.signal });
            storeCookies(cookies, response.headers);
            const location = response.headers.get('location');
            if (response.status < 300 || response.status >= 400 || !location) {
                return { status: response.status, body: Buffer.from(await response.arrayBuffer()), headers: response.headers };
            }
            currentUrl = new URL(location, currentUrl).toString();
            if (response.status === 303 || ((response.status === 301 || response.status === 302) && method === 'POST')) {
                method = 'GET';
                body = undefined;
            }
        }
        throw new Error('Too many redirects while contacting WeChat');
    } finally {
        clearTimeout(timer);
    }
}

function requiredCookie(cookies: Map<string, string>, name: string): string {
    const value = cookies.get(name);
    if (!value) throw new Error(`WeChat OAuth callback did not provide ${name}`);
    return value;
}

/** 32 位小写十六进制 guid，与桌面客户端形态一致。 */
function newAppStoreGuid(): string {
    return crypto.randomBytes(16).toString('hex');
}

/**
 * 通过 subscribe 网关注册 guid：TLS WebSocket 发 PING 控制帧
 * （负载 {"guid":"<guid>","type":2}），收到 PONG 才算激活。
 * 未注册的 guid 在 OAuth 回调会被网关直接拒绝（403 / -107）。
 */
async function registerAppStoreGuid(guid: string, timeoutMs = GUID_REGISTER_TIMEOUT_MS): Promise<void> {
    const payload = JSON.stringify({ guid, type: 2 });
    try {
        await wsPing(SUBSCRIBE_URL, payload, timeoutMs);
    } catch (error: any) {
        const timedOut = /timed out|timeout/i.test(String(error?.message || error));
        throw new Error(timedOut
            ? '扫码会话激活未收到网关应答，请检查网络后重试'
            : `扫码会话激活失败：${String(error?.message || error).slice(0, 120)}`);
    }
}

/**
 * 回调失败时把业务码带进错误信息：403 只是外层封装，
 * 真正的成因在响应体（-107 授权被拒 / -109 参数非法），不带出来就无从定位。
 */
function describeCallbackFailure(status: number, body: Buffer): string {
    let detail = '';
    try {
        const data = JSON.parse(body.toString('utf8'));
        if (data && typeof data === 'object') {
            const code = (data as any).code;
            const msg = (data as any).msg;
            if (code !== undefined && code !== null) detail = `${code}${msg ? `/${msg}` : ''}`;
        }
    } catch {
        detail = body.toString('utf8').trim().slice(0, 120);
    }
    return detail ? `HTTP ${status}, ${detail}` : `HTTP ${status}`;
}

/**
 * 预热回调主机，把 TLS 握手/ DNS 解析挪到 guid 激活之前。
 *
 * guid 激活窗口实测不足 200ms（激活后等 200ms 回调即 403，等 2 秒必 403，重发 PING
 * 才恢复；每 400ms 重新 PING 也续不上窗口），而 yybadaccess 的 TLS 冷建连约 140ms，
 * 正好吃光窗口。confirm 是该主机的首次访问，不预热就必 403 —— 早先用假 code 探测时
 * 连接已被前一次请求预热，所以一直 200，把问题掩盖了。预热后回调只需约 80ms。
 *
 * 用独立 cookie 容器，避免预热响应污染扫码会话的 cookie。
 */
async function warmupCallbackHost(): Promise<void> {
    try {
        await request(`${YYB_HOST_ORIGIN}/`, new Map(), {}, WARMUP_TIMEOUT_MS);
    } catch {
        // 预热失败不阻断主流程：回调自身仍会建连，只是更容易撞上激活窗口
    }
}

/** 可注入的 guid 注册入口：运行时走真实 WebSocket，测试里替换成桩。 */
export const guidRegistrar: { current: (guid: string, timeoutMs?: number) => Promise<void> } = {
    current: (guid, timeoutMs) => registerAppStoreGuid(guid, timeoutMs),
};

/**
 * Keep the OAuth callback parser as a fallback. The authoritative profile is
 * fetched from pcyyb_get_user_info after the login buffer is issued.
 */
function extractNickname(body: Buffer): string | undefined {
    let callbackData: unknown;
    try {
        callbackData = JSON.parse(body.toString('utf8'));
    } catch {
        return undefined;
    }

    if (!callbackData || typeof callbackData !== 'object') return undefined;
    let userInfo = (callbackData as Record<string, unknown>).user_info;
    if (typeof userInfo === 'string') {
        try {
            userInfo = JSON.parse(userInfo);
        } catch {
            return undefined;
        }
    }
    if (!userInfo || typeof userInfo !== 'object') return undefined;

    const info = userInfo as Record<string, unknown>;
    for (const key of ['nickname', 'nick_name', 'nickName']) {
        const value = info[key];
        if (typeof value === 'string' && value.trim()) return value.trim();
    }
    return undefined;
}

function extractUserInfoNickname(data: unknown): string | undefined {
    if (!data || typeof data !== 'object') return undefined;
    const info = data as Record<string, unknown>;
    for (const key of ['nick_name', 'nickname', 'nickName']) {
        const value = info[key];
        if (typeof value === 'string' && value.trim()) return value.trim();
    }

    // Some responses wrap the profile in user_info; the Go endpoint normally
    // returns nick_name at the top level, but accepting both keeps parsing
    // compatible with deployed response variants.
    let nested = info.user_info;
    if (typeof nested === 'string') {
        try {
            nested = JSON.parse(nested);
        } catch {
            nested = undefined;
        }
    }
    return extractUserInfoNickname(nested);
}

async function fetchUserInfo(
    cookies: Map<string, string>,
    openid: string,
    accessToken: string,
    guid: string,
): Promise<unknown> {
    const timestamp = String(Date.now());
    const nonce = String(crypto.randomInt(0, 10000));
    const requestId = String(crypto.randomInt(1000, 10000));
    const signature = crypto.createHash('md5').update(`${timestamp}${nonce}`).digest('hex');
    const response = await request(USER_INFO_URL, cookies, {
        headers: {
            'Ual-Access-Access-Token': accessToken,
            'Ual-Access-Login-Type': '2',
            'Ual-Access-Openid': openid,
            'Ual-Access-Businessid': 'pc_yyb',
            'Ual-Access-Guid': guid || 'web',
            'Ual-Access-Nonce': nonce,
            'Ual-Access-Requestid': requestId,
            'Ual-Access-Signature': signature,
            'Ual-Access-Timestamp': timestamp,
        },
    });
    if (response.status < 200 || response.status >= 300) {
        throw new Error(`Unable to obtain WeChat user info (HTTP ${response.status})`);
    }
    return JSON.parse(response.body.toString('utf8'));
}

export class WxLoginService {
    async createQrSession(): Promise<{ session: WxLoginSession; qr: Buffer }> {
        // 先激活会话：guid 既是 OAuth state，也是回调时要带上的 Cookie；
        // 未经 subscribe 网关激活的 guid 在回调阶段会被直接拒绝（403 / -107）。
        const guid = newAppStoreGuid();
        await guidRegistrar.current(guid);
        const cookies = new Map<string, string>();
        const params = new URLSearchParams({
            appid: OAUTH_APP_ID,
            redirect_uri: `${CALLBACK_URL}?login_type=WX`,
            response_type: 'code',
            scope: 'snsapi_login,snsapi_runtime_pcsdk',
            state: guid,
            fast_login: '1',
            self_redirect: 'true',
        });
        const page = await request(`${QR_CONNECT_URL}?${params}`, cookies);
        if (page.status < 200 || page.status >= 300) throw new Error(`Unable to create WeChat QR session (HTTP ${page.status})`);
        const uuid = /\/connect\/qrcode\/([^"'>\s]+)/.exec(page.body.toString('utf8'))?.[1];
        if (!uuid) throw new Error('Unable to parse the WeChat QR session');
        const qr = await request(`${QR_IMAGE_BASE}${encodeURIComponent(uuid)}`, cookies);
        if (qr.status < 200 || qr.status >= 300) throw new Error(`Unable to download WeChat QR image (HTTP ${qr.status})`);
        return { session: { cookies, uuid, guid }, qr: qr.body };
    }

    async poll(session: WxLoginSession): Promise<ScanStatus> {
        if (session.oauthCode) return 'authorized';
        const params = new URLSearchParams({ uuid: session.uuid, _: String(Date.now()) });
        const response = await request(`${QR_POLL_URL}?${params}`, session.cookies, {}, 35_000);
        if (response.status < 200 || response.status >= 300) throw new Error(`WeChat QR polling failed (HTTP ${response.status})`);
        const body = response.body.toString('utf8');
        const errcode = /wx_errcode\s*=\s*(\d+)/.exec(body)?.[1];
        if (errcode === '408') return 'waiting';
        if (errcode === '404') return 'scanned';
        if (errcode === '403') return 'cancelled';
        if (errcode === '402') return 'expired';
        if (errcode === '405') {
            const code = /wx_code\s*=\s*'([^']+)'/.exec(body)?.[1];
            if (!code) throw new Error('WeChat authorization response did not include a code');
            session.oauthCode = code;
            return 'authorized';
        }
        throw new Error('Unrecognized WeChat QR polling response');
    }

    async confirm(session: WxLoginSession): Promise<{ openid: string; loginBuffer: string }> {
        if (!session.oauthCode) throw new Error('Waiting for scan authorization');
        const guid = session.guid || 'web';
        // state 与 Cookie 里的 guid 必须一致：网关同时校验 guid 已激活、state/Cookie 相符、
        // 客户端 UA 与回调页来源，缺一项都回 403 / -107。
        session.cookies.set('guid', guid);
        const params = new URLSearchParams({ login_type: 'WX', code: session.oauthCode, state: guid });
        let callback!: HttpResult;
        // 顺序不能换：预热必须先把连接建好，激活窗口才够回调一路跑完。
        await warmupCallbackHost();
        for (let attempt = 0; attempt < 2; attempt++) {
            // guid 激活窗口只有约 150ms，而它到回调落地之间只剩一个 RTT。触发前重建连接
            // （服务端可能已关掉空闲连接），激活后立刻发回调；403 说明没赶上窗口，
            // 重连 + 重新激活再来一轮。
            if (attempt > 0) await warmupCallbackHost();
            if (session.guid) {
                try {
                    await guidRegistrar.current(guid);
                } catch (error: any) {
                    throw new Error(`扫码会话重新激活失败：${String(error?.message || error).slice(0, 120)}`);
                }
            }
            callback = await request(`${CALLBACK_URL}?${params}`, session.cookies, {
                headers: {
                    'User-Agent': YYB_CLIENT_UA,
                    'Referer': WEIXIN_REFERER,
                    'Ual-Access-Guid': guid,
                },
            });
            if (callback.status >= 200 && callback.status < 400) break;
            if (callback.status !== 403) break;
        }
        if (callback.status < 200 || callback.status >= 400) {
            throw new Error(`WeChat authorization callback failed (${describeCallbackFailure(callback.status, callback.body)})`);
        }
        const nickname = extractNickname(callback.body);
        const openid = requiredCookie(session.cookies, 'openid');
        const accessToken = requiredCookie(session.cookies, 'accesstoken');
        const payload = JSON.stringify({ extInfo: { listS: { unionid: { value: [openid] }, user_id: { value: [openid] }, access_token: { value: [accessToken] } }, listI: { user_type: { value: [0] } } } });
        const timestamp = String(Date.now());
        const nonce = String(crypto.randomInt(1000, 10000));
        const signature = crypto.createHash('md5').update(`${payload}${timestamp}${LOGIN_BUFFER_ACCESS_KEY}${nonce}`).digest('hex');
        const response = await request(LOGIN_BUFFER_URL, session.cookies, {
            method: 'POST', body: payload,
            headers: { 'Content-Type': 'application/json', 'Ual-Access-Businessid': 'pc_yyb_auth', 'Ual-Access-Timestamp': timestamp, 'Ual-Access-Nonce': nonce, 'Ual-Access-Signature': signature },
        });
        if (response.status < 200 || response.status >= 300) throw new Error(`Unable to obtain WeChat login buffer (HTTP ${response.status})`);
        const data = JSON.parse(response.body.toString('utf8'));
        const loginBuffer = data?.code === 0 ? data?.ext_info?.list_s?.login_buffer?.value?.[0] : '';
        if (typeof loginBuffer !== 'string' || !loginBuffer) throw new Error('WeChat login buffer response is invalid');
        let userInfoNickname: string | undefined;
        try {
            const userInfo = await fetchUserInfo(session.cookies, openid, accessToken, guid);
            userInfoNickname = extractUserInfoNickname(userInfo);
        } catch {
            // The Go implementation treats profile lookup as best effort.
        }
        session.cookies.clear();
        session.openid = openid;
        session.nickname = userInfoNickname || nickname;
        session.loginBuffer = loginBuffer;
        return { openid, loginBuffer };
    }

    async issueCode(session: WxLoginSession, appId: string): Promise<string> {
        if (!session.loginBuffer) throw new Error('WeChat login session has not been confirmed');
        return getNativeWxLoginCode(session.loginBuffer, appId);
    }

    destroy(session: WxLoginSession): void {
        session.cookies.clear();
        session.oauthCode = undefined;
        session.openid = undefined;
        session.nickname = undefined;
        session.loginBuffer = undefined;
    }
}

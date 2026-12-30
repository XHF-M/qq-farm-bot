#!/usr/bin/env node
/**
 * 只读探针：查 `CheckIntimacyWeeklyLimit` 对「普通好友」和「密友」分别是什么反应（F-24 真机验证用）。
 *
 * 要回答的问题：F-24 里 `core/src/services/restaurant/auto-social.ts` 的 `runGiftDecor` 送花前
 * 会先查周亲密度余量。如果这发查询对**普通好友**（非密友）直接报错，那「查不到就跳过」会把
 * 所有普通好友挡在外面 —— 所以需要真机确认：报不报错、报什么码、报错时的回包长什么样。
 *
 * 本脚本只发 `gamepb.closefriendpb.CloseFriendService.CheckIntimacyWeeklyLimit` 这一个查询 RPC：
 * 不发 `Use`、不进任何场景（登录阶段那次农场场景登录由 connect() 内部完成，和面板启动一致）、
 * 不写任何文件、不改任何配置。对服务器而言等价于「打开面板看一下每周亲密额度卡」。
 *
 * ---------------------------------------------------------------------------
 * 环境（必须 Node 22，本机默认 node 是 16）
 * ---------------------------------------------------------------------------
 *   export PATH="/c/Users/Administrator/AppData/Local/nvm/v22.19.0:$PATH"
 *   cd /e/code/me/qq-farm-bot
 *   pnpm -C core build:ts        # 只在 core/dist 缺失或过期时需要；脚本跑的是 dist
 *
 * ---------------------------------------------------------------------------
 * 用法
 * ---------------------------------------------------------------------------
 *   node tools/probe-intimacy-weekly.mjs <普通好友gid> [密友gid] [更多gid...] [选项]
 *
 * 选项：
 *   --item <id>        互动道具 id，默认 6021（大麦，F-24 送花用的三种之一）
 *   --account <id>     用哪个已登录账号跑，默认取账号列表第一个
 *   --code <code>      直接指定一次性登录 code（默认读账号里存的那个）
 *   --gap <ms>         两次查询之间的间隔，默认 1500
 *
 * 例：
 *   node tools/probe-intimacy-weekly.mjs 123456789 987654321
 *   node tools/probe-intimacy-weekly.mjs 123456789 --item 6022 --account 1
 *
 * 输出：每个 gid 一行 —— 是否报错 / 错误码 / 错误文案 / remaining / limit / 已获额度 /
 * 周期起止 / flag / 回包原始 hex。
 *
 * ---------------------------------------------------------------------------
 * 用户侧需要准备什么
 * ---------------------------------------------------------------------------
 * 1. 这个仓库得先有一个**登录中的账号**（面板里扫码/登录取过 code），脚本复用它存的 code。
 *    code 是一次性的，过期了登录会失败 —— 去面板重新登一次账号再来，或 `--code` 现取一个。
 * 2. 需要两个 gid：一个**普通好友**（不是密友），一个**密友**。gid 在面板好友列表里能看到。
 * 3. 跑之前最好把面板里这个账号停掉：同一个 code 不能同时开两条连接，而且我们不想和
 *    自动巡查抢网关配额。
 * 4. 这是只读探针，但终究是以你的账号在真机发请求，请在**自己的账号**上跑。
 */

import path from 'node:path';
import { createRequire } from 'node:module';

const ROOT = path.resolve(import.meta.dirname, '..');
const coreRequire = createRequire(path.join(ROOT, 'core/package.json'));

/* ---------------- 参数 ---------------- */

const argv = process.argv.slice(2);
function takeOption(name, fallback) {
    const i = argv.indexOf(`--${name}`);
    if (i < 0) return fallback;
    const value = argv[i + 1];
    argv.splice(i, 2);
    return value === undefined ? fallback : value;
}

const itemId = Number(takeOption('item', '6021'));
const accountIdArg = takeOption('account', '');
const codeOverride = String(takeOption('code', '') || '').trim();
const gapMs = Math.max(0, Number(takeOption('gap', '1500')) || 0);
const gids = argv.filter((v) => !v.startsWith('--')).map((v) => String(v).trim()).filter(Boolean);

if (!gids.length) {
    console.error('用法：node tools/probe-intimacy-weekly.mjs <普通好友gid> [密友gid] [更多gid...] [--item 6021] [--account 1] [--code xxx]');
    process.exit(2);
}
for (const gid of gids) {
    if (!/^\d{5,}$/.test(gid)) {
        console.error(`gid 不合法：${gid}（应为纯数字）`);
        process.exit(2);
    }
}
if (!Number.isFinite(itemId) || itemId <= 0) {
    console.error(`--item 不合法：${itemId}`);
    process.exit(2);
}

/* ---------------- 依赖 dist ---------------- */

const distDir = path.join(ROOT, 'core/dist');
function requireDist(relative) {
    try {
        return coreRequire(path.join(distDir, relative));
    } catch (error) {
        console.error(`加载 core/dist 失败（${relative}）：${error.message}`);
        console.error('先跑：export PATH="/c/Users/Administrator/AppData/Local/nvm/v22.19.0:$PATH" && pnpm -C core build:ts');
        process.exit(2);
    }
}

const { CONFIG } = requireDist('config/config.js');
const { loadProto, types } = requireDist('utils/proto.js');
const network = requireDist('utils/network.js');
const { getAccounts } = requireDist('models/store.js');

const SERVICE_NAME = 'gamepb.closefriendpb.CloseFriendService';

/* ---------------- 选账号 ---------------- */

const store = getAccounts();
const accounts = Array.isArray(store?.accounts) ? store.accounts : [];
if (!accounts.length) {
    console.error('账号列表为空：先在面板里登录一个账号，脚本才能复用它的会话 code。');
    process.exit(2);
}
const account = accountIdArg
    ? accounts.find((item) => String(item.id) === String(accountIdArg))
    : accounts[0];
if (!account) {
    console.error(`找不到账号 ${accountIdArg}。现有账号：${accounts.map((a) => `${a.id}(${a.name || a.nick || '未命名'})`).join('、')}`);
    process.exit(2);
}

const loginCode = codeOverride || String(account.code || '').trim();
if (!loginCode) {
    console.error(`账号 ${account.id} 没有存 code，且没给 --code。先去面板登录一次，或用 --code 现取一个。`);
    process.exit(2);
}

CONFIG.platform = account.platform || CONFIG.platform || 'qq';

console.log('=== 只读探针：CheckIntimacyWeeklyLimit ===');
console.log(`账号：${account.id}（${account.name || account.nick || '未命名'}，platform=${CONFIG.platform}）`);
console.log(`道具：${itemId}    间隔：${gapMs}ms    目标：${gids.join('、')}`);
console.log('只发这一个查询 RPC，不发 Use、不改数据。');
console.log('');

/* ---------------- 单次查询 ---------------- */

const toNum = (value) => {
    if (value === null || value === undefined) return 0;
    const n = Number(typeof value === 'object' && typeof value.toString === 'function' ? value.toString() : value);
    return Number.isFinite(n) ? n : 0;
};

async function probeOnce(gid) {
    const reqType = types.CheckIntimacyWeeklyLimitRequest;
    const repType = types.CheckIntimacyWeeklyLimitReply;
    if (!reqType || !repType) throw new Error('proto 缺 CheckIntimacyWeeklyLimitRequest/Reply');

    // 与 core/src/services/close-friend.ts 的 fetchWeeklyIntimacy 同一个请求构造：{gid, item_id}
    const body = Buffer.from(reqType.encode(reqType.create({ gid, item_id: itemId })).finish());
    try {
        const { body: replyBody } = await network.sendMsgAsync(SERVICE_NAME, 'CheckIntimacyWeeklyLimit', body, {
            timeoutMs: 20000,
            // 用户手动敲的探针，按前台班次走；不要绕过 request-priority 分级队列。
            requestClass: 'foreground',
        });
        const reply = repType.decode(replyBody);
        return {
            gid,
            ok: true,
            remaining: toNum(reply.remaining),
            limit: toNum(reply.limit),
            uid: toNum(reply.uid),
            periodStart: toNum(reply.period_start),
            periodEnd: toNum(reply.period_end),
            flag: toNum(reply.flag),
            rawHex: Buffer.from(replyBody).toString('hex'),
        };
    } catch (error) {
        const code = Number(error?.code);
        return {
            gid,
            ok: false,
            errorCode: Number.isFinite(code) ? code : 0,
            errorName: error?.name || 'Error',
            errorMessage: String(error?.errorMessage || error?.message || error || ''),
        };
    }
}

function printResult(result) {
    if (result.ok) {
        const gained = result.limit > 0 ? result.limit - result.remaining : null;
        console.log(`gid ${result.gid}：可查（无错误）`);
        console.log(`  remaining=${result.remaining}  limit=${result.limit}${gained === null ? '' : `  已获≈${gained}`}`);
        if (result.periodStart || result.periodEnd) {
            const fmt = (sec) => (sec > 0 ? new Date(sec * 1000).toLocaleString() : '-');
            console.log(`  周期：${fmt(result.periodStart)} → ${fmt(result.periodEnd)}`);
        }
        console.log(`  flag=${result.flag}  uid=${result.uid}`);
        console.log(`  raw：${result.rawHex || '(空)'}`);
        return;
    }
    console.log(`gid ${result.gid}：报错`);
    console.log(`  code=${result.errorCode}  ${result.errorName}`);
    console.log(`  message=${result.errorMessage || '(空)'}`);
    console.log('  raw：（错误回包不出 body，错误码与文案来自 gate 层 meta）');
}

/* ---------------- 登录 → 探针 → 收尾 ---------------- */

let finished = false;
function finish(exitCode) {
    if (finished) return;
    finished = true;
    try { network.cleanup(); } catch { /* ignore */ }
    setTimeout(() => process.exit(exitCode), 200);
}

async function main() {
    await loadProto();

    const results = [];
    let probing = false;

    const onLoginSuccess = async () => {
        if (probing) return;
        probing = true;
        console.log('登录成功，开始查询（只读）...');
        console.log('');
        for (const [index, gid] of gids.entries()) {
            if (index > 0 && gapMs > 0) await new Promise((resolve) => setTimeout(resolve, gapMs));
            const result = await probeOnce(gid);
            results.push(result);
            printResult(result);
            console.log('');
        }
        // 结论提示：只按「能不能查到」给判据，不解释成业务结论。
        const errored = results.filter((r) => !r.ok);
        console.log('=== 汇总 ===');
        if (!errored.length) {
            console.log(`全部 ${results.length} 个 gid 都查得到额度：普通好友也不会报错 → 「查不到就跳过」不会挡普通好友。`);
        } else if (errored.length === results.length) {
            console.log(`全部 ${results.length} 个 gid 都报错（含密友）：可能是 code 失效 / 道具 id 不对 / 服务端拒绝空目标，先核对参数。`);
        } else {
            console.log(`${errored.length}/${results.length} 个 gid 报错：${errored.map((r) => `${r.gid}(code=${r.errorCode})`).join('、')}`);
            console.log('→ 若报错的正是普通好友、密友能查，说明「查不到就跳过」会把普通好友全挡住，F-24 该放宽成照送。');
        }
        finish(0);
    };

    network.connect(loginCode, onLoginSuccess);

    // 登录本身失败（code 过期等）时不要干等。
    network.networkEvents.once?.('disconnected', (payload) => {
        if (finished) return;
        console.error('连接断开，探针未完成：', JSON.stringify(payload));
        console.error('多半是 code 过期/被别处占用：去面板重新登一次账号，或 --code 现取一个。');
        finish(3);
    });
    setTimeout(() => {
        if (finished) return;
        console.error('30s 内没登录成功，退出。检查 code 是否过期，或面板里是否还开着同一个账号。');
        finish(3);
    }, 30000);
}

main().catch((error) => {
    console.error('探针异常：', error?.stack || error?.message || error);
    finish(2);
});

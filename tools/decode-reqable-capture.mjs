#!/usr/bin/env node
/**
 * 解析 Reqable 抓包里的游戏 websocket 帧（本项目 F-27）。
 *
 * 帧结构（实测）：
 *   [4B flag][6B 时间戳片段][4B BE 负载长度][负载]   —— 共 14B 帧头
 *   flag = 0x00000001 客户端→服务端；0x01000001 服务端→客户端
 *   负载 = gatepb.Message（meta + body）
 *   客户端请求 body（meta.message_type=1）经 TSDK 加密，服务端回包与推送是明文。
 *
 * 用法：
 *   node tools/decode-reqable-capture.mjs --dir <capture目录> --out <输出目录> [--method 过滤] [--summary]
 *
 * 依赖 core/dist 的 TSDK 运行时（pnpm -C core build:ts 之后可用），proto 定义读 core/src/proto。
 * 抓包原文件不入库；本脚本输出前会把 gid / 昵称 / 头像 URL / openid 打码。
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const HERE = import.meta.dirname;
const ROOT = path.resolve(HERE, '..');
const coreRequire = createRequire(path.join(ROOT, 'core/package.json'));
const protobuf = coreRequire('protobufjs');
const cryptoWasm = coreRequire(path.join(ROOT, 'core/dist/utils/crypto-wasm.js'));

const args = process.argv.slice(2);
function argValue(name, fallback) {
    const i = args.indexOf(`--${name}`);
    return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
}
const captureDir = path.resolve(argValue('dir', 'C:/Users/Administrator/AppData/Roaming/Reqable/capture'));
const outDir = path.resolve(argValue('out', path.join(HERE, 'capture-20261230')));
const methodFilter = argValue('method', '');
const summaryOnly = args.includes('--summary');
const noDecrypt = args.includes('--no-decrypt');
// 未知类型的原始字节可能夹带 token/推荐流水等账号标识，默认不落盘；仅本地排查时加 --raw。
const includeRaw = args.includes('--raw');

/* ---------------- 打码 ---------------- */
function maskGid(value) {
    const s = String(value);
    if (s.length < 6) return s;
    return `${s.slice(0, 3)}****${s.slice(-2)}`;
}
function maskText(value) {
    const s = String(value);
    if (!s) return s;
    if (s.startsWith('http')) return `${s.slice(0, 28)}…(${s.length}B)`;
    const chars = Array.from(s);
    if (chars.length <= 2) return `${chars[0] || ''}*`;
    return `${chars[0]}${'*'.repeat(Math.min(4, chars.length - 1))}`;
}

/* ---------------- 帧解析 ---------------- */
function splitFrames(buf) {
    const frames = [];
    let p = 0;
    while (p + 14 <= buf.length) {
        const flag = buf.readUInt32BE(p);
        const length = buf.readUInt32BE(p + 10);
        if (p + 14 + length > buf.length) break;
        frames.push({
            direction: flag === 0x00000001 ? 'C2S' : flag === 0x01000001 ? 'S2C' : `flag:${flag.toString(16)}`,
            rawHead: buf.slice(p + 4, p + 10).toString('hex'),
            payload: buf.slice(p + 14, p + 14 + length),
        });
        p += 14 + length;
    }
    return frames;
}

/* ---------------- 类型解析 ---------------- */
function collectMessages(ns, out = new Map()) {
    for (const item of ns.nestedArray) {
        if (item instanceof protobuf.Type) out.set(item.fullName.replace(/^\./, ''), item);
        if (item instanceof protobuf.Namespace) collectMessages(item, out);
    }
    return out;
}

function resolveTypes(root, messages, service, method, isRequest) {
    const alias = TYPE_ALIASES[`${service}.${method}`];
    if (alias) {
        const name = isRequest ? alias[0] : alias[1];
        const type = name ? messages.get(name) : null;
        if (type) return type;
    }
    // 1) proto 里声明了 service 的（restaurantpb / mallpb / paypb / visitpb / careerpb / mutantpb / mysteryshoppb / redpacketpb / giftcode）
    try {
        const svc = root.lookupService(service);
        const m = svc.methods[method];
        if (m) {
            const type = isRequest ? m.resolvedRequestType : m.resolvedResponseType;
            if (type) return type;
        }
    } catch {}
    // 2) 同包同名启发：<Method>Request / <Method>Reply / <Method>Response
    const pkg = service.split('.').slice(0, -1).join('.');
    const suffixes = isRequest ? ['Request'] : ['Reply', 'Response', 'Rsp'];
    for (const suffix of suffixes) {
        const type = messages.get(`${pkg}.${method}${suffix}`);
        if (type) return type;
    }
    // 3) 全局唯一同名启发：方法名与消息名不同包（如 itempb.ItemService.GetBagTab 用 ranchpb.GetBagTabReply，
    //    activitypb.ActivityService.List 用 ActivityListReply）。要求全库唯一，避免猜错。
    const globalCandidates = [];
    for (const [name, type] of messages) {
        const simple = name.split('.').pop();
        for (const suffix of suffixes) {
            if (simple === `${method}${suffix}`) globalCandidates.push(type);
        }
    }
    if (globalCandidates.length === 1) return globalCandidates[0];
    return null;
}

/**
 * 方法名与消息名完全不对应的 RPC，显式登记。
 * [请求消息全名, 回包消息全名]
 */
const TYPE_ALIASES = {
    'gamepb.activitypb.ActivityService.List': ['gamepb.activitypb.ActivityListRequest', 'gamepb.activitypb.ActivityListReply'],
    'gamepb.activitypb.ActivityService.Operate': [null, 'gamepb.activitypb.ActivityOperateReply'],
    'gamepb.userpb.UserService.ReportArkClick': [null, 'gamepb.userpb.ReportArkClickReply'],
    // itempb.ItemService 在 proto 里没声明 service，请求/回包走全局同名启发；但 GetBag / GetBagTab
    // 在 ranchpb 与 restaurantpb 各有一份同名消息，全局唯一启发失效（2 个候选 → null）。
    // 实测取 ranchpb 那份：ranchpb.Item 有 tab_id=12，真机回包每个条目都解出 tab_id=10，
    // 与 GetBagTabReply 的 tab_id=10「餐厅道具」对得上；restaurantpb.Item 用 corepb.Item 没有这个字段。
    'gamepb.itempb.ItemService.GetBag': ['gamepb.ranchpb.GetBagRequest', 'gamepb.ranchpb.GetBagReply'],
    'gamepb.itempb.ItemService.GetBagTab': ['gamepb.ranchpb.GetBagTabRequest', 'gamepb.ranchpb.GetBagTabReply'],
};

function toPlain(type, buffer) {
    const decoded = type.decode(buffer);
    return type.toObject(decoded, { longs: String, enums: String, bytes: String, defaults: false, arrays: true, objects: true });
}

/** 本地 schema 与服务端真实字段不一致时会解失败；失败不算致命，回落到原始字节。 */
function tryPlain(type, buffer) {
    try {
        return { value: toPlain(type, buffer) };
    } catch (error) {
        return { error: error.message };
    }
}

/* ---------------- 主流程 ---------------- */
async function main() {
    const root = new protobuf.Root();
    const protoDir = path.join(ROOT, 'core/src/proto');
    await root.load(
        fs.readdirSync(protoDir).filter(name => name.endsWith('.proto')).map(name => path.join(protoDir, name)),
        { keepCase: true },
    );
    root.resolveAll();
    const messages = collectMessages(root);
    const gate = root.lookupType('gatepb.Message');
    const eventType = root.lookupType('gatepb.EventMessage');

    const files = fs.readdirSync(captureDir).filter(name => name.endsWith('-websocket.reqable')).sort();
    const rows = [];
    const failed = [];

    for (const file of files) {
        const buf = fs.readFileSync(path.join(captureDir, file));
        for (const [index, frame] of splitFrames(buf).entries()) {
            let message;
            try {
                message = gate.decode(frame.payload);
            } catch (error) {
                failed.push({ file, index, reason: `gate:${error.message}` });
                continue;
            }
            const meta = message.meta || {};
            const messageType = Number(meta.message_type || 0);
            const service = String(meta.service_name || '');
            const method = String(meta.method_name || '');
            let body = Buffer.from(message.body || []);

            if (messageType === 3) {
                let event = null;
                try {
                    event = eventType.decode(body);
                } catch (error) {
                    failed.push({ file, index, reason: `event:${error.message}` });
                    continue;
                }
                const eventName = String(event.message_type || '');
                const eventBody = Buffer.from(event.body || []);
                if (methodFilter && !eventName.includes(methodFilter)) continue;
                const type = messages.get(eventName.replace(/^\./, '')) || null;
                const eventValue = type && !summaryOnly ? tryPlain(type, eventBody) : {};
                rows.push({
                    file, index, direction: frame.direction, kind: 'NOTIFY', event: eventName,
                    bytes: eventBody.length,
                    decoded: eventValue.value,
                    decodeError: eventValue.error,
                    rawHex: includeRaw && !summaryOnly && (!type || eventValue.error) ? eventBody.toString('hex') : undefined,
                    typeKnown: !!type,
                });
                continue;
            }

            const fullName = `${service}.${method}`;
            if (methodFilter && !fullName.includes(methodFilter)) continue;
            const isRequest = messageType === 1;
            if (isRequest && body.length && !noDecrypt) {
                try {
                    body = await cryptoWasm.decryptBuffer(body);
                } catch (error) {
                    failed.push({ file, index, reason: `decrypt:${error.message}`, rpc: fullName });
                }
            }
            const type = resolveTypes(root, messages, service, method, isRequest);
            const value = type && body.length && !summaryOnly ? tryPlain(type, body) : {};
            rows.push({
                file, index, direction: frame.direction,
                kind: isRequest ? 'REQ' : 'RESP',
                rpc: fullName,
                errorCode: Number(meta.error_code || 0) || undefined,
                errorMessage: meta.error_message ? String(meta.error_message) : undefined,
                bytes: body.length,
                decoded: value.value,
                decodeError: value.error,
                rawHex: includeRaw && !summaryOnly && (!type || !body.length || value.error) ? body.toString('hex') : undefined,
                typeKnown: !!type,
            });
        }
    }

    /* ---------- 打码 ---------- */
    const GID_KEYS = /(^|_)(gid|player_gid|uid|qq_group_id|receiver_gid|sender_gid|learner_gid|host_gid|follower_gid|target_gid|ark_sharer_gid)$/;
    const TEXT_KEYS = /(name|avatar|avatar_url|nick|remark|token|open_id|openid)$/;
    // 场景扩展字节里嵌着同桌/访客昵称（bytes 无法按字段打码），设备指纹同理，整段隐去只留长度。
    const OPAQUE_KEYS = /(scene_ext_data|device_id|share_key)$/;
    function scrub(value) {
        if (Array.isArray(value)) return value.map(scrub);
        if (value && typeof value === 'object') {
            const out = {};
            for (const [k, v] of Object.entries(value)) {
                if (OPAQUE_KEYS.test(k) && typeof v === 'string' && v) out[k] = `<redacted ${v.length}B>`;
                else if (GID_KEYS.test(k) && (typeof v === 'string' || typeof v === 'number') && Number(v) > 100000) out[k] = maskGid(v);
                else if (TEXT_KEYS.test(k) && typeof v === 'string' && v && !/^\d+$/.test(v)) out[k] = maskText(v);
                else out[k] = scrub(v);
            }
            return out;
        }
        return value;
    }
    const masked = rows.map(row => ({ ...row, decoded: row.decoded ? scrub(row.decoded) : row.decoded }));

    fs.mkdirSync(outDir, { recursive: true });
    const jsonl = path.join(outDir, 'frames.jsonl');
    fs.writeFileSync(jsonl, masked.map(row => JSON.stringify(row)).join('\n') + '\n');

    const counts = new Map();
    for (const row of masked) {
        const key = row.kind === 'NOTIFY' ? `NOTIFY ${row.event}` : `${row.kind} ${row.rpc}`;
        const entry = counts.get(key) || { n: 0, unknownType: 0 };
        entry.n += 1;
        if (!row.typeKnown) entry.unknownType += 1;
        counts.set(key, entry);
    }
    const index = [...counts.entries()].sort((a, b) => b[1].n - a[1].n)
        .map(([key, v]) => `${String(v.n).padStart(4)}  ${key}${v.unknownType ? `  (${v.unknownType} 帧无已知类型)` : ''}`);
    fs.writeFileSync(path.join(outDir, 'rpc-index.txt'), `${files.length} 个 websocket 文件 / ${rows.length} 帧\n\n${index.join('\n')}\n`);

    console.log(`扫描 ${files.length} 个 websocket 文件，解出 ${rows.length} 帧 → ${jsonl}`);
    console.log(`类型未命中 ${rows.filter(r => !r.typeKnown).length} 帧，gate/event/decrypt 失败 ${failed.length} 帧`);
    if (failed.length) {
        fs.writeFileSync(path.join(outDir, 'failed.json'), JSON.stringify(failed, null, 2));
        console.log(`失败明细 → ${path.join(outDir, 'failed.json')}`);
    }
}

main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});

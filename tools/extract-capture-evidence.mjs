#!/usr/bin/env node
/**
 * 从 `decode-reqable-capture.mjs` 产出的 frames.jsonl 里挑出「作为文档证据」的帧，
 * 落成 evidence.jsonl（一帧一行）。用途：README / 协议文档引用的帧要能随时复现，
 * 但整包 frames.jsonl 有 1MB+ 不入库，所以只把引用的那几十帧单独存一份。
 *
 * 用法：
 *   node tools/extract-capture-evidence.mjs \
 *     --frames tools/capture-20261231/frames.jsonl \
 *     --out tools/capture-20261231/evidence.jsonl \
 *     --match 'CheckIntimacyWeeklyLimit|ItemService\.Use|CloseFriendIntimacyChangeNotify|VisitService\.(Enter|Leave|EnterScene|LeaveScene)'
 *
 * 参数：
 *   --frames   输入（decode-reqable-capture.mjs 的输出，已打码）
 *   --out      输出 evidence.jsonl
 *   --match    必填。RPC 全名（`service.method`）或 NOTIFY 事件名的 JS 正则，大小写敏感。
 *   --max-bytes 可选，默认 2000。超过这个负载长度的帧不落 decoded 正文，
 *              只留 `decodedDropped: {bytes, note}`。用来挡 Enter/LeaveScene 那种几 KB 的场景快照
 *              ——它们不是结论证据，占地方还容易夹带昵称/头像。
 *   --list     可选。只打印命中统计，不写文件。
 *
 * 安全性：输入本身已经由解码器打过码（gid / 昵称 / 头像 URL / openid 掩码，
 * scene_ext_data / device_id / share_key 整段替换），本脚本不再做二次打码；
 * 但 --max-bytes 的丢弃规则是第二道闸——大负载默认不进 evidence。
 */
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
function argValue(name, fallback) {
    const i = args.indexOf(`--${name}`);
    return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : fallback;
}

const framesPath = path.resolve(argValue('frames', ''));
const outPath = argValue('out', '');
const matchSource = argValue('match', '');
const maxBytes = Number(argValue('max-bytes', '2000'));
const listOnly = args.includes('--list');

if (!matchSource) {
    console.error('缺少 --match <正则>');
    process.exit(2);
}
if (!fs.existsSync(framesPath)) {
    console.error(`frames.jsonl 不存在：${framesPath}（先跑 tools/decode-reqable-capture.mjs）`);
    process.exit(2);
}
const match = new RegExp(matchSource);

const rows = fs.readFileSync(framesPath, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line));

const picked = [];
const dropped = [];
for (const row of rows) {
    const name = row.rpc || row.event || '';
    if (!match.test(name)) continue;
    const bytes = Number(row.bytes || 0);
    if (bytes > maxBytes) {
        const { decoded, ...rest } = row;
        picked.push({
            ...rest,
            decodedDropped: { bytes, note: `负载 ${bytes}B 超过 --max-bytes ${maxBytes}，正文未落盘；需要时按 file:index 回 frames.jsonl 查` },
        });
        dropped.push({ file: row.file, index: row.index, name, bytes });
        continue;
    }
    picked.push(row);
}

const counts = new Map();
for (const row of picked) {
    const key = `${row.kind} ${row.rpc || row.event}`;
    counts.set(key, (counts.get(key) || 0) + 1);
}

console.log(`命中 ${picked.length}/${rows.length} 帧（其中 ${dropped.length} 帧因超过 ${maxBytes}B 只留摘要）`);
for (const [key, n] of [...counts.entries()].sort((a, b) => b[1] - a[1])) {
    console.log(`  ${String(n).padStart(3)}  ${key}`);
}

if (listOnly) process.exit(0);
if (!outPath) {
    console.error('缺少 --out <evidence.jsonl>');
    process.exit(2);
}
const target = path.resolve(outPath);
fs.mkdirSync(path.dirname(target), { recursive: true });
fs.writeFileSync(target, picked.map((row) => JSON.stringify(row)).join('\n') + '\n');
console.log(`→ ${target}`);

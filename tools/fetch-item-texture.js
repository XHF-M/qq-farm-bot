'use strict';

/**
 * 按物品 id 从官方 CDN 拉「图鉴/背包用」单张贴图，落到
 * core/src/gameConfig/seed_images_named/seed_images/<id>.png。
 *
 * 思路（对应 docs/tools.md 里的缺图排查流程）：
 *   1. 用 ItemInfo / MCItemInfo 的 `asset_name`（少数用 `icon_res`）当资源名；
 *   2. 遍历客户端各 remote bundle 的 config.<ver>.json manifest，搜
 *      `texture/<asset_name>` 等候选路径，定位资源落在哪个 bundle；
 *   3. manifest 里的压缩 UUID 解成标准 UUID，`versions.native` 给 native hash，
 *      实际图片在 remote/<bundle>/native/<uuid前2位>/<uuid>.<hash>.png。
 *
 * 用法：
 *   node tools/fetch-item-texture.js --ids 2070013,2070014
 *   node tools/fetch-item-texture.js --ids 2070013 --out C:/tmp/preview --force
 *   node tools/fetch-item-texture.js --ids 2070013 --settings C:/tmp/wx97/APP/src/settings.0af0c.json
 *
 * 参数：
 *   --ids <a,b,c>     必填，物品 id 列表
 *   --out <dir>       输出目录，默认 core/src/gameConfig/seed_images_named/seed_images
 *   --settings <path> 客户端解包后的 src/settings.*.json，用于取最新 bundle 版本号
 *   --bundle <name>   只在指定 bundle 里找（可重复/逗号分隔），加快速度
 *   --force           已存在的 png 也重新下载覆盖
 *   --dry-run         只报「会下什么」，不落盘
 *
 * 退出码：全部成功 0；有任一条失败 1。
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const https = require('node:https');
const crypto = require('node:crypto');

const ROOT = path.resolve(__dirname, '..');
const SERVER = 'https://cdn-resource.nqf.qq.com/release/';
const DEFAULT_OUT = path.join(ROOT, 'core', 'src', 'gameConfig', 'seed_images_named', 'seed_images');

// 2026-12-22 微信 97 包（settings.0af0c.json）实测值。换包时用 --settings 覆盖。
const DEFAULT_BUNDLE_VERS = {
    animal: '329a0',
    plant: '36523',
    mcRes: 'a679a',
    mainscene: '75c03',
    petdog: 'fedd1',
    weather: 'eb03a',
    extraRes: '51b9d',
    aiHead: '9f787',
    commonRes: 'f3a73',
    delayRes: 'a833b',
    audio: '15c20',
};

// 命中概率从高到低，找到就停，避免把 11 个 manifest 全下下来。
const SEARCH_ORDER = ['animal', 'mcRes', 'petdog', 'mainscene', 'plant', 'extraRes', 'delayRes', 'commonRes', 'aiHead', 'weather', 'audio'];

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const CACHE_DIR = path.join(os.tmpdir(), 'qfb-texture-cache');
const CACHE_TTL_MS = 12 * 60 * 60 * 1000;

const HELP = `按物品 id 从官方 CDN 拉单张贴图，落到 seed_images/<id>.png

用法:
  node tools/fetch-item-texture.js --ids 2070013,2070014
  node tools/fetch-item-texture.js --ids 2070013 --out C:/tmp/preview --force
  node tools/fetch-item-texture.js --ids 2070013 --settings <解包目录>/APP/src/settings.0af0c.json

参数:
  --ids <a,b,c>     必填，物品 id 列表
  --out <dir>       输出目录，默认 core/src/gameConfig/seed_images_named/seed_images
  --settings <path> 客户端解包后的 src/settings.*.json，用里面的 assets.bundleVers 覆盖内置版本号
  --bundle <name>   只在指定 bundle 里找（逗号分隔），加快速度
  --force           已存在的 png 也重新下载覆盖
  --dry-run         只打印「会下什么」，不落盘

退出码: 全部成功 0，有任一条失败 1。`;

function decodeCocosUuid(value) {
    const uuid = String(value || '');
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(uuid)) return uuid.toLowerCase();
    if (!/^[A-Za-z0-9+/]{22}$/.test(uuid)) throw new Error(`不支持的 Cocos UUID: ${uuid}`);
    let hex = uuid.slice(0, 2);
    for (let i = 2; i < 22; i += 2) {
        const left = BASE64_ALPHABET.indexOf(uuid[i]);
        const right = BASE64_ALPHABET.indexOf(uuid[i + 1]);
        hex += (left >> 2).toString(16);
        hex += (((left & 3) << 2) | (right >> 4)).toString(16);
        hex += (right & 15).toString(16);
    }
    return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
}

function download(url, redirects = 0) {
    return new Promise((resolve, reject) => {
        if (redirects > 4) return reject(new Error('重定向过多'));
        const request = https.get(url, { headers: { 'user-agent': 'qq-farm-bot/item-texture' } }, res => {
            if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
                res.resume();
                return resolve(download(new URL(res.headers.location, url).href, redirects + 1));
            }
            if (res.statusCode !== 200) { res.resume(); return reject(new Error(`HTTP ${res.statusCode}: ${url}`)); }
            const chunks = [];
            res.on('data', chunk => chunks.push(chunk));
            res.on('end', () => resolve(Buffer.concat(chunks)));
            res.on('error', reject);
        });
        request.setTimeout(60000, () => request.destroy(new Error(`超时: ${url}`)));
        request.on('error', reject);
    });
}

function readJson(file) {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
}

/** 读物品表，返回 Map<id, { name, asset_name, icon_res }>。 */
function loadItems() {
    const items = new Map();
    const sources = [
        path.join(ROOT, 'core', 'src', 'gameConfig', 'ItemInfo.json'),
        path.join(ROOT, 'core', 'src', 'gameConfig', 'ranch', 'MCItemInfo.json'),
    ];
    for (const file of sources) {
        if (!fs.existsSync(file)) continue;
        const rows = readJson(file);
        const list = Array.isArray(rows) ? rows : (rows.rows || rows.items || []);
        for (const row of list) {
            if (!row || row.id === undefined) continue;
            const id = Number(row.id);
            const previous = items.get(id) || {};
            items.set(id, {
                name: row.name || previous.name || '',
                type: row.type ?? previous.type ?? 0,
                asset_name: row.asset_name || previous.asset_name || '',
                icon_res: row.icon_res || previous.icon_res || '',
            });
        }
    }
    return items;
}

/** 某个物品在 bundle 内的候选资源路径，按可能性排序。 */
function candidatePaths(id, meta) {
    const paths = [];
    const push = value => { if (value && !paths.includes(value)) paths.push(value); };
    const expand = base => {
        const value = String(base || '').trim();
        if (!value) return;
        // Cocos 里 native hash 挂在 ImageAsset 本身（如 gui/texture/icon/xxx），
        // 它的 /texture、/spriteFrame 是子资源、没有 hash，所以要退回父路径试。
        const raw = value.replace(/\/(?:texture|spriteFrame)$/, '');
        for (const form of [...new Set([raw, value, `${raw}/texture`])]) {
            push(`texture/${form}`);
            push(`model/v4/${form}`);
            push(form);
        }
    };
    expand(meta.asset_name);
    expand(meta.icon_res);
    if (!meta.asset_name) {
        push(`texture/${id}`);
        push(`model/v4/Crop_${String(id).slice(-3)}`);
    }
    return paths;
}

async function loadManifest(bundle, version) {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
    const cacheFile = path.join(CACHE_DIR, `${bundle}.${version}.json`);
    try {
        const stat = fs.statSync(cacheFile);
        if (Date.now() - stat.mtimeMs < CACHE_TTL_MS) return readJson(cacheFile);
    } catch { /* 缓存不存在或损坏，重新拉 */ }
    const buffer = await download(`${SERVER}remote/${bundle}/config.${version}.json`);
    fs.writeFileSync(cacheFile, buffer);
    return JSON.parse(buffer.toString('utf8'));
}

function indexManifest(manifest) {
    const paths = new Map();
    for (const [rawIndex, entry] of Object.entries(manifest.paths || {})) {
        paths.set(String(entry[0] || ''), Number(rawIndex));
    }
    const nativeVers = new Map();
    const list = (manifest.versions && manifest.versions.native) || [];
    for (let i = 0; i < list.length; i += 2) nativeVers.set(Number(list[i]), String(list[i + 1]));
    return { paths, nativeVers };
}

function parseArgs(argv) {
    const args = { ids: [], out: DEFAULT_OUT, settings: '', bundles: [], force: false, dryRun: false };
    for (let i = 0; i < argv.length; i += 1) {
        const token = argv[i];
        if (token === '--ids') args.ids.push(...String(argv[++i] || '').split(',').map(v => v.trim()).filter(Boolean));
        else if (token === '--out') args.out = path.resolve(String(argv[++i] || ''));
        else if (token === '--settings') args.settings = String(argv[++i] || '');
        else if (token === '--bundle') args.bundles.push(...String(argv[++i] || '').split(',').map(v => v.trim()).filter(Boolean));
        else if (token === '--force') args.force = true;
        else if (token === '--dry-run') args.dryRun = true;
        else if (token === '--help' || token === '-h') args.help = true;
        else throw new Error(`未知参数: ${token}`);
    }
    args.ids = [...new Set(args.ids.map(Number).filter(id => Number.isFinite(id) && id > 0))];
    return args;
}

function bundleVersions(settingsPath) {
    if (!settingsPath) return { ...DEFAULT_BUNDLE_VERS, __source: '内置 97 包默认值' };
    const settings = readJson(settingsPath);
    const vers = settings.assets && settings.assets.bundleVers;
    if (!vers) throw new Error(`settings 里没有 assets.bundleVers: ${settingsPath}`);
    return { ...vers, __source: settingsPath };
}

async function main() {
    const args = parseArgs(process.argv.slice(2));
    if (args.help) {
        console.log(HELP);
        return;
    }
    if (!args.ids.length) throw new Error('用法: node tools/fetch-item-texture.js --ids 2070013,2070014');

    const items = loadItems();
    const versions = bundleVersions(args.settings);
    const bundles = (args.bundles.length ? args.bundles : SEARCH_ORDER).filter(name => versions[name]);
    console.log(`[清单] 搜索 ${bundles.length} 个 bundle（${bundles.join(',')}），版本号来源：${versions.__source}`);

    const targets = new Map();
    for (const id of args.ids) {
        const meta = items.get(id);
        const outFile = path.join(args.out, `${id}.png`);
        if (!args.force && fs.existsSync(outFile) && fs.statSync(outFile).size > 0) {
            console.log(`跳过 ${id}：${outFile} 已存在（--force 可覆盖）`);
            continue;
        }
        targets.set(id, { id, meta: meta || {}, outFile, paths: candidatePaths(id, meta || {}) });
    }
    if (!targets.size) { console.log('没有需要下载的条目。'); return; }

    const resolved = new Map();
    const results = [];

    for (const bundle of bundles) {
        if (!targets.size) break;
        let manifest;
        let index;
        try {
            manifest = await loadManifest(bundle, versions[bundle]);
            index = indexManifest(manifest);
        } catch (error) {
            console.warn(`跳过 bundle ${bundle}：${error.message}`);
            continue;
        }
        for (const [id, target] of [...targets.entries()]) {
            // 只认有 native hash 的条目：SpriteFrame 之类子资源没有实际贴图。
            const hit = target.paths.find(candidate => index.paths.has(candidate) && index.nativeVers.get(index.paths.get(candidate)));
            if (hit === undefined) continue;
            resolved.set(id, { ...target, bundle, assetPath: hit, indexOf: index.paths.get(hit), nativeVers: index.nativeVers, manifest });
            targets.delete(id);
        }
    }

    for (const [id, target] of resolved) {
        const { bundle, assetPath, nativeVers, manifest } = target;
        const rawUuid = String(manifest.uuids[target.indexOf] || '').split('@')[0];
        let uuid;
        let hash;
        try {
            uuid = decodeCocosUuid(rawUuid);
            hash = nativeVers.get(target.indexOf);
        } catch (error) {
            results.push({ id, ok: false, reason: error.message });
            continue;
        }
        if (!hash) { results.push({ id, ok: false, reason: `缺少 native hash: ${assetPath}` }); continue; }

        const url = `${SERVER}remote/${bundle}/native/${uuid.slice(0, 2)}/${uuid}.${hash}.png`;
        if (args.dryRun) {
            console.log(`[dry-run] ${id} ${target.meta.name || ''} <- ${bundle}:${assetPath}\n          ${url}`);
            continue;
        }
        try {
            const buffer = await download(url);
            if (buffer.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') throw new Error(`不是 PNG: ${url}`);
            fs.mkdirSync(args.out, { recursive: true });
            fs.writeFileSync(target.outFile, buffer);
            results.push({
                id,
                ok: true,
                name: target.meta.name || '',
                bundle,
                assetPath,
                size: buffer.length,
                sha: crypto.createHash('sha256').update(buffer).digest('hex').slice(0, 16),
            });
        } catch (error) {
            results.push({ id, ok: false, reason: error.message });
        }
    }

    for (const [id, target] of targets) {
        // 作物用的是分阶段贴图（Crop_N_Seed / Crop_N_2..6），语义不是「单张图标」，
        // 硬凑一张阶段图会得到错的图，这里直接指路，不瞎猜。
        // 只有种子/果实/黄金果实类才真的是分阶段作物贴图；别的类型即使 asset_name
        // 长得像 Crop_N（例如头像框 2101 也写着 Crop_2101），也只报「没找到」。
        const type = Number(target.meta.type || 0);
        const crop = /^Crop_\d+$/.test(String(target.meta.asset_name || '').trim()) && [5, 6, 17].includes(type);
        results.push({
            id,
            ok: false,
            reason: crop
                ? `${target.meta.name || ''} 是作物分阶段资源（${target.meta.asset_name}），用 tools/fetch-crop-phases.js ${target.meta.asset_name} <输出目录>`
                : '所有 bundle 都没找到对应资源',
        });
    }

    const done = results.filter(row => row.ok);
    const failed = results.filter(row => !row.ok);
    for (const row of done) {
        console.log(`✅ ${row.id} ${row.name}  ${row.size} B  sha256=${row.sha}  <- ${row.bundle}:${row.assetPath}`);
    }
    for (const row of failed) {
        console.log(`❌ ${row.id}  ${row.reason}`);
    }
    console.log(`—— 成功 ${done.length} / 失败 ${failed.length} ——`);
    if (failed.length) process.exitCode = 1;
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });

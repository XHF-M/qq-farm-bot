'use strict';

/**
 * 下载餐厅菜品 / 家具图标到 web/public/restaurant-assets/。
 *
 * 图标来自游戏 CDN 的两个 Cocos bundle（清单是 bundle 的 config.json）：
 *   food      → 菜品贴图 texure/main/<cuisine>/dish_<n>_<variant>
 *               餐厅配置 dishes[].icon = "main/<cuisine>/dish_<n>_<variant>"
 *               以及配料图 texure/shicai/food_<n>（配置 ingredients[].icon 里 texure/ 开头的那些）
 *   furniture → 家具图标 icon/<skinId>
 *
 * CDN native 路径要的是「虚线 UUID」：bundle 清单里 uuid 是 22 位压缩形式，
 * 前 2 位是 hex，其后每 2 位 base64 解 3 位 hex，拼成 8-4-4-4-12 即可；
 * hash 在 versions.native 的 [索引, hash] 成对数组里，索引与 paths / uuids 的 key 一致。
 *
 * 用法：
 *   node tools/download-restaurant-assets.js \
 *     --food-manifest .capture/cfg-food.json \
 *     --furniture-manifest .capture/cfg-furniture.json
 *
 * 参数：
 *   --output <dir>     默认 web/public/restaurant-assets
 *   --force            已存在的文件也重新下载
 *   --only dishes|ingredients|furniture
 */

const fs = require('node:fs');
const path = require('node:path');
const https = require('node:https');

const CDN_BASE = 'https://cdn-resource.nqf.qq.com/release/remote';
const DEFAULT_OUTPUT = path.join(__dirname, '..', 'web', 'public', 'restaurant-assets');
const CATALOG_FILE = path.join(__dirname, '..', 'core', 'src', 'activity-data', 'restaurant-2026122801.json');
const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const CONCURRENCY = 6;

function parseArgs(argv) {
    const options = {
        foodManifest: path.join(__dirname, '..', '.capture', 'cfg-food.json'),
        furnitureManifest: path.join(__dirname, '..', '.capture', 'cfg-furniture.json'),
        output: DEFAULT_OUTPUT,
        force: false,
        only: '',
    };
    for (let i = 0; i < argv.length; i += 1) {
        const arg = argv[i];
        if (arg === '--force') { options.force = true; continue; }
        if (!arg.startsWith('--')) throw new Error(`未知参数: ${arg}`);
        const value = argv[i + 1];
        if (value === undefined) throw new Error(`参数 ${arg} 缺少值`);
        i += 1;
        if (arg === '--food-manifest') options.foodManifest = path.resolve(value);
        else if (arg === '--furniture-manifest') options.furnitureManifest = path.resolve(value);
        else if (arg === '--output') options.output = path.resolve(value);
        else if (arg === '--only') options.only = value;
        else throw new Error(`未知参数: ${arg}`);
    }
    return options;
}

/** 22 位压缩 uuid → 8-4-4-4-12 虚线 uuid。 */
function decompressUuid(uuid) {
    const value = String(uuid || '');
    if (value.length !== 22) return value;
    let hex = value.slice(0, 2);
    for (let i = 2; i < 22; i += 2) {
        const lhs = BASE64_ALPHABET.indexOf(value[i]);
        const rhs = BASE64_ALPHABET.indexOf(value[i + 1]);
        if (lhs < 0 || rhs < 0) return value;
        hex += ((lhs << 6) | rhs).toString(16).padStart(3, '0');
    }
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** 把 bundle 清单整理成 path → CDN 地址。 */
function buildUrlIndex(manifest, bundleName) {
    const paths = manifest.paths || {};
    const uuids = manifest.uuids || [];
    const native = (manifest.versions && manifest.versions.native) || [];
    const hashes = new Map();
    for (let i = 0; i < native.length; i += 2) hashes.set(String(native[i]), native[i + 1]);
    const index = new Map();
    for (const [key, row] of Object.entries(paths)) {
        const resourcePath = Array.isArray(row) ? row[0] : '';
        const uuid = decompressUuid(uuids[Number(key)]);
        const hash = hashes.get(String(key));
        if (!resourcePath || !uuid || !hash) continue;
        index.set(resourcePath, `${CDN_BASE}/${bundleName}/native/${uuid.slice(0, 2)}/${uuid}.${hash}.png`);
    }
    return index;
}

function fetchBuffer(url, redirects = 0) {
    return new Promise((resolve, reject) => {
        if (redirects > 5) return reject(new Error('重定向过多'));
        const request = https.get(url, { headers: { 'User-Agent': 'Mozilla/5.0' }, timeout: 20000 }, (res) => {
            if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
                res.resume();
                const next = new URL(res.headers.location, url).href;
                fetchBuffer(next, redirects + 1).then(resolve, reject);
                return;
            }
            if (res.statusCode !== 200) {
                res.resume();
                reject(new Error(`HTTP ${res.statusCode}`));
                return;
            }
            const chunks = [];
            res.on('data', chunk => chunks.push(chunk));
            res.on('end', () => resolve(Buffer.concat(chunks)));
            res.on('error', reject);
        });
        request.on('error', reject);
        request.on('timeout', () => request.destroy(new Error('timeout')));
    });
}

function buildTasks(options) {
    const catalog = JSON.parse(fs.readFileSync(CATALOG_FILE, 'utf8'));
    const tasks = [];

    const only = String(options.only || '');
    const wantDishes = !only || only === 'dishes';
    const wantIngredients = !only || only === 'ingredients';

    if (wantDishes || wantIngredients) {
        const manifest = JSON.parse(fs.readFileSync(options.foodManifest, 'utf8'));
        const index = buildUrlIndex(manifest, 'food');

        if (wantDishes) {
            const missing = [];
            for (const dish of catalog.dishes || []) {
                const iconPath = `texure/${String(dish.icon || '').replace(/^\/+/, '')}`;
                const url = index.get(iconPath);
                if (!url) { missing.push(`${dish.dishId}(${iconPath})`); continue; }
                tasks.push({ url, out: path.join(options.output, 'dishes', `${dish.dishId}.png`), label: `dish ${dish.dishId}` });
            }
            if (missing.length) console.warn(`[food] 清单里找不到 ${missing.length} 个菜品图标，例如: ${missing.slice(0, 5).join(', ')}`);
        }

        if (wantIngredients) {
            const missing = [];
            for (const item of catalog.ingredients || []) {
                // 食材图标来源有三类：
                //   texure/shicai/...  辅料（花椒/豆瓣酱…）→ food bundle，这里下载
                //   model/v4/Crop_*    作物 → 前端直接取 /game-config/seed_images_named/seed_images/<id>.png
                //   texture/...        牧场产物 → 同上（本地已有）
                const icon = String(item.icon || '').replace(/^\/+/, '');
                if (!icon.startsWith('texure/')) continue;
                const resourcePath = icon.replace(/\/spriteFrame$/, '');
                const url = index.get(resourcePath);
                if (!url) { missing.push(`${item.ingredientId}(${resourcePath})`); continue; }
                tasks.push({
                    url,
                    out: path.join(options.output, 'ingredients', `${item.ingredientId}.png`),
                    label: `ingredient ${item.ingredientId}`,
                });
            }
            if (missing.length) console.warn(`[food] 清单里找不到 ${missing.length} 个配料图标，例如: ${missing.slice(0, 5).join(', ')}`);
        }
    }

    if (!only || only === 'furniture') {
        const manifest = JSON.parse(fs.readFileSync(options.furnitureManifest, 'utf8'));
        const index = buildUrlIndex(manifest, 'furniture');
        for (const [resourcePath, url] of index.entries()) {
            const match = /^icon\/(.+)$/.exec(resourcePath);
            if (!match) continue;
            tasks.push({ url, out: path.join(options.output, 'furniture', `${match[1]}.png`), label: `furniture ${match[1]}` });
        }
    }
    return tasks;
}

async function runPool(tasks, options) {
    let cursor = 0;
    let downloaded = 0;
    let skipped = 0;
    const failures = [];

    async function worker() {
        while (cursor < tasks.length) {
            const task = tasks[cursor];
            cursor += 1;
            if (!options.force && fs.existsSync(task.out)) { skipped += 1; continue; }
            try {
                const buffer = await fetchBuffer(task.url);
                fs.mkdirSync(path.dirname(task.out), { recursive: true });
                fs.writeFileSync(task.out, buffer);
                downloaded += 1;
            } catch (error) {
                failures.push(`${task.label}: ${error.message}`);
            }
        }
    }

    await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));
    return { downloaded, skipped, failures };
}

(async () => {
    const options = parseArgs(process.argv.slice(2));
    const tasks = buildTasks(options);
    console.log(`待处理 ${tasks.length} 个图标 → ${options.output}`);
    const result = await runPool(tasks, options);
    console.log(`完成：下载 ${result.downloaded}，跳过 ${result.skipped}，失败 ${result.failures.length}`);
    if (result.failures.length) {
        for (const line of result.failures.slice(0, 20)) console.error(`  FAIL ${line}`);
        process.exit(1);
    }
})().catch((error) => {
    console.error(error && error.stack ? error.stack : error);
    process.exit(1);
});

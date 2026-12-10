const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.resolve(__dirname, '..');
const src = fs.readFileSync(path.join(root, 'src/services/ranch/daily-benefit.ts'), 'utf8');

test('每日福利 buyCan 不再写死旧商品 ID', () => {
    const claim = src.slice(src.indexOf('async function claim'));
    assert.ok(!claim.includes('goods_id: LEGACY_GOODS_ID'), 'buyCan 仍写死旧 ID');
    assert.ok(claim.includes('goods_id: goodsId'), 'buyCan 应使用识别到的商品 ID');
});

test('旧 ID 优先 + 免费/每日限购1/普通罐头奖励兜底识别', () => {
    assert.ok(src.includes('quantity(entry.goods_id) === LEGACY_GOODS_ID'), '缺少旧 ID 优先匹配');
    assert.ok(src.includes('quantity(item.id) === CAN_ITEM_ID'), '缺少罐头奖励识别');
    assert.ok(src.includes('limit.limit_type !== 1'), '缺少每日限购校验');
    assert.ok(src.includes("BigInt(quantity(entry.price.count)) !== 0n"), '缺少免费价格校验');
});

test('领取成功后缓存标记为已领且不可再领', () => {
    assert.ok(src.includes('claimed: true, available: false'), '领取后未锁定当日状态');
});

test('is_available=false 不再把已领福利误判成未找到', () => {
    // 服务端在每日福利领过后会把 is_available 置 false（实测 id=2013 的 80021×5 商品），
    // 若仍用它做硬过滤会把"今日已领"识别成 reason=none。
    const pickGift = src.slice(src.indexOf('function pickGift'), src.indexOf('async function read'));
    assert.ok(!pickGift.includes('entry.is_available'), '商品识别仍把 is_available 当硬过滤');
    assert.ok(!pickGift.includes('good.is_available'), '可用判定仍把 is_available 当硬条件');
    assert.ok(src.includes('function isClaimedToday'), '缺少独立的已领判定');
    assert.ok(src.includes('BigInt(quantity(limit.bought_count)) >= 1n'), '已领仍不看 bought_count');
});

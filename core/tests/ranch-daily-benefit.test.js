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

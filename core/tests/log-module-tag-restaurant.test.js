const test = require('node:test');
const assert = require('node:assert/strict');

const { setLogHook, log } = require('../dist/utils/utils');

/**
 * F-34：日志模块标签补餐厅/活动/宠物/好友。
 *
 * 背景（上游 muyuewang/qq-farm-bot-404 6eade882）：
 * 业务侧早就已经在用 `log('餐厅', ...)` / `log('活动', ...)` 这类中文 tag，
 * 也有地方直接传 `{ module: 'restaurant' }`。但 utils.ts 的
 * `inferModuleFromTag` / `resolveModuleTag` 两张表都没有这些键，
 * 于是 infer 一步先退化成 system，resolve 一步再显示成「系统」——
 * 面板日志里餐厅/活动/宠物的记录全被归到「系统」，按模块筛选也筛不出来。
 */
function capture(run) {
  const seen = [];
  setLogHook((tag, msg, isWarn, meta) => {
    seen.push({ tag, msg, isWarn, meta });
  });
  try {
    run();
  } finally {
    // 摘掉 hook，避免影响同进程后续用例。
    setLogHook(() => {});
  }
  return seen;
}

test('中文 tag 能推导出餐厅/活动/宠物/好友模块，不再退化成系统', () => {
  const seen = capture(() => {
    log('餐厅', '菜谱研发完成');
    log('活动', '琼酿换万金自动完成');
    log('宠物', '游历结算已领取');
    log('好友', '好友巡查完成');
  });

  assert.deepEqual(seen.map(x => x.tag), ['餐厅', '活动', '宠物', '好友']);
  assert.deepEqual(seen.map(x => x.meta.module), ['restaurant', 'activity', 'pet', 'friend']);
});

test('显式 module 名走 moduleMap：restaurant / activity / pet / dog / close-friend', () => {
  const seen = capture(() => {
    log('餐厅', 'a', { module: 'restaurant' });
    log('活动', 'b', { module: 'activity' });
    log('宠物', 'c', { module: 'pet' });
    log('宠物', 'd', { module: 'dog' });
    log('密友', 'e', { module: 'close-friend' });
  });

  assert.deepEqual(seen.map(x => x.tag), ['餐厅', '活动', '宠物', '宠物', '好友']);
  assert.deepEqual(seen.map(x => x.meta.module), ['restaurant', 'activity', 'pet', 'dog', 'close-friend']);
});

test('原有模块标签不受影响（农场/牧场/仓库/任务/系统）', () => {
  const seen = capture(() => {
    log('农场', 'a');
    log('牧场', 'b');
    log('仓库', 'c');
    log('任务', 'd');
    log('系统', 'e');
    log('错误', 'f');
  });

  assert.deepEqual(seen.map(x => x.tag), ['农场', '牧场', '仓库', '任务', '系统', '系统']);
});

test('未登记的 tag 仍按系统兜底', () => {
  const seen = capture(() => {
    log('随便什么', 'a');
  });

  assert.equal(seen[0].tag, '系统');
  assert.equal(seen[0].meta.module, 'system');
});

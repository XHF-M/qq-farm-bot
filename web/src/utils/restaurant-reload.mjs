/**
 * 餐厅面板 load() 的并发闸门（F-62）。
 *
 * 面板里 `pendingAction` 一起就 `busy=true`，而动作的收尾一步恰恰是「重读一次状态」——
 * 之前闸门只看 busy，于是动作成功后的 load() 被自己挡掉，界面只剩一条 toast，
 * 数字和按钮状态都不动（用户报的「点清理只弹提示」）。收尾重读必须能穿过走。
 */
export function shouldRunRestaurantLoad({ busy, loading, afterAction } = {}) {
  if (loading)
    return false
  if (busy && afterAction !== true)
    return false
  return true
}

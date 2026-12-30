/**
 * 餐厅面板请求的排队/超时口径（F-43）。
 *
 * 后端餐厅读写都要先进 `restaurant.scene` 互斥队列（切换场景期间不能并发），
 * 后台自动化在跑时一次查询可能排在几十秒之后：
 * - 主进程给 `getRestaurant*` 30s 排队预算，过期出队抛 `AUTOMATION_QUEUE_TIMEOUT`；
 * - worker-manager 给 `getRestaurant*` 50s 调用超时，写操作仍是默认 10s。
 *
 * 所以前端不能再用 axios 默认 10s：那会先于后端 abort，表现成「网络错误 / 一直转圈」，
 * 而写操作其实还在后台队列里，用户重试就会重复提交。
 */

/** 与后端 50s 调用超时对齐，并留出传输余量。 */
export const RESTAURANT_QUEUE_TIMEOUT_MS = 55000

/** 后端排队超时的可读文案（与 automation-lock 的错误语义一致）。 */
export const QUEUE_TIMEOUT_NOTICE = '后台任务繁忙，排队超时，请稍后重试'

/** 前端自己的 timeout 触发时的可读文案。 */
export const READ_TIMEOUT_NOTICE = '餐厅数据读取超时，请稍后重试'

/**
 * 餐厅面板请求的超时时间。
 * GET/POST 到 /api/restaurant 都要排队，都按队列预算走；其它请求返回 undefined 交给 axios 默认值。
 * @param {string | undefined} method
 * @param {string} path
 * @returns {number | undefined}
 */
export function restaurantRequestTimeout(method, path) {
  const verb = String(method || 'get').toLowerCase()
  if (verb !== 'get' && verb !== 'post') return undefined
  return String(path || '').startsWith('/api/restaurant') ? RESTAURANT_QUEUE_TIMEOUT_MS : undefined
}

/** @param {any} error @returns {string} */
function errorText(error) {
  if (typeof error === 'string') return error
  const message = error?.message
  return typeof message === 'string' ? message : ''
}

/**
 * 是否是「排队超时」这一类错误（含 worker 侧的 API Timeout）。
 * @param {any} error
 * @returns {boolean}
 */
export function isQueueTimeoutError(error) {
  if (!error) return false
  if (error.code === 'AUTOMATION_QUEUE_TIMEOUT') return true
  const text = errorText(error)
  return /排队超时/.test(text) || /^API Timeout$/.test(text) || /^timeout of \d+ms exceeded$/.test(text)
}

/**
 * 是否值得在报错后再读一次状态：超时时后端可能已经把动作执行完了，
 * 不重读的话面板会停在过期快照上，用户再点一次就重复提交。
 * @param {any} error
 * @returns {boolean}
 */
export function shouldReloadAfterError(error) {
  return isQueueTimeoutError(error)
}

/**
 * 把餐厅请求的错误翻成给人看的一句话。
 * @param {any} error
 * @param {string} [fallback]
 * @returns {string}
 */
export function restaurantErrorText(error, fallback = '读取餐厅失败') {
  const text = errorText(error)
  if (/排队超时|^API Timeout$/.test(text) || error?.code === 'AUTOMATION_QUEUE_TIMEOUT') return QUEUE_TIMEOUT_NOTICE
  if (error?.code === 'ECONNABORTED' || /^timeout of \d+ms exceeded$/.test(text)) return READ_TIMEOUT_NOTICE
  return text.trim() || fallback
}

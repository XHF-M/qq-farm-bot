/** 餐厅面板请求的排队/超时口径（F-43）。 */

/** 与后端 50s 调用超时对齐，并留出传输余量。 */
export declare const RESTAURANT_QUEUE_TIMEOUT_MS: number

/** 后端排队超时的可读文案。 */
export declare const QUEUE_TIMEOUT_NOTICE: string

/** 前端 timeout 触发时的可读文案。 */
export declare const READ_TIMEOUT_NOTICE: string

/** GET/POST 到 /api/restaurant 都按队列预算走，其它请求返回 undefined。 */
export declare function restaurantRequestTimeout(method: string | undefined, path: string): number | undefined

/** 是否是排队超时这一类错误（含 worker 侧 API Timeout）。 */
export declare function isQueueTimeoutError(error: unknown): boolean

/** 超时后后端可能已执行动作，需要重读状态。 */
export declare function shouldReloadAfterError(error: unknown): boolean

/** 把餐厅请求的错误翻成给人看的一句话。 */
export declare function restaurantErrorText(error: unknown, fallback?: string): string

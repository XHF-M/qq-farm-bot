/** 可招岗位：1=厨师 2=服务员 3=保安。 */
export const HIRE_ROLE_OPTIONS: number[]

/** 岗位中文名。 */
export const HIRE_ROLE_LABELS: Record<number, string>

/** 雇佣时长档位：6 / 12 / 24 小时。 */
export const HIRE_HOURS_OPTIONS: number[]

/** 单次工资上限最大值（美食金币）。 */
export const HIRE_LIMIT_MAX: number

export const HIRE_ROLES_DEFAULT: number[]
export const HIRE_HOURS_DEFAULT: number
export const HIRE_LIMIT_DEFAULT: number

/** 归一化岗位列表：只留 1/2/3、去重升序；非法或空回落 [1,2,3]。 */
export function normalizeHireRoles(value: unknown): number[]

/** 归一化雇佣时长：只认 6/12/24，其他回落 6。 */
export function normalizeHireHours(value: unknown): number

/** 归一化单次工资上限：非负整数，0=不限，上限 1000 万。 */
export function normalizeHireLimit(value: unknown): number

/** 两份岗位列表归一化后是否等价。 */
export function isHireRolesEqual(draft: unknown, saved: unknown): boolean

/** 候选在某个时长档（6/12/24 小时）下的雇佣代价；没有这一档返回 null。 */
export function hireCostForHours(
  candidate: {
    hireCost?: { itemId?: string, count?: string } | null
    hireCosts?: Array<{ hireSec?: number, itemId?: string, count?: string }>
    hireSec?: number
  } | null | undefined,
  hours: unknown,
): { itemId: string, count: string } | null

/** 雇用弹窗默认时长：按候选主档的 6/12/24 小时，认不出回落 6。 */
export function defaultHireHours(candidate: { hireSec?: number } | null | undefined): number

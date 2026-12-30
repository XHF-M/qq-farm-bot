export declare const RESTOCK_THRESHOLD_KEY: 'restaurant_restock_threshold_percent'
export declare const RESTOCK_THRESHOLD_MIN: number
export declare const RESTOCK_THRESHOLD_MAX: number
export declare const RESTOCK_THRESHOLD_DEFAULT: number
export declare function clampRestockThreshold(value: unknown): number
export declare function restockThresholdSaved(automation: Record<string, any> | null | undefined, expected: unknown): boolean

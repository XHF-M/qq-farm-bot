export declare function sameDraftValue(a: unknown, b: unknown): boolean
export declare function countDraftChanges(draft: unknown, saved: unknown): number
export declare function parseDraftSnapshot(raw: string | null | undefined): Record<string, unknown>
export declare function countChangesFromSnapshot(draft: unknown, snapshot: string | null | undefined): number

export interface OpeningTaskDayGroup {
  key: string
  day: number
  label: string
  complete: boolean
  total: number
  claimedCount: number
  claimableCount: number
  tasks: any[]
}

export declare function groupOpeningTasksByDay(tasks: any[] | null | undefined): OpeningTaskDayGroup[]

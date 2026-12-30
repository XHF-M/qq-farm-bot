import { ref } from 'vue'

/** 与 router/menu.ts 的 GameSpaceKey 保持一致：农场 / 牧场 / 餐厅三个并列空间。 */
export type GameSpace = 'farm' | 'ranch' | 'restaurant'

export interface SpaceTransitionState {
  target: GameSpace
  phase: 'leave' | 'hold' | 'enter'
}

export const SPACE_LEAVE_MS = 160
export const SPACE_ENTER_MS = 240
export const SPACE_TRANSITION_STYLE = {
  '--space-leave-duration': `${SPACE_LEAVE_MS}ms`,
  '--space-enter-duration': `${SPACE_ENTER_MS}ms`,
}

export const spaceTransition = ref<SpaceTransitionState | null>(null)

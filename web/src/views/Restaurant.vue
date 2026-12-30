<script setup lang="ts">
/**
 * 餐厅（常驻玩法）页面。
 *
 * 和牧场一样是独立的「全局场景」（3），所以走独立路由 /restaurant/*，
 * 不挂在活动中心的 gameplay 列表里。分区由侧栏菜单决定（路由 meta.restaurantSection），
 * 具体内容全在 RestaurantPanel；概览分区下方挂运行日志，跟牧场概览一致。
 */
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import type { RestaurantSection } from '@/router/menu'
import RestaurantPanel from '@/components/restaurant/RestaurantPanel.vue'
import RunLogCard from '@/components/RunLogCard.vue'

const route = useRoute()
const section = computed<RestaurantSection>(() => (route.meta.restaurantSection as RestaurantSection) || 'overview')
</script>

<template>
  <div class="restaurant-page">
    <RestaurantPanel :section="section">
      <!-- 概览的日志通过插槽进入概览主体，与出餐口同行、放在左侧 -->
      <template v-if="section === 'overview'" #overview-log>
        <RunLogCard module="restaurant" />
      </template>
    </RestaurantPanel>
  </div>
</template>

<style scoped>
.restaurant-page {
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-height: 0;
}
</style>

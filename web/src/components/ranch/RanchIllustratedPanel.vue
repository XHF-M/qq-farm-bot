<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { useRanchActions, useRanchLoader } from '@/components/ranch/ranch-shared'
import { useRanchStore } from '@/stores/ranch'
import RanchIllustratedCore from './RanchIllustratedCore.vue'

const { state } = storeToRefs(useRanchStore())
const actions = useRanchActions()
useRanchLoader('illustrated')

function onRequest(payload: { action: string; input?: Record<string, unknown> }) {
  void actions.request(payload.action, payload.input || {})
}
</script>

<template>
  <RanchIllustratedCore :state="state" @request="onRequest" />
</template>

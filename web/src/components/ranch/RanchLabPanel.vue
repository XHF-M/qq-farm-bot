<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { useRanchActions, useRanchLoader } from '@/components/ranch/ranch-shared'
import { useRanchStore } from '@/stores/ranch'
import RanchLabCore from './RanchLabCore.vue'

const { state } = storeToRefs(useRanchStore())
const actions = useRanchActions()
const { refresh } = useRanchLoader('lab')

function onRequest(payload: { action: string; input?: Record<string, unknown> }) {
  void actions.request(payload.action, payload.input || {})
}
</script>

<template>
  <RanchLabCore :state="state" @request="onRequest" @refresh="refresh" />
</template>

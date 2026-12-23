import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import type { PetShopOffer, PetShopState } from '@/utils/pet-shop'

export interface PetInfo {
  id: number
  name: string
  image: string
  rarity: number
  rarityLabel: string
  skills: PetSkillInfo[]
  skillDescription: string
  obtainCondition: string
  price: number
  level: number
  status: number
  owned: boolean
  activatable: boolean
  active: boolean
}

export interface PetSkillInfo {
  skillId?: number
  name: string
  description: string
  triggerRate?: number
  dailyLimit?: number
  usedCount?: number
  remainingCount?: number
  source: 'game-config' | 'client-static'
}

export interface DogFoodInfo {
  id: number
  name: string
  image: string
  duration: number
  count: number
}

export interface PetSnapshot {
  dogs: PetInfo[]
  foods: DogFoodInfo[]
  protectDuration: number
  maxProtectDuration: number
  remainingDuration: number
  pendingGiftCount: number
  activeDogId: number
  activeControlSupported: boolean
  guardianRecordsSupported: boolean
  skillCatalog: {
    source: 'client-static'
    requestVerified: boolean
    requestMethod: null
    skillsByPetId: Record<number, PetSkillInfo[]>
  }
}

export interface PetProtectLog {
  id: string
  friendGid: number
  friendName: string
  friendAvatar: string
  timestamp: number
  stolenCount: number
  protectedGold: number
  dogId: number
  dogName: string
}

export const usePetStore = defineStore('pet', () => {
  const snapshot = ref<PetSnapshot | null>(null)
  const loading = ref(false)
  const usingFood = ref(false)
  const operatingDogId = ref(0)
  const protectLogs = ref<PetProtectLog[]>([])
  const protectLogsTotal = ref(0)
  const protectLogsLoading = ref(false)
  const claimingGifts = ref(false)
  const giftError = ref('')
  const error = ref('')
  const accountId = ref('')
  const petShop = ref<PetShopState>({ shopId: 3, offers: [], currencies: [] })
  const petShopLoading = ref(false)
  const petShopError = ref('')
  const buyingDogId = ref(0)
  let requestSequence = 0
  let giftRequestSequence = 0
  let petShopSequence = 0
  let petShopAccountId = ''

  const dogs = computed(() => snapshot.value?.dogs || [])
  const foods = computed(() => snapshot.value?.foods || [])
  const activeDog = computed(() => dogs.value.find(dog => dog.active) || null)

  function clear() {
    requestSequence++
    giftRequestSequence++
    snapshot.value = null
    loading.value = false
    usingFood.value = false
    operatingDogId.value = 0
    protectLogs.value = []
    protectLogsTotal.value = 0
    protectLogsLoading.value = false
    claimingGifts.value = false
    giftError.value = ''
    error.value = ''
    accountId.value = ''
    petShopSequence++
    petShopAccountId = ''
    petShop.value = { shopId: 3, offers: [], currencies: [] }
    petShopLoading.value = false
    petShopError.value = ''
    buyingDogId.value = 0
  }

  async function fetchProtectLogs(requestedAccountId: string) {
    const id = String(requestedAccountId || '').trim()
    if (!id || protectLogsLoading.value)
      return false
    protectLogsLoading.value = true
    error.value = ''
    try {
      const res = await api.get('/api/pets/protect-logs', {
        headers: { 'x-account-id': id },
        skipErrorToast: true,
      } as any)
      if (!res.data?.ok) {
        error.value = getApiErrorMessage(res.data, '获取守护记录失败')
        return false
      }
      if (accountId.value === id) {
        protectLogs.value = (res.data.data?.logs || []) as PetProtectLog[]
        protectLogsTotal.value = Number(res.data.data?.total || protectLogs.value.length)
      }
      return true
    }
    catch (cause: any) {
      error.value = getApiErrorMessage(cause, '获取守护记录失败')
      return false
    }
    finally {
      protectLogsLoading.value = false
    }
  }

  async function fetchPetInfo(requestedAccountId: string) {
    const id = String(requestedAccountId || '').trim()
    if (!id)
      return false

    const sequence = ++requestSequence
    accountId.value = id
    loading.value = true
    giftError.value = ''
    error.value = ''
    try {
      const res = await api.get('/api/pets', {
        headers: { 'x-account-id': id },
        skipErrorToast: true,
      } as any)
      if (sequence !== requestSequence || accountId.value !== id)
        return false
      if (!res.data?.ok) {
        error.value = getApiErrorMessage(res.data, '无法读取宠物信息')
        return false
      }
      snapshot.value = res.data.data as PetSnapshot
      return true
    }
    catch (cause: any) {
      if (sequence !== requestSequence || accountId.value !== id)
        return false
      error.value = getApiErrorMessage(cause, '无法读取宠物信息')
      return false
    }
    finally {
      if (sequence === requestSequence && accountId.value === id)
        loading.value = false
    }
  }

  async function claimDogSkillGifts(requestedAccountId: string) {
    const id = String(requestedAccountId || '').trim()
    if (!id || claimingGifts.value)
      return null

    const sequence = ++giftRequestSequence
    claimingGifts.value = true
    giftError.value = ''
    try {
      const res = await api.post('/api/dog/skill-gifts/claim', {}, {
        headers: { 'x-account-id': id },
        skipErrorToast: true,
      } as any)
      if (!res.data?.ok || res.data?.data?.error) {
        if (sequence === giftRequestSequence && accountId.value === id)
          giftError.value = getApiErrorMessage(res.data?.data?.error ? res.data.data : res.data, '拾取礼包失败')
        return null
      }

      const data = res.data.data || {}
      if (sequence !== giftRequestSequence || accountId.value !== id)
        return null
      if (snapshot.value) {
        snapshot.value = {
          ...snapshot.value,
          pendingGiftCount: Math.max(0, Number(data.pending || 0)),
        }
      }
      return data
    }
    catch (cause: any) {
      if (sequence === giftRequestSequence && accountId.value === id)
        giftError.value = getApiErrorMessage(cause, '拾取礼包失败')
      return null
    }
    finally {
      if (sequence === giftRequestSequence)
        claimingGifts.value = false
    }
  }

  async function useDogFood(requestedAccountId: string, itemId: number, count = 1, uid = 0) {
    const id = String(requestedAccountId || '').trim()
    if (!id || usingFood.value)
      return null

    usingFood.value = true
    error.value = ''
    try {
      const res = await api.post('/api/pets/food/use', { itemId, count, uid }, {
        headers: { 'x-account-id': id },
        skipErrorToast: true,
      } as any)
      if (!res.data?.ok) {
        error.value = getApiErrorMessage(res.data, '使用狗粮失败')
        return null
      }
      if (accountId.value === id && res.data?.data)
        snapshot.value = res.data.data as PetSnapshot
      return res.data.data
    }
    catch (cause: any) {
      error.value = getApiErrorMessage(cause, '使用狗粮失败')
      return null
    }
    finally {
      usingFood.value = false
    }
  }

  async function activateDog(requestedAccountId: string, dogId: number) {
    const id = String(requestedAccountId || '').trim()
    if (!id || operatingDogId.value)
      return null
    operatingDogId.value = dogId
    error.value = ''
    try {
      const res = await api.post('/api/pets/activate', { dogId }, { headers: { 'x-account-id': id }, skipErrorToast: true } as any)
      if (!res.data?.ok) {
        error.value = getApiErrorMessage(res.data, '宠物激活失败')
        return null
      }
      if (accountId.value === id)
        snapshot.value = res.data.data as PetSnapshot
      return res.data.data
    }
    catch (cause: any) {
      error.value = getApiErrorMessage(cause, '宠物激活失败')
      return null
    }
    finally {
      operatingDogId.value = 0
    }
  }

  async function deployDog(requestedAccountId: string, dogId: number) {
    const id = String(requestedAccountId || '').trim()
    if (!id || operatingDogId.value)
      return null
    operatingDogId.value = dogId
    error.value = ''
    try {
      const res = await api.post('/api/pets/deploy', { dogId }, { headers: { 'x-account-id': id }, skipErrorToast: true } as any)
      if (!res.data?.ok) {
        error.value = getApiErrorMessage(res.data, '宠物上场失败')
        return null
      }
      if (accountId.value === id)
        snapshot.value = res.data.data as PetSnapshot
      return res.data.data
    }
    catch (cause: any) {
      error.value = getApiErrorMessage(cause, '宠物上场失败')
      return null
    }
    finally {
      operatingDogId.value = 0
    }
  }

  async function withdrawDog(requestedAccountId: string, dogId: number) {
    const id = String(requestedAccountId || '').trim()
    if (!id || operatingDogId.value)
      return null
    operatingDogId.value = dogId
    error.value = ''
    try {
      const res = await api.post('/api/pets/withdraw', {}, { headers: { 'x-account-id': id }, skipErrorToast: true } as any)
      if (!res.data?.ok) {
        error.value = getApiErrorMessage(res.data, '宠物收回失败')
        return null
      }
      if (accountId.value === id)
        snapshot.value = res.data.data as PetSnapshot
      return res.data.data
    }
    catch (cause: any) {
      error.value = getApiErrorMessage(cause, '宠物收回失败')
      return null
    }
    finally {
      operatingDogId.value = 0
    }
  }

  /** 宠物商店里金币 / 金豆豆的宠物卡报价与余额；只读，不参与自动购买。 */
  async function fetchPetShop(requestedAccountId: string) {
    const id = String(requestedAccountId || '').trim()
    if (!id)
      return null
    const sequence = ++petShopSequence
    if (petShopAccountId !== id) {
      petShopAccountId = id
      petShop.value = { shopId: 3, offers: [], currencies: [] }
    }
    petShopLoading.value = true
    petShopError.value = ''
    try {
      const res = await api.get('/api/pets/shop', {
        headers: { 'x-account-id': id },
        skipErrorToast: true,
      } as any)
      if (sequence !== petShopSequence || petShopAccountId !== id)
        return null
      if (!res.data?.ok) {
        petShopError.value = getApiErrorMessage(res.data, '获取宠物商店失败')
        return null
      }
      petShop.value = {
        shopId: Number(res.data.data?.shopId) || 3,
        offers: Array.isArray(res.data.data?.offers) ? res.data.data.offers : [],
        currencies: Array.isArray(res.data.data?.currencies) ? res.data.data.currencies : [],
      }
      return petShop.value
    }
    catch (cause: any) {
      if (sequence === petShopSequence && petShopAccountId === id)
        petShopError.value = getApiErrorMessage(cause, '获取宠物商店失败')
      return null
    }
    finally {
      if (sequence === petShopSequence)
        petShopLoading.value = false
    }
  }

  /** 购买宠物卡（只买卡，不自动激活）；成功后刷新图鉴与商店。 */
  async function purchasePet(requestedAccountId: string, offer: PetShopOffer) {
    const id = String(requestedAccountId || '').trim()
    if (!id)
      throw new Error('请先选择账号')
    if (buyingDogId.value || operatingDogId.value)
      throw new Error('操作正在进行，请稍候')
    buyingDogId.value = Number(offer.dogId) || 0
    try {
      const res = await api.post('/api/pets/purchase', {
        dogId: offer.dogId,
        goodsId: offer.goodsId,
        expectedPrice: offer.price,
      }, { headers: { 'x-account-id': id }, skipErrorToast: true } as any)
      if (!res.data?.ok)
        throw new Error(getApiErrorMessage(res.data, '购买失败'))
      // 购买已成功，刷新失败不回滚购买结果；页面保留成功提示，用户可手动刷新。
      await Promise.allSettled([fetchPetInfo(id), fetchPetShop(id)])
      return res.data.data
    }
    finally {
      buyingDogId.value = 0
    }
  }

  return {
    snapshot,
    dogs,
    foods,
    activeDog,
    loading,
    usingFood,
    operatingDogId,
    protectLogs,
    protectLogsTotal,
    protectLogsLoading,
    claimingGifts,
    giftError,
    error,
    accountId,
    petShop,
    petShopLoading,
    petShopError,
    buyingDogId,
    fetchPetInfo,
    fetchProtectLogs,
    fetchPetShop,
    purchasePet,
    claimDogSkillGifts,
    useDogFood,
    activateDog,
    deployDog,
    withdrawDog,
    clear,
  }
})

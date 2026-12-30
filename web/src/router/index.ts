import { useStorage } from '@vueuse/core'
import axios from 'axios'
import NProgress from 'nprogress'
import { createRouter, createWebHistory } from 'vue-router'
import { useAppUpdateStore } from '@/stores/app-update'
import { allMenuRoutes } from './menu'
import 'nprogress/nprogress.css'

NProgress.configure({ showSpinner: false })

type TokenCheckResult = 'valid' | 'unauthorized' | 'unavailable'

const adminToken = useStorage('admin_token', '')
let validatedToken = ''
let validatingPromise: Promise<TokenCheckResult> | null = null

async function ensureTokenValid(): Promise<TokenCheckResult> {
  const token = String(adminToken.value || '').trim()
  if (!token)
    return 'unauthorized'

  if (validatedToken && validatedToken === token)
    return 'valid'

  if (validatingPromise)
    return validatingPromise

  validatingPromise = axios.get('/api/auth/validate', {
    headers: { 'x-admin-token': token },
    timeout: 6000,
  }).then((res): TokenCheckResult => {
    const ok = !!(res.data && res.data.ok)
    if (ok) {
      validatedToken = token
      useAppUpdateStore().notifyBackendReachable()
      return 'valid'
    }
    return 'unauthorized'
  }).catch((err: any): TokenCheckResult => {
    const status = Number(err?.response?.status || 0)
    if (status === 401 || status === 403)
      return 'unauthorized'
    useAppUpdateStore().notifyBackendUnavailable()
    return 'unavailable'
  }).finally(() => {
    validatingPromise = null
  })

  return validatingPromise
}

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes: [
    {
      path: '/',
      component: () => import('@/layouts/DefaultLayout.vue'),
      children: allMenuRoutes.map(route => ({
        path: route.path,
        name: route.name,
        component: route.component,
        meta: route.meta,
      })),
    },
    {
      path: '/mystery-shop',
      name: 'mystery-shop',
      redirect: to => ({ name: 'game-mall', query: { ...to.query, tab: 'mystery' }, hash: to.hash }),
    },
    {
      path: '/login',
      name: 'login',
      component: () => import('@/views/Login.vue'),
    },
  ],
})

router.beforeEach(async (to, _from) => {
  NProgress.start()

  if (to.name === 'login') {
    if (!adminToken.value) {
      validatedToken = ''
      return true
    }
    const result = await ensureTokenValid()
    if (result === 'valid')
      return { name: 'dashboard' }
    if (result === 'unauthorized') {
      adminToken.value = ''
      validatedToken = ''
    }
    return true
  }

  if (!adminToken.value) {
    validatedToken = ''
    return { name: 'login' }
  }

  const result = await ensureTokenValid()
  if (result === 'unauthorized') {
    adminToken.value = ''
    validatedToken = ''
    return { name: 'login' }
  }

  return true
})

const routeChunkRetryKey = 'route-chunk-retried'
const routeChunkLoadError = /failed to fetch dynamically imported module|error loading dynamically imported module|importing a module script failed/i

router.afterEach((_to, _from, failure) => {
  NProgress.done()
  if (!failure) {
    try {
      window.sessionStorage.removeItem(routeChunkRetryKey)
    }
    catch {
      // 禁用会话存储时不会触发自动重载。
    }
  }
})

/** 发版后旧页面引用的分包已不存在时重载一次；返回是否已安排重载。 */
function reloadForStaleChunk(error: unknown, retryKey: string, targetPath?: string): boolean {
  if (!navigator.onLine || !routeChunkLoadError.test((error as any)?.message || ''))
    return false

  // 跨重载记录是否已重试；模块持续不可用时不循环刷新。
  try {
    if (window.sessionStorage.getItem(retryKey))
      return false
    window.sessionStorage.setItem(retryKey, '1')
  }
  catch {
    return false
  }

  const href = targetPath ? router.resolve(targetPath).href : ''
  const { pathname, search, hash } = window.location
  if (!href || href === `${pathname}${search}${hash}`)
    window.location.reload()
  else
    window.location.replace(href)
  return true
}

router.onError((error, to) => {
  NProgress.done()
  console.error(error)
  reloadForStaleChunk(error, routeChunkRetryKey, to.fullPath)
})

// 非路由懒加载的异步分包不经过 router.onError，这里由 Vite 的预加载失败事件兜底。
// 这类加载发生在导航成功之后，afterEach 会清掉路由重试标记，所以单独记一个本会话不清除的标记，避免循环重载。
const asyncChunkRetryKey = 'async-chunk-retried'
if (typeof window !== 'undefined') {
  window.addEventListener('vite:preloadError', (event: any) => {
    if (reloadForStaleChunk(event?.payload, asyncChunkRetryKey))
      event.preventDefault()
  })
}

export default router

// 覆盖 F-45（依据上游 6adeeb3b / 28ed21e7）：iOS Safari 可视视口与安全区适配。
//
// 这条链路任何一环断掉，iPhone 上都会退化成「整页可拖动 / 底部按钮被浏览器工具栏挡住 /
// 键盘弹起输入框跑出屏幕」，而桌面浏览器完全看不出来。所以用源码断言把契约钉住：
//   index.html(viewport-fit) → visual-viewport.ts(--vvh) → App.vue(外壳用 --vvh)
//   → style.css(body 固定 + 消息容器安全区) → 布局/侧栏/底部导航的安全区
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
// eslint-disable-next-line test/no-import-node-test
import test from 'node:test'

const read = relative => readFileSync(new URL(`../${relative}`, import.meta.url), 'utf8')

const INDEX = read('index.html')
/** 去掉 HTML 注释再断言：注释里会解释「为什么不加 user-scalable=no」，直接 grep 会误判成真的加了。 */
const INDEX_NO_COMMENTS = INDEX.replace(/<!--[\s\S]*?-->/g, '')
const APP = read('src/App.vue')
const STYLE = read('src/style.css')
const LAYOUT = read('src/layouts/DefaultLayout.vue')
const SIDEBAR = read('src/components/Sidebar.vue')
const BOTTOM_NAV = read('src/components/MobileBottomNav.vue')
const VIEWPORT_UTIL = read('src/utils/visual-viewport.ts')

test('index.html 打开 viewport-fit=cover，且不禁用用户缩放', () => {
  assert.match(INDEX_NO_COMMENTS, /name="viewport"/, 'index.html 必须有 viewport meta')
  assert.match(INDEX_NO_COMMENTS, /viewport-fit=cover/, 'env(safe-area-inset-*) 只有在 viewport-fit=cover 时才不是 0')
  assert.doesNotMatch(INDEX_NO_COMMENTS, /user-scalable\s*=\s*no/, '禁用缩放会让视力不佳的用户没法放大页面')
  assert.doesNotMatch(INDEX_NO_COMMENTS, /maximum-scale\s*=\s*1/, '同上：不要用 maximum-scale 锁死缩放')
})

test('visual-viewport.ts 把可视视口写到 html 变量上（Teleport 浮层才看得到）', () => {
  for (const name of ['getViewportMetrics', 'syncViewportVars', 'watchViewport'])
    assert.match(VIEWPORT_UTIL, new RegExp(`export function ${name}`), `缺少 ${name}`)

  // 变量必须写在 documentElement：弹层挂在 body 下，写在根容器上的变量它们继承不到
  assert.match(VIEWPORT_UTIL, /document\.documentElement\.style/, '变量要写 html 元素')
  for (const variable of ['--vvh', '--vvw', '--vv-top', '--vv-left'])
    assert.match(VIEWPORT_UTIL, new RegExp(`setProperty\\('${variable}'`), `应写入 ${variable}`)

  // 事件源要同时覆盖 visualViewport 与 window：iOS 上地址栏收放多数只触发前者
  assert.match(VIEWPORT_UTIL, /visualViewport/, '要监听 window.visualViewport')
  assert.match(VIEWPORT_UTIL, /orientationchange/, '旋转屏幕在部分 iOS 版本只触发 orientationchange')
})

test('App.vue 外壳按可视视口定高，并负责挂载/卸载监听', () => {
  assert.match(APP, /import \{ watchViewport \} from '@\/utils\/visual-viewport'/, 'App.vue 要引用 watchViewport')
  assert.match(APP, /onMounted\(\(\) => \{\s*stopViewportWatch = watchViewport\(\)/, 'onMounted 里必须真的调用 watchViewport')
  assert.match(APP, /onBeforeUnmount\(\(\) => \{[\s\S]{0,200}stopViewportWatch\?\.\(\)/, '卸载时要取消监听，避免热更新叠加')

  // 外壳高度链路：100vh 回退 → 100dvh → --vvh（JS 写入的可视视口）
  const shell = APP.slice(APP.indexOf('.app-shell {'), APP.indexOf('.app-shell {') + 600)
  assert.match(shell, /height: 100vh;/, '旧浏览器回退 100vh')
  assert.match(shell, /height: var\(--vvh, 100dvh\);/, '外壳必须真的用 --vvh，否则 visual-viewport.ts 白写')
  assert.match(shell, /position: fixed;/, '外壳固定定位，页面不再由文档滚动')
  assert.doesNotMatch(APP, /class="app-shell h-screen w-screen/, 'h-screen/w-screen 会被 iOS 地址栏撑出屏幕')
})

test('style.css：body 钉在视口 + 禁止回弹，顶部消息容器让开安全区', () => {
  // 只锁挂载了应用外壳的页面：preview-*.html 没有 .app-shell，body 必须继续按文档滚动
  assert.ok(STYLE.includes('body:has(.app-shell) {'), '固定 body 的规则要限定在 :has(.app-shell) 上')
  const locked = STYLE.slice(STYLE.indexOf('body:has(.app-shell) {'))
  assert.match(locked.slice(0, 200), /position: fixed;/, '挂载应用外壳时 body 要 position: fixed')
  assert.match(locked.slice(0, 200), /inset: 0;/, 'body 用 inset: 0 铺满视口')
  assert.match(locked.slice(0, 200), /overscroll-behavior: none;/, '禁止整页橡皮筋回弹')
  assert.doesNotMatch(STYLE, /\nbody \{\n\s*position: fixed;/, '不能无条件固定 body，否则预览页滚不动')
  assert.match(STYLE, /\.n-message-container \{[^}]*safe-area-inset-top/, 'naive-ui 顶部消息要避开状态栏')
})

test('布局与侧栏：安全区与可视视口都接上了', () => {
  assert.match(LAYOUT, /\.liquid-layout \{[\s\S]{0,120}height: 100%;/, '布局高度跟随外壳，不再自己写 100dvh')
  assert.match(LAYOUT, /\.app-content \{[^}]*padding-top: env\(safe-area-inset-top\)/, '移动端内容顶边要让开状态栏')
  assert.match(LAYOUT, /\.page-scroll \{[\s\S]{0,400}safe-area-inset-bottom/, '页面滚动容器底部要留出底部导航与指示条')
  assert.match(LAYOUT, /env\(safe-area-inset-left\)/, '横屏刘海侧边要留边')

  assert.match(SIDEBAR, /\.app-sidebar \{[\s\S]{0,900}safe-area-inset-bottom/, '侧栏底部要避开 home 指示条')
  assert.match(SIDEBAR, /height: var\(--vvh, 100dvh\);/, '手机抽屉高度跟可视视口走')
})

test('底部悬浮导航继续按安全区偏移（回归锁）', () => {
  assert.match(BOTTOM_NAV, /bottom: max\(12px, env\(safe-area-inset-bottom\)\)/, '底部导航不能被 home 指示条压住')
  assert.match(BOTTOM_NAV, /left: max\(14px, env\(safe-area-inset-left\)\)/, '横屏左侧刘海同理')
})

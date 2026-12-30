/**
 * iOS Safari 可视视口工具。
 *
 * 为什么需要它：iOS Safari 的 `position: fixed` 与 `100vh` 都对齐**布局视口**，
 * 而地址栏 / 工具栏收起展开时真正的可见区域（可视视口）会变高变矮。结果就是
 * 整页可以上下拖动、底部内容被浏览器 UI 挡住、弹出输入法时输入框跑出屏幕。
 * `100dvh` 只解决「高度」的一部分（Safari 16 以下不支持），键盘弹出时也不会变，
 * 所以把可视视口的高度写成一个 CSS 变量，让外壳直接跟着它走。
 *
 * 用法：
 *   const stop = watchViewport()   // 挂载时调用，卸载时 stop()
 *   CSS 里高度用 var(--vvh, 100dvh)
 */

interface ViewportMetrics {
  width: number
  height: number
  /** 可视视口相对布局视口的上偏移（键盘弹起 / 地址栏收放时会变）。 */
  top: number
  left: number
}

/** 当前可视视口尺寸；不支持 visualViewport 的浏览器回退到 window 内部尺寸。 */
export function getViewportMetrics(): ViewportMetrics {
  const vv = typeof window === 'undefined' ? null : window.visualViewport
  if (!vv)
    return { width: window.innerWidth, height: window.innerHeight, top: 0, left: 0 }
  return {
    width: Math.round(vv.width),
    height: Math.round(vv.height),
    top: Math.round(vv.offsetTop || 0),
    left: Math.round(vv.offsetLeft || 0),
  }
}

/**
 * 把可视视口尺寸写到 `html` 上：`--vvh` / `--vvw` / `--vv-top` / `--vv-left`。
 *
 * 写在 `html` 而不是根容器上是有原因的：弹层（naive-ui 的 message / modal、
 * 我们自己的 Teleport 弹窗）都挂在 `body` 下，根容器上的变量它们看不到。
 */
export function syncViewportVars() {
  if (typeof document === 'undefined')
    return getViewportMetrics()
  const metrics = getViewportMetrics()
  const style = document.documentElement.style
  style.setProperty('--vvh', `${metrics.height}px`)
  style.setProperty('--vvw', `${metrics.width}px`)
  style.setProperty('--vv-top', `${metrics.top}px`)
  style.setProperty('--vv-left', `${metrics.left}px`)
  return metrics
}

/**
 * 监听可视视口变化并同步 CSS 变量，返回取消函数。
 *
 * 事件源要同时挂：iOS 上地址栏收放多数只触发 `visualViewport.resize`，
 * 旋转屏幕在某些版本只触发 `orientationchange`，键盘弹出在有输入框聚焦时才会 resize。
 * 回调按帧节流，避免滚动时连续写 style 触发重排。
 */
export function watchViewport(onChange?: (metrics: ViewportMetrics) => void): () => void {
  if (typeof window === 'undefined')
    return () => {}

  let frame = 0
  const run = () => {
    frame = 0
    const metrics = syncViewportVars()
    onChange?.(metrics)
  }
  const schedule = () => {
    if (frame)
      return
    frame = window.requestAnimationFrame(run)
  }

  const vv = window.visualViewport
  vv?.addEventListener('resize', schedule)
  vv?.addEventListener('scroll', schedule)
  window.addEventListener('resize', schedule)
  window.addEventListener('orientationchange', schedule)

  // 首帧先同步一次：避免外壳按 100vh 渲染后再跳一下。
  run()

  return () => {
    if (frame)
      window.cancelAnimationFrame(frame)
    vv?.removeEventListener('resize', schedule)
    vv?.removeEventListener('scroll', schedule)
    window.removeEventListener('resize', schedule)
    window.removeEventListener('orientationchange', schedule)
  }
}

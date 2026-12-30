export {};

const network = require('../../utils/network');
const { types } = require('../../utils/proto');
const { runExclusiveAutomationTask } = require('../automation-lock');
const { log, logWarn } = require('../../utils/utils');

/** 餐厅 = 全局场景 3（见 proto/globalscenepb.proto 头注释）。 */
const RESTAURANT_SCENE = 3;

function sceneError(code: string, message: string) {
    const error: any = new Error(message);
    error.name = 'RestaurantSceneError';
    error.code = code;
    return error;
}

/**
 * 原始 RPC：只发不切场景。切场景的责任在 inScene。
 * 餐厅一次面板读取要打好几个 RPC，每个都来回切场景会把连接刷爆。
 */
async function send(service: string, method: string, payload: Buffer): Promise<any> {
    return network.sendMsgAsync(service, method, payload);
}

/**
 * 切进餐厅场景 → 执行业务 → 切回原场景。
 *
 * 2026-12-28 实测：不在餐厅场景时调 gamepb.restaurantpb.* 一律回 1020002（网络繁忙）。
 * 跟并发无关 —— 退避重试、串行化、降频全都无效，因为服务端当前场景上下文里根本没有餐厅。
 * 餐厅和牧场一样是「全局场景」：必须先 PlayerSceneLogin(3) 把账号切进场景。
 * 场景是账号级状态，切换期间不能并发，所以整段包在互斥任务里执行。
 */
async function inScene<T>(run: (scene: any) => Promise<T>, query?: { deadline: number }): Promise<T> {
    const queuedAt = Date.now();
    let startedAt = 0;
    let enteredAt = 0;
    let finishedAt = 0;
    let restored = true;
    let success = false;
    const execute = async () => {
        startedAt = Date.now();
        const previous = network.getUserState().globalSceneId;
        const socket = network.getWs();
        try {
            if (previous === RESTAURANT_SCENE) {
                enteredAt = Date.now();
                const result = await run(null);
                success = true;
                return result;
            }
            let scene: any;
            try {
                scene = await network.loginGameScene(RESTAURANT_SCENE);
            } catch (error: any) {
                throw sceneError(
                    'RESTAURANT_SCENE_UNAVAILABLE',
                    `进入餐厅场景失败（场景可能未解锁）：${error?.message || error}`,
                );
            }
            enteredAt = Date.now();
            const result = await run(scene);
            success = true;
            return result;
        } finally {
            finishedAt = Date.now();
            if (previous !== RESTAURANT_SCENE && network.getWs() === socket) {
                restored = false;
                try {
                    await network.loginGameScene(previous);
                    restored = true;
                } catch (error: any) {
                    logWarn('餐厅', `恢复场景 ${previous} 失败：${error?.message || error}`, {
                        module: 'restaurant', event: 'restaurant_scene_restore',
                    });
                    network.invalidateGameScene('餐厅操作结束后场景恢复未确认，需要重新登录');
                }
            }
        }
    };
    try {
        return await runExclusiveAutomationTask('restaurant.scene', execute, query
            ? { interactive: true, skipGap: true, deadline: query.deadline }
            : {});
    } finally {
        // 只给带排队预算的前台查询记分段耗时，后台自动化每次都记会刷屏。
        if (query) {
            const now = Date.now();
            const queueMs = (startedAt || now) - queuedAt;
            const enterMs = startedAt ? (enteredAt || finishedAt || now) - startedAt : 0;
            const readMs = enteredAt ? (finishedAt || now) - enteredAt : 0;
            const restoreMs = finishedAt ? now - finishedAt : 0;
            const result = !startedAt ? 'queue_timeout' : !enteredAt ? 'enter_failed'
                : !success ? 'read_failed' : !restored ? 'restore_failed' : 'success';
            const write = result === 'success' ? log : logWarn;
            write('餐厅', `读取餐厅 ${result}，排队 ${queueMs}ms，进入 ${enterMs}ms，读取 ${readMs}ms，恢复 ${restoreMs}ms`, {
                module: 'restaurant', event: 'restaurant_read', result, queueMs, enterMs, readMs, restoreMs,
            });
        }
    }
}

/** 场景登录回包里的餐厅主体（RestaurantSceneExtData.restaurant）。未开业时为 null。 */
function restaurantFromScene(scene: any): any {
    const raw = scene?.restaurant_scene_ext_data;
    if (!raw?.length) return null;
    try {
        const decoded = types.RestaurantSceneExtData.decode(raw);
        return decoded?.restaurant || null;
    } catch (error: any) {
        logWarn('餐厅', `场景快照解码失败：${error?.message || error}`, {
            module: 'restaurant', event: 'restaurant_scene_decode',
        });
        return null;
    }
}

module.exports = { RESTAURANT_SCENE, inScene, send, restaurantFromScene, sceneError };

export {};

const network = require('../../utils/network');
const protobuf = require('protobufjs');
const { types } = require('../../utils/proto');
const { runExclusiveAutomationTask } = require('../automation-lock');
const { log, logWarn } = require('../../utils/utils');

/** 餐厅 = 全局场景 3（见 proto/globalscenepb.proto 头注释）。 */
const RESTAURANT_SCENE = 3;

/** 降级解码最多下钻几层，防止畸形包把递归拖死。 */
const MAX_ISOLATE_DEPTH = 8;
/** 一次降级解码最多记几条字段级诊断，防止刷屏。 */
const MAX_ISOLATE_NOTES = 8;
/** 同一组诊断在窗口内只记一次：字段持续坏掉时每次读面板都会命中，放任会刷屏。 */
const ISOLATE_WARN_DEDUPE_MS = 5 * 60 * 1000;
const isolateWarnSeen = new Map<string, number>();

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

function noteIsolate(notes: string[], note: string): void {
    if (notes.length < MAX_ISOLATE_NOTES) notes.push(note);
}

/** 把单个字段的值合进逐字段重建出来的对象（repeated 追加、map 合并、标量覆盖）。 */
function mergeIsolatedField(out: any, field: any, value: any): boolean {
    if (value === undefined || value === null) return false;
    if (field.map) {
        const target = out[field.name] || (out[field.name] = {});
        for (const key of Object.keys(value)) target[key] = value[key];
        return true;
    }
    if (field.repeated) {
        const target = out[field.name] || (out[field.name] = []);
        for (const item of value) target.push(item);
        return true;
    }
    out[field.name] = value;
    return true;
}

/**
 * 合进「递归救回来的单个子消息」：repeated 字段推入一条，其余按标量/映射赋值。
 *
 * 不能复用 mergeIsolatedField —— 递归拿到的是一个**单条** message 对象，
 * 而 repeated 分支会按数组遍历它，把每个标量属性当成一条记录。
 */
function mergeIsolatedEntry(out: any, field: any, entry: any): boolean {
    if (!entry) return false;
    if (field.repeated && !field.map) {
        const target = out[field.name] || (out[field.name] = []);
        target.push(entry);
        return true;
    }
    return mergeIsolatedField(out, field, entry);
}

/**
 * 逐字段降级解码（F-33）。
 *
 * 背景：服务端某个**子字段**换了 wire type（例如活动 122 的
 * `growth_fund.pending_gifts[].gift_id` 从 int64 变 string），protobufjs 的整包
 * `Type.decode` 会抛 `invalid wire type 6 at offset 9`，于是**整个回包**解不出来 ——
 * 餐厅活动列表整块变空，面板上看就是「活动没了」，而真正坏掉的只是一个礼品记录。
 *
 * 做法：整包 decode 成功就直接返回（正常路径零开销）；失败则按 wire format 逐字段切出来，
 * 每个字段单独用**同一个 Type** 解 —— 标量转换、repeated/map、64 位全都由 protobufjs 自己
 * 完成，这里不重写任何标量解析。单个字段解不出来只丢该字段；若该字段本身是子消息，
 * 就带一层 path 往下递归，尽量把它里面能解的兄弟字段保住（level / pending_gifts 都属这类）。
 *
 * 参考上游 muyuewang/qq-farm-bot-404 c2e57985 / 48237bd9 的同名降级思路，
 * 本仓按 protobufjs 反射重写，不引手工 wire 解析。
 */
function decodeIsolated(
    type: any, buf: Uint8Array, path: string, depth: number, notes: string[],
    primaryError?: any,
): any {
    if (!type || !buf || !buf.length) return null;
    // depth 0 由 decodeReplyIsolated 先试过一次整包 decode，把原始错误带进来，
    // 既省一次重复解析，也让诊断文案就是那条真实错误。
    if (!primaryError) {
        try {
            return type.decode(buf);
        } catch (error: any) {
            primaryError = error;
        }
    }
    if (depth === 0) noteIsolate(notes, `${path}: ${primaryError?.message || primaryError}`);
    const out: any = {};
    let restored = false;
    const reader = protobuf.Reader.create(buf);
    while (reader.pos < reader.len) {
        const tagStart = reader.pos;
        let tag: number;
        try {
            tag = reader.uint32();
        } catch {
            break;
        }
        const fieldNo = tag >>> 3;
        const wireType = tag & 7;
        // 先把这条记录的边界切准：length-delimited 要单独吃长度前缀，
        // 不能把长度字节也算进 payload 里（那样子消息会从长度字节开始解，必错）。
        let payload: Uint8Array | null = null;
        if (wireType === 2) {
            let length: number;
            try {
                length = reader.uint32();
            } catch {
                break;
            }
            const end = reader.pos + length;
            if (end > reader.len) break; // 长度骗人，后面的记录没法定位
            payload = buf.subarray(reader.pos, end);
            reader.pos = end;
        } else if (wireType === 0 || wireType === 1 || wireType === 5) {
            try {
                reader.skipType(wireType);
            } catch {
                break;
            }
        } else {
            // group（3/4）已废弃，6/7 是非法 wire type：剩下的字节无法安全跳过。
            break;
        }
        const field = type.fieldsById?.[fieldNo];
        if (!field) continue;
        try {
            const single = type.decode(buf.subarray(tagStart, reader.pos));
            if (mergeIsolatedField(out, field, single[field.name])) restored = true;
        } catch (error: any) {
            const subType = field.resolvedType;
            // map 字段的 resolvedType 是**值**类型，其载荷是 {key,value} 的 entry 消息，
            // 按值类型递归只会解出垃圾键，收益为负 —— map 条目坏掉就整条丢。
            if (payload && !field.map && subType && typeof subType.decode === 'function'
                && depth + 1 < MAX_ISOLATE_DEPTH) {
                const value = decodeIsolated(
                    subType, payload, `${path}.${field.name}`, depth + 1, notes,
                );
                if (mergeIsolatedEntry(out, field, value)) restored = true;
                continue;
            }
            noteIsolate(notes, `${path}.${field.name}: ${error?.message || error}`);
        }
    }
    // 一个字段都没救回来：当作整块丢了，别把空壳塞给调用方（repeated 里会变成幽灵条目）。
    return restored ? out : null;
}

/**
 * 餐厅回包容错解码：先整包 decode，坏字段时逐字段降级并记一条 warn。
 *
 * 调用方拿到的是「能解的全解出来」的对象；只有连一个字段都救不回来才返回 null。
 */
function decodeReplyIsolated(replyType: any, body: Uint8Array, label: string): any {
    let primaryError: any;
    try {
        return replyType.decode(body);
    } catch (error: any) {
        primaryError = error;
    }
    const notes: string[] = [];
    const value = decodeIsolated(replyType, body, label, 0, notes, primaryError);
    // 连一个字段都救不回来：保持原来的抛错行为，别把 null 当成功回给业务层。
    if (value === null) throw primaryError;
    if (notes.length) {
        // 同一份坏字段组合 5 分钟内只记一次：面板轮询 + 自动化每轮都会读到同一条坏包。
        const signature = `${label}|${notes.join('；')}`;
        const now = Date.now();
        const last = isolateWarnSeen.get(signature) || 0;
        if (now - last >= ISOLATE_WARN_DEDUPE_MS) {
            if (isolateWarnSeen.size > 64) isolateWarnSeen.clear();
            isolateWarnSeen.set(signature, now);
            logWarn('餐厅', `${label} 回包含坏字段，已逐字段降级解码：${notes.join('；')}`, {
                module: 'restaurant', event: 'restaurant_decode_degraded', label, notes,
            });
        }
    }
    return value;
}

module.exports = {
    RESTAURANT_SCENE, inScene, send, restaurantFromScene, sceneError,
    decodeReplyIsolated,
};

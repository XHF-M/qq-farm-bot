import crypto from 'node:crypto';
import type { Application, Request, Response } from 'express';
import type { AdminContext } from './context';
import { WX_FARM_APP_ID, WxLoginService } from '../../services/wx-login/service';
import type { ScanStatus, WxLoginSession } from '../../services/wx-login/service';
import { rememberPendingBuffer } from '../../services/wx-login/buffer-store';

export { };

const { createAuthRequired, sendApiErrorCode } = require('./middleware');

const TARGET_APP_ID = WX_FARM_APP_ID;
const TASK_TTL_MS = 110_000;
type Status = ScanStatus | 'ready_for_code' | 'failed';
interface Task { id: string; createdAt: number; status: Status; session: WxLoginSession; qr: Buffer; code?: string; pending?: Promise<void>; }
const tasks = new Map<string, Task>();
const wxLogin = new WxLoginService();

function destroy(task: Task): void { wxLogin.destroy(task.session); task.code = undefined; tasks.delete(task.id); }
function publicTask(task: Task) { return { task_id: task.id, app_id: TARGET_APP_ID, status: task.status, expires_at: Math.floor((task.createdAt + TASK_TTL_MS) / 1000) }; }
function findTask(req: Request, res: Response): Task | null {
    const task = tasks.get(String(req.params.taskId || ''));
    if (!task || Date.now() - task.createdAt > TASK_TTL_MS) { if (task) destroy(task); sendApiErrorCode(res, 404, 'LOGIN_TASK_NOT_FOUND', 'Login task not found or expired'); return null; }
    return task;
}
async function createTask(): Promise<Task> {
    const { session, qr } = await wxLogin.createQrSession();
    const task: Task = { id: crypto.randomBytes(32).toString('hex'), createdAt: Date.now(), status: 'waiting', session, qr };
    tasks.set(task.id, task);
    return task;
}
async function poll(task: Task): Promise<void> { if (task.status === 'authorized' || task.status === 'ready_for_code') return; task.status = await wxLogin.poll(task.session); }
async function confirm(task: Task): Promise<void> {
    if (task.status !== 'authorized') throw new Error('Waiting for scan authorization');
    await wxLogin.confirm(task.session);
    task.status = 'ready_for_code';
}
async function consumeCode(task: Task): Promise<void> {
    if (task.status !== 'ready_for_code') throw new Error('Login code is not ready');
    task.code = await wxLogin.issueCode(task.session, TARGET_APP_ID);
    // loginBuffer 能反复换新 code：先暂存，等前端建账号/改 code 时绑到 accountId，
    // 掉线后就能自动重登，不必再扫码。失败不影响本次登录。
    try {
        rememberPendingBuffer(task.code, {
            buffer: task.session.loginBuffer || '',
            openid: task.session.openid,
            nickname: task.session.nickname,
        });
    } catch {
        // 落盘失败时退化为「只能手动重登」，不阻断扫码登录
    }
}

function mountWxLoginRoutes(app: Application, ctx: AdminContext): void {
    app.use('/api/wx-login', createAuthRequired(ctx));

    app.post('/api/wx-login/tasks', async (req, res) => { if (req.body?.app_id && req.body.app_id !== TARGET_APP_ID) return sendApiErrorCode(res, 400, 'INVALID_ARGUMENT', 'Unsupported app_id'); try { const task = await createTask(); res.json({ ok: true, data: { ...publicTask(task), qr_url: `/api/wx-login/tasks/${task.id}/qr` } }); } catch (error: any) { sendApiErrorCode(res, 502, 'UPSTREAM_BAD_GATEWAY', error.message); } });
    app.get('/api/wx-login/tasks/:taskId/qr', (req, res) => { const task = findTask(req, res); if (task) res.type('jpeg').send(task.qr); });
    app.delete('/api/wx-login/tasks/:taskId', (req, res) => {
        const task = tasks.get(String(req.params.taskId || ''));
        if (!task) return sendApiErrorCode(res, 404, 'LOGIN_TASK_NOT_FOUND', 'Login task not found or expired');
        destroy(task);
        return res.json({ ok: true });
    });
    app.get('/api/wx-login/tasks/:taskId/status', async (req, res) => { const task = findTask(req, res); if (!task) return; try { if (!task.pending) task.pending = poll(task).finally(() => { task.pending = undefined; }); await task.pending; const data = publicTask(task); if (task.status === 'cancelled' || task.status === 'expired') destroy(task); res.json({ ok: true, data }); } catch (error: any) { task.status = 'failed'; destroy(task); sendApiErrorCode(res, 502, 'UPSTREAM_BAD_GATEWAY', error.message); } });
    app.post('/api/wx-login/tasks/:taskId/confirm', async (req, res) => { const task = findTask(req, res); if (!task) return; try { if (!task.pending) task.pending = confirm(task).finally(() => { task.pending = undefined; }); await task.pending; res.json({ ok: true, data: publicTask(task) }); } catch (error: any) { task.status = 'failed'; destroy(task); sendApiErrorCode(res, 502, 'UPSTREAM_BAD_GATEWAY', error.message); } });
    app.post('/api/wx-login/tasks/:taskId/code', async (req, res) => { const task = findTask(req, res); if (!task) return; try { if (!task.pending) task.pending = consumeCode(task).finally(() => { task.pending = undefined; }); await task.pending; const data = { openid: task.session.openid, app_id: TARGET_APP_ID, code: task.code, nickname: task.session.nickname || '', err_msg: 'login:ok' }; destroy(task); res.json({ ok: true, data }); } catch (error: any) { task.status = 'failed'; destroy(task); sendApiErrorCode(res, 502, 'UPSTREAM_BAD_GATEWAY', error.message); } });
}
module.exports = { mountWxLoginRoutes };

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const { WxLoginService } = require('../dist/services/wx-login/service');

test('WeChat confirm fetches user info and uses nick_name for the session nickname', async () => {
    const originalFetch = global.fetch;
    const calls = [];
    const responses = [
        '{}',
        JSON.stringify({ code: 0, ext_info: { list_s: { login_buffer: { value: ['login-buffer'] } } } }),
        JSON.stringify({ code: 0, nick_name: 'wechat-nickname', head_img_url: 'https://example.test/avatar.jpg' }),
    ];

    global.fetch = async (url, init = {}) => {
        // 连接预热：只建连，不消耗后续响应队列
        if (new URL(String(url)).pathname === '/') {
            return { status: 200, headers: new Headers(), arrayBuffer: async () => Buffer.from('') };
        }
        calls.push({ url: String(url), init });
        const body = responses.shift();
        assert.notEqual(body, undefined);
        return {
            status: 200,
            headers: new Headers(),
            arrayBuffer: async () => Buffer.from(body),
        };
    };

    try {
        const session = {
            cookies: new Map([
                ['openid', 'openid-value'],
                ['accesstoken', 'access-token-value'],
                ['refreshtoken', 'refresh-token-value'],
            ]),
            uuid: 'uuid',
            oauthCode: 'oauth-code',
        };

        await new WxLoginService().confirm(session);

        assert.deepEqual(calls.map(call => new URL(call.url).pathname), [
            '/pc_yyb/pcyyb_oauth',
            '/pc_yyb_auth/pcyyb_get_wx_login_buffer_auth',
            '/pc_yyb/pcyyb_get_user_info',
        ]);
        assert.equal(session.nickname, 'wechat-nickname');
        const infoHeaders = calls[2].init.headers;
        const timestamp = infoHeaders.get('Ual-Access-Timestamp');
        const nonce = infoHeaders.get('Ual-Access-Nonce');
        assert.equal(infoHeaders.get('Ual-Access-Access-Token'), 'access-token-value');
        assert.equal(infoHeaders.get('Ual-Access-Openid'), 'openid-value');
        assert.equal(
            infoHeaders.get('Ual-Access-Signature'),
            crypto.createHash('md5').update(`${timestamp}${nonce}`).digest('hex'),
        );
    }
    finally {
        global.fetch = originalFetch;
    }
});

test('WeChat confirm reuses the registered guid for state, cookie and client headers', async () => {
    const originalFetch = global.fetch;
    const calls = [];
    const responses = [
        '{}',
        JSON.stringify({ code: 0, ext_info: { list_s: { login_buffer: { value: ['login-buffer'] } } } }),
        JSON.stringify({ code: 0, nick_name: 'wechat-nickname' }),
    ];

    global.fetch = async (url, init = {}) => {
        // 连接预热：只建连，不消耗后续响应队列
        if (new URL(String(url)).pathname === '/') {
            return { status: 200, headers: new Headers(), arrayBuffer: async () => Buffer.from('') };
        }
        calls.push({ url: String(url), init });
        const body = responses.shift();
        assert.notEqual(body, undefined);
        return {
            status: 200,
            headers: new Headers(),
            arrayBuffer: async () => Buffer.from(body),
        };
    };

    try {
        const guid = 'abcdef0123456789abcdef0123456789';
        const session = {
            cookies: new Map([
                ['openid', 'openid-value'],
                ['accesstoken', 'access-token-value'],
            ]),
            uuid: 'uuid',
            guid,
            oauthCode: 'oauth-code',
        };

        await new WxLoginService().confirm(session);

        const callbackUrl = new URL(calls[0].url);
        assert.equal(callbackUrl.searchParams.get('state'), guid);
        assert.equal(callbackUrl.searchParams.get('code'), 'oauth-code');

        const callbackHeaders = calls[0].init.headers;
        assert.equal(callbackHeaders.get('User-Agent'), 'YYBAppClient/5.10.8200.6949');
        assert.equal(callbackHeaders.get('Referer'), 'https://open.weixin.qq.com/');
        assert.equal(callbackHeaders.get('Ual-Access-Guid'), guid);
        assert.match(callbackHeaders.get('Cookie'), new RegExp(`guid=${guid}`));
        assert.equal(calls[2].init.headers.get('Ual-Access-Guid'), guid);
    }
    finally {
        global.fetch = originalFetch;
    }
});

test('WeChat QR session registers a fresh guid before building the OAuth URL', async () => {
    const { guidRegistrar } = require('../dist/services/wx-login/service');
    const originalFetch = global.fetch;
    const originalRegistrar = guidRegistrar.current;
    const registered = [];
    const calls = [];

    guidRegistrar.current = async (guid) => { registered.push(guid); };
    global.fetch = async (url) => {
        calls.push(String(url));
        const body = calls.length === 1 ? '<html><img src="/connect/qrcode/QR-UUID-123"></html>' : '';
        return {
            status: 200,
            headers: new Headers(),
            arrayBuffer: async () => Buffer.from(body),
        };
    };

    try {
        const { session } = await new WxLoginService().createQrSession();

        assert.equal(registered.length, 1);
        assert.match(registered[0], /^[0-9a-f]{32}$/);
        assert.equal(session.guid, registered[0]);
        assert.equal(new URL(calls[0]).searchParams.get('state'), registered[0]);
        assert.equal(session.uuid, 'QR-UUID-123');
    }
    finally {
        global.fetch = originalFetch;
        guidRegistrar.current = originalRegistrar;
    }
});

test('WeChat confirm warms the callback host before activating the guid, then calls back immediately', async () => {
    const originalFetch = global.fetch;
    const { guidRegistrar } = require('../dist/services/wx-login/service');
    const originalRegistrar = guidRegistrar.current;
    const guid = 'b'.repeat(32);
    const events = [];
    guidRegistrar.current = async (value) => { events.push(`register:${value}`); };
    const responses = [
        '{}',
        JSON.stringify({ code: 0, ext_info: { list_s: { login_buffer: { value: ['login-buffer'] } } } }),
        JSON.stringify({ code: 0, nick_name: 'nick' }),
    ];
    global.fetch = async (url) => {
        const path = new URL(String(url)).pathname;
        events.push(`fetch:${path}`);
        // 预热只建连，不消耗后续响应队列
        if (path === '/') {
            return { status: 200, headers: new Headers(), arrayBuffer: async () => Buffer.from('') };
        }
        return {
            status: 200,
            headers: new Headers(),
            arrayBuffer: async () => Buffer.from(responses.shift()),
        };
    };

    try {
        const session = {
            cookies: new Map([['openid', 'openid-value'], ['accesstoken', 'access-token-value']]),
            uuid: 'uuid',
            guid,
            oauthCode: 'oauth-code',
        };
        await new WxLoginService().confirm(session);
        // 激活窗口不足 200ms：预热必须排在激活之前，回调紧随其后
        assert.deepEqual(events.slice(0, 3), ['fetch:/', `register:${guid}`, 'fetch:/pc_yyb/pcyyb_oauth']);
    }
    finally {
        global.fetch = originalFetch;
        guidRegistrar.current = originalRegistrar;
    }
});

test('WeChat confirm retries once after a 403 callback with a fresh warmup and guid re-activation', async () => {
    const originalFetch = global.fetch;
    const { guidRegistrar } = require('../dist/services/wx-login/service');
    const originalRegistrar = guidRegistrar.current;
    const guid = 'c'.repeat(32);
    let registrations = 0;
    let warmups = 0;
    let callbackAttempts = 0;
    guidRegistrar.current = async () => { registrations++; };
    global.fetch = async (url) => {
        const path = new URL(String(url)).pathname;
        if (path === '/') {
            warmups++;
            return { status: 200, headers: new Headers(), arrayBuffer: async () => Buffer.from('') };
        }
        if (path === '/pc_yyb/pcyyb_oauth') {
            callbackAttempts++;
            return {
                status: callbackAttempts === 1 ? 403 : 200,
                headers: new Headers(),
                arrayBuffer: async () => Buffer.from('{"code":-107,"msg":"RC_NO_AUTH_ERR"}'),
            };
        }
        const body = path === '/pc_yyb_auth/pcyyb_get_wx_login_buffer_auth'
            ? JSON.stringify({ code: 0, ext_info: { list_s: { login_buffer: { value: ['login-buffer'] } } } })
            : JSON.stringify({ code: 0 });
        return { status: 200, headers: new Headers(), arrayBuffer: async () => Buffer.from(body) };
    };

    try {
        const session = {
            cookies: new Map([['openid', 'openid-value'], ['accesstoken', 'access-token-value']]),
            uuid: 'uuid',
            guid,
            oauthCode: 'oauth-code',
        };
        await new WxLoginService().confirm(session);
        assert.equal(callbackAttempts, 2);
        assert.equal(registrations, 2, '每次回调前都要重新激活 guid');
        assert.equal(warmups, 2, '重试也要先重新预热连接');
    }
    finally {
        global.fetch = originalFetch;
        guidRegistrar.current = originalRegistrar;
    }
});

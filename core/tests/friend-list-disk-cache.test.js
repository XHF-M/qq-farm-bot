const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'friends-list-disk-cache-test-'));
const prevDataDir = process.env.FARM_DATA_DIR;
const prevAccountId = process.env.FARM_ACCOUNT_ID;
process.env.FARM_DATA_DIR = dir;
test.after(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    if (prevDataDir === undefined) delete process.env.FARM_DATA_DIR;
    else process.env.FARM_DATA_DIR = prevDataDir;
    if (prevAccountId === undefined) delete process.env.FARM_ACCOUNT_ID;
    else process.env.FARM_ACCOUNT_ID = prevAccountId;
});

const distBase = '../dist/services/';
const visitStrategyPath = require.resolve('../dist/services/friend/visit-strategy');
const apiPath = require.resolve('../dist/services/friend/api');

function cacheFile(accountId) {
    const token = crypto.createHash('sha256').update(accountId, 'utf8').digest('hex');
    return path.join(dir, `friends-list-cache-${token}.json`);
}

function loadFreshVisitStrategy(t, apiMock) {
    const origVisit = require.cache[visitStrategyPath];
    const origApi = require.cache[apiPath];
    t.after(() => {
        if (origVisit) require.cache[visitStrategyPath] = origVisit;
        else delete require.cache[visitStrategyPath];
        if (origApi) require.cache[apiPath] = origApi;
        else delete require.cache[apiPath];
    });
    delete require.cache[visitStrategyPath];
    if (apiMock) {
        const passthrough = async () => ({});
        require.cache[apiPath] = {
            id: apiPath,
            filename: apiPath,
            loaded: true,
            exports: {
                getAllFriends: apiMock.getAllFriends,
                delFriend: apiMock.delFriend || passthrough,
                enterFriendFarm: passthrough,
                leaveFriendFarm: passthrough,
                helpFarming: passthrough,
                stealHarvest: passthrough,
                putInsects: passthrough,
                putWeeds: passthrough,
                putInsectsDetailed: passthrough,
                putWeedsDetailed: passthrough,
            },
        };
    } else if (origApi) {
        require.cache[apiPath] = origApi;
    } else {
        delete require.cache[apiPath];
    }
    return require('../dist/services/friend/visit-strategy');
}

test('好友列表缓存落盘后，冷启动未进入好友页时 getFriendsListCacheOnly 也能返回好友昵称', (t) => {
    const accountId = 'acc-cold-start-1';
    process.env.FARM_ACCOUNT_ID = accountId;
    const network = require('../dist/utils/network');
    const prevGid = network.getUserState().gid;
    network.getUserState().gid = 100001;
    t.after(() => { network.getUserState().gid = prevGid; });

    const first = loadFreshVisitStrategy(t);
    assert.deepEqual(first.getFriendsListCacheOnly(), []);

    first.cacheFriendsListFromReply({
        game_friends: [
            { gid: 100001, name: '我自己', level: 50 },
            { gid: 200001, name: '小王', remark: '备注王', avatar_url: 'https://a/1.png', level: 32 },
            { gid: 200002, name: '阿绿', avatar_url: 'https://a/2.png', level: 18 },
        ],
    });
    assert.equal(first.getFriendsListCacheOnly().length, 2);

    const file = cacheFile(accountId);
    assert.ok(fs.existsSync(file), '应写出 friends-list-cache-<sha256(accountId)>.json');
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(raw.version, 1);
    assert.deepEqual(raw.friends.map(f => f.gid).sort(), [200001, 200002]);
    // 只保留基础字段，不持久化 plant/weather 等易过期详情
    assert.deepEqual(Object.keys(raw.friends[0]).sort(), ['avatarUrl', 'gid', 'level', 'name']);

    // 模拟 worker 重启：清空内存并重新加载模块，不调用 getFriendsList RPC
    const second = loadFreshVisitStrategy(t);
    const cached = second.getFriendsListCacheOnly();
    assert.equal(cached.length, 2);
    assert.deepEqual(
        cached.map(f => ({ gid: f.gid, name: f.name, level: f.level })),
        [
            { gid: 200002, name: '阿绿', level: 18 },
            { gid: 200001, name: '备注王', level: 32 },
        ],
    );

    // 删除好友时同步清理磁盘缓存
    second.removeFriendFromFriendsListCache(200001);
    const third = loadFreshVisitStrategy(t);
    assert.deepEqual(third.getFriendsListCacheOnly().map(f => f.gid), [200002]);
});

test('磁盘缓存损坏或版本不符时按空缓存处理，不抛错', (t) => {
    const accountId = 'acc-corrupt-cache';
    process.env.FARM_ACCOUNT_ID = accountId;
    const file = cacheFile(accountId);
    fs.writeFileSync(file, '{not-json', 'utf8');
    const first = loadFreshVisitStrategy(t);
    assert.deepEqual(first.getFriendsListCacheOnly(), []);

    fs.writeFileSync(file, JSON.stringify({ version: 2, friends: [{ gid: 300001, name: '旧版本' }] }), 'utf8');
    const second = loadFreshVisitStrategy(t);
    assert.deepEqual(second.getFriendsListCacheOnly(), []);
});

test('ensureFriendsCached 缓存为空时才拉一次好友列表，已有缓存或失败都不重复拉取', async (t) => {
    const accountId = 'acc-ensure-preheat';
    process.env.FARM_ACCOUNT_ID = accountId;
    let fetchCount = 0;
    let reply = {
        game_friends: [{ gid: 300001, name: '厨神阿明', avatar_url: '', level: 40 }],
    };
    const mod = loadFreshVisitStrategy(t, {
        getAllFriends: async () => {
            fetchCount++;
            return reply;
        },
    });

    await mod.ensureFriendsCached();
    assert.equal(fetchCount, 1);
    assert.equal(mod.getFriendsListCacheOnly()[0].name, '厨神阿明');

    // 已有缓存（内存或磁盘）时不再重复调用
    await mod.ensureFriendsCached();
    assert.equal(fetchCount, 1);

    // 拉取失败不抛错，也不阻断调用方
    const otherAccount = 'acc-ensure-failure';
    process.env.FARM_ACCOUNT_ID = otherAccount;
    const failing = loadFreshVisitStrategy(t, {
        getAllFriends: async () => {
            fetchCount++;
            throw new Error('连接未打开');
        },
    });
    await failing.ensureFriendsCached();
    assert.equal(fetchCount, 2);
    assert.deepEqual(failing.getFriendsListCacheOnly(), []);
});

test('磁盘缓存里的空白昵称归一化成 GID:<gid>，且命中缓存时一个请求都不发', (t) => {
    const accountId = 'acc-blank-name';
    process.env.FARM_ACCOUNT_ID = accountId;
    const file = cacheFile(accountId);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({
        version: 1,
        friends: [
            { gid: 400001, name: '', avatarUrl: 'https://a/9.png', level: 12 },
            { gid: 400002, name: '   ', avatarUrl: '', level: 13 },
            { gid: 400003, name: '有名字', avatarUrl: '', level: 14 },
        ],
    }), 'utf8');

    let fetchCount = 0;
    const mod = loadFreshVisitStrategy(t, {
        getAllFriends: async () => {
            fetchCount += 1;
            return { game_friends: [] };
        },
    });

    const cached = mod.getFriendsListCacheOnly();
    const byGid = new Map(cached.map(f => [Number(f.gid), f.name]));
    assert.equal(byGid.get(400001), 'GID:400001', '没有昵称就显示 GID，不显示数字裸号');
    assert.equal(byGid.get(400002), 'GID:400002', '全空格也算没昵称');
    assert.equal(byGid.get(400003), '有名字', '有昵称的照旧');
    assert.equal(fetchCount, 0, '命中磁盘缓存就不该再发请求');
});

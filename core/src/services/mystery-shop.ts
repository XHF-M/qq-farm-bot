export {};

const { sendMsgAsync } = require('../utils/network');
const { types } = require('../utils/proto');

const MYSTERY_SHOP_SERVICE = 'gamepb.mysteryshoppb.MysteryShopService';

async function getActiveNPC(): Promise<any> {
    const body: Uint8Array = types.GetActiveNPCRequest
        .encode(types.GetActiveNPCRequest.create({}))
        .finish();
    const { body: replyBody } = await sendMsgAsync(MYSTERY_SHOP_SERVICE, 'GetActiveNPC', body);
    return types.GetActiveNPCReply.decode(replyBody);
}

async function buy(npcId: number, ledgerAttribution?: any): Promise<void> {
    const body: Uint8Array = types.MysteryShopBuyRequest
        .encode(types.MysteryShopBuyRequest.create({ npc_id: npcId }))
        .finish();
    // 神秘商店用不回包的方式下单，但归因声明仍要进调度器，否则这笔扣款只能落到「服务端推送」桶。
    await sendMsgAsync(MYSTERY_SHOP_SERVICE, 'Buy', body, {
        expectReply: false,
        ...(ledgerAttribution ? { ledgerAttribution } : {}),
    });
}

module.exports = {
    getActiveNPC,
    buy,
};

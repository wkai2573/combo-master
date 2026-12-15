import type { CardData } from './types';

/**
 * 教學專用的卡，只在教學對局出現，不進卡表、沒有永久編號。
 * 依 id 查得到（getCard），但不在卡池，所以組牌、預設牌組、卡表頁與統計都看不到它們。
 */

/** 練習木劍給的總攻擊加成 */
export const 練習木劍攻擊加成 = 1;

/** 第 5 課「完整回合」增益階段裝上的武器：沒有費用，裝著就讓總攻擊 +1（效果在 src/engine/sources/common.ts） */
const 練習木劍: CardData = {
  id: '練習木劍', name: '練習木劍', kind: 'equip', cls: '共用', traits: [],
  atk: 0, def: 0, combo: 0, expReq: 0, slot: '武器',
  text: `我方 +${練習木劍攻擊加成}+0。`,
};

export const TUTORIAL_CARDS: CardData[] = [練習木劍];

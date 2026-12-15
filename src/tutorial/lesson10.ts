import { expCounts } from '../engine/view';
import { mine } from './kit';
import { fxOf, repeat, type TutorialChapter } from './script';

/** 持續型的 [經]：表側在經驗區時，我方總防禦 −1 */
const BLEED = 'Ex-流血';
/** 被蓋時觸發的 [經]：被蓋成裏側的那一刻抽 1 */
const SELL_HIGH = '高價賣出';
/** 玩家反擊步驟打出的招式：火球（打出時發動，蓋 3，對手直擊 2），連擊值 3 */
const FIREBALL = '火球';
/** 對手先攻打出的招式：連擊值 9，範圍是 3～9；雙方手中其他牌的連擊值都是 1 或 2，打完火球就自動收招 */
const FOE_OPENING = '紅心9';

/**
 * 教學：[經] 表側經驗 - 13（經驗區 4 張表側：最前面是 Ex-流血、高價賣出，後面兩張白板）
 * 對手先攻，玩家在反擊步驟打出火球，支付蓋 3：最前面的 Ex-流血、高價賣出與一張白板翻成裏側。
 * Ex-流血是持續型的 [經]，被蓋之後總防禦 −1 消失；高價賣出是被蓋時觸發的 [經]，翻成裏側的當下抽 1。
 * 經驗區少於覺醒張數，不會覺醒。腳本停在高價賣出抽牌的那一格，之後的追擊與傷害不放出來。
 */
export const FACE_UP_EXP_10: TutorialChapter = {
  characters: ['見習生', '教官'],
  first: 1,
  hands: [[FIREBALL, '黑桃1', '紅心2', '梅花1', '方塊2'], [FOE_OPENING, '黑桃1', '紅心2', '梅花1']],
  decks: [repeat('方塊4', 20), repeat('梅花7', 20)],
  zones: [{ exp: [BLEED, SELL_HIGH, '黑桃2', '黑桃3'] }, {}],
  steps: [
    {
      kind: 'explain',
      text: `這一課看標籤 [經]。\n你的經驗區最前面兩張是 Ex-流血和高價賣出，卡面最前面的框都寫著 [經]。`,
      highlight: [{ kind: 'exp-zone', owner: 'me' }],
    },
    {
      kind: 'explain',
      text: `[經] 的意思是「在經驗區表側時才有效」，有兩種：\n像 Ex-流血這樣，表側時一直有效；像高價賣出這樣，表側的它被蓋成裏側的那一刻發動一次。`,
      highlight: [{ kind: 'exp-zone', owner: 'me' }],
    },
    { kind: 'opponent-play', card: FOE_OPENING },
    { kind: 'play', card: FIREBALL, text: '對手先攻出招了，現在是反擊步驟。打出火球。\n點擊或拖曳至戰鬥區。' },
    {
      kind: 'choose', key: 'yes',
      text: (ctx) => `你的總防禦現在是 ${mine(ctx).def}，Ex-流血讓它少了 1。\n火球的 [發] 要支付蓋 3，會從最前面的表側經驗開始蓋。請按「發動」。`,
      highlight: [{ kind: 'total', stat: 'def', owner: 'me' }, { kind: 'exp-zone', owner: 'me' }],
    },
    {
      kind: 'at-frame', match: { fx: 'cost', player: 'me' },
      text: (ctx) => `最前面的 ${fxOf(ctx, 'cost').cover} 張表側經驗翻成了裏側，Ex-流血也在裡面。\nEx-流血變成裏側就失效，你的總防禦回到 ${mine(ctx).def}。`,
      highlight: [{ kind: 'exp-zone', owner: 'me' }, { kind: 'total', stat: 'def', owner: 'me' }],
    },
    {
      kind: 'at-frame', match: { fx: 'info' },
      text: (ctx) => `高價賣出也被蓋成裏側，它的 [經] 在這一刻發動了：抽 1。\n你的手牌現在有 ${mine(ctx).hand.length} 張。`,
      highlight: [{ kind: 'hand-count', owner: 'me' }, { kind: 'exp-zone', owner: 'me' }],
    },
    {
      kind: 'explain',
      text: (ctx) => {
        const { faceUp, total } = expCounts(mine(ctx));
        return `經驗區共 ${total} 張，現在只剩 ${faceUp} 張表側。\n變成裏側的 [經] 之後都不再有效，所以支付蓋 X 時，要留意會蓋掉哪些經驗。`;
      },
      highlight: [{ kind: 'exp-zone', owner: 'me' }],
    },
  ],
};


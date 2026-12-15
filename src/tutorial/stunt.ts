import { getCard } from '../data/cards';
import { repeat, type TutorialChapter } from './script';

const opening = '黑桃5';
const reply = '黑桃6';
const cost = '黑桃9';
const stunt = '梅花9';
const combo = getCard(stunt).combo;
const firstEnemy = '梅花6';

/**
 * 教學：特技 - 第 14 課（進階）
 * 第 1 回合連出兩張黑桃5，用掉破格容量（重複連擊在第 3 課教過，這裡只複習）；
 * 第 2 回合由玩家先攻，對手回應後，玩家在反擊步驟捨棄黑桃9，把梅花9 打入特技區。
 */
export const STUNT: TutorialChapter = {
  characters: ['修行者', '教官'],
  first: 1,
  startPhase: '先手',
  hands: [[opening, opening, cost, stunt], [firstEnemy, '梅花8']],
  decks: [['方塊4', opening, ...repeat('方塊4', 12)], ['梅花7', ...repeat('方塊4', 4), reply, ...repeat('梅花7', 11)]],
  steps: [
    { kind: 'opponent-play', card: firstEnemy },
    { kind: 'play', card: opening, text: '這一課看特技出招。先出一張黑桃5。\n點擊或拖曳至戰鬥區。' },
    { kind: 'play', card: opening, text: '對手收招了。再打一張同連擊值的黑桃5。\n點擊或拖曳至戰鬥區。' },
    {
      kind: 'at-frame', match: { fx: 'play', player: 'me', card: opening },
      text: `複習一下：同一個連擊值從第二張起，每張占用 1 點破格容量。現在這回合的容量已經用滿。`,
      highlight: [{ kind: 'break-capacity', owner: 'me' }],
    },
    {
      kind: 'at-frame', match: { fx: 'turn-end' },
      text: `每回合重新計算破格容量。下一回合，試試把這 1 點容量用來出特技。`,
      highlight: [{ kind: 'initiative' }],
    },
    { kind: 'auto-skip' },
    { kind: 'opponent-skip' },
    { kind: 'play', card: opening, text: '這回合由你先攻，先手步驟出黑桃5。\n點擊或拖曳至戰鬥區。' },
    { kind: 'opponent-play', card: reply },
    {
      kind: 'choose', key: 'stunt',
      text: `對手打出黑桃6，現在是反擊步驟。你的兩張手牌都是連擊值 ${combo}，超出範圍。\n特技出招只能在反擊步驟、而且你已經打出過普通招式時使用。你還有 1 點破格容量，按「特技出招」。`,
      highlight: [{ kind: 'top-combos' }, { kind: 'break-capacity', owner: 'me' }],
    },
    { kind: 'play', card: stunt, text: '先選要打出的梅花9。特技不看出招範圍，超出範圍的招式也能打。\n點擊或拖曳至特技區。' },
    { kind: 'play', card: cost, text: `再點擊原始連擊值同為 ${combo} 的黑桃9。這張手牌會在確認後捨棄，作為出招代價。` },
    { kind: 'choose', key: 'confirm-stunt', text: '按「確認特技出招」，捨棄黑桃9並打出梅花9。' },
    {
      kind: 'at-frame', match: { fx: 'stunt', player: 'me' },
      text: `梅花9進了特技區，攻擊力與防禦力會計入總值。\n特技不放在招式卡疊上，雙方的頂牌仍是黑桃5和黑桃6，所以出招範圍也沒變。`,
      highlight: [{ kind: 'combat-cards', owner: 'me', cardId: stunt }, { kind: 'top-combos' }, { kind: 'break-capacity', owner: 'me' }],
    },
    {
      kind: 'explain',
      text: '這張特技占用 1 點破格容量。每回合的基礎上限是 1 點，和重複連擊共用。',
    },
  ],
};

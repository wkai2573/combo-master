import { getCard } from '../data/cards';
import { NEXT, repeat, type TutorialChapter } from './script';

const opening = '黑桃5';
const reply = '黑桃6';
const cost = '黑桃9';
const stunt = '梅花9';
const combo = getCard(stunt).combo;
const firstEnemy = '梅花6';

export const STUNT: TutorialChapter = {
  characters: ['修行者', '教官'],
  first: 1,
  startPhase: '先手',
  hands: [[opening, opening, cost, stunt], [firstEnemy, '梅花8']],
  decks: [['方塊4', opening, ...repeat('方塊4', 12)], ['梅花7', ...repeat('方塊4', 4), reply, ...repeat('梅花7', 11)]],
  steps: [
    { kind: 'opponent-play', card: firstEnemy },
    { kind: 'play', card: opening, text: '先出一張黑桃5。點擊手牌，或拖曳到戰鬥區。' },
    { kind: 'play', card: opening, text: '對手收招了。再打一張同連擊值的黑桃5。' },
    {
      kind: 'at-frame', match: { fx: 'play', player: 'me', card: opening },
      text: `同一個連擊值從第二張起，每多打一張就占用 1 點破格容量。現在這回合的容量已經用滿。${NEXT}`,
      highlight: [{ kind: 'break-capacity', owner: 'me' }],
    },
    {
      kind: 'at-frame', match: { fx: 'turn-end' },
      text: `每回合重新計算破格容量。下一回合，試試把這 1 點容量用來出特技。${NEXT}`,
      highlight: [{ kind: 'initiative' }],
    },
    { kind: 'auto-skip' },
    { kind: 'opponent-skip' },
    { kind: 'play', card: opening, text: '由你先攻。點擊黑桃5，或拖曳到戰鬥區。' },
    { kind: 'opponent-play', card: reply },
    {
      kind: 'choose', key: 'stunt',
      text: `對手打出黑桃6。你的兩張手牌都是連擊值 ${combo}，超出範圍。你已出過普通招式，還有 1 點破格容量，可以按「特技出招」。`,
      highlight: [{ kind: 'top-combos' }, { kind: 'break-capacity', owner: 'me' }],
    },
    { kind: 'play', card: stunt, text: '先選要打出的梅花9。點擊它，或拖曳到特技區。' },
    { kind: 'play', card: cost, text: `再點擊原始連擊值同為 ${combo} 的黑桃9。這張手牌會在確認後捨棄，作為出招代價。` },
    { kind: 'choose', key: 'confirm-stunt', text: '按「確認特技出招」，捨棄黑桃9並打出梅花9。' },
    {
      kind: 'at-frame', match: { fx: 'stunt', player: 'me' },
      text: `梅花9進了特技區，攻擊力與防禦力會計入總值。雙方招式卡疊的頂牌仍是黑桃5和黑桃6。${NEXT}`,
      highlight: [{ kind: 'combat-cards', owner: 'me', cardId: stunt }, { kind: 'top-combos' }, { kind: 'break-capacity', owner: 'me' }],
    },
    {
      kind: 'explain',
      text: '這張特技占用 1 點破格容量。每回合的基礎上限是 1 點，招式區每種連擊值從第二張起，每張也占用 1 點。\n點擊畫面結束這一課。',
    },
  ],
};

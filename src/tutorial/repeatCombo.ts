import { repeat, type TutorialChapter } from './script';

const opening = '黑桃5';
const firstEnemy = '梅花6';

/**
 * 教學：重複連擊 - 第 3 課（基礎）
 * 對手先攻打出梅花6，玩家回應黑桃5；對手收招後，玩家再打一張同連擊值的黑桃5，占用這回合 1 點破格容量。
 * 腳本停在回合結束那一格，說明破格容量每回合重新計算。特技出招在進階分組的「特技」課另外教。
 */
export const REPEAT_COMBO: TutorialChapter = {
  characters: ['修行者', '教官'],
  first: 1,
  startPhase: '先手',
  hands: [[opening, opening, '黑桃9', '梅花9'], [firstEnemy, '梅花8']],
  decks: [['方塊4', ...repeat('方塊4', 13)], ['梅花7', ...repeat('方塊4', 4), ...repeat('梅花7', 12)]],
  steps: [
    { kind: 'opponent-play', card: firstEnemy },
    {
      kind: 'play', card: opening,
      text: '這一課看同一個連擊值能不能連續出。先出一張黑桃5。\n點擊或拖曳至戰鬥區。',
      highlight: [{ kind: 'hand-card', cardId: opening, parts: ['combo'] }],
    },
    {
      kind: 'play', card: opening,
      text: '對手收招了。你手上還有一張同連擊值的黑桃5，也在範圍內。把它也打出去。\n點擊或拖曳至戰鬥區。',
      highlight: [{ kind: 'hand-card', cardId: opening, parts: ['combo'] }, { kind: 'pass-text', owner: 'opp' }],
    },
    {
      kind: 'at-frame', match: { fx: 'play', player: 'me', card: opening },
      text: `同一個連擊值從第二張起，每多打一張就占用 1 點破格容量。\n每回合的基礎上限是 1 點，現在這回合的容量已經用滿，第三張同連擊值的招式就打不出來了。`,
      highlight: [{ kind: 'break-capacity', owner: 'me' }, { kind: 'combat-cards', owner: 'me', cardId: opening }],
    },
    {
      kind: 'at-frame', match: { fx: 'turn-end' },
      text: '破格容量每回合重新計算，下一回合又有 1 點可以用。\n破格容量還能拿來打特技，進階的「特技」課會再教。',
      highlight: [{ kind: 'break-capacity', owner: 'me' }],
    },
  ],
};

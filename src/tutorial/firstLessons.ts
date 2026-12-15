import { getCard } from '../data/cards';
import { meOf, mine } from './kit';
import { comboRange, fxOf, repeat, type TextContext, type TutorialChapter } from './script';

const playInstruction = '\n點擊或拖曳至戰鬥區。';
const opening = '黑桃8';
const defend = '紅心2';
const attack = '紅心6';

function damageLine(ctx: TextContext, victim: 'me' | 'opp') {
  const { atk, def, dmg } = fxOf(ctx, 'calc');
  const me = meOf(ctx);
  return victim === 'me'
    ? `對手的總攻擊是 ${atk[1 - me]}，你的總防禦是 ${def[me]}，所以你受到 ${dmg[me]} 點傷害。`
    : `你的總攻擊是 ${atk[me]}，對手的總防禦是 ${def[1 - me]}，所以對手受到 ${dmg[1 - me]} 點傷害。`;
}

export const CORE_COMBAT: TutorialChapter = {
  characters: ['見習生', '教官'],
  first: 1,
  hands: [[defend, attack, '梅花9'], [opening, '黑桃9']],
  decks: [repeat('方塊6', 3), repeat('梅花7', 10)],
  steps: [
    { kind: 'opponent-play', card: opening },
    {
      kind: 'at-frame', match: { fx: 'play', player: 'opp', card: opening }, hideHand: true,
      text: `新人你好，讓我教你怎麼打倒眼前的敵人吧！`,
      highlight: [{ kind: 'combat-cards', owner: 'opp', cardId: opening }],
    },
    {
      kind: 'play', card: defend,
      text: (ctx) => `你的牌組只剩 ${mine(ctx).deckCount} 張。牌組歸零就會輸。\n你的生命值不多了，出這招防禦吧！${playInstruction}`,
      highlight: [{ kind: 'deck-count', owner: 'me' }, { kind: 'hand-card', cardId: defend, parts: ['def'] }],
    },
    {
      kind: 'at-frame', match: { fx: 'pass', player: 'opp' },
      text: `他收招了，這回合只剩你能繼續出招。`,
      highlight: [{ kind: 'pass-text', owner: 'opp' }],
    },
    {
      kind: 'play', card: attack, text: `全力出招打倒他吧！${playInstruction}`,
      highlight: [{ kind: 'hand-card', cardId: attack, parts: ['atk'] }],
    },
    {
      kind: 'at-frame', match: { fx: 'flip-result', player: 'me', ok: false },
      text: `看來雙方都很菜，之後再教你什麼是追擊。現在先專注在這次攻防上。`,
      highlight: [{ kind: 'result-text', ok: false }],
    },
    {
      kind: 'at-frame', match: { fx: 'calc' },
      text: (ctx) => `${damageLine(ctx, 'me')}\n總攻擊減去總防禦，傷害最低是 0。`,
      highlight: [{ kind: 'total', stat: 'atk', owner: 'opp' }, { kind: 'total', stat: 'def', owner: 'me' }, { kind: 'damage-result', owner: 'me' }],
    },
    {
      kind: 'explain', text: (ctx) => `你也會攻擊對手。${damageLine(ctx, 'opp')}\n雙方的傷害會一起結算。`,
      highlight: [{ kind: 'total', stat: 'atk', owner: 'me' }, { kind: 'total', stat: 'def', owner: 'opp' }, { kind: 'damage-result', owner: 'opp' }],
    },
    {
      kind: 'at-frame', match: { fx: 'game-end' },
      text: (ctx) => `你的牌組還剩 ${mine(ctx).deckCount} 張，對手已經歸零。你贏了！`,
      highlight: [{ kind: 'deck-count', owner: 'opp' }],
    },
  ],
};

const reply = '梅花5';
const enemy = '梅花6';
const pursuit = '黑桃9';
const burst = '黑桃2';
/** 增益階段裝上的教學專用武器：我方 +1+0，裝著就一直有效 */
const equipment = '練習木劍';

const pursuitSetup = {
  characters: ['見習生', '教官'],
  first: 1,
  startPhase: '先手',
  hands: [[reply, '黑桃1', '紅心8', equipment], [enemy, opening]],
  decks: [
    [pursuit, '黑桃1', '黑桃1', burst, reply, '木棍', ...repeat(burst, 5)],
    [...repeat(enemy, 7), '木棍', ...repeat(enemy, 6)],
  ],
  zones: [{ exp: ['梅花1'] }, {}],
} satisfies Omit<TutorialChapter, 'steps'>;

function pursuitResult(ctx: TextContext, success: boolean) {
  const [lo, hi] = comboRange(ctx.view)!;
  const card = getCard(fxOf(ctx, 'flipResult').cardId);
  return success
    ? `你翻到的連擊值是 ${card.combo}，在 ${lo}～${hi} 之外。追擊成功！這張牌進入追擊卡疊，讓你的總攻擊增加 ${card.atk}。`
    : `對手翻到的連擊值是 ${card.combo}，在 ${lo}～${hi} 之內。追擊失敗，這張牌加入他的手牌。`;
}

export const PURSUIT_BASICS: TutorialChapter = {
  ...pursuitSetup,
  steps: [
    { kind: 'opponent-play', card: enemy },
    {
      kind: 'play', card: reply,
      text: `出招時會看連擊值的範圍，追擊翻牌也會用到這個範圍。先出這張招式。${playInstruction}`,
      highlight: [{ kind: 'top-combos' }],
    },
    {
      kind: 'at-frame', match: { fx: 'banner', name: '追擊階段' },
      text: (ctx) => {
        const [lo, hi] = comboRange(ctx.view)!;
        return `雙方都有招式，而且都收招了。先攻方先翻牌組頂的 1 張牌。\n現在的範圍是 ${lo}～${hi}，兩端都算。`;
      },
      highlight: [{ kind: 'top-combos' }, { kind: 'pursuit-step' }],
    },
    {
      kind: 'at-frame', match: { fx: 'flip-result', player: 'opp', ok: false },
      text: (ctx) => pursuitResult(ctx, false),
      highlight: [{ kind: 'judge-card', parts: ['combo'] }, { kind: 'result-text', ok: false }, { kind: 'hand-count', owner: 'opp' }],
    },
    {
      kind: 'at-frame', match: { fx: 'flip-result', player: 'me', ok: true },
      text: (ctx) => pursuitResult(ctx, true),
      highlight: [{ kind: 'judge-card', parts: ['combo'] }, { kind: 'result-text', ok: true }],
    },
    {
      kind: 'explain', hideSpotlight: true,
      text: (ctx) => {
        const { atk, def } = mine(ctx);
        const card = getCard(pursuit);
        return `這張追擊卡的攻擊力是 ${card.atk}，總攻擊從 ${atk - card.atk} 增加到 ${atk}。\n它的防禦力是 ${card.def}，總防禦仍是 ${def}。\n下一課會用這個局面計算傷害。`;
      },
      highlight: [
        { kind: 'pursuit-card', owner: 'me', parts: ['atk', 'def'] },
        { kind: 'total', stat: 'atk', owner: 'me' },
        { kind: 'total', stat: 'def', owner: 'me' },
      ],
    },
  ],
};

const goal = '打贏這場戰鬥吧！';

export const FULL_TURN: TutorialChapter = {
  ...pursuitSetup,
  steps: [
    { kind: 'opponent-play', card: enemy },
    { kind: 'auto-play', card: reply },
    {
      kind: 'at-frame', match: { fx: 'calc' }, skipEarlier: true,
      text: (ctx) => `剛才的追擊讓你的總攻擊變成 ${mine(ctx).atk}。\n${damageLine(ctx, 'opp')}\n${damageLine(ctx, 'me')}`,
      highlight: [{ kind: 'pursuit-card', owner: 'me', parts: ['atk'] }, { kind: 'total', stat: 'atk', owner: 'me' }],
    },
    {
      kind: 'at-frame', match: { fx: 'damage' },
      text: `每受到 1 點傷害，就從牌組移 1 張卡到怒氣區。`,
      highlight: [{ kind: 'deck-count', owner: 'me' }, { kind: 'rage-zone', owner: 'me' }],
    },
    {
      kind: 'explain', text: `接下來是歸還。看看你打出的招式和追擊卡會去哪裡。`,
      highlight: [{ kind: 'combat-side', owner: 'me' }, { kind: 'exp-zone', owner: 'me' }],
    },
    {
      kind: 'at-frame', match: { fx: 'return' },
      text: (ctx) => `歸還後，你的經驗區多了 ${fxOf(ctx, 'return').count[meOf(ctx)]} 張牌。招式先進去，追擊卡接在後面。`,
      highlight: [{ kind: 'combat-side', owner: 'me' }, { kind: 'exp-zone', owner: 'me' }],
    },
    {
      kind: 'at-frame', match: { fx: 'turn-end' },
      text: `回合結束，先攻方與後攻方交換。下一回合換你先攻！`,
      highlight: [{ kind: 'phase', phase: '回合結束' }, { kind: 'initiative' }],
    },
    {
      kind: 'at-frame', match: { fx: 'draw' },
      text: `回合開始時先處理效果，接著雙方各抽 1 張。第 1 回合會略過抽牌和爆發。`,
      highlight: [{ kind: 'phase', phase: '抽牌' }, { kind: 'deck-count', owner: 'me' }, { kind: 'hand-count', owner: 'me' }],
    },
    {
      kind: 'play', card: burst,
      text: '爆發時，可以把 1 張手牌放進經驗區，再抽 2 張。這次試著用框起的牌爆發。\n點擊或拖曳至經驗區。',
      highlight: [{ kind: 'phase', phase: '爆發' }, { kind: 'exp-zone', owner: 'me' }],
    },
    {
      kind: 'at-frame', match: { fx: 'burst', player: 'me' },
      text: (ctx) => `你抽了 2 張牌，經驗區現在有 ${mine(ctx).exp.length} 張。\n抽的牌來自牌組，牌組也少了 2 張，剩 ${mine(ctx).deckCount} 張。牌組就是生命，爆發是用生命換手牌和經驗。`,
      highlight: [{ kind: 'exp-zone', owner: 'me' }, { kind: 'hand-count', owner: 'me' }, { kind: 'deck-count', owner: 'me' }],
    },
    { kind: 'opponent-skip' },
    {
      kind: 'play', card: equipment,
      text: (ctx) => `增益階段可以打出 1 張符合經驗需求的裝備或增益。你有 ${mine(ctx).exp.length} 張經驗，可以打出這張裝備。\n點擊或拖曳至裝備增益區。`,
      highlight: [{ kind: 'phase', phase: '增益' }, { kind: 'exp-zone', owner: 'me' }, { kind: 'hand-card', cardId: equipment, parts: ['exp'] }],
    },
    { kind: 'opponent-skip' },
    {
      kind: 'explain', text: `練習木劍的效果是我方 +1+0：裝在裝備增益區，你的總攻擊就一直多 1。出招後可以在總攻擊看到。`,
      highlight: [{ kind: 'gear-zone', owner: 'me' }],
    },
    {
      kind: 'explain', text: `準備完成，這回合由你先出招。\n${goal}\n提示：雙方招式卡疊都是空的，手上的招式都在範圍內。攻擊力越高，對手的牌組掉得越多。`,
      highlight: [{ kind: 'phase', phase: '先手' }, { kind: 'total', stat: 'atk', owner: 'me' }],
    },
    { kind: 'free-play', goal, opponentCard: enemy },
  ],
};

const rangeExample = '紅心4';

export const RANGE_COMBAT: TutorialChapter = {
  characters: ['見習生', '教官'],
  first: 1,
  startPhase: '先手',
  hands: [[defend, rangeExample, attack], [opening, '黑桃9']],
  decks: [repeat('方塊6', 18), repeat('梅花7', 18)],
  steps: [
    { kind: 'opponent-play', card: opening },
    { kind: 'play', card: defend, text: `你的招式卡疊還是空的，所有連擊值都在範圍內。先打一張招式。${playInstruction}` },
    {
      kind: 'at-frame', match: { fx: 'pass', player: 'opp' },
      text: (ctx) => {
        const [lo, hi] = comboRange(ctx.view)!;
        return `雙方都有招式了。看兩邊招式卡疊頂牌的連擊值，現在的範圍是 ${lo}～${hi}，兩端都算。`;
      },
      highlight: [{ kind: 'top-combos' }],
    },
    {
      kind: 'explain',
      text: `手上這張招式的連擊值是 ${getCard(rangeExample).combo}，現在還在範圍內。對手已經收招，你還能繼續出招。`,
      highlight: [{ kind: 'hand-card', cardId: rangeExample, parts: ['combo'] }, { kind: 'pass-text', owner: 'opp' }],
    },
    {
      kind: 'play', card: attack,
      text: `先出連擊值 ${getCard(attack).combo} 的招式，看看頂牌改變後，出招範圍怎麼變。${playInstruction}`,
      highlight: [{ kind: 'hand-card', cardId: attack, parts: ['combo'] }],
    },
    {
      kind: 'at-frame', match: { fx: 'pass', player: 'me' },
      text: (ctx) => {
        const [lo, hi] = comboRange(ctx.view)!;
        return `範圍縮到 ${lo}～${hi}。剛才那張連擊值 ${getCard(rangeExample).combo} 的招式超出範圍了。手上沒有合法招式，你就會自動收招。`;
      },
      highlight: [{ kind: 'top-combos' }, { kind: 'hand-card', cardId: rangeExample, parts: ['combo'] }, { kind: 'pass-text', owner: 'me' }],
    },
  ],
};

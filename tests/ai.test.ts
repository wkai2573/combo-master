import { describe, expect, it } from 'vitest';
import { botChoice } from '../src/engine/bot';
import { Rng } from '../src/engine/rng';
import type { Opt, Request } from '../src/engine/types';
import { viewFor, type GameView, type PlayerView } from '../src/engine/view';
import { pick, scenario } from './helpers';

function makePlayerView(overrides: Partial<PlayerView> = {}): PlayerView {
  return {
    charId: '勇者',
    deckCount: 30,
    hand: [],
    discard: [],
    rage: [],
    exp: [],
    moves: [],
    stunt: [],
    pursuit: [],
    gear: [],
    buff: [],
    passed: false,
    atk: 0,
    def: 0,
    ...overrides,
  };
}

function makeGameView(overrides: Partial<GameView> = {}): GameView {
  return {
    me: 1,
    players: [makePlayerView({ charId: '勇者' }), makePlayerView({ charId: '刺客' })],
    first: 1,
    turn: 1,
    phase: '先手',
    log: [],
    winner: null,
    winReason: '',
    cheated: false,
    forfeited: false,
    prompt: null,
    waitingFor: 1,
    ...overrides,
  };
}

function visibleCard(id: string, uid: number, covered = false) {
  return { uid, id, covered, counters: 0 };
}

function beginnerPrompt(hand: string[], mine: Partial<PlayerView> = {}, theirs: Partial<PlayerView> = {}) {
  const cards = hand.map((id, index) => visibleCard(id, index + 1));
  const view = makeGameView({ players: [makePlayerView(theirs), makePlayerView({ hand: cards, ...mine })] });
  const req: Request = {
    player: 1, title: '先手步驟：選擇 1 張招式出招', min: 1, max: 1, dropZone: 'moves',
    options: cards.map(({ id, uid }) => ({ key: `c${uid}`, label: id, cardId: id, uid })),
  };
  return { req, view };
}

describe('新手的普通出招', () => {
  it('先手選平均能多接一張的方向，即使起始招式的攻擊是 0', () => {
    const { req, view } = beginnerPrompt(['梅花5', '黑桃7']);
    expect(botChoice(req, new Rng(42), view, 'beginner')).toEqual(['c2']);
  });

  it('手牌連擊值為 1、2、3、5、8、9 時先出 1', () => {
    const { req, view } = beginnerPrompt(['黑桃9', '黑桃8', '黑桃5', '黑桃3', '黑桃2', '黑桃1']);
    expect(botChoice(req, new Rng(42), view, 'beginner')).toEqual(['c6']);
  });

  it.each([
    { top: '黑桃1', choice: 'c2' },
    { top: '黑桃9', choice: 'c1' },
  ])('反擊時依對手最新的頂牌 $top 選擇能接續的方向', ({ top, choice }) => {
    const { req, view } = beginnerPrompt(['黑桃2', '黑桃8'], {}, { moves: [visibleCard(top, 20)] });
    req.title = '反擊步驟';
    req.options.push({ key: 'pass', label: '收招' });
    view.phase = '反擊';
    expect(botChoice(req, new Rng(42), view, 'beginner')).toEqual([choice]);
  });

  it.each([
    { limit: 1, choice: 'c2' },
    { limit: 2, choice: 'c1' },
  ])('反擊把本次出牌與後續重複連擊值一起算入破格容量 $limit', ({ limit, choice }) => {
    const { req, view } = beginnerPrompt(['黑桃1', '黑桃4', '紅心4'], {
      moves: [visibleCard('紅心1', 20)],
      exp: [visibleCard('黑桃2', 21, true)],
      breakCapacity: { used: 0, limit },
    }, { moves: [visibleCard('黑桃9', 22)] });
    req.title = '反擊步驟';
    req.options.push({ key: 'pass', label: '收招' });
    view.phase = '反擊';
    expect(botChoice(req, new Rng(42), view, 'beginner')).toEqual([choice]);
  });

  it('不把提示中不能出的手牌算進固定範圍的後續出招', () => {
    const { req, view } = beginnerPrompt(['黑桃2', '黑桃8', '黑桃3'], { exp: [visibleCard('黑桃1', 20)] });
    req.options.pop();
    expect(botChoice(req, new Rng(42), view, 'beginner')).toEqual(['c2']);
  });

  it('低值較多時選較高的並列招式，會計入自己的裏側經驗', () => {
    const { req, view } = beginnerPrompt(['黑桃2', '黑桃8'], {
      exp: [visibleCard('黑桃1', 20, true)],
      discard: [visibleCard('黑桃5', 21)],
    }, { discard: [visibleCard('紅心8', 22), visibleCard('紅心9', 23)] });
    expect(botChoice(req, new Rng(7), view, 'beginner')).toEqual(['c2']);
  });

  it('高值較多時選較低的並列招式，同值在不同區各計一張', () => {
    const { req, view } = beginnerPrompt(['黑桃2', '黑桃8'], {
      exp: [visibleCard('黑桃1', 20), visibleCard('黑桃9', 21)],
      discard: [visibleCard('黑桃9', 22)],
    });
    expect(botChoice(req, new Rng(42), view, 'beginner')).toEqual(['c1']);
  });

  it('高低張數相同時，在所有並列第一的牌中用可重現的亂數選擇', () => {
    const { req, view } = beginnerPrompt(['黑桃2', '黑桃8'], {
      exp: [visibleCard('紅心8', 20), visibleCard('黑桃5', 21)],
      discard: [visibleCard('紅心2', 22)],
    });
    const pick = (seed: number) => botChoice(req, new Rng(seed), view, 'beginner')[0];
    expect(new Set([0, 1, 2, 3, 4, 5].map(pick))).toEqual(new Set(['c1', 'c2']));
    expect(pick(42)).toBe(pick(42));
  });
});

describe('新手的特技出招', () => {
  const cardOption = (key: string, cardId: string): Opt => ({ key, cardId, label: cardId });

  it('有普通招式就打出，即使該招式也能支付特技費用', () => {
    const normal = cardOption('c1', '地雷陷阱');
    const req: Request = {
      player: 1, title: '反擊步驟', min: 1, max: 1, dropZone: 'moves',
      options: [normal, { key: 'stunt', label: '特技出招' }, { key: 'pass', label: '收招' }],
      stunt: { step: 'offer', choices: [{ move: cardOption('c2', '快速組裝'), costs: [normal] }] },
    };
    expect(botChoice(req, new Rng(42), makeGameView({ phase: '反擊' }), 'beginner')).toEqual(['c1']);
  });

  it('先選能以非招式支付的組合，再選其中連擊值最低的特技', () => {
    const low = cardOption('c2', '黑桃2');
    const middle = cardOption('c4', '黑桃4');
    const high = cardOption('c9', '黑桃9');
    const req: Request = {
      player: 1, title: '特技出招', min: 1, max: 1, dropZone: 'stunt',
      options: [high, low, middle, { key: 'cancel', label: '取消' }],
      stunt: {
        step: 'move',
        choices: [
          { move: high, costs: [cardOption('c10', '生命藥水')] },
          { move: low, costs: [cardOption('c3', '紅心2')] },
          { move: middle, costs: [cardOption('c5', '紅心4'), cardOption('c6', '木棍')] },
        ],
      },
    };
    expect(botChoice(req, new Rng(42), makeGameView({ phase: '反擊' }), 'beginner')).toEqual(['c4']);
  });

  it('支付時優先捨棄提示所列的非招式手牌', () => {
    const req: Request = {
      player: 1, title: '選擇特技費用', min: 1, max: 1,
      options: [cardOption('c5', '紅心4'), cardOption('c6', '木棍'), { key: 'cancel', label: '取消' }],
      stunt: { step: 'cost', move: cardOption('c4', '黑桃4') },
    };
    expect(botChoice(req, new Rng(42), makeGameView({ phase: '反擊' }), 'beginner')).toEqual(['c6']);
  });
});

describe('AI 決策：先手步驟出招', () => {
  const rng = new Rng(42);

  it('手牌有 0 攻卡與攻擊招式時，絕對不選 0 攻卡', () => {
    // 黑桃7 (攻0 守8 連擊7), 梅花5 (攻3 守3 連擊5)
    const options: Opt[] = [
      { key: 'c1', label: '黑桃7', uid: 1, cardId: '黑桃7' },
      { key: 'c2', label: '梅花5', uid: 2, cardId: '梅花5' },
    ];
    const req: Request = {
      player: 1,
      title: '先手步驟：選擇 1 張招式出招',
      options,
      min: 1,
      max: 1,
      dropZone: 'moves',
    };
    const view = makeGameView({
      players: [
        makePlayerView(),
        makePlayerView({
          hand: [
            { uid: 1, id: '黑桃7', covered: false, counters: 0 },
            { uid: 2, id: '梅花5', covered: false, counters: 0 },
          ],
        }),
      ],
    });

    const choice = botChoice(req, rng, view);
    expect(choice).toEqual(['c2']);
  });

  it('手牌有 [先] 標籤招式時，優先選出', () => {
    // 狙擊印記（弓箭手，攻4 守2 連擊1，帶 [先]）
    // 梅花5（攻3 守3 連擊5）
    const options: Opt[] = [
      { key: 'c1', label: '梅花5', uid: 1, cardId: '梅花5' },
      { key: 'c2', label: '狙擊印記', uid: 2, cardId: '狙擊印記' },
    ];
    const req: Request = {
      player: 1,
      title: '先手步驟：選擇 1 張招式出招',
      options,
      min: 1,
      max: 1,
      dropZone: 'moves',
    };
    const view = makeGameView({
      players: [
        makePlayerView(),
        makePlayerView({
          hand: [
            { uid: 1, id: '梅花5', covered: false, counters: 0 },
            { uid: 2, id: '狙擊印記', covered: false, counters: 0 },
          ],
        }),
      ],
    });

    const choice = botChoice(req, rng, view);
    expect(choice).toEqual(['c2']);
  });

  it('手牌全為 0 攻招式時，依然能合法出牌', () => {
    const options: Opt[] = [{ key: 'c1', label: '黑桃7', uid: 1, cardId: '黑桃7' }];
    const req: Request = {
      player: 1,
      title: '先手步驟：選擇 1 張招式出招',
      options,
      min: 1,
      max: 1,
      dropZone: 'moves',
    };
    const view = makeGameView();
    const choice = botChoice(req, rng, view);
    expect(choice).toEqual(['c1']);
  });

  it('手牌重心偏低（avgCombo < 5）時，先手優先打出低端邊緣牌', () => {
    // 黑桃1 (combo 1, atk 6, def 0)
    // 梅花5 (combo 5, atk 5, def 2)
    // 其他手牌：黑桃2 (combo 2), 黑桃3 (combo 3) -> avgCombo = (1 + 5 + 2 + 3) / 4 = 2.75 < 5
    const options: Opt[] = [
      { key: 'c1', label: '梅花5', uid: 1, cardId: '梅花5' },
      { key: 'c2', label: '黑桃1', uid: 2, cardId: '黑桃1' },
    ];
    const req: Request = {
      player: 1,
      title: '先手步驟：選擇 1 張招式出招',
      options,
      min: 1,
      max: 1,
      dropZone: 'moves',
    };
    const view = makeGameView({
      players: [
        makePlayerView(),
        makePlayerView({
          hand: [
            { uid: 1, id: '梅花5', covered: false, counters: 0 },
            { uid: 2, id: '黑桃1', covered: false, counters: 0 },
            { uid: 3, id: '黑桃2', covered: false, counters: 0 },
            { uid: 4, id: '黑桃3', covered: false, counters: 0 },
          ],
        }),
      ],
    });

    const choice = botChoice(req, rng, view);
    // 應優先出黑桃1 (低端邊緣)，以便後續接出 2、3
    expect(choice).toEqual(['c2']);
  });

  it('手牌重心偏高（avgCombo >= 5）時，先手優先打出高端邊緣牌', () => {
    // 黑桃9 (combo 9, atk 5, def 2)
    // 梅花5 (combo 5, atk 5, def 2)
    // 其他手牌：黑桃8 (combo 8, atk 6, def 0) -> avgCombo = (9 + 5 + 8) / 3 = 7.33 >= 5
    const options: Opt[] = [
      { key: 'c1', label: '梅花5', uid: 1, cardId: '梅花5' },
      { key: 'c2', label: '黑桃9', uid: 2, cardId: '黑桃9' },
    ];
    const req: Request = {
      player: 1,
      title: '先手步驟：選擇 1 張招式出招',
      options,
      min: 1,
      max: 1,
      dropZone: 'moves',
    };
    const view = makeGameView({
      players: [
        makePlayerView(),
        makePlayerView({
          hand: [
            { uid: 1, id: '梅花5', covered: false, counters: 0 },
            { uid: 2, id: '黑桃9', covered: false, counters: 0 },
            { uid: 3, id: '黑桃8', covered: false, counters: 0 },
          ],
        }),
      ],
    });

    const choice = botChoice(req, rng, view);
    // 應優先出黑桃9 (高端邊緣)，以便後續接出 8
    expect(choice).toEqual(['c2']);
  });
});

describe('AI 決策：爆發階段', () => {
  const rng = new Rng(42);

  it('自身牌組張數 ≤ 6 時，禁止主動爆發（生命安全防線）', () => {
    const options: Opt[] = [{ key: 'c1', label: '梅花5', uid: 1, cardId: '梅花5' }];
    const req: Request = {
      player: 1,
      title: '爆發階段：可選擇 1 張手牌放入經驗區，然後抽 2',
      options,
      min: 0,
      max: 1,
      dropZone: 'exp',
    };
    const view = makeGameView({
      phase: '爆發',
      players: [makePlayerView(), makePlayerView({ deckCount: 6 })],
    });

    const choice = botChoice(req, rng, view);
    expect(choice).toEqual([]);
  });

  it('牌組健康時積極爆發，且優先棄置部位已佔用或無法穿戴的裝備', () => {
    // 布甲 (防具, equip)
    // 梅花5 (招式)
    const options: Opt[] = [
      { key: 'c1', label: '梅花5', uid: 1, cardId: '梅花5' },
      { key: 'c2', label: '布甲', uid: 2, cardId: '布甲' },
    ];
    const req: Request = {
      player: 1,
      title: '爆發階段：可選擇 1 張手牌放入經驗區，然後抽 2',
      options,
      min: 0,
      max: 1,
      dropZone: 'exp',
    };
    // 身上已經裝備了一件布甲 (防具已滿)
    const view = makeGameView({
      phase: '爆發',
      players: [
        makePlayerView(),
        makePlayerView({
          deckCount: 25,
          gear: [{ uid: 99, id: '布甲', covered: false, counters: 0 }],
          hand: [
            { uid: 1, id: '梅花5', covered: false, counters: 0 },
            { uid: 2, id: '布甲', covered: false, counters: 0 },
          ],
        }),
      ],
    });

    const choice = botChoice(req, rng, view);
    expect(choice).toEqual(['c2']);
  });
});

describe('AI 決策：增益階段', () => {
  const rng = new Rng(42);

  it('同時有裝備與增益可打時，優先選擇打出裝備', () => {
    // 木棍 (equip)
    // 生命藥水 (buff)
    const options: Opt[] = [
      { key: 'c1', label: '生命藥水', uid: 1, cardId: '生命藥水' },
      { key: 'c2', label: '木棍', uid: 2, cardId: '木棍' },
    ];
    const req: Request = {
      player: 1,
      title: '增益階段：可打出 1 張裝備或增益',
      options,
      min: 0,
      max: 1,
      dropZone: 'gear',
    };
    const view = makeGameView({ phase: '增益' });

    const choice = botChoice(req, rng, view);
    expect(choice).toEqual(['c2']);
  });
});

describe('AI 決策：觸發窗口與技能', () => {
  const rng = new Rng(42);

  it('遊俠瞄準 LV1：若頂牌判定會成功，選擇保留（keep）', () => {
    const req: Request = {
      player: 1,
      title: '【瞄準】牌組頂是【黑桃5】（連擊值 5），以目前範圍會判定成功。（剩 1 次）',
      options: [
        { key: 'keep', label: '就用這張' },
        { key: 'swap', label: '放到牌組底，改看下一張' },
      ],
      min: 1,
      max: 1,
    };
    const view = makeGameView({ phase: '追擊' });
    const choice = botChoice(req, rng, view);
    expect(choice).toEqual(['keep']);
  });

  it('遊俠瞄準 LV1：若頂牌判定會失敗且我方急需攻擊破防，選擇換底（swap）', () => {
    const req: Request = {
      player: 1,
      title: '【瞄準】牌組頂是【黑桃5】（連擊值 5），以目前範圍會判定失敗。（剩 1 次）',
      options: [
        { key: 'keep', label: '就用這張' },
        { key: 'swap', label: '放到牌組底，改看下一張' },
      ],
      min: 1,
      max: 1,
    };
    // 我方 atk 0，對方 def 5，需要攻擊破防
    const view = makeGameView({
      phase: '追擊',
      players: [makePlayerView({ def: 5 }), makePlayerView({ atk: 0 })],
    });
    const choice = botChoice(req, rng, view);
    expect(choice).toEqual(['swap']);
  });

  it('未受傷時，減傷效果不支付費用發動', () => {
    const req: Request = {
      player: 1,
      title: '【復仇之嚎】要發動嗎？將怒氣區上方 1 常卡加入手牌（怒3）',
      options: [
        { key: 'yes', label: '發動' },
        { key: 'no', label: '不發動' },
      ],
      min: 1,
      max: 1,
    };
    // 對方 atk 2，我方 def 5，沒有受到傷害
    const view = makeGameView({
      phase: '傷害',
      players: [makePlayerView({ atk: 2 }), makePlayerView({ def: 5 })],
    });
    const choice = botChoice(req, rng, view);
    expect(choice).toEqual(['no']);
  });
});

describe('AI 決策：不把自己的牌組打到 0 張', () => {
  const rng = new Rng(42);
  const confirmReq = (card: string): Request => ({
    player: 1,
    title: `是否發動【${card}】？（蓋2）`,
    options: [{ key: 'yes', label: '發動' }, { key: 'no', label: '不發動' }],
    min: 1,
    max: 1,
  });
  const withDeck = (deckCount: number) =>
    makeGameView({ players: [makePlayerView(), makePlayerView({ deckCount })] });

  it('強力過件、財富管理：牌組只剩 3 張以下時不發動，牌組夠多時照常發動', () => {
    for (const card of ['強力過件', '財富管理']) {
      expect(botChoice(confirmReq(card), rng, withDeck(3)), `${card} 剩 3 張`).toEqual(['no']);
      expect(botChoice(confirmReq(card), rng, withDeck(12)), `${card} 剩 12 張`).toEqual(['yes']);
    }
  });

  it('窗口選單裡會打光牌組的效果被略過', () => {
    const req: Request = {
      player: 1,
      title: '爆發後：選擇要發動的效果',
      options: [
        { key: 'e0', label: '【財富管理】將牌組上方 3 張卡以裏側放入經驗區（蓋1）' },
        { key: 'end', label: '結束（不再發動）' },
      ],
      min: 1,
      max: 1,
    };
    expect(botChoice(req, rng, withDeck(3))).toEqual(['end']);
    expect(botChoice(req, rng, withDeck(20))).toEqual(['e0']);
  });
});

describe('AI 決策：反擊步驟出招與收招保留', () => {
  const rng = new Rng(42);

  it('能達成划算攻擊（淨破防 ≥ 3 點）時，積極出招不收招', () => {
    // 對手出黑桃4 (combo 4, def 5)
    // 我方有黑桃2 (combo 2, atk 5) 和黑桃3 (combo 3, atk 4)
    // 預期 atk: 5 + 4 = 9，淨破防 9 - 5 = 4 >= 3
    const req: Request = {
      player: 1,
      title: '反擊步驟：選擇 1 張招式出招，或收招',
      options: [
        { key: 'c1', label: '黑桃2', uid: 1, cardId: '黑桃2' },
        { key: 'pass', label: '收招' },
      ],
      min: 1,
      max: 1,
      dropZone: 'moves',
    };
    const view = makeGameView({
      phase: '反擊',
      players: [
        makePlayerView({ moves: [{ uid: 99, id: '黑桃4', covered: false, counters: 0 }], def: 5 }),
        makePlayerView({
          hand: [
            { uid: 1, id: '黑桃2', covered: false, counters: 0 },
            { uid: 2, id: '黑桃3', covered: false, counters: 0 },
          ],
        }),
      ],
    });

    const choice = botChoice(req, rng, view);
    expect(choice).toEqual(['c1']);
  });

  it('無法破防（淨破防 < 3）且對手威脅低（受傷 ≤ 3 點）時，主動收招保留手牌', () => {
    // 對方 def 15, atk 2；我方只有梅花5 (atk 3)，手牌無其他卡
    // 預期淨破防 3 - 15 = -12 < 3；且威脅傷 2 - 0 = 2 <= 3
    const req: Request = {
      player: 1,
      title: '反擊步驟：選擇 1 張招式出招，或收招',
      options: [
        { key: 'c1', label: '梅花5', uid: 1, cardId: '梅花5' },
        { key: 'pass', label: '收招' },
      ],
      min: 1,
      max: 1,
      dropZone: 'moves',
    };
    const view = makeGameView({
      phase: '反擊',
      players: [
        makePlayerView({ atk: 2, def: 15, moves: [{ uid: 99, id: '黑桃4', covered: false, counters: 0 }] }),
        makePlayerView({
          hand: [{ uid: 1, id: '梅花5', covered: false, counters: 0 }],
        }),
      ],
    });

    const choice = botChoice(req, rng, view);
    expect(choice).toEqual(['pass']);
  });

  it('無法破防但對手高攻（受傷 ≥ 4 點）時，出高防招式防守減傷，不收招', () => {
    // 對手 atk 8, def 15；我方 def 0（直接收招受傷 8 >= 4）
    // 我方有黑桃7 (守8) 和梅花5 (守3)
    const req: Request = {
      player: 1,
      title: '反擊步驟：選擇 1 張招式出招，或收招',
      options: [
        { key: 'c1', label: '梅花5', uid: 1, cardId: '梅花5' },
        { key: 'c2', label: '黑桃7', uid: 2, cardId: '黑桃7' },
        { key: 'pass', label: '收招' },
      ],
      min: 1,
      max: 1,
      dropZone: 'moves',
    };
    const view = makeGameView({
      phase: '反擊',
      players: [
        makePlayerView({ atk: 8, def: 15, moves: [{ uid: 99, id: '黑桃4', covered: false, counters: 0 }] }),
        makePlayerView({
          hand: [
            { uid: 1, id: '梅花5', covered: false, counters: 0 },
            { uid: 2, id: '黑桃7', covered: false, counters: 0 },
          ],
        }),
      ],
    });

    const choice = botChoice(req, rng, view);
    expect(choice).toEqual(['c2']); // 優先選出最高防禦的黑桃7 (守8) 抵擋傷害
  });

  it('我方手牌資源優勢（多 ≥ 2 張）時切換為策略 A（連擊潛力優先）', () => {
    // 對方出黑桃1 (combo 1)
    // 我方手牌有 4 張，對方手牌 2 張（handDelta = 2 >= 2）
    // 我方候選卡：
    // c1: 梅花5 (combo 5，出招後範圍為 1~5，能連鎖手牌中的黑桃2、黑桃3、黑桃4，chainable 達 3 張)
    // c2: 黑桃1 (combo 1，出招後範圍為 1~1，無法連鎖黑桃2、3、4，chainable 為 0)
    const req: Request = {
      player: 1,
      title: '反擊步驟：選擇 1 張招式出招，或收招',
      options: [
        { key: 'c1', label: '梅花5', uid: 1, cardId: '梅花5' },
        { key: 'c2', label: '黑桃1', uid: 2, cardId: '黑桃1' },
        { key: 'pass', label: '收招' },
      ],
      min: 1,
      max: 1,
      dropZone: 'moves',
    };
    const view = makeGameView({
      phase: '反擊',
      players: [
        makePlayerView({
          moves: [{ uid: 99, id: '黑桃1', covered: false, counters: 0 }],
          def: 0,
          hand: [
            { uid: 10, id: '梅花5', covered: false, counters: 0 },
            { uid: 11, id: '梅花5', covered: false, counters: 0 },
          ],
        }),
        makePlayerView({
          hand: [
            { uid: 1, id: '梅花5', covered: false, counters: 0 },
            { uid: 2, id: '黑桃1', covered: false, counters: 0 },
            { uid: 3, id: '黑桃2', covered: false, counters: 0 },
            { uid: 4, id: '黑桃3', covered: false, counters: 0 },
          ],
        }),
      ],
    });

    const choice = botChoice(req, rng, view);
    // 策略 A 下，梅花5 能擴展連擊空間連鎖後續 3 張牌，連擊潛力最高
    expect(choice).toEqual(['c1']);
  });

  it('雙方手牌充裕時採用策略 C（逼退對手優先，壓縮範圍）', () => {
    // 對方出黑桃5 (combo 5)，對方手牌 4 張，我方手牌 4 張（handDelta = 0 < 2）
    // 我方候選卡：
    // c1: 梅花5 (combo 5，與對方相同連擊值，直接將範圍鎖在 5~5，逼退對手)
    // c2: 梅花1 (combo 1，範圍 1~5)，但手牌沒有高攻的中間值可以接。
    const req: Request = {
      player: 1,
      title: '反擊步驟：選擇 1 張招式出招，或收招',
      options: [
        { key: 'c1', label: '梅花5', uid: 1, cardId: '梅花5' },
        { key: 'c2', label: '梅花1', uid: 2, cardId: '梅花1' },
        { key: 'pass', label: '收招' },
      ],
      min: 1,
      max: 1,
      dropZone: 'moves',
    };
    const view = makeGameView({
      phase: '反擊',
      players: [
        makePlayerView({
          moves: [{ uid: 99, id: '黑桃5', covered: false, counters: 0 }],
          def: 0,
          hand: Array.from({ length: 4 }, (_, i) => ({ uid: 10 + i, id: '黑桃5', covered: false, counters: 0 })),
        }),
        makePlayerView({
          hand: [
            { uid: 1, id: '梅花5', covered: false, counters: 0 },
            { uid: 2, id: '梅花1', covered: false, counters: 0 },
            { uid: 3, id: '黑桃7', covered: false, counters: 0 },
            { uid: 4, id: '紅心5', covered: false, counters: 0 },
          ],
        }),
      ],
    });

    const choice = botChoice(req, rng, view);
    // 策略 C 下，梅花5 (combo 5) 壓迫度與定住連擊值加分最高，優先打出逼退對手
    expect(choice).toEqual(['c1']);
  });

  it('受傷威脅高時，動態防禦權重提升，優先打出高防招式防守', () => {
    // 對手出黑桃2 (combo 2)，總攻擊 8，我方總防禦 0（threat = 8，defWeight = 2.0）
    // 我方手牌候選卡（同為 combo 1，連擊結構完全一致）：
    // c1: 黑桃1 (combo 1, atk 6, def 0)
    // c2: 梅花1 (combo 1, atk 2, def 6)
    const req: Request = {
      player: 1,
      title: '反擊步驟：選擇 1 張招式出招，或收招',
      options: [
        { key: 'c1', label: '黑桃1', uid: 1, cardId: '黑桃1' },
        { key: 'c2', label: '梅花1', uid: 2, cardId: '梅花1' },
        { key: 'pass', label: '收招' },
      ],
      min: 1,
      max: 1,
      dropZone: 'moves',
    };
    const view = makeGameView({
      phase: '反擊',
      players: [
        makePlayerView({
          atk: 8,
          def: 0,
          moves: [{ uid: 99, id: '黑桃2', covered: false, counters: 0 }],
          hand: [{ uid: 10, id: '黑桃2', covered: false, counters: 0 }],
        }),
        makePlayerView({
          atk: 0,
          def: 0,
          hand: [
            { uid: 1, id: '黑桃1', covered: false, counters: 0 },
            { uid: 2, id: '梅花1', covered: false, counters: 0 },
          ],
        }),
      ],
    });

    const choice = botChoice(req, rng, view);
    // 高威脅下梅花1 (def 6 * 2.0 = 12) 權重顯著超越黑桃1，優先出梅花1減傷
    expect(choice).toEqual(['c2']);
  });

  it('威脅低且確認破防時，溢出攻擊力享有更高權重，優先打出高攻招式', () => {
    // 對手出黑桃2 (combo 2)，總攻擊 0，我方總防禦 5（threat = 0，defWeight = 0.4）
    // 對手總防禦 0（確認破防，溢出攻擊享有 1.5 倍加成）
    // 我方手牌候選卡（同為 combo 1）：
    // c1: 黑桃1 (combo 1, atk 6, def 0)
    // c2: 梅花1 (combo 1, atk 2, def 6)
    const req: Request = {
      player: 1,
      title: '反擊步驟：選擇 1 張招式出招，或收招',
      options: [
        { key: 'c1', label: '黑桃1', uid: 1, cardId: '黑桃1' },
        { key: 'c2', label: '梅花1', uid: 2, cardId: '梅花1' },
        { key: 'pass', label: '收招' },
      ],
      min: 1,
      max: 1,
      dropZone: 'moves',
    };
    const view = makeGameView({
      phase: '反擊',
      players: [
        makePlayerView({
          atk: 0,
          def: 0,
          moves: [{ uid: 99, id: '黑桃2', covered: false, counters: 0 }],
          hand: [{ uid: 10, id: '黑桃2', covered: false, counters: 0 }],
        }),
        makePlayerView({
          atk: 0,
          def: 5,
          hand: [
            { uid: 1, id: '黑桃1', covered: false, counters: 0 },
            { uid: 2, id: '梅花1', covered: false, counters: 0 },
          ],
        }),
      ],
    });

    const choice = botChoice(req, rng, view);
    // 低威脅下破防溢出攻擊激勵黑桃1 (atk 6 + 9 = 15)，大幅超越梅花1
    expect(choice).toEqual(['c1']);
  });

  it('對手手牌少時（策略 A），優先選擇維持較寬連擊範圍之招式', () => {
    // 對手出黑桃3 (combo 3)，對手手牌 1 張，我方手牌 3 張（handDelta = 2 >= 2，策略 A）
    // 兩張候選卡攻守數值完全相同（皆為 atk 3, def 5）：
    // c1: 梅花7 (combo 7，出招後範圍為 3~7，寬度為 4)
    // c2: 黑桃4 (combo 4，出招後範圍為 3~4，寬度為 1)
    const req: Request = {
      player: 1,
      title: '反擊步驟：選擇 1 張招式出招，或收招',
      options: [
        { key: 'c1', label: '梅花7', uid: 1, cardId: '梅花7' },
        { key: 'c2', label: '黑桃4', uid: 2, cardId: '黑桃4' },
        { key: 'pass', label: '收招' },
      ],
      min: 1,
      max: 1,
      dropZone: 'moves',
    };
    const view = makeGameView({
      phase: '反擊',
      players: [
        makePlayerView({
          atk: 0,
          def: 0,
          moves: [{ uid: 99, id: '黑桃3', covered: false, counters: 0 }],
          hand: [{ uid: 10, id: '黑桃3', covered: false, counters: 0 }],
        }),
        makePlayerView({
          atk: 0,
          def: 0,
          hand: [
            { uid: 1, id: '梅花7', covered: false, counters: 0 },
            { uid: 2, id: '黑桃4', covered: false, counters: 0 },
            { uid: 3, id: '黑桃9', covered: false, counters: 0 },
          ],
        }),
      ],
    });

    const choice = botChoice(req, rng, view);
    // 策略 A 下，梅花7 的開口寬度 (4) 享有 openWidthBonus 加分，優於黑桃4 (寬度 1)
    expect(choice).toEqual(['c1']);
  });
});

function middleStuntCounter(normalId: string, stuntId: string, costId: string, theirs: Partial<PlayerView>) {
  const mine = [normalId, stuntId, costId].map((id, index) => visibleCard(id, index + 1));
  const [normal, stunt, cost] = mine.map(({ id, uid }) => ({ key: `c${uid}`, label: id, cardId: id, uid }));
  const req: Request = {
    player: 1, title: '反擊步驟', min: 1, max: 1, dropZone: 'moves',
    options: [normal, { key: 'stunt', label: '特技出招' }, { key: 'pass', label: '收招' }],
    stunt: { step: 'offer', choices: [{ move: stunt, costs: [cost] }] },
  };
  const view = makeGameView({ phase: '反擊', players: [
    makePlayerView({ moves: [visibleCard(normalId, 20)], ...theirs }),
    makePlayerView({ hand: mine, moves: [visibleCard(normalId, 21)] }),
  ] });
  return { req, view, normal, stunt, cost };
}

describe('中手的特技出招', () => {
  it('算入窄範圍的追擊收益後，只有特技能造成 3 點預估傷害時進攻', () => {
    const { req, view } = middleStuntCounter('黑桃3', '黑桃1', '梅花1', { def: 6 });
    expect(botChoice(req, new Rng(42), view)).toEqual(['stunt']);
  });

  it('特技只能預估造成 2 點時收招，不計入範圍外或超過破格容量的後續出招', () => {
    const { req, view } = middleStuntCounter('黑桃3', '黑桃1', '梅花1', { def: 7 });
    view.players[1].hand.push(visibleCard('方塊2', 4), visibleCard('紅心3', 5));
    expect(botChoice(req, new Rng(42), view)).toEqual(['pass']);
  });

  it.each([
    { stunt: '紅心7', cost: '方塊7', gain: 1, choice: 'c1' },
    { stunt: '黑桃1', cost: '梅花1', gain: 2, choice: 'stunt' },
  ])('普通招式已能造成 3 點傷害時，特技多打 $gain 點選 $choice', ({ stunt, cost, choice }) => {
    const { req, view } = middleStuntCounter('黑桃3', stunt, cost, { def: 4 });
    expect(botChoice(req, new Rng(42), view)).toEqual([choice]);
  });

  it.each([
    { incoming: 3, choice: 'pass' },
    { incoming: 4, choice: 'stunt' },
  ])('進攻不可行且只有特技能減傷時，受到 $incoming 點選 $choice', ({ incoming, choice }) => {
    const { req, view } = middleStuntCounter('方塊2', '黑桃7', '紅心7', { atk: incoming, def: 20 });
    expect(botChoice(req, new Rng(42), view)).toEqual([choice]);
  });

  it.each([
    { stunt: '梅花7', cost: '紅心7', incoming: 7, choice: 'c1' },
    { stunt: '方塊6', cost: '紅心6', incoming: 7, choice: 'stunt' },
    { stunt: '黑桃7', cost: '紅心7', incoming: 4, choice: 'c1' },
  ])('普通招式已能擋 4 點時，依 $stunt 實際多擋的傷害選 $choice', ({ stunt, cost, incoming, choice }) => {
    const { req, view } = middleStuntCounter('黑桃3', stunt, cost, { atk: incoming, def: 20 });
    expect(botChoice(req, new Rng(42), view)).toEqual([choice]);
  });

  it('優先支付範圍外的費用牌，留下能讓特技計畫達 3 點傷害的招式', () => {
    const { req, view, normal: inside, stunt: move, cost: outside } =
      middleStuntCounter('地雷陷阱', '快速組裝', '捕熊陷阱', { def: 4 });
    view.players[1].moves = [visibleCard('黑桃1', 20)];
    view.players[0].moves = [visibleCard('黑桃4', 21)];
    req.stunt = { step: 'offer', choices: [{ move, costs: [inside, outside] }] };

    expect(botChoice(req, new Rng(42), view)).toEqual(['stunt']);
    const costReq: Request = {
      player: 1, title: '選擇特技費用', min: 1, max: 1,
      options: [inside, outside, { key: 'cancel', label: '取消' }],
      stunt: { step: 'cost', move },
    };
    expect(botChoice(costReq, new Rng(42), view)).toEqual(['c3']);
  });
});

describe('老手的戰鬥預判', () => {
  it('首動收招能直接結算並確定取勝時，收招保留手牌', () => {
    const { req, view } = beginnerPrompt(['黑桃9'], { atk: 5 }, { deckCount: 4, moves: [visibleCard('黑桃6', 20)] });
    req.options.push({ key: 'pass', label: '收招' });
    view.phase = '反擊';
    expect(botChoice({ ...req, title: '反擊步驟', passSkipsPursuit: true }, new Rng(42), view, 'veteran')).toEqual(['pass']);
  });

  it('對手手牌張數會影響先手對反擊及我方下一次接招的預判', () => {
    const { req, view } = beginnerPrompt(['黑桃1', '梅花3', '黑桃2']);
    const choose = () => botChoice(req, new Rng(42), view, 'veteran');
    expect(choose()).toEqual(['c1']);
    view.players[0].hand = [40, 41].map((uid) => ({ ...visibleCard('黑桃5', uid), id: null }));
    expect(choose()).toEqual(['c3']);
  });

  it('預判對手沒牌可接時，辨認嘲諷仍能讓自己打出下一招', () => {
    const { req, view } = beginnerPrompt(['黑桃1', '嘲諷'], {
      exp: [visibleCard('紅心2', 10), visibleCard('方塊4', 11)],
    }, { deckCount: 7 });
    expect(botChoice(req, new Rng(42), view, 'veteran')).toEqual(['c2']);
  });

  it('牌組只剩一張且可安全直接結算時，收招避開追擊歸零', () => {
    const { req, view } = beginnerPrompt(['黑桃9'], { deckCount: 1, def: 2 }, {
      atk: 1, moves: [visibleCard('黑桃6', 20)],
    });
    req.options.push({ key: 'pass', label: '收招' });
    view.phase = '反擊';
    expect(botChoice({ ...req, passSkipsPursuit: true }, new Rng(42), view, 'veteran')).toEqual(['pass']);
  });

  it('直接收招必敗時用仍能減傷並威脅對方牌組的招式反擊', () => {
    const { req, view } = beginnerPrompt(['黑桃1', '黑桃9'], { deckCount: 4 }, {
      atk: 4, deckCount: 5, moves: [visibleCard('黑桃4', 20)],
    });
    req.options.push({ key: 'pass', label: '收招' });
    view.phase = '反擊';
    expect(botChoice({ ...req, passSkipsPursuit: true }, new Rng(42), view, 'veteran')).toEqual(['c2']);
  });

  it('普通與特技都能打出同一張牌且範圍相同時，使用普通出招保留費用牌', () => {
    const { req, view, normal, cost } = middleStuntCounter('黑桃3', '梅花3', '紅心3', { passed: true });
    req.stunt = { step: 'offer', choices: [{ move: normal, costs: [cost] }] };
    expect(botChoice(req, new Rng(42), view, 'veteran')).toEqual(['c1']);
  });

  it('評估特技費用時，保留原有範圍裡可以接出的關鍵手牌', () => {
    const { view, normal, stunt, cost } = middleStuntCounter('地雷陷阱', '快速組裝', '捕熊陷阱', { passed: true, def: 2 });
    view.players[1].moves = [visibleCard('方塊2', 22)];
    view.players[0].moves = [visibleCard('黑桃4', 23)];
    const req: Request = {
      player: 1, title: '選擇特技費用', min: 1, max: 1,
      options: [normal, cost, { key: 'cancel', label: '取消' }],
      stunt: { step: 'cost', move: stunt },
    };
    expect(botChoice(req, new Rng(42), view, 'veteran')).toEqual(['c3']);
  });

  it('只替換隱藏的手牌、裏側經驗、怒氣與牌組牌面，不會改變同一提示的選擇', () => {
    const from = (hidden: string) => scenario({
      singlePhase: true,
      p0: { hand: ['黑桃5', hidden], exp: [hidden], rage: [hidden], deck: Array(20).fill(hidden) },
      p1: { hand: ['黑桃1', '梅花3', '黑桃2'], deck: Array(20).fill(hidden), rage: [hidden] },
    });
    const a = from('方塊1');
    const b = from('方塊9');
    for (const game of [a, b]) {
      game.state.players[0].zones.exp[0].covered = true;
      pick(game, '黑桃5');
    }
    const first = viewFor(a, 1, false);
    const second = viewFor(b, 1, false);
    expect(first.prompt?.passSkipsPursuit).toBe(true);
    expect(first).toEqual(second);
    expect(botChoice(first.prompt!, new Rng(42), first, 'veteran'))
      .toEqual(botChoice(second.prompt!, new Rng(42), second, 'veteran'));
  });
});

describe('AI 相容性：無視角時平滑降級', () => {
  const rng = new Rng(42);

  it('未傳入 view 時，botChoice 依然能回傳合法選項', () => {
    const req: Request = {
      player: 1,
      title: '先手步驟：選擇 1 張招式出招',
      options: [
        { key: 'c1', label: '黑桃5' },
        { key: 'c2', label: '黑桃6' },
      ],
      min: 1,
      max: 1,
    };
    const choice = botChoice(req, rng);
    expect(choice.length).toBe(1);
    expect(['c1', 'c2']).toContain(choice[0]);
  });
});

import { describe, expect, it } from 'vitest';
import { getCard, PLAYABLE_CARDS } from '../src/data/cards';
import { playables, pursuitWouldSucceed, returnStep } from '../src/engine/combat';
import { pay } from '../src/engine/cost';
import { directHit, fire, query } from '../src/engine/effects';
import { Z } from '../src/engine/ops';
import { drive, names, pick, scenario } from './helpers';

const advantage = 'Ex-先手優勢';

describe('第 569 版新卡', () => {
  it('九張招式與裝備進入組牌池', () => {
    const ids = PLAYABLE_CARDS.map((card) => card.id);
    expect(ids).toEqual(expect.arrayContaining([
      '毒素', '快速組裝', '潛入暗影', '森林之后', '黃金守則', '回收箭矢', '弩砲', '追擊戰衣', '0利率',
    ]));
    expect(ids).not.toContain(advantage);
  });

  it('毒素在經驗區發動可蓋到自己，進棄牌區後觸發黃金守則', () => {
    const g = scenario({
      singlePhase: true,
      p0: { hand: ['毒藥'], exp: ['毒素', '黑桃2'], gear: ['黃金守則'], rage: ['黑桃7', '黑桃8'] },
      p1: { hand: ['黑桃5', '紅心5'] },
    });
    expect(g.pending?.title).toContain('毒素');
    pick(g, '發動');
    expect(names(g, 0, 'discard')).toEqual(['毒素']);
    expect(names(g, 1, 'exp')).toEqual(['Ex-中毒']);
    expect(names(g, 0, 'exp')).toEqual(['Ex-中毒', '黑桃2']);
    drive(fire(g, 0, 'turnEnd'));
    expect(names(g, 0, 'rage')).toEqual(['黑桃8']);
    expect(names(g, 0, 'deck')[0]).toBe('黑桃7');
  });

  it('毒素因直擊或怒氣費用進入棄牌區也會施加中毒', () => {
    const g = scenario({ phase: '回合開始', singlePhase: true, p0: { deck: ['毒素', '黑桃9'], rage: ['毒素'] }, p1: {} });
    drive(directHit(g, 0, 0, 1));
    drive(pay(g, 0, { rage: 1 }));
    expect(names(g, 0, 'discard')).toEqual(['毒素', '毒素']);
    expect(names(g, 1, 'exp')).toEqual(['Ex-中毒', 'Ex-中毒']);
  });

  it('快速組裝能用不同連擊值的陷阱付特技費，再將該陷阱放到招式卡疊底', () => {
    const g = scenario({
      singlePhase: true,
      p0: { hand: ['黑桃5', '快速組裝', '煙霧陷阱', '黑桃9'], exp: ['黑桃2'] },
      p1: { hand: ['黑桃6', '紅心6'] },
    });
    pick(g, '黑桃5');
    pick(g, '黑桃6');
    pick(g, '特技出招');
    pick(g, '快速組裝');
    expect(g.pending?.options.map((o) => o.label)).toEqual(['煙霧陷阱', '取消']);
    pick(g, '煙霧陷阱');
    pick(g, '確認特技出招');
    pick(g, '發動');
    expect(names(g, 0, 'moves')).toEqual(['煙霧陷阱', '黑桃5']);
    expect(names(g, 0, 'stunt')).toEqual(['快速組裝']);
    expect(names(g, 0, 'discard')).toEqual([]);
  });

  it('潛入暗影保留本次新放入的 Ex，並在下次出招移除', () => {
    const g = scenario({
      singlePhase: true,
      p0: { hand: ['潛入暗影', '黑桃5'], exp: ['黑桃1', '黑桃2'], buff: [advantage] },
      p1: { hand: ['黑桃6', '紅心6'] },
    });
    const previous = Z(g, 0, 'buff')[0];
    pick(g, '潛入暗影');
    pick(g, '發動');
    expect(names(g, 0, 'buff')).toEqual([advantage]);
    expect(Z(g, 0, 'buff')[0]).not.toBe(previous);
    pick(g, '黑桃6');
    pick(g, '黑桃5');
    expect(names(g, 0, 'buff')).toEqual([]);
  });

  it.each([[[advantage], [advantage, advantage], 1], [[advantage], [advantage], 0]] as const)(
    '回合開始比較雙方的先手優勢數量', (mine, foe, first) => {
      const g = scenario({ phase: '回合開始', singlePhase: true, p0: { buff: [...mine] }, p1: { buff: [...foe] } });
      expect(g.state.first).toBe(first);
      expect(names(g, 0, 'buff')).toEqual([]);
      expect(names(g, 1, 'buff')).toEqual([]);
    },
  );

  it('森林之后只限制後攻回合出招，並計入裏側經驗的先手卡', () => {
    const g = scenario({ phase: '回合開始', singlePhase: true, p0: { hand: ['伏擊', '黑桃2'], exp: ['~狩獵印記', '塗毒'], gear: ['森林之后'] }, p1: {} });
    expect(query(g, 0, 'flatDef')).toBe(1);
    expect(playables(g, 0).map((card) => card.id)).toEqual(['伏擊', '黑桃2']);
    g.state.first = 1;
    expect(playables(g, 0).map((card) => card.id)).toEqual(['黑桃2']);
  });

  it('回收箭矢只回收行首帶追擊標籤的卡，且費用不超過可回收張數', () => {
    const g = scenario({
      singlePhase: true,
      p0: { hand: ['回收箭矢'], exp: ['黑桃1', '黑桃2', '黑桃3'], discard: ['追跡箭矢', '魅影射擊', '箭雨'] },
      p1: { hand: ['黑桃7', '紅心7'] },
    });
    expect(g.pending?.options.map((o) => o.label)).toEqual(['不發動', '蓋1', '蓋2']);
    pick(g, '蓋2');
    expect(names(g, 0, 'hand')).toEqual(['追跡箭矢', '魅影射擊']);
    expect(names(g, 0, 'discard')).toEqual(['箭雨']);
    expect(Z(g, 0, 'exp').map((card) => card.covered)).toEqual([true, true, false]);
  });

  it('弩砲依招式疊頂限制出招，追擊戰衣使追擊卡以裏側歸還', () => {
    const g = scenario({
      phase: '回合開始', singlePhase: true,
      p0: { moves: ['追跡箭矢'], stunt: ['魅影射擊'], pursuit: ['地雷陷阱'], gear: ['弩砲', '追擊戰衣'], deck: ['追跡箭矢', '黑桃8'] },
      p1: { hand: ['黑桃1', '黑桃2', '黑桃3', '黑桃4', '黑桃5', '黑桃6', '黑桃7', '黑桃8', '黑桃9'] },
    });
    const allowed = playables(g, 1).map((card) => getCard(card.id).combo);
    expect(allowed).toHaveLength(8);
    expect(allowed).not.toContain(getCard('追跡箭矢').combo);
    expect(query(g, 0, 'flatDef')).toBe(3);
    expect(pursuitWouldSucceed(g, 0, Z(g, 0, 'deck')[0])).toBe(true);
    drive(returnStep(g));
    expect(Z(g, 0, 'exp').map((card) => [card.id, card.covered])).toEqual([
      ['追跡箭矢', false], ['魅影射擊', false], ['地雷陷阱', true],
    ]);
  });

  it('0利率一打出就把表側 Ex-貸款加入我方經驗區', () => {
    const g = scenario({ singlePhase: true, p0: { hand: ['0利率'], exp: ['黑桃1'] }, p1: { hand: ['黑桃9', '紅心9'] } });
    expect(names(g, 0, 'exp')).toEqual(['黑桃1', 'Ex-貸款']);
    expect(Z(g, 0, 'exp')[1].covered).toBe(false);
  });
});

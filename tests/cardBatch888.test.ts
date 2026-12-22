import { describe, expect, it } from 'vitest';
import { PLAYABLE_CARDS } from '../src/data/cards';
import { damageStep, playMove, returnStep, totalAtk, totalDef } from '../src/engine/combat';
import { pay } from '../src/engine/cost';
import { directHit, exZoneOf, fire, query } from '../src/engine/effects';
import { move, newCard, Z, type Gen } from '../src/engine/ops';
import { drive, names, pick, scenario } from './helpers';

const ex = 'Ex-元素之章';
const accept = (effect: Gen, fee?: string) => {
  const prompt = effect.next();
  expect(prompt.done).toBe(false);
  if (fee && !prompt.done) expect(prompt.value.title).toContain(fee);
  expect(effect.next(['yes']).done).toBe(true);
};

describe('第 888 版卡表的對戰效果', () => {
  it('九張效果卡開放組牌，Ex-元素之章登記為裝備', () => {
    const ids = PLAYABLE_CARDS.map((card) => card.id);
    expect(ids).toEqual(expect.arrayContaining([
      '有價無市', '元素之章', '有市無價', '鋼筋鐵骨', '劍舞', '火與雷之樂', '冰與火之歌', '怒氣收集者', '妖刀',
    ]));
    expect(ids).not.toContain(ex);
    expect(exZoneOf(ex)).toBe('gear');
  });

  it('普通新卡開放組牌，Ex 武器只由效果產生', () => {
    const ids = PLAYABLE_CARDS.map((card) => card.id);
    expect(ids).toEqual(expect.arrayContaining([
      '有價無市', '元素之章', '有市無價', '鋼筋鐵骨', '劍舞', '火與雷之樂', '冰與火之歌', '怒氣收集者', '妖刀',
    ]));
    expect(ids).not.toContain(ex);
    expect(exZoneOf(ex)).toBe('gear');
  });

  it.each([
    { gear: '冰與雷之曲', moves: ['冰霜護甲', '電弧'], hp: 2, hand: '黑桃4', hit: false },
    { gear: '火與雷之樂', moves: ['火球', '電弧'], hp: 1, hand: '黑桃1', hit: true },
    { gear: '冰與火之歌', moves: ['冰霜護甲', '火球'], hp: 3, hand: undefined, hit: true },
  ])('$gear 收招時依卡文順序結算', ({ gear, moves, hp, hand, hit }) => {
    const g = scenario({
      phase: '回合開始', singlePhase: true,
      p0: { gear: [gear], moves, exp: ['黑桃5', '黑桃6'], deck: ['黑桃1', '黑桃2'], rage: ['黑桃4'] },
    });
    accept(fire(g, 0, 'onPass'), '蓋2');
    expect(Z(g, 0, 'exp').every((card) => card.covered)).toBe(true);
    expect(Z(g, 0, 'deck')).toHaveLength(hp);
    expect(names(g, 0, 'hand')).toEqual(hand ? [hand] : []);
    expect(Z(g, 1, 'discard')).toHaveLength(Number(hit));
  });

  it('元素之章選擇不同區域的材料並換下原有武器', () => {
    const g = scenario({
      phase: '回合開始', singlePhase: true,
      p0: {
        hand: ['元素之章', '冰與雷之曲', '火與雷之樂'], gear: ['冰與雷之曲', '木棍'], discard: ['冰與火之歌'],
        exp: ['黑桃3', '黑桃4'],
      },
    });
    const cast = playMove(g, 0, Z(g, 0, 'hand')[0], true);
    expect(cast.next().value).toMatchObject({ title: expect.stringContaining('蓋2') });
    const choose = cast.next(['yes']);
    expect(choose.done).toBe(false);
    const equipped = Z(g, 0, 'gear')[0];
    if (!choose.done) expect(choose.value.options.map((option) => option.label)).toEqual(['冰與雷之曲（手牌）', '冰與雷之曲（裝備區）']);
    expect(cast.next([`c${equipped.uid}`]).done).toBe(true);
    expect(names(g, 0, 'deck').slice(-4)).toEqual(['冰與雷之曲', '火與雷之樂', '冰與火之歌', '木棍']);
    expect(names(g, 0, 'hand')).toEqual(['冰與雷之曲']);
    expect(names(g, 0, 'gear')).toEqual([ex]);
    move(g, Z(g, 0, 'gear')[0], 'deck');
    expect(names(g, 0, 'gear')).toEqual([]);
    expect(names(g, 0, 'deck')).not.toContain(ex);
  });

  it('元素之章少一種飾品時無法發動，也不會消耗經驗', () => {
    const g = scenario({
      phase: '回合開始', singlePhase: true,
      p0: { hand: ['元素之章', '冰與雷之曲', '火與雷之樂'], exp: ['黑桃3', '黑桃4'] },
    });
    drive(playMove(g, 0, Z(g, 0, 'hand')[0], true));
    expect(Z(g, 0, 'exp').some((card) => card.covered)).toBe(false);
    expect(names(g, 0, 'gear')).toEqual([]);
  });

  it.each([
    { moves: [], exp: ['黑桃2', '黑桃3'], fee: '蓋2' },
    { moves: ['冰霜護甲', '電弧'], exp: [], fee: '不需蓋牌' },
  ])('Ex-元素之章把剛打出的元素也算進費用（$fee）', ({ moves, exp, fee }) => {
    const g = scenario({
      phase: '回合開始', singlePhase: true,
      p0: { hand: ['火球'], moves, gear: [ex], exp, deck: ['黑桃5', '黑桃6'], rage: ['黑桃4'] },
    });
    accept(playMove(g, 0, Z(g, 0, 'hand')[0], true), fee);
    expect(Z(g, 0, 'exp').every((card) => card.covered)).toBe(true);
    expect(names(g, 0, 'hand')).toEqual(['黑桃4']);
    expect(Z(g, 1, 'discard')).toHaveLength(1);
  });

  it('表側商人經驗固定前後，蓋有價無市才回復並追加本回合加成', () => {
    const g = scenario({ phase: '回合開始', singlePhase: true, p0: {
      exp: ['有價無市', '黑桃3', '有市無價'], rage: ['黑桃4', '黑桃5'],
    } });
    expect(names(g, 0, 'exp')).toEqual(['有市無價', '黑桃3', '有價無市']);
    expect(names(g, 0, 'hand')).toEqual(['黑桃4']);
    drive(pay(g, 0, { cover: 2 }));
    expect(query(g, 0, 'pursuitBonus')).toBe(0);
    drive(pay(g, 0, { cover: 1 }));
    expect(names(g, 0, 'deck')[0]).toBe('黑桃5');
    expect([totalAtk(g, 0), totalDef(g, 0), query(g, 0, 'pursuitBonus')]).toEqual([1, 1, 1]);
    newCard(g, '黑桃6', 0, 'exp');
    expect(names(g, 0, 'exp').at(-1)).toBe('黑桃6');
  });

  it('追擊戰衣讓有價無市直接以裏側入區，不觸發其蓋反應', () => {
    const g = scenario({
      phase: '回合開始', singlePhase: true,
      p0: { gear: ['追擊戰衣'], pursuit: ['有價無市'], rage: ['黑桃4'] },
    });
    drive(returnStep(g));
    expect(Z(g, 0, 'exp')[0]).toMatchObject({ id: '有價無市', covered: true });
    expect(query(g, 0, 'pursuitBonus')).toBe(0);
    expect(names(g, 0, 'rage')).toEqual(['黑桃4']);
  });

  it('怒氣收集者在傷害入怒後付費，棄牌不足時將現有棄牌全部放上去', () => {
    const g = scenario({
      phase: '回合開始', singlePhase: true,
      p0: { gear: ['怒氣收集者'], exp: ['黑桃1', '黑桃2'], rage: ['黑桃3', '黑桃4'], discard: ['黑桃5'] },
      p1: { moves: ['有價無市'] },
    });
    accept(damageStep(g), '蓋2、怒2');
    expect(g.state.flags.damageTaken[0]).toBe(4);
    expect(Z(g, 0, 'discard')).toEqual([]);
    expect(Z(g, 0, 'rage')).toHaveLength(7);
    expect(names(g, 0, 'rage')[0]).toBe('黑桃1');
  });

  it('妖刀由增益階段裝備時生效，劍舞在同一招式疊的頂端才加攻防', () => {
    const g = scenario({
      phase: '增益', singlePhase: true,
      p0: { hand: ['妖刀'], exp: Array(14).fill('黑桃2'), deck: ['黑桃3', '黑桃4'], moves: ['劍舞'] },
    });
    pick(g, '妖刀');
    expect(names(g, 0, 'rage')).toEqual(['黑桃3']);
    expect([query(g, 0, 'flatAtk'), query(g, 0, 'flatDef')]).toEqual([4, 4]);
    newCard(g, '黑桃5', 0, 'moves');
    expect([query(g, 0, 'flatAtk'), query(g, 0, 'flatDef')]).toEqual([2, 2]);
  });

  it('鋼筋鐵骨只在表側替換直擊，直接入怒的毒素不觸發捨棄效果', () => {
    const g = scenario({
      phase: '回合開始', singlePhase: true,
      p0: { exp: ['鋼筋鐵骨'], deck: ['毒素', '黑桃4', '黑桃5'] },
    });
    drive(directHit(g, 0, 0, 1));
    expect(names(g, 0, 'rage')).toEqual(['毒素']);
    expect(names(g, 0, 'discard')).toEqual([]);
    expect(names(g, 1, 'exp')).not.toContain('Ex-中毒');
    drive(pay(g, 0, { cover: 1 }));
    drive(directHit(g, 0, 0, 1));
    expect(names(g, 0, 'discard')).toEqual(['黑桃4']);
  });
});

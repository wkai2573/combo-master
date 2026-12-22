import { describe, expect, it } from 'vitest';
import { getCard } from '../src/data/cards';
import { cardTable } from '../src/data/cardTableData';
import { isCardEnabled } from '../src/data/enabledCards';
import { presetDeck, PRESET_CHARACTER_IDS } from '../src/data/presetDecks';
import { damageStep, playMove, pursuitPhase } from '../src/engine/combat';
import { directHit, discardCards, fire, hasEffect, openExperience, query } from '../src/engine/effects';
import { newCard, Z, type Gen } from '../src/engine/ops';
import type { Request } from '../src/engine/types';
import { drive, names, scenario } from './helpers';

const prepare = (...args: Parameters<typeof scenario>) => scenario({ phase: '回合開始', singlePhase: true, ...args[0] });

function respond(gen: Gen, choose: (req: Request) => string[] = (req) => [req.options[0].key]) {
  for (let next = gen.next(); !next.done; next = gen.next(choose(next.value))) continue;
}

describe('第 1100 版共編卡表', () => {
  it('五職業新卡全部開放自組，七套預設牌組不會自動加入本批卡片', () => {
    const groups = [
      { cls: '劍士', ids: ['A107', 'A108', 'A109', 'A110', 'A111', 'E18'] },
      { cls: '盜賊', ids: ['A112', 'A113', 'A114', 'A115', 'A116', 'E19'] },
      { cls: '商人', ids: ['A117', 'A118', 'A119', 'A120', 'A121', 'A122', 'A123'] },
      { cls: '弓箭手', ids: ['A124', 'A125', 'A126', 'A127', 'A128', 'A129', 'E20'] },
      { cls: '法師', ids: ['A130', 'A131', 'A132', 'A133', 'A134', 'A135', 'A136', 'A137'] },
    ];
    const presetCards = new Set(PRESET_CHARACTER_IDS.flatMap(presetDeck));
    for (const { cls, ids } of groups) for (const uid of ids) {
      const card = getCard(cardTable.uids[uid]);
      expect(card.cls, uid).toBe(cls);
      expect(isCardEnabled(card) && hasEffect(card.id), uid).toBe(true);
      expect(presetCards.has(card.id), uid).toBe(false);
    }
  });

  it('斷刃一擊把斷鋼劍送入經驗區，觸發抽牌後仍有本回合攻擊加成', () => {
    const g = prepare({ p0: { hand: ['斷刃一擊'], gear: ['斷鋼劍'] }, p1: {} });
    expect(query(g, 0, 'flatAtk')).toBe(1);
    respond(playMove(g, 0, Z(g, 0, 'hand')[0], true));
    expect(names(g, 0, 'gear')).toEqual([]);
    expect(names(g, 0, 'exp')).toEqual(['斷鋼劍']);
    expect(Z(g, 0, 'hand')).toHaveLength(2);
    expect(query(g, 0, 'flatAtk')).toBe(6);
  });

  it('點火先放入餘燼，餘燼接著在同一次出招時自傷並移到特技區', () => {
    const g = prepare({ p0: { hand: ['點火', '餘燼之怒'] }, p1: {} });
    respond(playMove(g, 0, Z(g, 0, 'hand')[0], true));
    expect(names(g, 0, 'stunt')).toEqual(['餘燼']);
    expect(Z(g, 0, 'rage')).toHaveLength(2);
    expect(Z(g, 0, 'hand')).toHaveLength(1);
  });

  it('同一次對方出招時，兩張頂牌的噴火陷阱都結算，蹤眼只抽一次', () => {
    const g = prepare({ chars: ['刺客', '勇者'], p0: { moves: ['噴火陷阱'], stunt: ['噴火陷阱'], gear: ['蹤眼'] }, p1: { hand: ['黑桃4'] } });
    respond(playMove(g, 1, Z(g, 1, 'hand')[0], false));
    expect(names(g, 0, 'exp')).toEqual(['噴火陷阱', '噴火陷阱']);
    expect(Z(g, 0, 'hand')).toHaveLength(1);
    expect(Z(g, 1, 'discard')).toHaveLength(2);
  });

  it('放血只按表側張數直擊，裏側的流血也一併移除', () => {
    const g = prepare({ p0: { hand: ['放血'], exp: ['黑桃1'] }, p1: { exp: ['~Ex-流血', 'Ex-流血', '黑桃2'] } });
    respond(playMove(g, 0, Z(g, 0, 'hand')[0], true));
    expect(names(g, 1, 'exp')).toEqual(['黑桃2']);
    expect(Z(g, 1, 'discard')).toHaveLength(1);
  });

  it('同批打開的回籠資金與週年慶可以排序，回復的牌可立即抽到', () => {
    const g = prepare({ chars: ['商人', '勇者'], p0: { exp: ['~回籠資金', '~週年慶'], rage: ['黑桃9'] }, p1: {} });
    respond(openExperience(g, 0, [...Z(g, 0, 'exp')], '盤點'), (req) => [req.options.find((c) => c.label.includes('週年慶'))!.key]);
    expect(names(g, 0, 'hand')).toEqual(['黑桃9']);
    expect(query(g, 0, 'flatAtk')).toBe(1);
    expect(query(g, 0, 'flatDef')).toBe(1);
  });

  it('債權轉讓保留同一張裏側貸款，移到對方經驗區且不觸發蓋反應', () => {
    const g = prepare({ chars: ['商人', '勇者'], p0: { hand: ['債權轉讓'], exp: ['~Ex-貸款'] }, p1: { exp: ['黑桃2'] } });
    const [loan] = Z(g, 0, 'exp');
    respond(playMove(g, 0, Z(g, 0, 'hand')[0], true));
    expect(Z(g, 0, 'exp')).toEqual([]);
    expect(Z(g, 1, 'exp').at(-1)).toBe(loan);
    expect(loan).toMatchObject({ owner: 1, covered: true });
    expect(Z(g, 1, 'discard')).toHaveLength(0);
  });

  it('預知射擊在 LV2 真的把招式放到頂時可略過範圍', () => {
    const g = prepare({ chars: ['遊俠', '刺客'], p0: { moves: ['預知射擊'], deck: ['黑桃7', '黑桃2'], exp: ['黑桃1'] }, p1: { moves: ['黑桃7'] } });
    const mark = newCard(g, '狙擊印記', 0, 'hand');
    drive(fire(g, 0, 'onOpen', { card: mark }));
    respond(pursuitPhase(g), (req) => [req.options.find((opt) => opt.cardId === '黑桃7')?.key ?? req.options[0].key]);
    expect(names(g, 0, 'pursuit')).toEqual(['黑桃7']);
    expect(Z(g, 0, 'exp')[0].covered).toBe(true);
  });

  it('火焰印記只加強自己對對方的正數直擊', () => {
    const g = prepare({ chars: ['法師', '勇者'], p0: { hand: ['火焰印記'] }, p1: {} });
    drive(playMove(g, 0, Z(g, 0, 'hand')[0], true));
    drive(directHit(g, 0, 1, 0));
    drive(directHit(g, 0, 1, 1));
    drive(directHit(g, 0, 0, 1));
    drive(directHit(g, 1, 0, 1));
    expect(Z(g, 1, 'discard')).toHaveLength(2);
    expect(Z(g, 0, 'discard')).toHaveLength(2);
  });

  it('傷害計算窗口才發動的寒霜之心不能改寫已算出的傷害，同一張每回合只加一次', () => {
    const g = prepare({ chars: ['法師', '勇者'], p0: { moves: ['冰霜護甲'], exp: ['黑桃3', '黑桃4', '寒霜之心', '~黑桃1', '~黑桃2'] }, p1: { moves: ['黑桃1', '黑桃1'] } });
    respond(damageStep(g), (req) => req.options.slice(0, req.title.includes('選擇要捨棄') ? 2 : 1).map((opt) => opt.key));
    expect(g.state.flags.damageTaken[0]).toBe(2 * getCard('黑桃1').atk - getCard('冰霜護甲').def - 2);
    expect(query(g, 0, 'flatDef')).toBe(3);
    const card = newCard(g, '黑桃3', 0, 'exp', 'back', true);
    drive(discardCards(g, [card]));
    expect(query(g, 0, 'flatDef')).toBe(3);
  });
});

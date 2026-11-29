import { describe, expect, it } from 'vitest';
import { getCard } from '../src/data/cards';
import { isCardEnabled } from '../src/data/enabledCards';
import { breakCapacityStatus, playables } from '../src/engine/combat';
import { drawByEffect, exZoneOf, hasEffect } from '../src/engine/effects';
import { removeFromGame, Z } from '../src/engine/ops';
import { drive, names, pick, scenario, setZones } from './helpers';

const summons = [
  ['聖獸白虎', 'Ex-白虎'],
  ['聖獸玄武', 'Ex-玄武'],
  ['聖獸朱雀', 'Ex-朱雀'],
  ['聖獸青龍', 'Ex-青龍'],
] as const;

describe('朱雀、青龍與四方聖杖', () => {
  it('效果已登記，招式與武器可加入法師牌組', () => {
    for (const id of ['聖獸朱雀', '聖獸青龍', '四方聖杖']) {
      const card = getCard(id);
      expect(card.cls).toBe('法師');
      expect(card.textPending).toBeUndefined();
      expect(isCardEnabled(card)).toBe(true);
      expect(hasEffect(id)).toBe(true);
    }
    for (const id of ['Ex-朱雀', 'Ex-青龍']) expect(exZoneOf(id)).toBe('buff');
  });

  it('朱雀先召喚再抽 1，新召出的 Ex-朱雀會回復 1，並暫停同名增益的計時', () => {
    const g = scenario({
      p0: { hand: ['聖獸朱雀'], exp: ['黑桃1', '黑桃2'], rage: ['黑桃3'], deck: ['黑桃4', '黑桃5'] },
      p1: { hand: ['黑桃6'] }, singlePhase: true,
    });
    pick(g, '發動');
    expect(Z(g, 0, 'exp').every((card) => card.covered)).toBe(true);
    expect(names(g, 0, 'hand')).toEqual(['黑桃4']);
    expect(names(g, 0, 'deck')).toEqual(['黑桃3', '黑桃5']);
    expect(names(g, 0, 'rage')).toEqual([]);
    pick(g, '黑桃6');
    expect(Z(g, 0, 'buff').map(({ id, counters }) => [id, counters])).toEqual([['Ex-朱雀', 0]]);
  });

  it('青龍先抽 2 再召喚，既有的 Ex-朱雀只回復 1 次', () => {
    const g = scenario({
      p0: { hand: ['聖獸青龍'], buff: ['Ex-朱雀'], exp: ['黑桃1', '黑桃2'],
        rage: ['黑桃3', '黑桃4'], deck: ['黑桃5', '黑桃6', '黑桃7'] },
      p1: { hand: ['黑桃8'] }, singlePhase: true,
    });
    pick(g, '發動');
    expect(names(g, 0, 'hand')).toEqual(['黑桃5', '黑桃6']);
    expect(names(g, 0, 'rage')).toEqual(['黑桃4']);
    const log = g.state.log.join('\n');
    expect(log.indexOf('回復 1')).toBeLessThan(log.indexOf('將 [Ex-青龍] 放入增益區'));
    expect(names(g, 0, 'buff')).toEqual(['Ex-朱雀', 'Ex-青龍']);
  });

  it('正常抽牌及未抽到任何卡的效果都不會觸發朱雀', () => {
    const g = scenario({ phase: '抽牌', singlePhase: true,
      p0: { buff: ['Ex-朱雀'], rage: ['黑桃1'], deck: ['黑桃2', '黑桃3'] } });
    expect(names(g, 0, 'hand')).toEqual(['黑桃2']);
    expect(names(g, 0, 'rage')).toEqual(['黑桃1']);
    Z(g, 0, 'deck').length = 0;
    expect(drive(drawByEffect(g, 0, 1))).toEqual([]);
    expect(names(g, 0, 'rage')).toEqual(['黑桃1']);
  });

  it('青龍在場時疊加破格上限，移除後立即影響可出招清單', () => {
    const g = scenario({ singlePhase: true });
    setZones(g, 0, { buff: ['Ex-青龍', 'Ex-青龍'], moves: ['黑桃3', '紅心3'], hand: ['方塊3'] });
    setZones(g, 1, { moves: ['黑桃5'] });
    expect(breakCapacityStatus(g, 0)).toMatchObject({ used: 1, limit: 3 });
    expect(breakCapacityStatus(g, 1).limit).toBe(1);
    expect(playables(g, 0).map(({ id }) => id)).toContain('方塊3');
    for (const card of [...Z(g, 0, 'buff')]) removeFromGame(g, card);
    expect(breakCapacityStatus(g, 0).limit).toBe(1);
    expect(playables(g, 0)).toEqual([]);
  });

  it.each(summons)('四方聖杖保留 %s 召喚前的同名 Ex 卡，各自計時', (moveId, exId) => {
    const g = scenario({
      p0: { hand: [moveId], exp: ['黑桃1', '黑桃2'], buff: [exId + '@5'], gear: ['四方聖杖'] },
      p1: { hand: ['黑桃6'] }, singlePhase: true,
    });
    pick(g, '發動');
    expect(Z(g, 0, 'buff').map(({ id, counters }) => [id, counters])).toEqual([[exId, 5], [exId, 0]]);
  });

  it('四方聖杖保護下的同名朱雀各自回復，青龍到期仍移除', () => {
    const g = scenario({
      p0: { hand: ['聖獸朱雀'], exp: ['黑桃1', '黑桃2'], rage: ['黑桃3', '黑桃4'],
        buff: ['Ex-朱雀', 'Ex-青龍@6'], gear: ['四方聖杖'] },
      p1: { hand: ['黑桃6'] }, singlePhase: true,
    });
    pick(g, '發動');
    expect(names(g, 0, 'rage')).toEqual([]);
    pick(g, '黑桃6');
    expect(names(g, 0, 'buff')).toEqual(['Ex-朱雀', 'Ex-朱雀']);
    expect(breakCapacityStatus(g, 0).limit).toBe(1);
  });
});

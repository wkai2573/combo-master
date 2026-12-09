import { describe, expect, it } from 'vitest';
import { playMove, totalAtk, totalDef } from '../src/engine/combat';
import { Z } from '../src/engine/ops';
import { drive, names, scenario } from './helpers';

// 卡表 A105 餘燼（id「餘燼之怒」）與 A106 餘燼之怒（id「餘燼之怒1」）。id 沿用最初的取名，與現在的名稱不同。
const ember = '餘燼之怒';
const rageMove = '餘燼之怒1';
const ids = (g: ReturnType<typeof scenario>, p: 0 | 1, zone: Parameters<typeof Z>[2]) => Z(g, p, zone).map((card) => card.id);

describe('餘燼與餘燼之怒', () => {
  it('每回合第 1 次出招：自傷 2 並把餘燼放到特技區，第 2 次出招不再觸發', () => {
    const g = scenario({
      phase: '回合開始', singlePhase: true,
      p0: { exp: [ember], hand: ['黑桃1', '黑桃2'], deck: ['黑桃3', '黑桃4', '黑桃5', '黑桃6'] },
    });
    drive(playMove(g, 0, Z(g, 0, 'hand')[0], true));
    expect(names(g, 0, 'rage')).toEqual(['黑桃3', '黑桃4'].reverse());
    expect(ids(g, 0, 'stunt')).toEqual([ember]);
    expect(ids(g, 0, 'exp')).toEqual([]);
    expect(Z(g, 0, 'deck')).toHaveLength(2);
    // 第 2 次出招不再觸發（餘燼已在特技區，也不在經驗區）
    drive(playMove(g, 0, Z(g, 0, 'hand')[0], false));
    expect(Z(g, 0, 'rage')).toHaveLength(2);
  });

  it('牌組只剩 1 張時自傷到沒牌為止，仍把餘燼放到特技區，牌組歸零照規則落敗', () => {
    const g = scenario({
      phase: '回合開始', singlePhase: true,
      p0: { exp: [ember], hand: ['黑桃1'], deck: ['黑桃3'] },
    });
    expect(() => drive(playMove(g, 0, Z(g, 0, 'hand')[0], true))).toThrow();
    expect(Z(g, 0, 'rage')).toHaveLength(1);
    expect(ids(g, 0, 'stunt')).toEqual([ember]);
    expect(g.state.winner).toBe(1);
  });

  it('自傷不算受傷：不計入受到的傷害', () => {
    const g = scenario({
      phase: '回合開始', singlePhase: true,
      p0: { exp: [ember], hand: ['黑桃1'], deck: ['黑桃3', '黑桃4', '黑桃5'] },
    });
    drive(playMove(g, 0, Z(g, 0, 'hand')[0], true));
    expect(g.state.flags.damageTaken).toEqual([0, 0]);
  });

  it('餘燼之怒位於招式卡疊最上方時，我方特技區每有 1 張餘燼就 +1+1', () => {
    const base = scenario({ phase: '回合開始', singlePhase: true, p0: { moves: [rageMove] } });
    const none = [totalAtk(base, 0), totalDef(base, 0)];
    const g = scenario({
      phase: '回合開始', singlePhase: true,
      p0: { moves: [rageMove], stunt: [ember, ember] },
    });
    const withEmbers = [totalAtk(g, 0), totalDef(g, 0)];
    expect(withEmbers[0] - none[0] - 2 * 3).toBe(2);
    expect(withEmbers[1] - none[1] - 2 * 2).toBe(2);
  });

  it('餘燼之怒不在招式卡疊最上方就沒有加成', () => {
    const g = scenario({
      phase: '回合開始', singlePhase: true,
      p0: { moves: [rageMove, '黑桃1'], stunt: [ember] },
    });
    const base = scenario({ phase: '回合開始', singlePhase: true, p0: { moves: [rageMove, '黑桃1'], stunt: [ember] } });
    expect(totalAtk(g, 0)).toBe(totalAtk(base, 0));
  });
});

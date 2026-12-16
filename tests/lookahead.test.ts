import { describe, expect, it } from 'vitest';
import { presetDeck } from '../src/data/presetDecks';
import { botChoice } from '../src/engine/bot';
import { Game } from '../src/engine/game';
import { veteranChoice, wantsLookahead } from '../src/engine/lookahead';
import { Rng } from '../src/engine/rng';
import { viewFor } from '../src/engine/view';

const decks = () => [
  { charId: '勇者', cards: presetDeck('勇者') },
  { charId: '刺客', cards: presetDeck('刺客') },
] as const;

/** 用老手互打，直到遇到第一個反擊步驟 */
function untilCounter(seed: number): Game {
  const [a, b] = decks();
  const g = new Game({ decks: [a, b], seed });
  const rng = new Rng(seed);
  while (g.pending && !wantsLookahead(g.pending)) {
    const req = g.pending;
    g.submit(req.player, botChoice(req, rng, viewFor(g, req.player, false), 'veteran'));
  }
  return g;
}

describe('對局複本', () => {
  it('沒指定種子也能重建同一個局面', () => {
    const [a, b] = decks();
    const g = new Game({ decks: [a, b] });
    const rng = new Rng(3);
    for (let i = 0; i < 40 && g.pending; i++) {
      const req = g.pending;
      g.submit(req.player, botChoice(req, rng, viewFor(g, req.player, false), 'veteran'));
    }
    const copy = g.fork()!;
    expect(copy).not.toBeNull();
    expect(viewFor(copy, 0, false)).toEqual(viewFor(g, 0, false));
    expect(copy.pending).toEqual(g.pending);
  });

  it('用過作弊的對局不能重建', () => {
    const [a, b] = decks();
    const g = new Game({ decks: [a, b], seed: 5 });
    g.cheatSwitch(0, true);
    expect(g.fork()).toBeNull();
  });
});

describe('老手的往後模擬', () => {
  it('反擊步驟回傳合法的回應，同樣的亂數結果相同', () => {
    const g = untilCounter(11);
    const req = g.pending!;
    expect(wantsLookahead(req)).toBe(true);
    const view = viewFor(g, req.player, false);
    const first = veteranChoice(req, new Rng(7), view, () => g.fork());
    const again = veteranChoice(req, new Rng(7), view, () => g.fork());
    expect(again).toEqual(first);
    expect(() => g.fork()!.submit(req.player, first)).not.toThrow();
  });

  it('不是反擊步驟時照原本的老手判斷，不建立複本', () => {
    const [a, b] = decks();
    const g = new Game({ decks: [a, b], seed: 13 });
    const req = g.pending!;
    expect(wantsLookahead(req)).toBe(false);
    const view = viewFor(g, req.player, false);
    let forks = 0;
    const keys = veteranChoice(req, new Rng(2), view, () => (forks++, g.fork()));
    expect(forks).toBe(0);
    expect(keys).toEqual(botChoice(req, new Rng(2), view, 'veteran'));
  });

  it('沒有複本（用過作弊）時照原本的老手判斷', () => {
    const g = untilCounter(17);
    const req = g.pending!;
    const view = viewFor(g, req.player, false);
    expect(veteranChoice(req, new Rng(4), view, () => null)).toEqual(botChoice(req, new Rng(4), view, 'veteran'));
  });
});

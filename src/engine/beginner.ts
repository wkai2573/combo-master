import { getCard } from '../data/cards';
import { moveRules } from './effects';
import type { Rng } from './rng';
import type { Opt, Request } from './types';
import type { PlayerView } from './view';

export function chooseBeginnerMove(req: Request, mine: PlayerView, theirs: PlayerView, rng: Rng): string | null {
  const moves = req.options.flatMap(({ key, cardId }) => {
    if (!cardId) return [];
    const card = getCard(cardId);
    return card.kind === 'move' ? [{ key, combo: card.combo, canFollow: !moveRules(cardId).openingOnly }] : [];
  });
  if (moves.length <= 1) return moves[0]?.key ?? null;

  const playedCombos = new Set(mine.moves.flatMap((card) => card.id ? [getCard(card.id).combo] : []));
  const { used, limit } = mine.breakCapacity ?? { used: mine.moves.length - playedCombos.size + mine.stunt.length, limit: 1 };
  const theirTop = theirs.moves.at(-1)?.id;
  const endpoints = theirTop ? [getCard(theirTop).combo] : [1, 2, 3, 4, 5, 6, 7, 8, 9];

  const scored = moves.map((move) => {
    const capacity = Math.max(0, limit - used - Number(playedCombos.has(move.combo)));
    const score = endpoints.reduce((sum, endpoint) => {
      const low = Math.min(move.combo, endpoint);
      const high = Math.max(move.combo, endpoint);
      const combos = new Set(playedCombos);
      combos.add(move.combo);
      let distinct = 0;
      let repeats = 0;

      // 固定另一端時，範圍內的牌可以依連擊值往該端打，只有重複值另占破格容量。
      for (const next of moves) {
        if (next === move || !next.canFollow || next.combo < low || next.combo > high) continue;
        if (combos.has(next.combo)) repeats++;
        else {
          combos.add(next.combo);
          distinct++;
        }
      }
      return sum + 1 + distinct + Math.min(repeats, capacity);
    }, 0);
    return { ...move, score };
  });
  const bestScore = Math.max(...scored.map((move) => move.score));
  const tied = scored.filter((move) => move.score === bestScore);
  if (tied.length === 1) return tied[0].key;

  let lowMinusHigh = 0;
  for (const card of [...mine.exp, ...mine.discard]) {
    if (!card.id) continue;
    const data = getCard(card.id);
    if (data.kind !== 'move') continue;
    if (data.combo >= 1 && data.combo <= 4) lowMinusHigh++;
    if (data.combo >= 6 && data.combo <= 9) lowMinusHigh--;
  }
  if (lowMinusHigh === 0) return tied[rng.int(tied.length)].key;
  return tied.reduce((best, move) => (move.combo - best.combo) * lowMinusHigh > 0 ? move : best).key;
}

function isNonMove({ cardId }: Opt): boolean {
  return !!cardId && getCard(cardId).kind !== 'move';
}

export function chooseBeginnerStunt(req: Request): string[] | null {
  switch (req.stunt?.step) {
    case 'offer':
      return ['stunt'];
    case 'move': {
      const { choices } = req.stunt;
      const nonMoveCosts = choices.filter(({ costs }) => costs.some(isNonMove));
      const pool = nonMoveCosts.length > 0 ? nonMoveCosts : choices;
      const best = pool.reduce((lower, option) =>
        getCard(option.move.cardId!).combo < getCard(lower.move.cardId!).combo ? option : lower,
      );
      return [best.move.key];
    }
    case 'cost': {
      const costs = req.options.filter(({ cardId }) => cardId);
      const payment = costs.find(isNonMove) ?? costs[0];
      return [payment.key];
    }
    case 'confirm':
      return ['confirm-stunt'];
    default:
      return null;
  }
}

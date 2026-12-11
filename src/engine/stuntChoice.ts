import type { Opt, Request, StuntOption } from './types';

export interface StuntPlay {
  move: Opt;
  cost: Opt;
}

export function stuntPlays(choices: StuntOption[]): StuntPlay[] {
  return choices.flatMap(({ move, costs }) => costs.map((cost) => ({ move, cost })));
}

export function chooseStuntResponse(
  req: Request,
  choose: (choices: StuntOption[]) => StuntPlay | undefined,
): string[] | null {
  switch (req.stunt?.step) {
    case 'move':
      return [choose(req.stunt.choices)?.move.key ?? 'cancel'];
    case 'cost': {
      const costs = req.options.filter(({ cardId }) => cardId);
      return [choose([{ move: req.stunt.move, costs }])?.cost.key ?? 'cancel'];
    }
    case 'confirm':
      return ['confirm-stunt'];
    default:
      return null;
  }
}

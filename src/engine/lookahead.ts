import { isCounterStep } from './ai';
import { botChoice, randomResponse } from './bot';
import type { Game } from './game';
import { Rng } from './rng';
import type { PlayerId, Request } from './types';
import { viewFor, type GameView } from './view';

/** 每個候選回應最多往後模擬幾局 */
export const LOOKAHEAD_ROLLOUTS = 16;
/** 一次決策總共最多模擬幾局：候選多時每個少模擬幾局，讓每步維持在約 0.1～0.2 秒 */
export const LOOKAHEAD_BUDGET = 64;
/** 每個候選至少模擬幾局 */
const MIN_ROLLOUTS = 4;
/** 一局模擬最多走幾步，避免卡住 */
const ROLLOUT_MAX_STEPS = 4000;

/**
 * 老手的反擊步驟（出招、收招、特技的每一步）要不要往後模擬。
 * 先手、爆發、增益與效果的選擇已經夠好，模擬也沒有幫助，維持原本的判斷。
 */
export function wantsLookahead(req: Request): boolean {
  const stuntStep = req.stunt?.step !== undefined && req.stunt.step !== 'offer';
  return (isCounterStep(req) || stuntStep) && candidates(req) !== null;
}

/** 可以比較的回應：單選題的每個選項，或「不選」加上每個單一選項 */
function candidates(req: Request): string[][] | null {
  if (req.min === 1 && req.max === 1 && req.options.length > 1) return req.options.map((o) => [o.key]);
  if (req.min === 0 && req.max >= 1 && req.options.length >= 1) return [[], ...req.options.map((o) => [o.key])];
  return null;
}

/**
 * 老手的決策：反擊步驟先把每個候選回應往後模擬到分出勝負，其餘照原本的老手判斷。
 * fork 回傳目前局面的複本；沒有複本（例如用過作弊）時不模擬。
 */
export function veteranChoice(req: Request, rng: Rng, view: GameView, fork: () => Game | null): string[] {
  const base = botChoice(req, rng, view, 'veteran');
  if (!wantsLookahead(req)) return base;
  const now = fork();
  if (!now) return base;
  return lookahead(now, req, base, rng);
}

function lookahead(now: Game, req: Request, base: string[], rng: Rng): string[] {
  const me = req.player;
  const cands = candidates(req)!;
  const rollouts = Math.max(MIN_ROLLOUTS, Math.min(LOOKAHEAD_ROLLOUTS, Math.floor(LOOKAHEAD_BUDGET / cands.length)));
  const wins = cands.map(() => 0);
  for (let k = 0; k < rollouts; k++) {
    // 同一輪的每個候選都面對同一種對手手牌與同樣的運氣，比較才公平
    const seed = rng.int(0x7fffffff);
    cands.forEach((keys, i) => {
      const g = now.fork();
      if (!g) return;
      const r = new Rng(seed);
      g.rng = new Rng(r.int(0x7fffffff));
      guessHidden(g, me, r);
      try {
        g.submit(me, keys);
      } catch {
        wins[i] = -Infinity;
        return;
      }
      wins[i] += playToEnd(g, me, r);
    });
  }
  let best = 0;
  wins.forEach((w, i) => {
    if (w > wins[best]) best = i;
  });
  // 只有明顯比原本的老手判斷好，才換掉它
  const same = (a: string[], b: string[]) => a.length === b.length && a.every((k, i) => k === b[i]);
  const baseIdx = cands.findIndex((c) => same(c, base));
  if (baseIdx >= 0 && wins[best] - wins[baseIdx] < Math.max(1, rollouts * 0.08)) return base;
  return cands[best];
}

/** 看不到的牌重新猜：對手的手牌與牌組重洗（手牌張數不變），自己的牌組順序也重洗 */
function guessHidden(g: Game, me: PlayerId, rng: Rng): void {
  const op = g.state.players[(1 - me) as PlayerId].zones;
  const n = op.hand.length;
  const pool = rng.shuffle([...op.hand, ...op.deck]);
  op.hand.splice(0, op.hand.length, ...pool.slice(0, n));
  op.deck.splice(0, op.deck.length, ...pool.slice(n));
  for (const c of op.hand) c.zone = 'hand';
  for (const c of op.deck) c.zone = 'deck';
  const mine = g.state.players[me].zones.deck;
  mine.splice(0, mine.length, ...rng.shuffle([...mine]));
}

/** 雙方都用原本的老手判斷打到分出勝負：贏 1、平手 0.5、輸 0 */
function playToEnd(g: Game, me: PlayerId, rng: Rng): number {
  for (let s = 0; g.pending && s < ROLLOUT_MAX_STEPS; s++) {
    const req = g.pending;
    try {
      g.submit(req.player, botChoice(req, rng, viewFor(g, req.player, false), 'veteran'));
    } catch {
      g.submit(req.player, randomResponse(req, rng));
    }
  }
  const w = g.state.winner;
  return w === me ? 1 : w === null ? 0.5 : 0;
}

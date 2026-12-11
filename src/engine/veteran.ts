import { getCard, getCharacter, PLAYABLE_CARDS } from '../data/cards';
import type { CardData } from '../data/types';
import { matchesStuntCost } from './combat';
import type { EventKey } from './effectKit';
import { hasEvent, hasQuery, moveRules } from './effects';
import { stuntPlays, type StuntPlay } from './stuntChoice';
import type { Opt, Request, StuntOption } from './types';
import type { PlayerView } from './view';

interface Position {
  atk: number;
  def: number;
  deck: number;
  hand: number;
  top: number | null;
  combos: Set<number>;
  breakLeft: number;
}

type MoveProfile = Pick<CardData, 'combo' | 'atk' | 'def'>;
type Play = { move: Opt; cost?: Opt };
type HeldCard = { uid: number; card: CardData; value: number };

const WIN = 100;
const LOSS = -100;
const TIEBREAK_WIN = 95;
const LOW_DECK = 8;

function position(view: PlayerView): Position {
  const combos = new Set(view.moves.flatMap(({ id }) => id ? [getCard(id).combo] : []));
  const { used, limit } = view.breakCapacity ?? { used: view.moves.length - combos.size + view.stunt.length, limit: 1 };
  const topId = view.moves.at(-1)?.id;
  return { atk: view.atk, def: view.def, deck: view.deckCount, hand: view.hand.length,
    top: topId ? getCard(topId).combo : null, combos, breakLeft: limit - used };
}

function ordinaryRange(a: Position, b: Position): [number, number] {
  if (a.top === null || b.top === null) return [1, 9];
  return [Math.min(a.top, b.top), Math.max(a.top, b.top)];
}

function play(side: Position, card: MoveProfile, stunt = false): Position {
  return {
    ...side,
    atk: side.atk + card.atk,
    def: side.def + card.def,
    hand: side.hand - (stunt ? 2 : 1),
    top: stunt ? side.top : card.combo,
    combos: stunt ? side.combos : new Set([...side.combos, card.combo]),
    breakLeft: side.breakLeft - Number(stunt || side.combos.has(card.combo)),
  };
}

function canConnect(card: MoveProfile, side: Position, other: Position): boolean {
  const [low, high] = ordinaryRange(side, other);
  return card.combo >= low && card.combo <= high && (!side.combos.has(card.combo) || side.breakLeft > 0);
}

function result(myDeck: number, theirDeck: number, myHand: number, theirHand: number): number | null {
  if (myDeck > 0 && theirDeck > 0) return null;
  if (myDeck > 0 || (theirDeck <= 0 && myHand > theirHand)) return WIN;
  if (theirDeck > 0 || myHand < theirHand) return LOSS;
  return 0;
}

function settlement(mine: Position, theirs: Position, keep: number, placed: number, skipPursuit: boolean): number {
  const pursuit = !skipPursuit && mine.top !== null && theirs.top !== null;
  const myDeck = mine.deck - Number(pursuit);
  const theirDeck = theirs.deck - Number(pursuit);
  const afterPursuit = result(myDeck, theirDeck, mine.hand, theirs.hand);
  if (afterPursuit !== null) return afterPursuit === WIN && myDeck <= 0 ? TIEBREAK_WIN : afterPursuit;
  const [low, high] = ordinaryRange(mine, theirs);
  const pursuitPressure = pursuit ? (8 - (high - low)) / 4 : 0;
  const dealt = Math.max(0, mine.atk - theirs.def + pursuitPressure);
  const taken = Math.max(0, theirs.atk - mine.def + pursuitPressure);
  const ended = result(myDeck - taken, theirDeck - dealt, mine.hand, theirs.hand);
  if (ended !== null) return ended === WIN && myDeck - taken <= 0 ? TIEBREAK_WIN : ended;
  const defenseWeight = 1.15 + Math.max(0, LOW_DECK - mine.deck) * 0.25;
  const thinDeck = Math.max(0, 4 - (myDeck - taken));
  const value = 1.45 * dealt - defenseWeight * taken + keep + 0.55 * placed - 2 * thinDeck;
  return Math.max(LOSS + 10, Math.min(WIN - 10, value));
}

const settlementEvents: EventKey[] = ['onPass', 'onFoePass', 'onDamage', 'afterDamage'];

function canVerifyDirectDamage(view: PlayerView): boolean {
  const cards = [...view.moves, ...view.stunt, ...view.pursuit, ...view.gear, ...view.buff, ...view.discard,
    ...view.exp.filter(({ covered }) => !covered)];
  const visibleIds = [view.charId, ...cards.flatMap(({ id }) => id ? [id] : [])];
  return !visibleIds.some((id) => settlementEvents.some((event) => hasEvent(id, event)));
}

function bestProfile(cards: MoveProfile[], score: (card: MoveProfile) => number): MoveProfile | undefined {
  return cards.reduce<MoveProfile | undefined>((best, card) => !best || score(card) > score(best) ? card : best, undefined);
}

function counterScenarios(mine: Position, theirs: Position, pool: MoveProfile[]) {
  const ordinary = pool.filter((card) => canConnect(card, theirs, mine));
  const values = new Set(ordinary.map(({ combo }) => combo)).size;
  const ordinaryChance = 1 - (1 - 0.65 * values / 9) ** theirs.hand;
  const canStunt = theirs.top !== null && theirs.hand >= 2 && theirs.breakLeft > 0;
  const stunt = canStunt ? bestProfile(pool, (card) => card.atk + card.def * 0.6) : undefined;
  const stuntChance = stunt ? (1 - ordinaryChance) * Math.min(0.4, (theirs.hand - 1) * 0.09) : 0;
  const replies = [{ side: theirs, weight: 1 - ordinaryChance - stuntChance, passed: true }];

  if (ordinary.length > 0) {
    // 對手的手牌未知，只比較公開牌池中進攻、減傷與最能縮小範圍的情況。
    const attack = bestProfile(ordinary, (card) => card.atk)!;
    const defense = bestProfile(ordinary, (card) => card.def)!;
    const narrow = bestProfile(ordinary, (card) => -Math.abs(card.combo - (mine.top ?? 5)))!;
    for (const card of [attack, defense, narrow]) {
      replies.push({ side: play(theirs, card), weight: ordinaryChance / 3, passed: false });
    }
  }
  if (stunt) replies.push({ side: play(theirs, stunt, true), weight: stuntChance, passed: false });
  return replies;
}

function followUp(mine: Position, theirs: Position, hand: HeldCard[], keep: number): number {
  let best = settlement(mine, theirs, keep, 1, false);
  for (const next of hand) {
    if (next.card.kind !== 'move' || moveRules(next.card.id).openingOnly) continue;
    if (canConnect(next.card, mine, theirs)) {
      best = Math.max(best, settlement(play(mine, next.card), theirs, keep - next.value, 2, false));
    }
    if (mine.top !== null && mine.breakLeft > 0) {
      const cost = hand.find((held) => held.uid !== next.uid && matchesStuntCost(next.card, held.card));
      if (cost) {
        best = Math.max(best, settlement(play(mine, next.card, true), theirs, keep - next.value - cost.value, 2, false));
      }
    }
  }
  return best;
}

function choosePlan<T extends Play>(
  plans: (T | null)[], mineView: PlayerView, foeView: PlayerView, opening: boolean, passSkipsPursuit: boolean,
): T | null {
  const mine = position(mineView);
  const foe = position(foeView);
  const visibleHand = mineView.hand.flatMap(({ id, uid }) => {
    if (!id) return [];
    const card = getCard(id);
    const value = card.kind === 'move' ? 0.8 + (card.atk + card.def) / 16 : 0.6;
    return [{ uid, card, value }];
  }).sort((a, b) => a.value - b.value);
  const foeClass = getCharacter(foeView.charId).cls;
  const publicMoves = PLAYABLE_CARDS.filter((card) =>
    card.kind === 'move' && (card.cls === '共用' || card.cls === foeClass) && !moveRules(card.id).openingOnly,
  );

  // 相同牌面的不同實例在此預判裡等價，保留第一組合法選項。
  const seen = new Set<string>();
  const forecasts = plans.flatMap((plan) => {
    const key = JSON.stringify(plan && [plan.move.cardId, plan.cost?.cardId]);
    if (seen.has(key)) return [];
    seen.add(key);
    const after = plan ? play(mine, getCard(plan.move.cardId!), plan.cost !== undefined) : mine;
    const remaining = visibleHand.filter(({ uid }) => uid !== plan?.move.uid && uid !== plan?.cost?.uid);
    const keep = remaining.reduce((sum, held) => sum + held.value, 0);
    const direct = plan === null && passSkipsPursuit;
    const openingEndsOnPass = opening && plan !== null && !foeView.passed
      && !hasQuery(plan.move.cardId!, 'continueAfterFoePass');
    const scenarios = direct || foeView.passed || foe.hand === 0
      ? [{ side: foe, weight: 1, passed: true }]
      : counterScenarios(after, foe, publicMoves);
    let mean = 0;
    let loss = 0;
    for (const scenario of scenarios) {
      const openingPass = openingEndsOnPass && scenario.passed;
      const value = plan && !openingPass
        ? followUp(after, scenario.side, remaining, keep)
        : settlement(after, scenario.side, keep, plan ? 1 : 0, direct || openingPass);
      mean += scenario.weight * value;
      if (value === LOSS) loss += scenario.weight;
      // 追擊結果可能改變手牌張數，牌組同時歸零時不能只靠現在的張數判勝。
      if (value === TIEBREAK_WIN) loss += scenario.weight * 0.25;
    }
    return [{ plan, score: mean - loss * 25, loss }];
  });

  // 牌組薄時優先降低落敗風險。連最穩妥的選擇也很可能落敗時，再比較翻盤收益。
  const lowestRisk = Math.min(...forecasts.map(({ loss }) => loss));
  const candidates = mine.deck <= LOW_DECK && lowestRisk < 0.5
    ? forecasts.filter(({ loss }) => loss === lowestRisk)
    : forecasts;
  return candidates.sort((a, b) => b.score - a.score)[0].plan;
}

export function chooseVeteranMove(req: Request, mine: PlayerView, theirs: PlayerView, opening: boolean): string[] {
  if (req.passSkipsPursuit && canVerifyDirectDamage(mine) && canVerifyDirectDamage(theirs)) {
    const myDeck = mine.deckCount - Math.max(0, theirs.atk - mine.def);
    const theirDeck = theirs.deckCount - Math.max(0, mine.atk - theirs.def);
    if (myDeck > 0 && theirDeck <= 0) return ['pass'];
  }
  const plans: (Play | null)[] = req.options.filter(({ cardId }) => cardId).map((move) => ({ move }));
  if (req.stunt?.step === 'offer') plans.push(...stuntPlays(req.stunt.choices));
  if (!opening) plans.unshift(null);
  if (!plans.length) return [];
  const best = choosePlan(plans, mine, theirs, opening, !!req.passSkipsPursuit);
  return [best ? best.cost ? 'stunt' : best.move.key : 'pass'];
}

export function chooseVeteranStunt(choices: StuntOption[], mine: PlayerView, theirs: PlayerView): StuntPlay | undefined {
  const plans = stuntPlays(choices);
  return plans.length ? choosePlan(plans, mine, theirs, false, false) ?? undefined : undefined;
}

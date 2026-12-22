import { defineSource, lasting, slot, type Ctx, type EffectSource } from '../effectKit';
import { faceUpExp } from '../cost';
import { directHit, discardCards, drawByEffect, query } from '../effects';
import { isExCardId } from '../../data/exCards';
import { isVanilla } from '../../data/enabledCards';
import { activate, ask, cardOpt, chooseCards, combatZone, data, isMoveStackTop, log, move, newCard, pname, recover, removeFromGame, Z, type GameCtx, type Gen } from '../ops';
import { other, type CardInst, type PlayerId } from '../types';

const elementalTrinket = (id: string, traits: string[], label: string, resolve: (g: GameCtx, p: PlayerId) => Gen) => defineSource({
  id,
  at: 'gear',
  on: {
    onPass: (c) => c.effect(
      {
        label: `【${id}】${label}（蓋2）`,
        cost: { cover: 2 },
        when: () => traits.every((trait) => combatZone(c.g, c.p).some((card) => data(card).traits.includes(trait))),
      },
      () => resolve(c.g, c.p),
    ),
  },
});

export const 冰與雷之曲 = elementalTrinket('冰與雷之曲', ['冰', '電'], '回復 1，抽 1', function* (g, p) {
  recover(g, p, 1);
  yield* drawByEffect(g, p, 1);
});
const 火與雷之樂 = elementalTrinket('火與雷之樂', ['火', '電'], '對方直擊 1，抽 1', function* (g, p) {
  yield* directHit(g, p, other(p), 1);
  yield* drawByEffect(g, p, 1);
});
const 冰與火之歌 = elementalTrinket('冰與火之歌', ['冰', '火'], '回復 1，對方直擊 1', function* (g, p) {
  recover(g, p, 1);
  yield* directHit(g, p, other(p), 1);
});

// 火球（法師）：[發_蓋3] 對方直擊 2
export const 火球 = defineSource({
  id: '火球',
  at: 'moves',
  on: {
    onPlay: (c) => c.effect(
      { label: '【火球】對方直擊 2（蓋3）', cost: { cover: 3 } },
      () => directHit(c.g, c.p, other(c.p), 2),
    ),
  },
});

// Explosion!（法師）：[先_怒10] 對方直擊 4，然後我方收招，並跳過我方下個回合的抽牌階段
// 抽牌階段在戰鬥之前，所以代價是跨回合的：標記存在玩家狀態上，下個抽牌階段消耗
export const Explosion = defineSource({
  id: 'Explosion!',
  at: 'moves',
  on: {
    onOpen: (c) => c.effect({ label: '【Explosion!】對方直擊 4，我方收招，跳過下個回合的抽牌階段（怒10）', cost: { rage: 10 } }, function* () {
      const { g, p } = c;
      yield* directHit(g, p, other(p), 4);
      g.state.passed[p] = true;
      g.state.drawSkips[p] = true;
      log(g, `【Explosion!】${pname(g, p)} 收招，並跳過下個回合的抽牌階段`);
    }),
  },
});

// 冰霜護甲（法師）：[頂_蓋2] 傷害計算時，捨棄我方 X 張裏側經驗，減少受到的 X 點傷害。X 最大為將受到的傷害
// 此卡要在招式卡疊最上方、將受到的傷害至少 1、付得起蓋2 才能發動。蓋2 先付，剛蓋成裏側的卡也算裏側經驗；
// X 至少 1，最多是將受到的傷害與我方裏側經驗張數中較小的；只減傷害計算的傷害，直擊不受影響
export const 冰霜護甲 = defineSource({
  id: '冰霜護甲',
  at: 'moves',
  on: {
    onDamage: (c) => c.effect(
      {
        label: '【冰霜護甲】捨棄 X 張裏側經驗，減少受到的 X 點傷害（蓋2）',
        cost: { cover: 2 },
        when: () => isMoveStackTop(c.g, c.self) && c.g.state.flags.damagePending[c.p] >= 1,
      },
      function* () {
        const { g, p } = c;
        const pending = g.state.flags.damagePending;
        const covered = Z(g, p, 'exp').filter((card) => card.covered);
        const drop = yield* chooseCards(g, p, '【冰霜護甲】選擇要捨棄的裏側經驗，每張減少 1 點傷害', covered, 1, Math.min(pending[p], covered.length));
        yield* discardCards(g, drop);
        pending[p] -= drop.length;
        log(g, `【冰霜護甲】${pname(g, p)} 捨棄 ${drop.length} 張裏側經驗，減少 ${drop.length} 點傷害`);
      },
    ),
  },
});

// 電弧（法師）：[發_蓋1] 抽X，再將 X 張手牌放到牌組底。X = 對方戰鬥區的招式數量
export const 電弧 = defineSource({
  id: '電弧',
  at: 'moves',
  on: {
    onPlay: (c) => c.effect(
      { label: '【電弧】抽 X，再放 X 張手牌到牌組底（蓋1）', cost: { cover: 1 }, when: () => combatZone(c.g, other(c.p)).length > 0 },
      function* () {
        const { g, p } = c;
        const x = combatZone(g, other(p)).length;
        yield* drawByEffect(g, p, x);
        const put = yield* chooseCards(g, p, `【電弧】選擇 ${x} 張手牌放到牌組底`, Z(g, p, 'hand'), x, x);
        for (const card of put) move(g, card, 'deck', 'bottom');
        log(g, `【電弧】${pname(g, p)} 抽 ${x}，並將 ${put.length} 張手牌放到牌組底`);
      },
    ),
  },
});

// 力量爆破（法師）：[頂] 我方 −3+0；此卡追擊判定必定失敗
export const 力量爆破 = defineSource({ id: '力量爆破', at: 'moves', asMove: { topAtk: -3, pursuitFails: true } });

// 法師：開局多抽 2；覺醒（追加）當我方覺醒時，可以抽 1
export const 法師 = defineSource({
  id: '法師',
  at: 'char',
  on: {
    onAwaken: (c) => c.effect(
      { label: '【法師】覺醒：抽 1', confirm: '【法師】覺醒：要抽 1 張嗎？' },
      function* () {
        yield* drawByEffect(c.g, c.p, 1);
        log(c.g, `【法師】${pname(c.g, c.p)} 覺醒時抽 1`);
      },
    ),
  },
  ask: {
    openingDraw: () => 2,
  },
});

/** 【元素】：火、冰、電三種特徵的統稱，毒不算（說明寫在卡表的關鍵字區塊） */
export const ELEMENT_TRAITS = ['火', '冰', '電'];

const elementalTraitsInCombat = (g: GameCtx, p: PlayerId) =>
  new Set(combatZone(g, p).flatMap((card) => data(card).traits.filter((trait) => ELEMENT_TRAITS.includes(trait))));

const elementChapterMaterials = [冰與雷之曲.id, 火與雷之樂.id, 冰與火之歌.id];
const materialZones = ['hand', 'gear', 'discard'] as const;
const materialZoneLabels = { hand: '手牌', gear: '裝備區', discard: '棄牌區' };
const elementChapterExId = 'Ex-元素之章';
const chapterCandidates = (g: GameCtx, p: PlayerId, id: string) =>
  materialZones.flatMap((zone) => Z(g, p, zone).filter((card) => card.id === id));

const 元素之章 = defineSource({
  id: '元素之章',
  at: 'moves',
  on: {
    onPlay: (c) => c.effect(
      {
        label: '【元素之章】將三種元素飾品各 1 張放到牌組底，裝備 Ex-元素之章（蓋2）',
        cost: { cover: 2 },
        when: () => elementChapterMaterials.every((id) => chapterCandidates(c.g, c.p, id).length > 0),
      },
      function* () {
        const { g, p } = c;
        const materials: CardInst[] = [];
        for (const id of elementChapterMaterials) {
          const candidates = chapterCandidates(g, p, id);
          const [key] = yield* ask(g, {
            player: p, title: `【元素之章】選擇 1 張【${id}】放到牌組底`, min: 1, max: 1,
            options: candidates.map((card) => cardOpt(card, p, `${id}（${materialZoneLabels[card.zone as keyof typeof materialZoneLabels]}）`)),
          });
          const selected = candidates.find((card) => `c${card.uid}` === key);
          if (!selected) return;
          materials.push(selected);
        }
        if (!materials.every((card) => chapterCandidates(g, p, card.id).includes(card))) return;
        for (const card of materials) move(g, card, 'deck');
        const weapon = Z(g, p, 'gear').find((card) => data(card).slot === '武器');
        if (weapon) {
          move(g, weapon, 'deck');
          const action = isExCardId(weapon.id) ? '移除遊戲' : '放到牌組底';
          log(g, `【元素之章】原有武器【${data(weapon).name}】${action}`);
        }
        newCard(g, elementChapterExId, p, 'gear');
        log(g, `【元素之章】三種元素飾品各 1 張放到牌組底，裝備 [${elementChapterExId}]`);
      },
    ),
  },
});

const Ex元素之章 = defineSource({
  id: elementChapterExId,
  at: 'gear',
  on: {
    onMyPlay: (c) => {
      if (!data(c.card).traits.some((trait) => ELEMENT_TRAITS.includes(trait))) return;
      const { g, p } = c;
      const cover = ELEMENT_TRAITS.length - elementalTraitsInCombat(g, p).size;
      const label = `【${elementChapterExId}】回復 1，抽 1，對方直擊 1`;
      return c.effect(
        cover > 0 ? { label: `${label}（蓋${cover}）`, cost: { cover } } : { label, confirm: `${label}（不需蓋牌），要發動嗎？` },
        function* () {
          if (cover === 0) activate(g, p, c.self!);
          recover(g, p, 1);
          yield* drawByEffect(g, p, 1);
          yield* directHit(g, p, other(p), 1);
        },
      );
    },
  },
});

// 元素法典（法師飾品）：[蓋3] 當我方收招時，且我方戰鬥區有【元素】特徵時，
// 從表側經驗選擇 1 張有相同【元素】特徵的卡加入手牌。戰鬥區含招式卡疊與追擊卡疊；只能拿 1 張；
// 蓋3 先付，所以可選的是付完之後仍是表側的經驗；沒有符合的卡就不能發動
export const 元素法典 = defineSource({
  id: '元素法典',
  at: 'gear',
  on: {
    onPass: (c) => {
      const candidates = (afterCover: boolean) => {
        const elements = elementalTraitsInCombat(c.g, c.p);
        const pool = faceUpExp(c.g, c.p);
        return (afterCover ? pool.slice(3) : pool).filter((card) => data(card).traits.some((t) => elements.has(t)));
      };
      return c.effect(
        { label: '【元素法典】將 1 張相同【元素】特徵的表側經驗加入手牌（蓋3）', cost: { cover: 3 }, when: () => candidates(true).length > 0 },
        function* () {
          const [pick] = yield* chooseCards(c.g, c.p, '【元素法典】選擇 1 張有相同【元素】特徵的表側經驗加入手牌', candidates(false), 1, 1);
          if (!pick) return;
          move(c.g, pick, 'hand');
          log(c.g, `【元素法典】${pname(c.g, c.p)} 將經驗【${data(pick).name}】加入手牌`);
        },
      );
    },
  },
});

// 整理魔導書（法師）：[頂] 當歸還時，抽X。X＝我方戰鬥區白板卡的張數
// 在歸還開始、卡還留在戰鬥區時計算，所以含追擊卡疊；這張卡自己有效果文字，不算白板卡
const whiteCount = (g: Parameters<typeof combatZone>[0], p: Parameters<typeof combatZone>[1]) =>
  combatZone(g, p).filter((card) => isVanilla(data(card))).length;
export const 整理魔導書 = defineSource({
  id: '整理魔導書',
  at: 'moves',
  on: {
    beforeReturn: (c) => c.effect(
      { label: '【整理魔導書】抽 X（X＝戰鬥區白板卡的張數）', mandatory: true, when: () => isMoveStackTop(c.g, c.self) && whiteCount(c.g, c.p) > 0 },
      function* () {
        const x = whiteCount(c.g, c.p);
        activate(c.g, c.p, c.self!);
        yield* drawByEffect(c.g, c.p, x);
        log(c.g, `【整理魔導書】${pname(c.g, c.p)} 歸還時抽 ${x}`);
      },
    ),
  },
});

// 閃電新星（法師）：[頂] 我方 +X+0。X＝我方手牌數量 − 對方手牌數量，最低為 0
// 加成與其他 [頂] 加成同一類：戰鬥結算每次計算時即時讀雙方當下的手牌數，不鎖定；只有位於招式卡疊最上方時才有效
export const 閃電新星 = defineSource({
  id: '閃電新星',
  at: 'moves',
  ask: { flatAtk: (c) => (isMoveStackTop(c.g, c.self) ? Math.max(0, Z(c.g, c.p, 'hand').length - Z(c.g, other(c.p), 'hand').length) : 0) },
});

// 冰茅（法師）：[發_蓋4] 雙方各捨棄 2 張最前面的裏側經驗
// 先付蓋4 再捨棄，所以剛蓋成裏側的牌也可能被捨掉；各自依經驗區的順序取最前面的裏側經驗，不足就有幾張捨幾張
export const 冰茅 = defineSource({
  id: '冰茅',
  at: 'moves',
  on: {
    onPlay: (c) => c.effect({ label: '【冰茅】雙方各捨棄 2 張最前面的裏側經驗（蓋4）', cost: { cover: 4 } }, function* () {
      const { g } = c;
      for (const q of [c.p, other(c.p)]) {
        const dropped = Z(g, q, 'exp').filter((card) => card.covered).slice(0, 2);
        yield* discardCards(g, dropped);
        log(g, `【冰茅】${pname(g, q)} 捨棄 ${dropped.length} 張裏側經驗`);
      }
    }),
  },
});

// 聖獸的 [頂] 效果會暫停我方所有同名 Ex 卡的計時。
const holyBeast = (id: string, exId: string, { drawBefore = 0, drawAfter = 0 } = {}): EffectSource => defineSource({
  id,
  at: 'moves',
  on: {
    onPlay: (c) => {
      const actions = [
        drawBefore > 0 ? `抽 ${drawBefore}` : '',
        `將 1 張 [${exId}] 放入我方增益區`,
        drawAfter > 0 ? `抽 ${drawAfter}` : '',
      ].filter(Boolean);
      return c.effect({ label: `【${id}】${actions.join('，')}（蓋2）`, cost: { cover: 2 } }, function* () {
        const { g, p } = c;
        if (drawBefore > 0) yield* drawByEffect(g, p, drawBefore);
        const previous = Z(g, p, 'buff').filter((card) => card.id === exId);
        newCard(g, exId, p, 'buff');
        log(g, `【${id}】${pname(g, p)} 將 [${exId}] 放入增益區`);
        if (!query(g, p, 'protectExFromOwnEffect', exId)) {
          for (const card of previous) removeFromGame(g, card);
        }
        if (drawAfter > 0) yield* drawByEffect(g, p, drawAfter);
      });
    },
  },
  ask: { holdExTimer: (c, held) => held === exId && isMoveStackTop(c.g, c.self) },
});
export const 聖獸白虎 = holyBeast('聖獸白虎', 'Ex-白虎');
export const 聖獸玄武 = holyBeast('聖獸玄武', 'Ex-玄武');
export const 聖獸朱雀 = holyBeast('聖獸朱雀', 'Ex-朱雀', { drawAfter: 1 });
export const 聖獸青龍 = holyBeast('聖獸青龍', 'Ex-青龍', { drawBefore: 2 });

const EX_HOLY_BEASTS = new Set(['Ex-白虎', 'Ex-玄武', 'Ex-朱雀', 'Ex-青龍']);
export const 四方聖杖 = defineSource({
  id: '四方聖杖',
  at: 'gear',
  ask: { protectExFromOwnEffect: (_c, id) => EX_HOLY_BEASTS.has(id) },
});

// 四種 Ex 聖獸的效果各張獨立生效。
// 指示物有兩個來源：增益階段開始的通則（引擎）加 1，以及對方每次出招加 1（這裡）；到上限立即移除遊戲，不等下個增益階段。
// 聖獸在最上方時兩種來源都暫停。不同名的聖獸各自計數，窗口把它們併成一個強制選項，不必排順序
const exBeast = (id: string, { ask, on }: Pick<EffectSource, 'ask' | 'on'>): EffectSource => defineSource({
  id,
  at: 'buff',
  on: {
    ...on,
    onFoePlay: (c) => c.effect(
      { label: '【Ex 卡】放置 1 個持續時間指示物', mandatory: true, group: 'Ex 卡出招計時', when: () => !query(c.g, c.p, 'holdExTimer', id) },
      () => {
        const { g, self } = c;
        self!.counters++;
        if (self!.counters >= data(self!).duration!) {
          log(g, `【${id}】持續時間結束，移除遊戲`);
          removeFromGame(g, self!);
        } else {
          log(g, `【${id}】${pname(g, c.p)} 的指示物 +1（${self!.counters}／${data(self!).duration}）`);
        }
      },
    ),
  },
  ask,
});
export const Ex白虎 = exBeast('Ex-白虎', { ask: { flatAtk: () => 2 } });
export const Ex玄武 = exBeast('Ex-玄武', { ask: { flatDef: () => 2 } });
export const Ex朱雀 = exBeast('Ex-朱雀', {
  on: {
    afterEffectDraw: (c) => c.effect(
      { label: '【Ex-朱雀】回復 1', mandatory: true, group: 'Ex-朱雀回復' },
      () => void recover(c.g, c.p, 1),
    ),
  },
});
export const Ex青龍 = exBeast('Ex-青龍', { ask: { breakCapacityBonus: () => 1 } });

const 手牌較多 = (c: Ctx) => Z(c.g, c.p, 'hand').length > Z(c.g, other(c.p), 'hand').length;
const 電堡壘 = defineSource({
  id: '電堡壘',
  at: 'moves',
  ask: { flatDef: (c) => isMoveStackTop(c.g, c.self) && 手牌較多(c) ? 3 : 0 },
});

const 靈光 = defineSource({
  id: '靈光',
  at: 'moves',
  on: {
    onPlay: (c) => c.effect({ label: '【靈光】抽 2（蓋2）', cost: { cover: 2 }, when: () => 手牌較多(c) },
      function* () { yield* drawByEffect(c.g, c.p, 2); }),
  },
});

const 麻痺之觸 = defineSource({
  id: '麻痺之觸',
  at: 'moves',
  on: {
    onPlay: (c) => {
      const foe = other(c.p);
      const hand = () => Z(c.g, foe, 'hand');
      return c.effect({ label: '【麻痺之觸】對方將 1 張手牌放到牌組底（蓋2）', cost: { cover: 2 }, when: () => hand().length > 0 }, function* () {
        const [card] = yield* chooseCards(c.g, foe, '【麻痺之觸】選擇 1 張手牌放到牌組底', hand(), 1, 1);
        if (!card || !hand().includes(card)) return;
        move(c.g, card, 'deck');
        log(c.g, `【麻痺之觸】${pname(c.g, foe)} 將 1 張手牌放到牌組底`);
      });
    },
  },
});

const 燎原 = defineSource({
  id: '燎原',
  at: 'moves',
  on: {
    onPlay: (c) => c.effect({ label: '【燎原】對方依我方戰鬥區的火卡張數直擊（蓋2）', cost: { cover: 2 } }, () =>
      directHit(c.g, c.p, other(c.p), combatZone(c.g, c.p).filter((card) => data(card).traits.includes('火')).length)),
  },
});

const 火焰印記狀態 = slot('火焰印記', () => ({ bonus: 0 }));
const 火焰印記 = defineSource({
  id: '火焰印記',
  at: 'moves',
  on: {
    onOpen: (c) => c.effect({ label: '【火焰印記】本回合我方對對方的直擊 +1', mandatory: true }, () => {
      activate(c.g, c.p, c.self!);
      火焰印記狀態.of(c.g, c.p).bonus++;
      log(c.g, '【火焰印記】本回合我方對對方的直擊 +1');
    }),
  },
  ask: { directHitBonus: lasting((c) => 火焰印記狀態.read(c.g, c.p).bonus) },
});

const 火花 = defineSource({
  id: '火花',
  at: 'moves',
  on: {
    onPlay: (c) => c.effect({ label: '【火花】對方直擊 1（蓋1）', cost: { cover: 1 } },
      () => directHit(c.g, c.p, other(c.p), 1)),
  },
});

const 碎冰 = defineSource({
  id: '碎冰',
  at: 'moves',
  ask: { flatDef: (c) => isMoveStackTop(c.g, c.self) ? Math.min(4, Z(c.g, c.p, 'exp').filter((card) => card.covered).length) : 0 },
});

const 寒霜之心狀態 = slot('寒霜之心', () => new Set<number>());
const 寒霜之心 = defineSource({
  id: '寒霜之心',
  at: 'exp',
  on: {
    afterCoveredExpDiscard: (c) => c.effect({ label: '【寒霜之心】本回合 +0+3', mandatory: true, when: () => !寒霜之心狀態.read(c.g, c.p).has(c.self!.uid) }, () => {
      activate(c.g, c.p, c.self!);
      寒霜之心狀態.of(c.g, c.p).add(c.self!.uid);
      log(c.g, '【寒霜之心】本回合 +0+3');
    }),
  },
  ask: { flatDef: lasting((c) => 3 * 寒霜之心狀態.read(c.g, c.p).size) },
});

export const MAGE_SOURCES = [
  冰與雷之曲, 火與雷之樂, 冰與火之歌, 元素之章, Ex元素之章, 火球, Explosion, 冰霜護甲, 電弧, 力量爆破, 整理魔導書, 閃電新星, 冰茅,
  聖獸白虎, 聖獸玄武, 聖獸朱雀, 聖獸青龍, Ex白虎, Ex玄武, Ex朱雀, Ex青龍, 四方聖杖, 元素法典, 法師,
  電堡壘, 靈光, 麻痺之觸, 燎原, 火焰印記, 火花, 碎冰, 寒霜之心,
];

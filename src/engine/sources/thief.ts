import { parseCardText } from '../../data/cardText';
import { canPay, chooseX, pay } from '../cost';
import { defineSource, lasting, slot, type Ctx } from '../effectKit';
import { directHit, discardCards, drawByEffect, fire } from '../effects';
import { activate, awakened, chooseCards, combatZone, data, isFirst, log, move, newCard, pname, isMoveStackTop, recover, removeFromGame, toExp, topOfZone, Z, type GameCtx } from '../ops';
import { other, type CardInst, type PlayerId } from '../types';

// ───────────────────────── 卡片 ─────────────────────────

/** 伏擊給的這回合總攻擊加成 */
export const 伏擊狀態 = slot('伏擊', () => ({ atk: 0 }));

// 伏擊（盜賊）：[先] 此回合我方 +4+0
export const 伏擊 = defineSource({
  id: '伏擊',
  at: 'moves',
  on: {
    onOpen: (c) => c.effect({ label: '【伏擊】此回合 +4+0', mandatory: true }, () => {
      activate(c.g, c.p, c.self!);
      伏擊狀態.of(c.g, c.p).atk += 4;
      log(c.g, '【伏擊】此回合 +4+0');
    }),
  },
  ask: { flatAtk: lasting((c) => 伏擊狀態.read(c.g, c.p).atk) },
});

/** 順手牽羊給的這回合總防禦加成，是負數 */
export const 順手牽羊狀態 = slot('順手牽羊', () => ({ def: 0 }));

// 順手牽羊（盜賊）：[發_蓋X] 抽X，此回合我方 +0−X。X 最大為 2
export const 順手牽羊 = defineSource({
  id: '順手牽羊',
  at: 'moves',
  on: {
    onPlay: (c) => c.effect(
      { label: '【順手牽羊】蓋 X 張經驗，抽 X，此回合 +0−X', when: () => canPay(c.g, c.p, { cover: 1 }) },
      function* () {
        const x = yield* chooseX(c.g, c.p, c.self!, 2, '蓋 X 張經驗，抽 X，此回合 +0−X');
        if (x === 0) return;
        activate(c.g, c.p, c.self!);
        yield* pay(c.g, c.p, { cover: x });
        yield* drawByEffect(c.g, c.p, x);
        順手牽羊狀態.of(c.g, c.p).def -= x;
        log(c.g, `【順手牽羊】抽 ${x}，此回合 +0−${x}`);
      },
    ),
  },
  ask: { flatDef: lasting((c) => 順手牽羊狀態.read(c.g, c.p).def) },
});

// 卸除鎧甲（盜賊）：[發_蓋2] 選擇對方 1 張裝備，送入棄牌區
export const 卸除鎧甲 = defineSource({
  id: '卸除鎧甲',
  at: 'moves',
  on: {
    onPlay: (c) => {
      const targets = () => Z(c.g, other(c.p), 'gear');
      return c.effect(
        { label: '【卸除鎧甲】對方 1 張裝備送入棄牌區（蓋2）', cost: { cover: 2 }, when: () => targets().length > 0 },
        function* () {
          const [t] = yield* chooseCards(c.g, c.p, '【卸除鎧甲】選擇對方 1 張裝備送入棄牌區', targets(), 1, 1);
          if (t) {
            yield* discardCards(c.g, [t]);
            log(c.g, `【卸除鎧甲】對方的【${data(t).name}】送入棄牌區`);
          }
        },
      );
    },
  },
});

const poisonId = 'Ex-中毒';

function* poisonFoe(g: GameCtx, p: PlayerId, count: number) {
  const foe = other(p);
  for (let i = 0; i < count; i++) newCard(g, poisonId, foe, 'exp');
  if (count > 0) yield* fire(g, p, 'onPoisonFoe', { count });
}

// 塗毒（盜賊）：[發_蓋2] 將 [Ex-中毒] 加入對方經驗
export const 塗毒 = defineSource({
  id: '塗毒',
  at: 'moves',
  on: {
    onPlay: (c) => c.effect({ label: '【塗毒】Ex-中毒移入對方的經驗區（蓋2）', cost: { cover: 2 } }, function* () {
      const target = other(c.p);
      yield* poisonFoe(c.g, c.p, 1);
      log(c.g, `【塗毒】[Ex-中毒]移入${pname(c.g, target)}的經驗區`);
    }),
  },
});

/** 幸運兔腳這回合是否已經發動過 */
export const 幸運兔腳狀態 = slot('幸運兔腳', () => ({ used: false }));

// 幸運兔腳（盜賊）：[蓋2] 追擊判定失敗時，追擊+1，每回合 1 次
export const 幸運兔腳 = defineSource({
  id: '幸運兔腳',
  at: 'gear',
  on: {
    afterPursuitFail: (c) => c.effect(
      {
        label: '【幸運兔腳】追擊+1（蓋2）',
        cost: { cover: 2 },
        mark: false, // 額外判定本身會錄影格
        when: () => !幸運兔腳狀態.read(c.g, c.p).used && Z(c.g, c.p, 'deck').length > 0,
      },
      function* () {
        幸運兔腳狀態.of(c.g, c.p).used = true;
        log(c.g, `【${data(c.self!).name}】追擊+1`);
        yield* c.flipExtra();
      },
    ),
  },
});

// 二刀連擊（盜賊）：[頂] 追擊 +1，只有在招式卡疊最上方時才算
export const 二刀連擊 = defineSource({
  id: '二刀連擊',
  at: 'moves',
  ask: { pursuitBonus: (c) => (isMoveStackTop(c.g, c.self) ? 1 : 0) },
});

/** 手中特徵為「毒」或「藥水」任一的卡 */
const poisonHand = (g: GameCtx, p: PlayerId) => Z(g, p, 'hand').filter((card) => data(card).traits.some((t) => t === '毒' || t === '藥水'));

// 毒藥（盜賊）：[發_蓋X] 捨棄手中 X 張特徵「毒」或「藥水」的卡，將 X 張 [Ex-中毒] 放入對方經驗區。X 最大為 3
// X 在付費用時決定，蓋 X 與捨棄 X 是同一個值，不超過手中符合特徵的張數與我能蓋的張數；手中沒有符合特徵的卡就不能發動。
// 先蓋 X（蓋反應可能改動手牌），再從手牌選要捨棄的卡
export const 毒藥 = defineSource({
  id: '毒藥',
  at: 'moves',
  on: {
    onPlay: (c) => c.effect(
      { label: '【毒藥】蓋 X 張經驗，捨棄 X 張毒或藥水手牌，將 X 張 Ex-中毒放入對方經驗區', when: () => canPay(c.g, c.p, { cover: 1 }) && poisonHand(c.g, c.p).length > 0 },
      function* () {
        const { g, p } = c;
        const x = yield* chooseX(g, p, c.self!, Math.min(3, poisonHand(g, p).length), '蓋 X 張經驗，捨棄 X 張毒或藥水的手牌，將 X 張 Ex-中毒放入對方經驗區');
        if (x === 0) return;
        activate(g, p, c.self!);
        yield* pay(g, p, { cover: x });
        const pool = poisonHand(g, p);
        const n = Math.min(x, pool.length);
        const dropped = yield* chooseCards(g, p, `【毒藥】選擇 ${n} 張特徵「毒」或「藥水」的手牌捨棄`, pool, n, n);
        yield* discardCards(g, dropped);
        const foe = other(p);
        yield* poisonFoe(g, p, dropped.length);
        log(g, `【毒藥】${pname(g, p)} 捨棄 ${dropped.map((card) => `【${data(card).name}】`).join('')}，[Ex-中毒] ×${dropped.length} 放入${pname(g, foe)}的經驗區`);
      },
    ),
  },
});

const 毒素 = defineSource({
  id: '毒素',
  at: 'exp',
  on: {
    onDiscarded: (c) => c.effect({ label: '【毒素】將 1 張 Ex-中毒加入對方經驗', mandatory: true, group: '毒素進入棄牌區' }, function* () {
      activate(c.g, c.p, c.card);
      log(c.g, `【毒素】將 [Ex-中毒] 加入${pname(c.g, other(c.p))}的經驗區`);
      yield* poisonFoe(c.g, c.p, 1);
    }),
    onMyPlay: (c) => c.effect(
      { label: '【毒素】捨棄此卡（蓋1）', cost: { cover: 1 }, when: () => data(c.card).traits.includes('毒') },
      function* () {
        const self = c.self!;
        if (Z(c.g, c.p, 'exp').includes(self)) yield* discardCards(c.g, [self]);
      },
    ),
  },
});

const 快速組裝 = defineSource({
  id: '快速組裝',
  at: 'moves',
  asMove: { stuntCostTrait: '陷阱' },
  on: {
    onPlay: (c) => {
      const traps = () => Z(c.g, c.p, 'discard').filter((card) => data(card).traits.includes('陷阱'));
      return c.effect({ label: '【快速組裝】將棄牌區的 1 張陷阱卡放到招式卡疊底（蓋1）', cost: { cover: 1 }, when: () => traps().length > 0 }, function* () {
        const [trap] = yield* chooseCards(c.g, c.p, '【快速組裝】選擇 1 張陷阱卡放到招式卡疊底', traps(), 1, 1);
        if (trap?.zone === 'discard') {
          move(c.g, trap, 'moves', 'bottom');
          log(c.g, `【快速組裝】將【${data(trap).name}】放到我方招式卡疊底`);
        }
      });
    },
  },
});

const advantageId = 'Ex-先手優勢';
const 潛入暗影 = defineSource({
  id: '潛入暗影',
  at: 'moves',
  on: {
    onPlay: (c) => c.effect({ label: '【潛入暗影】將 1 張 Ex-先手優勢放入我方增益區（蓋2）', cost: { cover: 2 } }, () => {
      newCard(c.g, advantageId, c.p, 'buff');
      log(c.g, `【潛入暗影】${pname(c.g, c.p)} 將 [Ex-先手優勢] 放入增益區`);
    }),
  },
});

const Ex先手優勢 = defineSource({
  id: advantageId,
  at: 'buff',
  ask: { firstPriority: () => 1 },
  on: {
    beforeMyPlay: (c) => c.effect({ label: '【Ex-先手優勢】出招後移除', mandatory: true, group: advantageId }, () => {
      removeFromGame(c.g, c.self!);
      log(c.g, `【Ex-先手優勢】${pname(c.g, c.p)} 出招，移除 1 張`);
    }),
    beforeTurnStart: (c) => c.effect({ label: '【Ex-先手優勢】移除', mandatory: true, group: advantageId }, () => {
      removeFromGame(c.g, c.self!);
      log(c.g, `【Ex-先手優勢】回合開始，移除${pname(c.g, c.p)}的 1 張`);
    }),
  },
});

const hasOpeningEffect = (card: CardInst) => parseCardText(data(card).text).some((line) => line.tags.includes('先'));

const 森林之后 = defineSource({
  id: '森林之后',
  at: 'gear',
  ask: {
    blockOwnMove: (c, card) => !isFirst(c.g, c.p) && hasOpeningEffect(card),
    flatDef: (c) => Z(c.g, c.p, 'exp').filter(hasOpeningEffect).length,
  },
});

const 黃金守則 = defineSource({
  id: '黃金守則',
  at: 'gear',
  on: {
    onPoisonFoe: (c) => c.effect({ label: '【黃金守則】將 Ex-中毒加入我方經驗最前方', mandatory: true }, () => {
      for (let i = 0; i < c.count; i++) newCard(c.g, poisonId, c.p, 'exp', 'front');
      log(c.g, `【黃金守則】${pname(c.g, c.p)} 將 ${c.count} 張 [Ex-中毒] 加入經驗最前方`);
    }),
    turnEnd: (c) => {
      const poison = () => Z(c.g, c.p, 'exp').filter((card) => card.id === poisonId).length;
      return c.effect({ label: '【黃金守則】依我方 Ex-中毒張數回復', mandatory: true, when: () => poison() > 0 && Z(c.g, c.p, 'rage').length > 0 }, () => {
        activate(c.g, c.p, c.self!);
        recover(c.g, c.p, poison());
      });
    },
  },
});

// 煙霧陷阱（盜賊）：[頂] 當對方出招時，將此卡放到招式疊最下方。強制；位於最上方才觸發。
// 只改疊的順序：其餘規則照疊的最新狀態算，新的最上方卡的頂部效果接手，歸還時也依新的疊序進入經驗區。
// 疊裡只有它一張時它本來就在最下方，不必也沒有東西可動，不發動
export const 煙霧陷阱 = defineSource({
  id: '煙霧陷阱',
  at: 'moves',
  on: {
    onFoePlay: (c) => c.effect(
      { label: '【煙霧陷阱】將此卡放到招式疊最下方', mandatory: true, when: () => isMoveStackTop(c.g, c.self) && (c.self?.zone === 'stunt' || Z(c.g, c.p, 'moves').length >= 2) },
      () => {
        activate(c.g, c.p, c.self!);
        move(c.g, c.self!, 'moves', 'bottom');
        log(c.g, `【煙霧陷阱】${pname(c.g, c.p)} 的煙霧陷阱放到招式卡疊最下方`);
      },
    ),
  },
});

/** 冰凍陷阱這回合給的總防禦加成 */
export const 冰凍陷阱狀態 = slot('冰凍陷阱', () => ({ def: 0 }));

// 冰凍陷阱（盜賊）：[經_蓋2] 當對方出招時，且對方所出招式的連擊值＝我方招式疊最上方招式的連擊值，我方 +0+3。
// 觸發窗口出現時才選擇付不付蓋2，條件在窗口開啟時判斷；加成持續到本回合結束，存在狀態槽
export const 冰凍陷阱 = defineSource({
  id: '冰凍陷阱',
  at: 'exp',
  on: {
    onFoePlay: (c) => c.effect(
      {
        label: '【冰凍陷阱】此回合 +0+3（蓋2）',
        cost: { cover: 2 },
        when: () => {
          const top = topOfZone(c.g, c.p);
          return top !== undefined && data(top).combo === data(c.card).combo;
        },
      },
      () => {
        冰凍陷阱狀態.of(c.g, c.p).def += 3;
        log(c.g, `【冰凍陷阱】${pname(c.g, c.p)} 此回合 +0+3`);
      },
    ),
  },
  ask: { flatDef: lasting((c) => 冰凍陷阱狀態.read(c.g, c.p).def) },
});

// ───────────────────────── 角色 ─────────────────────────

/** 刺客兩段效果這回合各自用過了沒 */
export const 刺客狀態 = slot('刺客', () => ({ bleed: false, poison: false }));

// 刺客：(回合1次) 追擊成功時，將 1 張 [Ex-流血] 加入對方經驗區；覺醒（追加）(回合1次) 追擊成功時，再加 1 張 [Ex-中毒]。
// 兩段各自每回合 1 次，放在對方經驗區最後方，表側；同一次追擊成功時兩段都可用，仍是一個效果
export const 刺客 = defineSource({
  id: '刺客',
  at: 'char',
  on: {
    onPursuitSuccess: (c) => {
      const used = () => 刺客狀態.read(c.g, c.p);
      const bleedReady = () => !used().bleed;
      const poisonReady = () => awakened(c.g, c.p) && !used().poison;
      return c.effect({ label: '【刺客】追擊成功：Ex-流血加入對方經驗區', mandatory: true, when: () => bleedReady() || poisonReady() }, function* () {
        const foe = other(c.p);
        const added: string[] = [];
        if (bleedReady()) {
          刺客狀態.of(c.g, c.p).bleed = true;
          newCard(c.g, 'Ex-流血', foe, 'exp');
          added.push('[Ex-流血]');
        }
        if (poisonReady()) {
          刺客狀態.of(c.g, c.p).poison = true;
          yield* poisonFoe(c.g, c.p, 1);
          added.push('[Ex-中毒]');
        }
        log(c.g, `【刺客】追擊成功，${added.join('與')}加入${pname(c.g, foe)}的經驗區`);
      });
    },
  },
});

// 先人：先攻回合總攻擊 +（出招張數 − 1）；覺醒時先攻回合追擊 +1
export const 先人 = defineSource({
  id: '先人',
  at: 'char',
  ask: {
    combatBonus: (c) => (isFirst(c.g, c.p) ? { atk: Math.max(0, c.g.state.flags.played[c.p] - 1) } : {}),
    pursuitBonus: (c) => (awakened(c.g, c.p) && isFirst(c.g, c.p) ? 1 : 0),
  },
});

/** 狩獵印記這回合是否掛上了「對方收招時」的觸發 */
export const 狩獵印記狀態 = slot('狩獵印記', () => ({ armed: false }));

// 狩獵印記（盜賊）：[先] 當對方收招時，抽X。X＝3 − 對方戰鬥區的招式張數，最低為 0
// 只有作為先手步驟出的招才會掛上；掛上之後和這張卡還在不在戰鬥區無關（被替換後仍然生效）
export const 狩獵印記 = defineSource({
  id: '狩獵印記',
  at: 'moves',
  on: {
    onOpen: (c) => c.effect({ label: '【狩獵印記】這回合對方收招時抽牌', mandatory: true, mark: false }, () => {
      狩獵印記狀態.of(c.g, c.p).armed = true;
      log(c.g, '【狩獵印記】這回合對方收招時，將依對方戰鬥區的招式張數抽牌');
    }),
    onFoePass: lasting((c) => c.effect(
      { label: '【狩獵印記】抽 X（X＝3 − 對方戰鬥區的招式張數）', mandatory: true, when: () => 狩獵印記狀態.read(c.g, c.p).armed && 3 - combatZone(c.g, other(c.p)).length > 0 },
      function* () {
        狩獵印記狀態.of(c.g, c.p).armed = false;
        const x = Math.max(0, 3 - combatZone(c.g, other(c.p)).length);
        yield* drawByEffect(c.g, c.p, x);
        log(c.g, `【狩獵印記】對方收招，${pname(c.g, c.p)} 抽 ${x}`);
      },
    )),
  },
});

const 對方流血 = (g: GameCtx, p: PlayerId) => Z(g, other(p), 'exp').filter((card) => card.id === 'Ex-流血');
const 招式特技張數 = (g: GameCtx, p: PlayerId) => Z(g, p, 'moves').length + Z(g, p, 'stunt').length;

const 撕裂傷口 = defineSource({
  id: '撕裂傷口',
  at: 'moves',
  ask: { flatAtk: (c) => isMoveStackTop(c.g, c.self) ? 2 * 對方流血(c.g, c.p).filter((card) => !card.covered).length : 0 },
});

const 放血 = defineSource({
  id: '放血',
  at: 'moves',
  on: {
    onPlay: (c) => c.effect({ label: '【放血】依表側 [Ex-流血] 直擊，並移除對方所有 [Ex-流血]（蓋1）', cost: { cover: 1 }, when: () => 對方流血(c.g, c.p).length > 0 }, function* () {
      const { g, p } = c;
      yield* directHit(g, p, other(p), 對方流血(g, p).filter((card) => !card.covered).length);
      const bleeding = 對方流血(g, p);
      for (const card of bleeding) removeFromGame(g, card);
      log(g, `【放血】將對方經驗區的 ${bleeding.length} 張 [Ex-流血] 移除遊戲`);
    }),
  },
});

const 亂舞加成 = (c: Ctx) =>
  isMoveStackTop(c.g, c.self) && 招式特技張數(c.g, c.p) >= 4 ? 3 : 0;
const 亂舞 = defineSource({ id: '亂舞', at: 'moves', ask: { flatAtk: 亂舞加成, flatDef: 亂舞加成 } });

const 連環手 = defineSource({
  id: '連環手',
  at: 'moves',
  on: {
    onPlay: (c) => c.effect({ label: '【連環手】抽 2', mandatory: true, when: () => 招式特技張數(c.g, c.p) >= 3 }, function* () {
      activate(c.g, c.p, c.self!);
      yield* drawByEffect(c.g, c.p, 2);
    }),
  },
});

const 噴火陷阱 = defineSource({
  id: '噴火陷阱',
  at: 'moves',
  on: {
    onFoePlay: (c) => c.effect({ label: '【噴火陷阱】對方直擊 1，此卡放入經驗區', mandatory: true, when: () => isMoveStackTop(c.g, c.self) }, function* () {
      const trap = c.self!;
      activate(c.g, c.p, trap);
      yield* directHit(c.g, c.p, other(c.p), 1);
      toExp(c.g, trap);
      log(c.g, '【噴火陷阱】將此卡放入經驗區');
    }),
  },
});

const 蹤眼狀態 = slot('蹤眼', () => new Set<number>());
const 蹤眼 = defineSource({
  id: '蹤眼',
  at: 'gear',
  on: {
    afterTrapEffect: (c) => c.effect({ label: '【蹤眼】抽 1', mandatory: true, when: () => !蹤眼狀態.read(c.g, c.p).has(c.self!.uid) }, function* () {
      蹤眼狀態.of(c.g, c.p).add(c.self!.uid);
      activate(c.g, c.p, c.self!);
      yield* drawByEffect(c.g, c.p, 1);
    }),
  },
});

export const THIEF_SOURCES = [伏擊, 順手牽羊, 卸除鎧甲, 塗毒, 毒藥, 煙霧陷阱, 冰凍陷阱, 幸運兔腳, 二刀連擊, 刺客, 先人, 狩獵印記,
  毒素, 快速組裝, 潛入暗影, Ex先手優勢, 森林之后, 黃金守則, 撕裂傷口, 放血, 亂舞, 連環手, 噴火陷阱, 蹤眼];

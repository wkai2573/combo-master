import { isExCardId } from '../../data/exCards';
import { canPay, chooseX, coverExperience, faceUpExp, pay } from '../cost';
import { directHit, discardCards, drawByEffect, fire, hasExpEffect, openExperience } from '../effects';
import { defineSource, lasting, slot, type EffectSource } from '../effectKit';
import { activate, ask, awakened, chooseCards, confirm, data, expPosition, log, move, newCard, pname, recover, settle, toExp, Z, type GameCtx, type Gen } from '../ops';
import { other, type CardInst, type PlayerId } from '../types';

/** 選擇沒有固定位置、且還沒排在有市無價之後第一位的表側經驗 */
const frontCandidates = (g: GameCtx, p: PlayerId) => {
  const first = Z(g, p, 'exp').find((card) => expPosition(card) !== 'front');
  return faceUpExp(g, p).filter((card) => !expPosition(card) && card !== first);
};

/** 把 1 張表側經驗放到最前方，保留固定位置的經驗 */
function* moveToFront(g: GameCtx, p: PlayerId, who: string): Gen {
  const [pick] = yield* chooseCards(g, p, `【${who}】選擇 1 張表側經驗放到經驗區最前方`, frontCandidates(g, p), 1, 1);
  // 提示等待期間經驗區可能被作弊改動：選到的卡已經不是表側經驗就不處理
  const exp = Z(g, p, 'exp');
  if (!pick || pick.covered || !exp.includes(pick)) return;
  move(g, pick, 'exp', 'top');
  log(g, `【${who}】${pname(g, p)} 將經驗【${data(pick).name}】放到經驗區最前方`);
}

// 招財貓（商人）：當爆發後，可以將 1 張表側經驗放到最前方。沒有費用；與商人角色的同類效果各是爆發後窗口的一個選項
export const 招財貓 = defineSource({
  id: '招財貓',
  at: 'gear',
  on: {
    afterBurst: (c) => c.effect(
      { label: '【招財貓】將 1 張表側經驗放到最前方', confirm: '【招財貓】要將 1 張表側經驗放到最前方嗎？', when: () => frontCandidates(c.g, c.p).length > 0 },
      () => moveToFront(c.g, c.p, '招財貓'),
    ),
  },
});

// 商人：爆發後，可以將 1 張表側經驗放到最前方；覺醒（追加）爆發後，且我方手牌張數 ≤ 6 時，可以將 1 張表側經驗加入手牌
// 手牌張數在窗口內選到這個效果的當下才數
export const 商人 = defineSource({
  id: '商人',
  at: 'char',
  on: {
    afterBurst: ({ g, p }) => [
      {
        label: '【商人】將 1 張表側經驗放到最前方',
        available: () => frontCandidates(g, p).length > 0,
        *run(confirmed) {
          if (!confirmed && !(yield* confirm(g, p, '【商人】要將 1 張表側經驗放到最前方嗎？'))) return;
          yield* moveToFront(g, p, '商人');
        },
      },
      {
        label: '【商人】覺醒：將 1 張表側經驗加入手牌',
        available: () => awakened(g, p) && faceUpExp(g, p).length > 0 && Z(g, p, 'hand').length <= 6,
        *run(confirmed) {
          if (!confirmed && !(yield* confirm(g, p, '【商人】覺醒：要將 1 張表側經驗加入手牌嗎？'))) return;
          const [pick] = yield* chooseCards(g, p, '【商人】選擇 1 張表側經驗加入手牌', faceUpExp(g, p), 1, 1);
          if (pick) {
            move(g, pick, 'hand');
            log(g, `【商人】${pname(g, p)} 將經驗【${data(pick).name}】加入手牌`);
          }
        },
      },
    ],
  },
});

// 交涉（商人）：[發_蓋X] 抽X，再將 X 張手牌放到牌組底。X 最大為 3
export const 交涉 = defineSource({
  id: '交涉',
  at: 'moves',
  on: {
    onPlay: (c) => c.effect(
      { label: '【交涉】蓋 X 張經驗，抽 X，再放 X 張手牌到牌組底', when: () => canPay(c.g, c.p, { cover: 1 }) },
      function* () {
        const { g, p } = c;
        const x = yield* chooseX(g, p, c.self!, 3, '蓋 X 張經驗，抽 X，再放 X 張手牌到牌組底');
        if (x === 0) return;
        activate(g, p, c.self!);
        yield* pay(g, p, { cover: x });
        yield* drawByEffect(g, p, x);
        const put = yield* chooseCards(g, p, `【交涉】選擇 ${x} 張手牌放到牌組底`, Z(g, p, 'hand'), x, x);
        for (const card of put) move(g, card, 'deck', 'bottom');
        log(g, `【交涉】抽 ${x}，並將 ${put.length} 張手牌放到牌組底`);
      },
    ),
  },
});

// 即時停損（商人）：[發_蓋4] 此卡打出後雙方立即收招
export const 即時停損 = defineSource({
  id: '即時停損',
  at: 'moves',
  on: {
    onPlay: (c) => c.effect({ label: '【即時停損】雙方立即收招（蓋4）', cost: { cover: 4 } }, () => {
      c.g.state.passed = [true, true];
      log(c.g, '【即時停損】雙方立即收招');
    }),
  },
});

/**
 * 蓋反應：強制，自己錄發動與步驟影格，所以結算完不再補錄。
 * group：好幾張同名的卡一起被蓋到、結算順序互不影響時，窗口把它們併成一個選項（每張各自結算）
 */
const coverReaction = (id: string, text: string, react: (g: GameCtx, p: PlayerId, self: CardInst) => Gen | void, extraOn: EffectSource['on'] = {}, group?: string) =>
  defineSource({
    id,
    at: 'exp',
    on: {
      ...extraOn,
      onCovered: (c) => c.effect({ label: `【${data(c.self!).name}】被蓋成裏側：${text}`, mandatory: true, mark: false, group }, function* () {
        log(c.g, `【${data(c.self!).name}】被蓋成裏側`);
        activate(c.g, c.p, c.self!, `【${data(c.self!).name}】被蓋成裏側，效果發動`);
        const r = react(c.g, c.p, c.self!);
        if (r) yield* r;
        settle(c.g);
      }),
    },
  });

// 低價買進（商人）：[經] 此卡被蓋成裏側時，回復 1
export const 低價買進 = coverReaction('低價買進', '回復 1', (g, p) => void recover(g, p, 1));
// 高價賣出（商人）：[經] 此卡被蓋成裏側時，抽 1
export const 高價賣出 = coverReaction('高價賣出', '抽 1', function* (g, p) {
  yield* drawByEffect(g, p, 1);
});

// 公開資訊（商人）：[經] 當此卡被蓋為裏側時，翻開最多 3 張我方裏側經驗，然後捨棄此卡
// 翻開的對象不含它自己（它馬上就被捨棄）；裏側經驗超過 3 張時由擁有者選 3 張，不足就全部翻開
export const 公開資訊 = coverReaction(
  '公開資訊',
  '翻開最多 3 張我方裏側經驗，然後捨棄此卡',
  function* (g, p, self) {
    const candidates = () => Z(g, p, 'exp').filter((card) => card.covered && card !== self);
    const pool = candidates();
    const opened = pool.length <= 3
      ? pool
      : yield* chooseCards(g, p, '【公開資訊】選擇 3 張裏側經驗翻開', pool, 3, 3);
    yield* openExperience(g, p, opened, '公開資訊');
    if (Z(g, p, 'exp').includes(self)) yield* discardCards(g, [self]);
    log(g, `【公開資訊】${pname(g, p)} 捨棄此卡`);
  },
);

// 財富管理（商人）：
//   [發] 將牌組上方 3 張卡以裏側放入經驗區（不足 3 張時全放入；放在經驗區最後方）
//   [經] 當此卡被蓋為裏側時，必須捨棄此卡，然後選擇 2 張經驗放回牌組底（先進棄牌區、雙方都看得到，選不到自己；表側裏側都可以選；
//   不足 2 張全放回；Ex 卡離開場上就移除遊戲，不會進牌組）。做法比照公開資訊的「蓋反應時捨棄自己」
export const 財富管理 = coverReaction(
  '財富管理',
  '捨棄此卡，然後選擇 2 張經驗放回牌組底',
  function* (g, p, self) {
    if (Z(g, p, 'exp').includes(self)) {
      yield* discardCards(g, [self]);
      log(g, `【財富管理】${pname(g, p)} 捨棄此卡`);
    }
    const back = yield* chooseCards(g, p, '【財富管理】選擇 2 張經驗放回牌組底', Z(g, p, 'exp'), 2, 2);
    for (const card of back) move(g, card, 'deck', 'bottom');
    // Ex 卡離開場上是移除遊戲，不會進牌組，紀錄要分開寫
    const removed = back.filter((card) => isExCardId(card.id)).length;
    log(g, `【財富管理】${pname(g, p)} 將 ${back.length - removed} 張經驗放回牌組底${removed > 0 ? `，${removed} 張 Ex 卡移除遊戲` : ''}`);
  },
  {
    onPlay: (c) => c.effect(
      { label: '【財富管理】將牌組上方 3 張卡以裏側放入經驗區', mandatory: true },
      () => {
        const top = Z(c.g, c.p, 'deck').slice(0, 3);
        for (const card of top) toExp(c.g, card, true);
        log(c.g, `【財富管理】${pname(c.g, c.p)} 將牌組上方 ${top.length} 張卡以裏側放入經驗區`);
      },
    ),
  },
);

// 強力過件（商人）：[發_蓋2] 將我方牌組上方 3 張卡移入怒氣區，將 5 張 [Ex-貸款] 加入對方經驗
// 對象是我方自己的牌組；移入怒氣區不是直擊（直擊是進棄牌區），不經過防禦、不觸發受到傷害相關的效果。
// 發動條件在付費之前檢查（牌組至少 3 張）；付費時被蓋的卡若讓牌組變少，就移入剩下的全部。剛好打光會落敗。
// 怒氣區的牌面對所有人隱藏（ADR 0006），紀錄不寫卡名；Ex-貸款以表側放進對方經驗區最後方，張數沒有上限
export const 強力過件 = defineSource({
  id: '強力過件',
  at: 'moves',
  on: {
    onPlay: (c) => c.effect(
      { label: '【強力過件】牌組上方 3 張卡移入怒氣區，5 張 Ex-貸款加入對方經驗（蓋2）', cost: { cover: 2 }, when: () => Z(c.g, c.p, 'deck').length >= 3 },
      () => {
        const { g, p } = c;
        const top = Z(g, p, 'deck').slice(0, 3);
        for (const card of top) move(g, card, 'rage', 'top');
        log(g, `【強力過件】${pname(g, p)} 將牌組上方 ${top.length} 張卡移入怒氣區`);
        const foe = other(p);
        for (let i = 0; i < 5; i++) newCard(g, 'Ex-貸款', foe, 'exp');
        log(g, `【強力過件】5 張 [Ex-貸款] 加入${pname(g, foe)}的經驗區`);
      },
    ),
  },
});

// Ex-貸款：[經] 當此卡被蓋為裏側時，我方直擊1，對方回復1。蓋反應，強制；「我方」是這張卡所在經驗區的擁有者，「對方」是他的對手。
// 付蓋X 時被蓋到的每一張各自觸發，進同一個蓋反應窗口；結算順序互不影響，所以併成一個選項
export const Ex貸款 = coverReaction(
  'Ex-貸款',
  '我方直擊 1，對方回復 1',
  function* (g, p) {
    yield* directHit(g, p, p, 1);
    recover(g, other(p), 1);
  },
  {},
  'Ex-貸款',
);

/** 捕熊陷阱這回合給的攻防加成 */
const 捕熊陷阱狀態 = slot('捕熊陷阱', () => ({ bonus: 0 }));

// 捕熊陷阱（商人）：[經] 當此卡被蓋為裏側時，我方本回合 +1+1。
// 加成持續到本回合結束，存在狀態槽；之後它翻回表側或離開經驗區都不影響已拿到的加成，也不會再觸發
export const 捕熊陷阱 = {
  ...coverReaction('捕熊陷阱', '我方 +1+1（本回合）', (g, p) => {
    捕熊陷阱狀態.of(g, p).bonus++;
    log(g, `【捕熊陷阱】${pname(g, p)} 本回合 +1+1`);
  }, {}, '捕熊陷阱'),
  ask: {
    flatAtk: lasting((c: { g: GameCtx; p: PlayerId }) => 捕熊陷阱狀態.read(c.g, c.p).bonus),
    flatDef: lasting((c: { g: GameCtx; p: PlayerId }) => 捕熊陷阱狀態.read(c.g, c.p).bonus),
  },
} satisfies EffectSource;

// 作假帳（商人）：[發_蓋1] 將 1 張表側經驗放到最前方
// 付完蓋1 後，至少要有 1 張位置可調整的表側經驗。
export const 作假帳 = defineSource({
  id: '作假帳',
  at: 'moves',
  on: {
    onPlay: (c) => c.effect(
      {
        label: '【作假帳】將 1 張表側經驗放到最前方（蓋1）',
        cost: { cover: 1 },
        when: () => faceUpExp(c.g, c.p).slice(1).some((card) => !expPosition(card)),
      },
      function* () {
        // 付費時的蓋反應可能改變經驗區，沒有可選的卡就不處理
        if (frontCandidates(c.g, c.p).length === 0) return;
        yield* moveToFront(c.g, c.p, '作假帳');
      },
    ),
  },
});

/** 煉金印記這回合是否已啟用 */
export const 煉金印記狀態 = slot('煉金印記', () => ({ armed: false }));

// 煉金印記（商人）：[先] 本回合當我方打出招式時，翻開第一張裏側經驗（含打出此卡）。
// 啟用之後和這張卡還在不在戰鬥區無關，回合開始由狀態槽清空
export const 煉金印記 = defineSource({
  id: '煉金印記',
  at: 'moves',
  on: {
    onOpen: (c) => c.effect({ label: '【煉金印記】本回合我方打出招式時，翻開第一張裏側經驗', mandatory: true, mark: false }, () => {
      煉金印記狀態.of(c.g, c.p).armed = true;
      log(c.g, '【煉金印記】本回合我方打出招式時，翻開第一張裏側經驗');
    }),
    onMyPlay: lasting((c) => c.effect(
      {
        label: '【煉金印記】翻開第一張裏側經驗',
        mandatory: true,
        when: () => 煉金印記狀態.read(c.g, c.p).armed && Z(c.g, c.p, 'exp').some((card) => card.covered),
      },
      function* () {
        const card = Z(c.g, c.p, 'exp').find((entry) => entry.covered);
        if (card) yield* openExperience(c.g, c.p, [card], '煉金印記');
      },
    )),
  },
});

const 零利率 = defineSource({
  id: '0利率',
  at: 'moves',
  on: {
    onPlay: (c) => c.effect({ label: '【0利率】將 1 張 Ex-貸款加入我方經驗', mandatory: true }, () => {
      newCard(c.g, 'Ex-貸款', c.p, 'exp');
      log(c.g, `【0利率】${pname(c.g, c.p)} 將 [Ex-貸款] 加入經驗區`);
    }),
  },
});

const 有價無市狀態 = slot('有價無市', () => ({ bonus: 0 }));
const 有價無市加成 = lasting(({ g, p }: { g: GameCtx; p: PlayerId }) => 有價無市狀態.read(g, p).bonus);
const 有價無市 = defineSource({
  ...coverReaction('有價無市', '回復 1，本回合 +1+1，追擊+1', (g, p) => {
    recover(g, p, 1);
    有價無市狀態.of(g, p).bonus++;
    log(g, `【有價無市】${pname(g, p)} 本回合 +1+1，追擊+1`);
  }, {}, '有價無市'),
  expPosition: 'back',
  ask: { flatAtk: 有價無市加成, flatDef: 有價無市加成, pursuitBonus: 有價無市加成 },
});

const 有市無價 = defineSource({
  id: '有市無價',
  at: 'exp',
  expPosition: 'front',
  on: {
    turnStart: (c) => c.effect(
      { label: '【有市無價】回復 1，抽 1', mandatory: true, group: '有市無價' },
      function* () {
        recover(c.g, c.p, 1);
        yield* drawByEffect(c.g, c.p, 1);
      },
    ),
  },
});

const 裏側經驗 = (g: GameCtx, p: PlayerId) => Z(g, p, 'exp').filter((card) => card.covered);
const 盤點 = defineSource({
  id: '盤點',
  at: 'moves',
  on: {
    onPlay: (c) => c.effect({ label: '【盤點】打開 1 張裏側經驗（蓋1）', cost: { cover: 1 } }, function* () {
      const [card] = yield* chooseCards(c.g, c.p, '【盤點】選擇 1 張裏側經驗打開', 裏側經驗(c.g, c.p), 1, 1);
      if (card) yield* openExperience(c.g, c.p, [card], '盤點');
    }),
  },
});

const 回籠資金 = defineSource({
  id: '回籠資金',
  at: 'exp',
  on: {
    onExpOpened: (c) => c.effect({ label: '【回籠資金】抽 1', mandatory: true }, function* () {
      activate(c.g, c.p, c.self!);
      yield* drawByEffect(c.g, c.p, 1);
    }),
  },
});

const 週年慶狀態 = slot('週年慶', () => ({ bonus: 0 }));
const 週年慶加成 = lasting(({ g, p }: { g: GameCtx; p: PlayerId }) => 週年慶狀態.read(g, p).bonus);
const 週年慶 = defineSource({
  id: '週年慶',
  at: 'exp',
  on: {
    onExpOpened: (c) => c.effect({ label: '【週年慶】回復 1，本回合 +1+1', mandatory: true }, () => {
      activate(c.g, c.p, c.self!);
      recover(c.g, c.p, 1);
      週年慶狀態.of(c.g, c.p).bonus++;
      log(c.g, '【週年慶】本回合 +1+1');
    }),
  },
  ask: { flatAtk: 週年慶加成, flatDef: 週年慶加成 },
});

const 貸款 = (g: GameCtx, p: PlayerId) => Z(g, p, 'exp').filter((card) => card.id === Ex貸款.id);
const 催收 = defineSource({
  id: '催收',
  at: 'moves',
  on: {
    onPlay: (c) => {
      const foe = other(c.p);
      const targets = () => 貸款(c.g, foe).filter((card) => !card.covered);
      return c.effect({ label: '【催收】將對方最多 2 張表側 [Ex-貸款] 蓋為裏側（蓋2）', cost: { cover: 2 }, when: () => targets().length > 0 }, function* () {
        const cards = yield* chooseCards(c.g, c.p, '【催收】選擇 1 或 2 張對方表側的 [Ex-貸款]', targets(), 1, 2);
        const covered = coverExperience(c.g, foe, cards);
        log(c.g, `【催收】將對方 ${covered.length} 張 [Ex-貸款] 蓋為裏側`);
        yield* fire(c.g, foe, 'onCovered', { cards: covered });
      });
    },
  },
});

const 債權轉讓 = defineSource({
  id: '債權轉讓',
  at: 'moves',
  on: {
    onPlay: (c) => c.effect(
      { label: '【債權轉讓】轉讓 1 張 [Ex-貸款]', confirm: '【債權轉讓】要把 1 張 [Ex-貸款] 移到對方經驗區嗎？', when: () => 貸款(c.g, c.p).length > 0 },
      function* () {
        const [card] = yield* chooseCards(c.g, c.p, '【債權轉讓】選擇我方經驗區的 1 張 [Ex-貸款]', 貸款(c.g, c.p), 1, 1);
        if (!card || !貸款(c.g, c.p).includes(card)) return;
        activate(c.g, c.p, c.self!);
        move(c.g, card, 'exp', 'bottom', card.covered, other(c.p));
        log(c.g, '【債權轉讓】將 1 張 [Ex-貸款] 移到對方經驗區');
      },
    ),
  },
});

const 壓箱寶加成 = ({ g, p, self }: { g: GameCtx; p: PlayerId; self: CardInst | null }) => Z(g, p, 'exp').at(-1) === self ? 1 : 0;
const 壓箱寶 = defineSource({ id: '壓箱寶', at: 'exp', ask: { flatAtk: 壓箱寶加成, flatDef: 壓箱寶加成 } });

const 調貨 = defineSource({
  id: '調貨',
  at: 'moves',
  on: {
    onPlay: (c) => {
      const movable = () => Z(c.g, c.p, 'exp').filter((card) => !expPosition(card));
      const targets = () => movable().length > 1 ? movable().filter((card) => !card.covered) : [];
      return c.effect(
        { label: '【調貨】調整 1 張表側經驗的位置', confirm: '【調貨】要將 1 張表側經驗放到最前方或最後方嗎？', when: () => targets().length > 0 },
        function* () {
          const [card] = yield* chooseCards(c.g, c.p, '【調貨】選擇 1 張表側經驗', targets(), 1, 1);
          if (!card || !targets().includes(card)) return;
          const exp = movable();
          const options = [{ key: 'top', label: '最前方' }, { key: 'bottom', label: '最後方' }]
            .filter(({ key }) => card !== (key === 'top' ? exp[0] : exp.at(-1)));
          const [place] = yield* ask(c.g, { player: c.p, title: '【調貨】選擇放置位置', min: 1, max: 1, options });
          if (!targets().includes(card)) return;
          activate(c.g, c.p, c.self!);
          move(c.g, card, 'exp', place === 'top' ? 'top' : 'bottom');
          log(c.g, `【調貨】將【${data(card).name}】放到經驗區${place === 'top' ? '最前方' : '最後方'}`);
        },
      );
    },
  },
});

export const MERCHANT_SOURCES = [招財貓, 商人, 交涉, 即時停損, 強力過件, 公開資訊, 低價買進, 高價賣出, 財富管理, Ex貸款, 捕熊陷阱, 作假帳, 煉金印記, 零利率, 有價無市, 有市無價,
  盤點, 回籠資金, 週年慶, 催收, 債權轉讓, 壓箱寶, 調貨];

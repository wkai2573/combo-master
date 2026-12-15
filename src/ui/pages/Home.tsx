import { useRef, useState, type CSSProperties } from 'react';
import { doneLessons, showRecommendTag } from '../../tutorial/completion';
import { FIRST_LESSON } from '../../tutorial/lessons';
import { createTapCounter, isCheatUnlocked, setCheatUnlocked } from '../../cheatUnlock';
import { ALL_CARDS } from '../../data/cards';
import { isClassCard } from '../../data/enabledCards';
import { Rng } from '../../engine/rng';
import { FEEDBACK_URL } from '../../stats/config';
import { APP_BUILT_AT, VERSION_LABEL, VERSION_SHORT, VERSION_TITLE } from '../../version';
import { ChangelogModal } from '../components/ChangelogModal';
import { FlowChartModal } from '../components/FlowChartModal';
import { Modal } from '../components/Modal';
import { gameFaceFor } from '../../cardLayout/gameFaces';
import { GameLayeredFace } from '../../cardLayout/LayeredFace';
import { useHomeScale } from '../useHomeScale';
import type { LobbyMode } from './Lobby';

const CLASS_CARD_FACES = ALL_CARDS.filter(isClassCard).flatMap((card) => {
  const face = gameFaceFor(card.id);
  return face ? [{ card, face }] : [];
});

export type Route = 'home' | 'decks' | 'records' | 'tutorial' | LobbyMode;

export function Home({ go }: { go: (r: Route) => void }) {
  const [fan] = useState(() => new Rng(Math.floor(Math.random() * 2 ** 32)).shuffle([...CLASS_CARD_FACES]).slice(0, 5));
  const [rules, setRules] = useState(false);
  const [changelog, setChangelog] = useState(false);
  const [flow, setFlow] = useState(false);
  const scale = useHomeScale();
  // 回到主畫面時會重新掛載，所以完成後回來讀到的是新的紀錄
  const [recommend] = useState(() => showRecommendTag(doneLessons([FIRST_LESSON]), FIRST_LESSON));
  // 連點版本號那一行是作弊解鎖的備用入口；已經解鎖時只提示，不重複解鎖
  const taps = useRef(createTapCounter());
  const [note, setNote] = useState('');
  const tapVersion = () => {
    if (!taps.current.tap(Date.now())) return;
    if (isCheatUnlocked()) {
      setNote('作弊模式已經解鎖');
    } else {
      setCheatUnlocked(true);
      setNote(isCheatUnlocked() ? '作弊模式已解鎖' : '無法儲存解鎖狀態');
    }
    window.setTimeout(() => setNote(''), 2500);
  };
  return (
    <div className="page home" style={{ '--s': scale } as CSSProperties}>
      <header className="hero">
        <div className="hero-fan" aria-hidden="true">
          {fan.map(({ card, face }, i) => (
            <span key={card.id} className="fan-card" style={{ '--i': i - (fan.length - 1) / 2 } as CSSProperties}>
              <GameLayeredFace face={face} card={card} />
            </span>
          ))}
        </div>
        <h1>
          連擊大師 <button className="ver verbtn" title={`${VERSION_TITLE}\n點一下看更新日誌`} onClick={() => setChangelog(true)}>{VERSION_SHORT}</button>
        </h1>
        <div className="muted tagline">以連擊值接力出招的 1v1 卡牌對戰</div>
      </header>
      <nav className="menu">
        <button className="primary menu-main" onClick={() => go('practice')}>
          <b>單機練習</b>
          <span>對戰機器人，馬上開打</span>
        </button>
        <button onClick={() => go('tutorial')}>
          <b>教學{recommend && <i className="menu-tag">推薦</i>}</b>
          <span>一步步學會出招與追擊</span>
        </button>
        <div className="menu-pair">
          <button onClick={() => go('host')}>
            <b>建立房間</b>
            <span>與朋友對戰</span>
          </button>
          <button onClick={() => go('join')}>
            <b>加入房間</b>
            <span>輸入房號</span>
          </button>
        </div>
        <div className="menu-pair">
          <button onClick={() => go('decks')}>
            <b>組牌</b>
            <span>調整你的牌組</span>
          </button>
          <button onClick={() => go('records')}>
            <b>戰績</b>
            <span>全站勝率統計</span>
          </button>
        </div>
        <div className="menu-info">
          <button onClick={() => setRules(true)}>規則說明</button>
          <button onClick={() => setChangelog(true)}>更新日誌</button>
          <button onClick={() => setFlow(true)}>戰鬥流程圖</button>
        </div>
      </nav>
      <div className="muted verline" title={VERSION_TITLE} onClick={tapVersion}>{note || `${VERSION_LABEL}　建置於 ${APP_BUILT_AT}`}</div>
      <div className="muted privacy-note">本站會匿名統計使用情形，不含任何個人資料</div>
      <a className="feedback-fab" href={FEEDBACK_URL} target="_blank" rel="noopener noreferrer" title="填寫問卷，告訴我們你的想法">
        <span aria-hidden="true">✎</span>問卷回饋
      </a>
      {changelog && <ChangelogModal onClose={() => setChangelog(false)} />}
      {flow && <FlowChartModal onClose={() => setFlow(false)} />}
      {rules && (
        <Modal onClose={() => setRules(false)}>
          <div style={{ textAlign: 'left', maxWidth: 560, lineHeight: 1.7 }}>
            <h3>規則摘要</h3>
            <ul style={{ paddingLeft: 18, margin: 0 }}>
              <li><b>生命值＝牌組張數。</b>牌組歸零者落敗；同時歸零比手牌，手牌多者勝，相同則平手。</li>
              <li>每回合：回合開始 → 抽牌 → 爆發（手牌放經驗區抽 2）→ 增益（打出 1 張裝備／增益）→ 戰鬥 → 回合結束（交換先後攻）。第 1 回合略過抽牌與爆發。</li>
              <li><b>戰鬥：</b>先攻方在先手步驟出 1 張招式；之後後攻先、輪流出招或收招。出招的連擊值必須落在「雙方招式卡疊最後一張招式連擊值之間（含）」。</li>
              <li><b>破格容量：</b>每回合基礎 1 點。自己招式卡疊裡同一個連擊值從第 2 張起，每張占用 1 點；每張特技也占用 1 點。出招後的占用量不能超過上限，卡片的「破格容量+X」可以提高本回合的上限。<br />例：我 4、對方 5、我再 4（占用 1 點，用滿）、對方再 5（也用滿），我還能出 5（對我是新的連擊值）；這時對方的範圍是 5～5，但他的容量已用滿、5 又已在招式卡疊，就不能出牌了。</li>
              <li><b>特技：</b>反擊步驟中，自己的招式卡疊已有招式時，可以捨棄 1 張原始連擊值相同的手牌，把另一張招式打進特技區。特技不受範圍限制，也不改變範圍；它算這次的出招、占用 1 點破格容量，攻防照常計入。</li>
              <li><b>追擊：</b>雙方都有出招才進行：各翻開牌組頂 1 張；連擊值<b>不在範圍內</b>就成功並成為追擊卡（算攻擊力），在範圍內則失敗、回到手中。只要有一方沒有招式，就不追擊。</li>
              <li><b>傷害：</b>對手總攻擊 − 我方總防禦，就是我方要從牌組頂放進怒氣區的張數。</li>
              <li>招式打完會依序放進各自的經驗區。經驗區張數 ≥ 角色需求時進入<b>覺醒</b>。</li>
              <li>把滑鼠移到卡片上，右側會顯示完整說明。</li>
            </ul>
            <div style={{ marginTop: 12, display: 'flex', gap: 8 }}>
              <button onClick={() => setRules(false)}>關閉</button>
              <button onClick={() => { setRules(false); setFlow(true); }}>看戰鬥流程圖</button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}

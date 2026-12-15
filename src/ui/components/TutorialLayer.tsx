import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { GameView } from '../../engine/view';
import type { HighlightTarget, TutorialProgress } from '../../tutorial/script';
import { captionPosition } from '../tutorialPlacement';
import { sameBoxes, targetBoxes, type Box } from '../tutorialTargets';

/** 按鍵在這些元素上有自己的用途（按鈕、選單），不當成「繼續」 */
const OWN_KEYS = 'button, select, input, textarea, a';

const NO_TARGETS: HighlightTarget[] = [];

/** 高亮目標現在在畫面上的位置。每一幀重新量，卡片與版面移動時跟著走；沒有目標時不量 */
function useTargetBoxes(targets: HighlightTarget[], view: GameView): Box[] {
  const [boxes, setBoxes] = useState<Box[]>([]);
  useEffect(() => {
    if (targets.length === 0) {
      setBoxes((prev) => (prev.length === 0 ? prev : []));
      return;
    }
    let raf = 0;
    const tick = () => {
      const next = targetBoxes(targets, view);
      setBoxes((prev) => (sameBoxes(prev, next) ? prev : next));
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, [targets, view]);
  return boxes;
}

/** 說明框底下的按鈕：上一句只重看文字，不倒回局面；繼續進入下一步（重看時改成回到目前這一句） */
export interface CaptionActions {
  /** 正在重看以前的說明 */
  peeking: boolean;
  canBack: boolean;
  /** 這一步等玩家按繼續 */
  canNext: boolean;
  onBack: () => void;
  onNext: () => void;
}

/** 說明框：預設置中，會蓋住高亮目標時移到上半部或下半部 */
function Caption({ text, boxes, actions }: { text: string; boxes: Box[]; actions: CaptionActions }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const [, resize] = useState(0);
  useEffect(() => {
    const on = () => resize((n) => n + 1);
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  // 量好大小再定位，第一幀就在對的位置
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const next = captionPosition({ width: window.innerWidth, height: window.innerHeight }, { width: el.offsetWidth, height: el.offsetHeight }, boxes);
    setPos((prev) => (prev && prev.left === next.left && prev.top === next.top ? prev : next));
  });
  const { peeking, canBack, canNext, onBack, onNext } = actions;
  return (
    <div ref={ref} className={peeking ? 'tutorial-caption peeking' : 'tutorial-caption'} role="status" style={pos ? { left: pos.left, top: pos.top } : { visibility: 'hidden' }}>
      {peeking && <div className="tutorial-peek">上一句</div>}
      {text}
      {(canBack || canNext || peeking) && (
        <div className="tutorial-actions">
          <button type="button" disabled={!canBack} onClick={onBack}>上一句</button>
          {peeking ? (
            <button type="button" className="primary" onClick={onNext}>回到目前</button>
          ) : canNext && (
            <button type="button" className="primary" autoFocus onClick={onNext}>繼續</button>
          )}
        </div>
      )}
    </div>
  );
}

/** 已經看過的說明：說明換成新的一句時，把舊的一句收進來 */
export function rememberCaption(history: readonly string[], previous: string, next: string): string[] {
  if (!previous || previous === next) return [...history];
  return [...history, previous];
}

/**
 * 新手教學的圖層：說明框與高亮。說明框和高亮不擋操作，點卡片照常能看卡片說明。
 * 等繼續時，按說明框的「繼續」、空白鍵或 Enter 進入下一步；點畫面其他地方不會前進。
 * 「上一句」只重看以前的說明文字，局面不會倒回。
 * active 為 false（動畫還在播）時什麼都不顯示，也不接收操作。
 */
export function TutorialLayer({ progress, view, active, onNext }: { progress: TutorialProgress; view: GameView; active: boolean; onNext: () => void }) {
  // 每次繪製都會是新的函式：用 ref 讀最新的，監聽才不必跟著重新綁
  const next = useRef(onNext);
  next.current = onNext;
  const [history, setHistory] = useState<string[]>([]);
  const [shown, setShown] = useState(progress.text);
  // 往回看了幾句；0 是目前這一句
  const [back, setBack] = useState(0);
  if (shown !== progress.text) {
    setHistory((h) => rememberCaption(h, shown, progress.text));
    setShown(progress.text);
    setBack(0);
  }
  const peeking = back > 0;
  const waitingClick = active && progress.awaiting === 'click';
  const go = useRef<() => void>(() => {});
  go.current = () => {
    if (peeking) setBack(0);
    else if (waitingClick) next.current();
  };
  const boxes = useTargetBoxes(active ? progress.highlight : NO_TARGETS, view);
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.key !== ' ' && e.key !== 'Enter') || e.repeat) return;
      if (e.target instanceof Element && e.target.closest(OWN_KEYS)) return;
      e.preventDefault();
      go.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active]);

  if (!active) return null;
  const text = peeking ? history[history.length - back] : progress.text;
  const actions: CaptionActions = {
    peeking,
    canBack: back < history.length,
    canNext: waitingClick,
    onBack: () => setBack((b) => Math.min(b + 1, history.length)),
    onNext: () => go.current(),
  };
  return (
    <>
      {boxes.map((b, i) => (
        <div key={i} className="tutorial-hl" style={{ left: b.left - 4, top: b.top - 4, width: b.width + 8, height: b.height + 8 }} />
      ))}
      {text && <Caption text={text} boxes={boxes} actions={actions} />}
    </>
  );
}

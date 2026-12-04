import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { gameFaceFor, gameFaces, imageFor } from '../src/cardLayout/gameFaces';
import { cardTable } from '../src/data/cardTableData';
import { ALL_CARDS } from '../src/data/cards';
import { isExCardId } from '../src/data/exCards';
import { isCardEnabled, isVanilla } from '../src/data/enabledCards';
import { hasEffect } from '../src/engine/effects';
import { CardArt } from '../src/ui/components/CardArt';
import { CARD_ART } from '../src/ui/components/cardArtGlyphs';

// 開放的效果卡與可能進入對戰的 Ex 卡都要有專屬插畫。
const activeExNames = new Set(ALL_CARDS.filter(isCardEnabled)
  .flatMap((card) => [...card.text.matchAll(/\[(Ex-[^\]]+)\]/g)].map((match) => match[1])));
const needArt = ALL_CARDS.filter((c) => !isVanilla(c)
  && (isCardEnabled(c) || (isExCardId(c.id) && (hasEffect(c.id) || activeExNames.has(c.name)))));
const artwork = needArt.map((card) => {
  const markup = renderToStaticMarkup(createElement(CardArt, { id: card.id, card }));
  const portrait = markup.match(/<img\b[^>]*\bsrc="([^"]+)"/)?.[1];
  return { name: card.name, portrait, glyph: portrait ? '' : renderToStaticMarkup(CARD_ART[card.id]) };
});

describe('效果卡的卡圖', () => {
  it('每張開放的效果卡與對戰用 Ex 卡都有專屬卡圖', () => {
    expect(needArt.length).toBeGreaterThanOrEqual(39);
    const missing = artwork.filter(({ portrait, glyph }) => !portrait && !glyph).map(({ name }) => name);
    expect(missing).toEqual([]);
  });

  it('每張卡圖都不一樣：不會有兩張卡共用同一個圖', () => {
    const seen = new Map<string, string>();
    const dup: string[] = [];
    for (const { name, portrait, glyph } of artwork) {
      const image = portrait ?? glyph;
      const other = seen.get(image);
      if (other) dup.push(`${name} 與 ${other}`);
      seen.set(image, name);
    }
    expect(dup).toEqual([]);
  });

  it('沒有多餘的圖：圖的鍵都對得上一張卡', () => {
    const ids = new Set(ALL_CARDS.map((c) => c.id));
    expect(Object.keys(CARD_ART).filter((id) => !ids.has(id))).toEqual([]);
  });

  it('卡圖不是空的', () => {
    for (const { name, portrait, glyph } of artwork) {
      if (!portrait) expect(glyph.length, name).toBeGreaterThan(80);
    }
  });
});

it('每張分層卡面都可由卡表找到插畫和卡框', () => {
  const portraits = Object.keys(import.meta.glob('../assets/portraits/*.webp', { query: '?url' }))
    .map((path) => path.split('/').at(-1)!.replace(/\.webp$/, ''));
  const cards = new Map(ALL_CARDS.map((card) => [card.id, card]));
  expect(portraits.length).toBeGreaterThan(0);
  // 取兩份清單的聯集：只有插畫沒有卡面設定，或只有卡面設定沒有插畫，都要抓得到
  for (const uid of new Set([...portraits, ...Object.keys(gameFaces.cards)])) {
    const card = cards.get(cardTable.uids[uid]);
    const face = card && gameFaceFor(card.id);
    if (!card || !face) throw new Error(uid + ' 缺少分層卡面');
    expect(face.uid).toBe(uid);
    const images = face.template.layers.filter((layer) => layer.kind === 'image');
    for (const layer of images) {
      if (!layer.hidden && layer.source !== 'upload') expect(imageFor(layer, uid, card, face.content), uid).toBeTruthy();
    }
  }
});

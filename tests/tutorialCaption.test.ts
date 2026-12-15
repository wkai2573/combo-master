import { describe, expect, it } from 'vitest';
import { rememberCaption } from '../src/ui/components/TutorialLayer';

describe('教學說明框的「上一句」', () => {
  it('說明換成新的一句時，把舊的一句收進來；空白或同一句不收', () => {
    expect(rememberCaption([], '第一句', '第二句')).toEqual(['第一句']);
    expect(rememberCaption(['第一句'], '第二句', '第三句')).toEqual(['第一句', '第二句']);
    expect(rememberCaption(['第一句'], '', '第二句')).toEqual(['第一句']);
    expect(rememberCaption(['第一句'], '第二句', '第二句')).toEqual(['第一句']);
  });
});

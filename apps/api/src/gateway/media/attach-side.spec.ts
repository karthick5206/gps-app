import { attachSide } from './attachment-server';

describe('attachSide', () => {
  it('reads our alarm number prefix first, then the module in the file name', () => {
    expect(attachSide('A123', 65)).toBe('road');
    expect(attachSide('B123', null)).toBe('road');
    expect(attachSide('D123', 64)).toBe('cabin');
    expect(attachSide('0f3a', 100)).toBe('road');
    expect(attachSide(null, 101)).toBe('cabin');
    expect(attachSide(null, 1)).toBeNull();
  });
});

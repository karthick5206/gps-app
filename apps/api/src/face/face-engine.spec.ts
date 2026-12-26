import { bestMatch, headTurn, normalise, similarityTo } from './face-engine';

describe('face engine maths', () => {
  it('similarity transform maps the template onto itself', () => {
    const t: [number, number][] = [[38.29, 51.7], [73.53, 51.5], [56.03, 71.74], [41.55, 92.37], [70.73, 92.2]];
    const [a, b, tx, ty] = similarityTo(t);
    expect(a).toBeCloseTo(1, 2);
    expect(b).toBeCloseTo(0, 2);
    expect(Math.abs(tx)).toBeLessThan(0.1);
    expect(Math.abs(ty)).toBeLessThan(0.1);
  });

  it('a twice-as-large face scales by one half', () => {
    const t: [number, number][] = [[38.29, 51.7], [73.53, 51.5], [56.03, 71.74], [41.55, 92.37], [70.73, 92.2]];
    const [a] = similarityTo(t.map(([x, y]) => [x * 2 + 100, y * 2 + 40] as [number, number]), t);
    expect(a).toBeCloseTo(0.5, 2);
  });

  it('head turn: 0 straight, signed when the nose moves sideways, unchanged by tilt', () => {
    expect(headTurn([[0, 0], [10, 0], [5, 6], [2, 10], [8, 10]])).toBeCloseTo(0);
    expect(headTurn([[0, 0], [10, 0], [8, 6], [2, 10], [8, 10]])).toBeCloseTo(0.3);
    // The same face tilted 30°: still straight.
    const r = (x: number, y: number): [number, number] => [x * Math.cos(0.5) - y * Math.sin(0.5), x * Math.sin(0.5) + y * Math.cos(0.5)];
    expect(headTurn([r(0, 0), r(10, 0), r(5, 6), r(2, 10), r(8, 10)])).toBeCloseTo(0);
  });

  it('best match picks the closest registered face code', () => {
    const a = normalise([1, 0, 0]);
    expect(bestMatch(a, [normalise([0, 1, 0]), normalise([1, 1, 0])])).toBeCloseTo(Math.SQRT1_2);
  });
});

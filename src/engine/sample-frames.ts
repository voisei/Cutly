export interface Samples {
  /** 통째로 저장되는 프레임으로 재어 볼 것. 늘 0을 포함한다. */
  full: number[];
  /** 앞 프레임과의 차이로 재어 볼 것 */
  delta: number[];
  /** 보이는 클립이 바뀌는 프레임 전부 */
  cuts: number[];
}

const MAX_CUTS = 6;

/**
 * 용량을 어림할 때 실제로 인코딩해 볼 프레임을 고른다.
 * scenes는 프레임마다 보이는 클립 목록이다. 장면이 바뀌는 순간은 훨씬 크므로 따로 재고,
 * 나머지는 고르게 퍼진 구간에서 이어진 프레임을 뽑는다. (GIF는 같은 그림이 두세 프레임씩 이어지기 때문)
 */
export const sampleFrames = (scenes: string[], windows: number, length: number, measureCuts: boolean): Samples => {
  const n = scenes.length;
  const cuts: number[] = [];
  for (let i = 1; i < n; i++) if (scenes[i] !== scenes[i - 1]) cuts.push(i);
  if (n <= windows * length * 1.25) {
    return { full: [0], delta: Array.from({ length: n - 1 }, (_, i) => i + 1), cuts };
  }
  const full = new Set([0]);
  const step = Math.max(1, cuts.length / MAX_CUTS);
  const picked = measureCuts ? Math.min(cuts.length, MAX_CUTS) : 0;
  const delta = new Set(Array.from({ length: picked }, (_, k) => cuts[Math.floor(k * step)]));
  for (let k = 0; k < windows; k++) {
    let from = k === 0 ? 0 : Math.round(((k + 0.5) * n) / windows - length / 2);
    // 구간 안에서 장면이 바뀌면 바뀐 다음부터 잰다.
    const inside = cuts.filter((c) => c > from && c < from + length).at(-1);
    if (inside !== undefined) from = inside;
    from = Math.min(from, n - length);
    full.add(from);
    for (let i = from + 1; i < from + length; i++) if (!full.has(i)) delta.add(i);
  }
  const byOrder = (a: number, b: number) => a - b;
  return { full: [...full].sort(byOrder), delta: [...delta].sort(byOrder), cuts };
};

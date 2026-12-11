/**
 * Pure deterministic Mulberry32 PRNG.
 * Every function returns [result, nextRngState] without side effects.
 */
export function normalizeSeed(seed: number): number {
  const s = seed >>> 0;
  return s === 0 ? 0x6d2b79f5 : s;
}

export function nextFloat(rngState: number): [number, number] {
  let t = (rngState + 0x6d2b79f5) | 0;
  const nextState = t >>> 0;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  const floatVal = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  return [floatVal, nextState];
}

export function rollD6(rngState: number): [number, number] {
  const [f, next] = nextFloat(rngState);
  return [Math.floor(f * 6) + 1, next];
}

export function rollD3(rngState: number): [number, number] {
  const [f, next] = nextFloat(rngState);
  return [Math.floor(f * 3) + 1, next];
}

export function rollND6(rngState: number, count: number): [number[], number] {
  const rolls: number[] = [];
  let state = rngState;
  for (let i = 0; i < count; i++) {
    const [val, next] = rollD6(state);
    rolls.push(val);
    state = next;
  }
  return [rolls, state];
}

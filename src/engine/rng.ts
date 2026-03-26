export interface Rng {
  next(): number;
  nextRange(min: number, max: number): number;
  nextInt(min: number, max: number): number;
}

export function xmur3(seed: string): () => number {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i += 1) {
    h = Math.imul(h ^ seed.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  return () => {
    h = Math.imul(h ^ (h >>> 16), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    h ^= h >>> 16;
    return h >>> 0;
  };
}

export function sfc32(a: number, b: number, c: number, d: number): () => number {
  return () => {
    a >>>= 0;
    b >>>= 0;
    c >>>= 0;
    d >>>= 0;
    let t = (a + b) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    d = (d + 1) | 0;
    t = (t + d) | 0;
    c = (c + t) | 0;
    return (t >>> 0) / 4294967296;
  };
}

export function createRng(seed: string, salt = ""): Rng {
  const hash = xmur3(`${seed}:${salt}`);
  const rand = sfc32(hash(), hash(), hash(), hash());
  return {
    next: () => rand(),
    nextRange: (min, max) => rand() * (max - min) + min,
    nextInt: (min, max) => Math.floor(rand() * (max - min + 1)) + min
  };
}

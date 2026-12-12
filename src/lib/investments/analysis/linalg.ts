/**
 * The little dense linear algebra the risk model and the optimizer need, for
 * matrices of a few dozen rows. Pure. Matrices are arrays of rows.
 */

export type Matrix = number[][];

export function zeros(rows: number, cols: number): Matrix {
  return Array.from({ length: rows }, () => new Array<number>(cols).fill(0));
}

export function dot(a: readonly number[], b: readonly number[]): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += (a[i] as number) * (b[i] as number);
  return s;
}

export function matVec(m: readonly (readonly number[])[], v: readonly number[]): number[] {
  return m.map((row) => dot(row, v));
}

/** `x' M x`. */
export function quadratic(m: readonly (readonly number[])[], x: readonly number[]): number {
  return dot(x, matVec(m, x));
}

/** The lower Cholesky factor, or null when the matrix isn't positive definite. */
export function cholesky(m: readonly (readonly number[])[]): Matrix | null {
  const n = m.length;
  const l = zeros(n, n);
  for (let i = 0; i < n; i++) {
    const li = l[i] as number[];
    for (let j = 0; j <= i; j++) {
      const lj = l[j] as number[];
      let sum = (m[i] as readonly number[])[j] as number;
      for (let k = 0; k < j; k++) sum -= (li[k] as number) * (lj[k] as number);
      if (i === j) {
        if (!(sum > 0)) return null;
        li[i] = Math.sqrt(sum);
      } else {
        li[j] = sum / (lj[j] as number);
      }
    }
  }
  return l;
}

/** Solves `L L' x = b`. */
export function choleskySolve(l: readonly (readonly number[])[], b: readonly number[]): number[] {
  const n = l.length;
  const y = new Array<number>(n).fill(0);
  for (let i = 0; i < n; i++) {
    const li = l[i] as readonly number[];
    let s = b[i] as number;
    for (let k = 0; k < i; k++) s -= (li[k] as number) * (y[k] as number);
    y[i] = s / (li[i] as number);
  }
  for (let i = n - 1; i >= 0; i--) {
    let s = y[i] as number;
    for (let k = i + 1; k < n; k++)
      s -= ((l[k] as readonly number[])[i] as number) * (y[k] as number);
    y[i] = s / ((l[i] as readonly number[])[i] as number);
  }
  return y;
}

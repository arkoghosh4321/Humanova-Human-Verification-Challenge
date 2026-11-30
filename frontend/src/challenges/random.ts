/** Cryptographically random helpers — challenge order must not be guessable from Math.random state. */
export function randomFloat(): number {
  const buf = new Uint32Array(1)
  crypto.getRandomValues(buf)
  return buf[0] / 2 ** 32
}

export function pick<T>(items: readonly T[]): T {
  return items[Math.floor(randomFloat() * items.length)]
}

export function shuffle<T>(items: readonly T[]): T[] {
  const a = [...items]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(randomFloat() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

export function randomId(prefix: string): string {
  const buf = new Uint8Array(6)
  crypto.getRandomValues(buf)
  return prefix + Array.from(buf, (b) => b.toString(16).padStart(2, '0')).join('')
}

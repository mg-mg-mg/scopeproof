/** Exponential backoff with a small deterministic jitter derived from the attempt. */
export function backoffDelay(baseMs: number, attempt: number): Promise<void> {
  const exponential = baseMs * 2 ** attempt
  const jitter = (attempt % 3) * 7
  return new Promise((resolve) => setTimeout(resolve, exponential + jitter))
}

export function totalBackoffMs(baseMs: number, retries: number): number {
  let total = 0
  for (let attempt = 0; attempt < retries; attempt++) total += baseMs * 2 ** attempt
  return total
}

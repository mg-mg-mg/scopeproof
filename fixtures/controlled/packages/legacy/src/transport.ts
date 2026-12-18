export interface TransportOptions {
  endpoint: string
  retries: number
}

export interface TransportPayload {
  kind: 'charge' | 'refund'
  amount?: number
  chargeId?: string
}

export function createTransport(options: TransportOptions) {
  return {
    async send(payload: TransportPayload): Promise<{ ok: boolean; attempts: number }> {
      for (let attempt = 0; attempt <= options.retries; attempt++) {
        const response = await fetch(options.endpoint, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(payload),
        })
        if (response.ok) return { ok: true, attempts: attempt + 1 }
      }
      return { ok: false, attempts: options.retries + 1 }
    },
  }
}

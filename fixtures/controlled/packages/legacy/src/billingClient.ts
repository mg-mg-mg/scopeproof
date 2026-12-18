import { DEFAULT_RETRIES } from '../../config/src/aliases'
import { createTransport } from './transport'

export interface BillingClientOptions {
  endpoint: string
  retries?: number
}

/**
 * The billing client predates the config resolver, so it reads the compatibility
 * alias directly and passes the value into the transport.
 */
export function createBillingClient(options: BillingClientOptions) {
  const transport = createTransport({
    endpoint: options.endpoint,
    retries: DEFAULT_RETRIES,
  })
  return {
    charge: (amount: number) => transport.send({ kind: 'charge', amount }),
    refund: (chargeId: string) => transport.send({ kind: 'refund', chargeId }),
  }
}

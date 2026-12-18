import { withRetry } from '../../core/src/retry/withRetry'
import { send } from '../../core/src/http/request'

export interface PaymentPayload {
  orderId: string
  amount: number
  currency: 'KRW' | 'USD'
}

async function postPayment(payload: PaymentPayload): Promise<void> {
  await send({ url: 'https://payments.internal/authorize', method: 'POST', body: payload })
}

/** Payments inherit the shared retry policy as well. */
export async function authorizePayment(payload: PaymentPayload): Promise<void> {
  await withRetry(() => postPayment(payload))
}

export async function refundPayment(paymentId: string): Promise<void> {
  await withRetry(() => send({ url: `https://payments.internal/${paymentId}/refund`, method: 'POST' }))
}

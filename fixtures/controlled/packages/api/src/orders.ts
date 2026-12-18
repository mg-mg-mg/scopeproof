import { withRetry } from '../../core/src/retry/withRetry'
import { send } from '../../core/src/http/request'

export interface OrderPayload {
  sku: string
  quantity: number
}

async function postOrder(payload: OrderPayload): Promise<void> {
  await send({ url: 'https://orders.internal/create', method: 'POST', body: payload })
}

/** Orders inherit the shared retry policy; no override is passed here. */
export async function createOrder(payload: OrderPayload): Promise<void> {
  await withRetry(() => postOrder(payload))
}

export async function cancelOrder(orderId: string): Promise<void> {
  await withRetry(() => send({ url: `https://orders.internal/${orderId}`, method: 'DELETE' }))
}

import { cancelOrder, createOrder } from './orders'
import { authorizePayment, refundPayment } from './payments'

export const routes = {
  'POST /orders': createOrder,
  'DELETE /orders/:id': cancelOrder,
  'POST /payments': authorizePayment,
  'POST /payments/:id/refund': refundPayment,
} as const

import { resolvePolicy } from '../../../config/src/index'
import { withRetry } from '../retry/withRetry'

export interface HttpRequest {
  url: string
  method: 'GET' | 'POST' | 'PUT' | 'DELETE'
  body?: unknown
  headers?: Record<string, string>
}

/** Send a request through the shared retry path with the resolved default policy. */
export async function send(request: HttpRequest): Promise<Response> {
  const policy = resolvePolicy()
  return withRetry(async () => {
    const response = await fetch(request.url, {
      method: request.method,
      headers: { 'content-type': 'application/json', ...request.headers },
      body: request.body === undefined ? undefined : JSON.stringify(request.body),
      signal: AbortSignal.timeout(policy.timeoutMs),
    })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    return response
  }, policy)
}

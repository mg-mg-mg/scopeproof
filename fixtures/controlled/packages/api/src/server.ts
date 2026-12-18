import { routes } from './routes'

export function createServer() {
  return {
    async handle(method: string, path: string, body: unknown): Promise<{ status: number }> {
      const handler = (routes as Record<string, (payload: never) => Promise<void>>)[`${method} ${path}`]
      if (!handler) return { status: 404 }
      await handler(body as never)
      return { status: 202 }
    },
  }
}

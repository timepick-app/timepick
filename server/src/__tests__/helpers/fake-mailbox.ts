import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

/** Réponse imposée : refus de la boîte (`code`), corps brut d'un proxy (`raw`), ou coupure (`drop`). */
type Scripted = { status: number; code?: string; retryAfter?: number; raw?: string } | 'drop'

interface Received {
  method: string
  path: string
  token?: string
  body?: unknown
}

/** Boîte aux lettres simulée, en HTTP : mêmes échanges `/v1` que la vraie. */
export class FakeMailbox {
  readonly received: Received[] = []
  /** Retours connus : clé `laissez-passer/identifiant`, valeur numéro du ticket. */
  readonly tickets = new Map<string, number>()
  readonly erased = new Set<string>()
  readonly tokens = new Set<string>()
  readonly blocked = new Set<string>()
  /** Erreurs techniques reçues (`POST /v1/errors`). */
  readonly errors: Array<{ token: string; body: unknown }> = []
  registrationsOpen = true
  /** Réponses imposées, consommées dans l'ordre par la première requête de cette méthode. */
  private readonly scripts: Array<{ method: string; response: Scripted }> = []
  private readonly hooks: Array<{ method: string; run: () => Promise<void> }> = []
  private sequence = 0
  private server!: Server

  async start(): Promise<void> {
    this.server = createServer((req, res) => void this.handle(req, res))
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve))
    process.env.MAILBOX_URL = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`
  }

  async stop(): Promise<void> {
    delete process.env.MAILBOX_URL
    this.server.closeAllConnections()
    await new Promise((resolve) => this.server.close(resolve))
  }

  script(method: string, ...responses: Scripted[]): void {
    this.scripts.push(...responses.map((response) => ({ method, response })))
  }

  /** Exécuté pendant la prochaine requête de cette méthode, avant sa réponse. */
  during(method: string, run: () => Promise<void>): void {
    this.hooks.push({ method, run })
  }

  calls(method: string): Received[] {
    return this.received.filter((call) => call.method === method)
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk as Buffer)
    const text = Buffer.concat(chunks).toString('utf8')
    const method = req.method!
    const token = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1]
    this.received.push({ method, path: req.url!, token, body: text ? JSON.parse(text) : undefined })

    const hook = this.hooks.findIndex((h) => h.method === method)
    if (hook >= 0) await this.hooks.splice(hook, 1)[0].run()

    const refuse = (status: number, code: string, retryAfter?: number) => {
      if (retryAfter !== undefined) res.setHeader('Retry-After', String(retryAfter))
      res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: { code, message: code } }))
    }
    const accept = (status: number, data: unknown) =>
      res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify({ data }))

    const id = req.url!.split('/').pop()!
    const key = `${token}/${id}`
    const scripted = this.scripts.findIndex((s) => s.method === method)
    if (scripted >= 0) {
      const { response } = this.scripts.splice(scripted, 1)[0]
      if (response === 'drop') {
        // Traité, mais la réponse se perd.
        if (method === 'PUT') this.tickets.set(key, ++this.sequence)
        res.destroy()
      } else if (response.code) refuse(response.status, response.code, response.retryAfter)
      else res.writeHead(response.status).end(response.raw ?? '')
      return
    }

    if (req.url === '/v1/errors') {
      if (!token || !this.tokens.has(token)) return refuse(401, 'UNKNOWN_TOKEN')
      if (this.blocked.has(token)) return refuse(403, 'INSTALLATION_BLOCKED')
      this.errors.push({ token, body: JSON.parse(text) })
      return void accept(202, { accepted: true })
    }
    if (method === 'POST') {
      if (!this.registrationsOpen) return refuse(403, 'REGISTRATION_CLOSED')
      const label = `inst-${++this.sequence}`
      this.tokens.add(`token-${label}`)
      return void accept(201, { label, token: `token-${label}` })
    }
    if (!token || !this.tokens.has(token)) return refuse(401, 'UNKNOWN_TOKEN')
    if (method === 'DELETE') {
      this.tickets.delete(key)
      this.erased.add(key)
      return void res.writeHead(204).end()
    }
    if (this.blocked.has(token)) return refuse(403, 'INSTALLATION_BLOCKED')
    if (!text) return refuse(400, 'INVALID_PAYLOAD')
    if (this.erased.has(key)) return refuse(410, 'ERASED')
    if (!this.tickets.has(key)) this.tickets.set(key, ++this.sequence)
    accept(200, { issueNumber: this.tickets.get(key) })
  }
}

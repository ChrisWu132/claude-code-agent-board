// The web server. It listens on this computer only.
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { BoardError, fail, parseJson } from './tasks.mjs'

const PAGE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'board.html')
export const PORT = Number(process.env.AGENT_BOARD_PORT || 4590)

export function serve({ port, id, state, act, page = PAGE }) {
  const server = http.createServer(async (req, res) => {
    const reply = (code, body, type = 'application/json') => {
      res.writeHead(code, { 'content-type': `${type}; charset=utf-8`, 'cache-control': 'no-store', 'x-frame-options': 'DENY', 'x-content-type-options': 'nosniff' })
      res.end(type === 'application/json' ? JSON.stringify(body) : body)
    }
    try {
      // What you type here is handed to your AI, so no other website may reach this server.
      const hosts = [`127.0.0.1:${server.address().port}`, `localhost:${server.address().port}`]
      if (!hosts.includes(req.headers.host)) return reply(403, { error: 'Wrong host' })
      if (req.method === 'GET' && req.url === '/') return reply(200, fs.readFileSync(page), 'text/html')
      if (req.method === 'GET' && req.url === '/api/state') return reply(200, { ...(await state()), board: id })
      if (req.method === 'POST' && req.url === '/api/act') {
        const origin = req.headers.origin
        if (origin && !hosts.some((host) => origin === `http://${host}`)) return reply(403, { error: 'Wrong origin' })
        if (!String(req.headers['content-type']).startsWith('application/json')) return reply(415, { error: 'Send JSON' })
        req.setEncoding('utf8')
        let raw = ''
        for await (const chunk of req) { raw += chunk; if (raw.length > 20_000) return reply(413, { error: 'Too long' }) }
        const body = parseJson(raw)
        if (!['add', 'answer', 'accept', 'reopen', 'release', 'share'].includes(body?.do)) return reply(400, { error: 'Unknown action' })
        await act(body)
        return reply(200, { ok: true })
      }
      reply(404, { error: 'Not found' })
    } catch (error) {
      reply(error instanceof BoardError ? 409 : 500, { error: error.message })
    }
  })
  return new Promise((done, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', () => done(server))
  })
}

// Which folder is the board on this port showing? null when something else holds the port.
async function boardAt(url) {
  try {
    return (await (await fetch(`${url}/api/state`, { signal: AbortSignal.timeout(1000) })).json()).board
  } catch { return null }
}

function browse(url) {
  const [cmd, args] = process.platform === 'darwin' ? ['open', [url]] : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : ['xdg-open', [url]]
  execFile(cmd, args, (error) => { if (error) console.log(`Open ${url} in your browser.`) })
}

// Reuses a running board for the same folder; otherwise takes the next free port.
export async function start(options, { open, from = PORT }) {
  for (let port = from; port < from + 20; port++) {
    const url = `http://127.0.0.1:${port}`
    try {
      await serve({ ...options, port })
      console.log(`Board: ${url}  (Ctrl+C to stop)`)
    } catch (error) {
      if (error.code !== 'EADDRINUSE') throw error
      if ((await boardAt(url)) !== options.id) continue
      console.log(`Already running: ${url}`)
    }
    if (open) browse(url)
    return
  }
  fail('No free port found.')
}

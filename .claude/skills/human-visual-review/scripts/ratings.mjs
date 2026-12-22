// One review per private scratch directory. Only the generated capability URL
// can read or replace the snapshot. No directory or static file serving.
import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { once } from 'node:events'

export async function serve(folder, port) {
  mkdirSync(folder, { recursive: true })
  const path = join(folder, 'ratings.json')
  const token = join(folder, 'token')
  if (!existsSync(token)) writeFileSync(token, randomBytes(32).toString('hex'), { flag: 'wx', mode: 0o600 })
  const route = '/' + readFileSync(token, 'utf8')
  if (!/^\/[a-f0-9]{64}$/.test(route)) throw Error('Invalid review token in ' + folder)
  function read() {
    if (!existsSync(path)) return { revision: 0, data: null }
    const value = JSON.parse(readFileSync(path, 'utf8'))
    if (!Number.isSafeInteger(value.revision) || !value.data) throw Error('Invalid snapshot in ' + path)
    return value
  }
  read()
  const http = createServer(async (req, res) => {
    function reply(status, body) {
      res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
      res.end(JSON.stringify(body))
    }
    if (req.url !== route || req.headers.host !== http.address().address + ':' + http.address().port) return reply(404)
    res.setHeader('Access-Control-Allow-Origin', '*')
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type')
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST')
    if (req.method === 'OPTIONS') return reply(204)
    try {
      if (req.method === 'GET') return reply(200, read())
      if (req.method !== 'POST' || req.headers['content-type'] !== 'application/json') return reply(400)
      let bytes = 0
      const chunks = []
      for await (const chunk of req) {
        bytes += chunk.length
        if (bytes > 8 * 1024 * 1024) return reply(413)
        chunks.push(chunk)
      }
      let input
      try { input = JSON.parse(Buffer.concat(chunks)) } catch { return reply(400) }
      if (!input?.data || typeof input.data !== 'object') return reply(400)
      if (input.base !== read().revision) return reply(409)
      const revision = input.base + 1
      writeFileSync(path + '.tmp', JSON.stringify({ revision, data: input.data }), { mode: 0o600, flush: true })
      renameSync(path + '.tmp', path)
      reply(200, { revision })
    } catch (error) {
      console.error('Review save failed', error)
      reply(500)
    }
  })
  http.listen(port, '127.0.0.1')
  await once(http, 'listening')
  return {
    url: 'http://127.0.0.1:' + http.address().port + route,
    close: () => new Promise(resolve => http.close(resolve))
  }
}

if (import.meta.main) {
  const [, , folder, port] = process.argv
  if (!folder || !Number(port)) throw Error('Usage: node ratings.mjs PRIVATE_DIRECTORY PORT')
  const server = await serve(folder, Number(port))
  writeFileSync(join(folder, 'endpoint.js'), 'window.ratingEndpoint=' + JSON.stringify(server.url), { mode: 0o600 })
  console.log('Local ratings ready on port', port)
}

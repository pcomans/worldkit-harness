import { runInNewContext } from 'node:vm'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { serve } from './ratings.mjs'

test('local review survives restart and rejects stale edits and unknown clients', async t => {
  const folder = mkdtempSync(join(tmpdir(), 'review-'))
  let server = await serve(folder, 0)
  t.after(() => server.close())
  const put = (base, data) => fetch(server.url, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ base, data })
  })
  assert.equal((await fetch(server.url + 'x')).status, 404)
  const data = { votes: ['tie'], note: 'uneven' }
  assert.equal((await put(0, data)).status, 200)
  assert.equal((await put(0, {})).status, 409)
  await server.close()
  server = await serve(folder, 0)
  assert.deepEqual(await (await fetch(server.url)).json(), { revision: 1, data })
  assert.equal((await put(1, { votes: [] })).status, 200)
  assert.deepEqual(JSON.parse(readFileSync(join(folder, 'ratings.json'))), { revision: 2, data: { votes: [] } })
})

test('reloading a conflicting tab cannot overwrite newer disk votes', async t => {
  const server = await serve(mkdtempSync(join(tmpdir(), 'review-')), 0)
  t.after(() => server.close())
  const storage = new Map()
  const localStorage = {
    getItem: k => storage.get(k) ?? null,
    setItem: (k, value) => storage.set(k, String(value))
  }
  const script = readFileSync(new URL('./save.js', import.meta.url), 'utf8')
  function tab() {
    const window = {}
    runInNewContext(script, { window, fetch, AbortSignal, localStorage, console })
    let current = JSON.parse(localStorage.getItem('review'))
    let message
    const store = data => {
      current = data
      localStorage.setItem('review', JSON.stringify(data))
    }
    const sync = window.ratingStore({
      endpoint: server.url, key: 'review', snapshot: () => current,
      restore: store, status: value => { message = value }
    })
    return async votes => {
      if (votes) store({ votes })
      await sync()
      return message
    }
  }
  await tab()([1])
  const a = tab(), b = tab()
  await a()
  await b()
  await a([1, 2])
  assert.match(await b([1, 3]), /Conflicting/)
  const status = await tab()()
  assert.deepEqual((await (await fetch(server.url)).json()).data.votes, [1, 2])
  assert.match(status, /Conflicting/)
  assert.deepEqual(JSON.parse(storage.get('review')).votes, [1, 3])
})

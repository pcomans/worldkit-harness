// Classic script for local review pages. Keep browser persistence and export
// available even when the disk service is offline.
window.ratingStore = function ({ endpoint, snapshot, restore, status }) {
  let active = false
  let pending = false
  let conflict = false
  // Only this tab can confirm which disk revision its edits started from.
  let known = 0
  async function sync() {
    if (conflict) return status('Conflicting saves · export before reconciling')
    pending = true
    if (active) return
    active = true
    try {
      if (!endpoint) throw Error('Missing rating endpoint')
      status('Saving…')
      const r = await fetch(endpoint, { signal: AbortSignal.timeout(5000) })
      if (!r.ok) throw Error('Read failed ' + r.status)
      let { revision, data } = await r.json()
      let current = snapshot()
      if (data && !current) {
        restore(data)
        current = snapshot()
      }
      if (JSON.stringify(current) === JSON.stringify(data)) {
        known = revision
        pending = false
      } else if (revision !== known || !current) {
        conflict = true
      }
      while (pending && !conflict) {
        pending = false
        const response = await fetch(endpoint, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ base: revision, data: snapshot() }),
          signal: AbortSignal.timeout(5000)
        })
        if (response.status === 409) { conflict = true; break }
        if (!response.ok) throw Error('Save failed ' + response.status)
        revision = (await response.json()).revision
        known = revision
      }
      status(conflict ? 'Conflicting saves · export before reconciling' : revision ? 'Saved on disk' : 'Disk ready')
    } catch (error) {
      console.error(error)
      status('Disk unavailable · export JSON')
    } finally {
      active = false
    }
  }
  return sync
}

/** Rebuild the self-contained example from a local bare or regular checkout of Chart.js. */
import { brotliCompressSync, constants } from 'node:zlib'
import { writeFile } from 'node:fs/promises'
import { readBlobs, readHistory, applyChange } from '../server/git.ts'
import type { Classification } from '../server/git.ts'
import type { Archive } from '../server/demo.ts'

const path = process.argv[2]
if (!path) throw new Error('Usage: npm run demo:pack -- /path/to/Chart.js')
const data: Archive = { branches: {}, groups: [] }
const byPath = new Map<string, string[]>()
const seen = new Set<string>()
const generated: Classification = new Map()
// Pin the source objects so a later upstream push cannot change the tour or the tests.
const heads = {
  master: '66e2ac84bcaa228c17adf8f797021012e63faec6',
  '3.9': '5ea4b3adffcea61c7ec256ac3976927c5619c17a',
  '2.9': '171a7e3a7a23b1d4a9d37ed2b2495698969b79d5',
}
for (const [branch, head] of Object.entries(heads)) {
  const history = await readHistory(path, head, '', generated)
  const tree = new Map<string, string>()
  let prev = new Map<string, string>()
  for (const change of history) {
    // The counts for the whole clone do not describe this source-only archive.
    delete change.excludedGenerated
    delete change.omissions
    change.updates = change.updates.filter(([name]) => name === 'Chart.js' || name.startsWith('src/'))
    applyChange(tree, change)
    const next = new Map(tree)
    if (next.size > 1) next.delete('Chart.js')
    const meta = change.meta
    meta.added = meta.edited = meta.removed = 0
    change.updates = []
    for (const [name, id] of next) {
      if (prev.get(name) === id) continue
      if (!seen.has(id)) {
        seen.add(id)
        if (!byPath.has(name)) byPath.set(name, [])
        byPath.get(name)!.push(id)
      }
      if (prev.has(name)) meta.edited++
      else meta.added++
      change.updates.push([name, id])
    }
    for (const name of prev.keys()) {
      if (!next.has(name)) {
        change.updates.push([name, ''])
        meta.removed++
      }
    }
    prev = next
  }
  data.branches[branch] = history
  console.log(branch, head, history.length, 'commits,', tree.size, 'files')
}
const compress = (x: unknown) =>
  brotliCompressSync(JSON.stringify(x), { params: { [constants.BROTLI_PARAM_QUALITY]: 6 } })
// Group adjacent versions of each file. Reading one revision only needs small, bounded chunks.
const entries = Array.from(byPath.values()).flat()
for (let i = 0; i < entries.length; i += 360) {
  const ids = entries.slice(i, i + 360)
  const files = await readBlobs(path, ids)
  let batch: string[] = [],
    size = 0
  for (const id of ids) {
    const content = files.get(id)
    if (content === undefined) throw new Error('Missing source blob ' + id)
    batch.push(id)
    size += content.length
    if (size > 384 * 1024 || id === ids.at(-1)) {
      data.groups.push({ ids: batch, encoded: compress(batch.map((k) => files.get(k))).toString('base64') })
      batch = []
      size = 0
    }
  }
}
const packed = compress(data)
await writeFile(new URL('../demo/chartjs.city', import.meta.url), packed)
console.log(entries.length, 'unique blobs,', packed.byteLength, 'bytes')

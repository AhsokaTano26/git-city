import { readFile } from 'node:fs/promises'
import { brotliDecompressSync } from 'node:zlib'
import type { Change, Project } from './git.ts'

// Release bundled as the default view of the offline archive.
export const demoStart = '7ccd4a2d1463b0c5082de2538857554d9428d8d3'

export interface Archive {
  branches: Record<string, Change[]>
  groups: { ids: string[]; encoded: string }[]
}

let active: Promise<Project> | undefined
export function demoProject() {
  return (active ??= readDemo())
}

async function readDemo(): Promise<Project> {
  const pack = await readFile(new URL('../demo/chartjs.city', import.meta.url))
  const { branches, groups } = JSON.parse(brotliDecompressSync(pack).toString()) as Archive
  const groupFor = new Map<string, number>()
  groups.forEach(({ ids }, i) => ids.forEach((id) => groupFor.set(id, i)))
  const heads = Object.entries(branches).map(
    ([branch, entries]) => [branch, entries.at(-1)!.meta.id] as const,
  )
  const logs = new Map(heads.map(([name, head]) => [head, branches[name]]))

  return {
    name: 'chartjs / Chart.js',
    scope: 'src/ · 早期为 Chart.js',
    demo: true,
    current: 'master',
    branches: new Map(heads),
    tags: new Map([[demoStart, 'v4.4.0']]),
    shallow: false,
    history: async (head) => logs.get(head)!,
    async blobs(ids) {
      const wanted = new Set(ids)
      const result = new Map<string, string>()
      for (const i of new Set(ids.map((id) => groupFor.get(id)))) {
        if (i === undefined) continue
        const group = groups[i]
        const contents = JSON.parse(
          brotliDecompressSync(Buffer.from(group.encoded, 'base64')).toString(),
        ) as string[]
        group.ids.forEach((id, j) => {
          if (wanted.has(id)) result.set(id, contents[j])
        })
      }
      return result
    },
  }
}

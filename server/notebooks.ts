import { language, extensions } from './languages.ts'

const kernels = new Map(Object.keys(extensions).map((name) => [name.toLowerCase(), name]))
for (const [id, language] of [
  ['ipykernel', 'Python'],
  ['micropython', 'Python'],
  ['ir', 'R'],
  ['bash', 'Shell'],
  ['dotnet-csharp', 'C#'],
  ['dotnet-fsharp', 'F#'],
  ['csharp', 'C#'],
  ['fsharp', 'F#'],
  ['js', 'JavaScript'],
  ['ts', 'TypeScript'],
])
  kernels.set(id, language)

function kernelName(metadata: unknown) {
  if (!metadata || typeof metadata !== 'object') return
  const { language_info, kernelspec } = metadata as {
    language_info?: { name?: unknown }
    kernelspec?: { language?: unknown; name?: unknown }
  }
  for (const key of [language_info?.name, kernelspec?.language, kernelspec?.name]) {
    if (typeof key !== 'string') continue
    const name = key
      .toLowerCase()
      .trim()
      .replace(/[-_]?\d+(?:\.\d+)*$/, '')
    if (kernels.has(name)) return kernels.get(name)
  }
}

// A notebook's saved output may dwarf the program. Reader, diff and analysis use
// exactly the same virtual source. Never run a kernel or embed saved HTML.
export function document(path: string, raw: string) {
  const lang = language(path, raw) ?? 'Text'
  if (lang !== 'Jupyter Notebook') return { lang, text: raw }
  try {
    const notebook = JSON.parse(raw)
    if (Array.isArray(notebook?.cells)) {
      const cells = notebook.cells.filter(
        (cell: unknown) =>
          cell && typeof cell === 'object' && 'cell_type' in cell && cell.cell_type === 'code',
      )
      const text = cells
        .map(({ source }: { source: unknown }) => {
          if (typeof source === 'string') return source
          return Array.isArray(source) ? source.filter((line) => typeof line === 'string').join('') : ''
        })
        .join('\n\n')
      return { lang: kernelName(notebook.metadata) ?? lang, text }
    }
  } catch {
    // Broken JSON in an intermediate commit remains readable as plain text.
  }
  return { lang, text: raw }
}

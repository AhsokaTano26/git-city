import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Reading } from '../session.ts'
import {
  ArrowDown,
  ArrowDownLeft,
  ArrowLeft,
  ArrowUp,
  ArrowUpRight,
  Check,
  Copy,
  FileCode2,
  FileDiff,
  GitBranch,
  LockKeyhole,
  Menu,
  Search,
  X,
} from 'lucide-react'
import hljs from 'highlight.js/lib/common'
import thrift from 'highlight.js/lib/languages/thrift'
import protobuf from 'highlight.js/lib/languages/protobuf'
import type { DocumentContent, SourceFile } from '../../shared/model.ts'
import { base, folder } from '../../shared/model.ts'
import { date, post } from '../client.ts'
import type { View } from '../client.ts'
import { IconButton, PlaceSymbol } from './Primitives.tsx'
import { directory } from '../city/roles.ts'
import { FileHistory } from './FileHistory.tsx'
import { CodeDiff } from './CodeDiff.tsx'
import { previousPair } from './Review.tsx'
import { WindowView } from './Window.tsx'
import { elevation } from '../city/buildings.ts'
import { floorAt } from '../city/floors.ts'
import { groundHeight } from '../city/layout.ts'
import type { Engine } from '../city/engine.ts'
import './reader.css'

hljs.registerLanguage('thrift', thrift)
hljs.registerLanguage('protobuf', protobuf)

const names: Record<string, string> = {
  'C++': 'cpp',
  'C#': 'csharp',
  Vue: 'xml',
  Svelte: 'xml',
  HTML: 'xml',
  Shell: 'bash',
  'Objective-C': 'objectivec',
}
const ROW = 25

function syntax(source: string, language: string) {
  const mode = names[language] ?? language.toLowerCase()
  if (source.length > 250_000 || !hljs.getLanguage(mode)) return null
  // Only the highlighter's own escaped output is used as HTML. Reopen multiline spans across numbered rows.
  let html: string
  try {
    html = hljs.highlight(source, { language: mode, ignoreIllegals: true }).value
  } catch {
    return null
  }
  const stack: string[] = []
  return html.split('\n').map((text) => {
    const prefix = stack.join('')
    for (const match of text.matchAll(/<span class="[^"]+">|<\/span>/g)) {
      if (match[0] === '</span>') stack.pop()
      else stack.push(match[0])
    }
    return prefix + text + '</span>'.repeat(stack.length)
  })
}

const Lines = memo(function Lines({
  file,
  content,
  line,
  query,
  position,
  onRead,
}: {
  file: SourceFile
  content: string
  line: number
  query: string
  position: number
  onRead: (n: number) => void
}) {
  const rows = useMemo(() => content.split('\n'), [content])
  const styled = useMemo(() => syntax(content, file.language), [content, file])
  const pane = useRef<HTMLDivElement>(null)
  const [offset, setOffset] = useState(0)
  const jumped = useRef(-1)
  const number = Math.max(1, file.lines)
  const windowed = number > 3200
  const start = windowed ? Math.max(0, Math.floor(offset / ROW) - 24) : 0
  const end = windowed ? Math.min(number, start + Math.ceil(window.innerHeight / ROW) + 55) : number
  useLayoutEffect(() => {
    const el = pane.current
    if (!el) return
    const y = Math.max(0, (line - 1) * ROW - el.clientHeight * 0.33)
    el.scrollTop = y
    jumped.current = el.scrollTop
    setOffset(el.scrollTop)
    onRead(Math.max(1, line))
  }, [line, content, position, onRead])
  return (
    <div
      ref={pane}
      className="code-area scroll"
      tabIndex={0}
      onScroll={(e) => {
        const el = e.currentTarget
        if (windowed) setOffset(el.scrollTop)
        if (el.scrollTop === jumped.current) return
        jumped.current = -1
        const available = Math.max(1, el.scrollHeight - el.clientHeight)
        onRead(1 + Math.round(((number - 1) * el.scrollTop) / available))
      }}
    >
      <div className="source-lines" style={{ height: number * ROW, paddingTop: start * ROW }}>
        {rows.slice(start, end).map((text, i) => {
          const idx = i + start
          const matched = query && text.toLowerCase().includes(query.toLowerCase())
          return (
            <div
              className={'source-line' + (line === idx + 1 ? ' marked' : matched ? ' found' : '')}
              key={idx}
              data-line={idx + 1}
            >
              {styled ? <code dangerouslySetInnerHTML={{ __html: styled[idx] }} /> : <code>{text}</code>}
            </div>
          )
        })}
      </div>
    </div>
  )
})

type Address = Reading & { symbol?: string }
export default function Reader({
  engine,
  view,
  initial,
  initialLine,
  report,
  close,
  travel,
  pending,
  message,
}: {
  view: View
  engine: Engine | null
  initial: string
  initialLine?: number
  report: (position: Reading) => void
  close: () => void
  travel: (index: number, path: string) => void
  pending: boolean
  message: string
}) {
  const { frame, revision } = view
  const commit = revision.commits[frame.index]
  const [diffIndex, compare] = useState<number>()
  const [history, setHistory] = useState<Address[]>([{ path: initial, line: initialLine }])
  const { path, symbol, line: targetLine } = history[history.length - 1]
  const [content, setContent] = useState<DocumentContent>()
  const file = frame.files.find((f) => f.path === path) ??
    content?.file ?? { path, hash: '', lines: 0, language: '文本' }
  const [fail, setFail] = useState('')
  const [tab, setTab] = useState('大纲')
  const [sidebar, setSidebar] = useState(false)
  const [line, setLine] = useState(0)
  const [floor, setFloor] = useState(1)
  const guide = directory(frame.files, frame.theme)
  const address = guide.byPath.get(file.path) ?? { name: '', landmark: undefined }
  const site = engine?.plan?.sites.get(file.path)
  const floors = site
    ? Math.max(1, Math.min(file.lines, elevation({ ...site, height: groundHeight(file.lines) }).floors))
    : 1
  const reading = useRef(1)
  const onRead = useCallback(
    (n: number) => {
      reading.current = n
      report({ path, line: n })
      setFloor(floorAt(n, file.lines, floors))
    },
    [file.lines, floors, path, report],
  )
  function follow(next: Address) {
    setHistory((prev) => [...prev.slice(0, -1), { path, line: reading.current }, next])
  }
  const [serial, bump] = useState(0)
  const [finding, setFinding] = useState(false)
  const [query, setQuery] = useState('')
  const [copy, setCopy] = useState('')
  const [match, setMatch] = useState(0)
  const dialog = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const node = dialog.current!
    node.showModal()
    return () => node.close()
  }, [])
  const hits = useMemo(
    () =>
      query && content
        ? content.content
            .split('\n')
            .flatMap((s, i) => (s.toLowerCase().includes(query.toLowerCase()) ? [i + 1] : []))
        : [],
    [content, query],
  )

  function jump(n: number) {
    setLine(n)
    bump((v) => v + 1)
    setSidebar(false)
  }
  const connect = frame.links.filter(
    (l) => (l.from === path || l.to === path) && l.kind === (tab === '调用' ? 'call' : 'import'),
  )
  useLayoutEffect(() => {
    dialog.current?.focus()
    setContent(undefined)
    setFail('')
    setLine(0)
    setFloor(1)
    setFinding(false)
    setQuery('')
    setCopy('')
    setSidebar(false)
    const control = new AbortController()
    post<DocumentContent>('source', { session: revision.session, index: frame.index, path }, control.signal)
      .then((data) => {
        if (control.signal.aborted) return
        setContent(data)
        const candidates = symbol ? data.outline.filter((o) => o.name === symbol) : []
        const dest = targetLine ?? (candidates.length === 1 ? candidates[0].line : undefined)
        if (dest) jump(Math.min(dest, Math.max(1, data.file?.lines ?? dest)))
      })
      .catch((e) => {
        if (!control.signal.aborted) setFail(e.message)
      })
    return () => control.abort()
  }, [frame.index, revision.session, path, symbol, targetLine])
  useLayoutEffect(() => setTab('大纲'), [path])
  useEffect(() => {
    if (!copy) return
    const id = setTimeout(() => setCopy(''), 2200)
    return () => clearTimeout(id)
  }, [copy])
  useEffect(() => {
    if (finding) {
      setMatch(0)
      if (hits.length) jump(hits[0])
    }
  }, [finding, hits])
  function step(dir: number) {
    if (hits.length) {
      const index = (match + dir + hits.length) % hits.length
      setMatch(index)
      jump(hits[index])
    }
  }
  const copyFile = async () => {
    if (!content) return
    try {
      await navigator.clipboard.writeText(content.content)
      setCopy('已复制')
    } catch {
      setCopy('复制受限，请手动选取代码')
    }
  }
  const status = pending ? '正在切换提交…' : message || copy
  return (
    <>
      <dialog
        ref={dialog}
        className="interior"
        aria-label="源码阅读器"
        onCancel={(e) => {
          e.preventDefault()
          if (finding) setFinding(false)
          else if (sidebar) setSidebar(false)
          else close()
        }}
        onKeyDown={(e) => {
          e.stopPropagation()
          if ((e.metaKey || e.ctrlKey) && e.key === 'f') {
            e.preventDefault()
            setFinding(true)
          }
        }}
      >
        <section className="reader">
          <header>
            <IconButton label="切换大纲" className="reader-menu" onClick={() => setSidebar(!sidebar)}>
              <Menu size={21} />
            </IconButton>
            {history.length > 1 ? (
              <IconButton
                label="返回上一文件"
                disabled={pending}
                onClick={() => setHistory(history.slice(0, -1))}
              >
                <ArrowLeft size={21} />
              </IconButton>
            ) : address.landmark ? (
              <span className="reader-logo">
                <PlaceSymbol kind={address.landmark} />
              </span>
            ) : (
              <FileCode2 className="reader-logo" size={34} />
            )}
            <h1 title={path}>{base(path)}</h1>
            <span className="crumb">
              {address.landmark && address.name + ' · '}
              {folder(path).replaceAll('/', ' / ')}
            </span>
            <span className="read-revision">
              <GitBranch size={18} />
              {commit.id.slice(0, 7)}
            </span>
            <div className="reader-tools">
              {frame.index > 0 && (
                <IconButton label="与上一提交比较" disabled={pending} onClick={() => compare(frame.index)}>
                  <FileDiff size={19} />
                </IconButton>
              )}
              <IconButton label="在文件中查找" onClick={() => setFinding(!finding)}>
                <Search size={20} />
              </IconButton>
              <IconButton label="复制源码" onClick={copyFile} disabled={!content}>
                {copy === '已复制' ? <Check size={20} /> : <Copy size={19} />}
              </IconButton>
              <i />
              <IconButton label="离开建筑" onClick={close}>
                <X size={23} />
              </IconButton>
            </div>
            {status && (
              <div className="copy-note" role="status">
                {status}
              </div>
            )}
          </header>
          <div className="reader-body">
            <aside className={sidebar ? 'expanded' : ''}>
              {frame.overflow ? (
                <div className="plain-address">文件模式 · 当前版本未生成三维地图</div>
              ) : (
                <WindowView
                  key={file.path}
                  engine={engine}
                  file={file}
                  floor={Math.min(floor, floors)}
                  floors={floors}
                  jump={jump}
                />
              )}
              <nav className="tabs">
                {['大纲', '调用', '依赖', '历史'].map((item) => (
                  <button
                    key={item}
                    disabled={pending}
                    aria-pressed={tab === item}
                    className={tab === item ? 'active' : ''}
                    onClick={() => setTab(item)}
                  >
                    {item}
                  </button>
                ))}
              </nav>
              <div className="scroll options">
                {tab === '历史' ? (
                  <FileHistory
                    key={path}
                    path={path}
                    view={view}
                    pending={pending}
                    compare={compare}
                    visit={(index) => {
                      if (index < 0) return
                      setHistory([{ path }])
                      setSidebar(false)
                      travel(index, path)
                    }}
                  />
                ) : tab === '大纲' ? (
                  <>
                    {content?.outline.map((o, i) => (
                      <button
                        key={i}
                        className={line === o.line ? 'current' : ''}
                        onClick={() => jump(o.line)}
                      >
                        <i className="kind">{o.kind === 'function' ? 'ƒ' : o.kind === 'class' ? 'C' : 'T'}</i>
                        <span title={o.name}>
                          {o.receiver ? o.receiver + '.' : ''}
                          {o.name}
                        </span>
                        <small>{o.line}</small>
                      </button>
                    ))}
                    {content && !content.outline.length && <p>此文件未识别到可跳转的符号。</p>}
                  </>
                ) : (
                  <>
                    {connect.map((link) => {
                      const out = link.from === path
                      const target = out ? link.to : link.from
                      const other = guide.byPath.get(target)
                      const decls = tab === '调用' ? link.declarations : undefined
                      const destination = (d: NonNullable<typeof decls>[number]) =>
                        out ? d.line : d.callLine
                      return (
                        <Fragment key={target + (out ? '1' : '0')}>
                          <button
                            title={link.module ? link.module + ' · ' + target : target}
                            onClick={() =>
                              follow({
                                path: target,
                                line: decls?.[0] ? destination(decls[0]) : undefined,
                                symbol: out && tab === '调用' ? link.names[0] : undefined,
                              })
                            }
                          >
                            {out ? (
                              <ArrowUpRight size={17} className="outgoing" />
                            ) : (
                              <ArrowDownLeft size={17} className="incoming" />
                            )}
                            <span>
                              <b>
                                {other?.landmark ? other.name + ' · ' : ''}
                                {base(target)}
                              </b>
                              <small>
                                {link.inferred ? '推测 · ' : ''}
                                {link.module ? '包 · ' + link.module : folder(target)}
                                {!link.module && link.names.length ? ' · ' + link.names.join(', ') : ''}
                              </small>
                            </span>
                          </button>
                          {decls && decls.length > 1 && (
                            <div className="declarations">
                              {decls.map((d) => (
                                <button
                                  key={d.name + d.line}
                                  onClick={() => follow({ path: target, line: destination(d) })}
                                >
                                  <i className="kind">ƒ</i>
                                  <span>
                                    {d.receiver ? d.receiver + '.' : ''}
                                    {d.name}
                                  </span>
                                  {destination(d) && <small>L{destination(d)}</small>}
                                </button>
                              ))}
                            </div>
                          )}
                        </Fragment>
                      )
                    })}
                    {!connect.length && <p>未识别到跨文件{tab}。</p>}
                    {tab === '调用' && !!content?.occurrences.length && (
                      <>
                        <h4>调用位置</h4>
                        {content.occurrences.map((ref, i) => (
                          <div className="call-site" key={i}>
                            <button
                              onClick={() => jump(ref.line)}
                              className={line === ref.line ? 'current' : ''}
                            >
                              <i className="kind">ƒ</i>
                              <span>
                                {ref.receiver ? ref.receiver + '.' : ''}
                                {ref.name}
                              </span>
                              <small>{ref.line}</small>
                            </button>
                            <IconButton
                              label={
                                '跳至 ' + ref.target + (ref.targetLine ? ' 第 ' + ref.targetLine + ' 行' : '')
                              }
                              onClick={() =>
                                follow({ path: ref.target, line: ref.targetLine, symbol: ref.name })
                              }
                            >
                              <ArrowUpRight size={16} />
                            </IconButton>
                          </div>
                        ))}
                      </>
                    )}
                  </>
                )}
              </div>
            </aside>
            <main>
              {finding && (
                <div className="findbar">
                  <input
                    autoFocus
                    aria-label="查找代码"
                    placeholder="查找代码"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') step(e.shiftKey ? -1 : 1)
                    }}
                  />
                  <span>
                    {hits.length ? match + 1 : 0} / {hits.length}
                  </span>
                  <IconButton label="上一处" onClick={() => step(-1)}>
                    <ArrowUp size={16} />
                  </IconButton>
                  <IconButton label="下一处" onClick={() => step(1)}>
                    <ArrowDown size={16} />
                  </IconButton>
                  <IconButton label="关闭查找" onClick={() => setFinding(false)}>
                    <X size={16} />
                  </IconButton>
                </div>
              )}
              {content ? (
                <Lines
                  key={path}
                  file={file}
                  content={content.content}
                  line={line}
                  query={finding ? query : ''}
                  onRead={onRead}
                  position={serial}
                />
              ) : (
                <p>{fail || '正在读取提交中的源码…'}</p>
              )}
            </main>
          </div>
          <footer>
            <span>
              <b>{base(path).split('.').at(-1)?.toUpperCase()}</b>
              {file.language}
            </span>
            <span>{file.lines.toLocaleString()} 行</span>
            <span>{revision.branch}</span>
            <span>{date(commit.time, true)} UTC</span>
            <span>
              <LockKeyhole size={15} />
              只读
            </span>
          </footer>
        </section>
      </dialog>
      {diffIndex !== undefined && (
        <CodeDiff
          session={revision.session}
          request={previousPair(view, diffIndex)}
          change={{ path }}
          read={(version, target) => {
            const index = revision.commits.findIndex((c) => c.id === version.id)
            if (index < 0) return
            compare(undefined)
            setTab('大纲')
            if (index === frame.index) jump(target.line ?? 1)
            else {
              setHistory([target])
              setSidebar(false)
              travel(index, target.path)
            }
          }}
          close={() => compare(undefined)}
        />
      )}
    </>
  )
}

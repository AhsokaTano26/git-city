import { revisionLabel } from '../../shared/model.ts'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowRight,
  Check,
  ChevronRight,
  FileCode2,
  FolderGit2,
  FolderOpen,
  GitBranch,
  GitCommitHorizontal,
  Github,
  Search,
} from 'lucide-react'
import type { OpenOptions, Revision, Snapshot, Theme } from '../../shared/model.ts'
import { base, folder } from '../../shared/model.ts'
import { date, post } from '../client.ts'
import type { RepositoryState } from '../client.ts'
import { Dialog, PlaceSymbol } from './Primitives.tsx'
import { directory } from '../city/roles.ts'

export function RepoDialog({
  app,
  close,
  submit,
  localPath,
}: {
  app: RepositoryState
  close: () => void
  submit: (options: OpenOptions) => void
  localPath: string
}) {
  const [path, setPath] = useState(localPath)
  const [theme, setTheme] = useState<Theme>(app.view?.revision.theme ?? 'auto')
  const [scope, setScope] = useState(app.view?.revision.demo ? '' : (app.view?.revision.scope ?? ''))
  const [picking, setPicking] = useState(false)
  const pick = async () => {
    setPicking(true)
    try {
      const result = await post<{ path: string }>('pick', {})
      if (result.path) setPath(result.path)
    } catch (e) {
      app.setError((e as Error).message)
    } finally {
      setPicking(false)
    }
  }
  return (
    <Dialog title="打开仓库" close={close} className="repo-dialog">
      <form
        onSubmit={(e) => {
          e.preventDefault()
          const same = !!localPath && localPath === path && !app.view?.revision.demo
          submit({ path, scope, theme, branch: same ? app.view?.revision.branch : undefined })
        }}
      >
        <label htmlFor="git-path">本地 Git 仓库</label>
        <div className="input-row">
          <input
            id="git-path"
            value={path}
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            onChange={(e) => setPath(e.target.value)}
            placeholder="粘贴绝对路径，或以 ~/ 开头"
          />
          {app.view?.revision.canPickDirectory && (
            <button
              type="button"
              title="选择本地仓库文件夹"
              className="minor"
              onClick={pick}
              disabled={picking}
            >
              <FolderOpen size={17} /> 选择
            </button>
          )}
        </div>
        <label htmlFor="git-scope">
          源码目录 <small>可选</small>
        </label>
        <input
          id="git-scope"
          value={scope}
          onChange={(e) => setScope(e.target.value)}
          autoComplete="off"
          placeholder="例如 src 或 packages/core"
        />
        <div className="theme-row">
          <label htmlFor="theme">城市主题</label>
          <select id="theme" value={theme} onChange={(e) => setTheme(e.target.value as Theme)}>
            <option value="auto">自动识别</option>
            <option value="general">通用城市</option>
            <option value="harbor">江港 · 校园服务</option>
          </select>
        </div>
        <p>
          默认读取本地提交历史。在地图下方可另行开启工作区预览。不会上传源码、切换分支或运行仓库中的程序。
        </p>
        {app.error && (
          <p role="alert" className="error-text">
            {app.error}
          </p>
        )}
        <button
          type="submit"
          title="读取这个仓库的提交历史"
          className="primary"
          disabled={!path.trim() || app.opening || picking}
        >
          <FolderGit2 size={18} />
          {app.opening ? '正在读取…' : '生成城市'}
        </button>
      </form>
      <div className="demo-row">
        <button disabled={app.opening} onClick={() => submit({ demo: true })}>
          <Github size={23} />
          <span>
            <b>chartjs / Chart.js</b>
            <small>离线示例 · 3 个分支 · 2013 – 2026</small>
          </span>
          <ArrowRight size={18} />
        </button>
      </div>
    </Dialog>
  )
}

export function BranchDialog({
  revision,
  close,
  choose,
}: {
  revision: Revision
  close: () => void
  choose: (branch: string) => void
}) {
  const [filter, setFilter] = useState('')
  const list = revision.branches.filter((b) => b.toLowerCase().includes(filter.trim().toLowerCase()))
  return (
    <Dialog title="切换分支" close={close} className="branch-dialog">
      {revision.branches.length > 6 && (
        <input
          aria-label="查找分支"
          placeholder="查找分支"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
      )}
      <div className="options scroll">
        {list.map((name) => (
          <button
            key={name}
            title={name}
            aria-current={name === revision.branch ? true : undefined}
            className={name === revision.branch ? 'current' : ''}
            onClick={() => (name === revision.branch ? close() : choose(name))}
          >
            <GitBranch size={17} />
            <span>{name}</span>
            {name === revision.branch ? <Check size={18} /> : <ChevronRight size={17} />}
          </button>
        ))}
        {!list.length && <p>没有匹配的分支</p>}
      </div>
      <p>从所选分支的最新提交开始看。你本地的分支不会改变。</p>
    </Dialog>
  )
}

export function SearchDialog({
  frame,
  landmarks,
  destination,
  close,
  choose,
}: {
  frame: Snapshot
  landmarks: boolean
  destination?: boolean
  close: () => void
  choose: (path: string) => void
}) {
  const [query, setQuery] = useState('')
  const [current, setCurrent] = useState(0)
  const results = useRef<HTMLDivElement>(null)
  const guide = directory(frame.files, frame.theme)
  const [language, filterLanguage] = useState('')
  const languages = useMemo(() => {
    const counts = new Map<string, number>()
    for (const f of frame.files) counts.set(f.language, (counts.get(f.language) ?? 0) + 1)
    return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  }, [frame.files])
  const list = useMemo(() => {
    const q = query.trim().toLowerCase()
    const order = new Map(guide.places.map(({ path }, i) => [path, i]))
    return frame.files
      .filter(
        (f) =>
          (!landmarks || order.has(f.path)) &&
          (!language || f.language === language) &&
          (f.path.toLowerCase().includes(q) ||
            f.language.toLowerCase() === q ||
            guide.byPath.get(f.path)?.name.includes(q)),
      )
      .sort(
        (a, b) =>
          (landmarks || !q ? (order.get(a.path) ?? Infinity) - (order.get(b.path) ?? Infinity) : 0) ||
          Number(base(b.path).toLowerCase().startsWith(q)) -
            Number(base(a.path).toLowerCase().startsWith(q)) ||
          (q ? a.path.localeCompare(b.path) : b.lines - a.lines),
      )
      .slice(0, 150)
  }, [query, frame, guide, landmarks, language])
  useEffect(() => {
    results.current?.children[current]?.scrollIntoView({ block: 'nearest' })
  }, [current, query, language])
  return (
    <Dialog
      title={destination ? '选择步行目的地' : landmarks ? '城市地标' : '搜索文件'}
      close={close}
      className={'search-dialog' + (landmarks ? ' guide-dialog' : '')}
    >
      <div className="search-row">
        <Search size={18} />
        <input
          aria-label={landmarks ? '地标名或路径' : '文件名或目录路径'}
          placeholder={
            destination
              ? '输入地标、文件名或目录路径'
              : landmarks
                ? '输入地标名或路径'
                : '输入文件名或目录路径'
          }
          value={query}
          onChange={(e) => {
            setQuery(e.target.value)
            setCurrent(0)
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              setCurrent((c) => Math.max(0, Math.min(list.length - 1, c + (e.key === 'ArrowDown' ? 1 : -1))))
              e.preventDefault()
            }
            if (e.key === 'Enter' && list[current]) {
              // Closing restores focus to the opener. Don't activate that button with the same Enter.
              e.preventDefault()
              choose(list[current].path)
            }
          }}
        />
        {!landmarks && languages.length > 1 && (
          <select
            aria-label="按编程语言筛选"
            value={language}
            onChange={(e) => {
              filterLanguage(e.target.value)
              setCurrent(0)
            }}
          >
            <option value="">全部语言</option>
            {languages.map(([name, count]) => (
              <option key={name} value={name}>
                {name} · {count}
              </option>
            ))}
          </select>
        )}
      </div>
      <div className="options scroll" ref={results}>
        {list.map((f, i) => {
          const use = guide.byPath.get(f.path)!
          return (
            <button
              key={f.path}
              aria-current={current === i ? true : undefined}
              className={current === i ? 'current' : ''}
              onClick={() => choose(f.path)}
            >
              {use.landmark ? <PlaceSymbol kind={use.landmark} /> : <FileCode2 size={19} />}
              <span>
                <b>{use.landmark ? use.name : base(f.path)}</b>
                <small>
                  {use.landmark
                    ? f.path
                    : folder(f.path) + (use.purpose === 'office' ? '' : ' · ' + use.name)}
                  {!landmarks && !language && languages.length > 1 && ' · ' + f.language}
                </small>
              </span>
              <small>{f.lines.toLocaleString()} 行</small>
            </button>
          )
        })}
        {!list.length && <p>当前提交中没有匹配的文件。</p>}
      </div>
    </Dialog>
  )
}

export function CommitDialog({ app, close }: { app: RepositoryState; close: () => void }) {
  const { commits } = app.view!.revision
  const [filter, setFilter] = useState('')
  const [showChanges, setShowChanges] = useState(false)
  const [radius, setRadius] = useState(40)
  const current = useRef<HTMLButtonElement>(null)
  const enter = (i: number) => {
    app.seek(i)
    close()
  }
  const matches = useMemo(() => {
    const q = filter.trim().toLowerCase()
    return commits
      .map((c, i) => ({ c, i }))
      .filter(
        ({ c }) =>
          (!showChanges || c.added + c.edited + c.removed > 0 || !!c.configs?.length) &&
          (!q ||
            c.id.startsWith(q) ||
            c.message.toLowerCase().includes(q) ||
            c.author.toLowerCase().includes(q) ||
            date(c.time).includes(q)),
      )
      .reverse()
  }, [filter, commits, showChanges])
  const center = filter
    ? 0
    : Math.max(
        0,
        matches.findIndex((m) => m.i <= app.goal),
      )
  const list = matches.slice(Math.max(0, center - radius), center + radius + 1)
  useEffect(() => {
    current.current?.scrollIntoView({ block: 'center' })
  }, [showChanges])
  return (
    <Dialog title="提交记录" close={close} className="log-dialog">
      <div className="search-row">
        <Search size={18} />
        <input
          aria-label="搜索提交记录"
          placeholder="搜索提交说明、哈希、作者或日期"
          value={filter}
          onChange={(e) => {
            setFilter(e.target.value)
            setRadius(40)
          }}
        />
      </div>
      <nav className="log-tools">
        <button onClick={() => enter(0)}>首次提交</button>
        <button onClick={() => enter(commits.length - (commits.at(-1)?.preview ? 3 : 1))}>最新提交</button>
        <label>
          <input type="checkbox" checked={showChanges} onChange={() => setShowChanges(!showChanges)} />
          仅源码变更
        </label>
      </nav>
      <div className="options scroll">
        {center > radius && (
          <button className="more" onClick={() => setRadius(radius + 60)}>
            查看更多新提交
          </button>
        )}
        {list.map(({ c, i }) => (
          <button
            key={c.id}
            ref={i === app.goal ? current : undefined}
            className={i === app.goal ? 'current' : ''}
            onClick={() => enter(i)}
          >
            <GitCommitHorizontal size={19} />
            <span>
              <b>{c.message || '（无提交说明）'}</b>
              <small>
                {revisionLabel(c.id)} · {date(c.time)} · {c.author}
              </small>
            </span>
            <span className="diff" title="新建 / 修改 / 拆除">
              <em>+{c.added}</em> ~{c.edited} <em>−{c.removed}</em>
              {!!c.configs?.length && <small> 配置 {c.configs.length}</small>}
            </span>
          </button>
        ))}
        {center + radius + 1 < matches.length && (
          <button className="more" onClick={() => setRadius(radius + 60)}>
            查看更多早期提交
          </button>
        )}
        {!list.length && <p>没有匹配的提交。</p>}
      </div>
    </Dialog>
  )
}

export function ChangeDialog({
  view,
  close,
  history,
  compare,
  merge,
  go,
}: {
  view: NonNullable<RepositoryState['view']>
  close: () => void
  history: () => void
  compare: () => void
  merge: () => void
  go: (index: number, path: string) => void
}) {
  const { frame, revision } = view
  const commit = revision.commits[frame.index]
  const removed = commit.removed > 0
  return (
    <Dialog title="本次建设与拆除" close={close} className="log-dialog">
      <div className="change-heading">
        <b>{commit.message}</b>
        <p>
          {date(commit.time, true)} UTC · {commit.author} · {revisionLabel(commit.id)}
        </p>
      </div>
      <div className="change-actions">
        <button className="minor" onClick={compare}>
          对比版本
        </button>
        {!revision.demo && (commit.parents?.length ?? 0) > 1 && (
          <button className="minor" onClick={merge}>
            展开合并
          </button>
        )}
      </div>
      <div className="options scroll">
        {frame.edits.map((e) => (
          <button
            key={e.path}
            onClick={() => go(frame.index - Number(e.kind === 'remove'), e.path)}
            title={e.path}
          >
            <strong className={'edit-' + e.kind}>
              {{ add: '新建', edit: '修改', remove: '拆除' }[e.kind]}
            </strong>
            <span>
              <b>{base(e.path)}</b>
              <small>{folder(e.path)}</small>
            </span>
            {e.kind === 'remove' && <small>回到上一版</small>}
            <ChevronRight size={16} />
          </button>
        ))}
        {commit.configs?.map((path) => (
          <button key={path} onClick={compare} title={path}>
            <strong>配置</strong>
            <span>
              <b>{base(path)}</b>
              <small>{folder(path)}</small>
            </span>
            <small>对比版本</small>
            <ChevronRight size={16} />
          </button>
        ))}
        {!frame.edits.length && !commit.configs?.length && <p>当前范围内的源码建筑没有变化。</p>}
      </div>
      {removed && <p>选择已拆除的建筑，会跳到删除前的提交并定位原文件。</p>}
      <button title="浏览全部提交" className="minor" onClick={history}>
        <GitCommitHorizontal size={16} />
        全部提交记录
      </button>
    </Dialog>
  )
}

export function Help({ close, view }: { close: () => void; view: NonNullable<RepositoryState['view']> }) {
  const { revision, frame } = view
  return (
    <Dialog title="使用帮助" close={close} className="help-dialog">
      <div className="scroll">
        <h3>地图与漫游</h3>
        <dl>
          <dt>拖动 / 右键拖动</dt>
          <dd>旋转 / 平移地图，滚轮缩放。触屏用双指缩放和平移。</dd>
          <dt>单击 / 双击建筑</dt>
          <dd>查看关联 / 进入建筑，阅读当前提交的文件。</dd>
          <dt>街址与历史</dt>
          <dd>同一仓库会话内，不同分支的相同文件路径共享地址。拆除后会短暂留下地基，重建时重新计龄。</dd>
          {!!directory(frame.files, frame.theme).places.length && (
            <>
              <dt>城市地标</dt>
              <dd>
                点带图标的地名直达正门，也可以按地名搜索。主入口是市政厅，钟盘显示当前提交的 UTC
                时间。「同区」列出同一服务的其他建筑，点目录名可单独看一条街。
              </dd>
            </>
          )}
          <dt>街区标签</dt>
          <dd>牌上的数字是该目录的文件数。点一下，按行数查看楼栋。</dd>
          <dt>漫游</dt>
          <dd>
            拖动转向。W A S D 移动，Shift 加速，空格升高，Q
            降低。触屏可用摇杆。点小地图选择步行目的地。横牌是目录，门牌是文件名。走向正门或按 E 进楼，Esc
            退出。
          </dd>
          <dt>⌘ K / Ctrl K</dt>
          <dd>搜索当前版本中的文件，回车定位。</dd>
          <dt>楼内阅读</dt>
          <dd>
            滚动代码，窗外的视角会随楼层变化。用窗下的箭头换层，点窗角旋转。用大纲定位函数，沿调用或依赖打开其他文件。「历史」可以回到这个文件改动时的提交。
          </dd>
        </dl>
        <h3>建设史和调用路线</h3>
        <p>
          「建设史」会从分支历史里挑出最多八个节点。点年份或按左右键切换，点「提交前」和「提交后」对照变化。打开「地图」可回到逐次提交的时间轴。
        </p>
        <p>
          「调用路线」中 A 是调用方，B
          是定义方。点楼顶标记或底栏对照两端的代码。点「选择路线」搜索目录、文件和方法，按上下键选择，回车确认。手机上可以上拉建筑详情查看关联。
        </p>
        <h3>时间与图层</h3>
        <p>
          点击「从头巡览」可以快速看完整段历史。拖动进度条切换提交，柱高表示该区间的源码文件变动次数。← →
          逐次提交，Home / End
          跳到开头或结尾。点提交短码可搜索历史，点提交说明可查看变更并回到文件拆除前。速度菜单可快速巡览。
        </p>
        <p>
          每个有源码的目录对应一个街区，楼高随文件行数增长。点「图层」可切到白天，也能隐藏行人和车船。桥上的电车是街景的一部分。黄色虚线表示跨文件调用，彩色地铁表示模块依赖。选择建筑查看进出连接，悬停关联文件追踪单条路径。「透视全部线路」淡化楼体并透视地下线路。静态分析可能遗漏动态调用、路径别名和外部依赖。
        </p>
        <p>
          搜索文件时可按编程语言筛选。阅读器底栏显示解析方式。「语法树」按语法结构识别符号，「规则」匹配常见写法，「文本」保留阅读和版本比较。调用道路尽量连到实现，地铁表示文件或包依赖。标有「推测」的路线请结合源码确认。
        </p>
        <h3>版本对比</h3>
        <p>
          点「对比」分别选择 A 和 B。切换「A 版」「变化」「B
          版」可在同一位置观察变化。点变更清单里的文件查看逐行差异，点左侧行号读 A 版，右侧行号读 B
          版。合并提交可从变更面板展开，离线包仅含主线。
        </p>
        <p>
          在「影响」里回溯上游调用者和关联测试。展开文件可按 A、B
          版查看证据。「连线」按调用位置统计增减，也能发现同一对建筑间的方法替换。结果来自静态分析。
        </p>
        {(revision.canPreview || revision.workspace) && (
          <>
            <h3>工作区预览</h3>
            <p>
              点时间轴的文件夹图标开启预览。选择
              HEAD、暂存区或工作区，查看本地改动。停在后两个版本时自动刷新，也可以手动暂停。未被 Git
              忽略的新源码会一起显示。
            </p>
          </>
        )}
        <h3>城市分析</h3>
        <dl>
          <dt>行政区</dt>
          <dd>查看服务的街区、代码规模和跨区调用。点区名或地图上的色牌，展开街区后可阅读或追踪建筑。</dd>
          <dt>业务路线</dt>
          <dd>
            搜方法名，按站点编号跟随路线。点行号直达声明或调用处。「两点寻路」按方向查找文件间的连接。推断关系可能与实际运行不同。
          </dd>
          <dt>函数关系</dt>
          <dd>
            按路径、函数名或类型搜索。点调用者和目标继续追踪，点行号阅读源码。可沿上游查看一至五层内的关联文件和测试。
          </dd>
          <dt>城市健康</dt>
          <dd>
            查看热点、贡献者、建筑年代、最近修改和被引用数。点击排行可回到建成时的版本。「含支线」统计普通提交并排除合并点，「主线」按第一父链统计。只计算当前文件最近一次建成以后的记录。
          </dd>
        </dl>
        <p>
          超过 4,000 栋或 96 MiB 时自动进入文件模式，仍可阅读、比较和播放。刷新页面会在本标签页恢复浏览位置。
        </p>
        <h3>当前数据</h3>
        <p>
          {revision.name} · {revision.branch} · {revision.scope || '整个仓库'} ·{' '}
          {(revision.commits.length - (revision.workspace ? 2 : 0)).toLocaleString()} 次提交
          {revision.shallow ? '（浅克隆，仅本地历史）' : ''}
          。时间按 UTC 显示。当前主题为
          {directory(frame.files, frame.theme).theme === 'harbor' ? '江港 · 校园服务' : '通用城市'}。
          {frame.excludedGenerated > 0
            ? '当前版本已排除 ' + frame.excludedGenerated.toLocaleString() + ' 个自动生成的文件。'
            : '自动生成的文件不计入城市统计。'}
          {!!frame.omissions?.binary && `跳过 ${frame.omissions.binary.toLocaleString()} 个二进制文件。`}
          {!!frame.omissions?.oversized &&
            `跳过 ${frame.omissions.oversized.toLocaleString()} 个超过 1 MiB 的文件。`}
          {!!frame.omissions?.unsupported &&
            `另有 ${frame.omissions.unsupported.toLocaleString()} 个文件不在支持的源码类型内。`}
        </p>
        {revision.demo && (
          <p>
            离线示例来自{' '}
            <a target="_blank" rel="noreferrer" href="https://github.com/chartjs/Chart.js">
              Chart.js
            </a>
            ，沿各分支的首个父提交回溯源码和历史，遵循 MIT 许可。点击左上仓库名可换成本机项目。
          </p>
        )}
      </div>
    </Dialog>
  )
}

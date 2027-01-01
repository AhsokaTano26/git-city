import { useLayoutEffect, useMemo, useState } from 'react'
import { ArrowLeft, ChevronRight, CodeXml, Crosshair, LocateFixed, Search, Users, X } from 'lucide-react'
import { base, folder } from '../../shared/model.ts'
import type { HeatMode, Insights, Period } from '../../shared/review.ts'
import type { StudyState } from '../session.ts'
import { date } from '../client.ts'
import { health, measures } from '../city/health.ts'
import { IconButton } from './Primitives.tsx'
import { usePost } from './usePost.ts'
import type { LensProps } from './Study.tsx'

export function Health({ engine, view, state, set, atlas, seek, mark, path, read }: LensProps) {
  const { frame, revision } = view
  const {
    mode = 'changes',
    period = 0,
    author,
    hideTests = false,
    heatQuery: query = '',
    heatBucket: bucket,
  } = state
  const [limit, more] = useState(100)
  const timed = mode === 'changes' || mode === 'authors'
  const hasBranches = useMemo(
    () => !revision.demo && revision.commits.some((c) => (c.parents?.length ?? 0) > 1),
    [revision],
  )
  const includeMerged = hasBranches && (state.includeMerged ?? true)
  const { data, error } = usePost<Insights>('activity', {
    session: revision.session,
    index: frame.index,
    period: timed ? period : 0,
    includeMerged: includeMerged && (timed || !!path),
  })
  const scores = useMemo(
    () => data && health(frame, revision.commits, data, mode, author, hideTests),
    [data, frame, revision, mode, author, hideTests],
  )
  const colors = scores?.paint.colors
  const valid = scores?.legend.some((b) => b.color === bucket) ? bucket : undefined
  const paint = useMemo(() => {
    if (!scores) return { colors: new Map<string, string>(), route: [], labels: false }
    if (!valid) return scores.paint
    return { ...scores.paint, colors: new Map([...scores.paint.colors].filter(([, v]) => v === valid)) }
  }, [scores, valid])
  useLayoutEffect(() => engine.setOverlay(paint), [engine, paint])
  function update(patch: Partial<StudyState>) {
    more(100)
    set({ ...state, heatQuery: '', heatBucket: undefined, ...patch })
  }
  const actor = (name?: string) => {
    update({ author: name, mode: 'authors', path: undefined })
    engine.rig.panelOverview()
  }
  const q = query.trim().toLowerCase()
  const byAuthor = mode === 'authors' && author === undefined
  const list =
    scores?.rows.filter(
      (r) => (!q || r.file.path.toLowerCase().includes(q)) && (!valid || colors?.get(r.file.path) === valid),
    ) ?? []
  const people = scores?.people.filter(([name]) => name.toLowerCase().includes(q)) ?? []
  const chosen = path && data?.files.find((row) => row.path === path)
  const stamp = (index: number) => date(revision.commits[index].time)
  const empty = !scores || !data
  return (
    <>
      <div className="study-controls">
        <select
          aria-label="健康图层"
          value={mode}
          onChange={(e) => {
            update({ mode: e.target.value as HeatMode, author: undefined })
          }}
        >
          {Object.entries(measures).map(([key, [name]]) => (
            <option value={key} key={key}>
              {name}
            </option>
          ))}
        </select>
        {timed && (
          <select
            aria-label="统计范围"
            value={period}
            onChange={(e) => {
              update({ period: Number(e.target.value) as Period })
            }}
          >
            <option value="0">全部历史</option>
            <option value="30">近 30 次</option>
            <option value="90">近 90 次</option>
          </select>
        )}
        {hasBranches && (timed || path) && (
          <select
            aria-label="合并统计"
            title="含支线统计实际修改的提交，排除合并点。主线只计算每次整合。"
            value={includeMerged ? 'all' : 'main'}
            onChange={(e) => {
              update({ author: undefined, includeMerged: e.target.value === 'all' })
            }}
          >
            <option value="all">含支线</option>
            <option value="main">主线</option>
          </select>
        )}
        <IconButton
          label="分析全景"
          onClick={() => {
            mark()
            engine.rig.panelOverview()
          }}
        >
          <LocateFixed size={16} />
        </IconButton>
      </div>
      {empty ? (
        <p className="study-note" role="status">
          {error || '正在统计提交记录…'}
        </p>
      ) : (
        <>
          {chosen && path ? (
            <div className="study-list scroll health-detail" key={path}>
              <div className="study-back">
                <button
                  onClick={() => {
                    mark()
                    engine.rig.panelOverview()
                  }}
                >
                  <ArrowLeft size={15} />
                  返回排行
                </button>
                <IconButton label="定位当前建筑" onClick={() => engine.locate(path)}>
                  <Crosshair size={15} />
                </IconButton>
              </div>
              <h3>{base(path)}</h3>
              <p className="area-recap">
                {atlas.byPath.get(path)?.name} · {folder(path)}
              </p>
              <button className="visit-site" onClick={() => read(path)}>
                <CodeXml size={15} />
                查看源码
                <ChevronRight size={14} />
              </button>
              <dl>
                <div>
                  <dt>建成</dt>
                  <dd>
                    <button
                      title="回到建成版本"
                      onClick={() => {
                        if (chosen.bornPath) mark(chosen.bornPath)
                        seek(chosen.born)
                      }}
                    >
                      {stamp(chosen.born)} <ChevronRight size={14} />
                    </button>
                  </dd>
                </div>
                <div>
                  <dt>最近修改</dt>
                  <dd>
                    <button
                      title="回到最近修改的版本"
                      onClick={() => {
                        if (chosen.lastPath) mark(chosen.lastPath)
                        seek(chosen.last)
                      }}
                    >
                      {stamp(chosen.last)} <ChevronRight size={14} />
                    </button>
                  </dd>
                </div>
                <div>
                  <dt>主线累计变更</dt>
                  <dd>{chosen.changes} 次</dd>
                </div>
                <div>
                  <dt>被引用</dt>
                  <dd>{frame.files.find((f) => f.path === path)?.incoming ?? 0} 个文件</dd>
                </div>
              </dl>
              <div className="study-meta">
                <b>贡献者 · {chosen.authors.length} 人</b>
                <span>
                  {data.integratedCommits === undefined ? '主线' : '含支线'} · {chosen.touches} 次变更
                </span>
              </div>
              <div className="people">
                {chosen.authors.map(([name, n]) => (
                  <button className="lens-row" key={name} onClick={() => actor(name)}>
                    <Users size={15} />
                    <span>{name}</span>
                    <small>{n} 次</small>
                    <ChevronRight size={14} />
                  </button>
                ))}
                {!chosen.authors.length && <p className="study-note">此时间段内没有内容变化。</p>}
              </div>
            </div>
          ) : (
            <>
              {mode === 'authors' && author !== undefined && (
                <button className="visit-site" onClick={() => actor()}>
                  <Users size={14} />
                  <code>{author}</code>
                  <X size={15} />
                </button>
              )}
              <div className="metric-key">
                <p>
                  {mode === 'authors' && author !== undefined
                    ? '该作者对每栋建筑的修改次数'
                    : measures[mode][2]}
                </p>
                {scores.legend.length > 0 && (
                  <div className="heat-key">
                    <small>{scores.legend[0].low}</small>
                    {scores.legend.map(({ color, low, high }) => {
                      const label = (low === high ? low : low + '–' + high) + ' ' + scores.unit
                      return (
                        <button
                          key={color}
                          title={label}
                          aria-label={'筛选 ' + label}
                          aria-pressed={valid === color}
                          disabled={byAuthor}
                          style={{ background: color, opacity: !valid || valid === color ? 1 : 0.4 }}
                          onClick={() => set({ ...state, heatBucket: valid === color ? undefined : color })}
                        />
                      )
                    })}
                    <small>
                      {scores.max} {scores.unit}
                    </small>
                  </div>
                )}
              </div>
              <div className="study-meta">
                <b>{byAuthor ? people.length + ' 位贡献者' : list.length + ' 栋建筑'}</b>
                <label>
                  <input
                    type="checkbox"
                    checked={hideTests}
                    onChange={() => {
                      update({ hideTests: !hideTests })
                    }}
                  />
                  隐藏测试
                </label>
              </div>
              <label className="inline-search">
                <Search size={14} />
                <input
                  type="search"
                  aria-label={byAuthor ? '筛选贡献者' : '筛选建筑'}
                  value={query}
                  onChange={(e) => {
                    set({ ...state, heatQuery: e.target.value })
                    more(100)
                  }}
                  placeholder={byAuthor ? '查找贡献者' : '查找文件或目录'}
                />
              </label>
              <div className="study-list scroll" key={[mode, period, author, query, valid].join('|')}>
                {byAuthor
                  ? people.slice(0, limit).map(([name, n]) => (
                      <button className="lens-row contributor" key={name} onClick={() => actor(name)}>
                        <Users size={15} />
                        <span>
                          <b>{name}</b>
                          <small>{n.files} 栋建筑</small>
                        </span>
                        <code>{n.count} 次</code>
                        <ChevronRight size={15} />
                      </button>
                    ))
                  : list.slice(0, limit).map(({ file, count, record }) => (
                      <button
                        className="lens-row heat-row"
                        key={file.path}
                        onClick={() => mark(file.path)}
                        title={file.path}
                      >
                        <i style={{ background: colors!.get(file.path) }} />
                        <span>
                          <b>{base(file.path)}</b>
                          <small>{folder(file.path)}</small>
                        </span>
                        <code>
                          {mode === 'age'
                            ? stamp(record.born)
                            : mode === 'recency'
                              ? stamp(record.last)
                              : count + ' ' + scores.unit}
                        </code>
                        <ChevronRight size={15} />
                      </button>
                    ))}
                {(byAuthor ? people : list).length > limit && (
                  <button className="study-more" onClick={() => more(limit + 100)}>
                    更多结果
                  </button>
                )}
                {!(byAuthor ? people : list).length && <p className="study-note">没有匹配结果。</p>}
              </div>
              <p className="health-note">
                {revision.shallow ? '浅克隆 · ' : ''}
                {data.integratedCommits !== undefined
                  ? `主线 ${data.end - data.start + 1} 次 · ${data.integratedCommits} 次相关提交，排除合并点`
                  : `主线 ${data.end - data.start + 1} 次 · ${byAuthor ? '按文件变更计次' : '删除后重建会重新计时'}`}
              </p>
            </>
          )}
        </>
      )}
    </>
  )
}

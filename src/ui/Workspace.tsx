import { useLayoutEffect, useRef, useState } from 'react'
import { ArrowRight, FolderGit2, Pause, Play, RefreshCw, ScanSearch } from 'lucide-react'
import { post, type View, type RepositoryState } from '../client.ts'
import { revisionLabel } from '../../shared/model.ts'
import { Dialog } from './Primitives.tsx'
import './workspace.css'

/** Only poll while looking at a local frame. Abort any in-flight response on
 * a seek, repository change or reader/dialog transition. Polls never overlap. */
export function useLivePreview(app: RepositoryState, blocked: boolean) {
  const { view, goal, playing, paused, opening, replacePreview } = app
  const workspace = view?.revision.workspace
  const local = !!(workspace && view?.revision.commits[goal]?.preview)
  const [failure, fail] = useState('')
  const [serial, trigger] = useState(0)
  const requested = useRef(0)
  const [pending, wait] = useState(false)
  useLayoutEffect(() => {
    fail('')
    wait(false)
  }, [workspace])
  useLayoutEffect(() => {
    if (!view || !local || opening || playing || blocked || goal !== view.frame.index) return
    const manual = serial !== requested.current
    if (!manual && (paused || failure)) return
    const controller = new AbortController()
    const { signal } = controller
    let timer: number
    const poll = async () => {
      if (signal.aborted) return
      if (!document.hidden) {
        try {
          const result = await post<View | { unchanged: true }>(
            'workspace',
            { session: view.revision.session, index: goal },
            signal,
          )
          if (signal.aborted) return
          if (manual) {
            requested.current = serial
            wait(false)
          }
          if (!('unchanged' in result)) {
            replacePreview(result)
            return
          }
        } catch (e) {
          if (!signal.aborted) {
            requested.current = serial
            wait(false)
            fail((e as Error).message)
          }
          return
        }
      }
      if (!paused || document.hidden) timer = window.setTimeout(poll, 2500)
    }
    timer = window.setTimeout(poll, manual ? 0 : 2500)
    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [view, goal, playing, paused, blocked, local, opening, replacePreview, serial, failure])
  return {
    failure,
    pending,
    status: !workspace
      ? '工作区'
      : failure
        ? '刷新失败'
        : pending
          ? '刷新中'
          : paused
            ? '已暂停'
            : local
              ? '实时预览'
              : '本地预览',
    refresh: () => {
      fail('')
      wait(true)
      trigger((n) => n + 1)
    },
  }
}
type Live = ReturnType<typeof useLivePreview>

export function WorkspaceButton({ live, enabled, open }: { live: Live; enabled: boolean; open: () => void }) {
  return (
    <button
      className={'workspace-trigger' + (live.failure ? ' failed' : '')}
      aria-label="工作区预览"
      aria-haspopup="dialog"
      data-live={enabled}
      onClick={open}
      title={live.failure || (enabled ? '切换本地版本、刷新或关闭预览' : '预览暂存区和工作区的代码')}
    >
      <FolderGit2 size={16} />
      <span>{live.status}</span>
    </button>
  )
}

interface Props {
  app: RepositoryState
  live: Live
  close: () => void
  toggle: (enable: boolean) => void
  compare: () => void
}
export function WorkspaceDialog({ app, live, close, toggle, compare }: Props) {
  const { view, paused, pause, opening, error } = app
  const {
    revision: { commits, workspace, branch },
    frame,
  } = view!
  const current = commits[frame.index]
  const index = commits.length - 3
  return (
    <Dialog title="工作区预览" className="workspace-dialog" close={close}>
      <p>
        本地分支 <strong>{branch}</strong> · 只读
      </p>
      {workspace ? (
        <>
          <nav aria-label="本地版本">
            {commits.slice(-3).map((c, i) => (
              <button
                key={c.id}
                aria-pressed={frame.index === index + i}
                onClick={() => {
                  app.seek(index + i)
                  close()
                }}
              >
                <b>{i ? revisionLabel(c.id) : 'HEAD'}</b>
                <small>
                  {i ? '+' + c.added + '  ~' + c.edited + '  −' + c.removed : revisionLabel(c.id)}
                </small>
                {!!c.configs?.length && <small>配置 {c.configs.length}</small>}
                {!!c.untracked && <small>未跟踪 {c.untracked}</small>}
              </button>
            ))}
          </nav>
          <button className="workspace-compare" onClick={compare}>
            <ScanSearch size={17} />
            查看 HEAD 到工作区的影响
            <ArrowRight size={16} />
          </button>
          <p>
            停在暂存区或工作区时，每 2.5
            秒检查一次已保存的文件。阅读源码、对比版本、播放历史或切到后台时暂停。
          </p>
          <div className="workspace-options">
            <button
              className="minor"
              disabled={opening}
              onClick={() => {
                pause(!paused)
                close()
              }}
            >
              {paused ? <Play size={15} /> : <Pause size={15} />}
              {paused ? '恢复自动刷新' : '暂停自动刷新'}
            </button>
            <button
              className="minor"
              disabled={opening}
              onClick={() => {
                if (!current.preview) app.seek(index + 2)
                live.refresh()
                close()
              }}
            >
              <RefreshCw size={15} />
              立即刷新
            </button>
          </div>
          <div className="workspace-options">
            <button className="minor" disabled={opening} onClick={() => toggle(false)}>
              关闭预览
            </button>
            {live.failure && (
              <button className="primary" disabled={opening} onClick={() => toggle(true)}>
                重载当前分支
              </button>
            )}
          </div>
        </>
      ) : (
        <>
          <div className="workspace-stops">
            <b>HEAD</b>
            <ArrowRight size={16} />
            <b>暂存区</b>
            <ArrowRight size={16} />
            <b>工作区</b>
          </div>
          <p>在时间轴末尾加两个本地版本。保存后地图会更新，可以对比暂存和未暂存的改动，也能回到历史提交。</p>
          <p>包含未被 Git 忽略的新源码。沿用当前目录和生成文件过滤规则，不会修改 Git 索引或创建提交。</p>
          <button disabled={opening} className="primary" onClick={() => toggle(true)}>
            <FolderGit2 size={17} />
            {opening ? '正在读取…' : '开启工作区预览'}
          </button>
        </>
      )}
      {(error || live.failure) && <p role="alert">{error || live.failure}</p>}
    </Dialog>
  )
}

import type { PointerEvent } from 'react'
import {
  Activity,
  ChevronLeft,
  Layers,
  Minus,
  Plus,
  RotateCw,
  TrainFront,
  Route,
  CarFront,
  Tags,
  Network,
  Sun,
} from 'lucide-react'
import type { Engine } from '../city/engine.ts'
import type { Connection } from '../../shared/model.ts'
import type { Layers as Settings } from '../city/transport.ts'
import { StreetMap } from './StreetMap.tsx'
import { IconButton, WalkIcon } from './Primitives.tsx'

const rows = [
  ['labels', Tags, '街区标签'],
  ['calls', Route, '函数调用道路'],
  ['metro', TrainFront, '模块依赖地铁'],
  ['all', Network, '透视全部线路'],
  ['traffic', CarFront, '行人、车流和渡船'],
  ['daylight', Sun, '白天'],
] as const

export function MapControls({
  health,
  setLayers,
  links,
  layers,
  roam,
  menu,
  toggleMenu,
  disabled,
  engine,
}: {
  health: () => void
  links: Connection[]
  layers: Settings
  setLayers: (data: Settings) => void
  roam: () => void
  menu: boolean
  toggleMenu: () => void
  disabled: boolean
  engine: Engine | null
}) {
  const calls = menu ? links.reduce((count, item) => count + Number(item.kind === 'call'), 0) : 0
  return (
    <>
      <div className="map-buttons">
        <div className="layer-root">
          {menu && (
            <div className="menu surface layer-menu">
              <strong>地图图层</strong>
              {rows.map(([key, Icon, label]) => (
                <button
                  role="switch"
                  aria-checked={layers[key]}
                  key={key}
                  onClick={() => setLayers({ ...layers, [key]: !layers[key] })}
                >
                  <Icon size={17} className={'layer-' + key} />
                  {label}
                  {(key === 'calls' || key === 'metro') && (
                    <small
                      aria-hidden="true"
                      title={
                        key === 'calls'
                          ? '跨文件调用数，同方向按文件对合并'
                          : '依赖连接数，Go 按来源文件和导入包合并'
                      }
                    >
                      {(key === 'calls' ? calls : links.length - calls).toLocaleString()}
                    </small>
                  )}
                  <i className="switch" />
                </button>
              ))}
              <button onClick={health} disabled={disabled}>
                <Activity size={17} />
                城市健康
              </button>
            </div>
          )}
          <button
            className="map-action"
            onClick={toggleMenu}
            aria-expanded={menu}
            aria-label="图层"
            title="图层"
          >
            <Layers size={17} />
            <span>图层</span>
          </button>
        </div>
        <button
          className="map-action primary"
          aria-label="漫游"
          title="漫游"
          onClick={roam}
          disabled={disabled}
        >
          <WalkIcon />
          <span>漫游</span>
        </button>
      </div>
      <div className="map-zoom">
        <IconButton label="放大" className="surface" onClick={() => engine?.rig.zoomBy(0.78)}>
          <Plus />
        </IconButton>
        <IconButton label="缩小" className="surface" onClick={() => engine?.rig.zoomBy(1.28)}>
          <Minus />
        </IconButton>
        <IconButton label="重置视角" className="surface" onClick={() => engine?.rig.reset()}>
          <RotateCw size={21} />
        </IconButton>
      </div>
    </>
  )
}

export function Walker({
  destination,
  navigate,
  cancel,
  near,
  address,
  enter,
  leave,
  engine,
}: {
  destination?: string
  navigate: () => void
  cancel: () => void
  address?: import('../city/roles.ts').Address
  near: string | null
  enter: (p: string) => void
  leave: () => void
  engine: Engine | null
}) {
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const el = e.currentTarget
    if (!el.hasPointerCapture(e.pointerId)) return
    const rect = el.getBoundingClientRect()
    let x = (e.clientX - rect.x - rect.width / 2) / 32,
      y = (e.clientY - rect.y - rect.height / 2) / 32
    const mag = Math.max(1, Math.hypot(x, y))
    x /= mag
    y /= mag
    el.style.setProperty('--x', x * 31 + 'px')
    el.style.setProperty('--y', y * 31 + 'px')
    engine?.rig.setJoystick(x, y)
  }
  return (
    <div className="walker">
      <button title="返回全城地图" className="surface map-action" onClick={leave}>
        <ChevronLeft size={20} />
        退出漫游
      </button>
      {engine && <StreetMap engine={engine} destination={destination} choose={navigate} cancel={cancel} />}
      <span className="crosshair" aria-hidden />
      <div className="walk-hint">
        {near && (
          <button className="primary" onClick={() => enter(near)}>
            <kbd>E</kbd>
            <span>
              进入 {address?.landmark ? address.name + ' · ' : ''}
              {near.split('/').at(-1)}
            </span>
          </button>
        )}
        <div className="surface">
          <kbd>W A S D</kbd> 移动　拖动转向　<kbd>空格</kbd> 升高　<kbd>Q</kbd> 降低　<kbd>Shift</kbd> 加速
        </div>
      </div>
      <div
        className="joystick"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId)
          move(e)
        }}
        onPointerMove={move}
        onLostPointerCapture={(e) => {
          e.currentTarget.style.removeProperty('--x')
          e.currentTarget.style.removeProperty('--y')
          engine?.rig.setJoystick(0, 0)
        }}
      >
        <i />
      </div>
    </div>
  )
}

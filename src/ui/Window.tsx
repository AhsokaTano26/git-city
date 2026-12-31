import { useLayoutEffect, useRef, useState } from 'react'
import { ChevronUp, ChevronDown, RotateCw } from 'lucide-react'
import type { Engine } from '../city/engine.ts'
import type { SourceFile } from '../../shared/model.ts'
import { firstLine } from '../city/floors.ts'
import { IconButton } from './Primitives.tsx'

export function WindowView({
  engine,
  file,
  floor,
  floors,
  jump,
}: {
  engine: Engine | null
  file: SourceFile
  floor: number
  floors: number
  jump: (n: number) => void
}) {
  const pane = useRef<HTMLCanvasElement>(null)
  const [side, changeSide] = useState(0)
  useLayoutEffect(() => {
    const canvas = pane.current!
    const render = () => engine?.showWindow(canvas, file.path, floor, side)
    render()
    const observer = new ResizeObserver(render)
    observer.observe(canvas)
    return () => observer.disconnect()
  }, [engine, file, floor, side])
  const low = firstLine(floor, file.lines, floors)
  const high = firstLine(floor + 1, file.lines, floors) - 1
  return (
    <div className="lookout">
      <div className="glass">
        <canvas ref={pane} aria-label={`从 ${file.path} 的 ${floor} 层向外看`} />
        <IconButton label="换个朝向" onClick={() => changeSide((v) => (v + 1) % 4)}>
          <RotateCw size={16} />
        </IconButton>
      </div>
      <div className="elevator">
        <strong>{String(floor).padStart(2, '0')}F</strong>
        <small>/ {floors}F</small>
        <span>{file.lines > 0 ? `L${low} – ${high}` : '空文件'}</span>
        <IconButton
          label="下一层"
          disabled={floor === 1}
          onClick={() => jump(firstLine(floor - 1, file.lines, floors))}
        >
          <ChevronDown size={17} />
        </IconButton>
        <IconButton
          label="上一层"
          disabled={floor === floors}
          onClick={() => jump(firstLine(floor + 1, file.lines, floors))}
        >
          <ChevronUp size={17} />
        </IconButton>
      </div>
    </div>
  )
}

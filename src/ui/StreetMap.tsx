import { useLayoutEffect, useRef } from 'react'
import { Navigation, MapPinned, X } from 'lucide-react'
import type { Engine } from '../city/engine.ts'
import { PITCH, HALF, type Plan } from '../city/layout.ts'
import { streetGuide, turnBy } from '../city/walking.ts'
import { streetsOf } from '../city/streets.ts'
import { base } from '../../shared/model.ts'
import { IconButton } from './Primitives.tsx'
import './street-map.css'

const ink = '#0e2631'
const traffic = '#ffbc54'
const sea = '#193f50'
// Rasterize the survey once. During a walk we only pan this small chart,
// draw the itinerary and turn the visitor's arrow.
function survey(plan: Plan) {
  const sheet = document.createElement('canvas')
  const scale = Math.min(6, 1536 / (plan.span + 12))
  sheet.width = sheet.height = Math.ceil((plan.span + 12) * scale)
  const ctx = sheet.getContext('2d')!
  ctx.translate(sheet.width / 2, sheet.height / 2)
  ctx.scale(scale, scale)
  ctx.translate(-plan.center.x, -plan.center.z)
  for (const b of plan.blocks.values()) {
    if (b.canal) continue
    ctx.fillStyle = b.park ? '#3e6d59' : '#45555c'
    ctx.fillRect(b.x - HALF, b.z - HALF, PITCH, PITCH)
  }
  const { segments, corners } = streetsOf(plan)
  for (const s of segments.values()) {
    const a = corners[s.a],
      b = corners[s.b]
    ctx.strokeStyle = s.main ? '#e0c591' : s.kind === 'bridge' ? '#c4bca3' : '#879397'
    ctx.lineWidth = s.main ? 1.36 : 0.75
    ctx.beginPath()
    ctx.moveTo(a.x, a.z)
    ctx.lineTo(b.x, b.z)
    ctx.stroke()
  }
  for (const s of plan.sites.values()) {
    ctx.fillStyle = s.use.landmark ? '#ffce74' : '#9ba6a0'
    ctx.fillRect(s.x - s.w / 2, s.z - s.d / 2, s.w, s.d)
  }
  return { sheet, scale }
}

export function StreetMap({
  engine,
  destination,
  choose,
  cancel,
}: {
  engine: Engine
  destination?: string
  choose: () => void
  cancel: () => void
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const street = useRef<HTMLSpanElement>(null),
    hint = useRef<HTMLSpanElement>(null)
  const arrow = useRef<SVGSVGElement>(null)
  const plan = engine.plan
  const target = plan.sites.get(destination ?? '')
  useLayoutEffect(() => {
    const { sheet, scale } = survey(plan)
    const ctx = canvas.current!.getContext('2d')!
    const navigate = streetGuide(plan, target)
    const w = 184,
      h = 138
    const px = w / Math.min(6.8 * PITCH, plan.span + PITCH * 1.2)
    function draw() {
      if (!street.current || !hint.current || !arrow.current) return
      const { position } = engine.rig.camera,
        yaw = engine.rig.yaw
      const { nearest, toward, waypoints, distance } = navigate(position)
      const turn = toward && turnBy(position, toward, yaw)
      const name = nearest?.name ?? '街景'
      if (street.current.textContent !== name) street.current.textContent = name
      const text = !target
        ? '选择目的地'
        : !turn
          ? '请回到街道'
          : distance < 1.3
            ? '已到门口'
            : turn.text + ' · ' + (distance / PITCH).toFixed(1) + ' 街区'
      if (hint.current.textContent !== text) hint.current.textContent = text
      arrow.current.style.transform = 'rotate(' + (turn?.angle ?? 0) + 'rad)'
      ctx.setTransform(2, 0, 0, 2, w, h)
      ctx.fillStyle = sea
      ctx.fillRect(-w / 2, -h / 2, w, h)
      const size = (sheet.width * px) / scale
      ctx.drawImage(
        sheet,
        (plan.center.x - position.x) * px - size / 2,
        (plan.center.z - position.z) * px - size / 2,
        size,
        size,
      )
      if (target) {
        ctx.beginPath()
        ctx.moveTo(0, 0)
        for (const p of waypoints) ctx.lineTo((p.x - position.x) * px, (p.z - position.z) * px)
        ctx.strokeStyle = ink
        ctx.lineJoin = 'round'
        ctx.lineWidth = 4.7
        ctx.stroke()
        ctx.lineWidth = 2.8
        ctx.strokeStyle = traffic
        ctx.stroke()
        const dx = (target.x - position.x) * px,
          dy = (target.z - position.z) * px
        const k = Math.max(1, Math.abs(dx) / (w / 2 - 8), Math.abs(dy) / (h / 2 - 8))
        ctx.beginPath()
        ctx.arc(dx / k, dy / k, 5.3, 0, 2 * Math.PI)
        ctx.fillStyle = traffic
        ctx.fill()
        ctx.strokeStyle = ink
        ctx.lineWidth = 1.7
        ctx.stroke()
      }
      ctx.rotate(-yaw)
      ctx.beginPath()
      ctx.moveTo(0, -12)
      ctx.lineTo(7.8, 8)
      ctx.lineTo(0, 4.5)
      ctx.lineTo(-7.8, 8)
      ctx.closePath()
      ctx.lineWidth = 4
      ctx.strokeStyle = ink
      ctx.stroke()
      ctx.fillStyle = '#8bffea'
      ctx.fill()
    }
    engine.observeMap(draw)
    return () => engine.observeMap()
  }, [engine, plan, target])
  return (
    <aside className={'street-map surface' + (target ? ' guiding' : '')} aria-label="步行导航">
      <button
        className="street-plan"
        aria-label={target ? '更换步行目的地' : '选择步行目的地'}
        onClick={choose}
        aria-haspopup="dialog"
      >
        <canvas ref={canvas} width={368} height={276} aria-hidden="true" />
        <span className="north" aria-hidden="true">
          N
        </span>
        <span className="street-name" ref={street} />
        <span className="street-hint">
          <Navigation size={15} ref={arrow} aria-hidden="true" fill="currentColor" />
          <MapPinned size={16} aria-hidden="true" />
          <span ref={hint} />
        </span>
      </button>
      {target && (
        <div className="street-goal">
          <button onClick={choose} title={target.file.path} aria-label={'目的地 ' + target.file.path}>
            {target.use.landmark ? target.use.name : base(target.file.path)}
          </button>
          <IconButton label="结束导航" onClick={cancel}>
            <X size={15} />
          </IconButton>
        </div>
      )}
    </aside>
  )
}

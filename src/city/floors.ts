import { elevation, GROUND } from './buildings.ts'
import type { Site } from './layout.ts'

export const floorAt = (line: number, lines: number, floors: number) =>
  Math.max(1, Math.min(floors, 1 + Math.floor(((line - 1) * floors) / Math.max(1, lines))))

export const firstLine = (floor: number, lines: number, floors: number) =>
  1 + Math.ceil(((floor - 1) * lines) / floors)

// The ground level is taller than a typical storey. Use its true window height,
// not a linear interpolation between the pavement and the antenna.
export function outlook(site: Site, floor: number, side: number) {
  const { base, step, floors } = elevation(site)
  const y = GROUND + (floor === 1 ? base * 0.67 : base + (Math.min(floors, floor) - 1.55) * step)
  const bearing = (site.front === 1 ? 0 : Math.PI) + (side * Math.PI) / 2
  const directionX = Math.round(Math.sin(bearing)),
    directionZ = Math.round(Math.cos(bearing))
  const front = site.use.landmark && !side
  const x = site.x + directionX * (site.w / 2 + 0.28),
    z = site.z + directionZ * (site.d / 2 + (front ? 1.59 : 0.33))
  // Look obliquely down the street. Higher floors open towards the quays.
  const angle = bearing + (front ? -0.28 : site.seed % 2 === 0 ? -0.98 : 1.05)
  return { x, y, z, azimuth: angle, pitch: Math.min(0.49, 0.046 + 0.027 * y) }
}

import * as T from 'three'
import { bridgeHalfWidth, HALF } from './layout.ts'
import type { Plan } from './layout.ts'
import { GROUND, elevation } from './buildings.ts'

// One additive pass for all the little pools of light. Depth testing keeps
// the far side of a street from glowing through an opaque building.
export function lamps(day: T.IUniform<number>) {
  const material = new T.ShaderMaterial({
    uniforms: { day, pixelHeight: { value: 900 } },
    transparent: true,
    depthWrite: false,
    blending: T.AdditiveBlending,
    vertexColors: true,
    vertexShader: /* glsl */ `
      uniform float day,pixelHeight;
      attribute float radius;
      varying vec3 glow;
      void main(){
        vec4 camera=modelViewMatrix*vec4(position,1.);
        float size=radius*projectionMatrix[1][1]*pixelHeight/max(.1,-camera.z);
        gl_PointSize=clamp(size,1.,208.);
        camera.xyz-=normalize(camera.xyz)*min(.12,radius*.07);
        gl_Position=projectionMatrix*camera;
        glow=color*(1.-day)*smoothstep(.7,6.,size);
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 glow;
      void main(){
        float falloff=max(0.,1.-2.*length(gl_PointCoord-.5));
        gl_FragColor=vec4(glow,falloff*falloff*falloff);
      }`,
  })
  const points = new T.Points(new T.BufferGeometry(), material)
  points.frustumCulled = false
  // Follow a rising façade without switching off every other light in town.
  const moving: { index: number; height: number; scale: T.Vector3 }[] = []
  function sync() {
    if (!moving.length) return
    const position = points.geometry.getAttribute('position')
    for (const { index, height, scale } of moving) position.setY(index, GROUND + height * scale.y)
    position.needsUpdate = true
  }
  function place(plan: Plan, detail: boolean, towers: ReadonlyMap<string, { mesh: T.Mesh | null }>) {
    moving.length = 0
    const coords: number[] = [],
      colors: number[] = [],
      radii: number[] = []
    const bulb = (x: number, y: number, z: number, r: number, c: number, strength: number) => {
      coords.push(x, y, z)
      radii.push(r)
      colors.push(...new T.Color(c).multiplyScalar(strength).toArray())
    }
    if (detail) {
      for (const b of plan.blocks.values()) {
        for (const sign of [-1, 1]) {
          if (!b.canal) {
            bulb(b.x + sign * 5.24, 2.115, b.z + sign * 4.45, 1.32, 0xffac3a, 0.62)
          } else if (b.crossing) {
            const x = b.x - HALF + sign * bridgeHalfWidth(b.crossing)
            for (const t of [-1, 1]) bulb(x, 1.8, b.z + 5.83 * t, 1.56, 0xffab37, 0.55)
          }
        }
      }
      for (const s of plan.sites.values()) {
        const first = radii.length
        const { base } = elevation(s)
        const z = s.z + s.front * (s.d / 2 + 0.36)
        for (const sign of [-1, 1]) {
          bulb(s.x + sign * s.w * 0.252, GROUND + base * 0.86 - 0.04, z, 0.95, 0xffb950, 0.214)
        }
        if (s.use.landmark === 'hall') {
          for (const side of [-1, 1]) {
            for (const [x, z] of [
              [1.569, 4.62],
              [2.762, 1.985],
            ])
              bulb(s.x + side * x, GROUND + 1.851, s.block.z + z, 0.965, 0xffb651, 0.53)
          }
          bulb(s.x, GROUND + s.height + 1.88, s.z + 2.55, 1.903, 0xffbc52, 0.255)
        }
        if (s.use.landmark === 'radio') bulb(s.x, GROUND + s.height + 8.36, s.z, 1.736, 0xff3513, 1.28)
        if (s.height > 17.6 && !s.use.landmark && s.use.purpose !== 'lab') {
          bulb(s.x, GROUND + s.height + 0.47 + (s.height > 20 ? 4.08 : 2.6) * 1.09, s.z, 1.32, 0xff3425, 0.89)
        }
        const scale = towers.get(s.file.path)?.mesh?.scale
        if (scale && scale.y !== 1) {
          for (let i = first; i < radii.length; i++)
            moving.push({ index: i, height: coords[3 * i + 1] - GROUND, scale })
        }
      }
    }
    const geo = points.geometry
    geo.dispose()
    geo.setAttribute('position', new T.Float32BufferAttribute(coords, 3))
    geo.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
    geo.setAttribute('radius', new T.Float32BufferAttribute(radii, 1))
    geo.setDrawRange(0, radii.length)
    sync()
  }
  return { points, place, sync, material }
}

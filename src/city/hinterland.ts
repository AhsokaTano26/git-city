import * as T from 'three'
import { Batch, lit, mix, shade } from './geometry.ts'
import type { XYZ } from './geometry.ts'
import { random } from './layout.ts'

// Normalised to one city width. The ridge stays beyond the ferry lanes even
// when the timeline reaches a commit with only one block.
const sin = Math.sin,
  cos = Math.cos
const xAxis = cos(0.6),
  zAxis = sin(0.6)
function place(u: number, y: number, d: number): XYZ {
  return [u * xAxis - d * zAxis, y, -u * zAxis - d * xAxis]
}

function viaduct(g: Batch) {
  // Two pylons and a suspended deck, seen in perspective across the western inlet.
  const at = (t: number, y: number, edge = 0) =>
    place(-1.04 + 0.95 * t - 0.565 * edge, y, 0.315 + 0.62 * t + 0.89 * edge)
  const metal = '#283644',
    paint = '#954438',
    gold = lit('#ffbb62', 0.88)
  const deck = 0.045
  const low = 0.27,
    high = 0.6
  const cable = (t: number) => {
    if (t < low) return deck + 0.111 * (t / low) ** 2
    if (t > high) return deck + 0.111 * (1 - (t - high) / 0.3) ** 2
    return deck + 0.016 + 0.095 * ((2 * t - low - high) / (high - low)) ** 2
  }
  g.beam(at(0, deck), at(1, deck), 0.0135, metal, 4)
  for (const side of [-1, 1]) {
    const v = side * 0.013
    g.beam(at(0, deck + 0.004, v), at(1, deck + 0.004, v), 0.0026, paint)
    for (const t of [low, high]) {
      g.beam(at(t, -0.002, v), at(t, 0.166, v), 0.0051, paint, 4)
      g.beam(at(t, -0.005, v), at(t, deck - 0.01, v), 0.009, metal, 4)
      if (side === 1)
        for (const h of [0.072, 0.114, 0.148]) g.beam(at(t, h, -v), at(t, h, v), 0.0031, paint, 4)
      g.box(...at(t, 0.168, v), 0.004, 0.005, 0.005, lit('#ff4124', 2.12))
    }
    for (let i = 0; i < 45; i++) {
      const a = i * 0.02,
        b = a + 0.02
      g.beam(at(a, cable(a), v), at(b, cable(b), v), 0.00172, lit(`#ea9763`, 0.35), 5)
      g.beam(at(a, cable(a), v), at(a, deck, v), 0.00083, '#8e7771', 3)
      if (side === -1) g.box(...at(a, deck + 0.008, v), 0.003, 0.003, 0.003, gold)
    }
  }
  for (const t of [0.076, 0.184, 0.684, 0.77, 0.86, 0.94]) {
    g.beam(at(t, -0.01), at(t, deck), 0.0066, metal, 5)
  }
}

/** A low, wooded shore and two successive mountain ridges. Only the far bank
 * should be visible when orbiting. At street level the panorama wraps around. */
export function hills(day: T.IUniform<number>) {
  const g = new Batch()
  const rng = random(6831)
  const n = 216
  const rings: XYZ[][] = []
  const tints = [
    '#535353',
    '#344947',
    '#183f42',
    '#254343',
    '#264248',
    '#213849',
    '#253a53',
    '#243c51',
    '#293f57',
    '#365775',
    '#405d77',
    '#374f68',
    '#4d5b71',
    '#495d71',
    '#434c6a',
    '#384866',
    '#384059',
  ]
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2
    const fold = sin(6 * a + 0.73) * 0.55 + sin(11 * a) * 0.29 + sin(a * 21 + 1) * 0.16
    const creek = Math.max(0, cos(a + 0.84)) ** 44
    const radius = 0.883 + 0.069 * fold + 0.049 * cos(4 * a) + 0.019 * rng() + 0.211 * creek
    const peak = 0.131 + 0.085 * sin(3 * a) + 0.068 * cos(8 * a - 0.6) + 0.034 * sin(a * 18) + 0.055 * rng()
    const ring = (d: number, y: number) => place(sin(a) * d, y, cos(a) * d)
    const shoulder = radius + 0.057
    const terrace = 0.015 + 0.008 * fold
    rings.push([
      ring(radius, -0.009),
      ring(radius + 0.014, 0.006),
      ring(shoulder, terrace),
      ring(shoulder + 0.039, terrace + 0.019 + 0.018 * rng()),
      ring(radius + 0.17, 0.076 + 0.044 * fold + 0.03 * rng()),
      ring(radius + 0.25, 0.047),
      ring(1.24 + 0.052 * fold, 0.061 + peak * 0.23 + 0.047 * rng()),
      ring(1.36 + 0.067 * cos(a * 9), 0.075 + peak * 0.34 + 0.02 * rng()),
      ring(1.48 + 0.068 * sin(a * 6), 0.093 + peak * 0.48),
      ring(1.62 + 0.049 * fold, 0.13 + peak * 0.49 + 0.012 * rng()),
      ring(1.79, 0.086 + peak * 0.31),
      ring(2 + 0.108 * sin(a * 3), 0.164 + 0.071 * sin(a * 5) + 0.051 * rng()),
      ring(
        2.2 + 0.12 * fold,
        0.17 + 0.084 * cos(a * 3 + 0.1) + 0.062 * sin(a * 5) + 0.031 * fold + 0.05 * rng(),
      ),
      ring(
        2.53 + 0.14 * fold,
        0.275 + 0.16 * cos(a * 3 + 0.1) + 0.11 * sin(a * 5) + 0.059 * fold + 0.037 * rng(),
      ),
      ring(2.76, 0.205 + 0.088 * sin(a * 5)),
      ring(3.32 + 0.13 * fold, 0.378 + 0.116 * cos(a * 3 - 0.6) + 0.092 * fold + 0.057 * rng()),
      ring(4.2 + 0.19 * fold, 0.536 + 0.17 * cos(a * 4 - 0.8) + 0.036 * rng()),
      ring(6.7, -0.018),
    ])
    for (let j = 0; j < 5; j++) {
      const t = a + rng() * ((2 * Math.PI) / n)
      const d = shoulder + 0.012 + rng() * 0.043
      const p = place(sin(t) * d, terrace - 0.005, cos(t) * d)
      g.post(...p, 0.009 + rng() * 0.011, 0.002, 0.019 + 0.045 * rng(), mix('#162d35', '#2a4b42', rng()), 4)
    }
    if (rng() < 0.63) {
      for (let j = 0; j < 4; j++) {
        const t = a + (j * Math.PI * 0.5) / n
        const p = place(sin(t) * (radius + 0.018), 0.0135 + 0.002 * fold, cos(t) * (radius + 0.018))
        g.box(...p, 0.0018, 0.0023, 0.0021, lit(rng() < 0.89 ? '#ffa953' : '#badaef', 0.19 + rng() * 0.43))
      }
    }
  }
  for (let i = 0; i < n; i++) {
    const a = rings[i],
      b = rings[(i + 1) % n]
    for (let k = 0; k < tints.length; k++) {
      const tone = shade(tints[k], 0.67 + 0.41 * rng())
      g.face(a[k], b[k], b[k + 1], null, tone)
      g.face(a[k], b[k + 1], a[k + 1], null, shade(tone, 0.83 + 0.31 * rng()))
    }
  }
  viaduct(g)
  const material = new T.ShaderMaterial({
    uniforms: { day, overview: { value: 1 } },
    vertexColors: true,
    side: T.DoubleSide,
    vertexShader: /* glsl */ `
      uniform float overview,day;
      attribute float incandescence;
      varying vec3 col;
      varying float altitude;
      void main(){
        vec2 toward=vec2(viewMatrix[0][2],viewMatrix[2][2]);
        float behind=-dot(toward,position.xz)/max(length(toward),.0001);
        float fade=mix(1.,smoothstep(.01,.38,behind),overview);
        vec3 pos=position;
        pos.y=mix(-.023,pos.y,fade);
        vec4 w=modelMatrix*vec4(pos,1.);
        altitude=w.y;
        float farBank=smoothstep(.75,2.65,length(position.xz));
        float litFace=abs(dot(normal,vec3(-.868,.387,.28)));
        vec3 dusk=color*(.5+.42*litFace)+vec3(.012,.017,.037);
        vec3 light=color*(.87+1.32*litFace)+vec3(.052,.086,.108);
        col=mix(dusk,light,day);
        float haze=.055+farBank*.84;
        col=mix(col,mix(vec3(.239,.209,.269),vec3(.601,.718,.801),day),haze);
        col=mix(col,mix(vec3(.497,.321,.313),vec3(.741,.809,.814),day),smoothstep(2.55,4.25,length(position.xz)));
        col+=incandescence*color*(1.-day);
        if(length(position.xz)>1.23){
          float slope=smoothstep(.05,.27,position.y);
          col+=mix(vec3(.043,.038,.05),vec3(.095,.1,.111),day)*(1.-slope);
        }
        gl_Position=projectionMatrix*viewMatrix*w;
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 col;
      varying float altitude;
      void main(){
        if(altitude < -1.246) discard;
        gl_FragColor=vec4(col,1.);
        #include <colorspace_fragment>
      }`,
  })
  const mesh = new T.Mesh(g.geometry(), material)
  mesh.receiveShadow = false
  return mesh
}

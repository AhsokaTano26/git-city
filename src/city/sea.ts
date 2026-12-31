import * as T from 'three'

export const WATER = -1.24
const mirrorPlaneNormal = new T.Vector3(0, 1, 0)

// One lighting control for windows, stone, the river and the horizon. The emission
// attribute is per vertex, so hundreds of lit interiors still share one material.
export function masonry(day: T.IUniform<number>) {
  const material = new T.MeshLambertMaterial({ vertexColors: true })
  material.onBeforeCompile = (shader) => {
    shader.uniforms.day = day
    shader.vertexShader =
      'attribute float incandescence; varying float lightness; varying vec3 cityCoord;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `
    #include <begin_vertex>
    lightness = incandescence;
    cityCoord = (modelMatrix * vec4(position,1.)).xyz;
    `,
      )
    shader.fragmentShader =
      'uniform float day; varying float lightness; varying vec3 cityCoord;\n' +
      shader.fragmentShader.replace(
        '#include <opaque_fragment>',
        `
    // Cool shadow tones, warm shop windows. A fine tooth on concrete is visible up close.
    float grain=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
    outgoingLight *= 0.957 + grain * .086;
    outgoingLight += vec3(.003,.006,.012)*(1.-day);
    outgoingLight += lightness * diffuseColor.rgb * mix(1.14,.14,day);
    if(cityCoord.y < -1.253) discard;
    #include <opaque_fragment>
    `,
      )
  }
  return material
}

const noise = /* glsl */ `
  float hash(vec2 p) {
    vec3 p3=fract(vec3(p.xyx)*vec3(.1031,.11369,.13787));
    p3+=dot(p3,p3.yzx+19.19);
    return fract((p3.x+p3.y)*p3.z);
  }
  float noise(vec2 p) {
    vec2 i=floor(p),u=fract(p);
    u=u*u*(3.-2.*u);
    return mix(mix(hash(i),hash(i+vec2(1,0)),u.x),
               mix(hash(i+vec2(0,1)),hash(i+vec2(1)),u.x),u.y);
  }
`

/** The water samples a small, mirrored render of the real skyline, independent
 * of the ripples. Reuse the render while the camera and the skyline are still. */
export function waterfront(day: T.IUniform<number>) {
  const mirror = new T.PerspectiveCamera()
  const target = new T.WebGLRenderTarget(640, 400)
  target.texture.colorSpace = T.SRGBColorSpace
  const transform = new T.Matrix4()
  const material = new T.ShaderMaterial({
    uniforms: {
      time: { value: 0 },
      day,
      mirrorProjection: { value: transform },
      reflection: { value: target.texture },
      strength: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 world;
      uniform mat4 mirrorProjection;
      varying vec4 mirrorPos;
      void main(){
        world=(modelMatrix*vec4(position,1.)).xyz;
        mirrorPos=mirrorProjection*vec4(world,1.);
        gl_Position=projectionMatrix * viewMatrix * vec4(world,1.);
      }`,
    fragmentShader: /* glsl */ `
      uniform float time,day,strength;
      uniform sampler2D reflection;
      varying vec3 world;
      varying vec4 mirrorPos;
      ${noise}
      void main() {
        vec3 view=normalize(cameraPosition-world);
        vec2 q=world.xz;
        vec2 flow=vec2(-time*.134,time*.064);
        float patches=noise(.050*q+flow*.04);
        vec2 p=vec2(.82*q.x-.57*q.y,.82*q.y+.57*q.x);
        float swell=noise(p*vec2(.28,1.95)+flow);
        float r=noise(p*vec2(.81,5.6)-flow*1.25+swell);
        float glint=noise(p*vec2(1.72,12.7)+flow*1.12);
        float chop=.41*swell+.41*r+.18*glint;
        float highlight=smoothstep(.735,.872,chop+.03*patches);
        vec3 deep=mix(vec3(.006,.024,.046),vec3(.011,.075,.103),patches);
        deep=mix(deep,mix(vec3(.037,.134,.172),vec3(.072,.238,.274),patches),day);
        float angle = dot(normalize(view.xz+vec2(.00001)),vec2(.83,.555));
        float farLight=smoothstep(.63,.992,angle)*pow(1.-clamp(view.y,0.,1.),2.);
        vec3 col=deep * (.58+chop*.72);
        col+=vec3(.091,.012,.011)*farLight;
        col+=.5*highlight*mix(vec3(.05,.22,.27),vec3(.56,.26,.133),farLight);
        col=mix(col, mix(vec3(.41,.325,.362),vec3(.65,.72,.74),day),1.-smoothstep(.0,.16,view.y));
        if(strength>.0 && mirrorPos.w>0.){
          vec2 uv=.5+.5*mirrorPos.xy/mirrorPos.w;
          vec2 dist=abs(uv-.5);
          float edge=1.-smoothstep(.499,.53,max(dist.x,dist.y));
          float bend=mix(.066,.009,smoothstep(0.,.86,view.y));
          uv+=bend*vec2((swell-.5)*.47,(chop-.5)*1.27);
          vec3 reflectionColor=texture2D(reflection,uv).rgb;
          reflectionColor+=.44*texture2D(reflection,uv+vec2(.001,bend*(r-.5))).rgb;
          reflectionColor+=.44*texture2D(reflection,uv-vec2(.001,bend*(glint-.5))).rgb;
          reflectionColor*=vec3(.433,.494,.531);
          float bright=smoothstep(.12,.79,max(reflectionColor.r,reflectionColor.g));
          float k=mix(.61,.128,smoothstep(.04,.78,view.y))+.42*bright;
          col=mix(col,reflectionColor,edge*strength*min(.94,k)*(.75+.5*r));
        }
        gl_FragColor=vec4(col,1.);
        #include <colorspace_fragment>
      }`,
  })
  const mesh = new T.Mesh(new T.PlaneGeometry(8000, 8000), material)
  mesh.rotation.x = -Math.PI / 2
  mesh.position.y = WATER
  const direction = new T.Vector3()
  function reflect(
    renderer: T.WebGLRenderer,
    scene: T.Scene,
    camera: T.PerspectiveCamera,
    skybox: T.Mesh,
    enabled: boolean,
  ) {
    material.uniforms.strength.value = enabled ? 1 : 0
    if (!enabled) return
    const width = Math.round(Math.min(832, Math.max(360, renderer.domElement.clientWidth * 0.5)))
    const height = Math.round(Math.min(704, width / camera.aspect))
    target.setSize(width, height)
    mirror.position.copy(camera.position)
    mirror.position.y = 2 * WATER - camera.position.y
    camera.getWorldDirection(direction)
    direction.reflect(mirrorPlaneNormal).add(mirror.position)
    mirror.up.set(0, 1, 0).applyQuaternion(camera.quaternion).reflect(mirrorPlaneNormal)
    mirror.lookAt(direction)
    mirror.projectionMatrix.copy(camera.projectionMatrix)
    mirror.projectionMatrix.elements[8] *= -1
    mirror.projectionMatrixInverse.copy(mirror.projectionMatrix).invert()
    mirror.updateMatrixWorld()
    transform.multiplyMatrices(mirror.projectionMatrix, mirror.matrixWorldInverse)
    const original = renderer.getRenderTarget()
    mesh.visible = false
    skybox.position.copy(mirror.position)
    try {
      renderer.setRenderTarget(target)
      renderer.render(scene, mirror)
    } finally {
      renderer.setRenderTarget(original)
      skybox.position.copy(camera.position)
      mesh.visible = true
    }
  }
  return {
    mesh,
    reflect,
    dispose() {
      target.dispose()
      material.dispose()
    },
  }
}

export function sky(day: T.IUniform<number>) {
  const shader = new T.ShaderMaterial({
    uniforms: { day },
    side: T.BackSide,
    depthWrite: false,
    vertexShader: `varying vec3 vPos;
      void main(){vPos=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
    fragmentShader: /* glsl */ `
      varying vec3 vPos;
      uniform float day;
      ${noise}
      void main(){
        vec3 v=normalize(vPos);
        float h=max(v.y,0.);
        vec2 q=v.xz/max(.04,h+.07);
        vec3 sun=normalize(vec3(-.86,.129,-.48));
        float facing=dot(v,sun);
        float crest=pow(max(0.,facing),7.);
        vec3 horizon=mix(vec3(.51,.332,.332),vec3(1.,.41,.138),crest);
        vec3 evening=mix(horizon,vec3(.046,.105,.224),smoothstep(.0,.35,pow(h,.86)));
        evening=mix(evening,vec3(.009,.034,.098),smoothstep(.29,.82,h));
        vec3 col=mix(evening,mix(vec3(.81,.82,.78),vec3(.105,.347,.58),pow(h,.53)),day);
        float n=.54*noise(q*.87)+.33*noise(q*1.9)+.13*noise(q*5.);
        float clouds=smoothstep(.44,.63,n)*smoothstep(.03,.15,h);
        col=mix(col,mix(vec3(.216,.213,.29)+crest*vec3(.32,.145,.08),vec3(.76,.811,.79),day),clouds*.49);
        col+=vec3(1.,.65,.27)*pow(max(0.,facing),95.)*.47;
        col+=smoothstep(.99932,.99953,facing)*vec3(1.,.69,.45);
        gl_FragColor=vec4(col,1.);
        #include <colorspace_fragment>
      }`,
  })
  const obj = new T.Mesh(new T.SphereGeometry(3500, 20, 14), shader)
  obj.renderOrder = -1
  return obj
}

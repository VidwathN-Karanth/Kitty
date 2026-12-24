import { useEffect, useRef, useState } from 'react'
import { motion, type Transition } from 'framer-motion'

// The Glass theme's panel: liquid glass behind the island's content (like iOS and macOS 26).
// CSS can't see other windows, so a live picture of the screen (see glass:start in main.js) is the backdrop and a small
// shader turns it into glass: softly frosted in the middle, and a rounded edge that bends, sharpens and brightens what
// lies behind it. It only redraws when the screen behind changed or the island is changing size.
// Island, window and screen share the same centre line, so the picture lines up by itself while the island resizes.
const W = 720, H = 360 // Kitty's window (main.js)
const BLEED = 40       // extra picture around it, so blur and bending have something to use at the borders
const FULL = { w: W + 2 * BLEED, h: H + 2 * BLEED }

const VERT = `#version 300 es
in vec2 a; void main() { gl_Position = vec4(a, 0., 1.); }`
const FRAG = `#version 300 es
precision highp float;
uniform sampler2D sharp, soft;
uniform vec2 size;            // the island, in CSS pixels
uniform float radius, dpr;
out vec4 color;
const vec2 WIN = vec2(${W}., ${H}.), FULL = vec2(${FULL.w}., ${FULL.h}.);
const vec3 LUMA = vec3(.2126, .7152, .0722);
vec2 uv(vec2 p) { return (p + ${BLEED}.) / FULL; }
// distance to the outline (negative inside); the top is the screen's edge, so the shape just runs on up there
float outline(vec2 p) { vec2 q = vec2(abs(p.x - WIN.x / 2.) - size.x / 2., p.y - size.y) + radius; return length(max(q, 0.)) + min(max(q.x, q.y), 0.) - radius; }
void main() {
  vec2 p = vec2(gl_FragCoord.x, WIN.y * dpr - gl_FragCoord.y) / dpr;
  float d = outline(p);
  vec2 n = vec2(outline(p + vec2(.5, 0.)) - outline(p - vec2(.5, 0.)), outline(p + vec2(0., .5)) - outline(p - vec2(0., .5)));
  n /= max(length(n), .001);
  float bevel = min(26., size.y * .42);                        // how far in the rounded edge reaches
  float top = smoothstep(2., min(40., size.y), p.y);           // it eases out towards the top of the screen
  float t = d < 0. ? clamp(1. + d / bevel, 0., 1.) * top : 0.; // 0 on the flat part, 1 at the rim
  float bend = (1. - sqrt(1. - t * t * .98)) * bevel * 1.9;    // a dome's slope: gentle first, steep at the very edge
  vec2 q = p - n * bend;
  // the flat part is frosted; at the edge the glass is clear, and splits colours a little
  vec3 frost = texture(soft, uv(q)).rgb;
  vec3 clear = vec3(texture(sharp, uv(q + n * bend * .035)).r, texture(sharp, uv(q)).g, texture(sharp, uv(q - n * bend * .035)).b);
  vec3 c = mix(frost, clear, smoothstep(.3, .9, t) * .85);
  c = max(mix(vec3(dot(c, LUMA)), c, 1.55), 0.);
  // smoked only where it is bright behind, so white text stays readable and colours stay alive
  float l = dot(c, LUMA), cap = mix(CAP, .62, t * t * t);
  c *= cap * (1. - exp(-l * 1.25 / cap)) / max(l, .001);
  c = c * vec3(.95, .97, 1.03) + .022 + .03 * (1. - smoothstep(0., size.y, p.y));
  // light: a thin bright line where the edge faces it (top left) and where it leaves again (bottom right)
  float facing = abs(dot(n, normalize(vec2(.8, .6))));
  float line = smoothstep(1.7, .3, -d) * top;
  c += line * (.14 + .7 * pow(facing, 4.));
  c += pow(t, 4.) * .16 * facing * facing;
  c *= 1. - .04 * smoothstep(0., .4, t) * smoothstep(.9, .4, t); // a soft inner shade gives it thickness
  c += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - .5) / 170.; // no bands on smooth wallpapers
  color = vec4(c, 1.);
}`.replace('CAP', '.31') // the brightest the flat part gets (0-1)

function shader(view: HTMLCanvasElement) {
  const gl = view.getContext('webgl2', { alpha: false, antialias: false, powerPreference: 'low-power' })
  if (!gl) return null
  const prog = gl.createProgram()!
  for (const [type, src] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]] as const) {
    const s = gl.createShader(type)!
    gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(prog, s)
  }
  gl.linkProgram(prog)
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) { console.log('[glass]', gl.getProgramInfoLog(prog)); return null }
  gl.useProgram(prog)
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
  const at = (n: string) => gl.getUniformLocation(prog, n)
  const size = at('size'), radius = at('radius'), dpr = at('dpr')
  ;['sharp', 'soft'].forEach((n, i) => {
    gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, gl.createTexture())
    for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.uniform1i(at(n), i)
  })
  return {
    pictures: (...pics: HTMLCanvasElement[]) => pics.forEach((c, i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, c) }),
    paint: (w: number, h: number, r: number) => {
      const k = window.devicePixelRatio
      if (view.width !== Math.round(W * k)) { view.width = Math.round(W * k); view.height = Math.round(H * k); gl.viewport(0, 0, view.width, view.height) }
      const x = Math.max(0, Math.floor((W / 2 - w / 2 - 15) * k)), y = Math.ceil((h + 1) * k) // only where the island is
      gl.enable(gl.SCISSOR_TEST); gl.scissor(x, view.height - y, view.width - 2 * x, y)
      gl.uniform2f(size, w, h); gl.uniform1f(radius, r); gl.uniform1f(dpr, k)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
    },
  }
}

const canvas = (w: number, h: number) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c }
const pen = (c: HTMLCanvasElement) => c.getContext('2d', { willReadFrequently: true })! // small enough for the CPU, no GPU round trips

export default function Glass({ open, away, paused, spring }: { open: boolean; away: boolean; paused: boolean; spring: Transition }) {
  const box = useRef<HTMLDivElement>(null)
  const view = useRef<HTMLCanvasElement>(null)
  const [live, setLive] = useState(false)
  const [take, setTake] = useState(0) // a new canvas each time the graphics driver restarts and wipes the old one
  const now = useRef({ open, away, draw: () => {}, rate: () => {} })
  now.current.open = open; now.current.away = away

  useEffect(() => {
    if (paused) return
    let stop = false, stream: MediaStream | null = null, retry = 0, hold = false, lastDraw = 0, late = 0, ready = false
    const video = document.createElement('video')
    video.muted = true
    const sharp = canvas(FULL.w / 2, FULL.h / 2), soft = canvas(FULL.w / 4, FULL.h / 4)
    const gl = shader(view.current!)
    view.current!.addEventListener('webglcontextlost', () => { if (!stop) setTake((n) => n + 1) })

    const paint = () => {
      const el = box.current
      if (ready && gl && el) gl.paint(el.offsetWidth, el.offsetHeight, parseFloat(getComputedStyle(el).getPropertyValue('--r')) || 16)
    }
    const draw = () => {
      if (stop || hold || !gl || !video.videoWidth) return
      lastDraw = performance.now()
      const k = video.videoWidth / window.screen.width, a = pen(sharp), b = pen(soft)
      a.setTransform(0.5, 0, 0, 0.5, 0, 0)
      a.drawImage(video, ((window.screen.width - FULL.w) / 2) * k, 0, FULL.w * k, (H + BLEED) * k, 0, BLEED, FULL.w, H + BLEED)
      // nothing exists above the screen: mirror the top edge, or the blur would fade out there
      a.scale(1, -1); a.drawImage(sharp, 0, BLEED / 2, sharp.width, BLEED / 2, 0, -BLEED, FULL.w, BLEED)
      b.filter = 'blur(4px)'
      b.drawImage(sharp, 0, 0, soft.width, soft.height)
      gl.pictures(sharp, soft); ready = true
      paint()
    }
    // new pictures only arrive when something on the screen changed; the small closed island needs fewer of them
    const frame = () => {
      if (stop) return
      video.requestVideoFrameCallback(frame)
      if (now.current.away) return
      const wait = (now.current.open ? 32 : 60) - (performance.now() - lastDraw)
      clearTimeout(late)
      if (wait <= 0) draw()
      else late = window.setTimeout(draw, wait) // the last change always gets drawn
    }
    // closed fewer pictures are needed, hidden hardly any. The size has to be asked for again each time, or the capture falls back to
    // the whole screen's resolution and every copy takes 30 ms instead of 1.
    let size = { width: 720, height: 450 } // the screen's own shape, set on every start: another monitor can have another one
    const rate = () => { stream?.getVideoTracks()[0]?.applyConstraints({ ...size, resizeMode: 'crop-and-scale', frameRate: now.current.away ? 2 : now.current.open ? 30 : 15 } as MediaTrackConstraints).catch(() => {}) }
    const end = () => { stream?.getTracks().forEach((t) => { t.onended = null; t.stop() }); stream = null }
    const start = async () => {
      clearTimeout(retry); end()
      size = { width: 720, height: Math.round((720 * window.screen.height) / window.screen.width) }
      try {
        if (!gl || await window.kitty.lowPower()) return // no graphics acceleration: the plain translucent panel
        const id = await window.kitty.glassStart()
        if (!id || stop) return
        const s = await navigator.mediaDevices.getUserMedia({ audio: false, video: { mandatory: { chromeMediaSource: 'desktop', chromeMediaSourceId: id, maxWidth: size.width, maxHeight: size.height, maxFrameRate: 30 } } as MediaTrackConstraints })
        if (stop) return s.getTracks().forEach((t) => t.stop())
        stream = s
        s.getVideoTracks()[0].onended = again // the screen went away (locked, sleep, display unplugged)
        video.srcObject = s
        await video.play()
        video.requestVideoFrameCallback(() => { if (stop) return; draw(); setLive(true); frame(); rate() })
      } catch (e) { console.log('[glass]', String(e)); again() }
    }
    const again = () => { if (stop) return; setLive(false); clearTimeout(retry); retry = window.setTimeout(start, 3000) }

    now.current.draw = draw; now.current.rate = rate
    start()
    const grow = new ResizeObserver(paint) // the edge has to follow the island while it opens and closes
    grow.observe(box.current!)
    const offHold = window.kitty.onGlassHold((on) => { hold = on })
    const offRestart = window.kitty.onGlassRestart(() => { clearTimeout(retry); retry = window.setTimeout(start, 600) })
    return () => { stop = true; clearTimeout(retry); clearTimeout(late); grow.disconnect(); offHold(); offRestart(); end(); video.srcObject = null; window.kitty.glassStop(); setLive(false) }
  }, [paused, take])

  useEffect(() => { now.current.rate(); if (!away) now.current.draw() }, [away, open])

  return (
    <motion.div ref={box} className={'glass' + (live ? ' live' : '')} aria-hidden initial={false} animate={{ ['--r' as string]: open ? '34px' : '16px' }} transition={spring}>
      <i className="gl-shadow" />
      <div className="gl-body"><canvas key={take} ref={view} /></div>
      <i className="gl-rim" />
    </motion.div>
  )
}

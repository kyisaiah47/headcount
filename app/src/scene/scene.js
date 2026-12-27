const clamp = (v) => Math.min(1, Math.max(0, v))
const mix = (a, b, t) => a + (b - a) * t
const ease = (v) => ((v = clamp(v)), v * v * (3 - 2 * v))
const { sin, PI } = Math
const places = Array.from({ length: 8 }, (_, i) => i + 1)
const heights = [171, 188, 168, 181, 185, 173, 189, 175]
const doorX = 1142
const step = 0.48
const names = [
  'sky',
  'school',
  'ground',
  'body',
  'seat',
  'wheel',
  'door',
  'driver',
  'letter',
  ...places.flatMap((i) => ['stand' + i, 'walk' + i, 'sit' + i, 'step' + i]),
]

export async function createScene(host, { reducedMotion = false } = {}) {
  const images = {}
  await Promise.all(
    names.map(async (name) => {
      const img = new Image()
      img.src = new URL(`./assets/${name}.webp`, import.meta.url).href
      await img.decode()
      images[name] = img
    }),
  )
  const canvas = document.createElement('canvas')
  canvas.style.cssText = 'display:block;width:100%;height:100%;touch-action:manipulation'
  host.append(canvas)
  const c = canvas.getContext('2d')
  const background = document.createElement('canvas')
  const motion = matchMedia('(prefers-reduced-motion: reduce)')
  const quiet = () => reducedMotion || motion.matches
  const kids = places.map((place, i) => ({
    place,
    i,
    stage: 'waiting',
    paid: 0,
    p: 0,
    target: 0,
    delay: 0,
    mail: 0,
    returning: false,
    arrived: -10,
    refund: -10,
    from: 0,
    fade: 1,
  }))
  let width,
    height,
    s,
    ox,
    oy,
    portrait,
    time = 0,
    last,
    frame,
    dead = false
  let phase = 'parked',
    door = 0,
    leaving = 0,
    busX = 0,
    bounce = 0,
    impulse = -10
  const picks = new Set()
  let special = [],
    hit = [],
    seats = [],
    anchors = []
  function resize() {
    width = Math.max(1, host.clientWidth)
    height = Math.max(1, host.clientHeight)
    const ratio = Math.min(2, window.devicePixelRatio || 1)
    canvas.width = background.width = Math.round(width * ratio)
    canvas.height = background.height = Math.round(height * ratio)
    s = Math.min(width / 1328, height / 810)
    portrait = height > width * 1.22
    ox = width / 2 - 720 * s
    oy = height * (portrait ? 0.42 : 0.5) - 405 * s
    const g = background.getContext('2d')
    g.scale(ratio, ratio)
    const horizon = oy + 510 * s
    const skyWidth = Math.max(width, horizon * 1.74)
    g.drawImage(images.sky, (width - skyWidth) * 0.46, 0, skyWidth, horizon * 1.12)
    g.globalAlpha = 0.9
    g.drawImage(images.school, ox + 145 * s, oy + 125 * s, 1020 * s, 387 * s)
    g.globalAlpha = 1
    const paving = Math.max(width, (height - horizon) * 2.3)
    g.drawImage(images.ground, (width - paving) * 0.48, horizon, paving, height - horizon)
    c.setTransform(ratio * s, 0, 0, ratio * s, ratio * ox, ratio * oy)
    draw()
  }
  function sprite(name, x, y, h, w, flip = false, angle = 0, alpha = 1) {
    const im = images[name]
    w ??= (h * im.width) / im.height
    c.save()
    c.translate(x, y)
    c.rotate(angle)
    if (flip) c.scale(-1, 1)
    c.globalAlpha *= clamp(alpha)
    c.drawImage(im, -w / 2, -h, w, h)
    c.restore()
    return w
  }
  function hinged(im, x, y, w, h, px, py, a) {
    c.save()
    c.beginPath()
    c.rect(0, 0, 200, 240)
    c.rect(x, y, w, h)
    c.clip('evenodd')
    c.drawImage(im, 0, 0, 200, 240)
    c.restore()
    c.save()
    c.translate(px, py)
    c.rotate(a)
    c.translate(-px, -py)
    clip(x - 1, y - 1, w + 2, h + 2)
    c.drawImage(im, 0, 0, 200, 240)
    c.restore()
  }
  function shade(x, y, w, h, opacity) {
    c.save()
    c.translate(x, y)
    c.scale(w, h)
    let gradient = c.createRadialGradient(0, 0, 0, 0, 0, 1)
    gradient.addColorStop(0, 'rgba(65,47,41,' + opacity + ')')
    gradient.addColorStop(1, 'rgba(65,47,41,0)')
    c.fillStyle = gradient
    c.fillRect(-1, -1, 2, 2)
    c.restore()
  }
  function clip(x, y, w, h) {
    c.beginPath()
    c.rect(x, y, w, h)
    c.clip()
  }
  function home(i) {
    if (portrait) {
      const depth = Math.min(1, ((height / s) * 0.46 - 240) / 700)
      return [
        200 + (i % 4) * 289 + (i >= 4 ? 102 : 0),
        630 + depth * (295 + Math.floor(i / 4) * 362 + (i % 2) * 30),
        heights[i] * 1.65 * depth,
      ]
    }
    return [197 + i * 118, 674 + [17, -7, 27, 2, 23, -9, 19, 4][i], heights[i]]
  }
  function seatX(i) {
    return 226 + i * 112 + busX
  }
  function rect(x, y, w, h) {
    return { x: ox + x * s, y: oy + y * s, width: w * s, height: h * s }
  }
  function envelope(x, y, a = 0, opacity = 1, size = 34) {
    sprite('letter', x, y + size / 3, size * 0.67, size, false, a, opacity)
  }
  function mailPath(k, t, alpha = 1) {
    let [x, y, h] = home(k.i)
    const u = ease(t),
      arc = sin(u * PI)
    envelope(
      mix(x + h * ([1, 3, 6].includes(k.i) ? -0.105 : 0.105), doorX + 29 + busX, u),
      mix(y - h * 0.46, 362 + bounce, u) - 118 * arc + (quiet() ? 0 : sin(time * 6 + k.i) * 3),
      quiet() ? 0 : 0.16 * sin(t * 18 + time * 4),
      alpha,
      38 + arc * 9,
    )
  }
  // Progress follows one reversible route. The doorway is the only crossing
  // between the pavement and the aisle behind the lower body panel.
  function child(k, p, alpha = 1) {
    const { i, place } = k
    const [hx, hy, hh] = home(i)
    const seated = p === 1,
      walk = p > 0 && !seated && p !== step
    const idle = quiet() ? 0 : sin(time * (1.65 + i * 0.09) + i * 3.7)
    const stride = sin(p * PI * 12.5)
    const settle = quiet() ? 0 : clamp((time - k.arrived) / 0.42)
    let x = hx,
      y = hy,
      h = hh,
      angle = 0,
      flip = false
    if (p <= step) {
      const u = ease(p / step)
      x = mix(hx, doorX, ease(p / 0.385))
      y = mix(hy, 638, ease(p / 0.38)) - 66 * ease((p - 0.38) / 0.1)
      h = mix(hh, 151, u)
      shade(x + 52, y + 4, h * 0.72, 11, 0.31 * (1 - ease((p - 0.36) / 0.12)))
      shade(x, y, h * 0.25, 7, 0.44 * (1 - ease((p - 0.36) / 0.12)))
      if (p > 0.38) {
        shade(x - 27, y + 1, 24, 4, 0.46 * ease((p - 0.38) / 0.1))
      }
      if (!p) {
        flip = [1, 3, 6].includes(i)
        angle = idle * 0.019 + (quiet() ? 0 : Math.pow(Math.max(0, sin(time * 0.86 + i * 4)), 8) * 0.045)
      }
    } else {
      const up = ease((p - step) / 0.14)
      x = mix(doorX, seatX(i), ease((p - 0.59) / 0.41)) + busX * (1 - ease((p - 0.59) / 0.41))
      y = mix(572, 463, up) + bounce
      h = mix(151, 147, up)
      flip = k.target > p
      if (seated) {
        y = 447 + bounce + sin(PI * settle) * 5
        h = 126 + (heights[i] - 179) * 0.39
        angle = -0.015 * idle
      }
    }
    if (walk) {
      flip = p <= step ? k.target < p : flip
      y -= Math.abs(stride) * 5
      angle = (flip ? -1 : 1) * (0.055 + 0.025 * stride)
    }
    if (!p && k.target > 0 && !quiet() && k.delay < 0.12)
      angle += 0.08 * ease(1 - k.delay / 0.12) * (flip ? -1 : 1)
    const pose = seated ? 'sit' : p === step ? 'step' : walk ? 'walk' : 'stand'
    c.save()
    c.globalAlpha *= alpha
    if (p > step && p < 0.62) clip(1102 + busX, 302 + bounce, 80, 278)
    if (p >= 0.62) clip(144 + busX, 303 + bounce, 1033, 133)
    const im = images[pose + place],
      w = (h * im.width) / im.height
    c.save()
    c.translate(x, y)
    c.rotate(angle)
    if (flip) c.scale(-1, 1)
    c.translate(-w / 2, -h)
    c.scale(w / 200, h / 240)
    const wave = clamp((time - k.arrived - 0.12) / 0.62)
    if (seated && wave > 0 && wave < 1 && !quiet()) {
      // Pivot the waving hand about the cuff, keeping the elbow planted.
      const wrist = [145, 134, 146, 131, 144, 141, 145, 139][i]
      const base = [94, 91, 86, 89, 85, 86, 84, 81][i]
      hinged(im, wrist - 18, base - 49, 44, 49, wrist, base, 0.23 * sin(wave * 2 * PI))
    } else if (walk) {
      const lag = sin(p * PI * 12.5 - 1.1)
      c.save()
      clip(0, 0, 200, 153)
      hinged(im, [49, 29, 39, 29, 42, 23, 37, 14][i], 64, 40, 62, 78, 72, 0.048 * lag)
      c.restore()
      // Narrow the stride through passing position, keeping the hip fixed.
      for (let j = 0; j < 15; j++) {
        const start = 153 + j * 5.8
        const span = 200 - 118 * (1 - Math.abs(stride)) * (j / 14)
        c.drawImage(
          im,
          0,
          (start / 240) * im.height,
          im.width,
          (5.8 / 240) * im.height,
          100 - span / 2,
          start,
          span,
          6.3,
        )
      }
    } else if (!p && i === 6 && !quiet()) {
      // A quick glance at the wrist between shifts of weight.
      const glance = Math.pow(Math.max(0, sin(time * 1.15)), 5)
      hinged(im, 0, 0, 200, 69, 100, 67, 0.19 * glance)
    } else c.drawImage(im, 0, 0, 200, 240)
    c.restore()
    if (p === step) {
      c.save()
      c.translate(x + w * 0.427, y - h * 0.747)
      c.rotate(-0.14)
      c.fillStyle = '#fff4cd'
      c.fillRect(-14, -7, 28, 14)
      c.fillStyle = '#468375'
      c.fillRect(-12, -5, 24 * k.paid, 10)
      c.restore()
    }
    if (!p && k.stage === 'refunded')
      envelope(
        x + (flip ? -1 : 1) * h * 0.105,
        y - h * 0.46,
        -0.18,
        clamp((time - k.refund) * 6),
        h * 0.21,
      )
    c.restore()
    if (alpha >= 0.5) {
      const top = y - h
      anchors[place] = { x: ox + (x + sin(angle) * h) * s, y: oy + (top - 7) * s, top: oy + top * s }
      hit.push({ ...rect(x - w / 2, top, w, h), place })
    }
  }
  function draw() {
    c.save()
    c.resetTransform()
    c.drawImage(background, 0, 0)
    c.restore()
    hit = []
    const down = 255 + bounce
    const visible = quiet() ? 1 - clamp((leaving - 0.42) * 5) : 1
    c.save()
    c.globalAlpha = visible
    shade(busX + 730, 567, 716, 56, 0.48)
    for (let x of [289, 1032]) {
      shade(x + busX, 619, 104, 13, 0.58)
      c.save()
      c.translate(x + busX, 548)
      c.fillStyle = '#4c4034'
      c.beginPath()
      c.arc(0, -10, 68, 0, 2 * PI)
      c.fill()
      c.rotate(busX / 73)
      sprite('wheel', 0, 74, 148, 148)
      c.restore()
    }
    sprite('body', 720 + busX, down + 294, 294, 1300)
    const checking = kids.some((k) => k.stage === 'checking' && phase !== 'off')
    c.save()
    clip(1188 + busX, down + 43, 149, 139)
    if (checking) {
      c.save()
      clip(1188 + busX, down + 102, 149, 90)
      sprite('driver', 1260 + busX, down + 203, 146, 118)
      c.restore()
      c.save()
      clip(1188 + busX, down + 47, 149, 56)
      sprite('driver', 1199 + busX, down + 203, 146, 118, true, -0.02)
      c.restore()
    } else sprite('driver', 1260 + busX, down + 203, 146, 118)
    c.restore()
    for (let k of kids) {
      const x = seatX(k.i),
        give = quiet() ? 0 : 5 * sin(PI * clamp((time - k.arrived) / 0.42))
      sprite('seat', x, down + 189, 107 - give, 108)
      seats[k.place] = rect(x - 54, down + 80, 108, 109)
    }
    function layer(inside) {
      for (let k of kids) {
        if (k.away) continue
        if (k.fade < 1 && k.from > step === inside) child(k, k.from, 1 - k.fade)
        if (k.p > step === inside) child(k, k.p, k.fade)
      }
    }
    layer(true)
    // Repaint the chrome sill and frame over the passengers.
    c.drawImage(
      images.body,
      0,
      250,
      1718,
      159,
      70 + busX,
      down + (294 * 250) / 409,
      (1300 * 1718) / 2172,
      (294 * 159) / 409,
    )
    if (door < 1)
      sprite(
        'door',
        1099 + busX + 44 * (quiet() ? 1 : 1 - door),
        down + 294,
        242,
        88 * (quiet() ? 1 : 1 - door),
        false,
        0,
        quiet() ? 1 - door : 1,
      )
    c.restore()
    layer(false)
    for (let k of kids)
      if (k.mail > 0) mailPath(k, quiet() ? 1 : k.mail, quiet() ? k.mail : clamp(k.mail * 8))
    for (let m of special) {
      let t = (time - m.start) / 1.55
      mailPath(m.k, quiet() ? 1 : Math.min(1, t / 0.4, (1 - t) / 0.42), clamp(Math.min(t, 1 - t) * 10))
    }
  }
  function tick(now) {
    if (dead) return
    const dt = last == null ? 0 : clamp((now - last) / 100) * 0.1
    last = now
    time += dt
    const still = quiet()
    const close =
      (phase === 'parked' && kids.every((k) => k.p === 0)) ||
      (phase === 'leaving' && kids.every((k) => k.p === k.target))
    door = clamp(door + (close ? -1 : 1) * dt * 3.8)
    if (close && phase === 'leaving' && !door) leaving = Math.min(2.5, leaving + dt)
    else leaving = Math.max(0, leaving - dt * 2)
    busX = still ? 0 : Math.min(1700, 370 * Math.max(0, leaving - 0.31) ** 2)
    for (let k of kids) {
      const old = k.p
      k.delay -= dt
      if (still) k.p = k.target
      else if (k.delay <= 0 && leaving === 0) {
        const dir = Math.sign(k.target - old)
        const next = old + (dir * dt) / 1.62
        k.p = dir > 0 ? Math.min(next, k.target) : Math.max(next, k.target)
      }
      k.fade = clamp(k.fade + dt * 6)
      if ((old < step && k.p >= step) || (old > step && k.p <= step)) impulse = time
      if (old !== 1 && k.p === 1) k.arrived = time
      if (old !== 0 && !k.p && k.stage === 'refunded') k.refund = time + (still ? 0.16 : 0.04)
      let sending = ['paying', 'checking'].includes(k.stage) && phase !== 'off'
      if (k.returning && k.p > 0.46) k.mail = 0
      else if (k.returning && !k.started) {
        k.started = true
        k.mail = 1
      } else if (sending || k.returning)
        k.mail = clamp(k.mail + (sending ? 1 : -1) * dt * (still ? 6 : 1.35))
      else k.mail = 0
      if (!k.mail && k.started) {
        k.returning = false
        k.started = false
      }
    }
    special = special.filter((m) => time - m.start < 1.55)
    const age = time - impulse
    bounce = still ? 0 : 7 * sin(18 * age) * Math.exp(-5 * age) + 8 * sin(PI * clamp(leaving / 0.48))
    draw()
    frame = requestAnimationFrame(tick)
  }
  function update(state) {
    phase = state.phase
    let queue = 0
    for (const k of kids) k.away = !state.families.some((f) => f.place === k.place)
    const ordered = [...state.families].sort((a, b) =>
      phase === 'off' ? b.place - a.place : a.place - b.place,
    )
    for (let f of ordered) {
      const k = kids[f.place - 1]
      const target = phase === 'off' ? 0 : f.stage === 'seated' ? 1 : f.stage === 'part' && phase !== 'leaving' ? step : 0
      if (f.stage === 'checking' && phase !== 'off' && !k.mail && !quiet()) k.mail = 1
      if (phase !== 'off' && f.stage !== 'refunded') {
        k.returning = false
        k.started = false
      }
      if (
        (phase === 'off' || f.stage === 'refunded') &&
        !k.returning &&
        k.stage !== 'refunded' &&
        (k.target > 0 || k.mail || f.stage === 'refunded')
      ) {
        k.returning = true
        k.started = k.mail > 0
        k.mail = k.mail || 1
        k.refund = time + (quiet() ? 0.16 : 0.73)
      }
      if (target !== k.target) {
        k.delay =
          k.p === k.target ? (target > 0 && !k.p ? 0.1 : 0) + queue++ * (target === 0 ? 0.43 : 0.31) : 0
        k.from = k.p
        k.fade = quiet() ? 0 : 1
        k.target = target
      }
      k.stage = f.stage
      k.paid = clamp(f.paid)
    }
  }
  function pick(e) {
    const r = canvas.getBoundingClientRect()
    const x = ((e.clientX - r.left) * width) / r.width,
      y = ((e.clientY - r.top) * height) / r.height
    const contains = (b) => b && x >= b.x && x < b.x + b.width && y >= b.y && y < b.y + b.height
    if (quiet() && leaving > 0.62) return
    const id = hit.slice().reverse().find(contains)?.place ?? seats.findIndex(contains)
    if (id > 0) for (const fn of picks) fn(id)
  }
  const observer = new ResizeObserver(resize)
  observer.observe(host)
  canvas.addEventListener('click', pick)
  resize()
  frame = requestAnimationFrame(tick)
  return {
    update,
    sendBack(place) {
      const k = kids[place - 1]
      if (k) special.push({ k, start: time })
    },
    anchor(place) {
      return { ...anchors[place] }
    },
    seat(place) {
      return { ...seats[place] }
    },
    onPick(fn) {
      picks.add(fn)
      return () => picks.delete(fn)
    },
    destroy() {
      dead = true
      cancelAnimationFrame(frame)
      observer.disconnect()
      canvas.removeEventListener('click', pick)
      canvas.remove()
      picks.clear()
    },
  }
}

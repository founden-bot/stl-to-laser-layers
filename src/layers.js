// One geometry for the sheets, the 3D view and the file: everything is in mm, seen from above the sheet, y pointing down.
import ClipperLib from 'clipper-lib'
const { Clipper, ClipperOffset, PolyType, ClipType, PolyFillType, JoinType, EndType, PolyTree } = ClipperLib
const MICRO = 1000
const ROUND = 0.03 * MICRO

const union = (paths, fill = PolyFillType.pftNonZero) => {
  const c = new Clipper(), out = []
  c.AddPaths(paths, PolyType.ptSubject, true); c.Execute(ClipType.ctUnion, out, fill, fill)
  return out
}
const both = (type, a, b) => {
  if (!a.length) return []
  const c = new Clipper(), out = []
  c.AddPaths(a, PolyType.ptSubject, true); if (b.length) c.AddPaths(b, PolyType.ptClip, true)
  c.Execute(type, out, PolyFillType.pftNonZero, PolyFillType.pftNonZero)
  return out
}
const grow = (paths, mm) => {
  if (!paths.length) return []
  const o = new ClipperOffset(2, ROUND), out = []
  o.AddPaths(paths, JoinType.jtRound, EndType.etClosedPolygon); o.Execute(out, mm * MICRO)
  return out
}
const areaOf = (paths) => paths.reduce((s, p) => s + Clipper.Area(p), 0) / MICRO / MICRO
const mm = (path) => path.map((p) => [p.X / MICRO, p.Y / MICRO])
const clean = (paths) => Clipper.CleanPolygons(paths, 0.04 * MICRO).filter((p) => p.length > 2)

/** The model turned so that w is the direction the layers are stacked in and (u, v) lies in the sheet. */
function turned(mesh, direction, height) {
  const p = mesh.points, low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < p.length; i++) { const k = i % 3; if (p[i] < low[k]) low[k] = p[i]; if (p[i] > high[k]) high[k] = p[i] }
  const scale = height / (high[1] - low[1]), mid = low.map((v, k) => (v + high[k]) / 2), n = p.length / 3
  const u = new Float64Array(n), v = new Float64Array(n), w = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    const x = (p[i * 3] - mid[0]) * scale, y = (p[i * 3 + 1] - mid[1]) * scale, z = (p[i * 3 + 2] - mid[2]) * scale
    if (direction === 'up') { u[i] = x; v[i] = z; w[i] = y } else if (direction === 'front') { u[i] = x; v[i] = -y; w[i] = z } else { u[i] = -z; v[i] = -y; w[i] = x }
  }
  const size = high.map((h, k) => (h - low[k]) * scale)
  return { u, v, w, size, depth: size[direction === 'up' ? 1 : direction === 'front' ? 2 : 0] }
}

/** The outlines of the model at each of the given heights. */
function outlines(t, triangles, heights) {
  const cuts = heights.map(() => ({ at: new Map(), lines: [] })), first = heights[0], step = heights.length > 1 ? heights[1] - heights[0] : 1
  for (let i = 0; i < triangles.length; i += 3) {
    const a = triangles[i], b = triangles[i + 1], c = triangles[i + 2], lo = Math.min(t.w[a], t.w[b], t.w[c]), hi = Math.max(t.w[a], t.w[b], t.w[c])
    for (let k = Math.max(0, Math.ceil((lo - first) / step - 1e-6)); k < heights.length && heights[k] <= hi + 1e-9; k++) {
      const h = heights[k], cut = cuts[k]
      let from = -1, to = -1
      for (const [p, q] of [[a, b], [b, c], [c, a]]) {
        const over = t.w[p] >= h, next = t.w[q] >= h
        if (over === next) continue
        const x = Math.min(p, q), y = Math.max(p, q), key = x * 4294967296 + y
        let id = cut.at.get(key)
        if (id === undefined) {
          const s = (h - t.w[x]) / (t.w[y] - t.w[x])
          id = cut.lines.length; cut.lines.push({ X: Math.round((t.u[x] + (t.u[y] - t.u[x]) * s) * MICRO), Y: Math.round((t.v[x] + (t.v[y] - t.v[x]) * s) * MICRO), to: [], from: [] })
          cut.at.set(key, id)
        }
        if (next) to = id; else from = id
      }
      if (from >= 0 && to >= 0 && from !== to) { cut.lines[from].to.push(to); cut.lines[to].from.push(from) }
    }
  }
  return cuts.map(({ lines }) => {
    const loops = []
    // Start where a line has no beginning, so a model with a gap still gives whole outlines, closed with a straight line.
    const starts = [...lines.keys()].sort((a, b) => lines[a].from.length - lines[a].to.length - (lines[b].from.length - lines[b].to.length))
    for (const s of starts) while (lines[s].to.length) {
      const loop = []
      let at = s
      while (at !== undefined && lines[at].to.length) { loop.push({ X: lines[at].X, Y: lines[at].Y }); at = lines[at].to.pop() }
      if (at !== undefined && at !== s) loop.push({ X: lines[at].X, Y: lines[at].Y })
      if (loop.length > 2) loops.push(loop)
    }
    return loops
  })
}

function partsOf(paths) {
  const c = new Clipper(), tree = new PolyTree(), out = []
  c.AddPaths(paths, PolyType.ptSubject, true); c.Execute(ClipType.ctUnion, tree, PolyFillType.pftNonZero, PolyFillType.pftNonZero)
  const visit = (node) => {
    for (const outer of node.Childs()) {
      const holes = outer.Childs()
      out.push([outer.Contour(), ...holes.map((h) => h.Contour())])
      for (const h of holes) visit(h)
    }
  }
  visit(tree)
  return out.filter((p) => areaOf([p[0]].map((q) => (Clipper.Orientation(q) ? q : [...q].reverse()))) > 12)
}

function boxOf(path) {
  let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity
  for (const p of path) { if (p.X < a) a = p.X; if (p.X > c) c = p.X; if (p.Y < b) b = p.Y; if (p.Y > d) d = p.Y }
  return { x: a / MICRO, y: b / MICRO, w: (c - a) / MICRO, h: (d - b) / MICRO }
}

/** How far a point is inside an area: the distance to its nearest edge, or a negative number outside it. */
function inside(paths, x, y) {
  let near = Infinity, winding = 0
  for (const p of paths) for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const ax = p[j].X, ay = p[j].Y, bx = p[i].X, by = p[i].Y, dx = bx - ax, dy = by - ay
    if (ay <= y !== by <= y && x < ax + ((y - ay) / dy) * dx) winding += by > ay ? 1 : -1
    const s = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1))), ex = ax + dx * s - x, ey = ay + dy * s - y
    const d = ex * ex + ey * ey
    if (d < near) near = d
  }
  return (winding ? 1 : -1) * Math.sqrt(near) / MICRO
}
function deepest(paths, box, steps = 22) {
  let best = { d: -Infinity, x: 0, y: 0 }
  for (let i = 0; i < steps; i++) for (let j = 0; j < steps; j++) {
    const x = box.x + (box.w * (i + 0.5)) / steps, y = box.y + (box.h * (j + 0.5)) / steps, d = inside(paths, x * MICRO, y * MICRO)
    if (d > best.d) best = { d, x, y }
  }
  return best
}

const DIGITS = {
  0: [[0, 0, 6, 0, 6, 10, 0, 10, 0, 0]], 1: [[1, 2, 3.5, 0, 3.5, 10]], 2: [[0, 0, 6, 0, 6, 5, 0, 5, 0, 10, 6, 10]], 3: [[0, 0, 6, 0, 6, 10, 0, 10], [1.5, 5, 6, 5]],
  4: [[0, 0, 0, 5, 6, 5], [6, 0, 6, 10]], 5: [[6, 0, 0, 0, 0, 5, 6, 5, 6, 10, 0, 10]], 6: [[6, 0, 0, 0, 0, 10, 6, 10, 6, 5, 0, 5]], 7: [[0, 0, 6, 0, 2.5, 10]],
  8: [[0, 0, 6, 0, 6, 10, 0, 10, 0, 0], [0, 5, 6, 5]], 9: [[6, 5, 0, 5, 0, 0, 6, 0, 6, 10, 0, 10]], '-': [[0.5, 5, 4, 5]],
}
function written(text, spot) {
  const wide = text.length * 8.5 - 2.5, size = Math.min(0.6, (spot.d * 1.7) / Math.hypot(wide, 10))
  if (size < 0.12) return []
  const out = []
  let x = -wide / 2
  for (const c of text) { for (const line of DIGITS[c]) { const p = []; for (let i = 0; i < line.length; i += 2) p.push([spot.x + (x + line[i]) * size, spot.y + (line[i + 1] - 5) * size]); out.push(p) } x += 8.5 }
  return out
}

/**
 * height: the finished model in mm. thickness: the sheet in mm. direction: up, front or side.
 * hollow + wall: cut the inside away, always leaving neighbours a glue edge of at least the wall. open: no floor.
 * marks: score where the next layer goes. rod: diameter of a hole through as many layers as possible, or 0.
 */
export function makeLayers(mesh, { height, thickness, direction = 'up', hollow = false, wall = 12, open = false, marks = true, numbers = true, rod = 0 }) {
  const t = turned(mesh, direction, height), count = Math.max(2, Math.round(t.depth / thickness)), step = t.depth / count
  const heights = Array.from({ length: count }, (_, i) => -t.depth / 2 + (i + 0.5) * step)
  // Anything thinner than 1.4 mm would burn away or snap, so it is taken off here.
  const solid = outlines(t, mesh.triangles, heights).map((loops) => clean(grow(grow(clean(union(loops)), -0.7), 0.7)))
  const area = solid.map((s, i) => {
    if (!hollow) return s
    const under = i > 0 ? solid[i - 1] : open ? s : [], over = solid[i + 1] ?? []
    const hole = grow(grow(both(ClipType.ctIntersection, both(ClipType.ctIntersection, s, under), over), -wall - 1.5), 1.5)
    return hole.length ? clean(both(ClipType.ctDifference, s, hole)) : s
  })
  let pole = null
  if (rod > 0) {
    const box = boxOf(solid.flat(2))
    for (let i = 1; i < 32; i++) for (let j = 1; j < 32; j++) {
      const x = box.x + (box.w * i) / 32, y = box.y + (box.h * j) / 32
      let layers = 0, least = Infinity
      for (const a of area) { const d = a.length ? inside(a, x * MICRO, y * MICRO) - rod / 2 : -1; if (d >= 2) { layers++; least = Math.min(least, d) } }
      if (layers && (!pole || layers > pole.layers || (layers === pole.layers && least > pole.least))) pole = { x, y, layers, least }
    }
  }
  const drill = pole && Array.from({ length: 48 }, (_, i) => ({ X: Math.round((pole.x + (rod / 2) * Math.cos((i * Math.PI) / 24)) * MICRO), Y: Math.round((pole.y + (rod / 2) * Math.sin((i * Math.PI) / 24)) * MICRO) }))
  const layers = area.map((a, i) => {
    const drilled = Boolean(drill && a.length && inside(a, pole.x * MICRO, pole.y * MICRO) - rod / 2 >= 2)
    const cut = drilled ? both(ClipType.ctDifference, a, [drill]) : a, next = area[i + 1] ?? [], all = partsOf(cut)
    const parts = all.map((paths, k) => {
      const label = all.length > 1 ? `${i + 1}-${k + 1}` : `${i + 1}`, box = boxOf(paths[0]), covered = next.length ? both(ClipType.ctIntersection, paths, next) : []
      let spot = numbers && covered.length ? deepest(covered, box) : null
      if (numbers && (!spot || spot.d < 1.4)) spot = deepest(paths, box)
      return { label, outline: paths.map(mm), box, marks: marks && next.length ? score(next, paths) : [], text: numbers ? written(label, spot) : [] }
    })
    return { index: i, z: i * thickness, parts, drilled }
  })
  return { layers, thickness, count, size: { width: t.size[0], height: direction === 'up' ? count * thickness : t.size[1], depth: t.size[2] }, stack: count * thickness, pole, parts: layers.reduce((s, l) => s + l.parts.length, 0) }
}

/** The lines of the next layer that fall on this part, kept 0.5 mm away from its own cut edge. */
function score(next, part) {
  const room = grow(part, -0.5)
  if (!room.length) return []
  const c = new Clipper(), tree = new PolyTree()
  c.AddPaths(next.map((p) => [...p, p[0]]), PolyType.ptSubject, false); c.AddPaths(room, PolyType.ptClip, true)
  c.Execute(ClipType.ctIntersection, tree, PolyFillType.pftNonZero, PolyFillType.pftNonZero)
  return Clipper.OpenPathsFromPolyTree(tree).filter((p) => p.length > 1).map(mm)
}

/** Lays every part on as few sheets as it can, turning parts a quarter where that fits better. */
export function layOut(layers, sheet, gap = 2, edge = 3) {
  const parts = layers.flatMap((l) => l.parts.map((part) => ({ part, layer: l.index }))), W = sheet.width - 2 * edge + gap, H = sheet.height - 2 * edge + gap
  parts.sort((a, b) => Math.max(b.part.box.w, b.part.box.h) - Math.max(a.part.box.w, a.part.box.h) || a.layer - b.layer)
  const sheets = [], left = []
  for (const it of parts) {
    const w = it.part.box.w + gap, h = it.part.box.h + gap
    if (!((w <= W && h <= H) || (h <= W && w <= H))) { left.push(it.part.label); continue }
    let best = null
    for (let s = 0; s <= sheets.length && !best; s++) {
      if (s === sheets.length) sheets.push({ free: [{ x: 0, y: 0, w: W, h: H }], placed: [] })
      for (const f of sheets[s].free) for (const turn of [false, true]) {
        const a = turn ? h : w, b = turn ? w : h
        if (a > f.w + 1e-6 || b > f.h + 1e-6) continue
        const short = Math.min(f.w - a, f.h - b), long = Math.max(f.w - a, f.h - b)
        if (!best || short < best.short || (short === best.short && long < best.long)) best = { s, x: f.x, y: f.y, a, b, turn, short, long }
      }
    }
    const { free, placed } = sheets[best.s], used = { x: best.x, y: best.y, w: best.a, h: best.b }
    placed.push({ ...it, x: best.x + edge, y: best.y + edge, turn: best.turn })
    const rest = []
    for (const f of free) {
      if (used.x >= f.x + f.w || used.x + used.w <= f.x || used.y >= f.y + f.h || used.y + used.h <= f.y) { rest.push(f); continue }
      if (used.x > f.x) rest.push({ x: f.x, y: f.y, w: used.x - f.x, h: f.h })
      if (used.x + used.w < f.x + f.w) rest.push({ x: used.x + used.w, y: f.y, w: f.x + f.w - used.x - used.w, h: f.h })
      if (used.y > f.y) rest.push({ x: f.x, y: f.y, w: f.w, h: used.y - f.y })
      if (used.y + used.h < f.y + f.h) rest.push({ x: f.x, y: used.y + used.h, w: f.w, h: f.y + f.h - used.y - used.h })
    }
    sheets[best.s].free = rest.filter((a, i) => a.w > 4 && a.h > 4 && !rest.some((b, j) => j !== i && a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h && (j < i || a.w !== b.w || a.h !== b.h || a.x !== b.x || a.y !== b.y)))
  }
  return { sheets: sheets.map((s) => s.placed), tooLarge: left }
}

/** A placed part's point on its sheet. */
export const onSheet = (p) => ([x, y]) => (p.turn ? [p.x + (p.part.box.y + p.part.box.h - y), p.y + (x - p.part.box.x)] : [p.x + x - p.part.box.x, p.y + y - p.part.box.y])

const num = (v) => String(Math.round(v * 1000) / 1000)
const line = (points, closed) => `M${points.map(([x, y]) => `${num(x)} ${num(y)}`).join('L')}${closed ? 'Z' : ''}`

/** One sheet as SVG in real size: red is cut, blue is scored, one group per part. */
export function sheetSvg(placed, sheet, look = {}) {
  const width = look.line ?? 0.1
  const groups = placed.map((p) => {
    const at = onSheet(p), id = p.part.label, cut = p.part.outline.map((o) => line(o.map(at), true)).join(''), blue = [...p.part.marks, ...p.part.text].map((o) => line(o.map(at), false)).join('')
    return `<g id="layer-${id}" data-name="Layer ${id}"><path d="${cut}" fill="${look.fill ?? 'none'}"${look.fill ? ' fill-rule="evenodd"' : ''} stroke="#FF0000" stroke-width="${width}"/>${blue ? `<path d="${blue}" fill="none" stroke="#0000FF" stroke-width="${width}"/>` : ''}</g>`
  })
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${num(sheet.width)}mm" height="${num(sheet.height)}mm" viewBox="0 0 ${num(sheet.width)} ${num(sheet.height)}">${groups.join('')}</svg>`
}
export { areaOf, inside, MICRO }

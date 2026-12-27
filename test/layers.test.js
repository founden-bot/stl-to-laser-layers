import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ClipperLib from 'clipper-lib'
import { readModel, weld } from '../src/read.js'
import { makeLayers, layOut, sheetSvg, onSheet } from '../src/layers.js'
const files = { cactus: new URL('../examples/potted-cactus.stl', import.meta.url).pathname }
const models = Object.fromEntries(Object.entries(files).map(([k, f]) => { const b = readFileSync(f); return [k, readModel(b.buffer.slice(b.byteOffset, b.byteOffset + b.length), f)] }))
const { Clipper } = ClipperLib, { ctIntersection } = ClipperLib.ClipType
const poly = (part) => part.outline.map((o) => o.map(([x, y]) => ({ X: Math.round(x * 1000), Y: Math.round(y * 1000) })))
const area = (paths) => paths.reduce((s, p) => s + Clipper.Area(p), 0) / 1e6
const meet = (a, b) => { const c = new Clipper(), o = []; c.AddPaths(a, 0, true); c.AddPaths(b, 1, true); c.Execute(ctIntersection, o, 1, 1); return o }

const box = (w, h, d) => { const v = [[0,0,0],[w,0,0],[w,h,0],[0,h,0],[0,0,d],[w,0,d],[w,h,d],[0,h,d]], q = [[0,3,2,1],[4,5,6,7],[0,1,5,4],[2,3,7,6],[1,2,6,5],[0,4,7,3]], o = []; for (const [a,b,c,e] of q) for (const i of [a,b,c,a,c,e]) o.push(...v[i]); return weld(o, false) }

test('a box gives exact rectangles', () => {
  const L = makeLayers(box(40, 60, 20), { height: 60, thickness: 3, marks: false, numbers: false })
  assert.equal(L.count, 20); assert.equal(L.parts, 20)
  for (const l of L.layers) { assert.ok(Math.abs(area(poly(l.parts[0])) - 800) < 2, String(area(poly(l.parts[0])))); assert.ok(Math.abs(l.parts[0].box.w - 40) < 0.05 && Math.abs(l.parts[0].box.h - 20) < 0.05) }
})
for (const [name, m] of Object.entries(models)) {
  test(`${name}: layers hold the model's volume`, () => {
    let v = 0; const p = m.points, t = m.triangles
    for (let i = 0; i < t.length; i += 3) { const [a, b, c] = [t[i] * 3, t[i + 1] * 3, t[i + 2] * 3]; v += (p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) - p[a + 1] * (p[b] * p[c + 2] - p[b + 2] * p[c]) + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c])) / 6 }
    let lo = Infinity, hi = -Infinity; for (let i = 1; i < p.length; i += 3) { lo = Math.min(lo, p[i]); hi = Math.max(hi, p[i]) }
    const real = Math.abs(v) * (150 / (hi - lo)) ** 3
    const made = ['up', 'front', 'side'].map((direction) => { const L = makeLayers(m, { height: 150, thickness: 3, direction }); return L.layers.reduce((s, l) => s + l.parts.reduce((q, x) => q + area(poly(x)), 0), 0) * 3 * (L.count * 3 === L.stack ? 1 : 1) })
    console.log(name, (real / 1000).toFixed(0), 'cm3; layers', made.map((x) => ((x / real) * 100).toFixed(1) + '%').join(' '))
    for (const x of made) assert.ok(Math.abs(x / real - 1) < 0.06)
  })
  test(`${name}: sheets hold every part once, none overlap, numbers and marks stay on their part`, () => {
    const L = makeLayers(m, { height: 180, thickness: 3 }), sheet = { width: 400, height: 300 }, S = layOut(L.layers, sheet), seen = new Set()
    assert.equal(S.tooLarge.length, 0)
    for (const placed of S.sheets) placed.forEach((p, i) => {
      assert.ok(!seen.has(p.part.label)); seen.add(p.part.label)
      const at = onSheet(p), all = p.part.outline.flat().map(at)
      for (const [x, y] of all) assert.ok(x > 2.9 && y > 2.9 && x < 397.1 && y < 297.1)
      const w = p.turn ? p.part.box.h : p.part.box.w, h = p.turn ? p.part.box.w : p.part.box.h
      for (const q of placed.slice(i + 1)) { const a = q.turn ? q.part.box.h : q.part.box.w, b = q.turn ? q.part.box.w : q.part.box.h; assert.ok(p.x + w <= q.x - 1.9 || q.x + a <= p.x - 1.9 || p.y + h <= q.y - 1.9 || q.y + b <= p.y - 1.9) }
      const own = poly(p.part)
      for (const [x, y] of [...p.part.marks, ...p.part.text].flat()) assert.notEqual(own.reduce((s, o) => s + Clipper.PointInPolygon({ X: x * 1000, Y: y * 1000 }, o) * (Clipper.Orientation(o) ? 1 : -1), 0), 0)
    })
    assert.equal(seen.size, L.parts)
    assert.equal((sheetSvg(S.sheets[0], sheet).match(/<g /g) ?? []).length, S.sheets[0].length)
  })
  test(`${name}: hollow layers still have something to glue to`, () => {
    const L = makeLayers(m, { height: 180, thickness: 3, hollow: true, wall: 10 }), full = makeLayers(m, { height: 180, thickness: 3 })
    for (let i = 0; i + 1 < L.count; i++) {
      const a = L.layers[i].parts.flatMap(poly), b = L.layers[i + 1].parts.flatMap(poly), c = full.layers[i].parts.flatMap(poly), d = full.layers[i + 1].parts.flatMap(poly)
      const band = area(meet(c, d)); if (band < 60) continue
      assert.ok(area(meet(a, b)) >= Math.min(band * 0.5, 250), `${i}: ${area(meet(a, b))} of ${band}`)
    }
  })
}

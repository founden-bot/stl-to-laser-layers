// Reads STL, OBJ and plain GLB. Result: { points: Float32Array (x,y,z, y up), triangles: Uint32Array }, corners joined.
export class ModelError extends Error { constructor(code) { super(code); this.code = code } }

export function readModel(buffer, name) {
  const bytes = new Uint8Array(buffer)
  const kind = name.toLowerCase().split('.').pop()
  if (kind === 'stl') return weld(readStl(bytes), true)
  if (kind === 'obj') return weld(readObj(new TextDecoder().decode(bytes)), false)
  if (kind === 'glb') return weld(readGlb(bytes), false)
  throw new ModelError('format')
}

function readStl(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const count = bytes.length >= 84 ? view.getUint32(80, true) : 0
  const out = []
  if (count > 0 && bytes.length >= 84 + count * 50) {
    for (let i = 0; i < count; i++) for (let k = 0; k < 9; k++) out.push(view.getFloat32(84 + i * 50 + 12 + k * 4, true))
    return out
  }
  for (const m of new TextDecoder().decode(bytes).matchAll(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/g)) out.push(+m[1], +m[2], +m[3])
  return out
}

function readObj(text) {
  const at = [], out = []
  for (const line of text.split('\n')) {
    const w = line.trim().split(/\s+/)
    if (w[0] === 'v') at.push(+w[1], +w[2], +w[3])
    else if (w[0] === 'f') {
      const ids = w.slice(1).map((s) => { const n = parseInt(s, 10); return n < 0 ? at.length / 3 + n : n - 1 })
      for (let i = 2; i < ids.length; i++) for (const v of [ids[0], ids[i - 1], ids[i]]) out.push(at[v * 3], at[v * 3 + 1], at[v * 3 + 2])
    }
  }
  return out
}

const PARTS = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }
const TYPES = { 5120: [Int8Array, 127], 5121: [Uint8Array, 255], 5122: [Int16Array, 32767], 5123: [Uint16Array, 65535], 5125: [Uint32Array, 1], 5126: [Float32Array, 1] }

function readGlb(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (bytes.length < 20 || view.getUint32(0, true) !== 0x46546c67) throw new ModelError('format')
  let at = 12, json, bin
  while (at + 8 <= bytes.length) {
    const size = view.getUint32(at, true), type = view.getUint32(at + 4, true), part = bytes.subarray(at + 8, at + 8 + size)
    if (type === 0x4e4f534a) json = JSON.parse(new TextDecoder().decode(part)); else if (type === 0x004e4942) bin = part
    at += 8 + size
  }
  const need = json?.extensionsRequired ?? []
  if (!json || !bin || need.some((n) => /draco|meshopt/i.test(n))) throw new ModelError('packed')
  const read = (index) => {
    const a = json.accessors[index], v = json.bufferViews[a.bufferView], n = PARTS[a.type], [Kind, full] = TYPES[a.componentType]
    const size = Kind.BYTES_PER_ELEMENT, step = v.byteStride || n * size, start = (v.byteOffset || 0) + (a.byteOffset || 0)
    const data = new DataView(bin.buffer, bin.byteOffset, bin.byteLength), out = new Float64Array(a.count * n)
    const get = { 5120: 'getInt8', 5121: 'getUint8', 5122: 'getInt16', 5123: 'getUint16', 5125: 'getUint32', 5126: 'getFloat32' }[a.componentType]
    for (let i = 0; i < a.count; i++) for (let k = 0; k < n; k++) { const q = data[get](start + i * step + k * size, true); out[i * n + k] = a.normalized ? q / full : q }
    return out
  }
  const out = []
  const visit = (id, parent) => {
    const node = json.nodes[id], m = times(parent, node.matrix ?? compose(node))
    if (node.mesh !== undefined) for (const p of json.meshes[node.mesh].primitives) {
      if ((p.mode ?? 4) !== 4 || p.attributes.POSITION === undefined) continue
      const xyz = read(p.attributes.POSITION), ids = p.indices === undefined ? null : read(p.indices), n = ids ? ids.length : xyz.length / 3
      for (let i = 0; i < n; i++) {
        const v = (ids ? ids[i] : i) * 3, x = xyz[v], y = xyz[v + 1], z = xyz[v + 2]
        out.push(m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14])
      }
    }
    for (const c of node.children ?? []) visit(c, m)
  }
  const one = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
  for (const id of json.scenes?.[json.scene ?? 0]?.nodes ?? json.nodes.map((_, i) => i)) visit(id, one)
  return out
}

function compose({ translation: t = [0, 0, 0], rotation: [x, y, z, w] = [0, 0, 0, 1], scale: s = [1, 1, 1] }) {
  return [
    (1 - 2 * (y * y + z * z)) * s[0], 2 * (x * y + z * w) * s[0], 2 * (x * z - y * w) * s[0], 0,
    2 * (x * y - z * w) * s[1], (1 - 2 * (x * x + z * z)) * s[1], 2 * (y * z + x * w) * s[1], 0,
    2 * (x * z + y * w) * s[2], 2 * (y * z - x * w) * s[2], (1 - 2 * (x * x + y * y)) * s[2], 0, ...t, 1]
}
function times(a, b) {
  const o = new Array(16)
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3]
  return o
}

export function weld(corners, zUp) {
  let least = Infinity, most = -Infinity
  for (const v of corners) { if (!Number.isFinite(v)) throw new ModelError('empty'); if (v < least) least = v; if (v > most) most = v }
  if (corners.length < 36) throw new ModelError('empty')
  const grid = (most - least) * 1e-6 || 1e-9
  const seen = new Map(), points = [], triangles = []
  const id = (i) => {
    const x = corners[i], a = corners[i + 1], b = corners[i + 2], y = zUp ? b : a, z = zUp ? -a : b
    const key = `${Math.round(x / grid)} ${Math.round(y / grid)} ${Math.round(z / grid)}`
    let n = seen.get(key)
    if (n === undefined) { n = points.length / 3; seen.set(key, n); points.push(x, y, z) }
    return n
  }
  for (let i = 0; i + 8 < corners.length; i += 9) {
    const a = id(i), b = id(i + 3), c = id(i + 6)
    if (a !== b && b !== c && a !== c) triangles.push(a, b, c)
  }
  if (triangles.length < 12) throw new ModelError('empty')
  return { points: new Float32Array(points), triangles: new Uint32Array(triangles) }
}

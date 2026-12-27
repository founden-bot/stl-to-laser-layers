#!/usr/bin/env node
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, extname, join } from 'node:path'
import { parseArgs } from 'node:util'
import { layOut, makeLayers, ModelError, readModel, sheetSvg } from './index.js'

const HELP = `stl-to-laser-layers: a 3D model becomes flat layers to cut, stack and glue.

  node src/cli.js <model.stl|.obj|.glb> [options]

  --height <mm>       height of the finished model (150)
  --thickness <mm>    how thick your material really is (3)
  --sheet <w>x<h>     your sheet in mm (300x300)
  --direction <way>   up, front or side: which way the layers run (up)
  --hollow <mm>       leave the inside out, with walls this wide
  --open              with --hollow: leave the bottom open too, for a light
  --rod <mm>          a hole for a rod that keeps the stack straight
  --no-marks          leave out the outline that shows where the next layer goes
  --no-numbers        leave out the layer numbers
  --out <folder>      where the SVG files go (the model's name)
`
const SAY = { format: 'This file cannot be read. Use an STL, OBJ or GLB file.', packed: 'This GLB is compressed. Save it without compression, or use STL.', empty: 'No 3D shape was found in this file.' }
const number = (text, name, low, high) => { const n = Number(text); if (!(n >= low && n <= high)) throw new Error(`--${name} is a number from ${low} to ${high}.`); return n }

try {
  const { values: v, positionals: [file] } = parseArgs({ allowPositionals: true, options: { height: { type: 'string', default: '150' }, thickness: { type: 'string', default: '3' }, sheet: { type: 'string', default: '300x300' }, direction: { type: 'string', default: 'up' }, hollow: { type: 'string' }, open: { type: 'boolean' }, rod: { type: 'string' }, 'no-marks': { type: 'boolean' }, 'no-numbers': { type: 'boolean' }, out: { type: 'string' }, help: { type: 'boolean', short: 'h' } } })
  if (v.help || !file) { console.log(HELP); process.exit(v.help ? 0 : 1) }
  if (!['up', 'front', 'side'].includes(v.direction)) throw new Error('--direction is up, front or side.')
  const [width, height] = v.sheet.toLowerCase().split('x').map((n) => number(n, 'sheet', 50, 3000)), sheet = { width, height: height ?? width }
  const b = readFileSync(file), mesh = readModel(b.buffer.slice(b.byteOffset, b.byteOffset + b.length), file)
  const stack = makeLayers(mesh, { height: number(v.height, 'height', 10, 3000), thickness: number(v.thickness, 'thickness', 0.2, 50), direction: v.direction, hollow: v.hollow !== undefined, wall: v.hollow === undefined ? 12 : number(v.hollow, 'hollow', 2, 200), open: Boolean(v.open), marks: !v['no-marks'], numbers: !v['no-numbers'], rod: v.rod ? number(v.rod, 'rod', 1, 50) : 0 })
  const { sheets, tooLarge } = layOut(stack.layers, sheet)
  if (tooLarge.length) throw new Error(`Layer ${tooLarge[0].name ?? ''} is larger than your sheet. Choose a smaller --height or a larger --sheet.`.replace('  ', ' '))
  const name = basename(file, extname(file)), out = v.out ?? `${name}-layers`
  mkdirSync(out, { recursive: true })
  sheets.forEach((s, i) => writeFileSync(join(out, `${name}-${String(i + 1).padStart(2, '0')}.svg`), sheetSvg(s, sheet)))
  const s = stack.size
  console.log(`${out}/: ${stack.count} layers, ${stack.parts} parts, on ${sheets.length} sheet${sheets.length === 1 ? '' : 's'} of ${sheet.width} x ${sheet.height} mm`)
  console.log(`finished size: ${Math.round(s.width)} x ${Math.round(s.height)} x ${Math.round(s.depth)} mm (width, height, depth)`)
  if (v.rod) console.log(stack.pole ? `the rod goes through ${stack.layers.filter((l) => l.drilled).length} of ${stack.count} layers` : 'there is no room for this rod, so no hole was made')
} catch (error) {
  console.error(error instanceof ModelError ? SAY[error.code] : error.message)
  process.exit(1)
}

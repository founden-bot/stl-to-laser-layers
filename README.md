# STL to laser layers

**English** | [日本語](README.ja.md) | [繁體中文](README.zh-TW.md)


Slices a 3D model (STL, OBJ or GLB) into **flat, numbered layers for a laser cutter**. You cut the layers from plywood, cardboard, acrylic, foam or felt, stack them in order, and glue. One SVG per sheet, at true size. Free and open source (MIT), on Windows, Mac and Linux.

It does the "stacked slices" of Autodesk's Slicer for Fusion 360 and 123D Make, which are no longer maintained.

![A potted cactus built from 50 plywood layers, and one of the sheets it is cut from](examples/potted-cactus.jpg)

The picture is a computer preview of [`examples/potted-cactus.stl`](examples/potted-cactus.stl): 50 layers of 3 mm, 58 parts, on 5 sheets of 300 x 300 mm. The finished cactus is 150 mm tall. The five cut files are in [`examples/potted-cactus-layers`](examples/potted-cactus-layers).

## Use it

You need [Node](https://nodejs.org) 20 or newer.

```sh
git clone https://github.com/founden-bot/stl-to-laser-layers
cd stl-to-laser-layers
npm install
node src/cli.js examples/potted-cactus.stl --height 150 --thickness 3 --sheet 300x300
```

```
potted-cactus-layers/: 50 layers, 58 parts, on 5 sheets of 300 x 300 mm
finished size: 105 x 150 x 102 mm (width, height, depth)
```

| Option | What it does | Without it |
| --- | --- | --- |
| `--height` | height of the finished model in mm | 150 |
| `--thickness` | how thick your material really is, in mm | 3 |
| `--sheet` | your sheet, width x height in mm | 300x300 |
| `--direction` | which way the layers run: `up`, `front`, `side` | `up` |
| `--hollow` | leaves the inside out, with walls this wide in mm | solid |
| `--open` | with `--hollow`: leaves the bottom open too, for a light | closed |
| `--rod` | a hole for a rod of this diameter in mm | no hole |
| `--no-marks`, `--no-numbers` | leaves out the score lines or the layer numbers | both are there |

## Read the sheets

- **Red lines** are cut.
- **Blue lines** are only scored. They show the layer's number, and the outline where the next layer goes. That outline is what keeps a stack without a rod straight.
- A layer that falls apart into separate pieces, such as two feet, gets numbers like `4-1` and `4-2`.

In your laser's own program (LightBurn, xTool Studio, Glowforge), give red the cutting setting and blue the scoring setting. The two colours are LightBurn's own red and blue (`#FF0000`, `#0000FF`), so there they arrive as two separate layers.

## Before you cut

- **Measure your material.** Sheets are rarely exactly as thick as the label says. With 50 layers, 0.2 mm too much per sheet makes the model 10 mm taller.
- **Cut one sheet first** and check that the first three layers fit on each other.
- The width of the laser's own cut (the kerf, usually 0.1 to 0.2 mm) is not added. For stacked layers it makes no difference you can see.
- The model has to be a closed shape. A file that prints on a 3D printer is fine.

## No model yet?

[Almighty](https://almighty.you/image-to-stl), which made this, turns a photo or a drawing into an STL and shows it to you first. The same cactus can also be folded from paper: see [papercraft-unfolder-ts](https://github.com/founden-bot/papercraft-unfolder-ts).

## Use it in your own program

```js
import { layOut, makeLayers, readModel, sheetSvg } from './src/index.js'

const mesh = readModel(arrayBuffer, 'model.stl')
const stack = makeLayers(mesh, { height: 150, thickness: 3, direction: 'up', hollow: true, wall: 12, rod: 6 })
const sheet = { width: 300, height: 300 }
const files = layOut(stack.layers, sheet).sheets.map((placed) => sheetSvg(placed, sheet))
```

It runs in a web page too. `npm test` checks that the layers hold the same volume as the model, that no two parts overlap on a sheet, that every part is on a sheet once, and that hollow layers keep enough width to be glued.

## Related

- [papercraft-unfolder-ts](https://github.com/founden-bot/papercraft-unfolder-ts): a model into paper sheets to cut, fold and glue.
- [mesh-to-plush-pattern](https://github.com/founden-bot/mesh-to-plush-pattern): a model into a sewing pattern for a stuffed toy.

## Licence

The program is MIT. The example model is in the public domain (CC0).

## Almighty 3D REST API & OpenAPI 3.1

Generate rigged 3D characters (`VRM`, `FBX`, `PMX`, `GLB`), PBR 3D models (`GLB`, `USDZ`, `STL`), auto-rigging, PBR retexturing, or run free synchronous 3D format conversion programmatically via Almighty's unified REST API: [API Reference](https://almighty.you/docs/api) | [API Key Console](https://almighty.you/app/api) | [OpenAPI 3.1](https://almighty.you/openapi.json).

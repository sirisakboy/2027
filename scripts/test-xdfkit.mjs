import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function compileTs(source, filename) {
  return ts.transpileModule(source, {
    fileName: filename,
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
    },
  }).outputText
}

function asModuleUrl(source) {
  return `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`
}

const xdfkitSource = await readFile(path.join(root, 'src/lib/xdfkit.ts'), 'utf8')
const xdfkit = await import(asModuleUrl(compileTs(xdfkitSource, 'xdfkit.ts')))

const presetsSource = await readFile(path.join(root, 'src/lib/xdf-presets.ts'), 'utf8')
const presetsMod = await import(asModuleUrl(compileTs(presetsSource, 'xdf-presets.ts')))

// 1. Parse every XML XDF in public/xdf/
const xdfDir = path.join(root, 'public/xdf')
const xdfFiles = (await readdir(xdfDir)).filter((f) => f.endsWith('.xdf'))
assert.ok(xdfFiles.length >= 12, 'expected bundled XML XDF files in public/xdf')

for (const f of xdfFiles) {
  const bytes = new Uint8Array(await readFile(path.join(xdfDir, f)))
  const res = xdfkit.parseXdfBytes(bytes, f)
  assert.equal(res.ok, true, `expected ${f} to parse cleanly as XML XDF`)
  assert.ok(res.doc.objects.length > 0, `expected ${f} to contain tables/constants/flags`)
}

// 2. Verify paired Honda presets decode real values from real BINs
let verifiedMaps = 0
for (const preset of presetsMod.XDF_BIN_PRESETS) {
  const xdfBytes = new Uint8Array(await readFile(path.join(root, 'public', preset.xdfPath)))
  const parsed = xdfkit.parseXdfBytes(xdfBytes, preset.xdfName)
  assert.equal(parsed.ok, true, `preset ${preset.id} XDF must parse`)

  const binBytes = new Uint8Array(await readFile(path.join(root, 'public', preset.binPath)))
  assert.ok(binBytes.length > 0, `preset ${preset.id} BIN must be non-empty`)

  for (const obj of parsed.doc.objects) {
    const view = xdfkit.viewMap(parsed.doc, obj, binBytes)
    if (!view.note) {
      verifiedMaps++
      assert.ok(view.cells.length > 0, `${preset.id} ${obj.title} must decode cells`)
    }
  }
}
assert.ok(verifiedMaps >= 100, `expected >= 100 real decoded Honda ECU maps, got ${verifiedMaps}`)

// 3. Verify exact known values for MSX 125 SF K26-B02 (RPM breakpoints & 2D linked axis table)
const b02Xdf = xdfkit.parseXdfBytes(
  new Uint8Array(await readFile(path.join(root, 'public/xdf/38770-K26-B02.xdf'))),
  '38770-K26-B02.xdf'
)
assert.equal(b02Xdf.ok, true)
const b02Bin = new Uint8Array(
  await readFile(path.join(root, 'public/bins/stock/MSX_SF-38770-K26-B02-Original.bin'))
)
const rpmObj = b02Xdf.doc.objects.find((o) => o.title === 'RPM Breakpoints')
assert.ok(rpmObj, 'RPM Breakpoints must exist in K26-B02')
const rpmView = xdfkit.viewMap(b02Xdf.doc, rpmObj, b02Bin)
assert.equal(Math.round(rpmView.cells[0][0]), 800, 'first RPM breakpoint should be ~800 RPM')
assert.equal(Math.round(rpmView.cells[28][0]), 9250, 'last RPM breakpoint should be ~9250 RPM')

// Verify 2D fuel/ignition table resolves linked axes (29 rows x 25 cols)
const main2d = b02Xdf.doc.objects.find((o) => o.shape === '2d' && o.rows === 29 && o.cols === 25)
assert.ok(main2d, '29x25 2D map must exist in K26-B02')
const main2dView = xdfkit.viewMap(b02Xdf.doc, main2d, b02Bin)
assert.equal(main2dView.note, undefined, '29x25 map must decode cleanly')
assert.equal(main2dView.y.source, 'image', 'Y axis must resolve via linkobjid to image RPM breakpoints')
assert.equal(Math.round(main2dView.y.values[0]), 800)

// Verify XDFFLAG decoding
const flagObj = b02Xdf.doc.objects.find((o) => o.kind === 'flag')
assert.ok(flagObj, 'XDFFLAG must be parsed')
const flagView = xdfkit.viewMap(b02Xdf.doc, flagObj, b02Bin)
assert.equal(typeof flagView.flagOn, 'boolean')

// 4. Verify binary-encrypted TunerPro XDF detection (05 22 97 00)
const encBytes = new Uint8Array(
  await readFile(path.join(root, 'resources/xdf/64kb/38770-K03-H01 - Wave110i.xdf'))
)
const encRes = xdfkit.parseXdfBytes(encBytes, '38770-K03-H01 - Wave110i.xdf')
assert.equal(encRes.ok, false)
assert.equal(encRes.error.format, 'binary-encrypted')
assert.match(encRes.error.signatureHex, /^05 22 97 00/)

// 5. Verify Thai Windows-874 decoding (ported from XDFKIT-TH/app/thai.go)
const thaiXml = Buffer.from(
  `<XDFFORMAT version="1.60"><XDFHEADER><CATEGORY index="0x0" name="&#225;&#161;&#233;&#185;&#233;&#210;&#193;&#209;&#185;" /></XDFHEADER><XDFCONSTANT uniqueid="0x1"><title>&#225;&#161;&#233;&#195;&#205;&#186;&#181;&#209;&#180;</title><EMBEDDEDDATA mmedaddress="0x0" mmedelementsizebits="16" mmedtypeflags="0x02" /><MATH equation="12000000/X" /></XDFCONSTANT></XDFFORMAT>`,
  'utf8'
)
const thaiParsed = xdfkit.parseXdfBytes(new Uint8Array(thaiXml), 'thai-test.xdf')
assert.equal(thaiParsed.ok, true)
assert.equal(thaiParsed.doc.objects[0].title, 'แก้รอบตัด')
assert.equal(thaiParsed.doc.objects[0].conversion.reciprocal, true)
assert.equal(xdfkit.applyConversion(thaiParsed.doc.objects[0].conversion, 1000), 12000)

// 6. Verify 2D Calibrations Table Editor write, bulk patch, 2D interpolation, flag toggle, revert & diff
let workBin = new Uint8Array(b02Bin)
assert.equal(xdfkit.diffBinBuffers(b02Bin, workBin).changedBytes, 0)

// 6a. Single cell write + physical roundtrip (immutable defensive copy)
const origCellVal = main2dView.cells[5][5]
const targetVal = origCellVal + 1.5
const writeRes = xdfkit.writeMapCell(b02Xdf.doc, main2d, workBin, 5, 5, targetVal)
assert.equal(writeRes.changedCells, 1, 'single cell write should update 1 cell')
assert.ok(writeRes.changedBytes > 0, 'single cell write should change bytes')
assert.equal(xdfkit.diffBinBuffers(b02Bin, workBin).changedBytes, 0, 'input buffer must remain unmodified')
workBin = writeRes.bytes
const afterSingle = xdfkit.viewMap(b02Xdf.doc, main2d, workBin)
assert.ok(
  Math.abs(afterSingle.cells[5][5] - targetVal) < 0.2,
  `expected cell [5][5] near ${targetVal}, got ${afterSingle.cells[5][5]}`
)
assert.ok(xdfkit.diffBinBuffers(b02Bin, workBin).changedBytes > 0, 'working BIN should differ from stock')

// 6b. Bulk percentage operation (+5% across a 2x2 block)
const bulkCells = [
  { r: 2, c: 2 },
  { r: 2, c: 3 },
  { r: 3, c: 2 },
  { r: 3, c: 3 },
]
const beforeBulk = bulkCells.map(({ r, c }) => main2dView.cells[r][c])
const pctRes = xdfkit.writeMapCellsBulk(b02Xdf.doc, main2d, workBin, bulkCells, { kind: 'percent', value: 5 })
assert.ok(pctRes.changedCells > 0, 'bulk +5% should update cells')
workBin = pctRes.bytes
const afterPct = xdfkit.viewMap(b02Xdf.doc, main2d, workBin)
for (let i = 0; i < bulkCells.length; i++) {
  const { r, c } = bulkCells[i]
  const expected = beforeBulk[i] * 1.05
  assert.ok(
    Math.abs(afterPct.cells[r][c] - expected) <= Math.max(0.25, Math.abs(expected) * 0.02),
    `bulk +5% mismatch at [${r},${c}]`
  )
}

// 6c. 2D bilinear interpolation across a 3x3 region
const interpCells = []
for (let r = 10; r <= 12; r++) {
  for (let c = 10; c <= 12; c++) {
    interpCells.push({ r, c })
  }
}
const c00 = afterPct.cells[10][10]
const c02 = afterPct.cells[10][12]
const c20 = afterPct.cells[12][10]
const c22 = afterPct.cells[12][12]
const expectedCenter = (c00 + c02 + c20 + c22) / 4
const interpRes = xdfkit.writeMapCellsBulk(b02Xdf.doc, main2d, workBin, interpCells, { kind: 'interpolate' })
workBin = interpRes.bytes
const afterInterp = xdfkit.viewMap(b02Xdf.doc, main2d, workBin)
assert.ok(
  Math.abs(afterInterp.cells[11][11] - expectedCenter) <= 0.25,
  `bilinear center expected ~${expectedCenter}, got ${afterInterp.cells[11][11]}`
)

// 6d. Revert all edited cells back to stock
const revertRes = xdfkit.revertMapCells(
  b02Xdf.doc,
  main2d,
  b02Bin,
  workBin,
  [{ r: 5, c: 5 }, ...bulkCells, ...interpCells]
)
assert.ok(revertRes.changedCells >= 5, 'revert should restore edited cells')
workBin = revertRes.bytes
assert.equal(
  xdfkit.diffBinBuffers(b02Bin, workBin).changedBytes,
  0,
  'all edited cells should revert cleanly to stock bytes'
)

// 6e. Flag bit toggle preserves adjacent bits
const origFlagOn = flagView.flagOn
const toggled = xdfkit.writeFlagBit(b02Xdf.doc, flagObj, workBin, !origFlagOn)
assert.equal(toggled.changedCells, 1)
workBin = toggled.bytes
assert.equal(xdfkit.viewMap(b02Xdf.doc, flagObj, workBin).flagOn, !origFlagOn)
const restoredFlag = xdfkit.writeFlagBit(b02Xdf.doc, flagObj, workBin, origFlagOn)
assert.equal(restoredFlag.changedCells, 1)
workBin = restoredFlag.bytes
assert.equal(xdfkit.diffBinBuffers(b02Bin, workBin).changedBytes, 0)

console.log(
  `XDFKIT-TH parser & 2D calibration editor tests passed: ${xdfFiles.length} XML XDFs parsed, ${verifiedMaps} real Honda maps decoded across ${presetsMod.XDF_BIN_PRESETS.length} BIN+XDF pairs, 2D cell write/bulk/interpolate/flag/revert verified.`
)

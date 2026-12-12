import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function compileTypeScript(source, filename) {
  return ts.transpileModule(source, {
    fileName: filename,
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext
    }
  }).outputText
}

function asModuleUrl(source) {
  return `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`
}

const tuneSource = await readFile(path.join(root, 'src/lib/tune.ts'), 'utf8')
const tune = await import(asModuleUrl(compileTypeScript(tuneSource, 'tune.ts')))
const original = Uint8Array.from([0, 1, 2, 127, 255])
for (const style of ['limiter', 'fuel', 'ignition', 'lope', 'e85']) {
  const result = tune.applyTune(original, '38770-K03-H01.bin', style, { factor: 1.5, amount: 10 })
  assert.equal(result.changed, 0, `${style} must remain disabled until map/checksum evidence exists`)
  assert.deepEqual(result.data, original, `${style} must not alter the BIN bytes`)
  assert.notEqual(result.data, original, `${style} should return a defensive copy`)
}

const modelSource = await readFile(path.join(root, 'src/lib/ecu-models.ts'), 'utf8')
const modelModuleUrl = asModuleUrl(compileTypeScript(modelSource, 'ecu-models.ts'))
const analyzerSource = await readFile(path.join(root, 'src/lib/ecu-analyzer.ts'), 'utf8')
const analyzerJs = compileTypeScript(analyzerSource, 'ecu-analyzer.ts')
  .replace(/from ["']\.\/ecu-models["']/, `from '${modelModuleUrl}'`)
const analyzer = await import(asModuleUrl(analyzerJs))

assert.equal(analyzer.getOffsetProfileByKB(0).startOffset, 'unknown')
assert.equal(analyzer.lookupEcuDatabase('Wave').foundInDb, false, 'partial model names must not pick arbitrary ECU profiles')
assert.equal(analyzer.lookupEcuDatabase('38770-KYZ-T03').startOffset, '0x4000')
assert.equal(analyzer.lookupEcuDatabase('38770-KYZ-T03').checksumOffset, '0x7600')
const kyzImage = analyzer.analyzeBinData(new Uint8Array(49152), '38770-KYZ-T03.bin')
assert.equal(kyzImage.startOffset, '0x4000')
const unknownImage = analyzer.analyzeBinData(new Uint8Array(100), '38770-KYZ-T03.bin')
assert.equal(unknownImage.startOffset, 'unknown', 'filename candidates must not override actual image size')
assert.match(unknownImage.detectedId, /candidate/)

const catalogSource = await readFile(path.join(root, 'src/lib/rom-catalog.ts'), 'utf8')
const catalog = await import(asModuleUrl(compileTypeScript(catalogSource, 'rom-catalog.ts')))
for (const id of ['w125i_led_stock', 'w125i_16000rpm_mod']) {
  const item = catalog.ROM_CATALOG.find((candidate) => candidate.id === id)
  assert.equal(item?.availability, 'blocked', `${id} must remain blocked`)
  await assert.rejects(catalog.fetchRomBytes(item), /K73-M41|ความเข้ากันได้|ยืนยัน/)
}
for (const id of ['w110i_kww_stock', 'w125i_whale_stock']) {
  const item = catalog.ROM_CATALOG.find((candidate) => candidate.id === id)
  assert.notEqual(item?.availability, 'blocked', `${id} is available for local analysis`)
}

const appSource = await readFile(path.join(root, 'src/App.svelte'), 'utf8')
const commandSource = await readFile(path.join(root, 'src-tauri/src/commands.rs'), 'utf8')
const handlerSource = await readFile(path.join(root, 'src-tauri/src/main.rs'), 'utf8')
const dtcPanelSource = await readFile(path.join(root, 'src/components/DtcPanel.svelte'), 'utf8')
const serialSource = await readFile(path.join(root, 'src-tauri/src/serial.rs'), 'utf8')
const webSerialSource = await readFile(path.join(root, 'src/lib/web-serial.ts'), 'utf8')

assert.match(appSource, /READ · อ่านจาก ECU[\s\S]*?disabled/)
assert.match(appSource, /SAVE · บันทึก \.bin \+ \.json[\s\S]*?disabled/)
assert.doesNotMatch(appSource, /firebase|firestore|upload/i, 'ECU artifacts must remain local until an upload backend is approved')
assert.doesNotMatch(commandSource, /pub fn (read_rom|write_rom|reset_flash_count|clear_dtc)/)
assert.doesNotMatch(handlerSource, /commands::(read_rom|write_rom|reset_flash_count|clear_dtc)/)
assert.match(dtcPanelSource, /class="dtc-btn danger" disabled/)
assert.match(serialSource, /fault_request\(service == 0x73, page\)/)
assert.doesNotMatch(serialSource, /0x60|clear_dtc/i, 'no DTC-clear request is issued by the serial backend')
assert.match(webSerialSource, /window\.isSecureContext/, 'Web Serial must require a secure context')
assert.match(webSerialSource, /api\.requestPort\(\)/, 'browser port access must use the explicit browser chooser')
assert.match(webSerialSource, /baudRate: 10400/)
assert.match(webSerialSource, /setSignals\(\{ break: true \}\)/)
assert.doesNotMatch(webSerialSource, /0x60|clearDtc|clear_dtc|writeRom|write_rom/i, 'browser path must not expose destructive commands')

console.log('Safety guard tests passed: tuning inert; unverified ROM read/save disabled; local-only; writes/reset/DTC-clear absent; DTC reads response/checksum gated; browser serial requires secure context and explicit USB permission.')

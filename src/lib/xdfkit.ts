/**
 * XDFKIT-TH TypeScript Engine for REMAP V.5
 * Ported from XDFKIT-TH (xdf/read.go, xdf/equation.go, model/layout.go, app/explore.go, app/thai.go)
 *
 * Reads real TunerPro XML (.xdf) definitions and decodes real ECU binary (.bin) images
 * locally in the browser (read-only): tables (2D), curves (1D), constants (scalar), flags (bitmask),
 * linked axes, negative/custom strides, column-major layouts, IEEE floats, equations, and Thai CP874 text.
 */

export type MapShape = 'value' | '1d' | '2d' | 'flag'

export interface Conversion {
  factor: number
  offset: number
  reciprocal: boolean
  rawEquation: string
  /** Optional fallback evaluator when equation is non-linear (e.g. bitwise or multi-op) */
  customEval?: (x: number) => number
}

export interface DataLayout {
  bits: number // 8, 16, 32
  signed: boolean
  float: boolean
  endian: 'little' | 'big'
  majorStride: number // in bits; 0 means packed (equal to bits), negative = reversed
  minorStride: number // in bits; 0 means packed, negative = reversed rows
  columnMajor: boolean
}

export interface AxisDef {
  source: 'image' | 'editable' | 'ordinal'
  stored: 'absolute' | 'add' | 'subtract' | 'backwards'
  address?: number
  data?: DataLayout
  values?: number[]
  labels?: string[]
  units: string
  precision: number
  conversion: Conversion
  base: 10 | 16
  linkedUid?: string
}

export interface XdfCategory {
  id: number
  name: string
}

export interface XdfObject {
  index: number
  uid: string
  kind: 'table' | 'constant' | 'flag'
  title: string
  description: string
  categories: number[]
  categoryNames: string[]
  shape: MapShape
  rows: number
  cols: number
  address: number
  data: DataLayout
  units: string
  precision: number
  conversion: Conversion
  base: 10 | 16
  min?: number
  max?: number
  mask?: number // For XDFFLAG
  x?: AxisDef
  y?: AxisDef
}

export interface XdfDocument {
  format: 'xml'
  fileName: string
  version: string
  title: string
  description: string
  baseOffset: number
  baseOffsetSubtract: boolean
  regionStart: number
  regionSize: number
  defaultBits: number
  defaultPrecision: number
  defaultLittleEndian: boolean
  categories: XdfCategory[]
  objects: XdfObject[]
  warnings: string[]
  thaiDecodedCount: number
}

export interface XdfBinaryError {
  format: 'binary-encrypted'
  fileName: string
  signatureHex: string
  message: string
  guidance: string
}

export type XdfParseResult =
  | { ok: true; doc: XdfDocument }
  | { ok: false; error: XdfBinaryError | { format: 'invalid'; fileName: string; message: string } }

export interface AxisView {
  present: boolean
  count: number
  source: 'image' | 'editable' | 'ordinal'
  units: string
  precision: number
  address?: string
  values: (number | null)[]
  labels: string[]
  note?: string
}

export interface MapView {
  obj: XdfObject
  addressHex: string
  endAddressHex: string
  byteLength: number
  x: AxisView
  y: AxisView
  cells: (number | null)[][]
  raw: (number | null)[][]
  cellMin: number | null
  cellMax: number | null
  flagOn?: boolean
  flagRawByte?: number
  note?: 'needs-image' | 'out-of-range' | 'too-large' | 'unsupported'
  hexSlice?: { startAddr: number; bytes: Uint8Array }
}

// ---------------------------------------------------------------------------
// Constants (TunerPro mmedtypeflags from XDFKIT-TH/xdf/xdf.go & read.go)
// ---------------------------------------------------------------------------
const FLAG_SIGNED = 0x01
const FLAG_LE = 0x02
const FLAG_COL_MAJOR = 0x04
const FLAG_FLOAT = 0x10000
const MAX_CELLS = 16384

// ---------------------------------------------------------------------------
// Thai Windows-874 / CP1252 decoding (ported from XDFKIT-TH/app/thai.go)
// ---------------------------------------------------------------------------
const CP1252_HIGH = [
  0x20ac, 0x0081, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021,
  0x02c6, 0x2030, 0x0160, 0x2039, 0x0152, 0x008d, 0x017d, 0x008f,
  0x0090, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014,
  0x02dc, 0x2122, 0x0161, 0x203a, 0x0153, 0x009d, 0x017e, 0x0178,
]

const CP874_LOW: Record<number, number> = {
  0x80: 0x20ac,
  0x85: 0x2026,
  0x91: 0x2018,
  0x92: 0x2019,
  0x93: 0x201c,
  0x94: 0x201d,
  0x95: 0x2022,
  0x96: 0x2013,
  0x97: 0x2014,
  0xa0: 0x00a0,
}

function isThaiByte(b: number): boolean {
  return (b >= 0xa1 && b <= 0xda) || (b >= 0xdf && b <= 0xfb)
}

function fromCP874(b: number): string | null {
  if (b < 0x80) return String.fromCharCode(b)
  if (b >= 0xa1 && b <= 0xda) return String.fromCharCode(0x0e01 + (b - 0xa1))
  if (b >= 0xdf && b <= 0xfb) return String.fromCharCode(0x0e3f + (b - 0xdf))
  const mapped = CP874_LOW[b]
  return mapped !== undefined ? String.fromCharCode(mapped) : null
}

function hasThaiUnicode(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    if (c >= 0x0e01 && c <= 0x0e5b) return true
  }
  return false
}

function xdfSourceByte(codePoint: number): number | null {
  if (codePoint < 0x80) return codePoint
  if (codePoint < 0x100) return codePoint
  const idx = CP1252_HIGH.indexOf(codePoint)
  if (idx >= 0) return 0x80 + idx
  return null
}

function looksThaiBytes(bytes: number[]): boolean {
  for (let i = 0; i + 1 < bytes.length; i++) {
    if (!isThaiByte(bytes[i]) || !isThaiByte(bytes[i + 1])) continue
    if (
      bytes[i] <= 0xbf ||
      bytes[i + 1] <= 0xbf ||
      (i + 2 < bytes.length && isThaiByte(bytes[i + 2]))
    ) {
      return true
    }
  }
  return false
}

export function decodeThaiXdfText(s: string): { text: string; changed: boolean } {
  if (!s) return { text: '', changed: false }
  let allAscii = true
  for (let i = 0; i < s.length; i++) {
    if (s.charCodeAt(i) >= 0x80) {
      allAscii = false
      break
    }
  }
  if (allAscii || hasThaiUnicode(s)) return { text: s, changed: false }

  const bytes: number[] = []
  for (let i = 0; i < s.length; i++) {
    const b = xdfSourceByte(s.charCodeAt(i))
    if (b === null) return { text: s, changed: false }
    bytes.push(b)
  }
  if (!looksThaiBytes(bytes)) return { text: s, changed: false }

  let out = ''
  for (let i = 0; i < bytes.length; i++) {
    const ch = fromCP874(bytes[i])
    out += ch !== null ? ch : s[i]
  }
  return { text: out, changed: true }
}

/** Decodes raw XDF file bytes into string (UTF-8 when valid, otherwise CP1252). */
function decodeRawXmlBytes(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    let out = ''
    for (let i = 0; i < bytes.length; i++) {
      const b = bytes[i]
      if (b < 0x80) out += String.fromCharCode(b)
      else if (b < 0xa0) out += String.fromCharCode(CP1252_HIGH[b - 0x80])
      else out += String.fromCharCode(b)
    }
    return out
  }
}

// ---------------------------------------------------------------------------
// Equation Parser (ported from XDFKIT-TH/xdf/equation.go + safe fallback)
// ---------------------------------------------------------------------------
interface LinExpr {
  k: number
  c: number
  recip: boolean
}

function isConst(v: LinExpr): boolean {
  return v.k === 0
}

export function parseEquation(raw: string): { conv: Conversion; warning?: string } {
  const s = (raw || '').trim()
  if (!s || s === 'X' || s === 'x') {
    return { conv: { factor: 1, offset: 0, reciprocal: false, rawEquation: s || 'X' } }
  }

  let i = 0
  const peek = (): string => {
    while (i < s.length && /\s/.test(s[i])) i++
    return i < s.length ? s[i] : ''
  }

  const parseExpr = (): LinExpr => {
    let a = parseTerm()
    while (true) {
      const op = peek()
      if (op !== '+' && op !== '-') break
      i++
      let b = parseTerm()
      if (op === '-') b = { k: -b.k, c: -b.c, recip: b.recip }
      if (!isConst(a) && !isConst(b) && a.recip !== b.recip) {
        throw new Error('mixes X and 1/X')
      }
      a = { k: a.k + b.k, c: a.c + b.c, recip: a.recip || b.recip }
    }
    return a
  }

  const parseTerm = (): LinExpr => {
    let a = parseUnary()
    while (true) {
      const op = peek()
      if (op !== '*' && op !== '/') break
      i++
      const b = parseUnary()
      if (op === '*' && isConst(a)) {
        a = { k: a.c * b.k, c: a.c * b.c, recip: b.recip }
      } else if (op === '*' && isConst(b)) {
        a = { k: a.k * b.c, c: a.c * b.c, recip: a.recip }
      } else if (op === '/' && isConst(b)) {
        if (b.c === 0) throw new Error('division by zero')
        a = { k: a.k / b.c, c: a.c / b.c, recip: a.recip }
      } else if (op === '/' && isConst(a) && b.c === 0 && !b.recip) {
        if (b.k === 0) throw new Error('division by zero')
        a = { k: a.c / b.k, c: 0, recip: true }
      } else {
        throw new Error('not linear in X')
      }
    }
    return a
  }

  const parseUnary = (): LinExpr => {
    const ch = peek()
    if (ch === '-') {
      i++
      const a = parseUnary()
      return { k: -a.k, c: -a.c, recip: a.recip }
    }
    if (ch === '+') {
      i++
      return parseUnary()
    }
    if (ch === '(') {
      i++
      const a = parseExpr()
      if (peek() !== ')') throw new Error('missing )')
      i++
      return a
    }
    if (ch === 'X' || ch === 'x') {
      i++
      return { k: 1, c: 0, recip: false }
    }
    if (!ch) throw new Error('unexpected end')

    let j = i
    while (
      j < s.length &&
      (/[0-9.eE]/.test(s[j]) ||
        ((s[j] === '+' || s[j] === '-') && j > i && (s[j - 1] === 'e' || s[j - 1] === 'E')))
    ) {
      j++
    }
    const numStr = s.slice(i, j)
    const val = Number(numStr)
    if (!numStr || Number.isNaN(val)) throw new Error(`unexpected ${s.slice(i)}`)
    i = j
    return { k: 0, c: val, recip: false }
  }

  try {
    const res = parseExpr()
    if (peek() !== '') throw new Error(`trailing ${s.slice(i)}`)
    if (isConst(res)) {
      return {
        conv: { factor: 0, offset: res.c + 0, reciprocal: false, rawEquation: s },
      }
    }
    return {
      conv: { factor: res.k, offset: res.c + 0, reciprocal: res.recip, rawEquation: s },
    }
  } catch (err) {
    // Fallback safe numeric evaluator for general math expressions in XDF (e.g. X/(X+1) or bitwise)
    const customEval = buildSafeEquationFallback(s)
    if (customEval) {
      return {
        conv: { factor: 1, offset: 0, reciprocal: false, rawEquation: s, customEval },
      }
    }
    return {
      conv: { factor: 1, offset: 0, reciprocal: false, rawEquation: s },
      warning: `equation "${s}": ${err instanceof Error ? err.message : String(err)}; แสดงค่าดิบ X`,
    }
  }
}

function buildSafeEquationFallback(expr: string): ((x: number) => number) | null {
  // Allow only numbers, X/x, whitespace, arithmetic/parens/bitwise operators
  if (!/^[0-9xX.+\-*/()\s&|^<>]+$/.test(expr)) return null
  try {
    const normalized = expr.replace(/[xX]/g, '(x)')
    // eslint-disable-next-line no-new-func
    const fn = new Function('x', `"use strict"; return (${normalized});`) as (x: number) => number
    const testVal = fn(10)
    if (typeof testVal === 'number') return fn
    return null
  } catch {
    return null
  }
}

export function applyConversion(conv: Conversion, raw: number): number | null {
  let out: number
  if (conv.customEval) {
    out = conv.customEval(raw)
  } else if (conv.reciprocal) {
    if (raw === 0) return null
    out = conv.factor / raw + conv.offset
  } else {
    out = raw * conv.factor + conv.offset
  }
  return Number.isFinite(out) ? out : null
}

// ---------------------------------------------------------------------------
// TunerPro Cell Layout & Stride Math (ported from XDFKIT-TH/model/layout.go)
// ---------------------------------------------------------------------------
export function isSpaced(d: DataLayout): boolean {
  return (
    (d.majorStride !== 0 && d.majorStride !== d.bits) ||
    (d.minorStride !== 0 && d.minorStride !== d.bits) ||
    d.columnMajor
  )
}

export function cellOffset(d: DataLayout, row: number, col: number, rows: number, cols: number): number {
  const bits = d.bits
  let step = d.majorStride
  const minor = d.minorStride

  let inner = col
  let outer = row
  let innerCount = cols
  let outerCount = rows

  if (d.columnMajor) {
    inner = row
    outer = col
    innerCount = rows
    outerCount = cols
  }

  if (step === 0) {
    step = bits
  } else if (step < 0) {
    step = -step
    inner = innerCount - inner - 1
  }

  if (minor < 0) {
    outer = outerCount - outer - 1
  }

  let gap = minor - bits
  if (Math.abs(minor) < Math.abs(gap)) {
    gap = minor
  }

  return Math.trunc((outer * (bits + step * (innerCount - 1)) + step * inner + outer * Math.abs(gap)) / 8)
}

export function dataExtent(d: DataLayout, rows: number, cols: number): number {
  const r = Math.max(rows, 1)
  const c = Math.max(cols, 1)
  if (!isSpaced(d)) {
    return r * c * (d.bits / 8)
  }
  let far = 0
  for (const ri of [0, r - 1]) {
    for (const ci of [0, c - 1]) {
      far = Math.max(far, cellOffset(d, ri, ci, r, c))
    }
  }
  return far + Math.trunc((d.bits + 7) / 8)
}

function widthOK(d: DataLayout): boolean {
  return (d.bits === 8 || d.bits === 16 || d.bits === 32) && (!d.float || d.bits === 32)
}

function fits(addr: number, rows: number, cols: number, d: DataLayout, img: Uint8Array): boolean {
  return addr >= 0 && rows >= 0 && cols >= 0 && addr + dataExtent(d, rows, cols) <= img.length
}

function readRawCell(img: Uint8Array, offset: number, d: DataLayout): number {
  const dv = new DataView(img.buffer, img.byteOffset, img.byteLength)
  const le = d.endian === 'little'
  if (d.float && d.bits === 32) {
    return dv.getFloat32(offset, le)
  }
  if (d.bits === 8) {
    return d.signed ? dv.getInt8(offset) : dv.getUint8(offset)
  }
  if (d.bits === 16) {
    return d.signed ? dv.getInt16(offset, le) : dv.getUint16(offset, le)
  }
  return d.signed ? dv.getInt32(offset, le) : dv.getUint32(offset, le)
}

// ---------------------------------------------------------------------------
// Minimal zero-dependency XML tree parser (works in both Browser & Node.js!)
// ---------------------------------------------------------------------------
interface XmlNode {
  tag: string
  attrs: Record<string, string>
  text: string
  children: XmlNode[]
}

function decodeXmlEntities(s: string): string {
  return s.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos);/g, (match, ent) => {
    if (ent === 'amp') return '&'
    if (ent === 'lt') return '<'
    if (ent === 'gt') return '>'
    if (ent === 'quot') return '"'
    if (ent === 'apos') return "'"
    if (ent.startsWith('#x') || ent.startsWith('#X')) {
      const code = parseInt(ent.slice(2), 16)
      return Number.isFinite(code) ? String.fromCodePoint(code) : match
    }
    if (ent.startsWith('#')) {
      const code = parseInt(ent.slice(1), 10)
      return Number.isFinite(code) ? String.fromCodePoint(code) : match
    }
    return match
  })
}

function parseXml(xml: string): XmlNode | null {
  const stack: XmlNode[] = []
  let root: XmlNode | null = null
  let i = 0
  const n = xml.length

  while (i < n) {
    const lt = xml.indexOf('<', i)
    if (lt === -1) {
      if (stack.length > 0) {
        stack[stack.length - 1].text += decodeXmlEntities(xml.slice(i))
      }
      break
    }

    if (lt > i && stack.length > 0) {
      stack[stack.length - 1].text += decodeXmlEntities(xml.slice(i, lt))
    }

    // Comment <!-- ... -->
    if (xml.startsWith('<!--', lt)) {
      const end = xml.indexOf('-->', lt + 4)
      i = end === -1 ? n : end + 3
      continue
    }

    // Processing instruction <? ... ?> or <!DOCTYPE ...>
    if (xml.startsWith('<?', lt)) {
      const end = xml.indexOf('?>', lt + 2)
      i = end === -1 ? n : end + 2
      continue
    }
    if (xml.startsWith('<![CDATA[', lt)) {
      const end = xml.indexOf(']]>', lt + 9)
      const cdata = end === -1 ? xml.slice(lt + 9) : xml.slice(lt + 9, end)
      if (stack.length > 0) stack[stack.length - 1].text += cdata
      i = end === -1 ? n : end + 3
      continue
    }
    if (xml.startsWith('<!', lt)) {
      const end = xml.indexOf('>', lt + 2)
      i = end === -1 ? n : end + 1
      continue
    }

    // Closing tag </tag>
    if (xml.startsWith('</', lt)) {
      const end = xml.indexOf('>', lt + 2)
      if (end === -1) break
      const tagName = xml.slice(lt + 2, end).trim().toUpperCase()
      while (stack.length > 0) {
        const popped = stack.pop()!
        if (popped.tag === tagName) break
      }
      i = end + 1
      continue
    }

    // Opening tag <tag attr="val" ... /?>
    let j = lt + 1
    while (j < n && !/[\s/>]/.test(xml[j])) j++
    const tagName = xml.slice(lt + 1, j).toUpperCase()
    const attrs: Record<string, string> = {}

    let selfClosing = false
    while (j < n) {
      while (j < n && /\s/.test(xml[j])) j++
      if (j >= n) break
      if (xml[j] === '>') {
        j++
        break
      }
      if (xml[j] === '/' && xml[j + 1] === '>') {
        selfClosing = true
        j += 2
        break
      }
      const attrStart = j
      while (j < n && !/[\s=/>]/.test(xml[j])) j++
      const attrName = xml.slice(attrStart, j).toLowerCase()
      while (j < n && /\s/.test(xml[j])) j++
      let attrVal = ''
      if (xml[j] === '=') {
        j++
        while (j < n && /\s/.test(xml[j])) j++
        const quote = xml[j]
        if (quote === '"' || quote === "'") {
          j++
          const valStart = j
          while (j < n && xml[j] !== quote) j++
          attrVal = decodeXmlEntities(xml.slice(valStart, j))
          if (j < n && xml[j] === quote) j++
        } else {
          const valStart = j
          while (j < n && !/[\s/>]/.test(xml[j])) j++
          attrVal = decodeXmlEntities(xml.slice(valStart, j))
        }
      }
      if (attrName) attrs[attrName] = attrVal
    }

    const node: XmlNode = { tag: tagName, attrs, text: '', children: [] }
    if (stack.length > 0) {
      stack[stack.length - 1].children.push(node)
    } else if (!root) {
      root = node
    }
    if (!selfClosing) {
      stack.push(node)
    }
    i = j
  }

  return root
}

function child(node: XmlNode, tag: string): XmlNode | undefined {
  const upper = tag.toUpperCase()
  return node.children.find((c) => c.tag === upper)
}

function children(node: XmlNode, tag: string): XmlNode[] {
  const upper = tag.toUpperCase()
  return node.children.filter((c) => c.tag === upper)
}

function childText(node: XmlNode, tag: string): string {
  return (child(node, tag)?.text ?? '').trim()
}

function parseHexOrDec(raw: string | undefined, fallback = 0): number {
  if (!raw) return fallback
  const s = raw.trim()
  if (!s) return fallback
  if (s.startsWith('0x') || s.startsWith('0X')) {
    const v = parseInt(s.slice(2), 16)
    return Number.isFinite(v) ? v : fallback
  }
  const v = Number(s)
  return Number.isFinite(v) ? Math.trunc(v) : fallback
}

function parseOptionalInt(raw: string | undefined): number | undefined {
  if (!raw || !raw.trim()) return undefined
  const v = parseInt(raw.trim(), 10)
  return Number.isFinite(v) ? v : undefined
}

function parseOptionalFloat(raw: string | undefined): number | undefined {
  if (!raw || !raw.trim()) return undefined
  const v = Number(raw.trim())
  return Number.isFinite(v) ? v : undefined
}

function parseEmbeddedData(emb: XmlNode | undefined, defaultBits: number, defaultLE: boolean): {
  address: number
  hasAddress: boolean
  rows: number
  cols: number
  layout: DataLayout
} {
  if (!emb) {
    return {
      address: 0,
      hasAddress: false,
      rows: 1,
      cols: 1,
      layout: {
        bits: defaultBits || 8,
        signed: false,
        float: false,
        endian: defaultLE ? 'little' : 'big',
        majorStride: 0,
        minorStride: 0,
        columnMajor: false,
      },
    }
  }

  const addrStr = (emb.attrs.mmedaddress ?? '').trim()
  const hasAddress = addrStr.length > 0
  const address = parseHexOrDec(addrStr, 0)
  const bits = parseHexOrDec(emb.attrs.mmedelementsizebits, defaultBits || 8) || 8
  const rowCount = parseHexOrDec(emb.attrs.mmedrowcount, 0)
  const colCount = parseHexOrDec(emb.attrs.mmedcolcount, 0)
  const majorStrideBits = parseHexOrDec(emb.attrs.mmedmajorstridebits, 0)
  const minorStrideBits = parseHexOrDec(emb.attrs.mmedminorstridebits, 0)
  const typeFlagsStr = (emb.attrs.mmedtypeflags ?? '').trim()
  const flags = parseHexOrDec(typeFlagsStr, 0)

  const signed = (flags & FLAG_SIGNED) !== 0
  const isFloat = (flags & FLAG_FLOAT) !== 0
  let le = defaultLE
  if (bits > 8 && typeFlagsStr) {
    le = (flags & FLAG_LE) !== 0
  }

  const majorStride = majorStrideBits !== 0 && majorStrideBits !== bits ? majorStrideBits : 0
  const minorStride = minorStrideBits !== 0 && minorStrideBits !== bits ? minorStrideBits : 0
  const columnMajor = (flags & FLAG_COL_MAJOR) !== 0 && rowCount > 0

  return {
    address,
    hasAddress,
    rows: Math.max(rowCount, 1),
    cols: Math.max(colCount, 1),
    layout: {
      bits,
      signed,
      float: isFloat,
      endian: le ? 'little' : 'big',
      majorStride,
      minorStride,
      columnMajor,
    },
  }
}

function getAxisEquation(axisNode: XmlNode): string {
  const maths = children(axisNode, 'MATH')
  const whole = maths.find((m) => !m.attrs.row && !m.attrs.col)
  if (whole?.attrs.equation) return whole.attrs.equation
  if (maths[0]?.attrs.equation) return maths[0].attrs.equation
  return 'X'
}

function parseAxisNode(
  axisNode: XmlNode | undefined,
  defaultPrecision: number,
  defaultBits: number,
  defaultLE: boolean,
  warnings: string[],
  objLabel: string,
  decodeText: (s: string) => string
): AxisDef | undefined {
  if (!axisNode) return undefined

  const embNode = child(axisNode, 'EMBEDDEDDATA')
  const embedInfo = child(axisNode, 'embedinfo')
  const embedType = parseHexOrDec(embedInfo?.attrs.type, -1)
  const linkObjId = (embedInfo?.attrs.linkobjid ?? '').trim()
  const labelsNodes = children(axisNode, 'LABEL')
  const units = decodeText(childText(axisNode, 'units'))
  const decPl = parseOptionalInt(childText(axisNode, 'decimalpl'))
  const precision = decPl !== undefined ? decPl : defaultPrecision
  const outputType = childText(axisNode, 'outputtype')
  const base: 10 | 16 = outputType === '3' ? 16 : 10
  const eqParsed = parseEquation(getAxisEquation(axisNode))
  if (eqParsed.warning) warnings.push(`${objLabel}: ${eqParsed.warning}`)

  const indexCount = parseHexOrDec(childText(axisNode, 'indexcount'), 0)

  // Collect string labels sorted by index
  const labels: string[] = []
  const numericVals: number[] = []
  let allNumeric = labelsNodes.length > 0
  for (const ln of labelsNodes) {
    const idx = parseHexOrDec(ln.attrs.index, labels.length)
    const valStr = decodeText((ln.attrs.value ?? '').trim())
    labels[idx] = valStr
    const f = Number(valStr)
    if (valStr === '' || !Number.isFinite(f)) {
      allNumeric = false
    } else {
      numericVals[idx] = f
    }
  }

  // Linked axis (type 3) -> resolved after all tables are parsed
  if (embedType === 3 && linkObjId) {
    return {
      source: 'ordinal',
      stored: 'absolute',
      units,
      precision,
      conversion: eqParsed.conv,
      base,
      labels: labels.length > 0 ? labels : undefined,
      linkedUid: linkObjId,
    }
  }

  const emb = parseEmbeddedData(embNode, defaultBits, defaultLE)
  const isEmbeddedInImage = emb.hasAddress && (embedInfo ? embedType === 1 : labelsNodes.length === 0)

  if (isEmbeddedInImage) {
    return {
      source: 'image',
      stored: 'absolute',
      address: emb.address,
      data: emb.layout,
      units,
      precision,
      conversion: eqParsed.conv,
      base,
    }
  }

  if (labelsNodes.length > 0 && (indexCount === 0 || labelsNodes.length === indexCount)) {
    const allSame =
      allNumeric && numericVals.length > 1 && numericVals.every((v) => v === numericVals[0])
    const allEmpty = labels.every((l) => !l)
    if (!allEmpty && !allSame) {
      return {
        source: 'editable',
        stored: 'absolute',
        values: allNumeric ? numericVals : undefined,
        labels,
        units,
        precision,
        conversion: eqParsed.conv,
        base,
      }
    }
  }

  return {
    source: 'ordinal',
    stored: 'absolute',
    units,
    precision,
    conversion: eqParsed.conv,
    base,
  }
}

function buildLinkedAxis(target: XdfObject, existing: AxisDef): AxisDef | null {
  const n = target.rows * target.cols
  if (n <= 0) return null
  const d: DataLayout = {
    bits: target.data.bits,
    endian: target.data.endian,
    signed: target.data.signed,
    float: target.data.float,
    majorStride: 0,
    minorStride: 0,
    columnMajor: false,
  }

  if (n > 1 && isSpaced(target.data)) {
    const at = (i: number) =>
      cellOffset(target.data, Math.floor(i / target.cols), i % target.cols, target.rows, target.cols)
    const step = at(1) - at(0)
    for (let i = 2; i < n; i++) {
      if (at(i) - at(i - 1) !== step) return null
    }
    if (step === 0 || (step < 0 && at(n - 1) !== 0) || (step > 0 && at(0) !== 0)) {
      return null
    }
    if (step * 8 !== d.bits) {
      d.majorStride = step * 8
    }
  }

  const useOwnConv =
    existing.conversion.factor !== 1 ||
    existing.conversion.offset !== 0 ||
    existing.conversion.reciprocal ||
    !!existing.conversion.customEval

  return {
    source: 'image',
    stored: 'absolute',
    address: target.address,
    data: d,
    units: existing.units || target.units,
    precision: useOwnConv ? existing.precision : target.precision,
    conversion: useOwnConv ? existing.conversion : target.conversion,
    base: useOwnConv ? existing.base : target.base,
    linkedUid: existing.linkedUid,
  }
}

// ---------------------------------------------------------------------------
// Public API: Parse XDF from raw bytes
// ---------------------------------------------------------------------------
export function isBinaryEncryptedXdf(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && bytes[0] === 0x05 && bytes[1] === 0x22 && bytes[2] === 0x97
}

export function parseXdfBytes(bytes: Uint8Array, fileName: string): XdfParseResult {
  if (bytes.length === 0) {
    return {
      ok: false,
      error: { format: 'invalid', fileName, message: 'ไฟล์ XDF ว่างเปล่า (0 bytes)' },
    }
  }

  // Check TunerPro encrypted/binary XDF signature (05 22 97 00)
  if (isBinaryEncryptedXdf(bytes)) {
    const sig = Array.from(bytes.subarray(0, 8))
      .map((b) => b.toString(16).toUpperCase().padStart(2, '0'))
      .join(' ')
    return {
      ok: false,
      error: {
        format: 'binary-encrypted',
        fileName,
        signatureHex: sig,
        message: 'ไฟล์ XDF นี้เป็นรูปแบบ Binary เข้ารหัสของ TunerPro (signature 05 22 97 00) ไม่ใช่ XML',
        guidance:
          'วิธีแปลงให้ใช้งานได้จริง: เปิดไฟล์นี้ในโปรแกรม TunerPro RT → เลือกเมนู File → Save As → บันทึกเป็นไฟล์ XML (.xdf) แล้วนำไฟล์ XML ที่ได้มาเปิดในโปรแกรมนี้ได้เลย หรือเลือกไฟล์ชุด XML ที่มีให้ในโปรแกรม',
      },
    }
  }

  const xmlText = decodeRawXmlBytes(bytes)
  const root = parseXml(xmlText)
  if (!root || root.tag !== 'XDFFORMAT') {
    return {
      ok: false,
      error: {
        format: 'invalid',
        fileName,
        message: 'ไม่พบแท็กหลัก <XDFFORMAT> ในไฟล์นี้ (ไฟล์อาจไม่ใช่ TunerPro XML XDF หรือเสียหาย)',
      },
    }
  }

  const warnings: string[] = []
  let thaiDecodedCount = 0
  const decodeText = (s: string): string => {
    const res = decodeThaiXdfText(s)
    if (res.changed) thaiDecodedCount++
    return res.text
  }

  const header = child(root, 'XDFHEADER')
  const description = header ? decodeText(childText(header, 'description')) : ''
  const title = header ? decodeText(childText(header, 'deftitle')) || fileName : fileName
  const version = root.attrs.version || (header ? childText(header, 'fileversion') : '') || '1.60'

  const baseOffNode = header ? child(header, 'BASEOFFSET') : undefined
  const baseOffset = parseHexOrDec(baseOffNode?.attrs.offset, 0)
  const baseOffsetSubtract = parseHexOrDec(baseOffNode?.attrs.subtract, 0) !== 0
  if (baseOffset !== 0) {
    warnings.push(
      `พบ BASEOFFSET = 0x${baseOffset.toString(16).toUpperCase()} (${baseOffsetSubtract ? 'subtract' : 'add'}) — สามารถสลับโหมดใช้/ไม่ใช้ Base Offset ได้`
    )
  }

  const defaultsNode = header ? child(header, 'DEFAULTS') : undefined
  const defaultBits = parseHexOrDec(defaultsNode?.attrs.datasizeinbits, 8) || 8
  const defaultPrecision = parseOptionalInt(defaultsNode?.attrs.sigdigits) ?? 2
  const defaultLittleEndian =
    defaultsNode?.attrs.lsbfirst !== undefined
      ? parseHexOrDec(defaultsNode.attrs.lsbfirst, 1) !== 0
      : true

  const regionNode = header ? child(header, 'REGION') : undefined
  const regionStart = parseHexOrDec(regionNode?.attrs.startaddress, 0)
  const regionSize = parseHexOrDec(regionNode?.attrs.size, 0)

  const categories: XdfCategory[] = []
  const catMap = new Map<number, string>()
  if (header) {
    for (const c of children(header, 'CATEGORY')) {
      const id = parseHexOrDec(c.attrs.index, -1)
      if (id >= 0) {
        const name = decodeText((c.attrs.name ?? '').trim())
        categories.push({ id, name })
        catMap.set(id, name)
      }
    }
  }

  const objects: XdfObject[] = []
  const byUid = new Map<number, XdfObject>()

  for (const node of root.children) {
    if (node.tag !== 'XDFTABLE' && node.tag !== 'XDFCONSTANT' && node.tag !== 'XDFFLAG') {
      continue
    }

    const uid = (node.attrs.uniqueid ?? '').trim() || `0x${objects.length.toString(16)}`
    const objTitle = decodeText(childText(node, 'title')) || '(ไม่มีชื่อ)'
    const objDesc = decodeText(childText(node, 'description'))
    const catIds: number[] = []
    const catNames: string[] = []
    for (const cm of children(node, 'CATEGORYMEM')) {
      const cid = parseHexOrDec(cm.attrs.category, 0) - 1
      if (cid >= 0 && catMap.has(cid) && !catIds.includes(cid)) {
        catIds.push(cid)
        catNames.push(catMap.get(cid)!)
      }
    }

    const objLabel = `${node.tag} ${uid} "${objTitle}"`

    if (node.tag === 'XDFFLAG') {
      const emb = parseEmbeddedData(child(node, 'EMBEDDEDDATA'), 8, defaultLittleEndian)
      const mask = parseHexOrDec(childText(node, 'mask'), 0x01)
      const obj: XdfObject = {
        index: objects.length,
        uid,
        kind: 'flag',
        title: objTitle,
        description: objDesc,
        categories: catIds,
        categoryNames: catNames,
        shape: 'flag',
        rows: 1,
        cols: 1,
        address: emb.address,
        data: emb.layout,
        units: 'FLAG',
        precision: 0,
        conversion: { factor: 1, offset: 0, reciprocal: false, rawEquation: 'X' },
        base: 16,
        mask,
      }
      objects.push(obj)
      const uidNum = parseHexOrDec(uid, -1)
      if (uidNum >= 0) byUid.set(uidNum, obj)
      continue
    }

    if (node.tag === 'XDFCONSTANT') {
      const emb = parseEmbeddedData(child(node, 'EMBEDDEDDATA'), defaultBits, defaultLittleEndian)
      const units = decodeText(childText(node, 'units'))
      const decPl = parseOptionalInt(childText(node, 'decimalpl'))
      const precision = decPl !== undefined ? decPl : defaultPrecision
      const outputType = childText(node, 'outputtype')
      const base: 10 | 16 = outputType === '3' ? 16 : 10
      const eqParsed = parseEquation(getAxisEquation(node))
      if (eqParsed.warning) warnings.push(`${objLabel}: ${eqParsed.warning}`)

      const obj: XdfObject = {
        index: objects.length,
        uid,
        kind: 'constant',
        title: objTitle,
        description: objDesc,
        categories: catIds,
        categoryNames: catNames,
        shape: 'value',
        rows: 1,
        cols: 1,
        address: emb.address,
        data: emb.layout,
        units,
        precision,
        conversion: eqParsed.conv,
        base,
        min: parseOptionalFloat(childText(node, 'min')),
        max: parseOptionalFloat(childText(node, 'max')),
      }
      objects.push(obj)
      const uidNum = parseHexOrDec(uid, -1)
      if (uidNum >= 0) byUid.set(uidNum, obj)
      continue
    }

    // XDFTABLE
    const axes = children(node, 'XDFAXIS')
    const zNode = axes.find((a) => (a.attrs.id ?? '').toLowerCase() === 'z')
    if (!zNode) {
      warnings.push(`${objLabel}: ไม่มี XDFAXIS id="z"`)
      continue
    }

    const xNode = axes.find((a) => (a.attrs.id ?? '').toLowerCase() === 'x')
    const yNode = axes.find((a) => (a.attrs.id ?? '').toLowerCase() === 'y')

    const embZ = parseEmbeddedData(child(zNode, 'EMBEDDEDDATA'), defaultBits, defaultLittleEndian)
    let rows = embZ.rows
    let cols = embZ.cols

    // Some TunerPro XDFs state count on x/y <indexcount> instead of z mmedrowcount/mmedcolcount
    const xIdxCount = xNode ? parseHexOrDec(childText(xNode, 'indexcount'), 0) : 0
    const yIdxCount = yNode ? parseHexOrDec(childText(yNode, 'indexcount'), 0) : 0
    if (cols === 1 && xIdxCount > 1 && !child(zNode, 'EMBEDDEDDATA')?.attrs.mmedcolcount) {
      cols = xIdxCount
    }
    if (rows === 1 && yIdxCount > 1 && !child(zNode, 'EMBEDDEDDATA')?.attrs.mmedrowcount) {
      rows = yIdxCount
    }

    let shape: MapShape = '2d'
    if (rows === 1 && cols === 1) {
      shape = 'value'
    } else if (rows === 1 || cols === 1) {
      shape = '1d'
    }

    const units = decodeText(childText(zNode, 'units'))
    const decPl = parseOptionalInt(childText(zNode, 'decimalpl'))
    const precision = decPl !== undefined ? decPl : defaultPrecision
    const outputType = childText(zNode, 'outputtype')
    const base: 10 | 16 = outputType === '3' ? 16 : 10
    const eqParsed = parseEquation(getAxisEquation(zNode))
    if (eqParsed.warning) warnings.push(`${objLabel}: ${eqParsed.warning}`)

    let xAxis = parseAxisNode(xNode, defaultPrecision, defaultBits, defaultLittleEndian, warnings, objLabel, decodeText)
    let yAxis = parseAxisNode(yNode, defaultPrecision, defaultBits, defaultLittleEndian, warnings, objLabel, decodeText)

    // Normalize 1D vertical table (rows > 1, cols === 1) for curve viewing: keep rows/cols faithful,
    // and also expose the active axis neatly in viewMap.
    const obj: XdfObject = {
      index: objects.length,
      uid,
      kind: 'table',
      title: objTitle,
      description: objDesc,
      categories: catIds,
      categoryNames: catNames,
      shape,
      rows,
      cols,
      address: embZ.address,
      data: embZ.layout,
      units,
      precision,
      conversion: eqParsed.conv,
      base,
      min: parseOptionalFloat(childText(zNode, 'min')),
      max: parseOptionalFloat(childText(zNode, 'max')),
      x: xAxis,
      y: yAxis,
    }
    objects.push(obj)
    const uidNum = parseHexOrDec(uid, -1)
    if (uidNum >= 0) byUid.set(uidNum, obj)
  }

  // Second pass: resolve linked axes (<embedinfo type="3" linkobjid="0x..." />)
  for (const obj of objects) {
    if (obj.shape === 'value' || obj.shape === 'flag') continue
    if (obj.x?.linkedUid) {
      const targetUid = parseHexOrDec(obj.x.linkedUid, -1)
      const target = byUid.get(targetUid)
      if (target && target !== obj && target.rows * target.cols === obj.cols) {
        const linked = buildLinkedAxis(target, obj.x)
        if (linked) obj.x = linked
      }
    }
    if (obj.y?.linkedUid) {
      const targetUid = parseHexOrDec(obj.y.linkedUid, -1)
      const target = byUid.get(targetUid)
      if (target && target !== obj && target.rows * target.cols === obj.rows) {
        const linked = buildLinkedAxis(target, obj.y)
        if (linked) obj.y = linked
      }
    }
  }

  return {
    ok: true,
    doc: {
      format: 'xml',
      fileName,
      version,
      title,
      description,
      baseOffset,
      baseOffsetSubtract,
      regionStart,
      regionSize,
      defaultBits,
      defaultPrecision,
      defaultLittleEndian,
      categories,
      objects,
      warnings,
      thaiDecodedCount,
    },
  }
}

// ---------------------------------------------------------------------------
// Public API: Read & Decode a Map from BIN bytes (ported from explore.go)
// ---------------------------------------------------------------------------
function effectiveAddress(rawAddr: number, doc: XdfDocument, applyBaseOffset: boolean): number {
  if (!applyBaseOffset || doc.baseOffset === 0) return rawAddr
  return doc.baseOffsetSubtract ? rawAddr - doc.baseOffset : rawAddr + doc.baseOffset
}

function readAxisView(
  axis: AxisDef | undefined,
  count: number,
  img: Uint8Array | null,
  doc: XdfDocument,
  applyBaseOffset: boolean
): AxisView {
  if (count <= 0 || count > MAX_CELLS) {
    return {
      present: !!axis,
      count,
      source: 'ordinal',
      units: axis?.units ?? '',
      precision: axis?.precision ?? 0,
      values: [],
      labels: [],
      note: 'unsupported',
    }
  }

  if (!axis || axis.source !== 'image') {
    const values: (number | null)[] = []
    const labels: string[] = []
    for (let i = 0; i < count; i++) {
      if (axis?.labels && axis.labels[i] !== undefined && axis.labels[i] !== '') {
        labels.push(axis.labels[i])
        const numVal = axis.values?.[i]
        values.push(numVal !== undefined ? numVal : i)
      } else if (axis?.values && axis.values[i] !== undefined) {
        values.push(axis.values[i])
        labels.push(formatNum(axis.values[i], axis.precision))
      } else {
        const v = axis ? applyConversion(axis.conversion, i) : i
        values.push(v)
        labels.push(v !== null ? formatNum(v, axis?.precision ?? 0) : String(i))
      }
    }
    return {
      present: !!axis,
      count,
      source: axis?.source ?? 'ordinal',
      units: axis?.units ?? '',
      precision: axis?.precision ?? 0,
      values,
      labels,
    }
  }

  const addr = axis.address !== undefined ? effectiveAddress(axis.address, doc, applyBaseOffset) : -1
  const addrHex = addr >= 0 ? `0x${addr.toString(16).toUpperCase()}` : undefined

  if (axis.address === undefined || !axis.data || !widthOK(axis.data)) {
    return {
      present: true,
      count,
      source: 'image',
      units: axis.units,
      precision: axis.precision,
      address: addrHex,
      values: [],
      labels: Array.from({ length: count }, (_, i) => String(i)),
      note: 'unsupported',
    }
  }
  if (!img) {
    return {
      present: true,
      count,
      source: 'image',
      units: axis.units,
      precision: axis.precision,
      address: addrHex,
      values: [],
      labels: Array.from({ length: count }, (_, i) => String(i)),
      note: 'needs-image',
    }
  }
  if (!fits(addr, 1, count, axis.data, img)) {
    return {
      present: true,
      count,
      source: 'image',
      units: axis.units,
      precision: axis.precision,
      address: addrHex,
      values: [],
      labels: Array.from({ length: count }, (_, i) => String(i)),
      note: 'out-of-range',
    }
  }

  const d = axis.data
  const values: (number | null)[] = []
  const labels: string[] = []
  for (let i = 0; i < count; i++) {
    const off = addr + cellOffset(d, 0, i, 1, count)
    const raw = readRawCell(img, off, d)
    const phys = applyConversion(axis.conversion, raw)
    values.push(phys)
    labels.push(phys !== null ? formatNum(phys, axis.precision) : '—')
  }

  return {
    present: true,
    count,
    source: 'image',
    units: axis.units,
    precision: axis.precision,
    address: addrHex,
    values,
    labels,
  }
}

export function viewMap(
  doc: XdfDocument,
  obj: XdfObject,
  img: Uint8Array | null,
  applyBaseOffset = false
): MapView {
  const addr = effectiveAddress(obj.address, doc, applyBaseOffset)
  const extentBytes = dataExtent(obj.data, obj.rows, obj.cols)
  const addressHex = `0x${Math.max(0, addr).toString(16).toUpperCase().padStart(4, '0')}`
  const endAddressHex = `0x${Math.max(0, addr + extentBytes).toString(16).toUpperCase().padStart(4, '0')}`

  const xView = obj.shape === 'value' || obj.shape === 'flag'
    ? { present: false, count: obj.cols, source: 'ordinal' as const, units: '', precision: 0, values: [], labels: [] }
    : readAxisView(obj.x, obj.cols, img, doc, applyBaseOffset)

  const yView = obj.shape === 'value' || obj.shape === 'flag'
    ? { present: false, count: obj.rows, source: 'ordinal' as const, units: '', precision: 0, values: [], labels: [] }
    : readAxisView(obj.y, obj.rows, img, doc, applyBaseOffset)

  const n = obj.rows * obj.cols
  if (n <= 0 || !widthOK(obj.data)) {
    return {
      obj,
      addressHex,
      endAddressHex,
      byteLength: extentBytes,
      x: xView,
      y: yView,
      cells: [],
      raw: [],
      cellMin: null,
      cellMax: null,
      note: 'unsupported',
    }
  }
  if (n > MAX_CELLS) {
    return {
      obj,
      addressHex,
      endAddressHex,
      byteLength: extentBytes,
      x: xView,
      y: yView,
      cells: [],
      raw: [],
      cellMin: null,
      cellMax: null,
      note: 'too-large',
    }
  }
  if (!img) {
    return {
      obj,
      addressHex,
      endAddressHex,
      byteLength: extentBytes,
      x: xView,
      y: yView,
      cells: [],
      raw: [],
      cellMin: null,
      cellMax: null,
      note: 'needs-image',
    }
  }
  if (!fits(addr, obj.rows, obj.cols, obj.data, img)) {
    return {
      obj,
      addressHex,
      endAddressHex,
      byteLength: extentBytes,
      x: xView,
      y: yView,
      cells: [],
      raw: [],
      cellMin: null,
      cellMax: null,
      note: 'out-of-range',
    }
  }

  // Extract a small hex window around the map (up to 256 bytes for inspection)
  const hexLen = Math.min(extentBytes, 256)
  const hexSlice = {
    startAddr: addr,
    bytes: img.subarray(addr, Math.min(img.length, addr + Math.max(hexLen, 16))),
  }

  // Flag handling
  if (obj.kind === 'flag') {
    const rawVal = readRawCell(img, addr, obj.data)
    const mask = obj.mask ?? 0x01
    const flagOn = (Math.trunc(rawVal) & mask) !== 0
    return {
      obj,
      addressHex,
      endAddressHex,
      byteLength: extentBytes,
      x: xView,
      y: yView,
      cells: [[flagOn ? 1 : 0]],
      raw: [[rawVal]],
      cellMin: flagOn ? 1 : 0,
      cellMax: flagOn ? 1 : 0,
      flagOn,
      flagRawByte: rawVal,
      hexSlice,
    }
  }

  const cells: (number | null)[][] = []
  const raw: (number | null)[][] = []
  let lo = Infinity
  let hi = -Infinity

  for (let r = 0; r < obj.rows; r++) {
    const rowCells: (number | null)[] = []
    const rowRaw: (number | null)[] = []
    for (let c = 0; c < obj.cols; c++) {
      const off = addr + cellOffset(obj.data, r, c, obj.rows, obj.cols)
      const rv = readRawCell(img, off, obj.data)
      const pv = applyConversion(obj.conversion, rv)
      rowRaw.push(rv)
      rowCells.push(pv)
      if (pv !== null && Number.isFinite(pv)) {
        if (pv < lo) lo = pv
        if (pv > hi) hi = pv
      }
    }
    cells.push(rowCells)
    raw.push(rowRaw)
  }

  return {
    obj,
    addressHex,
    endAddressHex,
    byteLength: extentBytes,
    x: xView,
    y: yView,
    cells,
    raw,
    cellMin: lo <= hi ? lo : null,
    cellMax: lo <= hi ? hi : null,
    hexSlice,
  }
}

export function formatNum(v: number | null | undefined, precision = 2): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—'
  const p = Math.min(Math.max(precision, 0), 6)
  return v.toFixed(p)
}

export function formatDataType(d: DataLayout): string {
  if (d.float) return `f${d.bits} ${d.endian === 'little' ? 'LE' : 'BE'}`
  const prefix = d.signed ? 's' : 'u'
  return d.bits === 8 ? `${prefix}8` : `${prefix}${d.bits} ${d.endian === 'little' ? 'LE' : 'BE'}`
}

export function exportMapCsv(view: MapView, useRaw = false): string {
  const matrix = useRaw ? view.raw : view.cells
  const prec = useRaw ? (view.obj.data.float ? 4 : 0) : view.obj.precision
  const lines: string[] = []

  const headerCols =
    view.x.labels.length === view.obj.cols
      ? view.x.labels
      : Array.from({ length: view.obj.cols }, (_, i) => String(i))
  lines.push(['Y\\X', ...headerCols].map((v) => `"${String(v).replace(/"/g, '""')}"`).join(','))

  for (let r = 0; r < matrix.length; r++) {
    const rowLabel = view.y.labels[r] ?? String(r)
    const vals = matrix[r].map((v) => formatNum(v, prec))
    lines.push([`"${String(rowLabel).replace(/"/g, '""')}"`, ...vals].join(','))
  }
  return lines.join('\n')
}

// ---------------------------------------------------------------------------
// Calibrations Table Editor: Inverse Conversion, Binary Patching & Diff Engine
// ---------------------------------------------------------------------------

export interface CellCoord {
  r: number
  c: number
}

export type BulkEditOp =
  | { kind: 'set'; value: number }
  | { kind: 'add'; value: number }
  | { kind: 'percent'; value: number }
  | { kind: 'interpolate' }

export interface EditPatchResult {
  bytes: Uint8Array
  changedCells: number
  changedBytes: number
}

export interface BinDiffSummary {
  changedBytes: number
  firstChangedOffset: number | null
  lastChangedOffset: number | null
}

/** Returns valid raw storage bounds [min, max] for a given DataLayout. */
export function rawBounds(d: DataLayout): [number, number] {
  if (d.float) return [-3.4028234e38, 3.4028234e38]
  if (d.bits === 8) return d.signed ? [-128, 127] : [0, 255]
  if (d.bits === 16) return d.signed ? [-32768, 32767] : [0, 65535]
  return d.signed ? [-2147483648, 2147483647] : [0, 4294967295]
}

/**
 * Inverts a TunerPro MATH conversion to recover the stored raw value from a desired physical value.
 */
export function invertConversion(conv: Conversion, targetPhysical: number, d: DataLayout): number | null {
  if (!Number.isFinite(targetPhysical)) return null
  if (conv.customEval) {
    // Numeric search for monotonic custom formulas within the data type's raw bounds
    const [loBound, hiBound] = rawBounds(d)
    const lo = Math.max(loBound, -65536)
    const hi = Math.min(hiBound, 65536)
    const fLo = conv.customEval(lo)
    const fHi = conv.customEval(hi)
    if (!Number.isFinite(fLo) || !Number.isFinite(fHi) || fLo === fHi) return null
    const ascending = fHi > fLo
    let a = lo
    let b = hi
    for (let iter = 0; iter < 48; iter++) {
      const mid = (a + b) / 2
      const fMid = conv.customEval(mid)
      if (!Number.isFinite(fMid)) break
      if (Math.abs(fMid - targetPhysical) < 1e-7) return d.float ? mid : Math.round(mid)
      if ((ascending && fMid < targetPhysical) || (!ascending && fMid > targetPhysical)) {
        a = mid
      } else {
        b = mid
      }
    }
    const best = (a + b) / 2
    return d.float ? best : Math.round(best)
  }

  if (conv.reciprocal) {
    const denom = targetPhysical - conv.offset
    if (Math.abs(denom) < 1e-12 || conv.factor === 0) return null
    const raw = conv.factor / denom
    return Number.isFinite(raw) ? raw : null
  }

  if (Math.abs(conv.factor) < 1e-12) return null
  const raw = (targetPhysical - conv.offset) / conv.factor
  return Number.isFinite(raw) ? raw : null
}

/** Clamps and writes a single raw cell value into a Uint8Array at byte offset. */
function writeRawCellInPlace(img: Uint8Array, offset: number, d: DataLayout, rawValue: number): boolean {
  const [lo, hi] = rawBounds(d)
  const clamped = d.float
    ? Math.min(hi, Math.max(lo, rawValue))
    : Math.round(Math.min(hi, Math.max(lo, rawValue)))

  const dv = new DataView(img.buffer, img.byteOffset, img.byteLength)
  const le = d.endian === 'little'
  const prev = readRawCell(img, offset, d)

  if (d.float && d.bits === 32) {
    dv.setFloat32(offset, clamped, le)
    return Math.abs(dv.getFloat32(offset, le) - prev) > 1e-7
  }
  if (d.bits === 8) {
    if (d.signed) dv.setInt8(offset, clamped)
    else dv.setUint8(offset, clamped)
  } else if (d.bits === 16) {
    if (d.signed) dv.setInt16(offset, clamped, le)
    else dv.setUint16(offset, clamped, le)
  } else {
    if (d.signed) dv.setInt32(offset, clamped, le)
    else dv.setUint32(offset, clamped, le)
  }
  return readRawCell(img, offset, d) !== prev
}

/**
 * Returns a defensive copy of `img` with a single calibration cell updated.
 */
export function writeMapCell(
  doc: XdfDocument,
  obj: XdfObject,
  img: Uint8Array,
  row: number,
  col: number,
  targetValue: number,
  mode: 'phys' | 'raw' = 'phys',
  applyBaseOffset = false
): EditPatchResult {
  return writeMapCellsBulk(
    doc,
    obj,
    img,
    [{ r: row, c: col }],
    { kind: 'set', value: targetValue },
    mode,
    applyBaseOffset
  )
}

/**
 * Applies a bulk calibration operation (set, add, percent, or 2D/1D interpolation)
 * to a list of cells, returning a new defensive Uint8Array copy.
 */
export function writeMapCellsBulk(
  doc: XdfDocument,
  obj: XdfObject,
  img: Uint8Array,
  coords: CellCoord[],
  op: BulkEditOp,
  mode: 'phys' | 'raw' = 'phys',
  applyBaseOffset = false
): EditPatchResult {
  const next = new Uint8Array(img)
  if (coords.length === 0 || !widthOK(obj.data) || obj.kind === 'flag') {
    return { bytes: next, changedCells: 0, changedBytes: 0 }
  }

  const addr = effectiveAddress(obj.address, doc, applyBaseOffset)
  if (!fits(addr, obj.rows, obj.cols, obj.data, next)) {
    return { bytes: next, changedCells: 0, changedBytes: 0 }
  }

  const validCoords = coords.filter(
    (p) => p.r >= 0 && p.r < obj.rows && p.c >= 0 && p.c < obj.cols
  )
  if (validCoords.length === 0) {
    return { bytes: next, changedCells: 0, changedBytes: 0 }
  }

  let changedCells = 0

  if (op.kind === 'interpolate') {
    let rMin = Infinity
    let rMax = -Infinity
    let cMin = Infinity
    let cMax = -Infinity
    for (const p of validCoords) {
      if (p.r < rMin) rMin = p.r
      if (p.r > rMax) rMax = p.r
      if (p.c < cMin) cMin = p.c
      if (p.c > cMax) cMax = p.c
    }
    if (rMin === rMax && cMin === cMax) {
      return { bytes: next, changedCells: 0, changedBytes: 0 }
    }

    const readVal = (r: number, c: number): number | null => {
      const off = addr + cellOffset(obj.data, r, c, obj.rows, obj.cols)
      const rv = readRawCell(img, off, obj.data)
      return mode === 'raw' ? rv : applyConversion(obj.conversion, rv)
    }

    const tl = readVal(rMin, cMin)
    const tr = readVal(rMin, cMax)
    const bl = readVal(rMax, cMin)
    const br = readVal(rMax, cMax)
    if (tl === null || tr === null || bl === null || br === null) {
      return { bytes: next, changedCells: 0, changedBytes: 0 }
    }

    for (const p of validCoords) {
      const tx = cMax === cMin ? 0 : (p.c - cMin) / (cMax - cMin)
      const ty = rMax === rMin ? 0 : (p.r - rMin) / (rMax - rMin)
      const top = tl + (tr - tl) * tx
      const bot = bl + (br - bl) * tx
      const interpVal = top + (bot - top) * ty
      const targetRaw =
        mode === 'raw' ? interpVal : invertConversion(obj.conversion, interpVal, obj.data)
      if (targetRaw === null) continue
      const off = addr + cellOffset(obj.data, p.r, p.c, obj.rows, obj.cols)
      if (writeRawCellInPlace(next, off, obj.data, targetRaw)) {
        changedCells++
      }
    }
  } else {
    for (const p of validCoords) {
      const off = addr + cellOffset(obj.data, p.r, p.c, obj.rows, obj.cols)
      const currentRaw = readRawCell(img, off, obj.data)
      const currentVal = mode === 'raw' ? currentRaw : applyConversion(obj.conversion, currentRaw)
      if (currentVal === null) continue

      let desiredVal: number
      if (op.kind === 'set') {
        desiredVal = op.value
      } else if (op.kind === 'add') {
        desiredVal = currentVal + op.value
      } else {
        desiredVal = currentVal * (1 + op.value / 100)
      }

      const targetRaw =
        mode === 'raw' ? desiredVal : invertConversion(obj.conversion, desiredVal, obj.data)
      if (targetRaw === null) continue

      if (writeRawCellInPlace(next, off, obj.data, targetRaw)) {
        changedCells++
      }
    }
  }

  const diff = diffBinBuffers(img, next)
  return { bytes: next, changedCells, changedBytes: diff.changedBytes }
}

/** Toggles an XDFFLAG bitmask in a defensive copy of `img`. */
export function writeFlagBit(
  doc: XdfDocument,
  obj: XdfObject,
  img: Uint8Array,
  enabled: boolean,
  applyBaseOffset = false
): EditPatchResult {
  const next = new Uint8Array(img)
  if (obj.kind !== 'flag' || !widthOK(obj.data)) {
    return { bytes: next, changedCells: 0, changedBytes: 0 }
  }
  const addr = effectiveAddress(obj.address, doc, applyBaseOffset)
  if (!fits(addr, 1, 1, obj.data, next)) {
    return { bytes: next, changedCells: 0, changedBytes: 0 }
  }

  const mask = obj.mask ?? 0x01
  const current = Math.trunc(readRawCell(next, addr, obj.data))
  const updated = enabled ? current | mask : current & ~mask
  const changed = writeRawCellInPlace(next, addr, obj.data, updated)
  const diff = diffBinBuffers(img, next)
  return { bytes: next, changedCells: changed ? 1 : 0, changedBytes: diff.changedBytes }
}

/** Reverts specific cells of an object back to the original stock BIN bytes. */
export function revertMapCells(
  doc: XdfDocument,
  obj: XdfObject,
  original: Uint8Array,
  current: Uint8Array,
  coords: CellCoord[],
  applyBaseOffset = false
): EditPatchResult {
  const next = new Uint8Array(current)
  const addr = effectiveAddress(obj.address, doc, applyBaseOffset)
  const byteWidth = Math.max(1, obj.data.bits / 8)
  if (
    original.length !== current.length ||
    !fits(addr, obj.rows, obj.cols, obj.data, next)
  ) {
    return { bytes: next, changedCells: 0, changedBytes: 0 }
  }

  let changedCells = 0
  for (const p of coords) {
    if (p.r < 0 || p.r >= obj.rows || p.c < 0 || p.c >= obj.cols) continue
    const off = addr + cellOffset(obj.data, p.r, p.c, obj.rows, obj.cols)
    let cellChanged = false
    for (let b = 0; b < byteWidth; b++) {
      if (next[off + b] !== original[off + b]) {
        next[off + b] = original[off + b]
        cellChanged = true
      }
    }
    if (cellChanged) changedCells++
  }

  const diff = diffBinBuffers(current, next)
  return { bytes: next, changedCells, changedBytes: diff.changedBytes }
}

/** Compares two equal-length BIN buffers and returns a diff summary. */
export function diffBinBuffers(original: Uint8Array | null, current: Uint8Array | null): BinDiffSummary {
  if (!original || !current || original.length !== current.length) {
    return { changedBytes: 0, firstChangedOffset: null, lastChangedOffset: null }
  }
  let changedBytes = 0
  let firstChangedOffset: number | null = null
  let lastChangedOffset: number | null = null
  for (let i = 0; i < original.length; i++) {
    if (original[i] !== current[i]) {
      changedBytes++
      if (firstChangedOffset === null) firstChangedOffset = i
      lastChangedOffset = i
    }
  }
  return { changedBytes, firstChangedOffset, lastChangedOffset }
}


#!/usr/bin/env node
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const catalogFile = path.join(root, 'src/lib/rom-catalog.ts')
const evidenceFile = path.join(root, 'ROM_SOURCE_EVIDENCE.json')
const outputFile = path.join(root, 'ROM_FILE_AUDIT.csv')
const shouldWrite = process.argv.includes('--write')

function propertyValue(object, propertyName) {
  const property = object.properties.find((candidate) =>
    ts.isPropertyAssignment(candidate) &&
    ((ts.isIdentifier(candidate.name) && candidate.name.text === propertyName) ||
      (ts.isStringLiteral(candidate.name) && candidate.name.text === propertyName))
  )
  if (!property || !ts.isPropertyAssignment(property)) return undefined
  const value = property.initializer
  if (ts.isStringLiteral(value) || ts.isNoSubstitutionTemplateLiteral(value)) return value.text
  if (ts.isNumericLiteral(value)) return Number(value.text)
  if (value.kind === ts.SyntaxKind.TrueKeyword) return true
  if (value.kind === ts.SyntaxKind.FalseKeyword) return false
  return undefined
}

function findCatalogArray(node) {
  if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === 'ROM_CATALOG') {
    if (node.initializer && ts.isArrayLiteralExpression(node.initializer)) return node.initializer
  }
  let found
  ts.forEachChild(node, (child) => {
    if (!found) found = findCatalogArray(child)
  })
  return found
}

function csvCell(value) {
  const text = value === undefined || value === null ? '' : String(value)
  return `"${text.replaceAll('"', '""')}"`
}

const source = await readFile(catalogFile, 'utf8')
const ast = ts.createSourceFile(catalogFile, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
const catalog = findCatalogArray(ast)
if (!catalog) throw new Error(`Could not locate ROM_CATALOG in ${path.relative(root, catalogFile)}`)

const evidence = JSON.parse(await readFile(evidenceFile, 'utf8'))
const rows = []
const failures = []

for (const node of catalog.elements) {
  if (!ts.isObjectLiteralExpression(node)) continue
  const id = propertyValue(node, 'id')
  const model = propertyValue(node, 'model')
  const partNumber = propertyValue(node, 'partNumber')
  const type = propertyValue(node, 'type')
  const filePath = propertyValue(node, 'filePath')
  const flashSizeKB = propertyValue(node, 'flashSizeKB')
  const availability = propertyValue(node, 'availability') || 'available'
  const evidenceRecord = evidence.records?.[id] || {}
  const candidateEvidence = evidenceRecord.nearbyButNotEquivalentCandidate || {}
  const sourceSha256 = evidenceRecord.sourceSha256 || candidateEvidence.sourceBinSha256 || ''
  const sourcePath = evidenceRecord.sourcePath || candidateEvidence.sourceBinPath || ''
  const localXdfPath = evidenceRecord.localXdfPath || ''
  const sourceXdfSha256 = evidenceRecord.sourceXdfSha256 || candidateEvidence.sourceXdfSha256 || ''
  const sourceXdfPath = evidenceRecord.sourceXdfPath || candidateEvidence.sourceXdfPath || ''
  const note = evidenceRecord.note || evidenceRecord.sourceSearch || evidenceRecord.availabilityReason || ''
  const hasSourceEvidence = Boolean(sourcePath || sourceSha256 || sourceXdfPath || sourceXdfSha256 || evidenceRecord.sourceStockSizeBytes)
  const expectedBytes = Number.isFinite(flashSizeKB) ? flashSizeKB * 1024 : ''

  let actualBytes = ''
  let sha256 = ''
  let auditStatus = 'UNVERIFIED'
  let localXdfBytes = ''
  let localXdfSha256 = ''
  let xdfAuditStatus = ''

  if (localXdfPath && sourceXdfSha256) {
    const localXdf = path.resolve(root, localXdfPath)
    try {
      const xdfBytes = await readFile(localXdf)
      localXdfBytes = xdfBytes.length
      localXdfSha256 = createHash('sha256').update(xdfBytes).digest('hex')
      xdfAuditStatus = localXdfSha256 === sourceXdfSha256 ? 'SOURCE_HASH_MATCH' : 'SOURCE_HASH_MISMATCH'
      if (xdfAuditStatus === 'SOURCE_HASH_MISMATCH') failures.push(`${id}: local XDF SHA-256 differs from source evidence`)
    } catch {
      xdfAuditStatus = 'XDF_MISSING'
      failures.push(`${id}: local XDF missing at ${localXdfPath}`)
    }
  }

  if (availability === 'blocked') {
    auditStatus = 'BLOCKED'
    const localPath = path.resolve(root, 'public', String(filePath || '').replace(/^[/\\]+/, ''))
    const publicRoot = `${path.resolve(root, 'public')}${path.sep}`
    if (filePath && localPath.startsWith(publicRoot)) {
      try {
        const bytes = await readFile(localPath)
        actualBytes = bytes.length
        sha256 = createHash('sha256').update(bytes).digest('hex')
      } catch {
        // Blocked records may intentionally have no local file yet.
      }
    }
  } else {
    if (!filePath || !String(filePath).startsWith('/bins/')) {
      auditStatus = 'INVALID_PATH'
      failures.push(`${id}: path must start with /bins/`)
    } else {
      const localPath = path.resolve(root, 'public', String(filePath).replace(/^[/\\]+/, ''))
      const publicRoot = `${path.resolve(root, 'public')}${path.sep}`
      if (!localPath.startsWith(publicRoot)) {
        auditStatus = 'INVALID_PATH'
        failures.push(`${id}: path escapes public/`)
      } else {
        try {
          const bytes = await readFile(localPath)
          actualBytes = bytes.length
          sha256 = createHash('sha256').update(bytes).digest('hex')
          if (expectedBytes && actualBytes !== expectedBytes) {
            auditStatus = 'SIZE_MISMATCH'
            failures.push(`${id}: expected ${expectedBytes} bytes, found ${actualBytes}`)
          } else if (sourceSha256 && sha256 !== sourceSha256) {
            auditStatus = 'SOURCE_HASH_MISMATCH'
            failures.push(`${id}: local SHA-256 differs from source evidence`)
          } else if (sourceSha256) {
            auditStatus = 'SOURCE_HASH_MATCH'
          } else {
            auditStatus = 'SIZE_MATCH_UNVERIFIED'
          }
        } catch {
          auditStatus = 'MISSING'
          failures.push(`${id}: missing file ${filePath}`)
        }
      }
    }
  }

  rows.push([
    id,
    model,
    partNumber,
    type,
    availability,
    flashSizeKB,
    expectedBytes,
    filePath,
    actualBytes,
    sha256,
    auditStatus,
    hasSourceEvidence ? evidence.sourceRepo : '',
    hasSourceEvidence ? evidence.sourceCommit : '',
    sourcePath,
    sourceSha256,
    sourceXdfPath,
    localXdfPath,
    localXdfBytes,
    localXdfSha256,
    sourceXdfSha256,
    xdfAuditStatus,
    note
  ])
}

const rowById = new Map(rows.map((row) => [row[0], row]))
for (const id of ['w110i_kww_stock', 'w125i_whale_stock']) {
  const row = rowById.get(id)
  if (!row || row[10] !== 'SOURCE_HASH_MATCH') failures.push(`${id}: required source-verified stock ROM is not available with a matching hash`)
}
for (const id of ['w125i_led_stock', 'w125i_16000rpm_mod']) {
  const row = rowById.get(id)
  if (!row || row[4] !== 'blocked' || row[10] !== 'BLOCKED') failures.push(`${id}: must remain blocked until evidence is verified`)
}
const modifiedKyz = rowById.get('w125i_16000rpm_mod')
if (modifiedKyz && modifiedKyz[8] !== 65536) failures.push('w125i_16000rpm_mod: expected blocked local candidate to remain 65536 bytes')
const kyzStock = rowById.get('w125i_whale_stock')
if (kyzStock && kyzStock[20] !== 'SOURCE_HASH_MATCH') failures.push('w125i_whale_stock: associated local XDF must match the source evidence hash')
if (kyzStock && kyzStock[6] !== 49152) failures.push('w125i_whale_stock: expected source-verified stock image size is 49152 bytes')

const pathGroups = new Map()
const hashGroups = new Map()
for (const row of rows) {
  const id = row[0]
  const filePath = row[7]
  const sha256 = row[9]
  if (filePath) pathGroups.set(filePath, [...(pathGroups.get(filePath) || []), id])
  if (sha256) hashGroups.set(sha256, [...(hashGroups.get(sha256) || []), id])
}
for (const row of rows) {
  const pathIds = pathGroups.get(row[7]) || []
  const hashIds = hashGroups.get(row[9]) || []
  row.push(pathIds.length > 1 ? pathIds.filter((id) => id !== row[0]).join(';') : '')
  row.push(hashIds.length > 1 ? hashIds.filter((id) => id !== row[0]).join(';') : '')
}

const duplicatePaths = [...pathGroups].filter(([, ids]) => ids.length > 1)
const duplicateHashes = [...hashGroups].filter(([, ids]) => ids.length > 1)
const header = [
  'id', 'model', 'partNumber', 'type', 'availability', 'declaredFlashSizeKB', 'expectedBytes',
  'filePath', 'actualBytes', 'localSha256', 'auditStatus', 'sourceRepo', 'sourceCommit',
  'sourcePath', 'sourceSha256', 'sourceXdfPath', 'localXdfPath', 'localXdfBytes', 'localXdfSha256',
  'sourceXdfSha256', 'xdfAuditStatus', 'note', 'duplicatePathIds', 'duplicateContentIds'
]
const csv = [header, ...rows].map((row) => row.map(csvCell).join(',')).join('\n') + '\n'

if (shouldWrite) {
  await writeFile(outputFile, csv, 'utf8')
  console.log(`Wrote ${path.relative(root, outputFile)} (${rows.length} catalog entries).`)
} else {
  console.log(`Audited ${rows.length} ROM catalog entries (use --write to update ${path.relative(root, outputFile)}).`)
}

for (const row of rows) console.log(`${row[0]}\t${row[10]}\t${row[7]}\t${row[8] || '-'} bytes`)
if (failures.length) {
  console.error(`\n${failures.length} audit failure(s):`)
  for (const failure of failures) console.error(`- ${failure}`)
  process.exitCode = 1
} else {
  console.log('\nNo active path, declared-size, or source-hash failures.')
}
if (duplicatePaths.length) {
  console.log(`\nRepeated catalog paths (${duplicatePaths.length}):`)
  for (const [filePath, ids] of duplicatePaths) console.log(`- ${filePath}: ${ids.join(', ')}`)
}
if (duplicateHashes.length) {
  console.log(`\nRepeated file contents (${duplicateHashes.length}):`)
  for (const [hash, ids] of duplicateHashes) console.log(`- ${hash}: ${ids.join(', ')}`)
}

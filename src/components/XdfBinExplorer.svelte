<script lang="ts">
  import { onMount } from 'svelte'
  import { analyzeBinData, type BinAnalysisResult } from '../lib/ecu-analyzer'
  import {
    parseXdfBytes,
    viewMap,
    formatNum,
    formatDataType,
    exportMapCsv,
    writeMapCell,
    writeMapCellsBulk,
    writeFlagBit,
    revertMapCells,
    diffBinBuffers,
    type XdfDocument,
    type XdfBinaryError,
    type XdfObject,
    type MapView,
    type MapShape,
    type CellCoord,
    type BulkEditOp,
  } from '../lib/xdfkit'
  import { XDF_BIN_PRESETS, type XdfBinPreset } from '../lib/xdf-presets'

  // Loaded XDF state
  let xdfDoc: XdfDocument | null = null
  let xdfError: XdfBinaryError | { format: 'invalid'; fileName: string; message: string } | null = null
  let xdfFileName = ''
  let applyBaseOffset = false

  // Loaded BIN state (original stock copy + editable working copy + undo/redo stack)
  let originalBinBytes: Uint8Array | null = null
  let binBytes: Uint8Array | null = null
  let binFileName = ''
  let originalAnalysis: BinAnalysisResult | null = null
  let binAnalysis: BinAnalysisResult | null = null
  let undoStack: Uint8Array[] = []
  let redoStack: Uint8Array[] = []
  const MAX_HISTORY = 50

  // Editor & UI state
  let editMode = true
  let selectedPresetId = ''
  let loadingPreset = false
  let presetError = ''
  let editorStatus = ''
  let searchQuery = ''
  let selectedCategory = 'all'
  let selectedShape: 'all' | MapShape = 'all'
  let selectedObjIndex = 0
  let valueMode: 'phys' | 'diff' | 'raw' | 'hex' = 'phys'
  let showCurve = true
  let showHexPreview = false
  let showWarnings = false
  let hoverPoint: number | null = null
  let dragOverSlot: 'xdf' | 'bin' | null = null

  // 2D Cell Selection & Inline Editing state
  let anchorCell: CellCoord | null = null
  let focusCell: CellCoord | null = null
  let isSelecting = false
  let editingCell: CellCoord | null = null
  let editingDraft = ''
  let bulkOpKind: 'set' | 'add' | 'percent' = 'percent'
  let bulkInputValue = '5'
  let scalarDraft = ''

  let xdfInput: HTMLInputElement
  let binInput: HTMLInputElement

  // Auto-load first real Honda MSX K26-B02 pair on mount so the 2D table editor is immediately ready
  onMount(() => {
    if (!xdfDoc && !binBytes && XDF_BIN_PRESETS.length > 0) {
      void loadPreset(XDF_BIN_PRESETS[0])
    }
  })

  // Filtered list of XDF maps
  $: filteredObjects = xdfDoc
    ? xdfDoc.objects.filter((o) => {
        if (selectedShape !== 'all' && o.shape !== selectedShape) return false
        if (selectedCategory !== 'all') {
          if (selectedCategory === '__none__') {
            if (o.categoryNames.length > 0) return false
          } else if (!o.categoryNames.includes(selectedCategory)) {
            return false
          }
        }
        const q = searchQuery.trim().toLowerCase()
        if (!q) return true
        const addrHex = `0x${o.address.toString(16).toLowerCase()}`
        return (
          o.title.toLowerCase().includes(q) ||
          o.description.toLowerCase().includes(q) ||
          addrHex.includes(q) ||
          o.categoryNames.some((c) => c.toLowerCase().includes(q))
        )
      })
    : []

  $: selectedObj =
    xdfDoc && xdfDoc.objects[selectedObjIndex]
      ? xdfDoc.objects[selectedObjIndex]
      : filteredObjects[0] ?? null

  $: currentView =
    xdfDoc && selectedObj ? viewMap(xdfDoc, selectedObj, binBytes, applyBaseOffset) : null

  $: stockView =
    xdfDoc && selectedObj && originalBinBytes
      ? viewMap(xdfDoc, selectedObj, originalBinBytes, applyBaseOffset)
      : null

  $: diffSummary = diffBinBuffers(originalBinBytes, binBytes)

  // Track selection rectangle bounds
  $: selBounds =
    anchorCell && focusCell
      ? {
          rMin: Math.min(anchorCell.r, focusCell.r),
          rMax: Math.max(anchorCell.r, focusCell.r),
          cMin: Math.min(anchorCell.c, focusCell.c),
          cMax: Math.max(anchorCell.c, focusCell.c),
        }
      : null

  $: selectedCoords = computeSelectedCoords(selBounds)
  $: selectedCount = selectedCoords.length

  $: mapChangedCellCount = countMapChangedCells(currentView, stockView)

  $: if (currentView && currentView.obj.shape === 'value' && currentView.cells[0]?.[0] !== undefined) {
    const val = valueMode === 'raw' ? currentView.raw[0]?.[0] : currentView.cells[0]?.[0]
    scalarDraft = val !== null && val !== undefined ? formatNum(val, valueMode === 'raw' ? 0 : currentView.obj.precision) : ''
  }

  $: tableCount = xdfDoc ? xdfDoc.objects.filter((o) => o.kind === 'table').length : 0
  $: constCount = xdfDoc ? xdfDoc.objects.filter((o) => o.kind === 'constant').length : 0
  $: flagCount = xdfDoc ? xdfDoc.objects.filter((o) => o.kind === 'flag').length : 0
  $: sizeMismatch =
    xdfDoc && binBytes && xdfDoc.regionSize > 0 && xdfDoc.regionSize !== binBytes.length
      ? `ขนาด REGION ใน XDF (${(xdfDoc.regionSize / 1024).toFixed(0)} KB / 0x${xdfDoc.regionSize.toString(16).toUpperCase()}) ต่างจากไฟล์ BIN (${(binBytes.length / 1024).toFixed(0)} KB / 0x${binBytes.length.toString(16).toUpperCase()})`
      : ''

  // 1D Curve series extraction (live edited + optional stock baseline)
  $: curveData = computeCurveData(currentView, stockView)

  interface CurveSeries {
    xs: number[]
    ys: (number | null)[]
    stockYs: (number | null)[] | null
    xLabels: string[]
    xUnits: string
    yUnits: string
    yPrec: number
    xMin: number
    xMax: number
    yMin: number
    yMax: number
  }

  function computeSelectedCoords(
    b: { rMin: number; rMax: number; cMin: number; cMax: number } | null
  ): CellCoord[] {
    if (!b) return []
    const out: CellCoord[] = []
    for (let r = b.rMin; r <= b.rMax; r++) {
      for (let c = b.cMin; c <= b.cMax; c++) {
        out.push({ r, c })
      }
    }
    return out
  }

  function isCellSelected(r: number, c: number, b: typeof selBounds): boolean {
    if (!b) return false
    return r >= b.rMin && r <= b.rMax && c >= b.cMin && c <= b.cMax
  }

  function isCellModified(r: number, c: number, cur: MapView | null, orig: MapView | null): boolean {
    if (!cur || !orig) return false
    const a = cur.raw[r]?.[c]
    const b = orig.raw[r]?.[c]
    if (a === null || a === undefined || b === null || b === undefined) return false
    return Math.abs(a - b) > 1e-7
  }

  function countMapChangedCells(cur: MapView | null, orig: MapView | null): number {
    if (!cur || !orig || cur.raw.length === 0) return 0
    let count = 0
    for (let r = 0; r < cur.raw.length; r++) {
      for (let c = 0; c < cur.raw[r].length; c++) {
        if (isCellModified(r, c, cur, orig)) count++
      }
    }
    return count
  }

  function computeCurveData(view: MapView | null, stock: MapView | null): CurveSeries | null {
    if (!view || view.obj.shape !== '1d' || view.cells.length === 0) return null
    const isVertical = view.obj.rows > 1 && view.obj.cols === 1
    const ys: (number | null)[] = isVertical
      ? view.cells.map((r) => r[0])
      : view.cells[0] ?? []
    if (ys.length < 2) return null

    const stockYs: (number | null)[] | null =
      stock && stock.cells.length > 0
        ? isVertical
          ? stock.cells.map((r) => r[0])
          : stock.cells[0] ?? null
        : null

    const axis = isVertical ? view.y : view.x
    const axisFinite =
      axis.values.length === ys.length &&
      axis.values.every((v): v is number => v !== null && Number.isFinite(v))

    let monotonic = false
    if (axisFinite) {
      const vals = axis.values as number[]
      const up = vals[1] > vals[0]
      monotonic = vals.every((v, i) => i === 0 || (up ? v > vals[i - 1] : v < vals[i - 1]))
    }

    const xs = monotonic ? (axis.values as number[]) : ys.map((_, i) => i)
    const xLabels =
      axis.labels.length === ys.length
        ? axis.labels
        : ys.map((_, i) => String(i))

    let yMin = Infinity
    let yMax = -Infinity
    for (const v of ys) {
      if (v !== null && Number.isFinite(v)) {
        if (v < yMin) yMin = v
        if (v > yMax) yMax = v
      }
    }
    if (stockYs) {
      for (const v of stockYs) {
        if (v !== null && Number.isFinite(v)) {
          if (v < yMin) yMin = v
          if (v > yMax) yMax = v
        }
      }
    }
    if (!(yMin <= yMax)) return null

    const xMin = Math.min(...xs)
    const xMax = Math.max(...xs)

    return {
      xs,
      ys,
      stockYs,
      xLabels,
      xUnits: axis.units,
      yUnits: view.obj.units,
      yPrec: view.obj.precision,
      xMin,
      xMax,
      yMin,
      yMax,
    }
  }

  function clearSelection() {
    anchorCell = null
    focusCell = null
    editingCell = null
    isSelecting = false
  }

  function loadXdfBuffer(buf: Uint8Array, name: string) {
    xdfFileName = name
    presetError = ''
    editorStatus = ''
    clearSelection()
    const res = parseXdfBytes(buf, name)
    if (res.ok) {
      xdfDoc = res.doc
      xdfError = null
      selectedCategory = 'all'
      selectedShape = 'all'
      searchQuery = ''
      // Prefer the first 2D table so the user sees a rich 2D calibration table immediately
      const first2d = res.doc.objects.find((o) => o.shape === '2d')
      selectedObjIndex = first2d ? first2d.index : res.doc.objects.length > 0 ? 0 : -1
      applyBaseOffset = false
      showWarnings = false
    } else {
      xdfDoc = null
      xdfError = res.error
    }
  }

  function loadBinBuffer(buf: Uint8Array, name: string) {
    originalBinBytes = new Uint8Array(buf)
    binBytes = new Uint8Array(buf)
    binFileName = name
    originalAnalysis = analyzeBinData(originalBinBytes, name)
    binAnalysis = originalAnalysis
    undoStack = []
    redoStack = []
    presetError = ''
    editorStatus = ''
    clearSelection()
  }

  function commitBinEdit(nextBytes: Uint8Array, message: string) {
    if (!binBytes) return
    undoStack = [...undoStack.slice(-(MAX_HISTORY - 1)), new Uint8Array(binBytes)]
    redoStack = []
    binBytes = nextBytes
    binAnalysis = analyzeBinData(binBytes, binFileName)
    editorStatus = message
  }

  function handleUndo() {
    if (!binBytes || undoStack.length === 0) return
    const prev = undoStack[undoStack.length - 1]
    undoStack = undoStack.slice(0, -1)
    redoStack = [...redoStack, new Uint8Array(binBytes)]
    binBytes = prev
    binAnalysis = analyzeBinData(binBytes, binFileName)
    editingCell = null
    editorStatus = 'ย้อนกลับ (Undo) 1 ขั้นตอน'
  }

  function handleRedo() {
    if (!binBytes || redoStack.length === 0) return
    const next = redoStack[redoStack.length - 1]
    redoStack = redoStack.slice(0, -1)
    undoStack = [...undoStack, new Uint8Array(binBytes)]
    binBytes = next
    binAnalysis = analyzeBinData(binBytes, binFileName)
    editingCell = null
    editorStatus = 'ทำซ้ำ (Redo) 1 ขั้นตอน'
  }

  function handleResetAllToStock() {
    if (!originalBinBytes || !binBytes || diffSummary.changedBytes === 0) return
    commitBinEdit(new Uint8Array(originalBinBytes), 'คืนค่าตารางทั้งหมดกลับเป็นไฟล์ BIN เดิม (Stock) แล้ว')
  }

  function applyBulkOperation(op: BulkEditOp, coordsOverride?: CellCoord[]) {
    if (!xdfDoc || !selectedObj || !binBytes) return
    const coords = coordsOverride ?? selectedCoords
    if (coords.length === 0) {
      editorStatus = 'คลิกเลือกช่องในตาราง 2D ก่อนปรับค่า'
      return
    }
    const mode = valueMode === 'raw' || valueMode === 'hex' ? 'raw' : 'phys'
    const res = writeMapCellsBulk(xdfDoc, selectedObj, binBytes, coords, op, mode, applyBaseOffset)
    if (res.changedCells === 0) {
      editorStatus = 'ไม่มีค่าที่เปลี่ยนแปลง (อาจติดขอบเขตต่ำสุด/สูงสุดของชนิดข้อมูล)'
      return
    }
    const opDesc =
      op.kind === 'interpolate'
        ? 'เกลี่ยค่า (Interpolate)'
        : op.kind === 'set'
          ? `ตั้งค่า = ${op.value}`
          : op.kind === 'add'
            ? `ปรับ ${op.value >= 0 ? '+' : ''}${op.value}`
            : `ปรับ ${op.value >= 0 ? '+' : ''}${op.value}%`
    commitBinEdit(res.bytes, `${opDesc} · แก้ไข ${res.changedCells} ช่อง (${res.changedBytes} bytes)`)
  }

  function handleCustomBulkApply() {
    const val = Number(bulkInputValue.trim())
    if (!Number.isFinite(val)) {
      editorStatus = 'กรุณากรอกตัวเลขที่ถูกต้อง'
      return
    }
    if (bulkOpKind === 'set') applyBulkOperation({ kind: 'set', value: val })
    else if (bulkOpKind === 'add') applyBulkOperation({ kind: 'add', value: val })
    else applyBulkOperation({ kind: 'percent', value: val })
  }

  function handleRevertSelection() {
    if (!xdfDoc || !selectedObj || !originalBinBytes || !binBytes || selectedCoords.length === 0) return
    const res = revertMapCells(xdfDoc, selectedObj, originalBinBytes, binBytes, selectedCoords, applyBaseOffset)
    if (res.changedCells === 0) {
      editorStatus = 'ช่องที่เลือกตรงกับค่าเดิมอยู่แล้ว'
      return
    }
    commitBinEdit(res.bytes, `คืนค่าเดิม (Stock) ${res.changedCells} ช่องที่เลือก`)
  }

  function handleToggleFlag(enabled: boolean) {
    if (!editMode || !xdfDoc || !selectedObj || !binBytes || selectedObj.kind !== 'flag') return
    const res = writeFlagBit(xdfDoc, selectedObj, binBytes, enabled, applyBaseOffset)
    if (res.changedCells > 0) {
      commitBinEdit(res.bytes, `ปรับ Flag "${selectedObj.title}" เป็น ${enabled ? 'ON (1)' : 'OFF (0)'}`)
    }
  }

  function handleApplyScalar() {
    if (!editMode || !xdfDoc || !selectedObj || !binBytes) return
    const num = Number(scalarDraft.trim())
    if (!Number.isFinite(num)) {
      editorStatus = 'กรุณากรอกตัวเลขที่ถูกต้อง'
      return
    }
    const mode = valueMode === 'raw' || valueMode === 'hex' ? 'raw' : 'phys'
    const res = writeMapCell(xdfDoc, selectedObj, binBytes, 0, 0, num, mode, applyBaseOffset)
    if (res.changedCells > 0) {
      commitBinEdit(res.bytes, `อัปเดตค่า "${selectedObj.title}" = ${num}`)
    } else {
      editorStatus = 'ค่าไม่เปลี่ยนแปลง'
    }
  }

  // Cell pointer & keyboard interactions
  function handleCellPointerDown(e: MouseEvent, r: number, c: number) {
    if (e.button !== 0) return
    if (editingCell && (editingCell.r !== r || editingCell.c !== c)) {
      commitInlineEdit()
    }
    if (e.shiftKey && anchorCell) {
      focusCell = { r, c }
    } else {
      anchorCell = { r, c }
      focusCell = { r, c }
      isSelecting = true
    }
  }

  function handleCellPointerEnter(r: number, c: number) {
    if (!isSelecting) return
    focusCell = { r, c }
  }

  function handleGlobalPointerUp() {
    isSelecting = false
  }

  function selectEntireRow(r: number) {
    if (!currentView) return
    editingCell = null
    anchorCell = { r, c: 0 }
    focusCell = { r, c: currentView.obj.cols - 1 }
  }

  function selectEntireCol(c: number) {
    if (!currentView) return
    editingCell = null
    anchorCell = { r: 0, c }
    focusCell = { r: currentView.obj.rows - 1, c }
  }

  function selectEntireTable() {
    if (!currentView) return
    editingCell = null
    anchorCell = { r: 0, c: 0 }
    focusCell = { r: currentView.obj.rows - 1, c: currentView.obj.cols - 1 }
  }

  function startInlineEdit(r: number, c: number) {
    if (!editMode || !currentView || !binBytes) return
    anchorCell = { r, c }
    focusCell = { r, c }
    editingCell = { r, c }
    const val = valueMode === 'raw' || valueMode === 'hex' ? currentView.raw[r]?.[c] : currentView.cells[r]?.[c]
    editingDraft =
      val !== null && val !== undefined
        ? formatNum(val, valueMode === 'raw' || valueMode === 'hex' ? 0 : currentView.obj.precision)
        : ''
  }

  function commitInlineEdit() {
    if (!editingCell || !xdfDoc || !selectedObj || !binBytes) {
      editingCell = null
      return
    }
    const { r, c } = editingCell
    const parsed = editingDraft.trim().startsWith('0x') || editingDraft.trim().startsWith('0X')
      ? parseInt(editingDraft.trim(), 16)
      : Number(editingDraft.trim())
    editingCell = null
    if (!Number.isFinite(parsed)) {
      editorStatus = 'ค่าที่กรอกไม่ใช่ตัวเลข'
      return
    }
    const mode = valueMode === 'raw' || valueMode === 'hex' ? 'raw' : 'phys'
    const res = writeMapCell(xdfDoc, selectedObj, binBytes, r, c, parsed, mode, applyBaseOffset)
    if (res.changedCells > 0) {
      commitBinEdit(res.bytes, `แก้ไขช่อง [R${r + 1}, C${c + 1}] = ${parsed}`)
    }
  }

  function handleWindowKeydown(e: KeyboardEvent) {
    // Ignore when typing inside search/select/input elements (except our inline cell input)
    const target = e.target as HTMLElement | null
    const isInput =
      target && (target.tagName === 'INPUT' || target.tagName === 'SELECT' || target.tagName === 'TEXTAREA')

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !isInput) {
      e.preventDefault()
      if (e.shiftKey) handleRedo()
      else handleUndo()
      return
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y' && !isInput) {
      e.preventDefault()
      handleRedo()
      return
    }

    if (isInput || !currentView || !editMode || currentView.cells.length === 0) return

    if (e.key === 'Enter' && anchorCell && !editingCell) {
      e.preventDefault()
      startInlineEdit(anchorCell.r, anchorCell.c)
      return
    }

    if (e.key === 'Escape') {
      editingCell = null
      return
    }

    if (anchorCell && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
      e.preventDefault()
      const base = focusCell ?? anchorCell
      let nr = base.r
      let nc = base.c
      if (e.key === 'ArrowUp') nr = Math.max(0, nr - 1)
      if (e.key === 'ArrowDown') nr = Math.min(currentView.obj.rows - 1, nr + 1)
      if (e.key === 'ArrowLeft') nc = Math.max(0, nc - 1)
      if (e.key === 'ArrowRight') nc = Math.min(currentView.obj.cols - 1, nc + 1)
      if (e.shiftKey) {
        focusCell = { r: nr, c: nc }
      } else {
        anchorCell = { r: nr, c: nc }
        focusCell = { r: nr, c: nc }
      }
      return
    }

    if (selectedCount > 0 && (e.key === '+' || e.key === '=')) {
      e.preventDefault()
      applyBulkOperation({ kind: 'percent', value: 1 })
    } else if (selectedCount > 0 && (e.key === '-' || e.key === '_')) {
      e.preventDefault()
      applyBulkOperation({ kind: 'percent', value: -1 })
    }
  }

  async function handleFileInput(e: Event, kind: 'xdf' | 'bin') {
    const input = e.target as HTMLInputElement
    const file = input.files?.[0]
    if (!file) return
    const buf = new Uint8Array(await file.arrayBuffer())
    if (kind === 'xdf') loadXdfBuffer(buf, file.name)
    else loadBinBuffer(buf, file.name)
    input.value = ''
  }

  async function handleDrop(e: DragEvent, kind: 'xdf' | 'bin') {
    e.preventDefault()
    dragOverSlot = null
    const file = e.dataTransfer?.files?.[0]
    if (!file) return
    const buf = new Uint8Array(await file.arrayBuffer())
    const lower = file.name.toLowerCase()
    if (lower.endsWith('.xdf') || lower.endsWith('.xml')) {
      loadXdfBuffer(buf, file.name)
    } else if (lower.endsWith('.bin') || lower.endsWith('.ori') || lower.endsWith('.rom')) {
      loadBinBuffer(buf, file.name)
    } else if (kind === 'xdf') {
      loadXdfBuffer(buf, file.name)
    } else {
      loadBinBuffer(buf, file.name)
    }
  }

  async function loadPreset(preset: XdfBinPreset) {
    loadingPreset = true
    presetError = ''
    selectedPresetId = preset.id
    try {
      const xdfResp = await fetch(preset.xdfPath)
      if (!xdfResp.ok) throw new Error(`โหลด XDF ไม่สำเร็จ (${xdfResp.status})`)
      const xdfBuf = new Uint8Array(await xdfResp.arrayBuffer())
      loadXdfBuffer(xdfBuf, preset.xdfName)

      if (preset.binPath && preset.binName) {
        const binResp = await fetch(preset.binPath)
        if (!binResp.ok) throw new Error(`โหลด BIN ไม่สำเร็จ (${binResp.status})`)
        const binBuf = new Uint8Array(await binResp.arrayBuffer())
        loadBinBuffer(binBuf, preset.binName)
      }
    } catch (err) {
      presetError = err instanceof Error ? err.message : String(err)
    } finally {
      loadingPreset = false
    }
  }

  function handlePresetChange(e: Event) {
    const id = (e.target as HTMLSelectElement).value
    const found = XDF_BIN_PRESETS.find((p) => p.id === id)
    if (found) void loadPreset(found)
  }

  function selectObject(obj: XdfObject) {
    selectedObjIndex = obj.index
    hoverPoint = null
    clearSelection()
  }

  function cellHeatStyle(
    val: number | null,
    lo: number | null,
    hi: number | null,
    isDiffMode: boolean
  ): string {
    if (isDiffMode) {
      if (val === null || Math.abs(val) < 1e-7) {
        return 'background: rgba(14, 28, 41, 0.5); color: #647c8f;'
      }
      if (val > 0) {
        return 'background: rgba(20, 96, 66, 0.85); color: #d8ffea;'
      }
      return 'background: rgba(128, 44, 52, 0.85); color: #ffdcdc;'
    }
    if (val === null || lo === null || hi === null || !(hi > lo)) {
      return 'background: rgba(20, 42, 60, 0.55); color: #dce8f2;'
    }
    const u = Math.min(1, Math.max(0, (val - lo) / (hi - lo)))
    let r: number, g: number, b: number
    if (u < 0.35) {
      const t = u / 0.35
      r = Math.round(14 + t * 8)
      g = Math.round(40 + t * 65)
      b = Math.round(78 + t * 44)
    } else if (u < 0.7) {
      const t = (u - 0.35) / 0.35
      r = Math.round(22 + t * 150)
      g = Math.round(105 + t * 42)
      b = Math.round(122 - t * 84)
    } else {
      const t = (u - 0.7) / 0.3
      r = Math.round(172 + t * 52)
      g = Math.round(147 - t * 80)
      b = Math.round(38 + t * 18)
    }
    const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255
    const ink = lum > 0.56 ? '#07111a' : '#f1f7fc'
    return `background: rgb(${r}, ${g}, ${b}); color: ${ink};`
  }

  function formatCellValue(view: MapView, stock: MapView | null, r: number, c: number): string {
    const phys = view.cells[r]?.[c]
    const raw = view.raw[r]?.[c]
    if (valueMode === 'diff') {
      const origPhys = stock?.cells[r]?.[c]
      if (phys === null || phys === undefined || origPhys === null || origPhys === undefined) return '—'
      const d = phys - origPhys
      if (Math.abs(d) < 1e-7) return '0'
      return `${d > 0 ? '+' : ''}${formatNum(d, view.obj.precision)}`
    }
    if (valueMode === 'hex') {
      if (raw === null || raw === undefined) return '—'
      const bits = view.obj.data.bits
      const mask = bits === 8 ? 0xff : bits === 16 ? 0xffff : 0xffffffff
      const hex = ((Math.trunc(raw) >>> 0) & mask)
        .toString(16)
        .toUpperCase()
        .padStart(bits / 4, '0')
      return `0x${hex}`
    }
    if (valueMode === 'raw') {
      return formatNum(raw, view.obj.data.float ? 4 : 0)
    }
    return formatNum(phys, view.obj.precision)
  }

  function formatHexDump(startAddr: number, bytes: Uint8Array): Array<{ addr: string; hex: string; ascii: string }> {
    const rows: Array<{ addr: string; hex: string; ascii: string }> = []
    for (let i = 0; i < bytes.length; i += 16) {
      const chunk = bytes.subarray(i, Math.min(bytes.length, i + 16))
      const addr = `0x${(startAddr + i).toString(16).toUpperCase().padStart(5, '0')}`
      const hex = Array.from(chunk)
        .map((b) => b.toString(16).toUpperCase().padStart(2, '0'))
        .join(' ')
      const ascii = Array.from(chunk)
        .map((b) => (b >= 32 && b <= 126 ? String.fromCharCode(b) : '.'))
        .join('')
      rows.push({ addr, hex, ascii })
    }
    return rows
  }

  function downloadCsv() {
    if (!currentView || currentView.cells.length === 0) return
    const csv = exportMapCsv(currentView, valueMode === 'raw')
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    const safeName = currentView.obj.title.replace(/[^a-zA-Z0-9ก-๛_-]+/g, '_').slice(0, 48) || 'map'
    a.href = url
    a.download = `${safeName}_${currentView.addressHex}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  function downloadEditedBin() {
    if (!binBytes) return
    const copy = new Uint8Array(binBytes)
    const blob = new Blob([copy], { type: 'application/octet-stream' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    const base = (binFileName || 'calibration').replace(/\.bin$/i, '')
    a.href = url
    a.download = `${base}_EDITED.bin`
    a.click()
    URL.revokeObjectURL(url)
    editorStatus = `บันทึกไฟล์ ${base}_EDITED.bin ลงเครื่องแล้ว (${diffSummary.changedBytes} bytes เปลี่ยนแปลง)`
  }

  function shapeLabel(shape: MapShape): string {
    if (shape === '2d') return '2D ตาราง'
    if (shape === '1d') return '1D กราฟ'
    if (shape === 'flag') return 'FLAG'
    return 'ค่าเดี่ยว'
  }

  // SVG Curve geometry helpers
  const SVG_W = 580
  const SVG_H = 230
  const SVG_M = { top: 16, right: 20, bottom: 36, left: 62 }

  function curveSvgPoints(series: CurveSeries) {
    const pad = (series.yMax - series.yMin) * 0.1 || Math.abs(series.yMin) * 0.05 || 1
    const yLo = series.yMin - pad
    const yHi = series.yMax + pad
    const px = (x: number) =>
      SVG_M.left + ((x - series.xMin) / (series.xMax - series.xMin || 1)) * (SVG_W - SVG_M.left - SVG_M.right)
    const py = (y: number) =>
      SVG_H - SVG_M.bottom - ((y - yLo) / (yHi - yLo || 1)) * (SVG_H - SVG_M.top - SVG_M.bottom)

    const pts = series.ys
      .map((y, i) => (y !== null && Number.isFinite(y) ? { i, x: px(series.xs[i]), y: py(y), val: y } : null))
      .filter((p): p is { i: number; x: number; y: number; val: number } => p !== null)

    const path = pts.map((p, k) => `${k === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')

    let stockPath = ''
    if (series.stockYs) {
      const sPts = series.stockYs
        .map((y, i) => (y !== null && Number.isFinite(y) ? { x: px(series.xs[i]), y: py(y) } : null))
        .filter((p): p is { x: number; y: number } => p !== null)
      stockPath = sPts.map((p, k) => `${k === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')
    }

    const ticksY = [0, 0.25, 0.5, 0.75, 1].map((u) => series.yMin + (series.yMax - series.yMin) * u)
    const n = series.ys.length
    const ticksX = n <= 2 ? [0, n - 1] : [0, Math.floor((n - 1) / 2), n - 1]

    return { pts, path, stockPath, ticksY, ticksX, px, py }
  }

  function handleCurvePointer(e: PointerEvent, pts: Array<{ i: number; x: number }>) {
    if (pts.length === 0) return
    const svg = e.currentTarget as SVGSVGElement
    const box = svg.getBoundingClientRect()
    const x = ((e.clientX - box.left) / box.width) * SVG_W
    let best = pts[0]
    for (const p of pts) {
      if (Math.abs(p.x - x) < Math.abs(best.x - x)) best = p
    }
    hoverPoint = best.i
  }
</script>

<svelte:window on:mouseup={handleGlobalPointerUp} on:keydown={handleWindowKeydown} />

<section class="xdf-desk" aria-label="หน้าจอปรับจูนตาราง 2D และแก้ไขไฟล์ BIN ด้วย XDFKIT-TH">
  <!-- Top Loader Card -->
  <div class="loader-card">
    <div class="card-heading">
      <div>
        <span class="eyebrow">CALIBRATIONS TABLE EDITOR · XDFKIT-TH</span>
        <h2>หน้าจอปรับจูนตาราง 2D & แก้ไขไฟล์ .BIN / .XDF</h2>
      </div>
      <div class="mode-switch">
        <button
          type="button"
          class="mode-btn"
          class:edit-active={editMode}
          on:click={() => {
            editMode = !editMode
            editingCell = null
          }}
        >
          {editMode ? '✎ โหมดแก้ไขตาราง: เปิด (Edit)' : '👁 โหมดดูอย่างเดียว (View)'}
        </button>
      </div>
    </div>

    <!-- Quick Paired Presets Bar -->
    <div class="preset-bar">
      <label for="preset-select">ชุดไฟล์ Honda XML XDF + BIN พร้อมเปิดจูนในเครื่อง:</label>
      <div class="preset-row">
        <select id="preset-select" value={selectedPresetId} on:change={handlePresetChange} disabled={loadingPreset}>
          <option value="">-- เลือกคู่ไฟล์ Honda จริงเพื่อเปิดดูและแก้ไขตาราง 2D --</option>
          {#each XDF_BIN_PRESETS as p}
            <option value={p.id}>{p.label}</option>
          {/each}
        </select>
        {#if diffSummary.changedBytes > 0}
          <button type="button" class="export-bin-btn" on:click={downloadEditedBin}>
            💾 บันทึก .BIN ที่แก้แล้ว ({diffSummary.changedBytes} B)
          </button>
        {/if}
      </div>
      {#if presetError}
        <div class="error-inline">{presetError}</div>
      {/if}
    </div>

    <!-- Local File Drop / Pick Slots -->
    <div class="file-slots">
      <div
        class="file-slot"
        class:loaded={!!xdfDoc}
        class:has-error={!!xdfError}
        class:drag-over={dragOverSlot === 'xdf'}
        role="button"
        tabindex="0"
        on:click={() => xdfInput.click()}
        on:keydown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            xdfInput.click()
          }
        }}
        on:dragover|preventDefault={() => (dragOverSlot = 'xdf')}
        on:dragleave={() => (dragOverSlot = null)}
        on:drop={(e) => void handleDrop(e, 'xdf')}
      >
        <div class="slot-head">
          <span class="slot-tag">1. ไฟล์นิยามแผนที่ (.XDF)</span>
          {#if xdfDoc}
            <span class="slot-ok">XML v{xdfDoc.version} · {xdfDoc.objects.length} รายการ</span>
          {:else if xdfError}
            <span class="slot-err">อ่านไม่ได้</span>
          {:else}
            <span class="slot-idle">คลิกหรือลากวางไฟล์</span>
          {/if}
        </div>
        <div class="slot-name">{xdfFileName || 'เลือกไฟล์ .xdf (รองรับ TunerPro XML & ภาษาไทย CP874)'}</div>
        {#if xdfDoc}
          <div class="slot-meta">
            <span>ตาราง {tableCount}</span>
            <span>ค่าเดี่ยว {constCount}</span>
            <span>Flag {flagCount}</span>
            {#if xdfDoc.regionSize > 0}
              <span>Region {(xdfDoc.regionSize / 1024).toFixed(0)} KB</span>
            {/if}
            {#if xdfDoc.thaiDecodedCount > 0}
              <span class="thai-pill">ไทย CP874: {xdfDoc.thaiDecodedCount}</span>
            {/if}
          </div>
        {/if}
      </div>

      <div
        class="file-slot"
        class:loaded={!!binBytes}
        class:modified={diffSummary.changedBytes > 0}
        class:drag-over={dragOverSlot === 'bin'}
        role="button"
        tabindex="0"
        on:click={() => binInput.click()}
        on:keydown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            binInput.click()
          }
        }}
        on:dragover|preventDefault={() => (dragOverSlot = 'bin')}
        on:dragleave={() => (dragOverSlot = null)}
        on:drop={(e) => void handleDrop(e, 'bin')}
      >
        <div class="slot-head">
          <span class="slot-tag">2. ไฟล์รอมกล่อง (.BIN)</span>
          {#if binBytes && binAnalysis}
            <span class="slot-ok">
              {(binBytes.length / 1024).toFixed(0)} KB
              {#if diffSummary.changedBytes > 0}
                · แก้แล้ว {diffSummary.changedBytes} B
              {/if}
            </span>
          {:else}
            <span class="slot-idle">คลิกหรือลากวางไฟล์</span>
          {/if}
        </div>
        <div class="slot-name">{binFileName || 'เลือกไฟล์ .bin (แก้ไขในหน่วยความจำเครื่องเท่านั้น)'}</div>
        {#if binAnalysis}
          <div class="slot-meta">
            <span>{binAnalysis.detectedId}</span>
            <span class:ck-good={binAnalysis.isValidChecksum}>
              CRC16 {binAnalysis.crc16} · H8 {binAnalysis.hondaChecksum8}
            </span>
            {#if originalAnalysis && diffSummary.changedBytes > 0}
              <span class="diff-pill">เดิม {originalAnalysis.crc16} → ใหม่ {binAnalysis.crc16}</span>
            {/if}
          </div>
        {/if}
      </div>
    </div>

    <input type="file" accept=".xdf,.xml" bind:this={xdfInput} on:change={(e) => void handleFileInput(e, 'xdf')} hidden />
    <input type="file" accept=".bin,.ori,.rom" bind:this={binInput} on:change={(e) => void handleFileInput(e, 'bin')} hidden />

    <!-- Binary XDF Diagnostic Alert -->
    {#if xdfError}
      <div class="diag-alert" class:binary={xdfError.format === 'binary-encrypted'}>
        <b>{xdfError.message}</b>
        {#if xdfError.format === 'binary-encrypted'}
          <div class="sig-line">Header signature: <code>{xdfError.signatureHex}</code> · ไฟล์: <code>{xdfError.fileName}</code></div>
          <p>{xdfError.guidance}</p>
        {/if}
      </div>
    {/if}

    <!-- Size mismatch or BASEOFFSET warnings -->
    {#if sizeMismatch}
      <div class="warn-strip">⚠️ {sizeMismatch} — ตรวจสอบให้แน่ใจว่าไฟล์ XDF และ BIN เป็นรุ่นเดียวกันก่อนแก้ไขค่า</div>
    {/if}

    {#if xdfDoc && (xdfDoc.baseOffset !== 0 || xdfDoc.warnings.length > 0)}
      <div class="xdf-meta-bar">
        {#if xdfDoc.baseOffset !== 0}
          <label class="toggle-check">
            <input type="checkbox" bind:checked={applyBaseOffset} />
            <span>
              ใช้ BASEOFFSET (0x{xdfDoc.baseOffset.toString(16).toUpperCase()} {xdfDoc.baseOffsetSubtract ? 'ลบออก' : 'บวกเพิ่ม'})
            </span>
          </label>
        {/if}
        {#if xdfDoc.warnings.length > 0}
          <button type="button" class="link-btn" on:click={() => (showWarnings = !showWarnings)}>
            {showWarnings ? 'ซ่อน' : 'ดู'}คำเตือนจากการ parse ({xdfDoc.warnings.length})
          </button>
        {/if}
      </div>
      {#if showWarnings && xdfDoc.warnings.length > 0}
        <ul class="warn-list">
          {#each xdfDoc.warnings as w}
            <li>{w}</li>
          {/each}
        </ul>
      {/if}
    {/if}
  </div>

  <!-- Main Split Explorer & Calibrations Editor Workspace -->
  {#if xdfDoc}
    <div class="explorer-split">
      <!-- Left: Map Navigator -->
      <aside class="map-sidebar" aria-label="รายการแผนที่ในไฟล์ XDF">
        <div class="sidebar-filters">
          <input
            type="search"
            class="search-box"
            bind:value={searchQuery}
            placeholder="ค้นหาชื่อตาราง, หมวดหมู่, หรือ 0xAddress…"
          />
          <div class="filter-row">
            <select bind:value={selectedCategory} aria-label="กรองตามหมวดหมู่">
              <option value="all">ทุกหมวด ({xdfDoc.objects.length})</option>
              {#each xdfDoc.categories as cat}
                <option value={cat.name}>{cat.name}</option>
              {/each}
              <option value="__none__">ไม่มีหมวดหมู่</option>
            </select>
            <select bind:value={selectedShape} aria-label="กรองตามรูปแบบ">
              <option value="all">ทุกชนิด</option>
              <option value="2d">2D ตาราง</option>
              <option value="1d">1D กราฟ</option>
              <option value="value">ค่าเดี่ยว</option>
              <option value="flag">Flag</option>
            </select>
          </div>
          <div class="filter-count">แสดง {filteredObjects.length} / {xdfDoc.objects.length} รายการ</div>
        </div>

        <div class="map-list" role="listbox" aria-label="แผนที่ ECU">
          {#if filteredObjects.length === 0}
            <div class="empty-list">ไม่พบรายการที่ตรงเงื่อนไข</div>
          {:else}
            {#each filteredObjects as obj (obj.index)}
              <button
                type="button"
                class="map-item"
                class:active={selectedObj?.index === obj.index}
                on:click={() => selectObject(obj)}
              >
                <div class="map-item-top">
                  <span class="shape-chip shape-{obj.shape}">{shapeLabel(obj.shape)}</span>
                  <span class="map-addr">0x{obj.address.toString(16).toUpperCase().padStart(4, '0')}</span>
                </div>
                <div class="map-title">{obj.title}</div>
                <div class="map-sub">
                  <span>
                    {#if obj.shape === 'flag'}
                      mask 0x{(obj.mask ?? 1).toString(16).toUpperCase().padStart(2, '0')}
                    {:else}
                      {obj.rows}×{obj.cols} · {formatDataType(obj.data)}
                    {/if}
                  </span>
                  {#if obj.categoryNames.length > 0}
                    <span class="cat-label">{obj.categoryNames[0]}</span>
                  {/if}
                </div>
              </button>
            {/each}
          {/if}
        </div>
      </aside>

      <!-- Right: Map Detail & Calibrations Table Editor -->
      <div class="map-detail">
        {#if currentView}
          <div class="detail-header">
            <div>
              <div class="detail-badges">
                <span class="shape-chip shape-{currentView.obj.shape}">{shapeLabel(currentView.obj.shape)}</span>
                {#each currentView.obj.categoryNames as cat}
                  <span class="cat-badge">{cat}</span>
                {/each}
                <span class="addr-badge">{currentView.addressHex} – {currentView.endAddressHex} ({currentView.byteLength} B)</span>
                {#if mapChangedCellCount > 0}
                  <span class="edited-badge">แก้ไขตารางนี้ {mapChangedCellCount} ช่อง</span>
                {/if}
              </div>
              <h3>{currentView.obj.title}</h3>
              {#if currentView.obj.description}
                <p class="detail-desc">{currentView.obj.description}</p>
              {/if}
            </div>
            <div class="detail-actions">
              {#if currentView.cells.length > 0 && currentView.obj.kind !== 'flag'}
                <div class="seg-group" role="group" aria-label="โหมดแสดงค่า">
                  <button type="button" class:active={valueMode === 'phys'} on:click={() => (valueMode = 'phys')}>ค่าจริง</button>
                  <button type="button" class:active={valueMode === 'diff'} on:click={() => (valueMode = 'diff')}>ส่วนต่าง Δ</button>
                  <button type="button" class:active={valueMode === 'raw'} on:click={() => (valueMode = 'raw')}>ค่าดิบ</button>
                  <button type="button" class:active={valueMode === 'hex'} on:click={() => (valueMode = 'hex')}>Hex</button>
                </div>
                <button type="button" class="tool-btn" on:click={downloadCsv}>CSV</button>
              {/if}
              {#if currentView.hexSlice}
                <button type="button" class="tool-btn" class:active={showHexPreview} on:click={() => (showHexPreview = !showHexPreview)}>
                  {showHexPreview ? 'ซ่อน Hex' : 'Hex'}
                </button>
              {/if}
            </div>
          </div>

          <!-- Technical Properties Strip -->
          <div class="spec-grid">
            <div><span>ชนิดข้อมูล</span><b>{formatDataType(currentView.obj.data)}</b></div>
            <div><span>ขนาดตาราง</span><b>{currentView.obj.rows} แถว × {currentView.obj.cols} คอลัมน์</b></div>
            <div><span>สูตรแปลง (Math)</span><code>{currentView.obj.conversion.rawEquation}</code></div>
            <div><span>หน่วย (Units)</span><b>{currentView.obj.units || '—'}</b></div>
            {#if currentView.cellMin !== null && currentView.cellMax !== null && currentView.obj.kind !== 'flag'}
              <div>
                <span>ช่วงค่า (Min / Max)</span>
                <b>{formatNum(currentView.cellMin, currentView.obj.precision)} .. {formatNum(currentView.cellMax, currentView.obj.precision)}</b>
              </div>
            {/if}
            {#if currentView.obj.data.majorStride !== 0 || currentView.obj.data.minorStride !== 0 || currentView.obj.data.columnMajor}
              <div>
                <span>Layout / Stride</span>
                <b>
                  {currentView.obj.data.columnMajor ? 'Col-Major ' : ''}
                  Major {currentView.obj.data.majorStride}b / Minor {currentView.obj.data.minorStride}b
                </b>
              </div>
            {/if}
          </div>

          <!-- Calibrations Table Editor Toolbar (when Edit Mode ON & BIN loaded) -->
          {#if editMode && binBytes && !currentView.note && currentView.obj.kind !== 'flag' && currentView.obj.shape !== 'value'}
            <div class="editor-toolbar" aria-label="แถบเครื่องมือแก้ไขตารางจูน">
              <div class="toolbar-row">
                <span class="sel-pill">
                  {#if selBounds}
                    เลือก {selectedCount} ช่อง (R{selBounds.rMin + 1}:C{selBounds.cMin + 1}
                    {#if selectedCount > 1}→ R{selBounds.rMax + 1}:C{selBounds.cMax + 1}{/if})
                  {:else}
                    ลากคลุมหรือดับเบิลคลิกช่องในตารางเพื่อแก้ไข
                  {/if}
                </span>

                <div class="nudge-group">
                  <button type="button" class="nudge-btn neg" disabled={selectedCount === 0} on:click={() => applyBulkOperation({ kind: 'percent', value: -5 })}>-5%</button>
                  <button type="button" class="nudge-btn neg" disabled={selectedCount === 0} on:click={() => applyBulkOperation({ kind: 'percent', value: -1 })}>-1%</button>
                  <button type="button" class="nudge-btn pos" disabled={selectedCount === 0} on:click={() => applyBulkOperation({ kind: 'percent', value: 1 })}>+1%</button>
                  <button type="button" class="nudge-btn pos" disabled={selectedCount === 0} on:click={() => applyBulkOperation({ kind: 'percent', value: 5 })}>+5%</button>
                  <button type="button" class="nudge-btn" disabled={selectedCount === 0} on:click={() => applyBulkOperation({ kind: 'add', value: -1 })}>-1</button>
                  <button type="button" class="nudge-btn" disabled={selectedCount === 0} on:click={() => applyBulkOperation({ kind: 'add', value: 1 })}>+1</button>
                </div>

                <div class="history-group">
                  <button type="button" class="tool-btn" disabled={undoStack.length === 0} on:click={handleUndo} title="Undo (Ctrl+Z)">
                    ↶ Undo ({undoStack.length})
                  </button>
                  <button type="button" class="tool-btn" disabled={redoStack.length === 0} on:click={handleRedo} title="Redo (Ctrl+Y)">
                    ↷ Redo
                  </button>
                </div>
              </div>

              <div class="toolbar-row">
                <div class="bulk-form">
                  <select bind:value={bulkOpKind} aria-label="รูปแบบการปรับค่า">
                    <option value="percent">ปรับ %</option>
                    <option value="add">บวก/ลบ (+/-)</option>
                    <option value="set">ตั้งค่า (=)</option>
                  </select>
                  <input
                    type="number"
                    step="any"
                    class="bulk-input"
                    bind:value={bulkInputValue}
                    on:keydown={(e) => {
                      if (e.key === 'Enter') handleCustomBulkApply()
                    }}
                    placeholder="ค่า"
                    aria-label="ตัวเลขปรับค่า"
                  />
                  <button type="button" class="apply-btn" disabled={selectedCount === 0} on:click={handleCustomBulkApply}>
                    ใช้กับ {selectedCount || 0} ช่อง
                  </button>
                </div>

                <div class="bulk-extra">
                  <button
                    type="button"
                    class="tool-btn"
                    disabled={selectedCount < 3}
                    title="เกลี่ยค่าระหว่าง 4 มุมของช่วงที่เลือกแบบ Bilinear/Linear Interpolation"
                    on:click={() => applyBulkOperation({ kind: 'interpolate' })}
                  >
                    เกลี่ยค่า (Interpolate)
                  </button>
                  <button
                    type="button"
                    class="tool-btn"
                    disabled={selectedCount === 0 || mapChangedCellCount === 0}
                    on:click={handleRevertSelection}
                  >
                    คืนค่าช่องที่เลือก
                  </button>
                  <button
                    type="button"
                    class="tool-btn danger-outline"
                    disabled={diffSummary.changedBytes === 0}
                    on:click={handleResetAllToStock}
                  >
                    รีเซตทั้งไฟล์
                  </button>
                </div>
              </div>

              {#if editorStatus}
                <div class="editor-status">{editorStatus}</div>
              {/if}
            </div>
          {/if}

          <!-- Note if BIN missing or out of range -->
          {#if currentView.note === 'needs-image'}
            <div class="empty-detail">
              <b>ยังไม่ได้โหลดไฟล์ .BIN</b>
              <p>เลือกหรือลากวางไฟล์ .BIN ในช่องด้านบน เพื่อถอดรหัสและแก้ไขค่าจริงที่ตำแหน่ง <code>{currentView.addressHex}</code></p>
            </div>
          {:else if currentView.note === 'out-of-range'}
            <div class="empty-detail warn">
              <b>ตำแหน่งที่อยู่เกินขนาดไฟล์ .BIN</b>
              <p>
                ตารางนี้ต้องการข้อมูลช่วง <code>{currentView.addressHex} – {currentView.endAddressHex}</code>
                แต่ไฟล์ BIN ปัจจุบันมีขนาด <code>0x{binBytes ? binBytes.length.toString(16).toUpperCase() : '0'}</code> bytes ({binBytes?.length ?? 0} B)
                — ตรวจสอบไฟล์ XDF/BIN หรือสลับ BASEOFFSET
              </p>
            </div>
          {:else if currentView.note === 'too-large' || currentView.note === 'unsupported'}
            <div class="empty-detail warn">
              <b>ไม่รองรับการแสดงผลตารางนี้ ({currentView.note})</b>
            </div>
          {:else if currentView.obj.kind === 'flag'}
            <!-- Flag Display & Editor -->
            <div class="flag-card">
              <div class="flag-top">
                <div class="flag-state" class:on={currentView.flagOn}>
                  {currentView.flagOn ? 'ON (เปิด / 1)' : 'OFF (ปิด / 0)'}
                </div>
                {#if editMode}
                  <div class="flag-controls">
                    <button
                      type="button"
                      class="apply-btn"
                      disabled={currentView.flagOn === true}
                      on:click={() => handleToggleFlag(true)}
                    >
                      เปิด (ON)
                    </button>
                    <button
                      type="button"
                      class="tool-btn"
                      disabled={currentView.flagOn === false}
                      on:click={() => handleToggleFlag(false)}
                    >
                      ปิด (OFF)
                    </button>
                  </div>
                {/if}
              </div>
              <div class="flag-meta">
                <span>Byte ที่ {currentView.addressHex}: <code>0x{(currentView.flagRawByte ?? 0).toString(16).toUpperCase().padStart(2, '0')}</code> (<code>{(currentView.flagRawByte ?? 0).toString(2).padStart(8, '0')}</code>)</span>
                <span>Bitmask: <code>0x{(currentView.obj.mask ?? 1).toString(16).toUpperCase().padStart(2, '0')}</code> (<code>{(currentView.obj.mask ?? 1).toString(2).padStart(8, '0')}</code>)</span>
                {#if stockView && stockView.flagOn !== currentView.flagOn}
                  <span class="diff-pill">เดิม: {stockView.flagOn ? 'ON' : 'OFF'}</span>
                {/if}
              </div>
              {#if editorStatus}
                <div class="editor-status">{editorStatus}</div>
              {/if}
            </div>
          {:else if currentView.obj.shape === 'value'}
            <!-- Single Constant / Scalar Display & Editor -->
            <div class="scalar-card">
              <div class="scalar-main">
                <span class="scalar-val">{formatCellValue(currentView, stockView, 0, 0)}</span>
                {#if valueMode === 'phys' && currentView.obj.units}
                  <span class="scalar-unit">{currentView.obj.units}</span>
                {/if}
              </div>
              {#if editMode}
                <div class="scalar-editor">
                  <input
                    type="number"
                    step="any"
                    bind:value={scalarDraft}
                    on:keydown={(e) => {
                      if (e.key === 'Enter') handleApplyScalar()
                    }}
                    aria-label="แก้ไขค่าเดี่ยว"
                  />
                  <button type="button" class="apply-btn" on:click={handleApplyScalar}>บันทึกค่า</button>
                  <button type="button" class="tool-btn" disabled={undoStack.length === 0} on:click={handleUndo}>↶ Undo</button>
                </div>
              {/if}
              <div class="scalar-sub">
                <span>Physical: <b>{formatNum(currentView.cells[0]?.[0], currentView.obj.precision)} {currentView.obj.units}</b></span>
                <span>Raw: <b>{formatNum(currentView.raw[0]?.[0], currentView.obj.data.float ? 4 : 0)}</b></span>
                <span>Hex: <code>0x{((Math.trunc(currentView.raw[0]?.[0] ?? 0) >>> 0)).toString(16).toUpperCase()}</code></span>
                {#if stockView && isCellModified(0, 0, currentView, stockView)}
                  <span class="diff-pill">เดิม: {formatNum(stockView.cells[0]?.[0], currentView.obj.precision)}</span>
                {/if}
              </div>
              {#if editorStatus}
                <div class="editor-status">{editorStatus}</div>
              {/if}
            </div>
          {:else}
            <!-- 1D Curve Chart (live edited curve + dashed stock baseline) -->
            {#if curveData && showCurve}
              {@const g = curveSvgPoints(curveData)}
              {@const activePt = hoverPoint !== null ? g.pts.find((p) => p.i === hoverPoint) ?? null : null}
              <div class="curve-card">
                <div class="curve-head">
                  <span>
                    กราฟ 1D ({curveData.ys.length} จุด){curveData.xUnits ? ` · แกน X: ${curveData.xUnits}` : ''}
                    {#if mapChangedCellCount > 0}
                      <span class="stock-legend"> · เส้นประ = ค่าเดิม (Stock)</span>
                    {/if}
                  </span>
                  <button type="button" class="link-btn" on:click={() => (showCurve = false)}>ซ่อนกราฟ</button>
                </div>
                <div class="chart-wrap">
                  <svg
                    class="chart-svg"
                    viewBox={`0 0 ${SVG_W} ${SVG_H}`}
                    role="img"
                    aria-label={currentView.obj.title}
                    on:pointermove={(e) => handleCurvePointer(e, g.pts)}
                    on:pointerleave={() => (hoverPoint = null)}
                  >
                    {#each g.ticksY as tv}
                      <line x1={SVG_M.left} x2={SVG_W - SVG_M.right} y1={g.py(tv)} y2={g.py(tv)} stroke="#1a2f42" stroke-width="1" />
                      <text x={SVG_M.left - 8} y={g.py(tv) + 4} text-anchor="end" fill="#89a5ba" font-size="10">
                        {formatNum(tv, curveData.yPrec)}
                      </text>
                    {/each}
                    {#each g.ticksX as ti}
                      <text
                        x={g.px(curveData.xs[ti])}
                        y={SVG_H - SVG_M.bottom + 16}
                        text-anchor={ti === 0 ? 'start' : ti === curveData.ys.length - 1 ? 'end' : 'middle'}
                        fill="#89a5ba"
                        font-size="10"
                      >
                        {curveData.xLabels[ti]}
                      </text>
                    {/each}
                    {#if activePt}
                      <line
                        x1={activePt.x}
                        x2={activePt.x}
                        y1={SVG_M.top}
                        y2={SVG_H - SVG_M.bottom}
                        stroke="#49c8e8"
                        stroke-width="1"
                        stroke-dasharray="3 3"
                      />
                    {/if}
                    {#if g.stockPath && mapChangedCellCount > 0}
                      <path
                        d={g.stockPath}
                        fill="none"
                        stroke="#f0b76c"
                        stroke-opacity="0.6"
                        stroke-width="1.6"
                        stroke-dasharray="4 3"
                      />
                    {/if}
                    <path d={g.path} fill="none" stroke="#49c8e8" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round" />
                    {#if curveData.ys.length <= 64}
                      {#each g.pts as pt}
                        <circle
                          cx={pt.x}
                          cy={pt.y}
                          r={pt.i === hoverPoint ? 5 : 3}
                          fill={pt.i === hoverPoint ? '#77e1aa' : '#49c8e8'}
                          stroke="#060b12"
                          stroke-width="1.5"
                        />
                      {/each}
                    {/if}
                  </svg>
                  {#if activePt}
                    <div
                      class="chart-tip"
                      style={`left:${(activePt.x / SVG_W) * 100}%;top:${(activePt.y / SVG_H) * 100}%;transform:translate(${activePt.x > SVG_W * 0.68 ? 'calc(-100% - 10px)' : '10px'}, -115%)`}
                    >
                      <div>X: {curveData.xLabels[activePt.i]}{curveData.xUnits ? ` ${curveData.xUnits}` : ''}</div>
                      <b>{formatNum(activePt.val, curveData.yPrec)}{curveData.yUnits ? ` ${curveData.yUnits}` : ''}</b>
                    </div>
                  {/if}
                </div>
              </div>
            {:else if curveData && !showCurve}
              <button type="button" class="link-btn" on:click={() => (showCurve = true)}>แสดงกราฟ 1D</button>
            {/if}

            <!-- 2D / 1D Interactive Calibration Heatmap Table -->
            <div class="heat-wrap" class:selecting={isSelecting}>
              <table class="heat-table">
                <thead>
                  <tr>
                    <th class="corner clickable-head" on:click={selectEntireTable} title="คลิกเพื่อเลือกทั้งตาราง">
                      {#if currentView.obj.shape === '2d'}
                        Y \ X
                      {:else if currentView.obj.rows > 1}
                        แถว \ ค่า
                      {:else}
                        X
                      {/if}
                    </th>
                    {#each Array(currentView.obj.cols) as _, c}
                      <th class="clickable-head" on:click={() => selectEntireCol(c)} title="คลิกเพื่อเลือกทั้งคอลัมน์">
                        {currentView.x.labels[c] ?? c}
                        {#if currentView.x.units && c === currentView.obj.cols - 1}
                          <small>{currentView.x.units}</small>
                        {/if}
                      </th>
                    {/each}
                  </tr>
                </thead>
                <tbody>
                  {#each currentView.cells as row, r}
                    <tr>
                      <th class="row-head clickable-head" on:click={() => selectEntireRow(r)} title="คลิกเพื่อเลือกทั้งแถว">
                        {currentView.y.labels[r] ?? r}
                      </th>
                      {#each row as _, c}
                        {@const phys = currentView.cells[r][c]}
                        {@const origPhys = stockView?.cells[r]?.[c] ?? null}
                        {@const diffVal = phys !== null && origPhys !== null ? phys - origPhys : null}
                        {@const raw = currentView.raw[r][c]}
                        {@const modified = isCellModified(r, c, currentView, stockView)}
                        {@const selected = isCellSelected(r, c, selBounds)}
                        {@const isEditing = editingCell?.r === r && editingCell?.c === c}
                        <td
                          class:selected-cell={selected}
                          class:modified-cell={modified}
                          class:editable-cell={editMode}
                          style={cellHeatStyle(
                            valueMode === 'diff' ? diffVal : phys,
                            currentView.cellMin,
                            currentView.cellMax,
                            valueMode === 'diff'
                          )}
                          title={`X: ${currentView.x.labels[c] ?? c} | Y: ${currentView.y.labels[r] ?? r}\nPhysical: ${formatNum(phys, currentView.obj.precision)} ${currentView.obj.units}${modified && origPhys !== null ? ` (เดิม ${formatNum(origPhys, currentView.obj.precision)}, Δ ${diffVal !== null && diffVal >= 0 ? '+' : ''}${formatNum(diffVal, currentView.obj.precision)})` : ''}\nRaw: ${formatNum(raw, currentView.obj.data.float ? 4 : 0)}${editMode ? '\nดับเบิลคลิกเพื่อพิมพ์ค่า หรือ ลากคลุมหลายช่อง' : ''}`}
                          on:mousedown={(e) => handleCellPointerDown(e, r, c)}
                          on:mouseenter={() => handleCellPointerEnter(r, c)}
                          on:dblclick={() => startInlineEdit(r, c)}
                        >
                          {#if isEditing}
                            <input
                              type="text"
                              class="cell-inline-input"
                              bind:value={editingDraft}
                              autofocus
                              on:blur={commitInlineEdit}
                              on:keydown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault()
                                  commitInlineEdit()
                                } else if (e.key === 'Escape') {
                                  e.preventDefault()
                                  editingCell = null
                                }
                              }}
                            />
                          {:else}
                            {formatCellValue(currentView, stockView, r, c)}
                          {/if}
                        </td>
                      {/each}
                    </tr>
                  {/each}
                </tbody>
              </table>
            </div>

            <div class="table-footer-bar">
              {#if currentView.cellMin !== null && currentView.cellMax !== null && currentView.cellMax > currentView.cellMin}
                <div class="heat-legend">
                  <span>ต่ำสุด {formatNum(currentView.cellMin, currentView.obj.precision)}</span>
                  <span class="heat-ramp"></span>
                  <span>สูงสุด {formatNum(currentView.cellMax, currentView.obj.precision)} {currentView.obj.units}</span>
                </div>
              {/if}
              {#if editMode}
                <div class="shortcut-hint">ทิป: ลากคลุมช่วง · ดับเบิลคลิกพิมพ์ค่า · ปุ่ม +/- ปรับ 1% · Ctrl+Z ย้อนกลับ</div>
              {/if}
            </div>
          {/if}

          <!-- Edited BIN Save & Checksum Reminder Bar -->
          {#if diffSummary.changedBytes > 0 && binAnalysis}
            <div class="save-banner">
              <div>
                <b>ไฟล์ .BIN มีการแก้ไข {diffSummary.changedBytes} bytes</b>
                <span>
                  CRC-16: <code>{originalAnalysis?.crc16 ?? '—'}</code> → <code>{binAnalysis.crc16}</code> ·
                  Honda 8-bit Sum: <code>{binAnalysis.hondaChecksum8}</code>
                  (บันทึกไฟล์ลงเครื่องเท่านั้น — กรุณาตรวจยืนยัน Checksum รุ่นกล่องก่อนนำไปใช้งานจริง)
                </span>
              </div>
              <button type="button" class="export-bin-btn" on:click={downloadEditedBin}>
                💾 ดาวน์โหลดไฟล์ .BIN ที่แก้ไขแล้ว
              </button>
            </div>
          {/if}

          <!-- Optional Hex Slice Preview -->
          {#if showHexPreview && currentView.hexSlice}
            <div class="hex-box">
              <div class="hex-head">Hex Bytes ในไฟล์ .BIN ({currentView.addressHex}, แสดง {currentView.hexSlice.bytes.length} bytes)</div>
              <pre>{formatHexDump(currentView.hexSlice.startAddr, currentView.hexSlice.bytes).map((r) => `${r.addr}  ${r.hex.padEnd(47, ' ')}  |${r.ascii}|`).join('\n')}</pre>
            </div>
          {/if}
        {:else}
          <div class="empty-detail">เลือกตารางทางซ้ายเพื่อดูและแก้ไขค่าที่ถอดรหัสจากไฟล์ .BIN</div>
        {/if}
      </div>
    </div>
  {:else if binBytes && binAnalysis}
    <!-- BIN loaded without XDF yet: show BIN Hex & Analysis -->
    <div class="bin-only-card">
      <div class="card-heading">
        <div>
          <span class="eyebrow">BIN INSPECTOR</span>
          <h3>{binFileName} · {(binBytes.length / 1024).toFixed(0)} KB ({binBytes.length.toLocaleString()} bytes)</h3>
        </div>
        <span class="engine-badge">ยังไม่ได้เลือกไฟล์ .XDF</span>
      </div>
      <div class="spec-grid">
        <div><span>Candidate</span><b>{binAnalysis.detectedId}</b></div>
        <div><span>MCU Profile</span><b>{binAnalysis.mcuFamily}</b></div>
        <div><span>CRC-16</span><b>{binAnalysis.crc16}</b></div>
        <div><span>Honda 8-bit Sum</span><b>{binAnalysis.hondaChecksum8} {binAnalysis.isValidChecksum ? '(OK 0x00)' : ''}</b></div>
        <div><span>Start Offset</span><b>{binAnalysis.startOffset}</b></div>
        <div><span>Checksum Offset</span><b>{binAnalysis.checksumOffset}</b></div>
      </div>
      <div class="hex-box">
        <div class="hex-head">ตัวอย่างข้อมูล 256 bytes แรกของไฟล์ .BIN (เลือกไฟล์ .XDF เพิ่มเติมเพื่อถอดตาราง 2D)</div>
        <pre>{formatHexDump(0, binBytes.subarray(0, 256)).map((r) => `${r.addr}  ${r.hex.padEnd(47, ' ')}  |${r.ascii}|`).join('\n')}</pre>
      </div>
    </div>
  {/if}
</section>

<style>
  .xdf-desk { display: flex; flex-direction: column; gap: 16px; }
  .loader-card, .explorer-split, .bin-only-card {
    border: 1px solid #1c3344;
    background: linear-gradient(145deg, rgba(14, 28, 41, 0.96), rgba(8, 16, 25, 0.98));
    border-radius: 12px;
    box-shadow: 0 14px 40px rgba(0, 0, 0, 0.18);
  }
  .loader-card, .bin-only-card { padding: 18px 20px; }
  .card-heading { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; flex-wrap: wrap; }
  .eyebrow { font: 700 10px/1.2 ui-monospace, SFMono-Regular, monospace; letter-spacing: 0.15em; color: #49c8e8; }
  h2 { font-size: 16px; margin: 4px 0 0; color: #e6edf3; }
  h3 { font-size: 15px; margin: 6px 0 0; color: #e6edf3; }
  .engine-badge {
    font: 700 9px ui-monospace, monospace;
    letter-spacing: 0.1em;
    padding: 6px 10px;
    border-radius: 999px;
    background: #102835;
    border: 1px solid #28647d;
    color: #79d8f0;
    white-space: nowrap;
  }

  .mode-btn {
    border-radius: 999px;
    padding: 7px 13px;
    font-size: 11px;
    font-weight: 700;
    cursor: pointer;
    background: #122332;
    border: 1px solid #2e536b;
    color: #a9cbe0;
    transition: all 0.15s;
  }
  .mode-btn.edit-active {
    background: #103324;
    border-color: #2c8f62;
    color: #82ebb5;
    box-shadow: 0 0 12px rgba(44, 143, 98, 0.25);
  }

  .preset-bar { margin-top: 14px; display: flex; flex-direction: column; gap: 6px; }
  .preset-bar label { font-size: 11px; color: #90a6b8; }
  .preset-row { display: flex; gap: 8px; flex-wrap: wrap; }
  .preset-row select {
    flex: 1;
    min-width: 220px;
    background: #08131e;
    color: #e5edf3;
    border: 1px solid #2a4356;
    border-radius: 7px;
    padding: 9px 11px;
    font-size: 12px;
  }
  .export-bin-btn {
    background: linear-gradient(180deg, #136f4b, #0d4f36);
    border: 1px solid #35b982;
    color: #ecfff5;
    border-radius: 7px;
    padding: 9px 14px;
    font-size: 11px;
    font-weight: 700;
    cursor: pointer;
    white-space: nowrap;
  }
  .export-bin-btn:hover { background: #168559; }
  .error-inline { font-size: 11px; color: #ff9c9c; }

  .file-slots { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-top: 14px; }
  .file-slot {
    border: 1px dashed #2e4f66;
    background: rgba(8, 18, 28, 0.85);
    border-radius: 9px;
    padding: 12px 14px;
    cursor: pointer;
    transition: border-color 0.15s, background 0.15s;
    display: flex;
    flex-direction: column;
    gap: 5px;
  }
  .file-slot:hover, .file-slot.drag-over { border-color: #49c8e8; background: rgba(14, 34, 49, 0.9); }
  .file-slot.loaded { border-style: solid; border-color: #246c4a; background: rgba(13, 35, 29, 0.5); }
  .file-slot.modified { border-color: #d69c36; background: rgba(45, 34, 14, 0.45); }
  .file-slot.has-error { border-style: solid; border-color: #954449; background: rgba(58, 22, 26, 0.45); }
  .slot-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; font-size: 11px; }
  .slot-tag { font-weight: 700; color: #8ec9df; }
  .slot-ok { font: 700 10px ui-monospace, monospace; color: #77e1aa; }
  .slot-err { font: 700 10px ui-monospace, monospace; color: #ff9c9c; }
  .slot-idle { font-size: 10px; color: #7a92a5; }
  .slot-name { font-size: 12px; color: #e2edf5; font-weight: 600; word-break: break-all; }
  .slot-meta { display: flex; flex-wrap: wrap; gap: 8px; font: 10px ui-monospace, monospace; color: #8da6b8; margin-top: 2px; }
  .slot-meta .ck-good { color: #77e1aa; }
  .thai-pill { background: #14332a; color: #82e8b5; border: 1px solid #266b51; padding: 1px 6px; border-radius: 4px; }
  .diff-pill { background: #36280d; color: #f6ce74; border: 1px solid #8a6620; padding: 1px 6px; border-radius: 4px; font-size: 10px; }

  .diag-alert {
    margin-top: 12px;
    padding: 12px 14px;
    border-radius: 8px;
    border: 1px solid #8a3f44;
    background: rgba(82, 24, 29, 0.42);
    color: #ffd5d5;
    font-size: 11px;
    line-height: 1.6;
  }
  .diag-alert.binary { border-color: #9a6c27; background: rgba(106, 72, 18, 0.28); color: #f6d591; }
  .diag-alert p { margin: 6px 0 0; }
  .sig-line { margin-top: 4px; font-size: 10px; color: #d8c6a0; }
  .diag-alert code, .spec-grid code, .flag-meta code, .scalar-sub code, .empty-detail code, .save-banner code {
    font-family: ui-monospace, SFMono-Regular, monospace;
    background: rgba(0, 0, 0, 0.35);
    padding: 1px 5px;
    border-radius: 4px;
    color: #9ce6ff;
  }

  .warn-strip {
    margin-top: 10px;
    padding: 9px 12px;
    border-radius: 7px;
    border: 1px solid rgba(173, 132, 42, 0.5);
    background: rgba(118, 84, 18, 0.2);
    color: #f0ca75;
    font-size: 11px;
  }
  .xdf-meta-bar { margin-top: 10px; display: flex; gap: 16px; align-items: center; flex-wrap: wrap; font-size: 11px; color: #9eb5c7; }
  .toggle-check { display: inline-flex; align-items: center; gap: 6px; cursor: pointer; }
  .link-btn { background: none; border: none; color: #49c8e8; font-size: 11px; cursor: pointer; padding: 0; text-decoration: underline; }
  .warn-list { margin: 8px 0 0; padding-left: 18px; font-size: 10px; color: #d7be83; max-height: 110px; overflow-y: auto; }

  .explorer-split {
    display: grid;
    grid-template-columns: 290px minmax(0, 1fr);
    min-height: 580px;
    overflow: hidden;
  }
  .map-sidebar {
    border-right: 1px solid #1c3344;
    display: flex;
    flex-direction: column;
    background: rgba(6, 13, 21, 0.72);
    max-height: 840px;
  }
  .sidebar-filters { padding: 12px; border-bottom: 1px solid #1a2f40; display: flex; flex-direction: column; gap: 8px; }
  .search-box, .filter-row select {
    width: 100%;
    background: #08131e;
    color: #e5edf3;
    border: 1px solid #263e51;
    border-radius: 6px;
    padding: 7px 9px;
    font-size: 11px;
  }
  .filter-row { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
  .filter-count { font: 10px ui-monospace, monospace; color: #7e97ab; }

  .map-list { flex: 1; overflow-y: auto; padding: 8px; display: flex; flex-direction: column; gap: 5px; }
  .empty-list { padding: 20px; text-align: center; font-size: 11px; color: #7e97ab; }
  .map-item {
    text-align: left;
    background: rgba(11, 22, 33, 0.75);
    border: 1px solid #1a2f40;
    border-radius: 7px;
    padding: 8px 10px;
    color: #d8e6f0;
    cursor: pointer;
    display: flex;
    flex-direction: column;
    gap: 4px;
    transition: border-color 0.12s, background 0.12s;
  }
  .map-item:hover { border-color: #2f6582; background: rgba(16, 34, 50, 0.9); }
  .map-item.active { border-color: #49c8e8; background: rgba(14, 49, 68, 0.85); box-shadow: inset 3px 0 0 #49c8e8; }
  .map-item-top { display: flex; justify-content: space-between; align-items: center; gap: 6px; }
  .map-addr { font: 10px ui-monospace, monospace; color: #84a4bc; }
  .map-title { font-size: 12px; font-weight: 600; line-height: 1.3; word-break: break-word; }
  .map-sub { display: flex; justify-content: space-between; gap: 6px; font: 10px ui-monospace, monospace; color: #7893a8; }
  .cat-label { color: #79c7db; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 110px; }

  .shape-chip {
    font: 700 9px ui-monospace, monospace;
    padding: 2px 6px;
    border-radius: 4px;
    letter-spacing: 0.04em;
  }
  .shape-2d { background: #133548; color: #7ad8f5; border: 1px solid #266c8a; }
  .shape-1d { background: #16362c; color: #7be3b3; border: 1px solid #296b53; }
  .shape-value { background: #302813; color: #f0ca72; border: 1px solid #6b5623; }
  .shape-flag { background: #361d2f; color: #f09bd4; border: 1px solid #753963; }

  .map-detail {
    padding: 16px 18px;
    display: flex;
    flex-direction: column;
    gap: 12px;
    min-width: 0;
    overflow: hidden;
  }
  .detail-header { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; flex-wrap: wrap; }
  .detail-badges { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
  .cat-badge, .addr-badge {
    font: 10px ui-monospace, monospace;
    padding: 2px 7px;
    border-radius: 4px;
    background: #0d1f2d;
    border: 1px solid #254054;
    color: #9dc0d6;
  }
  .edited-badge {
    font: 700 10px ui-monospace, monospace;
    padding: 2px 7px;
    border-radius: 4px;
    background: #123828;
    border: 1px solid #2ea371;
    color: #82ebb5;
  }
  .detail-desc { margin: 4px 0 0; font-size: 11px; color: #90a9bc; }
  .detail-actions { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
  .seg-group { display: inline-flex; border: 1px solid #29485e; border-radius: 6px; overflow: hidden; }
  .seg-group button {
    background: #0a1824;
    color: #9ab5c7;
    border: none;
    border-right: 1px solid #29485e;
    padding: 6px 9px;
    font-size: 11px;
    cursor: pointer;
  }
  .seg-group button:last-child { border-right: none; }
  .seg-group button.active { background: #0f566e; color: #fff; font-weight: 700; }
  .tool-btn {
    background: #102333;
    border: 1px solid #2c526b;
    color: #bfe0ef;
    border-radius: 6px;
    padding: 6px 10px;
    font-size: 11px;
    font-weight: 600;
    cursor: pointer;
    white-space: nowrap;
  }
  .tool-btn.active, .tool-btn:hover:not(:disabled) { border-color: #49c8e8; color: #fff; }
  .tool-btn:disabled { opacity: 0.42; cursor: not-allowed; }
  .tool-btn.danger-outline { border-color: #7d3a40; color: #f5b3b3; }
  .tool-btn.danger-outline:hover:not(:disabled) { border-color: #d65c66; background: rgba(145, 42, 52, 0.25); }

  .spec-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(145px, 1fr));
    gap: 8px;
    background: rgba(6, 14, 22, 0.7);
    border: 1px solid #1a3040;
    border-radius: 8px;
    padding: 9px 12px;
  }
  .spec-grid > div { display: flex; flex-direction: column; gap: 2px; font-size: 11px; }
  .spec-grid span { font-size: 10px; color: #7f99ad; }
  .spec-grid b { color: #dce8f2; font-weight: 600; }

  /* Calibration Editor Toolbar */
  .editor-toolbar {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 10px 12px;
    border-radius: 8px;
    border: 1px solid #204960;
    background: linear-gradient(180deg, rgba(11, 31, 46, 0.92), rgba(7, 19, 30, 0.96));
  }
  .toolbar-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
  .sel-pill {
    font: 600 11px ui-monospace, monospace;
    color: #8ee2ff;
    background: rgba(14, 52, 74, 0.65);
    border: 1px solid #26607d;
    padding: 5px 9px;
    border-radius: 6px;
  }
  .nudge-group, .history-group, .bulk-extra { display: flex; gap: 5px; align-items: center; flex-wrap: wrap; }
  .nudge-btn {
    background: #102536;
    border: 1px solid #2b5068;
    color: #d6ebf7;
    border-radius: 5px;
    padding: 5px 8px;
    font: 700 11px ui-monospace, monospace;
    cursor: pointer;
  }
  .nudge-btn.pos { border-color: #267855; color: #82ebb5; background: rgba(18, 66, 46, 0.55); }
  .nudge-btn.neg { border-color: #803c43; color: #ffb3b3; background: rgba(74, 24, 30, 0.55); }
  .nudge-btn:hover:not(:disabled) { filter: brightness(1.2); }
  .nudge-btn:disabled { opacity: 0.4; cursor: not-allowed; }

  .bulk-form { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
  .bulk-form select, .bulk-input, .scalar-editor input {
    background: #06101a;
    border: 1px solid #294c63;
    border-radius: 6px;
    color: #eef6fc;
    padding: 6px 8px;
    font-size: 11px;
  }
  .bulk-input { width: 84px; font-family: ui-monospace, monospace; }
  .apply-btn {
    background: #0b7991;
    border: 1px solid #26bad4;
    color: #fff;
    border-radius: 6px;
    padding: 6px 11px;
    font-size: 11px;
    font-weight: 700;
    cursor: pointer;
    white-space: nowrap;
  }
  .apply-btn:hover:not(:disabled) { background: #0e8ea9; }
  .apply-btn:disabled { opacity: 0.45; cursor: not-allowed; }
  .editor-status {
    font-size: 11px;
    color: #82ebb5;
    padding-top: 4px;
    border-top: 1px dashed rgba(45, 92, 120, 0.5);
  }

  .empty-detail {
    padding: 28px 18px;
    text-align: center;
    border: 1px dashed #284356;
    border-radius: 8px;
    color: #96b0c4;
    font-size: 12px;
  }
  .empty-detail.warn { border-color: #8a6427; color: #f0ca75; background: rgba(106, 77, 20, 0.14); }
  .empty-detail p { margin: 6px 0 0; font-size: 11px; }

  .flag-card, .scalar-card {
    border: 1px solid #213e52;
    background: #07131e;
    border-radius: 9px;
    padding: 18px;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .flag-top { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
  .flag-controls, .scalar-editor { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
  .flag-state {
    display: inline-flex;
    align-self: flex-start;
    padding: 7px 14px;
    border-radius: 6px;
    font: 800 14px ui-monospace, monospace;
    background: #361c20;
    border: 1px solid #8a3c45;
    color: #ffaaaa;
  }
  .flag-state.on { background: #103324; border-color: #29825a; color: #77e1aa; }
  .flag-meta, .scalar-sub { display: flex; gap: 16px; flex-wrap: wrap; font-size: 11px; color: #96b2c6; align-items: center; }
  .scalar-main { display: flex; align-items: baseline; gap: 8px; }
  .scalar-val { font: 700 28px ui-monospace, monospace; color: #77e1aa; }
  .scalar-unit { font-size: 14px; color: #8cb2c9; }
  .scalar-editor input { width: 130px; font-family: ui-monospace, monospace; font-size: 13px; }

  .curve-card {
    border: 1px solid #1d3546;
    background: #061019;
    border-radius: 8px;
    padding: 10px 12px;
  }
  .curve-head { display: flex; justify-content: space-between; align-items: center; font-size: 11px; color: #8faac0; margin-bottom: 6px; }
  .stock-legend { color: #f0b76c; font-size: 10px; }
  .chart-wrap { position: relative; width: 100%; }
  .chart-svg { width: 100%; height: auto; display: block; max-height: 235px; }
  .chart-tip {
    position: absolute;
    pointer-events: none;
    background: rgba(7, 17, 27, 0.95);
    border: 1px solid #49c8e8;
    border-radius: 6px;
    padding: 5px 8px;
    font: 11px ui-monospace, monospace;
    color: #e6f2fa;
    white-space: nowrap;
    box-shadow: 0 6px 18px rgba(0, 0, 0, 0.45);
  }

  .heat-wrap {
    overflow: auto;
    max-height: 460px;
    border: 1px solid #1c3344;
    border-radius: 8px;
    background: #060e16;
  }
  .heat-wrap.selecting { user-select: none; }
  .heat-table { border-collapse: collapse; width: max-content; min-width: 100%; font: 11px ui-monospace, SFMono-Regular, monospace; }
  .heat-table th, .heat-table td {
    padding: 5px 7px;
    text-align: right;
    border: 1px solid rgba(10, 22, 34, 0.78);
    white-space: nowrap;
    position: relative;
  }
  .heat-table thead th {
    position: sticky;
    top: 0;
    z-index: 2;
    background: #0c1d2c;
    color: #96d1e8;
    font-weight: 700;
  }
  .heat-table thead th small { display: block; font-size: 9px; color: #6e9cb3; }
  .heat-table .corner { left: 0; z-index: 3; text-align: left; }
  .heat-table .row-head {
    position: sticky;
    left: 0;
    z-index: 1;
    background: #0c1d2c;
    color: #96d1e8;
    font-weight: 700;
    text-align: left;
  }
  .clickable-head { cursor: pointer; }
  .clickable-head:hover { background: #153147 !important; color: #ffffff !important; }
  .editable-cell { cursor: cell; }
  .heat-table td:hover { outline: 1px solid rgba(255, 255, 255, 0.85); outline-offset: -1px; z-index: 1; }
  .heat-table td.selected-cell {
    outline: 2px solid #49c8e8;
    outline-offset: -2px;
    box-shadow: inset 0 0 0 999px rgba(73, 200, 232, 0.24);
    z-index: 1;
  }
  .heat-table td.modified-cell::after {
    content: '';
    position: absolute;
    top: 2px;
    right: 2px;
    width: 5px;
    height: 5px;
    border-radius: 50%;
    background: #5ff2a8;
    box-shadow: 0 0 4px #000;
  }
  .cell-inline-input {
    width: 60px;
    padding: 1px 4px;
    margin: -3px -4px;
    border: 1px solid #49c8e8;
    border-radius: 3px;
    background: #04101a;
    color: #ffffff;
    font: 700 11px ui-monospace, monospace;
    text-align: right;
    outline: none;
  }

  .table-footer-bar { display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; }
  .heat-legend { display: flex; align-items: center; gap: 10px; font: 10px ui-monospace, monospace; color: #8da6b8; }
  .heat-ramp {
    width: 140px;
    height: 8px;
    border-radius: 999px;
    background: linear-gradient(90deg, rgb(14, 40, 78), rgb(22, 105, 122), rgb(172, 147, 38), rgb(224, 67, 56));
  }
  .shortcut-hint { font-size: 10px; color: #7593a8; }

  .save-banner {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
    flex-wrap: wrap;
    padding: 11px 14px;
    border-radius: 8px;
    border: 1px solid #2b7a56;
    background: linear-gradient(120deg, rgba(14, 54, 38, 0.72), rgba(7, 22, 20, 0.94));
    font-size: 11px;
    color: #c2f0d9;
  }
  .save-banner > div { display: flex; flex-direction: column; gap: 3px; }
  .save-banner span { font-size: 10px; color: #95c2ad; }

  .hex-box {
    border: 1px solid #1c3344;
    background: #050c14;
    border-radius: 8px;
    padding: 10px 12px;
    overflow-x: auto;
  }
  .hex-head { font-size: 10px; color: #7ca2b8; margin-bottom: 6px; font-weight: 700; }
  .hex-box pre { margin: 0; font: 11px/1.45 ui-monospace, SFMono-Regular, monospace; color: #a7d4e8; }

  @media (max-width: 900px) {
    .file-slots { grid-template-columns: 1fr; }
    .explorer-split { grid-template-columns: 1fr; }
    .map-sidebar { border-right: none; border-bottom: 1px solid #1c3344; max-height: 290px; }
  }
</style>

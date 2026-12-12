<script lang="ts">
  import { onMount, onDestroy } from 'svelte'
  import { get } from 'svelte/store'
  import LeftPanel from './components/LeftPanel.svelte'
  import RightPanel from './components/RightPanel.svelte'
  import TunePanel from './components/TunePanel.svelte'
  import DtcPanel from './components/DtcPanel.svelte'
  import RomCatalogModal from './components/RomCatalogModal.svelte'
  import {
    comPort,
    isConnected,
    isConnecting,
    ecuStatus,
    fileSize,
    ecmId,
    startOffset,
    accessOffset,
    checksumOffset,
    recommendedBinName,
    logMessage,
    selectedBin,
    selectedFileName,
    currentView,
    selectedModel,
    customEcuModels,
    recentTuningLogs,
    ecuSettings
  } from './lib/stores'
  import { listPorts, connectEcu, disconnectEcu, getEcuInfo, getConnectionStatus, isTauriRuntime, type ComPort } from './lib/ecu'
  import { lookupEcuDatabase, validateEcuIdFormat } from './lib/ecu-analyzer'
  import type { EcuModel } from './lib/ecu-models'
  import { db, handleFirestoreError, OperationType } from './lib/firebase'
  import { collection, addDoc, getDocs, query, orderBy, limit } from 'firebase/firestore'

  let ports: ComPort[] = []
  let showPorts = false
  let currentTime = ''
  let timeTimer: ReturnType<typeof setInterval> | null = null
  let portScanTimer: ReturnType<typeof setInterval> | null = null
  let connectionStatusTimer: ReturnType<typeof setInterval> | null = null
  let isScanningPorts = false

  // ECU ID validation state
  let inputEcuId = ''
  let validatedModelInfo: { model: string; pn: string; years?: string } | null = null
  let validationStatus = ''
  let formatHint = ''
  let formatState: 'idle' | 'valid' | 'warning' | 'invalid' = 'idle'
  let lookupResult: ReturnType<typeof lookupEcuDatabase> | null = null

  function checkEcuFormat() {
    const val = inputEcuId.trim()
    if (!val) {
      formatHint = ''
      formatState = 'idle'
      lookupResult = null
      return
    }
    const models = get(customEcuModels)
    lookupResult = lookupEcuDatabase(val, models)
    const fmt = validateEcuIdFormat(val, models)
    formatState = fmt.state
    const icon = fmt.state === 'valid' ? '🟢' : fmt.state === 'warning' ? '🟡' : '🔴'
    formatHint = fmt.message ? `${icon} ${fmt.message}` : ''
  }

  async function validateAndPrepareEcu() {
    const raw = inputEcuId.trim().toUpperCase()
    if (!raw) {
      logMessage.set('⚠️ กรุณากรอกรหัส ECU ID')
      return
    }
    const models = get(customEcuModels)
    const fmt = validateEcuIdFormat(raw, models)
    if (fmt.state === 'invalid') {
      formatState = 'invalid'
      formatHint = `🔴 ${fmt.message}`
      logMessage.set(`⚠️ ${fmt.message}`)
      return
    }

    const result = lookupEcuDatabase(raw, models)
    lookupResult = result

    if (result.foundInDb && result.model) {
      validatedModelInfo = result.model
      selectedModel.set(result.model.pn)
      ecmId.set(`${result.model.model} (${result.model.pn})`)
      startOffset.set(result.startOffset)
      accessOffset.set(result.accessOffset)
      checksumOffset.set(result.checksumOffset)
      recommendedBinName.set(result.recommendedBinName)
      validationStatus = `พบรหัสในฐานข้อมูลอ้างอิง: ${result.model.model} (${result.model.years}) · ไม่ใช่การยืนยันจาก ECU | MCU/offset: ${result.mcuFamily} / ${result.startOffset} / ${result.checksumOffset}`
      logMessage.set(validationStatus)

      try {
        await addDoc(collection(db, 'ecu_validations'), {
          ecuId: result.model.pn.slice(0, 64),
          model: result.model.model.slice(0, 128),
          recommendedBin: (result.recommendedBinName || 'ยังไม่ยืนยัน').slice(0, 256),
          startOffset: result.startOffset.slice(0, 32),
          checksumOffset: result.checksumOffset.slice(0, 32),
          validatedAt: new Date().toISOString()
        })
      } catch (e) {
        try {
          handleFirestoreError(e, OperationType.CREATE, 'ecu_validations')
        } catch {
          // Non-blocking telemetry log failure
        }
      }
    } else {
      selectedModel.set(raw)
      ecmId.set(raw)
      startOffset.set(result.startOffset)
      accessOffset.set(result.accessOffset)
      checksumOffset.set(result.checksumOffset)
      recommendedBinName.set(result.recommendedBinName)
      validatedModelInfo = { model: 'Custom ECU', pn: raw }
      validationStatus = `⚠️ รหัสกำหนดเอง ${raw} · ไม่มีรุ่น/ROM/offset ที่ยืนยันได้`
      logMessage.set(validationStatus)
    }
  }

  // Modal states
  let activeModal: string | null = null
  let newEcuPn = ''
  let newEcuName = ''
  let newEcuVendor: 'Keihin' | 'Shindengen' = 'Keihin'
  let newEcuFlashKB = 0
  let autoBackup = $ecuSettings.autoBackup

  async function loadCentralDatabase() {
    try {
      const ecuSnap = await getDocs(query(collection(db, 'ecu_part_numbers'), orderBy('createdAt', 'desc'), limit(50)))
      const loadedModels: EcuModel[] = ecuSnap.docs.map((d) => {
        const data = d.data()
        const vRaw = String(data.vendor || '').toUpperCase()
        return {
          model: String(data.model || 'Custom ECU'),
          years: 'Custom DB',
          pn: String(data.pn || ''),
          vendor: vRaw === 'SHINDENGEN' ? 'Shindengen' : 'Keihin',
          ...(Number.isFinite(Number(data.flashKB)) && Number(data.flashKB) > 0 ? { flashKB: Number(data.flashKB) } : {}),
          gearbox: 'geared'
        }
      }).filter((m) => m.pn.length > 0)
      customEcuModels.set(loadedModels)
    } catch (e) {
      try {
        handleFirestoreError(e, OperationType.LIST, 'ecu_part_numbers')
      } catch {
        // Ignore gracefully if offline
      }
    }

    try {
      const logSnap = await getDocs(query(collection(db, 'tuning_logs'), orderBy('createdAt', 'desc'), limit(10)))
      recentTuningLogs.set(logSnap.docs.map((d) => {
        const data = d.data()
        return {
          id: String(data.id || d.id),
          creator: String(data.creator || 'creator_central'),
          fileName: String(data.fileName || ''),
          modelPn: String(data.modelPn || 'UNKNOWN'),
          details: String(data.details || ''),
          createdAt: String(data.createdAt || '')
        }
      }))
    } catch (e) {
      try {
        handleFirestoreError(e, OperationType.LIST, 'tuning_logs')
      } catch {
        // Ignore gracefully if offline
      }
    }
  }

  async function refreshPorts() {
    if (isScanningPorts) return
    isScanningPorts = true
    try {
      ports = await listPorts()
      if (!$isConnected && ports.length === 1) {
        // Select the only discovered endpoint; never open or probe it automatically.
        comPort.set(ports[0].name)
      } else if (!$isConnected && $comPort && !ports.some((port) => port.name === $comPort)) {
        comPort.set('')
      }
      if ($isConnected && !ports.some((port) => port.name === $comPort)) {
        await disconnectEcu()
        isConnected.set(false)
        ecuStatus.set('อุปกรณ์ถูกถอดออก')
        logMessage.set('⚠️ ตรวจพบว่าพอร์ต ECU ถูกถอดออก จึงปิด session แล้ว')
      }
    } catch (e: any) {
      ports = []
      if (!isTauriRuntime()) return
      logMessage.set(`❌ ค้นหาพอร์ต ECU ไม่สำเร็จ: ${e?.message ?? e}`)
    } finally {
      isScanningPorts = false
    }
  }

  let isCheckingConnection = false

  async function refreshConnectionStatus() {
    if (!isTauriRuntime() || isCheckingConnection) return
    isCheckingConnection = true
    try {
      const activePort = await getConnectionStatus()
      if (activePort) {
        if (!$isConnected) {
          comPort.set(activePort)
          isConnected.set(true)
          ecuStatus.set('เชื่อมต่อสำเร็จ · ยังไม่ทราบรุ่น')
          ecmId.set('ยังไม่ทราบรุ่น')
        }
      } else if ($isConnected) {
        isConnected.set(false)
        ecmId.set('--')
        ecuStatus.set('ไม่เชื่อมต่อ · ยังไม่ทราบรุ่น')
        logMessage.set('🔌 สาย/พอร์ตหลุด จึงปิด Desktop session แล้ว')
      }
    } catch {
      // A failed status query never promotes the UI to connected.
    } finally {
      isCheckingConnection = false
    }
  }

  onMount(async () => {
    await refreshPorts()
    await refreshConnectionStatus()
    updateTime()
    timeTimer = setInterval(updateTime, 1000)
    portScanTimer = setInterval(() => void refreshPorts(), 2500)
    connectionStatusTimer = setInterval(() => void refreshConnectionStatus(), 1000)
    await loadCentralDatabase()
  })

  onDestroy(() => {
    if (timeTimer) clearInterval(timeTimer)
    if (portScanTimer) clearInterval(portScanTimer)
    if (connectionStatusTimer) clearInterval(connectionStatusTimer)
  })

  function openModal(name: string) {
    if (name === 'settings') autoBackup = $ecuSettings.autoBackup
    activeModal = name
  }

  function closeModal() {
    activeModal = null
  }

  function handleWindowKeydown(e: KeyboardEvent) {
    if (e.key === 'Escape' && activeModal) {
      closeModal()
    }
  }

  async function saveNewEcu() {
    const pn = newEcuPn.trim().toUpperCase()
    const modelName = newEcuName.trim() || 'Custom ECU'
    if (!pn || pn.length > 64) {
      logMessage.set('⚠️ กรุณากรอกรหัสกล่อง ECU ให้ถูกต้อง (1-64 ตัวอักษร)')
      return
    }
    try {
      await addDoc(collection(db, 'ecu_part_numbers'), {
        pn,
        model: modelName.slice(0, 128),
        vendor: newEcuVendor.toUpperCase(),
        ...(Number(newEcuFlashKB) > 0 ? { flashKB: Number(newEcuFlashKB) } : {}),
        createdAt: new Date().toISOString()
      })
      customEcuModels.update((prev) => [
        { model: modelName, years: 'Custom DB', pn, vendor: newEcuVendor, ...(Number(newEcuFlashKB) > 0 ? { flashKB: Number(newEcuFlashKB) } : {}), gearbox: 'geared' },
        ...prev
      ])
      logMessage.set(`✅ เพิ่มรหัสกล่อง ${pn} ลงฐานข้อมูลกลางสำเร็จ`)
      newEcuPn = ''
      newEcuName = ''
      closeModal()
    } catch (e) {
      try {
        handleFirestoreError(e, OperationType.CREATE, 'ecu_part_numbers')
      } catch {
        logMessage.set('❌ บันทึกรหัสกล่องลงฐานข้อมูลกลางไม่สำเร็จ')
      }
    }
  }

  function saveSettings() {
    ecuSettings.set({ baudRate: '10400', autoBackup })
    logMessage.set(`⚙️ บันทึกการตั้งค่าแล้ว (K-Line: 10,400 bps; สำเนา ROM ในหน่วยความจำ: ${autoBackup ? 'ON' : 'OFF'})`)
    closeModal()
  }

  function updateTime() {
    const now = new Date()
    const days = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัส', 'ศุกร์', 'เสาร์']
    const d = days[now.getDay()]
    const dd = String(now.getDate()).padStart(2, '0')
    const mm = String(now.getMonth() + 1).padStart(2, '0')
    const yyyy = now.getFullYear() + 543
    const hh = String(now.getHours()).padStart(2, '0')
    const mi = String(now.getMinutes()).padStart(2, '0')
    const ss = String(now.getSeconds()).padStart(2, '0')
    currentTime = `${d} - ${dd}-${mm}-${yyyy} - ${hh}:${mi}:${ss} น.`
  }

  async function handleConnect() {
    isConnecting.set(true)
    try {
      if ($isConnected) {
        const msg = await disconnectEcu()
        isConnected.set(false)
        ecuStatus.set('รอการเชื่อมต่อ')
        ecmId.set('--')
        logMessage.set(`🔌 ${msg}`)
        return
      }

      if (!isTauriRuntime()) {
        throw new Error('การเชื่อมต่อฮาร์ดแวร์ใช้ได้เฉพาะแอป Desktop (Tauri) ไม่ใช่ Browser Preview')
      }
      if (!$comPort || !ports.some((port) => port.name === $comPort)) {
        throw new Error('ไม่พบพอร์ตจริง กรุณาเสียบอะแดปเตอร์ K-Line แล้วสแกนพอร์ตใหม่')
      }

      ecuStatus.set('กำลังตรวจสอบ ECU...')
      logMessage.set(`🔌 กำลังเปิด ${$comPort} และทดสอบ Honda K-Line แบบอ่านอย่างเดียว (10400 bps)...`)
      const msg = await connectEcu($comPort)
      const info = await getEcuInfo($comPort)
      isConnected.set(true)
      ecuStatus.set('เชื่อมต่อสำเร็จ · ยังไม่ทราบรุ่น')
      ecmId.set(info.id)
      logMessage.set(`✅ ${msg}`)
    } catch (e: any) {
      isConnected.set(false)
      const message = String(e?.message ?? e)
      ecuStatus.set(message.includes('ยังไม่ทราบรุ่น') ? 'ไม่เชื่อมต่อ · ยังไม่ทราบรุ่น' : 'ไม่เชื่อมต่อ')
      logMessage.set(`❌ ${message}`)
    } finally {
      isConnecting.set(false)
    }
  }
</script>

<svelte:window on:keydown={handleWindowKeydown} />

<div class="app-window">
  <div class="title-bar">
    <div class="win-title">REMAP V.5 - Tauri Edition</div>
    <div class="controls"><span>—</span><span>□</span><span>✕</span></div>
  </div>
  <div class="menu-bar">
    <button class="menu-btn catalog-menu-btn" on:click={() => openModal('catalog')}>📚 คลังไฟล์รอม (ROM Catalog)</button>
    <button class="menu-btn" on:click={() => openModal('add-ecu')}>เพิ่มรหัสกล่อง</button>
    <button class="menu-btn" disabled title="ยังไม่รองรับ เพื่อป้องกันกล่องพัง">รีเซตกล่อง (ยังไม่รองรับ)</button>
    <span class="unsupported-menu-note">ยังไม่รองรับ เพื่อป้องกันกล่องพัง</span>
    <button class="menu-btn" on:click={() => openModal('profile')}>รูปโปร / พินเอาท์</button>
    <button class="menu-btn" on:click={() => openModal('settings')}>ตั้งค่า</button>
    <button class="menu-btn" on:click={() => openModal('extra')}>ฟังชั่นเพิ่มเติม</button>
    <button class="menu-btn" on:click={() => openModal('install')}>วิธีติดตั้งโปรแกรม</button>
    <button class="menu-btn" on:click={() => openModal('help')}>ช่วยเหลือ</button>
    <span class="datetime">{currentTime}</span>
  </div>

  <div class="main-content">
    <LeftPanel />

    <section class="center-panel">
      {#if $currentView === 'dashboard'}
        <div class="dashboard-area">
          <h3>📊 LIVEDATA & ECU VALIDATION</h3>
          <div class="ecu-input-card">
            <label for="ecu-id-input"><b>🔍 กรอกหรือตรวจสอบรหัส ECU / ECM / TCU ID (Part Number):</b></label>
            <div class="ecu-input-row">
              <input
                id="ecu-id-input"
                type="text"
                bind:value={inputEcuId}
                on:input={checkEcuFormat}
                on:keydown={(e) => { if (e.key === 'Enter') validateAndPrepareEcu() }}
                placeholder="เช่น 38770-K03-H01 หรือ 30400-K96-V01"
              >
              <button class="action-btn" on:click={validateAndPrepareEcu}>ตรวจสอบและเตรียมโปรไฟล์</button>
            </div>
            {#if formatHint}
              <div class="format-hint" class:valid={formatState === 'valid'} class:warning={formatState === 'warning'} class:invalid={formatState === 'invalid'}>
                {formatHint}
              </div>
            {/if}
            {#if lookupResult && inputEcuId.trim()}
              <div class="lookup-meta">
                <span>MCU: <b>{lookupResult.mcuFamily}</b></span>
                <span>Start Offset: <b>{lookupResult.startOffset}</b></span>
                <span>Checksum Offset: <b>{lookupResult.checksumOffset}</b></span>
                <span>BIN: <b>{lookupResult.recommendedBinName}</b></span>
              </div>
            {/if}
            {#if validationStatus}
              <div class="validation-result" class:success={validatedModelInfo && validatedModelInfo.model !== 'Custom ECU'}>
                {validationStatus}
              </div>
            {/if}
          </div>
          <div class="live-grid">
            <div class="live-demo-label">ข้อมูล Live จาก ECU ยังไม่รองรับ จึงไม่แสดงค่าจำลอง</div>
          </div>

          <div class="db-logs-card">
            <div class="db-logs-header">
              <span>☁️ ประวัติการจูนจากฐานข้อมูลกลาง ({$recentTuningLogs.length})</span>
              <span>กล่องกำหนดเอง: {$customEcuModels.length} รุ่น</span>
            </div>
            {#if $recentTuningLogs.length === 0}
              <div class="db-empty">ยังไม่มีประวัติการแฟลชในฐานข้อมูลกลาง</div>
            {:else}
              <div class="db-log-list">
                {#each $recentTuningLogs.slice(0, 5) as log}
                  <div class="db-log-item">
                    <b>{log.modelPn}</b> · <span>{log.fileName}</span> · <small>{log.details}</small>
                  </div>
                {/each}
              </div>
            {/if}
          </div>
        </div>
      {:else if $currentView === 'tune'}
        <TunePanel />
      {:else if $currentView === 'dtc'}
        <DtcPanel />
      {/if}
    </section>

    <RightPanel on:openCatalog={() => openModal('catalog')} />
  </div>

  <div class="status-bar">
    <div class="status-top">
      <div class="com-badge" role="button" tabindex="0" aria-label="เลือกพอร์ต ECU" on:click={() => showPorts = !showPorts} on:keydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); showPorts = !showPorts } }} style="cursor:pointer">
        : {$comPort || 'ไม่พบพอร์ต'} {#if showPorts}▼{:else}▲{/if}
      </div>
      {#if showPorts}
        <div class="port-dropdown" role="listbox" aria-label="พอร์ตอนุกรมที่ตรวจพบ">
          <div class="port-item port-refresh" role="presentation">
            <span>{isScanningPorts ? 'กำลังสแกน...' : `ตรวจพบ ${ports.length} พอร์ต`}</span>
            <button type="button" disabled={isScanningPorts} on:click={() => void refreshPorts()}>{isScanningPorts ? '…' : 'สแกนใหม่'}</button>
          </div>
          {#if ports.length === 0}
            <div class="port-item port-empty" role="presentation">
              {#if isTauriRuntime()}ไม่พบพอร์ตอนุกรมจริง กรุณาเสียบ K-Line adapter{:else}การค้นหาฮาร์ดแวร์ใช้ได้ในแอป Desktop (Tauri) เท่านั้น{/if}
            </div>
          {/if}
          {#each ports as p}
            <div class="port-item" role="option" tabindex="0" aria-disabled={$isConnected} aria-selected={$comPort === p.name} on:click={() => { if (!$isConnected) comPort.set(p.name); showPorts = false }} on:keydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (!$isConnected) comPort.set(p.name); showPorts = false } }}>
              <b>{p.name}</b> · {p.type}{#if p.manufacturer || p.product} · {p.manufacturer || ''} {p.product || ''}{/if}{#if p.usbVendorId !== undefined} · VID:PID {p.usbVendorId.toString(16).padStart(4, '0')}:{(p.usbProductId ?? 0).toString(16).padStart(4, '0')}{/if}
            </div>
          {/each}
        </div>
      {/if}
      <button class="connect-btn" class:connected={$isConnected} on:click={handleConnect} disabled={$isConnecting}>
        {#if $isConnecting}⏳ กำลังเชื่อม...{:else if $isConnected}✅ เชื่อมต่อแล้ว{:else}🔌 เชื่อมต่อ{/if}
      </button>
      <div class="status-grid">
        <span>🟡 <b>{$logMessage}</b></span>
        <span>ขนาดไฟล์: <b class:wait={$fileSize.includes('รอ') || $fileSize === 'ไม่มีไฟล์'}>{$fileSize}</b></span>
        <span>ECU / BIN candidate: <b class:wait={$ecmId === '--'}>{$ecmId}</b></span>
      </div>
    </div>
    <div class="status-bottom">
      <span>🔒 การอ่าน/เขียน ROM และการแฟลชฮาร์ดแวร์ยังปิดไว้จนกว่าโปรโตคอลและการกู้คืนจะผ่านการทดสอบ</span>
      <span style="display:flex;gap:12px"><span>K-Line: 10,400 bps</span><span class="version">© REMAP V.5 Tauri Edition v5.0.7 ✅</span></span>
    </div>
  </div>

  {#if activeModal === 'catalog'}
    <div class="modal-backdrop" role="presentation" on:click={closeModal}>
      <div class="modal-box catalog-box" role="dialog" aria-modal="true" tabindex="-1" on:click|stopPropagation on:keydown|stopPropagation>
        <RomCatalogModal onClose={closeModal} />
      </div>
    </div>
  {:else if activeModal}
    <div class="modal-backdrop" role="presentation" on:click={closeModal}>
      <div class="modal-box" role="dialog" aria-modal="true" aria-labelledby="modal-title" tabindex="-1" on:click|stopPropagation on:keydown|stopPropagation>
        <div class="modal-header">
          <h3 id="modal-title">
            {#if activeModal === 'add-ecu'}📥 เพิ่มรหัสกล่อง ECU
            {:else if activeModal === 'reset-ecu'}🔄 รีเซตกล่อง ECU
            {:else if activeModal === 'profile'}📐 รูปโปร / แผนผังพินเอาท์ ECU
            {:else if activeModal === 'settings'}⚙️ ตั้งค่าโปรแกรม
            {:else if activeModal === 'extra'}🚀 ฟังก์ชั่นเพิ่มเติม
            {:else if activeModal === 'install'}📖 วิธีติดตั้งโปรแกรม
            {:else if activeModal === 'help'}❓ ช่วยเหลือ & เกี่ยวกับ
            {/if}
          </h3>
          <button class="close-modal" aria-label="ปิดหน้าต่าง" on:click={closeModal}>✕</button>
        </div>
        <div class="modal-body">
          {#if activeModal === 'add-ecu'}
            <div class="form-group">
              <label for="new-ecu-pn">รหัสพาร์ทกล่อง (Part Number):</label>
              <input id="new-ecu-pn" type="text" bind:value={newEcuPn} placeholder="เช่น 38770-K0Z-T01">
            </div>
            <div class="form-group">
              <label for="new-ecu-name">ชื่อรุ่นรถ / รายละเอียด:</label>
              <input id="new-ecu-name" type="text" bind:value={newEcuName} placeholder="เช่น Click 160 / PCX 160">
            </div>
            <div class="form-group">
              <label for="new-ecu-vendor">ค่ายกล่อง (Vendor):</label>
              <select id="new-ecu-vendor" bind:value={newEcuVendor}>
                <option value="Keihin">KEIHIN (Honda)</option>
                <option value="Shindengen">SHINDENGEN</option>
              </select>
            </div>
            <div class="form-group">
              <label for="new-ecu-size">ขนาดรอม (Flash Size):</label>
              <select id="new-ecu-size" bind:value={newEcuFlashKB}>
                <option value={0}>ไม่ระบุ / ยังไม่ยืนยัน</option>
                <option value={48}>48 KB (R8C - Start 0x4000 / Cksum 0x7600)</option>
                <option value={56}>56 KB (H8C - Start 0x0000 / Cksum 0xDFEF)</option>
                <option value={64}>64 KB (R8C - Start 0x8000 / Cksum 0x0000)</option>
                <option value={96}>96 KB (R8C - Start 0x8000 / Cksum 0x0000)</option>
                <option value={128}>128 KB (M16C - Start 0xE0000 / Cksum 0xB000)</option>
              </select>
            </div>
            <button class="action-btn" on:click={saveNewEcu}>บันทึกรหัสกล่องลงฐานข้อมูล</button>
          {:else if activeModal === 'reset-ecu'}
            <p>การรีเซตกล่องจะทำการเคลียร์ค่า Fault Codes (DTC), รีเซต Flash Count / EEPROM และล้างค่าความจำระยะสั้นของกล่อง ECU</p>
            <div class="modal-actions">
              <button class="action-btn danger" disabled title="ยังไม่รองรับ เพื่อป้องกันกล่องพัง">
                รีเซต ECU (ยังไม่รองรับ)
              </button>
              <small class="unsupported-note">ยังไม่รองรับ เพื่อป้องกันกล่องพัง — ไม่มีคำสั่งรีเซตที่ยืนยันกับ ECU จริง</small>
              <button class="action-btn secondary" on:click={closeModal}>ยกเลิก</button>
            </div>
          {:else if activeModal === 'profile'}
            <div class="pinout-section">
              <p><b>ยังไม่มี pinout หรือ back-door wiring diagram ที่ตรวจสอบกับ Part Number และ revision ของกล่องจริง</b></p>
              <p>อย่าต่อไฟ, K-Line, reset หรือ boot pins โดยอาศัยข้อมูลจากแอปนี้ การต่อผิดอาจทำให้ ECU หรืออะแดปเตอร์เสียหาย ให้ใช้คู่มือบริการจากผู้ผลิตสำหรับกล่องรุ่นตรงเท่านั้น</p>
            </div>
          {:else if activeModal === 'settings'}
            <div class="form-group">
              <strong>โปรโตคอลที่เปิดใช้งาน: Honda K-Line · 10,400 bps</strong>
              <small>ตรวจจับ/ทดสอบแบบอ่านอย่างเดียว · รองรับเฉพาะ Honda Keihin K-Line ที่ใช้ 10400 bps · CAN/Shindengen ยังไม่รองรับ</small>
            </div>
            <div class="form-group checkbox-group">
              <label><input type="checkbox" bind:checked={autoBackup}> เก็บสำเนา ROM ที่เลือกไว้ในหน่วยความจำก่อนปรับแต่ง (ไม่ใช่การอ่านสำรองจาก ECU)</label>
            </div>
            <button class="action-btn" on:click={saveSettings}>บันทึกตั้งค่า</button>
          {:else if activeModal === 'extra'}
            <p class="unsupported-note">ยังไม่รองรับการแก้ไข BIN: ไม่มี map definition, scaling, compatibility และ checksum rule ที่ยืนยันแล้ว</p>
            <div class="form-group checkbox-group">
              <label><input type="checkbox" disabled> เปิดโหมดน้ำมัน E85 (ยังไม่รองรับ)</label>
            </div>
            <div class="form-group checkbox-group">
              <label><input type="checkbox" disabled> ปิดระบบเซนเซอร์ออกซิเจน (ยังไม่รองรับ)</label>
            </div>
            <div class="form-group checkbox-group">
              <label><input type="checkbox" disabled> Pop & Bangs (ยังไม่รองรับ)</label>
            </div>
          {:else if activeModal === 'install'}
            <ol class="install-steps">
              <li>โปรแกรมยังอยู่ระหว่างพัฒนา และการเชื่อมต่อกับ ECU จริงยังไม่ผ่านการทดสอบบน bench</li>
              <li>ไม่มี pinout/wiring diagram ที่ยืนยันกับ Part Number และ revision ของกล่องจริง</li>
              <li>อย่าต่อสายหรือจ่ายไฟตามคำแนะนำจากหน้าจอนี้; ใช้คู่มือผู้ผลิตสำหรับกล่องรุ่นตรงเท่านั้น</li>
              <li>ROM read/write, flash, reset, DTC และ live telemetry ถูกปิดไว้</li>
            </ol>
          {:else if activeModal === 'help'}
            <p><b>REMAP V.5 - Tauri Edition</b></p>
            <p>ระบบตรวจพอร์ตจริงและทดสอบการตอบกลับแบบอ่านอย่างเดียวสำหรับ Honda Keihin K-Line 10,400 bps เท่านั้น; ยังไม่รองรับ CAN, Shindengen, Web Serial, ROM read/write, flash, reset หรือ DTC.</p>
            <p style="color:#00ffaa;margin-top:8px">เชื่อมต่อฐานข้อมูลกลางผู้สร้าง (Firestore) โดยไม่ต้องล็อกอิน.</p>
          {/if}
        </div>
      </div>
    </div>
  {/if}
</div>

<style>
.menu-btn{background:none;border:none;color:#9fb3c8;font-size:11px;cursor:pointer;padding:0;font-family:inherit}
.menu-btn:hover:not(:disabled){color:#00d4ff;text-decoration:underline}
.menu-btn:disabled{color:#788590;opacity:.75;cursor:not-allowed;text-decoration:none}
.unsupported-menu-note,.unsupported-note{color:#facc15;font-size:9px}
.catalog-menu-btn{background:linear-gradient(180deg,#0a3a6a,#052040);border:1px solid #00aaff !important;color:#00d4ff !important;padding:2px 8px !important;border-radius:3px;font-weight:600;box-shadow:0 0 8px rgba(0,170,255,.4)}
.catalog-menu-btn:hover{background:#005a9a;color:#fff !important;box-shadow:0 0 14px rgba(0,212,255,.8);text-decoration:none !important}
.modal-backdrop{position:fixed;inset:0;background:rgba(0,0,0,0.8);display:grid;place-items:center;z-index:1000;backdrop-filter:blur(4px)}
.modal-box{width:450px;max-width:90vw;background:#001525;border:1px solid #00aaff;border-radius:8px;box-shadow:0 0 30px rgba(0,170,255,.4);display:flex;flex-direction:column;overflow:hidden}
.modal-box.catalog-box{width:760px;max-width:95vw}
.modal-header{background:linear-gradient(180deg,#0a3a6a,#052040);padding:10px 14px;display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid #005a9a}
.modal-header h3{color:#7ad4ff;font-size:13px;margin:0}
.close-modal{background:none;border:none;color:#ff5f56;font-size:16px;cursor:pointer;font-weight:700}
.modal-body{padding:16px;color:#a0d8ff;font-size:12px;display:flex;flex-direction:column;gap:12px}
.form-group{display:flex;flex-direction:column;gap:4px}
.form-group label{color:#7ad4ff;font-size:11px}
.form-group input, .form-group select{background:#051020;border:1px solid #005a9a;border-radius:4px;color:#fff;padding:6px 10px;font-size:12px}
.checkbox-group label{display:flex;align-items:center;gap:8px;cursor:pointer}
.action-btn{background:linear-gradient(180deg,#0a3a6a,#052040);border:1px solid #00aaff;border-radius:4px;color:#fff;padding:8px;font-weight:600;cursor:pointer;margin-top:6px}
.action-btn:hover:not(:disabled){background:#005a9a;box-shadow:0 0 10px rgba(0,170,255,.6)}
.action-btn:disabled{opacity:0.6;cursor:not-allowed}
.action-btn.danger{background:linear-gradient(180deg,#6a0a0a,#400505);border-color:#ff5f56}
.action-btn.danger:hover:not(:disabled){background:#9a0000}
.action-btn.secondary{background:#222;border-color:#555}
.modal-actions{display:flex;gap:8px}
.install-steps{padding-left:18px;display:flex;flex-direction:column;gap:6px}
.install-steps li{color:#c0e8ff}
.ecu-input-card{background:linear-gradient(180deg,#051525,#020a14);border:1px solid #1a3a5a;border-radius:6px;padding:12px;display:flex;flex-direction:column;gap:8px;margin-bottom:4px;box-shadow:inset 0 1px 3px rgba(0,0,0,.6)}
.ecu-input-card label{color:#7ad4ff;font-size:11px}
.ecu-input-row{display:flex;gap:8px}
.ecu-input-row input{flex:1;background:#000;border:1px solid #005a9a;border-radius:4px;color:#fff;padding:6px 10px;font-size:12px}
.format-hint{font-size:11px;padding:4px 8px;border-radius:4px;background:#111;border:1px solid #333;color:#aaa}
.format-hint.valid{background:#0a1a0a;border-color:#00ffaa;color:#7affaa}
.format-hint.warning{background:#1a1a0a;border-color:#facc15;color:#fde047}
.format-hint.invalid{background:#1a0a0a;border-color:#ff5f56;color:#ff9f9a}
.lookup-meta{display:flex;flex-wrap:wrap;gap:10px;font-size:10px;color:#7a9ab8;background:#020a14;border:1px dashed #1a3a5a;padding:6px 8px;border-radius:4px}
.lookup-meta b{color:#00d4ff;font-family:'Courier New', monospace}
.validation-result{font-size:11px;padding:6px 10px;border-radius:4px;background:#1a0a0a;border:1px solid #ff5f56;color:#ff9f9a}
.validation-result.success{background:#0a1a0a;border-color:#00ffaa;color:#7affaa}
.db-logs-card{background:#051020;border:1px solid #1a3a5a;border-radius:6px;padding:10px;display:flex;flex-direction:column;gap:6px}
.db-logs-header{display:flex;justify-content:space-between;font-size:11px;color:#7ad4ff;font-weight:600;border-bottom:1px solid #1a3a5a;padding-bottom:4px}
.db-empty{font-size:10px;color:#7a9ab8}
.db-log-list{display:flex;flex-direction:column;gap:4px}
.db-log-item{font-size:10px;color:#a0d8ff;padding:4px 6px;background:rgba(0,100,200,0.08);border-radius:3px;border-left:2px solid #00aaff}
.db-log-item small{color:#7a9ab8}
.app-window{
  width:min(1280px,100vw);
  height:calc(100vh - 24px);
  margin:12px auto;
  background:#000;
  border:1px solid #1a2f4a;
  box-shadow:0 0 0 1px #0a1a2f, 0 20px 80px rgba(0,0,0,.9), 0 0 60px rgba(0,100,200,.15);
  overflow:hidden;
  position:relative;
  display:flex;
  flex-direction:column;
}
.title-bar{height:26px;flex-shrink:0;background:linear-gradient(180deg,#f0f0f0,#d0d0d0);display:flex;align-items:center;justify-content:space-between;padding:0 8px;font-size:12px;color:#222;font-weight:600}
.title-bar .win-title{display:flex;align-items:center;gap:6px}
.title-bar .win-title::before{content:'';width:12px;height:12px;background:radial-gradient(circle at 30% 30%, #ff5f56, #c0392b);border-radius:2px;display:inline-block}
.controls{display:flex;gap:2px}.controls span{width:26px;height:18px;background:linear-gradient(180deg,#fafafa,#d8d8d8);border:1px solid #aaa;display:grid;place-items:center;font-size:10px;cursor:default}
.controls span:last-child{background:#e81123;color:#fff;border-color:#a00}
.menu-bar{height:22px;flex-shrink:0;background:#0a0a0a;border-bottom:1px solid #1e2e44;display:flex;align-items:center;gap:18px;padding:0 12px;font-size:11px;color:#9fb3c8;white-space:nowrap;overflow-x:auto}
.menu-bar .datetime{margin-left:auto;color:#7a8a9a;font-size:10px}
.main-content{flex:1;min-height:0;overflow:hidden;display:grid;grid-template-columns:110px 1fr 340px;background:radial-gradient(800px 400px at 50% 0%, rgba(0,100,200,.15), transparent 70%),linear-gradient(180deg,#02060c,#000)}
.center-panel{position:relative;padding:8px 10px;display:flex;flex-direction:column;gap:8px;min-height:0;overflow-y:auto;background:radial-gradient(600px 300px at 50% 20%, rgba(0,120,255,.12), transparent)}
.dashboard-area{display:flex;flex-direction:column;gap:12px;padding:12px;color:#fff}
.live-grid{display:grid;grid-template-columns:repeat(auto-fill, minmax(120px, 1fr));gap:10px;background:#051020;padding:10px;border-radius:4px;border:1px solid #1a3a5a}
.live-demo-label{grid-column:1/-1;color:#facc15;font-size:10px;border-bottom:1px solid #1a3a5a;padding-bottom:5px}
.status-bar{min-height:58px;flex-shrink:0;background:linear-gradient(180deg,#0a0a0a,#000);border-top:1px solid #1a2f4a;display:flex;flex-direction:column;padding:4px 8px;gap:2px;font-size:10px;position:relative}
.status-top{display:flex;align-items:center;gap:8px;position:relative}
.com-badge{background:linear-gradient(180deg,#0a3a6a,#052040);border:1px solid #00aaff;border-radius:3px;padding:2px 8px;color:#7ad4ff;font-weight:700;box-shadow:0 0 8px rgba(0,150,255,.4)}
.connect-btn{height:22px;padding:0 10px;background:linear-gradient(180deg,#0a3a6a,#052040);border:1px solid #00aaff;border-radius:3px;color:#7ad4ff;font-size:10px;cursor:pointer;transition:.2s}
.connect-btn:hover{box-shadow:0 0 10px rgba(0,200,255,.6);color:#fff}
.connect-btn.connected{background:linear-gradient(180deg,#0a5a3a,#052a20);border-color:#00ffaa;color:#7affaa}
.connect-btn:disabled{opacity:.6;cursor:not-allowed}
.port-dropdown{position:absolute;top:100%;left:0;min-width:300px;max-width:min(680px,80vw);max-height:45vh;overflow:auto;background:#001a3a;border:1px solid #00aaff;border-radius:4px;z-index:100;box-shadow:0 4px 20px rgba(0,0,0,.8)}
.port-item{padding:7px 12px;font-size:11px;color:#7ad4ff;cursor:pointer;white-space:normal;overflow-wrap:anywhere;border-bottom:1px solid rgba(0,90,154,.35)}
.port-item:hover{background:rgba(0,170,255,.2);color:#fff}
.port-item[aria-disabled="true"]{opacity:.6;cursor:not-allowed}
.port-item.port-refresh{display:flex;justify-content:space-between;align-items:center;gap:10px;position:sticky;top:0;background:#001a3a;cursor:default;color:#a0d8ff}
.port-refresh button{background:#0a3a6a;border:1px solid #00aaff;color:#a0d8ff;border-radius:3px;padding:3px 8px;cursor:pointer}
.port-refresh button:disabled{opacity:.55;cursor:wait}
.port-item.port-empty{color:#facc15;cursor:default}
.port-item.port-empty:hover{background:transparent;color:#facc15}
.status-grid{display:flex;gap:18px;color:#7a9ab8;flex-wrap:wrap}
.status-grid b{color:#a0d0ff;font-weight:600}
.status-grid .wait{color:#facc15}
.status-bottom{display:flex;justify-content:space-between;align-items:center;font-size:9px;color:#5a7a9a;border-top:1px dashed #0f243f;margin-top:2px;padding-top:2px}
.status-bottom .version{color:#00d4ff;font-weight:600}
@media(max-width:860px){
  .app-window{width:100%;height:auto;min-height:100dvh;margin:0;border:0;overflow:visible}
  .main-content{flex:1;display:flex;flex-direction:column;overflow:visible}
  .center-panel{order:-1;overflow:visible;min-height:0}
  :global(.left-panel){order:0;width:auto;overflow:visible}
  :global(.left-panel .menu-list){flex-direction:row;flex-wrap:wrap}
  :global(.left-panel .conn-badge){margin-top:8px;align-self:flex-start}
  :global(.right-panel){order:1;width:auto;overflow:visible}
  .status-bar{height:auto}
  .status-top{flex-wrap:wrap}
}
@media(max-width:600px){
  .menu-bar{gap:12px}
  .ecu-input-row{flex-direction:column}
  .dashboard-area{padding:8px}
  .status-grid{gap:8px;font-size:9px}
  .status-bottom{align-items:flex-start;flex-direction:column;gap:4px}
  .modal-box,.modal-box.catalog-box{width:100%;max-width:100vw;max-height:100dvh;border-radius:0}
  :global(.catalog-modal){max-height:100dvh}
}
</style>

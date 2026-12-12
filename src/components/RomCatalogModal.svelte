<script lang="ts">
  import { ROM_CATALOG, fetchRomBytes, type RomCatalogItem } from '../lib/rom-catalog'
  import {
    selectedBin,
    selectedFileName,
    fileSize,
    ecmId,
    startOffset,
    accessOffset,
    checksumOffset,
    binChecksum,
    binChecksumValid,
    recommendedBinName,
    logMessage,
    customEcuModels
  } from '../lib/stores'
  import { analyzeBinData } from '../lib/ecu-analyzer'

  export let onClose: () => void

  let activeTab: 'all' | 'stock' | 'modified' = 'all'
  let filterText = ''
  let loadingId: string | null = null
  let loadSuccessMsg = ''

  $: filteredList = ROM_CATALOG.filter((item) => {
    const matchesTab = activeTab === 'all' || item.type === activeTab
    if (!matchesTab) return false
    if (!filterText.trim()) return true
    const q = filterText.trim().toLowerCase()
    return (
      item.name.toLowerCase().includes(q) ||
      item.model.toLowerCase().includes(q) ||
      item.partNumber.toLowerCase().includes(q) ||
      item.description.toLowerCase().includes(q) ||
      item.tags.some((t) => t.toLowerCase().includes(q))
    )
  })

  async function handleSelectRom(item: RomCatalogItem) {
    if (item.availability === 'blocked') {
      loadSuccessMsg = `⚠️ ${item.availabilityReason || 'รายการนี้ถูกระงับเพื่อรอยืนยันไฟล์ต้นฉบับ'}`
      return
    }
    loadingId = item.id
    loadSuccessMsg = ''
    logMessage.set(`📥 กำลังดึงไฟล์ ${item.name} จากคลังรอม...`)

    try {
      const bytes = await fetchRomBytes(item)
      const fileName = item.filePath.split('/').pop() || `${item.partNumber}.bin`

      // Run analysis
      const analysis = analyzeBinData(bytes, fileName, $customEcuModels)

      // Update application stores
      selectedBin.set(bytes)
      selectedFileName.set(fileName)
      recommendedBinName.set(fileName)
      fileSize.set(`${(bytes.length / 1024).toFixed(0)}KB (${bytes.length} bytes)`)
      ecmId.set(`ROM catalog label: ${item.partNumber}`)
      startOffset.set(analysis.startOffset)
      accessOffset.set(analysis.accessOffset)
      checksumOffset.set(analysis.checksumOffset)
      binChecksum.set(analysis.checksum)
      binChecksumValid.set(analysis.isValidChecksum)

      loadSuccessMsg = `✅ โหลดไฟล์ ${item.name} เพื่อวิเคราะห์ในเครื่องแล้ว (การเขียน ECU ยังไม่รองรับ)`
      logMessage.set(`✅ โหลดในเครื่องแล้ว: ${item.name} (${item.partNumber}) | checksum: ${analysis.checksum}`)

      setTimeout(() => {
        onClose()
      }, 700)
    } catch (e: any) {
      loadSuccessMsg = `❌ โหลดไฟล์ไม่สำเร็จ: ${e.message}`
      logMessage.set(`❌ โหลดไฟล์คลังรอมไม่สำเร็จ: ${e.message}`)
    } finally {
      loadingId = null
    }
  }
</script>

<div class="catalog-modal">
  <div class="catalog-header">
    <div class="header-left">
      <span class="catalog-icon">📚</span>
      <div>
        <h3 class="catalog-title">คลังไฟล์รอม (ROM Catalog)</h3>
            <p class="catalog-sub">ประเภท Stock/Modified เป็นป้ายตามระเบียน ไม่ยืนยัน OEM หรือ compatibility · วิเคราะห์ในเครื่อง · ไม่อัปโหลดไฟล์ขึ้น cloud อัตโนมัติ</p>
      </div>
    </div>
    <button class="close-btn" on:click={onClose} aria-label="ปิด">✕</button>
  </div>

  <div class="catalog-toolbar">
    <div class="tab-group">
      <button class="tab-btn" class:active={activeTab === 'all'} on:click={() => (activeTab = 'all')}>ทั้งหมด ({ROM_CATALOG.length})</button>
      <button class="tab-btn" class:active={activeTab === 'stock'} on:click={() => (activeTab = 'stock')}>ไฟล์เดิม (Stock)</button>
      <button class="tab-btn" class:active={activeTab === 'modified'} on:click={() => (activeTab = 'modified')}>ไฟล์โม (Modified)</button>
    </div>
    <input
      type="text"
      class="search-input"
      bind:value={filterText}
      placeholder="ค้นหา เช่น Wave110i, 16000RPM, K2J, 64KB, ลูก53..."
    />
  </div>

  {#if loadSuccessMsg}
    <div class="status-alert" class:error={loadSuccessMsg.includes('❌')}>{loadSuccessMsg}</div>
  {/if}

  <div class="catalog-list">
    {#if filteredList.length === 0}
      <div class="empty-state">ไม่พบไฟล์ที่ตรงกับคำค้นหา "{filterText}"</div>
    {:else}
      {#each filteredList as item}
        <div class="catalog-card" class:mod-card={item.type === 'modified'}>
          <div class="card-top">
            <div class="item-title-group">
              <span class="type-pill" class:mod-pill={item.type === 'modified'}>
                {item.type === 'stock' ? 'Stock · ตามระเบียน' : 'Modified · ตามระเบียน'}
              </span>
              <b class="item-name">{item.name}</b>
              <span class="pn-tag">{item.partNumber}</span>
            </div>
            <button
              class="load-btn"
              disabled={loadingId === item.id || item.availability === 'blocked'}
              title={item.availability === 'blocked' ? item.availabilityReason : ''}
              on:click={() => handleSelectRom(item)}
            >
              {#if loadingId === item.id}⏳ กำลังโหลด...{:else if item.availability === 'blocked'}🔒 รอยืนยันไฟล์{:else}⚡ โหลดเข้าโปรแกรม{/if}
            </button>
          </div>

          <p class="item-desc">{item.description}</p>

          <div class="card-footer">
            <div class="meta-tags">
              {#if item.flashSizeKB}<span class="meta-badge">💾 {item.flashSizeKB} KB</span>{/if}
              <span class="meta-badge">⚙️ {item.vendor}</span>
              <span class="meta-badge">🏍️ {item.gearbox === 'geared' ? 'มีเกียร์' : 'ออโต้'}</span>
              {#if item.rpmLimit}
                <span class="meta-badge rpm-badge">🚀 ตัดรอบ {item.rpmLimit.toLocaleString()} RPM</span>
              {/if}
            </div>
            <div class="tag-list">
              {#each item.tags as tag}
                <span class="sub-tag">#{tag}</span>
              {/each}
            </div>
          </div>
        </div>
      {/each}
    {/if}
  </div>
</div>

<style>
  .catalog-modal {
    display: flex;
    flex-direction: column;
    max-height: 80vh;
    overflow: hidden;
  }
  .catalog-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 12px 16px;
    background: linear-gradient(180deg, #0a3a6a, #052040);
    border-bottom: 1px solid #005a9a;
  }
  .header-left {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .catalog-icon {
    font-size: 24px;
  }
  .catalog-title {
    margin: 0;
    color: #7ad4ff;
    font-size: 14px;
    font-weight: 700;
  }
  .catalog-sub {
    margin: 2px 0 0;
    color: #a0d8ff;
    font-size: 10px;
  }
  .close-btn {
    background: none;
    border: none;
    color: #ff5f56;
    font-size: 18px;
    cursor: pointer;
    font-weight: 700;
  }
  .catalog-toolbar {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
    padding: 10px 16px;
    background: #020a14;
    border-bottom: 1px solid #1a3a5a;
    flex-wrap: wrap;
  }
  .tab-group {
    display: flex;
    gap: 4px;
  }
  .tab-btn {
    background: #051525;
    border: 1px solid #1a3a5a;
    color: #7a9ab8;
    padding: 5px 10px;
    border-radius: 4px;
    font-size: 11px;
    cursor: pointer;
    transition: 0.2s;
  }
  .tab-btn:hover {
    color: #fff;
    border-color: #00aaff;
  }
  .tab-btn.active {
    background: #0a3a6a;
    border-color: #00d4ff;
    color: #fff;
    font-weight: 600;
    box-shadow: 0 0 8px rgba(0, 170, 255, 0.4);
  }
  .search-input {
    flex: 1;
    min-width: 220px;
    background: #000;
    border: 1px solid #005a9a;
    border-radius: 4px;
    color: #fff;
    padding: 6px 10px;
    font-size: 11px;
  }
  .status-alert {
    padding: 8px 16px;
    background: rgba(0, 255, 170, 0.1);
    border-bottom: 1px solid #00ffaa;
    color: #7affaa;
    font-size: 11px;
    text-align: center;
  }
  .status-alert.error {
    background: rgba(255, 60, 60, 0.1);
    border-color: #ff5f56;
    color: #ff9f9a;
  }
  .catalog-list {
    flex: 1;
    overflow-y: auto;
    padding: 12px 16px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    background: #02060c;
  }
  .catalog-card {
    background: linear-gradient(180deg, #051525, #020a14);
    border: 1px solid #1a3a5a;
    border-radius: 6px;
    padding: 10px 12px;
    display: flex;
    flex-direction: column;
    gap: 6px;
    transition: 0.2s;
  }
  .catalog-card:hover {
    border-color: #00aaff;
    box-shadow: 0 0 10px rgba(0, 170, 255, 0.25);
  }
  .catalog-card.mod-card {
    border-left: 3px solid #ffaa00;
  }
  .card-top {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
  }
  .item-title-group {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  .type-pill {
    font-size: 9px;
    padding: 2px 6px;
    border-radius: 3px;
    background: #003366;
    color: #7ad4ff;
    font-weight: 600;
    border: 1px solid #00aaff;
  }
  .type-pill.mod-pill {
    background: #5a2a00;
    color: #ffcc7a;
    border-color: #ffaa00;
  }
  .item-name {
    color: #fff;
    font-size: 12px;
  }
  .pn-tag {
    color: #00ffaa;
    font-family: 'Courier New', monospace;
    font-size: 11px;
  }
  .load-btn {
    background: linear-gradient(180deg, #0a3a6a, #052040);
    border: 1px solid #00aaff;
    color: #fff;
    font-size: 11px;
    font-weight: 600;
    padding: 5px 12px;
    border-radius: 4px;
    cursor: pointer;
    transition: 0.2s;
    white-space: nowrap;
  }
  .load-btn:hover:not(:disabled) {
    background: #005a9a;
    box-shadow: 0 0 10px rgba(0, 170, 255, 0.6);
  }
  .load-btn:disabled {
    opacity: 0.6;
    cursor: wait;
  }
  .item-desc {
    margin: 0;
    color: #a0d8ff;
    font-size: 11px;
    line-height: 1.4;
  }
  .card-footer {
    display: flex;
    justify-content: space-between;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
    margin-top: 2px;
    padding-top: 6px;
    border-top: 1px dashed rgba(26, 58, 90, 0.5);
  }
  .meta-tags {
    display: flex;
    gap: 6px;
    align-items: center;
    flex-wrap: wrap;
  }
  .meta-badge {
    font-size: 9px;
    background: #001525;
    border: 1px solid #005a9a;
    color: #7ad4ff;
    padding: 1px 6px;
    border-radius: 3px;
  }
  .meta-badge.rpm-badge {
    background: #401000;
    border-color: #ff5f56;
    color: #ff9f9a;
    font-weight: 600;
  }
  .tag-list {
    display: flex;
    gap: 4px;
  }
  .sub-tag {
    font-size: 9px;
    color: #5a7a9a;
  }
  .empty-state {
    text-align: center;
    color: #7a9ab8;
    padding: 24px;
    font-size: 12px;
  }
</style>

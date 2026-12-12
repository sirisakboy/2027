<script lang="ts">
  import { get } from 'svelte/store'
  import {
    selectedBin,
    selectedFileName,
    selectedModel,
    logMessage,
    customEcuModels,
    ecuSettings,
    binChecksum,
    binChecksumValid
  } from '../lib/stores'
  import { applyTune, presetForModel, type TuneStyle } from '../lib/tune'
  import { ECU_MODELS, findModelByPn } from '../lib/ecu-models'
  import { analyzeBinData } from '../lib/ecu-analyzer'

  let backup: Uint8Array | null = null
  let lastFile = ''
  let lastResult = 'ยังไม่จูน - โหลดไฟล์ BIN ก่อน'
  let limiterPct = 20
  let fuelPct = 20
  let ignDeg = 3

  // ไฟล์ใหม่ -> ทิ้ง backup + หยุด auto
  $: if ($selectedFileName !== lastFile) {
    lastFile = $selectedFileName
    backup = null
    lastResult = 'ไฟล์ใหม่ - backup เคลียร์แล้ว'
  }
  $: allModels = [...$customEcuModels, ...ECU_MODELS]
  $: currentPreset = presetForModel($selectedModel, $selectedFileName)
  $: presetId = currentPreset.id
  $: modelInfo = $selectedModel
    ? ($customEcuModels.find((m) => m.pn === $selectedModel) ?? findModelByPn($selectedModel))
    : undefined

  function needBin(): Uint8Array | null {
    const bin = get(selectedBin)
    if (!bin) logMessage.set('⚠️ โหลดไฟล์ BIN ก่อนจูน')
    return bin
  }

  function ensureBackup(bin: Uint8Array): void {
    if ($ecuSettings.autoBackup && !backup) {
      backup = new Uint8Array(bin)
      logMessage.set('💾 เก็บ backup ไฟล์เดิมอัตโนมัติแล้ว')
    }
  }

  function run(style: TuneStyle, opt: { factor?: number; amount?: number }, label: string): void {
    const bin = needBin()
    if (!bin) return
    ensureBackup(bin)
    const r = applyTune(bin, get(selectedFileName), style, opt, presetForModel(get(selectedModel), get(selectedFileName)))
    if (r.changed === 0) {
      logMessage.set(`⚠️ ${label}: ${r.detail}`)
      return
    }
    selectedBin.set(r.data)
    const reanalyzed = analyzeBinData(r.data, get(selectedFileName), get(customEcuModels))
    binChecksum.set(reanalyzed.checksum)
    binChecksumValid.set(reanalyzed.isValidChecksum)
    lastResult = `${label}: ${r.detail}`
    logMessage.set(`🔧 ${label} เสร็จ - ${r.changed} bytes`)
  }

  function resetStock(): void {
    if (!backup) {
      logMessage.set('⚠️ ยังไม่มี backup - จูนก่อนหรือโหลดไฟล์ใหม่')
      return
    }
    const restored = new Uint8Array(backup)
    selectedBin.set(restored)
    const reanalyzed = analyzeBinData(restored, get(selectedFileName), get(customEcuModels))
    binChecksum.set(reanalyzed.checksum)
    binChecksumValid.set(reanalyzed.isValidChecksum)
    lastResult = 'รีเซ็ทเป็นค่าเดิมก่อนจูนแล้ว'
    logMessage.set('↩️ รีเซ็ทกลับไฟล์เดิมแล้ว')
  }

</script>

<div class="tune-panel">
  <div class="tune-safety-note" role="status">
    ยังไม่รองรับการแก้ไข BIN — แผนที่หน่วยความจำ การแปลงค่า checksum และ compatibility ยังไม่ได้ยืนยัน ปุ่มปรับแต่งจึงถูกปิดไว้
  </div>
  <div class="tune-title">
      <span>🔧 เครื่องมือจูน (ยังไม่รองรับ)</span>
      <span class="preset">preset: {presetId}</span>
  </div>
  <div class="model-row">
    <select class="model-select" bind:value={$selectedModel} aria-label="เลือกรุ่นกล่อง ECU">
      <option value="">-- เลือกรุ่นกล่อง (หรือเดาจากชื่อไฟล์) --</option>
      {#each allModels as m}
        <option value={m.pn}>{m.model} {m.years} - {m.pn}</option>
      {/each}
    </select>
    {#if modelInfo}
      <div class="model-info">
        {modelInfo.cal ? `Cal ${modelInfo.cal} | ` : ''}{modelInfo.vendor ?? ''}{modelInfo.vendor ? ' | ' : ''}{modelInfo.flashKB ? `${modelInfo.flashKB}KB` : ''} | {modelInfo.gearbox === 'geared' ? 'มีเกียร์' : 'ออโต้'}
      </div>
    {/if}
  </div>
  <div class="tune-grid">
    <button
      class="tune-btn"
      disabled
      title="ยังไม่รองรับ: address, scaling และ checksum ยังไม่ได้ยืนยัน"
      on:click={() => run('limiter', { factor: 1 + limiterPct / 100 }, `เปิดรอบ +${limiterPct}%`)}>
      <span class="ticon">🔒</span><span>เปิดรอบ (ยังไม่รองรับ)</span>
    </button>
    <button class="tune-btn" disabled title="ยังไม่รองรับ: map definition และ checksum ยังไม่ยืนยัน" on:click={() => run('fuel', { factor: 1 + fuelPct / 100 }, `น้ำมัน +${fuelPct}%`)}>
      <span class="ticon">⛽</span><span>น้ำมัน +{fuelPct}%</span>
    </button>
    <button class="tune-btn" disabled title="ยังไม่รองรับ: map definition และ checksum ยังไม่ยืนยัน" on:click={() => run('ignition', { amount: ignDeg }, `ไฟแก่ +${ignDeg}°`)}>
      <span class="ticon">⚡</span><span>ไฟแก่ +{ignDeg}°</span>
    </button>
    <button class="tune-btn" disabled title="ยังไม่รองรับ: map definition และ checksum ยังไม่ยืนยัน" on:click={() => run('lope', { amount: 12 }, 'หอบเดินเบา')}>
      <span class="ticon">🥁</span><span>หอบเดินเบา</span>
    </button>
    <button class="tune-btn" disabled title="ยังไม่รองรับ: map definition และ checksum ยังไม่ยืนยัน" on:click={() => run('e85', {}, 'E85')}>
      <span class="ticon">🌽</span><span>E85 x1.35</span>
    </button>
    <button class="tune-btn" disabled title="ยังไม่รองรับ เพื่อป้องกันกล่องพัง">
      <span class="ticon">🤖</span><span>Auto Tune (ยังไม่รองรับ)</span>
    </button>
    <button class="tune-btn reset" disabled title="ยังไม่รองรับการแก้ไข BIN">
      <span class="ticon">↩️</span><span>รีเซ็ทค่าเดิม</span>
    </button>
  </div>
  <div class="tune-opts">
    <label>limiter <input type="range" min="10" max="50" step="10" bind:value={limiterPct} disabled><b>+{limiterPct}%</b></label>
    <label>น้ำมัน <input type="range" min="10" max="40" step="10" bind:value={fuelPct} disabled><b>+{fuelPct}%</b></label>
    <label>ไฟ <input type="range" min="2" max="6" step="1" bind:value={ignDeg} disabled><b>+{ignDeg}°</b></label>
  </div>
  <div class="tune-result">{lastResult}</div>

  <div class="flash-section">
    <button class="flash-btn" disabled title="ยังไม่รองรับ เพื่อป้องกันกล่องพัง">
      🔒 แฟลช (ยังไม่รองรับ เพื่อป้องกันกล่องพัง)
    </button>
  </div>
</div>

<style>
  .tune-safety-note { margin-bottom: 8px; padding: 8px; border: 1px solid #725b15; border-radius: 4px; background: rgba(250, 204, 21, 0.07); color: #facc15; font-size: 10px; line-height: 1.5; }
  .flash-section { display: flex; flex-direction: column; gap: 8px; margin-top: 10px; }
  .flash-btn{height:44px;background:linear-gradient(180deg,#0a3a6a 0%, #084080 20%, #052a55 50%, #031a33 100%);border:1px solid #00ccff;border-radius:6px;box-shadow:0 0 12px rgba(0,180,255,.6), inset 0 1px 0 rgba(255,255,255,.3);color:#fff;font-size:14px;font-weight:700;cursor:pointer;display:flex;align-items:center;justify-content:center;gap:8px;transition:.25s;position:relative;overflow:hidden}
  .flash-btn:hover:not(:disabled){transform:translateY(-2px);box-shadow:0 0 20px rgba(0,220,255,.9),0 0 40px rgba(0,120,255,.5)}
  .flash-btn:disabled{opacity:0.75;cursor:not-allowed}
  .tune-title {
    color: #7ad4ff;
    font-size: 11px;
    font-weight: 600;
    margin-bottom: 8px;
    padding-bottom: 4px;
    border-bottom: 1px solid #005a9a;
    display: flex;
    justify-content: space-between;
    align-items: center;
  }
  .preset {
    font-size: 9px;
    color: #00d4ff;
    font-weight: 600;
  }
  .model-row {
    display: flex;
    flex-direction: column;
    gap: 4px;
    margin-bottom: 8px;
  }
  .model-select {
    height: 26px;
    background: #0a3a6a;
    border: 1px solid #00aaff;
    border-radius: 4px;
    color: #a0d8ff;
    font-size: 11px;
    padding: 0 6px;
  }
  .model-info {
    font-size: 10px;
    color: #00ffaa;
  }
  .tune-grid {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 6px;
  }
  .tune-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 4px;
    padding: 7px 4px;
    background: #0a3a6a;
    border: 1px solid #00aaff;
    border-radius: 4px;
    color: #a0d8ff;
    font-size: 10px;
    cursor: pointer;
    transition: all 0.2s;
  }
  .tune-btn:hover:not(:disabled) {
    background: #005a9a;
    box-shadow: 0 0 8px rgba(0, 170, 255, 0.4);
  }
  .tune-btn:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
  .tune-btn.reset {
    background: #5a2a0a;
    border-color: #ffaa00;
    color: #ffcc7a;
  }
  .ticon { font-size: 12px; }
  .tune-opts {
    display: flex;
    gap: 12px;
    margin-top: 8px;
    font-size: 10px;
    color: #7a9ab8;
    flex-wrap: wrap;
  }
  .tune-opts label { display: flex; align-items: center; gap: 6px; }
  .tune-opts input[type="range"] { width: 90px; accent-color: #00aaff; }
  .tune-opts b { color: #00ffaa; min-width: 38px; }
  .tune-result {
    margin-top: 6px;
    font-size: 10px;
    color: #00ffaa;
    font-family: 'Courier New', monospace;
    word-break: break-all;
  }
</style>

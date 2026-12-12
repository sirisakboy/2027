<script lang="ts">
  import { isConnected } from '../lib/stores'
  import { readDtcFromEcu, type EcuDtcReport } from '../lib/ecu'
  import { describeDtc, searchDtc } from '../lib/dtc'

  let dtcQuery = ''
  let report: EcuDtcReport | null = null
  let reading = false
  let errorMessage = ''
  $: lookupResults = dtcQuery.trim() ? searchDtc(dtcQuery) : []
  $: if (!$isConnected && report) report = null

  async function readDtc() {
    if (!$isConnected || reading) return
    reading = true
    errorMessage = ''
    report = null
    try {
      report = await readDtcFromEcu()
    } catch (error) {
      errorMessage = error instanceof Error ? error.message : String(error)
    } finally {
      reading = false
    }
  }

  function description(code: string): string {
    return describeDtc(code).th
  }
</script>

<div class="dtc-panel">
  <div class="dtc-title">🔍 DTC READ · K-Line 10,400 bps</div>
  <div class="protocol-note">ใช้ sequence จาก eculib; ใน workspace นี้ยังไม่ได้ทดสอบกับ ECU จริง และไม่ได้ยืนยันว่าใช้ได้กับทุกรุ่น</div>
  <div class="dtc-actions">
    <button class="dtc-btn" disabled={!$isConnected || reading} on:click={readDtc}>
      {reading ? 'กำลังอ่าน…' : 'DTC READ'}
    </button>
    <button class="dtc-btn danger" disabled title="ปิดไว้: ยังไม่มีหลักฐานยืนยันการล้างและตรวจซ้ำบน ECU รุ่นที่รองรับ">
      DTC CLEAR · ปิดไว้
    </button>
  </div>
  {#if !$isConnected}
    <div class="dtc-empty">ต้องเชื่อมต่อ K-Line session ที่ response ผ่านการตรวจรูปแบบและ checksum ก่อน</div>
  {:else if errorMessage}
    <div class="dtc-empty error" role="alert">อ่าน DTC ไม่สำเร็จ: {errorMessage}</div>
  {:else if report}
    {#each [{ label: 'ข้อผิดพลาดปัจจุบัน', codes: report.current }, { label: 'ข้อผิดพลาดย้อนหลัง', codes: report.past }] as group}
      <section class="fault-group" aria-label={group.label}>
        <div class="group-title">{group.label} · {group.codes.length}</div>
        {#if group.codes.length === 0}
          <div class="no-faults">ไม่พบรหัสในข้อมูลที่ ECU ตอบกลับ</div>
        {:else}
          {#each group.codes as code}
            <div class="dtc-item live"><b>{code}</b><span>{description(code)}</span></div>
          {/each}
        {/if}
      </section>
    {/each}
  {/if}

  <div class="dtc-lookup">
    <div class="dtc-group">📚 ค้นหาความหมายรหัส (ฐานข้อมูลออฟไลน์ ไม่ใช่ผลจาก ECU)</div>
    <input
      type="text"
      class="dtc-search"
      bind:value={dtcQuery}
      placeholder="ค้นหาเช่น P0120, 07-01, MIL 8, MAP, หัวฉีด..."
      aria-label="ค้นหารหัส DTC"
    />
    {#if dtcQuery.trim()}
      {#if lookupResults.length === 0}
        <div class="dtc-empty">ไม่พบรหัสที่ตรงกับ “{dtcQuery}”</div>
      {:else}
        <div class="dtc-results">
          {#each lookupResults as item}
            <div class="dtc-item lookup">
              <div class="lookup-top"><b>{item.code}</b><span class="type-tag">{item.type}</span></div>
              <div>{item.th} <span>— {item.symptom}</span></div>
            </div>
          {/each}
        </div>
      {/if}
    {/if}
  </div>
</div>

<style>
  .dtc-panel{margin-top:8px;padding:10px;background:#001525;border:1px solid #005a9a;border-radius:6px;flex-shrink:0}
  .dtc-title{color:#7ad4ff;font-size:11px;font-weight:600;margin-bottom:6px;padding-bottom:4px;border-bottom:1px solid #005a9a}
  .protocol-note{font-size:9px;line-height:1.5;color:#d8ba7b;margin-bottom:9px}
  .dtc-actions{display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-bottom:8px}
  .dtc-btn{padding:8px 6px;background:#0a3a6a;border:1px solid #00aaff;border-radius:4px;color:#a0d8ff;font-size:10px;font-weight:700;cursor:pointer}
  .dtc-btn:disabled{opacity:.55;cursor:not-allowed}
  .dtc-btn.danger{background:#5a2a0a;border-color:#ffaa00;color:#ffcc7a}
  .dtc-empty{font-size:10px;color:#facc15;text-align:center;padding:8px}
  .dtc-empty.error{color:#ff8a80;border:1px solid #693333;border-radius:4px}
  .fault-group{margin-top:8px;padding:8px;border:1px solid #1a3a5a;border-radius:4px}
  .group-title,.dtc-group{font-size:10px;color:#7ad4ff;font-weight:600;margin:4px 0}
  .no-faults{padding:6px;color:#9fb3c8;font-size:10px}
  .dtc-item{font-size:10px;padding:6px;border-radius:3px;margin:4px 0;color:#d0f0ff;background:rgba(0,140,255,.08);border:1px solid rgba(0,170,255,.3)}
  .dtc-item.live{display:grid;grid-template-columns:64px 1fr;gap:8px}
  .dtc-item.live b{color:#00ffaa;font-family:monospace}
  .dtc-item span{color:#a9c2d5}
  .lookup-top{display:flex;justify-content:space-between}
  .type-tag{font-size:9px;color:#00ffaa}
  .dtc-lookup{margin-top:10px;padding-top:8px;border-top:1px dashed #1a3a5a}
  .dtc-search{width:100%;box-sizing:border-box;background:#051020;border:1px solid #005a9a;border-radius:4px;color:#fff;padding:6px 8px;font-size:11px;margin-bottom:6px}
  .dtc-results{max-height:220px;overflow-y:auto}
</style>

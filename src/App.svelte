<script lang="ts">
  import { onDestroy, onMount } from 'svelte'
  import DtcPanel from './components/DtcPanel.svelte'
  import XdfBinExplorer from './components/XdfBinExplorer.svelte'
  import { comPort, isConnected, isConnecting, ecuStatus, ecmId, fileSize, logMessage } from './lib/stores'
  import { browserSerialStatus, connectEcu, disconnectEcu, getConnectionStatus, isTauriRuntime, listPorts, type ComPort } from './lib/ecu'

  let activeDesk: 'xdf' | 'ecu' = 'xdf'
  let ports: ComPort[] = []
  let browserSupport = { supported: false, reason: 'กำลังตรวจสอบ Web Serial…' }
  let currentTime = ''
  let scanTimer: ReturnType<typeof setInterval> | null = null
  let statusTimer: ReturnType<typeof setInterval> | null = null
  let timeTimer: ReturnType<typeof setInterval> | null = null
  let scanning = false
  let statusCheck = false

  async function refreshPorts() {
    if (scanning || (!isTauriRuntime() && !browserSupport.supported)) return
    scanning = true
    try {
      ports = await listPorts()
      if (!$isConnected && $comPort && !ports.some((port) => port.name === $comPort)) {
        comPort.set('')
      }
    } catch (error) {
      ports = []
      logMessage.set(`สแกนพอร์ตไม่สำเร็จ: ${error instanceof Error ? error.message : String(error)}`)
    } finally {
      scanning = false
    }
  }

  async function refreshConnection() {
    if (!isTauriRuntime() || statusCheck) return
    statusCheck = true
    try {
      const activePort = await getConnectionStatus()
      if (!activePort && $isConnected) {
        isConnected.set(false)
        ecmId.set('ยังไม่อ่าน ECU ID')
        ecuStatus.set('หลุดการเชื่อมต่อ')
        logMessage.set('พอร์ต ECU หายไป จึงปิด session แล้ว')
      } else if (activePort && !$isConnected) {
        comPort.set(activePort)
        isConnected.set(true)
        ecmId.set('ยังไม่อ่าน ECU ID')
        ecuStatus.set('K-Line ตอบกลับผ่าน · ยังไม่ระบุ ECU ID')
      }
    } catch {
      // Do not promote a failed status query to a connected state.
    } finally {
      statusCheck = false
    }
  }

  async function toggleConnection() {
    if ($isConnecting) return
    isConnecting.set(true)
    try {
      if ($isConnected) {
        await disconnectEcu()
        isConnected.set(false)
        ecmId.set('ยังไม่อ่าน ECU ID')
        ecuStatus.set('ตัดการเชื่อมต่อแล้ว')
        logMessage.set('ตัดการเชื่อมต่อ ECU แล้ว')
        return
      }
      if (isTauriRuntime() && (!$comPort || !ports.some((port) => port.name === $comPort))) throw new Error('เลือกพอร์ตจริงก่อนเชื่อมต่อ')
      if (!isTauriRuntime() && !browserSupport.supported) throw new Error(browserSupport.reason)
      ecuStatus.set(isTauriRuntime() ? 'กำลังตรวจสอบ K-Line…' : 'กำลังเลือก USB Serial และตรวจสอบ K-Line…')
      const result = await connectEcu($comPort)
      isConnected.set(true)
      ecmId.set('ยังไม่อ่าน ECU ID')
      ecuStatus.set('K-Line ตอบกลับผ่าน · ยังไม่ระบุ ECU ID')
      logMessage.set(result)
    } catch (error) {
      isConnected.set(false)
      ecuStatus.set('ไม่เชื่อมต่อ')
      logMessage.set(error instanceof Error ? error.message : String(error))
    } finally {
      isConnecting.set(false)
    }
  }

  function updateTime() {
    currentTime = new Intl.DateTimeFormat('th-TH', { dateStyle: 'medium', timeStyle: 'medium' }).format(new Date())
  }

  onMount(async () => {
    browserSupport = browserSerialStatus()
    await refreshPorts()
    await refreshConnection()
    updateTime()
    scanTimer = setInterval(() => void refreshPorts(), 2500)
    statusTimer = setInterval(() => void refreshConnection(), 1000)
    timeTimer = setInterval(updateTime, 1000)
  })

  onDestroy(() => {
    if (scanTimer) clearInterval(scanTimer)
    if (statusTimer) clearInterval(statusTimer)
    if (timeTimer) clearInterval(timeTimer)
  })
</script>

<svelte:head>
  <title>REMAP V.5 · 2D Calibrations Table Editor & ECU Diagnostics</title>
  <meta name="description" content="แสดงผลและแก้ไขตารางค่าตัวเลข 2D ในไฟล์ BIN + XDF พร้อมเครื่องมือเชื่อมต่อ ECU และอ่าน DTC สำหรับร้านซ่อมมอเตอร์ไซค์" />
</svelte:head>

<div class="app-shell">
  <header class="topbar">
    <div>
      <div class="eyebrow">BROWSER-FIRST WORKSHOP ECU DESK · XDFKIT-TH CALIBRATIONS</div>
      <h1>REMAP <span>V.5</span></h1>
      <p>แสดงตาราง 2D และแก้ไขค่าจูนในไฟล์ .BIN + .XDF จริงในเครื่อง · บันทึกไฟล์ .BIN ที่แก้ไขลงเครื่อง · ไม่เขียนหรือแฟลชกล่อง</p>
    </div>
    <div class="clock">{currentTime || '—'}</div>
  </header>

  <main>
    <nav class="desk-tabs" aria-label="โหมดการทำงาน">
      <button
        type="button"
        class="desk-tab"
        class:active={activeDesk === 'xdf'}
        on:click={() => (activeDesk = 'xdf')}
      >
        ตารางจูน 2D · BIN + XDF (Calibrations Editor)
      </button>
      <button
        type="button"
        class="desk-tab"
        class:active={activeDesk === 'ecu'}
        on:click={() => (activeDesk = 'ecu')}
      >
        เชื่อมต่อ ECU & อ่าน DTC
      </button>
    </nav>

    {#if activeDesk === 'xdf'}
      <XdfBinExplorer />
    {:else}
      <section class="connection-card" aria-label="การเชื่อมต่อ ECU">
        <div class="card-heading">
          <div><span class="eyebrow">HARDWARE SESSION</span><h2>เชื่อมต่อกล่อง ECU</h2></div>
          <span class:online={$isConnected} class="connection-pill"><i></i>{$isConnected ? 'K-Line ตอบกลับผ่าน' : 'ยังไม่เชื่อมต่อ'}</span>
        </div>
        <div class="connect-controls">
          {#if isTauriRuntime()}
            <label for="port-select">พอร์ตอะแดปเตอร์</label>
            <div class="connect-row">
              <select id="port-select" bind:value={$comPort} disabled={$isConnected}>
                <option value="">เลือกพอร์ตจริง</option>
                {#each ports as port}
                  <option value={port.name}>{port.name} · {port.type}{#if port.product} · {port.product}{/if}</option>
                {/each}
              </select>
              <button class="secondary-btn" type="button" on:click={() => void refreshPorts()} disabled={scanning}>{scanning ? 'กำลังสแกน…' : 'สแกนพอร์ต'}</button>
              <button class="connect-btn" type="button" class:disconnect={$isConnected} on:click={toggleConnection} disabled={$isConnecting || (!$isConnected && !$comPort)}>
                {$isConnecting ? 'กำลังตรวจ…' : $isConnected ? 'ตัดการเชื่อมต่อ' : 'เชื่อมต่อ'}
              </button>
            </div>
          {:else}
            <div class="connect-label">USB Serial · Browser Web Serial</div>
            <div class="connect-row browser-row">
              <div class="browser-status" class:available={browserSupport.supported}>
                <b>{browserSupport.supported ? 'Chrome / Edge · Web Serial' : 'Web Serial ยังไม่พร้อม'}</b>
                <span>{browserSupport.reason}</span>
                {#if ports.length > 0}<span>อุปกรณ์ที่เคยอนุญาตไว้: {ports.map((p) => p.name).join(', ')}</span>{/if}
              </div>
              <button class="connect-btn" type="button" class:disconnect={$isConnected} on:click={toggleConnection} disabled={$isConnecting || (!$isConnected && !browserSupport.supported)}>
                {$isConnecting ? 'กำลังตรวจ…' : $isConnected ? 'ตัดการเชื่อมต่อ' : 'เลือก USB Serial'}
              </button>
            </div>
          {/if}
        </div>
        <div class="session-detail"><span>สถานะ</span><b>{$ecuStatus}</b><span class="session-log">{$logMessage}</span></div>
        {#if !isTauriRuntime()}
          <p class="notice">เว็บไซต์ใช้ Web Serial โดยตรง: ต้องเปิดผ่าน HTTPS/localhost บน Chrome หรือ Edge desktop และกด “เลือก USB Serial” เพื่ออนุญาตอุปกรณ์ทุกครั้งตาม browser prompt; ต้องใช้อะแดปเตอร์ K-Line ที่รองรับ 10,400 bps และ break signal. การเชื่อมต่อจริงยังไม่ผ่านการทดสอบกับ ECU ใน environment นี้</p>
        {/if}
      </section>

      <section class="workbench-grid" aria-label="เครื่องมือช่าง">
        <article class="profile-card">
          <div class="card-heading">
            <div><span class="eyebrow">READ IMAGE</span><h2>อ่านข้อมูลและบันทึกโปรไฟล์</h2></div>
            <span class="lock-tag">READ ONLY</span>
          </div>
          <div class="action-pair">
            <button class="primary-action" type="button" disabled title="ปิดไว้จนกว่าจะมี ROM-read protocol และ ECU ID ที่ยืนยันด้วยข้อมูลจาก ECU จริง">READ · อ่านจาก ECU</button>
            <button class="secondary-action" type="button" disabled title="จะเปิดเมื่อมีผลอ่าน ROM จริงจาก backend เท่านั้น">SAVE · บันทึก .bin + .json</button>
          </div>
          <div class="profile-table">
            <div><span>ECU ID จากกล่อง</span><b>{$isConnected ? $ecmId : 'ยังไม่อ่าน ECU ID'}</b></div>
            <div><span>ชื่อไฟล์</span><b>{$isConnected && $ecmId !== 'ยังไม่อ่าน ECU ID' ? `ECU-ID_${$ecmId}.bin` : 'สร้างหลัง READ สำเร็จ'}</b></div>
            <div><span>ขนาดข้อมูล</span><b>{$fileSize}</b></div>
            <div><span>Checksum / offset map</span><b>ยังไม่คำนวณ · ยังไม่ยืนยัน</b></div>
            <div><span>ที่จัดเก็บ</span><b>ในเครื่องเท่านั้น · ไม่มีอัปโหลดขึ้น server</b></div>
          </div>
          <p class="notice">แหล่งโปรโตคอลที่ตรวจได้ยังไม่มีขั้นตอน ROM read และการระบุ ECU ID ที่ใช้ยืนยันกับรุ่นนี้ จึงปิด READ/SAVE ไว้ ไม่สร้าง BIN/JSON ปลอม และไม่เดา offset หรือ checksum</p>
        </article>

        <DtcPanel />
      </section>
    {/if}

    <section class="safety-strip" aria-label="ข้อจำกัดความปลอดภัย">
      <span class="safe-icon">✓</span>
      <div><b>ไม่มีคำสั่ง WRITE / FLASH / ROM WRITE / DTC CLEAR ใน backend ที่เปิดใช้งาน</b><p>การแก้ไขตารางค่าตัวเลข 2D ในไฟล์ .BIN ทำงานในหน่วยความจำเครื่องและบันทึกเป็นไฟล์ใหม่ลงเครื่องเท่านั้น ไม่ส่งคำสั่งเขียนหรือแฟลชไปยังกล่อง ECU</p></div>
    </section>
  </main>

  <footer><span>Honda Keihin K-Line · 10,400 bps · XDFKIT-TH 2D Calibrations Editor</span><span>แก้ไขและบันทึก .BIN ในเครื่องเท่านั้น · ไม่เขียนหรือแฟลช ECU</span></footer>
</div>

<style>
  :global(*){box-sizing:border-box}
  :global(body){margin:0;background:#060b12;color:#e6edf3;font-family:Inter,ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
  .app-shell{min-height:100vh;background:radial-gradient(ellipse at 20% -10%,rgba(0,130,180,.16),transparent 42%),#060b12}
  .topbar{min-height:96px;padding:18px clamp(18px,4vw,56px);display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid #1b2d3d;background:rgba(7,15,25,.9)}
  .eyebrow{font:700 10px/1.2 ui-monospace,SFMono-Regular,monospace;letter-spacing:.16em;color:#49c8e8}
  h1{margin:5px 0 1px;font-size:25px;letter-spacing:.06em}h1 span{color:#48c5e3}
  .topbar p{margin:3px 0 0;color:#91a4b5;font-size:12px}.clock{color:#8ba1b4;font:12px ui-monospace,monospace}
  main{width:min(1260px,100%);padding:22px clamp(16px,4vw,44px) 34px;margin:auto}
  .desk-tabs{display:flex;gap:8px;margin-bottom:16px;flex-wrap:wrap}
  .desk-tab{background:#0b1723;border:1px solid #1e3547;color:#93adc2;border-radius:8px;padding:10px 16px;font-size:12px;font-weight:700;cursor:pointer;transition:border-color .15s,background .15s,color .15s}
  .desk-tab:hover{border-color:#3a7796;color:#e2f2fa}
  .desk-tab.active{background:linear-gradient(180deg,#0f485e,#0a2f40);border-color:#49c8e8;color:#fff;box-shadow:0 6px 20px rgba(11,121,145,.25)}
  .connection-card,.profile-card,.safety-strip{border:1px solid #1c3344;background:linear-gradient(145deg,rgba(14,28,41,.96),rgba(8,16,25,.98));border-radius:12px;box-shadow:0 14px 40px rgba(0,0,0,.18)}
  .connection-card{padding:20px 22px;margin-bottom:18px}.card-heading{display:flex;justify-content:space-between;align-items:flex-start;gap:16px}
  h2{font-size:16px;margin:5px 0 0;letter-spacing:.01em}.connection-pill,.lock-tag{display:inline-flex;align-items:center;gap:7px;border-radius:999px;padding:7px 11px;background:#291c13;color:#f0b76c;border:1px solid #72512c;font-size:10px;font-weight:700;white-space:nowrap}
  .connection-pill i{width:7px;height:7px;background:#f0a246;border-radius:50%}.connection-pill.online{background:#10281f;color:#77e1aa;border-color:#246c4a}.connection-pill.online i{background:#52d18d;box-shadow:0 0 9px #52d18d}
  .connect-controls{margin-top:18px}.connect-controls label,.connect-label{display:block;font-size:10px;color:#90a6b8;margin-bottom:6px}.connect-row{display:flex;gap:8px}
  .browser-status{flex:1;display:flex;flex-direction:column;justify-content:center;gap:4px;min-width:0;padding:9px 12px;background:#151c23;border:1px solid #3a4147;border-radius:7px;color:#e7bf74;font-size:10px;line-height:1.5}.browser-status.available{background:#0d1d25;border-color:#285568;color:#a8c8d4}.browser-status b{font-size:11px;color:#dce8ed}.browser-status span{overflow-wrap:anywhere}
  select{min-width:180px;flex:1;background:#08131e;color:#e5edf3;border:1px solid #2a4356;border-radius:7px;padding:10px 12px;font-size:12px}button{font:inherit}
  button:disabled{cursor:not-allowed;opacity:.5}.secondary-btn,.connect-btn{border-radius:7px;padding:9px 13px;font-size:11px;font-weight:700;white-space:nowrap}
  .secondary-btn{background:#122536;border:1px solid #31536a;color:#b6d6e4}.connect-btn{background:#0b7991;border:1px solid #1eb0c7;color:white}.connect-btn.disconnect{background:#412326;border-color:#954449;color:#ffd3d3}
  .session-detail{margin-top:12px;display:flex;gap:10px;align-items:baseline;flex-wrap:wrap;font-size:11px;color:#8ba2b5}.session-detail b{color:#cfe4ee}.session-log{flex-basis:100%;color:#8aa0b2;white-space:normal;overflow-wrap:anywhere}
  .notice{font-size:10px;line-height:1.6;color:#eac572;background:rgba(106,77,20,.15);border:1px solid rgba(143,111,42,.4);border-radius:7px;padding:9px 11px;margin:12px 0 0}
  .workbench-grid{display:grid;grid-template-columns:minmax(0,1.1fr) minmax(340px,.9fr);gap:18px;align-items:start}
  .profile-card{padding:20px}.lock-tag{font:700 9px ui-monospace,monospace;letter-spacing:.1em;background:#142b31;border-color:#28616a;color:#83d9dc}
  .action-pair{display:grid;grid-template-columns:1fr 1fr;gap:9px;margin:18px 0 14px}.primary-action,.secondary-action{border-radius:8px;padding:13px 10px;font-size:11px;font-weight:800;letter-spacing:.02em}
  .primary-action{background:#12566b;border:1px solid #30849a;color:#c6e8ee}.secondary-action{background:#18232b;border:1px solid #44515a;color:#bdc8ce}
  .profile-table{border:1px solid #203747;border-radius:8px;overflow:hidden}.profile-table>div{display:grid;grid-template-columns:minmax(135px,.8fr) 1.2fr;gap:10px;padding:9px 11px;border-bottom:1px solid #1b2c38;font-size:10px}.profile-table>div:last-child{border-bottom:0}.profile-table span{color:#8da2b3}.profile-table b{color:#d1e2e9;font-weight:600;text-align:right;overflow-wrap:anywhere}
  .safety-strip{display:flex;gap:12px;align-items:flex-start;margin-top:18px;padding:14px 17px;border-color:#1e553d;background:linear-gradient(110deg,rgba(14,47,35,.7),rgba(8,19,20,.98))}.safe-icon{display:grid;place-items:center;flex:0 0 22px;height:22px;border-radius:50%;background:#174d36;color:#70e5a9;font-weight:900}.safety-strip b{font-size:11px;color:#a1e6bf}.safety-strip p{font-size:10px;color:#90ac9d;margin:4px 0 0}
  footer{width:min(1260px,100%);padding:14px clamp(16px,4vw,44px);margin:auto;border-top:1px solid #1b2d3d;display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;color:#708497;font:10px ui-monospace,monospace}
  @media(max-width:850px){.workbench-grid{grid-template-columns:1fr}.topbar{padding-top:16px;padding-bottom:16px}.connection-card,.profile-card{padding:16px}}
  @media(max-width:520px){.clock{display:none}.connect-row{flex-wrap:wrap}.connect-row select{flex-basis:100%}.secondary-btn,.connect-btn{flex:1}.action-pair{grid-template-columns:1fr}.profile-table>div{grid-template-columns:1fr}.profile-table b{text-align:left}}
</style>

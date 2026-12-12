// Browser Web Serial transport. The browser's chooser is called only from a
// user click. This implements the existing read-only K-Line probe and DTC
// request frames; it does not provide ROM read/write, erase, reset, or DTC clear.

type SerialPortLike = {
  readable: ReadableStream<Uint8Array> | null
  writable: WritableStream<Uint8Array> | null
  open(options: { baudRate: number; dataBits: number; stopBits: number; parity: 'none'; bufferSize: number }): Promise<void>
  close(): Promise<void>
  setSignals(signals: { break?: boolean }): Promise<void>
  getInfo(): { usbVendorId?: number; usbProductId?: number }
}

type SerialApi = {
  requestPort(): Promise<SerialPortLike>
  getPorts(): Promise<SerialPortLike[]>
  addEventListener(type: 'disconnect', listener: (event: { port: SerialPortLike }) => void): void
  removeEventListener(type: 'disconnect', listener: (event: { port: SerialPortLike }) => void): void
}

type PendingReader = {
  resolve: () => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout>
}

function serialApi(): SerialApi | null {
  if (typeof window === 'undefined' || !window.isSecureContext) return null
  return (navigator as Navigator & { serial?: SerialApi }).serial ?? null
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function checksum8(bytes: number[]): number {
  return (0x100 - (bytes.reduce((sum, byte) => sum + byte, 0) % 256)) % 256
}

function frame(messageType: number[], payload: number[]): number[] {
  const body = [...messageType, 2 + messageType.length + payload.length, ...payload]
  return [...body, checksum8(body)]
}

function validateFrame(messageType: number[], response: number[]): number[] {
  const typeLength = messageType.length
  if (response.length < typeLength + 2 || response[typeLength] !== response.length) {
    throw new Error('ความยาว response จาก ECU ไม่ถูกต้อง')
  }
  if (checksum8(response.slice(0, -1)) !== response[response.length - 1]) {
    throw new Error('response จาก ECU ไม่ผ่าน checksum')
  }
  const responseType = response.slice(0, typeLength)
  const matches = typeLength === 1
    ? responseType[0] === (messageType[0] & 0x0f)
    : typeLength === 2
      ? responseType.every((byte, index) => byte === messageType[index])
      : typeLength === 3
        ? responseType[0] === (messageType[0] | 0x10) && responseType[1] === (messageType[1] | 0x10)
        : false
  if (!matches) throw new Error('response type ไม่ตรงกับคำสั่งที่ส่ง')
  return response.slice(typeLength + 1, -1)
}

class BrowserEcuSession {
  private reader: ReadableStreamDefaultReader<Uint8Array> | null = null
  private writer: WritableStreamDefaultWriter<Uint8Array> | null = null
  private receiveBuffer: number[] = []
  private pending: PendingReader[] = []
  private closed = false
  private stopStarted = false

  constructor(private readonly port: SerialPortLike, readonly label: string) {}

  async start(): Promise<void> {
    if (!this.port.readable || !this.port.writable) throw new Error('USB Serial ไม่มี stream สำหรับอ่าน/ส่งข้อมูล')
    this.reader = this.port.readable.getReader()
    this.writer = this.port.writable.getWriter()
    void this.pump()
  }

  get isOpen(): boolean {
    return !this.closed
  }

  private async pump(): Promise<void> {
    try {
      while (!this.closed && this.reader) {
        const { value, done } = await this.reader.read()
        if (done) break
        if (value) {
          this.receiveBuffer.push(...value)
          const waiters = this.pending.splice(0)
          for (const waiter of waiters) {
            clearTimeout(waiter.timer)
            waiter.resolve()
          }
        }
      }
    } catch (error) {
      if (!this.closed) this.failPending(error instanceof Error ? error : new Error(String(error)))
    } finally {
      if (!this.closed) this.failPending(new Error('USB Serial stream ถูกปิดหรือหลุดการเชื่อมต่อ'))
    }
  }

  private failPending(error: Error): void {
    this.closed = true
    for (const waiter of this.pending.splice(0)) {
      clearTimeout(waiter.timer)
      waiter.reject(error)
    }
  }

  private async readExact(count: number, timeoutMs = 1500): Promise<number[]> {
    const deadline = Date.now() + timeoutMs
    while (this.receiveBuffer.length < count) {
      const remaining = deadline - Date.now()
      if (remaining <= 0) throw new Error('หมดเวลารอข้อมูลจาก ECU')
      await new Promise<void>((resolve, reject) => {
        const waiter: PendingReader = {
          resolve,
          reject,
          timer: setTimeout(() => {
            this.pending = this.pending.filter((candidate) => candidate !== waiter)
            reject(new Error('หมดเวลารอข้อมูลจาก ECU'))
          }, remaining)
        }
        this.pending.push(waiter)
        // Close the race where bytes arrived just before this waiter was added.
        if (this.receiveBuffer.length >= count) {
          this.pending = this.pending.filter((candidate) => candidate !== waiter)
          clearTimeout(waiter.timer)
          resolve()
        }
      })
    }
    return this.receiveBuffer.splice(0, count)
  }

  async command(messageType: number[], payload: number[]): Promise<number[]> {
    if (this.closed || !this.writer) throw new Error('ไม่มี Web Serial session ที่เปิดอยู่')
    this.receiveBuffer = []
    const request = frame(messageType, payload)
    await this.writer.write(Uint8Array.from(request))

    let first = await this.readExact(1)
    const expectedType = messageType[0] & 0x0f
    if (messageType.length === 1 && first[0] === messageType[0] && first[0] !== expectedType) {
      const echoedTail = await this.readExact(request.length - 1)
      if (first[0] !== request[0] || echoedTail.some((byte, index) => byte !== request[index + 1])) {
        throw new Error('พบ echo ที่ไม่ตรงกับคำสั่งที่ส่ง')
      }
      first = await this.readExact(messageType.length + 1)
    } else {
      first = [...first, ...await this.readExact(messageType.length)]
    }

    const declaredLength = first[first.length - 1]
    if (declaredLength < first.length + 1 || declaredLength > 128) {
      throw new Error(`ขนาด response ไม่ถูกต้อง: ${declaredLength} bytes`)
    }
    const response = [...first, ...await this.readExact(declaredLength - first.length)]
    return validateFrame(messageType, response)
  }

  async readDtc(): Promise<{ current: string[]; past: string[] }> {
    return {
      current: await this.readFaultGroup(0x74),
      past: await this.readFaultGroup(0x73)
    }
  }

  private async readFaultGroup(service: 0x73 | 0x74): Promise<string[]> {
    const codes: string[] = []
    for (let page = 1; page <= 11; page += 1) {
      const data = await this.command([0x72], [service, page])
      if (data.length < 9) throw new Error(`ข้อมูล DTC หน้า ${page} สั้นกว่ารูปแบบที่รองรับ`)
      for (const position of [3, 5, 7]) {
        if (data.length > position + 1 && data[position] !== 0) {
          const code = `${String(data[position]).padStart(2, '0')}-${String(data[position + 1]).padStart(2, '0')}`
          if (!codes.includes(code)) codes.push(code)
        }
      }
      if (data[2] === 0) return codes
    }
    throw new Error('อ่าน DTC ไม่ครบ: ไม่พบสัญญาณจบหน้าภายในขีดจำกัด')
  }

  async stop(): Promise<void> {
    if (this.stopStarted) return
    this.stopStarted = true
    this.closed = true
    for (const waiter of this.pending.splice(0)) {
      clearTimeout(waiter.timer)
      waiter.reject(new Error('ตัดการเชื่อมต่อแล้ว'))
    }
    try { await this.reader?.cancel() } catch { /* already disconnected */ }
    try { this.reader?.releaseLock() } catch { /* stream already released */ }
    try { this.writer?.releaseLock() } catch { /* stream already released */ }
    this.reader = null
    this.writer = null
    try { await this.port.close() } catch { /* unplugged */ }
  }
}

let activeSession: BrowserEcuSession | null = null
let activeApi: SerialApi | null = null
let disconnectHandler: ((event: { port: SerialPortLike }) => void) | null = null

function portLabel(port: SerialPortLike): string {
  const info = port.getInfo()
  if (info.usbVendorId !== undefined && info.usbProductId !== undefined) {
    return `USB Serial · ${info.usbVendorId.toString(16).padStart(4, '0').toUpperCase()}:${info.usbProductId.toString(16).padStart(4, '0').toUpperCase()}`
  }
  return 'Serial adapter'
}

export function webSerialAvailability(): { supported: boolean; reason: string } {
  if (typeof window === 'undefined' || !window.isSecureContext) {
    return { supported: false, reason: 'Web Serial ต้องเปิดผ่าน HTTPS หรือ localhost (secure context)' }
  }
  if (!serialApi()) return { supported: false, reason: 'เบราว์เซอร์นี้ไม่มี Web Serial; ใช้ Chrome หรือ Edge รุ่นที่รองรับบน desktop' }
  return { supported: true, reason: 'พร้อมเลือก USB Serial ผ่านหน้าต่างอนุญาตของเบราว์เซอร์' }
}

export async function listAuthorizedBrowserPorts(): Promise<string[]> {
  const api = serialApi()
  if (!api) return []
  const ports = await api.getPorts()
  return ports.map(portLabel)
}

export function browserConnectionName(): string | null {
  if (activeSession && !activeSession.isOpen) activeSession = null
  return activeSession?.label ?? null
}

export async function connectBrowserEcu(): Promise<string> {
  const api = serialApi()
  if (!api) throw new Error(webSerialAvailability().reason)
  if (activeSession?.isOpen) throw new Error('มี Web Serial session เปิดอยู่แล้ว')
  if (activeSession) activeSession = null

  // requestPort must be called directly from a user gesture.
  const port = await api.requestPort()
  await port.open({ baudRate: 10400, dataBits: 8, stopBits: 1, parity: 'none', bufferSize: 256 })
  const label = portLabel(port)
  const session = new BrowserEcuSession(port, label)
  try {
    await port.setSignals({ break: true })
    await delay(70)
    await port.setSignals({ break: false })
    await delay(130)
    await session.start()
    await session.command([0x72], [0x71, 0x00])
  } catch (error) {
    await session.stop()
    throw error
  }

  activeSession = session
  activeApi = api
  disconnectHandler = (event) => {
    if (event.port === port) {
      void session.stop()
      activeSession = null
    }
  }
  api.addEventListener('disconnect', disconnectHandler)
  return `K-Line ตอบกลับผ่าน · ${label} · ECU ID ยังไม่อ่าน`
}

export async function disconnectBrowserEcu(): Promise<void> {
  if (activeApi && disconnectHandler) activeApi.removeEventListener('disconnect', disconnectHandler)
  disconnectHandler = null
  activeApi = null
  const session = activeSession
  activeSession = null
  await session?.stop()
}

export async function readBrowserDtc(): Promise<{ current: string[]; past: string[] }> {
  if (!activeSession?.isOpen) {
    activeSession = null
    throw new Error('ไม่มี Web Serial session ที่ตรวจสอบแล้ว')
  }
  return activeSession.readDtc()
}

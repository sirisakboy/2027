// Native ECU transport bridge. Browser preview intentionally does not pretend
// to connect or read/write hardware when Tauri is unavailable.
export type ComPort = {
  name: string
  type: string
  isUsb?: boolean
  usbVendorId?: number
  usbProductId?: number
  manufacturer?: string | null
  product?: string | null
}

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && Boolean((window as any).__TAURI_INTERNALS__ || (window as any).__TAURI__)
}

async function tauriInvoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  if (!isTauriRuntime()) {
    throw new Error('การเชื่อมต่อ ECU ต้องใช้แอป Desktop (Tauri) ที่รองรับ K-Line Fast Init; Browser Preview เป็นโหมดดูหน้าจอเท่านั้น')
  }
  const { invoke } = await import('@tauri-apps/api/core')
  return invoke<T>(command, args)
}

export async function listPorts(): Promise<ComPort[]> {
  if (!isTauriRuntime()) return []
  const raw = await tauriInvoke<Array<{
    name: string
    portType?: string
    port_type?: string
    isUsb?: boolean
    usbVendorId?: number
    usbProductId?: number
    manufacturer?: string | null
    product?: string | null
  }>>('list_ports')
  return raw.map((port) => ({
    name: port.name,
    type: port.portType ?? port.port_type ?? 'Serial Port',
    isUsb: port.isUsb ?? false,
    usbVendorId: port.usbVendorId,
    usbProductId: port.usbProductId,
    manufacturer: port.manufacturer,
    product: port.product
  }))
}

export async function connectEcu(port: string): Promise<string> {
  return tauriInvoke<string>('connect_ecu', { port })
}

export async function disconnectEcu(): Promise<string> {
  return tauriInvoke<string>('disconnect_ecu')
}

export async function getConnectionStatus(): Promise<string | null> {
  return tauriInvoke<string | null>('get_connection_status')
}

export interface EcuInfoResponse {
  port: string
  status: string
  id: string
  size: string
  checksum: string
}

export async function getEcuInfo(port: string): Promise<EcuInfoResponse> {
  return tauriInvoke<EcuInfoResponse>('get_ecu_info', { port })
}

export function calculateCC(bore: number, stroke: number): number {
  if (bore <= 0 || stroke <= 0) return 0
  const radius = bore / 2
  return Math.PI * radius * radius * stroke / 1000
}

export async function readRom(port: string, offset = 0, size = 65536): Promise<Uint8Array> {
  const bytes = await tauriInvoke<number[]>('read_rom', { port, offset, size })
  return new Uint8Array(bytes)
}

export async function writeRom(port: string, data: Uint8Array): Promise<string> {
  return tauriInvoke<string>('write_rom', { port, data: Array.from(data) })
}

export async function resetFlashCount(port: string): Promise<string> {
  return tauriInvoke<string>('reset_flash_count', { port })
}

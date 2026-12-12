// ECU transport bridge. Desktop uses Tauri; secure browser sessions use Web Serial.
import {
  browserConnectionName,
  connectBrowserEcu,
  disconnectBrowserEcu,
  listAuthorizedBrowserPorts,
  readBrowserDtc,
  webSerialAvailability
} from './web-serial'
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

export function browserSerialStatus(): { supported: boolean; reason: string } {
  return webSerialAvailability()
}

async function tauriInvoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  if (!isTauriRuntime()) {
    throw new Error('การเชื่อมต่อ ECU ต้องใช้แอป Desktop (Tauri) ที่รองรับ K-Line Fast Init; Browser Preview เป็นโหมดดูหน้าจอเท่านั้น')
  }
  const { invoke } = await import('@tauri-apps/api/core')
  return invoke<T>(command, args)
}

export async function listPorts(): Promise<ComPort[]> {
  if (!isTauriRuntime()) {
    return (await listAuthorizedBrowserPorts()).map((name) => ({ name, type: 'Browser Web Serial', isUsb: true }))
  }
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
  if (!isTauriRuntime()) return connectBrowserEcu()
  return tauriInvoke<string>('connect_ecu', { port })
}

export async function disconnectEcu(): Promise<string> {
  if (!isTauriRuntime()) {
    await disconnectBrowserEcu()
    return 'ตัดการเชื่อมต่อ Web Serial แล้ว'
  }
  return tauriInvoke<string>('disconnect_ecu')
}

export async function getConnectionStatus(): Promise<string | null> {
  if (!isTauriRuntime()) return browserConnectionName()
  return tauriInvoke<string | null>('get_connection_status')
}

export interface EcuDtcReport {
  current: string[]
  past: string[]
}

export async function readDtcFromEcu(): Promise<EcuDtcReport> {
  if (!isTauriRuntime()) return readBrowserDtc()
  return tauriInvoke<EcuDtcReport>('read_dtc')
}

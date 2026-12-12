import { writable } from 'svelte/store'
import type { EcuModel } from './ecu-models'

export const comPort = writable<string>('')

// Connection state
export const isConnected = writable<boolean>(false)
export const isConnecting = writable<boolean>(false)
export const ecuStatus = writable<string>('รอการเชื่อมต่อ')

// File state
export const fileSize = writable<string>('ไม่มีไฟล์')
export const ecmId = writable<string>('--')
export const selectedBin = writable<Uint8Array | null>(null)
export const selectedFileName = writable<string>('ยังไม่มีไฟล์')
export const currentView = writable<'dashboard' | 'tune' | 'dtc'>('dashboard')

// Validation / lookup metadata (kept separate so validating an ID doesn't fake a loaded BIN)
export const recommendedBinName = writable<string>('')
export const checksumOffset = writable<string>('--')
export const binChecksum = writable<string>('--')
export const binChecksumValid = writable<boolean | null>(null)

// Offset state
export const startOffset = writable<string>('unknown')
export const accessOffset = writable<string>('unknown')

// Logging
export const logMessage = writable<string>('เตรียมใช้งาน...')

// User-selected reference model part number; not an ECU identification result.
export const selectedModel = writable<string>('')

// Central DB & UI settings stores
export const customEcuModels = writable<EcuModel[]>([])

export interface TuningLogEntry {
  id: string
  creator: string
  fileName: string
  modelPn: string
  details: string
  createdAt: string
}

export const recentTuningLogs = writable<TuningLogEntry[]>([])

export interface EcuSettings {
  baudRate: string
  autoBackup: boolean
}

export const ecuSettings = writable<EcuSettings>({
  baudRate: '10400',
  autoBackup: true
})

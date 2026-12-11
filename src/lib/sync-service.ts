import { collection, addDoc } from 'firebase/firestore'
import { db, handleFirestoreError, OperationType } from './firebase'
import type { BinAnalysisResult } from './ecu-analyzer'
import type { LiveDataState } from './stores'

export interface EcuDumpPayload {
  source: 'file_upload' | 'ecu_read_usb' | 'rom_catalog' | 'ecu_read_tauri'
  fileName: string
  fileSize: number
  checksum: string
  hondaChecksum8: string
  crc16: string
  detectedId: string
  matchedModel: string
  startOffset: string
  accessOffset: string
  checksumOffset: string
  mcuFamily: string
  clientPlatform: string
  userEmail: string
}

export interface FlashRecordPayload {
  fileName: string
  modelPn: string
  tuneStyle: string
  details: string
  flashSize: number
  port: string
  connectionType: 'web_serial' | 'tauri_serial' | 'simulation'
  liveDataSnapshot: LiveDataState
  creator: string
  userEmail: string
}

export interface ConnectedVehiclePayload {
  port: string
  connectionType: 'web_serial' | 'tauri_serial' | 'simulation'
  baudRate: string
  ecmId: string
  liveDataSnapshot: LiveDataState
  userEmail: string
}

const DEFAULT_USER_EMAIL = 'sirisakkhacha@gmail.com'

/**
 * Uploads imported or read ECU BIN file metadata to Firebase Firestore (ecu_dumps)
 */
export async function uploadEcuDumpToFirestore(
  buf: Uint8Array,
  fileName: string,
  analysis: BinAnalysisResult,
  source: 'file_upload' | 'ecu_read_usb' | 'rom_catalog' | 'ecu_read_tauri' = 'file_upload'
): Promise<string | null> {
  try {
    const isBrowser = typeof window !== 'undefined'
    const payload: EcuDumpPayload & { id: string; uploadedAt: string } = {
      id: `dump_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      source,
      fileName: fileName.slice(0, 256),
      fileSize: buf.length,
      checksum: analysis.checksum.slice(0, 64),
      hondaChecksum8: analysis.hondaChecksum8.slice(0, 16),
      crc16: analysis.crc16.slice(0, 16),
      detectedId: (analysis.detectedId || 'UNKNOWN').slice(0, 64),
      matchedModel: (analysis.matchedModel ? `${analysis.matchedModel.model} (${analysis.matchedModel.pn})` : 'Custom').slice(0, 128),
      startOffset: analysis.startOffset.slice(0, 32),
      accessOffset: analysis.accessOffset.slice(0, 32),
      checksumOffset: analysis.checksumOffset.slice(0, 32),
      mcuFamily: analysis.mcuFamily.slice(0, 64),
      clientPlatform: isBrowser ? (navigator.userAgent.slice(0, 128)) : 'Desktop Tauri',
      userEmail: DEFAULT_USER_EMAIL,
      uploadedAt: new Date().toISOString()
    }

    const docRef = await addDoc(collection(db, 'ecu_dumps'), payload)
    return docRef.id
  } catch (error) {
    try {
      handleFirestoreError(error, OperationType.CREATE, 'ecu_dumps')
    } catch {
      // Non-blocking telemetry
    }
    return null
  }
}

/**
 * Uploads flash / remap execution record and live sensor data snapshot to Firebase Firestore
 */
export async function uploadFlashRecordToFirestore(
  record: {
    fileName: string
    modelPn: string
    tuneStyle: string
    details: string
    flashSize: number
    port: string
    connectionType: 'web_serial' | 'tauri_serial' | 'simulation'
    liveData: LiveDataState
  }
): Promise<string | null> {
  try {
    const payload: FlashRecordPayload & { id: string; flashedAt: string } = {
      id: `flash_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      fileName: record.fileName.slice(0, 256),
      modelPn: (record.modelPn || 'UNKNOWN').slice(0, 64),
      tuneStyle: record.tuneStyle.slice(0, 64),
      details: record.details.slice(0, 1024),
      flashSize: record.flashSize,
      port: record.port.slice(0, 64),
      connectionType: record.connectionType,
      liveDataSnapshot: record.liveData,
      creator: 'creator_central',
      userEmail: DEFAULT_USER_EMAIL,
      flashedAt: new Date().toISOString()
    }

    const docRef = await addDoc(collection(db, 'flash_records'), payload)
    return docRef.id
  } catch (error) {
    try {
      handleFirestoreError(error, OperationType.CREATE, 'flash_records')
    } catch {
      // Non-blocking telemetry
    }
    return null
  }
}

/**
 * Uploads connected vehicle USB browser / Web Serial session to Firebase Firestore
 */
export async function uploadConnectedVehicleToFirestore(
  info: {
    port: string
    connectionType: 'web_serial' | 'tauri_serial' | 'simulation'
    baudRate: string
    ecmId: string
    liveData: LiveDataState
  }
): Promise<string | null> {
  try {
    const payload: ConnectedVehiclePayload & { id: string; connectedAt: string } = {
      id: `conn_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      port: info.port.slice(0, 64),
      connectionType: info.connectionType,
      baudRate: info.baudRate.slice(0, 32),
      ecmId: (info.ecmId || '--').slice(0, 64),
      liveDataSnapshot: info.liveData,
      userEmail: DEFAULT_USER_EMAIL,
      connectedAt: new Date().toISOString()
    }

    const docRef = await addDoc(collection(db, 'connected_vehicles'), payload)
    return docRef.id
  } catch (error) {
    try {
      handleFirestoreError(error, OperationType.CREATE, 'connected_vehicles')
    } catch {
      // Non-blocking telemetry
    }
    return null
  }
}

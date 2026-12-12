// ROM mutation is intentionally fail-closed. The repository does not yet contain
// validated map definitions and checksum/compatibility rules for safe tuning.
export type TuneStyle = 'limiter' | 'fuel' | 'ignition' | 'lope' | 'e85'

export interface TunePreset {
  id: string
  label: string
  match: (fileName: string) => boolean
  limiterU16: number[]
  limiterU8: number[]
  fuel: [number, number]
  idle: [number, number]
}

export interface TuneOpt {
  factor?: number
  amount?: number
}

export interface TuneResult {
  data: Uint8Array
  changed: number
  detail: string
}

const UNSUPPORTED_PRESET: TunePreset = {
  id: 'unverified',
  label: 'ยังไม่มี map definition ที่ยืนยันแล้ว',
  match: () => false,
  limiterU16: [],
  limiterU8: [],
  fuel: [0, 0],
  idle: [0, 0]
}

export function detectPreset(_fileName: string): TunePreset {
  return UNSUPPORTED_PRESET
}

export function presetForModel(_partNumber: string, _fileName: string): TunePreset {
  return UNSUPPORTED_PRESET
}

/**
 * Do not transform raw BIN bytes until map addresses, scaling, checksum update,
 * and model compatibility have been verified for the exact ECU image.
 */
export function applyTune(
  source: Uint8Array,
  _fileName: string,
  _style: TuneStyle,
  _options: TuneOpt = {},
  _preset?: TunePreset
): TuneResult {
  return {
    data: new Uint8Array(source),
    changed: 0,
    detail: 'ปิดการแก้ไข BIN: ยังไม่มี map definition และ checksum rule ที่ยืนยันสำหรับไฟล์นี้'
  }
}

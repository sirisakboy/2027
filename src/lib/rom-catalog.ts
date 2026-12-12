export interface RomCatalogItem {
  id: string
  name: string
  model: string
  years: string
  partNumber: string
  type: 'stock' | 'modified'
  flashSizeKB?: number
  description: string
  rpmLimit?: number
  filePath: string
  availability?: 'available' | 'blocked'
  availabilityReason?: string
  vendor: 'Keihin' | 'Shindengen'
  gearbox: 'geared' | 'auto'
  tags: string[]
}

export const ROM_CATALOG: RomCatalogItem[] = [
  // --- Wave 110i ---
  {
    id: 'w110i_k2j_stock',
    name: 'Wave110i 2021 S6 (Stock)',
    model: 'Wave 110i',
    years: '2021',
    partNumber: '38770-K2J-T01',
    type: 'stock',
    flashSizeKB: 64,
    description: 'ไฟล์เดิมโรงงาน Wave 110i ตัวใหม่ล่าสุด S6 กล่อง Keihin 64KB (ยอดนิยมสูงสุด)',
    filePath: '/bins/stock/38770-K2J-T01.bin',
    vendor: 'Keihin',
    gearbox: 'geared',
    tags: ['Wave110i', 'Stock', '2021', '64KB', 'ยอดนิยม']
  },
  {
    id: 'w110i_k03_stock',
    name: 'Wave110i 2013-2016 (Stock)',
    model: 'Wave 110i',
    years: '2013-2016',
    partNumber: '38770-K03-H01',
    type: 'stock',
    flashSizeKB: 64,
    description: 'ไฟล์เดิมโรงงาน Wave 110i รุ่นท่อย่น กล่อง Keihin 64KB',
    filePath: '/bins/stock/38770-K03-H01-Wave110i.bin',
    vendor: 'Keihin',
    gearbox: 'geared',
    tags: ['Wave110i', 'Stock', '64KB']
  },
  {
    id: 'w110i_k58_stock',
    name: 'Wave110i 2016-2017 (Stock)',
    model: 'Wave 110i',
    years: '2016-2017',
    partNumber: '38770-K58-T81',
    type: 'stock',
    flashSizeKB: 64,
    description: 'ไฟล์เดิมโรงงาน Wave 110i รุ่นท่อตรง กล่อง Keihin 64KB',
    filePath: '/bins/stock/38770-K58-T81-Original.bin',
    vendor: 'Keihin',
    gearbox: 'geared',
    tags: ['Wave110i', 'Stock', '64KB']
  },
  {
    id: 'w110i_kww_stock',
    name: 'Wave110i 2011-2012 ท่อรอด (Stock)',
    model: 'Wave 110i',
    years: '2011-2012',
    partNumber: '38770-KWW-643',
    type: 'stock',
    flashSizeKB: 48,
    description: 'BIN 48KB ของ KWW ที่ SHA-256 ตรงกับรายการในคลัง sirisakboy/file (ไม่ใช่การรับรอง OEM หรือ compatibility)',
    filePath: '/bins/stock/38770-KWW-643.bin',
    vendor: 'Keihin',
    gearbox: 'geared',
    tags: ['Wave110i', 'Stock', '48KB']
  },
  {
    id: 'w110i_16000rpm_mod',
    name: 'Wave110i ปลดรอบ 16,000 RPM (Mod)',
    model: 'Wave 110i',
    years: 'All Years',
    partNumber: '38770-K03-H01',
    type: 'modified',
    flashSizeKB: 64,
    description: 'ไฟล์โมปลดรอบสูงพิเศษ 16,000 RPM พร้อมปรับองศาไฟและตารางน้ำมันสูตรสนาม',
    rpmLimit: 16000,
    filePath: '/bins/modified/110i-16000RPM.bin',
    vendor: 'Keihin',
    gearbox: 'geared',
    tags: ['Wave110i', 'Mod', '16000RPM', 'ปลดรอบ']
  },
  {
    id: 'w110i_k58_11500rpm_mod',
    name: 'Wave110i K58 ปลดรอบ 11,500 RPM (Mod)',
    model: 'Wave 110i',
    years: '2016-2017',
    partNumber: '38770-K58-T81',
    type: 'modified',
    flashSizeKB: 64,
    description: 'ไฟล์โมเปิดรอบ 11,500 RPM ขี่สนุก ปลอดภัยสำหรับรถใช้งานและลูกเดิม',
    rpmLimit: 11500,
    filePath: '/bins/modified/11500-38770-K58-T81.bin',
    vendor: 'Keihin',
    gearbox: 'geared',
    tags: ['Wave110i', 'Mod', '11500RPM', 'K58']
  },
  {
    id: 'w110i_k03_12000rpm_mod',
    name: 'Wave110i K03 ปลดรอบ 12,000 RPM (Mod)',
    model: 'Wave 110i',
    years: '2013-2016',
    partNumber: '38770-K03-H01',
    type: 'modified',
    flashSizeKB: 64,
    description: 'ไฟล์โม K03 เปิดรอบ 12,000 RPM ปรับน้ำมันเพิ่ม +15% ไฟแก่ +3°',
    rpmLimit: 12000,
    filePath: '/bins/modified/38770-K03-H01_12000RPM.bin',
    vendor: 'Keihin',
    gearbox: 'geared',
    tags: ['Wave110i', 'Mod', '12000RPM', 'K03']
  },
  {
    id: 'w110i_k03_53_lope_mod',
    name: 'Wave110i K03 ลูก 53 มม. + เดินเบาหอบ (Mod)',
    model: 'Wave 110i',
    years: '2013-2016',
    partNumber: '38770-K03-H01',
    type: 'modified',
    flashSizeKB: 64,
    description: 'สูตรลูก 53 มม. แคมแต่ง ปรับอัตราจ่ายน้ำมันหนาขึ้น พร้อมจูนเสียงเดินเบาหอบดุดัน',
    filePath: '/bins/modified/38770-K03-H01_53_หอบ.bin',
    vendor: 'Keihin',
    gearbox: 'geared',
    tags: ['Wave110i', 'Mod', 'ลูก53', 'หอบ']
  },

  // --- Wave 125i ---
  {
    id: 'w125i_led_stock',
    name: 'Wave125i LED 2018 (Stock)',
    model: 'Wave 125i LED',
    years: '2018',
    partNumber: '38770-K73-M41',
    type: 'stock',
    description: 'ระงับการโหลด: ยังยืนยัน BIN/XDF ที่ตรงกับ Part Number 38770-K73-M41 ไม่ได้',
    filePath: '/bins/stock/Wave125i_38770-K73-T32_2017_.bin',
    availability: 'blocked',
    availabilityReason: 'ไม่พบหลักฐานของ K73-M41; ห้ามใช้ K73-T32 แทน',
    vendor: 'Keihin',
    gearbox: 'geared',
    tags: ['Wave125i', 'LED', 'Stock', 'รอยืนยัน Part Number']
  },
  {
    id: 'w125i_whale_stock',
    name: 'Wave125i ปลาวาฬ (Stock)',
    model: 'Wave 125i',
    years: '2012-2014',
    partNumber: '38770-KYZ-T03',
    type: 'stock',
    flashSizeKB: 48,
    description: 'ไฟล์ stock 48KB ที่ SHA-256 ตรงกับรายการในคลัง sirisakboy/file (ไม่ใช่การรับรองจาก OEM)',
    filePath: '/bins/stock/38770-KYZ-T03.bin',
    vendor: 'Keihin',
    gearbox: 'geared',
    tags: ['Wave125i', 'ปลาวาฬ', 'Stock']
  },
  {
    id: 'w125i_16000rpm_mod',
    name: 'Wave125i ปลดรอบ 16,000 RPM (Mod)',
    model: 'Wave 125i',
    years: 'All Years',
    partNumber: '38770-KYZ-T03',
    type: 'modified',
    description: 'ระงับการโหลด: ไฟล์มีขนาด 64KB แต่ stock/XDF ของ KYZ-T03 ในดัชนีมี 48KB; ที่มาและ compatibility ยังไม่ยืนยัน',
    filePath: '/bins/modified/125i_16000RPM.bin',
    availability: 'blocked',
    availabilityReason: 'ขนาดและความเข้ากันได้กับ KYZ-T03 ยังไม่ยืนยัน',
    vendor: 'Keihin',
    gearbox: 'geared',
    tags: ['Wave125i', 'Mod', 'รอตรวจสอบ 48KB/64KB']
  },

  // --- Scoopy i / Zoomer-X / Click ---
  {
    id: 'scoopy_k16_b61_stock',
    name: 'Scoopy i ไฟเลี้ยวบังลม K16-B61 (Stock)',
    model: 'Scoopy i',
    years: '2018',
    partNumber: '38770-K16-B61',
    type: 'stock',
    flashSizeKB: 64,
    description: 'ไฟล์เดิมโรงงาน Scoopy i ล้อ 12 นิ้ว / Club 12 กล่อง Keihin 64KB',
    filePath: '/bins/stock/38770-K16-B61-Scoopy.bin',
    vendor: 'Keihin',
    gearbox: 'auto',
    tags: ['Scoopy', 'Stock', '64KB', 'ออโต้']
  },
  {
    id: 'click110_kvb_stock',
    name: 'Click 110 หัวฉีด KVB (Stock)',
    model: 'Click 110',
    years: '2011',
    partNumber: '38770-KVB-S53',
    type: 'stock',
    flashSizeKB: 48,
    description: 'ไฟล์เดิมโรงงาน Click 110i หัวฉีดรุ่นแรก กล่อง Keihin 48KB',
    filePath: '/bins/stock/KVB-S53-Click110-48KB.bin',
    vendor: 'Keihin',
    gearbox: 'auto',
    tags: ['Click110', 'Stock', '48KB', 'ออโต้']
  },
  {
    id: 'zoomer_k20_stock',
    name: 'Zoomer-X K20-T01 (Stock)',
    model: 'Zoomer-X',
    years: '2013-2015',
    partNumber: '38770-K20-T01',
    type: 'stock',
    flashSizeKB: 64,
    description: 'ไฟล์เดิมโรงงาน Zoomer-X 64KB เดิมศูนย์',
    filePath: '/bins/stock/K20-ZoomerX-64KB.bin',
    vendor: 'Keihin',
    gearbox: 'auto',
    tags: ['Zoomer-X', 'Stock', '64KB', 'ออโต้']
  },

  // --- MSX125 / CBR150R ---
  {
    id: 'msx125_k26_901_stock',
    name: 'MSX125 ตัวแรก K26-901 (Stock)',
    model: 'MSX 125',
    years: '2013-2015',
    partNumber: '38770-K26-901',
    type: 'stock',
    flashSizeKB: 48,
    description: 'ไฟล์เดิมโรงงาน MSX 125 โคมไฟตาโต กล่อง Keihin 48KB',
    filePath: '/bins/stock/K26-901-MSX-Original.bin',
    vendor: 'Keihin',
    gearbox: 'geared',
    tags: ['MSX125', 'Stock', '48KB']
  },
  {
    id: 'cbr150_k45_ta1_stock',
    name: 'CBR150R K45-TA1 (Stock)',
    model: 'CBR 150R',
    years: '2017-2018',
    partNumber: '38770-K45-N42',
    type: 'stock',
    flashSizeKB: 64,
    description: 'ไฟล์เดิมโรงงาน CBR 150R หัวฉีดคู่ DOHC กล่อง Keihin 64KB',
    filePath: '/bins/stock/K45-TA1-CBR150.bin',
    vendor: 'Keihin',
    gearbox: 'geared',
    tags: ['CBR150R', 'Stock', '64KB']
  },

  // --- Monkey125 / CT125 ---
  {
    id: 'monkey125_k0f_stock',
    name: 'Monkey 125 K0F-A01 (Stock)',
    model: 'Monkey 125',
    years: '2018-2020',
    partNumber: '38770-K0F-A01',
    type: 'stock',
    flashSizeKB: 96,
    description: 'ไฟล์เดิมโรงงาน Monkey 125 กล่องใหญ่ Keihin 96KB',
    filePath: '/bins/stock/38770-K0F-A01-Monkey.bin',
    vendor: 'Keihin',
    gearbox: 'geared',
    tags: ['Monkey125', 'Stock', '96KB']
  },
  {
    id: 'ct125_k2e_stock',
    name: 'CT125 Hunter Cub K2E-T02 (Stock)',
    model: 'CT 125',
    years: '2020',
    partNumber: '38770-K2E-T02',
    type: 'stock',
    flashSizeKB: 96,
    description: 'ไฟล์เดิมโรงงาน CT125 Hunter Cub กล่อง Keihin 96KB',
    filePath: '/bins/stock/38770-K2E-T02-CT125.bin',
    vendor: 'Keihin',
    gearbox: 'geared',
    tags: ['CT125', 'Stock', '96KB']
  },
  {
    id: 'dream_k76_11500rpm_mod',
    name: 'Dream Super Cub ปลดรอบ 11,500 RPM (Mod)',
    model: 'Dream Super Cub',
    years: '2017-2019',
    partNumber: '38770-K76-T62',
    type: 'modified',
    flashSizeKB: 64,
    description: 'ไฟล์โม Dream Super Cub เบาะสองตอน เปิดรอบ 11,500 RPM ขี่สบาย บิดติดมือ',
    rpmLimit: 11500,
    filePath: '/bins/modified/38770_K76_T62_New_Dream_supercub_11500RPM.bin',
    vendor: 'Keihin',
    gearbox: 'geared',
    tags: ['Dream', 'SuperCub', 'Mod', '11500RPM']
  }
]

/**
 * Loads binary data from either local public route or direct fetch
 */
export async function fetchRomBytes(item: RomCatalogItem): Promise<Uint8Array> {
  if (item.availability === 'blocked') {
    throw new Error(item.availabilityReason || 'ROM นี้ถูกระงับเพื่อรอยืนยันต้นฉบับ')
  }
  const res = await fetch(item.filePath)
  if (!res.ok) {
    throw new Error(`โหลดไฟล์ ${item.name} ล้มเหลว (HTTP ${res.status})`)
  }
  const arrayBuffer = await res.arrayBuffer()
  return new Uint8Array(arrayBuffer)
}

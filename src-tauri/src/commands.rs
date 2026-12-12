use serde::Serialize;
use tauri::State;

use crate::serial::EcuSessionManager;

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct PortInfo {
    pub name: String,
    pub port_type: String,
    pub is_usb: bool,
    pub usb_vendor_id: Option<u16>,
    pub usb_product_id: Option<u16>,
    pub manufacturer: Option<String>,
    pub product: Option<String>,
}

#[tauri::command]
pub fn list_ports() -> Result<Vec<PortInfo>, String> {
    let ports = serialport::available_ports().map_err(|e| format!("ค้นหาพอร์ตอนุกรมไม่ได้: {}", e))?;
    Ok(ports
        .into_iter()
        .map(|port| match port.port_type {
            serialport::SerialPortType::UsbPort(info) => PortInfo {
                name: port.port_name,
                port_type: "USB Serial".to_string(),
                is_usb: true,
                usb_vendor_id: Some(info.vid),
                usb_product_id: Some(info.pid),
                manufacturer: info.manufacturer,
                product: info.product,
            },
            serialport::SerialPortType::PciPort => PortInfo {
                name: port.port_name,
                port_type: "PCI Serial".to_string(),
                is_usb: false,
                usb_vendor_id: None,
                usb_product_id: None,
                manufacturer: None,
                product: None,
            },
            serialport::SerialPortType::BluetoothPort => PortInfo {
                name: port.port_name,
                port_type: "Bluetooth Serial".to_string(),
                is_usb: false,
                usb_vendor_id: None,
                usb_product_id: None,
                manufacturer: None,
                product: None,
            },
            serialport::SerialPortType::Unknown => PortInfo {
                name: port.port_name,
                port_type: "Unknown Serial".to_string(),
                is_usb: false,
                usb_vendor_id: None,
                usb_product_id: None,
                manufacturer: None,
                product: None,
            },
        })
        .collect())
}

#[tauri::command]
pub fn connect_ecu(port: String, sessions: State<'_, EcuSessionManager>) -> Result<String, String> {
    sessions.connect(&port)
}

#[tauri::command]
pub fn disconnect_ecu(sessions: State<'_, EcuSessionManager>) -> Result<String, String> {
    sessions.disconnect()?;
    Ok("ตัดการเชื่อมต่อ ECU แล้ว".to_string())
}

#[tauri::command]
pub fn get_connection_status(sessions: State<'_, EcuSessionManager>) -> Result<Option<String>, String> {
    sessions.active_port()
}

#[tauri::command]
pub fn get_ecu_info(port: String, sessions: State<'_, EcuSessionManager>) -> Result<serde_json::Value, String> {
    let active = sessions
        .active_port()?
        .ok_or_else(|| "ยังไม่มี ECU session ที่ตรวจสอบแล้ว".to_string())?;
    if active != port {
        return Err(format!("session ปัจจุบันอยู่บน {} ไม่ใช่ {}", active, port));
    }

    Ok(serde_json::json!({
        "port": active,
        "status": "K-Line response verified",
        "id": "ยังไม่ระบุรุ่น ECU",
        "size": "unknown",
        "checksum": "not read"
    }))
}

// ROM transfer has not yet been validated against supported ECU families.
// Fail closed rather than returning incomplete data as a complete ROM image.
#[tauri::command]
pub fn read_rom(_port: String, _offset: u32, _size: u32) -> Result<Vec<u8>, String> {
    Err("ปิดการอ่าน ROM ชั่วคราว: ต้องตรวจสอบโปรโตคอลและขนาดข้อมูลให้ครบก่อนใช้งานจริง".to_string())
}

// Writing bytes directly to the serial line is not a valid/verified flash
// protocol. Keep all write entry points disabled until a tested protocol and
// recovery path exist.
#[tauri::command]
pub fn write_rom(_port: String, _data: Vec<u8>) -> Result<String, String> {
    Err("ปิดการเขียน/แฟลช ECU เพื่อความปลอดภัย: โปรโตคอลและขั้นตอนกู้คืนยังไม่ผ่านการยืนยัน".to_string())
}

#[tauri::command]
pub fn calculate_cc(bore: f32, stroke: f32) -> f32 {
    if bore <= 0.0 || stroke <= 0.0 {
        return 0.0;
    }
    let radius = bore / 2.0;
    std::f32::consts::PI * radius * radius * stroke / 1000.0
}

#[tauri::command]
pub fn reset_flash_count(_port: String) -> Result<String, String> {
    Err("ปิดการรีเซต ECU ชั่วคราว: ยังไม่มีคำสั่งรีเซตที่ยืนยันกับกล่องจริง".to_string())
}

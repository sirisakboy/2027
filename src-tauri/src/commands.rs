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

/// Read-only Honda Keihin K-Line diagnostic retrieval for an active,
/// checksum-verified session. There is intentionally no DTC clear command.
#[tauri::command]
pub fn read_dtc(sessions: State<'_, EcuSessionManager>) -> Result<crate::serial::DtcReport, String> {
    sessions.read_dtc()
}

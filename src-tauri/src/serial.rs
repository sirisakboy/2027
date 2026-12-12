use crate::ecu::honda::{extract_fault_codes, fault_request, faults_done, format_message, validate_response};
use crate::ecu::transport::EcuTransport;
use serialport::{ClearBuffer, SerialPort};
use std::io::{Read, Write};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

pub const KLINE_BAUD_RATE: u32 = 10_400;

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DtcReport {
    pub current: Vec<String>,
    pub past: Vec<String>,
}

/// An open native serial connection. A successful connection requires a
/// checksum-valid, read-only Honda K-Line probe; opening a COM port alone is
/// deliberately not reported as an ECU connection.
pub struct EcuConnection {
    port: Box<dyn SerialPort>,
    port_name: String,
}

impl EcuConnection {
    pub fn new(port_name: &str) -> Result<Self, String> {
        let port = serialport::new(port_name, KLINE_BAUD_RATE)
            .timeout(Duration::from_millis(1000))
            .data_bits(serialport::DataBits::Eight)
            .parity(serialport::Parity::None)
            .stop_bits(serialport::StopBits::One)
            .flow_control(serialport::FlowControl::None)
            .open()
            .map_err(|e| format!("เปิดพอร์ต {} ไม่ได้: {}", port_name, e))?;

        Ok(Self {
            port,
            port_name: port_name.to_string(),
        })
    }

    /// Honda K-Line Fast Init: hold TX low, release, clear stale input and
    /// allow the ECU time to answer. This is not a write/flash operation.
    pub fn fast_init(&mut self) -> Result<(), String> {
        self.port
            .set_break()
            .map_err(|e| format!("ส่ง K-Line Fast Init ไม่ได้: {}", e))?;
        std::thread::sleep(Duration::from_millis(70));
        self.port
            .clear_break()
            .map_err(|e| format!("ปล่อย K-Line Fast Init ไม่ได้: {}", e))?;
        self.port
            .clear(ClearBuffer::Input)
            .map_err(|e| format!("ล้างข้อมูลค้างในพอร์ตไม่ได้: {}", e))?;
        std::thread::sleep(Duration::from_millis(130));
        Ok(())
    }

    /// Probe only with the existing T0 status request. No erase, unlock,
    /// reset, ROM read, or write command is issued during auto-connect.
    pub fn verify_honda_kline(&mut self) -> Result<(), String> {
        let message_type = [0x72];
        let payload = [0x71, 0x00];
        self.send_honda_command(&message_type, &payload)
            .map(|_| ())
            .map_err(|_| "ยังไม่ทราบรุ่น: คำตอบไม่ผ่านการตรวจ checksum/รูปแบบ และยังไม่เชื่อมต่อ".to_string())
    }

    /// Read Honda Keihin current and stored fault pages. Each response must
    /// have the expected service echo, declared frame length, and valid Honda
    /// checksum. No clear/reset/write request is issued here.
    pub fn read_dtc(&mut self) -> Result<DtcReport, String> {
        let current = self.read_fault_group(0x74, "ปัจจุบัน")?;
        let past = self.read_fault_group(0x73, "ย้อนหลัง")?;
        Ok(DtcReport { current, past })
    }

    fn read_fault_group(&mut self, service: u8, label: &str) -> Result<Vec<String>, String> {
        let mut codes = Vec::new();
        for page in 1..=11u8 {
            let (message_type, payload) = fault_request(service == 0x73, page);
            let response = self.send_honda_command(&message_type, &payload)?;
            if response.data.len() < 9 {
                return Err(format!("ข้อมูล DTC {} หน้า {} สั้นกว่ารูปแบบที่รองรับ", label, page));
            }
            for code in extract_fault_codes(&response.data) {
                if !codes.contains(&code) {
                    codes.push(code);
                }
            }
            if faults_done(&response.data) {
                return Ok(codes);
            }
        }
        Err(format!("อ่าน DTC {} ไม่ครบ: ไม่พบสัญญาณจบหน้าภายในขีดจำกัด", label))
    }

    fn send_honda_command(&mut self, message_type: &[u8], payload: &[u8]) -> Result<crate::ecu::honda::ParsedResponse, String> {
        let (request, _, _) = format_message(message_type, payload);
        self.port
            .clear(ClearBuffer::Input)
            .map_err(|e| format!("ล้างข้อมูลค้างก่อนส่งคำสั่งอ่านไม่ได้: {}", e))?;
        self.write(&request)?;

        let mut first = [0u8; 1];
        self.port
            .read_exact(&mut first)
            .map_err(|e| format!("ไม่ได้รับคำตอบจาก ECU: {}", e))?;
        let mut prefix = Vec::with_capacity(message_type.len() + 1);
        let expected_response_type = message_type[0] & 0x0f;
        if message_type.len() == 1 && first[0] == message_type[0] && first[0] != expected_response_type {
            // eculib-compatible adapters may echo TX bytes before ECU response.
            let mut echoed_tail = vec![0u8; request.len().saturating_sub(1)];
            self.port
                .read_exact(&mut echoed_tail)
                .map_err(|e| format!("อ่าน echo ของคำสั่งไม่ครบ: {}", e))?;
            if first[0] != request[0] || echoed_tail != request[1..] {
                return Err("พบ echo ที่ไม่ตรงกับคำสั่งที่ส่ง".to_string());
            }
            prefix.resize(message_type.len() + 1, 0);
            self.port
                .read_exact(&mut prefix)
                .map_err(|e| format!("อ่านส่วนหัว response ไม่ครบ: {}", e))?;
        } else {
            prefix.push(first[0]);
            prefix.resize(message_type.len() + 1, 0);
            self.port
                .read_exact(&mut prefix[1..])
                .map_err(|e| format!("อ่านส่วนหัว response ไม่ครบ: {}", e))?;
        }
        let declared_len = *prefix.last().unwrap_or(&0) as usize;
        if declared_len < prefix.len() + 1 || declared_len > 128 {
            return Err(format!("ขนาดเฟรม DTC ไม่ถูกต้อง: {} bytes", declared_len));
        }

        let mut response = prefix;
        response.resize(declared_len, 0);
        let remainder_start = message_type.len() + 1;
        self.port
            .read_exact(&mut response[remainder_start..])
            .map_err(|e| format!("อ่านข้อมูล DTC ไม่ครบ: {}", e))?;

        let parsed = validate_response(message_type, &response)
            .ok_or_else(|| "คำตอบ DTC ไม่ผ่านการตรวจ response type/checksum".to_string())?;
        if parsed.rlen as usize != response.len() {
            return Err("ความยาวเฟรม DTC ไม่ตรงกับ length ที่ ECU แจ้ง".to_string());
        }
        Ok(parsed)
    }

    pub fn read(&mut self, buf: &mut [u8]) -> Result<usize, String> {
        self.port.read(buf).map_err(|e| e.to_string())
    }

    pub fn write(&mut self, data: &[u8]) -> Result<usize, String> {
        self.port
            .write_all(data)
            .map_err(|e| format!("ส่งข้อมูลผ่านพอร์ตไม่ได้: {}", e))?;
        Ok(data.len())
    }

    pub fn port_name(&self) -> &str {
        &self.port_name
    }
}

impl EcuTransport for EcuConnection {
    fn endpoint(&self) -> &str {
        &self.port_name
    }

    fn fast_init(&mut self) -> Result<(), String> {
        EcuConnection::fast_init(self)
    }

    fn read(&mut self, buf: &mut [u8]) -> Result<usize, String> {
        EcuConnection::read(self, buf)
    }

    fn write(&mut self, data: &[u8]) -> Result<usize, String> {
        EcuConnection::write(self, data)
    }
}

/// One active ECU session per desktop application instance.
#[derive(Clone, Default)]
pub struct EcuSessionManager {
    active: Arc<Mutex<Option<EcuConnection>>>,
}

impl EcuSessionManager {
    /// Watch for unplugged serial endpoints independently of UI polling and
    /// drop the native session after the next successful 200 ms poll.
    pub fn start_disconnect_monitor(&self) {
        let active = Arc::clone(&self.active);
        thread::spawn(move || loop {
            if let Ok(ports) = serialport::available_ports() {
                let available = ports.into_iter().map(|port| port.port_name).collect::<Vec<_>>();
                if let Ok(mut session) = active.lock() {
                    let removed = session
                        .as_ref()
                        .map(|connection| !available.iter().any(|name| name == connection.port_name()))
                        .unwrap_or(false);
                    if removed {
                        *session = None;
                    }
                }
            }
            thread::sleep(Duration::from_millis(200));
        });
    }

    pub fn connect(&self, port_name: &str) -> Result<String, String> {
        let mut active = self
            .active
            .lock()
            .map_err(|_| "สถานะการเชื่อมต่อ ECU ใช้งานไม่ได้".to_string())?;
        if let Some(connection) = active.as_ref() {
            return Err(format!("มี session บน {} อยู่แล้ว กรุณาตัดการเชื่อมต่อก่อน", connection.port_name()));
        }

        let mut connection = EcuConnection::new(port_name)?;
        connection.fast_init()?;
        connection.verify_honda_kline()?;
        *active = Some(connection);
        Ok(format!("เชื่อมต่อสำเร็จ: K-Line response/checksum ผ่านบน {} (ยังไม่ทราบรุ่น)", port_name))
    }

    pub fn disconnect(&self) -> Result<(), String> {
        let mut active = self
            .active
            .lock()
            .map_err(|_| "สถานะการเชื่อมต่อ ECU ใช้งานไม่ได้".to_string())?;
        *active = None;
        Ok(())
    }

    pub fn active_port(&self) -> Result<Option<String>, String> {
        let active = self
            .active
            .lock()
            .map_err(|_| "สถานะการเชื่อมต่อ ECU ใช้งานไม่ได้".to_string())?;
        Ok(active.as_ref().map(|connection| connection.port_name().to_string()))
    }

    pub fn read_dtc(&self) -> Result<DtcReport, String> {
        let mut active = self
            .active
            .lock()
            .map_err(|_| "สถานะการเชื่อมต่อ ECU ใช้งานไม่ได้".to_string())?;
        let connection = active
            .as_mut()
            .ok_or_else(|| "ต้องเชื่อมต่อ K-Line session ที่ตรวจ checksum ผ่านก่อนอ่าน DTC".to_string())?;
        connection.read_dtc()
    }
}

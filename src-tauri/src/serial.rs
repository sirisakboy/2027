use crate::ecu::honda::{format_message, validate_response, DetectProbe};
use crate::ecu::transport::EcuTransport;
use serialport::{ClearBuffer, SerialPort};
use std::io::{Read, Write};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

pub const KLINE_BAUD_RATE: u32 = 10_400;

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
        let (message_type, payload) = DetectProbe::T0.request();
        let (request, _, _) = format_message(&message_type, &payload);
        self.write(&request)?;

        let mut response = [0u8; 256];
        let count = self.read(&mut response).map_err(|_| {
            "ยังไม่ทราบรุ่น: ไม่ได้รับคำตอบจาก ECU และยังไม่เชื่อมต่อ".to_string()
        })?;
        validate_response(&message_type, &response[..count]).ok_or_else(|| {
            "ยังไม่ทราบรุ่น: คำตอบไม่ผ่านการตรวจ checksum/รูปแบบ และยังไม่เชื่อมต่อ".to_string()
        })?;
        Ok(())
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
}

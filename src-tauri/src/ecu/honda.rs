// Honda Keihin K-Line framing and read-only DTC parsing.
// No ECU write, erase, reset, unlock, or DTC-clear request is defined here.

pub const DTC_TABLE: &[(&str, &str)] = &[
    ("01-01", "MAP sensor circuit low voltage"),
    ("01-02", "MAP sensor circuit high voltage"),
    ("02-01", "MAP sensor performance problem"),
    ("07-01", "ECT sensor circuit low voltage"),
    ("07-02", "ECT sensor circuit high voltage"),
    ("08-01", "TP sensor circuit low voltage"),
    ("08-02", "TP sensor circuit high voltage"),
    ("09-01", "IAT sensor circuit low voltage"),
    ("09-02", "IAT sensor circuit high voltage"),
    ("11-01", "VS sensor no signal"),
    ("12-01", "No.1 primary injector circuit malfunction"),
    ("13-01", "No.2 primary injector circuit malfunction"),
    ("14-01", "No.3 primary injector circuit malfunction"),
    ("15-01", "No.4 primary injector circuit malfunction"),
    ("16-01", "No.1 secondary injector circuit malfunction"),
    ("17-01", "No.2 secondary injector circuit malfunction"),
    ("18-01", "CMP sensor no signal"),
    ("19-01", "CKP sensor no signal"),
    ("21-01", "O2 sensor malfunction"),
    ("23-01", "O2 sensor heater malfunction"),
    ("25-02", "Knock sensor circuit malfunction"),
    ("25-03", "Knock sensor circuit malfunction"),
    ("29-01", "IACV circuit malfunction"),
    ("33-02", "ECM EEPROM malfunction"),
    ("34-01", "ECV POT low voltage malfunction"),
    ("34-02", "ECV POT high voltage malfunction"),
    ("35-01", "EGCA malfunction"),
    ("48-01", "No.3 secondary injector circuit malfunction"),
    ("49-01", "No.4 secondary injector circuit malfunction"),
    ("51-01", "HESD linear solenoid malfunction"),
    ("54-01", "Bank angle sensor circuit low voltage"),
    ("54-02", "Bank angle sensor circuit high voltage"),
    ("56-01", "Knock sensor IC malfunction"),
    ("86-01", "Serial communication malfunction"),
];

pub fn dtc_description(code: &str) -> Option<&'static str> {
    DTC_TABLE.iter().find(|(candidate, _)| *candidate == code).map(|(_, text)| *text)
}

/// Honda 8-bit frame checksum: (0x100 - (sum % 256)) % 256.
pub fn checksum8bit_honda(data: &[u8]) -> u8 {
    let sum: u32 = data.iter().map(|&byte| byte as u32).sum();
    ((0x100 - (sum % 256)) % 256) as u8
}

/// Pack a 32-bit address in the byte order used by eculib format_read.
/// Retained as a pure utility; no ROM-read operation currently calls it.
pub fn format_read(location: u32) -> [u8; 3] {
    let bytes = location.to_be_bytes();
    [bytes[1], bytes[3], bytes[2]]
}

/// Build a framed message: message type + length + payload + checksum.
pub fn format_message(message_type: &[u8], payload: &[u8]) -> (Vec<u8>, usize, usize) {
    let message_type_len = message_type.len();
    let payload_len = payload.len();
    let frame_len = 0x02 + message_type_len + payload_len;
    assert!(frame_len <= u8::MAX as usize, "Honda frame too large");

    let mut message = Vec::with_capacity(frame_len);
    message.extend_from_slice(message_type);
    message.push(frame_len as u8);
    message.extend_from_slice(payload);
    let checksum = checksum8bit_honda(&message);
    message.push(checksum);
    debug_assert_eq!(message[message_type_len] as usize, message.len());
    (message, message_type_len, payload_len)
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedResponse {
    pub rtype: Vec<u8>,
    pub rlen: u8,
    pub data: Vec<u8>,
    pub dlen: i32,
}

/// Validate a response type and checksum before exposing its payload.
pub fn validate_response(message_type: &[u8], response: &[u8]) -> Option<ParsedResponse> {
    let type_len = message_type.len();
    if response.len() < type_len + 2 || response[type_len] as usize != response.len() {
        return None;
    }
    if checksum8bit_honda(&response[..response.len() - 1]) != response[response.len() - 1] {
        return None;
    }

    let response_type = &response[..type_len];
    let type_matches = match type_len {
        3 => response_type[0] == (message_type[0] | 0x10)
            && response_type[1] == (message_type[1] | 0x10),
        2 => response_type == message_type,
        1 => response_type[0] == (message_type[0] & 0x0f),
        _ => false,
    };
    if !type_matches {
        return None;
    }

    let response_len = response[type_len];
    let data = response[type_len + 1..response.len() - 1].to_vec();
    let data_len = response_len as i32 - 2 - type_len as i32;
    Some(ParsedResponse {
        rtype: response_type.to_vec(),
        rlen: response_len,
        data,
        dlen: data_len,
    })
}

/// DTC request bytes documented by eculib's `get_faults` routine.
pub fn fault_request(past: bool, index: u8) -> (Vec<u8>, Vec<u8>) {
    (vec![0x72], vec![if past { 0x73 } else { 0x74 }, index])
}

/// Extract fault codes from one eculib response page.
pub fn extract_fault_codes(data: &[u8]) -> Vec<String> {
    let mut codes = Vec::new();
    for position in [3usize, 5, 7] {
        if data.len() > position + 1 && data[position] != 0 {
            codes.push(format!("{:02}-{:02}", data[position], data[position + 1]));
        }
    }
    codes
}

/// The source protocol uses payload byte 2 == 0 to mark the final page.
pub fn faults_done(data: &[u8]) -> bool {
    data.get(2) == Some(&0x00)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn honda_kline_status_probe_bytes() {
        assert_eq!(format_message(&[0x72], &[0x71, 0x00]).0, vec![0x72, 0x05, 0x71, 0x00, 0x18]);
    }

    #[test]
    fn read_dtc_current_and_past_request_bytes() {
        assert_eq!(format_message(&fault_request(false, 1).0, &fault_request(false, 1).1).0, vec![0x72, 0x05, 0x74, 0x01, 0x14]);
        assert_eq!(format_message(&fault_request(true, 1).0, &fault_request(true, 1).1).0, vec![0x72, 0x05, 0x73, 0x01, 0x15]);
    }

    #[test]
    fn checksum_matches_frame_vectors() {
        assert_eq!(checksum8bit_honda(&[0x72, 0x05, 0x71, 0x00]), 0x18);
        assert_eq!(checksum8bit_honda(&[0x00]), 0x00);
        assert_eq!(checksum8bit_honda(&[0xFF, 0x01]), 0x00);
    }

    #[test]
    fn response_requires_echo_length_and_checksum() {
        let mut response = vec![0x02, 0x05, 0x71, 0x00, 0x88];
        assert!(validate_response(&[0x72], &response).is_some());
        response[4] ^= 0xFF;
        assert!(validate_response(&[0x72], &response).is_none());

        let mut bad_length = vec![0x02, 0x06, 0x71, 0x00, 0x18];
        let last = bad_length.len() - 1;
        bad_length[last] = checksum8bit_honda(&bad_length[..last]);
        assert!(validate_response(&[0x72], &bad_length).is_none());
    }

    #[test]
    fn fault_pages_extract_and_signal_end() {
        assert_eq!(extract_fault_codes(&[0, 0, 1, 7, 1, 9, 2, 0, 0]), vec!["07-01", "09-02"]);
        assert!(faults_done(&[0, 0, 0]));
        assert!(!faults_done(&[0, 0, 1]));
        assert_eq!(dtc_description("07-01"), Some("ECT sensor circuit low voltage"));
        assert_eq!(dtc_description("99-99"), None);
    }

    #[test]
    fn format_read_byte_order() {
        assert_eq!(format_read(0x12345678), [0x34, 0x78, 0x56]);
    }
}

# ECU Auto-Connect — Initial Design

## Goal

Automatically discover available serial endpoints and make it easy to establish a **verified, read-only Honda Keihin K-Line session**. Discovery must not send traffic to every serial device, and a serial port being open must not be reported as an ECU connection.

## Connection flow

1. **Discover** — Desktop/Tauri queries the OS for real serial ports every 2.5 seconds. The UI displays port name, transport type, and USB VID/PID/manufacturer/product when available. If exactly one port is found it is selected, but not opened or probed.
2. **User confirms endpoint** — The user chooses a listed port and presses Connect. Browser Preview has no hardware fallback or synthetic ports. Web Serial is not supported.
3. **Open + initialize** — Native backend opens only the selected port using Keihin Honda K-Line 10,400 bps, 8-N-1. Wake is TX LOW for 70 ms, release HIGH for 130 ms.
4. **Read-only verification** — Backend sends exactly `[72 05 71 00 18]`. The final byte is calculated as `(0x100 - (sum % 256)) % 256`. A session is accepted only when a response frame with the expected response type passes checksum validation. No unlock, reset, ROM read, or write is sent during connection.
5. **Hold session** — A Tauri-managed `EcuSessionManager` keeps the verified serial handle open. A backend watchdog checks for removed endpoints approximately every 200 ms and drops the session on the next successful enumeration that observes removal; UI status is reconciled every second. The user can also disconnect explicitly.
6. **Fail closed** — Port-open success without a response that passes validation reports “ยังไม่ทราบรุ่น” and is not connected. The backend releases the handle. It does not guess an ECU model, ROM size, or part number.

## State model

`Disconnected → Scanning → PortSelected → Connecting → KLineVerified`

Failure at discovery or verification returns to `Disconnected` with a visible reason. A lost port closes the session and reports `Disconnected`. There is no automatic ECU probe on every detected port and no unattended reconnect; the user must confirm each connection attempt.

## Safety and current limits

- This first implementation covers **Honda Keihin K-Line at 10,400 bps only**. CAN/Shindengen, Web Serial Fast Init, and adapter-specific electrical validation are not implemented.
- A K-Line response verifies only that a response passed this probe; it does **not** identify the ECU model or prove vehicle compatibility.
- ROM read, flash/write, reset, and DTC controls are disabled with the message “ยังไม่รองรับ เพื่อป้องกันกล่องพัง” until their protocols and recovery procedure are validated on appropriate bench hardware.
- Live telemetry is not implemented; no fabricated ECU readings are shown.
- Browser Preview has no synthetic serial ports, connection success, or ECU identity. Web Serial is unsupported.
- No cloud connection telemetry is sent as part of Connect.

## Next validation steps

1. Compile and test the Rust/Tauri backend on supported desktop targets.
2. Test discovery with no device, multiple unrelated serial devices, supported K-Line adapters, permission denial, disconnect/replug, and repeated connect/disconnect cycles.
3. Validate the Fast Init and T0 response against a known-good bench ECU and capture expected frames for each supported ECU family.
4. Only after those tests, design ECU identification and a separate read-only ROM acquisition flow with exact expected lengths/checksums.
5. Do not enable writing until protocol review and a tested recovery path are documented.

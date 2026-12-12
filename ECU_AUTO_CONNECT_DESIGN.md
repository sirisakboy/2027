# ECU Auto-Connect — Initial Design

## Goal

Automatically discover available serial endpoints and make it easy to establish a **verified, read-only Honda Keihin K-Line session**. Discovery must not send traffic to every serial device, and a serial port being open must not be reported as an ECU connection.

## Connection flow

1. **Discover** — Desktop/Tauri queries the OS for real serial ports every 2.5 seconds. The UI displays port name, transport type, and USB VID/PID/manufacturer/product when available. If exactly one port is found it is selected, but not opened or probed.
2. **User confirms endpoint** — Tauri users choose an OS-enumerated port. Secure browser users press the Web Serial button and choose the device in the browser-owned permission picker; the site never scans or opens an unapproved port. Browser access requires HTTPS/localhost and a supported desktop browser.
3. **Open + initialize** — Native backend opens only the selected port using Keihin Honda K-Line 10,400 bps, 8-N-1. Wake is TX LOW for 70 ms, release HIGH for 130 ms.
4. **Read-only verification** — Backend sends exactly `[72 05 71 00 18]`. The final byte is calculated as `(0x100 - (sum % 256)) % 256`. A session is accepted only when a response frame with the expected response type passes checksum validation. No unlock, reset, ROM read, or write is sent during connection.
5. **Hold session** — A Tauri-managed `EcuSessionManager` keeps the verified serial handle open. A backend watchdog checks for removed endpoints approximately every 200 ms and drops the session on the next successful enumeration that observes removal; UI status is reconciled every second. The user can also disconnect explicitly.
6. **Fail closed** — Port-open success without a response that passes validation reports “ยังไม่ทราบรุ่น” and is not connected. The backend releases the handle. It does not guess an ECU model, ROM size, or part number.

## State model

`Disconnected → Scanning → PortSelected → Connecting → KLineVerified`

Failure at discovery or verification returns to `Disconnected` with a visible reason. A lost port closes the session and reports `Disconnected`. There is no automatic ECU probe on every detected port and no unattended reconnect; the user must confirm each connection attempt.

## Safety and current limits

- The current transport is **Honda Keihin K-Line at 10,400 bps only**. Tauri and browser paths attempt Fast Init via a serial break signal; browser access depends on Web Serial support in the browser and adapter. CAN/Shindengen and adapter-specific electrical validation are not implemented.
- A K-Line response verifies only that a response passed the status probe; it does **not** identify the ECU model or prove vehicle compatibility.
- The DTC READ path uses current/past page requests documented in public `sirisakboy/eculib`; it is response-type/length/checksum gated but has not been tested against a physical ECU in this environment. Treat it as an unverified hardware implementation pending a supported ECU bench test.
- DTC CLEAR is disabled and has no backend command. ROM READ and paired local SAVE are disabled because no verified ECU ID + ROM transfer procedure for the target is available in the reviewed sources. The UI does not accept a local BIN as proof of an ECU read.
- ECU WRITE/FLASH/reset commands and UI actions are removed. Live telemetry is not implemented; no fabricated ECU readings are shown.
- Browser Web Serial uses only a port explicitly selected through the browser permission picker. No connection/ECU identity is fabricated; browser hardware access still requires physical validation.
- The UI does not upload ECU data to a server. A local `.bin` + `.json` pair is not created until a genuine backend ROM read can supply the ECU ID and complete image.

## Next validation steps

1. Compile and test the Rust/Tauri backend on supported desktop targets.
2. Test discovery with no device, multiple unrelated serial devices, supported K-Line adapters, permission denial, disconnect/replug, and repeated connect/disconnect cycles.
3. Validate Fast Init, T0, and the eculib DTC request/response framing against a known-good bench ECU, including no-fault, multiple-page, malformed-frame, and disconnect cases.
4. Obtain a tested ROM-read and ECU-ID procedure for an exact ECU family, including complete-image length, address/offset semantics, and checksum test vectors. Then implement a local-only read artifact pair with provenance bound to the backend session.
5. Keep DTC CLEAR disabled until a supported ECU-family clear procedure and post-clear re-read behavior are verified on the bench. Do not add any WRITE/FLASH path.

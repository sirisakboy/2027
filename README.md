# REMAP V.5

Svelte + TypeScript frontend with a Tauri/Rust desktop shell. The repository also contains a separate Flutter UI prototype.

## Current capabilities and limits

- The UI is a local-only workshop screen with no Part Number workflow and no Firebase/Firestore traffic. In a secure browser context, supported desktop Chrome/Edge can use Web Serial to request an explicitly selected USB serial adapter; Tauri desktop can continue to enumerate OS serial ports. No browser session or ECU response is simulated.
- The Tauri backend and browser Web Serial transport use Honda K-Line 10,400 bps and retain a session only after a status response passes frame-length, response-type, and checksum checks. Browser access requires HTTPS/localhost, a supported desktop browser, a user-approved serial port, and an adapter that supports the requested baud rate and break signal. These checks do not identify the ECU or establish vehicle compatibility; no physical ECU test was performed here.
- `DTC READ` is wired to the current/past fault-page sequence found in the public `sirisakboy/eculib` source. Responses must pass framing and checksum checks; this implementation is not verified on physical hardware here. Unknown codes remain raw codes with generic text, not guessed P-codes.
- `DTC CLEAR` is disabled and has no registered backend command. ECU ROM `READ` and paired `.bin`/`.json` `SAVE` are also disabled: the reviewed sources do not provide a verified ROM transfer + ECU ID acquisition procedure for the supported ECU target. The UI does not accept arbitrary BINs as ECU reads and does not fabricate IDs, sizes, offsets, checksums, or profiles.
- No ECU `WRITE`, `FLASH`, reset, or ROM-write command is exposed by the Tauri invoke API. Calibration/map editing is not in the current workflow.
- `remap-core` at commit `0b1e7e9` identifies itself as a research/reference bundle: its diagnostics are offline/unverified, its vehicle profiles are candidates, and it reports no profile vehicle-tested. No offsets or protocols from that bundle are treated as proven live ECU support.
- `ROM_SOURCE_EVIDENCE.json` records comparison evidence from `sirisakboy/file` at commit `651b64ec71415ffcabf10bb5663a33b2870ab339`. It is repository evidence only, not OEM certification or a compatibility guarantee.
- `flutter_app/` remains a separate UI-only prototype with no serial/K-Line backend. It does not present a flash action or simulated ECU success.

## Development

```bash
npm install
npm run dev
```

The Vite dev server uses port `1420`. Hardware access requires the native Tauri desktop application, not the browser preview.

## Verification

```bash
npm run lint
npm run build
npm run audit:roms
```

Use `npm run audit:roms:write` to regenerate `ROM_FILE_AUDIT.csv`. The audit checks catalog paths, missing files, declared sizes, known source hashes, associated XDF hashes, and duplicate catalog paths/content. Entries without source hashes are explicitly reported as size-only, not source-verified.

For the native backend, run `cargo test --manifest-path src-tauri/Cargo.toml` in an environment with Rust, Tauri system dependencies, and the platform toolchain installed. A successful software build does not establish ECU hardware compatibility; bench testing is still required.

Flutter checks, when Flutter is installed:

```bash
cd flutter_app
flutter pub get
flutter analyze
flutter test
```

## ROM audit summary

- KWW stock and KYZ-T03 stock BIN files match their recorded SHA-256 values in the comparison catalog; each is 48 KiB.
- The KYZ-T03 XDF file also matches the recorded comparison hash. This does not certify an OEM source or prove a tune is compatible.
- K73-M41 remains blocked because no exact Part Number match was found. K73-T32 is not substituted for it.
- The KYZ-T03 modified candidate is 64 KiB versus the 48 KiB stock/XDF evidence and remains blocked pending source and compatibility verification.

## Repository map

- `src/` — Svelte UI, analysis utilities, ROM catalog, and fail-closed tuning interface.
- `src-tauri/` — Rust/Tauri shell, serial session code, protocol helpers, and guarded commands.
- `flutter_app/` — separate UI-only Flutter prototype.
- `ROM_SOURCE_EVIDENCE.json`, `ROM_FILE_AUDIT.csv` — ROM comparison notes and generated audit manifest.
- `ECU_AUTO_CONNECT_DESIGN.md` — design notes and remaining verification requirements.

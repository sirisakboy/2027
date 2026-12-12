# REMAP V.5

Svelte + TypeScript frontend with a Tauri/Rust desktop shell. The repository also contains a separate Flutter UI prototype.

## Current capabilities and limits

- The browser build is a UI/ROM-file analysis experience; it does not connect to vehicle hardware.
- The Tauri backend can enumerate serial ports and attempts a read-only Honda K-Line status probe at 10,400 bps. A response is considered connected only when the backend validates its protocol response. Hardware compatibility has not been bench-verified.
- ECU ROM reading, writing/flashing, reset, DTC read/clear, live telemetry, and raw BIN tuning are disabled until their protocols, model compatibility, recovery paths, map definitions, and checksum rules are verified.
- The tuning API fails closed and does not alter BIN bytes. Candidate part numbers found in a file name or binary text are labels only, not proof of ECU identity or vehicle compatibility.
- Catalog files are loaded and analyzed locally. ROM bytes and ROM metadata are not automatically uploaded. Explicit ECU ID validations and custom part-number entries may sync to the configured Firestore project; review `firestore.rules` and the Firebase configuration before deployment.
- `ROM_SOURCE_EVIDENCE.json` records comparison evidence from `sirisakboy/file` at commit `651b64ec71415ffcabf10bb5663a33b2870ab339`. It is repository evidence only, not OEM certification or a compatibility guarantee.
- `flutter_app/` is a UI-only prototype. It has no serial/K-Line backend; connection, ROM read/write, flash, tuning, DTC, and telemetry are unavailable. It no longer generates pretend ROMs or simulated ECU success.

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

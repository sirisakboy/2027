# REMAP V.5 Flutter UI prototype

This directory contains a Flutter interface prototype only. It has no serial-port or Honda K-Line backend and must not be used to connect, read, tune, reset, or flash an ECU.

Hardware-facing actions are disabled. The UI does not display simulated telemetry, generate mock ROM images, or report fake ECU success. BIN analysis helpers are local-only; part-number text detected in a filename or BIN is a candidate label, not verified ECU identity or compatibility.

## Checks

```bash
flutter pub get
flutter analyze
flutter test
```

A Flutter build or test pass does not establish hardware compatibility. No ECU bench test is claimed.

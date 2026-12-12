import 'dart:typed_data';

import 'package:flutter/foundation.dart';

import '../models/ecu_model.dart';
import '../services/ecu_service.dart';

class EcuState extends ChangeNotifier {
  bool isConnected = false;
  bool isConnecting = false;
  String currentView = 'dashboard';

  String selectedModelPn = '';
  String ecmId = 'ยังไม่ทราบรุ่น';
  String fileSize = 'ไม่มีไฟล์';
  String startOffset = '--';
  String accessOffset = '--';
  String checksumOffset = '--';
  String binChecksum = '--';
  bool binChecksumValid = false;
  String recommendedBinName = '--';
  String selectedFileName = 'ยังไม่มีไฟล์';
  Uint8List? selectedBin;

  String logMessage = 'โหมด UI เท่านั้น · ยังไม่มี backend เชื่อมต่อ ECU';

  void setView(String view) {
    currentView = view;
    notifyListeners();
  }

  void setSelectedModel(String value) {
    selectedModelPn = value;
    final model = findModelByPn(value);
    ecmId = model == null ? 'ยังไม่ทราบรุ่น' : 'โปรไฟล์ที่เลือก: ${model.model} (${model.pn})';
    notifyListeners();
  }

  void setLog(String message) {
    logMessage = message;
    notifyListeners();
  }

  Future<void> connectEcu() async {
    isConnecting = false;
    isConnected = false;
    setLog('ยังไม่รองรับการเชื่อมต่อ ECU: Flutter app ยังไม่มี serial/K-Line backend');
  }

  void disconnectEcu() {
    isConnected = false;
    setLog('ไม่มี ECU session ที่เชื่อมต่ออยู่');
  }

  Future<void> readRom() async {
    setLog('ยังไม่รองรับการอ่าน ROM: ไม่มีโปรโตคอลและ backend ที่ตรวจสอบแล้ว');
  }

  void applyBin(Uint8List bin, String name, String sourceLabel) {
    selectedBin = Uint8List.fromList(bin);
    selectedFileName = name;
    recommendedBinName = '--';
    fileSize = '${(bin.length / 1024).toStringAsFixed(0)}KB (${bin.length} bytes)';

    final analysis = EcuService.analyzeBin(bin, name);
    ecmId = analysis.detectedId;
    startOffset = analysis.startOffset;
    accessOffset = analysis.accessOffset;
    checksumOffset = analysis.checksumOffset;
    binChecksum = analysis.checksum;
    binChecksumValid = analysis.isValidChecksum;

    // File name or embedded text is only a candidate, not ECU identification.
    setLog('$sourceLabel: ${analysis.detectedId} · วิเคราะห์ไฟล์ในเครื่องเท่านั้น');
    notifyListeners();
  }

  Future<void> flashRom() async {
    isConnected = false;
    setLog('ปิดการแฟลช ECU: ขั้นตอนเขียนและกู้คืนยังไม่ได้รับการยืนยัน');
  }
}

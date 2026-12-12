import 'package:flutter/material.dart';

class TunePanel extends StatelessWidget {
  const TunePanel({super.key});

  @override
  Widget build(BuildContext context) {
    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        const Text(
          'เครื่องมือปรับแต่ง BIN',
          style: TextStyle(color: Color(0xFF00ffff), fontWeight: FontWeight.bold, fontSize: 13),
        ),
        const SizedBox(height: 12),
        const Card(
          child: Padding(
            padding: EdgeInsets.all(16),
            child: Text(
              'ยังไม่รองรับการปรับแต่ง BIN · ไม่มี map definition, scaling, compatibility และ checksum rule ที่ยืนยันแล้วสำหรับ Flutter app นี้\n\nไม่มีการเปลี่ยนข้อมูลหรือแสดงผลว่าใช้ preset สำเร็จ',
              style: TextStyle(color: Color(0xFFfacc15), fontSize: 12, height: 1.5),
            ),
          ),
        ),
        const SizedBox(height: 12),
        const Wrap(
          spacing: 8,
          runSpacing: 8,
          children: [
            _DisabledTuneButton(label: 'RPM limiter (ยังไม่รองรับ)'),
            _DisabledTuneButton(label: 'Fuel (ยังไม่รองรับ)'),
            _DisabledTuneButton(label: 'Ignition (ยังไม่รองรับ)'),
            _DisabledTuneButton(label: 'E85 / O2 / Pop & Bangs (ยังไม่รองรับ)'),
          ],
        ),
      ],
    );
  }
}

class _DisabledTuneButton extends StatelessWidget {
  const _DisabledTuneButton({required this.label});

  final String label;

  @override
  Widget build(BuildContext context) => OutlinedButton(
        onPressed: null,
        child: Text(label),
      );
}

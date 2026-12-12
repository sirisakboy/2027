import 'package:flutter/material.dart';

class DtcPanel extends StatelessWidget {
  const DtcPanel({super.key});

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.all(16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          const Text(
            'DTC · การวินิจฉัย ECU',
            style: TextStyle(color: Color(0xFF00ffff), fontWeight: FontWeight.bold, fontSize: 13),
          ),
          const SizedBox(height: 12),
          const Card(
            child: Padding(
              padding: EdgeInsets.all(16),
              child: Text(
                'ยังไม่รองรับการอ่านหรือล้าง DTC · ไม่มี backend ที่สื่อสารกับ ECU ในแอป Flutter นี้\n\nไม่มีการแสดงรหัสจำลองหรือข้อความว่า ECU ถูกล้างแล้ว',
                style: TextStyle(color: Color(0xFFfacc15), fontSize: 12, height: 1.5),
              ),
            ),
          ),
          const SizedBox(height: 12),
          Row(
            children: [
              Expanded(
                child: ElevatedButton.icon(
                  onPressed: null,
                  icon: const Icon(Icons.refresh),
                  label: const Text('อ่าน DTC (ยังไม่รองรับ)'),
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: ElevatedButton.icon(
                  onPressed: null,
                  icon: const Icon(Icons.delete_sweep),
                  label: const Text('ล้าง DTC (ยังไม่รองรับ)'),
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }
}

import 'package:flutter/material.dart';

class DashboardPanel extends StatelessWidget {
  const DashboardPanel({super.key});

  @override
  Widget build(BuildContext context) {
    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        Card(
          color: const Color(0xFF1a1010),
          shape: RoundedRectangleBorder(
            side: const BorderSide(color: Color(0xFF725b15)),
            borderRadius: BorderRadius.circular(8),
          ),
          child: const Padding(
            padding: EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  'โหมดแสดงผลเท่านั้น',
                  style: TextStyle(color: Color(0xFFfacc15), fontWeight: FontWeight.bold, fontSize: 14),
                ),
                SizedBox(height: 8),
                Text(
                  'Flutter app ยังไม่มี serial/K-Line backend ที่ตรวจสอบแล้ว จึงไม่สามารถเชื่อมต่อ อ่าน/เขียน ROM หรือยืนยันข้อมูล ECU ได้',
                  style: TextStyle(color: Color(0xFFa0d8ff), fontSize: 12, height: 1.5),
                ),
                SizedBox(height: 8),
                Text(
                  'Telemetry และความคืบหน้าแฟลชจะไม่แสดงค่าจำลอง',
                  style: TextStyle(color: Color(0xFFfacc15), fontSize: 11),
                ),
              ],
            ),
          ),
        ),
        const SizedBox(height: 12),
        SizedBox(
          height: 44,
          child: ElevatedButton.icon(
            onPressed: null,
            icon: const Icon(Icons.lock),
            label: const Text('แฟลช ECU (ยังไม่รองรับ)'),
          ),
        ),
      ],
    );
  }
}

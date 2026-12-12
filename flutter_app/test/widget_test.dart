import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:flutter_app/main.dart';

void main() {
  testWidgets('Flutter prototype does not claim a hardware connection or mock telemetry', (WidgetTester tester) async {
    tester.view.physicalSize = const Size(1280, 800);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(() {
      tester.view.resetPhysicalSize();
      tester.view.resetDevicePixelRatio();
    });

    await tester.pumpWidget(const RemapApp());

    expect(find.text('REMOTE REMAP V.5 (FLUTTER LINUX EDITION)'), findsOneWidget);
    expect(find.textContaining('serial backend'), findsOneWidget);
    expect(find.text('1450 RPM'), findsNothing);

    final connectButton = tester.widget<ElevatedButton>(
      find.widgetWithText(ElevatedButton, 'เชื่อมต่อยังไม่รองรับ'),
    );
    expect(connectButton.onPressed, isNull);

    final flashButton = tester.widget<ElevatedButton>(
      find.widgetWithText(ElevatedButton, 'แฟลช ECU (ยังไม่รองรับ)'),
    );
    expect(flashButton.onPressed, isNull);

    await tester.tap(find.widgetWithText(ElevatedButton, 'DTC'));
    await tester.pumpAndSettle();
    expect(find.text('P0115'), findsNothing);
    expect(find.text('P0120'), findsNothing);
  });
}

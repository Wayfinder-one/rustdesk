import 'dart:convert';

import 'package:flutter_hbb/web/web_terminal_launch.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  group('isWebTerminalEntryLink', () {
    test('recognizes terminal entry URLs and hashes', () {
      expect(
        isWebTerminalEntryLink(
          'http://127.0.0.1:8123/#/terminal/123456789?nonce=abc',
        ),
        isTrue,
      );
      expect(isWebTerminalEntryLink('https://host/app/#/terminal/123'), isTrue);
      expect(isWebTerminalEntryLink('#/terminal/123?nonce=abc'), isTrue);
      expect(isWebTerminalEntryLink('http://host/#/terminal'), isTrue);
    });

    test('leaves home page, file and terminal-admin links to their handlers',
        () {
      expect(isWebTerminalEntryLink('http://127.0.0.1:8123/'), isFalse);
      expect(isWebTerminalEntryLink('http://127.0.0.1:8123/#/'), isFalse);
      expect(isWebTerminalEntryLink('http://host/#/file/123'), isFalse);
      expect(
          isWebTerminalEntryLink('http://host/#/terminal-admin/123'), isFalse);
      expect(isWebTerminalEntryLink(''), isFalse);
    });
  });

  group('WebTerminalLaunch.tryParse', () {
    test('parses peer id and credentials handed over by the JS bootstrap', () {
      final launch = WebTerminalLaunch.tryParse(jsonEncode({
        'peerId': '123456789',
        'password': 'secret',
        'loginMethod': 'request-approval',
      }));
      expect(launch, isNotNull);
      expect(launch!.peerId, '123456789');
      expect(launch.password, 'secret');
      expect(launch.loginMethod, 'request-approval');
    });

    test('accepts empty credentials so Flutter can prompt for a password', () {
      final launch = WebTerminalLaunch.tryParse(jsonEncode({
        'peerId': '123',
        'password': '',
        'loginMethod': '',
      }));
      expect(launch, isNotNull);
      expect(launch!.peerId, '123');
      expect(launch.password, isEmpty);
      expect(launch.loginMethod, isEmpty);
    });

    test('rejects malformed payloads and missing peer ids', () {
      expect(WebTerminalLaunch.tryParse(null), isNull);
      expect(WebTerminalLaunch.tryParse(''), isNull);
      expect(WebTerminalLaunch.tryParse('not json'), isNull);
      expect(WebTerminalLaunch.tryParse('[]'), isNull);
      expect(WebTerminalLaunch.tryParse('{}'), isNull);
      expect(WebTerminalLaunch.tryParse('{"peerId":""}'), isNull);
      expect(WebTerminalLaunch.tryParse('{"peerId":123}'), isNull);
    });

    test('defaults non-string credential fields to empty strings', () {
      final launch = WebTerminalLaunch.tryParse(
          '{"peerId":"abc","password":1,"loginMethod":null}');
      expect(launch, isNotNull);
      expect(launch!.peerId, 'abc');
      expect(launch.password, isEmpty);
      expect(launch.loginMethod, isEmpty);
    });
  });
}

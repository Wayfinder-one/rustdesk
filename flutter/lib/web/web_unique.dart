import 'dart:async';
import 'dart:convert';
import 'dart:js' as js;

import 'package:flutter/foundation.dart';
import 'package:flutter_hbb/web/web_terminal_launch.dart';

Future<void> webselectFiles({required bool is_folder}) async {
  return Future(
      () => js.context.callMethod('setByName', ['select_files', is_folder]));
}

Future<void> webSendLocalFiles(
    {required int handleIndex,
    required int actId,
    required String path,
    required String to,
    required int fileNum,
    required bool includeHidden,
    required bool isRemote}) {
  return Future(() => js.context.callMethod('setByName', [
        'send_local_files',
        jsonEncode({
          'id': actId,
          'handle_index': handleIndex,
          'path': path,
          'to': to,
          'file_num': fileNum,
          'include_hidden': includeHidden,
          'is_remote': isRemote,
        })
      ]));
}

void webClipboardSendLocal() {
  js.context.callMethod('setByName', ['clipboard_send_local']);
}

void webClipboardCopyPending() {
  js.context.callMethod('setByName', ['clipboard_copy_pending']);
}

void webClipboardPasteLocal(
    {required bool ctrl, required bool shift, required bool command}) {
  js.context.callMethod('setByName', [
    'clipboard_paste_local',
    jsonEncode({
      'ctrl': ctrl ? 'true' : 'false',
      'shift': shift ? 'true' : 'false',
      'command': command ? 'true' : 'false',
    })
  ]);
}

void openWebTerminal(String peerId) {
  js.context.callMethod('setByName', ['open_terminal_page', peerId]);
}

/// Wait for the JS bootstrap to hand over this tab's terminal launch data.
///
/// Returns null when the current page is not a terminal entry or the bootstrap
/// is unavailable. An empty password means Flutter should prompt the user.
Future<WebTerminalLaunch?> waitForWebTerminalLaunch() {
  if (js.context['waitForWebTerminalLaunch'] == null) {
    return Future<WebTerminalLaunch?>.value(null);
  }
  final completer = Completer<WebTerminalLaunch?>();
  final callback = js.allowInterop((String payload) {
    if (completer.isCompleted) return;
    completer.complete(WebTerminalLaunch.tryParse(payload));
  });
  try {
    final waiting =
        js.context.callMethod('waitForWebTerminalLaunch', [callback]);
    if (waiting != true && !completer.isCompleted) {
      completer.complete(null);
    }
  } catch (error) {
    debugPrint('Failed to wait for web terminal launch: $error');
    if (!completer.isCompleted) {
      completer.complete(null);
    }
  }
  return completer.future;
}

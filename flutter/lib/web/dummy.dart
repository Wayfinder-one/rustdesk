import 'package:flutter_hbb/web/web_terminal_launch.dart';

Future<void> webselectFiles({required bool is_folder}) async {
  throw UnimplementedError("webselectFiles");
}

Future<void> webSendLocalFiles(
    {required int handleIndex,
    required int actId,
    required String path,
    required String to,
    required int fileNum,
    required bool includeHidden,
    required bool isRemote}) {
  throw UnimplementedError("webSendLocalFiles");
}

Future<void> loadLocalTerminalFontIfNeeded() async {}

void webClipboardSendLocal() {
  throw UnimplementedError("webClipboardSendLocal");
}

void webClipboardCopyPending() {
  throw UnimplementedError("webClipboardCopyPending");
}

void webClipboardPasteLocal(
    {required bool ctrl, required bool shift, required bool command}) {
  throw UnimplementedError("webClipboardPasteLocal");
}

void openWebTerminal(String peerId) {
  throw UnimplementedError("openWebTerminal");
}

Future<WebTerminalLaunch?> waitForWebTerminalLaunch() async => null;

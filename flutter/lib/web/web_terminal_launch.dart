import 'dart:convert';

/// Whether [link] targets the `#/terminal/<peerId>` entry route.
///
/// Those routes are started by the JS bootstrap handshake so credentials can
/// arrive through postMessage. Legacy deep-link handling must leave them to
/// that hook instead of connecting with an empty URL password.
bool isWebTerminalEntryLink(String link) {
  if (link.isEmpty) return false;
  String? fragment;
  try {
    fragment = Uri.parse(link).fragment;
  } catch (_) {
    fragment = null;
  }
  if (fragment == '/terminal' ||
      (fragment?.startsWith('/terminal/') ?? false)) {
    return true;
  }
  return link.contains('#/terminal/');
}

/// In-memory launch data for a terminal tab opened from a remote desktop tab.
///
/// Credentials are received over a validated same-origin postMessage handshake
/// and passed to the existing Flutter terminal page; they are never persisted.
class WebTerminalLaunch {
  const WebTerminalLaunch({
    required this.peerId,
    required this.password,
    required this.loginMethod,
  });

  final String peerId;
  final String password;
  final String loginMethod;

  static WebTerminalLaunch? tryParse(String? payload) {
    if (payload == null || payload.isEmpty) return null;
    try {
      final decoded = jsonDecode(payload);
      if (decoded is! Map) return null;
      final peerId = decoded['peerId'];
      if (peerId is! String || peerId.isEmpty) return null;
      final password = decoded['password'];
      final loginMethod = decoded['loginMethod'];
      return WebTerminalLaunch(
        peerId: peerId,
        password: password is String ? password : '',
        loginMethod: loginMethod is String ? loginMethod : '',
      );
    } catch (_) {
      return null;
    }
  }
}

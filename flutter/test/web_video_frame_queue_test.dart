import 'dart:async';

import 'package:flutter_hbb/models/web_video_frame_queue.dart';
import 'package:flutter_test/flutter_test.dart';

class _FakeFrame {
  _FakeFrame(this.name);

  final String name;
  bool closed = false;
}

class _FakeImage {
  _FakeImage(this.name);

  final String name;
  bool disposed = false;
}

class _QueueFixture {
  _QueueFixture(Future<_FakeImage> Function(_FakeFrame frame) importFrame) {
    queue = WebVideoFrameQueue<_FakeFrame, _FakeImage>(
      importFrame: importFrame,
      closeFrame: (frame) => frame.closed = true,
      disposeImage: (image) => image.disposed = true,
      onImportError: (error, stackTrace) =>
          importErrors.add((error, stackTrace)),
      onCallbackError: (error, stackTrace) =>
          callbackErrors.add((error, stackTrace)),
    );
  }

  late final WebVideoFrameQueue<_FakeFrame, _FakeImage> queue;
  final List<(Object, StackTrace)> importErrors = [];
  final List<(Object, StackTrace)> callbackErrors = [];
}

void main() {
  test('a newer frame replaces and closes pending frames on the same display',
      () async {
    final first = _FakeFrame('first');
    final second = _FakeFrame('second');
    final third = _FakeFrame('third');
    final import = Completer<_FakeImage>();
    final fixture = _QueueFixture((_) => import.future);
    final delivered = <_FakeImage>[];

    fixture.queue.beginSession((display, image, isCurrent) async {
      delivered.add(image);
    });
    fixture.queue.submit(0, first);
    fixture.queue.submit(0, second);
    fixture.queue.submit(0, third);

    expect(first.closed, isTrue);
    expect(second.closed, isTrue);
    expect(third.closed, isFalse);

    final image = _FakeImage('third');
    import.complete(image);
    await pumpEventQueue();

    expect(third.closed, isTrue);
    expect(delivered, [image]);
    expect(image.disposed, isFalse);
    fixture.queue.endSession();
  });

  test('frames on different displays are queued and delivered independently',
      () async {
    final imports = <Completer<_FakeImage>>[];
    final fixture = _QueueFixture((_) {
      final import = Completer<_FakeImage>();
      imports.add(import);
      return import.future;
    });
    final delivered = <_FakeImage>[];
    fixture.queue.beginSession((display, image, isCurrent) async {
      delivered.add(image);
    });

    final frame0 = _FakeFrame('display 0');
    final stale1 = _FakeFrame('display 1 stale');
    final frame1 = _FakeFrame('display 1 latest');
    fixture.queue.submit(0, frame0);
    fixture.queue.submit(1, stale1);
    await pumpEventQueue();
    expect(imports, hasLength(1));

    fixture.queue.submit(1, frame1);
    expect(stale1.closed, isTrue);
    expect(frame1.closed, isFalse);

    final image0 = _FakeImage('image 0');
    imports[0].complete(image0);
    await pumpEventQueue();
    expect(delivered, [image0]);

    expect(imports, hasLength(2));
    final image1 = _FakeImage('image 1');
    imports[1].complete(image1);
    await pumpEventQueue();

    expect(frame0.closed, isTrue);
    expect(frame1.closed, isTrue);
    expect(delivered, [image0, image1]);
    expect(image0.disposed, isFalse);
    expect(image1.disposed, isFalse);
    fixture.queue.endSession();
  });

  test('ending a session closes queued frames and disposes an in-flight import',
      () async {
    final imports = <Completer<_FakeImage>>[];
    final fixture = _QueueFixture((_) {
      final import = Completer<_FakeImage>();
      imports.add(import);
      return import.future;
    });
    final delivered = <_FakeImage>[];
    fixture.queue.beginSession((display, image, isCurrent) async {
      delivered.add(image);
    });

    final inFlight = _FakeFrame('in flight');
    final queued = _FakeFrame('queued');
    fixture.queue.submit(0, inFlight);
    await pumpEventQueue();
    fixture.queue.submit(1, queued);
    expect(queued.closed, isFalse);

    fixture.queue.endSession();
    expect(queued.closed, isTrue);
    expect(inFlight.closed, isFalse);

    final image = _FakeImage('stale image');
    imports.single.complete(image);
    await pumpEventQueue();

    expect(inFlight.closed, isTrue);
    expect(image.disposed, isTrue);
    expect(delivered, isEmpty);
    expect(imports, hasLength(1));
    expect(fixture.importErrors, isEmpty);

    final afterEnd = _FakeFrame('after end');
    expect(fixture.queue.submit(0, afterEnd), isFalse);
    expect(afterEnd.closed, isTrue);
    expect(imports, hasLength(1));
  });

  test('a new session isolates the old generation and closes its queued frames',
      () async {
    final imports = <Completer<_FakeImage>>[];
    final fixture = _QueueFixture((_) {
      final import = Completer<_FakeImage>();
      imports.add(import);
      return import.future;
    });
    final delivered = <_FakeImage>[];
    final validators = <VideoSessionValidator>[];

    Future<void> callback(
        int display, _FakeImage image, VideoSessionValidator isCurrent) async {
      delivered.add(image);
      validators.add(isCurrent);
    }

    fixture.queue.beginSession(callback);
    final oldInFlight = _FakeFrame('old in flight');
    final oldQueued = _FakeFrame('old queued');
    fixture.queue.submit(0, oldInFlight);
    await pumpEventQueue();
    fixture.queue.submit(1, oldQueued);

    // Reusing the same callback still starts a new generation.
    fixture.queue.beginSession(callback);
    expect(oldQueued.closed, isTrue);

    final oldImage = _FakeImage('old image');
    imports.single.complete(oldImage);
    await pumpEventQueue();
    expect(oldInFlight.closed, isTrue);
    expect(oldImage.disposed, isTrue);
    expect(delivered, isEmpty);
    expect(validators, isEmpty);

    final fresh = _FakeFrame('fresh');
    fixture.queue.submit(0, fresh);
    await pumpEventQueue();
    expect(imports, hasLength(2));
    final freshImage = _FakeImage('fresh image');
    imports[1].complete(freshImage);
    await pumpEventQueue();

    expect(fresh.closed, isTrue);
    expect(delivered, [freshImage]);
    expect(freshImage.disposed, isFalse);
    expect(validators, hasLength(1));
    expect(validators.single(), isTrue);

    fixture.queue.endSession();
    expect(validators.single(), isFalse);
    // A delivered image belongs to the callback, not the queue.
    expect(freshImage.disposed, isFalse);
  });

  test('a stale import failure does not disable or report on the new session',
      () async {
    final imports = <Completer<_FakeImage>>[];
    final fixture = _QueueFixture((_) {
      final import = Completer<_FakeImage>();
      imports.add(import);
      return import.future;
    });
    final delivered = <_FakeImage>[];
    fixture.queue.beginSession((display, image, isCurrent) async {
      delivered.add(image);
    });

    final old = _FakeFrame('old');
    fixture.queue.submit(0, old);
    await pumpEventQueue();
    fixture.queue.beginSession((display, image, isCurrent) async {
      delivered.add(image);
    });

    final error = StateError('stale decoder failure');
    imports.single.completeError(error);
    await pumpEventQueue();

    expect(old.closed, isTrue);
    expect(fixture.importErrors, isEmpty);
    expect(fixture.queue.isEnabled, isTrue);
    expect(delivered, isEmpty);

    final frame = _FakeFrame('new');
    fixture.queue.submit(0, frame);
    await pumpEventQueue();
    expect(imports, hasLength(2));
    final image = _FakeImage('new image');
    imports[1].complete(image);
    await pumpEventQueue();

    expect(delivered, [image]);
    fixture.queue.endSession();
  });

  test(
      'an import failure closes frames, disables the queue and reports the error',
      () async {
    final error = StateError('decode failed');
    final bad = _FakeFrame('bad');
    final queued = _FakeFrame('queued');
    final fresh = _FakeFrame('fresh');
    final freshImage = _FakeImage('fresh image');
    final imported = <_FakeFrame>[];
    final fixture = _QueueFixture((frame) async {
      imported.add(frame);
      if (identical(frame, bad)) throw error;
      return freshImage;
    });
    final delivered = <_FakeImage>[];

    fixture.queue.beginSession((display, image, isCurrent) async {
      delivered.add(image);
    });
    expect(fixture.queue.submit(0, bad), isTrue);
    expect(fixture.queue.submit(1, queued), isTrue);
    await pumpEventQueue();

    expect(imported, [bad]);
    expect(bad.closed, isTrue);
    expect(queued.closed, isTrue);
    expect(delivered, isEmpty);
    expect(fixture.queue.isEnabled, isFalse);
    expect(fixture.importErrors, hasLength(1));
    expect(fixture.importErrors.single.$1, same(error));

    final rejected = _FakeFrame('rejected');
    expect(fixture.queue.submit(0, rejected), isFalse);
    expect(rejected.closed, isTrue);
    expect(imported, [bad]);

    fixture.queue.beginSession((display, image, isCurrent) async {
      delivered.add(image);
    });
    expect(fixture.queue.isEnabled, isTrue);
    expect(fixture.queue.submit(0, fresh), isTrue);
    await pumpEventQueue();

    expect(imported, [bad, fresh]);
    expect(delivered, [freshImage]);
    expect(freshImage.disposed, isFalse);
    fixture.queue.endSession();
  });

  test(
      'a callback failure disposes the image and reports the error without stopping the queue',
      () async {
    final error = StateError('handler failed');
    final first = _FakeFrame('first');
    final second = _FakeFrame('second');
    final firstImage = _FakeImage('first image');
    final secondImage = _FakeImage('second image');
    final fixture = _QueueFixture(
        (frame) async => identical(frame, first) ? firstImage : secondImage);
    final delivered = <_FakeImage>[];

    fixture.queue.beginSession((display, image, isCurrent) async {
      if (identical(image, firstImage)) throw error;
      delivered.add(image);
    });
    fixture.queue.submit(0, first);
    fixture.queue.submit(1, second);
    await pumpEventQueue();

    expect(first.closed, isTrue);
    expect(firstImage.disposed, isTrue);
    expect(fixture.callbackErrors, hasLength(1));
    expect(fixture.callbackErrors.single.$1, same(error));
    expect(fixture.queue.isEnabled, isTrue);

    expect(second.closed, isTrue);
    expect(secondImage.disposed, isFalse);
    expect(delivered, [secondImage]);
    fixture.queue.endSession();
  });

  test('frames submitted without an active session are rejected and closed',
      () async {
    final imported = <_FakeFrame>[];
    final fixture = _QueueFixture((frame) async {
      imported.add(frame);
      return _FakeImage(frame.name);
    });

    final beforeBegin = _FakeFrame('before begin');
    expect(fixture.queue.submit(0, beforeBegin), isFalse);
    expect(beforeBegin.closed, isTrue);

    final delivered = <_FakeImage>[];
    fixture.queue.beginSession((display, image, isCurrent) async {
      delivered.add(image);
    });
    final live = _FakeFrame('live');
    expect(fixture.queue.submit(0, live), isTrue);
    await pumpEventQueue();
    expect(delivered, hasLength(1));
    expect(imported, [live]);

    fixture.queue.endSession();
    final afterEnd = _FakeFrame('after end');
    expect(fixture.queue.submit(0, afterEnd), isFalse);
    expect(afterEnd.closed, isTrue);
    expect(imported, [live]);
  });
}

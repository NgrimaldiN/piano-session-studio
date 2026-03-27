const test = require("node:test");
const assert = require("node:assert/strict");

const viewerCore = require("../piano_session_studio/viewer_assets/viewer_core.js");

test("midiToNoteName supports English and French labels", () => {
  assert.equal(viewerCore.midiToNoteName(60, "english"), "C4");
  assert.equal(viewerCore.midiToNoteName(60, "french"), "Do4");
  assert.equal(viewerCore.midiToNoteName(62, "french"), "Ré4");
});

test("computePlaybackDuration scales with playback rate", () => {
  const note = { end: 4 };
  assert.equal(viewerCore.computePlaybackDuration(note, 2, 1), 2);
  assert.equal(viewerCore.computePlaybackDuration(note, 2, 2), 1);
  assert.equal(viewerCore.computePlaybackDuration(note, 2, 0.5), 4);
});

test("buildScoreSystems separates treble and bass notes across systems", () => {
  const model = viewerCore.buildScoreSystems(
    [
      { start: 0.0, end: 0.8, pitch: 72, velocity: 100 },
      { start: 0.5, end: 1.1, pitch: 48, velocity: 88 },
      { start: 6.2, end: 6.8, pitch: 76, velocity: 92 },
    ],
    { duration: 7.0, systemDuration: 4.0 },
  );

  assert.equal(model.length, 2);
  assert.deepEqual(model[0].trebleNotes.map((note) => note.pitch), [72]);
  assert.deepEqual(model[0].bassNotes.map((note) => note.pitch), [48]);
  assert.deepEqual(model[1].trebleNotes.map((note) => note.pitch), [76]);
});

test("resolvePlaybackAction rewinds ended playback before starting again", () => {
  assert.deepEqual(
    viewerCore.resolvePlaybackAction(
      { playhead: 8.0, duration: 8.0, isPlaying: false },
      "toggle",
    ),
    { playhead: 0, shouldPlay: true },
  );
});

test("resolvePlaybackAction treats replay as rewind-and-play", () => {
  assert.deepEqual(
    viewerCore.resolvePlaybackAction(
      { playhead: 1.4, duration: 8.0, isPlaying: false },
      "restart",
    ),
    { playhead: 0, shouldPlay: true },
  );
});

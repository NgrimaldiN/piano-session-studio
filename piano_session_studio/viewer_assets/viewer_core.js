(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
    return;
  }

  root.PianoViewerCore = factory();
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const ENGLISH_NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
  const FRENCH_NOTE_NAMES = ["Do", "Do#", "Ré", "Ré#", "Mi", "Fa", "Fa#", "Sol", "Sol#", "La", "La#", "Si"];
  const NATURAL_STEP_BY_PITCH_CLASS = [0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6];
  const SHARP_PITCH_CLASSES = new Set([1, 3, 6, 8, 10]);

  function clamp(value, min, max) {
    return Math.min(Math.max(value, min), max);
  }

  function normaliseLocale(locale) {
    return locale === "french" ? "french" : "english";
  }

  function noteNamesForLocale(locale) {
    return normaliseLocale(locale) === "french" ? FRENCH_NOTE_NAMES : ENGLISH_NOTE_NAMES;
  }

  function midiToNoteName(pitch, locale) {
    const names = noteNamesForLocale(locale);
    const octave = Math.floor(pitch / 12) - 1;
    return `${names[pitch % 12]}${octave}`;
  }

  function formatPitchRange(range, locale) {
    if (!range || typeof range.min !== "number" || typeof range.max !== "number") {
      return "";
    }

    return `${midiToNoteName(range.min, locale)}-${midiToNoteName(range.max, locale)}`;
  }

  function clampPlaybackRate(rate) {
    if (!Number.isFinite(rate)) {
      return 1;
    }
    return clamp(rate, 0.5, 2);
  }

  function computePlaybackDuration(note, playhead, playbackRate) {
    const rate = clampPlaybackRate(playbackRate);
    const remainingScoreDuration = Math.max((Number(note.end) || 0) - (Number(playhead) || 0), 0);
    return Math.max(remainingScoreDuration / rate, 0.04);
  }

  function isSharpPitch(pitch) {
    return SHARP_PITCH_CLASSES.has(pitch % 12);
  }

  function pitchToStaffStep(pitch) {
    const octave = Math.floor(pitch / 12) - 1;
    return octave * 7 + NATURAL_STEP_BY_PITCH_CLASS[pitch % 12];
  }

  function chooseStaffForPitch(pitch, splitPitch) {
    return pitch >= splitPitch ? "treble" : "bass";
  }

  function chooseSystemDuration(duration) {
    if (!Number.isFinite(duration) || duration <= 0) {
      return 6;
    }

    if (duration <= 8) {
      return 4;
    }

    if (duration <= 18) {
      return 5;
    }

    if (duration <= 36) {
      return 6;
    }

    return 8;
  }

  function buildScoreSystems(notes, options) {
    const resolvedOptions = options || {};
    const splitPitch = Number.isFinite(resolvedOptions.splitPitch) ? resolvedOptions.splitPitch : 60;
    const rawDuration = Number.isFinite(resolvedOptions.duration) ? resolvedOptions.duration : 0;
    const inferredDuration = notes.reduce((maxEnd, note) => Math.max(maxEnd, Number(note.end) || 0), rawDuration);
    const systemDuration = Number.isFinite(resolvedOptions.systemDuration)
      ? Math.max(Number(resolvedOptions.systemDuration), 2)
      : chooseSystemDuration(inferredDuration);
    const totalDuration = inferredDuration > 0 ? inferredDuration : systemDuration;
    const systemCount = Math.max(1, Math.ceil(totalDuration / systemDuration));
    const systems = Array.from({ length: systemCount }, (_, index) => {
      const start = index * systemDuration;
      const end = Math.min(totalDuration, start + systemDuration);
      return {
        index,
        start,
        end,
        duration: Math.max(end - start, totalDuration > 0 ? 0.001 : systemDuration),
        trebleNotes: [],
        bassNotes: [],
      };
    });

    for (const note of notes) {
      const start = Math.max(Number(note.start) || 0, 0);
      const end = Math.max(Number(note.end) || start, start);
      const systemIndex = clamp(Math.floor(start / systemDuration), 0, systems.length - 1);
      const system = systems[systemIndex];
      const localDuration = Math.max(system.duration, 0.001);
      const relativeStart = clamp((start - system.start) / localDuration, 0, 1);
      const relativeDuration = clamp((end - start) / localDuration, 0.02, 1);
      const staff = chooseStaffForPitch(Number(note.pitch) || 0, splitPitch);

      system[`${staff}Notes`].push({
        ...note,
        end,
        relativeStart,
        relativeDuration,
        staff,
        accidental: isSharpPitch(Number(note.pitch) || 0) ? "#" : "",
        staffStep: pitchToStaffStep(Number(note.pitch) || 0),
      });
    }

    return systems;
  }

  function resolvePlaybackAction(playbackState, action) {
    const duration = Math.max(Number(playbackState.duration) || 0, 0);
    const playhead = clamp(Number(playbackState.playhead) || 0, 0, duration);
    const isPlaying = Boolean(playbackState.isPlaying);
    const isAtEnd = duration > 0 && playhead >= duration - 0.0005;

    if (action === "restart") {
      return {
        playhead: 0,
        shouldPlay: duration > 0,
      };
    }

    if (action === "toggle") {
      if (isPlaying) {
        return {
          playhead,
          shouldPlay: false,
        };
      }

      return {
        playhead: isAtEnd ? 0 : playhead,
        shouldPlay: duration > 0,
      };
    }

    return {
      playhead,
      shouldPlay: isPlaying,
    };
  }

  return {
    buildScoreSystems,
    clampPlaybackRate,
    computePlaybackDuration,
    formatPitchRange,
    midiToNoteName,
    normaliseLocale,
    pitchToStaffStep,
    resolvePlaybackAction,
  };
});

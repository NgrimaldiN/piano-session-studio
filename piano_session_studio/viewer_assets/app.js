const viewerCore = window.PianoViewerCore;

const MIDI_START = 21;
const MIDI_END = 108;
const LEAD_TIME_SECONDS = 6.5;
const BLACK_KEY_WIDTH_UNITS = 0.62;
const SCORE_WIDTH = 1080;
const SCORE_HEIGHT = 252;
const SCORE_LEFT_MARGIN = 96;
const SCORE_RIGHT_MARGIN = 28;
const SCORE_LINE_GAP = 12;
const SCORE_TREBLE_TOP = 42;
const SCORE_BASS_TOP = 152;

const STAFF_LAYOUT = viewerCore
  ? {
      treble: {
        label: "Treble",
        top: SCORE_TREBLE_TOP,
        bottom: SCORE_TREBLE_TOP + SCORE_LINE_GAP * 4,
        bottomLineStep: viewerCore.pitchToStaffStep(64),
        topLineStep: viewerCore.pitchToStaffStep(77),
      },
      bass: {
        label: "Bass",
        top: SCORE_BASS_TOP,
        bottom: SCORE_BASS_TOP + SCORE_LINE_GAP * 4,
        bottomLineStep: viewerCore.pitchToStaffStep(43),
        topLineStep: viewerCore.pitchToStaffStep(57),
      },
    }
  : {};

const dom = {
  title: document.getElementById("session-title"),
  summary: document.getElementById("session-summary"),
  duration: document.getElementById("duration-stat"),
  noteCount: document.getElementById("note-count-stat"),
  range: document.getElementById("range-stat"),
  playPause: document.getElementById("play-pause-button"),
  restart: document.getElementById("restart-button"),
  mute: document.getElementById("mute-button"),
  speedSelect: document.getElementById("speed-select"),
  noteLanguageSelect: document.getElementById("note-language-select"),
  slider: document.getElementById("playhead-slider"),
  currentTime: document.getElementById("current-time"),
  totalTime: document.getElementById("total-time"),
  keyboard: document.getElementById("keyboard"),
  canvas: document.getElementById("visualizer-canvas"),
  empty: document.getElementById("empty-state"),
  scoreSheet: document.getElementById("score-sheet"),
  scoreSummary: document.getElementById("score-summary"),
};

const state = {
  data: null,
  isPlaying: false,
  isMuted: false,
  playhead: 0,
  playbackRate: 1,
  noteLanguage: "english",
  nextNoteIndex: 0,
  lastFrameTime: 0,
  audioContext: null,
  activeVoices: new Map(),
  layout: [],
  layoutByPitch: new Map(),
  keyElements: new Map(),
  scoreSystems: [],
  sampleBuffers: new Map(),
  sampleLoadPromise: null,
  sampleLibraryReady: false,
};

function isWhiteKey(pitch) {
  return ![1, 3, 6, 8, 10].includes(pitch % 12);
}

function midiToNoteName(pitch) {
  return viewerCore.midiToNoteName(pitch, state.noteLanguage);
}

function midiToFrequency(pitch) {
  return 440 * Math.pow(2, (pitch - 69) / 12);
}

function formatSeconds(value) {
  return `${value.toFixed(2)}s`;
}

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

function colorForPitch(pitch, velocity) {
  const spread = (pitch - MIDI_START) / (MIDI_END - MIDI_START);
  const hue = 26 + spread * 122;
  const lightness = 44 + (velocity / 127) * 16;
  return `hsl(${hue} 74% ${lightness}%)`;
}

function createKeyboardLayout() {
  const layout = [];
  let whiteIndex = 0;
  for (let pitch = MIDI_START; pitch <= MIDI_END; pitch += 1) {
    if (isWhiteKey(pitch)) {
      layout.push({ pitch, isWhite: true, xUnits: whiteIndex, widthUnits: 1 });
      whiteIndex += 1;
    } else {
      layout.push({
        pitch,
        isWhite: false,
        xUnits: whiteIndex - BLACK_KEY_WIDTH_UNITS / 2,
        widthUnits: BLACK_KEY_WIDTH_UNITS,
      });
    }
  }
  return { layout, totalWhiteKeys: whiteIndex };
}

function setKeyLabel(element, pitch) {
  const label = element.querySelector(".key-label");
  if (!label) {
    return;
  }
  label.textContent = midiToNoteName(pitch);
}

function buildKeyboard() {
  const { layout, totalWhiteKeys } = createKeyboardLayout();
  state.layout = layout.map((entry) => ({
    ...entry,
    left: (entry.xUnits / totalWhiteKeys) * 100,
    width: (entry.widthUnits / totalWhiteKeys) * 100,
  }));
  state.layoutByPitch = new Map(state.layout.map((entry) => [entry.pitch, entry]));
  state.keyElements = new Map();

  dom.keyboard.innerHTML = "";
  const whiteKeys = state.layout.filter((key) => key.isWhite);
  const blackKeys = state.layout.filter((key) => !key.isWhite);

  for (const key of [...whiteKeys, ...blackKeys]) {
    const element = document.createElement("div");
    element.className = `key ${key.isWhite ? "white" : "black"}`;
    element.style.left = `${key.left}%`;
    element.style.width = `${key.width}%`;
    element.dataset.pitch = String(key.pitch);

    if ([21, 60, 72, 84, 96, 108].includes(key.pitch) || key.pitch % 12 === 0) {
      const label = document.createElement("span");
      label.className = "key-label";
      label.textContent = midiToNoteName(key.pitch);
      element.appendChild(label);
    }

    dom.keyboard.appendChild(element);
    state.keyElements.set(key.pitch, element);
  }
}

function refreshKeyboardLabels() {
  for (const [pitch, element] of state.keyElements.entries()) {
    setKeyLabel(element, pitch);
  }
}

async function loadSessionData() {
  const inlinePayload = document.getElementById("session-data");
  if (inlinePayload && inlinePayload.textContent && inlinePayload.textContent.trim()) {
    return JSON.parse(inlinePayload.textContent);
  }

  if (window.PIANO_SESSION_DATA) {
    return window.PIANO_SESSION_DATA;
  }

  const response = await fetch("session-data.json");
  if (!response.ok) {
    throw new Error(`Unable to load session-data.json (${response.status})`);
  }
  return response.json();
}

function ensureAudioContext() {
  const AudioContextCtor = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextCtor) {
    throw new Error("This browser does not support Web Audio.");
  }

  if (!state.audioContext) {
    state.audioContext = new AudioContextCtor();
  }
  return state.audioContext.resume();
}

function getSampleManifestEntries() {
  if (!state.data || !state.data.sampleLibrary || !state.data.sampleLibrary.enabled) {
    return [];
  }

  const entries = new Map();
  for (const note of state.data.notes) {
    for (const sampleKey of ["sample", "harmonicSample"]) {
      const sample = note[sampleKey];
      if (!sample || !sample.fileName || !sample.path) {
        continue;
      }
      entries.set(sample.fileName, sample);
    }
  }

  return [...entries.values()];
}

async function loadSampleBuffer(sample) {
  if (!sample || !sample.fileName || !sample.path) {
    return null;
  }

  if (state.sampleBuffers.has(sample.fileName)) {
    return state.sampleBuffers.get(sample.fileName);
  }

  const audioElement = new Audio(sample.path);
  audioElement.preload = "auto";
  audioElement.load();
  state.sampleBuffers.set(sample.fileName, audioElement);
  return audioElement;
}

async function preloadSampleLibrary() {
  if (!state.data || !state.data.sampleLibrary || !state.data.sampleLibrary.enabled) {
    state.sampleLibraryReady = false;
    return false;
  }

  if (state.sampleLibraryReady) {
    return true;
  }

  if (!state.audioContext) {
    // Sampled playback can still work without Web Audio, so keep going.
  }

  if (!state.sampleLoadPromise) {
    const entries = getSampleManifestEntries();
    state.sampleLoadPromise = Promise.all(entries.map((sample) => loadSampleBuffer(sample)))
      .then(() => {
        state.sampleLibraryReady = true;
        return true;
      })
      .catch((error) => {
        console.warn("sample library load warning", error);
        state.sampleLibraryReady = false;
        return false;
      });
  }

  return state.sampleLoadPromise;
}

function stopVoice(noteId) {
  const voice = state.activeVoices.get(noteId);
  if (!voice) {
    return;
  }

  if (voice.stopTimer) {
    window.clearTimeout(voice.stopTimer);
  }
  if (voice.cleanupTimer) {
    window.clearTimeout(voice.cleanupTimer);
  }

  if (voice.audioElements) {
    for (const element of voice.audioElements) {
      try {
        element.pause();
        element.currentTime = 0;
      } catch (error) {
        console.warn("audio element stop warning", error);
      }
    }
  }

  const now = state.audioContext ? state.audioContext.currentTime : 0;
  if (voice.masterGain && voice.masterGain.gain) {
    voice.masterGain.gain.cancelScheduledValues(now);
    voice.masterGain.gain.setTargetAtTime(0.0001, now, 0.03);
  }

  for (const source of voice.sources || voice.oscillators || []) {
    try {
      source.stop(now + 0.08);
    } catch (error) {
      console.warn("voice stop warning", error);
    }
  }

  state.activeVoices.delete(noteId);
}

function stopAllVoices() {
  for (const noteId of [...state.activeVoices.keys()]) {
    stopVoice(noteId);
  }
}

function playAuxiliarySample(sample, volume, playbackRate) {
  if (state.isMuted || !state.sampleLibraryReady || !sample) {
    return null;
  }

  const samplePrototype = state.sampleBuffers.get(sample.fileName);
  if (!samplePrototype) {
    return null;
  }

  const audioElement = new Audio(samplePrototype.src || sample.path);
  audioElement.preload = "auto";
  audioElement.volume = clamp(volume, 0, 1);
  audioElement.playbackRate = playbackRate || sample.playbackRate || 1;
  audioElement.preservesPitch = false;
  audioElement.play().catch((error) => {
    console.warn("auxiliary sample playback warning", error);
  });
  return audioElement;
}

function releaseSampledVoice(noteId, note) {
  const voice = state.activeVoices.get(noteId);
  if (!voice || voice.kind !== "sample" || voice.released) {
    return;
  }

  voice.released = true;

  const tailElements = [];
  const harmonicTailVolume = clamp(0.035 + (note.velocity / 127) * 0.05, 0.035, 0.11);

  const harmonicElement = playAuxiliarySample(
    note.harmonicSample,
    harmonicTailVolume,
    note.harmonicSample ? note.harmonicSample.playbackRate : 1,
  );
  if (harmonicElement) {
    tailElements.push(harmonicElement);
  }

  if (tailElements.length) {
    voice.audioElements.push(...tailElements);
  }

  voice.cleanupTimer = window.setTimeout(() => {
    stopVoice(noteId);
  }, 900);
}

function startSampledVoice(note) {
  if (state.isMuted || !state.sampleLibraryReady || !note.sample) {
    return false;
  }

  const samplePrototype = state.sampleBuffers.get(note.sample.fileName);
  if (!samplePrototype) {
    return false;
  }

  const remainingDuration = viewerCore.computePlaybackDuration(note, state.playhead, state.playbackRate);
  if (remainingDuration <= 0) {
    return false;
  }

  stopVoice(note.id);

  const audioElement = new Audio(samplePrototype.src || note.sample.path);
  audioElement.preload = "auto";
  audioElement.volume = clamp(0.35 + (note.velocity / 127) * 0.55, 0, 1);
  audioElement.playbackRate = note.sample.playbackRate || 1;
  audioElement.preservesPitch = false;
  const releaseExtensionSeconds = 0.45 + (note.velocity / 127) * 0.25;

  const stopTimer = window.setTimeout(() => {
    audioElement.pause();
    audioElement.currentTime = 0;
  }, Math.max((remainingDuration + releaseExtensionSeconds) * 1000, 160));

  audioElement.play().catch((error) => {
    console.warn("sample playback warning", error);
  });

  state.activeVoices.set(note.id, {
    kind: "sample",
    note,
    released: false,
    audioElements: [audioElement],
    stopTimer,
    masterGain: {
      gain: {
        cancelScheduledValues() {},
        setTargetAtTime() {},
      },
    },
  });
  return true;
}

function startVoice(note, fromSeek = false) {
  if (!state.audioContext || state.isMuted) {
    return;
  }

  if (startSampledVoice(note)) {
    return;
  }

  const remainingDuration = viewerCore.computePlaybackDuration(note, state.playhead, state.playbackRate);
  if (remainingDuration <= 0) {
    return;
  }

  stopVoice(note.id);

  const context = state.audioContext;
  const now = context.currentTime;
  const filter = context.createBiquadFilter();
  const masterGain = context.createGain();
  const oscillators = [];
  const harmonics = [
    { type: "triangle", ratio: 1, level: 1.0, detune: fromSeek ? -3 : -1 },
    { type: "sine", ratio: 2, level: 0.28, detune: 2 },
    { type: "sine", ratio: 3, level: 0.12, detune: 5 },
  ];

  filter.type = "lowpass";
  filter.Q.value = 0.9;
  filter.frequency.setValueAtTime(2600 + note.velocity * 20, now);
  filter.frequency.exponentialRampToValueAtTime(
    Math.max(700 + note.velocity * 8, 320),
    now + Math.min(remainingDuration, 0.7),
  );

  const peakGain = 0.03 + (note.velocity / 127) * 0.055;
  masterGain.gain.setValueAtTime(0.0001, now);
  masterGain.gain.exponentialRampToValueAtTime(peakGain, now + (fromSeek ? 0.005 : 0.014));
  masterGain.gain.exponentialRampToValueAtTime(
    Math.max(peakGain * 0.45, 0.008),
    now + Math.min(remainingDuration * 0.35, 0.16),
  );
  masterGain.gain.exponentialRampToValueAtTime(0.0001, now + remainingDuration + 0.08);

  filter.connect(masterGain);

  let destinationNode = context.destination;
  let panner = null;
  if (typeof context.createStereoPanner === "function") {
    panner = context.createStereoPanner();
    panner.pan.value = clamp((note.pitch - 64) / 30, -0.45, 0.45);
    masterGain.connect(panner);
    panner.connect(context.destination);
    destinationNode = panner;
  } else {
    masterGain.connect(context.destination);
  }

  for (const harmonic of harmonics) {
    const oscillator = context.createOscillator();
    const harmonicGain = context.createGain();

    oscillator.type = harmonic.type;
    oscillator.frequency.value = midiToFrequency(note.pitch) * harmonic.ratio;
    oscillator.detune.value = harmonic.detune;

    harmonicGain.gain.value = harmonic.level;
    oscillator.connect(harmonicGain);
    harmonicGain.connect(filter);
    oscillator.start(now);
    oscillator.stop(now + remainingDuration + 0.1);
    oscillators.push(oscillator);
  }

  state.activeVoices.set(note.id, {
    kind: "synth",
    note,
    sources: oscillators,
    oscillators,
    filter,
    masterGain,
    panner,
    destinationNode,
  });
}

function findNextNoteIndex(playhead) {
  const nextIndex = state.data.notes.findIndex((note) => note.start > playhead + 0.0005);
  return nextIndex === -1 ? state.data.notes.length : nextIndex;
}

function getActiveNotesAtPlayhead(playhead) {
  return state.data.notes.filter(
    (note) => note.start <= playhead + 0.0005 && note.end > playhead + 0.0005,
  );
}

function syncPlaybackPosition(nextPlayhead, options = {}) {
  const { previewActive = false } = options;

  state.playhead = clamp(nextPlayhead, 0, state.data.duration);
  state.nextNoteIndex = findNextNoteIndex(state.playhead);

  stopAllVoices();
  if (previewActive && state.audioContext && !state.isMuted) {
    for (const note of getActiveNotesAtPlayhead(state.playhead)) {
      startVoice(note, true);
    }
  }

  updateStats();
  renderFrame();
}

function triggerDueNotes() {
  while (
    state.nextNoteIndex < state.data.notes.length &&
    state.data.notes[state.nextNoteIndex].start <= state.playhead + 0.0005
  ) {
    const note = state.data.notes[state.nextNoteIndex];
    startVoice(note, false);
    state.nextNoteIndex += 1;
  }
}

function stopFinishedNotes() {
  for (const noteId of [...state.activeVoices.keys()]) {
    const voice = state.activeVoices.get(noteId);
    const note = state.data.notes[noteId];
    if (note.end <= state.playhead + 0.0005) {
      if (voice && voice.kind === "sample") {
        releaseSampledVoice(noteId, note);
      } else {
        stopVoice(noteId);
      }
    }
  }
}

function getActivePitches() {
  const active = new Set();
  for (const note of state.data.notes) {
    if (note.start <= state.playhead + 0.0005 && note.end > state.playhead + 0.0005) {
      active.add(note.pitch);
    }
  }
  return active;
}

function updateKeyboard() {
  const activePitches = getActivePitches();
  for (const [pitch, element] of state.keyElements.entries()) {
    element.classList.toggle("active", activePitches.has(pitch));
  }
}

function updateStats() {
  dom.currentTime.textContent = formatSeconds(state.playhead);
  dom.totalTime.textContent = formatSeconds(state.data.duration);
  dom.slider.value = String(state.playhead);
}

function refreshLocalizedLabels() {
  refreshKeyboardLabels();
  dom.range.textContent = viewerCore.formatPitchRange(state.data.pitchRange, state.noteLanguage);
  renderScoreSheet();
  renderFrame();
}

function resizeCanvas() {
  const dpr = window.devicePixelRatio || 1;
  const rect = dom.canvas.getBoundingClientRect();
  dom.canvas.width = Math.round(rect.width * dpr);
  dom.canvas.height = Math.round(rect.height * dpr);
  const context = dom.canvas.getContext("2d");
  context.setTransform(dpr, 0, 0, dpr, 0, 0);
  return context;
}

function roundRect(context, x, y, width, height, radius) {
  const r = Math.min(radius, width / 2, height / 2);
  context.beginPath();
  context.moveTo(x + r, y);
  context.arcTo(x + width, y, x + width, y + height, r);
  context.arcTo(x + width, y + height, x, y + height, r);
  context.arcTo(x, y + height, x, y, r);
  context.arcTo(x, y, x + width, y, r);
  context.closePath();
}

function renderFrame() {
  const context = resizeCanvas();
  const width = dom.canvas.clientWidth;
  const height = dom.canvas.clientHeight;
  const keyboardHeight = Math.max(height * 0.22, 140);
  const keyboardTop = height - keyboardHeight;
  const pixelsPerSecond = keyboardTop / LEAD_TIME_SECONDS;

  context.clearRect(0, 0, width, height);

  const gradient = context.createLinearGradient(0, 0, 0, keyboardTop);
  gradient.addColorStop(0, "rgba(255, 252, 248, 0.72)");
  gradient.addColorStop(1, "rgba(225, 205, 184, 0.16)");
  context.fillStyle = gradient;
  context.fillRect(0, 0, width, keyboardTop);

  context.strokeStyle = "rgba(98, 69, 47, 0.08)";
  context.lineWidth = 1;
  for (let step = 0; step <= LEAD_TIME_SECONDS; step += 1) {
    const y = keyboardTop - step * pixelsPerSecond;
    context.beginPath();
    context.moveTo(0, y);
    context.lineTo(width, y);
    context.stroke();
  }

  const visibleNotes = state.data.notes.filter(
    (note) => note.end > state.playhead - 0.02 && note.start < state.playhead + LEAD_TIME_SECONDS + 0.2,
  );

  for (const note of visibleNotes) {
    const layout = state.layoutByPitch.get(note.pitch);
    if (!layout) {
      continue;
    }

    const x = (layout.left / 100) * width;
    const noteWidth = (layout.width / 100) * width;
    const startY = keyboardTop - (note.start - state.playhead) * pixelsPerSecond;
    const endY = keyboardTop - (note.end - state.playhead) * pixelsPerSecond;
    const top = Math.max(Math.min(startY, endY), 0);
    const bottom = Math.min(Math.max(startY, endY), keyboardTop);
    const heightPx = Math.max(bottom - top, 4);
    const fill = colorForPitch(note.pitch, note.velocity);

    context.save();
    context.shadowColor = "rgba(111, 74, 42, 0.22)";
    context.shadowBlur = 18;
    roundRect(context, x + 1, top, Math.max(noteWidth - 2, 4), heightPx, 8);
    context.fillStyle = fill;
    context.fill();
    context.restore();

    if (heightPx > 24 && noteWidth > 14) {
      context.fillStyle = "rgba(255, 250, 244, 0.9)";
      context.font = '600 12px "Avenir Next", "Segoe UI", sans-serif';
      context.fillText(midiToNoteName(note.pitch), x + 6, top + 16);
    }
  }

  updateKeyboard();
}

function updatePlaybackButton() {
  dom.playPause.textContent = state.isPlaying ? "Pause" : "Play";
  dom.mute.textContent = state.isMuted ? "Unmute" : "Mute";
}

function handleTick(now) {
  if (!state.lastFrameTime) {
    state.lastFrameTime = now;
  }

  const delta = (now - state.lastFrameTime) / 1000;
  state.lastFrameTime = now;

  if (state.isPlaying) {
    state.playhead = clamp(state.playhead + delta * state.playbackRate, 0, state.data.duration);
    triggerDueNotes();
    stopFinishedNotes();

    if (state.playhead >= state.data.duration) {
      state.isPlaying = false;
      state.lastFrameTime = 0;
      stopAllVoices();
    }
  }

  updatePlaybackButton();
  updateStats();
  renderFrame();
  window.requestAnimationFrame(handleTick);
}

async function setPlaybackRunning(shouldPlay) {
  if (!state.data || state.data.duration === 0) {
    return;
  }

  if (shouldPlay) {
    await ensureAudioContext();
    await preloadSampleLibrary();
    if (state.playhead >= state.data.duration - 0.0005) {
      syncPlaybackPosition(0, { previewActive: false });
    } else {
      syncPlaybackPosition(state.playhead, { previewActive: true });
    }
    state.lastFrameTime = performance.now();
    state.isPlaying = true;
  } else {
    state.isPlaying = false;
    state.lastFrameTime = 0;
    stopAllVoices();
  }

  updatePlaybackButton();
}

async function togglePlayback() {
  const nextPlaybackState = viewerCore.resolvePlaybackAction(
    {
      playhead: state.playhead,
      duration: state.data.duration,
      isPlaying: state.isPlaying,
    },
    "toggle",
  );

  syncPlaybackPosition(nextPlaybackState.playhead, { previewActive: false });
  await setPlaybackRunning(nextPlaybackState.shouldPlay);
}

async function restartPlayback() {
  const nextPlaybackState = viewerCore.resolvePlaybackAction(
    {
      playhead: state.playhead,
      duration: state.data.duration,
      isPlaying: state.isPlaying,
    },
    "restart",
  );

  await setPlaybackRunning(false);
  syncPlaybackPosition(nextPlaybackState.playhead, { previewActive: false });
  await setPlaybackRunning(nextPlaybackState.shouldPlay);
}

function createSvgNode(tagName, attributes = {}) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tagName);
  for (const [name, value] of Object.entries(attributes)) {
    node.setAttribute(name, String(value));
  }
  return node;
}

function stepToY(staffStep, staffName) {
  const layout = STAFF_LAYOUT[staffName];
  return layout.bottom - (staffStep - layout.bottomLineStep) * (SCORE_LINE_GAP / 2);
}

function ledgerLineYs(staffStep, staffName) {
  const layout = STAFF_LAYOUT[staffName];
  const ys = [];

  if (staffStep < layout.bottomLineStep) {
    for (let step = layout.bottomLineStep - 2; step >= staffStep; step -= 2) {
      ys.push(stepToY(step, staffName));
    }
  }

  if (staffStep > layout.topLineStep) {
    for (let step = layout.topLineStep + 2; step <= staffStep; step += 2) {
      ys.push(stepToY(step, staffName));
    }
  }

  return ys;
}

function appendNoteTitle(node, note) {
  const title = createSvgNode("title");
  title.textContent = `${midiToNoteName(note.pitch)} • ${formatSeconds(note.start)} to ${formatSeconds(note.end)}`;
  node.appendChild(title);
}

function renderScoreNotes(svg, notes, innerWidth) {
  for (const note of notes) {
    const x = SCORE_LEFT_MARGIN + note.relativeStart * innerWidth;
    const sustainRight = Math.min(
      SCORE_LEFT_MARGIN + (note.relativeStart + note.relativeDuration) * innerWidth,
      SCORE_WIDTH - SCORE_RIGHT_MARGIN,
    );
    const y = stepToY(note.staffStep, note.staff);
    const staffLayout = STAFF_LAYOUT[note.staff];
    const stemDirection = note.staffStep >= staffLayout.bottomLineStep + 4 ? "down" : "up";
    const noteGroup = createSvgNode("g");

    appendNoteTitle(noteGroup, note);

    noteGroup.appendChild(
      createSvgNode("line", {
        x1: x + 9,
        y1: y,
        x2: sustainRight,
        y2: y,
        stroke: "rgba(150, 106, 74, 0.38)",
        "stroke-width": 2.5,
        "stroke-linecap": "round",
      }),
    );

    for (const ledgerY of ledgerLineYs(note.staffStep, note.staff)) {
      noteGroup.appendChild(
        createSvgNode("line", {
          x1: x - 12,
          y1: ledgerY,
          x2: x + 12,
          y2: ledgerY,
          stroke: "rgba(78, 55, 38, 0.72)",
          "stroke-width": 1.4,
        }),
      );
    }

    if (note.accidental) {
      const accidental = createSvgNode("text", {
        x: x - 18,
        y: y + 4,
        fill: "rgba(63, 44, 30, 0.88)",
        "font-size": 18,
        "font-family": "Iowan Old Style, Georgia, serif",
      });
      accidental.textContent = note.accidental;
      noteGroup.appendChild(accidental);
    }

    noteGroup.appendChild(
      createSvgNode("ellipse", {
        cx: x,
        cy: y,
        rx: 8.6,
        ry: 6.1,
        fill: colorForPitch(note.pitch, note.velocity),
        stroke: "rgba(58, 40, 28, 0.42)",
        "stroke-width": 1,
        transform: `rotate(-22 ${x} ${y})`,
      }),
    );

    if (stemDirection === "up") {
      noteGroup.appendChild(
        createSvgNode("line", {
          x1: x + 7,
          y1: y,
          x2: x + 7,
          y2: y - 34,
          stroke: "rgba(62, 44, 30, 0.78)",
          "stroke-width": 1.6,
        }),
      );
    } else {
      noteGroup.appendChild(
        createSvgNode("line", {
          x1: x - 7,
          y1: y,
          x2: x - 7,
          y2: y + 34,
          stroke: "rgba(62, 44, 30, 0.78)",
          "stroke-width": 1.6,
        }),
      );
    }

    svg.appendChild(noteGroup);
  }
}

function renderScoreSystem(system) {
  const card = document.createElement("div");
  card.className = "score-system-card";

  const svg = createSvgNode("svg", {
    viewBox: `0 0 ${SCORE_WIDTH} ${SCORE_HEIGHT}`,
    role: "img",
    "aria-label": `Score system ${system.index + 1}`,
  });
  const innerWidth = SCORE_WIDTH - SCORE_LEFT_MARGIN - SCORE_RIGHT_MARGIN;

  svg.appendChild(
    createSvgNode("rect", {
      x: 0,
      y: 0,
      width: SCORE_WIDTH,
      height: SCORE_HEIGHT,
      fill: "rgba(255, 255, 252, 0.96)",
    }),
  );

  for (const staffName of ["treble", "bass"]) {
    const layout = STAFF_LAYOUT[staffName];

    for (let lineIndex = 0; lineIndex < 5; lineIndex += 1) {
      const y = layout.top + lineIndex * SCORE_LINE_GAP;
      svg.appendChild(
        createSvgNode("line", {
          x1: SCORE_LEFT_MARGIN,
          y1: y,
          x2: SCORE_WIDTH - SCORE_RIGHT_MARGIN,
          y2: y,
          stroke: "rgba(77, 56, 40, 0.38)",
          "stroke-width": 1.2,
        }),
      );
    }

    const label = createSvgNode("text", {
      x: 32,
      y: layout.top + 28,
      fill: "rgba(61, 43, 30, 0.88)",
      "font-size": 18,
      "font-family": "Iowan Old Style, Georgia, serif",
      "font-weight": 600,
    });
    label.textContent = layout.label;
    svg.appendChild(label);
  }

  svg.appendChild(
    createSvgNode("line", {
      x1: SCORE_LEFT_MARGIN - 18,
      y1: SCORE_TREBLE_TOP,
      x2: SCORE_LEFT_MARGIN - 18,
      y2: SCORE_BASS_TOP + SCORE_LINE_GAP * 4,
      stroke: "rgba(61, 43, 30, 0.86)",
      "stroke-width": 2,
    }),
  );
  svg.appendChild(
    createSvgNode("line", {
      x1: SCORE_LEFT_MARGIN,
      y1: SCORE_TREBLE_TOP,
      x2: SCORE_LEFT_MARGIN,
      y2: SCORE_BASS_TOP + SCORE_LINE_GAP * 4,
      stroke: "rgba(61, 43, 30, 0.86)",
      "stroke-width": 2,
    }),
  );

  const rightBarX = SCORE_WIDTH - SCORE_RIGHT_MARGIN;
  svg.appendChild(
    createSvgNode("line", {
      x1: rightBarX,
      y1: SCORE_TREBLE_TOP,
      x2: rightBarX,
      y2: SCORE_BASS_TOP + SCORE_LINE_GAP * 4,
      stroke: "rgba(61, 43, 30, 0.86)",
      "stroke-width": 2,
    }),
  );

  const systemLabel = createSvgNode("text", {
    x: SCORE_WIDTH - SCORE_RIGHT_MARGIN,
    y: 22,
    fill: "rgba(109, 79, 57, 0.88)",
    "font-size": 14,
    "font-family": "Avenir Next, Segoe UI, sans-serif",
    "text-anchor": "end",
  });
  systemLabel.textContent = `${formatSeconds(system.start)}-${formatSeconds(system.end)}`;
  svg.appendChild(systemLabel);

  renderScoreNotes(svg, system.trebleNotes, innerWidth);
  renderScoreNotes(svg, system.bassNotes, innerWidth);

  card.appendChild(svg);
  return card;
}

function renderScoreSheet() {
  dom.scoreSheet.innerHTML = "";

  if (!state.data || state.data.noteCount === 0) {
    const empty = document.createElement("div");
    empty.className = "score-empty";
    empty.textContent = "No notes were available to draw a sheet preview.";
    dom.scoreSheet.appendChild(empty);
    dom.scoreSummary.textContent = "The session has no playable notes yet, so there is no score preview to draw.";
    return;
  }

  state.scoreSystems = viewerCore.buildScoreSystems(state.data.notes, {
    duration: state.data.duration,
  });
  dom.scoreSummary.textContent =
    "A staff-style rendering of the transcribed session. It keeps the original timing but stays lighter than fully engraved sheet music.";

  for (const system of state.scoreSystems) {
    dom.scoreSheet.appendChild(renderScoreSystem(system));
  }
}

function attachEvents() {
  dom.playPause.addEventListener("click", () => {
    void togglePlayback();
  });

  dom.restart.addEventListener("click", () => {
    void restartPlayback();
  });

  dom.mute.addEventListener("click", () => {
    state.isMuted = !state.isMuted;
    if (state.isMuted) {
      stopAllVoices();
    } else if (state.audioContext) {
      syncPlaybackPosition(state.playhead, { previewActive: state.isPlaying });
    }
    updatePlaybackButton();
  });

  dom.speedSelect.addEventListener("change", (event) => {
    state.playbackRate = viewerCore.clampPlaybackRate(Number(event.target.value));
    dom.speedSelect.value = String(state.playbackRate);
    if (state.audioContext) {
      syncPlaybackPosition(state.playhead, { previewActive: state.isPlaying });
    }
  });

  dom.noteLanguageSelect.addEventListener("change", (event) => {
    state.noteLanguage = viewerCore.normaliseLocale(event.target.value);
    dom.noteLanguageSelect.value = state.noteLanguage;
    refreshLocalizedLabels();
  });

  dom.slider.addEventListener("input", (event) => {
    const nextValue = Number(event.target.value);
    syncPlaybackPosition(nextValue, {
      previewActive: Boolean(state.audioContext) && !state.isMuted,
    });
    if (state.isPlaying) {
      state.lastFrameTime = performance.now();
    }
  });

  window.addEventListener("resize", () => {
    renderFrame();
  });
}

function normaliseData(rawData) {
  const notes = (rawData.notes || [])
    .map((note, index) => ({ ...note, id: index }))
    .sort((left, right) => left.start - right.start || left.pitch - right.pitch);

  const duration = rawData.duration || (notes.length ? notes[notes.length - 1].end : 0);
  const pitchRange = rawData.pitchRange ||
    (notes.length
      ? {
          min: Math.min(...notes.map((note) => note.pitch)),
          max: Math.max(...notes.map((note) => note.pitch)),
        }
      : { min: MIDI_START, max: MIDI_END });

  return {
    ...rawData,
    duration,
    noteCount: rawData.noteCount ?? notes.length,
    pitchRange,
    notes,
  };
}

async function init() {
  if (!viewerCore) {
    dom.summary.textContent = "The viewer core could not be loaded.";
    dom.empty.hidden = false;
    dom.empty.textContent = "viewer_core.js is missing from this bundle.";
    return;
  }

  try {
    const rawData = await loadSessionData();
    state.data = normaliseData(rawData);
  } catch (error) {
    dom.summary.textContent = `Unable to load session data: ${error.message}`;
    dom.empty.hidden = false;
    dom.empty.textContent = "Session data could not be loaded.";
    return;
  }

  dom.title.textContent = state.data.title || "Piano Session";
  dom.summary.textContent =
    state.data.noteCount > 0
      ? state.data.sampleLibrary && state.data.sampleLibrary.enabled
        ? "A generated playback of your transcribed session. This bundle includes trimmed real piano samples for a more natural preview, along with speed controls and a staff view."
        : "A generated playback of your transcribed session. Press play to hear a synthesized preview, change the speed, and inspect the staff view."
      : "This viewer was generated successfully, but the session did not contain playable notes.";
  dom.duration.textContent = formatSeconds(state.data.duration);
  dom.noteCount.textContent = String(state.data.noteCount);
  dom.range.textContent = viewerCore.formatPitchRange(state.data.pitchRange, state.noteLanguage);
  dom.slider.max = String(Math.max(state.data.duration, 0));
  dom.slider.value = "0";
  dom.speedSelect.value = String(state.playbackRate);
  dom.noteLanguageSelect.value = state.noteLanguage;

  buildKeyboard();
  renderScoreSheet();
  attachEvents();
  updatePlaybackButton();
  updateStats();
  renderFrame();

  if (state.data.noteCount === 0) {
    dom.empty.hidden = false;
  }

  window.requestAnimationFrame(handleTick);
}

init();

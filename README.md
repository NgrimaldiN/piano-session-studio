# Piano Session Studio

Piano Session Studio is a standalone repo for recording piano takes, transcribing them to MIDI, and generating a browser viewer with playback, speed controls, French/English note labels, and a staff-style score preview.

This repo is separate from upstream projects. It keeps its own git history and uses upstream tools as dependencies rather than as the repo history itself.

## What it does

- Record a live take from your microphone with a start/stop flow
- Transcribe the take to MIDI using `transkun`
- Generate a browser viewer with:
  - sampled piano playback when donor samples are available
  - harmonic release tails
  - replay and speed controls
  - English / French note naming
  - a staff-style score preview

## Install

Create a virtual environment and install requirements:

```bash
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
```

If you already have a local `transkun` clone next to this repo, the runtime will find it automatically. Otherwise install `transkun` from pip inside the environment.

## Optional Better Piano Samples

For more natural playback, place a donor sample repo at:

```text
../audio-reference/tonejs-piano/audio
```

or point the viewer to another sample source with:

```bash
export PIANO_SESSION_SAMPLE_SOURCE="/absolute/path/to/audio"
```

If no donor samples are found, the viewer still works and falls back to the lightweight synthesized preview.

## Record A Take

```bash
cd /Users/ines/Nicolas/Note-recognizer/piano-session-studio
.venv/bin/python live_listen.py --session --output-midi take.mid --viewer-dir viewer-output/latest-session
```

When the run finishes it writes:

- a stable viewer path in `viewer-output/latest-session/`
- a fresh timestamped snapshot in `viewer-output/session-history/`

Open the fresh snapshot path when your browser tends to reuse an old `file://` tab.

## Generate A Viewer From MIDI

```bash
cd /Users/ines/Nicolas/Note-recognizer/piano-session-studio
.venv/bin/python generate_viewer.py take.mid viewer-output/demo --title "My Take"
```

## Tests

Python tests:

```bash
python -m unittest discover -s tests
```

Viewer-core JS tests:

```bash
node --test tests/test_viewer_core.js
```

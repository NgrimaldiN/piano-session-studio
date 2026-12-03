# Piano Session Studio

Record yourself playing piano, transcribe the take to MIDI, and replay it in a browser viewer. Built for checking what you actually played.

![The viewer playing back a two-hand take: falling notes over the keyboard, with the sounding keys lit](docs/screenshots/viewer-playback.png)

## What it does

- Records a take from your microphone: press Enter to start, Enter to stop.
- Transcribes it to MIDI with [Transkun](https://github.com/Yujia-Yan/Transkun).
- Prints the detected notes, grouping near-simultaneous notes as chords.
- Generates a self-contained HTML viewer with:
  - falling notes over a virtual piano keyboard whose keys light up as they play
  - play, replay, mute and speed controls (0.5x to 2x)
  - English (C D E) or French (Do Ré Mi) note names
  - an approximate staff-style score
  - real piano samples when available, otherwise a synthesized preview
- Can also build the viewer from any existing MIDI file.
- Without `--session`, it runs a live mode that transcribes the microphone in short chunks and prints notes as you play.

![The staff-style score preview at the bottom of the viewer](docs/screenshots/viewer-score.png)

## Install

Requires Python 3.10+.

```bash
git clone https://github.com/NgrimaldiN/piano-session-studio.git
cd piano-session-studio
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
```

This installs `transkun`, `sounddevice` and `pretty_midi`. The default Transkun model weights ship with the `transkun` package.

If `transkun` is not installed, the code also looks for a clone at `../transkun`, `vendor/transkun`, or the path in `PIANO_SESSION_TRANSKUN_PATH`.

### Optional: real piano samples

For more natural playback, point the viewer to a local copy of the `@tonejs/piano` sample folder (Salamander Grand Piano). It looks in this order:

1. `PIANO_SESSION_SAMPLE_SOURCE=/absolute/path/to/audio`
2. `third_party/tonejs-piano/audio` in this repo
3. `../audio-reference/tonejs-piano/audio`

Only the samples a take needs are copied into its viewer folder. Without samples, the viewer uses a synthesized preview.

## Usage

Record a take:

```bash
.venv/bin/python live_listen.py --session --output-midi take.mid
```

This writes:

- `viewer-output/latest-session/index.html` (overwritten each time, change with `--viewer-dir`)
- a timestamped snapshot in `viewer-output/session-history/`

Open the snapshot if your browser keeps showing an old `file://` tab.

Build a viewer from a MIDI file:

```bash
.venv/bin/python generate_viewer.py take.mid viewer-output/demo --title "My Take"
```

Without an output folder, it writes to `<midi-name>-viewer/` next to the MIDI file.

Useful options for `live_listen.py`:

- `--list-devices` and `--input-device <id or name>` to pick a microphone
- `--device cpu|cuda|mps` for the inference device (default `cpu`)
- `--no-viewer` to skip the viewer
- `--viewer-title "..."` to set the viewer title

Run `.venv/bin/python live_listen.py --help` for the full list.

`pip install -e .` also installs both tools as `piano-session-listen` and `piano-session-viewer`.

## Tests

```bash
.venv/bin/python -m unittest discover -s tests
node --test tests/test_viewer_core.js
```

## Credits

Transkun does the transcription. Playback samples come from `@tonejs/piano` and the Salamander Grand Piano. See [THIRD_PARTY.md](THIRD_PARTY.md).

## License

MIT. See [LICENSE](LICENSE).

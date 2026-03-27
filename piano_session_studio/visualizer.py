import argparse
import json
import re
import shutil
from datetime import datetime, timezone
from importlib import resources
from pathlib import Path

from .runtime import resolve_sample_source_root


NOTE_NAMES = ("C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B")
SALAMANDER_SAMPLE_NOTES = tuple(range(21, 109, 3))
SALAMANDER_VELOCITY_LAYERS = (1, 4, 8, 12, 16)
def midi_to_note_name(pitch):
    octave = (pitch // 12) - 1
    return f"{NOTE_NAMES[pitch % 12]}{octave}"


def salamander_source_pitch_for_note(pitch):
    mod = pitch % 3
    if mod == 1:
        return pitch - 1
    if mod == 2:
        return pitch + 1
    return pitch


def salamander_velocity_layer(velocity):
    normalized = max(min((velocity - 1) / 126 if velocity > 1 else 0.0, 1.0), 0.0)
    index = round(normalized * (len(SALAMANDER_VELOCITY_LAYERS) - 1))
    return SALAMANDER_VELOCITY_LAYERS[index]


def sample_file_name_for_pitch_and_layer(source_pitch, velocity_layer):
    return f"{midi_to_note_name(source_pitch).replace('#', 's')}v{velocity_layer}.mp3"


def harmonic_sample_metadata_for_note(note):
    pitch = int(note.pitch)
    source_pitch = salamander_source_pitch_for_note(pitch)
    if not 21 <= source_pitch <= 87:
        return None

    file_name = f"harmS{midi_to_note_name(source_pitch).replace('#', 's')}.mp3"
    return {
        "provider": "salamander-trimmed",
        "sourcePitch": source_pitch,
        "fileName": file_name,
        "path": f"samples/{file_name}",
        "playbackRate": round(2 ** ((pitch - source_pitch) / 12), 6),
    }


def sample_metadata_for_note(note):
    source_pitch = salamander_source_pitch_for_note(int(note.pitch))
    velocity_layer = salamander_velocity_layer(int(getattr(note, "velocity", 100)))
    return {
        "provider": "salamander-trimmed",
        "sourcePitch": source_pitch,
        "velocityLayer": velocity_layer,
        "fileName": sample_file_name_for_pitch_and_layer(source_pitch, velocity_layer),
        "path": f"samples/{sample_file_name_for_pitch_and_layer(source_pitch, velocity_layer)}",
        "playbackRate": round(2 ** ((int(note.pitch) - source_pitch) / 12), 6),
    }


def _normalise_note(note):
    return {
        "start": round(float(note.start), 6),
        "end": round(float(note.end), 6),
        "duration": round(max(float(note.end) - float(note.start), 0.0), 6),
        "pitch": int(note.pitch),
        "velocity": int(getattr(note, "velocity", 100)),
        "name": midi_to_note_name(int(note.pitch)),
        "sample": sample_metadata_for_note(note),
        "harmonicSample": harmonic_sample_metadata_for_note(note),
    }


def build_visualizer_data(notes, title="Piano Session"):
    filtered_notes = [note for note in notes if int(note.pitch) >= 0]
    filtered_notes.sort(key=lambda item: (float(item.start), float(item.end), int(item.pitch)))

    note_payload = [_normalise_note(note) for note in filtered_notes]
    if note_payload:
        min_pitch = min(note["pitch"] for note in note_payload)
        max_pitch = max(note["pitch"] for note in note_payload)
        duration = max(note["end"] for note in note_payload)
    else:
        min_pitch = 21
        max_pitch = 108
        duration = 0.0

    return {
        "title": title,
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "duration": round(duration, 6),
        "noteCount": len(note_payload),
        "pitchRange": {"min": min_pitch, "max": max_pitch},
        "sampleLibrary": {
            "enabled": False,
            "provider": "salamander-trimmed",
            "format": "mp3",
            "source": "tambien/Piano",
        },
        "notes": note_payload,
    }


def slugify_fragment(value):
    lowered = value.strip().lower()
    collapsed = re.sub(r"[^a-z0-9]+", "-", lowered)
    return collapsed.strip("-") or "piano-session"


def build_session_snapshot_dir(output_dir, generated_at, title):
    output_dir = Path(output_dir)
    timestamp = datetime.fromisoformat(generated_at).astimezone(timezone.utc).strftime("%Y%m%d-%H%M%S")
    history_dir = output_dir.parent / "session-history"
    return history_dir / f"{timestamp}-{slugify_fragment(title)}"


def _viewer_asset_text(filename):
    return resources.files("piano_session_studio.viewer_assets").joinpath(filename).read_text(encoding="utf-8")


def copy_session_samples(data, output_dir, sample_source_root=None):
    sample_source_root = resolve_sample_source_root(sample_source_root)
    if not sample_source_root.exists():
        return {
            "enabled": False,
            "provider": "salamander-trimmed",
            "format": "mp3",
            "source": "tambien/Piano",
            "missingSourceRoot": str(sample_source_root),
            "copied": [],
        }

    samples_dir = Path(output_dir) / "samples"
    samples_dir.mkdir(parents=True, exist_ok=True)

    copied = []
    seen = set()
    for note in data["notes"]:
        for sample_key in ("sample", "harmonicSample"):
            sample = note.get(sample_key) or {}
            file_name = sample.get("fileName")
            if not file_name or file_name in seen:
                continue
            source_path = sample_source_root / file_name
            if not source_path.exists():
                continue
            shutil.copy2(source_path, samples_dir / file_name)
            seen.add(file_name)
            copied.append(file_name)

    return {
        "enabled": bool(copied),
        "provider": "salamander-trimmed",
        "format": "mp3",
        "source": "tambien/Piano",
        "copied": copied,
    }


def write_visualizer_bundle(notes, output_dir, title="Piano Session", data=None, sample_source_root=None):
    output_dir = Path(output_dir)
    output_dir.mkdir(parents=True, exist_ok=True)

    if data is None:
        data = build_visualizer_data(notes, title=title)
    data["sampleLibrary"] = copy_session_samples(
        data,
        output_dir,
        sample_source_root=sample_source_root,
    )
    data_json = json.dumps(data, indent=2)

    index_html = _viewer_asset_text("index.html").replace("__SESSION_DATA__", data_json)
    (output_dir / "index.html").write_text(index_html, encoding="utf-8")
    for asset_name in ("viewer_core.js", "app.js", "styles.css"):
        (output_dir / asset_name).write_text(_viewer_asset_text(asset_name), encoding="utf-8")

    (output_dir / "session-data.json").write_text(data_json + "\n", encoding="utf-8")
    (output_dir / "session-data.js").write_text(
        f"window.PIANO_SESSION_DATA = {data_json};\n",
        encoding="utf-8",
    )

    return {
        "directory": output_dir,
        "index_path": output_dir / "index.html",
        "data_path": output_dir / "session-data.json",
        "generated_at": data["generatedAt"],
        "data": data,
    }


def load_notes_from_midi(midi_path):
    import pretty_midi

    midi = pretty_midi.PrettyMIDI(str(midi_path))
    notes = []
    for instrument in midi.instruments:
        if instrument.is_drum:
            continue
        notes.extend(instrument.notes)

    notes.sort(key=lambda item: (float(item.start), float(item.end), int(item.pitch)))
    return notes


def write_visualizer_bundle_from_midi(midi_path, output_dir=None, title=None):
    midi_path = Path(midi_path)
    if output_dir is None:
        output_dir = midi_path.with_suffix("")
        output_dir = output_dir.parent / f"{output_dir.name}-viewer"

    if title is None:
        title = midi_path.stem.replace("_", " ").strip() or "Piano Session"

    notes = load_notes_from_midi(midi_path)
    return write_visualizer_bundle(notes, output_dir, title=title)


def build_argument_parser():
    parser = argparse.ArgumentParser(
        description="Generate a self-contained piano-keyboard visualizer bundle for a MIDI file."
    )
    parser.add_argument("midi_path", help="Path to the source MIDI file.")
    parser.add_argument(
        "output_dir",
        nargs="?",
        help="Optional output directory for the generated viewer bundle.",
    )
    parser.add_argument(
        "--title",
        help="Optional title shown in the generated viewer.",
    )
    return parser


def main():
    parser = build_argument_parser()
    args = parser.parse_args()

    result = write_visualizer_bundle_from_midi(
        midi_path=args.midi_path,
        output_dir=args.output_dir,
        title=args.title,
    )
    print(f"Visualizer written to {result['index_path']}")


if __name__ == "__main__":
    main()

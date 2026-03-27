import argparse
from importlib import resources
from pathlib import Path
from types import SimpleNamespace

from .runtime import ensure_transkun_available


NOTE_NAMES = ("C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B")


def midi_to_note_name(pitch):
    octave = (pitch // 12) - 1
    return f"{NOTE_NAMES[pitch % 12]}{octave}"


def format_note_names(notes):
    pitches = sorted({note.pitch for note in notes if note.pitch >= 0})
    return " ".join(midi_to_note_name(pitch) for pitch in pitches)


def filter_displayable_notes(notes, min_duration):
    result = []
    for note in sorted(notes, key=lambda item: (item.start, item.end, item.pitch)):
        if note.pitch < 0:
            continue
        if (note.end - note.start) < min_duration:
            continue
        result.append(note)

    return result


def select_stable_notes(
    notes,
    window_start_time,
    last_emitted_time,
    window_end_time,
    settle_seconds,
    min_duration,
):
    emit_after = max(window_start_time, last_emitted_time)
    stable_before = window_end_time - max(settle_seconds, 0.0)

    selected = []
    for note in sorted(notes, key=lambda item: (item.start, item.end, item.pitch)):
        if note.pitch < 0:
            continue

        duration = note.end - note.start
        if duration < min_duration:
            continue

        if note.start < emit_after:
            continue

        if note.start >= stable_before:
            continue

        selected.append(note)

    return selected


def group_notes_by_onset(notes, onset_tolerance):
    groups = []
    current_group = []
    group_start = None

    for note in sorted(notes, key=lambda item: (item.start, item.end, item.pitch)):
        if not current_group:
            current_group = [note]
            group_start = note.start
            continue

        if note.start - group_start <= onset_tolerance:
            current_group.append(note)
            continue

        groups.append(sorted(current_group, key=lambda item: item.pitch))
        current_group = [note]
        group_start = note.start

    if current_group:
        groups.append(sorted(current_group, key=lambda item: item.pitch))

    return groups


def format_note_groups(note_groups):
    lines = []
    for group in note_groups:
        if not group:
            continue
        onset = min(note.start for note in group)
        lines.append(f"[{onset:6.2f}s] {format_note_names(group)}")

    return "\n".join(lines)


def build_argument_parser():
    parser = argparse.ArgumentParser(
        description="Listen to a microphone in short chunks and print recognized piano notes."
    )
    parser.add_argument("--weight", help="Path to the pretrained weight file.")
    parser.add_argument("--conf", help="Path to the model config file.")
    parser.add_argument(
        "--device",
        default="cpu",
        nargs="?",
        help="Torch device for inference, for example cpu, cuda, or mps.",
    )
    parser.add_argument(
        "--segmentHopSize",
        type=float,
        required=False,
        help="Override the model segment hop size in seconds.",
    )
    parser.add_argument(
        "--segmentSize",
        type=float,
        required=False,
        help="Override the model segment size in seconds.",
    )
    parser.add_argument(
        "--listen-seconds",
        type=float,
        default=4.0,
        help="How much fresh audio to record before each transcription pass.",
    )
    parser.add_argument(
        "--history-seconds",
        type=float,
        default=20.0,
        help="How much recent audio context to keep in the rolling buffer.",
    )
    parser.add_argument(
        "--settle-seconds",
        type=float,
        default=1.5,
        help="Extra delay before printing newly detected notes.",
    )
    parser.add_argument(
        "--min-duration",
        type=float,
        default=0.05,
        help="Ignore note events shorter than this many seconds.",
    )
    parser.add_argument(
        "--channels",
        type=int,
        default=1,
        help="Number of microphone channels to record.",
    )
    parser.add_argument(
        "--input-device",
        help="Optional sounddevice input device id or device name.",
    )
    parser.add_argument(
        "--iterations",
        type=int,
        help="Optional number of record/transcribe loops before exiting.",
    )
    parser.add_argument(
        "--list-devices",
        action="store_true",
        help="List available sounddevice audio devices and exit.",
    )
    parser.add_argument(
        "--session",
        action="store_true",
        help="Press Enter to start, press Enter to stop, then transcribe the whole take.",
    )
    parser.add_argument(
        "--output-midi",
        help="Optional path to write the transcribed session as a MIDI file.",
    )
    parser.add_argument(
        "--onset-tolerance",
        type=float,
        default=0.08,
        help="Notes starting within this many seconds are displayed as one chord.",
    )
    parser.add_argument(
        "--viewer-dir",
        default="viewer-output/latest-session",
        help="Directory where the generated browser visualizer bundle should be written in session mode.",
    )
    parser.add_argument(
        "--viewer-title",
        help="Optional title shown inside the generated browser visualizer.",
    )
    parser.add_argument(
        "--no-viewer",
        action="store_true",
        help="Skip generating the browser visualizer bundle after a session transcription.",
    )
    return parser


def _import_sounddevice():
    try:
        import sounddevice as sounddevice
    except ImportError as exc:
        raise RuntimeError(
            "Microphone mode needs the 'sounddevice' package. Install it with "
            "'python3 -m pip install sounddevice' and allow microphone access when macOS prompts you."
        ) from exc

    return sounddevice


def list_devices():
    sounddevice = _import_sounddevice()
    devices = sounddevice.query_devices()
    if devices:
        print(devices)
    else:
        print("No audio input devices were reported by sounddevice.")


def load_model(weight=None, conf=None, device="cpu"):
    ensure_transkun_available()
    import moduleconf
    import torch

    default_weight = str(resources.files("transkun").joinpath("pretrained/2.0.pt"))
    default_conf = str(resources.files("transkun").joinpath("pretrained/2.0.conf"))

    weight_path = weight or default_weight
    conf_path = conf or default_conf

    conf_manager = moduleconf.parseFromFile(conf_path)
    transkun_model = conf_manager["Model"].module.TransKun
    model_conf = conf_manager["Model"].config

    checkpoint = torch.load(weight_path, map_location=device)
    model = transkun_model(conf=model_conf).to(device)

    if "best_state_dict" in checkpoint:
        model.load_state_dict(checkpoint["best_state_dict"], strict=False)
    else:
        model.load_state_dict(checkpoint["state_dict"], strict=False)

    model.eval()
    torch.set_grad_enabled(False)
    return model


def transcribe_audio(model, audio, device="cpu", segment_hop_size=None, segment_size=None):
    import numpy as np
    import torch

    if audio.ndim == 1:
        audio = audio.reshape(-1, 1)

    if audio.dtype != np.float32:
        audio = audio.astype(np.float32)

    tensor = torch.from_numpy(audio).to(device)
    return model.transcribe(
        tensor,
        stepInSecond=segment_hop_size,
        segmentSizeInSecond=segment_size,
        discardSecondHalf=False,
    )


def shift_notes(notes, offset_seconds):
    return [
        SimpleNamespace(
            start=note.start + offset_seconds,
            end=note.end + offset_seconds,
            pitch=note.pitch,
            velocity=getattr(note, "velocity", 0),
        )
        for note in notes
    ]


def record_chunk(sounddevice, seconds, sample_rate, channels, input_device):
    frames = int(round(seconds * sample_rate))
    audio = sounddevice.rec(
        frames,
        samplerate=sample_rate,
        channels=channels,
        dtype="float32",
        device=input_device,
    )
    sounddevice.wait()
    return audio


def record_session(sounddevice, sample_rate, channels, input_device):
    import numpy as np

    chunks = []
    statuses = []

    def callback(indata, frames, time, status):
        del frames, time
        if status:
            statuses.append(str(status))
        chunks.append(indata.copy())

    sounddevice.check_input_settings(
        device=input_device,
        samplerate=sample_rate,
        channels=channels,
        dtype="float32",
    )

    input("Press Enter to start recording.")
    with sounddevice.InputStream(
        samplerate=sample_rate,
        channels=channels,
        dtype="float32",
        device=input_device,
        callback=callback,
    ):
        input("Recording... Press Enter to stop.")

    if not chunks:
        return np.zeros((0, channels), dtype=np.float32), statuses

    return np.concatenate(chunks, axis=0), statuses


def maybe_write_midi(notes, output_path):
    if not output_path:
        return

    from .midi import write_midi

    midi = write_midi(notes)
    midi.write(output_path)


def run_live(args):
    import numpy as np

    if args.listen_seconds <= 0:
        raise ValueError("--listen-seconds must be greater than 0.")
    if args.history_seconds < args.listen_seconds:
        raise ValueError("--history-seconds must be at least as large as --listen-seconds.")
    if args.channels <= 0:
        raise ValueError("--channels must be greater than 0.")

    sounddevice = _import_sounddevice()
    model = load_model(weight=args.weight, conf=args.conf, device=args.device)

    sample_rate = model.fs
    max_history_frames = int(round(args.history_seconds * sample_rate))
    rolling_audio = np.zeros((0, args.channels), dtype=np.float32)
    captured_frames = 0
    last_emitted_time = 0.0
    loops_completed = 0

    print(
        f"Listening at {sample_rate} Hz with {args.channels} channel(s). "
        "Press Ctrl+C to stop.",
        flush=True,
    )

    while args.iterations is None or loops_completed < args.iterations:
        next_start = captured_frames / sample_rate
        next_end = next_start + args.listen_seconds
        print(f"[{next_start:7.2f}s - {next_end:7.2f}s] recording...", flush=True)

        chunk = record_chunk(
            sounddevice,
            seconds=args.listen_seconds,
            sample_rate=sample_rate,
            channels=args.channels,
            input_device=args.input_device,
        )

        captured_frames += len(chunk)
        loops_completed += 1
        rolling_audio = np.concatenate((rolling_audio, chunk), axis=0)
        if len(rolling_audio) > max_history_frames:
            rolling_audio = rolling_audio[-max_history_frames:]

        window_end_time = captured_frames / sample_rate
        window_start_time = window_end_time - (len(rolling_audio) / sample_rate)

        notes = transcribe_audio(
            model,
            rolling_audio,
            device=args.device,
            segment_hop_size=args.segmentHopSize,
            segment_size=args.segmentSize,
        )
        notes = shift_notes(notes, window_start_time)
        stable_notes = select_stable_notes(
            notes,
            window_start_time=window_start_time,
            last_emitted_time=last_emitted_time,
            window_end_time=window_end_time,
            settle_seconds=args.settle_seconds,
            min_duration=args.min_duration,
        )

        if stable_notes:
            print(
                f"[<= {window_end_time - args.settle_seconds:7.2f}s] {format_note_names(stable_notes)}",
                flush=True,
            )
            last_emitted_time = max(note.start for note in stable_notes) + 1e-3
        else:
            print(
                f"[<= {window_end_time - args.settle_seconds:7.2f}s] no stable notes yet",
                flush=True,
            )


def run_session(args):
    from .visualizer import build_session_snapshot_dir, write_visualizer_bundle

    sounddevice = _import_sounddevice()
    model = load_model(weight=args.weight, conf=args.conf, device=args.device)

    if args.channels <= 0:
        raise ValueError("--channels must be greater than 0.")
    if args.onset_tolerance < 0:
        raise ValueError("--onset-tolerance must be zero or greater.")

    sample_rate = model.fs
    print(
        f"Session mode at {sample_rate} Hz with {args.channels} channel(s).",
        flush=True,
    )

    audio, statuses = record_session(
        sounddevice,
        sample_rate=sample_rate,
        channels=args.channels,
        input_device=args.input_device,
    )
    if statuses:
        print("Audio warnings:", *statuses, sep="\n", flush=True)

    if len(audio) == 0:
        print("No audio was captured.", flush=True)
        return

    duration_seconds = len(audio) / sample_rate
    print(f"Captured {duration_seconds:.2f}s of audio. Transcribing...", flush=True)

    notes = transcribe_audio(
        model,
        audio,
        device=args.device,
        segment_hop_size=args.segmentHopSize,
        segment_size=args.segmentSize,
    )
    maybe_write_midi(notes, args.output_midi)

    viewer_result = None
    snapshot_result = None
    if not args.no_viewer:
        viewer_title = args.viewer_title
        if not viewer_title and args.output_midi:
            viewer_title = Path(args.output_midi).stem.replace("_", " ").strip()
        viewer_title = viewer_title or "Piano Session"
        viewer_result = write_visualizer_bundle(notes, args.viewer_dir, title=viewer_title)
        snapshot_dir = build_session_snapshot_dir(
            args.viewer_dir,
            generated_at=viewer_result["generated_at"],
            title=viewer_title,
        )
        snapshot_result = write_visualizer_bundle(
            notes,
            snapshot_dir,
            title=viewer_title,
            data=viewer_result["data"],
        )

    displayable_notes = filter_displayable_notes(notes, min_duration=args.min_duration)
    if not displayable_notes:
        print("No piano notes detected.", flush=True)
        if args.output_midi:
            print(f"MIDI saved to {args.output_midi}", flush=True)
        if viewer_result:
            print(f"Viewer written to {viewer_result['index_path']}", flush=True)
        if snapshot_result:
            print(f"Fresh viewer snapshot written to {snapshot_result['index_path']}", flush=True)
        return

    groups = group_notes_by_onset(displayable_notes, onset_tolerance=args.onset_tolerance)
    print("Detected notes:", flush=True)
    print(format_note_groups(groups), flush=True)
    if args.output_midi:
        print(f"MIDI saved to {args.output_midi}", flush=True)
    if viewer_result:
        print(f"Viewer written to {viewer_result['index_path']}", flush=True)
    if snapshot_result:
        print(f"Fresh viewer snapshot written to {snapshot_result['index_path']}", flush=True)


def main():
    parser = build_argument_parser()
    args = parser.parse_args()

    if args.list_devices:
        list_devices()
        return

    try:
        if args.session:
            run_session(args)
        else:
            run_live(args)
    except KeyboardInterrupt:
        print("\nStopped live transcription.")


if __name__ == "__main__":
    main()

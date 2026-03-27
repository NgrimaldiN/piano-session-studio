import pretty_midi


def _clamp_velocity(value):
    return max(0, min(int(value), 127))


def write_midi(notes, resolution=960):
    output_midi = pretty_midi.PrettyMIDI(resolution=resolution)

    piano_program = pretty_midi.instrument_name_to_program("Acoustic Grand Piano")
    piano = pretty_midi.Instrument(program=piano_program)

    for note in sorted(notes, key=lambda item: (float(item.start), float(item.end), int(item.pitch))):
        pitch = int(note.pitch)
        if pitch >= 0:
            start = float(note.start)
            end = max(float(note.end), start)
            if end <= start:
                continue

            piano.notes.append(
                pretty_midi.Note(
                    start=start,
                    end=end,
                    pitch=pitch,
                    velocity=_clamp_velocity(getattr(note, "velocity", 100)),
                )
            )
            continue

        control_number = abs(pitch)
        start = float(note.start)
        end = max(float(note.end), start)
        piano.control_changes.append(
            pretty_midi.ControlChange(
                control_number,
                _clamp_velocity(getattr(note, "velocity", 127)),
                start,
            )
        )
        piano.control_changes.append(pretty_midi.ControlChange(control_number, 0, end))

    output_midi.instruments.append(piano)
    return output_midi

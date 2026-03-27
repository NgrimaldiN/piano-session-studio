import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace

import pretty_midi

from piano_session_studio.midi import write_midi


def make_note(start, end, pitch, velocity=100):
    return SimpleNamespace(start=start, end=end, pitch=pitch, velocity=velocity)


class MidiExportTest(unittest.TestCase):
    def test_write_midi_exports_notes_and_control_changes(self):
        notes = [
            make_note(0.0, 0.75, 60, 96),
            make_note(0.2, 1.0, 64, 88),
            make_note(0.1, 1.1, -64, 127),
        ]

        with tempfile.TemporaryDirectory() as tmp_dir:
            midi_path = Path(tmp_dir) / "take.mid"
            write_midi(notes).write(midi_path)

            midi = pretty_midi.PrettyMIDI(str(midi_path))
            instrument = midi.instruments[0]

            self.assertEqual([note.pitch for note in instrument.notes], [60, 64])
            self.assertEqual(len(instrument.control_changes), 2)
            self.assertEqual(instrument.control_changes[0].number, 64)
            self.assertEqual(instrument.control_changes[0].value, 127)
            self.assertEqual(instrument.control_changes[1].value, 0)


if __name__ == "__main__":
    unittest.main()

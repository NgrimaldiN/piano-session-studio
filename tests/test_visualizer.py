import json
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace

from piano_session_studio.visualizer import (
    build_session_snapshot_dir,
    build_visualizer_data,
    sample_file_name_for_pitch_and_layer,
    write_visualizer_bundle,
)


def make_note(start, end, pitch, velocity=100):
    return SimpleNamespace(start=start, end=end, pitch=pitch, velocity=velocity)


class VisualizerExportTest(unittest.TestCase):
    def test_build_visualizer_data_sorts_notes_and_computes_duration(self):
        notes = [
            make_note(1.25, 1.75, 67, 80),
            make_note(0.10, 0.90, 60, 100),
            make_note(0.12, 0.88, 64, 95),
        ]

        data = build_visualizer_data(notes, title="Practice Take")

        self.assertEqual(data["title"], "Practice Take")
        self.assertAlmostEqual(data["duration"], 1.75, places=3)
        self.assertEqual(data["pitchRange"], {"min": 60, "max": 67})
        self.assertEqual([note["pitch"] for note in data["notes"]], [60, 64, 67])
        self.assertEqual(data["notes"][0]["sample"]["sourcePitch"], 60)
        self.assertEqual(data["notes"][1]["sample"]["sourcePitch"], 63)
        self.assertEqual(data["notes"][0]["sample"]["fileName"], "C4v12.mp3")
        self.assertEqual(data["notes"][0]["harmonicSample"]["fileName"], "harmSC4.mp3")
        self.assertNotIn("releaseSample", data["notes"][0])

    def test_write_visualizer_bundle_creates_self_contained_files(self):
        notes = [
            make_note(0.00, 0.50, 60, 100),
            make_note(0.00, 0.50, 64, 100),
            make_note(0.55, 1.10, 67, 90),
        ]

        with tempfile.TemporaryDirectory() as tmp_dir:
            output_dir = Path(tmp_dir) / "session-viewer"
            sample_source_root = Path(tmp_dir) / "source-samples"
            sample_source_root.mkdir()
            for file_name in {
                "C4v12.mp3",
                "Ds4v12.mp3",
                "A4v12.mp3",
                "harmSC4.mp3",
                "harmSDs4.mp3",
                "harmSFs4.mp3",
            }:
                (sample_source_root / file_name).write_bytes(b"fake-audio")

            result = write_visualizer_bundle(
                notes,
                output_dir,
                title="Session 1",
                sample_source_root=sample_source_root,
            )

            self.assertEqual(result["data_path"], output_dir / "session-data.json")
            self.assertTrue((output_dir / "index.html").exists())
            self.assertTrue((output_dir / "app.js").exists())
            self.assertTrue((output_dir / "viewer_core.js").exists())
            self.assertTrue((output_dir / "styles.css").exists())
            self.assertTrue((output_dir / "session-data.js").exists())
            self.assertTrue((output_dir / "samples" / "C4v12.mp3").exists())
            self.assertTrue((output_dir / "samples" / "harmSC4.mp3").exists())
            self.assertFalse((output_dir / "samples" / "rel40.mp3").exists())

            data = json.loads((output_dir / "session-data.json").read_text())
            self.assertEqual(data["title"], "Session 1")
            self.assertEqual(len(data["notes"]), 3)
            self.assertTrue(data["sampleLibrary"]["enabled"])
            html = (output_dir / "index.html").read_text()
            self.assertIn("session-data.js", html)
            self.assertIn("viewer_core.js", html)
            self.assertIn('id="speed-select"', html)
            self.assertIn('id="note-language-select"', html)
            self.assertIn('id="score-sheet"', html)

    def test_build_session_snapshot_dir_creates_stable_timestamped_path(self):
        snapshot_dir = build_session_snapshot_dir(
            Path("viewer-output/latest-session"),
            generated_at="2026-03-27T18:59:09.857860+00:00",
            title="Practice Take",
        )

        self.assertEqual(
            snapshot_dir,
            Path("viewer-output/session-history/20260327-185909-practice-take"),
        )

    def test_sample_file_name_for_pitch_and_layer_uses_salamander_naming(self):
        self.assertEqual(sample_file_name_for_pitch_and_layer(63, 12), "Ds4v12.mp3")


if __name__ == "__main__":
    unittest.main()

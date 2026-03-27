# Third-Party Software

This repository is a standalone project with its own git history, but it depends on and interoperates with upstream open-source projects:

- `transkun` by Yujia Yan for piano transcription inference.
  - Repo: <https://github.com/Yujia-Yan/Transkun>
  - License: MIT
- `@tonejs/piano` by Yotam Mann as a donor/reference for browser piano sample playback.
  - Repo: <https://github.com/tambien/Piano>
  - License: MIT
- Salamander Grand Piano as the underlying piano sample source used by the donor project.
  - Repo: <https://github.com/sfzinstruments/SalamanderGrandPiano>

The browser viewer can optionally bundle trimmed donor samples for a session when a local sample source is available.

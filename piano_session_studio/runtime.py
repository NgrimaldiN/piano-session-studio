import os
import sys
from pathlib import Path


REPO_ROOT = Path(__file__).resolve().parents[1]
WORKSPACE_ROOT = REPO_ROOT.parent
TRANSKUN_ENV_VAR = "PIANO_SESSION_TRANSKUN_PATH"
SAMPLE_ENV_VAR = "PIANO_SESSION_SAMPLE_SOURCE"


def _paths_from_env(var_name):
    raw_value = os.getenv(var_name)
    if not raw_value:
        return []
    return [Path(raw_value).expanduser()]


def _first_existing(paths):
    for path in paths:
        if path and path.exists():
            return path
    return None


def ensure_transkun_available():
    try:
        import transkun  # noqa: F401
        return
    except ImportError:
        pass

    candidates = [
        *_paths_from_env(TRANSKUN_ENV_VAR),
        WORKSPACE_ROOT / "transkun",
        REPO_ROOT / "vendor" / "transkun",
    ]

    for candidate in candidates:
        package_dir = candidate / "transkun"
        if not package_dir.exists():
            continue
        candidate_str = str(candidate)
        if candidate_str not in sys.path:
            sys.path.insert(0, candidate_str)
        try:
            import transkun  # noqa: F401
            return
        except ImportError:
            continue

    raise ImportError(
        "Could not import 'transkun'. Install it with 'pip install transkun', "
        f"set {TRANSKUN_ENV_VAR}, or place a clone at ../transkun."
    )


def resolve_sample_source_root(explicit_path=None):
    candidates = []
    if explicit_path:
        candidates.append(Path(explicit_path).expanduser())
    candidates.extend(_paths_from_env(SAMPLE_ENV_VAR))
    candidates.extend(
        [
            REPO_ROOT / "third_party" / "tonejs-piano" / "audio",
            WORKSPACE_ROOT / "audio-reference" / "tonejs-piano" / "audio",
        ]
    )

    resolved = _first_existing(candidates)
    if resolved is not None:
        return resolved

    if explicit_path:
        return Path(explicit_path).expanduser()

    if candidates:
        return candidates[0]

    return REPO_ROOT / "third_party" / "tonejs-piano" / "audio"

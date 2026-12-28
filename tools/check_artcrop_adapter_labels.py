#!/usr/bin/env python3
"""Check that every per-game art-crop file belongs to the adapter that is live.

`visual_index_active_<game>_artcrop.npz` names the adapter it was built with. If
that is not the active adapter, or it was built for another version of the game's
index, the matcher silently skips the artwork check for that game. That happened
in production from 2026-12-16 to 2026-12-27 for all four games.

Run it after ANY adapter or index swap; tools/deploy_backend.sh runs it on the VM
before every deploy. Standard library only, because the VM's system python runs it.

    python3 tools/check_artcrop_adapter_labels.py ~/spotlight/data

Exit 0 = all match, 1 = a mismatch or unreadable file. The last line of output is
`OK|...`, `WARN|...` (a game index has no art-crop file) or `MISMATCH|...`.
"""

import ast
import json
import re
import struct
import sys
import zipfile
from pathlib import Path


def npz_text(path, key):
    """A 0-d string out of an .npz without numpy."""
    with zipfile.ZipFile(str(path)) as archive:
        raw = archive.read(key + ".npy")
    if raw[:6] != b"\x93NUMPY":
        raise ValueError("not an npy member")
    wide = raw[6] >= 2
    start = 12 if wide else 10
    length = struct.unpack("<I" if wide else "<H", raw[8:start])[0]
    header = ast.literal_eval(raw[start:start + length].decode("latin1"))
    kind = re.match(r"^([<>=|])U(\d+)$", header["descr"])
    if not kind or header["shape"] != ():
        raise ValueError("%s is not a single string" % key)
    encoding = "utf-32-be" if kind.group(1) == ">" else "utf-32-le"
    return raw[start + length:].decode(encoding).rstrip("\x00")


def check(data_dir):
    """(problems, warnings, active adapter version, games that match)."""
    data_dir = Path(data_dir).expanduser()
    problems, warnings, matching = [], [], []
    metadata = data_dir / "visual-models" / "raw_visual_adapter_active_metadata.json"
    try:
        active = str(json.loads(metadata.read_text()).get("artifactVersion") or "")
    except (OSError, ValueError, AttributeError):
        active = ""
    if not active:
        return ["cannot read the active adapter's version from %s" % metadata], warnings, None, matching
    index_dir = data_dir / "visual-index"
    pattern = re.compile(r"^visual_index_active_([a-z0-9]+)_(?:manifest\.json|artcrop\.npz)$")
    names = {path.name for path in index_dir.glob("visual_index_active_*")}
    for game in sorted({found.group(1) for found in map(pattern.match, names) if found}):
        art = index_dir / ("visual_index_active_%s_artcrop.npz" % game)
        manifest = index_dir / ("visual_index_active_%s_manifest.json" % game)
        if not art.exists():
            warnings.append("%s has no art-crop file" % game)
            continue
        try:
            label = npz_text(art, "adapter")
            built_for = npz_text(art, "index_artifact_version")
            index_version = str(json.loads(manifest.read_text()).get("artifactVersion") or "")
        except Exception as exc:  # noqa: BLE001 - any unreadable file disables the check at runtime
            problems.append("%s is unreadable (%s)" % (game, exc))
            continue
        if label != active:
            problems.append("%s art-crop file is labelled %s" % (game, label))
        elif built_for != index_version:
            problems.append("%s art-crop file was built for index %s, not %s" % (game, built_for, index_version))
        else:
            matching.append(game)
    return problems, warnings, active, matching


def main(argv):
    problems, warnings, active, matching = check(argv[0] if argv else "~/spotlight/data")
    if problems:
        print("MISMATCH|active adapter %s; %s" % (active, "; ".join(problems)))
        return 1
    if warnings:
        print("WARN|active adapter %s; %s" % (active, "; ".join(warnings)))
        return 0
    print("OK|active adapter %s; matching: %s" % (active, ", ".join(matching) or "no game indexes"))
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))

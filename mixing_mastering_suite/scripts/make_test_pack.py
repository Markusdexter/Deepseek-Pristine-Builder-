#!/usr/bin/env python3
"""Generate the reusable seeded test signal pack and SHA-256 manifest."""

from __future__ import annotations

import argparse
from pathlib import Path

from mixing_mastering.testsignals import write_test_pack


def main() -> int:
    parser = argparse.ArgumentParser(description="Generate deterministic audio test stem pack + manifest.")
    parser.add_argument(
        "-o",
        "--output",
        type=Path,
        default=Path("test_signal_pack"),
        help="Destination directory for WAV files and manifest.json",
    )
    parser.add_argument("--sample-rate", type=int, default=48000, help="Sample rate in Hz (default: 48000)")
    parser.add_argument("--seed", type=int, default=42, help="Deterministic RNG seed (default: 42)")
    args = parser.parse_args()

    manifest_path = write_test_pack(args.output, sample_rate=args.sample_rate, seed=args.seed)
    print(f"Wrote test pack manifest: {manifest_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

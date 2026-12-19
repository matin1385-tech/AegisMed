#!/usr/bin/env python3
"""
MedPulse PdM — Real Public Benchmark Dataset Downloader & Preprocessor.

Downloads:
1. AI4I 2020 Predictive Maintenance Dataset (UCI ML Repository #601)
2. NASA C-MAPSS Turbofan Engine Degradation Dataset (FD001 - FD004)
"""

from __future__ import annotations

import argparse
import io
import os
import sys
import urllib.error
import urllib.request
import zipfile
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
RAW_DIR = ROOT_DIR / "data" / "raw"
PROCESSED_DIR = ROOT_DIR / "data" / "processed"

AI4I_URL = "https://archive.ics.uci.edu/ml/machine-learning-databases/00601/ai4i2020.csv"

CMAPSS_MIRRORS = [
    "https://raw.githubusercontent.com/hankroark/Turbofan-Engine-Degradation-Prediction/master/CMAPSSData/",
    "https://raw.githubusercontent.com/LahiruJayasinghe/RUL-Net/master/CMAPSSData/",
]

CMAPSS_FILES = [
    "train_FD001.txt",
    "test_FD001.txt",
    "RUL_FD001.txt",
    "train_FD002.txt",
    "test_FD002.txt",
    "RUL_FD002.txt",
    "train_FD003.txt",
    "test_FD003.txt",
    "RUL_FD003.txt",
    "train_FD004.txt",
    "test_FD004.txt",
    "RUL_FD004.txt",
]

CMAPSS_COLS = (
    ["unit_id", "cycle", "op_setting_1", "op_setting_2", "op_setting_3"]
    + [f"s{i}" for i in range(1, 22)]
)


def download_file(url: str, dest: Path, timeout: int = 30) -> bool:
    """Download a single file with a clean User-Agent header."""
    dest.parent.mkdir(parents=True, exist_ok=True)
    req = urllib.request.Request(url, headers={"User-Agent": "MedPulse-PdM/1.0"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            data = resp.read()
        dest.write_bytes(data)
        return True
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        print(f"  [WARN] Failed to fetch {url}: {exc}", file=sys.stderr)
        return False


def fetch_ai4i() -> Path | None:
    """Download AI4I 2020 CSV from UCI ML Repository."""
    dest = RAW_DIR / "ai4i2020.csv"
    if dest.exists() and dest.stat().st_size > 100_000:
        print(f"[OK] AI4I 2020 already cached at {dest}")
        return dest

    print(f"[INFO] Downloading AI4I 2020 from {AI4I_URL} ...")
    if download_file(AI4I_URL, dest):
        lines = len(dest.read_text(encoding="utf-8").splitlines())
        print(f"[OK] Saved {dest} ({lines} lines)")
        return dest
    return None


def fetch_cmapss(subsets: tuple[str, ...] = ("FD001",)) -> list[Path]:
    """Download NASA C-MAPSS files from verified public mirrors."""
    cmapss_dir = RAW_DIR / "cmapss"
    cmapss_dir.mkdir(parents=True, exist_ok=True)
    saved: list[Path] = []

    target_files = [
        f for f in CMAPSS_FILES if any(sub in f for sub in subsets)
    ]

    for fname in target_files:
        dest = cmapss_dir / fname
        if dest.exists() and dest.stat().st_size > 100:
            print(f"[OK] C-MAPSS {fname} already cached")
            saved.append(dest)
            continue

        ok = False
        for mirror in CMAPSS_MIRRORS:
            url = f"{mirror}{fname}"
            print(f"[INFO] Downloading {fname} from {mirror} ...")
            if download_file(url, dest):
                saved.append(dest)
                ok = True
                break
        if not ok:
            print(f"[ERR] Could not download {fname} from any mirror.", file=sys.stderr)
    return saved


def main() -> int:
    parser = argparse.ArgumentParser(description="Download real PdM benchmark datasets")
    parser.add_argument(
        "--subsets",
        nargs="+",
        default=["FD001"],
        help="C-MAPSS subsets to download (e.g. FD001 FD002 FD003 FD004)",
    )
    args = parser.parse_args()

    RAW_DIR.mkdir(parents=True, exist_ok=True)
    PROCESSED_DIR.mkdir(parents=True, exist_ok=True)

    ai4i_path = fetch_ai4i()
    cmapss_paths = fetch_cmapss(tuple(args.subsets))

    if not ai4i_path and not cmapss_paths:
        print("[ERR] No datasets downloaded.", file=sys.stderr)
        return 1

    print("[DONE] Dataset acquisition complete.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

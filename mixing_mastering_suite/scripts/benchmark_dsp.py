"""Micro-benchmark comparing sample-accurate vs block-accelerated DSP envelope smoothing and chain throughput."""

from __future__ import annotations

import time

import numpy as np

from mixing_mastering import (
    AudioBuffer,
    Compressor,
    CompressorConfig,
    MasteringChain,
    get_preset,
)
from mixing_mastering.dynamics import HAS_NUMBA, _smooth_envelope


def run_benchmarks(duration_s: float = 10.0, sample_rate: int = 48000) -> None:
    rng = np.random.default_rng(1234)
    n = round(duration_s * sample_rate)
    detector = np.abs(rng.normal(0.0, 12.0, size=n))

    print(f"DSP Benchmark ({duration_s:.1f}s stereo @ {sample_rate} Hz | Numba JIT: {HAS_NUMBA})")
    print("-" * 68)

    for block_size in (1, 16, 32):
        t0 = time.perf_counter()
        env = _smooth_envelope(detector, attack_ms=10.0, release_ms=100.0, sample_rate=sample_rate, block_size=block_size)
        dt = time.perf_counter() - t0
        rt_factor = duration_s / max(dt, 1e-9)
        print(f"Envelope smooth (block={block_size:2d}): {dt*1000:7.2f} ms | {rt_factor:7.1f}x realtime | mean={float(np.mean(env)):.3f}")

    audio = AudioBuffer(samples=rng.normal(0.0, 0.12, size=(2, n)), sample_rate=sample_rate)

    for blk in (1, 16):
        comp = Compressor(CompressorConfig(threshold_db=-18.0, ratio=3.0, envelope_block_size=blk))
        t0 = time.perf_counter()
        comp.process(audio)
        dt = time.perf_counter() - t0
        print(f"Compressor      (block={blk:2d}): {dt*1000:7.2f} ms | {duration_s/max(dt,1e-9):7.1f}x realtime")

    chain = MasteringChain(get_preset("pop").config)
    t0 = time.perf_counter()
    chain.process(audio)
    dt = time.perf_counter() - t0
    print(f"Full Pop MasteringChain  : {dt*1000:7.2f} ms | {duration_s/max(dt,1e-9):7.1f}x realtime")


if __name__ == "__main__":
    run_benchmarks()

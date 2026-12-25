"""Genre-specific mastering presets, target acoustic profiles, and JSON persistence."""

from __future__ import annotations

import json
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any

from .chain import MasteringChainConfig
from .dynamics import CompressorConfig, LimiterConfig, MultibandCompressorConfig
from .effects import SaturationConfig
from .eq import EQBand, ParametricEQConfig
from .filters import FilterType
from .stereo import StereoImagerConfig
from .types import PresetError


@dataclass(frozen=True)
class GenreTarget:
    """Reference acoustic target metrics for a musical or broadcast genre."""

    genre: str
    target_lufs: float
    ceiling_dbtp: float
    target_lra_min: float
    target_lra_max: float
    target_crest_min_db: float
    target_crest_max_db: float
    target_tilt_db_per_oct: float
    target_ms_ratio_db: float
    mono_bass_hz: float
    band_targets_rel_db: dict[str, float]

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass
class MasteringPreset:
    """Named mastering preset combining a human description, GenreTarget, and MasteringChainConfig."""

    name: str
    description: str
    target: GenreTarget
    config: MasteringChainConfig

    def to_dict(self) -> dict[str, Any]:
        return {
            "name": self.name,
            "description": self.description,
            "target": self.target.to_dict(),
            "config": self.config.to_dict(),
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> MasteringPreset:
        try:
            target_raw = data["target"]
            target = GenreTarget(
                genre=str(target_raw["genre"]),
                target_lufs=float(target_raw["target_lufs"]),
                ceiling_dbtp=float(target_raw["ceiling_dbtp"]),
                target_lra_min=float(target_raw["target_lra_min"]),
                target_lra_max=float(target_raw["target_lra_max"]),
                target_crest_min_db=float(target_raw["target_crest_min_db"]),
                target_crest_max_db=float(target_raw["target_crest_max_db"]),
                target_tilt_db_per_oct=float(target_raw["target_tilt_db_per_oct"]),
                target_ms_ratio_db=float(target_raw["target_ms_ratio_db"]),
                mono_bass_hz=float(target_raw["mono_bass_hz"]),
                band_targets_rel_db={k: float(v) for k, v in target_raw["band_targets_rel_db"].items()},
            )
            return cls(
                name=str(data["name"]),
                description=str(data.get("description", "")),
                target=target,
                config=MasteringChainConfig.from_dict(data["config"]),
            )
        except KeyError as exc:
            raise PresetError(f"Missing required preset field: {exc}") from exc


def _build_builtin_presets() -> dict[str, MasteringPreset]:
    """Construct the built-in catalog of genre mastering presets."""
    presets: dict[str, MasteringPreset] = {}

    def _register(p: MasteringPreset) -> None:
        presets[p.name.lower()] = p

    # 1. Pop
    _register(
        MasteringPreset(
            name="pop",
            description="Modern commercial pop: polished vocal presence, tight controlled low-end, streaming-ready loudness.",
            target=GenreTarget(
                genre="pop",
                target_lufs=-11.0,
                ceiling_dbtp=-1.0,
                target_lra_min=4.0,
                target_lra_max=8.0,
                target_crest_min_db=7.5,
                target_crest_max_db=11.5,
                target_tilt_db_per_oct=-3.2,
                target_ms_ratio_db=-6.5,
                mono_bass_hz=120.0,
                band_targets_rel_db={"sub": 3.0, "bass": 4.0, "low_mid": 0.5, "mid": -0.5, "upper_mid": -1.5, "presence": -2.0, "air": -3.5},
            ),
            config=MasteringChainConfig(
                name="pop",
                eq=ParametricEQConfig(
                    bands=[
                        EQBand(freq_hz=28.0, filter_type=FilterType.HIGHPASS, q=0.707),
                        EQBand(freq_hz=65.0, gain_db=1.0, q=0.8, filter_type=FilterType.LOWSHELF),
                        EQBand(freq_hz=280.0, gain_db=-1.0, q=1.4, filter_type=FilterType.PEAK),
                        EQBand(freq_hz=3200.0, gain_db=1.2, q=1.2, filter_type=FilterType.PEAK),
                        EQBand(freq_hz=11000.0, gain_db=1.5, q=0.7, filter_type=FilterType.HIGHSHELF),
                    ]
                ),
                bus_comp=CompressorConfig(threshold_db=-16.0, ratio=2.2, attack_ms=20.0, release_ms=110.0, knee_db=6.0, auto_makeup=True, enabled=True),
                saturation=SaturationConfig(mode="tape", drive_db=2.0, mix=0.15, enabled=True),
                stereo=StereoImagerConfig(band_widths=[0.0, 1.0, 1.12, 1.2], mono_bass_hz=120.0, enabled=True),
                limiter=LimiterConfig(ceiling_db=-1.0, lookahead_ms=5.0, release_ms=70.0),
                target_lufs=-11.0,
            ),
        )
    )

    # 2. Rock
    _register(
        MasteringPreset(
            name="rock",
            description="Punchy rock master: midrange grit, controlled snare transients, tape glue, wide guitars.",
            target=GenreTarget(
                genre="rock",
                target_lufs=-10.5,
                ceiling_dbtp=-1.0,
                target_lra_min=4.5,
                target_lra_max=9.0,
                target_crest_min_db=8.0,
                target_crest_max_db=12.5,
                target_tilt_db_per_oct=-3.0,
                target_ms_ratio_db=-6.0,
                mono_bass_hz=110.0,
                band_targets_rel_db={"sub": 1.5, "bass": 3.5, "low_mid": 1.5, "mid": 0.5, "upper_mid": -0.5, "presence": -2.0, "air": -4.5},
            ),
            config=MasteringChainConfig(
                name="rock",
                eq=ParametricEQConfig(
                    bands=[
                        EQBand(freq_hz=32.0, filter_type=FilterType.HIGHPASS, q=0.707),
                        EQBand(freq_hz=90.0, gain_db=1.2, q=1.0, filter_type=FilterType.PEAK),
                        EQBand(freq_hz=350.0, gain_db=-1.2, q=1.5, filter_type=FilterType.PEAK),
                        EQBand(freq_hz=2500.0, gain_db=1.0, q=1.1, filter_type=FilterType.PEAK),
                        EQBand(freq_hz=9500.0, gain_db=1.0, q=0.7, filter_type=FilterType.HIGHSHELF),
                    ]
                ),
                bus_comp=CompressorConfig(threshold_db=-15.0, ratio=2.8, attack_ms=25.0, release_ms=90.0, knee_db=5.0, auto_makeup=True, enabled=True),
                saturation=SaturationConfig(mode="tube", drive_db=3.0, warmth=0.25, mix=0.22, enabled=True),
                stereo=StereoImagerConfig(band_widths=[0.0, 1.05, 1.15, 1.15], mono_bass_hz=110.0, enabled=True),
                limiter=LimiterConfig(ceiling_db=-1.0, lookahead_ms=4.0, release_ms=65.0),
                target_lufs=-10.5,
            ),
        )
    )

    # 3. EDM
    _register(
        MasteringPreset(
            name="edm",
            description="Club & festival EDM: deep mono sub-bass, multiband punch, sparkling highs, high loudness.",
            target=GenreTarget(
                genre="edm",
                target_lufs=-8.5,
                ceiling_dbtp=-0.8,
                target_lra_min=3.0,
                target_lra_max=6.5,
                target_crest_min_db=6.0,
                target_crest_max_db=9.5,
                target_tilt_db_per_oct=-3.5,
                target_ms_ratio_db=-5.5,
                mono_bass_hz=140.0,
                band_targets_rel_db={"sub": 5.0, "bass": 4.5, "low_mid": -0.5, "mid": -1.5, "upper_mid": -1.5, "presence": -2.0, "air": -4.0},
            ),
            config=MasteringChainConfig(
                name="edm",
                eq=ParametricEQConfig(
                    bands=[
                        EQBand(freq_hz=26.0, filter_type=FilterType.HIGHPASS, q=0.707),
                        EQBand(freq_hz=55.0, gain_db=1.8, q=0.9, filter_type=FilterType.LOWSHELF),
                        EQBand(freq_hz=260.0, gain_db=-1.5, q=1.5, filter_type=FilterType.PEAK),
                        EQBand(freq_hz=10000.0, gain_db=1.8, q=0.7, filter_type=FilterType.HIGHSHELF),
                    ]
                ),
                multiband_comp=MultibandCompressorConfig(
                    crossover_freqs=(120.0, 2200.0, 8000.0),
                    bands=[
                        CompressorConfig(threshold_db=-18.0, ratio=3.5, attack_ms=15.0, release_ms=120.0, sidechain_hpf_hz=None),
                        CompressorConfig(threshold_db=-18.0, ratio=2.5, attack_ms=12.0, release_ms=100.0, sidechain_hpf_hz=None),
                        CompressorConfig(threshold_db=-19.0, ratio=2.5, attack_ms=8.0, release_ms=80.0, sidechain_hpf_hz=None),
                        CompressorConfig(threshold_db=-20.0, ratio=2.2, attack_ms=6.0, release_ms=70.0, sidechain_hpf_hz=None),
                    ],
                    enabled=True,
                ),
                saturation=SaturationConfig(mode="exciter", drive_db=2.5, exciter_freq_hz=4000.0, mix=0.14, enabled=True),
                stereo=StereoImagerConfig(band_widths=[0.0, 1.0, 1.18, 1.25], mono_bass_hz=140.0, enabled=True),
                limiter=LimiterConfig(ceiling_db=-0.8, lookahead_ms=4.0, release_ms=55.0),
                target_lufs=-8.5,
            ),
        )
    )

    # 4. Hip-Hop
    _register(
        MasteringPreset(
            name="hiphop",
            description="Modern hip-hop & trap: authoritative 808 sub, crisp hi-hat air, clean vocal pocket.",
            target=GenreTarget(
                genre="hiphop",
                target_lufs=-9.5,
                ceiling_dbtp=-1.0,
                target_lra_min=3.5,
                target_lra_max=7.5,
                target_crest_min_db=6.5,
                target_crest_max_db=10.5,
                target_tilt_db_per_oct=-3.8,
                target_ms_ratio_db=-6.5,
                mono_bass_hz=130.0,
                band_targets_rel_db={"sub": 5.5, "bass": 4.5, "low_mid": 0.0, "mid": -1.0, "upper_mid": -2.0, "presence": -2.5, "air": -4.5},
            ),
            config=MasteringChainConfig(
                name="hiphop",
                eq=ParametricEQConfig(
                    bands=[
                        EQBand(freq_hz=25.0, filter_type=FilterType.HIGHPASS, q=0.707),
                        EQBand(freq_hz=50.0, gain_db=2.0, q=0.85, filter_type=FilterType.PEAK),
                        EQBand(freq_hz=250.0, gain_db=-1.4, q=1.4, filter_type=FilterType.PEAK),
                        EQBand(freq_hz=3500.0, gain_db=1.0, q=1.2, filter_type=FilterType.PEAK),
                        EQBand(freq_hz=12000.0, gain_db=1.5, q=0.7, filter_type=FilterType.HIGHSHELF),
                    ]
                ),
                bus_comp=CompressorConfig(threshold_db=-16.0, ratio=2.6, attack_ms=22.0, release_ms=100.0, sidechain_hpf_hz=110.0, auto_makeup=True, enabled=True),
                saturation=SaturationConfig(mode="soft_clip", drive_db=2.5, mix=0.18, enabled=True),
                stereo=StereoImagerConfig(band_widths=[0.0, 1.0, 1.12, 1.2], mono_bass_hz=130.0, enabled=True),
                limiter=LimiterConfig(ceiling_db=-1.0, lookahead_ms=5.0, release_ms=65.0),
                target_lufs=-9.5,
            ),
        )
    )

    # 5. Jazz
    _register(
        MasteringPreset(
            name="jazz",
            description="Dynamic acoustic jazz: transparent linear-phase EQ, gentle glue, preserved transient life.",
            target=GenreTarget(
                genre="jazz",
                target_lufs=-16.0,
                ceiling_dbtp=-1.0,
                target_lra_min=8.0,
                target_lra_max=15.0,
                target_crest_min_db=12.0,
                target_crest_max_db=18.0,
                target_tilt_db_per_oct=-3.5,
                target_ms_ratio_db=-7.5,
                mono_bass_hz=90.0,
                band_targets_rel_db={"sub": 1.0, "bass": 3.5, "low_mid": 2.0, "mid": 0.5, "upper_mid": -1.0, "presence": -2.5, "air": -3.5},
            ),
            config=MasteringChainConfig(
                name="jazz",
                eq=ParametricEQConfig(
                    linear_phase=True,
                    bands=[
                        EQBand(freq_hz=24.0, filter_type=FilterType.HIGHPASS, q=0.707),
                        EQBand(freq_hz=120.0, gain_db=0.6, q=0.8, filter_type=FilterType.LOWSHELF),
                        EQBand(freq_hz=10000.0, gain_db=0.8, q=0.7, filter_type=FilterType.HIGHSHELF),
                    ],
                ),
                bus_comp=CompressorConfig(threshold_db=-22.0, ratio=1.5, attack_ms=35.0, release_ms=180.0, knee_db=8.0, auto_makeup=True, enabled=True),
                saturation=SaturationConfig(mode="tape", drive_db=1.2, mix=0.10, enabled=True),
                stereo=StereoImagerConfig(band_widths=[0.0, 1.0, 1.02, 1.05], mono_bass_hz=90.0, enabled=True),
                limiter=LimiterConfig(ceiling_db=-1.0, lookahead_ms=6.0, release_ms=120.0),
                target_lufs=-16.0,
            ),
        )
    )

    # 6. Classical
    _register(
        MasteringPreset(
            name="classical",
            description="Audiophile classical & orchestral: ultra-transparent linear-phase shaping and wide dynamic range.",
            target=GenreTarget(
                genre="classical",
                target_lufs=-18.0,
                ceiling_dbtp=-1.0,
                target_lra_min=10.0,
                target_lra_max=20.0,
                target_crest_min_db=14.0,
                target_crest_max_db=22.0,
                target_tilt_db_per_oct=-4.0,
                target_ms_ratio_db=-7.0,
                mono_bass_hz=60.0,
                band_targets_rel_db={"sub": 1.0, "bass": 3.0, "low_mid": 2.5, "mid": 1.0, "upper_mid": -1.0, "presence": -2.5, "air": -4.0},
            ),
            config=MasteringChainConfig(
                name="classical",
                eq=ParametricEQConfig(
                    linear_phase=True,
                    bands=[
                        EQBand(freq_hz=20.0, filter_type=FilterType.HIGHPASS, q=0.707),
                        EQBand(freq_hz=12000.0, gain_db=0.5, q=0.7, filter_type=FilterType.HIGHSHELF),
                    ],
                ),
                bus_comp=CompressorConfig(enabled=False),
                saturation=SaturationConfig(enabled=False),
                stereo=StereoImagerConfig(enabled=False),
                limiter=LimiterConfig(ceiling_db=-1.0, lookahead_ms=8.0, release_ms=160.0),
                target_lufs=-18.0,
            ),
        )
    )

    # 7. Lo-Fi
    _register(
        MasteringPreset(
            name="lofi",
            description="Warm lo-fi beats: rolled-off highs, cozy tape saturation, relaxed dynamics.",
            target=GenreTarget(
                genre="lofi",
                target_lufs=-14.0,
                ceiling_dbtp=-1.0,
                target_lra_min=4.5,
                target_lra_max=9.0,
                target_crest_min_db=8.5,
                target_crest_max_db=13.0,
                target_tilt_db_per_oct=-4.8,
                target_ms_ratio_db=-8.0,
                mono_bass_hz=130.0,
                band_targets_rel_db={"sub": 3.5, "bass": 4.5, "low_mid": 2.5, "mid": 0.5, "upper_mid": -2.0, "presence": -4.0, "air": -5.0},
            ),
            config=MasteringChainConfig(
                name="lofi",
                eq=ParametricEQConfig(
                    bands=[
                        EQBand(freq_hz=30.0, filter_type=FilterType.HIGHPASS, q=0.707),
                        EQBand(freq_hz=110.0, gain_db=1.5, q=0.8, filter_type=FilterType.LOWSHELF),
                        EQBand(freq_hz=6500.0, gain_db=-2.5, q=0.7, filter_type=FilterType.HIGHSHELF),
                        EQBand(freq_hz=13000.0, filter_type=FilterType.LOWPASS, q=0.707),
                    ]
                ),
                bus_comp=CompressorConfig(threshold_db=-18.0, ratio=2.4, attack_ms=25.0, release_ms=140.0, knee_db=6.0, auto_makeup=True, enabled=True),
                saturation=SaturationConfig(mode="tape", drive_db=4.5, mix=0.35, enabled=True),
                stereo=StereoImagerConfig(band_widths=[0.0, 0.95, 1.05, 1.05], mono_bass_hz=130.0, enabled=True),
                limiter=LimiterConfig(ceiling_db=-1.0, lookahead_ms=5.0, release_ms=90.0),
                target_lufs=-14.0,
            ),
        )
    )

    # 8. Podcast / Spoken Word
    _register(
        MasteringPreset(
            name="podcast",
            description="Broadcast & podcast voice: rumble removal, speech intelligibility boost, consistent -16 LUFS.",
            target=GenreTarget(
                genre="podcast",
                target_lufs=-16.0,
                ceiling_dbtp=-1.5,
                target_lra_min=3.0,
                target_lra_max=7.0,
                target_crest_min_db=9.0,
                target_crest_max_db=14.0,
                target_tilt_db_per_oct=-3.5,
                target_ms_ratio_db=-18.0,
                mono_bass_hz=200.0,
                band_targets_rel_db={"sub": -4.0, "bass": 2.0, "low_mid": 2.5, "mid": 2.5, "upper_mid": 1.0, "presence": -1.0, "air": -3.0},
            ),
            config=MasteringChainConfig(
                name="podcast",
                eq=ParametricEQConfig(
                    bands=[
                        EQBand(freq_hz=80.0, filter_type=FilterType.HIGHPASS, q=0.707),
                        EQBand(freq_hz=240.0, gain_db=-1.5, q=1.5, filter_type=FilterType.PEAK),
                        EQBand(freq_hz=3000.0, gain_db=2.0, q=1.1, filter_type=FilterType.PEAK),
                        EQBand(freq_hz=7500.0, gain_db=-1.0, q=2.0, filter_type=FilterType.PEAK),
                    ]
                ),
                bus_comp=CompressorConfig(threshold_db=-22.0, ratio=3.2, attack_ms=8.0, release_ms=110.0, knee_db=6.0, sidechain_hpf_hz=100.0, auto_makeup=True, enabled=True),
                saturation=SaturationConfig(enabled=False),
                stereo=StereoImagerConfig(band_widths=[0.0, 0.5, 0.8, 0.8], mono_bass_hz=200.0, enabled=True),
                limiter=LimiterConfig(ceiling_db=-1.5, lookahead_ms=5.0, release_ms=80.0),
                target_lufs=-16.0,
            ),
        )
    )

    # 9. Streaming Neutral
    _register(
        MasteringPreset(
            name="streaming_neutral",
            description="Balanced -14 LUFS / -1.0 dBTP streaming standard with minimal coloration.",
            target=GenreTarget(
                genre="streaming_neutral",
                target_lufs=-14.0,
                ceiling_dbtp=-1.0,
                target_lra_min=5.0,
                target_lra_max=10.0,
                target_crest_min_db=9.0,
                target_crest_max_db=14.0,
                target_tilt_db_per_oct=-3.3,
                target_ms_ratio_db=-7.0,
                mono_bass_hz=100.0,
                band_targets_rel_db={"sub": 2.5, "bass": 3.5, "low_mid": 1.0, "mid": 0.0, "upper_mid": -1.0, "presence": -2.0, "air": -4.0},
            ),
            config=MasteringChainConfig(
                name="streaming_neutral",
                eq=ParametricEQConfig(
                    bands=[
                        EQBand(freq_hz=25.0, filter_type=FilterType.HIGHPASS, q=0.707),
                    ]
                ),
                bus_comp=CompressorConfig(threshold_db=-18.0, ratio=1.8, attack_ms=25.0, release_ms=130.0, knee_db=6.0, auto_makeup=True, enabled=True),
                saturation=SaturationConfig(enabled=False),
                stereo=StereoImagerConfig(band_widths=[0.0, 1.0, 1.0, 1.0], mono_bass_hz=100.0, enabled=True),
                limiter=LimiterConfig(ceiling_db=-1.0, lookahead_ms=5.0, release_ms=85.0),
                target_lufs=-14.0,
            ),
        )
    )


    # 10. Metal
    _register(
        MasteringPreset(
            name="metal",
            description="Modern metal: tight palm-muted low end, surgical mud cut, aggressive bus glue and loudness.",
            target=GenreTarget(
                genre="metal",
                target_lufs=-8.5,
                ceiling_dbtp=-0.8,
                target_lra_min=2.5,
                target_lra_max=6.0,
                target_crest_min_db=6.0,
                target_crest_max_db=9.5,
                target_tilt_db_per_oct=-2.6,
                target_ms_ratio_db=-5.5,
                mono_bass_hz=125.0,
                band_targets_rel_db={"sub": 1.0, "bass": 3.5, "low_mid": 0.5, "mid": 0.5, "upper_mid": 0.5, "presence": -1.5, "air": -4.5},
            ),
            config=MasteringChainConfig(
                name="metal",
                eq=ParametricEQConfig(
                    bands=[
                        EQBand(freq_hz=35.0, filter_type=FilterType.HIGHPASS, q=0.707),
                        EQBand(freq_hz=75.0, gain_db=1.0, q=1.0, filter_type=FilterType.PEAK),
                        EQBand(freq_hz=310.0, gain_db=-1.8, q=1.6, filter_type=FilterType.PEAK),
                        EQBand(freq_hz=2800.0, gain_db=1.2, q=1.2, filter_type=FilterType.PEAK),
                        EQBand(freq_hz=9000.0, gain_db=1.2, q=0.7, filter_type=FilterType.HIGHSHELF),
                    ]
                ),
                multiband_comp=MultibandCompressorConfig(
                    crossover_freqs=(130.0, 2000.0, 7500.0),
                    bands=[
                        CompressorConfig(threshold_db=-17.0, ratio=4.0, attack_ms=10.0, release_ms=90.0, sidechain_hpf_hz=None),
                        CompressorConfig(threshold_db=-17.0, ratio=2.8, attack_ms=15.0, release_ms=95.0, sidechain_hpf_hz=None),
                        CompressorConfig(threshold_db=-18.0, ratio=2.6, attack_ms=10.0, release_ms=80.0, sidechain_hpf_hz=None),
                        CompressorConfig(threshold_db=-19.0, ratio=2.2, attack_ms=8.0, release_ms=70.0, sidechain_hpf_hz=None),
                    ],
                    enabled=True,
                ),
                saturation=SaturationConfig(mode="tube", drive_db=2.8, warmth=0.2, mix=0.18, enabled=True),
                stereo=StereoImagerConfig(band_widths=[0.0, 1.05, 1.15, 1.18], mono_bass_hz=125.0, enabled=True),
                limiter=LimiterConfig(ceiling_db=-0.8, lookahead_ms=4.0, release_ms=55.0),
                target_lufs=-8.5,
            ),
        )
    )

    # 11. R&B / Neo-Soul
    _register(
        MasteringPreset(
            name="rnb",
            description="Silky R&B & Neo-Soul: lush deep sub, warm velvety mids, smooth vocal air.",
            target=GenreTarget(
                genre="rnb",
                target_lufs=-11.5,
                ceiling_dbtp=-1.0,
                target_lra_min=4.5,
                target_lra_max=9.0,
                target_crest_min_db=8.0,
                target_crest_max_db=12.5,
                target_tilt_db_per_oct=-3.7,
                target_ms_ratio_db=-6.5,
                mono_bass_hz=115.0,
                band_targets_rel_db={"sub": 4.5, "bass": 4.5, "low_mid": 1.0, "mid": -0.5, "upper_mid": -1.5, "presence": -2.5, "air": -5.5},
            ),
            config=MasteringChainConfig(
                name="rnb",
                eq=ParametricEQConfig(
                    bands=[
                        EQBand(freq_hz=26.0, filter_type=FilterType.HIGHPASS, q=0.707),
                        EQBand(freq_hz=55.0, gain_db=1.5, q=0.8, filter_type=FilterType.LOWSHELF),
                        EQBand(freq_hz=260.0, gain_db=-0.8, q=1.3, filter_type=FilterType.PEAK),
                        EQBand(freq_hz=11500.0, gain_db=1.4, q=0.7, filter_type=FilterType.HIGHSHELF),
                    ]
                ),
                bus_comp=CompressorConfig(threshold_db=-17.0, ratio=2.0, attack_ms=25.0, release_ms=130.0, knee_db=7.0, auto_makeup=True, enabled=True),
                saturation=SaturationConfig(mode="tape", drive_db=2.2, mix=0.18, enabled=True),
                stereo=StereoImagerConfig(band_widths=[0.0, 1.0, 1.12, 1.18], mono_bass_hz=115.0, enabled=True),
                limiter=LimiterConfig(ceiling_db=-1.0, lookahead_ms=5.0, release_ms=80.0),
                target_lufs=-11.5,
            ),
        )
    )

    # 12. Country
    _register(
        MasteringPreset(
            name="country",
            description="Modern Nashville country: crisp acoustic guitars, clear lead vocal, warm balanced punch.",
            target=GenreTarget(
                genre="country",
                target_lufs=-11.5,
                ceiling_dbtp=-1.0,
                target_lra_min=5.0,
                target_lra_max=9.5,
                target_crest_min_db=8.5,
                target_crest_max_db=13.0,
                target_tilt_db_per_oct=-3.1,
                target_ms_ratio_db=-6.8,
                mono_bass_hz=105.0,
                band_targets_rel_db={"sub": 1.5, "bass": 3.5, "low_mid": 1.5, "mid": 0.5, "upper_mid": -0.5, "presence": -2.0, "air": -4.5},
            ),
            config=MasteringChainConfig(
                name="country",
                eq=ParametricEQConfig(
                    bands=[
                        EQBand(freq_hz=30.0, filter_type=FilterType.HIGHPASS, q=0.707),
                        EQBand(freq_hz=100.0, gain_db=0.8, q=0.9, filter_type=FilterType.PEAK),
                        EQBand(freq_hz=320.0, gain_db=-0.9, q=1.4, filter_type=FilterType.PEAK),
                        EQBand(freq_hz=3400.0, gain_db=1.1, q=1.1, filter_type=FilterType.PEAK),
                        EQBand(freq_hz=10500.0, gain_db=1.2, q=0.7, filter_type=FilterType.HIGHSHELF),
                    ]
                ),
                bus_comp=CompressorConfig(threshold_db=-17.5, ratio=2.2, attack_ms=22.0, release_ms=115.0, knee_db=6.0, auto_makeup=True, enabled=True),
                saturation=SaturationConfig(mode="tape", drive_db=1.8, mix=0.14, enabled=True),
                stereo=StereoImagerConfig(band_widths=[0.0, 1.0, 1.08, 1.12], mono_bass_hz=105.0, enabled=True),
                limiter=LimiterConfig(ceiling_db=-1.0, lookahead_ms=5.0, release_ms=80.0),
                target_lufs=-11.5,
            ),
        )
    )

    # 13. Ambient / Cinematic
    _register(
        MasteringPreset(
            name="ambient",
            description="Spacious ambient & cinematic: linear-phase transparency, wide stereo field, natural dynamics.",
            target=GenreTarget(
                genre="ambient",
                target_lufs=-16.5,
                ceiling_dbtp=-1.0,
                target_lra_min=7.5,
                target_lra_max=16.0,
                target_crest_min_db=11.0,
                target_crest_max_db=19.0,
                target_tilt_db_per_oct=-4.2,
                target_ms_ratio_db=-5.0,
                mono_bass_hz=75.0,
                band_targets_rel_db={"sub": 3.0, "bass": 3.5, "low_mid": 2.0, "mid": 0.0, "upper_mid": -1.5, "presence": -3.0, "air": -4.0},
            ),
            config=MasteringChainConfig(
                name="ambient",
                eq=ParametricEQConfig(
                    linear_phase=True,
                    bands=[
                        EQBand(freq_hz=22.0, filter_type=FilterType.HIGHPASS, q=0.707),
                        EQBand(freq_hz=9500.0, gain_db=0.9, q=0.65, filter_type=FilterType.HIGHSHELF),
                    ],
                ),
                bus_comp=CompressorConfig(threshold_db=-22.0, ratio=1.4, attack_ms=40.0, release_ms=200.0, knee_db=8.0, auto_makeup=True, enabled=True),
                saturation=SaturationConfig(enabled=False),
                stereo=StereoImagerConfig(band_widths=[0.0, 1.05, 1.15, 1.25], mono_bass_hz=75.0, enabled=True),
                limiter=LimiterConfig(ceiling_db=-1.0, lookahead_ms=7.0, release_ms=140.0),
                target_lufs=-16.5,
            ),
        )
    )

    # 14. Drum & Bass
    _register(
        MasteringPreset(
            name="dnb",
            description="High-impact Drum & Bass: surgical mono sub, snappy snare transients, loud competitive ceiling.",
            target=GenreTarget(
                genre="dnb",
                target_lufs=-8.0,
                ceiling_dbtp=-0.8,
                target_lra_min=2.5,
                target_lra_max=6.0,
                target_crest_min_db=5.5,
                target_crest_max_db=9.0,
                target_tilt_db_per_oct=-3.3,
                target_ms_ratio_db=-5.8,
                mono_bass_hz=145.0,
                band_targets_rel_db={"sub": 5.5, "bass": 4.0, "low_mid": -1.0, "mid": -1.0, "upper_mid": -1.5, "presence": -2.0, "air": -4.0},
            ),
            config=MasteringChainConfig(
                name="dnb",
                eq=ParametricEQConfig(
                    bands=[
                        EQBand(freq_hz=28.0, filter_type=FilterType.HIGHPASS, q=0.707),
                        EQBand(freq_hz=52.0, gain_db=1.8, q=0.9, filter_type=FilterType.PEAK),
                        EQBand(freq_hz=260.0, gain_db=-1.6, q=1.5, filter_type=FilterType.PEAK),
                        EQBand(freq_hz=9000.0, gain_db=1.5, q=0.7, filter_type=FilterType.HIGHSHELF),
                    ]
                ),
                multiband_comp=MultibandCompressorConfig(
                    crossover_freqs=(135.0, 2200.0, 8000.0),
                    bands=[
                        CompressorConfig(threshold_db=-17.0, ratio=4.0, attack_ms=12.0, release_ms=95.0, sidechain_hpf_hz=None),
                        CompressorConfig(threshold_db=-18.0, ratio=2.8, attack_ms=10.0, release_ms=80.0, sidechain_hpf_hz=None),
                        CompressorConfig(threshold_db=-18.0, ratio=2.5, attack_ms=6.0, release_ms=65.0, sidechain_hpf_hz=None),
                        CompressorConfig(threshold_db=-19.0, ratio=2.2, attack_ms=5.0, release_ms=60.0, sidechain_hpf_hz=None),
                    ],
                    enabled=True,
                ),
                saturation=SaturationConfig(mode="soft_clip", drive_db=2.8, mix=0.20, enabled=True),
                stereo=StereoImagerConfig(band_widths=[0.0, 1.0, 1.15, 1.22], mono_bass_hz=145.0, enabled=True),
                limiter=LimiterConfig(ceiling_db=-0.8, lookahead_ms=3.5, release_ms=50.0),
                target_lufs=-8.0,
            ),
        )
    )

    # 15. Acoustic / Folk / Singer-Songwriter
    _register(
        MasteringPreset(
            name="acoustic",
            description="Natural acoustic & folk: intimate midrange warmth, linear-phase EQ, unhurried dynamics.",
            target=GenreTarget(
                genre="acoustic",
                target_lufs=-15.0,
                ceiling_dbtp=-1.0,
                target_lra_min=6.5,
                target_lra_max=12.0,
                target_crest_min_db=10.5,
                target_crest_max_db=16.0,
                target_tilt_db_per_oct=-3.4,
                target_ms_ratio_db=-7.5,
                mono_bass_hz=95.0,
                band_targets_rel_db={"sub": 0.5, "bass": 3.0, "low_mid": 2.0, "mid": 1.0, "upper_mid": -0.5, "presence": -2.0, "air": -4.0},
            ),
            config=MasteringChainConfig(
                name="acoustic",
                eq=ParametricEQConfig(
                    linear_phase=True,
                    bands=[
                        EQBand(freq_hz=30.0, filter_type=FilterType.HIGHPASS, q=0.707),
                        EQBand(freq_hz=180.0, gain_db=-0.6, q=1.3, filter_type=FilterType.PEAK),
                        EQBand(freq_hz=10000.0, gain_db=1.0, q=0.7, filter_type=FilterType.HIGHSHELF),
                    ],
                ),
                bus_comp=CompressorConfig(threshold_db=-20.0, ratio=1.6, attack_ms=30.0, release_ms=160.0, knee_db=7.0, auto_makeup=True, enabled=True),
                saturation=SaturationConfig(mode="tape", drive_db=1.2, mix=0.10, enabled=True),
                stereo=StereoImagerConfig(band_widths=[0.0, 1.0, 1.04, 1.08], mono_bass_hz=95.0, enabled=True),
                limiter=LimiterConfig(ceiling_db=-1.0, lookahead_ms=6.0, release_ms=110.0),
                target_lufs=-15.0,
            ),
        )
    )

    return presets


BUILTIN_PRESETS: dict[str, MasteringPreset] = _build_builtin_presets()


def list_presets() -> list[str]:
    """Return sorted list of built-in preset names."""
    return sorted(BUILTIN_PRESETS.keys())


def get_preset(name: str) -> MasteringPreset:
    """Retrieve a deep copy of a built-in MasteringPreset by name."""
    key = name.strip().lower()
    if key not in BUILTIN_PRESETS:
        available = ", ".join(list_presets())
        raise PresetError(f"Unknown preset '{name}'. Available presets: {available}")
    # Round-trip through dict so callers can mutate freely without affecting the registry
    return MasteringPreset.from_dict(BUILTIN_PRESETS[key].to_dict())


def get_genre_target(genre: str) -> GenreTarget:
    """Return the GenreTarget profile for a built-in genre name."""
    return get_preset(genre).target


def save_preset(preset: MasteringPreset, path: str | Path) -> Path:
    """Persist a MasteringPreset to a JSON file."""
    p = Path(path)
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps(preset.to_dict(), indent=2), encoding="utf-8")
    return p


def load_preset(path: str | Path) -> MasteringPreset:
    """Load a MasteringPreset from a JSON file."""
    p = Path(path)
    try:
        data = json.loads(p.read_text(encoding="utf-8"))
    except Exception as exc:
        raise PresetError(f"Failed to read preset file '{p}': {exc}") from exc
    return MasteringPreset.from_dict(data)

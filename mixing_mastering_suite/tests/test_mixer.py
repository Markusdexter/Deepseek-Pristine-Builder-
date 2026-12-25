"""Comprehensive tests for multitrack MixerEngine, automation, pan laws, aux sends, groups, and stem export."""

from __future__ import annotations

from pathlib import Path

import numpy as np
import pytest

from mixing_mastering.dynamics import CompressorConfig
from mixing_mastering.effects import DelayConfig, ReverbConfig
from mixing_mastering.eq import EQBand, ParametricEQConfig
from mixing_mastering.filters import FilterType
from mixing_mastering.io import load_audio, save_audio
from mixing_mastering.mixer import (
    AutomationEnvelope,
    AutomationPoint,
    AuxBus,
    AuxSend,
    MixerEngine,
    MixSession,
    MixTrack,
    PanLaw,
    SubmixGroup,
    TrackInsertChain,
    compute_pan_gains,
)
from mixing_mastering.presets import get_preset
from mixing_mastering.types import AudioBuffer, DSPConfigError, linear_to_db


def _tone(freq: float, dur_s: float = 1.0, sr: int = 48000, amp: float = 0.2, ch: int = 2) -> AudioBuffer:
    t = np.arange(int(round(dur_s * sr)), dtype=np.float64) / sr
    s = amp * np.sin(2.0 * np.pi * freq * t)
    return AudioBuffer(samples=np.tile(s, (ch, 1)), sample_rate=sr)


@pytest.mark.parametrize(
    "law,expected_center_db",
    [
        (PanLaw.CONSTANT_POWER, -3.01),
        (PanLaw.MINUS_3_DB, -3.01),
        (PanLaw.MINUS_4_5_DB, -4.515),
        (PanLaw.MINUS_6_DB, -6.02),
        (PanLaw.LINEAR_0_DB, 0.0),
    ],
)
def test_pan_laws_center_and_extremes(law: PanLaw, expected_center_db: float) -> None:
    gl_c, gr_c = compute_pan_gains(0.0, law)
    assert pytest.approx(linear_to_db(gl_c), abs=0.05) == expected_center_db
    assert pytest.approx(linear_to_db(gr_c), abs=0.05) == expected_center_db

    gl_l, gr_l = compute_pan_gains(-1.0, law)
    assert pytest.approx(gl_l, abs=1e-6) == 1.0
    assert pytest.approx(gr_l, abs=1e-6) == 0.0

    gl_r, gr_r = compute_pan_gains(1.0, law)
    assert pytest.approx(gl_r, abs=1e-6) == 0.0
    assert pytest.approx(gr_r, abs=1e-6) == 1.0


def test_automation_envelope_curves() -> None:
    env = AutomationEnvelope(
        points=[
            AutomationPoint(0.0, 0.0, curve="linear"),
            AutomationPoint(0.5, -6.0, curve="smoothstep"),
            AutomationPoint(1.0, 0.0, curve="hold"),
        ]
    )
    curve = env.evaluate(num_samples=48000, sample_rate=48000)
    assert curve.shape == (48000,)
    assert pytest.approx(curve[0], abs=1e-4) == 0.0
    assert pytest.approx(curve[12000], abs=0.05) == -3.0  # midpoint of linear 0 -> -6
    assert pytest.approx(curve[24000], abs=0.05) == -6.0
    assert pytest.approx(curve[36000], abs=0.05) == -3.0  # midpoint of smoothstep -6 -> 0
    assert pytest.approx(curve[-1], abs=1e-4) == 0.0


def test_polarity_invert_cancels_identical_tracks() -> None:
    t1 = MixTrack(name="a", buffer=_tone(440.0, 0.5, amp=0.3), pan_law=PanLaw.LINEAR_0_DB)
    t2 = MixTrack(name="b", buffer=_tone(440.0, 0.5, amp=0.3), polarity_invert=True, pan_law=PanLaw.LINEAR_0_DB)
    res = MixerEngine(MixSession(name="null_test", tracks=[t1, t2])).render()
    assert res.master.peak_linear() < 1e-12


def test_mute_and_solo_in_place_routing() -> None:
    t_kick = MixTrack(name="kick", buffer=_tone(80.0, 0.5, amp=0.3), solo=True)
    t_vox = MixTrack(name="vox", buffer=_tone(1000.0, 0.5, amp=0.3), solo=False)
    t_muted = MixTrack(name="muted", buffer=_tone(2000.0, 0.5, amp=0.3), mute=True, solo=True)

    res = MixerEngine(MixSession(name="solo_test", tracks=[t_kick, t_vox, t_muted])).render()
    assert res.track_stems["kick"].peak_linear() > 0.1
    assert res.track_stems["vox"].peak_linear() == 0.0
    assert res.track_stems["muted"].peak_linear() == 0.0


def test_pre_and_post_fader_aux_sends_and_submix_groups() -> None:
    # Track 1 has -24 dB fader with PRE-fader send to reverb (so reverb still gets strong feed)
    t1 = MixTrack(
        name="lead",
        buffer=_tone(660.0, 0.6, amp=0.3),
        gain_db=-24.0,
        group_name="vox_bus",
        sends=[AuxSend(bus_name="hall", level_db=-6.0, pre_fader=True)],
    )
    # Track 2 has POST-fader send to delay
    t2 = MixTrack(
        name="synth",
        buffer=_tone(440.0, 0.6, amp=0.25),
        gain_db=0.0,
        pan=0.5,
        group_name="music_bus",
        sends=[AuxSend(bus_name="echo", level_db=-6.0, pre_fader=False)],
    )
    groups = [
        SubmixGroup(
            name="vox_bus",
            inserts=TrackInsertChain(
                eq=ParametricEQConfig(
                    bands=[EQBand(freq_hz=3000.0, gain_db=2.0, q=1.0, filter_type=FilterType.PEAK)],
                    enabled=True,
                )
            ),
        ),
        SubmixGroup(
            name="music_bus",
            inserts=TrackInsertChain(compressor=CompressorConfig(threshold_db=-20.0, ratio=2.0, enabled=True)),
        ),
    ]
    auxes = [
        AuxBus(name="hall", reverb=ReverbConfig(room_size=0.6, wet_mix=1.0, enabled=True)),
        AuxBus(name="echo", delay=DelayConfig(left_delay_ms=120.0, right_delay_ms=180.0, wet_mix=1.0, enabled=True)),
    ]
    sess = MixSession(name="routing_test", tracks=[t1, t2], groups=groups, aux_buses=auxes, tail_seconds=0.3)
    res = MixerEngine(sess).render()

    assert res.master.duration >= 0.89
    assert res.aux_stems["hall"].rms_linear() > 1e-3
    assert res.aux_stems["echo"].rms_linear() > 1e-3
    assert "vox_bus" in res.group_stems and "music_bus" in res.group_stems
    assert "Multitrack Mix Render Summary" in res.summary()


def test_fader_and_pan_automation_in_render() -> None:
    gain_env = AutomationEnvelope(
        points=[AutomationPoint(0.0, -18.0), AutomationPoint(0.5, 0.0), AutomationPoint(1.0, 0.0)]
    )
    pan_env = AutomationEnvelope(
        points=[AutomationPoint(0.0, -1.0), AutomationPoint(1.0, 1.0)]
    )
    tr = MixTrack(
        name="pad",
        buffer=_tone(500.0, 1.0, amp=0.3),
        gain_automation=gain_env,
        pan_automation=pan_env,
    )
    res = MixerEngine(MixSession(name="auto_test", tracks=[tr])).render()
    first_q = res.master.slice_seconds(0.02, 0.15)
    last_q = res.master.slice_seconds(0.85, 0.98)
    # Level rises over time
    assert last_q.rms_db() > first_q.rms_db() + 6.0
    # Pan moves from Left to Right
    assert float(np.mean(first_q.samples[0] ** 2)) > float(np.mean(first_q.samples[1] ** 2)) * 4.0
    assert float(np.mean(last_q.samples[1] ** 2)) > float(np.mean(last_q.samples[0] ** 2)) * 4.0


def test_mix_session_json_roundtrip_and_stem_export(tmp_path: Path) -> None:
    p_kick = tmp_path / "kick.wav"
    p_vox = tmp_path / "vox.wav"
    save_audio(_tone(70.0, 0.5, amp=0.25), p_kick, bit_depth=24, dither="none")
    save_audio(_tone(1200.0, 0.5, amp=0.2), p_vox, bit_depth=24, dither="none")

    sess = MixSession(
        name="demo_song",
        sample_rate=48000,
        tracks=[
            MixTrack(name="kick", audio_path=str(p_kick), gain_db=-1.0),
            MixTrack(name="vox", audio_path=str(p_vox), gain_db=1.0, pan=0.1, time_offset_s=0.1),
        ],
        master_chain=get_preset("streaming_neutral").config,
    )
    sess_json = tmp_path / "session.json"
    sess.save_json(sess_json)
    reloaded = MixSession.load_json(sess_json)
    assert reloaded.name == "demo_song"
    assert len(reloaded.tracks) == 2

    engine = MixerEngine(reloaded)
    res = engine.render()
    assert res.mastering_report is not None
    assert res.master_loudness.true_peak_dbtp <= -0.95

    stems_out = engine.export_stems(res, tmp_path / "stems", bit_depth=24, dither="tpdf")
    assert stems_out["master"].exists()
    assert stems_out["track:kick"].exists()
    assert stems_out["track:vox"].exists()
    loaded_master = load_audio(stems_out["master"])
    assert loaded_master.num_samples == res.master.num_samples


def test_mixer_errors_on_empty_session() -> None:
    with pytest.raises(DSPConfigError):
        MixerEngine(MixSession(name="empty", tracks=[])).render()

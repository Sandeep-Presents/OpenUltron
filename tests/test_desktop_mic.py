"""Tests for desktop wake-word burst normalization and Whisper prompt priming."""

from __future__ import annotations

import numpy as np
import pytest

ultron_desktop = pytest.importorskip("ultron.ultron_desktop")


class _FakeWakeModel:
    def __init__(self, text: str = "Ultron") -> None:
        self.text = text
        self.calls: list[tuple[np.ndarray, dict]] = []

    def transcribe(self, audio: np.ndarray, **kwargs):
        self.calls.append((audio.copy(), kwargs))
        seg = type("Seg", (), {"text": self.text})()
        return [seg], None


def test_burst_text_boosts_quiet_mic_without_mutating_caller_audio():
    raw = np.array([0.0, 0.05, -0.025, 0.01], dtype=np.float32)
    snapshot = raw.copy()
    wake = _FakeWakeModel("Ultron")

    heard = ultron_desktop.Ears.burst_text(wake, raw)

    assert heard == "Ultron"
    np.testing.assert_array_equal(raw, snapshot)
    sent_audio, kwargs = wake.calls[0]
    assert np.isclose(np.max(np.abs(sent_audio)), 0.5, atol=1e-4)
    assert kwargs["initial_prompt"] == "Ultron."
    assert kwargs["hotwords"] == "Ultron"
    assert kwargs["language"] == "en"
    assert kwargs["beam_size"] == 1
    assert kwargs["without_timestamps"] is True

    # Very faint bursts cap gain at 12x so room noise is not over-amplified.
    very_quiet = np.array([0.0, 0.02, -0.01], dtype=np.float32)
    ultron_desktop.Ears.burst_text(wake, very_quiet)
    assert np.isclose(np.max(np.abs(wake.calls[1][0])), 0.24, atol=1e-4)


def test_burst_text_leaves_silence_and_loud_audio_unscaled():
    silence = np.full(160, 1e-5, dtype=np.float32)
    loud = np.array([0.0, 0.6, -0.4], dtype=np.float32)
    wake = _FakeWakeModel("")

    ultron_desktop.Ears.burst_text(wake, silence)
    ultron_desktop.Ears.burst_text(wake, loud)

    np.testing.assert_allclose(wake.calls[0][0], silence)
    np.testing.assert_allclose(wake.calls[1][0], loud)

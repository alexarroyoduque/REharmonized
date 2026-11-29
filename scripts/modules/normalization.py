"""Uniform gain adjustment to a target RMS level."""
from __future__ import annotations

import math

def normalize_loudness(
    samples: list[float], target_rms: float = 0.4
) -> tuple[list[float], float]:
    """Apply one uniform gain to raise quiet audio to target_rms.

    Audio already at or above the target is left unchanged. Peaks are not
    limited; values outside the PCM range may clip during PCM encoding.
    """
    if not samples:
        return samples, 1.0
    rms = math.sqrt(sum(s * s for s in samples) / len(samples))
    if rms <= 0.0 or target_rms <= rms:
        return samples, 1.0

    gain = target_rms / rms
    return [s * gain for s in samples], gain

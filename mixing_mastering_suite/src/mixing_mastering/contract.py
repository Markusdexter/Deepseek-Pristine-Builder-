"""Oracle and contract verification harness for DSP modules (B1: T1-T20 catalogue).

Provides pure, deterministic verification primitives modeled on the FlowDAW DSP
contract and LOCKED IN LAW RULES oracle suite:
- Measured-vs-expected checks with explicit tolerances and units
- Null/bypass residual measurement in dBFS
- Mutation testing (a deliberately broken coefficient must cause a check to fail)
- Structured JSON-serializable receipts recording every measurement
"""

from __future__ import annotations

import json
import math
from collections.abc import Callable
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any

import numpy as np
from numpy.typing import NDArray

from .types import MIN_DB, AudioBuffer


@dataclass(frozen=True)
class Check:
    """Single measured-vs-expected DSP contract check."""

    name: str
    measured: float
    expected: float
    tol: float
    unit: str = ""
    passed: bool = True
    mode: str = "abs"  # "abs" (|m-e|<=tol), "le" (m<=e+tol), "ge" (m>=e-tol)
    note: str = ""

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    def format_line(self) -> str:
        status = "PASS" if self.passed else "FAIL"
        u = f" {self.unit}" if self.unit else ""
        if self.mode == "abs":
            spec = f"{self.expected:.4g} ± {self.tol:.4g}{u}"
        elif self.mode == "le":
            spec = f"<= {self.expected + self.tol:.4g}{u}"
        else:
            spec = f">= {self.expected - self.tol:.4g}{u}"
        extra = f" ({self.note})" if self.note else ""
        return f"[{status}] {self.name}: measured={self.measured:.4f}{u}, expected={spec}{extra}"


def check(
    name: str,
    measured: float,
    expected: float,
    tol: float,
    unit: str = "",
    *,
    mode: str = "abs",
    note: str = "",
) -> Check:
    """Evaluate a measured value against an expected value and tolerance.

    Parameters
    ----------
    name:
        Human-readable identifier for the check (e.g., "T17_ebu3341_lufs").
    measured:
        Observed scalar value.
    expected:
        Target or threshold value.
    tol:
        Allowed tolerance (must be >= 0).
    unit:
        Display unit such as "dB", "LUFS", "dBTP", "samples".
    mode:
        "abs" checks abs(measured - expected) <= tol;
        "le" checks measured <= expected + tol;
        "ge" checks measured >= expected - tol.
    note:
        Optional explanation attached to the receipt.
    """
    if tol < 0.0:
        raise ValueError(f"tol must be >= 0, got {tol}")
    m = float(measured)
    e = float(expected)
    t = float(tol)
    if math.isnan(m) or math.isnan(e):
        ok = False
    elif mode == "abs":
        ok = abs(m - e) <= t
    elif mode == "le":
        ok = m <= e + t
    elif mode == "ge":
        ok = m >= e - t
    else:
        raise ValueError(f"Unknown check mode {mode!r}; expected 'abs', 'le', or 'ge'")
    return Check(
        name=name,
        measured=m,
        expected=e,
        tol=t,
        unit=unit,
        passed=bool(ok),
        mode=mode,
        note=note,
    )


def _to_array(x: AudioBuffer | NDArray[np.float64]) -> NDArray[np.float64]:
    if isinstance(x, AudioBuffer):
        return np.asarray(x.samples, dtype=np.float64)
    return np.asarray(x, dtype=np.float64)


def null_residual_db(
    a: AudioBuffer | NDArray[np.float64],
    b: AudioBuffer | NDArray[np.float64],
    *,
    metric: str = "rms",
) -> float:
    """Compute the null-test residual level in dBFS between two signals.

    Returns MIN_DB (-160.0 dBFS) when a and b are bit-identical.
    """
    arr_a = _to_array(a)
    arr_b = _to_array(b)
    if arr_a.shape != arr_b.shape:
        raise ValueError(f"Shape mismatch in null_residual_db: {arr_a.shape} vs {arr_b.shape}")
    diff = arr_a - arr_b
    if diff.size == 0:
        return MIN_DB
    if metric == "rms":
        val = float(np.sqrt(np.mean(diff * diff)))
    elif metric == "peak":
        val = float(np.max(np.abs(diff)))
    else:
        raise ValueError(f"Unknown metric {metric!r}; expected 'rms' or 'peak'")
    if val <= 0.0:
        return MIN_DB
    return max(MIN_DB, float(20.0 * np.log10(val)))


def is_bit_identical(
    a: AudioBuffer | NDArray[np.float64],
    b: AudioBuffer | NDArray[np.float64],
) -> bool:
    """Return True iff two audio buffers/arrays are sample-for-sample identical."""
    arr_a = _to_array(a)
    arr_b = _to_array(b)
    return arr_a.shape == arr_b.shape and bool(np.array_equal(arr_a, arr_b))


def mutate_and_expect_failure(
    fn: Callable[[Any], Check | bool],
    mutation: Any,
) -> bool:
    """Run a contract check with a deliberately broken mutation and verify it fails.

    Returns True when the mutation is caught (either fn(mutation) returns
    False, returns a Check with passed=False, or raises an exception).
    Returns False if the mutated implementation still passed (weak test).
    """
    try:
        result = fn(mutation)
    except Exception:  # noqa: BLE001
        return True
    if isinstance(result, Check):
        return not result.passed
    return not bool(result)


@dataclass
class ContractReceipt:
    """Structured audit receipt for a contract test suite run."""

    suite_name: str
    checks: list[Check] = field(default_factory=list)
    mutations_caught: int = 0
    mutations_total: int = 0
    notes: list[str] = field(default_factory=list)

    @property
    def all_passed(self) -> bool:
        return all(c.passed for c in self.checks) and (
            self.mutations_caught == self.mutations_total
        )

    @property
    def failed_checks(self) -> list[Check]:
        return [c for c in self.checks if not c.passed]

    def add(self, item: Check) -> Check:
        self.checks.append(item)
        return item

    def record_mutation(self, caught: bool) -> bool:
        self.mutations_total += 1
        if caught:
            self.mutations_caught += 1
        return caught

    def to_dict(self) -> dict[str, Any]:
        return {
            "suite_name": self.suite_name,
            "all_passed": self.all_passed,
            "passed_count": sum(1 for c in self.checks if c.passed),
            "total_checks": len(self.checks),
            "mutations_caught": self.mutations_caught,
            "mutations_total": self.mutations_total,
            "notes": list(self.notes),
            "checks": [c.to_dict() for c in self.checks],
        }

    def summary(self) -> str:
        header = (
            f"Contract Receipt [{self.suite_name}]: "
            f"{sum(1 for c in self.checks if c.passed)}/{len(self.checks)} checks passed, "
            f"{self.mutations_caught}/{self.mutations_total} mutations caught"
        )
        lines = [header] + [c.format_line() for c in self.checks]
        if self.notes:
            lines.append("Notes:")
            lines.extend(f"  - {n}" for n in self.notes)
        return "\n".join(lines)

    def save_json(self, path: str | Path) -> Path:
        p = Path(path)
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(json.dumps(self.to_dict(), indent=2), encoding="utf-8")
        return p


def assert_check(item: Check) -> Check:
    """Assert that a Check passed, raising AssertionError with its formatted readout."""
    if not item.passed:
        raise AssertionError(item.format_line())
    return item

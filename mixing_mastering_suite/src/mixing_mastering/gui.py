"""Optional Tkinter desktop GUI for interactive metering, AI suggestions, and mastering export.

Fails gracefully with an informative error when tkinter is not installed or no
graphical display (DISPLAY / Wayland) is available.\n"""

from __future__ import annotations

import os
import threading
from pathlib import Path
from typing import Any

from .analysis import analyze_audio
from .assistant import suggest_mastering
from .chain import MasteringChain
from .io import load_audio, save_audio
from .presets import get_preset, list_presets
from .types import AudioBuffer

try:
    import tkinter as tk
    from tkinter import filedialog, messagebox, ttk

    _TK_AVAILABLE = True
except Exception:  # pragma: no cover - environment dependent  # noqa: BLE001
    tk = None  # type: ignore[assignment]
    filedialog = None  # type: ignore[assignment]
    messagebox = None  # type: ignore[assignment]
    ttk = None  # type: ignore[assignment]
    _TK_AVAILABLE = False


def is_gui_available() -> tuple[bool, str]:
    """Check whether Tkinter and a display server are available."""
    if not _TK_AVAILABLE:
        return False, "tkinter is not installed in this Python environment."
    if os.name != "nt" and not os.environ.get("DISPLAY") and not os.environ.get("WAYLAND_DISPLAY"):
        return False, "No graphical display detected (DISPLAY / WAYLAND_DISPLAY not set)."
    return True, "OK"


class MixingMasteringApp:
    """Desktop Tkinter application for loading, analyzing, and mastering audio tracks."""

    def __init__(self, root: Any) -> None:
        self.root = root
        self.root.title("Mixing & Mastering Suite")
        self.root.geometry("760x560")

        self.buffer: AudioBuffer | None = None
        self.input_path: Path | None = None

        self.preset_var = tk.StringVar(value="streaming_neutral")
        self.target_lufs_var = tk.DoubleVar(value=-14.0)
        self.ceiling_var = tk.DoubleVar(value=-1.0)
        self.linear_phase_var = tk.BooleanVar(value=False)
        self.auto_assist_var = tk.BooleanVar(value=False)
        self.status_var = tk.StringVar(value="Load an audio file (WAV, FLAC, AIFF) to begin.")

        self._build_layout()

    def _build_layout(self) -> None:
        top = ttk.Frame(self.root, padding=10)
        top.pack(fill=tk.X)

        ttk.Button(top, text="Load Audio...", command=self._on_load).pack(side=tk.LEFT, padx=4)
        ttk.Label(top, text="Preset:").pack(side=tk.LEFT, padx=(12, 4))
        preset_box = ttk.Combobox(top, textvariable=self.preset_var, values=list_presets(), state="readonly", width=18)
        preset_box.pack(side=tk.LEFT, padx=4)
        preset_box.bind("<<ComboboxSelected>>", self._on_preset_changed)

        ttk.Checkbutton(top, text="Linear-Phase EQ", variable=self.linear_phase_var).pack(side=tk.LEFT, padx=8)
        ttk.Checkbutton(top, text="AI Auto-Assist", variable=self.auto_assist_var).pack(side=tk.LEFT, padx=8)

        controls = ttk.LabelFrame(self.root, text="Loudness & Ceiling Controls", padding=10)
        controls.pack(fill=tk.X, padx=10, pady=4)

        ttk.Label(controls, text="Target LUFS:").grid(row=0, column=0, sticky=tk.W)
        ttk.Scale(controls, from_=-24.0, to=-6.0, variable=self.target_lufs_var, orient=tk.HORIZONTAL, length=240).grid(
            row=0, column=1, padx=8
        )
        ttk.Label(controls, textvariable=self.target_lufs_var, width=6).grid(row=0, column=2)

        ttk.Label(controls, text="Ceiling (dBTP):").grid(row=1, column=0, sticky=tk.W)
        ttk.Scale(controls, from_=-3.0, to=-0.1, variable=self.ceiling_var, orient=tk.HORIZONTAL, length=240).grid(
            row=1, column=1, padx=8
        )
        ttk.Label(controls, textvariable=self.ceiling_var, width=6).grid(row=1, column=2)

        actions = ttk.Frame(self.root, padding=10)
        actions.pack(fill=tk.X)
        ttk.Button(actions, text="Analyze & Suggest", command=self._on_analyze).pack(side=tk.LEFT, padx=4)
        ttk.Button(actions, text="Render Master...", command=self._on_render).pack(side=tk.LEFT, padx=4)

        self.output_text = tk.Text(self.root, wrap=tk.WORD, height=20, font=("Courier", 10))
        self.output_text.pack(fill=tk.BOTH, expand=True, padx=10, pady=6)

        status_bar = ttk.Label(self.root, textvariable=self.status_var, relief=tk.SUNKEN, anchor=tk.W, padding=4)
        status_bar.pack(fill=tk.X, side=tk.BOTTOM)

    def _set_text(self, text: str) -> None:
        self.output_text.delete("1.0", tk.END)
        self.output_text.insert(tk.END, text)

    def _on_preset_changed(self, _event: Any = None) -> None:
        preset = get_preset(self.preset_var.get())
        self.target_lufs_var.set(round(preset.target.target_lufs, 1))
        self.ceiling_var.set(round(preset.target.ceiling_dbtp, 1))

    def _on_load(self) -> None:
        path_str = filedialog.askopenfilename(
            title="Select Audio File",
            filetypes=[("Audio files", "*.wav *.flac *.aiff *.aif *.ogg"), ("All files", "*.*")],
        )
        if not path_str:
            return
        try:
            self.buffer = load_audio(path_str)
            self.input_path = Path(path_str)
            self.status_var.set(
                f"Loaded {self.input_path.name} ({self.buffer.num_channels}ch, "
                f"{self.buffer.sample_rate} Hz, {self.buffer.duration:.2f}s)"
            )
            self._on_analyze()
        except Exception as exc:  # noqa: BLE001
            messagebox.showerror("Load Error", str(exc))

    def _on_analyze(self) -> None:
        if self.buffer is None:
            messagebox.showinfo("No Audio", "Please load an audio file first.")
            return
        self.status_var.set("Analyzing audio...")

        def _worker() -> None:
            assert self.buffer is not None
            ana = analyze_audio(self.buffer)
            assist = suggest_mastering(self.buffer, genre=self.preset_var.get(), analysis=ana)
            summary = ana.summary() + "\n\n" + assist.summary()
            def _done() -> None:
                self._set_text(summary)
                self.status_var.set("Analysis complete.")

            self.root.after(0, _done)

        threading.Thread(target=_worker, daemon=True).start()

    def _on_render(self) -> None:
        if self.buffer is None:
            messagebox.showinfo("No Audio", "Please load an audio file first.")
            return
        out_path = filedialog.asksaveasfilename(
            title="Save Mastered Audio",
            defaultextension=".wav",
            filetypes=[("WAV 24-bit", "*.wav"), ("FLAC", "*.flac")],
        )
        if not out_path:
            return
        self.status_var.set("Rendering master...")

        def _worker() -> None:
            assert self.buffer is not None
            try:
                if self.auto_assist_var.get():
                    cfg = suggest_mastering(self.buffer, genre=self.preset_var.get()).suggested_config
                else:
                    cfg = get_preset(self.preset_var.get()).config
                cfg.target_lufs = float(self.target_lufs_var.get())
                cfg.limiter.ceiling_db = float(self.ceiling_var.get())
                cfg.eq.linear_phase = bool(self.linear_phase_var.get())
                mastered, report = MasteringChain(cfg).process(self.buffer)
                save_audio(mastered, out_path, bit_depth=24, dither="tpdf")
                text = report.summary() + f"\n\nSaved to: {out_path}"
                def _done() -> None:
                    self._set_text(text)
                    self.status_var.set("Render complete.")

                self.root.after(0, _done)
            except Exception as exc:  # noqa: BLE001
                # Bind the message now: Python deletes `exc` when the except block
                # ends, so a deferred lambda referencing it raised NameError.
                err_msg = str(exc)
                def _failed(msg: str = err_msg) -> None:
                    messagebox.showerror("Render Error", msg)
                    self.status_var.set("Render failed.")

                self.root.after(0, _failed)

        threading.Thread(target=_worker, daemon=True).start()


def launch_gui() -> None:
    """Launch the Tkinter GUI if available, otherwise raise a descriptive RuntimeError."""
    ok, reason = is_gui_available()
    if not ok:
        raise RuntimeError(f"Cannot launch GUI: {reason} Use the CLI subcommands instead.")
    root = tk.Tk()
    MixingMasteringApp(root)
    root.mainloop()

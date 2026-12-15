"""Let faster-whisper (CTranslate2) find NVIDIA's CUDA libraries on Windows.

CTranslate2 needs cuBLAS and cuDNN at run time. The optional pip packages
``nvidia-cublas-cu12`` and ``nvidia-cudnn-cu12`` ship them in
``site-packages/nvidia/*/bin``, but Windows does not search there: Python 3.8+
and CTranslate2 ignore PATH for DLLs, so each folder must be registered with
``os.add_dll_directory``.
"""

from __future__ import annotations

import ctypes
import os
import sys
from pathlib import Path

_DLL_DIRS: list = []  # keeps the os.add_dll_directory handles alive
_ready: bool | None = None


def cuda_whisper_ready() -> bool:
    """True when Whisper can run on the GPU: an NVIDIA card plus cuBLAS and cuDNN.

    Registers the DLL folders of the nvidia-*-cu12 wheels once per process.
    ULTRON_STT_DEVICE=cpu turns the GPU off.
    """
    global _ready
    if os.environ.get("ULTRON_STT_DEVICE", "").lower() == "cpu":
        return False
    if _ready is not None:
        return _ready
    _ready = False
    try:
        import ctranslate2

        if ctranslate2.get_cuda_device_count() < 1:
            return False
        if sys.platform == "win32":
            import nvidia  # namespace package of the nvidia-*-cu12 wheels

            for base in nvidia.__path__:
                for sub in ("cublas", "cudnn", "cuda_nvrtc"):
                    bin_dir = Path(base) / sub / "bin"
                    if bin_dir.is_dir():
                        _DLL_DIRS.append(os.add_dll_directory(str(bin_dir)))
                        os.environ["PATH"] = (
                            str(bin_dir) + os.pathsep + os.environ.get("PATH", "")
                        )
            ctypes.WinDLL("cublas64_12.dll")
            ctypes.WinDLL("cudnn64_9.dll")
        _ready = True
    except (ImportError, OSError, AttributeError):
        pass
    return _ready

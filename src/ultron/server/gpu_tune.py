"""GPU overclocking and undervolting for Ultron, through MSI Afterburner.

MSI Afterburner runs elevated, so its profile files and its command line need
admin rights. Its *control shared memory* (MACM, SDK\\Include\\MACMSharedMemory.h)
is writable by a normal process, so Ultron sets the core and memory clock
offsets and the power limit there and asks Afterburner to apply them (FLUSH).
Its *monitoring shared memory* (MAHM) gives temperature, power and clocks.

Undervolting: Afterburner (4.6.6) keeps a reshaped voltage/frequency curve
written to MACM but does not apply it (tested: an 850 mV cap left the GPU at
3217 MHz, while a -150 MHz offset dropped it to 3067 MHz). So the undervolt is
done the reliable way: with the overclock's offset, the power limit is lowered
until the frames drop by more than 3%; the GPU then runs lower-voltage points
of its curve for nearly the same performance.

Stability is checked with Cyberpunk 2077's built-in benchmark (Steam app
1091500, launched with -benchmark -skipStartScreen; results in
Documents\\CD Projekt Red\\Cyberpunk 2077\\benchmarkResults\\*\\summary.json).
A run that crashes, hangs or resets the display driver means "unstable".

Safety:
- the settings found before tuning are saved to ~/.openjarvis/gpu_tune_backup.json
  and restored on stop, on error, and when the server restarts mid-tune;
- changes live in Afterburner's memory only: a reboot applies the user's own
  Afterburner startup profile again, so a crash during a test is not sticky;
- background apps that fight Afterburner or steal frames (overlays, animated
  wallpaper, sync) are closed for the tests and reopened after; Roblox,
  Claude, Steam, Afterburner, Ultron and security software are never closed;
- the result is kept only if a final benchmark passes; the user saves it in
  Afterburner (or asks Ultron to re-apply it after a reboot).
"""

from __future__ import annotations

import ctypes
import json
import logging
import os
import re
import struct
import subprocess
import threading
import time
from ctypes import wintypes
from pathlib import Path
from typing import Any

logger = logging.getLogger(__name__)

STATE_DIR = Path.home() / ".openjarvis"
BACKUP = STATE_DIR / "gpu_tune_backup.json"
RESULT = STATE_DIR / "gpu_tune_result.json"
QUIETED = STATE_DIR / "gpu_tune_closed_apps.json"

# -- MSI Afterburner shared memory ---------------------------------------------

_FILE_MAP_READ, _FILE_MAP_WRITE = 0x4, 0x2
_CMD_OFFSET = 32  # MACM header: sig, version, size, entries, entry size, master, flags, time, command
_CMD_FLUSH = 0x00AB0001
# Offsets inside a MACM v2.3 GPU entry (3760 bytes), from the SDK header.
_FLAGS, _POWER, _CORE_BOOST, _MEM_BOOST = 0, 172, 188, 204
_VF = 276  # MACM_SHARED_MEMORY_VF_CURVE: version, flags, points, 256 x (uV, kHz, offset kHz), lock
_VF_POINTS = _VF + 12
_GPU_ID = 3500
_FLAG_VF_CURVE = 0x00020000
_FLAG_VF_CURVE_ENABLED = 0x00040000

_k32 = ctypes.WinDLL("kernel32", use_last_error=True) if os.name == "nt" else None
if _k32 is not None:
    _k32.OpenFileMappingW.restype = wintypes.HANDLE
    _k32.OpenFileMappingW.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.LPCWSTR]
    _k32.MapViewOfFile.restype = ctypes.c_void_p
    _k32.MapViewOfFile.argtypes = [
        wintypes.HANDLE,
        wintypes.DWORD,
        wintypes.DWORD,
        wintypes.DWORD,
        ctypes.c_size_t,
    ]
    _k32.UnmapViewOfFile.argtypes = [ctypes.c_void_p]
    _k32.CloseHandle.argtypes = [wintypes.HANDLE]


class AfterburnerError(RuntimeError):
    pass


class _Mapping:
    """A mapped view of one of Afterburner's shared memories."""

    def __init__(self, name: str, write: bool):
        if _k32 is None:
            raise AfterburnerError("MSI Afterburner control needs Windows.")
        access = _FILE_MAP_READ | (_FILE_MAP_WRITE if write else 0)
        self.handle = _k32.OpenFileMappingW(access, False, name)
        if not self.handle:
            raise AfterburnerError("MSI Afterburner is not running.")
        self.addr = _k32.MapViewOfFile(self.handle, access, 0, 0, 0)
        if not self.addr:
            _k32.CloseHandle(self.handle)
            raise AfterburnerError("Cannot map MSI Afterburner's shared memory.")

    def read(self, offset: int, size: int) -> bytes:
        return ctypes.string_at(self.addr + offset, size)

    def write(self, offset: int, data: bytes) -> None:
        ctypes.memmove(self.addr + offset, data, len(data))

    def close(self) -> None:
        _k32.UnmapViewOfFile(self.addr)
        _k32.CloseHandle(self.handle)

    def __enter__(self) -> _Mapping:
        return self

    def __exit__(self, *_exc: Any) -> None:
        self.close()


def _entry_offset(m: _Mapping) -> tuple[int, int]:
    sig, _ver, hsize, count, esize, master = struct.unpack("<4s5I", m.read(0, 24))
    if sig != b"MCAM" or not count:
        raise AfterburnerError("MSI Afterburner's control memory is not ready.")
    return hsize + min(master, count - 1) * esize, esize


def read_settings() -> dict[str, Any]:
    """Current Afterburner settings: offsets in MHz, power limit in %, the V/F curve."""
    with _Mapping("MACMSharedMemory", write=False) as m:
        base, esize = _entry_offset(m)
        e = m.read(base, esize)
    i32 = lambda off: struct.unpack_from("<i", e, off)[0]  # noqa: E731
    points = struct.unpack_from("<I", e, _VF + 8)[0]
    curve = [struct.unpack_from("<IIi", e, _VF_POINTS + 12 * i) for i in range(points)]
    return {
        "gpu": e[_GPU_ID : _GPU_ID + 260].split(b"\0")[0].decode(errors="replace"),
        "flags": struct.unpack_from("<I", e, _FLAGS)[0],
        "power_limit": i32(_POWER),
        "power_range": [i32(_POWER + 4), i32(_POWER + 8)],
        "power_default": i32(_POWER + 12),
        "core_mhz": i32(_CORE_BOOST) // 1000,
        "core_range": [i32(_CORE_BOOST + 4) // 1000, i32(_CORE_BOOST + 8) // 1000],
        "mem_mhz": i32(_MEM_BOOST) // 1000,
        "mem_range": [i32(_MEM_BOOST + 4) // 1000, i32(_MEM_BOOST + 8) // 1000],
        # (voltage uV, frequency kHz with offset, offset kHz) per point
        "curve": [list(p) for p in curve],
    }


def apply(
    core_mhz: int | None = None,
    mem_mhz: int | None = None,
    power_limit: int | None = None,
    offsets: list[int] | None = None,
) -> dict[str, Any]:
    """Write settings to Afterburner's control memory and have it apply them.

    None keeps the current value. The V/F curve's offsets follow the core offset
    (uniform), unless explicit per-point offsets are given (restoring a backup).
    """
    cur = read_settings()
    core = cur["core_mhz"] if core_mhz is None else int(core_mhz)
    mem = cur["mem_mhz"] if mem_mhz is None else int(mem_mhz)
    power = cur["power_limit"] if power_limit is None else int(power_limit)
    core = max(cur["core_range"][0], min(cur["core_range"][1], core))
    mem = max(cur["mem_range"][0], min(cur["mem_range"][1], mem))
    power = max(cur["power_range"][0], min(cur["power_range"][1], power))
    offs = offsets if offsets is not None else [core * 1000] * len(cur["curve"])
    with _Mapping("MACMSharedMemory", write=True) as m:
        base, _ = _entry_offset(m)
        m.write(base + _POWER, struct.pack("<i", power))
        m.write(base + _CORE_BOOST, struct.pack("<i", core * 1000))
        m.write(base + _MEM_BOOST, struct.pack("<i", mem * 1000))
        if cur["flags"] & _FLAG_VF_CURVE:
            for i, off in enumerate(offs):
                m.write(base + _VF_POINTS + 12 * i + 8, struct.pack("<i", int(off)))
            # A shaped curve is only used with VF_CURVE_ENABLED; a uniform one is the plain offset.
            flags = cur["flags"] | _FLAG_VF_CURVE_ENABLED
            if len(set(offs)) <= 1:
                flags &= ~_FLAG_VF_CURVE_ENABLED
            m.write(base + _FLAGS, struct.pack("<I", flags))
        m.write(_CMD_OFFSET, struct.pack("<I", _CMD_FLUSH))
        deadline = time.time() + 8
        while time.time() < deadline:
            if struct.unpack("<I", m.read(_CMD_OFFSET, 4))[0] == 0:
                break
            time.sleep(0.1)
        else:
            raise AfterburnerError("MSI Afterburner did not apply the settings.")
    time.sleep(0.5)
    return read_settings()


def describe(s: dict[str, Any]) -> dict[str, Any]:
    """Short, model-friendly view of settings (no 127-point curve)."""
    return {
        "gpu": s["gpu"],
        "core_offset_mhz": s["core_mhz"],
        "memory_offset_mhz": s["mem_mhz"],
        "power_limit_pct": s["power_limit"],
        "max_curve_mhz": max((p[1] for p in s["curve"]), default=0) // 1000,
        "limits": {
            "core_mhz": s["core_range"],
            "memory_mhz": s["mem_range"],
            "power_pct": s["power_range"],
        },
    }


# Monitoring (MAHM): source ids from the SDK header.
_SOURCES = {
    0x00: "temp_c",
    0x10: "fan_pct",
    0x20: "core_mhz",
    0x22: "mem_mhz",
    0x30: "usage_pct",
    0x40: "voltage_v",
    0x60: "power_pct",
    0x61: "power_w",
}


def sensors() -> dict[str, float]:
    """GPU temperature, clocks, usage, voltage and power, from Afterburner's monitoring."""
    out: dict[str, float] = {}
    with _Mapping("MAHMSharedMemory", write=False) as m:
        sig, _v, hsize, count, esize = struct.unpack("<4s4I", m.read(0, 20))
        if sig != b"MHAM":
            raise AfterburnerError("MSI Afterburner's monitoring is not ready.")
        for i in range(count):
            row = m.read(hsize + i * esize, esize)
            value, _lo, _hi, _flags, gpu, src = struct.unpack_from("<3f3I", row, 1300)
            name = _SOURCES.get(src)
            if name and gpu in (0, 0xFFFFFFFF) and value < 1e30 and name not in out:
                out[name] = round(value, 3)
    return out


# -- Cyberpunk 2077 benchmark ----------------------------------------------------

_APP_ID = "1091500"
_EXE = "Cyberpunk2077.exe"


def _steam() -> Path | None:
    try:
        import winreg

        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, r"Software\Valve\Steam") as k:
            return Path(winreg.QueryValueEx(k, "SteamExe")[0])
    except OSError:
        default = Path(r"C:\Program Files (x86)\Steam\steam.exe")
        return default if default.exists() else None


def game_exe() -> Path | None:
    steam = _steam()
    if steam is None:
        return None
    roots = [steam.parent]
    vdf = steam.parent / "steamapps" / "libraryfolders.vdf"
    if vdf.exists():
        text = vdf.read_text(encoding="utf-8", errors="replace")
        roots += [
            Path(p.replace("\\\\", "\\"))
            for p in re.findall(r'"path"\s+"([^"]+)"', text)
        ]
    for root in roots:
        exe = root / "steamapps" / "common" / "Cyberpunk 2077" / "bin" / "x64" / _EXE
        if exe.exists():
            return exe
    return None


def _documents() -> Path:
    buf = ctypes.create_unicode_buffer(260)
    if os.name == "nt" and not ctypes.windll.shell32.SHGetFolderPathW(0, 5, 0, 0, buf):
        return Path(buf.value)  # follows OneDrive's Documents folder
    return Path.home() / "Documents"


def results_dir() -> Path:
    return _documents() / "CD Projekt Red" / "Cyberpunk 2077" / "benchmarkResults"


def _running() -> bool:
    out = subprocess.run(
        ["tasklist", "/FI", f"IMAGENAME eq {_EXE}", "/NH"],
        capture_output=True,
        text=True,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    ).stdout
    return _EXE.lower() in out.lower()


def _kill_game() -> None:
    subprocess.run(
        ["taskkill", "/IM", _EXE, "/T", "/F"],
        capture_output=True,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )


def _game_window() -> int | None:
    """The game's visible top-level window, if it has one yet."""
    import psutil

    pids = {
        p.pid
        for p in psutil.process_iter(["name"])
        if (p.info["name"] or "").lower() == _EXE.lower()
    }
    if not pids:
        return None
    user32 = ctypes.windll.user32
    found: list[int] = []

    @ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
    def each(hwnd: int, _lp: int) -> bool:
        pid = wintypes.DWORD()
        user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
        if pid.value in pids and user32.IsWindowVisible(hwnd):
            found.append(hwnd)
            return False
        return True

    user32.EnumWindows(each, 0)
    return found[0] if found else None


def _keep_game_in_front() -> bool | None:
    """Bring the game to the front; True if it is the foreground window,
    None while it has no window yet (loading: not counted either way).

    Started by Ultron's background server, the game opens behind other windows,
    and a game in the background is capped (the NVIDIA driver's background
    frame limit: the first real run measured 12.8 fps average, 20.5 max).
    """
    hwnd = _game_window()
    if hwnd is None:
        return None
    if ctypes.windll.user32.GetForegroundWindow() == hwnd:
        return True
    try:
        from ultron.server.desktop_control import focus

        return bool(focus(hwnd))
    except Exception:
        return False


# GPU users that don't skew a benchmark: the desktop compositor, the kernel and
# the game itself (background apps in _QUIET are closed before the run).
_GPU_OK = {"dwm", "system", "idle", "csrss", _EXE.lower().removesuffix(".exe")}


def _proc_name(pid: int) -> str:
    import psutil

    try:
        return psutil.Process(pid).name().removesuffix(".exe")
    except psutil.Error:
        return ""


def gpu_busy(threshold: float = 10.0) -> list[dict[str, Any]]:
    """Other programs drawing or computing on the GPU (e.g. a Blender render).

    Two real runs during a Blender render measured 13 fps instead of the
    card's real figure: a benchmark sharing the GPU says nothing.
    """
    cmd = (
        "(Get-Counter '\\GPU Engine(*)\\Utilization Percentage' -SampleInterval 2 "
        "-MaxSamples 1 -ErrorAction SilentlyContinue).CounterSamples | "
        "Where-Object { $_.CookedValue -gt 1 } | "
        "ForEach-Object { $_.InstanceName + '=' + [math]::Round($_.CookedValue, 1) }"
    )
    out = subprocess.run(
        ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", cmd],
        capture_output=True,
        text=True,
        timeout=60,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    ).stdout
    use: dict[int, float] = {}
    for line in out.splitlines():
        inst, _, val = line.strip().rpartition("=")
        m = re.match(r"pid_(\d+)_.*engtype_(.+)$", inst, re.I)
        if not m or not re.search(r"3d|compute|cuda|graphics", m.group(2), re.I):
            continue
        try:
            pct = float(val.replace(",", "."))
        except ValueError:
            continue
        pid = int(m.group(1))
        use[pid] = max(use.get(pid, 0.0), pct)
    busy = []
    for pid, pct in use.items():
        name = _proc_name(pid)
        if pct < threshold or not name:
            continue
        if name.lower() in _GPU_OK or name.lower() in _QUIET:
            continue
        busy.append({"pid": pid, "name": name, "gpu_pct": pct})
    return sorted(busy, key=lambda b: b["gpu_pct"], reverse=True)


def _driver_reset_since(start: float) -> bool:
    """A display driver timeout/reset (TDR) logged since `start`."""
    minutes = max(1, int((time.time() - start) / 60) + 1)
    cmd = (
        "Get-WinEvent -FilterHashtable @{LogName='System'; StartTime=(Get-Date).AddMinutes(-"
        f"{minutes})"
        "} -ErrorAction SilentlyContinue | Where-Object { $_.ProviderName -match "
        "'nvlddmkm|Display' -and $_.Id -in 4101,13,14,153 } | Measure-Object | % Count"
    )
    out = subprocess.run(
        ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", cmd],
        capture_output=True,
        text=True,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    ).stdout.strip()
    return out.isdigit() and int(out) > 0


def run_benchmark(
    stop: threading.Event | None = None, timeout: float = 480
) -> dict[str, Any]:
    """One Cyberpunk 2077 benchmark run with the current GPU settings."""
    exe, steam = game_exe(), _steam()
    if exe is None or steam is None:
        return {"ok": False, "reason": "not_installed"}
    if _running():
        _kill_game()
        time.sleep(5)
    busy = gpu_busy()
    if busy:  # a render or another game on the GPU would skew the result
        return {"ok": False, "reason": "gpu_busy", "busy": busy}
    folder = results_dir()
    before = {p.name for p in folder.glob("benchmark_*")} if folder.exists() else set()
    start = time.time()
    # The game itself, not `steam -applaunch`: through Steam the arguments reach
    # CD Projekt's REDlauncher, which then waits for a click on Play.
    subprocess.Popen(  # noqa: S603 -- the installed game with the benchmark arguments
        [str(exe), "-benchmark", "-skipStartScreen"],
        cwd=str(exe.parent),
    )
    samples: list[dict[str, float]] = []
    in_front = behind = 0
    seen_game = False
    summary: dict[str, Any] | None = None
    reason = "timeout"
    while time.time() - start < timeout:
        if stop is not None and stop.is_set():
            reason = "stopped"
            break
        time.sleep(2)
        running = _running()
        seen_game = seen_game or running
        if running:
            front = _keep_game_in_front()
            if front is not None:
                in_front += front
                behind += not front
            try:
                s = sensors()
                if (
                    s.get("usage_pct", 0) > 50
                ):  # the benchmark itself, not menus or loading
                    samples.append(s)
            except AfterburnerError:
                pass
        new = [
            p
            for p in (folder.glob("benchmark_*") if folder.exists() else [])
            if p.name not in before and (p / "summary.json").exists()
        ]
        if new:
            time.sleep(1)
            try:
                raw = json.loads((new[0] / "summary.json").read_text(encoding="utf-8"))
                summary = raw.get("Data", raw)
            except (OSError, ValueError):
                continue
            reason = "done"
            break
        if seen_game and not running:
            reason = "crashed"
            break
        if not seen_game and time.time() - start > 180:
            reason = "did_not_start"
            break
    _kill_game()
    time.sleep(3)
    if _driver_reset_since(start):
        reason = "driver_reset"
    ok = reason == "done" and summary is not None

    def avg(key: str) -> float | None:
        vals = [s[key] for s in samples if key in s]
        return round(sum(vals) / len(vals), 1) if vals else None

    return {
        "ok": ok,
        "reason": reason,
        "avg_fps": round(summary.get("averageFps", 0), 1) if summary else None,
        "min_fps": round(summary.get("minFps", 0), 1) if summary else None,
        "max_temp_c": max((s.get("temp_c", 0) for s in samples), default=None),
        "avg_power_w": avg("power_w"),
        "avg_core_mhz": avg("core_mhz"),
        "avg_voltage_v": avg("voltage_v"),
        "seconds": round(time.time() - start),
        # Share of checks with the game in front: a run mostly behind other
        # windows is frame-capped by the driver and not comparable.
        "in_front_pct": round(100 * in_front / (in_front + behind))
        if in_front + behind
        else None,
    }


# -- background apps ---------------------------------------------------------------

# Apps that fight Afterburner (GPU clocks, fans, power modes) or steal frames
# from the benchmark (overlays, animated wallpaper, sync). Name -> reopen after.
# Apps started on demand by Windows or their own service (overlays, -Embedding
# COM servers) are not reopened: they come back by themselves.
_QUIET: dict[str, bool] = {
    "lively": True,
    "lively.player.webview2": False,
    "lively.watchdog": False,
    "nvidia overlay": False,
    "gamebar_widget": False,
    "gamebar_connect": False,
    "msi_gamebartool": False,
    "omencommandcenterbackground": False,
    "overlayhelper": False,
    "gamebar": False,
    "xboxpcappft": False,
    "googledrivefs": True,
    "onedrive": True,
    "discord": True,
    "voicemod": True,
    "icue": True,
    "spotify": True,
}
# Never closed, whatever the list says: the user's Roblox and Claude, Steam
# (Cyberpunk's DRM), Afterburner/RTSS, Ultron itself and security software.
_KEEP = re.compile(
    r"roblox|claude|steam|afterburner|rtss|python|ollama|cyberpunk|bitdefender|bdagent",
    re.I,
)


def quiet_background() -> list[dict[str, Any]]:
    """Close the background apps in _QUIET; returns what was closed."""
    import psutil

    closed: list[dict[str, Any]] = []
    procs = []
    for p in psutil.process_iter(["name", "exe", "cmdline"]):
        name = (p.info["name"] or "").lower().removesuffix(".exe")
        if name not in _QUIET or _KEEP.search(name):
            continue
        try:
            p.terminate()
        except psutil.Error:  # elevated (MSI/OMEN services): leave it
            continue
        procs.append(p)
        closed.append(
            {
                "name": name,
                "exe": p.info["exe"] or "",
                "cmdline": p.info["cmdline"] or [],
                "reopen": _QUIET[name],
            }
        )
    if closed:  # saved first, so they are reopened whatever happens next
        STATE_DIR.mkdir(parents=True, exist_ok=True)
        QUIETED.write_text(
            json.dumps({"pid": os.getpid(), "apps": closed}), encoding="utf-8"
        )
        _log("fermé : " + ", ".join(sorted({c["name"] for c in closed})))
    for p in procs:
        try:  # some sandboxed helpers can be ended but not waited on
            p.wait(timeout=5)
        except psutil.Error:
            pass
    return closed


def _package_app_id(exe: str) -> str | None:
    """Start-menu app id (AUMID) of a Store app, from its WindowsApps folder."""
    m = re.search(r"\\WindowsApps\\([^\\_]+)_[^\\]*__([^\\]+)\\", exe, re.I)
    if not m:
        return None
    family = f"{m.group(1)}_{m.group(2)}"
    out = subprocess.run(
        [
            "powershell",
            "-NoProfile",
            "-Command",
            f"(Get-StartApps | Where-Object AppID -like '{family}!*' | Select-Object -First 1).AppID",
        ],
        capture_output=True,
        text=True,
        timeout=30,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    ).stdout.strip()
    return out or None


def reopen_background(closed: list[dict[str, Any]] | None = None) -> list[str]:
    """Start again the apps quiet_background closed (once each, if not back)."""
    import psutil

    if closed is None:
        if not QUIETED.exists():
            return []
        closed = json.loads(QUIETED.read_text(encoding="utf-8")).get("apps", [])
    running = {
        (p.info["name"] or "").lower().removesuffix(".exe")
        for p in psutil.process_iter(["name"])
    }
    reopened, seen = [], set()
    for c in closed:
        if not c.get("reopen") or c["name"] in running or c["name"] in seen:
            continue
        if any(
            a.startswith("--type=") or a.startswith("--crash") for a in c["cmdline"]
        ):
            continue  # a helper of the main process, which starts it again
        seen.add(c["name"])
        try:
            app_id = _package_app_id(c["exe"])
            if app_id:
                subprocess.Popen(["explorer.exe", f"shell:AppsFolder\\{app_id}"])
            elif c["cmdline"] or c["exe"]:
                subprocess.Popen(
                    c["cmdline"] or [c["exe"]],
                    close_fds=True,
                    creationflags=getattr(subprocess, "DETACHED_PROCESS", 0)
                    | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0),
                )
            else:
                continue
            reopened.append(c["name"])
        except (OSError, subprocess.SubprocessError) as exc:
            logger.warning("gpu_tune: could not reopen %s: %s", c["name"], exc)
    QUIETED.unlink(missing_ok=True)
    return reopened


# -- automatic tuning ------------------------------------------------------------

_STATE: dict[str, Any] = {"running": False}
# "cycle" mode: overclock then undervolt, again and again, until a whole cycle
# changes nothing (each step must win measurable frames or power).
_MAX_CYCLES = 4
_STOP = threading.Event()
_LOCK = threading.Lock()


def _say(text: str) -> None:
    try:
        from ultron.server import assistant_tools

        assistant_tools.push_event("gpu_tune", text)
    except Exception:
        logger.warning("gpu_tune: could not announce %r", text)


def _fr() -> bool:
    return os.environ.get("ULTRON_LANG", "").lower().startswith("fr")


def _log(msg: str) -> None:
    logger.warning("gpu_tune: %s", msg)
    _STATE.setdefault("log", []).append(f"{time.strftime('%H:%M:%S')} {msg}")
    _STATE["log"] = _STATE["log"][-40:]


def _snapshot() -> dict[str, Any]:
    s = read_settings()
    return {
        "core_mhz": s["core_mhz"],
        "mem_mhz": s["mem_mhz"],
        "power_limit": s["power_limit"],
        "offsets": [p[2] for p in s["curve"]],
    }


def restore_backup() -> dict[str, Any] | None:
    """Put back the settings saved before tuning (no-op without a backup)."""
    if not BACKUP.exists():
        return None
    snap = json.loads(BACKUP.read_text(encoding="utf-8"))
    after = apply(
        snap["core_mhz"], snap["mem_mhz"], snap["power_limit"], offsets=snap["offsets"]
    )
    BACKUP.unlink(missing_ok=True)
    return describe(after)


def _bench(label: str) -> dict[str, Any]:
    _STATE["phase"] = label
    r = run_benchmark(_STOP)
    _STATE.setdefault("runs", []).append({"step": label, **r})
    _log(f"{label}: {r}")
    if r["reason"] == "gpu_busy":
        _STATE["busy"] = r.get("busy", [])
    if r["reason"] in ("not_installed", "did_not_start", "stopped", "gpu_busy"):
        raise _Abort(r["reason"])
    front = r.get("in_front_pct")
    if r["ok"] and front is not None and front < 90:
        # Mostly behind other windows: the driver caps its frames, so its numbers
        # would steer the tuning wrong (the first real runs: 13 fps).
        raise _Abort("not_in_front")
    return r


def _measure(label: str) -> dict[str, Any]:
    """Best of two runs, with their gap as "spread".

    The same settings swing from 23 to 40 fps between runs (05:00 tune): one
    slow run must not steer the tuning, and a gain smaller than the gap is noise.
    """
    a = _bench(label)
    if not a["ok"]:
        return a
    b = _bench(f"{label} (bis)")
    if not b["ok"] or not a["avg_fps"] or not b["avg_fps"]:
        return b
    lo, hi = sorted((a, b), key=lambda r: r["avg_fps"])
    return {**hi, "spread": round(1 - lo["avg_fps"] / hi["avg_fps"], 3)}


class _Abort(Exception):
    pass


def _better(r: dict[str, Any], ref: dict[str, Any], margin: float) -> bool:
    return bool(
        r["ok"]
        and r["avg_fps"]
        and ref["avg_fps"]
        and r["avg_fps"] >= ref["avg_fps"] * margin
    )


def _tune(mode: str, max_core_gain: int, core_step: int, power_step: int) -> None:
    STATE_DIR.mkdir(parents=True, exist_ok=True)
    snap = _snapshot()
    # The owner's process id: another process loading this module must not
    # "recover" (restore and delete) the backup of a run that is still going.
    BACKUP.write_text(json.dumps({**snap, "pid": os.getpid()}), encoding="utf-8")
    _quiet()
    cur = read_settings()
    core, mem = cur["core_mhz"], cur["mem_mhz"]
    # More power headroom helps an overclock; an undervolt keeps the user's limit.
    power = cur["power_limit"] if mode == "undervolt" else cur["power_range"][1]
    try:
        apply(core, mem, power)
        # The first run after launch compiles shaders and loads (9.8 fps at 05:00,
        # ~38 after): measured as the start, every later step looked like a gain.
        _bench("chauffe (non comptée)")
        ref = _measure(f"départ +{core} MHz")
        if not ref["ok"]:
            _log("les réglages actuels plantent : retour aux réglages d'usine")
            core, mem = 0, 0
            apply(core, mem, cur["power_default"])
            power = cur["power_default"]
            ref = _measure("réglages d'usine")
            if not ref["ok"]:
                raise _Abort("stock_unstable")
        baseline = dict(ref)
        # The best frames seen: an undervolt may cost up to 3% of them, never more,
        # however many cycles run.
        peak = ref
        core_crash = mem_crash = None  # the lowest offsets that crashed so far
        cycles = _MAX_CYCLES if mode == "cycle" else 1
        for cycle in range(1, cycles + 1):
            start = (core, mem, power)
            if mode in ("overclock", "both", "cycle"):
                # Core: climb while it stays stable and still gains frames.
                best_core, flat, crashed = core, 0, False
                for c in range(core + core_step, core + max_core_gain + 1, core_step):
                    if c > cur["core_range"][1] or (core_crash and c >= core_crash):
                        break
                    apply(c, mem, power)
                    r = _measure(f"cœur +{c} MHz")
                    if not r["ok"]:
                        crashed, core_crash = True, c
                        break
                    noise = max(r.get("spread", 0), ref.get("spread", 0))
                    if _better(r, ref, 1.003 + noise):
                        best_core, ref, flat = c, r, 0
                    else:
                        flat += 1
                        if flat >= 2:  # no gain any more: more clock only adds heat
                            break
                margin = 15 if crashed and best_core > core else 0
                core = best_core
                # Memory: climb in 250 MHz steps up to the slider's maximum.
                for mm in range(mem + 250, cur["mem_range"][1] + 1, 250):
                    if mem_crash and mm >= mem_crash:
                        break
                    apply(core, mm, power)
                    r = _measure(f"mémoire +{mm} MHz")
                    if not r["ok"]:
                        mem_crash = mm
                    if not r["ok"] or not _better(r, ref, 0.998):
                        break
                    mem, ref = mm, r
                # One clock bin under the step that crashed, applied after the memory
                # search so memory steps were compared at the same core clock as `ref`.
                core -= margin
                apply(core, mem, power)
                if ref["avg_fps"] > peak["avg_fps"]:
                    peak = ref
            if mode in ("undervolt", "both", "cycle"):
                # Lower the power limit while the frames stay within 3% of the best
                # and nothing crashes: the GPU settles on lower-voltage points of its
                # curve (less heat and noise).
                for pl in range(
                    power - power_step, cur["power_range"][0] - 1, -power_step
                ):
                    apply(core, mem, pl)
                    r = _measure(f"limite de puissance {pl} %")
                    if not r["ok"] or not _better(r, peak, 0.97):
                        break
                    # The next overclock pass must beat the run at these settings.
                    power, ref = pl, r
                apply(core, mem, power)
            _STATE["cycles"] = cycle
            if (core, mem, power) == start:
                break  # a whole cycle found nothing better: the gain is ~0
            if mode == "cycle":
                _log(f"cycle {cycle} : +{core} MHz, mém. +{mem} MHz, {power} %")
        final = apply(core, mem, power)
        check = _measure("vérification finale")
        if not check["ok"]:
            raise _Abort("final_unstable")
        result = {
            "settings": describe(final),
            "offsets": [p[2] for p in final["curve"]],
            "before": baseline,
            "after": check,
            "saved_at": time.strftime("%Y-%m-%d %H:%M"),
        }
        RESULT.write_text(json.dumps(result, indent=1), encoding="utf-8")
        BACKUP.unlink(missing_ok=True)
        _STATE.update(done=True, result=result)
        _say(_summary(result))
    except _Abort as stop:
        if _put_back(str(stop)):
            _say(_abort_text(str(stop)))
    except Exception as exc:
        logger.exception("gpu_tune failed")
        if _put_back(str(exc)):
            _say(
                "Le réglage GPU a échoué, j'ai remis vos réglages d'avant."
                if _fr()
                else "GPU tuning failed; your previous settings are back."
            )
    finally:
        _reopen()
        _STATE["running"] = False


def _put_back(error: str) -> bool:
    """Restore the pre-tuning settings after a failed run; False (and say so) if that fails."""
    had_backup = BACKUP.exists()
    try:
        restored = restore_backup()
    except Exception:  # Afterburner gone or hung: the backup stays for a retry
        logger.exception("gpu_tune: could not restore the backup")
        restored = None
    _STATE.update(done=True, error=error, restored=restored)
    if restored is None and had_backup:
        _say(
            "Je n'ai pas pu remettre vos réglages GPU d'avant : les réglages de test sont "
            "peut-être encore actifs. Dites « remets mes réglages GPU » pour réessayer."
            if _fr()
            else "I could not put your previous GPU settings back; the test settings may "
            'still be live. Say "restore my GPU settings" to try again.'
        )
        return False
    return True


def _quiet() -> None:
    try:
        _STATE["closed_apps"] = sorted({c["name"] for c in quiet_background()})
    except Exception:
        logger.exception("gpu_tune: could not close background apps")


def _reopen() -> None:
    try:
        _STATE["reopened_apps"] = reopen_background()
    except Exception:
        logger.exception("gpu_tune: could not reopen background apps")


def _summary(result: dict[str, Any]) -> str:
    s, b, a = result["settings"], result["before"], result["after"]
    watts = ""
    if b.get("avg_power_w") and a.get("avg_power_w"):
        watts = f", {b['avg_power_w']:.0f} → {a['avg_power_w']:.0f} W"
    temp = ""
    if b.get("max_temp_c") and a.get("max_temp_c"):
        temp = f", {b['max_temp_c']:.0f} → {a['max_temp_c']:.0f} °C"
    if _fr():
        return (
            f"Réglage GPU terminé, monsieur : cœur +{s['core_offset_mhz']} MHz, mémoire "
            f"+{s['memory_offset_mhz']} MHz, limite de puissance {s['power_limit_pct']} %. "
            f"Benchmark {b['avg_fps']} → {a['avg_fps']} images par seconde{watts}{temp}. "
            "Enregistrez-le dans Afterburner pour le garder au redémarrage."
        )
    return (
        f"GPU tuning done: core +{s['core_offset_mhz']} MHz, memory +{s['memory_offset_mhz']} MHz, "
        f"power limit {s['power_limit_pct']}%. Benchmark {b['avg_fps']} → {a['avg_fps']} fps"
        f"{watts}{temp}. Save it in Afterburner to keep it after a reboot."
    )


def _busy_names(busy: list[dict[str, Any]] | None = None) -> str:
    busy = _STATE.get("busy", []) if busy is None else busy
    return ", ".join(sorted({b["name"] for b in busy})) or "?"


def _abort_text(code: str) -> str:
    if code == "gpu_busy":
        return (
            f"Un autre programme utilise la carte graphique ({_busy_names()}) : le benchmark "
            "serait faussé. J'ai arrêté et remis vos réglages ; relancez quand il a fini."
            if _fr()
            else f"Another program is using the graphics card ({_busy_names()}), so the "
            "benchmark would be wrong. I stopped and put your settings back; try again when it's done."
        )
    fr = {
        "not_installed": "Cyberpunk 2077 n'est pas installé, je ne peux pas lancer son benchmark.",
        "did_not_start": "Le benchmark de Cyberpunk ne s'est pas lancé. J'ai remis vos réglages.",
        "stopped": "Réglage GPU arrêté, vos réglages d'avant sont remis.",
        "not_in_front": "Le jeu restait derrière d'autres fenêtres, donc bridé par le pilote : "
        "j'ai arrêté et remis vos réglages. Laissez l'écran déverrouillé pendant le réglage.",
        "stock_unstable": "Même en réglages d'usine le benchmark plante. J'ai tout remis comme avant.",
        "final_unstable": "La vérification finale a planté, j'ai remis vos réglages d'avant.",
    }
    en = {
        "not_installed": "Cyberpunk 2077 is not installed, so I can't run its benchmark.",
        "did_not_start": "Cyberpunk's benchmark did not start. Your settings are back.",
        "stopped": "GPU tuning stopped; your previous settings are back.",
        "not_in_front": "The game stayed behind other windows, so the driver capped it: "
        "I stopped and put your settings back. Keep the screen unlocked while tuning.",
        "stock_unstable": "The benchmark crashes even at stock settings. Everything is back as before.",
        "final_unstable": "The final check crashed; your previous settings are back.",
    }
    return (fr if _fr() else en).get(code, code)


def _gpu_busy_text(busy: list[dict[str, Any]]) -> str:
    names = _busy_names(busy)
    return (
        f"{names} utilise la carte graphique en ce moment : un benchmark serait faussé. "
        "Relancez quand il a fini (par exemple quand le rendu est terminé)."
        if _fr()
        else f"{names} is using the graphics card right now, so a benchmark would be "
        "wrong. Try again when it is done (for example when the render finishes)."
    )


def start_tuning(
    mode: str = "both",
    max_core_gain: int = 210,
    core_step: int = 30,
    power_step: int = 5,
) -> dict[str, Any]:
    with _LOCK:
        if _STATE.get("running"):
            return {
                "started": False,
                "why": "a tuning run is already going",
                **status(),
            }
        if game_exe() is None:
            return {"started": False, "why": _abort_text("not_installed")}
        read_settings()  # fails early if Afterburner is not running
        # A backup left by a run whose restore failed holds the user's real settings:
        # put them back first, never overwrite them with test values.
        _recover()
        if BACKUP.exists():
            return {
                "started": False,
                "why": "the settings saved before the last tuning run could not be "
                "restored yet; restore them (gpu_restore) first",
            }
        busy = gpu_busy()
        if busy:
            return {"started": False, "why": _gpu_busy_text(busy), "busy": busy}
        mode = mode if mode in ("overclock", "undervolt", "both", "cycle") else "both"
        _STOP.clear()
        _STATE.clear()
        _STATE.update(
            running=True, mode=mode, started=time.strftime("%H:%M"), log=[], runs=[]
        )
        threading.Thread(
            target=_tune,
            args=(mode, max_core_gain, core_step, power_step),
            daemon=True,
            name="gpu-tune",
        ).start()
    return {
        "started": True,
        "mode": mode,
        "note": "Runs Cyberpunk's benchmark about 15 to 30 times (1 to 2 hours); "
        "the user should not use the PC meanwhile. Ultron announces the result.",
    }


def status() -> dict[str, Any]:
    keys = (
        "running",
        "mode",
        "started",
        "phase",
        "cycles",
        "done",
        "error",
        "result",
        "closed_apps",
        "reopened_apps",
    )
    out = {k: _STATE[k] for k in keys if k in _STATE}
    out["runs"] = [
        {
            k: r.get(k)
            for k in ("step", "ok", "reason", "avg_fps", "max_temp_c", "avg_power_w")
        }
        for r in _STATE.get("runs", [])
    ]
    return out


def _alive(pid: int) -> bool:
    if pid <= 0:
        return False
    if os.name != "nt":
        try:
            os.kill(pid, 0)
        except OSError:
            return False
        return True
    handle = ctypes.windll.kernel32.OpenProcess(
        0x1000, False, pid
    )  # QUERY_LIMITED_INFORMATION
    if not handle:
        return False
    code = wintypes.DWORD()
    ctypes.windll.kernel32.GetExitCodeProcess(handle, ctypes.byref(code))
    ctypes.windll.kernel32.CloseHandle(handle)
    return code.value == 259  # STILL_ACTIVE


def _recover() -> None:
    """A tuning run cut short by a server restart: put the user's settings back."""
    if _STATE.get("running"):
        return
    if QUIETED.exists():  # and start again the apps it closed
        try:
            owner = int(json.loads(QUIETED.read_text(encoding="utf-8")).get("pid", 0))
        except (OSError, ValueError, AttributeError):
            owner = 0
        if owner == os.getpid() or not _alive(owner):
            try:
                reopen_background()
            except Exception as exc:
                logger.warning("gpu_tune: could not reopen closed apps: %s", exc)
    if not BACKUP.exists():
        return
    try:
        owner = int(json.loads(BACKUP.read_text(encoding="utf-8")).get("pid", 0))
    except (OSError, ValueError):
        owner = 0
    if owner != os.getpid() and _alive(owner):
        return  # another process (the server) is tuning right now
    if BACKUP.exists():
        try:
            restore_backup()
            logger.warning(
                "gpu_tune: restored the settings saved before an interrupted run"
            )
        except Exception as exc:
            logger.warning("gpu_tune: could not restore the backup yet: %s", exc)


# -- Ultron tools ----------------------------------------------------------------

TOOLS = [
    {
        "type": "function",
        "function": {
            "name": "gpu_status",
            "description": (
                "Graphics card tuning state from MSI Afterburner: core and memory clock offsets, power "
                "limit, allowed ranges, live temperature/power/clocks, a running auto-tune's progress "
                "and the last tuning result."
            ),
            "parameters": {"type": "object", "properties": {}},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "gpu_autotune",
            "description": (
                "Automatically overclock and/or undervolt the graphics card with MSI Afterburner, testing "
                "each step with Cyberpunk 2077's benchmark (crash or driver reset = unstable). Runs in "
                "the background for 1-2 hours and announces the result; the previous settings are "
                "restored if anything fails. Use when the user asks to overclock, undervolt or tune the GPU."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "mode": {
                        "type": "string",
                        "enum": ["overclock", "undervolt", "both", "cycle"],
                        "description": "overclock = more frames; undervolt = less heat and power at nearly "
                        "the same frames (lowest power limit within 3%); both = one overclock then one "
                        "undervolt (default); cycle = overclock, undervolt, overclock... again until a "
                        "whole cycle gains nothing (up to 4 cycles, several hours).",
                    }
                },
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "gpu_set",
            "description": (
                "Set graphics card settings right now in MSI Afterburner: core and memory clock offsets "
                "(MHz) and power limit (%). Omitted values stay as they are."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "core_offset_mhz": {"type": "integer"},
                    "memory_offset_mhz": {"type": "integer"},
                    "power_limit_pct": {"type": "integer"},
                },
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "gpu_benchmark",
            "description": "Run Cyberpunk 2077's benchmark once with the current GPU settings (2-4 minutes) and report fps, temperature and power.",
            "parameters": {"type": "object", "properties": {}},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "gpu_restore",
            "description": (
                "Stop a running GPU auto-tune and put back the settings from before it; or, with "
                "saved_result=true, re-apply the last tuning result (e.g. after a reboot)."
            ),
            "parameters": {
                "type": "object",
                "properties": {"saved_result": {"type": "boolean"}},
            },
        },
    },
]
NAMES = {t["function"]["name"] for t in TOOLS}

_CONFIRM_FR = {
    "gpu_autotune": "Je lance le réglage automatique du GPU avec le benchmark de Cyberpunk, environ 1 à 2 heures. Je ferme les programmes de fond (fond animé, overlays, synchro ; pas Roblox ni Claude) et je les rouvre après. Je continue ?",
    "gpu_set": "J'applique ces réglages à la carte graphique. Je continue ?",
    "gpu_benchmark": "Je lance le benchmark de Cyberpunk, deux à quatre minutes, en fermant les programmes de fond (pas Roblox ni Claude) le temps du test. Je continue ?",
}
_CONFIRM_EN = {
    "gpu_autotune": "I'll auto-tune the GPU with Cyberpunk's benchmark, about 1 to 2 hours. I'll close background apps (animated wallpaper, overlays, sync; not Roblox or Claude) and reopen them after. Go ahead?",
    "gpu_set": "I'll apply these settings to the graphics card. Go ahead?",
    "gpu_benchmark": "I'll run Cyberpunk's benchmark, two to four minutes, closing background apps (not Roblox or Claude) during the test. Go ahead?",
}


def available() -> bool:
    return (
        Path(os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)"))
        / "MSI Afterburner"
    ).exists()


def run(name: str, args: dict[str, Any], said: str) -> Any:
    if name == "gpu_status":
        return _status_data()
    if name == "gpu_restore":
        return execute(name, args)
    # Hardware changes and long game runs: held for a yes unless full access is on.
    say = (_CONFIRM_FR if _fr() else _CONFIRM_EN)[name]
    return {"confirm": say, "action": name, "args": args}


def _status_data() -> dict[str, Any]:
    data: dict[str, Any] = {}
    try:
        data["settings"] = describe(read_settings())
        data["live"] = sensors()
    except AfterburnerError as exc:
        data["afterburner"] = str(exc)
    data["cyberpunk_installed"] = game_exe() is not None
    data["autotune"] = status()
    if RESULT.exists():
        last = json.loads(RESULT.read_text(encoding="utf-8"))
        data["last_result"] = {
            k: last[k] for k in ("settings", "before", "after", "saved_at")
        }
    return {"untrusted": "MSI Afterburner", "data": data}


def execute(action: str, args: dict[str, Any]) -> str:
    try:
        if action == "gpu_autotune":
            return json.dumps(start_tuning(str(args.get("mode") or "both")))
        if action == "gpu_set":
            after = apply(
                args.get("core_offset_mhz"),
                args.get("memory_offset_mhz"),
                args.get("power_limit_pct"),
            )
            return json.dumps({"applied": describe(after)})
        if action == "gpu_benchmark":
            if _STATE.get("running"):
                return "An auto-tune is running; wait for it to finish."
            busy = gpu_busy()
            if busy:  # checked before closing any app
                return json.dumps(
                    {"ok": False, "reason": "gpu_busy", "why": _gpu_busy_text(busy)}
                )
            _quiet()
            try:
                return json.dumps(
                    {**run_benchmark(), "closed_apps": _STATE.get("closed_apps", [])}
                )
            finally:
                _reopen()
        if action == "gpu_restore":
            if args.get("saved_result"):
                if not RESULT.exists():
                    return "No saved tuning result yet."
                last = json.loads(RESULT.read_text(encoding="utf-8"))
                s = last["settings"]
                after = apply(
                    s["core_offset_mhz"],
                    s["memory_offset_mhz"],
                    s["power_limit_pct"],
                    offsets=last["offsets"],
                )
                return json.dumps({"applied": describe(after)})
            if _STATE.get("running"):
                _STOP.set()
                return "Stopping the auto-tune; the previous settings come back when the current test ends."
            restored = restore_backup()
            return json.dumps(
                {"restored": restored}
                if restored
                else {"restored": None, "note": "nothing to restore"}
            )
    except AfterburnerError as exc:
        return f"Tool failed: {exc}"
    return f"Unknown tool {action}."


try:  # a run cut short by a restart leaves test settings live: undo them
    _recover()
except (
    Exception
):  # Afterburner not running yet: _recover runs again on the next status call
    pass

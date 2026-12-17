"""gpu_tune's automatic tuning loop with a simulated GPU and benchmark.

No MSI Afterburner and no game are needed.
"""

from __future__ import annotations

import json
from typing import Any

import pytest

from ultron.server import gpu_tune as g


class FakeGpu:
    """Afterburner stand-in: settings in a dict; the benchmark depends on them."""

    def __init__(self, crash_core: int = 10_000, crash_power_below: int = 0):
        self.s = {"core_mhz": 100, "mem_mhz": 2000, "power_limit": 100}
        self.crash_core = crash_core
        self.crash_power_below = crash_power_below
        self.runs: list[dict[str, int]] = []

    def read(self) -> dict[str, Any]:
        return {
            "gpu": "VEN_10DE&DEV_TEST",
            "flags": 0x20000,
            "power_limit": self.s["power_limit"],
            "power_range": [70, 110],
            "power_default": 100,
            "core_mhz": self.s["core_mhz"],
            "core_range": [-500, 1000],
            "mem_mhz": self.s["mem_mhz"],
            "mem_range": [-500, 3000],
            "curve": [[900_000, 2_400_000, self.s["core_mhz"] * 1000]],
        }

    def apply(self, core=None, mem=None, power=None, offsets=None) -> dict[str, Any]:
        for key, val in (("core_mhz", core), ("mem_mhz", mem), ("power_limit", power)):
            if val is not None:
                self.s[key] = int(val)
        return self.read()

    def bench(self, stop=None) -> dict[str, Any]:
        s = dict(self.s)
        self.runs.append(s)
        if (
            s["core_mhz"] >= self.crash_core
            or s["power_limit"] < self.crash_power_below
        ):
            return {"ok": False, "reason": "crashed", "avg_fps": None}
        # Frames grow with the core clock (memory helps a little)
        # and fall under a 90% power limit.
        fps = 100 + s["core_mhz"] * 0.05 + s["mem_mhz"] * 0.001
        if s["power_limit"] < 90:
            fps *= 1 - (90 - s["power_limit"]) * 0.004
        return {
            "ok": True,
            "reason": "done",
            "avg_fps": round(fps, 2),
            "avg_power_w": s["power_limit"] * 2.0,
            "max_temp_c": 60,
        }


@pytest.fixture
def gpu(monkeypatch, tmp_path):
    fake = FakeGpu()
    monkeypatch.setattr(g, "STATE_DIR", tmp_path)
    monkeypatch.setattr(g, "BACKUP", tmp_path / "backup.json")
    monkeypatch.setattr(g, "RESULT", tmp_path / "result.json")
    monkeypatch.setattr(g, "read_settings", fake.read)
    monkeypatch.setattr(g, "apply", fake.apply)
    monkeypatch.setattr(g, "run_benchmark", fake.bench)
    monkeypatch.setattr(g, "gpu_busy", lambda threshold=10.0: [])
    # Never close or start real apps from a test.
    monkeypatch.setattr(g, "QUIETED", tmp_path / "closed_apps.json")
    fake.calls = []
    monkeypatch.setattr(g, "quiet_background", lambda: fake.calls.append("quiet") or [])
    monkeypatch.setattr(
        g, "reopen_background", lambda closed=None: fake.calls.append("reopen") or []
    )
    said: list[str] = []
    monkeypatch.setattr(g, "_say", said.append)
    g._STATE.clear()
    g._STATE.update(running=True, log=[], runs=[])
    g._STOP.clear()
    fake.said = said
    return fake


def test_overclock_climbs_until_a_crash_then_keeps_a_margin(gpu):
    gpu.crash_core = 250  # +250 MHz crashes; +220 passes
    g._tune("overclock", max_core_gain=300, core_step=30, power_step=5)
    result = json.loads(g.RESULT.read_text(encoding="utf-8"))
    assert result["settings"]["core_offset_mhz"] == 205  # 220 stable, 15 MHz margin
    assert (
        result["settings"]["memory_offset_mhz"] == 3000
    )  # climbed to the slider's max
    assert (
        result["settings"]["power_limit_pct"] == 110
    )  # overclock uses the full power headroom
    assert gpu.s["core_mhz"] == 205
    assert not g.BACKUP.exists()  # tuned settings kept: the backup is no longer needed
    assert "terminé" in gpu.said[-1] or "done" in gpu.said[-1]


def test_undervolt_lowers_power_while_frames_stay_within_3_percent(gpu):
    g._tune("undervolt", max_core_gain=0, core_step=30, power_step=5)
    result = json.loads(g.RESULT.read_text(encoding="utf-8"))
    # 100% -> fps drops 0.4% per point under 90%: 85% loses 2%, 80% loses 4% (> 3%).
    assert result["settings"]["power_limit_pct"] == 85
    assert (
        result["settings"]["core_offset_mhz"] == 100
    )  # clocks untouched in undervolt mode
    assert result["after"]["avg_power_w"] < result["before"]["avg_power_w"]


def test_undervolt_stops_before_a_crashing_power_limit(gpu):
    gpu.crash_power_below = 95
    g._tune("undervolt", max_core_gain=0, core_step=30, power_step=5)
    result = json.loads(g.RESULT.read_text(encoding="utf-8"))
    assert result["settings"]["power_limit_pct"] == 95


def test_final_check_failure_restores_the_previous_settings(gpu, monkeypatch):
    calls = {"n": 0}
    real = gpu.bench

    def flaky(stop=None):
        calls["n"] += 1
        r = real(stop)
        # Warm-up, start (+100) and the +130 step (two runs each) pass;
        # every later run at +130 resets the driver.
        return (
            {"ok": False, "reason": "driver_reset", "avg_fps": None}
            if gpu.s["core_mhz"] == 130 and calls["n"] > 5
            else r
        )

    monkeypatch.setattr(g, "run_benchmark", flaky)
    g._tune("overclock", max_core_gain=30, core_step=30, power_step=5)
    assert g._STATE["error"] == "final_unstable"
    assert gpu.s == {
        "core_mhz": 100,
        "mem_mhz": 2000,
        "power_limit": 100,
    }  # back to before
    assert not g.RESULT.exists()


def test_missing_game_aborts_and_restores(gpu, monkeypatch):
    monkeypatch.setattr(
        g, "run_benchmark", lambda stop=None: {"ok": False, "reason": "not_installed"}
    )
    g._tune("both", max_core_gain=90, core_step=30, power_step=5)
    assert g._STATE["error"] == "not_installed"
    assert gpu.s == {"core_mhz": 100, "mem_mhz": 2000, "power_limit": 100}
    assert "pas installé" in gpu.said[-1] or "not installed" in gpu.said[-1]


def test_risky_tools_wait_for_a_yes_and_status_is_free(monkeypatch):
    monkeypatch.setattr(
        g, "_status_data", lambda: {"untrusted": "MSI Afterburner", "data": {}}
    )
    assert "confirm" in g.run("gpu_autotune", {"mode": "both"}, "")
    assert "confirm" in g.run("gpu_set", {"core_offset_mhz": 50}, "")
    assert "confirm" in g.run("gpu_benchmark", {}, "")
    assert g.run("gpu_status", {}, "")["untrusted"] == "MSI Afterburner"


def test_recover_leaves_a_live_runs_backup_alone(gpu, monkeypatch):
    g._STATE["running"] = False
    g.BACKUP.write_text(
        json.dumps(
            {
                "core_mhz": 1,
                "mem_mhz": 1,
                "power_limit": 100,
                "offsets": [],
                "pid": 4242,
            }
        )
    )
    monkeypatch.setattr(g, "_alive", lambda pid: pid == 4242)
    g._recover()
    assert g.BACKUP.exists()  # the owner is still tuning
    monkeypatch.setattr(g, "_alive", lambda pid: False)
    g._recover()
    assert not g.BACKUP.exists()  # owner gone: settings restored, backup removed
    assert gpu.s["core_mhz"] == 1


# -- background apps ---------------------------------------------------------------


def test_tune_closes_background_apps_then_reopens_them(gpu):
    g._tune("undervolt", 210, 30, 5)
    assert gpu.calls == ["quiet", "reopen"]


def test_tune_reopens_apps_even_when_it_aborts(gpu, monkeypatch):
    monkeypatch.setattr(
        g, "run_benchmark", lambda stop=None: {"ok": False, "reason": "did_not_start"}
    )
    g._tune("both", 210, 30, 5)
    assert gpu.calls == ["quiet", "reopen"]


class _Proc:
    def __init__(self, name, exe="", cmdline=None, denied=False):
        self.info = {"name": name, "exe": exe, "cmdline": cmdline or [exe]}
        self.denied = denied
        self.terminated = False

    def terminate(self):
        import psutil

        if self.denied:
            raise psutil.AccessDenied()
        self.terminated = True

    def wait(self, timeout=None):
        import psutil

        if "Overlay" in self.info["name"]:  # sandboxed: ended, but can't be waited on
            raise psutil.AccessDenied()


def test_quiet_background_spares_roblox_claude_and_elevated(monkeypatch, tmp_path):
    import psutil

    monkeypatch.setattr(g, "STATE_DIR", tmp_path)
    monkeypatch.setattr(g, "QUIETED", tmp_path / "closed_apps.json")
    procs = [
        _Proc("Lively.exe", r"C:\Program Files\WindowsApps\x\Lively.exe"),
        _Proc("RobloxStudioBeta.exe", r"C:\Roblox\RobloxStudioBeta.exe"),
        _Proc("claude.exe", r"C:\Claude\claude.exe"),
        _Proc("steam.exe", r"C:\Steam\steam.exe"),
        _Proc("OverlayHelper.exe", denied=True),  # elevated
        _Proc("NVIDIA Overlay.exe", r"C:\NVIDIA\NVIDIA Overlay.exe"),
    ]
    monkeypatch.setattr(psutil, "process_iter", lambda attrs=None: iter(procs))
    closed = g.quiet_background()
    assert [c["name"] for c in closed] == ["lively", "nvidia overlay"]
    assert [c["reopen"] for c in closed] == [True, False]
    assert not any(p.terminated for p in procs[1:5])
    saved = json.loads(g.QUIETED.read_text(encoding="utf-8"))
    assert saved["apps"] == closed and saved["pid"] > 0


def test_reopen_background_starts_each_app_once(monkeypatch, tmp_path):
    import psutil

    monkeypatch.setattr(g, "QUIETED", tmp_path / "closed_apps.json")
    monkeypatch.setattr(
        psutil, "process_iter", lambda attrs=None: iter([_Proc("OneDrive.exe")])
    )
    store = (
        r"C:\Program Files\WindowsApps"
        r"\12030rocksdanister.LivelyWallpaper_2026.1_x64__97hta\Build\Lively.exe"
    )
    monkeypatch.setattr(
        g, "_package_app_id", lambda exe: "Lively!App" if "WindowsApps" in exe else None
    )
    started = []
    monkeypatch.setattr(g.subprocess, "Popen", lambda cmd, **k: started.append(cmd))
    drive = [r"C:\Drive\GoogleDriveFS.exe", "--startup_mode"]
    closed = [
        {"name": "lively", "exe": store, "cmdline": [store], "reopen": True},
        {"name": "googledrivefs", "exe": drive[0], "cmdline": drive, "reopen": True},
        {
            "name": "googledrivefs",
            "exe": drive[0],
            "cmdline": [drive[0], "--crash_handler_token=x"],
            "reopen": True,
        },
        {"name": "onedrive", "exe": "o.exe", "cmdline": ["o.exe"], "reopen": True},
        {
            "name": "nvidia overlay",
            "exe": "n.exe",
            "cmdline": ["n.exe"],
            "reopen": False,
        },
    ]
    assert g.reopen_background(closed) == ["lively", "googledrivefs"]
    assert started == [["explorer.exe", "shell:AppsFolder\\Lively!App"], drive]


def test_package_app_id_reads_the_family_from_the_folder(monkeypatch):
    seen = []

    def run(cmd, **k):
        seen.append(cmd[-1])
        return type(
            "R", (), {"stdout": "12030rocksdanister.LivelyWallpaper_97hta!App\n"}
        )()

    monkeypatch.setattr(g.subprocess, "run", run)
    exe = (
        r"C:\Program Files\WindowsApps"
        r"\12030rocksdanister.LivelyWallpaper_20262.7.1.0_x64__97hta\Build\Lively.exe"
    )
    assert g._package_app_id(exe) == "12030rocksdanister.LivelyWallpaper_97hta!App"
    assert "'12030rocksdanister.LivelyWallpaper_97hta!*'" in seen[0]
    assert g._package_app_id(r"C:\Program Files\Google\x.exe") is None


# -- another program on the GPU ----------------------------------------------------


def test_gpu_busy_reads_3d_and_compute_users(monkeypatch):
    out = "\n".join(
        [
            "pid_28228_luid_0x0_phys_0_eng_0_engtype_3D=27,1",
            "pid_28228_luid_0x0_phys_0_eng_5_engtype_Copy=40",
            "pid_9_luid_0x0_phys_0_eng_1_engtype_Compute_0=55.5",
            "pid_2176_luid_0x0_phys_0_eng_0_engtype_3D=30",
            "pid_29948_luid_0x0_phys_0_eng_0_engtype_3D=20",
            "pid_37672_luid_0x0_phys_0_eng_0_engtype_3D=4.7",
        ]
    )
    monkeypatch.setattr(
        g.subprocess, "run", lambda *a, **k: type("R", (), {"stdout": out})()
    )
    names = {
        28228: "blender",
        9: "Resolve",
        2176: "dwm",
        29948: "Lively",
        37672: "msedge",
    }
    monkeypatch.setattr(g, "_proc_name", lambda pid: names[pid])
    assert g.gpu_busy() == [
        {"pid": 9, "name": "Resolve", "gpu_pct": 55.5},
        {"pid": 28228, "name": "blender", "gpu_pct": 27.1},
    ]


def test_tuning_does_not_start_while_the_gpu_is_busy(gpu, monkeypatch):
    g._STATE["running"] = False  # no tune going on
    monkeypatch.setattr(g, "game_exe", lambda: "Cyberpunk2077.exe")
    monkeypatch.setattr(
        g,
        "gpu_busy",
        lambda threshold=10.0: [{"pid": 1, "name": "blender", "gpu_pct": 27}],
    )
    out = g.start_tuning("both")
    assert out["started"] is False and "blender" in out["why"]
    assert gpu.runs == [] and gpu.calls == []


def test_a_busy_gpu_mid_tune_stops_and_restores(gpu, monkeypatch):
    busy = [{"pid": 1, "name": "blender", "gpu_pct": 27}]
    first = gpu.bench

    def bench(stop=None):
        if gpu.runs:
            return {"ok": False, "reason": "gpu_busy", "busy": busy}
        return first(stop)

    monkeypatch.setattr(g, "run_benchmark", bench)
    said = []
    monkeypatch.setattr(g, "_say", said.append)
    g._tune("overclock", 210, 30, 5)
    assert g._STATE["error"] == "gpu_busy"
    assert gpu.s == {"core_mhz": 100, "mem_mhz": 2000, "power_limit": 100}
    assert "blender" in said[0] and gpu.calls == ["quiet", "reopen"]


def test_benchmark_tool_checks_the_gpu_before_closing_apps(gpu, monkeypatch):
    g._STATE["running"] = False  # no tune going on
    monkeypatch.setattr(
        g,
        "gpu_busy",
        lambda threshold=10.0: [{"pid": 1, "name": "blender", "gpu_pct": 27}],
    )
    out = json.loads(g.execute("gpu_benchmark", {}))
    assert out["reason"] == "gpu_busy" and "blender" in out["why"]
    assert gpu.calls == [] and gpu.runs == []


def test_cycle_alternates_until_a_whole_cycle_gains_nothing(gpu):
    """Overclock, undervolt, overclock... and stop once nothing improves."""
    gpu.crash_core = 250
    g._tune("cycle", max_core_gain=300, core_step=30, power_step=5)
    result = json.loads(g.RESULT.read_text(encoding="utf-8"))
    s = result["settings"]
    assert 1 < g._STATE["cycles"] <= g._MAX_CYCLES
    assert s["core_offset_mhz"] < 250  # never at or above the clock that crashed
    assert s["power_limit_pct"] < 110  # undervolted after the overclock
    # Never more than 3% under the best frames seen, however many cycles ran.
    best = max(r["avg_fps"] for r in g._STATE["runs"] if r.get("ok"))
    assert result["after"]["avg_fps"] >= best * 0.97


def test_one_cycle_only_outside_cycle_mode(gpu):
    g._tune("both", max_core_gain=300, core_step=30, power_step=5)
    assert g._STATE["cycles"] == 1


def test_a_run_mostly_behind_other_windows_stops_and_restores(gpu, monkeypatch):
    real = gpu.bench
    monkeypatch.setattr(
        g, "run_benchmark", lambda stop=None: {**real(stop), "in_front_pct": 40}
    )
    before = dict(gpu.s)
    g._tune("overclock", max_core_gain=300, core_step=30, power_step=5)
    assert g._STATE["error"] == "not_in_front"
    assert gpu.s == before
    assert "derrière" in gpu.said[-1] or "behind" in gpu.said[-1]


def test_loading_without_a_window_does_not_count_as_behind(monkeypatch):
    monkeypatch.setattr(g, "_game_window", lambda: None)
    assert g._keep_game_in_front() is None


def test_cold_first_run_is_not_the_start(gpu, monkeypatch):
    real = gpu.bench

    def cold(stop=None):
        r = real(stop)
        return {**r, "avg_fps": 10.0} if len(gpu.runs) == 1 else r

    monkeypatch.setattr(g, "run_benchmark", cold)
    g._tune("overclock", max_core_gain=30, core_step=30, power_step=5)
    result = json.loads(g.RESULT.read_text(encoding="utf-8"))
    assert result["before"]["avg_fps"] == 107  # warm-up thrown away
    assert result["settings"]["core_offset_mhz"] == 130


def test_a_gain_smaller_than_the_run_to_run_gap_is_not_kept(gpu, monkeypatch):
    real = gpu.bench
    seen = []

    def noisy(stop=None):
        r = real(stop)
        seen.append(gpu.s["core_mhz"])
        # The first +130 run is 10% slow: its pair spreads 10%, the gain is 1.4%.
        if gpu.s["core_mhz"] == 130 and seen.count(130) == 1:
            return {**r, "avg_fps": r["avg_fps"] * 0.9}
        return r

    monkeypatch.setattr(g, "run_benchmark", noisy)
    g._tune("overclock", max_core_gain=30, core_step=30, power_step=5)
    result = json.loads(g.RESULT.read_text(encoding="utf-8"))
    assert result["settings"]["core_offset_mhz"] == 100


def test_a_failed_restore_is_said_and_the_backup_kept(gpu, monkeypatch):
    def hung(*_a, **_k):
        raise g.AfterburnerError("did not apply")

    monkeypatch.setattr(
        g, "run_benchmark", lambda stop=None: {"ok": False, "reason": "did_not_start"}
    )
    monkeypatch.setattr(g, "restore_backup", hung)
    g._tune("both", max_core_gain=90, core_step=30, power_step=5)
    assert g._STATE["restored"] is None
    assert "pas pu" in gpu.said[-1] or "could not" in gpu.said[-1]
    assert g.BACKUP.exists()  # the user's real settings, kept for a retry


def test_tuning_restores_a_leftover_backup_before_it_starts(gpu, monkeypatch):
    g._STATE["running"] = False
    monkeypatch.setattr(g, "game_exe", lambda: "Cyberpunk2077.exe")
    monkeypatch.setattr(g, "_alive", lambda pid: False)
    snap = {"core_mhz": 7, "mem_mhz": 7, "power_limit": 100, "offsets": [], "pid": 1}
    g.BACKUP.write_text(json.dumps(snap), encoding="utf-8")
    monkeypatch.setattr(g, "_tune", lambda *a: None)  # no real run in this test
    assert g.start_tuning("both")["started"] is True
    assert gpu.s["core_mhz"] == 7  # real settings back before the new run saves its own

    # Still failing to restore: the run does not start and does not overwrite them.
    g._STATE["running"] = False
    g.BACKUP.write_text(json.dumps(snap), encoding="utf-8")
    monkeypatch.setattr(
        g, "restore_backup", lambda: (_ for _ in ()).throw(g.AfterburnerError("x"))
    )
    out = g.start_tuning("both")
    assert out["started"] is False
    assert json.loads(g.BACKUP.read_text(encoding="utf-8"))["core_mhz"] == 7

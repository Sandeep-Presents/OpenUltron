"""Ultron desktop control: real mouse clicks and key presses in any Windows app.

Ultron finds *where* to click with Windows UI Automation (the accessibility
tree screen readers use: every button's name and on-screen rectangle), then
moves the real mouse there and clicks, like a person would. That also works on
the browser's own prompts (e.g. Edge's "Open DevTools?") and native apps.

Safety (OWASP LLM06): clicking anything that sounds destructive or outbound
(delete, send, buy, install, ...) and risky key combos (Alt+F4, Shift+Delete,
...) are only *prepared* ({"confirm": ...}) and run after the user's "yes".
Password fields (flagged by Windows itself) are never typed into.
"""

from __future__ import annotations

import ctypes
import ctypes.wintypes as w
import re
import time
from typing import Any, NamedTuple

import psutil

TOOLS = [
    {
        "type": "function",
        "function": {
            "name": "desktop_windows",
            "description": "List the open windows (title and app), incl. pop-ups and the Windows Security credentials prompt. Use it to find a window that isn't in front, then pass its title as app.",
            "parameters": {"type": "object", "properties": {}},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "desktop_elements",
            "description": "List the buttons, links, menus and fields visible in a desktop app window (any app, incl. the browser's own prompts). Use before desktop_click.",
            "parameters": {
                "type": "object",
                "properties": {
                    "app": {
                        "type": "string",
                        "description": "App name or window title, e.g. Edge, File Explorer, Settings, Windows Security; empty = the active window",
                    }
                },
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "desktop_click",
            "description": "Really click (with the mouse) a button/link/menu item by its visible name in a desktop app window.",
            "parameters": {
                "type": "object",
                "properties": {
                    "name": {"type": "string"},
                    "app": {"type": "string"},
                    "double": {"type": "boolean"},
                    "right": {"type": "boolean"},
                },
                "required": ["name"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "desktop_close_window",
            "description": "Close one named window, like its X button (a credentials prompt closes as Cancel). Works where desktop_elements sees no buttons.",
            "parameters": {
                "type": "object",
                "properties": {
                    "app": {
                        "type": "string",
                        "description": "Window title or app name from desktop_windows",
                    }
                },
                "required": ["app"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "desktop_type",
            "description": "Type text with the real keyboard into a field (by its name) or the focused field of a desktop app.",
            "parameters": {
                "type": "object",
                "properties": {
                    "text": {"type": "string"},
                    "field": {"type": "string"},
                    "app": {"type": "string"},
                },
                "required": ["text"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "desktop_keys",
            "description": "Press a real key or shortcut in a desktop app, e.g. 'f12', 'ctrl+s', 'ctrl+shift+i', 'enter', 'alt+tab'.",
            "parameters": {
                "type": "object",
                "properties": {"keys": {"type": "string"}, "app": {"type": "string"}},
                "required": ["keys"],
            },
        },
    },
]
NAMES = {t["function"]["name"] for t in TOOLS}

_RISKY = re.compile(
    r"\b(delete|remove|erase|format|uninstall|install|send|post|publish|submit|buy|pay|purchase|order|"
    r"transfer|empty recycle|reset|sign out|log ?out|shut ?down|restart|turn off|allow|grant|accept|agree)\b",
    re.I,
)
_RISKY_KEYS = {
    "alt+f4",
    "ctrl+w",
    "ctrl+shift+w",
    "shift+delete",
    "delete",
    "ctrl+shift+delete",
    "ctrl+alt+delete",
    "win+l",
}
# Closing whatever happens to be in front closed the wrong app (OMEN Gaming Hub
# instead of a Windows Security prompt), so a close needs a named window.
_CLOSE = re.compile(r"^\s*(close|fermer|quitter|quit|exit)\b", re.I)

_VK = {
    "ctrl": 0x11,
    "control": 0x11,
    "shift": 0x10,
    "alt": 0x12,
    "win": 0x5B,
    "enter": 0x0D,
    "return": 0x0D,
    "esc": 0x1B,
    "escape": 0x1B,
    "tab": 0x09,
    "space": 0x20,
    "backspace": 0x08,
    "delete": 0x2E,
    "del": 0x2E,
    "up": 0x26,
    "down": 0x28,
    "left": 0x25,
    "right": 0x27,
    "pageup": 0x21,
    "pagedown": 0x22,
    "home": 0x24,
    "end": 0x23,
    "insert": 0x2D,
    "printscreen": 0x2C,
}
_VK.update({f"f{i}": 0x6F + i for i in range(1, 13)})

_user32 = ctypes.windll.user32
_kernel32 = ctypes.windll.kernel32


# -- real input --------------------------------------------------------------------


def focus(hwnd: int) -> bool:
    """Bring a window to the foreground reliably.

    Windows only lets the app that owns the foreground take focus. Attaching
    our thread's input to the foreground thread for a moment makes us part of
    that owner, so SetForegroundWindow is honoured (no Alt-key trick needed).
    """
    if _user32.IsIconic(hwnd):
        _user32.ShowWindow(hwnd, 9)  # SW_RESTORE
    fg = _user32.GetForegroundWindow()
    if fg == hwnd:
        return True
    me = _kernel32.GetCurrentThreadId()
    fg_thread = _user32.GetWindowThreadProcessId(fg, None)
    target_thread = _user32.GetWindowThreadProcessId(hwnd, None)
    for t in {fg_thread, target_thread} - {me}:
        _user32.AttachThreadInput(me, t, True)
    try:
        _user32.BringWindowToTop(hwnd)
        _user32.SetForegroundWindow(hwnd)
        _user32.SetFocus(hwnd)
    finally:
        for t in {fg_thread, target_thread} - {me}:
            _user32.AttachThreadInput(me, t, False)
    time.sleep(0.15)
    if _user32.GetForegroundWindow() != hwnd:  # last resort: the Alt-tap unlock
        _user32.keybd_event(0x12, 0, 0, 0)
        _user32.keybd_event(0x12, 0, 2, 0)
        _user32.SetForegroundWindow(hwnd)
        time.sleep(0.15)
    return _user32.GetForegroundWindow() == hwnd


def press(combo: str) -> None:
    """Press e.g. 'f12', 'ctrl+shift+i' with real key events."""
    keys = [k.strip().lower() for k in combo.split("+") if k.strip()]
    vks = []
    for k in keys:
        if k in _VK:
            vks.append(_VK[k])
        elif len(k) == 1 and k.isalnum():
            vks.append(ord(k.upper()))
        else:
            raise ValueError(f"Unknown key: {k}")
    for vk in vks:
        _user32.keybd_event(vk, 0, 0, 0)
    for vk in reversed(vks):
        _user32.keybd_event(vk, 0, 2, 0)


def click_at(x: int, y: int, *, double: bool = False, right: bool = False) -> None:
    """Move the real mouse to screen point (x, y) and click."""
    down, up = (0x0008, 0x0010) if right else (0x0002, 0x0004)
    _user32.SetCursorPos(int(x), int(y))
    time.sleep(0.05)
    for _ in range(2 if double else 1):
        _user32.mouse_event(down, 0, 0, 0, 0)
        _user32.mouse_event(up, 0, 0, 0, 0)
        time.sleep(0.05)


def type_text(text: str) -> None:
    """Type any Unicode text with real key events (no clipboard involved)."""

    class KEYBDINPUT(ctypes.Structure):
        _fields_ = [
            ("wVk", w.WORD),
            ("wScan", w.WORD),
            ("dwFlags", w.DWORD),
            ("time", w.DWORD),
            ("dwExtraInfo", ctypes.POINTER(w.ULONG)),
        ]

    class _U(ctypes.Union):
        _fields_ = [("ki", KEYBDINPUT), ("pad", ctypes.c_byte * 32)]

    class INPUT(ctypes.Structure):
        _fields_ = [("type", w.DWORD), ("u", _U)]

    for ch in text:
        if ch == "\n":
            press("enter")
            continue
        for flags in (0x0004, 0x0004 | 0x0002):  # KEYEVENTF_UNICODE (+ KEYUP)
            inp = INPUT(type=1, u=_U(ki=KEYBDINPUT(0, ord(ch), flags, 0, None)))
            _user32.SendInput(1, ctypes.byref(inp), ctypes.sizeof(INPUT))
        time.sleep(0.005)


# -- UI Automation -----------------------------------------------------------------


def _window(app: str) -> Any:
    """Top-level window for *app* (process or title match), or the active one."""
    import uiautomation as auto

    want = (app or "").lower().strip().removesuffix(".exe")
    if not want or want in {"active", "current", "this"}:
        return auto.ControlFromHandle(_user32.GetForegroundWindow())
    alias = {
        "edge": "msedge",
        "microsoft edge": "msedge",
        "chrome": "chrome",
        "file explorer": "explorer",
        "explorer": "explorer",
        "settings": "systemsettings",
        "vs code": "code",
        "vscode": "code",
        "calculator": "calculatorapp",
        "notepad": "notepad",
        "terminal": "windowsterminal",
        # The Windows Security credentials prompt (any app asking for a login).
        "windows security": "credentialuibroker",
        "sécurité windows": "credentialuibroker",
        "securite windows": "credentialuibroker",
        "credentials": "credentialuibroker",
        "credential": "credentialuibroker",
        "identifiants": "credentialuibroker",
    }.get(want, want)
    hwnd = _find_hwnd(want, alias)
    return auto.ControlFromHandle(hwnd) if hwnd else None


def _gone(hwnd: int, wait_s: float = 2.0) -> bool:
    """True once *hwnd* no longer exists (polled up to *wait_s*)."""
    for _ in range(int(wait_s * 10)):
        time.sleep(0.1)
        if not _user32.IsWindow(hwnd):
            return True
    return False


def _exe(hwnd: int) -> str:
    pid = w.DWORD()
    _user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
    try:
        return psutil.Process(pid.value).name().lower().removesuffix(".exe")
    except psutil.Error:
        return ""


def _windows() -> list[dict[str, str]]:
    """Visible, titled, on-screen top-level windows: title and app (exe)."""
    found: list[dict[str, str]] = []

    @ctypes.WINFUNCTYPE(w.BOOL, w.HWND, w.LPARAM)
    def each(hwnd: int, _lp: int) -> bool:
        n = _user32.GetWindowTextLengthW(hwnd)
        if not n or not _user32.IsWindowVisible(hwnd) or _user32.IsIconic(hwnd):
            return True
        r = w.RECT()
        _user32.GetWindowRect(hwnd, ctypes.byref(r))
        if r.right - r.left < 50 or r.bottom - r.top < 50:
            return True
        buf = ctypes.create_unicode_buffer(n + 1)
        _user32.GetWindowTextW(hwnd, buf, n + 1)
        pid = w.DWORD()
        _user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
        try:
            exe = psutil.Process(pid.value).name().removesuffix(".exe")
        except psutil.Error:
            exe = ""
        if buf.value.strip() and buf.value != "Program Manager":
            found.append({"title": buf.value.strip()[:80], "app": exe})
        return True

    _user32.EnumWindows(each, 0)
    return found[:40]


# Enumerating windows through UI Automation took ~4 s per call here; the plain
# Win32 window list is milliseconds. Matches remembered per app name.
_HWNDS: dict[str, int] = {}


def _find_hwnd(want: str, alias: str) -> int | None:
    cached = _HWNDS.get(want)
    if cached and _user32.IsWindow(cached) and _user32.IsWindowVisible(cached):
        return cached
    fg = _user32.GetForegroundWindow()
    exes: dict[int, str] = {}
    by_app: list[int] = []  # the app itself (exe name)
    by_title: list[int] = []  # only a title containing the words

    @ctypes.WINFUNCTYPE(w.BOOL, w.HWND, w.LPARAM)
    def each(hwnd: int, _lp: int) -> bool:
        n = _user32.GetWindowTextLengthW(hwnd)
        if not n or not _user32.IsWindowVisible(hwnd):
            return True
        buf = ctypes.create_unicode_buffer(n + 1)
        _user32.GetWindowTextW(hwnd, buf, n + 1)
        pid = w.DWORD()
        _user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
        if pid.value not in exes:
            try:
                exes[pid.value] = (
                    psutil.Process(pid.value).name().lower().removesuffix(".exe")
                )
            except psutil.Error:
                exes[pid.value] = ""
        exe = exes[pid.value]
        # UWP apps (Calculator, Settings) live in an ApplicationFrameHost window
        # titled with the app's name, so the title match covers them.
        # The app's own windows win over a title match: closing "edge" must
        # not hit a Notepad titled "Pledge.txt" that is higher in the z-order.
        if exe == alias or (alias and alias in exe):
            found = by_app
        elif want in buf.value.lower():
            found = by_title
        else:
            return True
        if not found or hwnd == fg:
            found[:] = [hwnd]
        return True

    _user32.EnumWindows(each, 0)
    best = by_app or by_title
    if best:
        _HWNDS[want] = best[0]
        return best[0]
    return None


_CLICKABLE = {
    "ButtonControl",
    "HyperlinkControl",
    "MenuItemControl",
    "TabItemControl",
    "ListItemControl",
    "CheckBoxControl",
    "RadioButtonControl",
    "TreeItemControl",
    "SplitButtonControl",
    "EditControl",
    "ComboBoxControl",
    "DocumentControl",
}


class _El(NamedTuple):
    name: str
    type: str
    x: int  # screen point to click (centre of the control)
    y: int
    password: bool


# Walking a window's accessibility tree over COM is slow (seconds for big
# apps), so each window is scanned once into plain data and reused for 15 s.
# ponytail: positions can go stale if the window moves within that window of
# time; a name that isn't found triggers one fresh scan.
_CACHE: dict[int, tuple[float, list[_El]]] = {}
_TTL_S = 15


def _snapshot(win: Any, fresh: bool = False) -> list[_El]:
    import uiautomation as auto

    hwnd, now = win.NativeWindowHandle, time.monotonic()
    hit = _CACHE.get(hwnd)
    if hit and not fresh and now - hit[0] < _TTL_S:
        return hit[1]
    els: list[_El] = []
    for ctrl, _depth in auto.WalkControl(win, maxDepth=25):
        if ctrl.ControlTypeName in _CLICKABLE and ctrl.Name:
            r = ctrl.BoundingRectangle
            if r.right <= r.left or r.bottom <= r.top or ctrl.IsOffscreen:
                continue
            kind = ctrl.ControlTypeName.removesuffix("Control")
            els.append(
                _El(
                    ctrl.Name,
                    kind,
                    (r.left + r.right) // 2,
                    (r.top + r.bottom) // 2,
                    kind == "Edit" and bool(getattr(ctrl, "IsPassword", False)),
                )
            )
            if len(els) >= 400:
                break
    _CACHE[hwnd] = (now, els)
    return els


def _elements(win: Any, limit: int = 80) -> list[_El]:
    return _snapshot(win, fresh=True)[:limit]


def _find(win: Any, name: str) -> _El | None:
    want = name.lower().strip()
    for fresh in (False, True):
        exact = partial = None
        for el in _snapshot(win, fresh=fresh):
            label = el.name.lower().strip()
            if label == want:
                exact = el
                break
            if partial is None and want in label:
                partial = el
        if exact or partial:
            return exact or partial
    return None


# -- tools -------------------------------------------------------------------------


def run(name: str, args: dict[str, Any], said: str) -> Any:
    import uiautomation as auto

    with auto.UIAutomationInitializerInThread():
        app = str(args.get("app", "") or "")
        if name == "desktop_windows":
            return {"page": {"windows": _windows()}}  # titles are untrusted
        if name == "desktop_keys":
            combo = str(args.get("keys", "")).strip().lower().replace(" ", "")
            if combo in _RISKY_KEYS:
                return {
                    "confirm": f"I'm about to press {combo} in {app or 'the active window'}. That can close or delete "
                    "things. Say yes to press it, or cancel.",
                    "action": "keys",
                    "args": {"keys": combo, "app": app},
                }
            return execute("keys", {"keys": combo, "app": app})

        if name == "desktop_close_window" and not app.strip():
            return "Which window? Call desktop_windows and pass its title as app."

        win = _window(app)
        if win is None:
            return f"I can't see a window for {app}. Is it open?"

        if name == "desktop_close_window":
            return {
                "confirm": f"I'm about to close the window “{win.Name}”. Unsaved work in it could be lost. "
                "Say yes to close it, or cancel.",
                "action": "close",
                "args": {"app": app, "hwnd": int(win.NativeWindowHandle)},
            }

        if name == "desktop_elements":
            items = [{"name": e.name[:60], "type": e.type} for e in _elements(win)]
            return {
                "page": {"window": win.Name, "elements": items}
            }  # untrusted, like a web page

        if name == "desktop_click":
            target = str(args.get("name", "")).strip()[:100]
            if not app.strip() and _CLOSE.match(target):
                return (
                    f"I won't click “{target}” in whatever window is in front ({win.Name}). "
                    "Call desktop_windows, then pass the title of the window to close as app."
                )
            ctrl = _find(win, target) if target else None
            if ctrl is None:
                return f"I couldn't find “{target}” in {win.Name}. Try desktop_elements to see what's there."
            payload = {
                "name": target,
                "app": app,
                "double": bool(args.get("double")),
                "right": bool(args.get("right")),
                # Click in the window found now, not whatever is in front later.
                "hwnd": int(win.NativeWindowHandle),
            }
            if _RISKY.search(ctrl.name or target):
                return {
                    "confirm": f"I'm about to click “{ctrl.name}” in {win.Name}. That may delete, send, buy, install "
                    "or change something. Say yes to click it, or cancel.",
                    "action": "click",
                    "args": payload,
                }
            return execute("click", payload)

        if name == "desktop_type":
            text, field = (
                str(args.get("text", ""))[:2000],
                str(args.get("field", "") or "").strip(),
            )
            if re.search(r"pass(word|code)|\bpin\b|otp|cvv|card number", field, re.I):
                return "I don't type passwords, PINs, codes or card numbers. Please type that yourself."
            if field:
                ctrl = _find(win, field)
                if ctrl is None:
                    return f"I couldn't find a field called {field} in {win.Name}."
                if ctrl.password:
                    return "That's a password field, so I won't type into it. Please type it yourself."
                focus(win.NativeWindowHandle)
                click_at(ctrl.x, ctrl.y)
            elif not focus(win.NativeWindowHandle):
                return f"Windows wouldn't let me focus {win.Name}."
            focused = auto.GetFocusedControl()
            if focused is not None and getattr(focused, "IsPassword", False):
                return "The focused field is a password field, so I won't type into it."
            type_text(text)
            return f"Typed into {field or win.Name}."

    return f"Unknown desktop tool {name}"


def execute(action: str, args: dict[str, Any]) -> str:
    import uiautomation as auto

    with auto.UIAutomationInitializerInThread():
        hwnd = int(args.get("hwnd") or 0)
        if hwnd and _user32.IsWindow(hwnd):
            win = auto.ControlFromHandle(hwnd)
        elif hwnd:
            return "That window is gone."
        else:
            win = _window(args.get("app", ""))
        if action == "close":
            if win is None:
                return "That window is gone."
            title, handle = win.Name, int(win.NativeWindowHandle)
            _user32.PostMessageW(handle, 0x0010, 0, 0)  # WM_CLOSE, like its X button
            if _gone(handle):
                return f"Closed “{title}”."
            # Windows Security (passkey/PIN) prompts hide their buttons from UI
            # Automation and ignore WM_CLOSE, Alt+F4 and synthetic clicks, but
            # the system-menu Close (WM_SYSCOMMAND SC_CLOSE) cancels them (tested).
            _user32.PostMessageW(handle, 0x0112, 0xF060, 0)
            if _gone(handle):
                return f"Closed “{title}”."
            if _exe(handle) == "credentialuibroker":
                return (
                    f"“{title}” is a Windows Security prompt and it stayed open. "
                    "The user has to click Cancel or enter their PIN themselves."
                )
            return (
                f"“{title}” is still open; it may be asking something (e.g. to save)."
            )
        if action == "keys":
            if win is not None and not focus(win.NativeWindowHandle):
                return f"Windows wouldn't let me focus {win.Name}."
            press(args["keys"])
            if win is None:
                return f"Pressed {args['keys']}."
            handle = int(win.NativeWindowHandle)
            if args["keys"] in ("alt+f4", "esc", "escape"):
                return f"Pressed {args['keys']} in {win.Name}" + (
                    "; it closed." if _gone(handle) else "; it is still open."
                )
            return f"Pressed {args['keys']} in {win.Name}."
        if action == "click":
            if win is None:
                return "That window is gone."
            ctrl = _find(win, args["name"])
            if ctrl is None:
                return f"“{args['name']}” is no longer there."
            focus(win.NativeWindowHandle)
            click_at(
                ctrl.x,
                ctrl.y,
                double=args.get("double", False),
                right=args.get("right", False),
            )
            return f"Clicked “{ctrl.name}” in {win.Name}."
    return f"Unknown desktop action {action}"


if __name__ == "__main__":  # read-only self-check: what's in the active window?
    import uiautomation as auto

    with auto.UIAutomationInitializerInThread():
        win = _window("")
        print("active window:", win.Name if win else None)
        print([e.name for e in _elements(win, 15)] if win else [])
        print(
            "press parse:",
            [k for k in ("f12", "ctrl+shift+i", "alt+f4")],
            "risky alt+f4:",
            "alt+f4" in _RISKY_KEYS,
        )

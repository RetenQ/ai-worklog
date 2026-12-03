import argparse
import ctypes
from ctypes import wintypes
import json
import os
import sys
import threading
import urllib.request
import webbrowser
from datetime import datetime, timezone
from pathlib import Path

from PyQt5 import QtCore, QtGui, QtNetwork, QtWidgets


SOURCE_META = {
    "antigravity": ("Antigravity", "#6366f1"),
    "codex": ("Codex", "#10b981"),
    "cursor": ("Cursor", "#0ea5e9"),
    "vscode": ("VS Code", "#3b82f6"),
    "claude": ("Claude", "#f59e0b"),
    "git": ("Git", "#f97316"),
    "manual": ("手动", "#d946ef"),
}

IPC_SERVER_NAME = "ai-worklog-floating-ipc"

DARK_STYLESHEET = """
    #MainContainer {
        background-color: rgba(15, 23, 42, 232);
        border: 1px solid rgba(148, 163, 184, 65);
        border-radius: 12px;
    }
    #HeaderTitle {
        color: #f1f5f9;
        font-family: "Microsoft YaHei UI", "Segoe UI";
        font-size: 12px;
        font-weight: 700;
    }
    #HeaderBtn {
        color: #94a3b8;
        background: transparent;
        border: none;
        border-radius: 6px;
        padding: 1px 5px;
        font-size: 12px;
    }
    #HeaderBtn:hover {
        color: #f8fafc;
        background: rgba(51, 65, 85, 140);
    }
    #ProjectScroll, #ProjectScroll > QWidget > QWidget {
        background: transparent;
    }
    QScrollBar:vertical {
        width: 4px;
        background: transparent;
    }
    QScrollBar::handle:vertical {
        background: rgba(100, 116, 139, 110);
        border-radius: 2px;
    }
    #ProjectRow {
        background-color: rgba(30, 41, 59, 145);
        border: 1px solid rgba(71, 85, 105, 65);
        border-radius: 8px;
    }
    #ProjectRow[pinned="true"] {
        background-color: rgba(45, 39, 32, 165);
        border: 1px solid rgba(245, 158, 11, 115);
    }
    #ProjectRow:hover {
        background-color: rgba(30, 41, 59, 220);
        border: 1px solid rgba(99, 102, 241, 155);
    }
    #ProjectName {
        color: #f8fafc;
        font-family: "Microsoft YaHei UI", "Segoe UI";
        font-size: 12px;
        font-weight: 600;
    }
    #MetaLabel {
        color: #94a3b8;
        font-size: 10px;
    }
    #EntryLine {
        color: #cbd5e1;
        font-family: "Microsoft YaHei UI", "Segoe UI";
        font-size: 11px;
    }
    #QuotaStrip {
        color: #7dd3fc;
        background-color: rgba(14, 165, 233, 24);
        border: 1px solid rgba(56, 189, 248, 50);
        border-radius: 7px;
        padding: 3px 8px;
        font-family: "Microsoft YaHei UI", "Segoe UI";
        font-size: 10px;
    }
    #QuotaStrip:hover {
        background-color: rgba(14, 165, 233, 45);
    }
"""

LIGHT_STYLESHEET = """
    #MainContainer {
        background-color: rgba(248, 250, 252, 242);
        border: 1px solid rgba(203, 213, 225, 225);
        border-radius: 12px;
    }
    #HeaderTitle {
        color: #0f172a;
        font-family: "Microsoft YaHei UI", "Segoe UI";
        font-size: 12px;
        font-weight: 700;
    }
    #HeaderBtn {
        color: #64748b;
        background: transparent;
        border: none;
        border-radius: 6px;
        padding: 1px 5px;
        font-size: 12px;
    }
    #HeaderBtn:hover {
        color: #0f172a;
        background: rgba(226, 232, 240, 200);
    }
    #ProjectScroll, #ProjectScroll > QWidget > QWidget {
        background: transparent;
    }
    QScrollBar:vertical {
        width: 4px;
        background: transparent;
    }
    QScrollBar::handle:vertical {
        background: rgba(148, 163, 184, 150);
        border-radius: 2px;
    }
    #ProjectRow {
        background-color: rgba(255, 255, 255, 230);
        border: 1px solid rgba(226, 232, 240, 235);
        border-radius: 8px;
    }
    #ProjectRow[pinned="true"] {
        background-color: rgba(255, 251, 235, 240);
        border: 1px solid rgba(245, 158, 11, 145);
    }
    #ProjectRow:hover {
        background-color: rgba(255, 255, 255, 255);
        border: 1px solid rgba(99, 102, 241, 180);
    }
    #ProjectName {
        color: #0f172a;
        font-family: "Microsoft YaHei UI", "Segoe UI";
        font-size: 12px;
        font-weight: 600;
    }
    #MetaLabel {
        color: #64748b;
        font-size: 10px;
    }
    #EntryLine {
        color: #334155;
        font-family: "Microsoft YaHei UI", "Segoe UI";
        font-size: 11px;
    }
    #QuotaStrip {
        color: #0369a1;
        background-color: rgba(224, 242, 254, 215);
        border: 1px solid rgba(125, 211, 252, 185);
        border-radius: 7px;
        padding: 3px 8px;
        font-family: "Microsoft YaHei UI", "Segoe UI";
        font-size: 10px;
    }
    #QuotaStrip:hover {
        background-color: rgba(186, 230, 253, 235);
    }
"""


class PROCESSENTRY32W(ctypes.Structure):
    _fields_ = [
        ("dwSize", wintypes.DWORD),
        ("cntUsage", wintypes.DWORD),
        ("th32ProcessID", wintypes.DWORD),
        ("th32DefaultHeapID", ctypes.POINTER(ctypes.c_ulong)),
        ("th32ModuleID", wintypes.DWORD),
        ("cntThreads", wintypes.DWORD),
        ("th32ParentProcessID", wintypes.DWORD),
        ("pcPriClassBase", ctypes.c_long),
        ("dwFlags", wintypes.DWORD),
        ("szExeFile", ctypes.c_wchar * 260),
    ]


def _get_quotafloat_pids() -> set[int]:
    if sys.platform != "win32":
        return set()
    pids: set[int] = set()
    k32 = ctypes.windll.kernel32
    snap = k32.CreateToolhelp32Snapshot(0x00000002, 0)
    if snap == wintypes.HANDLE(-1).value:
        return pids
    try:
        entry = PROCESSENTRY32W()
        entry.dwSize = ctypes.sizeof(PROCESSENTRY32W)
        ok = k32.Process32FirstW(snap, ctypes.byref(entry))
        while ok:
            if entry.szExeFile.lower() == "quotafloat.exe":
                pids.add(int(entry.th32ProcessID))
            ok = k32.Process32NextW(snap, ctypes.byref(entry))
    finally:
        k32.CloseHandle(snap)
    return pids


def find_quotafloat_window() -> tuple[int, tuple[int, int, int, int]] | None:
    """Return (hwnd, (left, top, right, bottom)) in physical pixels if QuotaFloat widget is visible."""
    if sys.platform != "win32":
        return None
    pids = _get_quotafloat_pids()
    if not pids:
        return None

    user32 = ctypes.windll.user32
    found: list[tuple[int, tuple[int, int, int, int]]] = []
    EnumProc = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)

    def _cb(hwnd: int, _lparam: int) -> bool:
        pid = wintypes.DWORD()
        user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
        if pid.value in pids and user32.IsWindowVisible(hwnd) and user32.GetWindowTextLengthW(hwnd) > 0:
            rect = wintypes.RECT()
            if user32.GetWindowRect(hwnd, ctypes.byref(rect)):
                w = rect.right - rect.left
                h = rect.bottom - rect.top
                # Match the compact floating widget window (not large DetailsWindow)
                if 150 <= w <= 600 and 30 <= h <= 500:
                    found.append((int(hwnd), (rect.left, rect.top, rect.right, rect.bottom)))
                    return False
        return True

    user32.EnumWindows(EnumProc(_cb), 0)
    return found[0] if found else None


def move_win32_window(hwnd: int, left_px: int, top_px: int):
    if sys.platform != "win32" or not hwnd:
        return
    SWP_NOSIZE = 0x0001
    SWP_NOZORDER = 0x0004
    SWP_NOACTIVATE = 0x0010
    ctypes.windll.user32.SetWindowPos(
        wintypes.HWND(hwnd),
        wintypes.HWND(0),
        int(left_px),
        int(top_px),
        0,
        0,
        SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE,
    )


def format_relative_time(iso_str: str | None) -> str:
    if not iso_str:
        return "暂无"
    try:
        dt = datetime.fromisoformat(iso_str.replace("Z", "+00:00"))
        now = datetime.now(timezone.utc)
        diff = max(0, int((now - dt.astimezone(timezone.utc)).total_seconds()))
        if diff < 60:
            return "刚刚"
        mins = diff // 60
        if mins < 60:
            return f"{mins}m前"
        hours = mins // 60
        if hours < 24:
            return f"{hours}h前"
        days = hours // 24
        if days < 30:
            return f"{days}d前"
        return dt.astimezone().strftime("%m-%d")
    except Exception:
        return ""


def http_json(url: str, method: str = "GET", payload: dict | None = None, timeout: float = 5.0) -> dict:
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    headers = {"Content-Type": "application/json"} if payload is not None else {}
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def create_tray_icon() -> QtGui.QIcon:
    pixmap = QtGui.QPixmap(64, 64)
    pixmap.fill(QtCore.Qt.transparent)
    painter = QtGui.QPainter(pixmap)
    painter.setRenderHint(QtGui.QPainter.Antialiasing)

    painter.setBrush(QtGui.QColor("#4f46e5"))
    painter.setPen(QtGui.QPen(QtGui.QColor("#a5b4fc"), 3))
    painter.drawRoundedRect(4, 4, 56, 56, 16, 16)

    painter.setPen(
        QtGui.QPen(
            QtGui.QColor("#ffffff"),
            5,
            QtCore.Qt.SolidLine,
            QtCore.Qt.RoundCap,
            QtCore.Qt.RoundJoin,
        )
    )
    painter.drawPolyline(
        QtGui.QPolygon([
            QtCore.QPoint(14, 34),
            QtCore.QPoint(23, 34),
            QtCore.QPoint(29, 20),
            QtCore.QPoint(36, 44),
            QtCore.QPoint(42, 34),
            QtCore.QPoint(50, 34),
        ])
    )
    painter.end()
    return QtGui.QIcon(pixmap)


class FetchWorker(QtCore.QThread):
    loaded = QtCore.pyqtSignal(list, dict, dict, dict, str)

    def __init__(self, base_url: str, refresh_all: bool = False):
        super().__init__()
        self.base_url = base_url
        self.refresh_all = refresh_all

    def run(self):
        try:
            if self.refresh_all:
                try:
                    http_json(
                        f"{self.base_url}/api/projects/refresh-all",
                        method="POST",
                        payload={},
                        timeout=60.0,
                    )
                except Exception:
                    pass
            proj_res = http_json(f"{self.base_url}/api/projects")
            autostart_res = http_json(f"{self.base_url}/api/settings/autostart")
            ui_res = http_json(f"{self.base_url}/api/settings/ui")
            try:
                qf_res = http_json(f"{self.base_url}/api/integrations/quotafloat")
            except Exception:
                qf_res = {}
            self.loaded.emit(proj_res.get("projects", []), autostart_res, ui_res, qf_res, "")
        except Exception as exc:
            self.loaded.emit([], {}, {}, {}, str(exc))


class ProjectRowWidget(QtWidgets.QFrame):
    clicked = QtCore.pyqtSignal(str)
    pin_toggled = QtCore.pyqtSignal(str, bool)

    def __init__(self, project: dict):
        super().__init__()
        self.project_id = project.get("id", "")
        self.is_pinned = bool(project.get("pinned", False))
        self.last_updated_at = project.get("lastUpdatedAt")
        src = project.get("lastSource") or "git"
        self.src_name, dot_color = SOURCE_META.get(src, ("Git", "#f97316"))

        self.setObjectName("ProjectRow")
        self.setProperty("pinned", "true" if self.is_pinned else "false")
        self.setCursor(QtCore.Qt.PointingHandCursor)

        layout = QtWidgets.QVBoxLayout(self)
        layout.setContentsMargins(9, 6, 9, 6)
        layout.setSpacing(2)

        top = QtWidgets.QHBoxLayout()
        top.setSpacing(5)

        dot = QtWidgets.QLabel("●")
        dot.setStyleSheet(f"color: {dot_color}; font-size: 8px;")
        top.addWidget(dot)

        if self.is_pinned:
            pin_icon = QtWidgets.QLabel("📌")
            pin_icon.setStyleSheet("font-size: 10px;")
            top.addWidget(pin_icon)

        name_label = QtWidgets.QLabel(project.get("name", "未命名"))
        name_label.setObjectName("ProjectName")
        name_label.setSizePolicy(QtWidgets.QSizePolicy.Expanding, QtWidgets.QSizePolicy.Preferred)
        top.addWidget(name_label)

        self.meta_label = QtWidgets.QLabel(
            f"{self.src_name} · {format_relative_time(self.last_updated_at)}"
        )
        self.meta_label.setObjectName("MetaLabel")
        top.addWidget(self.meta_label)

        layout.addLayout(top)

        text = (project.get("lastTitle") or project.get("lastSummary") or "暂无更新记录").strip()
        if len(text) > 52:
            text = text[:51].rstrip() + "…"
        summary_label = QtWidgets.QLabel(text)
        summary_label.setObjectName("EntryLine")
        summary_label.setWordWrap(True)
        layout.addWidget(summary_label)

        tooltip_summary = (project.get("lastSummary") or "").strip()
        if tooltip_summary:
            self.setToolTip(f"{project.get('name', '')}\n{tooltip_summary}")

    def refresh_relative_time(self):
        self.meta_label.setText(
            f"{self.src_name} · {format_relative_time(self.last_updated_at)}"
        )

    def mouseReleaseEvent(self, event: QtGui.QMouseEvent):
        if event.button() == QtCore.Qt.LeftButton:
            self.clicked.emit(self.project_id)
        super().mouseReleaseEvent(event)

    def contextMenuEvent(self, event: QtGui.QContextMenuEvent):
        menu = QtWidgets.QMenu(self)
        act_pin = menu.addAction("取消置顶此项目" if self.is_pinned else "置顶此项目")
        act_pin.triggered.connect(lambda: self.pin_toggled.emit(self.project_id, not self.is_pinned))
        menu.exec_(event.globalPos())


class FloatingWorklogWindow(QtWidgets.QWidget):
    def __init__(self, root_dir: Path, port: int):
        super().__init__()
        self.root_dir = root_dir
        self.port = port
        self.base_url = f"http://127.0.0.1:{port}"
        self.data_dir = root_dir / "data"
        self.data_dir.mkdir(parents=True, exist_ok=True)
        self.pid_file = self.data_dir / "floating.pid"
        self.state_file = self.data_dir / "floating_state.json"

        self._drag_pos: QtCore.QPoint | None = None
        self._drag_qf_hwnd: int = 0
        self._drag_qf_offset: tuple[int, int] | None = None
        self._topmost = True
        self._collapsed = False
        self._dock_enabled = True
        self._docked_width: int | None = None
        self._last_qf_rect: tuple[int, int, int, int] | None = None
        self._theme = "dark"
        self._autostart_enabled = False
        self._project_count = 0
        self._quota_installed = False
        self._quota_running = False
        self._quota_text = ""
        self._last_data_sig = ""
        self._worker: FetchWorker | None = None
        self._row_widgets: list[ProjectRowWidget] = []

        self._write_pid()
        self._init_ui()
        self._init_tray()
        self._init_ipc()
        self._load_state()
        self._apply_theme(self._theme)
        self._apply_window_flags()

        self.poll_timer = QtCore.QTimer(self)
        self.poll_timer.timeout.connect(lambda: self.fetch_projects(False))
        self.poll_timer.start(5000)

        self.dock_timer = QtCore.QTimer(self)
        self.dock_timer.timeout.connect(self._sync_dock_position)
        self.dock_timer.start(350)

        self.fetch_projects(False)

    def _write_pid(self):
        self.pid_file.write_text(str(os.getpid()), encoding="utf-8")

    def _init_ipc(self):
        QtNetwork.QLocalServer.removeServer(IPC_SERVER_NAME)
        self.ipc_server = QtNetwork.QLocalServer(self)
        self.ipc_server.listen(IPC_SERVER_NAME)
        self.ipc_server.newConnection.connect(self._on_ipc_connection)

    def _on_ipc_connection(self):
        sock = self.ipc_server.nextPendingConnection()
        if sock:
            sock.waitForReadyRead(200)
            msg = bytes(sock.readAll()).decode("utf-8", errors="ignore").strip()
            if msg == "STATUS":
                sock.write(b"VISIBLE\n" if self.isVisible() else b"HIDDEN\n")
                sock.waitForBytesWritten(200)
                sock.close()
                return
            sock.close()
            if msg == "SHOW":
                self.show_and_raise()
            elif msg == "HIDE":
                self.hide()
            elif msg == "COLLAPSE":
                if not self._collapsed:
                    self._toggle_collapse()
            elif msg == "EXPAND":
                if self._collapsed:
                    self._toggle_collapse()

    def _init_ui(self):
        self.setWindowTitle("AI Worklog 悬浮窗")
        self.setAttribute(QtCore.Qt.WA_TranslucentBackground, True)
        self.setContextMenuPolicy(QtCore.Qt.CustomContextMenu)
        self.customContextMenuRequested.connect(self._show_context_menu)

        outer = QtWidgets.QVBoxLayout(self)
        # Zero outer margin so edge-to-edge docking with QuotaFloat is flush with 0px gap
        outer.setContentsMargins(0, 0, 0, 0)

        self.container = QtWidgets.QFrame()
        self.container.setObjectName("MainContainer")
        outer.addWidget(self.container)

        main_layout = QtWidgets.QVBoxLayout(self.container)
        main_layout.setContentsMargins(10, 8, 10, 8)
        main_layout.setSpacing(5)

        self.header = QtWidgets.QWidget()
        header_layout = QtWidgets.QHBoxLayout(self.header)
        header_layout.setContentsMargins(2, 0, 0, 0)
        header_layout.setSpacing(5)

        self.status_dot = QtWidgets.QLabel("●")
        self.status_dot.setStyleSheet("color: #10b981; font-size: 9px;")
        header_layout.addWidget(self.status_dot)

        self.title_label = QtWidgets.QLabel("AI Worklog")
        self.title_label.setObjectName("HeaderTitle")
        header_layout.addWidget(self.title_label)
        header_layout.addStretch(1)

        self.theme_btn = QtWidgets.QToolButton()
        self.theme_btn.setText("☀")
        self.theme_btn.setToolTip("切换黑夜 / 白天配色")
        self.theme_btn.setObjectName("HeaderBtn")
        self.theme_btn.clicked.connect(self._toggle_theme)
        header_layout.addWidget(self.theme_btn)

        self.refresh_btn = QtWidgets.QToolButton()
        self.refresh_btn.setText("↻")
        self.refresh_btn.setToolTip("立即扫描刷新")
        self.refresh_btn.setObjectName("HeaderBtn")
        self.refresh_btn.clicked.connect(lambda: self.fetch_projects(True))
        header_layout.addWidget(self.refresh_btn)

        self.collapse_btn = QtWidgets.QToolButton()
        self.collapse_btn.setText("—")
        self.collapse_btn.setToolTip("收起 / 展开")
        self.collapse_btn.setObjectName("HeaderBtn")
        self.collapse_btn.clicked.connect(self._toggle_collapse)
        header_layout.addWidget(self.collapse_btn)

        self.hide_btn = QtWidgets.QToolButton()
        self.hide_btn.setText("×")
        self.hide_btn.setToolTip("最小化到托盘")
        self.hide_btn.setObjectName("HeaderBtn")
        self.hide_btn.clicked.connect(self.hide)
        header_layout.addWidget(self.hide_btn)

        main_layout.addWidget(self.header)

        self.quota_btn = QtWidgets.QPushButton("")
        self.quota_btn.setObjectName("QuotaStrip")
        self.quota_btn.setCursor(QtCore.Qt.PointingHandCursor)
        self.quota_btn.setToolTip("点击启动/唤起 QuotaFloat 额度浮窗")
        self.quota_btn.setVisible(False)
        self.quota_btn.clicked.connect(self._launch_quotafloat)
        main_layout.addWidget(self.quota_btn)

        self.scroll = QtWidgets.QScrollArea()
        self.scroll.setWidgetResizable(True)
        self.scroll.setFrameShape(QtWidgets.QFrame.NoFrame)
        self.scroll.setHorizontalScrollBarPolicy(QtCore.Qt.ScrollBarAlwaysOff)
        self.scroll.setObjectName("ProjectScroll")

        self.list_container = QtWidgets.QWidget()
        self.list_layout = QtWidgets.QVBoxLayout(self.list_container)
        self.list_layout.setContentsMargins(0, 0, 0, 0)
        self.list_layout.setSpacing(5)
        self.list_layout.addStretch(1)
        self.scroll.setWidget(self.list_container)

        main_layout.addWidget(self.scroll)

    def _apply_theme(self, theme: str):
        self._theme = "light" if theme == "light" else "dark"
        self.setStyleSheet(LIGHT_STYLESHEET if self._theme == "light" else DARK_STYLESHEET)
        self.theme_btn.setText("🌙" if self._theme == "light" else "☀")
        if hasattr(self, "tray_theme"):
            self.tray_theme.setText(
                "切换到黑夜深色" if self._theme == "light" else "切换到白天浅色"
            )

    def _toggle_theme(self):
        next_theme = "light" if self._theme == "dark" else "dark"
        self._apply_theme(next_theme)
        self._save_state()
        try:
            http_json(
                f"{self.base_url}/api/settings/ui",
                method="PUT",
                payload={"theme": next_theme},
            )
        except Exception:
            pass

    def _build_menu(self) -> QtWidgets.QMenu:
        menu = QtWidgets.QMenu(self)

        act_web = menu.addAction("打开完整 Web 看板")
        act_web.triggered.connect(self.open_dashboard)

        act_refresh = menu.addAction("立即扫描更新")
        act_refresh.triggered.connect(lambda: self.fetch_projects(True))

        act_theme = menu.addAction(
            "切换到黑夜深色" if self._theme == "light" else "切换到白天浅色"
        )
        act_theme.triggered.connect(self._toggle_theme)

        act_collapse = menu.addAction("展开 / 收起")
        act_collapse.triggered.connect(self._toggle_collapse)

        act_topmost = menu.addAction("置顶显示")
        act_topmost.setCheckable(True)
        act_topmost.setChecked(self._topmost)
        act_topmost.triggered.connect(self._toggle_topmost)

        act_dock = menu.addAction("贴合 QuotaFloat")
        act_dock.setCheckable(True)
        act_dock.setChecked(self._dock_enabled)
        act_dock.triggered.connect(self._toggle_dock)

        act_autostart = menu.addAction("开机自动启动")
        act_autostart.setCheckable(True)
        act_autostart.setChecked(self._autostart_enabled)
        act_autostart.triggered.connect(lambda checked: self._update_autostart(checked))

        if self._quota_installed:
            menu.addSeparator()
            act_all_show = menu.addAction("全部显示浮窗")
            act_all_show.triggered.connect(lambda: self._control_suite("all", "restore"))

            act_all_min = menu.addAction("全部最小化到托盘")
            act_all_min.triggered.connect(self._minimize_all)

            act_all_off = menu.addAction("全部关闭浮窗")
            act_all_off.triggered.connect(self._close_all)

            menu.addSeparator()
            if self._quota_running:
                act_qf_min = menu.addAction("最小化 QuotaFloat")
                act_qf_min.triggered.connect(lambda: self._control_suite("quotafloat", "minimize"))
                act_qf_stop = menu.addAction("关闭 QuotaFloat")
                act_qf_stop.triggered.connect(self._stop_quotafloat)
            else:
                act_qf_open = menu.addAction("开启 QuotaFloat")
                act_qf_open.triggered.connect(self._launch_quotafloat)

        menu.addSeparator()
        act_hide = menu.addAction("最小化到托盘")
        act_hide.triggered.connect(self.hide)

        act_quit = menu.addAction("退出悬浮窗")
        act_quit.triggered.connect(self._quit_app)
        return menu

    def _show_context_menu(self, pos: QtCore.QPoint):
        menu = self._build_menu()
        menu.exec_(self.mapToGlobal(pos))

    def _init_tray(self):
        self.tray = QtWidgets.QSystemTrayIcon(create_tray_icon(), self)
        self.tray.setToolTip("AI Worklog")

        menu = QtWidgets.QMenu()
        act_toggle = menu.addAction("显示 / 隐藏悬浮窗")
        act_toggle.triggered.connect(self._toggle_visible)

        act_web = menu.addAction("打开 Web 看板")
        act_web.triggered.connect(self.open_dashboard)

        act_refresh = menu.addAction("立即扫描更新")
        act_refresh.triggered.connect(lambda: self.fetch_projects(True))

        self.tray_theme = menu.addAction("切换到白天浅色")
        self.tray_theme.triggered.connect(self._toggle_theme)

        self.tray_dock = menu.addAction("贴合 QuotaFloat")
        self.tray_dock.setCheckable(True)
        self.tray_dock.setChecked(self._dock_enabled)
        self.tray_dock.triggered.connect(self._toggle_dock)

        self.tray_qf_open = menu.addAction("全部显示浮窗")
        self.tray_qf_open.triggered.connect(lambda: self._control_suite("all", "restore"))
        self.tray_qf_open.setVisible(False)

        self.tray_all_min = menu.addAction("全部最小化到托盘")
        self.tray_all_min.triggered.connect(self._minimize_all)
        self.tray_all_min.setVisible(False)

        self.tray_all_off = menu.addAction("全部关闭浮窗")
        self.tray_all_off.triggered.connect(self._close_all)
        self.tray_all_off.setVisible(False)

        menu.addSeparator()
        self.tray_autostart = menu.addAction("开机自动启动")
        self.tray_autostart.setCheckable(True)
        self.tray_autostart.triggered.connect(lambda checked: self._update_autostart(checked))

        menu.addSeparator()
        act_quit = menu.addAction("退出悬浮窗")
        act_quit.triggered.connect(self._quit_app)

        self.tray.setContextMenu(menu)
        self.tray.activated.connect(self._on_tray_activated)
        self.tray.show()

    def _on_tray_activated(self, reason):
        if reason in (QtWidgets.QSystemTrayIcon.Trigger, QtWidgets.QSystemTrayIcon.DoubleClick):
            self._toggle_visible()

    def _toggle_visible(self):
        if self.isVisible():
            self.hide()
        else:
            self.show_and_raise()

    def show_and_raise(self):
        self.show()
        self.raise_()
        self.activateWindow()
        self._sync_dock_position(force=True)

    def _apply_window_flags(self):
        flags = QtCore.Qt.FramelessWindowHint | QtCore.Qt.Tool
        if self._topmost:
            flags |= QtCore.Qt.WindowStaysOnTopHint
        was_visible = self.isVisible()
        self.setWindowFlags(flags)
        if was_visible:
            self.show()

    def _toggle_topmost(self):
        self._topmost = not self._topmost
        self._apply_window_flags()
        self._save_state()

    def _toggle_dock(self):
        self._dock_enabled = not self._dock_enabled
        if hasattr(self, "tray_dock"):
            self.tray_dock.setChecked(self._dock_enabled)
        if not self._dock_enabled:
            self._docked_width = None
            self._last_qf_rect = None
            self._apply_collapse_state()
        else:
            self._sync_dock_position(force=True)
        self._save_state()

    def _toggle_collapse(self):
        self._collapsed = not self._collapsed
        self._apply_collapse_state()
        self._sync_dock_position(force=True)
        self._save_state()

    def _apply_collapse_state(self):
        self.scroll.setVisible(not self._collapsed)
        # Hide quota strip when docked to QuotaFloat (QuotaFloat itself is right next to us)
        show_quota_strip = (not self._collapsed) and bool(self._quota_text) and (self._docked_width is None)
        self.quota_btn.setVisible(show_quota_strip)

        if self._collapsed:
            self.collapse_btn.setText("▢")
            self.title_label.setText(f"AI Worklog ({self._project_count})")
            w = self._docked_width if self._docked_width else 205
            self.setFixedSize(w, 38)
        else:
            self.collapse_btn.setText("—")
            self.title_label.setText("AI Worklog")
            extra_quota_h = 28 if show_quota_strip else 0
            target_w = self._docked_width if self._docked_width else 286
            target_h = min(430, max(116, 48 + extra_quota_h + max(1, self._project_count) * 60))
            self.setMinimumSize(250, 110)
            self.setMaximumSize(420, 460)
            self.resize(target_w, target_h)

    def _sync_dock_position(self, force: bool = False):
        if not self._dock_enabled or self._drag_pos is not None or not self.isVisible():
            return
        found = find_quotafloat_window()
        if not found:
            if self._docked_width is not None:
                self._docked_width = None
                self._last_qf_rect = None
                self._apply_collapse_state()
            return

        _hwnd, rect = found
        if not force and rect == self._last_qf_rect and self._docked_width is not None:
            return
        self._last_qf_rect = rect

        dpr = self.devicePixelRatioF() or 1.0
        qf_left = round(rect[0] / dpr)
        qf_top = round(rect[1] / dpr)
        qf_bottom = round(rect[3] / dpr)
        qf_w = max(250, min(420, round((rect[2] - rect[0]) / dpr)))

        if self._docked_width != qf_w:
            self._docked_width = qf_w
            self._apply_collapse_state()

        screen = QtWidgets.QApplication.primaryScreen().availableGeometry()
        target_x = max(screen.left(), min(qf_left, screen.right() - self.width()))
        # Snap flush above QuotaFloat (0px gap); flip below if near top of screen
        above_y = qf_top - self.height()
        if above_y >= screen.top():
            target_y = above_y
        else:
            target_y = min(qf_bottom, screen.bottom() - self.height())

        if self.x() != target_x or self.y() != target_y:
            self.move(target_x, target_y)

    def _load_state(self):
        screen = QtWidgets.QApplication.primaryScreen().availableGeometry()
        x = screen.right() - 306
        y = screen.bottom() - 320
        if self.state_file.exists():
            try:
                state = json.loads(self.state_file.read_text(encoding="utf-8"))
                self._collapsed = bool(state.get("collapsed", False))
                self._topmost = bool(state.get("topmost", True))
                self._dock_enabled = bool(state.get("dock_enabled", True))
                self._theme = "light" if state.get("theme") == "light" else "dark"
                x = int(state.get("x", x))
                y = int(state.get("y", y))
            except Exception:
                pass
        if hasattr(self, "tray_dock"):
            self.tray_dock.setChecked(self._dock_enabled)
        self._apply_collapse_state()
        x = max(screen.left(), min(x, screen.right() - self.width()))
        y = max(screen.top(), min(y, screen.bottom() - self.height()))
        self.move(x, y)

    def _save_state(self):
        try:
            self.state_file.write_text(
                json.dumps({
                    "x": self.x(),
                    "y": self.y(),
                    "collapsed": self._collapsed,
                    "topmost": self._topmost,
                    "dock_enabled": self._dock_enabled,
                    "theme": self._theme,
                }),
                encoding="utf-8",
            )
        except Exception:
            pass

    def open_dashboard(self):
        webbrowser.open(self.base_url)

    @QtCore.pyqtSlot(bool)
    def fetch_projects(self, refresh_all: bool = False):
        if self._worker and self._worker.isRunning():
            if not refresh_all:
                return
            self._worker.wait(2000)
        self._worker = FetchWorker(self.base_url, refresh_all=refresh_all)
        self._worker.loaded.connect(self._on_data_loaded)
        self._worker.start()

    def _on_data_loaded(
        self, projects: list, autostart: dict, ui_settings: dict, qf_status: dict, error_msg: str
    ):
        if error_msg:
            self.status_dot.setStyleSheet("color: #f59e0b; font-size: 9px;")
            return

        self.status_dot.setStyleSheet("color: #10b981; font-size: 9px;")
        self._project_count = len(projects)
        self._autostart_enabled = bool(autostart.get("enabled", False))
        self.tray_autostart.setChecked(self._autostart_enabled)

        self._quota_installed = bool(qf_status.get("installed", False))
        self._quota_running = bool(qf_status.get("running", False))
        self.tray_qf_open.setVisible(self._quota_installed)
        self.tray_all_min.setVisible(self._quota_installed)
        self.tray_all_off.setVisible(self._quota_installed)
        self._quota_text = self._format_quota_strip(qf_status)
        self.quota_btn.setText(self._quota_text)

        remote_theme = ui_settings.get("theme")
        if remote_theme in ("dark", "light") and remote_theme != self._theme:
            self._apply_theme(remote_theme)
            self._save_state()

        # Only rebuild rows if project list/order/content actually changed
        new_sig = json.dumps(
            [
                (
                    p.get("id"),
                    p.get("name"),
                    p.get("pinned"),
                    p.get("lastSource"),
                    p.get("lastUpdatedAt"),
                    p.get("lastTitle"),
                    p.get("lastSummary"),
                )
                for p in projects
            ],
            ensure_ascii=False,
        )

        if new_sig != self._last_data_sig:
            self._last_data_sig = new_sig
            self._row_widgets.clear()
            while self.list_layout.count() > 1:
                item = self.list_layout.takeAt(0)
                w = item.widget()
                if w:
                    w.deleteLater()

            if not projects:
                empty = QtWidgets.QLabel("暂无项目，点击打开看板添加")
                empty.setObjectName("MetaLabel")
                self.list_layout.insertWidget(0, empty)
            else:
                for proj in projects:
                    row = ProjectRowWidget(proj)
                    row.clicked.connect(lambda _pid: self.open_dashboard())
                    row.pin_toggled.connect(self._on_project_pin_toggled)
                    self._row_widgets.append(row)
                    self.list_layout.insertWidget(self.list_layout.count() - 1, row)

            self._apply_collapse_state()
            self._sync_dock_position(force=True)
        else:
            # Refresh relative timestamps without destroying widgets or resetting scroll
            for row in self._row_widgets:
                row.refresh_relative_time()

    def _format_quota_strip(self, qf: dict) -> str:
        parts: list[str] = []
        codex = qf.get("codex")
        if isinstance(codex, dict):
            fh = codex.get("fiveHourRemaining")
            wk = codex.get("weekRemaining")
            if fh is not None or wk is not None:
                parts.append(f"Codex {fh if fh is not None else '--'}%/{wk if wk is not None else '--'}%")
        ag = qf.get("antigravity")
        if isinstance(ag, dict) and isinstance(ag.get("groups"), list) and ag["groups"]:
            g = ag["groups"][0]
            fh = g.get("fiveHourRemaining")
            wk = g.get("weekRemaining")
            if fh is not None or wk is not None:
                parts.append(f"AG {fh if fh is not None else '--'}%/{wk if wk is not None else '--'}%")
        if not parts:
            return ""
        dot = "●" if qf.get("running") else "○"
        return f"{dot} 额度 · " + "  |  ".join(parts)

    def _control_suite(self, target: str, action: str):
        def _run():
            try:
                http_json(
                    f"{self.base_url}/api/suite/control",
                    method="POST",
                    payload={"target": target, "action": action},
                    timeout=8.0,
                )
            except Exception:
                pass
            QtCore.QMetaObject.invokeMethod(
                self, "fetch_projects", QtCore.Qt.QueuedConnection, QtCore.Q_ARG(bool, False)
            )

        threading.Thread(target=_run, daemon=True).start()

    def _minimize_all(self):
        self.hide()
        self._control_suite("quotafloat", "minimize")

    def _close_all(self):
        try:
            http_json(
                f"{self.base_url}/api/suite/control",
                method="POST",
                payload={"target": "quotafloat", "action": "off"},
                timeout=4.0,
            )
        except Exception:
            pass
        self._quit_app()

    def _launch_quotafloat(self):
        self._control_suite("quotafloat", "restore")

    def _stop_quotafloat(self):
        self._control_suite("quotafloat", "off")

    def _on_project_pin_toggled(self, project_id: str, pinned: bool):
        try:
            http_json(
                f"{self.base_url}/api/projects/{project_id}",
                method="PATCH",
                payload={"pinned": pinned},
            )
            self.fetch_projects(False)
        except Exception:
            pass

    def _update_autostart(self, enabled: bool):
        try:
            res = http_json(
                f"{self.base_url}/api/settings/autostart",
                method="PUT",
                payload={"enabled": enabled, "openFloating": True},
            )
            self._autostart_enabled = bool(res.get("enabled", enabled))
        except Exception:
            pass
        self.tray_autostart.setChecked(self._autostart_enabled)

    def mousePressEvent(self, event: QtGui.QMouseEvent):
        if event.button() == QtCore.Qt.LeftButton and self.header.geometry().contains(event.pos()):
            self._drag_pos = event.globalPos() - self.frameGeometry().topLeft()
            self._drag_qf_hwnd = 0
            self._drag_qf_offset = None
            if self._dock_enabled:
                found = find_quotafloat_window()
                if found:
                    hwnd, rect = found
                    dpr = self.devicePixelRatioF() or 1.0
                    self._drag_qf_hwnd = hwnd
                    self._drag_qf_offset = (
                        rect[0] - round(self.x() * dpr),
                        rect[1] - round(self.y() * dpr),
                    )
            event.accept()

    def mouseMoveEvent(self, event: QtGui.QMouseEvent):
        if self._drag_pos is not None and event.buttons() & QtCore.Qt.LeftButton:
            new_pos = event.globalPos() - self._drag_pos
            self.move(new_pos)
            if self._drag_qf_hwnd and self._drag_qf_offset is not None:
                dpr = self.devicePixelRatioF() or 1.0
                move_win32_window(
                    self._drag_qf_hwnd,
                    round(new_pos.x() * dpr) + self._drag_qf_offset[0],
                    round(new_pos.y() * dpr) + self._drag_qf_offset[1],
                )
            event.accept()

    def mouseReleaseEvent(self, event: QtGui.QMouseEvent):
        if self._drag_pos is not None:
            self._drag_pos = None
            self._drag_qf_hwnd = 0
            self._drag_qf_offset = None
            self._last_qf_rect = None
            self._save_state()

    def mouseDoubleClickEvent(self, event: QtGui.QMouseEvent):
        if self.header.geometry().contains(event.pos()):
            self._toggle_collapse()

    def _quit_app(self):
        self._save_state()
        try:
            if self.pid_file.exists():
                self.pid_file.unlink()
        except Exception:
            pass
        self.tray.hide()
        QtWidgets.QApplication.quit()


def notify_existing_instance() -> bool:
    sock = QtNetwork.QLocalSocket()
    sock.connectToServer(IPC_SERVER_NAME)
    if sock.waitForConnected(250):
        sock.write(b"SHOW")
        sock.waitForBytesWritten(250)
        sock.disconnectFromServer()
        return True
    return False


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=3847)
    args = parser.parse_args()

    root_dir = Path(__file__).resolve().parent.parent
    log_dir = root_dir / "logs"
    log_dir.mkdir(parents=True, exist_ok=True)

    try:
        QtWidgets.QApplication.setAttribute(QtCore.Qt.AA_EnableHighDpiScaling, True)
        QtWidgets.QApplication.setAttribute(QtCore.Qt.AA_UseHighDpiPixmaps, True)
        app = QtWidgets.QApplication(sys.argv)
        app.setQuitOnLastWindowClosed(False)

        if notify_existing_instance():
            sys.exit(0)

        win = FloatingWorklogWindow(root_dir=root_dir, port=args.port)
        win.show()
        win.raise_()
        win.activateWindow()
        sys.exit(app.exec_())
    except Exception:
        import traceback
        (log_dir / "floating.stderr.log").write_text(traceback.format_exc(), encoding="utf-8")
        sys.exit(1)


if __name__ == "__main__":
    main()

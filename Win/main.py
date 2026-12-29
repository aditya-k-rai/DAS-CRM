"""
DAS CRM Windows Application - Main Entry Point
Full feature parity with Android and Web frontend.
Role-based authentication, sidebar menus, and routing.
"""
import sys
from pathlib import Path

try:
    from dotenv import load_dotenv
    load_dotenv(Path(__file__).resolve().parent / ".env")
except Exception:
    pass
from PyQt6.QtWidgets import (
    QApplication, QMainWindow, QWidget, QHBoxLayout,
    QStackedWidget, QMessageBox, QLabel, QVBoxLayout,
    QDialog, QPushButton
)
from PyQt6.QtCore import Qt, QTimer
from PyQt6.QtGui import QFont, QIcon
from PyQt6.QtWidgets import QStyleFactory

from core.api_client import get_api_client, DASCRMApiClient
from core.sync_engine import get_sync_engine, DASCRMSyncEngine
from core.permissions import (
    normalize_role, get_default_route, can_access_view,
    UserRole, get_demo_profile
)
from ui.sidebar import Sidebar
from ui.login_window import LoginWindow
from ui import views


def _access_denied_widget(reason: str = "You don't have permission to access this section."):
    """Return a simple access-denied placeholder widget."""
    w = QWidget()
    lay = QVBoxLayout(w)
    lay.setAlignment(Qt.AlignmentFlag.AlignCenter)
    icon = QLabel("🔒")
    icon.setFont(QFont("Segoe UI Emoji", 48))
    icon.setAlignment(Qt.AlignmentFlag.AlignCenter)
    title = QLabel("Access Restricted")
    title.setFont(QFont("Segoe UI", 20, QFont.Weight.Bold))
    title.setStyleSheet("color: #EF4444; background: transparent;")
    msg = QLabel(reason)
    msg.setFont(QFont("Segoe UI", 12))
    msg.setStyleSheet("color: #64748B; background: transparent;")
    msg.setAlignment(Qt.AlignmentFlag.AlignCenter)
    msg.setWordWrap(True)
    lay.addWidget(icon)
    lay.addSpacing(12)
    lay.addWidget(title)
    lay.addSpacing(8)
    lay.addWidget(msg)
    return w



class BackendToastWidget(QWidget):
    """Floating active backend notification pill rendered above all views."""
    def __init__(self, parent=None):
        super().__init__(parent)
        self.setFixedHeight(36)
        self.setStyleSheet("""
            QWidget#BackendToast {
                background-color: #0F172A;
                border: 1px solid rgba(16, 185, 129, 0.6);
                border-radius: 18px;
            }
            QLabel {
                color: #F8FAFC;
                font-size: 11px;
                font-weight: bold;
            }
        """)
        self.setObjectName("BackendToast")
        lay = QHBoxLayout(self)
        lay.setContentsMargins(14, 0, 10, 0)
        lay.setSpacing(8)

        dot = QLabel("🟢")
        dot.setStyleSheet("background: transparent; font-size: 10px;")
        lay.addWidget(dot)

        self.lbl = QLabel("Backend Refreshed & Active")
        self.lbl.setStyleSheet("background: transparent; color: #FFFFFF;")
        lay.addWidget(self.lbl)

        close_btn = QPushButton("✕")
        close_btn.setFixedSize(16, 16)
        close_btn.setStyleSheet("""
            QPushButton {
                background: transparent;
                border: none;
                color: #94A3B8;
                font-size: 10px;
                font-weight: bold;
            }
            QPushButton:hover {
                color: #FFFFFF;
            }
        """)
        close_btn.clicked.connect(self.hide)
        lay.addWidget(close_btn)
        self.hide()

    def set_message(self, text: str):
        self.lbl.setText(text)


class MainWindow(QMainWindow):
    """Main application window with role-based sidebar and full view stack."""

    def __init__(self, user_info: dict):
        super().__init__()

        # Core user data
        self._user = user_info
        self._role_key = user_info.get("role_key", "ADMIN")
        self._norm_role = normalize_role(self._role_key)

        self.setWindowTitle(f"DAS CRM — {user_info.get('name', 'Dashboard')}")
        self.setGeometry(80, 50, 1440, 900)
        self.setMinimumSize(1100, 700)
        self.setStyleSheet("background: #0D1117;")

        # Set application and window icon
        icon = get_app_icon()
        if icon and not icon.isNull():
            self.setWindowIcon(icon)

        # Core services
        self.api_client: DASCRMApiClient = get_api_client()
        if user_info.get("access_token"):
            self.api_client.set_auth(
                user_info.get("access_token"),
                user_info.get("tenant_url")
            )
        self.sync_engine: DASCRMSyncEngine = get_sync_engine()

        # Views
        self._views: dict[str, QWidget] = {}
        self._access_denied_views: dict[str, QWidget] = {}

        # Setup
        self._setup_ui()
        self._setup_dark_theme()
        self._setup_backend_toast()

        # Route to default view for this role
        default_view = get_default_route(self._role_key)
        self._navigate_to(default_view)

        sub_sum = user_info.get("subscriptionSummary") or {}
        if sub_sum.get("isExpired"):
            self.show_backend_toast("Plan / Key Expired — Read-only until renewed", 6000)
        elif isinstance(sub_sum.get("trialDaysLeft"), int) and sub_sum.get("trialDaysLeft") <= 3:
            self.show_backend_toast(f"Plan expires in {sub_sum.get('trialDaysLeft')} day(s)", 5000)

        self.show()

    # ── View Registry ──────────────────────────────────────────────────────────

    VIEW_MAP = {
        "dashboard":     "DashboardView",
        "leads":         "LeadsView",
        "deals":         "DealsView",
        "tasks":         "TasksView",
        "goals":         "GoalsView",
        "quotations":    "QuotationsView",
        "interior_calculator": "InteriorCalculatorView",
        "products":      "ProductsView",
        "contacts":      "ContactsView",
        "reports":       "ReportsView",
        "automation":    "AutomationView",
        "communications":"CommunicationsView",
        "hr":            "HRView",
        "integrations":  "IntegrationsView",
        "admin":         "AdminView",
        "settings":      "SettingsView",
        "help":          "HelpView",
    }

    def _view_class(self, view_name: str):
        return getattr(views, view_name, None)

    def _create_view_instance(self, view_key: str):
        """Create a view instance, or an access-denied widget if role not permitted."""
        view_name = self.VIEW_MAP.get(view_key)
        if not view_name:
            return None

        if not can_access_view(self._role_key, view_key):
            return _access_denied_widget(
                f"You need {self._norm_role} or higher role to access this section."
            )

        view_cls = self._view_class(view_name)
        if view_cls is None:
            # Fallback placeholder
            w = QWidget()
            lay = QVBoxLayout(w)
            lay.setAlignment(Qt.AlignmentFlag.AlignCenter)
            lbl = QLabel(f"📋 {view_key.replace('_', ' ').title()}")
            lbl.setFont(QFont("Segoe UI", 18, QFont.Weight.Bold))
            lbl.setStyleSheet("color: #E2E8F0; background: transparent;")
            lay.addWidget(lbl)
            return w

        try:
            view = view_cls(api_client=self.api_client, sync_engine=self.sync_engine)
        except TypeError:
            view = view_cls()
        if hasattr(view, "set_user"):
            try:
                view.set_user(self._user)
            except Exception:
                pass
        if hasattr(view, "navigate_requested"):
            try:
                view.navigate_requested.connect(self._navigate_to)
            except Exception:
                pass
        return view

    def _setup_backend_toast(self):
        """Initialize the floating backend status pill above all views."""
        self.backend_toast = BackendToastWidget(self)
        self._toast_timer = QTimer(self)
        self._toast_timer.setSingleShot(True)
        self._toast_timer.timeout.connect(self.backend_toast.hide)
        self._position_backend_toast()
        if getattr(self.api_client, "is_live", False):
            self.show_backend_toast(f"Connected: {self._user.get('company_name', 'Live Cloud')}")

    def _position_backend_toast(self):
        if not hasattr(self, "backend_toast") or self.backend_toast is None:
            return
        self.backend_toast.adjustSize()
        w = max(220, self.backend_toast.sizeHint().width() + 12)
        h = self.backend_toast.height()
        x = max(16, self.width() - w - 24)
        y = max(16, self.height() - h - 20)
        self.backend_toast.setGeometry(x, y, w, h)
        self.backend_toast.raise_()

    def show_backend_toast(self, message: str = "Backend Refreshed & Active", duration_ms: int = 3000):
        if not hasattr(self, "backend_toast") or self.backend_toast is None:
            return
        self.backend_toast.set_message(message)
        self._position_backend_toast()
        self.backend_toast.show()
        self.backend_toast.raise_()
        self._toast_timer.start(duration_ms)

    def resizeEvent(self, event):
        super().resizeEvent(event)
        self._position_backend_toast()

    # ── UI Setup ───────────────────────────────────────────────────────────────

    def _setup_dark_theme(self):
        stylesheet = """
            QMainWindow {
                background-color: #0D1117;
                border: none;
            }
            QLabel {
                color: #E2E8F0;
                background: transparent;
            }
            QScrollBar:vertical {
                background: #1A2332;
                width: 8px;
                border-radius: 4px;
            }
            QScrollBar::handle {
                background: #2A3A5C;
                border-radius: 4px;
                min-height: 40px;
            }
            QScrollBar::add-line, QScrollBar::sub-line {
                height: 0px;
            }
            QScrollBar:horizontal {
                background: #1A2332;
                height: 8px;
                border-radius: 4px;
            }
            QScrollBar::handle:horizontal {
                background: #2A3A5C;
                border-radius: 4px;
                min-width: 40px;
            }
            QMenu {
                background: #1A2332;
                color: #E2E8F0;
                border: 1px solid #2A3A5C;
                border-radius: 8px;
            }
            QMenu::item:selected {
                background: #2A3A5C;
            }
            QToolTip {
                background: #1A2332;
                color: #E2E8F0;
                border: 1px solid #2A3A5C;
                border-radius: 4px;
                padding: 4px 8px;
            }
            QDialog, QMessageBox {
                background-color: #111827;
                color: #E2E8F0;
            }
            QMessageBox QLabel {
                color: #E2E8F0;
                background: transparent;
            }
            QMessageBox QPushButton {
                background-color: #1E3A5C;
                color: #E2E8F0;
                border: 1px solid #2A4A7C;
                border-radius: 6px;
                padding: 6px 16px;
                min-width: 72px;
            }
            QMessageBox QPushButton:hover {
                background-color: #2563EB;
                color: #FFFFFF;
            }
            QLineEdit, QComboBox, QSpinBox, QDoubleSpinBox, QDateEdit, QTextEdit {
                background-color: #161F30;
                color: #E2E8F0;
                border: 1px solid #2A3A5C;
                border-radius: 6px;
                padding: 5px 8px;
            }
            QComboBox QAbstractItemView {
                background-color: #1A2332;
                color: #E2E8F0;
                selection-background-color: #2563EB;
                border: 1px solid #2A3A5C;
            }
        """
        QApplication.instance().setStyle(QStyleFactory.create('Fusion'))
        QApplication.instance().setStyleSheet(stylesheet)

    def _setup_ui(self):
        central = QWidget()
        self.setCentralWidget(central)
        main_layout = QHBoxLayout(central)
        main_layout.setContentsMargins(0, 0, 0, 0)
        main_layout.setSpacing(0)

        # Sidebar
        self.sidebar = Sidebar(self)
        self.sidebar.setFixedWidth(200)
        main_layout.addWidget(self.sidebar)

        # Content stack
        self.content_stack = QStackedWidget()
        main_layout.addWidget(self.content_stack, 1)

        # Pre-register all views (access-denied for restricted roles)
        for view_key in self.VIEW_MAP.keys():
            view = self._create_view_instance(view_key)
            if view is not None:
                self._views[view_key] = view
                self.content_stack.addWidget(view)
                if not can_access_view(self._role_key, view_key):
                    self._access_denied_views[view_key] = view

        # Connect sidebar AFTER views exist so initial update_user routes properly
        self.sidebar.view_requested.connect(self._on_sidebar_view_requested)
        self.sidebar.logout_btn.clicked.connect(self._logout)
        self.sidebar.update_user(
            name=self._user.get("name", "User"),
            role=self._user.get("role", "Staff"),
            tenant=self._user.get("company_name", "DAS CRM"),
            role_key=self._role_key,
        )

    # ── Navigation ────────────────────────────────────────────────────────────

    def _on_sidebar_view_requested(self, view_key: str):
        self._navigate_to(view_key)

    def _navigate_to(self, view_key: str):
        """Switch to the requested view with role-based access check."""
        # Check if user can access this view
        if not can_access_view(self._role_key, view_key):
            view = self._access_denied_views.get(view_key)
            if view is None:
                view = _access_denied_widget(
                    f"Your role ({self._norm_role.replace('_', ' ')}) "
                    f"does not have permission to access this section."
                )
                self._access_denied_views[view_key] = view
                idx = self.content_stack.addWidget(view)

            idx = self.content_stack.indexOf(view)
            self.content_stack.setCurrentIndex(idx)
            return

        view = self._views.get(view_key)
        if view is not None:
            idx = self.content_stack.indexOf(view)
            if idx >= 0:
                self.content_stack.setCurrentIndex(idx)

        if view and hasattr(view, 'refresh'):
            view.refresh()

        self.sidebar.set_active(view_key)

    # ── Logout ───────────────────────────────────────────────────────────────

    def _logout(self):
        reply = QMessageBox.question(
            self, "Logout",
            "Are you sure you want to logout?",
            QMessageBox.StandardButton.Yes | QMessageBox.StandardButton.No
        )
        if reply == QMessageBox.StandardButton.Yes:
            LoginWindow.LOGGED_IN = None
            self.close()

    def closeEvent(self, event):
        event.accept()


def get_app_icon() -> QIcon:
    """Resolve and return the highest-resolution application icon."""
    if getattr(sys, "frozen", False) and hasattr(sys, "_MEIPASS"):
        base_dir = Path(sys._MEIPASS)
    else:
        base_dir = Path(__file__).parent

    candidates = [
        base_dir / "resources" / "icon.ico",
        base_dir / "resources" / "icon.png",
        Path(__file__).parent / "resources" / "icon.ico",
        Path(__file__).parent / "resources" / "icon.png",
    ]
    for c in candidates:
        if c.exists():
            icon = QIcon(str(c))
            if not icon.isNull():
                return icon
    return QIcon()


def main():
    """Application entry point with Windows Taskbar AppUserModelID & High-DPI support."""
    # Ensure Windows taskbar groups and displays the custom logo rather than python.exe
    try:
        import ctypes
        ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID("das.crm.desktop.app.v2")
    except Exception:
        pass

    # High-DPI scaling policy for Windows 10 & 11
    try:
        QApplication.setHighDpiScaleFactorRoundingPolicy(
            Qt.HighDpiScaleFactorRoundingPolicy.PassThrough
        )
    except Exception:
        pass

    app = QApplication(sys.argv)
    app.setFont(QFont("Segoe UI", 10))
    app.setApplicationName("DAS CRM")
    app.setOrganizationName("DAS CRM")

    # Set application icon globally
    app_icon = get_app_icon()
    if not app_icon.isNull():
        app.setWindowIcon(app_icon)

    # Show login screen first
    login = LoginWindow()
    if not app_icon.isNull():
        login.setWindowIcon(app_icon)

    res = login.exec()
    accepted_codes = {1, getattr(LoginWindow, "Accepted", 1)}
    if hasattr(QDialog, "DialogCode"):
        accepted_codes.add(QDialog.DialogCode.Accepted)
    if res not in accepted_codes or not getattr(LoginWindow, "LOGGED_IN", None):
        sys.exit(0)

    user_info = LoginWindow.LOGGED_IN
    if not user_info:
        sys.exit(0)

    # Validate role
    role_key = user_info.get("role_key", "ADMIN")
    norm_role = normalize_role(role_key)
    demo = get_demo_profile(role_key)

    # Merge demo profile defaults (ensures consistent user data)
    final_info = {
        **demo,
        **user_info,  # login info overrides demo defaults
        "role_key": norm_role,
    }

    window = MainWindow(final_info)
    if not app_icon.isNull():
        window.setWindowIcon(app_icon)

    sys.exit(app.exec())


if __name__ == "__main__":
    main()

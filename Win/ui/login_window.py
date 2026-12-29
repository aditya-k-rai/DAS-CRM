"""
login_window.py — DAS CRM Windows Login
Mirrors frontend-web/components/auth/LoginGateway.tsx and android/src/screens/LoginScreen.tsx
Supports: Workspace Entry (role + company key + email/pass) and Staff Invite Key registration.
"""
import re
import os
import sys
import threading
from pathlib import Path
from PyQt6.QtWidgets import (
    QDialog, QVBoxLayout, QHBoxLayout, QLabel, QLineEdit,
    QPushButton, QCheckBox, QFrame, QWidget, QScrollArea,
    QComboBox, QMessageBox, QInputDialog
)
from PyQt6.QtCore import Qt, QTimer, QRectF, pyqtSignal, QObject
from PyQt6.QtGui import (
    QFont, QPainter, QLinearGradient, QRadialGradient, QColor,
    QPainterPath, QPen, QBrush, QIcon, QPixmap
)

# Production API helpers (real HTTP calls, no mocks)
import core.auth_api as auth_api_mod
from core.auth_api import (
    fetch_public_companies,
    workspace_login,
    validate_company_key,
    staff_register,
    forgot_password_request,
    forgot_password_reset,
)
from core.permissions import (
    infer_role_from_email,
    get_demo_profile,
    normalize_role,
    UserRole,
)


class _ApiSignals(QObject):
    """Bridge Qt signals from background threads to the main GUI thread."""
    companies_loaded = pyqtSignal(list)
    login_result     = pyqtSignal(dict)
    key_result       = pyqtSignal(dict)
    register_result  = pyqtSignal(dict)
    forgot_result    = pyqtSignal(dict)
    reset_result     = pyqtSignal(dict)


# ─── Constants ──────────────────────────────────────────────────────────────────

# Role display labels (UI only — actual role comes from the server response)
ALL_ROLES = ["ADMIN", "HR", "MANAGER", "TEAM_LEADER", "SALES_EXEC"]

ROLE_EMAILS = {
    "ADMIN": "vikram.admin@acme.com",
    "HR": "sunita.hr@acme.com",
    "MANAGER": "rajesh.mgr@acme.com",
    "TEAM_LEADER": "amit.tl@acme.com",
    "SALES_EXEC": "rajesh.rep@acme.com",
}

# Runtime-populated from /auth/public-companies; initial defaults for instant offline/demo readiness
PUBLIC_COMPANIES: list[dict] = [
    {
        "id": "comp_acme",
        "name": "Acme Sales Solutions",
        "slug": "acme-sales",
        "companyKey": "ACME-KX-7421",
    },
    {
        "id": "comp_adorable",
        "name": "Adorable Trading & Services",
        "slug": "adorable-trading",
        "companyKey": "ADOR-EC-7187",
    },
]


def format_company_key(input_str: str) -> str:
    """Format company key as ABCD-EF-1234, matching LoginGateway.tsx."""
    if not input_str:
        return ""
    raw = input_str.strip().upper()
    if '-' in raw:
        segments = raw.split('-')
        p1 = re.sub(r'[^A-Z]', '', segments[0])[:4] if len(segments) > 0 else ""
        p2 = re.sub(r'[^A-Z]', '', segments[1])[:2] if len(segments) > 1 else ""
        p3 = re.sub(r'[^0-9]', '', segments[2])[:4] if len(segments) > 2 else ""
        res = p1
        if len(segments) > 1:
            res += '-' + p2
            if len(segments) > 2:
                res += '-' + p3
        return res

    clean = re.sub(r'[^a-zA-Z0-9]', '', input_str).upper()
    part1, part2, part3 = "", "", ""
    for char in clean:
        if len(part1) < 4:
            if char.isalpha():
                part1 += char
        elif len(part2) < 2:
            if char.isalpha():
                part2 += char
        elif len(part3) < 4:
            if char.isdigit():
                part3 += char

    formatted = part1
    if len(part1) == 4:
        formatted += '-'
        if len(part2) > 0:
            formatted += part2
            if len(part2) == 2:
                formatted += '-'
                if len(part3) > 0:
                    formatted += part3
    return formatted


# ─── Styles ────────────────────────────────────────────────────────────────────

BASE_CSS = """
QWidget {
    background: transparent;
    font-family: 'Segoe UI', sans-serif;
}
"""

PANEL_CSS = """
QFrame#gatewayPanel {
    background: #0B1120;
    border: 1px solid #1E293B;
    border-radius: 20px;
}
"""

FORM_CARD_CSS = """
QFrame#formCard {
    background: #0B1120;
    border: 1px solid #1E293B;
    border-radius: 20px;
    padding: 0px;
}
QFrame#formCard:active {
    border-color: #4F46E5;
}
"""

ROLE_BTN_CSS = """
QPushButton#roleBtn {
    background: #020617;
    border: 1px solid #1E293B;
    border-radius: 10px;
    padding: 7px 12px;
    color: #94A3B8;
    font-size: 11px;
    font-weight: bold;
    min-width: 65px;
}
QPushButton#roleBtn:hover {
    background: #0F172A;
    color: #E2E8F0;
    border-color: #334155;
}
QPushButton#roleBtn:checked {
    background: rgba(99, 102, 241, 0.25);
    border: 1px solid #6366F1;
    color: #A5B4FC;
}
"""

GATEWAY_BTN_CSS = """
QPushButton#gatewayBtn {
    background: #020617;
    border: 1px solid #1E293B;
    border-radius: 14px;
    padding: 12px 14px;
    color: #94A3B8;
    text-align: left;
}
QPushButton#gatewayBtn:hover {
    background: #0F172A;
    color: #E2E8F0;
}
QPushButton#gatewayBtn:checked {
    background: rgba(99, 102, 241, 0.20);
    border: 1px solid #6366F1;
    color: #A5B4FC;
}
"""

INPUT_CSS = """
QLineEdit {
    background: #020617;
    border: 1px solid #1E293B;
    border-radius: 12px;
    padding: 10px 14px;
    color: #F8FAFC;
    font-size: 13px;
}
QLineEdit:focus {
    border: 1px solid #6366F1;
    background: #0A0F1E;
}
QLineEdit::placeholder {
    color: #475569;
}
"""

MONO_INPUT_CSS = """
QLineEdit#monoInput {
    background: #020617;
    border: 1px solid #1E293B;
    border-radius: 12px;
    padding: 10px 14px;
    color: #C084FC;
    font-family: 'Consolas', 'Courier New', monospace;
    font-size: 13px;
    font-weight: bold;
    letter-spacing: 1.5px;
}
QLineEdit#monoInput:focus {
    border: 1px solid #6366F1;
    background: #0A0F1E;
}
QLineEdit#monoInput::placeholder {
    color: #475569;
    font-weight: normal;
    letter-spacing: normal;
}
"""

COMBO_CSS = """
QComboBox {
    background: #020617;
    border: 1px solid #1E293B;
    border-radius: 12px;
    padding: 10px 14px;
    color: #F8FAFC;
    font-size: 13px;
}
QComboBox:focus {
    border: 1px solid #6366F1;
}
QComboBox::dropDown {
    border: none;
    width: 30px;
}
QComboBox::downArrow {
    image: none;
    border-left: 5px solid transparent;
    border-right: 5px solid transparent;
    border-top: 5px solid #64748B;
    margin-right: 10px;
}
QComboBox QAbstractItemView {
    background: #0B1120;
    border: 1px solid #1E293B;
    border-radius: 10px;
    color: #F8FAFC;
    selection-background-color: #1E293B;
    padding: 6px;
}
"""

BTN_PRIMARY_CSS = """
QPushButton#btnPrimary {
    background: qlineargradient(x1:0,y1:0,x2:1,y2:0, stop:0 #4F46E5, stop:1 #8B5CF6);
    border: none;
    border-radius: 12px;
    padding: 13px;
    color: white;
    font-size: 13px;
    font-weight: bold;
}
QPushButton#btnPrimary:hover {
    background: qlineargradient(x1:0,y1:0,x2:1,y2:0, stop:0 #4338CA, stop:1 #7C3AED);
}
QPushButton#btnPrimary:disabled {
    opacity: 0.5;
}
"""

BTN_GOOGLE_CSS = """
QPushButton#btnGoogle {
    background: #020617;
    border: 1px solid #1E293B;
    border-radius: 12px;
    padding: 11px;
    color: #F8FAFC;
    font-size: 12px;
    font-weight: 600;
}
QPushButton#btnGoogle:hover {
    background: #0F172A;
    border-color: #334155;
}
"""

BTN_VALIDATE_CSS = """
QPushButton#btnValidate {
    background: rgba(16, 185, 129, 0.20);
    border: 1px solid rgba(16, 185, 129, 0.30);
    border-radius: 12px;
    padding: 0px 14px;
    color: #6EE7B7;
    font-size: 12px;
    font-weight: bold;
}
QPushButton#btnValidate:hover {
    background: rgba(16, 185, 129, 0.30);
}
"""

FORGOT_CSS = """
QPushButton#btnForgot {
    background: transparent;
    border: none;
    color: #818CF8;
    font-size: 11px;
    font-weight: 600;
    text-decoration: underline;
}
QPushButton#btnForgot:hover {
    color: #A5B4FC;
}
"""

ENTRY_TAG_CSS = """
QLabel#entryTag {
    background: rgba(99, 102, 241, 0.15);
    border: 1px solid rgba(99, 102, 241, 0.30);
    border-radius: 999px;
    padding: 3px 10px;
    font-size: 9px;
    font-weight: 800;
    color: #A5B4FC;
}
QLabel#entryTagGreen {
    background: rgba(16, 185, 129, 0.15);
    border: 1px solid rgba(16, 185, 129, 0.30);
    border-radius: 999px;
    padding: 3px 10px;
    font-size: 9px;
    font-weight: 800;
    color: #6EE7B7;
}
"""

BANNER_CSS = """
QFrame#errorBanner {
    background: rgba(239, 68, 68, 0.15);
    border: 1px solid rgba(239, 68, 68, 0.40);
    border-radius: 10px;
    padding: 10px;
}
QLabel#errorText {
    color: #FCA5A5;
    font-size: 12px;
    font-weight: 600;
}
QFrame#successBanner {
    background: rgba(16, 185, 129, 0.15);
    border: 1px solid rgba(16, 185, 129, 0.40);
    border-radius: 10px;
    padding: 10px;
}
QLabel#successText {
    color: #6EE7B7;
    font-size: 12px;
    font-weight: 600;
}
"""

REGISTER_BTN_CSS = """
QPushButton#registerBtn {
    background: rgba(99, 102, 241, 0.15);
    border: 1px solid rgba(99, 102, 241, 0.30);
    border-radius: 12px;
    padding: 10px 16px;
    color: #A5B4FC;
    font-size: 12px;
    font-weight: 700;
}
QPushButton#registerBtn:hover {
    background: rgba(99, 102, 241, 0.25);
}
"""


# ─── Helpers ────────────────────────────────────────────────────────────────────

def _input(placeholder="", mono=False):
    le = QLineEdit()
    le.setPlaceholderText(placeholder)
    le.setFixedHeight(42)
    le.setFont(QFont("Segoe UI", 13))
    if mono:
        le.setObjectName("monoInput")
    le.setStyleSheet(MONO_INPUT_CSS if mono else INPUT_CSS)
    return le


def _label(text, color="#94A3B8", size=11, bold=True, css_class=""):
    lbl = QLabel(text)
    lbl.setFont(QFont("Segoe UI", size, QFont.Weight.Bold if bold else QFont.Weight.Normal))
    lbl.setStyleSheet(f"color: {color}; background: transparent;")
    return lbl


def _banner(msg, is_error=True):
    frame = QFrame()
    frame.setObjectName("errorBanner" if is_error else "successBanner")
    frame.setStyleSheet(BANNER_CSS)
    frame.setFixedHeight(38)
    lay = QHBoxLayout(frame)
    lay.setContentsMargins(10, 0, 10, 0)
    lbl = QLabel(f"⚠️  {msg}" if is_error else f"✓  {msg}")
    lbl.setObjectName("errorText" if is_error else "successText")
    lbl.setStyleSheet(BANNER_CSS)
    lbl.setWordWrap(True)
    lay.addWidget(lbl)
    return frame


# ─── Animated Gradient Banner (left panel) ──────────────────────────────────────

class GradientBanner(QWidget):
    """Animated gradient orb banner on the left panel."""

    def __init__(self, parent=None):
        super().__init__(parent)
        self.setMinimumWidth(280)
        self.setMaximumWidth(380)
        self._phase = 0.0
        self._timer = QTimer(self)
        self._timer.timeout.connect(self._animate)
        self._timer.start(50)

        # Load brand icon if available
        self._logo_pix = None
        base_dir = Path(__file__).parent.parent / "resources"
        png_p = base_dir / "icon.png"
        ico_p = base_dir / "icon.ico"
        if png_p.exists():
            self._logo_pix = QPixmap(str(png_p)).scaled(80, 80, Qt.AspectRatioMode.KeepAspectRatio, Qt.TransformationMode.SmoothTransformation)
        elif ico_p.exists():
            self._logo_pix = QPixmap(str(ico_p)).scaled(80, 80, Qt.AspectRatioMode.KeepAspectRatio, Qt.TransformationMode.SmoothTransformation)

    def _animate(self):
        self._phase = (self._phase + 0.004) % 1.0
        self.update()

    def paintEvent(self, event):
        painter = QPainter(self)
        painter.setRenderHint(QPainter.RenderHint.Antialiasing)

        grad = QLinearGradient(0, 0, self.width(), self.height())
        grad.setColorAt(0, QColor("#060810"))
        grad.setColorAt(0.4, QColor("#0B1120"))
        grad.setColorAt(0.7, QColor("#0A0F1E"))
        grad.setColorAt(1, QColor("#060810"))
        painter.fillRect(self.rect(), grad)

        # Moving orb
        cx = int(self.width() * (0.45 + 0.25 * (0.5 - abs(self._phase - 0.5))))
        cy = int(self.height() * 0.5)
        orb = QRadialGradient(cx, cy, 200)
        orb.setColorAt(0, QColor("#4338CA"))
        orb.setColorAt(0.4, QColor("#6366F1"))
        orb.setColorAt(1, QColor("#00000000"))
        painter.fillRect(self.rect(), orb)

        # Second accent orb
        cx2 = int(self.width() * 0.75)
        cy2 = int(self.height() * 0.35)
        orb2 = QRadialGradient(cx2, cy2, 120)
        orb2.setColorAt(0, QColor("#8B5CF6"))
        orb2.setColorAt(0.5, QColor("#7C3AED"))
        orb2.setColorAt(1, QColor("#00000000"))
        painter.fillRect(self.rect(), orb2)

        # Brand logo pixmap if available
        if self._logo_pix and not self._logo_pix.isNull():
            lx = (self.width() - self._logo_pix.width()) // 2
            ly = self.height() // 2 - 110
            painter.drawPixmap(lx, ly, self._logo_pix)

        # DAS CRM text (reuse single active painter)
        painter.setPen(QColor("#FFFFFF"))
        painter.setFont(QFont("Segoe UI", 26, QFont.Weight.Bold))
        text_y_offset = 20 if (self._logo_pix and not self._logo_pix.isNull()) else -24
        painter.drawText(self.rect().adjusted(24, text_y_offset, -24, text_y_offset),
                         Qt.AlignmentFlag.AlignCenter, "DAS CRM")

        # Sub text
        painter.setPen(QColor("#818CF8"))
        painter.setFont(QFont("Segoe UI", 11, QFont.Weight.DemiBold))
        sub_y_offset = text_y_offset + 54
        painter.drawText(self.rect().adjusted(24, sub_y_offset, -24, sub_y_offset),
                         Qt.AlignmentFlag.AlignCenter, "Enterprise Sales Solutions")


# ─── Main Login Window ─────────────────────────────────────────────────────────

class LoginWindow(QDialog):
    """Role-based login — mirrors Android LoginScreen and web LoginGateway."""

    Accepted = 1
    Rejected = 0
    DialogCode = getattr(QDialog, "DialogCode", None)
    LOGGED_IN = None  # Holds user dict after successful login

    def __init__(self, parent=None):
        super().__init__(parent)
        self.setWindowTitle("DAS CRM — Sign In")
        self.setStyleSheet(BASE_CSS)
        self.setMinimumSize(1080, 680)
        self.resize(1200, 750)
        self.setWindowFlags(Qt.WindowType.FramelessWindowHint | Qt.WindowType.Window)

        # Application & Window Icon
        res_dir = Path(__file__).parent.parent / "resources"
        ico_path = res_dir / "icon.ico"
        png_path = res_dir / "icon.png"
        if ico_path.exists():
            self.setWindowIcon(QIcon(str(ico_path)))
        elif png_path.exists():
            self.setWindowIcon(QIcon(str(png_path)))

        self._dragging = False
        self._drag_pos = None
        self._shake_offset = 0

        # Center on primary screen
        if self.screen():
            geo = self.screen().availableGeometry()
            self.move(
                max(geo.x(), (geo.width() - 1200) // 2 + geo.x()),
                max(geo.y(), (geo.height() - 750) // 2 + geo.y())
            )

        # Qt signals bridge (allows background threads to update UI safely)
        self._signals = _ApiSignals()
        self._signals.companies_loaded.connect(self._on_companies_loaded)
        self._signals.login_result.connect(self._on_login_result)
        self._signals.key_result.connect(self._on_key_result)
        self._signals.register_result.connect(self._on_register_result)
        self._signals.forgot_result.connect(self._on_forgot_result)
        self._signals.reset_result.connect(self._on_reset_result)

        # State
        self._entry_point = "workspace"   # "workspace" | "staff_key"
        self._selected_role = "ADMIN"
        self._selected_company_idx = 0
        self._selected_org_id = PUBLIC_COMPANIES[0].get("id", "") if PUBLIC_COMPANIES else ""
        self._company_key = PUBLIC_COMPANIES[0].get("companyKey", "ACME-KX-7421") if PUBLIC_COMPANIES else "ACME-KX-7421"
        self._email = ROLE_EMAILS.get("ADMIN", "vikram.admin@acme.com")
        self._password = ""
        self._loading = False
        self._error_msg = None
        self._success_msg = None

        # Staff key state
        self._user_key = ""
        self._staff_name = ""
        self._staff_email = ""
        self._staff_password = ""
        self._key_valid = False
        self._key_validating = False
        self._validated_org_id = ""
        self._validated_org_name = ""

        # Forgot password state
        self._forgot_open = False
        self._forgot_email = ""
        self._forgot_otp = ""
        self._new_password = ""
        self._forgot_step = "email"

        self._build_ui()

        # Load public companies from backend in background (non-blocking)
        self._load_companies_async()

    # ── UI Construction ──────────────────────────────────────────────────────

    def _build_ui(self):
        main_layout = QHBoxLayout(self)
        main_layout.setContentsMargins(0, 0, 0, 0)
        main_layout.setSpacing(0)

        # Left: Animated gradient panel
        self.banner = GradientBanner()
        main_layout.addWidget(self.banner, 0)

        # Right: content
        right = QFrame()
        right.setStyleSheet("background: #0D1117;")
        right_layout = QVBoxLayout(right)
        right_layout.setContentsMargins(0, 0, 0, 0)
        right_layout.setSpacing(0)

        # Custom title bar
        title_bar = self._build_title_bar()
        right_layout.addWidget(title_bar)

        # Body (scrollable)
        scroll = QScrollArea()
        scroll.setWidgetResizable(True)
        scroll.setHorizontalScrollBarPolicy(Qt.ScrollBarPolicy.ScrollBarAlwaysOff)
        scroll.setVerticalScrollBarPolicy(Qt.ScrollBarPolicy.ScrollBarAsNeeded)
        scroll.setStyleSheet("""
            QScrollArea { background: #0D1117; border: none; }
            QScrollBar:vertical {
                background: #0D1117;
                width: 8px;
                margin: 0px;
                border-radius: 4px;
            }
            QScrollBar::handle:vertical {
                background: #21262D;
                min-height: 30px;
                border-radius: 4px;
            }
            QScrollBar::handle:vertical:hover {
                background: #30363D;
            }
            QScrollBar::add-line:vertical, QScrollBar::sub-line:vertical {
                height: 0px;
            }
        """)
        scroll_container = QWidget()
        scroll_layout = QVBoxLayout(scroll_container)
        scroll_layout.setContentsMargins(28, 14, 28, 24)
        scroll_layout.setSpacing(0)

        # Gateway switcher + Form in a 2-column row
        content_row = QHBoxLayout()
        content_row.setSpacing(20)
        content_row.setContentsMargins(0, 0, 0, 0)

        # Left column: gateway panel
        gateway = self._build_gateway_panel()
        content_row.addWidget(gateway, 0)

        # Right column: form
        self._form_container = QWidget()
        self._form_layout = QVBoxLayout(self._form_container)
        self._form_layout.setContentsMargins(0, 0, 0, 0)
        self._form_layout.setSpacing(0)
        content_row.addWidget(self._form_container, 1)

        scroll_layout.addLayout(content_row)
        scroll_layout.addStretch()
        scroll.setWidget(scroll_container)
        right_layout.addWidget(scroll, 1)

        main_layout.addWidget(right, 1)

        # Initial form render
        self._render_form()

    # ── Background: fetch companies ───────────────────────────────────────────

    def _load_companies_async(self):
        """Fetch public companies from the backend in a daemon thread."""
        def _run():
            companies = fetch_public_companies()
            self._signals.companies_loaded.emit(companies)

        t = threading.Thread(target=_run, daemon=True)
        t.start()

    def _on_companies_loaded(self, companies: list):
        """Called on the Qt main thread after companies are fetched."""
        global PUBLIC_COMPANIES
        if companies:
            PUBLIC_COMPANIES = companies
        # Refresh the company dropdown if it exists
        if hasattr(self, "_ws_company_combo") and self._ws_company_combo is not None:
            self._ws_company_combo.blockSignals(True)
            self._ws_company_combo.clear()
            if PUBLIC_COMPANIES:
                self._ws_company_combo.addItems([c.get("name", "") for c in PUBLIC_COMPANIES])
                matched_idx = 0
                for idx, c in enumerate(PUBLIC_COMPANIES):
                    c_key = (c.get("companyKey") or "").strip().upper()
                    if c_key and c_key == self._company_key:
                        matched_idx = idx
                        break
                self._selected_company_idx = matched_idx
                self._ws_company_combo.setCurrentIndex(matched_idx)
                self._ws_company_combo.setEnabled(True)
                self._ws_company_combo.setToolTip("")
            else:
                self._ws_company_combo.addItem("(No workspaces found — type company key below)")
                self._ws_company_combo.setEnabled(False)
            self._ws_company_combo.blockSignals(False)

    def _build_title_bar(self):
        bar = QFrame()
        bar.setFixedHeight(38)
        bar.setStyleSheet("background: #0D1117; border-bottom: 1px solid #1E293B;")
        lay = QHBoxLayout(bar)
        lay.setContentsMargins(14, 0, 0, 0)
        lay.setSpacing(8)

        # App Icon & Title
        icon_lbl = QLabel()
        res_png = Path(__file__).parent.parent / "resources" / "icon.png"
        res_ico = Path(__file__).parent.parent / "resources" / "icon.ico"
        pix = None
        if res_png.exists():
            pix = QPixmap(str(res_png)).scaled(18, 18, Qt.AspectRatioMode.KeepAspectRatio, Qt.TransformationMode.SmoothTransformation)
        elif res_ico.exists():
            pix = QPixmap(str(res_ico)).scaled(18, 18, Qt.AspectRatioMode.KeepAspectRatio, Qt.TransformationMode.SmoothTransformation)

        if pix and not pix.isNull():
            icon_lbl.setPixmap(pix)
            lay.addWidget(icon_lbl)

        title_lbl = QLabel("DAS CRM — Sign In Gateway")
        title_lbl.setFont(QFont("Segoe UI", 10, QFont.Weight.Bold))
        title_lbl.setStyleSheet("color: #E2E8F0; background: transparent;")
        lay.addWidget(title_lbl)

        ver_badge = QLabel("v2.4")
        ver_badge.setFont(QFont("Segoe UI", 9, QFont.Weight.Bold))
        ver_badge.setStyleSheet("color: #818CF8; background: rgba(99, 102, 241, 0.15); border: 1px solid rgba(99, 102, 241, 0.3); border-radius: 6px; padding: 2px 6px;")
        lay.addWidget(ver_badge)

        self._btn_server = QPushButton("🌐 Server")
        self._btn_server.setFont(QFont("Segoe UI", 9, QFont.Weight.Bold))
        self._btn_server.setCursor(Qt.CursorShape.PointingHandCursor)
        self._btn_server.setToolTip(f"Active Backend: {auth_api_mod.BACKEND_BASE}")
        self._btn_server.setStyleSheet("""
            QPushButton {
                background: rgba(56, 189, 248, 0.12);
                color: #38BDF8;
                border: 1px solid rgba(56, 189, 248, 0.3);
                border-radius: 6px;
                padding: 3px 10px;
            }
            QPushButton:hover { background: rgba(56, 189, 248, 0.25); color: #FFFFFF; }
        """)
        self._btn_server.clicked.connect(self._open_server_dialog)
        lay.addWidget(self._btn_server)

        lay.addStretch()

        # Windows 11 Native-Style Window Control Buttons
        btn_style_common = """
            QPushButton {
                background: transparent;
                border: none;
                color: #94A3B8;
                font-family: 'Segoe UI', 'Segoe UI Symbol', sans-serif;
                font-size: 11px;
            }
            QPushButton:hover {
                background: #1E293B;
                color: #FFFFFF;
            }
        """

        # 1. Minimize Button
        self._btn_min = QPushButton("―")
        self._btn_min.setFixedSize(46, 38)
        self._btn_min.setStyleSheet(btn_style_common)
        self._btn_min.setCursor(Qt.CursorShape.PointingHandCursor)
        self._btn_min.setToolTip("Minimize")
        self._btn_min.clicked.connect(self.showMinimized)
        lay.addWidget(self._btn_min)

        # 2. Maximize / Restore Button
        self._btn_max = QPushButton("🗖")
        self._btn_max.setFixedSize(46, 38)
        self._btn_max.setStyleSheet(btn_style_common)
        self._btn_max.setCursor(Qt.CursorShape.PointingHandCursor)
        self._btn_max.setToolTip("Maximize")
        self._btn_max.clicked.connect(self._toggle_maximize)
        lay.addWidget(self._btn_max)

        # 3. Close Button (standard Windows red hover)
        self._btn_close = QPushButton("✕")
        self._btn_close.setFixedSize(46, 38)
        self._btn_close.setStyleSheet("""
            QPushButton {
                background: transparent;
                border: none;
                color: #94A3B8;
                font-family: 'Segoe UI', sans-serif;
                font-size: 13px;
                font-weight: 500;
            }
            QPushButton:hover {
                background: #E81123;
                color: #FFFFFF;
            }
        """)
        self._btn_close.setCursor(Qt.CursorShape.PointingHandCursor)
        self._btn_close.setToolTip("Close")
        self._btn_close.clicked.connect(self.reject)
        lay.addWidget(self._btn_close)

        # Mouse Drag and Double-Click Maximize on Titlebar
        bar.mousePressEvent = self._titlebar_press
        bar.mouseMoveEvent = self._titlebar_move
        bar.mouseReleaseEvent = lambda _: setattr(self, "_dragging", False)
        bar.mouseDoubleClickEvent = lambda _: self._toggle_maximize()

        return bar

    def _toggle_maximize(self):
        """Toggle maximize and normal window state."""
        if self.isMaximized():
            self.showNormal()
            if hasattr(self, "_btn_max"):
                self._btn_max.setText("🗖")
                self._btn_max.setToolTip("Maximize")
        else:
            self.showMaximized()
            if hasattr(self, "_btn_max"):
                self._btn_max.setText("🗗")
                self._btn_max.setToolTip("Restore")

    def _build_gateway_panel(self):
        panel = QFrame()
        panel.setObjectName("gatewayPanel")
        panel.setStyleSheet(PANEL_CSS)
        panel.setFixedWidth(260)
        lay = QVBoxLayout(panel)
        lay.setContentsMargins(14, 14, 14, 14)
        lay.setSpacing(10)

        # Title
        title = QLabel("🏢 DAS CRM Platform")
        title.setFont(QFont("Segoe UI", 13, QFont.Weight.Bold))
        title.setStyleSheet("color: #F1F5F9; background: transparent;")
        lay.addWidget(title)

        sub = QLabel("Select Gateway Option")
        sub.setFont(QFont("Segoe UI", 10))
        sub.setStyleSheet("color: #64748B; background: transparent;")
        lay.addWidget(sub)

        lay.addSpacing(6)

        # Workspace gateway button
        self._gw_workspace_btn = self._make_gateway_btn(
            "🏢", "Tenant Admin & Staff Login",
            "Company Key & Email Workspace Login", "workspace"
        )
        lay.addWidget(self._gw_workspace_btn)

        # Staff key gateway button
        self._gw_staff_btn = self._make_gateway_btn(
            "🔑", "Staff User Key Registration",
            "Join with Company Key (Format: ABCD-EF-1234)", "staff_key"
        )
        lay.addWidget(self._gw_staff_btn)

        lay.addStretch()

        # Register CTA
        reg_div = QFrame()
        reg_div.setStyleSheet("border-top: 1px solid rgba(30,41,59,0.5); padding-top: 10px;")
        reg_lay = QVBoxLayout(reg_div)
        reg_lay.setContentsMargins(0, 10, 0, 0)
        reg_lay.setSpacing(6)
        reg_prompt = QLabel("New Company? Activate workspace with Registration Key:")
        reg_prompt.setFont(QFont("Segoe UI", 10))
        reg_prompt.setStyleSheet("color: #64748B; background: transparent;")
        reg_lay.addWidget(reg_prompt)
        reg_btn = QPushButton("🏢 Register Company Workspace →")
        reg_btn.setObjectName("registerBtn")
        reg_btn.setFont(QFont("Segoe UI", 11, QFont.Weight.Bold))
        reg_btn.setCursor(Qt.CursorShape.PointingHandCursor)
        reg_btn.setStyleSheet(REGISTER_BTN_CSS)
        reg_lay.addWidget(reg_btn)
        lay.addWidget(reg_div)

        return panel

    def _make_gateway_btn(self, icon, label, sublabel, entry):
        btn = QPushButton()
        btn.setObjectName("gatewayBtn")
        btn.setCheckable(True)
        btn.setCursor(Qt.CursorShape.PointingHandCursor)
        btn.setStyleSheet(GATEWAY_BTN_CSS)
        btn.setFixedHeight(72)
        lay = QHBoxLayout(btn)
        lay.setContentsMargins(12, 8, 12, 8)
        lay.setSpacing(10)

        icon_lbl = QLabel(icon)
        icon_lbl.setFont(QFont("Segoe UI", 18))
        icon_lbl.setFixedWidth(36)
        lay.addWidget(icon_lbl)

        txt = QWidget()
        txt_lay = QVBoxLayout(txt)
        txt_lay.setContentsMargins(0, 0, 0, 0)
        txt_lay.setSpacing(2)
        lbl = QLabel(label)
        lbl.setFont(QFont("Segoe UI", 11, QFont.Weight.Bold))
        lbl.setStyleSheet("color: #94A3B8; background: transparent;")
        sub = QLabel(sublabel)
        sub.setFont(QFont("Segoe UI", 9))
        sub.setStyleSheet("color: #475569; background: transparent;")
        txt_lay.addWidget(lbl)
        txt_lay.addWidget(sub)
        lay.addWidget(txt, 1)

        btn.clicked.connect(lambda _, e=entry: self._switch_entry(e))
        return btn

    def _switch_entry(self, entry):
        self._entry_point = entry
        self._error_msg = None
        self._success_msg = None
        self._gw_workspace_btn.setChecked(entry == "workspace")
        self._gw_staff_btn.setChecked(entry == "staff_key")
        self._render_form()

    def _render_form(self):
        # Clear existing form
        while self._form_layout.count():
            child = self._form_layout.takeAt(0)
            if child.widget():
                child.widget().deleteLater()

        if self._entry_point == "workspace":
            self._render_workspace_form()
        else:
            self._render_staff_form()

    def _render_workspace_form(self):
        self._form_layout.setContentsMargins(0, 0, 0, 0)
        form = QFrame()
        form.setObjectName("formCard")
        form.setStyleSheet(FORM_CARD_CSS)
        fl = QVBoxLayout(form)
        fl.setContentsMargins(20, 20, 20, 20)
        fl.setSpacing(12)

        # Entry tag
        tag = QLabel("WORKSPACE ENTRY")
        tag.setObjectName("entryTag")
        tag.setFont(QFont("Segoe UI", 9, QFont.Weight.ExtraBold))
        tag.setStyleSheet(ENTRY_TAG_CSS)
        fl.addWidget(tag)

        # Title
        t = QLabel("Sign In to Your Company Workspace")
        t.setFont(QFont("Segoe UI", 18, QFont.Weight.Bold))
        t.setStyleSheet("color: #FFFFFF; background: transparent;")
        fl.addWidget(t)

        sub = QLabel("Select your company and provide your assigned key to authenticate.")
        sub.setFont(QFont("Segoe UI", 11))
        sub.setStyleSheet("color: #94A3B8; background: transparent; margin-bottom: 4px;")
        fl.addWidget(sub)

        # Error banner container
        self._ws_error_container = QWidget()
        self._ws_error_lay = QVBoxLayout(self._ws_error_container)
        self._ws_error_lay.setContentsMargins(0, 0, 0, 0)
        self._ws_error_lay.setSpacing(0)
        fl.addWidget(self._ws_error_container)

        # Role selector label
        role_lbl = QLabel("Select Login Role / Perspective *")
        role_lbl.setFont(QFont("Segoe UI", 10, QFont.Weight.Bold))
        role_lbl.setStyleSheet("color: #94A3B8; background: transparent;")
        fl.addWidget(role_lbl)

        # Role buttons row
        role_row = QHBoxLayout()
        role_row.setSpacing(6)
        self._role_btns = {}
        for role in ALL_ROLES:
            rbtn = QPushButton(role.replace("_", " "))
            rbtn.setObjectName("roleBtn")
            rbtn.setCheckable(True)
            rbtn.setFont(QFont("Segoe UI", 10, QFont.Weight.Bold))
            rbtn.setCursor(Qt.CursorShape.PointingHandCursor)
            rbtn.setStyleSheet(ROLE_BTN_CSS)
            rbtn.setFixedHeight(34)
            rbtn.clicked.connect(lambda _, r=role: self._on_role_select(r))
            self._role_btns[role] = rbtn
            role_row.addWidget(rbtn)
        role_row.addStretch()
        fl.addLayout(role_row)

        # Company selector
        comp_lbl = QLabel("Select Company / Workspace *")
        comp_lbl.setFont(QFont("Segoe UI", 10, QFont.Weight.Bold))
        comp_lbl.setStyleSheet("color: #94A3B8; background: transparent;")
        fl.addWidget(comp_lbl)

        self._ws_company_combo = QComboBox()
        if PUBLIC_COMPANIES:
            self._ws_company_combo.addItems([c.get("name", "") for c in PUBLIC_COMPANIES])
            self._ws_company_combo.setCurrentIndex(min(self._selected_company_idx, len(PUBLIC_COMPANIES) - 1))
        else:
            self._ws_company_combo.addItem("Loading workspaces…")
            self._ws_company_combo.setEnabled(False)
        self._ws_company_combo.setStyleSheet(COMBO_CSS)
        self._ws_company_combo.setFixedHeight(42)
        self._ws_company_combo.currentIndexChanged.connect(self._on_company_selection_changed)
        fl.addWidget(self._ws_company_combo)

        # Company key
        key_lbl = QLabel("Company / User Key (Format: ACME-KX-7421) *")
        key_lbl.setFont(QFont("Segoe UI", 10, QFont.Weight.Bold))
        key_lbl.setStyleSheet("color: #94A3B8; background: transparent;")
        fl.addWidget(key_lbl)

        self._ws_key_input = _input("ACME-KX-7421", mono=True)
        self._ws_key_input.setText(self._company_key)
        self._ws_key_input.textChanged.connect(self._on_key_changed)
        fl.addWidget(self._ws_key_input)

        # Email + Password row
        creds = QHBoxLayout()
        creds.setSpacing(10)
        email_w = QWidget()
        el = QVBoxLayout(email_w)
        el.setContentsMargins(0, 0, 0, 0)
        el.setSpacing(4)
        e_lbl = QLabel("Email *")
        e_lbl.setFont(QFont("Segoe UI", 10, QFont.Weight.Bold))
        e_lbl.setStyleSheet("color: #94A3B8; background: transparent;")
        self._ws_email_input = _input("user@company.com")
        self._ws_email_input.setText(self._email)
        self._ws_email_input.textChanged.connect(self._on_email_changed)
        el.addWidget(e_lbl)
        el.addWidget(self._ws_email_input)
        creds.addWidget(email_w, 1)

        pass_w = QWidget()
        pl = QVBoxLayout(pass_w)
        pl.setContentsMargins(0, 0, 0, 0)
        pl.setSpacing(4)
        p_lbl = QLabel("Password *")
        p_lbl.setFont(QFont("Segoe UI", 10, QFont.Weight.Bold))
        p_lbl.setStyleSheet("color: #94A3B8; background: transparent;")
        self._ws_pass_input = _input("••••••••")
        self._ws_pass_input.setEchoMode(QLineEdit.EchoMode.Password)
        self._ws_pass_input.setText(self._password)
        self._ws_pass_input.textChanged.connect(lambda t: setattr(self, "_password", t))
        pl.addWidget(p_lbl)
        pl.addWidget(self._ws_pass_input)
        creds.addWidget(pass_w, 1)
        fl.addLayout(creds)

        # Forgot password
        forgot_row = QHBoxLayout()
        forgot_row.addStretch()
        self._forgot_btn = QPushButton("Forgot Password?")
        self._forgot_btn.setObjectName("btnForgot")
        self._forgot_btn.setFont(QFont("Segoe UI", 10, QFont.Weight.Normal))
        self._forgot_btn.setCursor(Qt.CursorShape.PointingHandCursor)
        self._forgot_btn.setStyleSheet(FORGOT_CSS)
        self._forgot_btn.clicked.connect(self._open_forgot)
        forgot_row.addWidget(self._forgot_btn)
        fl.addLayout(forgot_row)

        fl.addSpacing(4)

        # Sign In button
        self._ws_signin_btn = QPushButton(f"Sign In as {self._selected_role.replace('_', ' ')} →")
        self._ws_signin_btn.setObjectName("btnPrimary")
        self._ws_signin_btn.setFont(QFont("Segoe UI", 12, QFont.Weight.Bold))
        self._ws_signin_btn.setCursor(Qt.CursorShape.PointingHandCursor)
        self._ws_signin_btn.setStyleSheet(BTN_PRIMARY_CSS)
        self._ws_signin_btn.setFixedHeight(46)
        self._ws_signin_btn.clicked.connect(self._do_workspace_login)
        fl.addWidget(self._ws_signin_btn)

        # Google button
        google_btn = QPushButton("🌐  Sign in with Google (Gmail Verified)")
        google_btn.setObjectName("btnGoogle")
        google_btn.setFont(QFont("Segoe UI", 11, QFont.Weight.DemiBold))
        google_btn.setCursor(Qt.CursorShape.PointingHandCursor)
        google_btn.setStyleSheet(BTN_GOOGLE_CSS)
        google_btn.setFixedHeight(44)
        google_btn.clicked.connect(self._do_google_login)
        fl.addWidget(google_btn)

        # Set initial role button state
        self._update_role_buttons()
        self._render_workspace_errors()

        self._form_layout.addWidget(form)

    def _render_staff_form(self):
        self._form_layout.setContentsMargins(0, 0, 0, 0)
        form = QFrame()
        form.setObjectName("formCard")
        form.setStyleSheet(FORM_CARD_CSS)
        # Green tint for staff form
        form.setStyleSheet("""
            QFrame#formCard {
                background: #0B1120;
                border: 1px solid rgba(16, 185, 129, 0.30);
                border-radius: 20px;
                padding: 0px;
            }
        """)
        fl = QVBoxLayout(form)
        fl.setContentsMargins(20, 20, 20, 20)
        fl.setSpacing(12)

        # Entry tag (green)
        tag = QLabel("STAFF USER INVITE KEY")
        tag.setObjectName("entryTagGreen")
        tag.setFont(QFont("Segoe UI", 9, QFont.Weight.ExtraBold))
        tag.setStyleSheet(ENTRY_TAG_CSS)
        fl.addWidget(tag)

        # Title
        t = QLabel("Redeem Staff Invite Key")
        t.setFont(QFont("Segoe UI", 18, QFont.Weight.Bold))
        t.setStyleSheet("color: #FFFFFF; background: transparent;")
        fl.addWidget(t)

        sub = QLabel("Enter your Company Key provided by your Admin (Format: ABCD-EF-1234).")
        sub.setFont(QFont("Segoe UI", 11))
        sub.setStyleSheet("color: #94A3B8; background: transparent; margin-bottom: 4px;")
        fl.addWidget(sub)

        # Error banner container
        self._staff_error_container = QWidget()
        self._staff_error_lay = QVBoxLayout(self._staff_error_container)
        self._staff_error_lay.setContentsMargins(0, 0, 0, 0)
        self._staff_error_lay.setSpacing(0)
        fl.addWidget(self._staff_error_container)

        # User key + validate
        key_lbl = QLabel("Company Key (Format: ABCD-EF-1234) *")
        key_lbl.setFont(QFont("Segoe UI", 10, QFont.Weight.Bold))
        key_lbl.setStyleSheet("color: #94A3B8; background: transparent;")
        fl.addWidget(key_lbl)

        key_row = QHBoxLayout()
        key_row.setSpacing(8)
        self._staff_key_input = _input("ABCD-EF-1234", mono=True)
        self._staff_key_input.textChanged.connect(self._on_staff_key_changed)
        key_row.addWidget(self._staff_key_input, 1)

        self._validate_btn = QPushButton("Validate Key")
        self._validate_btn.setObjectName("btnValidate")
        self._validate_btn.setFont(QFont("Segoe UI", 11, QFont.Weight.Bold))
        self._validate_btn.setCursor(Qt.CursorShape.PointingHandCursor)
        self._validate_btn.setStyleSheet(BTN_VALIDATE_CSS)
        self._validate_btn.setFixedHeight(42)
        self._validate_btn.clicked.connect(self._do_validate_key)
        key_row.addWidget(self._validate_btn)
        fl.addLayout(key_row)

        # Valid key indicator
        self._key_valid_lbl = QLabel("")
        self._key_valid_lbl.setFont(QFont("Segoe UI", 10, QFont.Weight.Bold))
        self._key_valid_lbl.setStyleSheet("color: #34D399; background: transparent;")
        fl.addWidget(self._key_valid_lbl)

        # Name
        name_lbl = QLabel("Your Full Name *")
        name_lbl.setFont(QFont("Segoe UI", 10, QFont.Weight.Bold))
        name_lbl.setStyleSheet("color: #94A3B8; background: transparent;")
        fl.addWidget(name_lbl)
        self._staff_name_input = _input("Rahul Sharma")
        self._staff_name_input.textChanged.connect(lambda t: setattr(self, "_staff_name", t))
        fl.addWidget(self._staff_name_input)

        # Email
        email_lbl = QLabel("Official Email *")
        email_lbl.setFont(QFont("Segoe UI", 10, QFont.Weight.Bold))
        email_lbl.setStyleSheet("color: #94A3B8; background: transparent;")
        fl.addWidget(email_lbl)
        self._staff_email_input = _input("rahul@company.com")
        self._staff_email_input.textChanged.connect(lambda t: setattr(self, "_staff_email", t))
        fl.addWidget(self._staff_email_input)

        # Password
        pass_lbl = QLabel("Create Password *")
        pass_lbl.setFont(QFont("Segoe UI", 10, QFont.Weight.Bold))
        pass_lbl.setStyleSheet("color: #94A3B8; background: transparent;")
        fl.addWidget(pass_lbl)
        self._staff_pass_input = _input("••••••••")
        self._staff_pass_input.setEchoMode(QLineEdit.EchoMode.Password)
        self._staff_pass_input.textChanged.connect(lambda t: setattr(self, "_staff_password", t))
        fl.addWidget(self._staff_pass_input)

        fl.addSpacing(4)

        # Redeem button
        self._staff_register_btn = QPushButton("Redeem Key & Register Account →")
        self._staff_register_btn.setObjectName("btnPrimary")
        self._staff_register_btn.setFont(QFont("Segoe UI", 12, QFont.Weight.Bold))
        self._staff_register_btn.setCursor(Qt.CursorShape.PointingHandCursor)
        self._staff_register_btn.setStyleSheet("""
            QPushButton#btnPrimary {
                background: qlineargradient(x1:0,y1:0,x2:1,y2:0, stop:0 #10B981, stop:1 #059669);
                border: none;
                border-radius: 12px;
                padding: 13px;
                color: white;
                font-size: 13px;
                font-weight: bold;
            }
            QPushButton#btnPrimary:hover {
                background: qlineargradient(x1:0,y1:0,x2:1,y2:0, stop:0 #059669, stop:1 #047857);
            }
        """)
        self._staff_register_btn.setFixedHeight(46)
        self._staff_register_btn.clicked.connect(self._do_staff_register)
        fl.addWidget(self._staff_register_btn)

        self._render_staff_errors()

        self._form_layout.addWidget(form)

    # ── Error banners ──────────────────────────────────────────────────────────

    def _render_workspace_errors(self):
        if not hasattr(self, "_ws_error_lay"):
            return
        while self._ws_error_lay.count():
            item = self._ws_error_lay.takeAt(0)
            if item.widget():
                item.widget().deleteLater()
        if self._error_msg:
            self._ws_error_lay.addWidget(_banner(self._error_msg, is_error=True))

    def _render_staff_errors(self):
        if not hasattr(self, "_staff_error_lay"):
            return
        while self._staff_error_lay.count():
            item = self._staff_error_lay.takeAt(0)
            if item.widget():
                item.widget().deleteLater()
        if self._error_msg:
            self._staff_error_lay.addWidget(_banner(self._error_msg, is_error=True))

    # ── Signal handlers ───────────────────────────────────────────────────────

    def _on_role_select(self, role):
        self._selected_role = role
        self._email = ROLE_EMAILS.get(role, self._email)
        self._update_role_buttons()
        if hasattr(self, "_ws_email_input"):
            self._ws_email_input.setText(self._email)
        if hasattr(self, "_ws_signin_btn"):
            self._ws_signin_btn.setText(f"Sign In as {role.replace('_', ' ')} →")

    def _update_role_buttons(self):
        for role, btn in self._role_btns.items():
            btn.setChecked(role == self._selected_role)

    def _on_company_selection_changed(self, idx: int):
        self._selected_company_idx = idx
        if PUBLIC_COMPANIES and 0 <= idx < len(PUBLIC_COMPANIES):
            comp = PUBLIC_COMPANIES[idx]
            comp_key = (comp.get("companyKey") or "").strip().upper()
            if comp_key:
                self._company_key = comp_key
                if hasattr(self, "_ws_key_input"):
                    self._ws_key_input.blockSignals(True)
                    self._ws_key_input.setText(comp_key)
                    self._ws_key_input.blockSignals(False)

    def _on_key_changed(self, text):
        formatted = format_company_key(text)
        if formatted != text:
            cursor = self._ws_key_input.cursorPosition()
            self._ws_key_input.blockSignals(True)
            self._ws_key_input.setText(formatted)
            self._ws_key_input.setCursorPosition(cursor)
            self._ws_key_input.blockSignals(False)
        self._company_key = formatted

        # Auto-match company in dropdown if key matches known company
        if PUBLIC_COMPANIES and hasattr(self, "_ws_company_combo"):
            for idx, c in enumerate(PUBLIC_COMPANIES):
                c_key = (c.get("companyKey") or "").strip().upper()
                c_name = c.get("name", "").lower()
                if (c_key and c_key == formatted) or (formatted == "ADOR-EC-7187" and "adorable" in c_name):
                    if self._selected_company_idx != idx:
                        self._selected_company_idx = idx
                        self._ws_company_combo.blockSignals(True)
                        self._ws_company_combo.setCurrentIndex(idx)
                        self._ws_company_combo.blockSignals(False)
                    break

    def _on_staff_key_changed(self, text):
        formatted = format_company_key(text)
        if formatted != text:
            cursor = self._staff_key_input.cursorPosition()
            self._staff_key_input.blockSignals(True)
            self._staff_key_input.setText(formatted)
            self._staff_key_input.setCursorPosition(cursor)
            self._staff_key_input.blockSignals(False)
        self._user_key = formatted

    def _on_email_changed(self, text):
        self._email = text
        inferred = infer_role_from_email(text)
        if inferred and inferred != self._selected_role:
            self._selected_role = inferred
            self._update_role_buttons()
            if hasattr(self, "_ws_signin_btn"):
                self._ws_signin_btn.setText(f"Sign In as {inferred.replace('_', ' ')} →")

    def _open_forgot(self):
        self._forgot_email = self._email
        self._forgot_otp = ""
        self._new_password = ""
        self._forgot_step = "email"
        self._forgot_win = ForgotPasswordDialog(self, initial_email=self._email)
        self._forgot_win.exec()

    # ── Login actions ─────────────────────────────────────────────────────────

    def _do_workspace_login(self):
        # Validate
        if not self._company_key.strip():
            self._error_msg = "Please enter your Company / User Key (format: ACME-KX-7421)."
            self._render_workspace_errors()
            self._shake()
            return
        if not self._email.strip() or not self._password:
            self._error_msg = "Please enter your email and password."
            self._render_workspace_errors()
            self._shake()
            return

        self._error_msg = None
        self._loading = True
        self._ws_signin_btn.setEnabled(False)
        self._ws_signin_btn.setText("Authenticating…")

        key = self._company_key.strip().upper()
        email = self._email.strip().lower()
        password = self._password
        role = self._selected_role

        # Resolve selected organization identity
        org_id = ""
        org_name = ""
        if PUBLIC_COMPANIES and 0 <= self._selected_company_idx < len(PUBLIC_COMPANIES):
            selected = PUBLIC_COMPANIES[self._selected_company_idx]
            comp_key = (selected.get("companyKey") or "").strip().upper()
            if not comp_key or comp_key == key or (key == "ADOR-EC-7187" and "adorable" in selected.get("name", "").lower()):
                org_id = selected.get("id", "")
                org_name = selected.get("name", "")

        signals = self._signals

        def _run():
            result = workspace_login(
                email=email,
                password=password,
                key=key,
                organization_id=org_id,
                company_name=org_name,
                selected_role=role,
            )
            signals.login_result.emit(result)

        threading.Thread(target=_run, daemon=True).start()

    def _on_login_result(self, result: dict):
        """Called on Qt main thread with workspace login API result."""
        self._loading = False
        if hasattr(self, "_ws_signin_btn") and self._ws_signin_btn is not None:
            self._ws_signin_btn.setEnabled(True)
            self._ws_signin_btn.setText(f"Sign In as {self._selected_role.replace('_', ' ')} →")

        if not result.get("success"):
            err_msg = result.get("message", "Login failed. Please check your credentials.")
            is_net_error = (
                "cannot reach server" in err_msg.lower()
                or "timed out" in err_msg.lower()
                or "too long" in err_msg.lower()
                or "connection" in err_msg.lower()
            )
            is_demo = (
                self._email.strip().lower() in [e.lower() for e in ROLE_EMAILS.values()]
                or "acme.com" in self._email.lower()
            )

            if is_net_error or (is_demo and ("not found" in err_msg.lower() or "invalid" in err_msg.lower())):
                reply = QMessageBox.question(
                    self,
                    "DAS CRM — Offline / Demo Access",
                    f"{err_msg}\n\nWould you like to continue in Offline Demo Mode as {self._selected_role.replace('_', ' ')}?",
                    QMessageBox.StandardButton.Yes | QMessageBox.StandardButton.No,
                    QMessageBox.StandardButton.Yes,
                )
                if reply == QMessageBox.StandardButton.Yes:
                    demo = get_demo_profile(self._selected_role)
                    LoginWindow.LOGGED_IN = {
                        **demo,
                        "email": self._email,
                        "role": self._selected_role.replace("_", " ").title(),
                        "role_key": self._selected_role,
                        "access_token": "demo_offline_token",
                        "tenant_url": auth_api_mod.BACKEND_BASE,
                        "company_id": "comp_acme",
                        "company_name": "Acme Sales Solutions",
                    }
                    self.accept()
                    return

            self._error_msg = err_msg
            self._render_workspace_errors()
            self._shake()
            return

        user = result.get("user") or {}
        role_from_server = (
            user.get("role") or user.get("roleKey") or user.get("role_key") or self._selected_role
        ).upper().replace(" ", "_")

        LoginWindow.LOGGED_IN = {
            "id": user.get("id", ""),
            "name": user.get("name", user.get("email", self._email)),
            "role": role_from_server.replace("_", " ").title(),
            "role_key": role_from_server,
            "email": user.get("email", self._email),
            "access_token": result.get("accessToken", ""),
            "tenant_url": result.get("backendUrl") or auth_api_mod.BACKEND_BASE,
            "company_id": result.get("organizationId", user.get("organizationId", "")),
            "company_name": result.get("companyName", ""),
            "subscriptionSummary": result.get("subscriptionSummary") or {},
            "hasAssignedRole": result.get("hasAssignedRole", True),
            "roleNotAssigned": result.get("roleNotAssigned", False),
        }
        self.accept()

    def _open_server_dialog(self):
        current = auth_api_mod.BACKEND_BASE
        url, ok = QInputDialog.getText(
            self,
            "Backend Server Gateway",
            "Enter DAS CRM Backend API URL (local http://localhost:3001/api/v1 or cloud Render URL):",
            text=current,
        )
        if ok and url.strip():
            updated = auth_api_mod.set_backend_base(url.strip(), persist=True)
            self._btn_server.setToolTip(f"Active Backend: {updated}")
            self._error_msg = None
            self._load_companies_async()
            QMessageBox.information(self, "Server Updated", f"Backend switched to:\n{updated}\n\nReloading companies...")

    def _do_google_login(self):
        self._error_msg = "Google Sign-In is not available in the desktop app. Please use email + password login."
        self._render_workspace_errors()

    def _do_validate_key(self):
        key = self._user_key.strip().upper()
        if len(key) < 8:
            self._error_msg = "Please enter a valid Company Key (format: ABCD-EF-1234)."
            self._render_staff_errors()
            self._shake()
            return

        self._key_validating = True
        if hasattr(self, "_validate_btn") and self._validate_btn is not None:
            self._validate_btn.setEnabled(False)
            self._validate_btn.setText("Validating…")

        signals = self._signals

        def _run():
            result = validate_company_key(key)
            signals.key_result.emit(result)

        threading.Thread(target=_run, daemon=True).start()

    def _on_key_result(self, result: dict):
        """Called on Qt main thread with key validation result."""
        self._key_validating = False
        if hasattr(self, "_validate_btn") and self._validate_btn is not None:
            self._validate_btn.setEnabled(True)
            self._validate_btn.setText("Validate Key")

        if result.get("valid"):
            self._key_valid = True
            self._validated_org_id = result.get("organizationId", "")
            self._validated_org_name = result.get("organizationName", "")
            self._error_msg = None
            if hasattr(self, "_key_valid_lbl") and self._key_valid_lbl is not None:
                self._key_valid_lbl.setText(
                    f"✓ Key valid — Workspace: {self._validated_org_name or 'Verified'}"
                )
                self._key_valid_lbl.setStyleSheet("color: #10B981; font-weight: bold; background: transparent;")
            self._render_staff_errors()
        else:
            self._key_valid = False
            self._error_msg = result.get("message", "Invalid key.")
            if hasattr(self, "_key_valid_lbl") and self._key_valid_lbl is not None:
                self._key_valid_lbl.setText(f"✕ {self._error_msg}")
                self._key_valid_lbl.setStyleSheet("color: #EF4444; font-weight: bold; background: transparent;")
            self._render_staff_errors()
            self._shake()

    def _do_staff_register(self):
        if not self._key_valid:
            self._error_msg = "Please validate your Company Key first."
            self._render_staff_errors()
            self._shake()
            return
        if not self._staff_name or not self._staff_email or not self._staff_password:
            self._error_msg = "Please fill all required fields (Name, Email, Password)."
            self._render_staff_errors()
            self._shake()
            return

        self._loading = True
        if hasattr(self, "_staff_register_btn") and self._staff_register_btn is not None:
            self._staff_register_btn.setEnabled(False)
            self._staff_register_btn.setText("Creating Account…")

        key = self._user_key.strip().upper()
        name = self._staff_name.strip()
        email = self._staff_email.strip().lower()
        password = self._staff_password
        signals = self._signals

        def _run():
            result = staff_register(key=key, name=name, email=email, password=password)
            signals.register_result.emit(result)

        threading.Thread(target=_run, daemon=True).start()

    def _on_register_result(self, result: dict):
        """Called on Qt main thread with staff registration API result."""
        self._loading = False
        if hasattr(self, "_staff_register_btn") and self._staff_register_btn is not None:
            self._staff_register_btn.setEnabled(True)
            self._staff_register_btn.setText("Redeem Key & Register Account →")

        if not result.get("success"):
            self._error_msg = result.get("message", "Registration failed.")
            self._render_staff_errors()
            self._shake()
            return

        user = result.get("user") or {}
        role_from_server = (
            user.get("role") or user.get("roleKey") or "SALES_EXEC"
        ).upper().replace(" ", "_")

        LoginWindow.LOGGED_IN = {
            "id": user.get("id", ""),
            "name": user.get("name", self._staff_name),
            "role": role_from_server.replace("_", " ").title(),
            "role_key": role_from_server,
            "email": user.get("email", self._staff_email),
            "access_token": result.get("accessToken", ""),
            "tenant_url": auth_api_mod.BACKEND_BASE,
            "company_id": result.get("organizationId", ""),
            "company_name": result.get("companyName", self._validated_org_name),
        }
        self.accept()

    def _on_forgot_result(self, result: dict):
        """Called on Qt main thread with forgot-password OTP send result."""
        if hasattr(self, "_send_btn") and self._send_btn is not None:
            self._send_btn.setEnabled(True)
            self._send_btn.setText("Send 6-Digit Reset Code →")
        if result.get("success"):
            self._forgot_step = "otp"
            self._forgot_msg = f"✓ Reset OTP sent to {self._forgot_email}"
            self._forgot_error = None
        else:
            self._forgot_error = result.get("message", "Could not send OTP.")
            self._forgot_msg = None
        if hasattr(self, "_forgot_dialog") and self._forgot_dialog:
            self._forgot_dialog._on_otp_sent_result(result)

    def _on_reset_result(self, result: dict):
        """Called on Qt main thread with password reset result."""
        if hasattr(self, "_forgot_dialog") and self._forgot_dialog:
            self._forgot_dialog._on_password_reset_result(result)

    # ── Window drag & maximize ───────────────────────────────────────────────

    def _titlebar_press(self, event):
        if event.button() == Qt.MouseButton.LeftButton:
            self._dragging = True
            self._drag_pos = event.globalPosition().toPoint() - self.frameGeometry().topLeft()
            event.accept()

    def _titlebar_move(self, event):
        if self._dragging and event.buttons() == Qt.MouseButton.LeftButton:
            if self.isMaximized():
                self.showNormal()
                if hasattr(self, "_btn_max"):
                    self._btn_max.setText("🗖")
                    self._btn_max.setToolTip("Maximize")
            self.move(event.globalPosition().toPoint() - self._drag_pos)
            event.accept()

    def _shake(self):
        orig = self.pos()
        offsets = [8, -8, 6, -6, 4, -4, 2, 0]
        for i, d in enumerate(offsets):
            QTimer.singleShot(i * 35, lambda p=orig, dist=d: self.move(p.x() + dist, p.y()))
        QTimer.singleShot(len(offsets) * 35, lambda p=orig: self.move(p))


# ─── Forgot Password Dialog ─────────────────────────────────────────────────────

class ForgotPasswordDialog(QDialog):
    """Forgot password flow — step 1: email, step 2: OTP + new password."""

    _otp_sent = pyqtSignal(dict)
    _pw_reset = pyqtSignal(dict)

    def __init__(self, parent=None, initial_email: str = ""):
        super().__init__(parent)
        self.setWindowTitle("Reset Account Password")
        self.setModal(True)
        self.setFixedSize(440, 420)
        self.setWindowFlags(Qt.WindowType.FramelessWindowHint | Qt.WindowType.Dialog)
        self._step = "email"
        self._email = initial_email.strip()
        self._otp = ""
        self._new_pass = ""
        self._loading = False
        self._msg = None
        self._error = None
        self._otp_sent.connect(self._on_otp_sent_result)
        self._pw_reset.connect(self._on_password_reset_result)
        self._build_ui()

    def _build_ui(self):
        self.setStyleSheet(BASE_CSS)
        lay = QVBoxLayout(self)
        lay.setContentsMargins(24, 20, 24, 20)
        lay.setSpacing(12)

        # Close button
        top_row = QHBoxLayout()
        top_row.addStretch()
        close_btn = QPushButton("✕")
        close_btn.setFixedSize(28, 28)
        close_btn.setFont(QFont("Segoe UI", 12))
        close_btn.setStyleSheet("background: transparent; color: #64748B; border: none;")
        close_btn.setCursor(Qt.CursorShape.PointingHandCursor)
        close_btn.clicked.connect(self.reject)
        top_row.addWidget(close_btn)
        lay.addLayout(top_row)

        # Title
        title = QLabel("🔑  Reset Account Password")
        title.setFont(QFont("Segoe UI", 16, QFont.Weight.Bold))
        title.setStyleSheet("color: #FFFFFF; background: transparent;")
        lay.addWidget(title)

        sub = QLabel("Enter your registered email to receive a 6-digit verification code.")
        sub.setFont(QFont("Segoe UI", 11))
        sub.setStyleSheet("color: #94A3B8; background: transparent;")
        sub.setWordWrap(True)
        lay.addWidget(sub)

        self._msg_lbl = QLabel("")
        self._msg_lbl.setFont(QFont("Segoe UI", 10, QFont.Weight.Bold))
        self._msg_lbl.setWordWrap(True)
        lay.addWidget(self._msg_lbl)

        self._err_lbl = QLabel("")
        self._err_lbl.setFont(QFont("Segoe UI", 10))
        self._err_lbl.setStyleSheet("color: #FCA5A5; background: transparent;")
        self._err_lbl.setWordWrap(True)
        lay.addWidget(self._err_lbl)

        self._form_area = QWidget()
        self._form_lay = QVBoxLayout(self._form_area)
        self._form_lay.setContentsMargins(0, 0, 0, 0)
        self._form_lay.setSpacing(10)
        lay.addWidget(self._form_area, 1)

        self._render_step()

        # Close link
        close_lnk = QPushButton("Cancel")
        close_lnk.setFont(QFont("Segoe UI", 10))
        close_lnk.setStyleSheet("background: transparent; color: #64748B; border: none;")
        close_lnk.setCursor(Qt.CursorShape.PointingHandCursor)
        close_lnk.clicked.connect(self.reject)
        lay.addWidget(close_lnk)

    def _render_step(self):
        while self._form_lay.count():
            w = self._form_lay.takeAt(0).widget()
            if w:
                w.deleteLater()

        if self._step == "email":
            lbl = QLabel("Registered Email Address *")
            lbl.setFont(QFont("Segoe UI", 10, QFont.Weight.Bold))
            lbl.setStyleSheet("color: #94A3B8; background: transparent;")
            self._form_lay.addWidget(lbl)

            self._forgot_email_input = _input("user@company.com")
            self._forgot_email_input.setText(self._email)
            self._forgot_email_input.textChanged.connect(lambda t: setattr(self, "_email", t))
            self._form_lay.addWidget(self._forgot_email_input)

            self._send_btn = QPushButton("Send 6-Digit Reset Code →")
            self._send_btn.setObjectName("btnPrimary")
            self._send_btn.setFont(QFont("Segoe UI", 12, QFont.Weight.Bold))
            self._send_btn.setStyleSheet(BTN_PRIMARY_CSS)
            self._send_btn.setFixedHeight(44)
            self._send_btn.setCursor(Qt.CursorShape.PointingHandCursor)
            self._send_btn.clicked.connect(self._send_otp)
            self._form_lay.addWidget(self._send_btn)

        else:
            lbl = QLabel("6-Digit Reset OTP Code *")
            lbl.setFont(QFont("Segoe UI", 10, QFont.Weight.Bold))
            lbl.setStyleSheet("color: #94A3B8; background: transparent;")
            self._form_lay.addWidget(lbl)

            self._otp_input = _input("123456", mono=True)
            self._otp_input.textChanged.connect(lambda t: setattr(self, "_otp", t))
            self._form_lay.addWidget(self._otp_input)

            plbl = QLabel("New Secure Password *")
            plbl.setFont(QFont("Segoe UI", 10, QFont.Weight.Bold))
            plbl.setStyleSheet("color: #94A3B8; background: transparent;")
            self._form_lay.addWidget(plbl)

            self._new_pass_input = _input("Enter new password")
            self._new_pass_input.setEchoMode(QLineEdit.EchoMode.Password)
            self._new_pass_input.textChanged.connect(lambda t: setattr(self, "_new_pass", t))
            self._form_lay.addWidget(self._new_pass_input)

            self._reset_btn = QPushButton("Verify OTP & Reset Password ✓")
            self._reset_btn.setObjectName("btnPrimary")
            self._reset_btn.setFont(QFont("Segoe UI", 12, QFont.Weight.Bold))
            self._reset_btn.setStyleSheet("""
                QPushButton#btnPrimary {
                    background: qlineargradient(x1:0,y1:0,x2:1,y2:0, stop:0 #10B981, stop:1 #059669);
                    border: none;
                    border-radius: 12px;
                    padding: 13px;
                    color: white;
                    font-size: 13px;
                    font-weight: bold;
                }
                QPushButton#btnPrimary:hover {
                    background: qlineargradient(x1:0,y1:0,x2:1,y2:0, stop:0 #059669, stop:1 #047857);
                }
            """)
            self._reset_btn.setFixedHeight(44)
            self._reset_btn.setCursor(Qt.CursorShape.PointingHandCursor)
            self._reset_btn.clicked.connect(self._reset_password)
            self._form_lay.addWidget(self._reset_btn)

        self._update_messages()

    def _update_messages(self):
        self._msg_lbl.setStyleSheet("color: #6EE7B7; background: transparent;")
        self._msg_lbl.setText(self._msg or "")
        self._err_lbl.setStyleSheet("color: #FCA5A5; background: transparent;")
        self._err_lbl.setText(self._error or "")

    def _send_otp(self):
        email = self._email.strip().lower()
        if not email:
            self._error = "Please enter your email address."
            self._update_messages()
            return
        self._loading = True
        self._send_btn.setEnabled(False)
        self._send_btn.setText("Sending...")

        def _run():
            res = forgot_password_request(email)
            self._otp_sent.emit(res)

        threading.Thread(target=_run, daemon=True).start()

    def _on_otp_sent_result(self, res: dict):
        self._loading = False
        if hasattr(self, "_send_btn") and self._send_btn:
            self._send_btn.setEnabled(True)
            self._send_btn.setText("Send 6-Digit Reset Code →")
        if res.get("success"):
            self._step = "otp"
            self._msg = res.get("message") or f"✓ Reset OTP sent to {self._email}"
            self._error = None
            self._render_step()
        else:
            self._error = res.get("message", "Could not send OTP. Please check your email.")
            self._update_messages()

    def _reset_password(self):
        otp = self._otp.strip()
        new_pass = self._new_pass.strip()
        if len(otp) < 6 or not new_pass:
            self._error = "Please enter a valid 6-digit OTP and new password."
            self._update_messages()
            return
        self._loading = True
        self._reset_btn.setEnabled(False)
        self._reset_btn.setText("Resetting...")

        def _run():
            res = forgot_password_reset(self._email.strip().lower(), otp, new_pass)
            self._pw_reset.emit(res)

        threading.Thread(target=_run, daemon=True).start()

    def _on_password_reset_result(self, res: dict):
        self._loading = False
        if hasattr(self, "_reset_btn") and self._reset_btn:
            self._reset_btn.setEnabled(True)
            self._reset_btn.setText("Verify OTP & Reset Password ✓")
        if res.get("success"):
            self._msg = "Password reset successfully! You can now sign in with your new password."
            self._error = None
            self._update_messages()
            QTimer.singleShot(1600, self.accept)
        else:
            self._error = res.get("message", "Password reset failed. Please check your OTP code.")
            self._update_messages()
